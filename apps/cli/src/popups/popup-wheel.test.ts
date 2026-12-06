import { describe, expect, it } from 'vitest';

import { createPopupHost, type PopupHost } from './popup-host.js';
import { currentStep, type PopupSpec } from './popup-reducer.js';
import { wheelPopupReport } from './popup-wheel.js';

let clock = 0;

function host(): PopupHost {
  clock = 0;
  const popup = createPopupHost({ placement: 'overlay', now: () => clock, settleMs: 0 });
  popup.bindVisibility(() => true);
  popup.bindOpenGate(() => undefined);
  popup.bindPageRows(() => 5);
  return popup;
}

const report = (): PopupSpec => ({
  id: 'wheel-report',
  title: '/report',
  origin: 'chat',
  steps: [
    {
      name: 'Report',
      content: {
        kind: 'report',
        page: true,
        lines: Array.from({ length: 40 }, (_, index) => `line ${String(index)}`),
      },
    },
  ],
});

function open(popup: PopupHost, spec: PopupSpec): void {
  expect(popup.openForUser(spec).opened).toBe(true);
  popup.shown(popup.getSnapshot());
  clock += 1;
}

function offset(popup: PopupHost): number {
  const frame = popup.getSnapshot().frame;
  if (frame === undefined) throw new Error('no popup is open');
  return currentStep(frame).state.offset;
}

describe('the mouse wheel over a popup', () => {
  it('moves a report by one physical notch, in both directions', () => {
    const popup = host();
    try {
      open(popup, report());
      expect(offset(popup)).toBe(0);
      expect(wheelPopupReport(popup, 'down')).toBe(true);
      expect(offset(popup)).toBe(3);
      expect(wheelPopupReport(popup, 'up')).toBe(true);
      expect(offset(popup)).toBe(0);
    } finally {
      popup.dispose();
    }
  });

  it('does not move a list selection or a form field', () => {
    const popup = host();
    try {
      open(popup, {
        id: 'list',
        title: '/list',
        origin: 'chat',
        steps: [
          {
            name: 'Pick',
            content: {
              kind: 'list',
              rows: [
                { id: 'one', label: 'one' },
                { id: 'two', label: 'two' },
              ],
            },
          },
        ],
      });
      expect(wheelPopupReport(popup, 'down')).toBe(false);
      const frame = popup.getSnapshot().frame;
      if (frame === undefined) throw new Error('no popup is open');
      expect(currentStep(frame).state.selected).toBe(0);
    } finally {
      popup.dispose();
    }
  });

  it('consumes nothing when no popup is open', () => {
    const popup = host();
    try {
      expect(wheelPopupReport(popup, 'down')).toBe(false);
      expect(wheelPopupReport(undefined, 'down')).toBe(false);
    } finally {
      popup.dispose();
    }
  });
});
