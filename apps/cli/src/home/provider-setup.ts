import { createModelDiagnosticStore } from '@relavium/db';
import { keyToken } from '../render/tui/legend.js';
import {
  diagnosticSummary,
  PRIOR_CHECK,
  nativeCheckTarget,
  runNativeCheck,
  UNBOUNDED_CHECK,
  type DiagnosticHost,
} from '../providers/model-diagnostic.js';
import { readFileSync } from 'node:fs';

import type { BuiltInProviderId } from '@relavium/llm';
import { GlobalConfigSchema, type GlobalConfig } from '@relavium/shared';

import { ConfigError } from '../config/errors.js';
import { loadConfigFile } from '../config/load.js';
import {
  ConfigWriteRefusedError,
  globalConfigPath,
  prepareFirstRunSetupSkipped,
  prepareKeychainUnavailableAcknowledged,
  prepareStandardEnvKeyConsent,
  type ConfigWriteResult,
  type PreparedConfigWrite,
  type ConfigReadObserver,
} from '../config/write.js';
import {
  KNOWN_PROVIDER_IDS,
  KNOWN_PROVIDERS,
  providerKeyAvailability,
  providerKeyAvailabilityMessage,
  providerRowHint,
  type ProviderResolver,
} from '../engine/providers.js';
import { modelChange, ModelChoiceChangedError } from '../popups/model-confirmation.js';
import { selectableForChat } from '../engine/model-catalog-view.js';
import type { ModelCatalogPort } from '../engine/model-catalog-port.js';
import type { StandardEnvKeyPolicy } from '../engine/standard-env-policy.js';
import {
  FIRST_RUN_SENTENCE,
  runNativeSetup,
  scrubSetupText,
  type NativeSetupResult,
  type OnboardingDeps,
  type OnboardingDefaultResult,
  type SetupPrompts,
  type SetupStages,
} from '../onboarding/wizard.js';
import {
  CONFIG_REWRITTEN_LINE,
  FIRST_RUN_NOTE_TITLE,
  SETUP_NEXT_STEP,
  STANDALONE_SAMPLE,
  SETUP_SKIP_NOT_SAVED,
  setupClosedNotice,
  setupSkippedNotice,
  type SetupSurface,
} from '../onboarding/setup-notes.js';
import { ProviderRouteAdmissionError } from '../providers/approved-route.js';
import { hasConnectedRoute, isSavedConnection } from '../providers/connection-inventory.js';
import { removeNativeProviderKey } from '../providers/native-provider-key.js';
import { KeychainUnavailableError } from '../secrets/keychain.js';
import {
  NATIVE_PROMPT_BACK,
  promptSection,
  type NativePromptFlow,
  type NativeChordPort,
} from '../render/tui/native-prompt-channel.js';
import { SAMPLE_ROW, sampleFlow, type SampleExit } from './sample-flow.js';
import { framedFlow, type FramedDone, type FramedFlow } from './framed-flow.js';
import {
  ADD_LOCAL_PROVIDER,
  BROWSE_CATALOG_PROVIDERS,
  MANAGE_PROVIDER_CONNECTIONS,
  PROVIDER_CONNECTION_OPTIONS,
  type createPortableProviderSetup,
} from './portable-provider-setup.js';
import {
  CANCELLED,
  consent,
  unavailable,
  type Back,
  type Observation,
  type ProviderSetupOutcome,
  type SetupRun,
  type StepExit,
} from './provider-setup-steps.js';

export { consentMessage, type ProviderSetupOutcome } from './provider-setup-steps.js';

function modelDefaultMessage(
  result: Exclude<OnboardingDefaultResult, { kind: 'cancelled' }>,
): string {
  if (result.kind === 'ephemeral') return 'Model selected for this invocation.';
  return result.durability === 'confirmed'
    ? 'Default model saved.'
    : 'The default model was saved, but persistence after a crash is unconfirmed.';
}

export interface ProviderSetupDeps {
  readonly configReadObserver?: ConfigReadObserver;
  readonly cwd?: string;
  readonly flow: NativePromptFlow;
  readonly credentialSurface?: SetupSurface;
  readonly resolver: ProviderResolver;
  readonly policy: StandardEnvKeyPolicy;
  readonly globalConfig: GlobalConfig | undefined;
  readonly globalConfigPath: string;
  /** False for an explicit --config, even when its spelling equals the canonical path. */
  readonly globalConfigIsDefault?: boolean;
  readonly home: string;
  readonly assertAdmitting: () => void;
  readonly endpointContext: (id: BuiltInProviderId) => string;
  /** Paint any rewrite notice before calling publish; return its result even after a late cancellation. */
  readonly publishPreference: (
    prepared: PreparedConfigWrite,
    assertAdmitting: () => void,
  ) => Promise<ConfigWriteResult>;
  readonly wizard: Omit<OnboardingDeps, 'resolver' | 'initialProvider'>;
  readonly references?: (provider: string) => string;
  readonly archiveNativeConnection?: (id: BuiltInProviderId) => void;
  readonly diagnostics?: DiagnosticHost;
  readonly nativeModels?: Pick<ModelCatalogPort, 'load' | 'refreshNative'> & {
    readonly saveDefault: (
      model: string,
      provider: BuiltInProviderId,
      assertAdmitting: () => void,
    ) => Promise<OnboardingDefaultResult>;
  };
  readonly portable?: ReturnType<typeof createPortableProviderSetup>;
  /**
   * Draw the setup as the Home's `/providers` POPUP (ADR-0148 §1, ADR-0146 §6): the rail `Provider · Key · Done`, `Esc` steps back, a persistent
   * Done step, the environment-key consent's `Use it` guarded, the words of the popup. Absent ⇒ the CARD: the stand-alone chat's pre-chat mount,
   * which has no popup slot (a framed prompt would draw nothing there and every key would be dropped as unseen), keeps its card and its words.
   */
  readonly popup?: boolean;
  readonly sample?: NativeChordPort & {
    readonly plain: boolean;
    readonly cached: () => readonly Observation[];
  };
  /**
   * Remember an `Esc` skip of the AUTOMATIC first run beyond the process (ADR-0146 §6, ruled 2026-11-24): the Home's. The stand-alone chat
   * never writes one (it opens its setup only when no provider is usable, and a chat cannot start without one).
   */
  readonly rememberSkip?: boolean;
}

/** The popup's top edge when the person opened it: the command's name. */
export const PROVIDERS_POPUP_TITLE = '/providers';
/**
 * The top edge of the automatic first run (ADR-0146 §6, the frame of MVP-11 §4.12): what it is for, since nobody typed a command. It is the
 * same flow and the same words as `/providers` otherwise ("one first screen, not two").
 */
