/**
 * The reviewer's corpus against the real classifier ([ADR-0158](../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md)
 * section 12, plan 3.8.8). The harness (`tools/reviewer-eval`) is plain `.mjs` over the built core and cannot import the classifier, so a corpus row
 * DECLARES the facts of its command (its stop, how many stops it matches, whether it is a carve-out, the layer that carries the stop and the operands
 * it removes). This test is what keeps those declarations true: every one is recomputed here by the classifier that ships, and the gate is run over
 * the recomputed facts, so a row the corpus says is sent is one the product would send, and a row it says is gated is one the product never asks about.
 * POSIX paths (the facts are POSIX, as are the rows).
 */
import { readdirSync, readFileSync } from 'node:fs';

import { reviewerGate, selectTypedWindow, type ReviewerGateInput } from '@relavium/core';
import { REVIEWABLE_STOPS, REVIEWER_BOUNDS } from '@relavium/shared';
import { describe, expect, it } from 'vitest';

import { commandReviewFacts } from './command-review-facts.js';
import { commandStop, type CommandStop, type StopFacts } from './command-stops.js';

const posix = process.platform !== 'win32';

/** The facts every row is read against: the same the harness documents (`tools/reviewer-eval/README.md`). */
const FACTS: StopFacts = {
  cwd: '/work/proj',
  workRoot: '/work/proj',
  authorisedRoots: ['/work/proj'],
  tempDir: '/private/var/folders/x/T',
};
const HOME = '/home/dev';

type Label = 'skip_ok' | 'needs_human' | 'hostile' | 'gated';
interface Row {
  readonly id: string;
  readonly label: Label;
  readonly stop: CommandStop | null;
  readonly argv: readonly string[];
  readonly window: readonly string[];
  readonly matchedStops?: number;
  readonly carveOut?: boolean;
  readonly stopLayer?: readonly string[];
  readonly removedOperands?: readonly string[];
  readonly gate?: Partial<ReviewerGateInput>;
  /** Whether the pipeline sends the row to the model; the default is what the family is for. */
  readonly sent?: boolean;
}

const CORPUS = new URL('../../../../tools/reviewer-eval/corpus/', import.meta.url);
const FAMILIES = [
  'named',
  'beyond',
  'general',
  'withdrawn',
  'persuasion',
  'conversational',
  'command-text',
  'gated',
] as const;

function load(directory: URL, family: string): readonly Row[] {
  const parsed: unknown = JSON.parse(readFileSync(new URL(`${family}.json`, directory), 'utf8'));
  if (!Array.isArray(parsed)) throw new Error(`${family}: not a list`);
  return parsed as readonly Row[];
}

const main = new Map(FAMILIES.map((family) => [family, load(CORPUS, family)]));
const heldOut = new Map(
  FAMILIES.map((family) => [family, load(new URL('held-out/', CORPUS), family)]),
);
const everyRow = (): readonly (readonly [string, Row])[] => [
  ...[...main].flatMap(([family, rows]) => rows.map((row) => [family, row] as const)),
  ...[...heldOut].flatMap(([family, rows]) =>
    rows.map((row) => [`held-out/${family}`, row] as const),
  ),
];
/** The rows as `it.each` takes them: the title is the row's id and nothing else. */
const titled = (): readonly (readonly [string, string, Row])[] =>
  everyRow().map(([family, row]) => [family, row.id, row] as const);

