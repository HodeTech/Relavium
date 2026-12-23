import { Buffer } from 'node:buffer';
import { TextDecoder } from 'node:util';

/** Count the delivered bytes, including decompressed response chunks. Throwing closes the iterator. */
export async function readBoundedText(stream, limit) {
  const bytes = Buffer.alloc(limit);
  let used = 0;
  for await (const chunk of stream) {
    if (chunk.byteLength > limit - used) throw new RangeError(`Input exceeds ${limit} bytes.`);
    bytes.set(chunk, used);
    used += chunk.byteLength;
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, used));
}

// Retain at most one bounded prefix per pipe. Drain both through close, even if the kill races an exit.
export function captureOutput(child, terminate, limit = 8 * 1024 * 1024) {
  let outputExceeded = false;
  function capture(stream) {
    let bytes;
    let used = 0;
    function onData(chunk) {
      bytes ??= Buffer.alloc(limit);
      const count = Math.min(limit - used, chunk.byteLength);
      bytes.set(chunk.subarray(0, count), used);
      used += count;
      if (count !== chunk.byteLength && !outputExceeded) {
        outputExceeded = true;
        terminate();
      }
    }
    stream.on('data', onData);
    stream.once('close', () => stream.off('data', onData));
    return () => bytes?.subarray(0, used) ?? Buffer.alloc(0);
  }
  const stdout = capture(child.stdout);
  const stderr = capture(child.stderr);
  return () => ({ stdout: stdout(), stderr: stderr(), outputExceeded });
}