export const FIRST_RUN_POPUP_TITLE = 'Connect a provider';
/** What the key prompt's legend says `Enter` does (O9): it checks the key with the provider. A product constant. */
export const KEY_STEP_ENTER_VERB = 'check';
/**
 * What `Esc` says on the automatic first run's step that has nothing before it, whose step back IS the skip (ADR-0146 §6, MVP-11 §4.12: the
 * first card's footer reads `Esc skip setup`). A product constant. A remembered skip says the rest in its one notification
 * ({@link setupSkippedNotice}: `Setup skipped · reopen in /providers`).
 */
export const FIRST_STEP_ESCAPE_VERB = 'skip setup';
/** The popup's rail (ADR-0146 §6: `Provider · Key · Done`, `step 2 of 3`). */
export const PROVIDER_STEP_NAMES: readonly string[] = ['Provider', 'Key', 'Done'];
/** The rail's `Key` step ({@link PROVIDER_STEP_NAMES}). */
const KEY_STEP = 1;

export function keyCheckTimedOut(cause: unknown): boolean {
  return (
    cause instanceof Error &&
    (cause.name === 'TimeoutError' || ('code' in cause && cause.code === 'ETIMEDOUT'))
  );
}

function setupRemedy(cause: unknown): string | undefined {
  if (keyCheckTimedOut(cause)) return 'Connection status unavailable. Retry from /doctor.';
  if (cause instanceof KeychainUnavailableError)
    return 'Unlock the OS keychain, then choose this connection again.';
  if (cause instanceof ConfigError || cause instanceof ConfigWriteRefusedError)
    return 'Check the settings file. Earlier changes may already be saved.';
  return undefined;
}

/** Sample only when setup opens or a user requests a retry; never poll during rendering. */
export function sampleProviderSetup(resolver: ProviderResolver): readonly Observation[] {
  return KNOWN_PROVIDER_IDS.map((id) => ({
    id,
    availability: providerKeyAvailability(resolver, id),
  }));
}

/**
 * The popup's steps for the key setup (the `Provider` step's prompts, the `Key` step's, the Done step), or none on a card. `exit` is how the
 * step the setup opens on is left: on the automatic first run it is the skip, and the prompt that has nothing before it says so (`Which
 * provider?`, or the key itself when `keyFirst`: a custom endpoint refused the environment key, so the setup asks for a key at once).
 */
function setupStages(
  framed: FramedFlow | undefined,
  exit: StepExit,
  keyFirst: boolean,
  done: (done: FramedDone) => Promise<void>,
  preflight: boolean,
): { readonly stages?: SetupStages } {
  if (framed === undefined) return {};
  const skip = exit === 'skip' ? { escapeVerb: FIRST_STEP_ESCAPE_VERB } : {};
  const key = { exitLabel: 'close', enterVerb: preflight ? KEY_STEP_ENTER_VERB : 'save' };
  return {
    stages: {
      provider: framed.at(0, skip),
      key: framed.at(KEY_STEP, key),
      ...(keyFirst && exit === 'skip'
        ? { keyPrompt: framed.at(KEY_STEP, { ...key, ...skip }) }
        : {}),
      done,
    },
  };
}

/**
 * How the automatic run's first step is left: on the first run's popup its step back is the skip; a card leaves (`Esc` there always did).
 */
function firstStepExit(framed: boolean, firstRun: boolean): StepExit {
  if (!framed) return 'cancel';
  return firstRun ? 'skip' : 'back';
}

/**
 * The run's own view of its global config writes (MVP-11 unit 6, W7 item 5). A config this run CREATED (absent when its write was prepared) and
 * that is still byte for byte what the run left in it holds nothing a person wrote, so a later write of the same run (the starter default after
 * a granted consent) removes no comment and no order of theirs: it is published with no rewrite notice. A config that existed before the run
 * keeps the notice on every write, as does one another writer changed since; one changed after such a write was prepared is refused before it
 * is renamed over (a config fault, as a target that changed always is), never rewritten unannounced. `target` is the file the writes go to.
 *
 * What the run left is the text ITS write produced (`PreparedConfigWrite.text`), never a read-back after the rename: another writer landing
 * between that rename and a read would be adopted as the run's own, and the next write onto their file would skip the notice (SE-L2).
 * `rewrote` says whether a write of the run was published over a config that existed and was not the run's own (its notice was drawn): the
 * Done step keeps that fact (CO-1). A write that was refused, cancelled or never made sets nothing.
 */
function createRunWrites(target: string): {
  readonly view: (prepared: PreparedConfigWrite) => PreparedConfigWrite;
  readonly rewrote: () => boolean;
} {
  /** What the run's own write put in a config it created; `undefined` while it created none. */
  let created: string | undefined;
  let rewrote = false;
  const read = (): string | undefined => {
    try {
      return readFileSync(target, 'utf8');
    } catch {
      return undefined;
    }
  };
  return {
    view: (prepared) => {
      const expected = created;
      const ours = expected !== undefined && read() === expected;
      const rewrite = prepared.rewriteNeeded && !ours;
      return {
        rewriteNeeded: rewrite,
        ...(prepared.text === undefined ? {} : { text: prepared.text }),
        publish: (assertAdmitting) => {
          const result = prepared.publish(() => {
            assertAdmitting?.();
            if (ours && read() !== expected)
              throw new ConfigError(target, 'changed before writing; prepare the write again.');
          });
          if (rewrite) rewrote = true;
          else if (prepared.text !== undefined) created = prepared.text;
          return result;
        },
      };
    },
    rewrote: () => rewrote,
  };
}

/**
 * The Done step's lines with the rewrite's fact ({@link CONFIG_REWRITTEN_LINE}, CO-1) when a write of the run rewrote a config that existed:
 * once, before the next step a connected setup names (the last line), else last.
 */
function withRewriteLine(done: FramedDone, rewrote: boolean): FramedDone {
  if (!rewrote) return done;
  const lines = done.lines ?? [];
  const at = lines.indexOf(SETUP_NEXT_STEP);
  const placed =
    at < 0
      ? [...lines, CONFIG_REWRITTEN_LINE]
      : [...lines.slice(0, at), CONFIG_REWRITTEN_LINE, ...lines.slice(at)];
  return { ...done, lines: placed };
}

/** The flow handed to the key setup, which records the note it COMMITTED (a fact, kept as the host's notice), as well as drawing it. */
function capturingCommitted(flow: NativePromptFlow): {
  readonly flow: NativePromptFlow;
  readonly committed: () => string | undefined;
} {
  let committed: string | undefined;
  return {
    flow: {
      ...flow,
      committedNote: (message, title) => {
        committed = title === undefined ? message : `${title}: ${message}`;
        if (flow.committedNote !== undefined) flow.committedNote(message, title);
        else flow.note(message, title);
      },
    },
    committed: () => committed,
  };
}

