/**
 * The per-turn observation says what `auto` means to the model (ADR-0174 §1, plan 3.7): in `auto` only, in fixed words, with no class, code or rule
 * of the host's, and in the form that matches whether a person can answer. These pins are exact: a sentence that drifts changes what a model
 * is told about when it will be asked.
 */
import { describe, expect, it } from 'vitest';

import { renderTail, type TailObservation } from './request-context.js';

const BASE: TailObservation = {
  date: '2026-12-03',
  weekday: 'Thursday',
  time: '14:20',
  utcOffset: '+03:00',
  timeZone: 'Europe/Istanbul',
};

const HEAD =
  '\n\n[Observation recorded by Relavium when this turn started, not typed by the user: 2026-12-03 Thursday 14:20, UTC+03:00, Europe/Istanbul.';

const ATTENDED =
  ' Mode: auto. The user chose to let you work without asking. Decide ordinary details yourself and say what you assumed when you finish.' +
  ' Use ask_user only when you cannot continue without something only the user knows.' +
  ' Run commands directly, not through a shell.' +
  " The user is still asked before administrator rights, secret files, the agent's instruction files, publishing or rewriting remote history, changes outside the project and throwing away uncommitted work.]";

const UNATTENDED =
  ' Mode: auto. The user chose to let you work without asking. Decide ordinary details yourself and say what you assumed when you finish.' +
  ' Run commands directly, not through a shell.' +
  " In this run administrator rights, secret files, the agent's instruction files, publishing or rewriting remote history, changes outside the project and throwing away uncommitted work are refused, because no one can approve them.]";

describe('the auto paragraph of the turn observation', () => {
  it('is one fixed text in an auto turn a person can answer', () => {
    expect(renderTail({ ...BASE, mode: 'auto' })).toBe(HEAD + ATTENDED);
    expect(renderTail({ ...BASE, mode: 'auto', canAnswer: true })).toBe(HEAD + ATTENDED);
  });

  it('drops the question tool and says the stops are refused where no one can answer (a one-shot run)', () => {
    const tail = renderTail({ ...BASE, mode: 'auto', canAnswer: false });
    expect(tail).toBe(HEAD + UNATTENDED);
    expect(tail).not.toContain('ask_user');
    expect(tail).not.toContain('still asked');
  });

  it('is present only in auto: every other mode, and no mode, is the bare label', () => {
    for (const mode of ['ask', 'plan', 'accept-edits'] as const)
      expect(renderTail({ ...BASE, mode }), mode).toBe(`${HEAD} Mode: ${mode}.]`);
    expect(renderTail(BASE)).toBe(`${HEAD}]`);
    // a person who cannot answer changes nothing outside auto
    expect(renderTail({ ...BASE, mode: 'ask', canAnswer: false })).toBe(`${HEAD} Mode: ask.]`);
  });

  it('names no class, code, table or rule of the host: those are the host’s, never the model’s', () => {
    for (const canAnswer of [true, false]) {
      const tail = renderTail({ ...BASE, mode: 'auto', canAnswer }) ?? '';
      expect(tail).not.toMatch(/\b(?:C[0-3]|stop_[a-z]+|auto_pass|c3_[a-z]+|hard stop|classif)/iu);
    }
  });

  it('stays one bracketed observation: no closing bracket inside the paragraph', () => {
    for (const canAnswer of [true, false]) {
      const tail = renderTail({ ...BASE, mode: 'auto', canAnswer }) ?? '';
      expect(tail.indexOf(']')).toBe(tail.length - 1);
    }
  });
});

it('offers the explicit authoring hint only on an attended surface that advertises it', () => {
  expect(renderTail({ ...BASE, authoringAvailable: true })).toContain(
    'use the model-facing authoring tools when the host offers them',
  );
  expect(renderTail({ ...BASE, authoringAvailable: true, canAnswer: false })).not.toContain(
    '/author',
  );
  expect(renderTail(BASE)).not.toContain('/author');
});
