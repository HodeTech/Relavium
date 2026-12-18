import { flowLine } from '../render/tui/flow-text.js';
import { displayText } from './worker-assignment.js';

/** Project the complete source before bounding it. The accepted excerpt must
 * already be inert, including any new token boundary made by clipping. */
export function attachmentDisplay(text: string): string {
  return displayText(text).split('\n').map(flowLine).join('\n');
}
