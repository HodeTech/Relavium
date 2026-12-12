const MAX_CONTINUATION_BYTES = 1024 * 1024;
const HANDLE = /^responses-v2:[a-f0-9-]{36}:[a-f0-9-]{36}:([1-9][0-9]{0,6})$/u;

/** Carry the serialized replay size in the ephemeral opaque handle. */
export function responsesContinuationHandle(issuer: string, item: object): string | undefined {
  const bytes = new TextEncoder().encode(JSON.stringify(item)).byteLength;
  return bytes < 1 || bytes > MAX_CONTINUATION_BYTES
    ? undefined
    : `responses-v2:${issuer}:${globalThis.crypto.randomUUID()}:${bytes}`;
}

/** Count a conservative byte floor without reading or copying the opaque provider payload. */
export function responsesContinuationBytes(signature: string): number {
  const size = Number(HANDLE.exec(signature)?.[1]);
  return Number.isSafeInteger(size) && size > 0 && size <= MAX_CONTINUATION_BYTES ? size : 0;
}
