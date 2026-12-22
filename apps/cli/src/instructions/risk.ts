import { estimateTextTokens } from '@relavium/llm';
import { sanitizeModelBoundText } from '@relavium/shared';

import type { ResolvedInstructionsConfig } from '../config/resolve.js';
import { addedInstructionCommand, findInstructionAddresses } from './detection-rules.js';
import type { InstructionSource } from './discover.js';
import type { SavedInstructionConsent } from './ledger-records.js';
import { diffInstructionLines, type InstructionLineDiff } from './line-diff.js';
import { decodeInstructionText } from './text.js';

const DAY_MS = 86_400_000;

export type InstructionRiskReason =
  | 'new'
  | 'invisible'
  | 'url'
  | 'command'
  | 'drift'
  | 'growth'
  | 'symlink'
  | 'age'
  | 'baseline_missing';

export type InstructionVerdict =
  | { readonly kind: 'trusted_by_flag' | 'notify_only' | 'approved' }
  | { readonly kind: 'skipped'; readonly reason: 'not_approved' }
  | {
      readonly kind: 'auto_accepted';
      readonly changed: number;
      readonly baselineId: string;
      readonly diff?: InstructionLineDiff;
    }
  | {
      readonly kind: 'needs_consent';
      readonly reasons: readonly InstructionRiskReason[];
      readonly diff?: InstructionLineDiff;
      readonly newTargets?: readonly string[];
      readonly approvedAt?: string;
    };

interface Evaluation {
  readonly mode: 'headless' | 'interactive' | 'trust_flag';
  readonly saved: SavedInstructionConsent | undefined;
  readonly now: number;
  readonly config: Pick<ResolvedInstructionsConfig, 'silentDriftLines' | 'reconfirmDays'>;
  readonly readBaseline: (hash: string) => Uint8Array | undefined;
  readonly catalogDescription?: {
    readonly current: string;
    readonly readPrior: (bytes: Uint8Array) => string | undefined;
  };
}

function additions(lines: readonly string[], changed: readonly number[], original: string) {
  const added = changed.map((index) => lines[index] ?? '').join('\n');
  const proposed = findInstructionAddresses(added);
  const old = proposed.size === 0 ? undefined : findInstructionAddresses(original);
  const newTargets = [...proposed].filter((address) => old?.has(address) !== true);
  const reasons: InstructionRiskReason[] = [];
  if (sanitizeModelBoundText(added).findings.length !== 0) reasons.push('invisible');
  if (newTargets.length > 0) reasons.push('url');
  if (addedInstructionCommand(lines, new Set(changed))) reasons.push('command');
  return { reasons, newTargets };
}

function addCatalogFindings(
  signals: ReturnType<typeof additions>,
  description: Evaluation['catalogDescription'],
  prior?: Uint8Array,
): ReturnType<typeof additions> {
  if (description === undefined) return signals;
  const previous = prior === undefined ? '' : (description.readPrior(prior) ?? '');
  if (previous === description.current) return signals;
  const decoded = additions([description.current], [0], previous);
  return {
    reasons: [...new Set([...signals.reasons, ...decoded.reasons])],
    newTargets: [...new Set([...signals.newTargets, ...decoded.newTargets])],
  };
}

