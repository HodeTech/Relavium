import { describeFeatures } from '../engine/signed-catalog/setup-proposals.js';
/**
 * The `/models` popup's answers ([ADR-0148](../../../../docs/decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) §2,
 * §3, §5, §6; [ADR-0064](../../../../docs/decisions/0064-live-model-catalog.md) §5c, §10; [ADR-0059](../../../../docs/decisions/0059-cli-mid-session-model-reseat.md)):
 * it opens the popup over the host's popup host with what the port reads now, refreshes the catalog as the popup's work, and applies the
 * second step's form through the port's writers. Loaded with `settings-session.ts`, the first time a setting is asked for.
 *
 * **Reads.** What is in force (the model, its provider, the tier) and the catalog are read at open and checked again for confirmation, synchronously and
 * never while a frame is drawn (the person asked: this is the key's handler), so the list opens on the model in force. A config or a
 * catalog that cannot be read is the popup's error state, never a note. The refresh of empty or stale providers is then started as the
 * popup's work (`startPopupWork`: after one macrotask, on the port's owner, a fault to the owner and never an unhandled rejection), and
 * `Enter` on the list's refresh row starts the refresh of every provider the same way; a refresh in flight takes no second one. A result lands through the popup's
 * own context, so one for a popup that is closed lands nowhere (it replaces the picker's epoch). The list says a refresh is in flight and
 * which provider it could not reach, and keeps the rows it has meanwhile: it never blocks.
 *
 * **Applies** (the second step's `Enter`; the host has checked the form is wholly on its page and the opening guard has passed). The popup
 * closes first, then:
 * - in a chat, `This chat`: a different model is the host's reseat (`switchModel`: the ADR-0059 model-switch marker and the notice of
 *   unresolved external effects are written by the reseat, as they always were); the model in force with another tier is the session's tier
 *   (`setEffort`) and says so like `/effort`; the model in force with nothing changed changes nothing, and says so;
 * - `New chats` (a chat's radio) and the bare Home: the default of new chats, through the writer that already writes it and its consent
 *   (`saveDefault`: the global `[preferences]`, the config-rewrite disclosure on its visible card), started as work once the key that applied
 *   has been handled (the hand-off); what it came to is announced, a refusal included. On the Home, the model and tier already in force
 *   write nothing.
 * Nothing is written into the transcript or a Home notice: what applied is said on the host's channel (`SettingsPort.announce`).
 */

import type { ReasoningEffort } from '@relavium/shared';
import type { ModelPickerPreferencePatch } from '@relavium/db';

import type { RefreshReport } from '../engine/model-refresh.js';
import type { ModelCatalogPort } from '../engine/model-catalog-port.js';
import type { ModelPickerEntry } from '../engine/model-catalog-view.js';
import { wrapRows, type PopupContent, type PopupForm } from './frame-model.js';
import { selectableForChat } from '../engine/model-catalog-view.js';
import { ModelViewFilters, modelViewFeatures } from './model-view-filters.js';
import {
  alreadyDefaultAnnouncement,
  alreadyOnAnnouncement,
  choiceOf,
  currentModelEntry,
  currentProviderOf,
  defaultModelAnnouncement,
  formatModelPrice,
  priceBasis,
  supportOf,
  modelRowId,
  MODELS_READ_FAILED,
  MODELS_FILTER_ROW,
  MODELS_TOOLS_ROW,
  modelRows,
  MODELS_REFRESH_ROW,
  MODELS_SETTINGS_FAILED,
  MODELS_STEP,
  MODELS_VIEW_ROW,
  MODEL_VIEWS,
  modelsListContent,
  modelsSpec,
  SCOPE_KEEP,
  SCOPE_RECONNECT,
  scopeForm,
  scopeOfValues,
  tierLabel,
  unavailableModelReason,
  type CatalogStatus,
  type CatalogView,
} from './models-popup.js';
import type { PopupContext, PopupOpenResult } from './popup-host.js';
import { visibleRows, type PopupFormValues } from './popup-reducer.js';
import { modelChange, ModelChoiceChangedError } from './model-confirmation.js';
import { macrotask, startPopupWork } from './popup-work.js';
import { scrubPopupText } from './popup-text.js';
import {
  effortAnnouncement,
  type ModelChoice,
  type ModelsSettingsPort,
  type SettingsOpenRequest,
  type SettingsPort,
} from './settings-port.js';

/** Why the popup could not open at all: the port lacks what it needs (a host's wiring mistake, never reachable from a typed line). */
const MISSING: PopupOpenResult = { opened: false, reason: 'closed' };

/** What is in force when the popup opens. */
interface InForce {
  readonly current: string | undefined;
  readonly provider: string | undefined;
  readonly deployment: ModelChoice['deployment'];
  readonly effort: ReasoningEffort | undefined;
}

/** What the person chose on the first step: the model, the form the second step drew for it, and whether it is the model in force. */
interface Chosen {
  readonly original: ModelPickerEntry;
  readonly scopeRevision: string;
  readonly entry: ModelPickerEntry;
  readonly form: PopupForm;
  readonly sameModel: boolean;
  readonly reapplyConnection: boolean;
}

/** Legacy ports only know the effective default. A failed read cannot establish a no-op. */
function legacyDefault(models: ModelsSettingsPort): InForce {
  try {
    return {
      current: models.defaultModel?.(),
      provider: models.defaultProvider?.(),
      deployment: models.defaultDeployment?.(),
      effort: models.defaultEffort?.(),
    };
  } catch {
    return { current: undefined, provider: undefined, deployment: undefined, effort: undefined };
  }
}

/** Read the facts for presentation and comparison together. A failed read cannot authorize a change. */
function readScope(models: ModelsSettingsPort) {
  try {
    const defaults = models.readDefaults?.();
    const inForce: InForce =
      models.scope === 'home' && defaults !== undefined
        ? defaults.effective
        : {
            current: models.current(),
            provider: models.currentProvider(),
            deployment: models.currentDeployment?.(),
            effort: models.currentEffort(),
          };
    const effective =
      defaults?.effective ?? (models.scope === 'home' ? inForce : legacyDefault(models));
    return {
      inForce,
      effective,
      operator: defaults === undefined ? models.operatorDefault?.() : defaults.operator,
      hasOperator: defaults !== undefined || models.operatorDefault !== undefined,
      project: defaults?.project,
      // A legacy surface can own its own writer. With a scope snapshot, require
      // a writable identity even when the project currently inherits its model.
      projectWritable: defaults === undefined || defaults.project !== undefined,
      scope: models.scope,
      toolFreeReseat: models.toolFreeReseat,
      connectionNeedsReapply: models.connectionNeedsReapply,
      boundToolSupport: models.boundToolSupport,
      notesForThisChat: models.notesForThisChat?.(),
      notesForNewChats: defaults?.notesForNewChats ?? models.notesForNewChats?.(),
    };
  } catch {
    return undefined;
  }
}

