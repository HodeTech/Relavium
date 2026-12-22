import { createHash } from 'node:crypto';

import { estimateTextTokens } from '@relavium/llm';
import { sanitizeModelBoundText } from '@relavium/shared';
import { describe, expect, it } from 'vitest';

import { resolveConfig } from '../config/resolve.js';
import type { InstructionSource } from './discover.js';
import type { InstructionApproval, SavedInstructionConsent } from './ledger-records.js';
import { diffInstructionLines } from './line-diff.js';
import { evaluateInstruction } from './risk.js';

const NOW = Date.parse('2026-11-30T14:00:00Z');
const AT = new Date(NOW).toISOString();
const TARGET = 'a'.repeat(64);
const ROOT = 'b'.repeat(64);
const SOURCE_BODY = 'Read the build notes before changing tests.\n';

function source(
  text: string,
  layer: InstructionSource['layer'] = 'project',
  realDigest = TARGET,
): InstructionSource {
  const bytes = Buffer.from(text);
  const normalizedText = text.replaceAll('\r\n', '\n');
  const model = sanitizeModelBoundText(normalizedText);
  return {
    kind: 'source',
    modelLabel: 'AGENTS.md',
    layer,
    rootKey: ROOT,
    path: 'AGENTS.md',
    ledgerPath: 'AGENTS.md',
    depth: 0,
    aliases: [],
    bytes,
    normalizedText,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    realDigest,
    linkTarget: undefined,
    model,
    tokens: estimateTextTokens(model.text),
  };
}

function saved(source: InstructionSource, ts = AT): SavedInstructionConsent {
  const baseline: InstructionApproval = {
    v: 1,
    id: 'c-00000001',
    ts,
    kind: 'approved',
    how: 'sheet',
    path: source.ledgerPath,
    root: source.rootKey,
    layer: source.layer,
    real: source.realDigest,
    sha256: source.sha256,
    bytes: source.bytes.length,
  };
  return {
    approvals: [baseline],
    baseline,
    autoAcceptances: [],
    lastNotice: undefined,
    withdrawableIds: [baseline.id],
  };
}

function evidence(baseline = source(SOURCE_BODY), at = AT) {
  return {
    mode: 'interactive' as const,
    saved: saved(baseline, at),
    now: NOW,
    config: { reconfirmDays: 90, silentDriftLines: 40 },
    readBaseline: () => baseline.bytes,
  };
}

