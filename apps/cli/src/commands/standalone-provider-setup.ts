import type { Db, ProviderStore } from '@relavium/db';
import type { ProviderId } from '@relavium/llm';
import type { SessionChatLifetime } from '../chat/session-chat-lifetime.js';
import type { LoadedConfig } from '../config/load.js';
import { applyInvocationDefault } from '../config/invocation-default.js';
import { ConfigError } from '../config/errors.js';
import {
  ConfigSymlinkError,
  ConfigWriteRefusedError,
  prepareGlobalPreferences,
  type PreparedConfigWrite,
  type ConfigWriteResult,
  type ConfigReadObserver,
} from '../config/write.js';
import { providerEndpointContext, type ProviderResolver } from '../engine/providers.js';
import type { StandardEnvKeyPolicy } from '../engine/standard-env-policy.js';
import {
  createProviderSetupCoordinator,
  sampleProviderSetup,
  type ProviderSetupOutcome,
} from '../home/provider-setup.js';
import {
  leftoverSetupNote,
  STARTER_ONCE_NOTICE,
  STARTER_SAVED_NOTICE,
  STARTER_UNCONFIRMED_NOTICE,
} from '../onboarding/setup-notes.js';
import { CliError } from '../process/errors.js';
import type { CliIo } from '../process/io.js';
import type { GlobalOptions } from '../process/options.js';
import type { JobControlLifecycle } from '../render/suspend.js';
import { NativePromptVisibilityRefusedError } from '../render/tui/native-prompt-channel.js';
import type { KeychainStore } from '../secrets/keychain.js';

export interface StandaloneProviderSetupResult extends ProviderSetupOutcome {
  readonly ephemeralDefault?: { readonly model: string; readonly provider: ProviderId };
}
export type PrepareStandaloneProviders = (
  lifetime?: SessionChatLifetime,
  liveDb?: Db,
  configReadObserver?: ConfigReadObserver,
  global?: GlobalOptions,
) => Promise<StandaloneProviderSetupResult>;