type ScopeSnapshot = NonNullable<ReturnType<typeof readScope>>;

function effectiveProvider(snapshot: ScopeSnapshot, view: CatalogView, own: string | undefined) {
  const { current, provider } = snapshot.effective;
  return (
    provider ?? (current === undefined ? own : currentProviderOf(view.entries, current, undefined))
  );
}

/** Include catalog-derived identities in the confirmation. A second match can invalidate an inference. */
function resolveScope(snapshot: ScopeSnapshot, view: CatalogView) {
  const { inForce } = snapshot;
  const marked = currentModelEntry(
    view.entries,
    inForce.current,
    inForce.provider,
    inForce.deployment,
  );
  const currentProvider = inForce.provider ?? marked?.provider;
  const futureProvider = effectiveProvider(snapshot, view, currentProvider);
  const operator = snapshot.operator?.modelId === undefined ? undefined : snapshot.operator;
  return {
    snapshot,
    currentProvider,
    current: marked?.modelId,
    currentRow: marked === undefined ? undefined : modelRowId(marked),
    future: { provider: futureProvider, deployment: snapshot.effective.deployment },
    defaultDeployment: operator === undefined ? snapshot.effective.deployment : operator.deployment,
    defaultProvider:
      operator === undefined
        ? futureProvider
        : currentProviderOf(view.entries, operator.modelId, operator.provider),
  };
}

function readCatalog(
  models: ModelsSettingsPort,
  scope: Parameters<ModelCatalogPort['load']>[0] = 'connected',
): CatalogView | undefined {
  try {
    const view = models.load(scope);
    // Both the Home default and a reseated built-in chat advertise tools. Keep
    // genuinely tool-free authored sessions on their existing text transport.
    if (!view.entries.some((row) => row.toolRestriction !== undefined)) return view;
    return {
      ...view,
      entries: view.entries.map((row) =>
        !row.available ||
        selectableForChat(row, models.scope === 'chat' && models.toolFreeReseat === true)
          ? row
          : { ...row, available: false },
      ),
    };
  } catch {
    return undefined;
  }
}

/** What the line above the rows says after a refresh: the providers it could not reach, or the list as it is. */
function statusAfter(report: RefreshReport): CatalogStatus {
  const failed = report.providers.filter((entry) => entry.status === 'failed');
  if (failed.length === 0) {
    const unsupported = report.providers.filter((entry) => entry.status === 'skipped-unsupported');
    return unsupported.length > 0
      ? { kind: 'skipped', providers: [...new Set(unsupported.map(({ provider }) => provider))] }
      : { kind: 'idle' };
  }
  return {
    kind: 'failed',
    providers: failed.filter((entry) => entry.reason === undefined).map((entry) => entry.provider),
    keyRepairProviders: failed
      .filter((entry) => entry.reason === 'credential-refused')
      .map((entry) => entry.provider),
    restartProviders: failed
      .filter((entry) => entry.reason === 'connection-changed')
      .map((entry) => entry.provider),
    retryProviders: failed
      .filter((entry) => entry.reason === 'registration-changed')
      .map((entry) => entry.provider),
    unsupportedProviders: report.providers
      .filter(
        (entry) =>
          entry.status === 'skipped-unsupported' || entry.reason === 'unsupported-endpoint',
      )
      .map((entry) => entry.provider),
  };
}

/**
 * Whether the form, as answered, changes nothing: the model in force, and its tier as the form opened on it (or no tier to choose). A bare
 * `Enter` chain is exactly that, so it never applies anything (ADR-0148 §3: the popup opens on the current value).
 */
function unchanged(chosen: Chosen, values: PopupFormValues): boolean {
  const tabs = chosen.form.tabs;
  return (
    chosen.sameModel &&
    !chosen.reapplyConnection &&
    (tabs === undefined || values.tab === tabs.initial)
  );
}

/** `This chat`: the host's reseat for another model; the session's tier for another tier; nothing, said so, for nothing changed. */
function applyToThisChat(
  port: SettingsPort,
  models: ModelsSettingsPort,
  chosen: Chosen,
  choice: ModelChoice,
  same: boolean,
  standIn: boolean,
): void {
  if (!chosen.sameModel || chosen.reapplyConnection) {
    models.switchModel?.(
      chosen.reapplyConnection ? { ...choice, reapplyConnection: true } : choice,
    );
    return;
  }
  const tier = choice.reasoningEffort;
  // No tier to say, or the one the form showed was only a stand-in for the provider's default and was left alone: nothing about a tier is true.
  if (tier === undefined || (same && standIn)) {
    port.announce(alreadyOnAnnouncement(choice.modelId));
    return;
  }
  if (!same) models.setEffort?.(tier);
  port.announce(
    effortAnnouncement(tierLabel(choice.modelId, tier, chosen.entry.effortTiers), same),
  );
}

/**
 * Whether saving `choice` as the default of new chats would change nothing in a chat: the default model, its provider and (for a model that
 * takes a tier) its tier are already the choice's. Anything not known to be the same (a port that cannot say the tier, a read that fails) is a
 * change, so the writer runs as it always did: only a default KNOWN to be the choice closes with "Already the default".
 */
function savesNothing(
  snapshot: ScopeSnapshot,
  view: CatalogView,
  own: string | undefined,
  choice: ModelChoice,
): boolean {
  const saved = snapshot.hasOperator
    ? snapshot.operator
    : {
        modelId: snapshot.effective.current,
        provider: effectiveProvider(snapshot, view, own),
        deployment: snapshot.effective.deployment,
        reasoningEffort: snapshot.effective.effort,
      };
  return (
    saved?.modelId === choice.modelId &&
    saved.provider === choice.provider &&
    saved.deployment?.routeKey === choice.deployment?.routeKey &&
    (choice.reasoningEffort === undefined || saved.reasoningEffort === choice.reasoningEffort)
  );
}

