import { emitKeypressEvents, type Key } from 'node:readline';

import { CliError } from '../process/errors.js';
import type { CliIo } from '../process/io.js';
import { glyph } from '../render/tui/glyphs.js';
import { exitKey, legend } from '../render/tui/legend.js';

export const MAX_TERMINAL_SECRET_BYTES = 65_536;
const EDITING_ALLOWANCE_BYTES = 8_192;
export const TERMINAL_SECRET_CANCELLED = Symbol();
const LEAVE = exitKey.close('Esc', 'cancel');
const ENTRY_LEGEND = legend([{ keys: 'Enter', verb: 'save' }], LEAVE);
const OVERSIZE_LEGEND = legend([{ keys: 'Enter', verb: 'dismiss' }], LEAVE);

/** Use the installed keypress decoder and retain only bounded input. The status line is constant-size. */
export function readTerminalSecret(
  input: NodeJS.ReadStream,
  io: CliIo,
  label: string,
  signal: AbortSignal,
): Promise<string | typeof TERMINAL_SECRET_CANCELLED | undefined> {
  if (signal.aborted) return Promise.resolve(TERMINAL_SECRET_CANCELLED);
  const wasRaw = input.isRaw;
  const wasFlowing = input.readableFlowing === true;
  const characters: { readonly text: string; readonly bytes: number }[] = [];
  let received = 0;
  let payload = 0;
  let overflowed = false;

  return new Promise((resolve, reject) => {
    let finished = false;
    function finish(
      result: string | typeof TERMINAL_SECRET_CANCELLED | undefined,
      failure?: Error,
    ): void {
      if (finished) return;
      finished = true;
      signal.removeEventListener('abort', cancel);
      input.removeListener('keypress', keypress);
      input.removeListener('data', countChunk);
      input.removeListener('end', stopped);
      input.removeListener('close', stopped);
      input.removeListener('error', stopped);
      characters.length = 0;
      try {
        input.pause();
        if (input.isRaw !== wasRaw) input.setRawMode(wasRaw);
        if (wasFlowing) input.resume();
        if (failure === undefined) resolve(result);
        else reject(failure);
      } catch (cause) {
        reject(new CliError('cli_internal', '', { cause }));
      }
    }

    function cancel(): void {
      finish(TERMINAL_SECRET_CANCELLED);
    }
    function stopped(): void {
      finish(undefined);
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

    function countChunk(chunk: unknown): void {
      if (overflowed) {
        const byte =
          Buffer.isBuffer(chunk) && chunk.length === 1
            ? chunk[0]
            : typeof chunk === 'string' && chunk.length === 1
              ? chunk.charCodeAt(0)
              : undefined;
        if (byte === 3 || byte === 27) cancel();
        else if (byte === 10 || byte === 13) stopped();
        return;
      }
      if (Buffer.isBuffer(chunk)) received += chunk.byteLength;
      else if (typeof chunk === 'string') received += Buffer.byteLength(chunk, 'utf8');
      else {
        stopped();
        return;
      }
      if (received > MAX_TERMINAL_SECRET_BYTES + EDITING_ALLOWANCE_BYTES) refuseOversize();
    }

    function keypress(text: string | undefined, key: Key | undefined): void {
      if (finished || key === undefined) return;
      if (key.name === 'escape' || (key.ctrl && key.name === 'c')) {
        cancel();
        return;
      }
      if (key.name === 'return' || key.name === 'enter') {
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
      if (key.ctrl || key.meta || !text || /\p{Cc}/u.test(text)) return;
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
      emitKeypressEvents(input);
      input.prependListener('data', countChunk);
      input.on('keypress', keypress);
      input.once('end', stopped);
      input.once('close', stopped);
      input.once('error', stopped);
      signal.addEventListener('abort', cancel, { once: true });
      if (signal.aborted) {
        cancel();
        return;
      }
      void io
        .writeOutAcknowledged(
          `API key for ${label}\n   ${glyph('bullet').repeat(6)}  Input hidden\n   ${ENTRY_LEGEND}\n`,
        )
        .then(
          () => {
            if (finished) return;
            try {
              input.resume();
            } catch (cause) {
              finish(undefined, new CliError('cli_internal', '', { cause }));
            }
          },
          (cause: unknown) => finish(undefined, new CliError('output_unavailable', '', { cause })),
        );
    } catch (cause) {
      finish(undefined, new CliError('cli_internal', '', { cause }));
    }
  });
}
