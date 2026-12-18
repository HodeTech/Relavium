import { ChatNameError, createChatNameStore, type SavedChatName, type Db } from '@relavium/db';
import type { NativePromptFlow } from '../render/tui/native-prompt-channel.js';
import { framedFlow } from '../home/framed-flow.js';
import { fieldFits } from '../render/tui/field-line.js';
import { fieldRefuses } from '../render/tui/native-prompt-channel.js';
import { chatReference, editableChatName, safeChatTitle } from './session-title.js';

export function liveRenamePopup(flow: NativePromptFlow) {
  const frame = framedFlow(flow, {
    title: '/rename',
    origin: 'chat',
    stepNames: ['Name', 'Review'],
    progress: 'manual',
  });
  return {
    begin: frame.begin,
    end: frame.end,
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
  readonly flow: Pick<NativePromptFlow, 'text' | 'select'>;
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
const unavailable = { notice: 'Chat unavailable. Reopen it from Resume.' };
const invalid = (value: string) => (!editableChatName(value) ? refused : undefined);

export function requestChatName(
  flow: Pick<NativePromptFlow, 'text'>,
  id: string,
  draft: string,
  needsEdit = false,
) {
  return flow.text({
    message: 'Rename chat  #' + chatReference(id) + '  ·  This folder',
    chatNameField: true,
    initialValue: draft,
    needsEdit,
    escape: 'back',
    validate: invalid,
  });
}

/** No writer or database transaction is held by this editor across prompts. */
export async function editChatName(opts: EditName): Promise<NameResult> {
  const { db, id, cwd: workingDir, flow, signal } = opts;
  const store = createChatNameStore(db);
  const active = () => !signal.aborted && opts.current();
  const read = () => {
    try {
      return store.read(id, workingDir);
    } catch {
      return undefined;
    }
  };
  let before = read();
  if (!before || !active()) return unavailable;
  if (opts.expectedRevision !== undefined && before.revision !== opts.expectedRevision)
    return { notice: 'Name changed elsewhere. Choose the chat again.' };
  let draft = opts.initial || safeChatTitle(before.title) || '';
  let needsEdit = !!draft && (draft.length > 256 || fieldRefuses(draft) || !fieldFits(draft));
  if (needsEdit) draft = '';
  while (active()) {
    const answer = await requestChatName(flow, id, draft, needsEdit);
    if (typeof answer !== 'string' || !active()) return {};
    needsEdit = false;
    draft = answer;
    const name = editableChatName(answer);
    if (!name) continue;
    const same = before.title === name.value;
    if (same && before.source === 'user') return {};
    const save = same ? 'Keep this name' : 'Save name';
    const decision = await flow.select({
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
    if (decision === 'edit') continue;
    if (decision !== 'save' || !active()) return {};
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
    }
    const after = read();
    if (!after) return { notice: 'Could not verify the saved name. Reopen Resume to check.' };
    if (
      after.source === 'user' &&
      after.title === name.value &&
      after.revision === before.revision + 1
    )
      return {
        updated: after,
        notice: changed ? (same ? 'Name kept' : 'Chat renamed') : 'This name is now saved.',
      };
    if (!active()) return {};
    stale ||= after.revision !== before.revision;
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
  }
  return {};
}
