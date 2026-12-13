/**
 * Narrow entry for the filesystem media store and its native workers.
 * Re-export the same bindings as the root so iterator ownership, errors
 * and byte limits are shared without loading unrelated provider schemas.
 */
export {
  MEDIA_HANDLE_PATTERN,
  INLINE_MEDIA_CEILING,
  validateByteRange,
  type AbortSignalLike,
  type ByteRange,
  type DurableMediaMeta,
  type MediaSource,
  type MediaStore,
} from './content.js';
export {
  MAX_MEDIA_OBJECT_BYTES,
  MediaAdmissionError,
  admitMediaDescriptor,
  canonicalMediaMimeType,
} from './media-admission.js';
export { closeMediaIterator } from './media-iterator.js';
export { createMediaVerifier } from './media-verifier.js';
