import { createRunHistoryReader, type Db, type StepSummaryRecord } from '@relavium/db';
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
import { FLOW_CLOSE_LABEL, flowText } from '../render/tui/flow-text.js';
import { formatRunOutputs } from '../render/run-outputs.js';
import { sanitizeUntrusted } from '../render/sanitize.js';
import { authorLineFromMaskedOutput } from '../render/tui/run-card-model.js';
import { inertLegendText } from '../render/tui/legend.js';
import { wrapLogicalLine } from '../render/tui/viewport.js';
import { clipLine } from '../render/tui/sheet-frame.js';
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
  expected?: { readonly runId: string; readonly leg: 'start' | 'resume' },
  joinCancellation = false,
  onActive?: () => void,
  stopOnClose = true,
): Promise<boolean> {
  let cancellationRequested = false;
  return new Promise((resolve, reject) => {
    const finish = (): void => {
      clearInterval(timer);
      signal.removeEventListener('abort', check);
    };
    const check = (): void => {
      try {
        const { active, launching } = host.snapshot();
        // A shared Home host can have moved to another leg. An old modal must
        // neither wait for that leg nor forward its cancellation to it.
        if (
          expected !== undefined &&
          (active?.runId !== expected.runId || active.leg !== expected.leg)
        ) {
          finish();
          resolve(cancellationRequested);
          return;
        }
        if (signal.aborted) {
          if (!stopOnClose) {
            finish();
            resolve(false);
            return;
          }
          if (!cancellationRequested) {
            host.cancel();
            cancellationRequested = true;
          }
          if (joinCancellation && active !== undefined) return;
        } else if (active !== undefined || launching) {
          if (active !== undefined) onActive?.();
          return;
        }
        finish();
        resolve(cancellationRequested);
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

/** Bounded, display-only lifecycle counts. An older failed retry is not a
 * failed node if a later attempt is still running or already completed. */
export function workflowProgress(
  steps: readonly Pick<StepSummaryRecord, 'nodeId' | 'status' | 'attemptNumber'>[],
): { readonly headline: string; readonly note: string } {
  const latest = new Map<string, (typeof steps)[number]>();
  for (const step of steps) {
    const previous = latest.get(step.nodeId);
    if (previous === undefined || previous.attemptNumber <= step.attemptNumber)
      latest.set(step.nodeId, step);
  }
  const nodes = [...latest.values()];
  const running = nodes.filter((node) => node.status === 'running');
  const done = nodes.filter((node) => node.status === 'completed').length;
  const failed = nodes.filter((node) => node.status === 'failed').length;
  const failedSuffix = failed === 0 ? '' : ` · ${failed} failed`;
  const activeNames = running
    .slice(0, 2)
    .map((node) => flowText(node.nodeId))
    .join(', ');
  const moreActive = running.length > 2 ? ' …' : '';
  return {
    headline:
      nodes.length === 0
        ? 'Starting workflow…'
        : `Workflow · ${done} done · ${running.length} active${failedSuffix}`,
    note:
      running.length === 0
        ? 'Waiting for the next durable update.'
        : clipLine(`Active: ${activeNames}${moreActive}`, 48),
  };
}

const RESULT_PAGE_SIZE = 5;
const RESULT_MAX_ROWS = 300;

/** Read only the durable terminal result, never a live model message or a tool transcript. */
function resultRows(db: Db, runId: string): string[] {
  try {
    const detail = createRunHistoryReader(db).loadRunDetail(runId);
    if (detail === undefined || detail.status !== 'completed')
      return ['Completed output is not available in the durable run record.'];
    if (detail.outputJson === null)
      return [
        detail.outputByteLength === null
          ? 'No output was recorded.'
          : 'The output exceeds the display limit. Open Home for the full run detail.',
      ];
    const outputs: unknown = JSON.parse(detail.outputJson);
    if (outputs === null || typeof outputs !== 'object' || Array.isArray(outputs))
      return ['The recorded output could not be displayed.'];
    const formatted = formatRunOutputs(
      Object.fromEntries(Object.entries(outputs)),
      '',
      runId,
      sanitizeUntrusted,
    );
    const rows: string[] = [];
    for (const line of formatted) {
      for (const row of wrapLogicalLine(inertLegendText(authorLineFromMaskedOutput(line)), 44)) {
        if (rows.length === RESULT_MAX_ROWS)
          return [...rows, 'More output is available in the full run detail.'];
        rows.push(row);
      }
    }
    return rows.length === 0 ? ['No output was recorded.'] : rows;
  } catch {
    // A read failure must not substitute model text, exception values or a fabricated result.
    return ['The recorded output could not be read. Open Home for the full run detail.'];
  }
}

/**
 * Join an already user-started run and show its bounded, display-only result.
 * The caller retains ownership of the host and must supply the run identity
 * from its accepted launch, not an arbitrary historical run or stale last leg.
 */
export async function waitAndShowHostedResult(
  host: Pick<RunHost, 'snapshot' | 'cancel' | 'notices'>,
  runId: string,
  db: Db,
  flow: NativePromptFlow & NativeChordPort,
  joinCancellation = false,
  stopOnClose = true,
): Promise<string> {
  const waiting = framedFlow(flow, {
    title: stopOnClose ? '/run' : '/activity',
    origin: 'chat',
    stepNames: ['Run', 'Done'],
    progress: 'manual',
  });
  const signal = waiting.begin();
  try {
    const started = host.snapshot();
    const selected = started.active ?? (started.launching ? undefined : started.last);
    if (selected?.runId !== runId) return 'The launched run is no longer available in this view.';
    const viewBack = stopOnClose ? undefined : { onBack: () => flow.cancel() };
    waiting.at(0).busy('Running workflow…', viewBack);
    if (!stopOnClose) waiting.note('Closing this view leaves the workflow running.');
    const reader = createRunHistoryReader(db);
    let nextProgressAt = 0;
    let lastProgress = '';
    const observeProgress = (): void => {
      const now = performance.now();
      if (now < nextProgressAt || signal.aborted) return;
      nextProgressAt = now + 400;
      let progress: ReturnType<typeof workflowProgress>;
      try {
        progress = workflowProgress(reader.listStepSummaries(runId));
      } catch {
        // Discovery of progress must not cancel or settle the run.
        progress = {
          headline: 'Running workflow…',
          note: 'Progress unavailable; the run is still active.',
        };
      }
      const key = JSON.stringify(progress);
      if (key === lastProgress) return;
      lastProgress = key;
      waiting.at(0).busy(progress.headline, viewBack);
      waiting.note(progress.note);
    };
    const cancellationRequested =
      started.active === undefined
        ? false
        : await waitForLeg(
            host,
            signal,
            { runId, leg: selected.leg },
            joinCancellation,
            observeProgress,
            stopOnClose,
          );
    if (signal.aborted)
      return cancellationRequested
        ? 'Workflow stop requested. Its history is available from Home.'
        : 'Workflow result view closed. Its history is available from Home.';
    const finished = host.snapshot();
    const end = finished.last;
    if (
      finished.active !== undefined ||
      finished.launching ||
      end?.runId !== runId ||
      end.leg !== selected.leg
    )
      return 'The launched run is no longer available in this view.';
    const lines = [
      `Run ${flowText(end.runId)}`,
      ...(host.notices.snapshot().length > 0 ? ['Run notices are available with the run.'] : []),
      ...(end.handedOff
        ? ['Open Home to answer the parked run.']
        : ['Open Home for the full run detail.']),
    ];
    waiting.note('');
    if (end.terminal.disposition !== 'completed') {
      await waiting.done({
        message: flowText(end.terminal.headline),
        lines,
        ...(end.terminal.disposition === 'failed' ? { tone: 'failed' as const } : {}),
      });
      return '';
    }
    const rows = resultRows(db, runId);
    const pages = Math.max(1, Math.ceil(rows.length / RESULT_PAGE_SIZE));
    let page = 0;
    while (!signal.aborted) {
      const selection = await waiting.at(1).select({
        message: `${flowText(end.terminal.headline)} · ${page + 1}/${pages}`,
        details: [...rows.slice(page * RESULT_PAGE_SIZE, (page + 1) * RESULT_PAGE_SIZE), ...lines],
        options: [
          ...(page > 0 ? [{ value: 'previous', label: 'Previous page' }] : []),
          ...(page + 1 < pages ? [{ value: 'next', label: 'Next page' }] : []),
          { value: 'close', label: FLOW_CLOSE_LABEL },
        ],
        initialValue: page + 1 < pages ? 'next' : 'close',
      });
      if (selection === 'next') page += 1;
      else if (selection === 'previous') page -= 1;
      else break;
    }
    return '';
  } finally {
    await waiting.end();
  }
}

/** The workflow a standalone chat asks to launch: a reviewed draft keeps its digest and identity; a
 * model-requested run names only a catalog slug, and the launch flow itself shows the file and asks for
 * the confirmation and inputs. */
export interface StandaloneWorkflowTarget {
  readonly slug: string;
  readonly display?: string;
  readonly reviewedReferences?: string | null;
  readonly expectedSourceDigest?: string;
  readonly expectedArtifactIdentity?: import('../run-core/artifact-identity.js').AuthoredLaunchIdentity;
  readonly requireSandboxed?: boolean;
}

/** A standalone chat uses the SAME launch machine and durable run host.
 * Its modal owns the keyboard until the leg settles, so a chat exit/reseat cannot
 * strand a second background producer. Parked work remains in Home's run history. */
export async function launchStandaloneWorkflow(
  target: StandaloneWorkflowTarget,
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
    let runId: string | undefined;
    const message = await launch.open(target.slug, target.display, {
      reviewedReferences: target.reviewedReferences,
      ...(target.expectedSourceDigest === undefined
        ? {}
        : { expectedSourceDigest: target.expectedSourceDigest }),
      ...(target.expectedArtifactIdentity === undefined
        ? {}
        : { expectedArtifactIdentity: target.expectedArtifactIdentity }),
      ...(target.requireSandboxed === undefined
        ? {}
        : { requireSandboxed: target.requireSandboxed }),
      leaveOnBack: true,
      onStarted: (id) => {
        runId = id;
      },
    });
    if (runId === undefined) return message;
    return waitAndShowHostedResult(host, runId, opts.db, opts.flow);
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

/**
 * The `/author` launch: a saved draft carries the digest and artifact identity the confirmation must still
 * match, and a generated one requires sandboxed project scope. It is the same flow as a model-requested run,
 * with those bindings supplied.
 */
export async function launchStandaloneDraft(
  saved: SavedDraft,
  opts: StandaloneAuthoringLaunchOptions,
): Promise<string> {
  return launchStandaloneWorkflow(
    {
      slug: saved.slug,
      display: saved.display,
      expectedSourceDigest: saved.digest,
      expectedArtifactIdentity: saved.identity,
      requireSandboxed: saved.generated,
    },
    opts,
  );
}
