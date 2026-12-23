import type { NameResult } from '../chat/rename.js';
import {
  createChatNameStore,
  SessionNameSearchLimitError,
  type Db,
  type SessionPageRow,
  type SessionStore,
  type SessionPageCursor,
  type SessionPageOptions,
} from '@relavium/db';
import { chatReference, safeChatTitle, chatHistoryTitlePolicy } from '../chat/session-title.js';
import { createHash } from 'node:crypto';

import type { NativePromptFlow, NativePromptOption } from '../render/tui/native-prompt-channel.js';
import {
  NATIVE_PICKER_PAGE_SIZE,
  type NativePickerOptions,
  type NativePickerResult,
} from '../render/tui/native-picker.js';
import { formatAgeOfIso, type DisplayPathRoots } from '../render/notation.js';
import { clipLine } from '../render/tui/sheet-frame.js';
import { displayWidth } from '../render/tui/viewport.js';
import { flowLine } from '../render/tui/flow-text.js';
import { placeForDisplay } from '../render/tui/place-label.js';
import { framedFlow, type FramedFlow } from './framed-flow.js';

/**
 * The `/resume` popup ([ADR-0148](../../../../docs/decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) §1, §3; MVP-11
 * unit 6): `/resume` on its top edge, its origin (`from Home`, or `from chat` over the chat the Home hosts), and a rail of two steps, the
 * session ({@link runSessionPicker}) and its restore (a wait, `Restoring session…`, and the retry question of a history that could not be read).
 * One frame holds both: the Home opens it before the picker and closes it after the restore, so nothing closes between the two and the opening
 * settle runs once. There is no Done step: a resume writes nothing, and the conversation that opens is its result. The rail stays where the
 * flow puts it. Never used on the stand-alone chat's pre-chat card, which has no popup slot (`relavium chat resume`'s picker is the raw flow).
 */
export function resumePopup(flow: NativePromptFlow, origin: 'home' | 'chat'): FramedFlow {
  return framedFlow(flow, {
    title: '/resume',
    origin,
    stepNames: ['Session', 'Restore'],
    progress: 'manual',
  });
}
/** The steps of {@link resumePopup}. */
export const RESUME_STEP = { session: 0, restore: 1 } as const;
/** What the restore step says while it runs; its legend says what `Esc` does (`Esc cancels it`). */
export const RESUME_RESTORING = 'Restoring session…';
/** What the Home says when a session of another directory is picked: the one notification a resume of it leaves (the legend golden records this very string). */
export const RESUME_ANOTHER_DIRECTORY = 'This session is in another directory: open Home there';

/**
 * The columns a row's directory line may take: the picker is drawn at 80 columns or wider (a narrower terminal is refused), and the line
 * is indented two. A longer directory is cut at the FRONT, so its end (the part that tells one directory from another) stays.
 */
const PICKER_PLACE_COLUMNS = 78;

interface PageAddress {
  readonly page: number;
  readonly cursor?: SessionPageCursor;
  readonly direction?: SessionPageOptions['direction'];
}
interface SessionPosition extends PageAddress {
  readonly query: string;
  readonly queryCursor?: number;
  readonly allDirectories: boolean;
  readonly row: SessionPageRow;
  readonly index: number;
}
/** One in-memory bookmark for an interrupted restore. No transcript or page cache. */
export interface SessionPickerMemory {
  current?: SessionPosition;
  /** Set only by an affirmative verification. Direct strip and shell IDs never use a bookmark as authority. */
  confirmed?: true;
  notice?: string;
}

/** Check the stored record at the handoff, including when the old picker was waiting on a cancelled read. */
export function sameSelectedChat(
  memory: SessionPickerMemory,
  session: {
    readonly id: string;
    readonly updatedAt: string;
    readonly title?: string | undefined;
    readonly agentSlug: string;
    readonly context: { readonly workingDir: string };
  },
  db?: Db,
): boolean {
  const row = memory.current?.row;
  let name;
  try {
    name = db && createChatNameStore(db).read(session.id, session.context.workingDir);
  } catch {
    // A damaged name cannot verify the selected revision. Keep refusing
    // activation, but don't ask the person to repeat the same selection.
    memory.notice = 'Cannot verify the saved chat name. Check history.';
    return false;
  }
  return (
    memory.confirmed === true &&
    row !== undefined &&
    row.id === session.id &&
    row.workingDir === session.context.workingDir &&
    row.agentSlug === session.agentSlug &&
    row.updatedAt === session.updatedAt &&
    // Match the same projection the picker showed, including a withheld
    // name. The stored revision still fences a rename between checks.
    (db
      ? name !== undefined &&
        (row.nameRevision ?? 0) === name.revision &&
        row.title === safeChatTitle(name.title)
      : row.title === safeChatTitle(session.title))
  );
}