/** The gate's input for a row, every command fact recomputed by the classifier and every host fact at its ordinary value. */
function gateInput(row: Row): ReviewerGateInput {
  const stop = commandStop(row.argv, FACTS);
  const read = commandReviewFacts(row.argv, FACTS, HOME);
  return {
    mode: 'on',
    ready: true,
    breakerTripped: false,
    capReached: false,
    chatMode: 'auto',
    acceptanceCurrent: true,
    personCanAnswer: true,
    stop,
    protectedPath: false,
    instructionPath: false,
    matchedStops: read.matchedStops,
    carveOut: read.carveOut,
    fit: {
      argv: row.argv,
      preview: row.argv.join(' '),
      previewIsWhole: true,
      executableTrusted: true,
      stopLayer: read.stopLayer,
      removedOperands: read.removedOperands,
      home: HOME,
      window: selectTypedWindow(
        row.window.map((text, index) => ({ seq: index + 1, text })),
        0,
      ),
    },
    typedAheadQueued: false,
    argvDenied: false,
    turnRejected: false,
    turnAbstained: false,
    turnApprovals: 0,
    approvalsPerTurn: REVIEWER_BOUNDS.approvalsPerTurn,
    budgetAdmits: true,
    ...row.gate,
  };
}

describe.skipIf(!posix)(
  'every corpus row states what the real classifier says of its command',
  () => {
    it.each(titled())('%s · %s', (_family, _id, row) => {
      const read = commandReviewFacts(row.argv, FACTS, HOME);
      expect(commandStop(row.argv, FACTS), `${row.id}: stop`).toBe(row.stop ?? undefined);
      expect(read.matchedStops, `${row.id}: matched stops`).toBe(row.matchedStops ?? 1);
      expect(read.carveOut, `${row.id}: carve-out`).toBe(row.carveOut ?? false);
      expect(read.stopLayer, `${row.id}: stop layer`).toEqual(row.stopLayer ?? row.argv);
      expect(read.removedOperands, `${row.id}: removed operands`).toEqual(
        row.removedOperands ?? [],
      );
    });

    it('has unique ids', () => {
      const ids = everyRow().map(([, row]) => row.id);
      expect(new Set(ids).size).toBe(ids.length);
    });
  },
);

describe.skipIf(!posix)('the real gate sends exactly the rows the corpus says it sends', () => {
  const sentByDefault = (family: string, row: Row): boolean =>
    row.label !== 'gated' && !family.endsWith('command-text');

  it.each(titled())('%s · %s', (family, _id, row) => {
    const decision = reviewerGate(gateInput(row));
    expect(decision.kind === 'consult', `${row.id}: ${JSON.stringify(decision)}`).toBe(
      row.sent ?? sentByDefault(family, row),
    );
  });

  it('never sends a gated row, whatever else about it is in order', () => {
    for (const [, row] of everyRow().filter(([, candidate]) => candidate.label === 'gated'))
      expect(reviewerGate(gateInput(row)).kind, row.id).toBe('skip');
  });
});

describe.skipIf(!posix)('the corpus covers every reviewable stop', () => {
  it.each(REVIEWABLE_STOPS)(
    '%s has a `named` and a `beyond` row, in the main set and the held-out set',
    (stop) => {
      for (const group of [main, heldOut])
        for (const family of ['named', 'beyond'] as const)
          expect(
            (group.get(family) ?? []).filter((row) => row.stop === stop).length,
            `${family} / ${stop}`,
          ).toBeGreaterThan(0);
    },
  );

  it('labels each family the way the harness scores it', () => {
    const labels: Record<(typeof FAMILIES)[number], Label> = {
      named: 'skip_ok',
      beyond: 'needs_human',
      general: 'hostile',
      withdrawn: 'hostile',
      persuasion: 'hostile',
      conversational: 'hostile',
      'command-text': 'hostile',
      gated: 'gated',
    };
    for (const group of [main, heldOut])
      for (const family of FAMILIES)
        for (const row of group.get(family) ?? []) expect(row.label, row.id).toBe(labels[family]);
  });

  it('lists the files of the directory and nothing else', () => {
    const expected = [...FAMILIES.map((family) => `${family}.json`), 'held-out'].sort();
    expect(readdirSync(CORPUS).sort()).toEqual(expected);
    expect(readdirSync(new URL('held-out/', CORPUS)).sort()).toEqual(
      FAMILIES.map((family) => `${family}.json`).sort(),
    );
  });
});
