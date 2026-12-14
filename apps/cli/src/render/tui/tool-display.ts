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
  readonly hadSources?: true;
  readonly pageExcerpt?: true;
  /** Content-free state of a keyed search attempt. Never a query or service-supplied message. */
  readonly keyedSearch?: import('../../web/live-sources.js').KeyedSearchStatus;
  /** The reviewer approved this command in place of a card (ADR-0158 section 10): the row says so. */
  readonly reviewed?: true;
  readonly undoUncovered?: Extract<UndoCoverage, { state: 'uncovered' }>['reason'];
}
