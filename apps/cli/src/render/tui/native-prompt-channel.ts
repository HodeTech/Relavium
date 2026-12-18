import type { Key } from 'ink';
import { isBareEnter } from './chat-input.js';
import { fieldFits } from './field-line.js';
import { alignField, fieldEdit, insertField, maskedField } from './single-line-editor.js';
import type { PopupOrigin } from '../../popups/frame-model.js';
import type { Schedule } from '../../popups/notifications.js';
import { sanitizeInline } from '../sanitize.js';
import {
  chordOf,
  createChordGuard,
  createChordHistory,
  createLockDisplay,
  reduceChordKey,
  type ChordAnswer,
  type ChordHistory,
  type ChordStamp,
} from './chord-guard.js';
import { createHeldOpener, type HeldOpener } from './held-opener.js';
import { exitKey, keyLabel, legend, type LegendExit, type LegendItem } from './legend.js';
import {
  cancelsPrompt,
  ignoredFieldChord,
  createChordCardGuard,
  createFieldCancel,
  createGuardedSelect,
  createOpeningAdmission,
  firstBoundary,
  nativeOpeningKey,
  navigates,
} from './native-prompt-guards.js';
import { APPROVAL_LOCKOUT_MS, type ApprovalGuard } from './tool-review-model.js';
import {
  createNativePicker,
  type NativePickerController,
  type NativePickerOptions,
  type NativePickerSnapshot,
} from './native-picker.js';

export const NATIVE_PROMPT_CANCEL = Symbol('native prompt cancelled');
/**
 * What a prompt opened with `escape: 'back'` settles with when `Esc` steps back one step
 * ([ADR-0139](../../../../../docs/decisions/0139-a-workflow-run-is-hosted-inside-the-home.md) §5). It is not an answer: the caller
 * goes to the previous step (or leaves, when there is none), and any secret typed so far has already been cleared.
 */
export const NATIVE_TITLE_SUGGEST = Symbol('review a suggested name');
export const NATIVE_PROMPT_BACK = Symbol('native prompt stepped back');
/**
 * What `Esc` does at a prompt. `cancel` (the default, and what every existing caller gets) ends the whole flow. `back` settles
 * the prompt with {@link NATIVE_PROMPT_BACK} and leaves the flow open; `Ctrl+C` still leaves the flow entirely in both modes.
 */
export type NativePromptEscape = 'cancel' | 'back';

/** In-memory draft passed to the owner of an ordinary field on a deliberate
 * step back. A refused paste stays refused until the person edits again. */
export interface OrdinaryDraft {
  readonly cursor?: number;
  readonly value: string;
  readonly needsEdit: boolean;
}

// A retained prefix may begin or end at the caret. Name both remedies
// without signalling cursor position or password length.
const correctionKeys = ['Backspace', 'Delete'] as const;

/**
 * What the keys that leave a native card say they do ([ADR-0145](../../../../../docs/decisions/0145-the-cli-has-one-surface-language.md) §2),
 * read from the same `escape` the handler reads. At a prompt that ends the flow on `Esc`, `Esc` is the key that leaves; at one opened to step
 * back, `Esc` steps back and `Ctrl+C` is the key that leaves, which closes the form (`leave` is the word for "the work stays", and here it
 * does not). `effect` is what leaving means where it is more than closing: a chord card refuses (`denies`), a busy card stops what it waits
 * for (`cancels it`).
 */
export function nativeLeave(
  back: boolean,
  effect?: string,
): { readonly before: readonly LegendItem[]; readonly exit: LegendExit } {
  const leaving = (keys: string): LegendExit =>
    effect === undefined ? exitKey.close(keys) : exitKey.decide(effect, keys);
  return back
    ? { before: [{ keys: 'Esc', verb: 'back' }], exit: leaving('Ctrl+C') }
    : { before: [], exit: leaving('Esc') };
}

export const NATIVE_PROMPT_INPUT_LIMIT = 4096;
/**
 * The characters a native text or masked field refuses besides the controls the display floor strips (`sanitizeInline`): the ones the `/run`
 * confirmation (`flowLine`) removes or folds when it shows a value, so the question would show another string than the one started (round 2
 * sittings #2 and #3: `a<ch>b` was started while `ab` was asked about). A CLOSED table of named, inclusive code-point ranges, never a Unicode
 * property, so what a field takes cannot change with the runtime's Unicode tables; `native-prompt-field-characters.test.ts` presses every code
 * point of every range. Two groups:
 *
 * - **Invisible and format characters**, which the confirmation removes: the soft hyphen, the combining grapheme joiner, the Hangul fillers,
 *   the Mongolian vowel separator, the zero-width space, the line and paragraph separators (folded to a space), the word joiner, the invisible
 *   operators, the byte-order mark, the interlinear annotation characters, the musical format characters and the tag characters.
 * - **Spaces the confirmation folds to an ordinary space** (its compatibility fold): the no-break space, the typographic spaces from the en
 *   quad to the hair space, the narrow no-break space, the medium mathematical space and the ideographic space. A value shown with another
 *   space than the one started is the same class. No field needs one: the pricing id and rates are a model id and numbers, a provider key
 *   and a gate's secret hold none, a `/run` input is typed with the ordinary space, and the import path's review step shows the path through
 *   the same fold (a file whose name holds one is renamed first).
 *
 * NOT here, on purpose: the zero-width non-joiner U+200C and joiner U+200D and the emoji presentation selector U+FE0F. Text really uses them
 * (an emoji sequence, scripts such as Persian and the Indic ones), so they are typed as they are; the confirmation drops them (an emoji
 * sequence may draw as its parts there), an invisible difference that does not change the words the person reads.
 */
const FIELD_REFUSED_RANGES: readonly (readonly [name: string, first: number, last: number])[] = [
  ['soft hyphen', 0xad, 0xad],
  ['combining grapheme joiner', 0x34f, 0x34f],
  ['Hangul choseong and jungseong fillers', 0x115f, 0x1160],
  ['Mongolian vowel separator', 0x180e, 0x180e],
  ['zero-width space', 0x200b, 0x200b],
  ['line and paragraph separators', 0x2028, 0x2029],
  ['word joiner', 0x2060, 0x2060],
  ['invisible function application, times, separator and plus', 0x2061, 0x2064],
  ['Hangul filler', 0x3164, 0x3164],
  ['byte-order mark', 0xfeff, 0xfeff],
  ['halfwidth Hangul filler', 0xffa0, 0xffa0],
  ['interlinear annotation anchor, separator and terminator', 0xfff9, 0xfffb],
  ['musical symbol format characters', 0x1d173, 0x1d17a],
  ['tag characters', 0xe0000, 0xe007f],
  ['no-break space', 0xa0, 0xa0],
  ['en quad to hair space', 0x2000, 0x200a],
  ['narrow no-break space', 0x202f, 0x202f],
  ['medium mathematical space', 0x205f, 0x205f],
  ['ideographic space', 0x3000, 0x3000],
];
/** Whether a field could not show `text` as it is: a control the display floor strips or folds, or a character of {@link FIELD_REFUSED_RANGES}. */
export function fieldRefuses(text: string): boolean {
  if (sanitizeInline(text) !== text || /[\uD800-\uDFFF]/u.test(text)) return true;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (FIELD_REFUSED_RANGES.some(([, first, last]) => code >= first && code <= last)) return true;
  }
  return false;
}
/**
 * What a masked field says after a terminal resize cleared what was typed into it ([ADR-0148](../../../../../docs/decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md)
 * §4): a fixed product text in the prompt's error row, so the person pastes again. Nothing of the old buffer survives the resize.
 */
export const NATIVE_PROMPT_RESIZED = 'Resized · key cleared, paste it again';
/** What a masked field says when its validator rejects a value and its flow named no sentence of its own: fixed, so it names no secret. */
export const NATIVE_PROMPT_SECRET_REJECTED = 'A valid value is required.';
/** The numbers behind a guarded option's `Enter` (`native-prompt-guards.ts`, where the rule is explained). */
export { GUARDED_SELECT_GUARD } from './native-prompt-guards.js';
export class NativePromptVisibilityRefusedError extends Error {
  constructor() {
    super('The native prompt is not visibly available.');
    this.name = 'NativePromptVisibilityRefusedError';
  }
}
export interface NativePromptOption {
  /** A discoverable saved chat outside this host's workspace. Never a resume target. */
  readonly otherFolder?: true;
  readonly value: string;
  readonly label: string;
  readonly hint?: string;
  /** Heading before this option in a framed select. Headings have no input target. */
  readonly section?: string;
  /**
   * The AFFIRMATIVE of a consent answered by `Enter` (the first-run environment key's `Use it`; ADR-0148 §3): `Enter` on it counts only when
   * the approval card's input layers pass ({@link GUARDED_SELECT_GUARD}) on the frame the person was shown; a refused `Enter` is dropped with
   * no word (and restarts the lockout when it came inside it). Every other option of the select answers on `Enter` as before.
   */
  readonly guarded?: true;
}

