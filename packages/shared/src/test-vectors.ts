/** Cross-workspace fixtures. Production entry points do not load these. */
export { malformedOpusComments, paddedOpus } from './media-opus-vectors.js';
export { ambiguousVideoIdentities } from './media-identity-vectors.js';
export { mp4Video, webmVideo } from './media-test-vectors.js';
export {
  FLAC_BLOCK_REFUSALS,
  FLAC_STRUCTURE_ACCEPTANCES,
  FLAC_STRUCTURE_REFUSALS,
  flacBlocks,
} from './media-flac-vectors.js';
export {
  changeVorbisField,
  nativeVorbis,
  vorbisContainer,
  vorbisSetup,
} from './media-vorbis-vectors.js';
