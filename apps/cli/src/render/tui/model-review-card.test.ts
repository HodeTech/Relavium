import { it, expect, vi } from 'vitest';
import {
  openInstructionCard,
  projectInstructionCard,
  reduceInstructionKey,
} from './instruction-consent-card.js';
import { displayWidth } from './viewport.js';
import type { ChatKey } from './chat-input.js';
it('defaults to discovery and requires exact visible review before granting the selected models', () => {
  const decision = vi.fn();
  const review = openInstructionCard({
    questions: [],
    ledgerUnreadable: false,
    modelReview: {
      purpose: 'worker',
      options: [
        { title: 'Not available', connection: 'Local', facts: 'None', reason: 'Unavailable' },
        {
          title: 'Available',
          connection: 'Personal',
          facts: 'Tool support · high',
          efforts: ['high'],
        },
      ],
      decision,
    },
  });
  let card = review;
  let cols = 60;
  const paint = () => {
    const frame = projectInstructionCard(card, { cols, rows: 16 }, false);
    expect(frame.rows.every((row) => displayWidth(row) <= cols - 2)).toBe(true);
    if (frame.disclosed)
      card = { ...card, inspected: new Set([...card.inspected, frame.disclosed]) };
    return frame;
  };
  const key = (input: string, detail: ChatKey = {}) => {
    const action = reduceInstructionKey(card, paint(), input, detail);
    if (action.kind === 'navigate') card = action.next;
    return action.kind;
  };
  expect(key('y', { ctrl: true })).toBe('foreign');
  expect(key(' ')).toBe('foreign');
  key('', { downArrow: true });
  key(' ');
  expect(card.models).toMatchObject({ scope: 'discover', selected: [1] });
  key('', { tab: true });
  key('e');
  expect(card.models?.effort).toBe('high');
  key('', { return: true });
  expect(card.models).toMatchObject({ scope: 'task', confirming: true });
  expect(key('y', { ctrl: true })).toBe('foreign');
  while (card.page < paint().lastPage) key('', { rightArrow: true });
  expect(key('y', { ctrl: true, eventType: 'repeat' })).toBe('foreign');
  expect(key('y', { ctrl: true })).toBe('approve');
  cols = 45;
  expect(key('y', { ctrl: true })).toBe('foreign');
  expect(key('', { escape: true })).toBe('navigate');
  key('', { tab: true });
  key('', { return: true });
  expect(card.models).toMatchObject({ scope: 'chat', confirming: true });
  const words = paint().rows.slice();
  while (card.page < paint().lastPage) {
    key('', { rightArrow: true });
    words.push(...paint().rows);
  }
  expect(words.join(' ').replace(/\s+/gu, ' ')).toContain('Direct catalog agents');
  expect(key('', { escape: true })).toBe('navigate');
  expect(key('', { escape: true })).toBe('skip');
  expect(decision).not.toHaveBeenCalled();
});

it('searches a large local roster and keeps immutable indices across page jumps and filter edits', () => {
  let card = openInstructionCard({
    questions: [],
    ledgerUnreadable: false,
    modelReview: {
      purpose: 'worker',
      options: Array.from({ length: 12000 }, (_, i) => ({
        title: 'Model ' + String(i),
        connection: 'Account ' + String(i),
        facts: 'No charge',
      })),
      decision: vi.fn(),
    },
  });
  function key(input: string, detail: ChatKey = {}) {
    const result = reduceInstructionKey(card, undefined, input, detail);
    if (result.kind === 'navigate') card = result.next;
  }
  key('', { pageDown: true });
  key(' ');
  expect(card.models?.selected).toEqual([10]);
  key('/');
  key('11999');
  key('', { return: true });
  key(' ');
  expect(card.models?.selected).toEqual([10, 11999]);
  key('/');
  key('x');
  key('', { return: true });
  key(' ');
  expect(card.models?.selected).toEqual([10, 11999]);
  key('/');
  key('', { escape: true });
  expect(card.models?.search).toBe('');
  expect(card.models?.selected).toEqual([10, 11999]);
});

it('requires the complete current workflow disclosure at narrow widths and after resize', () => {
  let card = openInstructionCard({
    questions: [],
    ledgerUnreadable: false,
    projectReview: {
      title: 'Review partial coverage',
      action: 'Accept these gaps',
      lines: [
        'Review project',
        ...Array.from(
          { length: 17 },
          (_, i) => 'Missing item ' + String(i) + ' · Documentation and tests',
        ),
      ],
    },
  });
  let cols = 42;
  const paint = () => {
    const frame = projectInstructionCard(card, { cols, rows: 14 }, false);
    expect(frame.rows.every((row) => displayWidth(row) <= cols - 2)).toBe(true);
    if (frame.disclosed)
      card = { ...card, inspected: new Set([...card.inspected, frame.disclosed]) };
    return frame;
  };
  const press = (input: string, key: ChatKey) => {
    const value = reduceInstructionKey(card, paint(), input, key);
    if (value.kind === 'navigate') card = value.next;
    return value.kind;
  };
  expect(press('', { return: true })).toBe('foreign');
  expect(press('y', { ctrl: true })).toBe('foreign');
  expect(press('', { escape: true })).toBe('skip');
  while (card.page < paint().lastPage) press('', { rightArrow: true });
  expect(press('y', { ctrl: true, eventType: 'repeat' })).toBe('foreign');
  expect(press('y', { ctrl: true })).toBe('approve');
  cols = 39;
  expect(press('y', { ctrl: true })).toBe('foreign');
});