/** Add a visible heading to the first option of a nonempty framed section. */
export function promptSection(
  title: string,
  options: readonly NativePromptOption[],
): readonly NativePromptOption[] {
  const [first, ...remaining] = options;
  return first === undefined ? [] : [{ ...first, section: title }, ...remaining];
}
/**
 * A flow that is a POPUP rather than a card ([ADR-0148](../../../../../docs/decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md)
 * §2): the channel is one of the popup frame's two body drivers, and this optional descriptor is all it gains (it is NOT grown into the popup
 * host). It carries what the frame draws around the channel's prompt: the command's name and origin on the top edge, `step 2 of 3` and the
 * rail with its step names, and what `Esc` says. A flow that sets none keeps the card it always was. Flows set it through `framedFlow`
 * (`home/framed-flow.ts`), never by hand.
 *
 * It carries no placement: where a popup is drawn is the RENDERER's (the alternate screen overlays it, the inline renderer draws it as a block in
 * place of the body, ADR-0148 §4), and a flow, which runs the same in both, cannot know which. The field it had was stored and never read.
 */
export interface NativePopupDescriptor {
  readonly title: string;
  /** Where the flow was opened from, as the top edge says it (`from Home`, `from chat`, `first run`): the frame's one origin type. */
  readonly origin: PopupOrigin;
  readonly stepIndex: number;
  readonly stepCount: number;
  /** The rail's step names, in order (ADR-0148 §1: `✓ Provider ╌╌ ◉ Key ╌╌ ○ Done`); absent ⇒ the nodes are drawn without names. */
  readonly stepNames?: readonly string[];
  /** What the way back says on the legend where `Esc` (or `Ctrl+C`) closes the popup (`close`, `skip for now`). */
  readonly exitLabel: string;
  /**
   * What `Enter` says on the legend of a text or a masked field of this step where it does more than continue (`check` on the key step: that
   * `Enter` sends the key to the provider); default `continue`. A PRODUCT constant a flow writes, never data: it is drawn on the legend row as
   * given (sanitised, not scrubbed), so a word a person, a project or a provider wrote must never reach it. Only the type keeps it so: there is
   * no runtime path that checks the origin of a string.
   */
  readonly enterVerb?: string;
  /**
   * What `Esc` says on the legend of this step's prompts where it steps back (`escape: 'back'`) and stepping back is more than going to the step
   * before (`skip for now` on the first step of the automatic first run, whose step back IS the skip: ADR-0146 §6); default `back`. A PRODUCT
   * constant, as {@link enterVerb} is: drawn as given (sanitised, not scrubbed), never a word a person, a project or a provider wrote.
   */
  readonly escapeVerb?: string;
  /**
   * The steps before this one the flow passed WITHOUT doing them (the `Key` step of a setup that granted an environment key or remembered a
   * keychain that is down): the rail draws each as a step not done (`○`), never `✓`; `step N of M` is unchanged. Indices into the rail, each in
   * `[0, stepCount)`; absent ⇒ every step before this one was done.
   */
  readonly skipped?: readonly number[];
  /** The popup stack's depth this flow is at (one: the channel holds one flow; the reducer driver owns stacking, ADR-0148 §5). */
  readonly depth: 1 | 2;
}
/** The tone of a flow's persistent last step: what it did (`ok`), or that what it set out to write failed (`failed`). */
export type NativeFinalTone = 'ok' | 'failed';
/**
 * A wait that STEPS BACK on `Esc` (the key step's check, O6): the snapshot's `escape` is `back`, so its legend says `Esc back` and `Ctrl+C`
 * still leaves the flow. A lone `Esc` calls `onBack` once (the flow aborts the work it waits for with its OWN controller and asks its previous
 * prompt again; the flow's signal is not touched) and is then dropped while the wait lasts. That `Esc` starts a hold over the prompt the step
 * back opens: for {@link STEP_BACK_HOLD_MS} a lone `Esc` that would step back from it is refused and restarts the hold, so an `Esc` held down at
 * any repeat rate steps back ONE step, never on to the step before that (where the first run's step back is the skip, which writes). The hold
 * goes when that prompt is resolved; `Ctrl+C` is never held.
 */
