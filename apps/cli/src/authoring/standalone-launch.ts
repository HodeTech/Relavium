import type { Db } from '@relavium/db';
import type { SavedDraft } from './draft.js';
import type { CliInvocation } from '../process/invocation.js';
import type { CliIo } from '../process/io.js';
import type { GlobalOptions } from '../process/options.js';
import type { ProviderResolver } from '../engine/providers.js';
import type { McpSecretResolver } from '../secrets/mcp-secret.js';
import type { NativeChordPort, NativePromptFlow } from '../render/tui/native-prompt-channel.js';
import { findProjectConfigDir } from '../config/paths.js';
import { createNativeConsentPrompter } from '../home/consent-card.js';
import { framedFlow } from '../home/framed-flow.js';
import { RunHost } from '../home/run-host.js';
import { createProjectCatalog, createRunLaunch } from '../home/run-launch.js';
import { flowText } from '../render/tui/flow-text.js';
import { CliError } from '../process/errors.js';

export interface StandaloneAuthoringLaunchOptions {
  readonly invocation: CliInvocation;
  readonly db: Db;
  readonly io: CliIo;
  readonly global: GlobalOptions;
  readonly home: string;
  readonly providers: ProviderResolver;
  readonly mcpSecretResolver: McpSecretResolver;
  readonly flow: NativePromptFlow & NativeChordPort;
  readonly assertAdmitting: () => void;
  readonly cleanupUncertain: (cause: unknown) => void;
  readonly notice: (message: string) => void;
}

/** Join the modal wait without competing with the run's resource owner.
 * A cancellation is requested immediately, but host.close still joins actual cleanup. */
export function waitForLeg(
  host: Pick<RunHost, 'snapshot' | 'cancel'>,
  signal: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const finish = (): void => {
      clearInterval(timer);
      signal.removeEventListener('abort', check);
    };
    const check = (): void => {
      try {
        if (signal.aborted) host.cancel();
        else {
          const { active, launching } = host.snapshot();
          if (active !== undefined || launching) return;
        }
        finish();
        resolve();
      } catch (error) {
        finish();
        reject(
          error instanceof Error ? error : new Error('Workflow wait failed.', { cause: error }),
        );
      }
    };
    const timer = setInterval(check, 80);
    signal.addEventListener('abort', check, { once: true });
    check();
  });
}

/** A standalone chat uses the SAME launch machine and durable run host.
 * Its modal owns the keyboard until the leg settles, so a chat exit/reseat cannot
 * strand a second background producer. Parked work remains in Home's run history. */
export async function launchStandaloneDraft(
  saved: SavedDraft,
  opts: StandaloneAuthoringLaunchOptions,
): Promise<string> {
  opts.assertAdmitting();
  const host = new RunHost({
    invocation: opts.invocation,
    db: opts.db,
    io: opts.io,
    global: opts.global,
    homeDir: opts.home,
    providers: opts.providers,
    mcpSecretResolver: opts.mcpSecretResolver,
    consent: createNativeConsentPrompter(opts.flow),
  });
  const launch = createRunLaunch({
    host,
    flow: opts.flow,
    assertAdmitting: opts.assertAdmitting,
    catalog: createProjectCatalog({
      cwd: opts.global.cwd,
      homeDir: opts.home,
      configPath: opts.global.configPath,
      projectConfigDir: () => findProjectConfigDir(opts.global.cwd, opts.home),
    }),
  });
  const run = async (): Promise<string> => {
    const message = await launch.open(saved.slug, saved.display, {
      expectedSourceDigest: saved.digest,
      expectedArtifactIdentity: saved.identity,
      requireSandboxed: saved.generated,
      leaveOnBack: true,
    });
    if (host.snapshot().active === undefined && host.snapshot().last === undefined) return message;
    const waiting = framedFlow(opts.flow, {
      title: '/run',
      origin: 'chat',
      stepNames: ['Run', 'Done'],
      progress: 'manual',
    });
    const signal = waiting.begin();
    try {
      waiting.at(0).busy('Running workflow…');
      await waitForLeg(host, signal);
      if (signal.aborted) return 'Workflow stop requested. Its history is available from Home.';
      const end = host.snapshot().last;
      if (end !== undefined)
        await waiting.done({
          message: flowText(end.terminal.headline),
          lines: [
            `Run ${flowText(end.runId)}`,
            ...(host.notices.snapshot().length > 0 ? ['Run notices will appear in chat.'] : []),
            ...(end.handedOff
              ? ['Open Home to answer the parked run.']
              : ['Open Home for the full run detail.']),
          ],
        });
      return '';
    } finally {
      await waiting.end();
    }
  };
  let cleanupError: CliError | undefined;
  let result: string;
  try {
    result = await run();
  } finally {
    await host.close();
    for (const notice of host.notices.snapshot()) opts.notice(flowText(notice));
    if (host.abandoned) {
      cleanupError = new CliError('cli_internal', 'Workflow cleanup could not be confirmed.');
      opts.cleanupUncertain(cleanupError);
    }
  }
  if (cleanupError !== undefined) throw cleanupError;
  return result;
}
