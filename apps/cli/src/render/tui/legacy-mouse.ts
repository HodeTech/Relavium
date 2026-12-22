import { captureCommandObservation } from '../../diagnostics/source.js';
import { StringDecoder } from 'node:string_decoder';

/**
 * Ink breaks X10 into an ordinary "[M" key followed by text (which may
 * include typing after the coordinates). At that point the ESC is gone.
 * Decode before that split, on this mount's reads only. Leave SGR, plain
 * bracket text and bracketed paste for Ink.
 */
const ESC = '\x1b';
const LEGACY = ESC + '[M';
const PASTE = ESC + '[200~';
const END = ESC + '[201~';
const INK_ESCAPE_FLUSH_MS = 20;

function packetEnd(text: string, index: number, previouslyDecoded: boolean) {
  // The button is offset by 32 and both coordinates start at one.
  let end = index + LEGACY.length;

  for (const minimum of [32, 33, 33]) {
    if ((text.codePointAt(end) ?? minimum) < minimum) {
      return undefined;
    }
    // A prior UTF-8 reader turns an isolated high coordinate byte
    // into U+FFFD. Its three re-encoded bytes occupy one slot.
    // Never apply this heuristic to raw input or bracketed paste.
    end += previouslyDecoded && text.startsWith('\xef\xbf\xbd', end) ? 3 : 1;
  }
  return end;
}

export function legacyMouseFilter() {
  let partial = '';
  let pasting = false;
  let forwarded = '';
  let expiry: ReturnType<typeof setTimeout> | undefined;

  const currentDelimiter = () => (pasting ? END : PASTE);
  function continuesDelimiter(chunk: string) {
    if (forwarded) {
      const suffix = (pasting ? END : PASTE).slice(forwarded.length);
      if (chunk.startsWith(suffix)) pasting = !pasting;
      else if (suffix.startsWith(chunk)) {
        forwarded += chunk;
        return true;
      }
      forwarded = '';
    }
    return false;
  }
  function push(chunk: string, previouslyDecoded = false): string {
    // Remember a flushed prefix only for matching, never return it twice.
    if (continuesDelimiter(chunk)) return chunk;
    const text = partial + chunk;
    partial = '';
    let result = '';
    let start = 0;
    let index = text.indexOf(ESC);
    while (index >= 0) {
      const delimiter = currentDelimiter();
      const remaining = text.length - index;
      if (text.startsWith(delimiter, index)) {
        pasting = !pasting;
        index += delimiter.length;
      } else if (!pasting && text.startsWith(LEGACY, index)) {
        const end = packetEnd(text, index, previouslyDecoded);
        if (end === undefined) {
          index += LEGACY.length;
        } else if (end > text.length) {
          partial = text.slice(index);
          break;
        } else {
          result += text.slice(start, index);
          start = end;
          index = end;
        }
      } else if (remaining < delimiter.length && delimiter.startsWith(text.slice(index))) {
        partial = text.slice(index);
        break;
      } else index++;
      index = text.indexOf(ESC, index);
    }
    return result + text.slice(start, text.length - partial.length);
  }
  return {
    push,
    flushDelay: () => {
      if (!partial) return undefined;
      if (partial === ESC) return INK_ESCAPE_FLUSH_MS;
      // X10 has a definite three-byte prefix. Allow its coordinates to arrive
      // over a slow terminal link, but retire an abandoned report before it
      // can consume a later, unrelated keystroke.
      return partial.startsWith(LEGACY) ? 1_000 : 200;
    },
    flush: () => {
      const key = partial;
      if (pasting || PASTE.startsWith(key)) forwarded = key;
      partial = '';
      return key.startsWith(LEGACY) ? '' : key;
    },
    // Mirror Ink's handleReadable: each read restarts its escape timer.
    // It retains a five-byte start and an open paste without a deadline.
    endRead: () => {
      clearTimeout(expiry);
      if (forwarded && !pasting && forwarded.length < PASTE.length - 1) {
        expiry = setTimeout(() => {
          forwarded = '';
        }, INK_ESCAPE_FLUSH_MS);
      }
    },
    reset: () => {
      clearTimeout(expiry);
      partial = '';
      forwarded = '';
      pasting = false;
    },
  };
}