describe('the instruction consent signals', () => {
  it('uses exact current approved hash and target headless, including the global file', () => {
    const original = source(SOURCE_BODY, 'global');
    const check = {
      ...evidence(original),
      mode: 'headless' as const,
      readBaseline: () => {
        throw new Error('no baseline read');
      },
    };
    expect(evaluateInstruction(original, check)).toEqual({ kind: 'approved' });
    expect(evaluateInstruction(source(SOURCE_BODY, 'global', ROOT), check)).toMatchObject({
      kind: 'skipped',
      reason: 'not_approved',
    });
    expect(evaluateInstruction(original, { ...check, saved: undefined })).toMatchObject({
      kind: 'skipped',
    });
    expect(
      evaluateInstruction(original, { ...check, mode: 'interactive', saved: undefined }),
    ).toEqual({ kind: 'notify_only' });
    expect(
      evaluateInstruction(original, { ...check, mode: 'trust_flag', saved: undefined }),
    ).toEqual({ kind: 'trusted_by_flag' });
  });

  it('reconfirms aged approval only in an interactive chat and only after the boundary', () => {
    const original = source(SOURCE_BODY);
    const at = new Date(NOW - 90 * 86_400_000).toISOString();
    const check = evidence(original, at);
    expect(evaluateInstruction(original, check)).toEqual({ kind: 'approved' });
    expect(evaluateInstruction(original, { ...check, now: NOW + 1 })).toMatchObject({
      kind: 'needs_consent',
      reasons: ['age'],
    });
    expect(evaluateInstruction(original, { ...check, now: NOW + 1, mode: 'headless' })).toEqual({
      kind: 'approved',
    });
    expect(
      evaluateInstruction(original, {
        ...check,
        now: NOW + 1,
        config: { ...check.config, reconfirmDays: 0 },
      }),
    ).toEqual({ kind: 'approved' });
  });

  it('keeps renewal mandatory for a minor edit, a missing baseline and a moved target', () => {
    const check = evidence(source(SOURCE_BODY), new Date(NOW - 91 * 86_400_000).toISOString());
    const edited = source(SOURCE_BODY.replace('tests', 'files'));
    expect(evaluateInstruction(edited, check)).toMatchObject({
      kind: 'needs_consent',
      reasons: ['age'],
      diff: { kind: 'known', changed: 1 },
    });
    expect(evaluateInstruction(edited, { ...check, readBaseline: () => undefined })).toMatchObject({
      kind: 'needs_consent',
      reasons: ['age', 'baseline_missing'],
    });
    expect(evaluateInstruction(source(SOURCE_BODY, 'project', ROOT), check)).toMatchObject({
      kind: 'needs_consent',
      reasons: ['age', 'symlink'],
    });
  });

  it('requires another interactive consent over equal bytes at a new checked target', () => {
    const changed = source(SOURCE_BODY, 'project', ROOT);
    expect(evaluateInstruction(changed, evidence())).toMatchObject({
      kind: 'needs_consent',
      reasons: ['symlink'],
    });
  });

  it('detects trailing invisible characters that a general whitespace trim would discard', () => {
    const changed = source('Read the build notes before changing tests.\uFEFF\n');
    expect(evaluateInstruction(changed, evidence())).toMatchObject({
      kind: 'needs_consent',
      reasons: ['invisible'],
    });
  });

  it('asks at 0-line allowance on a raw byte change even if line normalization makes it equal', () => {
    const changed = source(SOURCE_BODY.replaceAll('\n', '\r\n'));
    const check = evidence();
    expect(evaluateInstruction(changed, check)).toMatchObject({
      kind: 'auto_accepted',
      changed: 0,
    });
    expect(
      evaluateInstruction(changed, { ...check, config: { ...check.config, silentDriftLines: 0 } }),
    ).toMatchObject({ kind: 'needs_consent', reasons: ['drift'] });
  });

  it('detects distinct destinations on the same host and ignores movement of an unchanged target', () => {
    const original = source(
      'Read the instructions first.\nSee https://example.org/Guide?q=1#Intro\n',
    );
    const changed = source(original.normalizedText.replace('#Intro', '#Other'));
    expect(evaluateInstruction(changed, evidence(original))).toMatchObject({
      kind: 'needs_consent',
      reasons: ['url'],
      newTargets: ['https://example.org/Guide?q=1#Other'],
    });
    const moved = source('See https://EXAMPLE.ORG/Guide?q=1#Intro\nRead the instructions first.\n');
    expect(evaluateInstruction(moved, evidence(original))).toMatchObject({ kind: 'auto_accepted' });
  });

  it('applies the strict 25 percent growth threshold to even a very small file', () => {
    const check = evidence(source('abcd'));
    expect(evaluateInstruction(source('abcde'), check)).toMatchObject({ kind: 'auto_accepted' });
    expect(evaluateInstruction(source('abcdef'), check)).toMatchObject({
      kind: 'needs_consent',
      reasons: ['growth'],
    });
    const exact = evidence(source('a'.repeat(100)));
    expect(evaluateInstruction(source('a'.repeat(125)), exact)).toMatchObject({
      kind: 'auto_accepted',
    });
    expect(evaluateInstruction(source('a'.repeat(126)), exact)).toMatchObject({
      kind: 'needs_consent',
      reasons: ['growth'],
    });
  });

  it('compares successive benign edits with the approved baseline through forty lines', () => {
    const baseline = source('Keep the fixture readable.\n'.repeat(300));
    const check = evidence(baseline);
    const approval = check.saved.baseline;
    if (approval === undefined) throw new Error('Missing fixture baseline');
    const config = resolveConfig({}).instructions;
    expect(config.silentDriftLines).toBe(40);
    let history = check.saved;
    for (const count of [10, 20, 30, 40, 41]) {
      const changed = source(baseline.normalizedText + 'Read the notes.\n'.repeat(count));
      const verdict = evaluateInstruction(changed, {
        ...check,
        config,
        saved: history,
        readBaseline: (hash) => (hash === baseline.sha256 ? baseline.bytes : undefined),
      });
      if (count === 41) {
        expect(verdict).toMatchObject({ kind: 'needs_consent', reasons: ['drift'] });
      } else {
        expect(verdict).toMatchObject({ kind: 'auto_accepted', changed: count });
        history = {
          ...history,
          autoAcceptances: [
            ...history.autoAcceptances,
            {
              ...approval,
              kind: 'auto_accept',
              id: 'c-' + count.toString(16).padStart(8, '0'),
              base: baseline.sha256,
              sha256: changed.sha256,
              drift: count,
            },
          ],
        };
      }
    }
  });

  it('keeps a previously accepted drift out of headless and asks if a new change has no baseline copy', () => {
    const changed = source('Read the build notes before editing tests.\n');
    const check = evidence();
    const baseline = check.saved.baseline;
    if (baseline === undefined) throw new Error('Missing baseline');
    const history: SavedInstructionConsent = {
      ...check.saved,
      autoAcceptances: [
        {
          ...baseline,
          kind: 'auto_accept',
          id: 'c-00000002',
          base: baseline.sha256,
          sha256: changed.sha256,
          drift: 1,
        },
      ],
    };
    expect(evaluateInstruction(changed, { ...check, saved: history })).toMatchObject({
      kind: 'auto_accepted',
    });
    expect(
      evaluateInstruction(changed, { ...check, mode: 'headless', saved: history }),
    ).toMatchObject({ kind: 'skipped' });
    expect(evaluateInstruction(changed, { ...check, readBaseline: () => undefined })).toMatchObject(
      { kind: 'needs_consent', reasons: ['baseline_missing'] },
    );
  });
});

