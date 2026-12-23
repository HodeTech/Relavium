import { estimateTextTokens } from '@relavium/llm';

import type { ResolvedInstructionsConfig } from '../config/resolve.js';
import type { InstructionSource } from './discover.js';

const MIN_CUT_TOKENS = 200;
const CUT_MESSAGE_TOKENS = 40;
const COUNT = new Intl.NumberFormat('en-US');

export interface BudgetedInstruction {
  readonly source: InstructionSource;
  /** Reserved selection budget, including space for the cut marker. */
  readonly grant: number;
  /** Estimates of the retained file body, and of the body plus its cut marker. */
  readonly bodyTokens: number;
  readonly bodyLength: number;
  readonly textTokens: number;
  readonly shedPriority: number;
  readonly cut: boolean;
  readonly text: string;
}

export interface InstructionBudget {
  readonly parts: readonly BudgetedInstruction[];
  /** All files absent from the request, including those waiting on a parent. */
  readonly omitted: readonly InstructionSource[];
  readonly parentSkipped: readonly InstructionSource[];
  readonly footer: string | undefined;
  readonly tokens: number;
}

function selectionRank(source: InstructionSource): number {
  if (source.layer === 'local') return 0;
  if (source.layer === 'project') return 1;
  return 2;
}

function presentationRank(source: InstructionSource): number {
  if (source.layer === 'project') return 0;
  if (source.layer === 'local') return 2;
  return 1;
}

function ruleRank(source: InstructionSource): number {
  return source.layer === 'rules' ? 1 : 0;
}

function cutBody(text: string, tokens: number): string {
  // U1's estimator counts UTF-16 code units in blocks of four. Don't cut a surrogate pair.
  let boundary = Math.min(text.length, tokens * 4);
  const preceding = text.charCodeAt(boundary - 1);
  if (preceding >= 0xd800 && preceding <= 0xdbff) boundary -= 1;
  const whole = text.lastIndexOf('\n', boundary);
  return text.slice(0, whole <= 0 ? boundary : whole);
}

export function clipInstructionText(text: string, originalTokens: number, grant: number) {
  const cut = grant < originalTokens;
  const body = cut ? cutBody(text, Math.max(0, grant - CUT_MESSAGE_TOKENS)) : text;
  const bodyTokens = cut ? estimateTextTokens(body) : originalTokens;
  const clipped = cut
    ? `${body}\n[relavium: this file was cut after ${String(bodyTokens)} of ${String(originalTokens)} estimated tokens; the rest was not sent]`
    : body;
  return {
    text: clipped,
    textTokens: cut ? estimateTextTokens(clipped) : originalTokens,
    bodyTokens,
    bodyLength: body.length,
    cut,
  };
}

/** Select by proximity and render by specificity. Input order breaks ties for operator extras. */
export function budgetInstructions(
  sources: readonly InstructionSource[],
  config: Pick<ResolvedInstructionsConfig, 'maxTokens' | 'maxFileTokens'>,
): InstructionBudget {
  const selection = sources.toSorted(
    (a, b) => ruleRank(a) - ruleRank(b) || b.depth - a.depth || selectionRank(a) - selectionRank(b),
  );
  const parts: BudgetedInstruction[] = [];
  const omitted: InstructionSource[] = [];
  let remaining = config.maxTokens;
  // Includes can arrive before their parent or outlive its consent. Never reserve
  // tokens for an include until the matching parent has actually received a grant.
  const admitted = new Set<string>();
  const waiting = new Map<string, InstructionSource[]>();
  function admit(source: InstructionSource): void {
    if (source.includedFrom !== undefined) {
      const parent = source.rootKey + '\0' + source.includedFrom;
      if (!admitted.has(parent)) {
        const pending = waiting.get(parent) ?? [];
        pending.push(source);
        waiting.set(parent, pending);
        return;
      }
    }
    const grant = Math.min(source.tokens, config.maxFileTokens, remaining);
    const cut = grant < source.tokens;
    if (cut && grant < MIN_CUT_TOKENS) {
      omitted.push(source);
      return;
    }
    parts.push({
      source,
      grant,
      ...clipInstructionText(source.model.text, source.tokens, grant),
      shedPriority: parts.length,
    });
    remaining -= grant;
    const key = source.rootKey + '\0' + source.path;
    admitted.add(key);
    const children = waiting.get(key);
    if (children) {
      waiting.delete(key);
      for (const child of children) admit(child);
    }
  }
  for (const source of selection) admit(source);
  parts.sort(
    ({ source: a }, { source: b }) =>
      ruleRank(a) - ruleRank(b) || a.depth - b.depth || presentationRank(a) - presentationRank(b),
  );
  const orphaned = [...waiting.values()].flat();
  const notices: string[] = [];
  if (omitted.length)
    notices.push(
      `[relavium: ${String(omitted.length)} more instruction files were not sent because the ${COUNT.format(config.maxTokens)}-token budget was reached: ${omitted.map(({ modelLabel }) => modelLabel).join(', ')}]`,
    );
  if (orphaned.length)
    notices.push(
      `[relavium: skipped includes because their parent instructions were not sent: ${orphaned.map(({ modelLabel }) => modelLabel).join(', ')}]`,
    );
  return {
    parts: orderIncludes(parts),
    omitted: [...omitted, ...orphaned],
    parentSkipped: orphaned,
    footer: notices.length ? notices.join('\n') : undefined,
    tokens: config.maxTokens - remaining,
  };
}

function orderIncludes(parts: readonly BudgetedInstruction[]): readonly BudgetedInstruction[] {
  if (parts.every(({ source }) => source.includedFrom === undefined)) return parts;
  const children = new Map<string, BudgetedInstruction[]>();
  const top: BudgetedInstruction[] = [];
  for (const part of parts) {
    const from = part.source.includedFrom;
    if (from === undefined) {
      top.push(part);
      continue;
    }
    const key = part.source.rootKey + '\0' + from;
    const group = children.get(key) ?? [];
    group.push(part);
    children.set(key, group);
  }
  const ordered: BudgetedInstruction[] = [];
  const seen = new Set<BudgetedInstruction>();
  function append(part: BudgetedInstruction): void {
    if (seen.has(part)) return;
    seen.add(part);
    ordered.push(part);
    const source = part.source;
    for (const child of children.get(source.rootKey + '\0' + source.path) ?? []) append(child);
  }
  for (const part of top) append(part);
  return ordered;
}
