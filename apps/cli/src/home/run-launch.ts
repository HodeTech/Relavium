import { classified } from '../diagnostics/source.js';
import {
  assertAuthoredLaunchIdentity,
  type AuthoredLaunchIdentity,
} from '../run-core/artifact-identity.js';
import { advisorySummary, prepareAuthoredWorkflow } from '../authoring/preflight.js';
import { realpathSync } from 'node:fs';
import { basename, resolve } from 'node:path';

import {
  BUILTIN_TOOLS,
  parseWorkflow,
  resolveAndValidateWorkflowInputs,
  WorkflowParseError,
  type WorkflowDefinition,
} from '@relavium/core';

import { inputAdmissionMessage, resolveInputs } from '../commands/inputs.js';
import { faultForTranscript } from '../config/config-error-text.js';
import { ConfigError } from '../config/errors.js';
import { loadResolvedConfig, type LoadedConfig } from '../config/load.js';
import { shortRunId } from '../history/run-detail-model.js';
import { POPUP_FLOOR, POPUP_NOTICE_MAX_COLUMNS, popupInnerWidth } from '../popups/geometry.js';
import { CliError, isCliError } from '../process/errors.js';
import { sourceLabel } from '../process/source-label.js';
import { displayRoots } from '../render/display-roots.js';
import { flowLine } from '../render/tui/flow-text.js';
import { foldKeyLookalikes } from '../render/tui/home-attention.js';
import { workRowText } from '../render/tui/home-projection.js';
import { keyToken } from '../render/tui/legend.js';
import { placeForDisplay } from '../render/tui/place-label.js';
import {
  NATIVE_PROMPT_BACK,
  type OrdinaryDraft,
  type NativeChordPort,
  type NativePromptFlow,
} from '../render/tui/native-prompt-channel.js';
import { clipLine } from '../render/tui/sheet-frame.js';
import { displayWidth } from '../render/tui/viewport.js';
import { workflowSourceDigest } from '../run-core/source-digest.js';
import { buildWorkflowDetail, type WorkflowDetail } from './workflow-detail.js';
import { discoverCatalog, fileStem, type CatalogEntry } from '../workflows/catalog.js';
import { resolveWorkflowSource } from '../workflows/resolve.js';
import { framedFlow, type FramedChordFlow, type FramedFlowOptions } from './framed-flow.js';
import type { HostedLaunch, HostedSecretPort, RunHost, RunHostSnapshot } from './run-host.js';

/**
 * Launch a workflow from the Home
 * ([ADR-0139](../../../../docs/decisions/0139-a-workflow-run-is-hosted-inside-the-home.md) §2, §4, §7): a picker over the project's valid
 * workflows, a form for its declared inputs, a confirmation answered by `Ctrl+Y`, and one call to {@link RunHost.start}.
 *
 * **A popup of three steps** ([ADR-0148](../../../../docs/decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) §1, §3;
 * MVP-11 unit 6): the flow is drawn in the popup frame through `framedFlow` ({@link RUN_FRAME}: `/run` from Home, the rail
 * `Workflow · Inputs · Confirm`). The picker is the first step, every input is asked on the second, and the confirmation is the third: the chord
 * card framed (the run's question, what the run can do in its facts, `[Ctrl+Y] Start it · [Ctrl+N] Cancel`), whose guards are the chord card's,
 * unchanged. It was a Yes/No choice that defaulted to No; ADR-0148 §3 makes it a chord, as every step that starts or writes something is. The
 * start itself is no step of the popup: the frame is taken away while the host starts the leg (`unframed`), so the MCP consent card the leg may
 * raise on the same channel is drawn as the card it always was, never inside the `/run` frame with a stale step on its rail.
 *
 * **What it leaves behind** (ADR-0148 §6). Nothing in the Home's notice or a transcript: a run that started opens the run view and the launch
 * says so in one notification ({@link startedNotice}); a cancel says {@link LAUNCH_CANCELLED}; a refusal found before anything was opened (no
 * workflow, a leg already running) is one notification too. A start that FAILED after the popup opened (the file changed, an input the
 * workflow refuses, the host's own refusal) is said inside the popup, in its own words and whole, on a last step that `Enter` or `Esc` closes:
 * those sentences carry the remedy and are longer than a notification's 54 columns, and a popup's errors stay in the popup (§5).
 *
 * **Every word a project wrote is scrubbed before it reaches the channel** ({@link bounded}: the full scrub of a Home flow, `flowText`): a
 * workflow's name, a path, an input's description and default, a value typed into the form, a catalog's reason, a server's name. The chord
 * step's own pass over its body only makes key tokens inert; it would draw a name that says `Press Ctrl+Y now` as written.
 *
 * **A pure machine plus its effects.** {@link reduceLaunch} is the whole flow as a pure function of a state and an event; it returns the
 * next state and the effects to run, and does nothing else. The driver ({@link createRunLaunch}) runs each effect through a port (the
 * native prompt flow, the catalog, the host) and feeds the answer back as an event. Every event that answers a prompt carries the TURN
 * of the prompt it answers, and the reducer ignores one whose turn is not the current one: a second `Enter` that reaches the machine
 * in the same tick as the first answers a prompt that is already gone, so it starts nothing. The `starting` state IS the single-flight
 * latch (ADR-0139 §2): a second confirmation finds the machine past `confirming` and emits no second `start`.
 *
 * **A secret never enters the machine.** The machine's state and events hold the names and the non-secret values only. A masked field's
 * value goes from the native password prompt into a {@link SecretHold} the driver closes over, and leaves it only through the
 * {@link HostedSecretPort} handed to `start`, which empties it. It is in no state, no event, no notice and no log line; a field that is
 * left (`Esc` back, `Ctrl+C`, a refusal) wipes its entry.
 *
 * **`Esc` steps back one field and `Ctrl+C` leaves** (ADR-0139 §5): every field and the confirmation open with `escape: 'back'`; the
 * picker has nothing to step back to, so `Esc` there leaves. A typed-ahead `Enter` at the confirmation answers nothing: only `Ctrl+Y` starts,
 * past the chord card's guards.
 */

/** The popup frame of `/run`: its name, its origin and its three steps (ADR-0148 §1). The rail stays where the flow puts it. */
export const RUN_FRAME: FramedFlowOptions = {
  title: '/run',
  origin: 'home',
  stepNames: ['Workflow', 'Inputs', 'Confirm'],
  progress: 'manual',
};
/** The steps of {@link RUN_FRAME}, by what is asked on them. */
const STEP = { workflow: 0, inputs: 1, confirm: 2 } as const;
/** The confirmation's answers, as its legend row names them (`[Ctrl+Y] Start it · [Ctrl+N] Cancel · Esc back · [Ctrl+C] denies`, whole at 80×24). */
export const RUN_CONFIRM_ALLOW = 'Start it';
export const RUN_CONFIRM_DENY = 'Cancel';

/** A workflow the picker offers. */
export interface LaunchChoice {
  /** The project-relative path the host resolves exactly as `relavium run <path>` does, so a file named other than its id still runs. */
  readonly path: string;
  readonly slug: string;
  /** What the picker shows, already sanitized and bounded. */
  readonly label: string;
}

/** One declared input, as the form asks it. */
export interface LaunchField {
  readonly name: string;
  readonly type: InputDecl['type'];
  readonly secret: boolean;
  /** An answer is required: declared required, with no default. */
  readonly required: boolean;
  /** The prompt text: the name, its type and what the author wrote, sanitized and bounded. */
  readonly label: string;
}

type InputDecl = NonNullable<WorkflowDefinition['workflow']['inputs']>[number];

/**
 * What the form has so far: the workflow, its fields and the NON-SECRET values given (never a masked one).
 *
 * `sourceDigest` is the digest of the exact file text of ONE read: the pick-time `catalog.load`. The fields, the `choice.label` the
 * confirmation prints (rebuilt at the pick from that read, not taken from the list's) and the values asked for are all from it, so
 * the digest binds what the confirmation names and asks. It goes to the host with the start, which refuses when the file it reads is
 * not that text (LAUNCH-5). The separate reference digest binds declared agent sources. Configuration and runtime grants are resolved by the start.
 */
interface LaunchForm {
  readonly choice: LaunchChoice;
  readonly fields: readonly LaunchField[];
  readonly values: Readonly<Record<string, string>>;
  readonly sourceDigest: string;
  readonly referenceDigest?: string | undefined;
  /** The file scope the confirmation names, as read with the same file: the start refuses when the project's has changed since. */
  readonly fsScope: LaunchFsScope | undefined;
}

export type LaunchState =
  | { readonly kind: 'idle'; readonly turn: number }
  | { readonly kind: 'picking'; readonly turn: number; readonly choices: readonly LaunchChoice[] }
  | {
      readonly kind: 'asking';
      readonly turn: number;
      readonly choices: readonly LaunchChoice[];
      readonly form: LaunchForm;
      readonly index: number;
    }
  | {
      readonly kind: 'confirming';
      readonly turn: number;
      readonly choices: readonly LaunchChoice[];
      readonly form: LaunchForm;
    }
  | {
      readonly kind: 'starting';
      readonly turn: number;
      readonly choice: LaunchChoice;
      readonly form: LaunchForm;
    }
  | { readonly kind: 'closed'; readonly turn: number; readonly notice: string };

