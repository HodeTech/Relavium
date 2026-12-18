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

export function legacyMouseFilter() {
  let partial = '';
  let pasting = false;

  function push(chunk: string): string {
    const text = partial + chunk;
    partial = '';
    let result = '';
    let start = 0;
    let index = text.indexOf(ESC);
    while (index >= 0) {
      const delimiter = pasting ? END : PASTE;
      const remaining = text.length - index;
      if (text.startsWith(delimiter, index)) {
        pasting = !pasting;
        index += delimiter.length;
      } else if (!pasting && text.startsWith(LEGACY, index)) {
        // The button is offset by 32 and both coordinates start at one.
        const end = index + 6;
        if (
          text.charCodeAt(index + 3) < 32 ||
          text.charCodeAt(index + 4) < 33 ||
          text.charCodeAt(index + 5) < 33
        ) {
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
    // A paste marker, like Ink's own paste state, can be split arbitrarily.
    flushDelay: () =>
      pasting || !partial
        ? undefined
        : partial === ESC
          ? 20
          : partial === ESC + '[' || partial.startsWith(LEGACY)
            ? 200
            : undefined,
    flush: () => {
      const key = partial;
      partial = '';
      return key;
    },
    reset: () => {
      partial = '';
      pasting = false;
    },
  };
}

/** Ink installs exactly one readable callback at a time. Keep its identity
 * on the native stream so suspension and the final owner can detach it. */
export function withoutLegacyMouse(input: NodeJS.ReadStream): NodeJS.ReadStream {
  const filter = legacyMouseFilter();
  let wake: unknown;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let ready = '';
  const detach = () => {
    clearTimeout(timeout);
    filter.reset();
    ready = '';
    wake = undefined;
  };
  function flush() {
    if (typeof wake !== 'function' || !input.isRaw || !input.listeners('readable').includes(wake))
      return;
    // Preserve raw legacy keys. Converting Escape to CSI-u would invent a
    // fresh press and bypass the held-key guards on queues and notices.
    ready = filter.flush();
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
      if (typeof next !== 'string' || !next) return next;
      clearTimeout(timeout);
      const text = filter.push(next);
      const delay = filter.flushDelay();
      if (delay !== undefined) timeout = setTimeout(flush, delay);
      if (text) return text;
    }
  }
  return new Proxy(input, {
    get(target, property): unknown {
      if (property === 'read') return read;
      const value: unknown = Reflect.get(target, property, target);
      if (typeof value !== 'function') return value;
      if (
        property === 'addListener' ||
        property === 'removeListener' ||
        property === 'setRawMode'
      ) {
        return (...args: unknown[]) => {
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