/**
 * The default of new chats: the writer's own flow, started once the key that applied has been handled to its end (its card, when the config
 * must be rewritten, is a frame of its own that no key has reached), on the port's owner; what it came to is said on the host's channel. The
 * writer's adapter never rejects; a fault that escapes it anyway is the owner's and is said as a failed save, so nobody is left without word.
 */
function handOffDefault(
  port: SettingsPort,
  models: ModelsSettingsPort,
  choice: ModelChoice,
  current: () => boolean,
  remember: () => void,
): void {
  const save = models.saveDefault;
  if (save === undefined) return;
  startPopupWork(
    port.workOwner,
    async () => {
      await macrotask();
      if (!current()) {
        port.announce('Model or settings changed. Review /models again.');
        return;
      }
      const result = await save(choice, () => {
        if (!current()) throw new ModelChoiceChangedError();
      });
      if (result.kind === 'saved') remember();
      const said = defaultModelAnnouncement(choice.modelId, result);
      if (said !== undefined) port.announce(said);
    },
    () => {
      const said = defaultModelAnnouncement(choice.modelId, { kind: 'refused', reason: 'failed' });
      if (said !== undefined) port.announce(said);
    },
  );
}

/** `/models`: see the module header. A refused open is said by the host in one notification. */
function verifiedTools(entry: ModelPickerEntry): boolean {
  return (
    entry.available &&
    !entry.hidden &&
    entry.toolRestriction === undefined &&
    entry.toolsQualified === true &&
    entry.connectionCapabilities?.tools === true &&
    entry.connectionCapabilities.streaming === true
  );
}