/** This mount precedes the normal chat host and borrows no ambient stream or Clack input owner. */
export async function runStandaloneProviderSetup(deps: {
  readonly configReadObserver?: ConfigReadObserver;
  readonly lifetime: SessionChatLifetime;
  readonly loaded: LoadedConfig;
  readonly global: GlobalOptions;
  readonly io: CliIo;
  readonly resolver: ProviderResolver;
  readonly policy: StandardEnvKeyPolicy;
  readonly store: ProviderStore;
  readonly keychain: KeychainStore;
  readonly jobControlLifecycle?: JobControlLifecycle;
}): Promise<StandaloneProviderSetupResult> {
  const { lifetime, io } = deps;
  const owner = lifetime.surface.work;
  owner.assertAdmitting();
  if (
    sampleProviderSetup(deps.resolver).some(({ availability }) => availability.status === 'usable')
  )
    return { status: 'ready', changed: false };
  let setupSignal: AbortSignal | undefined;
  let finalNote: string | undefined;
  let ephemeralDefault: StandaloneProviderSetupResult['ephemeralDefault'];
  let defaultNotice: string | undefined;
  const { runStandaloneNativeFlow } = await import('../render/tui/interactive.js');
  const result = await runStandaloneNativeFlow(
    {
      lifetime,
      io,
      global: deps.global,
      altScreen: deps.loaded.config.altScreen,
      ...(deps.jobControlLifecycle === undefined
        ? {}
        : { jobControlLifecycle: deps.jobControlLifecycle }),
    },
    async ({ ui, flow: nativeFlow, flushVisible }) => {
      const flow = {
        ...nativeFlow,
        begin: () => {
          setupSignal = nativeFlow.begin();
          return setupSignal;
        },
        end: async () => {
          // What the flow left on its card, minus a note that only said what a step was (the first-run sentence, the destination).
          finalNote = leftoverSetupNote(ui.getSnapshot().note);
          await nativeFlow.end();
        },
      };
      const publish = async (
        prepared: PreparedConfigWrite,
        assertAdmitting: () => void,
      ): Promise<ConfigWriteResult> => {
        assertAdmitting();
        if (!prepared.rewriteNeeded) return prepared.publish(assertAdmitting);
        flow.note(
          'Saving preferences rewrites the global config and removes its comments and ordering.',
        );
        const notice = ui.getSnapshot();
        for (;;) {
          try {
            await flushVisible();
          } catch (cause) {
            // Geometry/visibility waits abort with the setup flow; cancellation is not output failure.
            setupSignal?.throwIfAborted();
            throw new CliError('output_unavailable', '', { cause });
          }
          const assertPublication = (): void => {
            assertAdmitting();
            ui.assertVisible(notice);
          };
          try {
            // The writer repeats this exact-card check immediately before rename as well as entry.
            return prepared.publish(assertPublication);
          } catch (cause) {
            if (!(cause instanceof NativePromptVisibilityRefusedError)) throw cause;
            assertAdmitting();
            // A resize/suspend race invalidated the ACK. Wait for the same card to become visible again.
          }
        }
      };
      const coordinator = createProviderSetupCoordinator({
        cwd: deps.global.cwd,
        flow,
        resolver: deps.resolver,
        policy: deps.policy,
        globalConfig: deps.loaded.globalConfig,
        globalConfigPath: deps.loaded.globalConfigPath,
        globalConfigIsDefault: deps.global.configPath === undefined,
        home: deps.loaded.homeDir,
        assertAdmitting: owner.assertAdmitting,
        credentialSurface: 'standalone-chat',
        endpointContext: (id) => providerEndpointContext(deps.resolver, id),
        publishPreference: publish,
        ...(deps.configReadObserver === undefined
          ? {}
          : { configReadObserver: deps.configReadObserver }),
        wizard: {
          store: deps.store,
          keychain: deps.keychain,
          io,
          workOwner: owner,
          writeDefaultModel: async (model, provider, admit, runWrite = (prepared) => prepared) => {
            const assertAdmitting = (): void => {
              owner.assertAdmitting();
              setupSignal?.throwIfAborted();
              admit?.();
            };
            for (;;) {
              try {
                assertAdmitting();
                const prepared = prepareGlobalPreferences(
                  { defaultModel: model, defaultProvider: provider },
                  deps.loaded.homeDir,
                  deps.global.configPath === undefined ? undefined : deps.loaded.globalConfigPath,
                  deps.configReadObserver,
                  deps.global.cwd,
                );
                // The setup run's view of its own writes: a config it created a moment before draws no rewrite notice (W7 item 5).
                const saved = await publish(runWrite(prepared), assertAdmitting);
                defaultNotice =
                  saved.durability === 'unconfirmed'
                    ? STARTER_UNCONFIRMED_NOTICE
                    : STARTER_SAVED_NOTICE;
                return { kind: 'saved', durability: saved.durability };
              } catch (cause) {
                assertAdmitting();
                if (!(cause instanceof ConfigError) && !(cause instanceof ConfigWriteRefusedError))
                  throw cause;
                const refused = cause instanceof ConfigWriteRefusedError;
                flow.note(
                  cause instanceof ConfigSymlinkError
                    ? 'Config is a symbolic link. Edit it manually or replace it with a regular file.'
                    : 'Provider source is ready, but the default could not be saved.',
                );
                const choice = await flow.select({
                  message: 'How would you like to continue?',
                  options: [
                    ...(refused ? [] : [{ value: 'retry', label: 'Retry saving' }]),
                    { value: 'once', label: `Use ${model} for this invocation only` },
                    { value: 'cancel', label: 'Cancel' },
                  ],
                });
                if (choice === 'retry') continue;
                if (choice === 'once') {
                  assertAdmitting();
                  ephemeralDefault = { model, provider };
                  defaultNotice = STARTER_ONCE_NOTICE;
                  flow.note(STARTER_ONCE_NOTICE);
                  return { kind: 'ephemeral' };
                }
                flow.cancel();
                return { kind: 'cancelled' };
              }
            }
          },
        },
      });
      return await coordinator.run('automatic');
    },
  );
  const notice = saidOnce([result.notice, defaultNotice, finalNote]);
  if (notice !== '') {
    owner.assertAdmitting();
    await io.writeErrAcknowledged(`${notice}\n`);
  }
  return { ...result, ...(ephemeralDefault === undefined ? {} : { ephemeralDefault }) };
}

/**
 * The parts of the notice a setup leaves behind, in order, each fact said once: an empty part and a repeat go, and so does a part that another
 * part already contains (a granted source's outcome carries the starter default's sentence, and the writer that chose it speaks the same one).
 */
function saidOnce(parts: readonly (string | undefined)[]): string {
  const said = [
    ...new Set(parts.filter((part): part is string => part !== undefined && part !== '')),
  ];
  return said
    .filter((part) => !said.some((other) => other !== part && other.includes(part)))
    .join(' ');
}

/** Shared model precedence with Home; provider-source authority is independent. */
export const applyStandaloneDefault = applyInvocationDefault;