export function evaluateInstruction(
  source: InstructionSource,
  evidence: Evaluation,
): InstructionVerdict {
  const { mode, saved, config } = evidence;
  if (mode === 'trust_flag') return { kind: 'trusted_by_flag' };
  const exact =
    saved?.approvals.some(
      ({ sha256, real }) => sha256 === source.sha256 && real === source.realDigest,
    ) === true;
  if (mode === 'headless')
    return exact ? { kind: 'approved' } : { kind: 'skipped', reason: 'not_approved' };
  if (source.layer === 'global') {
    if (source.includedFrom === undefined) return { kind: 'notify_only' };
    if (exact) return { kind: 'approved' };
    const lines = source.normalizedText.split('\n');
    const signals = additions(
      lines,
      lines.map((_, index) => index),
      '',
    );
    return {
      kind: 'needs_consent',
      reasons: ['new', ...signals.reasons],
      newTargets: signals.newTargets,
    };
  }

  const baseline = saved?.baseline;
  if (baseline === undefined) {
    const lines = source.normalizedText.split('\n');
    const signals = addCatalogFindings(
      additions(
        lines,
        lines.map((_, index) => index),
        '',
      ),
      evidence.catalogDescription,
    );
    return {
      kind: 'needs_consent',
      reasons: ['new', ...signals.reasons],
      newTargets: signals.newTargets,
    };
  }
  if (
    config.reconfirmDays > 0 &&
    evidence.now - Date.parse(baseline.ts) > config.reconfirmDays * DAY_MS
  ) {
    // Age decides before the comparison (ADR-0151). The comparison only
    // supplies disclosure for that prompt, never silent acceptance.
    const reasons: InstructionRiskReason[] = ['age'];
    if (baseline.real !== source.realDigest) reasons.push('symlink');
    if (baseline.sha256 === source.sha256)
      return { kind: 'needs_consent', reasons, approvedAt: baseline.ts };
    const changes = compareChanges(source, evidence, baseline.sha256);
    return {
      kind: 'needs_consent',
      approvedAt: baseline.ts,
      ...changes,
      reasons: [...reasons, ...(changes?.reasons ?? (['baseline_missing'] as const))],
    };
  }
  if (exact) return { kind: 'approved' };

  const exactAuto = saved?.autoAcceptances.findLast(
    ({ sha256, real }) => sha256 === source.sha256 && real === source.realDigest,
  );
  if (exactAuto !== undefined) {
    if (evidence.catalogDescription !== undefined) {
      const prior = evidence.readBaseline(baseline.sha256);
      if (prior === undefined) return { kind: 'needs_consent', reasons: ['baseline_missing'] };
      const { reasons, newTargets } = addCatalogFindings(
        { reasons: [], newTargets: [] },
        evidence.catalogDescription,
        prior,
      );
      if (reasons.length > 0) return { kind: 'needs_consent', reasons, newTargets };
    }
    return { kind: 'auto_accepted', changed: exactAuto.drift, baselineId: baseline.id };
  }
  if (
    baseline.real !== source.realDigest ||
    saved?.approvals.some(({ sha256 }) => sha256 === source.sha256) === true ||
    saved?.autoAcceptances.some(({ sha256 }) => sha256 === source.sha256) === true
  )
    return { kind: 'needs_consent', reasons: ['symlink'] };

  const changes = compareChanges(source, evidence, baseline.sha256);
  if (changes === undefined) return { kind: 'needs_consent', reasons: ['baseline_missing'] };
  const { reasons, diff } = changes;
  if (reasons.length !== 0 || diff.kind === 'unknown')
    return { kind: 'needs_consent', ...changes, approvedAt: baseline.ts };
  return { kind: 'auto_accepted', changed: diff.changed, baselineId: baseline.id, diff };
}

function compareChanges(source: InstructionSource, evidence: Evaluation, digest: string) {
  const { config } = evidence;
  const prior = evidence.readBaseline(digest);
  const previous = prior === undefined ? undefined : decodeInstructionText(prior);
  if (prior === undefined || previous === undefined) return undefined;
  const diff = diffInstructionLines(previous, source.normalizedText, config.silentDriftLines);
  const { reasons, newTargets } = addCatalogFindings(
    diff.kind === 'known'
      ? additions(diff.lines, diff.added, previous)
      : { reasons: [], newTargets: [] },
    evidence.catalogDescription,
    prior,
  );
  if (
    diff.kind === 'unknown' ||
    config.silentDriftLines === 0 ||
    diff.changed > config.silentDriftLines
  )
    reasons.push('drift');
  const previousTokens = estimateTextTokens(sanitizeModelBoundText(previous).text);
  if (
    source.bytes.length * 4 > prior.length * 5 ||
    (source.bytes.length >= prior.length && source.tokens - previousTokens > 1_500)
  )
    reasons.push('growth');
  return { reasons, diff, newTargets };
}