export interface NativeBusyOptions {
  readonly onBack?: () => void;
}
/** How long after a step back out of a wait a further step back is refused (the approval lockout: a held key's repeats never get past it). */
export const STEP_BACK_HOLD_MS = APPROVAL_LOCKOUT_MS;
export interface NativePromptSnapshot {
  readonly active: boolean;
  readonly kind: 'idle' | 'select' | 'text' | 'password' | 'busy' | 'picker' | 'chord';
  readonly picker?: Pick<
    NativePickerSnapshot,
    'allDirectories' | 'page' | 'cursor' | 'loading' | 'hasNext' | 'hasPrevious' | 'retryable'
  > &
    Pick<NativePickerOptions, 'purpose'> & { readonly editorId?: symbol };
  readonly message: string;
  readonly note: string;
  readonly options: readonly NativePromptOption[];
  readonly selected: number;
  readonly display: string;
  /** Index in display only, relative to the mask when private. */
  readonly fieldCursor?: number | undefined;
  readonly chatNameField?: boolean;
  readonly titleSuggestion?: boolean;
  readonly error: string;
  /** What `Esc` does at the open prompt; `cancel` whenever none is open. */
  readonly escape: NativePromptEscape;
  /**
   * The body of a chord card or of a select, one row per entry (each sanitized; a card draws them behind the host's gutter, a popup wraps
   * them in its body): a chord card's facts, a Done step's lines. Empty for every other prompt.
   */
  readonly details: readonly string[];
  /** The flow is a popup ({@link NativePopupDescriptor}); absent ⇒ a card. */
  readonly popup?: NativePopupDescriptor;
  /**
   * The open select is the persistent LAST step of a flow (`framedFlow(…).done`, ADR-0148 §6), in the tone of its result: its one option closes
   * it, `Enter` and `Esc` both resolve it, and its legend says `Enter / Esc close`; a `failed` one draws its sentence as a failure. Absent on
   * every other prompt.
   */
  readonly final?: NativeFinalTone;
}
export interface NativePromptUi {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => NativePromptSnapshot;
  /** Cancellation custody only; this never exposes the private editor. */
  readonly signal: () => AbortSignal | undefined;
  readonly assertVisible: (snapshot: NativePromptSnapshot) => void;
  /** Installed by the live terminal host; never accepts secret material. */
  readonly bindVisibility: (
    check: ((snapshot: NativePromptSnapshot) => boolean) | undefined,
  ) => void;
  /**
   * Installed by the live terminal host's acknowledgement: how many rows `PgUp`/`PgDn` move the cursor of a `select` card whose options
   * do not all fit the terminal (the window the card draws), or `undefined` when the card is drawn whole. Only a number: the host's size
   * and the card's rows stay with the host.
   */
  readonly bindPageRows: (rows: (() => number | undefined) | undefined) => void;
  /**
   * Installed by the live terminal host's acknowledgement: this exact snapshot has just been measured and flushed as a NEW frame
   * (its first, or the first after a resize or a lost screen). A chord card's dwell counts from here, never from its publication.
   */
  readonly shown: (snapshot: NativePromptSnapshot) => void;
  readonly input: (input: string, key: Key) => boolean;
  readonly paste: (text: string) => boolean;
  /**
   * A key or a paste reached the host while the open prompt could not take it: its frame is not painted and measured yet, or the
   * terminal is too small to hold it. The key answers nothing and is not delivered (a secret is never typed into a card nobody can
   * see), but it IS typing, and a chord card's quiet-gap and typeahead layers must see it: otherwise a person typing into the Home's
   * composer as a card appears is invisible to the guard that exists for exactly that. A no-op when no flow is open: a key typed
   * before any card opened belongs to the composer, is an edit and not typeahead, and the dwell from the painted frame covers it.
   *
   * On a select whose highlighted option is GUARDED, a dropped key that may be an `Enter` (it is one, or the host did not say which key it was),
   * and on a chord card a dropped key that may be its `Ctrl+Y`, is a refused affirmative too: inside the lockout it restarts it, as a refused
   * answer does. A key held at a slow repeat rate, one repeat of which lands while the frame is not on screen, must not let the lockout run out
   * under it (a held `Ctrl+Y` that answered one chord card could otherwise answer the next).
   */
  readonly unseenInput: (input?: string, key?: Key) => void;
  /**
   * The terminal changed size (the acknowledgement tells it, the moment it learns of a size it has not seen; ADR-0148 §4). A masked field
   * that held anything is emptied, its rejection latch dropped, and its error row says {@link NATIVE_PROMPT_RESIZED}: nothing typed into it
   * survives a resize, framed or not. Every other prompt is left as it is.
   */
  readonly resized: () => void;
  /**
   * Whether the open prompt's affirmative is LOCKED by its guard's 2 s lockout now: a chord card's `Ctrl+Y`, a guarded option's `Enter`, a legacy Resume `Enter` or a setup skip
   * (the maintainer's ruling of 2026-11-26 on ADR-0145 §3: its legend part is drawn dim with `(wait)`). Asked of the guard that decides
   * (`lockedUntil`), on its clock, never a second copy of the rule. A DISPLAY value read by the views, not a snapshot field: as the popup host's
   * loading clock (ADR-0147 §2), a change to it is no new frame, so it restarts no dwell, no opening settle and no acknowledgement, and an
   * answer at the unlock instant is judged exactly as it would have been without it. It changes when the prompt opens, settles or goes, and
   * once more at the unlock instant (one timer, moved by a refused press that restarted the lockout); never periodically.
   */
  readonly lock: {
    readonly subscribe: (listener: () => void) => () => void;
    readonly read: () => boolean;
  };
  readonly dispose: () => void;
}
export interface NativePromptFlow {
  readonly begin: () => AbortSignal;
  readonly end: () => Promise<void>;
  readonly cancel: () => void;
  /**
   * Draw the open flow as a popup ({@link NativePopupDescriptor}), or as a card again (`undefined`). Every text is sanitized; the descriptor is
   * part of the snapshot's identity, so a change to it is a new frame the person must be shown before anything on it counts.
   */
  readonly popup?: (descriptor: NativePopupDescriptor | undefined) => void;
  readonly note: (message: string, title?: string) => void;
  /** Preserve a completed publication fact even if cancellation arrived after it. */
  readonly committedNote?: (message: string, title?: string) => void;
  /**
   * A wait, with no prompt open. `Esc` there cancels the flow, as `Ctrl+C` does, unless the wait can step back ({@link NativeBusyOptions}).
   */
  readonly busy: (message: string, options?: NativeBusyOptions) => void;
  readonly pick: (options: NativePickerOptions) => Promise<string | symbol>;
  readonly select: (options: {
    message: string;
    options: readonly NativePromptOption[];
    initialValue?: string;
    /** Guard a full literal name review. Any attempted edit returns to the field. */
    chatNameReview?: boolean;
    onBack?: (draft: OrdinaryDraft) => void;
    escape?: NativePromptEscape;
    /** Use this heading unless a fresh result is waiting to be shown on the next prompt. */
    fallbackNote?: string;
    /** Rows of body above the options (a Done step's lines); each sanitized. Absent ⇒ none. */
    details?: readonly string[];
    /** The select is a flow's persistent last step ({@link NativePromptSnapshot.final}), in the tone of its result. */
    final?: NativeFinalTone;
  }) => Promise<string | symbol>;
  readonly confirm: (
    message: string,
    initialValue?: boolean,
    escape?: NativePromptEscape,
  ) => Promise<boolean | symbol>;
  readonly text: (options: {
    message: string;
    /** This field hands a validated name to a separate guarded review on Tab. */
    chatNameField?: boolean;
    titleSuggestion?: boolean;
    initialCursor?: number | undefined;
    /** Ordinary form text only. A password always starts empty. */
    initialValue?: string | undefined;
    needsEdit?: boolean;
    onBack?: (draft: OrdinaryDraft) => void;
    validate?: (value: string) => string | undefined;
    escape?: NativePromptEscape;
  }) => Promise<string | symbol>;
  readonly password: (options: {
    message: string;
    validate?: (value: string) => string | undefined;
    escape?: NativePromptEscape;
    /**
     * What the field says when `validate` rejects the value: a PRODUCT constant the flow writes for what its validator refuses (the key step:
     * `Paste your key to continue.`, OB-5), never the validator's reason, which could echo the secret. Default {@link NATIVE_PROMPT_SECRET_REJECTED}.
     */
    rejected?: string;
    /** Refuse an over-limit paste as one unit before appending any bytes. */
    maxLength?: number;
  }) => Promise<string | symbol>;
}
/**
 * The chord card, on its own port so a flow that only asks the ordinary prompts does not have to carry it. The channel's `flow`
 * has both.
 */
export interface NativeChordPort {
  /**
   * A card answered by a Ctrl chord alone: `Ctrl+Y` is `allow`, `Ctrl+N` is `deny`, and nothing else answers. A bare letter, a
   * pasted block, `Esc` and `Ctrl+C` decide nothing: the last two settle it with {@link NATIVE_PROMPT_BACK} or
   * {@link NATIVE_PROMPT_CANCEL}, which the caller maps (a consent card refuses on both). `allow` passes the approval guards
   * ({@link createChordGuard}), their lockout running from the moment the card opened as well as from the answer before it
   * (`createChordCardGuard`: a deliberate `Ctrl+Y` needs about two seconds after the card appeared), and needs the card's frame to be on
   * screen; `deny` is never delayed.
   */
  readonly chord: (options: {
    message: string;
    chatNameReview?: boolean;
    /** The body, one row per entry. The caller bounds it; a card that does not fit the terminal is never answered. */
    details?: readonly string[];
    allow: string;
    deny: string;
    escape?: NativePromptEscape;
    /** When it aborts the card closes and the call settles with {@link NATIVE_PROMPT_CANCEL}: a card must not outlive the work it asks about. */
    signal?: AbortSignal;
  }) => Promise<ChordAnswer | symbol>;
}
/** One shared empty body, so a snapshot that has none keeps the same reference (the acknowledgement compares it). */
const NO_DETAILS: readonly string[] = Object.freeze([]);
const initial: NativePromptSnapshot = {
  active: false,
  kind: 'idle',
  message: '',
  note: '',
  options: [],
  selected: 0,
  display: '',
  error: '',
  escape: 'cancel',
  details: NO_DETAILS,
};

/** The numbers and the clock behind a chord card; tests inject both, production passes neither. */
export interface NativePromptChannelOptions {
  /** A MONOTONIC millisecond clock (default `performance.now`): the chord guards' and a framed flow's opening guard's one clock. */
  readonly now?: () => number;
  /**
   * A chord card's approval guard numbers (default the product's own); `0` switches a layer off. Never a guarded option's: its numbers are
   * always `GUARDED_SELECT_GUARD`, so no caller can take its dwell away.
   */
  readonly guard?: ApprovalGuard;
  /** The Home's shared chord history (`createChordHistory`): what the other cards stamped locks this one too. Default: its own. */
  readonly history?: ChordHistory;
  /**
   * The opening guard's settle time of a framed flow (`popups/opening-guard.ts`, default 500 ms); `0` switches that rule off for a test that
   * isolates another one. Production passes none.
   */
  readonly settleMs?: number;
  /**
   * The one-shot timer that ends a lock ({@link NativePromptUi.lock}) at its unlock instant, read on the injected clock (production: an
   * unref'd timeout, so a card left open never keeps the process alive). A test with a manual clock passes its own.
   */
  readonly schedule?: Schedule;
}

/** The production timer of a lock: unref'd, cancellable. */
const unrefTimeout: Schedule = (callback, ms) => {
  const handle = setTimeout(callback, ms);
  handle.unref();
  return () => {
    clearTimeout(handle);
  };
};

/** The snapshot drawn as a card again: every field but the popup descriptor. */
function withoutPopup(snapshot: NativePromptSnapshot): NativePromptSnapshot {
  const { popup, ...card } = snapshot;
  void popup;
  return card;
}

