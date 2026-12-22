import { classified } from '../diagnostics/source.js';
import { ChatNameError, createChatNameStore, type SavedChatName, type Db } from '@relavium/db';
import type { LiveTitles } from './title-live.js';
import { POPUP_FLOOR, popupGeometry } from '../popups/geometry.js';
import { hardWrap } from '../render/tui/question-card.js';
import { displayWidth } from '../render/tui/viewport.js';
import { titleDestination, reviewableTitleLine } from './title-review.js';
import {
  NATIVE_TITLE_SUGGEST,
  type NativeChordPort,
  type OrdinaryDraft,
  type NativePromptFlow,
} from '../render/tui/native-prompt-channel.js';
import { framedFlow } from '../home/framed-flow.js';
import { fieldFits, fieldRefuses } from '../render/tui/field-line.js';
import { chatReference, editableChatName, safeChatTitle } from './session-title.js';

export function liveRenamePopup(flow: NativePromptFlow & NativeChordPort) {
  const frame = framedFlow(flow, {
    title: '/rename',
    origin: 'chat',
    stepNames: ['Name', 'Review'],
    progress: 'manual',
  });
  let unsubscribe: (() => void) | undefined;
  return {
    begin(guard?: { subscribe: (notify: () => void) => () => void; current: () => boolean }) {
      const signal = frame.begin();
      if (guard) {
        const check = () => {
          if (!signal.aborted && !guard.current()) frame.cancel();
        };
        unsubscribe = guard.subscribe(check);
        check();
      }
      return signal;
    },
    end: () => {
      unsubscribe?.();
      unsubscribe = undefined;
      return frame.end();
    },
    chord: frame.at(1).chord,
    busy: frame.at(1).busy,
    note: flow.note,
    text: (options: Parameters<NativePromptFlow['text']>[0]) => frame.at(0).text(options),
    select: (options: Parameters<NativePromptFlow['select']>[0]) => frame.at(1).select(options),
  };
}

export interface NameResult {
  readonly notice?: string;
  readonly updated?: SavedChatName;
}
export interface EditName {
  readonly db: Db;
  readonly titles?: LiveTitles;
  readonly flow: Pick<NativePromptFlow, 'text' | 'select'> &
    Partial<NativeChordPort & Pick<NativePromptFlow, 'busy' | 'note'>>;
  readonly signal: AbortSignal;
  readonly id: string;
  readonly cwd: string;
  readonly initial?: string | undefined;
  readonly expectedRevision?: number | undefined;
  readonly current: () => boolean;
  readonly claim?: ((id: string) => () => void) | undefined;
}

const refused =
  'Use 1–80 characters on one line, up to 512 bytes. Avoid secrets, controls and menu symbols.';
const unavailable = { notice: 'Chat unavailable. Refresh Resume and try again.' };
const invalid = (value: string) => (!editableChatName(value) ? refused : undefined);

export function requestChatName(
  flow: Pick<NativePromptFlow, 'text'>,
  id: string,
  draft: string,
  needsEdit = false,
  suggest?: (state: OrdinaryDraft) => void,
  initialCursor?: number,
) {
  return flow.text({
    message: 'Rename chat  #' + chatReference(id) + '  ·  This folder',
    chatNameField: true,
    ...(suggest ? { titleSuggestion: true, onBack: suggest } : {}),
    initialValue: draft,
    initialCursor,
    needsEdit,
    escape: 'back',
    validate: invalid,
  });
}

