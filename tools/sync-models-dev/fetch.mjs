import { readBoundedText } from '../ci/bounded-io.mjs';

export const SOURCE_URL = 'https://models.dev/api.json';
const FETCH_TIMEOUT_MS = 30_000;
/** The upstream body cap, mirroring the runtime refresh's (catalog-refresh.ts): a build tool must not OOM — or
 *  write a nonsense catalog — on a misbehaving or hostile host. */
const MAX_BODY_BYTES = 16 * 1024 * 1024;

/**
 * Fetch models.dev and return its raw body, BOUNDED. Every failure mode (transport, status, size) throws a usable
 * error rather than a shrug.
 */
export async function fetchUpstreamBody(request = fetch) {
  let response;
  try {
    // `redirect: 'error'` — a redirect off models.dev is an ERROR, not a hop (ADR-0071 §8): the destination is a
    // compile-time constant, and a 30x that quietly moved it elsewhere would be the one way this fixed-host path
    // could turn into an attacker-chosen one. A timeout, because a hung sync in CI is a silent one.
    response = await request(SOURCE_URL, {
      redirect: 'error',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch (error) {
    // Node's fetch reports every transport failure as the bare string "fetch failed" and hides the real reason in
    // `cause`. Surfacing it is the difference between a usable error and a shrug.
    const cause =
      error instanceof Error && error.cause instanceof Error ? `: ${error.cause.message}` : '';
    const what = error instanceof Error ? error.message : String(error);
    throw new Error(`sync-models-dev: could not fetch ${SOURCE_URL} — ${what}${cause}`);
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(
      `sync-models-dev: ${SOURCE_URL} returned ${response.status} ${response.statusText}`,
    );
  }
  // Pre-check the DECLARED length, then the actual — a host can lie about the former, so both are checked.
  const declared = Number(response.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    await response.body?.cancel();
    throw new Error(
      `sync-models-dev: ${SOURCE_URL} declares ${declared} bytes, over the ${MAX_BODY_BYTES}-byte cap — refusing`,
    );
  }
  try {
    return await readBoundedText(response.body, MAX_BODY_BYTES);
  } catch (error) {
    throw new Error(
      `sync-models-dev: failed to read ${SOURCE_URL} within the ${MAX_BODY_BYTES}-byte cap`,
      { cause: error },
    );
  }
}
