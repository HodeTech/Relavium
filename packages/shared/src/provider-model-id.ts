import { utf8ByteLength } from './bytes.js';

export const MAX_UPSTREAM_MODEL_ID_BYTES = 512;
export const UNSAFE_PROVIDER_PATH =
  /(?:^|\/)\.{1,2}(?:\/|$)|\/\/|%25|%2e|%2f|%5c|%0[0-9a-f]|%1[0-9a-f]|%7f/iu;

const invisible = /[\p{Cc}\p{Cf}\p{Cs}]/u;
const disallowedModelPath = /^\/|\/$|[\\?#]/u;

export const UPSTREAM_MODEL_ID_MESSAGE =
  'Use an exact model ID within 512 UTF-8 bytes, without control characters, path traversal or URL delimiters.';

export function isExactUpstreamModelId(id: string): boolean {
  return (
    id.length > 0 &&
    id.length <= MAX_UPSTREAM_MODEL_ID_BYTES &&
    id.trim() === id &&
    !invisible.test(id) &&
    !disallowedModelPath.test(id) &&
    !UNSAFE_PROVIDER_PATH.test(id) &&
    utf8ByteLength(id) <= MAX_UPSTREAM_MODEL_ID_BYTES
  );
}