async function suggestName(opts: EditName, revision: number) {
  const { flow, titles, signal } = opts;
  if (!titles || !flow.chord || !flow.busy) return;
  const active = () => !signal.aborted && opts.current();
  const plan = titles.review(revision, active);
  if (plan.kind === 'unavailable') {
    flow.note?.(plan.reason);
    return;
  }
  const details = titleDestination(plan.target);
  const lines = plan.excerpt.split('\n');
  if (!details || !lines.every(reviewableTitleLine)) {
    flow.note?.('Cannot show the exact text and destination. Edit locally.');
    return;
  }
  const message = 'Suggest from recent messages  #' + chatReference(opts.id);
  const review = [
    ...details,
    'Only Save stores the suggested name in local history.',
    'Send this text with the title instruction',
    ...lines.map((line) => '  ' + line),
  ];
  // The smallest supported bottom sheet must show the exact bytes before a send.
  const box = popupGeometry({ ...POPUP_FLOOR, kind: 'standard', placement: 'bottom', rail: true });
  const rows = box.fits
    ? [message, ...review].flatMap((line) => hardWrap(line, box.innerWidth))
    : [];
  if (
    !box.fits ||
    rows.length > box.bodyRows ||
    rows.some((row) => displayWidth(row) > box.innerWidth)
  ) {
    flow.note?.('Text too long to review in full. Edit the name locally.');
    return;
  }
  const accepted = await flow.chord({
    message,
    chatNameReview: true,
    details: review,
    allow: 'send once',
    deny: 'keep editing',
    signal,
    escape: 'back',
  });
  if (accepted !== 'allow' || !active()) return;
  const request = new AbortController();
  flow.busy('Suggesting a name', { onBack: () => request.abort() });
  const result = await plan.run(AbortSignal.any([signal, request.signal]));
  if (!active() || request.signal.aborted) return;
  if (!result || !plan.current()) {
    flow.note?.(plan.notice());
    return;
  }
  const choice = await flow.select({
    message: 'Suggested name  #' + chatReference(opts.id),
    chatNameReview: true,
    details: [result, 'Use it in the field, then review and save to rename.'],
    options: [
      { value: 'use', label: 'Use suggestion', guarded: true },
      { value: 'back', label: 'Keep my draft' },
    ],
    escape: 'back',
  });
  return choice === 'use' && active() && plan.current() ? result : undefined;
}

function initialDraft(initial: string | undefined, title: Parameters<typeof safeChatTitle>[0]) {
  const draft = initial || safeChatTitle(title) || '';
  const needsEdit = !!draft && (draft.length > 256 || fieldRefuses(draft) || !fieldFits(draft));
  return { draft: needsEdit ? '' : draft, needsEdit };
}

