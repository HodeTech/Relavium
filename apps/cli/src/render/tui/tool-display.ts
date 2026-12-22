import type { ToolFileDiff, UndoCoverage } from '@relavium/core';
import type { ReviewDocument } from './tool-review-projection.js';
export interface ToolDisplay {
  readonly callId: string;
  readonly toolId: string;
  readonly outcome: 'running' | 'success' | 'failure' | 'denied' | 'unknown';
  readonly target?: string;
  readonly stats?: ToolFileDiff['stats'];
  readonly document?: ReviewDocument;
  readonly summary?: string;
  /** Stay honest about evicted evidence without retaining any source data. */
  readonly networkNotSent?: true;
  readonly searchSkipped?: true;
  readonly hadSources?: true;
  /** Fixed facts only, for Details after eviction of the response. */
  readonly expiredSummary?: string;
  /** The reviewer approved this command in place of a card (ADR-0158 section 10): the row says so. */
  readonly reviewed?: true;
  readonly undoUncovered?: Extract<UndoCoverage, { state: 'uncovered' }>['reason'];
}