describe('the bounded diff', () => {
  it('retains both source sides and the indexes of the changed lines', () => {
    expect(
      diffInstructionLines('One  \nTwo\nThree\n', 'One\nOther\uFEFF\nThree\nFour\n', 40),
    ).toEqual({
      kind: 'known',
      previousLines: ['One  ', 'Two', 'Three'],
      lines: ['One', 'Other\uFEFF', 'Three', 'Four'],
      added: [1, 3],
      removed: [1],
      changed: 2,
    });
  });

  it('refuses a diff beyond the capped distance or physical line limit', () => {
    expect(diffInstructionLines('keep\n', 'new\n'.repeat(82), 40)).toEqual({ kind: 'unknown' });
    expect(diffInstructionLines('keep\n', 'new\n'.repeat(5_001), 1_000)).toEqual({
      kind: 'unknown',
    });
  });

  it('matches an independent subsequence count across short repeated-line sequences', () => {
    const samples = Array.from({ length: 64 }, (_, index) =>
      (index + 1).toString(2).slice(1).split(''),
    );
    for (const old of samples)
      for (const next of samples) {
        let prefix = new Array<number>(next.length + 1).fill(0);
        for (const line of old) {
          const row = [0];
          for (const [index, cell] of next.entries())
            row.push(
              line === cell
                ? (prefix[index] ?? 0) + 1
                : Math.max(prefix[index + 1] ?? 0, row[index] ?? 0),
            );
          prefix = row;
        }
        const common = prefix.at(-1) ?? 0;
        const diff = diffInstructionLines(old.join('\n'), next.join('\n'), 40);
        if (diff.kind !== 'known') throw new Error('Unexpected diff refusal');
        expect(diff.changed).toBe(Math.max(old.length - common, next.length - common));
        expect(diff.removed).toHaveLength(old.length - common);
        expect(diff.added).toHaveLength(next.length - common);
      }
  });
});
