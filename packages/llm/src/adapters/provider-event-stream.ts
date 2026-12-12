import type { ProviderInvocationWork } from './invocation-work.js';

const MAX_FRAME_CHARS = 256 * 1024;
const MAX_FRAME_LINES = 1_024;

export interface ProviderServerEvent {
  readonly event?: string;
  readonly data: string;
}

/** Decode a bounded SSE message without retaining or printing the original wire buffer. */
class ServerEventDecoder {
  private readonly maxFrameChars: number;
  constructor(maxFrameChars: number) {
    this.maxFrameChars = maxFrameChars;
  }
  readonly #text = new TextDecoder('utf-8', { fatal: true });
  #fragments: string[] = [];
  #lineLength = 0;
  #data: string[] = [];
  #frameLength = 0;
  #event: string | undefined;
  #ignoreNextLf = false;

  *read(bytes: Uint8Array): Iterable<ProviderServerEvent> {
    const decoded = this.#text.decode(bytes, { stream: true });
    let cursor = 0;
    if (this.#ignoreNextLf && decoded.length > 0) {
      cursor = decoded.startsWith('\n') ? 1 : 0;
      this.#ignoreNextLf = false;
    }
    const endings = /\r\n?|\n/gu;
    endings.lastIndex = cursor;
    for (let end = endings.exec(decoded); end !== null; end = endings.exec(decoded)) {
      this.#append(decoded.slice(cursor, end.index));
      const line = this.#fragments.join('');
      this.#fragments = [];
      this.#lineLength = 0;
      const event = this.#finishLine(line);
      if (event !== undefined) yield event;
      cursor = endings.lastIndex;
      this.#ignoreNextLf = end[0] === '\r' && cursor === decoded.length;
    }
    this.#append(decoded.slice(cursor));
  }

  finish(): void {
    this.#text.decode();
    if (this.#lineLength !== 0 || this.#data.length !== 0 || this.#event !== undefined)
      throw new Error('The provider response ended inside a stream frame.');
  }

  #append(fragment: string): void {
    if (fragment.length === 0) return;
    this.#lineLength += fragment.length;
    if (this.#lineLength > this.maxFrameChars)
      throw new Error('A provider stream line exceeded its limit.');
    this.#fragments.push(fragment);
  }

  #finishLine(line: string): ProviderServerEvent | undefined {
    if (line.length === 0) {
      const data = this.#data;
      const event = this.#event;
      this.#data = [];
      this.#frameLength = 0;
      this.#event = undefined;
      return data.length === 0
        ? undefined
        : { data: data.join('\n'), ...(event === undefined ? {} : { event }) };
    }
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    const content = colon === -1 ? '' : line.slice(colon + 1).replace(/^ /u, '');
    if (field === 'event') {
      if (content.length > 128) throw new Error('A provider stream event name exceeded its limit.');
      this.#event = content;
    }
    if (field === 'data') {
      this.#frameLength += content.length + 1;
      if (this.#frameLength > this.maxFrameChars || this.#data.length === MAX_FRAME_LINES)
        throw new Error('A provider stream frame exceeded its limit.');
      this.#data.push(content);
    }
    return undefined;
  }
}

async function closeReader(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  cancel: () => Promise<void>,
  readFailed: boolean,
) {
  try {
    await cancel();
  } catch (error) {
    if (!readFailed) throw error;
  } finally {
    reader.releaseLock();
  }
}

// Keep one owned operation per transport read. If a delivered buffer
// includes a terminal receipt, finish decoding it even as the signal
// closes the reader. No further read can start after cancellation.
export async function* providerServerEvents(
  open: () => Promise<Response>,
  terminal: () => boolean,
  work: ProviderInvocationWork,
  maxFrameChars = MAX_FRAME_CHARS,
): AsyncGenerator<ProviderServerEvent, void, unknown> {
  const batches = serverBatches(open, terminal, work.signal, maxFrameChars);
  for await (const batch of work.ownIterator(batches)) yield* batch;
}

async function* serverBatches(
  open: () => Promise<Response>,
  terminal: () => boolean,
  signal: AbortSignal,
  maxFrameChars = MAX_FRAME_CHARS,
): AsyncGenerator<Iterable<ProviderServerEvent>, void, unknown> {
  // Own the iterator before dispatch. A late response must release its body
  // even when cancellation overtakes the opening request.
  const response = await open();
  const mime = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
  if (mime !== 'text/event-stream' || response.body === null) {
    await response.body?.cancel();
    throw new Error('The provider response is missing its event stream.');
  }
  const reader = response.body.getReader();
  const decoder = new ServerEventDecoder(maxFrameChars);
  // A transport can hand back a stream whose pending read does not observe
  // fetch cancellation. Unblock it and join the same close before releasing.
  let cancellation: Promise<void> | undefined;
  const cancel = () => (cancellation ??= reader.cancel());
  const interrupt = () => {
    void cancel().catch(() => undefined); // The finally block joins and classifies this promise.
  };
  let trailingReads = 0;
  let readFailed = false;
  try {
    signal.addEventListener('abort', interrupt, { once: true });
    signal.throwIfAborted();
    for (;;) {
      // Inspect already queued frames for conflicting receipts. A terminal frame
      // does not require the peer to close its HTTP connection or send another byte.
      const complete = terminal();
      if (complete && ++trailingReads > MAX_FRAME_LINES) break;
      const next = complete
        ? await Promise.race([reader.read(), Promise.resolve(undefined)])
        : await reader.read();
      // A read that already delivered a terminal frame can still settle
      // usage when cancellation arrives before this continuation runs.
      if (next === undefined || next.done === true) {
        signal.throwIfAborted();
        break;
      }
      const bytes: unknown = next.value;
      if (!(bytes instanceof Uint8Array))
        throw new Error('The provider stream contained invalid bytes.');
      yield decoder.read(bytes);
    }
    decoder.finish();
  } catch (error) {
    readFailed = true;
    throw error;
  } finally {
    signal.removeEventListener('abort', interrupt);
    await closeReader(reader, cancel, readFailed);
  }
}
