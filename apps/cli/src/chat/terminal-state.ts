import {
  FULLSCREEN_TRANSCRIPT_BOUND,
  INLINE_TRANSCRIPT_BOUND,
  type TranscriptBound,
} from '../render/tui/session-view-model.js';

/** Content-free interruption disclosure, separate from the session's terminal and durable events. */
export const ABORTED_EFFECT_ATTENTION_NOTICE =
  'Some actions could not be confirmed after interruption. Check the target before repeating them.';

/** The transcript bake bound the renderer can afford (ADR-0068 Decision (c)): none in the full-screen viewport, the
 *  historical trailing tail inline. */
export function transcriptBoundFor(altActive: boolean): TranscriptBound {
  return altActive ? FULLSCREEN_TRANSCRIPT_BOUND : INLINE_TRANSCRIPT_BOUND;
}
