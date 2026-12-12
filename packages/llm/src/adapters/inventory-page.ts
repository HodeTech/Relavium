import type { AbortSignalLike } from '@relavium/shared';
import { isRecord } from './shared.js';
import type { ProviderFetch } from './invocation-work.js';

const pageBytes = 2 * 1024 * 1024;

function invalid(): never {
  throw new Error('Model inventory is incomplete. Refresh the connection before trying again.');
}

/** Consume the decoded stream once. Content-Length can describe compressed bytes or be absent. */
async function bodyBytes(response: Response, signal: AbortSignalLike | undefined) {
  const reader = response.body?.getReader();
  if (!reader) return invalid();
  let complete = false;
  let cancellation: Promise<void> | undefined;
  const stop = () => {
    cancellation ??= reader.cancel().catch(() => undefined);
  };
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    signal?.addEventListener('abort', stop);
    while (!signal?.aborted) {
      const next = await reader.read();
      if (next.done) {
        complete = true;
        break;
      }
      const chunk: unknown = next.value;
      if (!(chunk instanceof Uint8Array)) return invalid();
      size += chunk.byteLength;
      if (size > pageBytes || chunks.length >= 8192) return invalid();
      chunks.push(chunk);
    }
    if (!complete || signal?.aborted) return invalid();
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return bytes;
  } finally {
    signal?.removeEventListener('abort', stop);
    if (!complete) stop();
    await cancellation;
    reader.releaseLock();
  }
}

export function inventoryCursor(value: unknown, seen: Set<string>): string {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > 4096 ||
    seen.has(value) ||
    seen.size >= 9
  )
    return invalid();
  seen.add(value);
  return value;
}

export async function readInventoryPage(response: Response, signal: AbortSignalLike | undefined) {
  if (
    response.status !== 200 ||
    response.headers.has('content-range') ||
    /\brel\s*=\s*"?next\b/iu.test(response.headers.get('link') ?? '')
  ) {
    await response.body?.cancel().catch(() => undefined);
    return invalid();
  }
  const bytes = await bodyBytes(response, signal).catch(invalid);
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return invalid();
  }
  if (!isRecord(body) || body['error'] !== undefined) return invalid();
  // None of these pagination schemes is supported by the native listing clients.
  if (
    ['next_page', 'next_page_token', 'next_cursor', 'nextPage', 'nextCursor'].some(
      (name) => body[name] != null,
    ) ||
    body['hasMore'] === true
  )
    return invalid();
  return { bytes, body };
}

/** Check the wire envelope before SDK defaults turn missing or partial pages into complete lists. */
export function discoveryFetch(
  send: ProviderFetch,
  current: () => boolean,
  signal: AbortSignalLike | undefined,
  dialect: 'anthropic' | 'openai',
): ProviderFetch {
  const seen = new Set<string>();
  let requests = 0,
    rows = 0;
  return async (input, init, options) => {
    if (
      signal?.aborted ||
      !current() ||
      signal?.aborted ||
      init?.signal?.aborted ||
      ++requests > 10
    )
      return invalid();
    const response = await send(input, { ...init, redirect: 'error' }, options);
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      // Preserve HTTP classification without exposing the list endpoint's response text.
      return new Response(null, { status: response.status, headers: response.headers });
    }
    const { bytes, body } = await readInventoryPage(response, signal);
    if (!Array.isArray(body['data']) || (rows += body['data'].length) > 5000) return invalid();
    if (body['nextPageToken'] != null) return invalid();
    if (dialect === 'anthropic') {
      if (typeof body['has_more'] !== 'boolean') return invalid();
      if (body['has_more']) {
        if (body['data'].length === 0 || rows >= 5000) return invalid();
        inventoryCursor(body['last_id'], seen);
      }
    } else if (body['has_more'] !== undefined && body['has_more'] !== false) return invalid();
    // The replay is decoded, validated JSON. An inherited media type or zero
    // length can make the SDK erase rows and silently stop pagination.
    return new Response(bytes, { status: 200, headers: { 'content-type': 'application/json' } });
  };
}
