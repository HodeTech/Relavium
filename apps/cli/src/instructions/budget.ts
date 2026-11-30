import { estimateTextTokens } from '@relavium/llm';
import { sanitizeModelBoundText } from '@relavium/shared';

import type { ResolvedInstructionsConfig } from '../config/resolve.js';
import { redactSourceExcerpt } from '../render/sanitize.js';
import type { InstructionSource } from './discover.js';

const MIN_CUT_TOKENS = 200;
const CUT_MESSAGE_TOKENS = 40;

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
  readonly omitted: readonly InstructionSource[];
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

/** Render a bounded label, with a project directory named '~' kept relative. */
export function instructionLabel(source: Pick<InstructionSource, 'path' | 'layer'>): string {
  const label =
    source.layer !== 'global' && source.path.startsWith('~') ? `./${source.path}` : source.path;
  const chars = [...sanitizeModelBoundText(redactSourceExcerpt(label), { singleLine: true }).text];
  return chars.length <= 120 ? chars.join('') : `${chars.slice(0, 119).join('')}…`;
}

function cutBody(text: string, tokens: number): string {
  // U1's estimator counts UTF-16 code units in blocks of four. Don't cut a surrogate pair.
  let boundary = Math.min(text.length, tokens * 4);
  const preceding = text.charCodeAt(boundary - 1);
  if (preceding >= 0xd800 && preceding <= 0xdbff) boundary -= 1;
  const whole = text.lastIndexOf('\n', boundary);
  return text.slice(0, whole <= 0 ? boundary : whole);
}

/** Select by proximity and render by specificity. Input order breaks ties for operator extras. */
export function budgetInstructions(
  sources: readonly InstructionSource[],
  config: Pick<ResolvedInstructionsConfig, 'maxTokens' | 'maxFileTokens'>,
): InstructionBudget {
  const selection = sources.toSorted(
    (a, b) => b.depth - a.depth || selectionRank(a) - selectionRank(b),
  );
  const parts: BudgetedInstruction[] = [];
  const omitted: InstructionSource[] = [];
  let remaining = config.maxTokens;
  for (const source of selection) {
    const grant = Math.min(source.tokens, config.maxFileTokens, remaining);
    const cut = grant < source.tokens;
    if (cut && grant < MIN_CUT_TOKENS) {
      omitted.push(source);
      continue;
    }
    let text = source.model.text;
    let bodyLength = text.length;
    let bodyTokens = source.tokens;
    let textTokens = bodyTokens;
    if (cut) {
      const body = cutBody(text, grant - CUT_MESSAGE_TOKENS);
      bodyLength = body.length;
      bodyTokens = estimateTextTokens(body);
      text = `${body}\n[relavium: this file was cut after ${String(bodyTokens)} of ${String(source.tokens)} estimated tokens; the rest was not sent]`;
      textTokens = estimateTextTokens(text);
    }
    parts.push({
      source,
      grant,
      bodyTokens,
      bodyLength,
      textTokens,
      shedPriority: parts.length,
      cut,
      text,
    });
    remaining -= grant;
  }
  parts.sort(
    ({ source: a }, { source: b }) =>
      a.depth - b.depth || presentationRank(a) - presentationRank(b),
  );
  const footer =
    omitted.length === 0
      ? undefined
      : `[relavium: ${String(omitted.length)} more instruction files were not sent because the ${new Intl.NumberFormat('en-US').format(config.maxTokens)}-token budget was reached: ${omitted.map(instructionLabel).join(', ')}]`;
  return { parts, omitted, footer, tokens: config.maxTokens - remaining };
}