/** Ink installs exactly one readable callback at a time. Keep its identity
 * on the native stream so suspension and the final owner can detach it. */
export function withoutLegacyMouse(input: NodeJS.ReadStream): NodeJS.ReadStream {
  const resume = captureCommandObservation();
  const readers = new WeakMap<object, () => unknown>();
  const filter = legacyMouseFilter();
  // X10's offset coordinates are individual bytes. Decoding first can
  // combine them into one character and consume the next key as a coordinate.
  // Keep the native stream byte-oriented. This reader alone owns UTF-8 state.
  let decoder = new StringDecoder('utf8');
  let wake: unknown;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let ready = '';
  const detach = () => {
    clearTimeout(timeout);
    filter.reset();
    decoder = new StringDecoder('utf8');
    ready = '';
    wake = undefined;
  };
  function flush() {
    if (typeof wake !== 'function' || !input.isRaw || !input.listeners('readable').includes(wake))
      return;
    // Preserve raw legacy keys. Converting Escape to CSI-u would invent a
    // fresh press and bypass the held-key guards on queues and notices.
    ready = decoder.end(Buffer.from(filter.flush(), 'latin1'));
    if (ready) Reflect.apply(wake, input, []);
  }
  function read(): unknown {
    if (ready) {
      const value = ready;
      ready = '';
      return value;
    }
    for (;;) {
      const next: unknown = input.read();
      if (!Buffer.isBuffer(next) && typeof next !== 'string') return next;
      if (!next.length) return next;
      clearTimeout(timeout);
      // Latin-1 is a reversible one-code-unit-per-byte view for the scanner.
      // An earlier owner may have selected UTF-8. Recover the encoded length
      // of valid text without changing the shared stream's decoder.
      const bytes = typeof next === 'string' ? Buffer.from(next, 'utf8') : next;
      const text = decoder.write(
        Buffer.from(filter.push(bytes.toString('latin1'), typeof next === 'string'), 'latin1'),
      );
      const delay = filter.flushDelay();
      if (delay !== undefined) timeout = setTimeout(flush, delay);
      if (text) return text;
    }
  }
  return new Proxy(input, {
    get(target, property, receiver: unknown): unknown {
      // Ink asks for UTF-8 on every raw-mode transition. Provide it in read()
      // without changing the shared stream on mount, suspension or teardown.
      if (property === 'setEncoding') return () => receiver;
      if (property === 'read') return read;
      const value: unknown = Reflect.get(target, property, target);
      if (typeof value !== 'function') return value;
      if (
        property === 'addListener' ||
        property === 'removeListener' ||
        property === 'setRawMode'
      ) {
        return (...args: unknown[]) => {
          const listener = args[1];
          if (args[0] === 'readable' && typeof listener === 'function') {
            if (property === 'addListener') {
              const readInk = () => {
                Reflect.apply(listener, input, []);
              };
              const invoke = () => {
                if (resume) resume(readInk);
                else readInk();
                filter.endRead();
              };
              readers.set(listener, invoke);
              args[1] = invoke;
            } else if (property === 'removeListener') {
              args[1] = readers.get(listener) ?? listener;
              readers.delete(listener);
            }
          }
          if (property === 'addListener' && args[0] === 'readable') wake = args[1];
          if (
            (property === 'removeListener' && args[0] === 'readable' && args[1] === wake) ||
            (property === 'setRawMode' && args[0] === false)
          )
            detach();
          const result: unknown = Reflect.apply(value, target, args);
          return result;
        };
      }
      return value.bind(target);
    },
  });
}