export type LaunchEvent =
  | { readonly kind: 'opened'; readonly choices: readonly LaunchChoice[] }
  | {
      readonly kind: 'picked';
      readonly turn: number;
      readonly choice: LaunchChoice;
      readonly fields: readonly LaunchField[];
      /** The digest of the file text `fields` were built from, carried to the start. */
      readonly sourceDigest: string;
      readonly referenceDigest?: string | undefined;
      /** The file scope read with it (`undefined` when the configuration could not be read: the start then reads it and refuses). */
      readonly fsScope?: LaunchFsScope | undefined;
    }
  /** The answer to the field being asked. `undefined` for a masked field (its value is in the hold, not here) or an omitted one. */
  | { readonly kind: 'answered'; readonly turn: number; readonly value: string | undefined }
  | { readonly kind: 'back'; readonly turn: number }
  | { readonly kind: 'confirmed'; readonly turn: number; readonly yes: boolean }
  | { readonly kind: 'launched'; readonly turn: number; readonly notice: string }
  /**
   * Leave the flow: `Ctrl+C`, a refusal, the Home closing, an aborted flow. In every state it closes the flow with the notice, `starting`
   * included: a flow that found its start already aborted would otherwise never settle, and `/run` and `r` would join a dead promise. A
   * stop that reaches `starting` BEFORE the driver called the host starts nothing; one that arrives after the host has the start closes
   * the flow and wipes what is held, and the host's late answer is ignored. The abort of the flow's signal is that stop, and the same
   * signal is the host's: it stops the host's leg while it prepares, so the start that was in flight cannot start a run afterwards
   * (a started run is the run view's to cancel).
   */
  | { readonly kind: 'stop'; readonly notice?: string | undefined };

export type LaunchEffect =
  | { readonly kind: 'pick'; readonly turn: number; readonly choices: readonly LaunchChoice[] }
  | {
      readonly kind: 'ask';
      readonly turn: number;
      readonly field: LaunchField;
      readonly position: number;
      readonly total: number;
      readonly form: LaunchForm;
    }
  | { readonly kind: 'confirm'; readonly turn: number; readonly form: LaunchForm }
  | { readonly kind: 'start'; readonly turn: number; readonly form: LaunchForm }
  /** Wipe masked values: the named ones (a field being left), or all of them. */
  | { readonly kind: 'forget'; readonly names: readonly string[] | 'all' }
  | { readonly kind: 'close'; readonly notice: string };

export interface LaunchStep {
  readonly state: LaunchState;
  readonly effects: readonly LaunchEffect[];
}

export const LAUNCH_CANCELLED = 'Run cancelled.';
export const LAUNCH_NO_WORKFLOWS =
  'No workflows to run in this project. Use /create, /author or Try sample in /workflows.';

/** What `open(slug)` says when no valid workflow of the project carries that slug: no flow is begun and nothing is read by it. */
export function launchNotOffered(slug: string): string {
  return `Not started. ${bounded(slug, LABEL_LIMIT)} is not a valid workflow of this project.`;
}

/**
 * The names two files are known by in a refusal: their file names, without the workflow suffix when that leaves two different stems. A
 * path is longer than the message row (78 columns), so a message that carried paths showed none of them. The suffix stays when the two
 * stems are equal (`deploy.yaml` and `deploy.relavium.yaml` would otherwise both read `deploy`, and no remedy could tell them apart).
 */
function fileNames(first: string, second: string): readonly [string, string] {
  const a = basename(first);
  const b = basename(second);
  return fileStem(a) === fileStem(b) ? [a, b] : [fileStem(a), fileStem(b)];
}

/**
 * What `open(slug, path)` says when the file that holds `slug` now is not the one the list showed: a file that changed its id since the list
 * was read, or a second file that took the slug, would otherwise be confirmed and run under a file the person never saw. No flow is begun.
 * The remedy comes first, then the file that holds the slug now, by its full file name. The listed file is not named: the list reads again,
 * and naming it as well made the sentence longer than the 78-column row when the two names keep their suffixes.
 */
export function launchMoved(slug: string, now: string): string {
  return `Not started. Open the list again: ${bounded(slug, LABEL_LIMIT)} is now in ${bounded(basename(now), REASON_LIMIT)}.`;
}

/**
 * What `open(slug)` says when two valid files of the project declare that workflow id: no flow is begun, because which of the two a
 * `slug` means is not for this flow to guess (the export refuses a clash the same way). The remedy comes first, then the two file names
 * (the catalog's own paths are not shown; see {@link fileNames}).
 */
export function launchAmbiguous(slug: string, first: string, second: string): string {
  const [firstName, secondName] = fileNames(first, second);
  return `Not started. Rename one of ${bounded(firstName, REASON_LIMIT)} or ${bounded(secondName, REASON_LIMIT)}: both declare ${bounded(slug, LABEL_LIMIT)}.`;
}

/**
 * What the launch says when the file the person picked declares another workflow id by the time it is read: the list (or the row) is stale,
 * and nothing is confirmed under a name the file no longer carries. The remedy first, then the id the file declares now.
 */
export function launchChanged(slug: string, now: string): string {
  return `Not started. Open the list again: the file listed as ${bounded(slug, LABEL_LIMIT)} declares ${bounded(now, LABEL_LIMIT)} now.`;
}

const IGNORED = (state: LaunchState): LaunchStep => ({ state, effects: [] });

function withValue(
  values: Readonly<Record<string, string>>,
  name: string,
  value: string,
): Readonly<Record<string, string>> {
  // A null-prototype accumulator: an input may be named `__proto__` (the name grammar allows it).
  const out: Record<string, string> = Object.create(null) as Record<string, string>;
  for (const key of Object.keys(values)) out[key] = values[key] ?? '';
  out[name] = value;
  return out;
}

function withoutValue(
  values: Readonly<Record<string, string>>,
  name: string,
): Readonly<Record<string, string>> {
  const out: Record<string, string> = Object.create(null) as Record<string, string>;
  for (const key of Object.keys(values)) if (key !== name) out[key] = values[key] ?? '';
  return out;
}

function ask(turn: number, form: LaunchForm, index: number): LaunchEffect {
  const field = form.fields[index];
  if (field === undefined) throw new CliError('cli_internal', 'launch form index out of range');
  return { kind: 'ask', turn, field, position: index + 1, total: form.fields.length, form };
}

/** Go to the field at `index`, or to the confirmation when the form has no more. */
function toField(
  state: { readonly turn: number },
  choices: readonly LaunchChoice[],
  form: LaunchForm,
  index: number,
  forget: readonly string[],
): LaunchStep {
  const turn = state.turn + 1;
  const wipe: LaunchEffect[] = forget.length === 0 ? [] : [{ kind: 'forget', names: forget }];
  if (index < form.fields.length)
    return {
      state: { kind: 'asking', turn, choices, form, index },
      effects: [...wipe, ask(turn, form, index)],
    };
  return {
    state: { kind: 'confirming', turn, choices, form },
    effects: [...wipe, { kind: 'confirm', turn, form }],
  };
}

function toPicker(
  state: Extract<LaunchState, { kind: 'asking' | 'confirming' }>,
  forget: LaunchEffect,
): LaunchStep {
  const turn = state.turn + 1;
  return {
    state: { kind: 'picking', turn, choices: state.choices },
    effects: [forget, { kind: 'pick', turn, choices: state.choices }],
  };
}

function closeWith(state: LaunchState, notice: string): LaunchStep {
  return {
    state: { kind: 'closed', turn: state.turn + 1, notice },
    effects: [
      { kind: 'forget', names: 'all' },
      { kind: 'close', notice },
    ],
  };
}

function reduceAnswer(
  state: Extract<LaunchState, { kind: 'asking' }>,
  value: string | undefined,
): LaunchStep {
  const field = state.form.fields[state.index];
  if (field === undefined) return IGNORED(state);
  // A masked value is not an event payload: the driver answers a masked field with `undefined` and keeps the value in the hold, so the
  // machine never sees one. An empty answer is "omitted" and records nothing.
  const values =
    field.secret || value === undefined || value === ''
      ? withoutValue(state.form.values, field.name)
      : withValue(state.form.values, field.name, value);
  return toField(state, state.choices, { ...state.form, values }, state.index + 1, []);
}

function reduceBack(
  state: Extract<LaunchState, { kind: 'asking' | 'confirming' }>,
  options: LaunchReduceOptions,
): LaunchStep {
  const index = state.kind === 'asking' ? state.index : state.form.fields.length;
  const previous = state.form.fields[index - 1];
  if (previous === undefined) {
    // Started from the `/workflows` popup the picker was skipped, and `Esc` at the first thing asked goes back to THAT popup, not to a list
    // the person never opened (OD-24 D1): the flow ends, saying nothing, and the host that started it puts the popup back.
    if (options.toOpener === true) return closeWith(state, '');
    return toPicker(state, { kind: 'forget', names: 'all' });
  }
  // Ordinary values survive only in this form. Masked entries are
  // forgotten before the field is shown again.
  return toField(
    state,
    state.choices,
    state.form,
    index - 1,
    previous.secret ? [previous.name] : [],
  );
}

/** What changes the machine's answer to an event beyond the state: the launch was started from another popup, which `Esc` goes back to. */
export interface LaunchReduceOptions {
  readonly toOpener?: boolean;
}

type EventOf<Kind extends LaunchEvent['kind']> = Extract<LaunchEvent, { readonly kind: Kind }>;

function reduceOpened(state: LaunchState, event: EventOf<'opened'>): LaunchStep {
  if (state.kind !== 'idle') return IGNORED(state);
  if (event.choices.length === 0) return closeWith(state, LAUNCH_NO_WORKFLOWS);
  const turn = state.turn + 1;
  return {
    state: { kind: 'picking', turn, choices: event.choices },
    effects: [{ kind: 'pick', turn, choices: event.choices }],
  };
}

function reducePicked(state: LaunchState, event: EventOf<'picked'>): LaunchStep {
  if (state.kind !== 'picking' || event.turn !== state.turn) return IGNORED(state);
  const form: LaunchForm = {
    choice: event.choice,
    fields: event.fields,
    values: Object.create(null) as Record<string, string>,
    sourceDigest: event.sourceDigest,
    ...(event.referenceDigest === undefined ? {} : { referenceDigest: event.referenceDigest }),
    fsScope: event.fsScope,
  };
  return toField(state, state.choices, form, 0, []);
}

function reduceAnswered(state: LaunchState, event: EventOf<'answered'>): LaunchStep {
  if (state.kind !== 'asking' || event.turn !== state.turn) return IGNORED(state);
  return reduceAnswer(state, event.value);
}