export function openModels(
  request: SettingsOpenRequest,
  position?: {
    readonly viewIndex: number;
    readonly filters: ModelViewFilters;
    readonly row: string;
    readonly filter: string;
    readonly resumeSelection?: true;
  },
): PopupOpenResult {
  const { host, port, origin } = request;
  const models = port.models;
  if (models === undefined) return MISSING;
  // A chat's `This chat` needs the host's switch and the session's tier; a chat without them has no popup (the routing never sends one here).
  if (
    models.scope === 'chat' &&
    (models.switchModel === undefined || models.setEffort === undefined)
  )
    return MISSING;
  const now = models.now ?? ((): number => Date.now());
  let inForce = readScope(models)?.inForce;
  let viewIndex = position?.viewIndex ?? 0;
  let recoveryRow = position?.resumeSelection === true ? position.row : undefined;
  const readView = (): CatalogView | undefined => {
    const scope = MODEL_VIEWS[viewIndex] === 'Models' ? 'connected' : 'all';
    const connected = readCatalog(models, scope);
    if (
      connected === undefined ||
      scope !== 'connected' ||
      recoveryRow === undefined ||
      connected.entries.some((entry) => modelRowId(entry) === recoveryRow)
    )
      return connected;
    const pending = readCatalog(models, 'all')?.entries.find(
      (entry) => modelRowId(entry) === recoveryRow && !entry.available,
    );
    return pending === undefined
      ? connected
      : { ...connected, entries: [...connected.entries, pending] };
  };
  const first = inForce === undefined ? undefined : readView();
  let view: CatalogView = first ?? { entries: [], refreshedAt: undefined };
  const index = (current: CatalogView) =>
    new Map(current.entries.map((entry) => [modelRowId(entry), entry]));
  let byId = index(view);
  let lastNativeCheck: number | undefined;
  let refreshStatus: CatalogStatus = { kind: 'refreshing' };
  let refreshing = false;
  let automaticRefresh = false;
  let checkRequested = false;
  let savingPreference = false;
  let chosen: Chosen | undefined;
  const filters = position?.filters ?? new ModelViewFilters();

  // A view or filter can hide a namesake. It cannot resolve an ambiguous active model.
  const visibleCurrent = (entries: readonly ModelPickerEntry[]) => {
    const current = currentModelEntry(
      view.entries,
      inForce?.current,
      inForce?.provider,
      inForce?.deployment,
    );
    return current !== undefined && entries.includes(current) ? current.modelId : undefined;
  };

  const listed = (status: CatalogStatus = refreshStatus): PopupContent => {
    const presentation = models.changePreference === undefined ? undefined : MODEL_VIEWS[viewIndex];
    const entries =
      presentation === undefined
        ? view.entries
        : view.entries
            .filter((entry) => filters.matches(entry))
            .filter((entry) =>
              presentation === 'Hidden'
                ? entry.hidden === true
                : entry.hidden !== true &&
                  (presentation !== 'Favorites' || entry.favorite === true),
            )
            .sort(
              (a, b) =>
                Number(b.favorite === true) - Number(a.favorite === true) ||
                (b.lastSelectedAt ?? 0) - (a.lastSelectedAt ?? 0),
            );
    return modelsListContent(
      { ...view, entries },
      visibleCurrent(entries),
      status,
      now(),
      models.providerName,
      inForce?.provider,
      inForce?.deployment,
      presentation,
      filters.count,
      port.surface === 'standalone-chat',
      { scope: models.scope, effort: inForce?.effort },
    );
  };

  const showFailedRead = (context: PopupContext, preserve: boolean) => {
    chosen = undefined;
    context.goToStep(MODELS_STEP.model);
    if (preserve && view.entries.length > 0) {
      const previous = listed({ kind: 'idle' });
      if (previous.kind === 'list') {
        context.setContent(MODELS_STEP.model, {
          ...previous,
          preserveChoice: true,
          lead: 'Local read failed · last known list. Reopen /models to retry.',
        });
        return;
      }
    }
    context.setContent(MODELS_STEP.model, MODELS_READ_FAILED);
  };
  /** The first step drawn again from the catalog as it is read now, the line above it saying `status`; a read that fails is the error state. */
  const reload = (
    context: PopupContext,
    status: CatalogStatus,
    preserve = false,
    snapshot?: CatalogView,
    announce = true,
  ): void => {
    if (context.signal.aborted || inForce === undefined) return;
    refreshStatus = status;
    const read = snapshot ?? readView();
    if (read === undefined) return showFailedRead(context, preserve);
    const refreshedAt =
      lastNativeCheck === undefined
        ? read.refreshedAt
        : Math.max(read.refreshedAt ?? lastNativeCheck, lastNativeCheck);
    const step = host.getSnapshot().frame?.steps[MODELS_STEP.model];
    const selected = step === undefined ? undefined : visibleRows(step)[step.selected];
    const previous = selected === undefined ? undefined : byId.get(selected.id);
    view = { ...read, refreshedAt };
    byId = index(view);
    const content = listed(status);
    if (!preserve) {
      context.setContent(MODELS_STEP.model, content);
      return;
    }
    const pending = context.stepIndex() !== MODELS_STEP.model ? chosen?.original : previous;
    const reason =
      pending === undefined ? undefined : modelChange(pending, byId.get(modelRowId(pending)));
    context.setContent(
      MODELS_STEP.model,
      content.kind === 'list' ? { ...content, preserveChoice: true } : content,
    );
    if (reason !== undefined) {
      chosen = undefined;
      context.goToStep(MODELS_STEP.model);
      if (announce) context.notify(reason + '. Review the current list.');
    }
  };

  const savePreference = (
    context: PopupContext,
    entry: ModelPickerEntry,
    patch: ModelPickerPreferencePatch,
  ): void => {
    const change = models.changePreference;
    if (change === undefined || savingPreference) return;
    const original = chosen?.entry === entry ? chosen.original : entry;
    savingPreference = true;
    startPopupWork(
      port.workOwner,
      async () => {
        await macrotask();
        if (context.signal.aborted) {
          savingPreference = false;
          return;
        }
        const read = readView();
        const current = read?.entries.find(
          (candidate) => modelRowId(candidate) === modelRowId(original),
        );
        if (
          current === undefined ||
          modelChange(original, current) !== undefined ||
          (patch.alias !== undefined && original.alias !== current.alias) ||
          (patch.favorite !== undefined && original.favorite !== current.favorite)
        ) {
          savingPreference = false;
          chosen = undefined;
          reload(context, refreshStatus, true, read, false);
          context.goToStep(MODELS_STEP.model);
          context.notify('Model or preferences changed. Review the current list.');
          return;
        }
        const result = change(current, patch);
        savingPreference = false;
        if (result === 'saved') {
          reload(context, refreshStatus, patch.alias !== undefined);
          context.goToStep(MODELS_STEP.model);
          context.notify('Model preferences saved.');
        } else
          context.notify(
            result === 'alias_in_use'
              ? 'This provider already uses that alias.'
              : 'Choose a valid model preference.',
          );
      },
      () => {
        savingPreference = false;
        context.notify('Could not save this model preference.');
      },
    );
  };

  const updateStatus = (context: PopupContext) => {
    if (inForce === undefined) return;
    const content = listed();
    context.setContent(
      MODELS_STEP.model,
      content.kind === 'list' ? { ...content, preserveChoice: true } : content,
    );
  };

  /** One refresh as the popup's work (none while one is in flight); `shown` when the first step already says it is refreshing. */
  const runRefresh = (
    context: PopupContext,
    refresh: (signal: AbortSignal) => Promise<RefreshReport | undefined>,
    shown: boolean,
  ): void => {
    if (refreshing) {
      if (!shown && automaticRefresh) checkRequested = true;
      return;
    }
    refreshing = true;
    automaticRefresh = shown;
    const beginRequestedCheck = () => {
      if (!checkRequested || context.signal.aborted) return;
      checkRequested = false;
      runRefresh(context, models.refresh, false);
    };
    refreshStatus = { kind: 'refreshing' };
    if (!shown) updateStatus(context);
    startPopupWork(
      port.workOwner,
      async () => {
        await macrotask();
        if (context.signal.aborted) {
          refreshing = false;
          return;
        }
        let report: RefreshReport | undefined;
        try {
          report = await refresh(context.signal);
        } catch (cause) {
          refreshing = false;
          if (context.signal.aborted && cause === context.signal.reason) return;
          throw cause;
        }
        refreshing = false;
        if (report !== undefined) {
          for (const { checkedAt } of report.providers) {
            if (checkedAt !== undefined)
              lastNativeCheck = Math.max(lastNativeCheck ?? checkedAt, checkedAt);
          }
          reload(context, statusAfter(report), true);
        } else if (!context.signal.aborted) {
          refreshStatus = { kind: 'idle' };
          updateStatus(context);
        }
        beginRequestedCheck();
      },
      () => {
        // A refresh the owner refused (the chat or the Home is closing) or that faulted (the owner has it): the list is drawn as it was,
        // without the line saying a refresh is in flight, and nothing is read again for it.
        refreshing = false;
        if (!context.signal.aborted) {
          refreshStatus = { kind: 'idle' };
          updateStatus(context);
          if (!shown) context.notify('The account check could not finish.');
        }
        beginRequestedCheck();
      },
    );
  };

  // The list opens saying a refresh is in flight (the one started below); a config or a catalog that cannot be read is the error state.
  let content: PopupContent;
  if (inForce === undefined) content = MODELS_SETTINGS_FAILED;
  else if (first === undefined) content = MODELS_READ_FAILED;
  else content = listed({ kind: 'refreshing' });
  // The popup opens on the model in force (ADR-0148 §3: a bare `Enter` chain changes nothing). A model that is in force but cannot be used now (its
  // key is gone) or is not listed has no row to stand on, and the first usable model must not stand in for it: the next `Enter` would open that
  // model's second step. Where credit evidence is the only action, focus the first explanatory row.
  const marked = currentModelEntry(
    view.entries,
    inForce?.current,
    inForce?.provider,
    inForce?.deployment,
  );
  const pendingCredit =
    models.changePreference !== undefined &&
    !view.entries.some(({ available, hidden }) => available && hidden !== true)
      ? view.entries.find(
          ({ creditVerificationRequired, hidden }) =>
            creditVerificationRequired === true && hidden !== true,
        )
      : undefined;
  const firstAvailable =
    inForce?.current === undefined
      ? view.entries.find(({ available, hidden }) => available && hidden !== true)
      : undefined;
  const initialEntry =
    marked?.available === true && marked.hidden !== true
      ? marked
      : (firstAvailable ?? pendingCredit);
  const initialRow =
    position?.row ?? (initialEntry === undefined ? MODELS_REFRESH_ROW : modelRowId(initialEntry));
  const repairHint = (): string =>
    port.surface === 'standalone-chat'
      ? 'Open Relavium without arguments, then choose /providers.'
      : 'Return to the Home and open /providers.';
  const canRepair = (entry: ModelPickerEntry): boolean =>
    !entry.available &&
    (entry.toolRestriction === undefined || entry.unavailableReason === 'no-key') &&
    entry.connectionStatus !== 'retired' &&
    entry.connectionStatus !== 'unsupported' &&
    entry.connectionStatus !== 'usd_rate_required' &&
    !(
      entry.metadataSource === 'published-catalog' &&
      (entry.connectionStatus === 'streaming_required' ||
        entry.connectionStatus === 'limits_required')
    ) &&
    entry.creditVerificationRequired !== true;
  const creditBillingDetail =
    'This provider bills in credits. Chat needs a verified tariff, credit limit and usage reporting.';
  const detailsLines = (entry: ModelPickerEntry): readonly string[] => {
    const capabilities = modelViewFeatures(entry);
    const alternative =
      entry.toolRestriction === undefined ? undefined : view.entries.find(verifiedTools);
    const exact = entry.connectionCapabilities;
    return [
      `${entry.provider}/${entry.modelId}`,
      ...(entry.alias !== undefined ? ['Local alias · ' + entry.alias] : []),
      (models.scope === 'chat' ? 'This chat' : 'New chats') +
        ' · current effort · ' +
        (inForce?.effort ?? 'Provider default'),
      ...(!entry.creditVerificationRequired
        ? ['Price · ' + priceBasis(entry) + ' · ' + formatModelPrice(entry)]
        : []),
      ...(entry.nativeApi === undefined ? [] : [`Native API ${entry.nativeApi}`]),
      ...(entry.destination === undefined ? [] : [`Sends to ${entry.destination}`]),
      ...(entry.protocol === undefined ? [] : [`Protocol ${entry.protocol}`]),
      ...(entry.toolRestriction === undefined
        ? []
        : [
            entry.toolRestriction,
            models.scope === 'chat' && models.toolFreeReseat === true
              ? 'Text only for This chat. New chats include tools.'
              : 'This chat includes tools even for a plain message.',
            alternative === undefined
              ? 'No connected model has verified tool support. Check /providers.'
              : 'Tool-capable connection · ' +
                scrubPopupText(alternative.provider + '/' + alternative.modelId) +
                (alternative.routeId === undefined
                  ? ''
                  : ' · ' + scrubPopupText(alternative.routeId)),
          ]),
      entry.catalogRouteId === undefined
        ? `Route ${entry.routeId ?? 'default'}`
        : `Catalog route ${entry.catalogRouteId}`,
      entry.unverifiedWindow
        ? 'Context unknown · Output unknown'
        : `Context ${entry.contextWindowTokens ?? 'unknown'} · Output ${entry.maxOutputTokens ?? 'unknown'}`,
      ...(!entry.unverifiedWindow && entry.catalogContextReference && !entry.contextWindowTokens
        ? [`Catalog reference · ${entry.catalogContextReference} tokens. Connection limit unknown.`]
        : []),
      supportOf(entry),
      ...(exact === undefined
        ? [`Features ${capabilities.length === 0 ? 'unverified' : capabilities.join(', ')}`]
        : [
            ...(entry.toolAttempt || entry.streamAttempt
              ? ['Chat can try unconfirmed support. Check the first reply.']
              : []),
            effortOptionsDescription(entry.modelId, entry.effortTiers, exact.reasoning),
            ...(entry.providerFeatures ? describeFeatures(entry.providerFeatures) : []),
            ...(entry.providerFeatures && entry.maxOutputTokens === undefined
              ? ['Provider maximum unknown · Chat applies a local output limit.']
              : []),
          ]),
      ...(entry.promptCacheSupported === undefined
        ? []
        : [entry.promptCacheSupported ? 'Prompt caching supported' : 'Prompt caching unavailable']),
      `Lifecycle ${entry.lifecycle ?? (entry.deprecated ? 'deprecated' : 'active')}`,
      entry.hidden === true
        ? 'Hidden from the model picker.'
        : entry.available
          ? 'Available to select'
          : unavailableModelReason(entry, models.providerName),
      ...(entry.creditVerificationRequired === true ? [creditBillingDetail] : []),
      ...(entry.rateEffectiveFrom === undefined ? [] : [`Effective ${entry.rateEffectiveFrom}`]),
      ...(entry.accountListing === undefined
        ? []
        : [
            `Account list ${entry.accountListing === 'not-listed' ? 'omitted this model' : 'confirmed this model'}`,
          ]),
      ...(entry.observedAt === undefined || !Number.isFinite(new Date(entry.observedAt).getTime())
        ? []
        : [`Checked ${new Date(entry.observedAt).toISOString()}`]),
    ].flatMap((label) => wrapRows(scrubPopupText(label), 56));
  };
  const currentCatalogRow = (context: PopupContext, row: string): ModelPickerEntry | undefined => {
    recoveryRow = row;
    const read = readView();
    if (read === undefined) {
      context.notify('Could not read the current model list.');
      return undefined;
    }
    view = read;
    byId = index(view);
    context.setContent(MODELS_STEP.model, listed());
    const current = byId.get(row);
    if (current === undefined) context.notify('This model’s connection is no longer available.');
    return current;
  };

  const inspectUnavailable = (context: PopupContext, entry: ModelPickerEntry): void => {
    const repair = canRepair(entry);
    const filter = host.getSnapshot().frame?.steps[MODELS_STEP.model]?.filter ?? '';
    const canUpdate =
      entry.connectionStatus === 'catalog_update' && models.repairConnection !== undefined;
    const repairFrom = (child: PopupContext): void => {
      if (models.repairConnection === undefined) return;
      const row = modelRowId(entry);
      child.close();
      if (canUpdate) {
        const fresh = currentCatalogRow(context, row);
        if (fresh?.available === true && fresh.hidden !== true) {
          selectEntry(context, fresh);
          return;
        }
        if (fresh === undefined) return;
        if (fresh.connectionStatus !== 'catalog_update') {
          inspectUnavailable(context, fresh);
          return;
        }
      }
      context.close();
      const restore = () =>
        openModels(request, {
          viewIndex,
          filters,
          row,
          filter,
          ...(recoveryRow === row ? { resumeSelection: true } : {}),
        });
      if (canUpdate) models.repairConnection(entry.provider, restore, entry.routeId ?? 'default');
      else models.repairConnection(entry.provider, restore);
    };
    const aliasBody: PopupContent = {
      kind: 'report',
      lines: ['Enter a local label. Leave the field empty to clear it.'],
    };
    context.openChild(
      {
        id: 'model-availability',
        title: 'Model details',
        origin,
        steps: [
          {
            name: 'Availability',
            content: {
              kind: 'report',
              page: true,
              lines: [
                ...detailsLines(entry),
                ...(canUpdate
                  ? wrapRows('Review the update here, then return to this model.', 56)
                  : repair
                    ? wrapRows(repairHint(), 56)
                    : []),
              ],
            },
            ...(canUpdate ? { enter: 'review update' } : {}),
            controls: [
              ...(repair && models.repairConnection !== undefined
                ? [{ key: 'p', verb: canUpdate ? 'update' : 'providers' }]
                : []),
              { key: 'f', verb: entry.favorite === true ? 'unfavorite' : 'favorite' },
              { key: 'h', verb: entry.hidden === true ? 'show' : 'hide' },
              { key: 'a', verb: 'alias' },
            ],
            ...(repair && models.repairConnection !== undefined
              ? { legendKeep: canUpdate ? ['Enter', 'p'] : ['p'] }
              : {}),
          },
          {
            name: 'Alias',
            content: aliasBody,
            textEntry: true,
            filter: true,
            entryLabel: 'Alias',
            deliberateEnter: true,
            enter: 'save',
          },
        ],
      },
      {
        enter: (child, _row, text) => {
          if (child.stepIndex() === 0 && canUpdate) {
            repairFrom(child);
            return;
          }
          if (child.stepIndex() !== 1 || text === undefined) return;
          child.close();
          savePreference(context, entry, { alias: text.trim() || null });
        },
        control: (child, key) => {
          if (key === 'p' && repair && models.repairConnection !== undefined) {
            repairFrom(child);
          } else if (key === 'a') {
            if (child.setContent(1, aliasBody, [], 'save', { value: entry.alias ?? '' }))
              child.goToStep(1);
          } else if (key === 'f' || key === 'h') {
            child.close();
            savePreference(
              context,
              entry,
              key === 'f'
                ? { favorite: entry.favorite !== true }
                : { hidden: entry.hidden !== true },
            );
          }
        },
      },
    );
  };
  const modelAction = (context: PopupContext, key: string, entry: ModelPickerEntry): void => {
    if (key === 'm') {
      context.setContent(MODELS_STEP.actions, {
        kind: 'list',
        rows: [
          { id: 'i', label: 'View model details' },
          { id: 'f', label: entry.favorite === true ? 'Remove favorite' : 'Add to favorites' },
          { id: 'h', label: entry.hidden === true ? 'Restore visibility' : 'Hide model' },
          { id: 'a', label: 'Edit local alias' },
          ...(canRepair(entry) && models.repairConnection !== undefined
            ? [{ id: 'p', label: 'Repair connection' }]
            : []),
        ],
      });
      context.goToStep(MODELS_STEP.actions);
      return;
    }
    if (key === 'i') {
      context.setContent(MODELS_STEP.details, {
        kind: 'report',
        page: true,
        lines: detailsLines(entry),
      });
      context.goToStep(MODELS_STEP.details);
      return;
    }
    if (key === 'p' && canRepair(entry) && models.repairConnection !== undefined) {
      context.close();
      models.repairConnection(entry.provider);
      return;
    }
    if (key === 'f') savePreference(context, entry, { favorite: entry.favorite !== true });
    else if (key === 'h') savePreference(context, entry, { hidden: entry.hidden !== true });
    else if (key === 'a') {
      if (
        context.setContent(
          MODELS_STEP.alias,
          {
            kind: 'report',
            lines: [
              scrubPopupText(entry.modelId),
              'Enter a local label. Leave it empty to clear the alias.',
            ],
          },
          undefined,
          'save',
          { value: entry.alias ?? '' },
        )
      )
        context.goToStep(MODELS_STEP.alias);
    }
  };

  const refreshScope = (context: PopupContext) => {
    const snapshot = readScope(models);
    const previous = inForce;
    inForce = snapshot?.inForce;
    if (snapshot === undefined) {
      chosen = undefined;
      context.goToStep(MODELS_STEP.model);
      context.setContent(MODELS_STEP.model, MODELS_SETTINGS_FAILED);
    } else if (JSON.stringify(previous) !== JSON.stringify(inForce)) {
      updateStatus(context);
    }
    return snapshot;
  };
  const checkPrice = (rowEntry: ModelPickerEntry): ModelPickerEntry => {
    const checked =
      rowEntry.deployment === undefined || models.inspectPrice === undefined
        ? undefined
        : (models.inspectPrice(rowEntry.deployment) ?? {
            selectable: false,
            label: 'Route unavailable',
          });
    return checked === undefined
      ? rowEntry
      : {
          ...rowEntry,
          available: rowEntry.available && checked.selectable,
          effectiveRateLabel: checked.label,
          ...('rateRevision' in checked && checked.rateRevision !== undefined
            ? { rateRevision: checked.rateRevision }
            : {}),
          ...(checked.selectable ? {} : { connectionStatus: 'price_required' }),
        };
  };
  const selectEntry = (context: PopupContext, rowEntry: ModelPickerEntry): void => {
    const snapshot = refreshScope(context);
    if (snapshot === undefined) return;
    const { inForce } = snapshot;
    const entry = checkPrice(rowEntry);
    if (!entry.available || entry.hidden === true) {
      chosen = undefined;
      inspectUnavailable(context, entry);
      return;
    }
    const resolved = resolveScope(snapshot, view);
    const sameModel = modelRowId(entry) === resolved.currentRow;
    // A collapsed rolling alias can mark a dated pin, but reconnecting
    // through that alias would silently change the active model.
    const exactConnection =
      models.scope === 'chat' && sameModel && entry.modelId === inForce.current;
    const reapplyConnection =
      exactConnection &&
      (snapshot.connectionNeedsReapply === true ||
        (entry.deployment !== undefined &&
          snapshot.boundToolSupport !== undefined &&
          (entry.connectionCapabilities?.tools === true) !== snapshot.boundToolSupport));
    const form = scopeForm({
      entry,
      scope: models.scope,
      current: resolved.current,
      currentProvider: resolved.currentProvider,
      currentDeployment: inForce.deployment,
      reapplyConnection,
      defaultDeployment: resolved.defaultDeployment,
      defaultProvider: resolved.defaultProvider,
      projectDefault: snapshot.project?.choice ?? resolved.future,
      projectInherits: snapshot.project !== undefined && snapshot.project.choice === undefined,
      nextDefault: resolved.future,
      canReconnect:
        exactConnection &&
        !reapplyConnection &&
        (entry.nativeApi !== undefined || entry.deployment !== undefined),
      currentEffort: inForce.effort,
      keepCurrent:
        models.scope === 'home' &&
        sameModel &&
        snapshot.hasOperator &&
        (snapshot.operator?.reasoningEffort !== inForce.effort ||
          !savesNothing(
            snapshot,
            view,
            resolved.currentProvider,
            choiceOf(entry, { tab: inForce.effort }),
          )),
      canSaveDefault: entry.toolRestriction === undefined && models.saveDefault !== undefined,
      canSaveProject:
        snapshot.projectWritable &&
        entry.toolRestriction === undefined &&
        models.saveProjectDefault !== undefined,
      canUseNext: entry.toolRestriction === undefined && models.useNext !== undefined,
      providerName: models.providerName,
      notesForThisChat: snapshot.notesForThisChat,
      notesForNewChats: snapshot.notesForNewChats,
    });
    chosen = {
      entry,
      original: rowEntry,
      scopeRevision: JSON.stringify(resolved),
      form,
      sameModel,
      reapplyConnection,
    };
    const controls =
      models.changePreference === undefined
        ? undefined
        : [
            { key: 'm', verb: 'actions' },
            { key: 'f', verb: entry.favorite === true ? 'unfavorite' : 'favorite' },
            { key: 'h', verb: 'hide' },
            { key: 'a', verb: 'alias' },
            { key: 'i', verb: 'details' },
          ];
    if (
      context.setContent(
        MODELS_STEP.scope,
        form,
        controls,
        models.scope === 'home' ? 'set default' : reapplyConnection ? 'apply update' : 'apply',
      )
    )
      context.goToStep(MODELS_STEP.scope);
  };

  // A child leaves the parent query, optional filters and highlighted row
  // intact on Escape. Dropping a filter never broadens proof or visibility.
  const showTools = (context: PopupContext) => {
    const alternatives = view.entries.filter(verifiedTools);
    const options = index({ ...view, entries: alternatives });
    const filter = host.getSnapshot().frame?.steps[MODELS_STEP.model]?.filter ?? '';
    const relaxed = [...(filter.length > 0 ? ['search'] : []), ...filters.dimensions];
    const rows = modelRows(
      alternatives,
      visibleCurrent(alternatives),
      models.providerName,
      inForce?.provider,
      inForce?.deployment,
      false,
      { scope: models.scope, effort: inForce?.effort },
    ).filter((row) => row.id !== MODELS_REFRESH_ROW);
    const content: PopupContent =
      rows.length === 0
        ? {
            kind: 'empty',
            what: 'No connected model has verified tool support.',
            next: repairHint(),
          }
        : {
            kind: 'list',
            rows,
            lead:
              relaxed.length === 0
                ? 'Connected models with verified tools'
                : 'Temporarily cleared ' + relaxed.join(', '),
          };
    context.openChild(
      {
        id: 'models-with-tools',
        title: 'Models with verified tools',
        origin,
        steps: [
          {
            name: 'Models',
            content,
            enter: 'review',
            deliberateEnter: true,
          },
        ],
      },
      {
        enter: (child, row) => {
          if (!row) return;
          const previous = options.get(row.id);
          if (previous === undefined) return;
          child.close();
          const current = byId.get(row.id);
          const changed = modelChange(previous, current);
          if (changed || current === undefined || !verifiedTools(current)) {
            context.notify((changed ?? 'Tool support changed') + '. Review the current list.');
            return;
          }
          selectEntry(context, current);
        },
      },
    );
  };

  const opened = host.openForUser(
    modelsSpec(
      origin,
      models.scope,
      content,
      initialRow,
      models.changePreference !== undefined,
      position?.filter,
    ),
    {
      enter: (context, row, typed) => {
        if (
          context.stepIndex() === MODELS_STEP.actions &&
          chosen !== undefined &&
          row !== undefined
        ) {
          context.goToStep(MODELS_STEP.scope);
          modelAction(context, row.id, chosen.entry);
          return;
        }

        if (context.stepIndex() === MODELS_STEP.filters && row !== undefined) {
          filters.choose(row.id, filters.options(view.entries, models.providerName).byId);
          context.setContent(MODELS_STEP.model, listed());
          context.goToStep(MODELS_STEP.model);
          return;
        }

        if (
          context.stepIndex() === MODELS_STEP.alias &&
          chosen !== undefined &&
          typed !== undefined
        ) {
          savePreference(context, chosen.entry, { alias: typed.trim() || null });
          return;
        }
        if (inForce === undefined || context.stepIndex() !== MODELS_STEP.model) return;
        // The refresh row checks the connected accounts without changing catalog metadata.
        if (row?.id === MODELS_REFRESH_ROW) {
          runRefresh(context, models.refresh, false);
          return;
        }
        if (row?.id === MODELS_TOOLS_ROW) {
          showTools(context);
          return;
        }
        if (row?.id === MODELS_FILTER_ROW) {
          context.setContent(MODELS_STEP.filters, {
            kind: 'list',
            rows: filters.options(view.entries, models.providerName).rows,
          });
          context.goToStep(MODELS_STEP.filters);
          return;
        }
        if (row?.id === MODELS_VIEW_ROW) {
          const wasConnected = viewIndex === 0;
          viewIndex = (viewIndex + 1) % MODEL_VIEWS.length;
          if (wasConnected || viewIndex === 0) reload(context, refreshStatus);
          else context.setContent(MODELS_STEP.model, listed());
          return;
        }
        const rowEntry = row === undefined ? undefined : byId.get(row.id);
        if (
          rowEntry === undefined ||
          (!rowEntry.available && models.changePreference === undefined)
        )
          return;
        const current =
          rowEntry.connectionStatus === 'catalog_update'
            ? currentCatalogRow(context, modelRowId(rowEntry))
            : rowEntry;
        if (current !== undefined) selectEntry(context, current);
      },
      control: (context, key) => {
        const entry = chosen?.entry;
        if (entry !== undefined && context.stepIndex() === MODELS_STEP.scope && !savingPreference)
          modelAction(context, key, entry);
      },
      apply: (context, values) => {
        const picked = chosen;
        if (picked === undefined || !picked.entry.available || picked.entry.hidden === true) return;
        const capture = models.captureConnection;
        const connection =
          scopeOfValues(models.scope, values) === 'this-chat' &&
          (!picked.sameModel || picked.reapplyConnection || values.radio === SCOPE_RECONNECT);
        const connectionCurrent = connection
          ? capture?.(picked.entry.provider, picked.entry.deployment)
          : undefined;
        // Resolve the selected row and all displayed scopes together on Enter,
        // again after hand-off, and at the writer's final publication check.
        const compare = (scopeSnapshot: ScopeSnapshot) => {
          const comparison = viewIndex === 0 ? undefined : readView();
          const snapshot = readCatalog(models);
          const scopeCatalog = viewIndex === 0 ? snapshot : comparison;
          const current = snapshot?.entries.find(
            (entry) =>
              entry.provider === picked.entry.provider &&
              modelRowId(entry) === modelRowId(picked.entry),
          );
          const changed =
            modelChange(picked.original, current) ??
            (current === undefined ? undefined : modelChange(picked.entry, checkPrice(current))) ??
            (scopeCatalog !== undefined &&
            picked.scopeRevision === JSON.stringify(resolveScope(scopeSnapshot, scopeCatalog))
              ? undefined
              : 'Selection scope changed');
          return { current, changed, scopeCatalog };
        };
        const scopeSnapshot = refreshScope(context);
        if (scopeSnapshot === undefined) return;
        const { current, changed, scopeCatalog } = compare(scopeSnapshot);
        const choice = current === undefined ? undefined : choiceOf(current, values);
        const stillCurrent = () => {
          const latest = readScope(models);
          return latest !== undefined && compare(latest).changed === undefined;
        };
        if (
          changed !== undefined ||
          (connection && capture !== undefined && connectionCurrent?.() !== true) ||
          current?.available !== true ||
          (current.toolRestriction !== undefined &&
            scopeOfValues(models.scope, values) !== 'this-chat') ||
          current.hidden === true ||
          current.deployment?.routeKey !== picked.entry.deployment?.routeKey ||
          choice === undefined ||
          choice.reasoningEffort !== choiceOf(picked.entry, values).reasoningEffort
        ) {
          chosen = undefined;
          reload(context, refreshStatus, true, scopeCatalog, false);
          context.goToStep(MODELS_STEP.model);
          context.notify(
            (changed ?? 'Model availability changed') + '. Choose a current model and effort.',
          );
          return;
        }
        // With no tier in force (the provider's own default) the form opens on a stand-in tier; for ANOTHER model the tier the form shows is
        // the one that applies (ADR-0066 §6), but for the model in force a stand-in left alone changes nothing, and must not be said as a tier.
        const standIn =
          picked.form.tabs !== undefined &&
          (inForce?.effort === undefined ||
            (inForce.effort === 'off' &&
              !picked.form.tabs.options.some((option) => option.id === 'off'))) &&
          values.tab === picked.form.tabs.initial;
        const reconnect = values.radio === SCOPE_RECONNECT;
        const same = !reconnect && unchanged(picked, values);
        const change = models.changePreference;
        const remember = () => {
          if (same || change === undefined) return;
          startPopupWork(
            port.workOwner,
            async () => {
              await macrotask();
              change(picked.entry, { lastSelectedAt: now() });
            },
            () => undefined,
          );
        };
        // Closed first: a reseat, a tier or a writer's card then has the screen, and the word on the hint row is drawn at once.
        context.close();
        if (models.scope === 'home' && values.radio === SCOPE_KEEP) {
          port.announce('Current model kept. Saved defaults unchanged.');
          return;
        }
        const scope = scopeOfValues(models.scope, values);
        if (scope === 'project' || scope === 'once') {
          // Inheritance is distinct from an explicit override, even when both
          // resolve to the same effective model and effort today.
          const project = scopeSnapshot.project?.choice;
          if (
            scope === 'project' &&
            project?.provider === choice.provider &&
            project.model === choice.modelId &&
            project.deployment?.route === choice.deployment?.route &&
            project.deployment?.routeKey === choice.deployment?.routeKey &&
            project.reasoningEffort === choice.reasoningEffort
          ) {
            port.announce('Already the project default.');
            return;
          }
          const action =
            scope === 'project'
              ? () => models.saveProjectDefault?.(choice, scopeSnapshot.project)
              : () => models.useNext?.(choice);
          startPopupWork(
            port.workOwner,
            async () => {
              await macrotask();
              if (!stillCurrent()) {
                port.announce('Model or settings changed. Review /models again.');
                return;
              }
              const saved = action();
              if (saved) remember();
              port.announce(
                saved
                  ? scope === 'project'
                    ? 'Project model default saved.'
                    : 'Model selected for the next chat.'
                  : 'The model could not be selected for that scope.',
              );
            },
            () => port.announce('The model could not be selected for that scope.'),
          );
          return;
        }
        if (scope === 'this-chat') {
          remember();
          const reapplying = reconnect || picked.reapplyConnection;
          const target = reapplying && standIn ? choiceOf(picked.entry, {}) : choice;
          applyToThisChat(
            port,
            models,
            reconnect ? { ...picked, reapplyConnection: true } : picked,
            connectionCurrent === undefined ? target : { ...target, connectionCurrent },
            same,
            standIn,
          );
          return;
        }
        if (models.scope === 'home' && same && values.radio === picked.form.radio?.initial) {
          port.announce(alreadyDefaultAnnouncement(inForce?.current ?? choice.modelId));
          return;
        }
        // A chat's `New chats` for what already is the default of new chats changes nothing either: no write, no card, said so (OD-25).
        const own = currentProviderOf(view.entries, inForce?.current, inForce?.provider);
        if (
          (models.scope === 'chat' || scopeSnapshot.hasOperator) &&
          savesNothing(scopeSnapshot, view, own, choice)
        ) {
          port.announce(alreadyDefaultAnnouncement(choice.modelId));
          return;
        }
        // What the form shows is what is saved (ADR-0066 §6: the default model and its tier in one write), the stand-in tier included.
        handOffDefault(port, models, choice, stillCurrent, remember);
      },
    },
  );
  if (opened.opened && inForce !== undefined && first !== undefined) {
    if (position?.resumeSelection === true) {
      const target = byId.get(position.row);
      if (target?.available === true && target.hidden !== true) selectEntry(opened.context, target);
    }
    runRefresh(opened.context, models.refreshIfStale, true);
  }
  return opened;
}

function effortOptionsDescription(
  model: string,
  tiers: readonly ReasoningEffort[] | undefined,
  reasoning: boolean | undefined,
): string {
  if (tiers !== undefined && tiers.length > 0)
    return `Reasoning effort ${tiers.map((tier) => tierLabel(model, tier, tiers)).join(', ')}`;
  return reasoning === false
    ? 'Reasoning unsupported'
    : 'Reasoning effort unverified · provider default';
}
