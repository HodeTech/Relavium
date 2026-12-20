import { describe, expect, it } from 'vitest';
import { AdaptiveOperationSchema, ADAPTIVE_LIMITS } from './adaptive-workflow.js';

const common = { run: 'adaptive-' + 'b'.repeat(32), base: 1, operation: 'check' };
const task = {
  id: 'a',
  instruction: 'Read the notes',
  reason: 'Find evidence',
  inputs: [{ id: 'notes', kind: 'file', path: 'README.md' }],
  tools: ['read_file'],
  choice: { key: 'inherit' },
  role: 'review',
  dependsOn: ['scout'],
  covers: ['docs'],
};
const revise = { ...common, action: 'revise', tasks: [task], reason: 'New evidence' };

describe('live workflow proposals', () => {
  it('keeps an operation separate from a fixed workflow or launch grant', () => {
    expect(AdaptiveOperationSchema.safeParse(revise).success).toBe(true);
    for (const extra of [
      { yaml: 'x' },
      { workflow: 'x' },
      { approved: true },
      { fallback_chain: [] },
      { base: 0 },
      { run: 'x' },
      { operation: 'a'.repeat(41) },
    ])
      expect(AdaptiveOperationSchema.safeParse({ ...revise, ...extra }).success).toBe(false);
  });
  it.each([
    { instruction: '{{ expression }}' },
    { instruction: 'choice-' + '1'.repeat(32) },
    { tools: ['run_command'] },
    { role: 'scout' },
    { tools: ['ask_user'] },
    { model: 'override' },
    { inputs: [{ id: 'f', path: '../outside', kind: 'file' }] },
    { inputs: [{ id: 'f', path: 'C:/outside', kind: 'file' }] },
    { choice: { key: 'private' } },
    { choice: { key: 'inherit', account: 'id' } },
    { dependsOn: ['a', 'a'] },
    { continueFrom: { id: 'a', attempt: 0 } },
  ])('rejects unsafe or malformed assignments %#', (fields) => {
    expect(
      AdaptiveOperationSchema.safeParse({ ...revise, tasks: [{ ...task, ...fields }] }).success,
    ).toBe(false);
  });
  it('bounds observation, revision and answers', () => {
    const observe = {
      ...common,
      action: 'observe',
      after: 0,
      waitMs: ADAPTIVE_LIMITS.waitMs,
      base: 16,
    };
    expect(AdaptiveOperationSchema.safeParse(observe).success).toBe(true);
    for (const extra of [
      { waitMs: observe.waitMs + 1 },
      { base: 17 },
      { after: -1 },
      { after: 1.5 },
      { waitMs: -1 },
    ]) {
      expect(AdaptiveOperationSchema.safeParse({ ...observe, ...extra }).success).toBe(false);
    }
    const answer = {
      ...common,
      action: 'answer',
      id: 'a',
      attempt: 1,
      question: 'q',
      answer: 'Docs only',
    };
    expect(AdaptiveOperationSchema.safeParse(answer).success).toBe(true);
    expect(AdaptiveOperationSchema.safeParse({ ...answer, answer: 'x'.repeat(2001) }).success).toBe(
      false,
    );
  });
});

const assignment = {
  instruction: task.instruction,
  reason: task.reason,
  inputs: task.inputs,
  tools: task.tools,
  choice: task.choice,
};
const plan = {
  goal: 'Review docs',
  required: [{ id: 'docs', deliverable: 'An audit' }],
  scout: assignment,
  reviewers: [task.choice],
};
const operation = { operation: 'begin' };
const job = { ...common, id: 'review', attempt: 1 };

it.each([
  { ...operation, action: 'lookup', page: 1 },
  { ...operation, action: 'follow' },
  { ...operation, action: 'preview', plan },
  { ...operation, action: 'start', plan },
  { ...job, action: 'repair', reason: 'Incomplete', instruction: 'Read again' },
  { ...job, action: 'skip', question: 'scope' },
  { ...common, action: 'pause' },
  { ...common, action: 'resume' },
  { ...common, action: 'stop' },
  { ...common, action: 'join', omissions: ['job:a'] },
])('keeps $action closed to foreign fields', (candidate) => {
  expect(AdaptiveOperationSchema.safeParse(candidate).success).toBe(true);
  expect(AdaptiveOperationSchema.safeParse({ ...candidate, approved: true }).success).toBe(false);
});
it.each(['start', 'preview'])('checks exact reviewer and required limits for %s', (action) => {
  const valid = (required: number, reviewers: number) =>
    AdaptiveOperationSchema.safeParse({
      ...operation,
      action,
      plan: {
        ...plan,
        required: Array.from({ length: required }, (_, n) => ({
          id: 'c' + String(n),
          deliverable: 'Review',
        })),
        reviewers: Array.from({ length: reviewers }, () => task.choice),
      },
    }).success;
  expect(valid(14, 8)).toBe(true);
  expect(valid(15, 8)).toBe(false);
  expect(valid(14, 9)).toBe(false);
  expect(valid(0, 1)).toBe(false);
  expect(valid(1, 0)).toBe(false);
});
it.each([
  '.',
  'src/',
  './src/file',
  'src//file',
  'src/./file',
  'src\\file',
  'src\nfile',
  'src\tfile',
  'src/file\r',
  'src/．．/other',
  'src／other',
  'src/\u009bfile',
  'src/\ud800file',
  'src/\udcfffile',
  'src/\u2028file',
  'src/\u2029file',
])('refuses an ambiguous input before normalization %#', (path) => {
  expect(
    AdaptiveOperationSchema.safeParse({
      ...revise,
      tasks: [{ ...task, inputs: [{ id: 'file', kind: 'file', path }] }],
    }).success,
  ).toBe(false);
});

it.each(['\ud800', '\udfff', '\u2028', '\u2029'])(
  'rejects invalid scalar values and Unicode separators before trimming prose %#',
  (invalid) => {
    for (const reason of [invalid + 'Review', 'Review' + invalid + 'changes', 'Review' + invalid])
      expect(AdaptiveOperationSchema.safeParse({ ...revise, reason }).success).toBe(false);
  },
);

it('keeps valid supplementary characters in both project paths and prose', () => {
  const path = 'src/📚.md';
  const reason = 'Read 📚\n\tand summarize';
  const parsed = AdaptiveOperationSchema.parse({
    ...revise,
    reason,
    tasks: [{ ...task, inputs: [{ id: 'file', kind: 'file', path }] }],
  });
  expect(parsed).toMatchObject({ reason, tasks: [{ inputs: [{ path }] }] });
});