/** The snapshot as the next prompt starts from it: every field but the last step's mark, which belongs to the select that set it. */
function withoutFinal(snapshot: NativePromptSnapshot): NativePromptSnapshot {
  const { final, chatNameField, titleSuggestion, ...rest } = snapshot;
  void titleSuggestion;
  void chatNameField;
  void final;
  return rest;
}

/**
 * A LONE `Esc`: the key that steps back at a prompt opened with `escape: 'back'`. `Ctrl+C` (which a host forwards as `'\x1b'` with its real
 * key), a meta chord and an `Esc` coalesced with other bytes are not: they leave the flow.
 */
function loneEscape(input: string, key: Key): boolean {
  return (
    key.escape === true &&
    key.ctrl !== true &&
    key.meta !== true &&
    (input === '' || input === '\x1b')
  );
}

/** Whether the snapshot is a select one of whose options is guarded ({@link NativePromptOption.guarded}). */
function guardedSelect(snapshot: NativePromptSnapshot): boolean {
  return snapshot.kind === 'select' && snapshot.options.some((option) => option.guarded === true);
}

/** The steps a descriptor says were skipped, as the snapshot keeps them: whole steps of the rail, in order, each once; none ⇒ absent. */
function skippedSteps(
  skipped: readonly number[] | undefined,
  stepCount: number,
): { readonly skipped?: readonly number[] } {
  const steps = [...new Set(skipped ?? [])]
    .filter((step) => Number.isInteger(step) && step >= 0 && step < stepCount)
    .sort((a, b) => a - b);
  return steps.length === 0 ? {} : { skipped: steps };
}

/** The step's descriptor as the snapshot keeps it: every text sanitized, the numbers whole, the names copied. */
function sanitizedDescriptor(descriptor: NativePopupDescriptor): NativePopupDescriptor {
  const stepCount = Math.max(1, Math.trunc(descriptor.stepCount));
  return {
    title: sanitizeInline(descriptor.title),
    origin: descriptor.origin,
    stepIndex: Math.max(0, Math.trunc(descriptor.stepIndex)),
    stepCount,
    ...(descriptor.stepNames === undefined
      ? {}
      : { stepNames: descriptor.stepNames.map((name) => sanitizeInline(name)) }),
    exitLabel: sanitizeInline(descriptor.exitLabel),
    ...(descriptor.enterVerb === undefined
      ? {}
      : { enterVerb: sanitizeInline(descriptor.enterVerb) }),
    ...(descriptor.escapeVerb === undefined
      ? {}
      : { escapeVerb: sanitizeInline(descriptor.escapeVerb) }),
    ...skippedSteps(descriptor.skipped, stepCount),
    depth: descriptor.depth,
  };
}

