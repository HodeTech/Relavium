import { fstatSync } from 'node:fs';
import { emitKeypressEvents, type Key } from 'node:readline';

import { CliError } from '../process/errors.js';
import type { CliIo } from '../process/io.js';
import { glyph } from '../render/tui/glyphs.js';
import { DISABLE_BRACKETED_PASTE } from '../render/tui/home-input.js';
import { exitKey, legend } from '../render/tui/legend.js';

export const MAX_TERMINAL_SECRET_BYTES = 65_536;
const EDITING_ALLOWANCE_BYTES = 8_192;
const ENABLE_BRACKETED_PASTE = '\x1b[?2004h';
const QUERY_BRACKETED_PASTE = '\x1b[?2004$p';
const MODE_REPORT_PREFIX = '\x1b[?2004;';
const MODE_REPORT_SUFFIX = '$y';
const TERMINAL_REPLY_MS = 500;
const PASTE_OPEN = '\x1b[200~';
const PASTE_CLOSE = '\x1b[201~';
export const TERMINAL_SECRET_CANCELLED = Symbol();
export const TERMINAL_SECRET_UNSUPPORTED = Symbol();

type TerminalSecretResult =
  | string
  | typeof TERMINAL_SECRET_CANCELLED
  | typeof TERMINAL_SECRET_UNSUPPORTED
  | undefined;

export function isSameSecretTerminal(
  input: NodeJS.ReadStream,
  output: NodeJS.WriteStream,
): boolean {
  if (
    !('fd' in input) ||
    typeof input.fd !== 'number' ||
    !Number.isInteger(input.fd) ||
    !('fd' in output) ||
    typeof output.fd !== 'number' ||
    !Number.isInteger(output.fd)
  )
    return false;
  try {
    const a = fstatSync(input.fd, { bigint: true });
    const b = fstatSync(output.fd, { bigint: true });
    return (
      a.isCharacterDevice() &&
      b.isCharacterDevice() &&
      a.rdev !== 0n &&
      a.rdev === b.rdev &&
      a.dev === b.dev &&
      a.ino === b.ino
    );
  } catch {
    return false;
  }
}
const LEAVE = exitKey.close('Ctrl+C', 'cancel');
const ENTRY_LEGEND = legend([{ keys: 'Enter', verb: 'save' }], LEAVE);
const OVERSIZE_LEGEND = legend([{ keys: 'Enter', verb: 'dismiss' }], LEAVE);