function reduceBackEvent(
  state: LaunchState,
  event: EventOf<'back'>,
  options: LaunchReduceOptions,
): LaunchStep {
  if ((state.kind !== 'asking' && state.kind !== 'confirming') || event.turn !== state.turn)
    return IGNORED(state);
  return reduceBack(state, options);
}

function reduceConfirmed(state: LaunchState, event: EventOf<'confirmed'>): LaunchStep {
  // THE LATCH (ADR-0139 §2): only the current confirmation answers, and answering moves the machine on. A second `Enter` in the
  // same tick finds `starting` here, and emits nothing.
  if (state.kind !== 'confirming' || event.turn !== state.turn) return IGNORED(state);
  if (!event.yes) return closeWith(state, LAUNCH_CANCELLED);
  const turn = state.turn + 1;
  return {
    state: { kind: 'starting', turn, choice: state.form.choice, form: state.form },
    effects: [{ kind: 'start', turn, form: state.form }],
  };
}

function reduceLaunched(state: LaunchState, event: EventOf<'launched'>): LaunchStep {
  if (state.kind !== 'starting' || event.turn !== state.turn) return IGNORED(state);
  return closeWith(state, event.notice);
}

/**
 * The whole launch flow as a pure function: a state and an event in, the next state and the effects to run out. Nothing here reads a
 * clock, a prompt, a file or a host. An event for a prompt that is no longer the current one is ignored. Each event has its own small
 * reducer above, so what one answers is read in one place.
 */