/** Only the flow port can receive an answer; the UI port never exposes the private editor. */
export function createNativePromptChannel(options?: NativePromptChannelOptions): {
  readonly ui: NativePromptUi;
  readonly flow: NativePromptFlow & NativeChordPort;
} {
  const now = options?.now ?? (() => performance.now());
  // ONE history for every guard of the channel (and the Home's other cards, when it shares it): a key that answered one locks the next.
  const history = options?.history ?? createChordHistory();
  const chord = createChordGuard({ now, guard: options?.guard, history });
  /**
   * The `Ctrl+Y` of a chord card (`native-prompt-guards.ts`): every chord a card is asked about is decided here, its lockout running from the
   * card's opening, on the same history (a card that is a flow's first prompt, or that appears after a wait a held key repeated through).
   */
  const chordCard = createChordCardGuard({ now, chord });
  /** The `Enter` of a guarded option (`native-prompt-guards.ts`): its lockout runs from the select's opening, on the same history. */
  const guarded = createGuardedSelect({ now, history });
  /**
   * The opening guard of the flow (ADR-0148 §3), while it is drawn as a popup: reset by `begin`, started by the flow's FIRST framed frame
   * that was measured and flushed, and asked about every key before it is routed. Per flow, not per step.
   */
  const opening = createOpeningAdmission({ now, settleMs: options?.settleMs });
  /**
   * The key that opened the flow, while its repeats may still arrive (`held-opener.ts`): taken from the shared history when the flow begins. A
   * flow no key opened has none, and every key is typed.
   */
  let heldOpener: HeldOpener = createHeldOpener(undefined);
  let snapshot = initial;
  // The first-run step whose Esc has a named side effect can save a
  // preference. Unlike a wait's step back, an Esc chain can start on
  // ANY child, including the unframed sample, and cross finish().
  let escapeUntil = Number.NEGATIVE_INFINITY;
  let skipShownAt = Number.POSITIVE_INFINITY;
  const canSkipSetup = () =>
    snapshot.popup?.origin === 'first-run' &&
    snapshot.popup.escapeVerb !== undefined &&
    snapshot.escape === 'back';
  const fieldCancel = createFieldCancel();
  const coalescedCancel = (input?: string, key?: Key): boolean => {
    const field = snapshot.kind === 'text' || snapshot.kind === 'password' ? snapshot : undefined;
    if (!fieldCancel(field, input, key)) return false;
    cancel();
    return true;
  };
  let secret = '';
  let cursor = 0;
  let invalid = false;
  let saveDraft: ((draft: OrdinaryDraft) => void) | undefined;
  let abort: AbortController | undefined;
  let settle: ((answer: string | symbol) => void) | undefined;
  let validate: ((value: string) => string | undefined) | undefined;
  /** The open masked field's sentence for a rejected value (a product constant), or the channel's own. */
  let fieldLimit = NATIVE_PROMPT_INPUT_LIMIT;
  let secretRejected = NATIVE_PROMPT_SECRET_REJECTED;
  let disposed = false;
  /**
   * A note published while a chord card is open. The card draws its own rows behind the host gutter and a note above them would sit at
   * column 0, in the band the renderer reserves for itself, so the card shows none: the note is held until the card settles and then
   * shows on the frame that follows it (a later prompt keeps it; a later chord card clears it, as it clears any note).
   */
  let heldNote: string | undefined;
  // A result posted between prompts or behind a chord card has not had
  // a prompt of its own yet. A previous key field's instructions have.
  let pendingNote = false;
  /** The step back of the open wait ({@link NativeBusyOptions.onBack}) until it is taken or the wait goes. */
  let busyBack: (() => void) | undefined;
  /** Until when a lone `Esc` that would step back is refused: the hold that a step back out of a wait starts ({@link STEP_BACK_HOLD_MS}). */
  let backHeldUntil = Number.NEGATIVE_INFINITY;
  let picker: NativePickerController | undefined;
  // The Enter that opened Resume or checked a row still belongs to that
  // action if the list changes under it. A legacy terminal sends a fresh
  // CR on each repeat, even while loading or waiting for a frame. Restart
  // the interval on every such key. A reported press or an intervening
  // edit/navigation is independent. Catalog pickers have no such hold.
  let resumeEnterUntil = Number.NEGATIVE_INFINITY;
  const resuming = () => snapshot.kind === 'picker' && snapshot.picker?.purpose !== 'choose';
  const holdResumeEnter = (input: string, key: Key, at: number): boolean => {
    if (!resuming()) return false;
    if (key.eventType === 'release') {
      if (key.return) resumeEnterUntil = Number.NEGATIVE_INFINITY;
      return true;
    }
    if (!key.return && !input.includes('\r') && !input.includes('\n')) return false;
    const held = key.eventType !== 'press' && at < resumeEnterUntil;
    resumeEnterUntil = at + APPROVAL_LOCKOUT_MS;
    return held;
  };
  const pickerDrains = new Set<Promise<void>>();
  let visibility: ((snapshot: NativePromptSnapshot) => boolean) | undefined;
  let pageRows: (() => number | undefined) | undefined;
  const listeners = new Set<() => void>();
  /**
   * The lock of the open prompt's affirmative ({@link NativePromptUi.lock}): asked of the guard that decides it (a chord card's `Ctrl+Y`, a
   * guarded select's `Enter`, a legacy Resume `Enter` or a setup skip), `-Infinity` for any other prompt. Read again on every publication (a prompt opened, settled or went) and after
   * every key (a refused press inside the lockout moved its end).
   */
  const lock = createLockDisplay({
    now,
    schedule: options?.schedule ?? unrefTimeout,
    until: () => {
      if (!snapshot.active) return Number.NEGATIVE_INFINITY;
      if (snapshot.kind === 'chord') return chordCard.lockedUntil();
      if (resuming()) return resumeEnterUntil;
      if (guardedSelect(snapshot)) return guarded.lockedUntil();
      return canSkipSetup() ? escapeUntil : Number.NEGATIVE_INFINITY;
    },
  });
  const publish = (next: NativePromptSnapshot): void => {
    snapshot = next;
    skipShownAt = Number.POSITIVE_INFINITY;
    // The lock first, so a view that renders on this publication reads the lock of the prompt it draws.
    lock.sync();
    for (const listener of listeners) listener();
  };
  const clear = (): void => {
    if (picker !== undefined) {
      picker.dispose();
      const drain = picker.whenSettled();
      pickerDrains.add(drain);
      void drain.then(
        () => pickerDrains.delete(drain),
        () => pickerDrains.delete(drain),
      );
      picker = undefined;
    }
    secret = '';
    cursor = 0;
    fieldLimit = NATIVE_PROMPT_INPUT_LIMIT;
    validate = undefined;
    saveDraft = undefined;
    invalid = false;
  };
  const finish = (answer: string | symbol): void => {
    const callback = settle;
    settle = undefined;
    clear();
    // The hold of a step back out of a wait guards the prompt that step back opened, and goes when that prompt is resolved.
    backHeldUntil = Number.NEGATIVE_INFINITY;
    const held = heldNote;
    heldNote = undefined;
    publish({
      ...withoutFinal(snapshot),
      ...(held === undefined ? {} : { note: held }),
      kind: 'busy',
      fieldCursor: undefined,
      message: '',
      options: [],
      display: '',
      error: '',
      escape: 'cancel',
      details: NO_DETAILS,
    });
    callback?.(answer);
  };
  const cancel = (): void => {
    if (!snapshot.active) return;
    abort?.abort();
    if (settle) finish(NATIVE_PROMPT_CANCEL);
    else {
      clear();
      publish({
        ...withoutFinal(snapshot),
        kind: 'busy',
        display: '',
        error: '',
        escape: 'cancel',
        details: NO_DETAILS,
      });
    }
  };
  /**
   * `Esc` or `Ctrl+C` reached the prompt. A prompt opened with `escape: 'back'` steps back on a LONE `Esc` (finishing clears any
   * secret typed so far); everything else that cancels (`Ctrl+C`, a raw ETX, a meta chord, an `Esc` coalesced with other bytes)
   * leaves the flow, as it always did. The hosts forward a refused `Ctrl+C` as `'\x1b'` with its real key, so the key is what
   * tells the two apart, never the text.
   */
  const dismiss = (input: string, key: Key, at: number): void => {
    // A step back can be an answer that writes (the first run's skip, ADR-0146 §6), and an answer of a popup needs a key that arrived after
    // it appeared (the opening guard's rule 3). The opening guard admits every key that leaves (a popup never traps the person), so an `Esc`
    // already on its way when the popup appeared leaves the flow here instead, as a cancel, writing nothing.
    const early = snapshot.popup !== undefined && !opening.appeared(at);
    if (snapshot.escape !== 'back' || !loneEscape(input, key) || early) {
      cancel();
      return;
    }
    if (key.eventType === 'release') return;
    const held = key.eventType === 'repeat' || (key.eventType !== 'press' && at < escapeUntil);
    escapeUntil = at + STEP_BACK_HOLD_MS;
    if (canSkipSetup() && (held || at <= skipShownAt || visibility?.(snapshot) === false)) return;
    if (at < backHeldUntil) {
      // The `Esc` that stepped back out of a wait, still held down: it steps back no further, and its repeat restarts the hold.
      backHeldUntil = at + STEP_BACK_HOLD_MS;
      return;
    }
    if (settle === undefined) {
      stepBackOutOfWait(at);
      return;
    }
    if (snapshot.kind === 'text') saveDraft?.({ value: secret, needsEdit: invalid });
    if (snapshot.kind === 'select') {
      const option = snapshot.options[snapshot.selected];
      if (option) saveDraft?.({ value: option.value, needsEdit: false });
    }
    finish(NATIVE_PROMPT_BACK);
  };
  /** A lone `Esc` on a wait that steps back ({@link NativeBusyOptions}): its step back, once; a later one while it lasts is dropped. */
  const stepBackOutOfWait = (at: number): void => {
    const back = busyBack;
    busyBack = undefined;
    if (back === undefined) return;
    backHeldUntil = at + STEP_BACK_HOLD_MS;
    back();
  };
  const prompt = (
    kind: 'select' | 'text' | 'password' | 'chord',
    message: string,
    options: readonly NativePromptOption[] = [],
    initialValue?: string,
    check?: (value: string) => string | undefined,
    extras?: {
      readonly escape?: NativePromptEscape;
      readonly onBack?: ((draft: OrdinaryDraft) => void) | undefined;
      readonly needsEdit?: boolean | undefined;
      readonly chatNameField?: boolean | undefined;
      readonly titleSuggestion?: boolean | undefined;
      readonly initialCursor?: number | undefined;
      readonly details?: readonly string[];
      readonly fallbackNote?: string;
      readonly final?: NativeFinalTone;
    },
  ): Promise<string | symbol> => {
    if (!snapshot.active || abort?.signal.aborted || disposed)
      return Promise.resolve(NATIVE_PROMPT_CANCEL);
    if (settle) throw new Error('A native prompt is already active.');
    clear();
    heldNote = undefined;
    const fallback = pendingNote && snapshot.note !== '' ? undefined : extras?.fallbackNote;
    pendingNote = false;
    chord.begin();
    chordCard.open(kind === 'chord');
    guarded.open(kind === 'select' && options.some((option) => option.guarded === true));
    validate = check;
    saveDraft = extras?.onBack;
    invalid = kind === 'text' && extras?.needsEdit === true;
    if (kind === 'text' && initialValue !== undefined) {
      if (
        initialValue.length > fieldLimit ||
        fieldRefuses(initialValue) ||
        !fieldFits(initialValue)
      )
        throw new Error('The previous field value cannot be restored.');
      secret = initialValue;
      const position = extras?.initialCursor;
      cursor =
        extras?.chatNameField &&
        position !== undefined &&
        Number.isSafeInteger(position) &&
        position >= 0 &&
        position <= secret.length
          ? alignField({ text: secret, cursor: position }, 'right').cursor
          : initialValue.length;
    }
    const selected = Math.max(
      0,
      options.findIndex((option) => option.value === initialValue),
    );
    publish({
      ...withoutFinal(snapshot),
      // A chord card is a decision about what the text on it says, and nothing the flow stored earlier may sit above it: a note (the
      // skipped workflow files a launch lists, say) carries text the card's author did not write and the person cannot tell from the card.
      ...(fallback === undefined ? {} : { note: sanitizeInline(fallback) }),
      ...(kind === 'chord' ? { note: '' } : {}),
      kind,
      message: sanitizeInline(message),
      options: options.map((option) => ({
        value: option.value,
        label: sanitizeInline(option.label),
        ...(option.hint === undefined ? {} : { hint: sanitizeInline(option.hint) }),
        ...(option.section === undefined ? {} : { section: sanitizeInline(option.section) }),
        ...(option.guarded === true ? { guarded: true as const } : {}),
      })),
      selected,
      ...(extras?.chatNameField ? { chatNameField: true } : {}),
      ...(kind === 'text' && extras?.chatNameField && extras.titleSuggestion
        ? { titleSuggestion: true }
        : {}),
      ...(kind === 'text' && extras?.chatNameField && secret.trim() && check?.(secret)
        ? { display: '[Name hidden]', fieldCursor: 0 }
        : { display: kind === 'text' ? secret : '', fieldCursor: cursor }),
      error: invalid
        ? 'Previous edit refused. Press ' + keyLabel(correctionKeys) + ' to edit.'
        : '',
      escape: extras?.escape ?? 'cancel',
      details: extras?.details === undefined ? NO_DETAILS : extras.details.map(sanitizeInline),
      ...(extras?.final === undefined ? {} : { final: extras.final }),
    });
    return new Promise((resolve) => {
      settle = resolve;
    });
  };
  /** What a text or password prompt shows of what is typed: bullets (at most 32) for a secret, the sanitized text otherwise. */
  const shownField = () =>
    snapshot.chatNameField && secret.trim() && validate?.(secret)
      ? { display: '[Name hidden]', fieldCursor: 0 }
      : snapshot.kind === 'password'
        ? maskedField({ text: secret, cursor })
        : { display: sanitizeInline(secret), fieldCursor: cursor };
  /**
   * The one character a held opener key typed before its second repeat showed it was held (`held-opener.ts`) taken back, when it is the whole of
   * an open text or masked field (a masked one then shows no bullet: its bullets are only what the person typed). A field with anything else in
   * it, or none, is left as it is.
   */
  const takeBackOpenerCharacter = (character: string | undefined): void => {
    if (character === undefined || settle === undefined) return;
    if (snapshot.kind !== 'text' && snapshot.kind !== 'password') return;
    if (invalid || secret !== character) return;
    secret = '';
    cursor = 0;
    publish({ ...snapshot, ...shownField(), error: '' });
  };
  /** The verdict of the held-opener rule on one key; `true` when the key is a repeat of the key that opened the flow and must type nothing. */
  const heldOpenerDrops = (input: string, key: Key | undefined, at: number): boolean => {
    const character = heldOpener.character();
    const verdict = heldOpener.observe(input, key, at);
    if (verdict === 'retract') takeBackOpenerCharacter(character);
    return verdict !== 'type';
  };
  const tooWide = (value: string): boolean => {
    if (snapshot.kind !== 'text' || fieldFits(value)) return false;
    invalid = true;
    publish({
      ...snapshot,
      error: 'Character too wide. Press ' + keyLabel(correctionKeys) + ' to edit.',
    });
    return true;
  };
  const append = (text: string): void => {
    if (snapshot.kind === 'picker') {
      picker?.paste(text);
      return;
    }
    if (snapshot.chatNameField && snapshot.kind === 'select') {
      finish('edit');
      return;
    }
    if (snapshot.kind !== 'text' && snapshot.kind !== 'password') return;
    // Rejected bytes must not be silently omitted from a later submission.
    // Keep the rejection visible until the user explicitly edits or cancels.
    if (invalid) return;
    // What `Esc` does here is what the person is told it does.
    const refused = (reason: string): string => {
      const { before, exit } = nativeLeave(snapshot.escape === 'back');
      return legend([{ text: reason }, { keys: correctionKeys, verb: 'edit' }, ...before], exit);
    };
    if (secret.length + text.length > (snapshot.chatNameField ? 256 : fieldLimit)) {
      invalid = true;
      publish({ ...snapshot, error: refused('Input is too long') });
      return;
    }
    // A character the field could not show as it is is refused, and so is the whole text it came in: a C0 control, DEL, a C1 control or a
    // bidirectional control, exactly what the display floor (`sanitizeInline`) strips or folds, and the invisible characters and the spaces
    // the confirmation removes or folds ({@link FIELD_REFUSED_RANGES}). A value is then shown, here and on the confirmation, as the very
    // string that is started (round 2 sitting #2, F6: `a<CSI>2Jb<NEL>c<RLO>d` was shown `a2Jbcd`).
    if (fieldRefuses(text)) {
      invalid = true;
      // Never classify or echo a password character in a diagnostic.
      let reason = 'Use one line without special spaces or controls.';
      if (snapshot.kind === 'text') {
        const space = /[\u00a0\u2000-\u200a\u202f\u205f\u3000]/u.exec(text)?.[0]?.codePointAt(0);
        reason =
          space === undefined
            ? 'Input contains unsupported control characters'
            : 'Unsupported space U+' +
              space.toString(16).toUpperCase().padStart(4, '0') +
              '. Use a regular space.';
      }
      publish({ ...snapshot, error: refused(reason) });
      return;
    }
    const next = insertField({ text: secret, cursor }, text);
    if (tooWide(next.text)) return;
    secret = next.text;
    cursor = next.cursor;
    publish({ ...snapshot, ...shownField(), error: '' });
  };
  /**
   * The bytes before a boundary are an edit; an escape or an ETX AT the boundary leaves the prompt. `true` when it left, which is the
   * whole key's answer. A return or a newline at the boundary leaves the rest to the submit rules of the caller.
   */
  const takeBoundary = (input: string, key: Key, boundary: number, at: number): boolean => {
    const before = input.slice(0, boundary);
    if (before) append(before);
    const marker = input[boundary];
    if (marker !== '\x1b' && marker !== '\x03') return false;
    dismiss(input, key, at);
    return true;
  };
  /** A lone Ctrl+Y or Ctrl+N answers a chord card; anything else is a key the card has no use for, which is typing as far as the guard goes. */
  const routeChord = (input: string, key: Key, stamp: ChordStamp, boundary: number): void => {
    const answer = boundary >= 0 ? undefined : reduceChordKey(input, key);
    if (answer === undefined) {
      // A chord soon after such a key is refused.
      chord.foreign(stamp);
      return;
    }
    const decided = chordCard.decide(stamp, answer, visibility?.(snapshot) === true);
    if (decided !== undefined) finish(decided);
  };
  /**
   * On a card the arrows wrap. In a popup they stop at the ends (ADR-0148 §3): a list drawn in a window with `▲/▼ N more` reads as one that
   * ends, and an arrow past its end does nothing.
   */
  const moveCursor = (up: boolean): void => {
    const count = snapshot.options.length;
    if (!count) return;
    if (snapshot.popup === undefined) {
      publish({ ...snapshot, selected: (snapshot.selected + (up ? count - 1 : 1)) % count });
      return;
    }
    const to = Math.max(0, Math.min(count - 1, snapshot.selected + (up ? -1 : 1)));
    if (to !== snapshot.selected) publish({ ...snapshot, selected: to });
  };
  /**
   * A page moves the cursor by the rows of the window the card draws and stops at the ends (the arrows wrap, a page never does). A card
   * drawn whole has no window, so the keys do nothing there, as they never did.
   */
  const pageCursor = (up: boolean): void => {
    const step = pageRows?.();
    const last = snapshot.options.length - 1;
    if (step === undefined || last < 0) return;
    const to = Math.max(0, Math.min(last, snapshot.selected + (up ? -step : step)));
    if (to !== snapshot.selected) publish({ ...snapshot, selected: to });
  };
  /**
   * `Enter` answers the option under the cursor. A GUARDED option answers only when the approval card's layers pass on the frame that is on
   * screen now (a held key's repeat never does); a refused `Enter` is dropped with no word, and one that came inside the lockout restarts it.
   */
  const answerSelected = (key: Key, stamp: ChordStamp): void => {
    const option = snapshot.options[snapshot.selected];
    if (!option) return;
    if (option.guarded === true) {
      const painted = visibility?.(snapshot) === true && key.eventType !== 'repeat';
      if (!guarded.decide(stamp, painted)) return;
    }
    finish(option.value);
  };
  const routeSelect = (key: Key, submitted: boolean, stamp: ChordStamp): void => {
    if (key.upArrow || key.downArrow) moveCursor(key.upArrow);
    else if (key.pageUp || key.pageDown) pageCursor(key.pageUp);
    else if (submitted) answerSelected(key, stamp);
  };
  /** Whether the open prompt is a select whose highlighted option is guarded: what an `Enter` would try to answer there. */
  const onGuardedOption = (): boolean =>
    snapshot.kind === 'select' &&
    settle !== undefined &&
    snapshot.options[snapshot.selected]?.guarded === true;
  /** Whether a chord card is open: what a `Ctrl+Y` would try to answer. */
  const onChordCard = (): boolean => snapshot.kind === 'chord' && settle !== undefined;
  /** A submit of a text or password prompt: the caller's validator decides, and a rejection stays visible until the person edits. */
  const submitEditor = (): void => {
    if (invalid) return;
    let error: string | undefined;
    try {
      error = validate?.(secret);
    } catch {
      error = 'Input could not be validated.';
    }
    if (error)
      publish({
        ...snapshot,
        error: snapshot.kind === 'password' ? secretRejected : sanitizeInline(error),
      });
    else finish(secret);
  };
  const routeEditor = (input: string, key: Key, submitted: boolean): void => {
    if (submitted) {
      submitEditor();
      return;
    }
    const next = fieldEdit({ text: secret, cursor }, key);
    if (next) {
      const correcting = key.backspace || key.delete;
      // A boundary key is no correction to a retained prefix. An empty
      // field still needs its explicit Backspace recovery after a refusal.
      if (correcting && secret.length > 0 && next.text === secret) return;
      if (correcting && tooWide(next.text)) return;
      if (!correcting && next.cursor === cursor) return;
      cursor = next.cursor;
      secret = next.text;
      if (correcting) invalid = false;
      publish({ ...snapshot, ...shownField(), error: correcting ? '' : snapshot.error });
      return;
    }
    if (input && !key.ctrl && !key.meta) append(input);
  };
  /** A key for the picker, a select, or a text or password editor: whichever prompt is open takes it. */
  const routeOpenPrompt = (
    input: string,
    key: Key,
    boundary: number,
    submitted: boolean,
    stamp: ChordStamp,
  ): void => {
    if (snapshot.kind === 'picker') {
      if (
        snapshot.picker?.purpose !== 'choose' &&
        (submitted || (key.ctrl && /^[xr]$/iu.test(input))) &&
        ((boundary >= 0 && input !== '\r') || visibility?.(snapshot) !== true)
      )
        return;
      const previous = snapshot;
      picker?.input(boundary >= 0 ? '' : input, submitted ? { ...key, return: true } : key);
      // Only an edit or navigation the picker acted on ends the hold.
      if (!submitted && previous !== snapshot) resumeEnterUntil = Number.NEGATIVE_INFINITY;
    } else if (snapshot.kind === 'select') {
      if (snapshot.chatNameField) {
        if (submitted && !isBareEnter(input, key)) {
          guarded.refuse(stamp);
          return;
        }
        if (!submitted && !navigates(key) && (input || key.tab || key.delete || key.backspace)) {
          finish('edit');
          return;
        }
      }
      routeSelect(key, submitted, stamp);
    } else if (snapshot.chatNameField) {
      if (
        snapshot.titleSuggestion &&
        input === 'g' &&
        key.ctrl &&
        !key.shift &&
        !key.meta &&
        !key.super &&
        !key.hyper &&
        !submitted &&
        key.eventType !== 'repeat' &&
        key.eventType !== 'release' &&
        visibility?.(snapshot) === true
      ) {
        saveDraft?.({ value: secret, needsEdit: invalid, cursor });
        finish(NATIVE_TITLE_SUGGEST);
        return;
      }
      if (
        key.tab &&
        !key.shift &&
        !key.ctrl &&
        !key.meta &&
        !key.super &&
        !key.hyper &&
        !submitted &&
        (!input || input === '\t') &&
        key.eventType !== 'repeat' &&
        key.eventType !== 'release' &&
        visibility?.(snapshot) === true
      )
        submitEditor();
      else if (!submitted && !key.tab) routeEditor(input, key, false);
    } else routeEditor(input, key, submitted);
  };
  /**
   * Whether a key on the open prompt is typing as the guards count it. Every key is, as it always was, but on a select that carries a guarded
   * option the keys the select acts on (the arrows, the pages, `Enter`) are the person using it, as on the approval card, and only the others
   * (a letter, a paste) are typing at it.
   */
  const typingAt = (key: Key, submitted: boolean): boolean =>
    !(guardedSelect(snapshot) && (navigates(key) || submitted));
  /** Route one key the prompt's host delivered; `stamp` is the guard's evidence from just before it. */
  const route = (input: string, key: Key, stamp: ChordStamp): boolean => {
    if (ignoredFieldChord(snapshot, input, key)) {
      chord.foreign(stamp);
      return true;
    }
    const boundary = firstBoundary(input);
    if (
      (snapshot.kind === 'text' || snapshot.kind === 'password') &&
      settle &&
      !key.escape &&
      (input[boundary] === '\r' || input[boundary] === '\n') &&
      input.length > 1 &&
      !input.includes('\x03') &&
      !input.includes('\x1b')
    ) {
      chord.foreign(stamp);
      append(input);
      return true;
    }
    if (boundary >= 0 && takeBoundary(input, key, boundary, stamp.now)) return true;
    if (cancelsPrompt(input, key)) {
      dismiss(input, key, stamp.now);
      return true;
    }
    if (snapshot.kind === 'busy' || !settle) {
      // A key typed while the flow is open but no prompt is (a card is about to open) is typing: the next card's guard sees it.
      chord.foreign(stamp);
      return true;
    }
    const submitted = key.return || boundary >= 0;
    if (
      (snapshot.kind === 'password' || snapshot.kind === 'text') &&
      submitted &&
      (key.eventType === 'repeat' || key.eventType === 'release' || key.shift || key.ctrl)
    ) {
      chord.foreign(stamp);
      return true;
    }
    if (snapshot.kind === 'chord') {
      routeChord(input, key, stamp, boundary);
      return true;
    }
    // Text that arrives in the same chunk as the key that submits it ("xyz\r", a paste that ends in a return) is typing, not an `Enter`: it
    // must not answer a guarded option, which waits for an `Enter` of the person's own. The guards judge a key by what came BEFORE it, so the
    // text cannot count as evidence against its own return: the chunk is a refused affirmative instead, as one the host dropped is.
    if (boundary > 0 && onGuardedOption()) {
      chord.foreign(stamp);
      guarded.refuse(stamp);
      return true;
    }
    if (typingAt(key, submitted)) chord.foreign(stamp);
    routeOpenPrompt(input, key, boundary, submitted, stamp);
    return true;
  };
  /**
   * The opening guard's admission of one key of a framed flow: `true` when it may be routed. A key it refuses answers nothing and is counted
   * as typing; one that would have answered a chord card's `Ctrl+Y` or a guarded option's `Enter` is a refused affirmative instead (the
   * lockout restarts when it came inside it), as the card's own guard treats one.
   */
  const admitOpening = (input: string, key: Key, stamp: ChordStamp): boolean => {
    if (snapshot.popup === undefined) return true;
    const kind = nativeOpeningKey(snapshot, settle !== undefined, input, key);
    if (opening.admits(kind, stamp.now)) return true;
    if (kind === 'answer' && snapshot.kind === 'chord') chordCard.decide(stamp, 'allow', false);
    else if (kind === 'answer' && onGuardedOption()) guarded.refuse(stamp);
    else chord.foreign(stamp);
    return false;
  };
  const ui: NativePromptUi = {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => snapshot,
    signal: () => abort?.signal,
    assertVisible: (expected) => {
      if (visibility?.(expected) !== true) throw new NativePromptVisibilityRefusedError();
    },
    bindVisibility: (check) => {
      visibility = check;
    },
    bindPageRows: (rows) => {
      pageRows = rows;
    },
    shown: (frame) => {
      if (frame !== snapshot || !snapshot.active) return;
      // The flow's first framed frame on screen: its opening guard starts here (only the first call counts).
      if (snapshot.popup !== undefined) opening.shown();
      if (canSkipSetup() && !Number.isFinite(skipShownAt)) skipShownAt = now();
      if (settle === undefined) return;
      if (snapshot.kind === 'chord') chord.shown();
      // A guarded option's dwell counts from each NEW acknowledged frame of its select (a moved highlight is one).
      if (guardedSelect(snapshot)) guarded.shown();
    },
    input: (input, key) => {
      if (!snapshot.active) return false;
      if (coalescedCancel(input, key)) return true;
      // Every key is stamped, so the guard judges each one against what happened BEFORE it (the chat store's `lastKeyAt`). A
      // prompt this key settles starts the lockout that holds a repeating key off the card that follows it.
      const stamp = chord.stamp();
      const open = settle !== undefined;
      // A repeat of the key that opened the flow types nothing: it is a key held down through the opening. It is still typing as far as the
      // guards go, as every key the prompt has no use for is.
      if (holdResumeEnter(input, key, stamp.now) || heldOpenerDrops(input, key, stamp.now)) {
        chord.foreign(stamp);
        lock.sync();
        return true;
      }
      if (!admitOpening(input, key, stamp)) {
        // A refused press inside the lockout moved its end: the lock's one timer moves with it.
        lock.sync();
        return true;
      }
      const handled = route(input, key, stamp);
      if (open && settle === undefined) chord.resolved(stamp);
      lock.sync();
      return handled;
    },
    paste: (text) => {
      if (!snapshot.active) return false;
      const stamp = chord.stamp();
      chord.foreign(stamp);
      heldOpener.end(); // a paste is the person's own typing: the opener's repeats are over
      // A paste is typing: in a framed flow it waits, as a key does, for the flow's first frame to be on screen.
      if (snapshot.popup !== undefined && !opening.admits('type', stamp.now)) return true;
      if (resuming()) resumeEnterUntil = Number.NEGATIVE_INFINITY;
      append(text);
      return true;
    },
    unseenInput: (input, key) => {
      if (!snapshot.active || coalescedCancel(input, key)) return;
      const stamp = chord.stamp();
      chord.foreign(stamp);
      // A key the host dropped (the card is not visible yet) is still a repeat of the opener's chain, or the end of it.
      if (input === undefined) heldOpener.end();
      else heldOpenerDrops(input, key, stamp.now);
      // A dropped key that may be an `Enter` on a guarded option, or a `Ctrl+Y` on a chord card, is a refused affirmative too: inside the
      // lockout it restarts it (see the port's comment).
      const mayAnswer = key === undefined || key.return || firstBoundary(input ?? '') >= 0;
      if (key && loneEscape(input ?? '', key)) escapeUntil = stamp.now + STEP_BACK_HOLD_MS;
      if (key && resuming() && mayAnswer) holdResumeEnter(input ?? '', key, stamp.now);
      if (onGuardedOption() && mayAnswer) guarded.refuse(stamp);
      if (onChordCard() && (key === undefined || chordOf(input ?? '', key) === 'allow'))
        chordCard.decide(stamp, 'allow', false);
      lock.sync();
    },
    resized: () => {
      skipShownAt = Number.POSITIVE_INFINITY;
      if (snapshot.chatNameField && snapshot.kind === 'chord' && settle) {
        finish(NATIVE_PROMPT_BACK);
        return;
      }
      if (snapshot.chatNameField && snapshot.kind === 'select' && settle) {
        finish('edit');
        return;
      }
      if (snapshot.kind !== 'password' || settle === undefined) return;
      if (secret.length === 0 && !invalid) return;
      secret = '';
      invalid = false;
      cursor = 0;
      publish({ ...snapshot, display: '', fieldCursor: 0, error: NATIVE_PROMPT_RESIZED });
    },
    dispose: () => {
      if (disposed) return;
      cancel();
      disposed = true;
      clear();
      heldNote = undefined;
      // Nothing is open any more: the publication below reads the lock open (its views are told once), then its timer and listeners go.
      publish(initial);
      listeners.clear();
      lock.dispose();
    },
    lock: { subscribe: lock.subscribe, read: lock.read },
  };
  const flow: NativePromptFlow & NativeChordPort = {
    begin: () => {
      if (disposed || snapshot.active) throw new Error('Native prompt is unavailable.');
      abort = new AbortController();
      // A new flow is a new popup: its opening guard starts again at its own first frame.
      pendingNote = false;
      opening.begin();
      // ... and the key that opened it, if one did, is the one whose repeats its first field must not type (taken once: it belongs to this flow).
      heldOpener = createHeldOpener(history.openedBy);
      history.openedBy = undefined;
      publish({ ...initial, active: true, kind: 'busy' });
      return abort.signal;
    },
    end: async () => {
      cancel();
      await Promise.allSettled([...pickerDrains]);
      await new Promise<void>((resolve) => setImmediate(resolve));
      clear();
      heldNote = undefined;
      abort = undefined;
      if (!disposed) publish(initial);
    },
    cancel,
    popup: (descriptor) => {
      if (!snapshot.active || disposed) return;
      if (descriptor === undefined) {
        if (snapshot.popup === undefined) return;
        publish(withoutPopup(snapshot));
        return;
      }
      publish({ ...snapshot, popup: sanitizedDescriptor(descriptor) });
    },
    note: (message, title) => {
      if (!snapshot.active || abort?.signal.aborted) return;
      const text = sanitizeInline(title ? `${title}: ${message}` : message);
      pendingNote = settle === undefined || snapshot.kind === 'chord';
      if (snapshot.kind === 'chord') heldNote = text;
      else publish({ ...snapshot, note: text });
    },
    committedNote: (message, title) => {
      if (!snapshot.active) return;
      pendingNote = settle === undefined || snapshot.kind === 'chord';
      const text = sanitizeInline(title ? `${title}: ${message}` : message);
      if (snapshot.kind === 'chord') heldNote = text;
      else publish({ ...snapshot, note: text });
    },
    busy: (message, busyOptions) => {
      if (!snapshot.active || abort?.signal.aborted === true) return;
      busyBack = busyOptions?.onBack;
      publish({
        ...withoutFinal(snapshot),
        kind: 'busy',
        message: sanitizeInline(message),
        options: [],
        display: '',
        error: '',
        escape: busyBack === undefined ? 'cancel' : 'back',
        details: NO_DETAILS,
      });
    },
    pick: (options) => {
      if (!snapshot.active || abort?.signal.aborted || disposed || abort === undefined)
        return Promise.resolve(NATIVE_PROMPT_CANCEL);
      if (settle) throw new Error('A native prompt is already active.');
      clear();
      const signal = abort.signal;
      return new Promise((resolve, reject) => {
        settle = resolve;
        resumeEnterUntil = now() + APPROVAL_LOCKOUT_MS;
        const editorId = Symbol('picker');
        picker = createNativePicker({
          ...options,
          signal,
          onChoose: finish,
          onFailure: (cause) => {
            settle = undefined;
            clear();
            // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- Preserve the original publication fault for the owning lifetime.
            reject(cause);
          },
          onChange: (state) => {
            publish({
              ...withoutFinal(snapshot),
              kind: 'picker',
              message: sanitizeInline(options.message),
              note: state.notice ?? '',
              options: state.options,
              selected: state.selected,
              display: state.display,
              error: state.error,
              escape: options.escape ?? 'cancel',
              picker: {
                editorId,
                ...(options.purpose === undefined ? {} : { purpose: options.purpose }),
                allDirectories: state.allDirectories,
                page: state.page,
                cursor: state.cursor,
                loading: state.loading,
                hasNext: state.hasNext,
                hasPrevious: state.hasPrevious,
                retryable: state.retryable,
              },
            });
          },
        });
        picker.start();
      });
    },
    select: (options) =>
      prompt('select', options.message, options.options, options.initialValue, undefined, {
        onBack: options.onBack,
        chatNameField: options.chatNameReview,
        escape: options.escape ?? 'cancel',
        ...(options.details === undefined ? {} : { details: options.details }),
        ...(options.fallbackNote === undefined ? {} : { fallbackNote: options.fallbackNote }),
        ...(options.final === undefined ? {} : { final: options.final }),
      }),
    confirm: async (message, initialValue = true, escape = 'cancel') => {
      const value = await prompt(
        'select',
        message,
        [
          { value: 'yes', label: 'Yes' },
          { value: 'no', label: 'No' },
        ],
        initialValue ? 'yes' : 'no',
        undefined,
        { escape },
      );
      return typeof value === 'symbol' ? value : value === 'yes';
    },
    text: (options) =>
      prompt('text', options.message, [], options.initialValue, options.validate, {
        onBack: options.onBack,
        chatNameField: options.chatNameField,
        titleSuggestion: options.titleSuggestion,
        initialCursor: options.initialCursor,
        needsEdit: options.needsEdit,
        escape: options.escape ?? 'cancel',
      }),
    password: (options) => {
      const opened = prompt('password', options.message, [], undefined, options.validate, {
        escape: options.escape ?? 'cancel',
      });
      // Set after `prompt`, so a call that throws (a prompt already open) leaves the open field's sentence as it was; every field sets its own.
      fieldLimit = Math.min(
        options.maxLength ?? NATIVE_PROMPT_INPUT_LIMIT,
        NATIVE_PROMPT_INPUT_LIMIT,
      );
      secretRejected = sanitizeInline(options.rejected ?? NATIVE_PROMPT_SECRET_REJECTED);
      return opened;
    },
    chord: async (options) => {
      const before = settle;
      const pending = prompt(
        'chord',
        options.message,
        [
          { value: 'allow', label: options.allow },
          { value: 'deny', label: options.deny },
        ],
        undefined,
        undefined,
        {
          escape: options.escape ?? 'cancel',
          details: options.details ?? NO_DETAILS,
          chatNameField: options.chatNameReview,
        },
      );
      // The card this call opened, if it opened one: an abort closes THAT card and no other that may have replaced it.
      const mine = settle !== before ? settle : undefined;
      const signal = options.signal;
      const onAbort = (): void => {
        if (mine !== undefined && settle === mine) finish(NATIVE_PROMPT_CANCEL);
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      if (signal?.aborted === true) onAbort();
      try {
        const value = await pending;
        if (typeof value === 'symbol') return value;
        return value === 'allow' ? 'allow' : 'deny';
      } finally {
        signal?.removeEventListener('abort', onAbort);
      }
    },
  };
  return { ui, flow };
}
