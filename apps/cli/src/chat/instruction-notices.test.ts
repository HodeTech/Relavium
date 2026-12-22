import { expect, it } from 'vitest';

import { instructionNotices } from './instruction-session.js';

it.each(['unreadable', 'full', 'unavailable'] as const)(
  'explains %s approval history without promising persistence or offering a dead command',
  (kind) => {
    const interactive = instructionNotices({ kind }, true).join(' ');
    const headless = instructionNotices({ kind }, false).join(' ');
    expect(interactive).toContain('/context');
    expect(headless).not.toContain('/context');
    for (const notice of [headless, interactive]) {
      expect(notice).toContain('again');
      expect(notice).not.toMatch(/delete|truncate|remove/iu);
      if (kind === 'unreadable') expect(notice).toContain('Keep the log');
      else expect(notice).toContain('still apply here');
    }
  },
);