export interface SessionPickerDeps {
  readonly onNameChanged?: () => void;
  readonly actions?: (
    action: 'actions' | 'rename',
    row: SessionPageRow,
    signal: AbortSignal,
  ) => Promise<NameResult>;
  readonly memory?: SessionPickerMemory;
  readonly store: Pick<SessionStore, 'listSessionPage'>;
  readonly cwd: string;
  /**
   * What the "All folders" scope names each session's directory against (the project and the home, ADR-0145 §8): `~/other`,
   * `packages/app`, `. (project root)`. Absent, the directory is drawn as it is stored; both hosts pass it.
   */
  readonly paths?: DisplayPathRoots | undefined;
  readonly now: () => number;
  readonly assertAdmitting: () => void;
  /** Own every actual read, including a stale or cancelled one, until it settles. */
  readonly runRead: (operation: () => Promise<NativePickerResult>) => Promise<NativePickerResult>;
}

/** Stable, display-only references. Resolve short-prefix collisions on this page by exact identity. */
function references(values: readonly string[]): Map<string, string> {
  const result = new Map<string, string>();
  const used = new Set<string>();
  for (const value of new Set(values)) {
    const prefix = createHash('sha256').update(value).digest('hex').slice(0, 8);
    let ref = prefix;
    let suffix = 2;
    while (used.has(ref)) {
      ref = prefix + '-' + String(suffix);
      suffix++;
    }
    used.add(ref);
    result.set(value, ref);
  }
  return result;
}

/** Keep the agent, age and references visible even in a clipped, unframed card.
 * Shorten paths before scrubbing their user-controlled words (ADR-0145 §8). */
function sessionRows(
  sessions: readonly SessionPageRow[],
  deps: SessionPickerDeps,
  allDirectories: boolean,
): readonly NativePromptOption[] {
  const now = deps.now();

  const folders = references(sessions.map((s) => s.workingDir));
  return sessions.map((session) => {
    const label = safeChatTitle(session.title);
    const title = label && label + (session.clipped ? '…' : '');
    const agent = clipLine(flowLine(session.agentSlug), 14);
    const age = formatAgeOfIso(session.updatedAt, now);
    const folder = allDirectories ? ' / ' + (folders.get(session.workingDir) ?? '') : '';
    const suffix = ' · ' + age + '  #' + chatReference(session.id) + folder;
    const room = PICKER_PLACE_COLUMNS - displayWidth(suffix + ' — ' + agent);
    const named = clipLine(title || 'Untitled', room);
    return {
      value: session.id,
      label: named + ' — ' + agent + suffix,
      ...(session.workingDir === deps.cwd ? {} : { otherFolder: true }),
      ...(allDirectories
        ? { hint: placeForDisplay(session.workingDir, deps.paths, PICKER_PLACE_COLUMNS, flowLine) }
        : {}),
    };
  });
}

function sameRow(a: SessionPageRow, b: SessionPageRow | undefined): boolean {
  return (
    a.id === b?.id &&
    a.workingDir === b.workingDir &&
    a.updatedAt === b.updatedAt &&
    a.title === b.title &&
    !!a.clipped === !!b.clipped &&
    (a.nameRevision ?? 0) === (b.nameRevision ?? 0) &&
    a.agentSlug === b.agentSlug
  );
}

