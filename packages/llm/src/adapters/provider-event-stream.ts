import type { StreamChunk } from '../types.js';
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

  // Only a bare optional marker may be in progress when we stop draining a confirmed response.
  get unfinishedMarker(): boolean {
    if (this.#event !== undefined || this.#lineLength > 'data: [DONE]'.length) return false;
    if (this.#data.length > 0)
      return this.#data.length === 1 && this.#data[0] === '[DONE]' && this.#lineLength === 0;
    if (this.#lineLength === 0) return false;
    const prefix = this.#fragments.join('');
    return 'data: [DONE]'.startsWith(prefix) || 'data:[DONE]'.startsWith(prefix);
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

// Fetch cancellation alone need not unblock a pending body read. Join the
// same cancellation before releasing the reader, even on an interrupted open.
export function cancellableReader(body: ReadableStream<Uint8Array>, signal: AbortSignal) {
  const reader = body.getReader();
  let cancellation: Promise<void> | undefined;
  const cancel = () => (cancellation ??= reader.cancel());
  const interrupt = () => {
    void cancel().catch(() => undefined); // close joins and classifies this promise.
  };
  signal.addEventListener('abort', interrupt, { once: true });
  return {
    reader,
    close: async (readFailed: boolean) => {
      signal.removeEventListener('abort', interrupt);
      try {
        await cancel();
      } catch (error) {
        if (!readFailed) throw error;
      } finally {
        reader.releaseLock();
      }
    },
  };
}

// SDK consumers can stop pulling while another chunk is queued. Own the
// source directly, including error bodies and streams without a MIME type.
// Keep one acknowledgement from open through the actual cancel promise.
export function ownedResponseBody(body: ReadableStream<Uint8Array>, work: ProviderInvocationWork) {
  const { signal } = work;
  const { reader, close } = cancellableReader(body, signal);
  let acknowledge!: () => void;
  void work.retainWork(
    () =>
      new Promise<void>((resolve) => {
        acknowledge = resolve;
      }),
  );
  let closing: Promise<void> | undefined;
  const finish = (failed = false) => {
    closing ??= Promise.resolve()
      .then(() => close(failed))
      .finally(() => {
        signal.removeEventListener('abort', interrupt);
        acknowledge();
      });
    return closing;
  };
  function interrupt() {
    // The caller already owns cancellation. A rejected teardown still
    // settles the physical work, and cannot manufacture a usage receipt.
    void finish().catch(() => undefined);
  }
  signal.addEventListener('abort', interrupt, { once: true });
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        try {
          if (signal.aborted) {
            controller.error(signal.reason);
            await finish();
            return;
          }
          // An abort may race an already delivered terminal receipt. Hand
          // that buffer to the SDK, but never start another transport read.
          const chunk = await reader.read();
          if (signal.aborted && chunk.done) {
            controller.error(signal.reason);
            await finish();
          } else if (chunk.done) {
            controller.close();
            await finish();
          } else controller.enqueue(chunk.value);
        } catch (error) {
          controller.error(error);
          await finish(true);
        }
      },
      cancel: () => finish(),
    },
    { highWaterMark: 0 },
  );
}

// Keep one owned operation per transport read. If a delivered buffer
// includes a terminal receipt, finish decoding it even as the signal
// closes the reader. No further read can start after cancellation.
export async function* providerServerEvents(
  open: () => Promise<Response>,
  terminal: () => boolean,
  work: ProviderInvocationWork,
  accept: (
    event: ProviderServerEvent,
    emit: (chunk: StreamChunk) => void,
    checkTailOnly: boolean,
  ) => void,
  maxFrameChars = MAX_FRAME_CHARS,
  optionalMarker?: () => boolean,
): AsyncGenerator<StreamChunk, void, unknown> {
  const batches = serverBatches(open, terminal, work.signal, maxFrameChars, optionalMarker);
  // Fold frames already delivered together before control returns to the caller.
  // Preserve the visible prefix on a malformed tail. Bound queued output even
  // for a synthetic response containing thousands of deltas in one read.
  // Both adapters bound total text and allow one reasoning block before
  // text. Coalesce long runs instead of flushing ahead of a conflicting footer.
  const queued: StreamChunk[] = [];
  const emit = (chunk: StreamChunk) => {
    const last = queued.at(-1);
    if (
      queued.length >= 256 &&
      ((last?.type === 'text_delta' && chunk.type === 'text_delta') ||
        (last?.type === 'reasoning_delta' &&
          chunk.type === 'reasoning_delta' &&
          last.id === chunk.id))
    ) {
      last.text += chunk.text;
      return;
    }
    queued.push(chunk);
  };
  function* flush() {
    for (const chunk of queued) {
      if (work.signal.aborted) break;
      yield chunk;
    }
    queued.length = 0;
  }
  for await (const batch of work.ownIterator(batches)) {
    let fault: { cause: unknown } | undefined;
    try {
      for (const event of batch) {
        try {
          // Keep the first diagnosis. Later frames in this same read can
          // only contradict a receipt already owned by this response.
          accept(event, emit, fault !== undefined);
        } catch (cause) {
          fault ??= { cause };
        }
      }
    } catch (error) {
      fault ??= { cause: error };
    }
    yield* flush();
    if (fault !== undefined) throw fault.cause;
  }
}

async function* serverBatches(
  open: () => Promise<Response>,
  terminal: () => boolean,
  signal: AbortSignal,
  maxFrameChars = MAX_FRAME_CHARS,
  optionalMarker?: () => boolean,
): AsyncGenerator<Iterable<ProviderServerEvent>, void, unknown> {
  // Own the iterator before dispatch. A late response must release its body
  // even when cancellation overtakes the opening request.
  const response = await open();
  const mime = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
  if (mime !== 'text/event-stream' || response.body === null) {
    await response.body?.cancel();
    throw new Error('The provider response is missing its event stream.');
  }
  const { reader, close } = cancellableReader(response.body, signal);
  const decoder = new ServerEventDecoder(maxFrameChars);
  let trailingReads = 0;
  let readFailed = false;
  try {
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
        // No queued bytes remain. The terminal event is authoritative.
        // Never wait for more input or excuse a truncated frame at actual EOF.
        if (next === undefined && optionalMarker?.() && decoder.unfinishedMarker) return;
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
    await close(readFailed);
  }
}