export function reduceLaunch(
  state: LaunchState,
  event: LaunchEvent,
  options: LaunchReduceOptions = {},
): LaunchStep {
  if (state.kind === 'closed') return IGNORED(state);
  switch (event.kind) {
    case 'opened':
      return reduceOpened(state, event);
    case 'stop':
      // `starting` is no exception: an ignored stop left `done` pending for good when the flow was aborted before the host was called.
      return closeWith(state, event.notice ?? LAUNCH_CANCELLED);
    case 'picked':
      return reducePicked(state, event);
    case 'answered':
      return reduceAnswered(state, event);
    case 'back':
      return reduceBackEvent(state, event, options);
    case 'confirmed':
      return reduceConfirmed(state, event);
    case 'launched':
      return reduceLaunched(state, event);
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// The catalog the picker offers, and the one-line reasons for what it does not.
// ---------------------------------------------------------------------------------------------------------------------

/** The tiers of `[defaults].fs_scope`, as the run host's tool environment reads them (`sandboxed` when the config names none). */
export type LaunchFsTier = NonNullable<LoadedConfig['config']['fsScope']>;

/**
 * The file scope a start would run under, read when the workflow was picked: the tier, and whether a repository's own configuration set it.
 * The only layers that carry `fs_scope` are the project and workspace files, so a tier that is not the default always came from the
 * repository (`.relavium/project.toml` or `workspace.toml`).
 */
export interface LaunchFsScope {
  readonly tier: LaunchFsTier;
  readonly fromRepository: boolean;
}

/** A workflow file read once: what it parsed to, and the digest of the exact text that was parsed. */
export interface LoadedWorkflow {
  readonly sourcePath?: string | undefined;
  readonly workspace?: string | undefined;
  readonly definition: WorkflowDefinition;
  /** `workflowSourceDigest` of the text `definition` was parsed from: the one the start is later checked against. */
  readonly sourceDigest: string;
  readonly referenceDigest?: string | undefined;
  /**
   * The file scope the same pick found. A catalog that reports none (a stub) leaves the confirmation naming no scope, which reads as the
   * default, so the start is bound to `sandboxed`: the scope the confirmation implied.
   */
  readonly fsScope?: LaunchFsScope | undefined;
  /**
   * Where the same pick read the file, as the confirmation names it (`File: …`, round 2 sitting #2 F3): its real path, every link followed,
   * from `~` (whole outside the home), scrubbed and cut at its front. The project directory is in it, so a confirmation built from a file
   * another directory holds (a link in the Home's path repointed) shows that directory. A catalog that reports none (a stub) names none.
   */
  readonly place?: string | undefined;
  readonly advisory?: string | undefined;
}

/** The project's workflow files and their parsed definitions, behind a port so the flow is testable without a project. */
export interface LaunchCatalog {
  /** Every workflow file, valid or not. May throw a {@link CliError} (an unreadable catalog directory). */
  readonly list: () => readonly CatalogEntry[];
  /**
   * Read and parse one file by its project-relative path, ONCE: the definition and the digest come from the same text, so the form and
   * the confirmation built from the first are bound by the second. Throws a {@link CliError} for a path that no longer resolves or parses.
   */
  readonly load: (path: string) => LoadedWorkflow;
  /**
   * What the `/workflows` popup's detail step shows of the file at `path` (its description, its inputs, the chain of its nodes), from the same
   * read and parse {@link load} makes but with no digest, no file scope and no configuration read: nothing here is bound to a start. Absent on a
   * catalog that has none (a stub): the popup then says the workflow could not be read. Throws a {@link CliError} as {@link load} does.
   */
  readonly describe?: ((path: string) => WorkflowDetail) | undefined;
}

/**
 * The catalog of the project the Home is in. The project directory is found afresh on every read, as a chat finds it when it is
 * built: a `.relavium/` that `/init` made in this very Home, or another terminal's checkout, is seen without a restart.
 */
export function createProjectCatalog(options: {
  readonly cwd: string;
  readonly projectConfigDir: () => string | undefined;
  readonly homeDir: string;
  /** The global `--config` override, as a start loads its configuration (so the scope shown is the scope a start reads). */
  readonly configPath?: string | undefined;
}): LaunchCatalog {
  const { cwd, homeDir } = options;
  return {
    list: () => {
      const projectConfigDir = options.projectConfigDir();
      return projectConfigDir === undefined
        ? []
        : discoverCatalog({ projectConfigDir, cwd, kind: 'workflows', homeDir });
    },
    describe: (path) => {
      const source = resolveWorkflowSource(path, {
        cwd,
        projectConfigDir: options.projectConfigDir(),
        homeDir,
      });
      try {
        return buildWorkflowDetail(
          parseWorkflow(source.yaml, { source: sourceLabel(cwd, source.path) }),
        );
      } catch (cause) {
        if (cause instanceof WorkflowParseError)
          throw classified(
            'validation_failed',
            new CliError('invalid_invocation', cause.message, { cause }),
            { stage: 'validation' },
          );
        throw cause;
      }
    },
    load: (path) => {
      const source = resolveWorkflowSource(path, {
        cwd,
        projectConfigDir: options.projectConfigDir(),
        homeDir,
      });
      try {
        const parsed = parseWorkflow(source.yaml, { source: sourceLabel(cwd, source.path) });
        // A composed launch reads only the root during field entry. The
        // interactive tree review owns all transitive resolution.
        const prepared = parsed.workflow.nodes.some((node) => node.type === 'subworkflow')
          ? { definition: parsed, advisories: [], referenceDigest: undefined }
          : prepareAuthoredWorkflow(parsed, source.path, homeDir);
        const definition = prepared.definition;
        // The digest is of the very string the parse was given. The host digests the string IT reads the same way, before it parses.
        return {
          definition,
          sourcePath: source.path,
          workspace: cwd,
          sourceDigest: workflowSourceDigest(source.yaml),
          ...(prepared.referenceDigest === undefined
            ? {}
            : { referenceDigest: prepared.referenceDigest }),
          ...(prepared.advisories.length === 0
            ? {}
            : { advisory: advisorySummary(prepared.advisories) }),
          fsScope: readFsScope(cwd, homeDir, options.configPath),
          place: workflowPlace(resolve(cwd, source.path), homeDir),
        };
      } catch (cause) {
        if (cause instanceof WorkflowParseError)
          throw classified(
            'validation_failed',
            new CliError('invalid_invocation', cause.message, { cause }),
            { stage: 'validation' },
          );
        throw cause;
      }
    },
  };
}

/**
 * The file scope a start from `cwd` would use, read the way the start reads it. A configuration that cannot be read REFUSES the pick
 * (L1), with the file named from the project or `~` and never by its absolute path: the start would refuse it anyway, and a
 * confirmation that named no scope because none could be read would read as `sandboxed`, which is a claim nobody checked. The refusal
 * comes before the form, so no input (a masked one above all) is typed for a start that cannot happen.
 */
function readFsScope(cwd: string, homeDir: string, configPath: string | undefined): LaunchFsScope {
  try {
    const { config } = loadResolvedConfig({ cwd, configPath, home: homeDir });
    return { tier: config.fsScope ?? 'sandboxed', fromRepository: config.fsScope !== undefined };
  } catch (cause) {
    const shown = faultForTranscript(cause, { cwd, homeDir });
    if (shown instanceof ConfigError)
      throw new CliError('invalid_invocation', `Not started. ${shown.message}`, { cause: shown });
    throw cause;
  }
}

/** What the confirmation's `File:` row starts with. */
const PLACE_LEAD = 'File: ';
/**
 * How many columns that row gives the path: ONE row of the popup at the floor (80 columns: its inner width, 66, less the lead), so the longest
 * confirmation still fits 80×24 and is answerable. Its END is kept, the part that names the project and the file.
 */
const PLACE_LIMIT = popupInnerWidth(POPUP_FLOOR.columns, 'standard') - PLACE_LEAD.length;

/**
 * The confirmation's `File:` row for a workflow file read at `path` ({@link LoadedWorkflow.place}): the real path (a file that went between
 * the read and this call keeps the path it was read by, which the start reads again), as a person reads a path outside the project: from `~`,
 * or whole. Through the Home's row scrub (`foldKeyLookalikes(workRowText(...))`: the full scrub `flowLine`, then a `▼ 9 more` or `^ N more`
 * marker, a bracketed key such as `[Enter]` and an arrow a directory name brings folded, as every stored name drawn beside real keys is) and
 * cut at its front.
 */
function workflowPlace(path: string, homeDir: string): string {
  let real = path;
  try {
    real = realpathSync.native(path);
  } catch {
    // kept as read
  }
  return `${PLACE_LEAD}${placeForDisplay(real, displayRoots(undefined, homeDir), PLACE_LIMIT, placeRowText)}`;
}

/** A path as the `File:` row draws it: the Home's row scrub. */
function placeRowText(text: string): string {
  return foldKeyLookalikes(workRowText(text));
}

const LABEL_LIMIT = 60;
const REASON_LIMIT = 80;
const SKIPPED_LISTED = 3;

/**
 * What a workflow is called on the picker, the confirmation and the notices: its name, or its id when it has none. One rule for the list read and
 * the pick read. It is drawn in a popup beside real keys, so it passes the one scrub every stored name drawn in a popup passes (`placeRowText`:
 * the Home's row scrub, as `/workflows` draws the same name), not the flow scrub alone: the confirmation and the detail show ONE name, in one
 * form (review round 3, O3-6).
 */
function workflowLabel(name: string | undefined, id: string): string {
  return cut(placeRowText(name ?? id), LABEL_LIMIT);
}

/**
 * Text a project, a file or a person wrote, as the popup may draw it: the full scrub of a Home flow (`flowText`: secrets scrubbed, control,
 * bidirectional and invisible characters removed, compatibility forms folded, host glyphs blanked, an answer chord replaced, key tokens and the
 * legend separator made inert), its line and paragraph separators folded to a space (the popup's body folds them as it draws, and a word that
 * reaches a notification or a row of the `/workflows` popup is one row too), then cut to `limit`.
 */
function bounded(text: string, limit: number): string {
  return cut(flowLine(text), limit);
}

/**
 * Text this module COMPOSED from scrubbed pieces and its own words, cut to `limit` with the ellipsis. It is not scrubbed again: the scrub
 * blanks host glyphs, and the ellipsis a piece was cut with is one (a second pass would turn every `…` into `...`).
 */
function cut(text: string, limit: number): string {
  return text.length <= limit ? text : `${text.slice(0, limit - 1)}…`;
}

/** The first of `forms` that a notification draws whole (54 columns: beside a popup's way back at 80×24), else the last of them cut. */
function fitted(...forms: readonly [string, ...string[]]): string {
  const fits = forms.find((text) => displayWidth(text) <= POPUP_NOTICE_MAX_COLUMNS);
  return fits ?? clipLine(forms[forms.length - 1] ?? '', POPUP_NOTICE_MAX_COLUMNS);
}

/** A notice's first sentence (what it says before the remedy that follows it), or the whole notice when it has one sentence. */
function firstSentence(text: string): string {
  return /^.*?[.!?](?=\s|$)/u.exec(text)?.[0] ?? text;
}

/** Where the directory of `path` ends: just after its last separator (either kind), or at the start when it has none. */
function directoryEnd(path: string): number {
  return Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1;
}

/**
 * The directory every path of `paths` begins with, with its separator: what a list of files in one place need not say on every row (`.relavium/
 * workflows/` for the project's workflows). Nothing when they share none, or when there are none. It is cut at a separator, never inside a name.
 */
function sharedDirectory(paths: readonly string[]): string {
  const [first, ...rest] = paths;
  if (first === undefined) return '';
  let shared = first.slice(0, directoryEnd(first));
  for (const path of rest)
    while (!path.startsWith(shared)) shared = shared.slice(0, directoryEnd(shared.slice(0, -1)));
  return shared;
}

/** The valid entries as choices, and the invalid ones as one line saying why they are not offered. */
export function offeredWorkflows(entries: readonly CatalogEntry[]): {
  readonly choices: readonly LaunchChoice[];
  readonly skipped: string | undefined;
} {
  const choices: LaunchChoice[] = [];
  const invalid: CatalogEntry[] = [];
  for (const entry of entries) {
    if (entry.valid)
      choices.push({
        path: entry.path,
        slug: entry.slug,
        label: workflowLabel(entry.name, entry.slug),
      });
    else invalid.push(entry);
  }
  if (invalid.length === 0) return { choices, skipped: undefined };
  const listed = invalid
    .slice(0, SKIPPED_LISTED)
    .map(
      (entry) =>
        `${bounded(entry.slug, LABEL_LIMIT)} (${bounded(entry.error ?? 'could not be read', REASON_LIMIT)})`,
    );
  const more = invalid.length > listed.length ? `, and ${invalid.length - listed.length} more` : '';
  return { choices, skipped: `Not offered, the file is not valid: ${listed.join('; ')}${more}.` };
}

// ---------------------------------------------------------------------------------------------------------------------
// The form: one field per declared input, validated by the one core validator.
// ---------------------------------------------------------------------------------------------------------------------

const DESCRIPTION_LIMIT = 100;
const DEFAULT_LIMIT = 40;

function scalarDefault(value: unknown): string | undefined {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
    ? String(value)
    : undefined;
}

/** One field per declared input, in declaration order; what the author wrote passes the sanitize floor. */
export function launchFields(def: WorkflowDefinition): readonly LaunchField[] {
  const declared = def.workflow.inputs ?? [];
  return declared.map((decl, index) => {
    const secret = decl.type === 'secret';
    const required = decl.required === true && decl.default === undefined;
    const traits = [decl.type, required ? 'required' : 'optional'];
    // A scalar default is shown; a list or an object is not (and a secret has none).
    const scalar = scalarDefault(decl.default);
    const fallback =
      !secret && scalar !== undefined ? `default ${bounded(scalar, DEFAULT_LIMIT)}` : undefined;
    if (fallback !== undefined) traits.push(fallback);
    const description =
      decl.description === undefined || decl.description === ''
        ? ''
        : ` — ${bounded(decl.description, DESCRIPTION_LIMIT)}`;
    return {
      name: decl.name,
      type: decl.type,
      secret,
      required,
      label: `Input ${String(index + 1)} of ${String(declared.length)}: ${decl.name} (${traits.join(', ')})${description}`,
    };
  });
}

function nullProto(name: string, value: string): Record<string, string> {
  const out: Record<string, string> = Object.create(null) as Record<string, string>;
  out[name] = value;
  return out;
}

/**
 * What is wrong with one field's value, or `undefined`. The workflow's own validator runs over a workflow that declares only this
 * input, so it judges exactly this value (its type, its enum, its bounds) and none of the inputs not asked yet. The text it returns
 * is the validator's structural, value-free reason, so a rejected secret is never echoed.
 */
export function fieldIssue(
  def: WorkflowDefinition,
  field: LaunchField,
  value: string,
): string | undefined {
  if (value === '') return field.required ? 'A value is required.' : undefined;
  const decl = (def.workflow.inputs ?? []).find((candidate) => candidate.name === field.name);
  if (decl === undefined) return 'This input is not declared by the workflow.';
  const probe: WorkflowDefinition = { ...def, workflow: { ...def.workflow, inputs: [decl] } };
  try {
    const given = nullProto(field.name, value);
    const coerced = field.secret ? resolveInputs(probe, {}, given) : resolveInputs(probe, given);
    const admitted = resolveAndValidateWorkflowInputs(probe, coerced);
    return admitted.ok
      ? undefined
      : bounded(admitted.issues[0]?.message ?? 'The value is not valid.', 160);
  } catch (cause) {
    return isCliError(cause) ? bounded(cause.message, 160) : 'The value is not valid.';
  }
}

/** The whole form, once: what `prepareRun` will check again, so a refusal is found while the person is still in the form. */
function formIssue(
  def: WorkflowDefinition,
  values: Readonly<Record<string, string>>,
  secrets: Readonly<Record<string, string>>,
): string | undefined {
  try {
    const admitted = resolveAndValidateWorkflowInputs(def, resolveInputs(def, values, secrets));
    // The validator's sentence may name what the workflow declares (an input, an enum value): through the scrub, as every word of the popup.
    return admitted.ok ? undefined : flowLine(inputAdmissionMessage(admitted.issues));
  } catch (cause) {
    return isCliError(cause) ? bounded(cause.message, 240) : 'The inputs are not valid.';
  }
}

const SUMMARY_VALUE_LIMIT = 24;
const SUMMARY_LIMIT = 200;

/**
 * The confirmation's question: the workflow and each input, a masked one by name only. When the inputs do not all fit
 * {@link SUMMARY_LIMIT}, as many whole `name=value` entries as fit are shown and the rest are counted (`and 3 more`), so a later input is
 * never silently out of the question (M-3). Even the first may not fit (a long label): the count then stands alone.
 */
/** One `name=value` per input that was given (or is secret): a masked one by name only, never its value. */
function givenInputs(form: LaunchForm, masked: ReadonlySet<string>): readonly string[] {
  return form.fields
    .filter((field) => field.secret || Object.hasOwn(form.values, field.name))
    .map((field) => {
      if (!field.secret)
        return `${field.name}=${bounded(form.values[field.name] ?? '', SUMMARY_VALUE_LIMIT)}`;
      return masked.has(field.name) ? `${field.name}=••••` : `${field.name}=(none)`;
    });
}

/** ` with a=1, b=2`, with what did not fit counted: ` with a=1 and 3 more`, or ` with 4 inputs` when not even one entry fits. */
function inputsClause(given: readonly string[], shown: number): string {
  const hidden = given.length - shown;
  if (given.length === 0) return '';
  if (shown === 0) return ` with ${String(hidden)} input${hidden === 1 ? '' : 's'}`;
  const listed = given.slice(0, shown).join(', ');
  return hidden === 0 ? ` with ${listed}` : ` with ${listed} and ${String(hidden)} more`;
}

function confirmationQuestion(form: LaunchForm, masked: ReadonlySet<string>): string {
  const given = givenInputs(form, masked);
  const head = `Run ${form.choice.label}`;
  for (let shown = given.length; shown > 0; shown -= 1) {
    const question = `${head}${inputsClause(given, shown)}?`;
    if (question.length <= SUMMARY_LIMIT) return question;
  }
  return cut(`${head}${inputsClause(given, 0)}?`, SUMMARY_LIMIT);
}

// ---------------------------------------------------------------------------------------------------------------------
// What the run can do: the sentence that stands above the question.
// ---------------------------------------------------------------------------------------------------------------------

/** The most characters the host's sentence takes: four rows at 80 columns, so the whole card stays far inside 24 rows. */
const AUTHORITY_LIMIT = 280;
/** How many allowed commands and MCP servers are named before the rest are counted, and how much of each name is shown. */
const COMMANDS_SHOWN = 2;
const COMMAND_NAME_LIMIT = 22;
const SERVERS_SHOWN = 3;
const SERVER_NAME_LIMIT = 22;

/** The built-in tools' own classification, by id: the one place a tool is known to write, so no list of names is kept here. */
const TOOL_POLICY = new Map(BUILTIN_TOOLS.map((tool) => [tool.id, tool.policy]));

/**
 * The tools the workflow's agent nodes may call: a node's own `tools` (which only narrows) or else its inline agent's. Resolved external definitions participate just like inline agents.
 */
function grantedTools(def: WorkflowDefinition): ReadonlySet<string> {
  const inline = new Map<string, readonly string[] | undefined>();
  for (const agent of def.workflow.agents ?? [])
    if ('id' in agent) inline.set(agent.id, agent.tools);
  const granted = new Set<string>();
  for (const node of def.workflow.nodes)
    if (node.type === 'agent')
      for (const tool of node.tools ?? inline.get(node.agent_ref) ?? []) granted.add(tool);
  return granted;
}

/** The MCP servers the workflow's inline agents declare, by the name each is known by (a registration name, or the inline id), once each. */
function declaredServers(def: WorkflowDefinition): readonly string[] {
  const names = new Set<string>();
  for (const agent of def.workflow.agents ?? [])
    if ('id' in agent)
      for (const server of agent.mcp_servers ?? []) {
        const name = server.ref ?? server.id;
        if (name !== undefined) names.add(name);
      }
  return [...names];
}

/**
 * Author text inside the host's sentence: through the sanitize floor, bounded, and in double quotes (a quote inside it becomes an
 * apostrophe), so what the workflow's author wrote reads as a quoted name and can never continue the sentence it stands in.
 */
function quoted(text: string, limit: number): string {
  return `"${bounded(text, limit).replaceAll('"', "'")}"`;
}

/**
 * `run commands` with the first allowed ones NAMED (the exact entries, then the patterns), because a count says nothing about what
 * runs: one `bash` or `npm run x` is arbitrary code under the person's own account. It says the file scope does not limit them, because
 * the scope is the jail of the file tools and a command is not inside it. With no allowlist the tool is disabled (ADR-0029): a grant
 * alone lets nothing run, and nothing is said.
 */
function commandsClause(def: WorkflowDefinition, granted: ReadonlySet<string>): string | undefined {
  const allowed = [
    ...(def.workflow.tools?.allowedCommands ?? []),
    ...(def.workflow.tools?.allowedCommandGlobs ?? []),
  ];
  if (!granted.has('run_command') || allowed.length === 0) return undefined;
  const shown = allowed
    .slice(0, COMMANDS_SHOWN)
    .map((command) => quoted(command, COMMAND_NAME_LIMIT));
  const rest = allowed.length - shown.length;
  const more = rest > 0 ? `, and ${String(rest)} more` : '';
  return `run commands, which the file scope does not limit (${shown.join(', ')}${more})`;
}

/**
 * The built-in tools that start a process of their own (the git tools) are named by id: they run whatever git does with the working
 * tree, outside what the file scope bounds, and `run_command` has its own clause. Only the ids of tools the host itself ships are
 * named, so nothing an author wrote is put in this clause.
 */
function processToolsClause(granted: ReadonlySet<string>): string | undefined {
  const names = [...granted]
    .filter((tool) => tool !== 'run_command' && TOOL_POLICY.get(tool)?.spawnsProcess === true)
    .sort((a, b) => a.localeCompare(b, 'en'));
  return names.length === 0 ? undefined : `start processes (${names.join(', ')})`;
}

function serversClause(def: WorkflowDefinition): string | undefined {
  const servers = declaredServers(def);
  if (servers.length === 0) return undefined;
  const shown = servers.slice(0, SERVERS_SHOWN).map((name) => quoted(name, SERVER_NAME_LIMIT));
  const rest = servers.length - shown.length;
  const more = rest > 0 ? ` and ${String(rest)} more` : '';
  return `use MCP ${servers.length === 1 ? 'server' : 'servers'} ${shown.join(', ')}${more}`;
}

/** The file-scope sentence of the authority note: the tier, and that this repository's own configuration set it when it did. */
function fileScopeSentence(fsScope: LaunchFsScope): string {
  const source = fsScope.fromRepository ? ', set by this repository' : '';
  return `File scope: ${fsScope.tier}${source}.`;
}

/**
 * What a Yes lets the run do, in one bounded passage that is the HOST's: it is drawn as its own row above the question (the card's
 * note), so the workflow's name, which the question carries, cannot continue it, and every author word inside it is quoted. It is
 * built from the SAME bytes the confirmation binds: the definition read at the pick (its digest goes to the start) and the file scope
 * read with it (which the start checks again). The run is unattended: nothing asks again.
 *
 * - The file scope comes FIRST and is shown whenever it is not the default (`sandboxed`): a repository's own configuration can widen
 *   it, and the person confirming a workflow has not read that file.
 * - Then what the workflow's own definition grants: running commands (the first allowed ones named, and the words that the file scope
 *   does not limit them), the git tools by id, writing files, and the MCP servers it starts (a local program still meets its own
 *   consent card).
 *
 * `undefined` when there is nothing to say, so a workflow that can only read inside its workspace is asked about as it always was.
 */
export function launchAuthorityNote(
  def: WorkflowDefinition,
  fsScope: LaunchFsScope | undefined,
): string | undefined {
  const granted = grantedTools(def);
  const clauses = [
    commandsClause(def, granted),
    processToolsClause(granted),
    [...granted].some((tool) => TOOL_POLICY.get(tool)?.fsWrite === true)
      ? 'write files'
      : undefined,
    serversClause(def),
  ].filter((clause): clause is string => clause !== undefined);
  const sentences = [
    fsScope === undefined || fsScope.tier === 'sandboxed' ? undefined : fileScopeSentence(fsScope),
    clauses.length === 0 ? undefined : `This run can ${clauses.join('; ')}.`,
  ].filter((sentence): sentence is string => sentence !== undefined);
  return sentences.length === 0 ? undefined : cut(sentences.join(' '), AUTHORITY_LIMIT);
}

// ---------------------------------------------------------------------------------------------------------------------
// The masked values, held away from everything else.
// ---------------------------------------------------------------------------------------------------------------------

interface SecretHold {
  readonly set: (name: string, value: string) => void;
  readonly names: () => ReadonlySet<string>;
  /** A fresh copy for ONE validation call; it is not kept. */
  readonly copy: () => Readonly<Record<string, string>>;
  readonly forget: (names: readonly string[] | 'all') => void;
  /** What `start` is given: the values for the names the run core asks for, once, and then nothing is left. */
  readonly port: HostedSecretPort;
}

function createSecretHold(): SecretHold {
  const held = new Map<string, string>();
  const copy = (): Readonly<Record<string, string>> => {
    const out: Record<string, string> = Object.create(null) as Record<string, string>;
    for (const [name, value] of held) out[name] = value;
    return out;
  };
  return {
    set: (name, value) => {
      held.set(name, value);
    },
    names: () => new Set(held.keys()),
    copy,
    forget: (names) => {
      if (names === 'all') held.clear();
      else for (const name of names) held.delete(name);
    },
    port: (names) => {
      const out: Record<string, string> = Object.create(null) as Record<string, string>;
      for (const name of names) {
        const value = held.get(name);
        if (value !== undefined) out[name] = value;
      }
      held.clear();
      return Promise.resolve(out);
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// The driver.
// ---------------------------------------------------------------------------------------------------------------------

export interface RunLaunchDeps {
  /**
   * The Home's native prompt flow, raw: the only place a field, a card or a masked value is ever asked. The launch frames it as the `/run`
   * popup itself ({@link RUN_FRAME}); the confirmation is its chord card.
   */
  readonly flow: NativePromptFlow & NativeChordPort;
  /**
   * `snapshot` is read once, before the form opens: with a leg preparing or executing the host refuses every start, so asking the
   * person for a workflow, its inputs and a confirmation only to say so at the end wastes the form (and a typed secret).
   * Absent, the host's refusal at the end is the only one.
   */
  readonly host: Pick<RunHost, 'start'> & { readonly snapshot?: () => RunHostSnapshot };
  readonly catalog: LaunchCatalog;
  /** Throws when the Home is closing; called before anything is asked. */
  readonly assertAdmitting?: (() => void) | undefined;
  /**
   * Every state the machine enters. It holds no secret by construction; this is the one place its states are visible, and the tests
   * assert on each of them.
   */
  readonly observe?: ((state: LaunchState) => void) | undefined;
}

/** A launch in flight: the machine, and the way an event reaches it. */
export interface LaunchSession {
  readonly state: () => LaunchState;
  readonly dispatch: (event: LaunchEvent) => void;
}

/**
 * The popup a launch was started from, when it was started from one ([ADR-0148](../../../../docs/decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md)
 * §5, the 2026-11-27 note; MVP-11 unit 8, OD-24 D1: `[r]` in the `/workflows` popup). The `/run` frame then says it came from `/workflows`, and
 * `Esc` at the first thing it asks (the picker is skipped) leaves the flow with no word instead of stepping back to a list the person never
 * opened, and it is the caller's to bring the opener back. Anything else that ends the flow (a start, a cancel, a refusal, a failed start) is told
 * as it always was.
 */
export interface LaunchOpener {
  readonly origin: 'workflows';
}

/** What a caller may say about how a launch is opened. */
export interface LaunchOptions {
  readonly reviewedReferences?: string | null | undefined;
  readonly expectedSourceDigest?: string | undefined;
  readonly expectedArtifactIdentity?: AuthoredLaunchIdentity | undefined;
  readonly requireSandboxed?: boolean | undefined;
  readonly opener?: LaunchOpener | undefined;
  /**
   * The caller named the workflow for its own reason (run again from the Runs screen) and the picker is skipped: `Esc` at the first thing asked
   * leaves the flow with no word, as it does for a launch with an {@link LaunchOpener}, instead of stepping back to a picker the person never
   * opened (review round 2, O2-5). The caller's screen is where they come back to. It has no effect without a slug.
   */
  readonly leaveOnBack?: true | undefined;
  /**
   * Told once when the person leaves the flow with `Ctrl+C` (or the flow is aborted from outside): the whole stack closes then, the popup this
   * launch came from with it. A No (`Ctrl+N`), a step back (`Esc`) and a refusal do not call it: the popup it came from comes back for them.
   */
  readonly onLeave?: (() => void) | undefined;
  /**
   * Told once when the host STARTED a run (the leg exists, whether it is still executing or has already parked or finished): the typed fact the
   * caller closes its stack on. Nothing the launch SAYS decides that: a refusal's sentence is the host's and the project's words, and may begin
   * with anything (review round 2, S2-4).
   */
  readonly onStarted?: ((runId: string) => void) | undefined;
}

export interface RunLaunch {
  /**
   * Run the launch flow once and resolve with what the Home says of it: one notification's words (a run that started, a cancel, a refusal
   * found before the popup opened), or `''` when the popup has already said it (a start that failed after it opened is told on the popup's last
   * step, which the person has closed by then). A second call while one is open joins it. It rejects only for a fault no refusal describes.
   *
   * With a `slug` the picker is skipped once and the form starts for that workflow (the `/workflows` popup's `[r]`), through the same
   * machine, validation, confirmation (`Ctrl+Y`) and single-start latch. The slug is only COMPARED with the slugs of the valid
   * catalog entries: it is never a path, never read from disk, and one that matches no entry opens nothing ({@link launchNotOffered}).
   * `Esc` at the first field steps back to the picker, which then opens on that workflow. With the catalog `path` the row was listed
   * from, the flow refuses a slug whose file is another one now ({@link launchMoved}), so the form and the confirmation (which name the
   * workflow by its label) are never shown for a file the person did not see. It is compared with the fresh catalog's own path and is
   * never read or resolved. The file the flow then reads must still declare the id it was listed under ({@link launchChanged}).
   */
  readonly open: (slug?: string, path?: string, options?: LaunchOptions) => Promise<string>;
  /** The launch in flight, if any. */
  readonly session: () => LaunchSession | undefined;
}

/**
 * What `open` says, before it opens anything, when the host is already hosting a leg: which run, and where it is. The id is cut and put
 * through the one-line floor (`shortRunId`); the remedy is the strip's own row, which `Enter` reopens ([ADR-0139] §3).
 */
export function launchBusy(snapshot: RunHostSnapshot): string | undefined {
  if (!snapshot.launching && snapshot.active === undefined) return undefined;
  const runId = snapshot.active?.runId;
  return runId === undefined
    ? 'A run is already starting.'
    : `A run is already executing (${shortRunId(runId)}). ${keyToken('Enter')} on its row in the strip opens it.`;
}

/** What the notification of a run that started begins with: the launch's own word, never a refusal's (`Not started. …`). */
export const LAUNCH_STARTED = 'Started ';

/**
 * What a started run says in its one notification: the workflow and the run's first characters, within 54 columns (a long name gives way to
 * the run alone). The run view opens on it at the same time, so it says nothing of where the run is.
 */
export function startedNotice(label: string, runId: string): string {
  const run = shortRunId(flowLine(runId));
  return fitted(
    `${LAUNCH_STARTED}${bounded(label, LABEL_LIMIT)} · run ${run}`,
    `${LAUNCH_STARTED}run ${run}`,
  );
}

function launchNotice(choice: LaunchChoice, launch: HostedLaunch): string {
  if (launch.kind === 'started') return startedNotice(choice.label, launch.runId);
  // The host's sentence may quote what a project wrote (a server, an id): through the same scrub as every other word of this popup.
  return flowLine(launch.message);
}

const FIELD_PROMPT_ESCAPE = 'back';

/** What `open` has settled before it begins a flow: the notice that ends it, or the offered workflows (and what was skipped) to begin on. */
type Admission =
  /** `empty`: the project has nothing to run (the popup's empty state), rather than a catalog that failed or a slug that cannot begin. */
  | {
      readonly kind: 'refused';
      readonly notice: string;
      /** The words of the same refusal that fit the 54 columns of a popup's legend row, for a launch whose popup comes back (`[r]` in `/workflows`). */
      readonly short?: string;
      readonly empty: boolean;
    }
  | {
      readonly kind: 'admitted';
      readonly choices: readonly LaunchChoice[];
      readonly skipped: string | undefined;
    };

/**
 * A slug that names no offered workflow starts no flow at all: nothing is begun, asked or loaded for it. Two files that declare it are
 * refused too, naming both: the first of them is not the one the person meant. With a `path` the row was listed from, a slug whose file
 * is another one now is refused as well. `undefined` when the slug (or no slug) may begin a flow.
 */
function slugRefusal(
  choices: readonly LaunchChoice[],
  slug: string | undefined,
  path: string | undefined,
): { readonly long: string; readonly short: string } | undefined {
  if (slug === undefined) return undefined;
  const [first, second] = choices.filter((choice) => choice.slug === slug);
  const named = bounded(slug, SHORT_SLUG_LIMIT);
  if (first === undefined)
    return {
      long: launchNotOffered(slug),
      short: `Not started: ${named} is not a valid workflow.`,
    };
  if (second !== undefined)
    return {
      long: launchAmbiguous(slug, first.path, second.path),
      short: `Not started: two files declare ${named}.`,
    };
  return path !== undefined && first.path !== path
    ? {
        long: launchMoved(slug, first.path),
        short: `Not started: ${named} moved. Open the list again.`,
      }
    : undefined;
}

/** How much of a slug a refusal that is read in an open popup's legend row (54 columns beside its way back) names. */
const SHORT_SLUG_LIMIT = 16;

/** The catalog read and its refusals, before anything is asked: an unreadable catalog, nothing to run, or a slug that cannot begin. */
function admit(deps: RunLaunchDeps, slug: string | undefined, path: string | undefined): Admission {
  let entries: readonly CatalogEntry[];
  try {
    entries = deps.catalog.list();
  } catch (cause) {
    if (isCliError(cause))
      return { kind: 'refused', notice: flowLine(cause.message), empty: false };
    throw cause;
  }
  const { choices, skipped } = offeredWorkflows(entries);
  if (choices.length === 0)
    return {
      kind: 'refused',
      notice: skipped === undefined ? LAUNCH_NO_WORKFLOWS : `${LAUNCH_NO_WORKFLOWS} ${skipped}`,
      empty: true,
    };
  const refusal = slugRefusal(choices, slug, path);
  return refusal === undefined
    ? { kind: 'admitted', choices, skipped }
    : { kind: 'refused', notice: refusal.long, short: refusal.short, empty: false };
}

/**
 * The frames a launch draws in, over the Home's raw channel: the Home's own `/run` popup, and, made when first asked for, the same popup saying it
 * came from the popup that started it (`from /workflows`). Every prompt of the launch is drawn in the frame it is given, on the step it names.
 */
function launchFrames(channel: RunLaunchDeps['flow']): (opener?: LaunchOpener) => FramedChordFlow {
  const home = framedFlow(channel, RUN_FRAME);
  const stacked = new Map<LaunchOpener['origin'], FramedChordFlow>();
  return (opener) => {
    if (opener === undefined) return home;
    const known = stacked.get(opener.origin);
    if (known !== undefined) return known;
    const made = framedFlow(channel, { ...RUN_FRAME, origin: opener.origin });
    stacked.set(opener.origin, made);
    return made;
  };
}

export function createRunLaunch(deps: RunLaunchDeps): RunLaunch {
  const frameOf = launchFrames(deps.flow);
  let current: { readonly session: LaunchSession; readonly done: Promise<string> } | undefined;

  const open = async (
    slug?: string,
    path?: string,
    options: LaunchOptions = {},
  ): Promise<string> => {
    if (current !== undefined) return current.done;
    deps.assertAdmitting?.();
    const { opener } = options;
    // Only a launch that names a workflow skips the picker, so only it can go back to the popup that named it.
    const from = slug === undefined ? undefined : opener;
    const leaveOnBack = slug !== undefined && (from !== undefined || options.leaveOnBack === true);
    const flow = frameOf(from);
    const busy = deps.host.snapshot === undefined ? undefined : launchBusy(deps.host.snapshot());
    if (busy !== undefined) return refusedBusy(busy);
    const admission = admit(deps, slug, path);
    if (admission.kind === 'refused') return refusedAdmission(flow, admission, slug);
    const { choices, skipped } = admission;

    const signal = flow.begin();
    const hold = createSecretHold();
    // The line about the files the picker did not offer belongs to the picker: a launch that names its workflow skips it, and a warning about other
    // files above the first question would be noise (review round 1, O-8).
    const pickerNote = slug === undefined ? skipped : undefined;
    const running = runSession({
      flow,
      deps,
      hold,
      signal,
      preselect: slug,
      skipped: pickerNote,
      leaveOnBack,
      reviewedReferences: options.reviewedReferences,
      expectedSourceDigest: options.expectedSourceDigest,
      expectedArtifactIdentity: options.expectedArtifactIdentity,
      requireSandboxed: options.requireSandboxed,
      ...(options.onLeave === undefined ? {} : { onLeave: options.onLeave }),
      ...(options.onStarted === undefined ? {} : { onStarted: options.onStarted }),
    });
    current = { session: running.session, done: running.done };
    try {
      if (pickerNote !== undefined) flow.note(pickerNote, 'Run workflow');
      running.session.dispatch({ kind: 'opened', choices });
      const notice = await running.done;
      if (running.fault !== undefined) throw running.fault.cause;
      // Nothing failed, or the flow is already cancelled (the person left while the refusal was on its way): the notice is the word.
      if (running.failure === undefined || signal.aborted) return notice;
      await lastStep(flow, running.failure);
      return '';
    } finally {
      current = undefined;
      hold.forget('all');
      await flow.end();
    }
  };

  return { open, session: () => current?.session };
}

/**
 * A leg already running: the popup cannot open now. Both the typed `/run` and `[r]` in the `/workflows` popup say it in one notification of at
 * most 54 columns (the popup comes back for `[r]`, and the notice is read in its legend row): its first sentence, which names the run. The strip's
 * own row is the remedy the sentence after it names, and the strip says it.
 */
function refusedBusy(busy: string): string {
  return fitted(busy, firstSentence(busy));
}

/**
 * A launch the catalog refused before anything was asked. `[r]` in the `/workflows` popup says it whole in one notification and opens nothing. The typed `/run`
 * says it in the popup, whole, with the files it did not offer and why, on its first step: nothing to run (the empty state) or a catalog that
 * could not be read (the error state; ADR-0148 §5). There is nothing to pick, and the popup has said it all (`''`).
 */
async function refusedAdmission(
  flow: FramedChordFlow,
  admission: Extract<Admission, { kind: 'refused' }>,
  slug: string | undefined,
): Promise<string> {
  // `[r]` in the `/workflows` popup: the popup comes back and the notice is read in its legend row, beside the way back (54 columns).
  if (slug !== undefined)
    return fitted(admission.notice, admission.short ?? firstSentence(admission.notice));
  flow.begin();
  try {
    await lastStep(flow, {
      notice: admission.notice,
      step: STEP.workflow,
      tone: admission.empty ? 'ok' : 'failed',
    });
  } finally {
    await flow.end();
  }
  return '';
}

/**
 * The popup's last step when the launch cannot go on: a start that failed after the popup opened, in the sentence the refusal was given in (the
 * remedy is in it), or a project with nothing to run; whole and wrapped, on the step it happened at. `Enter` or `Esc` closes it (a step back
 * that aborts nothing), and so does `Ctrl+C`.
 */
async function lastStep(flow: FramedChordFlow, failure: LaunchFailure): Promise<void> {
  await flow.fail(failure.step, failure.notice, undefined, {
    escape: 'back',
    tone: failure.tone ?? 'failed',
  });
}

/** What the popup's last step says when the launch cannot go on, on which step, in which tone (a failure unless it says otherwise). */
interface LaunchFailure {
  readonly notice: string;
  readonly step: number;
  readonly tone?: 'ok' | 'failed';
}

interface SessionRun {
  readonly session: LaunchSession;
  readonly done: Promise<string>;
  fault: { readonly cause: unknown } | undefined;
  /** Set when the flow closed on a failure (not a cancel and not a start): the popup says it before it closes. */
  failure: LaunchFailure | undefined;
}

/** The machine and the loop that runs its effects. */
function runSession(options: {
  readonly reviewedReferences?: string | null | undefined;
  readonly expectedSourceDigest?: string | undefined;
  readonly expectedArtifactIdentity?: AuthoredLaunchIdentity | undefined;
  readonly requireSandboxed?: boolean | undefined;
  /** The `/run` popup ({@link RUN_FRAME}) over the Home's channel. */
  readonly flow: FramedChordFlow;
  readonly deps: RunLaunchDeps;
  readonly hold: SecretHold;
  readonly signal: AbortSignal;
  /** The slug the picker is skipped for, once; the picker opens on it when the person steps back to it. */
  readonly preselect?: string | undefined;
  /** The line the picker showed about the files it did not offer: put back when a card that replaced it is left. */
  readonly skipped?: string | undefined;
  /** `Esc` at the first thing asked leaves the flow (the launch was started from a popup or a screen that skipped the picker). */
  readonly leaveOnBack: boolean;
  /** Told once when the person leaves with `Ctrl+C` ({@link LaunchOptions.onLeave}). */
  readonly onLeave?: (() => void) | undefined;
  /** Told once when the host started a run ({@link LaunchOptions.onStarted}). */
  readonly onStarted?: ((runId: string) => void) | undefined;
}): SessionRun {
  const { flow, deps, hold, signal, preselect, skipped, leaveOnBack, onLeave, onStarted } = options;
  const { host, catalog } = deps;
  let preselected = preselect !== undefined; // the picker is skipped only the first time
  /** The workflow the person chose last: the list a step back returns to opens on it, not on its first row. */
  let chosenSlug: string | undefined;
  let state: LaunchState = { kind: 'idle', turn: 0 };
  let loaded: WorkflowDefinition | undefined;
  let selected: LoadedWorkflow | undefined;
  const visited = new Set<string>();
  const drafts = new Map<string, OrdinaryDraft>();
  /** Where that same read found the file (`File: …`), for the confirmation's first row; none from a catalog that reports none. */
  let loadedPlace: string | undefined;
  let loadedAdvisory: string | undefined;
  let finish: (notice: string) => void = () => undefined;
  const done = new Promise<string>((resolve) => {
    finish = resolve;
  });
  const run: SessionRun = {
    done,
    fault: undefined,
    failure: undefined,
    session: { state: () => state, dispatch: (event) => dispatch(event) },
  };

  /** The step a failure in the current state happened at: the pick (and its read) on the first, a field on the second, the rest on the last. */
  function stepOf(current: LaunchState): number {
    if (current.kind === 'picking' || current.kind === 'idle') return STEP.workflow;
    return current.kind === 'asking' ? STEP.inputs : STEP.confirm;
  }

  /** Close the flow on a failure that the popup will say: only while the flow is still open (a closed one has already said its word). */
  function closeFailed(notice: string): void {
    if (state.kind === 'closed') return;
    run.failure = { notice, step: stepOf(state) };
    if (state.kind === 'starting') dispatch({ kind: 'launched', turn: state.turn, notice });
    else dispatch({ kind: 'stop', notice });
  }

  /** A stop with no word of its own, or the cancel's, is the person leaving (`Ctrl+C`, an abort); a refusal's stop carries its own sentence. */
  let left = false;
  function dispatch(event: LaunchEvent): void {
    if (
      event.kind === 'stop' &&
      !left &&
      state.kind !== 'closed' &&
      (event.notice === undefined || event.notice === LAUNCH_CANCELLED)
    ) {
      left = true;
      onLeave?.();
    }
    const step = reduceLaunch(state, event, { toOpener: leaveOnBack });
    if (step.state !== state) {
      state = step.state;
      deps.observe?.(state);
    }
    for (const effect of step.effects) execute(effect);
  }

  /** The note the flow carried before a card put its own row there: the skipped files the picker named, or none. */
  function restoreNote(): void {
    if (skipped === undefined) flow.note('');
    else flow.note(skipped, 'Run workflow');
  }

  function fail(cause: unknown): void {
    // An expected refusal is said in the popup; anything else is carried out to the caller, after the flow is closed.
    if (isCliError(cause) && cause.code === 'invalid_invocation') {
      closeFailed(flowLine(cause.message));
      return;
    }
    run.fault = { cause };
    const notice = 'The run could not be started.';
    // A run that is starting is closed by its own outcome; every other state, by a stop.
    if (state.kind === 'starting') dispatch({ kind: 'launched', turn: state.turn, notice });
    else dispatch({ kind: 'stop', notice });
  }

  function execute(effect: LaunchEffect): void {
    switch (effect.kind) {
      case 'forget':
        if (effect.names === 'all') {
          visited.clear();
          drafts.clear();
          loaded = undefined;
          selected = undefined;
          loadedPlace = undefined;
          loadedAdvisory = undefined;
        }
        hold.forget(effect.names);
        return;
      case 'close':
        finish(effect.notice);
        return;
      case 'pick':
        void pick(effect).catch(fail);
        return;
      case 'ask':
        void askField(effect).catch(fail);
        return;
      case 'confirm':
        void confirm(effect).catch(fail);
        return;
      case 'start':
        void start(effect).catch(fail);
        return;
    }
  }

  function assertPickedWorkflow(fresh: LoadedWorkflow, choice: LaunchChoice): void {
    if (
      fresh.definition.workflow.nodes.some((node) => node.type === 'subworkflow') &&
      (options.requireSandboxed ||
        options.reviewedReferences !== undefined ||
        options.expectedArtifactIdentity ||
        options.expectedSourceDigest !== undefined)
    )
      throw new CliError(
        'invalid_invocation',
        'Open the project workflow directly to review the full tree.',
      );
    if (options.expectedArtifactIdentity !== undefined) {
      // The catalog's load owns the canonical source identity for the reviewed path.
      if (fresh.sourcePath === undefined || fresh.workspace === undefined)
        throw new CliError('invalid_invocation', 'The reviewed source identity is unavailable.');
      assertAuthoredLaunchIdentity(
        options.expectedArtifactIdentity,
        fresh.sourcePath,
        fresh.workspace,
      );
    }
    if (
      (options.expectedSourceDigest !== undefined &&
        fresh.sourceDigest !== options.expectedSourceDigest) ||
      (options.reviewedReferences !== undefined &&
        (fresh.referenceDigest ?? null) !== options.reviewedReferences)
    )
      throw new CliError(
        'invalid_invocation',
        options.reviewedReferences === undefined
          ? 'The saved draft changed. Open /workflows to review it again.'
          : 'The selected workflow changed. Open /workflows to review it again.',
      );
    if (options.requireSandboxed === true && fresh.fsScope?.tier !== 'sandboxed')
      throw new CliError(
        'invalid_invocation',
        'Generated workflows require sandboxed project scope.',
      );
    // The file is read again here, after the list: what it declares now must be what the list showed, or the form and the confirmation
    // would name one workflow and run another.
    if (fresh.definition.workflow.id !== choice.slug)
      throw new CliError(
        'invalid_invocation',
        launchChanged(choice.slug, fresh.definition.workflow.id),
      );
  }

  async function pick(effect: Extract<LaunchEffect, { kind: 'pick' }>): Promise<void> {
    const wanted = chosenSlug ?? preselect;
    const at = wanted === undefined ? -1 : effect.choices.findIndex((c) => c.slug === wanted);
    let answer: string | symbol;
    if (preselected && at >= 0) {
      // The `/workflows` popup asked for this workflow: the picker is skipped this once, and everything after it is the ordinary flow.
      preselected = false;
      answer = String(at);
    } else {
      preselected = false;
      // Each row says its file, not the directory they all share: a name and its file are one row at 80 columns.
      const shared = sharedDirectory(effect.choices.map((choice) => choice.path)).length;
      answer = await flow.at(STEP.workflow).select({
        message: 'Run which workflow?',
        options: effect.choices.map((choice, index) => ({
          value: String(index),
          label: choice.label,
          hint: bounded(choice.path.slice(shared), REASON_LIMIT),
        })),
        ...(at >= 0 ? { initialValue: String(at) } : {}),
        escape: 'cancel',
      });
    }
    const choice = typeof answer === 'string' ? effect.choices[Number(answer)] : undefined;
    if (choice === undefined) {
      dispatch({ kind: 'stop' });
      return;
    }
    chosenSlug = choice.slug;
    const fresh = catalog.load(choice.path);
    assertPickedWorkflow(fresh, choice);
    selected = fresh;
    loaded = fresh.definition;
    loadedPlace = fresh.place;
    loadedAdvisory = fresh.advisory;
    // The digest of that very read goes into the form, and so to the start: the id above is a name, this is the content. The label the
    // confirmation prints is rebuilt from the same read: the list's label may be from a file that has changed since (a new `name:`
    // with the id kept), and the question would then name one workflow over the graph another file digested.
    const named: LaunchChoice = {
      ...choice,
      label: workflowLabel(fresh.definition.workflow.name, fresh.definition.workflow.id),
    };
    dispatch({
      kind: 'picked',
      turn: effect.turn,
      choice: named,
      fields: launchFields(fresh.definition),
      sourceDigest: fresh.sourceDigest,
      ...(fresh.referenceDigest === undefined ? {} : { referenceDigest: fresh.referenceDigest }),
      fsScope: fresh.fsScope,
    });
  }

  function recheckForm(form: LaunchForm): void {
    const fresh = catalog.load(form.choice.path);
    assertPickedWorkflow(fresh, form.choice);
    if (
      !selected ||
      fresh.sourceDigest !== form.sourceDigest ||
      fresh.referenceDigest !== form.referenceDigest ||
      fresh.sourcePath !== selected.sourcePath ||
      fresh.workspace !== selected.workspace ||
      fresh.fsScope?.tier !== form.fsScope?.tier ||
      fresh.fsScope?.fromRepository !== form.fsScope?.fromRepository
    )
      throw new CliError(
        'invalid_invocation',
        'The workflow or its file scope changed. Open it again to review its inputs.',
      );
    loadedPlace = fresh.place;
    loadedAdvisory = fresh.advisory;
  }

  function recordField(
    effect: Extract<LaunchEffect, { kind: 'ask' }>,
    answer: string | symbol,
  ): void {
    const { field, turn } = effect;
    if (answer === NATIVE_PROMPT_BACK) {
      dispatch({ kind: 'back', turn });
      return;
    }
    if (typeof answer !== 'string') {
      dispatch({ kind: 'stop' });
      return;
    }
    if (field.secret) {
      // The value goes into the hold and nowhere else: the event carries none.
      if (answer !== '') hold.set(field.name, answer);
      dispatch({ kind: 'answered', turn, value: undefined });
      return;
    }
    drafts.delete(field.name);
    dispatch({ kind: 'answered', turn, value: answer });
  }
  async function askField(effect: Extract<LaunchEffect, { kind: 'ask' }>): Promise<void> {
    const { field } = effect;
    const def = loaded;
    if (def === undefined) throw new CliError('cli_internal', 'launch form has no workflow');
    const revisiting = visited.has(field.name);
    if (revisiting) recheckForm(effect.form);
    visited.add(field.name);
    if (field.secret) hold.forget([field.name]);
    const message = field.secret && revisiting ? 'Retype secret · ' + field.label : field.label;
    const draft = drafts.get(field.name);
    const initialValue = draft?.value ?? effect.form.values[field.name];
    const onBack = (value: OrdinaryDraft): void => {
      drafts.set(field.name, value);
    };
    const validate = (value: string): string | undefined => fieldIssue(def, field, value);
    // Every input is asked on the popup's second step; a masked one keeps the channel's own field (its private editor, a resize that clears it).
    // `Esc` on the FIRST field of a launch started from `/workflows` goes back to that popup (its frame's origin says so, and the legend's `Esc back`
    // is the one every step has: a longer verb does not fit the confirmation's legend at the floor); a later field steps back to the one before.
    const inputs = flow.at(STEP.inputs);
    let answer: string | symbol;
    if (field.type === 'boolean') {
      answer = await inputs.select({
        message,
        onBack,
        ...(revisiting ? { initialValue: initialValue ?? (field.required ? 'true' : '') } : {}),
        options: [
          { value: 'true', label: 'true' },
          { value: 'false', label: 'false' },
          ...(field.required ? [] : [{ value: '', label: '(use the default)' }]),
        ],
        escape: FIELD_PROMPT_ESCAPE,
      });
    } else if (field.secret) {
      answer = await inputs.password({ message, validate, escape: FIELD_PROMPT_ESCAPE });
    } else {
      answer = await inputs.text({
        message,
        validate,
        initialValue,
        onBack,
        needsEdit: draft?.needsEdit ?? false,
        escape: FIELD_PROMPT_ESCAPE,
      });
    }
    recordField(effect, answer);
  }

  async function confirm(effect: Extract<LaunchEffect, { kind: 'confirm' }>): Promise<void> {
    const def = loaded;
    if (def === undefined) throw new CliError('cli_internal', 'launch form has no workflow');
    recheckForm(effect.form);
    const refusal = formIssue(def, effect.form.values, hold.copy());
    if (refusal !== undefined) {
      closeFailed(`Not started. ${refusal}`);
      return;
    }
    // What the run can do is the HOST's own passage, the chord card's facts: the workflow's name, which the question carries, is in another
    // row and cannot continue it. A chord card clears any note above it (the picker's line about the files it did not offer is put back after).
    const tree = def.workflow.nodes.some((node) => node.type === 'subworkflow');
    const authority = launchAuthorityNote(def, effect.form.fsScope);
    let answer: string | symbol;
    try {
      // `Ctrl+Y` alone starts (ADR-0148 §3), past the chord card's guards: an `Enter` typed ahead, or held, answers nothing.
      answer = await flow.at(STEP.confirm).chord({
        message: tree
          ? 'Review the full tree before starting? ' +
            confirmationQuestion(effect.form, hold.names())
          : confirmationQuestion(effect.form, hold.names()),
        // The file the confirmation was built from, by its real path (its project directory in it), then what the run can do.
        details: [
          ...(loadedPlace === undefined ? [] : [loadedPlace]),
          ...(authority === undefined ? [] : [authority]),
          ...(loadedAdvisory === undefined ? [] : [flowLine(loadedAdvisory)]),
        ],
        allow: tree ? 'Review workflow tree' : RUN_CONFIRM_ALLOW,
        deny: RUN_CONFIRM_DENY,
        escape: FIELD_PROMPT_ESCAPE,
      });
    } finally {
      restoreNote();
    }
    if (answer === NATIVE_PROMPT_BACK) dispatch({ kind: 'back', turn: effect.turn });
    else if (answer === 'allow' || answer === 'deny')
      dispatch({ kind: 'confirmed', turn: effect.turn, yes: answer === 'allow' });
    else dispatch({ kind: 'stop' });
  }

  async function start(effect: Extract<LaunchEffect, { kind: 'start' }>): Promise<void> {
    if (signal.aborted) {
      dispatch({ kind: 'stop', notice: LAUNCH_CANCELLED });
      return;
    }
    const { choice, values, sourceDigest, referenceDigest, fsScope } = effect.form;
    // **`Esc` and `Ctrl+C` while the leg prepares (P1-4).** The screen says `Esc cancel`, and the engine build, the reconcile and an MCP
    // connect can take up to two minutes. The abort does two things at once: it closes THIS flow (the keyboard is the Home's again, the
    // held values are wiped) and, through the request's signal, stops the host's leg, so the connect and the consent card close and the run
    // core's next checkpoint throws before a run exists. The host's late answer is ignored by the closed machine. The listener lives only
    // until the host has answered: a started run is the run view's to cancel.
    const leave = (): void => {
      dispatch({ kind: 'stop' });
    };
    signal.addEventListener('abort', leave, { once: true });
    try {
      // The start is the run's, not a step of the popup: the frame is taken away while the host has it, so the MCP consent card the leg may
      // raise on this same channel is drawn as its own card (ADR-0139 §4), never in the `/run` frame on a rail it is not a step of.
      const launch = await flow.unframed(() => {
        // The wait is drawn as the card it is too: no frame of the popup is ever shown around the start.
        flow.busy('Starting the run…');
        return host.start({
          ...(loaded?.workflow.nodes.some((node) => node.type === 'subworkflow')
            ? { reviewProjectTree: true }
            : {}),
          workflow: choice.path,
          rawInputs: values,
          secrets: hold.port,
          // The host reads the file again; it must find the text this confirmation was built from, or it starts nothing.
          expectedSourceDigest: sourceDigest,
          ...(options.expectedArtifactIdentity === undefined
            ? {}
            : { expectedArtifactIdentity: options.expectedArtifactIdentity }),
          ...(referenceDigest === undefined ? {} : { expectedReferenceDigest: referenceDigest }),
          // The file scope the confirmation named: the start refuses, before anything is asked, when the project now sets another.
          expectedFsScope: fsScope?.tier ?? 'sandboxed',
          signal,
        });
      });
      const notice = launchNotice(choice, launch);
      if (launch.kind === 'started') onStarted?.(launch.runId);
      if (launch.kind === 'started' || state.kind !== 'starting' || state.turn !== effect.turn)
        dispatch({ kind: 'launched', turn: effect.turn, notice });
      else closeFailed(notice);
    } finally {
      signal.removeEventListener('abort', leave);
    }
  }

  return run;
}