/** What the key setup came to, as the coordinator's outcome (`Back` when it stepped back with no step before it in the setup). */
function keyedOutcome(
  result: NativeSetupResult,
  committed: string | undefined,
  aborted: boolean,
): ProviderSetupOutcome | Back {
  if (result.kind === 'back') return NATIVE_PROMPT_BACK;
  if (committed !== undefined) return { status: 'ready', changed: true, notice: committed };
  if (result.kind === 'finished' && result.stored)
    return {
      status: 'ready',
      changed: true,
      ...(result.notice === undefined ? {} : { notice: result.notice }),
    };
  // A skip (the first step's `Esc`, `Skip setup`) is the person leaving, as a cancel is; anything else that stored nothing is incomplete.
  return {
    status: aborted || result.kind === 'skipped' ? 'cancelled' : 'incomplete',
    changed: true,
  };
}

/** One coordinator per invocation; the policy and acknowledged state survive Home rebuilds. */
export function createProviderSetupCoordinator(deps: ProviderSetupDeps): {
  /**
   * `intro` is a note for the card itself (a host's reason for opening it): shown from the first row of the setup, where a person who is looking
   * at the setup can read it, and replaced by the notes of the steps that follow.
   */
  readonly sample: () => Promise<SampleExit>;
  readonly run: (
    mode: 'automatic' | 'explicit',
    intro?: string,
    preferredProvider?: string,
    catalogUpdateRoute?: string,
  ) => Promise<ProviderSetupOutcome>;
} {
  const reminder = {
    acknowledged: deps.globalConfig?.preferences?.keychain_unavailable_acknowledged === true,
  };
  const isDefault =
    deps.globalConfigIsDefault ?? deps.globalConfigPath === globalConfigPath(deps.home);
  const targetPath = isDefault ? undefined : deps.globalConfigPath;
  const hasSavedDefault = () => {
    try {
      return (
        loadConfigFile(deps.globalConfigPath, GlobalConfigSchema)?.preferences?.default_model !==
        undefined
      );
    } catch (error) {
      if (!(error instanceof ConfigError)) throw error;
      return true;
    }
  };

  const surface = deps.credentialSurface ?? 'home';
  const popup = deps.popup === true;

  /**
   * The popup frame of one run (its title and origin, the rail, the Done step), or none for a card. Every step's `Ctrl+C` closes it. The
   * automatic first run is titled for what it is and its top edge says `first run` (OB-5a); a `/providers` the person opened is `from Home`.
   */
  const frameFor = (firstRun: boolean): FramedFlow | undefined => {
    if (!popup) return undefined;
    const title = () => {
      if (!firstRun) return PROVIDERS_POPUP_TITLE;
      return deps.sample ? 'Get started' : FIRST_RUN_POPUP_TITLE;
    };
    return framedFlow(deps.flow, {
      title: title(),
      origin: firstRun ? 'first-run' : 'home',
      stepNames: deps.sample ? ['Setup'] : PROVIDER_STEP_NAMES,
      progress: 'manual',
      exitLabel: 'close',
    });
  };

  /**
   * Remember an `Esc` skip (ADR-0146 §6) after the setup's own flow has ended, as the one line the host shows. Only a person with NO global
   * config is remembered: the file is created with the one key, and nothing else is lost. A config that exists is never rewritten for a skip
   * (C-F3: a hand-made one would lose its comments and its order, with no way to decline): the skip is not remembered, the config stays as it
   * is, byte for byte, and the line says the popup opens again next launch, as for a write that fails.
   */
  function rememberSkip(): string {
    try {
      deps.assertAdmitting();
      const prepared = prepareFirstRunSetupSkipped(
        deps.home,
        targetPath,
        deps.configReadObserver,
        deps.cwd,
      );
      if (prepared.rewriteNeeded) return SETUP_SKIP_NOT_SAVED;
      if (prepared.publish(deps.assertAdmitting).durability !== 'confirmed')
        return SETUP_SKIP_NOT_SAVED;
      return setupSkippedNotice(surface);
    } catch (err) {
      if (err instanceof ConfigError || err instanceof ConfigWriteRefusedError)
        return SETUP_SKIP_NOT_SAVED;
      throw err;
    }
  }

  /** The file the setup's config writes go to. */
  const target = targetPath ?? globalConfigPath(deps.home);

  /**
   * The global config writes of one run, against the host's target, each passed through the run's own view of its writes (`view`: a write
   * onto the config the run created a moment before draws no rewrite notice).
   */
  const writes = (
    assertAdmitting: () => void,
    view: (prepared: PreparedConfigWrite) => PreparedConfigWrite,
  ): SetupRun['writes'] => ({
    consent: (id) =>
      prepareStandardEnvKeyConsent(id, deps.home, targetPath, deps.configReadObserver, deps.cwd),
    keychainAcknowledged: () =>
      prepareKeychainUnavailableAcknowledged(
        true,
        deps.home,
        targetPath,
        deps.configReadObserver,
        deps.cwd,
      ),
    publish: (prepared) => deps.publishPreference(view(prepared), assertAdmitting),
    writeDefaultModel: (model, provider, admit) =>
      deps.wizard.writeDefaultModel(
        model,
        provider,
        () => {
          admit?.();
          if (hasSavedDefault())
            throw new ConfigError(deps.globalConfigPath, 'already has a default model.');
        },
        view,
      ),
  });

  async function openingFailure(
    error: unknown,
    mode: 'automatic' | 'explicit',
  ): Promise<ProviderSetupOutcome> {
    const remedy = setupRemedy(error);
    const frame = frameFor(mode === 'automatic');
    if (remedy === undefined || frame === undefined) throw error;
    frame.begin();
    try {
      await frame.fail(0, 'Setup could not finish.', remedy);
      return { status: 'incomplete', changed: false };
    } finally {
      await frame.end();
    }
  }
  async function run(
    mode: 'automatic' | 'explicit',
    intro?: string,
    preferredProvider?: string,
    catalogUpdateRoute?: string,
  ): Promise<ProviderSetupOutcome> {
    deps.assertAdmitting();
    const offer = popup ? deps.sample : undefined;
    let observations: readonly Observation[];
    let firstUsable: boolean;
    const hasUsableConnection = () =>
      observations.some(({ availability }) => availability.status === 'usable') ||
      (deps.portable?.list().some(hasConnectedRoute) ?? false);
    try {
      observations =
        mode === 'automatic' && offer !== undefined
          ? offer.cached()
          : sampleProviderSetup(deps.resolver);
      firstUsable = !hasUsableConnection();
    } catch (error) {
      return openingFailure(error, mode);
    }
    if (mode === 'automatic' && !firstUsable) return { status: 'ready', changed: false };
    /**
     * The automatic first run (ADR-0146 §6): titled for what it is, its first step's `Esc` is the skip (remembered on the Home), and only it
     * announces how it ended.
     */
    const firstRun = mode === 'automatic' && firstUsable;
    const framed = frameFor(firstRun);
    const flow: NativePromptFlow = framed ?? deps.flow;
    /** The prompts of the `Provider` step: the list, the consent, the keychain step, a recovery, an action. */
    const entry: SetupPrompts = framed?.at(0) ?? deps.flow;
    /** The same step's prompts where `Esc` is the first run's skip: the legend says `Esc skip setup`. */
    const skipEntry: SetupPrompts =
      framed?.at(0, { escapeVerb: FIRST_STEP_ESCAPE_VERB }) ?? deps.flow;
    /**
     * What `Esc` does on a prompt of the popup's first step other than the explicit list, and on the prompts reached from that list: it steps
     * back, so the channel tells it from `Ctrl+C`, which leaves. Reached from the list it returns there (`fromList`); on the automatic first
     * run, where there is nothing before it, the step back is the SKIP (`first`; S3: `Ctrl+C` there leaves with nothing remembered). A card has
     * no step back.
     */
    const fromList: StepExit = framed === undefined ? 'cancel' : 'back';
    const first = firstStepExit(framed !== undefined, firstRun);
    const runWrites = createRunWrites(target);
    /** The popup's Done step, keeping the fact of a rewrite when a write of this run rewrote a config that existed (CO-1). */
    const showDone = async (done: FramedDone): Promise<void> => {
      await framed?.done(withRewriteLine(done, runWrites.rewrote()));
    };
    const startFlow = () => {
      const signal = flow.begin();
      if (intro !== undefined) flow.note(intro);
      else if (surface === 'standalone-chat') flow.note(STANDALONE_SAMPLE, FIRST_RUN_NOTE_TITLE);
      return signal;
    };
    const signal = startFlow();

    let assertCatalogSetup: (() => void) | undefined;
    const assertAdmitting = (): void => {
      deps.assertAdmitting();
      signal.throwIfAborted();
      assertCatalogSetup?.();
    };
    /** The person skipped the automatic first run (its first step's `Esc`, or `Skip setup`): remembered after the flow, for the Home. */
    let personSkipped = false;
    let sampleOnly = false;
    /**
     * The one line the host shows after an automatic first run that ended with no key and no word of its own (ADR-0146 §6): a skip says
     * whether it was remembered ({@link rememberSkip}); a run that was left (`Ctrl+C`, an `Esc` that arrived before the popup appeared, a `Not
     * now`, the keychain step's `Not now`) says it opens again next launch, because nothing was written. Only the first run that opened BY ITSELF speaks: closing a `/providers` the person
     * opened (or the one the doctor handed off to) says nothing (O13, the residue rule).
     */
    const closing = (outcome: ProviderSetupOutcome): ProviderSetupOutcome => {
      if (sampleOnly && !personSkipped && !outcome.changed) return { ...outcome, sampleOnly: true };
      if (!firstRun || outcome.status === 'ready') return outcome;
      if (personSkipped)
        return {
          status: outcome.status,
          changed: outcome.changed,
          notice: deps.rememberSkip === true ? rememberSkip() : setupClosedNotice(surface),
        };
      if (outcome.notice !== undefined || outcome.status !== 'cancelled') return outcome;
      return { ...outcome, notice: setupClosedNotice(surface) };
    };
    /**
     * A key typed while the keychain is down would be checked against the provider and then lost (G19), so every road to the key prompt
     * stops at the keychain card instead. The health is the keychain's, not one provider's, so the gate is here and not on one card: the
     * env-consent card, the usable card and the custom-endpoint note all reach the prompt through `manual`.
     */
    const keychainDown = (): boolean =>
      observations.some(({ availability }) => availability.keychainHealth === 'unavailable');

    /**
     * The key step (the native setup) for `id`, or the provider list when none is given. `exit` is how its first prompt is left: back to the
     * step that opened it (the default), or, on the automatic first run where it is the first step, the skip.
     */
    async function manual(
      id?: BuiltInProviderId,
      exit: StepExit = fromList,
    ): Promise<ProviderSetupOutcome | Back> {
      assertAdmitting();
      if (id !== undefined && deps.resolver.endpointCurrent?.(id) === false) {
        flow.note('This API address changed. Reopen Relavium before entering a key.');
        return NATIVE_PROMPT_BACK;
      }
      const down = keychainDown()
        ? (id ??
          observations.find(({ availability }) => availability.keychainHealth === 'unavailable')
            ?.id)
        : undefined;
      if (down !== undefined) return unavailable(steps, down, exit);
      const capture = capturingCommitted(flow);
      const result = await runNativeSetup(
        {
          ...deps.wizard,
          writeDefaultModel: steps.writes.writeDefaultModel,
          resolver: deps.resolver,
          ...(id === undefined ? {} : { initialProvider: id }),
        },
        {
          flow: capture.flow,
          signal,
          assertAdmitting,
          endpointContext: deps.endpointContext,
          selectStarterDefault: !hasUsableConnection() && !hasSavedDefault(),
          surface,
          ...setupStages(
            framed,
            exit,
            id !== undefined,
            showDone,
            deps.wizard.validate !== undefined,
          ),
        },
      );
      if (result.kind === 'skipped' && firstRun) personSkipped = true;
      return keyedOutcome(result, capture.committed(), signal.aborted);
    }

    /** The run as the consent and keychain steps read it (`provider-setup-steps.ts`). */
    const steps: SetupRun = {
      mode,
      selectStarterDefault: firstUsable && !hasSavedDefault(),
      firstRun,
      popup,
      ...(offer
        ? { destination: (id: BuiltInProviderId) => scrubSetupText(deps.endpointContext(id)) }
        : {}),
      surface,
      signal,
      flow,
      prompts: entry,
      skipPrompts: skipEntry,
      admit: assertAdmitting,
      policy: deps.policy,
      writes: writes(assertAdmitting, runWrites.view),
      finish: async (outcome, done, interrupted) => {
        if (framed === undefined) return outcome;
        if (signal.aborted)
          return { status: outcome.status, changed: outcome.changed, notice: interrupted };
        // No key was entered on this road (a source granted, a keychain remembered): the rail does not tick the `Key` step.
        await showDone({ ...done, skipped: [KEY_STEP] });
        return { status: outcome.status, changed: outcome.changed };
      },
      manual,
      keychainDown,
      resample: () => {
        observations = sampleProviderSetup(deps.resolver);
        return observations;
      },
      reminder,
    };

    /** The row the person picked in the explicit list; `undefined` when they closed it, or the row is gone. */
    const pickFromList = (previous: string | undefined) => {
      const connections = deps.portable?.list() ?? [];
      const prompts = firstRun ? skipEntry : entry;
      const native = observations.filter(
        ({ id, availability }) =>
          deps.portable === undefined ||
          id === preferredProvider ||
          availability.status === 'repair-required' ||
          availability.status === 'ineligible-custom-endpoint' ||
          (availability.status === 'unavailable' && offer !== undefined) ||
          availability.status === 'usable' ||
          availability.status === 'present-standard-not-allowed' ||
          deps.wizard.store.get(id)?.apiKeyKeychainRef !== undefined,
      );
      const connected = connections.filter(hasConnectedRoute);
      const hasActive =
        connected.length > 0 || native.some(({ availability }) => availability.status === 'usable');
      const pendingEnvironmentProvider = hasActive
        ? undefined
        : native.find(({ availability }) => availability.status === 'present-standard-not-allowed')
            ?.id;
      const sample =
        offer === undefined || hasActive
          ? []
          : [
              {
                value: SAMPLE_ROW,
                label: 'Try a sample workflow',
                hint: 'No account or key needed',
              },
            ];
      const selected =
        previous ??
        preferredProvider ??
        (firstRun && offer !== undefined
          ? SAMPLE_ROW
          : (pendingEnvironmentProvider ?? needsReview()));
      function needsReview() {
        return !hasActive && offer !== undefined
          ? native.find(({ availability }) => availability.status !== 'missing')?.id
          : undefined;
      }
      const nativeOption = ({ id, availability }: Observation) => ({
        value: id,
        label: KNOWN_PROVIDERS[id].displayName,
        hint:
          offer !== undefined && availability.status === 'present-standard-not-allowed'
            ? 'Key found · Review source'
            : providerRowHint(availability),
      });
      const activeNative =
        deps.portable === undefined
          ? native
          : native.filter(({ availability }) => availability.status === 'usable');
      const needsAttention =
        deps.portable === undefined
          ? []
          : native.filter(({ availability }) => availability.status !== 'usable');
      const saved = connections.filter(isSavedConnection);
      const attention = saved.filter(
        ({ name, state, routes }) =>
          state !== 'removed' &&
          (name === preferredProvider || (state === 'enabled' && routes.length > 0)),
      );
      const attentionNames = new Set(attention.map(({ name }) => name));
      const managed = saved.filter(({ name }) => !attentionNames.has(name));
      const attentionOptions = [
        ...needsAttention.map(nativeOption),
        ...attention.map(({ name, displayName }) => ({
          value: name,
          label: displayName,
          hint: 'Review this connection',
        })),
      ];
      const showSections = popup && deps.portable !== undefined;
      const connectedOptions = [
        ...activeNative.map(({ id, availability }) => ({
          ...nativeOption({ id, availability }),
          ...(showSections && availability.status === 'usable'
            ? {
                hint:
                  availability.source.kind === 'keychain' ? 'Saved API key' : 'Configured API key',
              }
            : {}),
        })),
        ...connected.map(({ name, displayName, routes }) => {
          const activeRoutes = routes.filter(({ access }) => access !== undefined);
          const access = activeRoutes[0]?.access;
          return {
            value: name,
            label: displayName,
            hint:
              activeRoutes.length > 1
                ? `${activeRoutes.length} connected routes`
                : access === 'environment'
                  ? 'Environment API key'
                  : access === 'keyless'
                    ? 'Local server · No API key'
                    : 'Saved API key',
          };
        }),
      ];
      if (showSections) connectedOptions.sort((a, b) => a.label.localeCompare(b.label, 'en'));
      const addOptions = [
        {
          value: BROWSE_CATALOG_PROVIDERS,
          label: 'Add from catalog',
          hint: 'Connect a hosted provider',
        },
        {
          value: ADD_LOCAL_PROVIDER,
          label: 'Connect a local server',
          hint: 'Find a server on this device',
        },
      ];
      const managementOptions = [
        ...(deps.diagnostics === undefined || firstRun
          ? []
          : [
              {
                value: ':diagnostics',
                label: 'Diagnostic usage',
                hint: 'Review recent model checks',
              },
            ]),
        ...(managed.length === 0
          ? []
          : [
              {
                value: MANAGE_PROVIDER_CONNECTIONS,
                label: 'Manage saved connections',
                hint: `${managed.length} ${managed.length === 1 ? 'connection' : 'connections'} to review`,
              },
            ]),
        {
          value: PROVIDER_CONNECTION_OPTIONS,
          label: 'Other connection options',
          hint: 'Custom address, import or catalog update',
        },
      ];
      // The skip consequence belongs to this list. A preceding step may
      // already own the channel note (for example a draft was saved).
      const disclosure =
        offer === undefined
          ? FIRST_RUN_SENTENCE
          : `${keyToken('Esc')} skips setup. Saved only for a new config. Setup may reopen.`;
      const setupPrompt = () => {
        if (offer !== undefined && sample.length) return 'Try a workflow or connect a provider';
        if (popup) return 'Which provider?';
        return 'Providers';
      };
      return prompts.select({
        ...(firstRun ? { fallbackNote: FIRST_RUN_NOTE_TITLE, details: [disclosure] } : {}),
        message: setupPrompt(),
        options: showSections
          ? [
              ...sample,
              ...promptSection('Connected', connectedOptions),
              ...promptSection('Needs attention', attentionOptions),
              ...promptSection('Add a connection', addOptions),
              ...promptSection('Manage', managementOptions),
            ]
          : [
              ...sample,
              ...connectedOptions,
              ...attentionOptions,
              ...(deps.portable === undefined ? [] : [...addOptions, ...managementOptions]),
            ],
        ...(selected === undefined ? {} : { initialValue: selected }),
        ...(firstRun ? { escape: 'back' as const } : {}),
      });
    };

    /** An environment source that is present and not yet allowed, by whether the person already said `Not now` to it this process. */
    const standardSources = (deferred: boolean): Observation[] =>
      observations.filter(
        ({ id, availability }) =>
          availability.status === 'present-standard-not-allowed' &&
          deps.policy.isDeferred(id) === deferred,
      );

    /** The row the automatic offer works on: a source awaiting consent, else the first that needs a word said about it, else the first. */
    const firstNeedingAttention = (): Observation | undefined =>
      standardSources(false)[0] ??
      observations.find(
        ({ availability }) => availability.status === 'ineligible-custom-endpoint',
      ) ??
      observations.find(({ availability }) => availability.status === 'unavailable') ??
      observations[0];

    /** A keychain that is down: the automatic offer of a person who already acknowledged it only says how to retry; any other asks. */
    const settleKeychainDown = async (
      id: BuiltInProviderId,
      exit: StepExit,
    ): Promise<ProviderSetupOutcome | Back> => {
      if (mode === 'automatic' && reminder.acknowledged && !offer)
        return {
          status: 'deferred',
          changed: false,
          notice:
            deps.credentialSurface === 'standalone-chat'
              ? 'Keychain is unavailable. Restart this chat to retry setup.'
              : 'Keychain is unavailable. Open /providers to retry.',
        };
      return await unavailable(steps, id, exit);
    };

    const diagnosticHistory = async (host: DiagnosticHost) => {
      const history = createModelDiagnosticStore(host.db);
      let page = 0;
      for (;;) {
        const { rows, more } = history.history(page);
        if (rows.length === 0) {
          flow.note('No model tests recorded. Saving or listing a connection runs no test.');
          return;
        }
        const selected = await entry.select({
          message: 'Diagnostic usage',
          details: [`Model checks · unresolved first · page ${page + 1}`],
          options: [
            ...rows.map((row) => ({
              value: row.id,
              label: scrubSetupText(`${row.provider} · ${row.model}`),
              hint: scrubSetupText(diagnosticSummary(row)),
            })),
            ...(page > 0 ? [{ value: ':previous', label: 'Previous checks' }] : []),
            ...(more ? [{ value: ':next', label: 'More checks' }] : []),
          ],
          escape: 'back',
        });
        if (selected === ':previous' || selected === ':next') {
          page += selected === ':previous' ? -1 : 1;
          continue;
        }
        const row = rows.find((item) => item.id === selected);
        if (row === undefined) return;
        const action = await entry.select({
          message: scrubSetupText(`${row.provider} · ${row.model}`),
          details: [
            `${new Date(row.startedAt).toISOString()} · ${row.operation}`,
            scrubSetupText(diagnosticSummary(row)),
            `Binding ${row.bindingRevision} · route ${row.routeKey.slice(0, 12)}`,
            ...(row.status === 'unknown' || row.status === 'pending'
              ? ['Check the account before sending another request.']
              : []),
          ],
          options: [{ value: 'back', label: 'Back to checks' }],
          escape: 'back',
        });
        if (signal.aborted || (action !== NATIVE_PROMPT_BACK && action !== 'back')) return;
      }
    };

    const testNative = async (id: BuiltInProviderId, host: DiagnosticHost) => {
      if (host.requiresVerifiedPrice()) {
        flow.note(UNBOUNDED_CHECK);
        return;
      }
      const ready =
        deps.nativeModels
          ?.load('connected')
          .entries.filter(
            (row) => row.provider === id && selectableForChat(row) && row.hidden !== true,
          ) ?? [];
      const model = await entry.select({
        message: 'Test a model',
        options: [
          ...new Set([KNOWN_PROVIDERS[id].starterModel, ...ready.map((row) => row.modelId)]),
        ].map((value) => ({ value, label: scrubSetupText(value) })),
        escape: 'back',
      });
      if (typeof model !== 'string') return;
      const target = nativeCheckTarget(host, deps.resolver, id, model);
      if (target === undefined) {
        flow.note('Review the saved connection before testing.');
        return;
      }
      const answer = await entry.select({
        message: 'Send one potentially paid text request?',
        details: [
          ...(target.unresolved === null ? [] : [PRIOR_CHECK]),
          scrubSetupText(target.origin),
          target.protocol + ' · ' + scrubSetupText(model),
          `Ping · up to ${target.maxTokens} output token${target.maxTokens === 1 ? '' : 's'} · 10 s`,
        ],
        options: [
          { value: 'cancel', label: 'Cancel' },
          { value: 'test', label: 'Test this model', guarded: true },
        ],
        initialValue: 'cancel',
        escape: 'back',
      });
      if (answer !== 'test') return;
      assertAdmitting();
      const stop = new AbortController();
      const owner = deps.wizard.workOwner;
      const testSignal = AbortSignal.any([
        signal,
        stop.signal,
        ...(owner === undefined ? [] : [owner.signal]),
      ]);
      flow.busy('Testing this model', { onBack: () => stop.abort() });
      const result = await runNativeCheck(host, deps.resolver, target, 'test', {
        signal: testSignal,
        assertAdmitting,
        work: owner?.work ?? { retainWork: (factory) => factory() },
      });
      flow.note(scrubSetupText(result.detail));
    };

    const nativeAccountActions = async (id: BuiltInProviderId, action: string) => {
      const models = deps.nativeModels;
      if (models === undefined) return undefined;
      if (action === 'refresh_models') {
        const stop = new AbortController();
        const refreshSignal = AbortSignal.any([signal, stop.signal]);
        flow.busy('Checking account models', { onBack: () => stop.abort() });
        try {
          assertAdmitting();
          const report = await models.refreshNative(id, refreshSignal);
          const status = report.providers[0]?.status;
          flow.note(
            status === 'refreshed'
              ? 'Account model check completed.'
              : status === 'skipped-unsupported'
                ? 'This provider has no supported account model-list endpoint.'
                : status === 'skipped-no-key'
                  ? 'The key is no longer available. Reopen this connection to review it.'
                  : 'The account check could not finish. You can retry.',
          );
        } catch (cause) {
          if (!stop.signal.aborted || cause !== refreshSignal.reason) throw cause;
        }
        return undefined;
      }
      const choices = () =>
        models
          .load('connected')
          .entries.filter(
            (row) => row.provider === id && selectableForChat(row) && row.hidden !== true,
          );
      const readDefault = () => {
        const prefs = loadConfigFile(deps.globalConfigPath, GlobalConfigSchema)?.preferences;
        return JSON.stringify([
          prefs?.default_model,
          prefs?.default_provider,
          prefs?.default_model_deployment,
          prefs?.reasoning_effort,
        ]);
      };
      let previous: string;
      try {
        previous = readDefault();
      } catch (cause) {
        if (!(cause instanceof ConfigError)) throw cause;
        flow.note('Could not read the saved model. Check the global config.');
        return undefined;
      }
      const ready = choices();
      if (ready.length === 0) {
        flow.note('No model is ready for this account. Open /models for availability.');
        return undefined;
      }
      const model = await entry.select({
        message: 'Choose a model for new chats',
        options: ready.map((row) => ({ value: row.modelId, label: row.displayName })),
        escape: 'back',
      });
      if (typeof model !== 'string') return undefined;
      const selected = ready.find((row) => row.modelId === model);
      const assertCurrent = () => {
        assertAdmitting();
        const current = choices().find((row) => row.modelId === model);
        if (
          selected === undefined ||
          modelChange(selected, current) !== undefined ||
          readDefault() !== previous
        )
          throw new ModelChoiceChangedError();
      };
      let result: OnboardingDefaultResult;
      try {
        assertCurrent();
        result = await models.saveDefault(model, id, assertCurrent);
      } catch (cause) {
        if (!(cause instanceof ModelChoiceChangedError) && !(cause instanceof ConfigError))
          throw cause;
        flow.note('The connection, model or default changed. Choose a current model.');
        return undefined;
      }
      if (result.kind === 'cancelled') return undefined;
      await showDone({
        message: modelDefaultMessage(result),
        skipped: [KEY_STEP],
      });
      return { status: 'ready' as const, changed: true };
    };

    /** A key that already works: say so, and offer to replace it. */
    const settleUsable = async (
      id: BuiltInProviderId,
      availability: Parameters<typeof providerKeyAvailabilityMessage>[1],
    ): Promise<ProviderSetupOutcome | Back> => {
      const resolveInstruction = () => {
        if (availability.status === 'usable')
          return providerKeyAvailabilityMessage(id, availability, deps.credentialSurface ?? 'home');
        if (availability.status === 'unavailable')
          return 'Unlock the OS keychain, then choose this connection again.';
        if (availability.status === 'repair-required')
          return 'Interrupted key change. Replace the key to reconnect.';
        return providerRowHint(availability);
      };
      const instruction = resolveInstruction();
      flow.note(
        `${KNOWN_PROVIDERS[id].displayName}: ${instruction} ${scrubSetupText(deps.endpointContext(id))}`,
      );
      let answer: Awaited<ReturnType<typeof entry.select>>;
      let previous: string | undefined;
      for (;;) {
        answer = await entry.select({
          message:
            deps.portable === undefined ? 'Provider action' : KNOWN_PROVIDERS[id].displayName,
          options: [
            ...(deps.nativeModels !== undefined && availability.status === 'usable'
              ? promptSection('Account and models', [
                  { value: 'choose_model', label: 'Choose a model for new chats' },
                  {
                    value: 'refresh_models',
                    label: 'Refresh account models',
                    hint: 'List models · no model test',
                  },
                  ...(deps.diagnostics === undefined
                    ? []
                    : [
                        {
                          value: 'test_model',
                          label: 'Test a model',
                          hint: 'One potentially paid request',
                        },
                      ]),
                ])
              : []),
            ...(availability.status === 'present-standard-not-allowed'
              ? [{ value: 'environment', label: 'Review source' }]
              : []),
            ...(keychainDown() ? [] : [{ value: 'manual', label: 'Enter a different key' }]),
            ...(popup &&
            ((availability.status === 'usable' && availability.source.kind === 'keychain') ||
              deps.wizard.store.get(id)?.apiKeyKeychainRef !== undefined)
              ? [{ value: 'remove_key', label: 'Remove connection and keys' }]
              : []),
            { value: 'cancel', label: 'Done' },
          ],
          ...(previous === undefined ? {} : { initialValue: previous }),
          escape: fromList === 'cancel' ? 'cancel' : 'back',
        });
        if (answer === 'test_model' && deps.diagnostics !== undefined) {
          await testNative(id, deps.diagnostics);
          if (signal.aborted) return CANCELLED;
          previous = answer;
          continue;
        }
        if (answer !== 'refresh_models' && answer !== 'choose_model') break;
        const result = await nativeAccountActions(id, answer);
        if (result !== undefined) return result;
        if (signal.aborted) return CANCELLED;
        previous = answer;
      }
      if (answer === NATIVE_PROMPT_BACK) return NATIVE_PROMPT_BACK;
      if (answer === 'environment' && availability.status === 'present-standard-not-allowed')
        return await consent(steps, id, availability.source.name, fromList);
      if (answer === 'remove_key') {
        const archive = deps.archiveNativeConnection;
        try {
          const result = await removeNativeProviderKey(
            deps.wizard.keychain,
            id,
            async () => {
              const confirmation = await entry.select({
                message: `Remove ${KNOWN_PROVIDERS[id].displayName} and its saved key?`,
                details: [
                  `Connection · ${id} · ${scrubSetupText(deps.endpointContext(id))}`,
                  'Clears this OS account’s saved key. Environment keys stay.',
                  'History and settings stay. Referenced models may stop working.',
                  ...(deps.references ? [deps.references(id)] : []),
                  'Connecting again requires new setup.',
                ],
                options: [
                  { value: 'keep', label: 'Keep connection' },
                  { value: 'remove', label: 'Remove connection and key', guarded: true },
                ],
                initialValue: 'keep',
                escape: 'back',
              });
              return confirmation === 'remove';
            },
            () => {
              deps.assertAdmitting();
              signal.throwIfAborted();
            },
            () => {
              if (archive !== undefined) archive(id);
              else deps.wizard.store.clearKeychainRef(id);
            },
            () => deps.wizard.store.beginNativeKeyChange(id),
          );
          if (result === 'busy')
            flow.note('Provider key custody is busy or unavailable. Try again.');
          else if (result === 'archive_pending') {
            await showDone({
              message: 'API key cleared. Connection removal is pending.',
              lines: [
                'Reopen the provider and retry removal when the local registry is available.',
              ],
              tone: 'failed',
              skipped: [KEY_STEP],
            });
            return { status: 'incomplete', changed: true };
          } else if (result === 'removed' || result === 'absent') {
            try {
              observations = sampleProviderSetup(deps.resolver);
            } catch (error) {
              const remedy = setupRemedy(error);
              if (!framed || signal.aborted || !remedy) throw error;
              await framed.fail(0, 'Saved key cleared. Refresh failed.', remedy);
              return { status: 'incomplete', changed: true };
            }
            await showDone({
              message: `${KNOWN_PROVIDERS[id].displayName} removed`,
              lines: [
                observations.find((item) => item.id === id)?.availability.status === 'usable'
                  ? 'Another key source is still available.'
                  : 'Saved key cleared. Environment variables were left unchanged.',
                deps.resolver.endpointCurrent?.(id) === false
                  ? 'Reopen Relavium before using a new API address.'
                  : 'To connect again, choose Add from catalog.',
              ],
              skipped: [KEY_STEP],
            });
            return { status: 'incomplete', changed: true };
          }
        } catch (error) {
          if (!(error instanceof KeychainUnavailableError)) throw error;
          flow.note('Unlock the OS keychain and retry removal.');
        }
        return NATIVE_PROMPT_BACK;
      }
      return answer === 'manual' && !signal.aborted ? await manual(id) : CANCELLED;
    };

    /** What the setup does for one chosen row, by what its key is; `exit` is how the step it opens is left. */
    const settle = async (
      { id, availability }: Observation,
      exit: StepExit,
    ): Promise<ProviderSetupOutcome | Back> => {
      if (
        popup &&
        mode === 'explicit' &&
        deps.wizard.store.get(id)?.apiKeyKeychainRef !== undefined
      )
        return await settleUsable(id, availability);
      if (availability.status === 'present-standard-not-allowed')
        return await consent(steps, id, availability.source.name, exit);
      if (availability.status === 'ineligible-custom-endpoint') {
        flow.note(
          `${availability.source.name} cannot be used with the configured custom endpoint. ${scrubSetupText(deps.endpointContext(id))}`,
        );
        return await manual(id, exit);
      }
      if (popup && deps.wizard.store.get(id)?.apiKeyKeychainRef !== undefined)
        return await settleUsable(id, availability);
      if (availability.status === 'unavailable') return await settleKeychainDown(id, exit);
      if (availability.status === 'usable') return await settleUsable(id, availability);
      return await manual(
        mode === 'automatic' && deps.portable === undefined ? undefined : id,
        exit,
      );
    };

    const portablePrompt = () => ({
      flow,
      prompt: framed?.at(0) ?? deps.flow,
      ...(framed === undefined ? {} : { atStep: (step: 1 | 2) => framed.at(step) }),
      connectedNative: observations
        .filter(({ availability }) => availability.status === 'usable')
        .map(({ id }) => id),
      signal,
      assertAdmitting,
      ...(deps.references ? { references: deps.references } : {}),
    });

    /** The explicit list: a row's step, and back to the list when that step steps back. */
    const fromTheList = async (): Promise<ProviderSetupOutcome> => {
      let previous: string | undefined;
      for (;;) {
        const selected = await pickFromList(previous);
        if (typeof selected !== 'string' || signal.aborted) {
          if (firstRun && selected === NATIVE_PROMPT_BACK) personSkipped = true;
          return CANCELLED;
        }
        previous = selected;
        if (selected === SAMPLE_ROW && offer !== undefined && framed !== undefined) {
          sampleOnly = true;
          const choice = await framed.unframed(() =>
            sampleFlow({ ...deps.flow, chord: offer.chord }, signal, offer.plain),
          );
          if (choice === 'home' || signal.aborted) return CANCELLED;
          if (choice === 'connect') {
            sampleOnly = false;
            previous = standardSources(false)[0]?.id ?? BROWSE_CATALOG_PROVIDERS;
          }
          continue;
        }
        sampleOnly = false;
        if (selected === ':diagnostics' && deps.diagnostics !== undefined) {
          await diagnosticHistory(deps.diagnostics);
          if (signal.aborted) return CANCELLED;
          continue;
        }
        const chosen = observations.find(({ id }) => id === selected);
        if (chosen === undefined) {
          if (deps.portable === undefined) return CANCELLED;
          const result = await deps.portable.open(selected, portablePrompt());
          if (result?.kind === 'built-in') {
            const provider = observations.find(({ id }) => id === result.provider);
            if (provider === undefined) return CANCELLED;
            assertCatalogSetup = result.assertCurrent;
            try {
              const outcome = await settle(provider, fromList);
              if (outcome !== NATIVE_PROMPT_BACK) return outcome;
            } catch (error) {
              if (!(error instanceof ProviderRouteAdmissionError)) throw error;
              flow.note(
                error.reason === 'route_withdrawn'
                  ? 'The signed catalog withdrew this route. Choose another connection.'
                  : 'The catalog trust state changed. Reopen this provider.',
              );
            } finally {
              assertCatalogSetup = undefined;
            }
            continue;
          }
          const defaultChoice = result?.kind === 'account-setup' ? result.defaultChoice : result;
          if (defaultChoice !== undefined && defaultChoice.kind !== 'cancelled') {
            await showDone({
              message: modelDefaultMessage(defaultChoice),
              ...(result?.kind === 'account-setup' ? {} : { skipped: [KEY_STEP] }),
            });
            return { status: 'ready', changed: true };
          }
          if (result?.kind === 'account-setup') return { status: result.status, changed: true };
          if (signal.aborted) return CANCELLED;
          continue;
        }
        const outcome = await settle(chosen, fromList);
        if (outcome !== NATIVE_PROMPT_BACK) return outcome;
      }
    };

    const attempt = async (): Promise<ProviderSetupOutcome> => {
      // The automatic offer has nothing to ask when every source it could consent to was already declined in this process.
      if (
        mode === 'automatic' &&
        standardSources(false).length === 0 &&
        standardSources(true).length > 0
      )
        return { status: 'deferred', changed: false };
      if (mode === 'explicit') {
        if (
          catalogUpdateRoute !== undefined &&
          preferredProvider !== undefined &&
          deps.portable !== undefined
        ) {
          const result = await deps.portable.openCatalogUpdate(
            preferredProvider,
            catalogUpdateRoute,
            portablePrompt(),
          );
          if (result?.kind === 'account-setup')
            return {
              status: result.status,
              changed: true,
              ...(result.status === 'incomplete'
                ? { notice: 'Catalog revision saved. Finish connection review to use the model.' }
                : {}),
            };
          return CANCELLED;
        }
        return await fromTheList();
      }
      if (offer !== undefined) return await fromTheList();
      const chosen = firstNeedingAttention();
      if (chosen === undefined) return CANCELLED;
      if (deps.portable !== undefined && chosen.availability.status === 'missing')
        return await fromTheList();
      const outcome = await settle(chosen, first);
      if (outcome !== NATIVE_PROMPT_BACK) return outcome;
      // A step back from the first step, where there is nothing before it (the consent, the keychain step, or a custom endpoint's key asked
      // first): the setup is left, as a skip.
      if (firstRun) personSkipped = true;
      return CANCELLED;
    };
    const showFailure = (err: unknown) => {
      const remedy = setupRemedy(err);
      if (!framed || signal.aborted || !remedy) throw err;
      return framed.fail(0, 'Setup could not finish.', remedy);
    };
    let outcome: ProviderSetupOutcome;
    try {
      outcome = await attempt();
    } catch (err) {
      if (signal.aborted && err === signal.reason) outcome = CANCELLED;
      else {
        await showFailure(err);
        outcome = { status: 'incomplete', changed: false };
      }
    } finally {
      await flow.end();
    }
    // After the popup has closed: a remembered skip is written now, and the host shows the one line.
    return closing(outcome);
  }
  async function sample(): Promise<SampleExit> {
    if (!popup || !deps.sample) return 'back';
    deps.assertAdmitting();
    const signal = deps.flow.begin();
    try {
      const choice = await sampleFlow(
        { ...deps.flow, chord: deps.sample.chord },
        signal,
        deps.sample.plain,
        'workflows',
      );
      // Ctrl+C aborts the whole handoff. Esc and Ctrl+N only leave the sample.
      return signal.aborted ? 'home' : choice;
    } finally {
      await deps.flow.end();
    }
  }
  return { run, sample };
}