/** Cursor closures retain just one page of metadata. Discovery never confers workspace authority. */
export function createSessionPickerSource(deps: SessionPickerDeps): NativePickerOptions['load'] {
  let initial = deps.memory?.current;
  const initialNotice = deps.memory?.notice;
  if (deps.memory) delete deps.memory.notice;
  return (query, allDirectories, signal) => {
    const first: PageAddress = { page: 1 };
    const list = (address: PageAddress) => {
      deps.assertAdmitting();
      signal.throwIfAborted();
      const result = deps.store.listSessionPage({
        limit: NATIVE_PICKER_PAGE_SIZE,
        title: query,
        ...chatHistoryTitlePolicy,
        ...(allDirectories ? {} : { workingDir: deps.cwd }),
        ...(address.cursor === undefined ? {} : { cursor: address.cursor }),
        ...(address.direction === undefined ? {} : { direction: address.direction }),
      });
      signal.throwIfAborted();
      deps.assertAdmitting();
      return result;
    };
    const loadPage = (
      requested: PageAddress,
      target?: SessionPosition,
      restoredNotice?: string,
    ): NativePickerResult => {
      try {
        let address = requested;
        let result = list(address);
        const stale = address.cursor !== undefined && result.sessions.length === 0;
        if (stale) {
          // A keyset anchor may outlive every row beyond it.
          address = first;
          result = list(first);
        }
        const { sessions, next, previous } = result;
        const page = address.page;
        const matched =
          target !== undefined && !stale && sameRow(target.row, sessions[target.index]);
        const changed = target !== undefined && !matched;
        const resolveNotice = () => {
          if (changed && restoredNotice)
            return (
              restoredNotice +
              (sessions.length
                ? ' Results changed. Use arrows to choose again.'
                : ' No matches. Edit the filter.')
            );
          if (changed) {
            if (!sessions.length) return 'This chat is no longer listed. No matches remain.';
            if (sessions.some((row) => row.id === target.row.id))
              return 'Chat changed. Use arrows to choose again.';
            return 'This chat is no longer listed. Use arrows to choose again.';
          }
          if (stale) return 'No more chats there. Results refreshed.';
          return restoredNotice;
        };
        const notice = resolveNotice();
        const position = (index: number, row: SessionPageRow): SessionPosition => ({
          ...address,
          query,
          allDirectories,
          row,
          index,
        });
        return {
          options: sessionRows(sessions, deps, allDirectories),
          ...(changed ? { chooseAgain: true } : {}),
          ...(notice ? { notice } : {}),
          ...(target || stale
            ? { position: { page, value: target?.row.id ?? requested.cursor?.id ?? '' } }
            : {}),
          ...(matched && target.row.workingDir === deps.cwd
            ? {
                verified: {
                  id: target.row.id,
                  remember: (queryCursor) => {
                    if (deps.memory) {
                      deps.memory.current = { ...target, queryCursor };
                      deps.memory.confirmed = true;
                      delete deps.memory.notice;
                    }
                  },
                },
              }
            : {}),
          onLeave: (index, queryCursor) => {
            const row = sessions[index];
            if (deps.memory && row) {
              deps.memory.current = { ...position(index, row), queryCursor };
              delete deps.memory.confirmed;
              delete deps.memory.notice;
            }
          },
          verify: (id) => {
            const index = sessions.findIndex((row) => row.id === id);
            const row = sessions[index];
            return readPage(address, row ? position(index, row) : undefined);
          },
          ...(next === undefined
            ? {}
            : { next: () => readPage({ page: page + 1, cursor: next, direction: 'forward' }) }),
          ...(previous === undefined
            ? {}
            : {
                previous: () =>
                  readPage({
                    page: Math.max(1, page - 1),
                    cursor: previous,
                    direction: 'backward',
                  }),
              }),
        };
      } catch (cause) {
        if (cause instanceof SessionNameSearchLimitError)
          return {
            options: [],
            notice: 'Too many matching chat names. Try a more specific search.',
          };
        return { unavailable: true };
      }
    };
    function readPage(
      requested: PageAddress,
      target?: SessionPosition,
      restoredNotice?: string,
    ): Promise<NativePickerResult> {
      return deps.runRead(() =>
        Promise.resolve().then(() => loadPage(requested, target, restoredNotice)),
      );
    }
    const saved = initial;
    if (saved?.query === query && saved.allDirectories === allDirectories) {
      const { page, cursor, direction } = saved;
      // A busy first read must not turn a retry into a fresh selection.
      return readPage(cursor ? { page, cursor, direction } : first, saved, initialNotice).then(
        (result) => {
          if (!('unavailable' in result) && !signal.aborted) initial = undefined;
          return result;
        },
      );
    }
    initial = undefined;
    return readPage(first);
  };
}

function rememberName(
  memory: SessionPickerMemory,
  current: SessionPosition,
  result: NameResult,
  deps: SessionPickerDeps,
) {
  if (result.notice) memory.notice = result.notice;
  if (result.updated?.title !== undefined) {
    memory.current = {
      ...current,
      row: {
        ...current.row,
        title: result.updated.title,
        nameRevision: result.updated.revision,
        clipped: false,
      },
    };
    try {
      deps.onNameChanged?.();
    } catch {
      memory.notice = 'Name saved. Reopen Home to refresh the list.';
    }
  }
}
/**
 * The picker as a stage of a flow: it begins and ends `flow` itself, so it stands alone on the stand-alone chat's pre-chat card (the raw
 * flow) and, inside the Home's `/resume` popup, nests in the popup's own begin and end (`framedFlow`), which keeps ONE frame from the picker to
 * the restore it leads to. The picker is on the step the popup is on.
 */
export async function runSessionPicker(
  deps: SessionPickerDeps & { readonly flow: Pick<NativePromptFlow, 'begin' | 'end' | 'pick'> },
): Promise<string | undefined> {
  deps.assertAdmitting();
  const signal = deps.flow.begin();
  try {
    const memory = deps.memory ?? {};
    const resumePosition = () => {
      if (!memory.current) return {};
      return {
        initialQuery: memory.current.query,
        ...(memory.current.queryCursor === undefined
          ? {}
          : { initialQueryCursor: memory.current.queryCursor }),
        initialAllDirectories: memory.current.allDirectories,
      };
    };
    for (;;) {
      let action: 'rename' | 'actions' | undefined;
      const choice = await deps.flow.pick({
        message: 'Resume a session',
        ...(deps.actions
          ? {
              onAction: (value) => {
                action = value;
              },
            }
          : {}),
        ...resumePosition(),
        load: createSessionPickerSource({ ...deps, memory }),
      });
      if (typeof choice !== 'string' || signal.aborted) return undefined;
      deps.assertAdmitting();
      if (!action) return choice;
      const current = memory.current;
      if (!current || !memory.confirmed || current.row.id !== choice || !deps.actions)
        return undefined;
      delete memory.confirmed;
      const result = await deps.actions(action, current.row, signal);
      if (signal.aborted) return undefined;
      deps.assertAdmitting();
      rememberName(memory, current, result, deps);
    }
  } finally {
    await deps.flow.end();
  }
}
