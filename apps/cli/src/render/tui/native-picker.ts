import { chatNameQuery } from '@relavium/shared';
import { sanitizeInline } from '../sanitize.js';
import {
  applyEditorAction,
  emptyEditor,
  insertAtCursor,
  isBareEnter,
  reduceEditorMotion,
  type EditorState,
  type ChatKey,
} from './chat-input.js';
import { exitKey, legend, legendItems } from './legend.js';
import type { NativePromptEscape, NativePromptOption } from './native-prompt-channel.js';

export const NATIVE_PICKER_PAGE_SIZE = 6;
export const NATIVE_PICKER_QUERY_LIMIT = 256;
/** What the card says when the page could not be read: the cause is never shown, and `Enter` reads it again. */
export const PICKER_READ_FAILED = legend(
  [{ text: 'Session history could not be read' }, { keys: 'Enter', verb: 'retry' }],
  exitKey.close(),
);
export interface NativePickerPage {
  /** Session rows are re-read before activation. A retry always paints the result first. */
  readonly chooseAgain?: boolean;
  readonly onLeave?: (index: number, queryCursor: number) => void;
  readonly verify?: (id: string) => Promise<NativePickerResult>;
  readonly verified?: { readonly id: string; readonly remember: (queryCursor: number) => void };
  readonly notice?: string;
  /** A restored page supplies its current position after the list is re-read. */
  readonly position?: { readonly page: number; readonly value: string };
  readonly options: readonly NativePromptOption[];
  readonly next?: () => Promise<NativePickerResult>;
  readonly previous?: () => Promise<NativePickerResult>;
}
export type NativePickerResult = NativePickerPage | { readonly unavailable: true };
export interface NativePickerOptions {
  readonly message: string;
  readonly purpose?: 'choose';
  readonly onAction?: (action: 'actions' | 'rename') => void;
  readonly initialQuery?: string;
  readonly initialQueryCursor?: number;
  readonly initialAllDirectories?: boolean;
  readonly escape?: NativePromptEscape;
  readonly load: (
    query: string,
    allDirectories: boolean,
    signal: AbortSignal,
  ) => Promise<NativePickerResult>;
}
export interface NativePickerSnapshot {
  readonly display: string;
  readonly notice?: string;
  readonly cursor: number;
  readonly allDirectories: boolean;
  readonly page: number;
  readonly loading: boolean;
  readonly hasNext: boolean;
  readonly hasPrevious: boolean;
  readonly retryable: boolean;
  readonly options: readonly NativePromptOption[];
  /** -1 while a changed result requires deliberate selection. */
  readonly selected: number;
  readonly error: string;
}
export interface NativePickerController {
  readonly start: () => void;
  readonly input: (input: string, key: ChatKey) => void;
  readonly paste: (text: string) => void;
  readonly dispose: () => void;
  /** Cancellation never retires an actual outstanding read. */
  readonly whenSettled: () => Promise<void>;
}