/** No writer or database transaction is held by this editor across prompts. */
export async function editChatName(opts: EditName): Promise<NameResult> {
  const { db, id, cwd: workingDir, flow, signal } = opts;
  const store = createChatNameStore(db);
  const active = () => !signal.aborted && opts.current();
  const read = () => {
    try {
      return store.read(id, workingDir);
    } catch (cause) {
      if (active()) classified('storage_failed', cause);
      return undefined;
    }
  };
  const initial = read();
  if (!initial || !active()) return unavailable;
  let before = initial;
  const staleRevision = () =>
    opts.expectedRevision !== undefined && before.revision !== opts.expectedRevision;
  if (staleRevision()) return { notice: 'Name changed elsewhere. Choose the chat again.' };
  const { draft: seed, needsEdit: invalidDraft } = initialDraft(opts.initial, before.title);
  let draft = seed;
  let needsEdit = invalidDraft;
  let cursor: number | undefined;
  const prompt = () => {
    return requestChatName(
      flow,
      id,
      draft,
      needsEdit,
      opts.titles && flow.chord
        ? (saved) => {
            draft = saved.value;
            cursor = saved.cursor;
            needsEdit = saved.needsEdit;
          }
        : undefined,
      cursor,
    );
  };
  const suggest = async (): Promise<void> => {
    try {
      const suggestion = await suggestName(opts, before.revision);
      if (suggestion) {
        if (suggestion !== draft) cursor = undefined;
        draft = suggestion;
        needsEdit = false;
      }
    } catch {
      flow.note?.('Suggestion unavailable. Your draft is unchanged.');
    }
  };
  const confirmName = async (
    name: NonNullable<ReturnType<typeof editableChatName>>,
  ): Promise<NameResult | undefined> => {
    const same = before.title === name.value;
    if (same && before.source === 'user') return {};
    const review = () => {
      const save = same ? 'Keep this name' : 'Save name';
      return flow.select({
        message: save + '  #' + chatReference(id),
        chatNameReview: true,
        details: [
          'Name  ' + name.value,
          'Saves locally. The workflow name stays the same.',
          ...(same ? ['You will own this name. Automatic names cannot replace it.'] : []),
        ],
        options: [
          { value: 'save', label: save, guarded: true },
          { value: 'edit', label: 'Edit name' },
        ],
        escape: 'back',
      });
    };
    const decision = await review();
    if (decision === 'edit') return undefined;
    if (decision !== 'save' || !active()) return {};
    const saveName = () => {
      let changed = false;
      let stale = false;
      try {
        const release = opts.claim?.(id);
        try {
          changed = store.rename({
            id,
            workingDir,
            name,
            expectedRevision: before.revision,
            verify: () => active() && (!opts.claim || release !== undefined),
          });
        } finally {
          release?.();
        }
      } catch (cause) {
        stale = cause instanceof ChatNameError && cause.reason === 'stale';
        if (!stale && active()) classified('persistence_failed', cause);
      }
      const changeNotice = same ? 'Name kept' : 'Chat renamed';
      const after = read();
      if (!after) return { notice: 'Could not verify the saved name. Reopen Resume to check.' };
      if (
        after.source === 'user' &&
        after.title === name.value &&
        after.revision === before.revision + 1
      )
        return {
          updated: after,
          notice: changed ? changeNotice : 'This name is now saved.',
        };
      if (!active()) return {};
      stale ||= after.revision !== before.revision;
      return { stale };
    };
    const result = saveName();
    if (!('stale' in result)) return result;
    let stale = result.stale;
    const retrySave = async (): Promise<NameResult | undefined> => {
      const retry = await flow.select({
        message: stale ? 'Name changed elsewhere' : 'Name not saved. Chat busy or read-only.',
        details: [
          stale
            ? 'Reload the current name and review your draft again.'
            : 'Close any other writer or check write access. Your draft is kept.',
        ],
        options: [
          { value: 'back', label: 'Back' },
          {
            value: 'retry',
            label: stale ? 'Reload and keep draft' : 'Retry with review',
            guarded: true,
          },
        ],
        escape: 'back',
      });
      if (retry !== 'retry') return {};
      // A competing writer may finish while the busy menu owns the screen.
      // Do not adopt its revision without showing the newly current value.
      const latest = read();
      if (!latest) return unavailable;
      stale ||= latest.revision !== before.revision;
      before = latest;
      while (stale && active()) {
        const choice = await flow.select({
          message: 'Current name',
          chatNameReview: true,
          details: [safeChatTitle(before.title) ?? 'Untitled'],
          options: [
            { value: 'draft', label: 'Review my draft' },
            { value: 'new', label: 'Edit current name' },
          ],
          escape: 'back',
        });
        // Resize or typing disarms a name review. Neither means that
        // the replacement value has been inspected.
        if (choice === 'edit') continue;
        if (choice !== 'new' && choice !== 'draft') return {};
        if (choice === 'new') draft = safeChatTitle(before.title) ?? '';
        break;
      }
      return undefined;
    };
    const cancelled = await retrySave();
    if (cancelled) return cancelled;
    return undefined;
  };
  while (active()) {
    const answer = await prompt();
    if (answer === NATIVE_TITLE_SUGGEST && active()) {
      await suggest();
      continue;
    }
    if (typeof answer !== 'string' || !active()) return {};
    needsEdit = false;
    if (answer !== draft) cursor = undefined;
    draft = answer;
    const name = editableChatName(answer);
    if (!name) continue;
    const result = await confirmName(name);
    if (result) return result;
  }
  return {};
}
