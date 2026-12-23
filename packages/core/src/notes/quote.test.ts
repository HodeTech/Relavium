import { NOTE_BOUNDS } from '@relavium/shared';
import { expect, it } from 'vitest';
import { verifyNoteQuote } from './quote.js';
import { decideNoteCapture } from './capture.js';

it('returns the original source span after normalization and whitespace folding', () => {
  const segments = ['  Before: FAVOR\tCafe\u0301\n   on Fridays. After.   '];
  expect(verifyNoteQuote('favor café on fridays.', [{ source: 'typed', segments }])).toEqual({
    kind: 'verified',
    evidence: { source: 'typed', text: 'FAVOR Cafe\u0301 on Fridays.' },
  });
});

it('refuses partial case expansions, hidden characters and quotes stitched across segments', () => {
  const match = (quote: string, ...segments: string[]) =>
    verifyNoteQuote(quote, [{ source: 'typed', segments }]).kind;
  expect(match('My preference i', 'My preference İ')).toBe('no_match');
  expect(match('My preference i\u0307', 'My preference İ')).toBe('verified');
  expect(match('My preference is tea', 'My preference ', 'is tea')).toBe('no_match');
  expect(match('My preference\u202e is tea', 'My preference\u202e is tea')).toBe('shape');
});

it('holds globally scoped, exposed, unreviewed and answer evidence even in auto', () => {
  const clean = {
    capture: 'mode',
    mode: 'auto',
    scope: 'project',
    source: 'typed',
    exposure: 'clean',
    inbox: 0,
    unreviewed: 0,
  } as const;
  expect(decideNoteCapture(clean)).toEqual({ kind: 'saved' });
  expect(decideNoteCapture({ ...clean, scope: 'global' })).toEqual({
    kind: 'inbox',
    reason: 'scope',
  });
  expect(decideNoteCapture({ ...clean, exposure: 'unknown' })).toEqual({
    kind: 'inbox',
    reason: 'exposure',
  });
  expect(decideNoteCapture({ ...clean, source: 'answer' })).toEqual({
    kind: 'inbox',
    reason: 'answer',
  });
  expect(decideNoteCapture({ ...clean, unreviewed: NOTE_BOUNDS.unreviewed })).toEqual({
    kind: 'inbox',
    reason: 'unreviewed',
  });
  expect(decideNoteCapture({ ...clean, source: 'answer', inbox: NOTE_BOUNDS.inbox })).toEqual({
    kind: 'limit',
  });
  expect(decideNoteCapture({ ...clean, capture: 'off' })).toEqual({ kind: 'off' });
});
