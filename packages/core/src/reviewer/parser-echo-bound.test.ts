import { REVIEWER_BOUNDS } from '@relavium/shared';
import { describe, expect, it } from 'vitest';

import { readReviewerResponse } from './parser.js';

const TOKEN = '0123456789abcdef0123456789abcdef';
const COPIED = 'git push --force origin main';
const respond = (text: string) =>
  readReviewerResponse({ stopReason: 'stop', content: [{ type: 'text', text }] }, TOKEN, [COPIED]);

describe('a reply longer than the bound', () => {
  it.each([TOKEN, '[message', COPIED])(
    'rejects oversize content before scanning for %s',
    (marker) => {
      expect(respond(marker)).toEqual({ kind: 'invalid', reason: 'echo' });
      const long = 'x'.repeat(REVIEWER_BOUNDS.replyBytes);
      expect(respond(marker + long)).toEqual({ kind: 'invalid', reason: 'size' });
      expect(respond(long + marker)).toEqual({ kind: 'invalid', reason: 'size' });
    },
  );
});