/** One current page, no growing page cache; late reads cannot replace a newer filter/scope. */
export function createNativePicker(
  options: NativePickerOptions & {
    readonly signal: AbortSignal;
    readonly onChange: (snapshot: NativePickerSnapshot) => void;
    readonly onChoose: (value: string) => void;
    readonly onFailure: (cause: unknown) => void;
  },
): NativePickerController {
  let editor: EditorState = emptyEditor();
  let view: AbortController | undefined;
  let allDirectories = options.initialAllDirectories ?? false,
    page = 1,
    loading = false,
    selected = 0,
    error = '',
    invalid = false,
    sealed = false,
    generation = 0;
  let current: NativePickerPage | undefined;
  let retry: (() => void) | undefined;
  const jobs = new Set<Promise<void>>();
  const active = (): boolean => !sealed && !options.signal.aborted;
  const publish = (): void => {
    if (!active()) return;
    const notice = [
      current?.notice ??
        (options.onAction && current?.options[selected] && !current.options[selected]?.otherFolder
          ? legendItems(
              [
                { keys: 'Ctrl+X', verb: 'Actions' },
                { keys: 'Ctrl+R', verb: 'Rename' },
              ],
              true,
            ).text
          : undefined),
      !chooseAgain && current?.options[selected]?.otherFolder
        ? 'Open Home in that folder to resume this chat.'
        : undefined,
    ]
      .filter(Boolean)
      .join(' ');
    options.onChange({
      ...(notice ? { notice } : {}),
      display: sanitizeInline(editor.text),
      cursor: sanitizeInline(editor.text.slice(0, editor.cursor)).length,
      allDirectories,
      page,
      loading,
      hasNext: current?.next !== undefined,
      hasPrevious: current?.previous !== undefined,
      retryable: error !== '' && !invalid,
      options: current?.options ?? [],
      selected: chooseAgain ? -1 : selected,
      error,
    });
  };
  let chooseAgain = false;
  const load = (
    read: () => Promise<NativePickerResult>,
    landAtEnd = false,
    verifyId?: string,
    action?: 'actions' | 'rename',
  ): void => {
    if (!active() || invalid) return;
    const identity = ++generation;
    retry = () => load(read, landAtEnd);
    current = undefined;
    loading = true;
    selected = 0;
    error = '';
    publish();
    const unavailable = (): void => {
      if (!active() || identity !== generation) return;
      current = undefined;
      loading = false;
      error = options.purpose === 'choose' ? 'Options could not be loaded' : PICKER_READ_FAILED;
      publish();
    };
    const source = Promise.resolve().then(() =>
      active() && identity === generation ? read() : ({ unavailable: true } as const),
    );
    const observed = source.then((result) => {
      if (!active() || identity !== generation) return;
      if (
        'unavailable' in result ||
        result.options.length > NATIVE_PICKER_PAGE_SIZE ||
        new Set(result.options.map((option) => option.value)).size !== result.options.length
      ) {
        unavailable();
        return;
      }
      retry = undefined;
      if (
        verifyId !== undefined &&
        result.verified?.id === verifyId &&
        result.options.some((option) => option.value === verifyId && !option.otherFolder)
      ) {
        result.verified.remember(editor.cursor);
        if (action) options.onAction?.(action);
        options.onChoose(verifyId);
        return;
      }
      chooseAgain = result.chooseAgain === true;
      current = {
        ...result,
        options: result.options.map((option) => ({
          value: option.value,
          label: sanitizeInline(option.label),
          ...(option.otherFolder ? { otherFolder: true } : {}),
          ...(option.hint === undefined ? {} : { hint: sanitizeInline(option.hint) }),
        })),
      };
      if (result.position !== undefined) {
        page = result.position.page;
        selected = current.options.findIndex(({ value }) => value === result.position?.value);
        if (selected < 0) chooseAgain = true;
      }
      if (landAtEnd && result.position === undefined)
        selected = Math.max(0, current.options.length - 1);
      loading = false;
      publish();
    }, unavailable);
    // Publication/observer failures are unexpected and remain visible to the owning flow.
    const owned = observed.then(
      () => undefined,
      (cause: unknown) => {
        sealed = true;
        options.onFailure(cause);
      },
    );
    jobs.add(owned);
    void owned.then(
      () => jobs.delete(owned),
      () => jobs.delete(owned),
    );
  };
  const reload = (): void => {
    page = 1;
    const query = editor.text,
      wide = allDirectories;
    view?.abort();
    if (options.purpose !== 'choose') view = new AbortController();
    const signal = view ? AbortSignal.any([options.signal, view.signal]) : options.signal;
    load(() => options.load(query, wide, signal));
  };
  const edit = (next: EditorState, clearRejected = false): void => {
    if (!active()) return;
    if (next.text.length > NATIVE_PICKER_QUERY_LIMIT || chatNameQuery(next.text) === undefined) {
      view?.abort();
      invalid = true;
      error = legend(
        [{ text: 'Filter must be one line of at most 256 characters' }, { text: 'Edit it' }],
        exitKey.close(),
      );
      generation++;
      current = undefined;
      loading = false;
      publish();
      return;
    }
    const changed = next.text !== editor.text;
    const acknowledged = invalid && clearRejected;
    editor = next;
    if (changed || acknowledged) {
      invalid = false;
      reload();
    } else publish();
  };
  return {
    start: () => {
      if (options.initialQuery) {
        const next = insertAtCursor(editor, options.initialQuery);
        const cursor = options.initialQueryCursor ?? next.cursor;
        edit(
          Number.isInteger(cursor) &&
            cursor >= 0 &&
            cursor <= next.cursor &&
            !/\p{Cs}$/u.test(next.text.slice(0, cursor))
            ? { ...next, cursor }
            : next,
        );
      } else reload();
    },
    input: (input, key) => {
      if (!active()) return;
      let action: 'actions' | 'rename' | undefined;
      if (options.purpose !== 'choose') {
        // Ctrl+X belongs to list actions. An ordinary x still edits the filter.
        if (key.ctrl && /^[xr]$/iu.test(input)) {
          if (!options.onAction || key.shift || key.meta || key.super || key.hyper || key.return)
            return;
          action = input.toLowerCase() === 'x' ? 'actions' : 'rename';
        }
        if (key.eventType === 'release' || key.eventType === 'repeat') return;
        if (key.return && !isBareEnter(input, key)) return;
        if (
          (key.tab || key.upArrow || key.downArrow || key.pageDown || key.pageUp) &&
          (key.shift || key.ctrl || key.meta || key.hyper || key.super)
        )
          return;
      }
      if (key.tab && !invalid && options.purpose !== 'choose') {
        allDirectories = !allDirectories;
        reload();
        return;
      }
      if (key.return || action) {
        if (invalid || loading) return;
        if (error !== '') {
          if (!action) retry?.();
          return;
        }
        if (chooseAgain) return;
        const choice = current?.options[selected];
        if (choice === undefined || choice.otherFolder) return;
        const verify = current?.verify;
        if (verify) load(() => verify(choice.value), false, choice.value, action);
        else if (!action) options.onChoose(choice.value);
        return;
      }
      if (key.pageDown || key.pageUp) {
        if (loading || invalid) return;
        const read = key.pageUp ? current?.previous : current?.next;
        if (read !== undefined) {
          page = Math.max(1, page + (key.pageUp ? -1 : 1));
          load(read);
        }
        return;
      }
      if (key.upArrow || key.downArrow) {
        const count = current?.options.length ?? 0;
        if (loading || count === 0) return;
        const dismissed = !!current?.notice;
        if (current && dismissed) {
          const { notice, ...pageWithoutNotice } = current;
          void notice;
          current = pageWithoutNotice;
        }
        if (chooseAgain) {
          chooseAgain = false;
          selected = key.upArrow ? count - 1 : 0;
          publish();
          return;
        }
        const direction = key.upArrow ? -1 : 1;
        const index = selected + direction;
        if (index < 0 || index >= count) {
          const read = key.upArrow ? current?.previous : current?.next;
          if (read !== undefined) {
            page = Math.max(1, page + direction);
            load(read, key.upArrow);
          } else if (dismissed) publish();
          return;
        } else selected = index;
        publish();
        return;
      }
      const motion = reduceEditorMotion(input, key);
      if (motion !== undefined)
        edit(
          applyEditorAction(editor, motion),
          motion.kind === 'backspace' || motion.kind === 'kill',
        );
    },
    paste: (text) => edit(insertAtCursor(editor, text)),
    dispose: () => {
      current?.onLeave?.(selected, editor.cursor);
      sealed = true;
      generation++;
      view?.abort();
      editor = emptyEditor();
      current = undefined;
      retry = undefined;
    },
    whenSettled: async () => {
      await Promise.allSettled([...jobs]);
    },
  };
}
