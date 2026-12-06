/**
 * The mouse wheel over a popup report. The terminal's wheel report is not a key, so the popup host never sees it; the host
 * that owns the screen parses it and calls this one bridge. Only a report scrolls: a list keeps its keyboard selection
 * and a form keeps its fields, so a wheel can never choose an option or change a setting by accident.
 *
 * One physical notch is the transcript's own three-line step, folded in ONE frame so the opening guard sees a single
 * navigation key. The popup's reducer then clamps the offset and draws the same scroll markers `↑`/`↓` would.
 */
import type { PopupHost } from './popup-host.js';
import { currentStep } from './popup-reducer.js';

/** Whether `host` has a report on top that a wheel notch can scroll. */
export function popupReportScrollable(host: PopupHost | undefined): boolean {
  const frame = host?.getSnapshot().frame;
  return frame !== undefined && currentStep(frame).state.content.kind === 'report';
}

/**
 * Scroll the report on top by one wheel notch. Returns whether the event was consumed: `false` when no popup is open
 * or the top step is not a report, so the caller can leave the report to its own pointer handling.
 */
export function wheelPopupReport(host: PopupHost | undefined, direction: 'up' | 'down'): boolean {
  if (host === undefined || !popupReportScrollable(host)) return false;
  host.input('', direction === 'up' ? { wheelUp: true } : { wheelDown: true });
  return true;
}
