import { StringDecoder } from 'node:string_decoder';
import { CapturedNativeInput } from './native-input.js';

/** Read the whole input stream to EOF as UTF-8 text (the one-shot prompt). Exported for a focused unit test. */
export async function readAllStdin(
  stream: NodeJS.ReadableStream,
  options?: { readonly signal: AbortSignal; readonly onFailure: (cause: unknown) => void },
  bound?: { readonly bytes: number; readonly exceeded: () => Error },
): Promise<string> {
  // Decode binary chunks through a StringDecoder so a multi-byte UTF-8 character split ACROSS a chunk boundary
  // is buffered (not mangled into replacement chars); `decoder.end()` flushes any trailing partial sequence. A
  // test stream yields strings (a Buffer is itself a Uint8Array subclass), handled by the String fallback.
  const decoder = new StringDecoder('utf8');
  let data = '';
  let bytes = 0;
  const signal = options?.signal;
  signal?.throwIfAborted();
  const input = new CapturedNativeInput(stream, options, 'One-shot input stopped.');
  try {
    input.open();
    for await (const chunk of stream) {
      if (bound !== undefined) {
        bytes += chunk instanceof Uint8Array ? chunk.byteLength : Buffer.byteLength(String(chunk));
        if (bytes > bound.bytes) throw bound.exceeded();
      }
      data += chunk instanceof Uint8Array ? decoder.write(Buffer.from(chunk)) : String(chunk);
    }
    signal?.throwIfAborted();
    data += decoder.end();
    return data;
  } catch (cause) {
    // Only this owned native destroy identity can recover the invocation's cancellation reason.
    // An unrelated read fault racing an aborted signal keeps its original infrastructure diagnosis.
    if (cause === input.cancelled) signal?.throwIfAborted();
    options?.onFailure(cause);
    throw cause;
  } finally {
    await input.close();
  }
}