/** Use the installed keypress decoder and retain only bounded input. The status line is constant-size. */
export function readTerminalSecret(
  input: NodeJS.ReadStream,
  io: CliIo,
  label: string,
  signal: AbortSignal,
): Promise<TerminalSecretResult> {
  if (signal.aborted) return Promise.resolve(TERMINAL_SECRET_CANCELLED);
  const wasRaw = input.isRaw;
  const wasFlowing = input.readableFlowing === true;
  const characters: { readonly text: string; readonly bytes: number }[] = [];
  let received = 0;
  let payload = 0;
  let overflowed = false;
  let modeState: 'check' | 'verify' | 'known' = 'check';
  let modeReply = '';
  let modeTimer: ReturnType<typeof setTimeout> | undefined;
  let inputReady = false;
  let discardUntilBoundary = false;
  let discardChunk = false;
  let requestedPasteMode = false;
  let pasting = false;
  let invalidPaste = false;
  let rawPaste = false;
  let pasteClosedInChunk = false;
  let rawMarkerTail = '';
  let deferredFinish:
    | {
        readonly result: TerminalSecretResult;
        readonly failure?: Error;
      }
    | undefined;
  let inputEnded = false;

  return new Promise((resolve, reject) => {
    let finished = false;
    function finish(result: TerminalSecretResult, failure?: Error): void {
      if (finished) return;
      if (pasteInFlight() && !inputEnded) {
        if (typeof result === 'string') return;
        // Never restore echo into an unfinished clipboard transfer on an
        // orderly stop. The invocation still owns its hard exit deadline.
        deferredFinish ??= { result, ...(failure === undefined ? {} : { failure }) };
        characters.length = 0;
        return;
      }
      finished = true;
      if (modeTimer !== undefined) clearTimeout(modeTimer);
      signal.removeEventListener('abort', cancel);
      input.removeListener('keypress', keypress);
      input.removeListener('data', countChunk);
      input.removeListener('end', ended);
      input.removeListener('close', ended);
      input.removeListener('error', stopped);
      characters.length = 0;
      const restore = async (): Promise<void> => {
        try {
          input.pause();
          if (requestedPasteMode) await io.writeOutAcknowledged(DISABLE_BRACKETED_PASTE);
        } finally {
          if (input.isRaw !== wasRaw) input.setRawMode(wasRaw);
          if (wasFlowing) input.resume();
        }
      };
      void restore().then(
        () => {
          if (failure === undefined) resolve(result);
          else reject(failure);
        },
        (cause: unknown) => reject(new CliError('cli_internal', '', { cause })),
      );
    }

    function cancel(): void {
      finish(TERMINAL_SECRET_CANCELLED);
    }
    function stopped(): void {
      finish(undefined);
    }
    function ended(): void {
      inputEnded = true;
      if (deferredFinish !== undefined) finish(deferredFinish.result, deferredFinish.failure);
      else stopped();
    }

    function refuseOversize(): void {
      if (finished || overflowed) return;
      overflowed = true;
      characters.length = 0;
      input.removeListener('keypress', keypress);
      // Keep the terminal in raw mode until the operator dismisses this.
      // A paste still in flight must not become echoed input on our exit.
      void io
        .writeOutAcknowledged(`API key is too long.\n${OVERSIZE_LEGEND}\n`)
        .catch((cause: unknown) =>
          finish(undefined, new CliError('output_unavailable', '', { cause })),
        );
    }

    function outputFailed(cause: unknown): void {
      finish(undefined, new CliError('output_unavailable', '', { cause }));
    }

    function queryMode(prefix = ''): void {
      modeReply = '';
      if (modeTimer !== undefined) clearTimeout(modeTimer);
      modeTimer = setTimeout(() => finish(TERMINAL_SECRET_UNSUPPORTED), TERMINAL_REPLY_MS);
      void io.writeOutAcknowledged(prefix + QUERY_BRACKETED_PASTE).then(() => {
        if (finished) return;
        try {
          input.resume();
        } catch (cause) {
          finish(undefined, new CliError('cli_internal', '', { cause }));
        }
      }, outputFailed);
    }

    function consumeModeReply(text: string): void {
      if (
        modeReply.length + text.length >
        MODE_REPORT_PREFIX.length + MODE_REPORT_SUFFIX.length + 1
      ) {
        finish(TERMINAL_SECRET_UNSUPPORTED);
        return;
      }
      modeReply += text;
      if (!modeReply.endsWith(MODE_REPORT_SUFFIX)) return;
      if (
        !modeReply.startsWith(MODE_REPORT_PREFIX) ||
        modeReply.length !== MODE_REPORT_PREFIX.length + MODE_REPORT_SUFFIX.length + 1
      ) {
        finish(TERMINAL_SECRET_UNSUPPORTED);
        return;
      }
      const reported = modeReply[MODE_REPORT_PREFIX.length];
      if (modeState === 'check' && reported === '2') {
        modeState = 'verify';
        requestedPasteMode = true;
        queryMode(ENABLE_BRACKETED_PASTE);
        return;
      }
      if (reported !== '1' && reported !== '3') {
        finish(TERMINAL_SECRET_UNSUPPORTED);
        return;
      }
      if (modeTimer !== undefined) clearTimeout(modeTimer);
      modeState = 'known';
      // The current data chunk still belongs to terminal negotiation. No
      // characters from it may enter the prompt's key buffer.
      setImmediate(() => {
        if (finished) return;
        void io
          .writeOutAcknowledged(
            `API key for ${label}\n   ${glyph('bullet').repeat(6)}  Input hidden\n   ${ENTRY_LEGEND}\n`,
          )
          .then(() => {
            inputReady = !finished;
          }, outputFailed);
      });
    }

    function pasteInFlight(): boolean {
      if (rawPaste) return true;
      for (let length = 1; length < PASTE_OPEN.length; length += 1) {
        if (rawMarkerTail.endsWith(PASTE_OPEN.slice(0, length))) return true;
      }
      return false;
    }

    function countChunk(chunk: unknown): void {
      if (!Buffer.isBuffer(chunk) && typeof chunk !== 'string') {
        stopped();
        return;
      }
      const text = Buffer.isBuffer(chunk) ? chunk.toString('latin1') : chunk;
      if (modeState !== 'known') {
        consumeModeReply(text);
        return;
      }
      received += Buffer.isBuffer(chunk) ? chunk.byteLength : Buffer.byteLength(chunk, 'utf8');
      const probe = rawMarkerTail + text;
      rawMarkerTail = probe.slice(-5);
      pasteClosedInChunk = false;
      for (
        let marker = probe.indexOf('\x1b[20');
        marker !== -1;
        marker = probe.indexOf('\x1b[20', marker + 1)
      ) {
        if (probe.startsWith(PASTE_OPEN, marker)) rawPaste = true;
        if (probe.startsWith(PASTE_CLOSE, marker)) {
          rawPaste = false;
          pasteClosedInChunk = true;
        }
      }
      const framing = pasteInFlight();
      if (!inputReady && framing) discardUntilBoundary = true;
      discardChunk = discardUntilBoundary;
      if (!framing) discardUntilBoundary = false;

      if (deferredFinish !== undefined) {
        if (!pasteInFlight()) finish(deferredFinish.result, deferredFinish.failure);
        return;
      }
      if (overflowed) {
        if (pasteInFlight() || text.length !== 1) return;
        const byte = text.charCodeAt(0);
        if (byte === 3) cancel();
        else if (byte === 10 || byte === 13) stopped();
        return;
      }
      if (received > MAX_TERMINAL_SECRET_BYTES + EDITING_ALLOWANCE_BYTES) refuseOversize();
    }

    function keypress(text: string | undefined, key: Key | undefined): void {
      if (
        !inputReady ||
        discardChunk ||
        finished ||
        key === undefined ||
        overflowed ||
        deferredFinish !== undefined
      )
        return;
      if (key.name === 'paste-start') {
        invalidPaste = pasting;
        pasting = true;
        return;
      }
      if (key.name === 'paste-end' && pasting) {
        pasting = false;
        if (invalidPaste) {
          characters.length = 0;
          payload = 0;
          void io
            .writeOutAcknowledged('Paste a single-line API key.\n')
            .catch((cause: unknown) =>
              finish(undefined, new CliError('output_unavailable', '', { cause })),
            );
        }
        return;
      }
      const plainText =
        text !== undefined && text !== '' && !key.ctrl && !key.meta && !/\p{Cc}/u.test(text);
      if (pasting) {
        if (!plainText) invalidPaste = true;
        if (invalidPaste) return;
      }
      if (key.ctrl && key.name === 'c') {
        cancel();
        return;
      }
      if (key.name === 'return' || key.name === 'enter') {
        if (pasteClosedInChunk || pasteInFlight()) return;
        finish(characters.map(({ text: value }) => value).join(''));
        return;
      }
      if (key.name === 'backspace' || key.name === 'delete') {
        payload -= characters.pop()?.bytes ?? 0;
        return;
      }
      if (key.ctrl && key.name === 'u') {
        characters.length = 0;
        payload = 0;
        return;
      }
      if (!plainText || text === undefined) return;
      const bytes = Buffer.byteLength(text, 'utf8');
      if (payload + bytes > MAX_TERMINAL_SECRET_BYTES) {
        refuseOversize();
        return;
      }
      characters.push({ text, bytes });
      payload += bytes;
    }

    try {
      // The bound observes bytes before the Node escape/key parser. Putting
      // it after keypress would leave uncompleted escape sequences unbounded.
      input.pause();
      input.setRawMode(true);
      if (input.isRaw !== true) throw new CliError('cli_internal', '');
      emitKeypressEvents(input);
      input.prependListener('data', countChunk);
      input.on('keypress', keypress);
      input.once('end', ended);
      input.once('close', ended);
      input.once('error', stopped);
      signal.addEventListener('abort', cancel, { once: true });
      if (signal.aborted) {
        cancel();
        return;
      }
      queryMode();
    } catch (cause) {
      finish(undefined, new CliError('cli_internal', '', { cause }));
    }
  });
}
