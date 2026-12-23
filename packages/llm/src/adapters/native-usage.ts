/** Presence-aware native accounting. Raw SDK objects never cross the evidence boundary. */
import {
  ownUsageEvidence,
  type KnownUsageQuantities,
  type UsageEvidence,
  type UsageEvidenceReason,
} from '@relavium/shared';
import type { LlmRequest, ProviderId } from '../types.js';
import { LlmProviderError, makeLlmError } from '../llm-error.js';

function field(value: unknown, key: string): unknown {
  if (typeof value !== 'object' || value === null) return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor !== undefined && 'value' in descriptor ? descriptor.value : undefined;
}

/** These bounds are independent of the split into disjoint billing categories. */
export function reportedOpenAiTokenBounds(raw: unknown, protocol: 'chat' | 'responses') {
  const input = protocol === 'chat' ? 'prompt' : 'input';
  const output = protocol === 'chat' ? 'completion' : 'output';
  const observation = new Observation();
  const inputDetails = field(raw, input + '_tokens_details');
  const outputDetails = field(raw, output + '_tokens_details');
  const cache = observation.count(field(inputDetails, 'cached_tokens'));
  const hit =
    protocol === 'chat' ? observation.count(field(raw, 'prompt_cache_hit_tokens')) : undefined;
  const miss =
    protocol === 'chat' ? observation.count(field(raw, 'prompt_cache_miss_tokens')) : undefined;
  const reportedInput = observation.count(field(raw, input + '_tokens'));
  return {
    grossInput: reportedInput,
    cacheHit: cache === undefined ? hit : Math.max(cache, hit ?? 0),
    cacheMiss: miss,
    input:
      reportedInput ??
      (miss !== undefined && (hit ?? cache) !== undefined
        ? observation.sum(miss, hit ?? cache ?? 0)
        : undefined),
    inputMinimum: Math.max(
      cache ?? 0,
      hit ?? 0,
      miss ?? 0,
      observation.count(field(inputDetails, 'audio_tokens')) ?? 0,
    ),
    output: observation.count(field(raw, output + '_tokens')),
    outputMinimum: Math.max(
      observation.count(field(outputDetails, 'reasoning_tokens')) ?? 0,
      observation.count(field(outputDetails, 'audio_tokens')) ?? 0,
    ),
    total: observation.count(field(raw, 'total_tokens')),
  };
}

class Observation {
  readonly known: KnownUsageQuantities = {};
  reason: UsageEvidenceReason | undefined;
  count(value: unknown): number | undefined {
    if (value === undefined || value === null) return undefined;
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
      this.reason = 'invalid_fields';
      return undefined;
    }
    return value;
  }
  checkContainer(value: unknown): void {
    if (value != null && (typeof value !== 'object' || Array.isArray(value)))
      this.reason = 'invalid_fields';
  }
  contradiction(): void {
    this.reason = 'contradictory_fields';
  }
  sum(a: number, b: number): number | undefined {
    return this.count(a + b);
  }
  finish(complete: boolean, authoritative = true): UsageEvidence {
    const { inputTokens, outputTokens, reasoningTokens } = this.known;
    if (
      reasoningTokens !== undefined &&
      outputTokens !== undefined &&
      reasoningTokens > outputTokens
    ) {
      delete this.known.reasoningTokens;
      this.contradiction();
    }
    if (
      complete &&
      authoritative &&
      this.reason === undefined &&
      inputTokens !== undefined &&
      outputTokens !== undefined
    ) {
      return ownUsageEvidence({
        kind: 'complete',
        usage: { ...this.known, inputTokens, outputTokens },
      });
    }
    const reason = this.reason ?? (authoritative ? 'missing_fields' : 'interrupted');
    return Object.keys(this.known).length > 0
      ? ownUsageEvidence({ kind: 'partial', known: this.known, reason })
      : ownUsageEvidence({ kind: 'missing', reason });
  }
}

export const missingUsage = (): UsageEvidence =>
  ownUsageEvidence({ kind: 'missing', reason: 'not_reported' });
export function interruptedUsage(evidence: UsageEvidence, authoritative: boolean): UsageEvidence {
  if (authoritative || evidence.kind !== 'complete') return evidence;
  const known = { ...evidence.usage };
  delete known.costMicrocents;
  return ownUsageEvidence({ kind: 'partial', known, reason: 'interrupted' });
}

export function contradictoryTerminalUsage(evidence: UsageEvidence): UsageEvidence {
  if (evidence.kind !== 'complete') return { ...evidence, reason: 'contradictory_fields' };
  const known = { ...evidence.usage };
  delete known.costMicrocents;
  return ownUsageEvidence({ kind: 'partial', known, reason: 'contradictory_fields' });
}

type TerminalUsageReport = KnownUsageQuantities & {
  readonly grossInput?: number;
  readonly totalTokens?: number;
  readonly candidateTokens?: number;
  readonly toolPromptTokens?: number;
};

export interface NativeUsageObservation {
  readonly evidence: UsageEvidence;
  readonly report: TerminalUsageReport | undefined;
}

function verifyOpenAiTotal(
  observation: Observation,
  counters: {
    readonly total: number | undefined;
    readonly gross: number | undefined;
    readonly cache: number | undefined;
    readonly regular: number | undefined;
    readonly output: number | undefined;
    readonly inputSubset: number;
    readonly outputSubset: number;
  },
): void {
  const { total, gross, cache, regular, output, inputSubset, outputSubset } = counters;
  const splitMinimum = observation.sum(cache ?? 0, regular ?? 0);
  if (splitMinimum === undefined) return;
  const fullSplit = cache !== undefined && regular !== undefined;
  const exactInput = gross ?? (fullSplit ? splitMinimum : undefined);
  if (
    (gross !== undefined && (splitMinimum > gross || (fullSplit && splitMinimum !== gross))) ||
    (exactInput !== undefined && inputSubset > exactInput) ||
    (output !== undefined && outputSubset > output)
  ) {
    observation.contradiction();
    return;
  }
  if (total === undefined) return;
  const input = exactInput ?? Math.max(splitMinimum, inputSubset);
  const minimum = observation.sum(input, output ?? outputSubset);
  if (
    minimum !== undefined &&
    (total < minimum || (exactInput !== undefined && output !== undefined && total !== minimum))
  )
    observation.contradiction();
}

/** Keep aggregate counters separate from the disjoint quantities used for charging. */
export function terminalOpenAiUsage(
  evidence: UsageEvidence,
  raw: unknown,
  protocol: 'chat' | 'responses',
): TerminalUsageReport | undefined {
  if (
    evidence.kind !== 'complete' &&
    (evidence.reason === 'invalid_fields' || evidence.reason === 'contradictory_fields')
  )
    return undefined;
  const prefix = protocol === 'responses' ? 'input' : 'prompt';
  const count = new Observation();
  const gross = count.count(field(raw, prefix + '_tokens'));
  const declaredCache = count.count(field(field(raw, prefix + '_tokens_details'), 'cached_tokens'));
  const output = count.count(
    field(raw, protocol === 'responses' ? 'output_tokens' : 'completion_tokens'),
  );
  const total = count.count(field(raw, 'total_tokens'));
  const known =
    evidence.kind === 'complete'
      ? evidence.usage
      : evidence.kind === 'partial'
        ? evidence.known
        : {};
  const cache = known.cacheReadTokens ?? declaredCache;
  const inputAudio = known.mediaUnits?.find(
    (entry) => entry.modality === 'audio' && entry.direction === 'input',
  )?.units;
  const outputAudio = known.mediaUnits?.find(
    (entry) => entry.modality === 'audio' && entry.direction === 'output',
  )?.units;
  verifyOpenAiTotal(count, {
    total,
    gross,
    cache,
    regular: known.inputTokens,
    output,
    inputSubset: inputAudio ?? 0,
    outputSubset: Math.max(known.reasoningTokens ?? 0, outputAudio ?? 0),
  });
  const grossInput =
    gross ??
    (known.inputTokens === undefined || cache === undefined
      ? undefined
      : count.sum(known.inputTokens, cache));
  const totalTokens =
    total ??
    (grossInput === undefined || output === undefined ? undefined : count.sum(grossInput, output));
  if (count.reason !== undefined) return undefined;
  const report = {
    ...known,
    ...(cache === undefined ? {} : { cacheReadTokens: cache }),
    ...(grossInput === undefined ? {} : { grossInput }),
    ...(totalTokens === undefined ? {} : { totalTokens }),
  };
  return Object.keys(report).length === 0 ? undefined : report;
}

/** A competing receipt needs at least one independently valid, disagreeing quantity. */
export function terminalUsageConflicts(
  before: TerminalUsageReport | undefined,
  after: TerminalUsageReport | undefined,
): boolean {
  if (before === undefined || after === undefined) return false;
  for (const meter of [
    'inputTokens',
    'outputTokens',
    'cacheReadTokens',
    'cacheWriteTokens',
    'reasoningTokens',
    'grossInput',
    'totalTokens',
    'candidateTokens',
    'toolPromptTokens',
  ] as const) {
    if (before[meter] !== undefined && after[meter] !== undefined && before[meter] !== after[meter])
      return true;
  }
  return (
    before.mediaUnits?.some((prior) =>
      after.mediaUnits?.some(
        (current) =>
          current.modality === prior.modality &&
          current.direction === prior.direction &&
          (current.unit !== prior.unit || current.units !== prior.units),
      ),
    ) ?? false
  );
}

type MediaCounters = NonNullable<KnownUsageQuantities['mediaUnits']>;

function missingMedia(before: MediaCounters, after: MediaCounters) {
  return before.filter(
    (prior) =>
      !after.some((next) => next.modality === prior.modality && next.direction === prior.direction),
  );
}

function mergeMedia(before: MediaCounters, after: MediaCounters) {
  return [...missingMedia(before, after), ...after];
}

/** Cumulative frames replace reported quantities, but incomplete frames cannot erase earlier observations. */
export function retainUsageObservation(
  previous: UsageEvidence,
  current: UsageEvidence,
): UsageEvidence {
  if (current.kind === 'complete' || previous.kind === 'missing') return current;
  const before = previous.kind === 'complete' ? previous.usage : previous.known;
  const after = current.kind === 'partial' ? current.known : {};
  const { costMicrocents, ...quantities } =
    previous.kind === 'complete'
      ? previous.usage
      : { ...previous.known, costMicrocents: undefined };
  void costMicrocents;
  const known: KnownUsageQuantities = { ...quantities, ...after };
  if (before.mediaUnits && after.mediaUnits)
    known.mediaUnits = mergeMedia(before.mediaUnits, after.mediaUnits);
  // Do not combine a newly observed subtotal with an older incompatible total (or vice versa).
  if (
    known.reasoningTokens !== undefined &&
    known.outputTokens !== undefined &&
    known.reasoningTokens > known.outputTokens
  ) {
    if (after.outputTokens === undefined) delete known.outputTokens;
    else delete known.reasoningTokens;
  }
  return ownUsageEvidence({ kind: 'partial', known, reason: current.reason });
}

function confirmedQuantities(evidence: UsageEvidence): KnownUsageQuantities | undefined {
  if (evidence.kind === 'complete') return evidence.usage;
  return evidence.kind === 'partial' ? evidence.known : undefined;
}

/** Only counters on a verified terminal or its footer can compete with another receipt.
 * A cumulative field retained for diagnostics must never acquire authority by accident. */
export class NativeStreamUsage {
  readonly #provider: ProviderId;
  #evidence = missingUsage();
  #confirmed: UsageEvidence | undefined;
  #report: TerminalUsageReport | undefined;

  constructor(provider: ProviderId) {
    this.#provider = provider;
  }

  get evidence(): UsageEvidence {
    return this.#evidence;
  }

  observe({ evidence: current, report }: NativeUsageObservation, final: boolean): void {
    if (!final) {
      this.#evidence = retainUsageObservation(this.#evidence, interruptedUsage(current, false));
      return;
    }
    const previous = this.#confirmed;
    const quantities = report ?? confirmedQuantities(current);
    if (previous !== undefined && terminalUsageConflicts(this.#report, quantities)) {
      this.#evidence = contradictoryTerminalUsage(previous);
      throw new LlmProviderError(
        makeLlmError({
          provider: this.#provider,
          kind: 'protocol',
          message: 'The provider changed final token usage.',
        }),
      );
    }
    // Keep aggregate-only fields even when the corresponding disjoint split
    // is incomplete. They can rule out a later receipt, never establish a price.
    const omitted = missingMedia(this.#report?.mediaUnits ?? [], quantities?.mediaUnits ?? []);
    if (quantities !== undefined) {
      this.#report = {
        ...this.#report,
        ...quantities,
        ...(omitted.length ? { mediaUnits: [...omitted, ...(quantities.mediaUnits ?? [])] } : {}),
      };
    }
    // An audio axis remains applicable across all subsequent usage footers.
    // A token-only fragment may preserve a token receipt, but must not certify
    // a media receipt while omitting one of its required axes.
    if (
      omitted.length === 0 &&
      (previous?.kind === 'complete' ||
        (previous?.kind === 'partial' && current.kind === 'missing'))
    )
      return;
    this.#confirmed = previous === undefined ? current : retainUsageObservation(previous, current);
    this.#evidence = retainUsageObservation(this.#evidence, current);
  }

  requireMedia(applicable: UsageApplicability): void {
    this.#evidence = requireMediaUsage(this.#evidence, applicable);
    if (this.#confirmed !== undefined)
      this.#confirmed = requireMediaUsage(this.#confirmed, applicable);
  }
}

/** Native media presence is accounting evidence even when content projection ignores the field. */
export function nativeFieldPresent(value: unknown, key: string): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor !== undefined && (!('value' in descriptor) || descriptor.value != null);
}

/** A malformed chat footer may still reveal output audio. Check the decoded
 * data without selecting a candidate or invoking content getters. */
export function hasChatAudio(choices: unknown): boolean {
  return (
    Array.isArray(choices) &&
    choices.some(
      (choice: unknown) =>
        nativeFieldPresent(field(choice, 'delta'), 'audio') ||
        nativeFieldPresent(field(choice, 'message'), 'audio'),
    )
  );
}

/** Newly observed media can invalidate completeness after the last native usage frame. */
export function requireMediaUsage(
  evidence: UsageEvidence,
  applicable: UsageApplicability,
): UsageEvidence {
  if (evidence.kind !== 'complete') return evidence;
  const media = evidence.usage.mediaUnits ?? [];
  const missing =
    applicable.unreportedMedia ||
    (applicable.inputAudio &&
      !media.some((entry) => entry.modality === 'audio' && entry.direction === 'input')) ||
    (applicable.outputAudio &&
      !media.some((entry) => entry.modality === 'audio' && entry.direction === 'output'));
  if (!missing) return evidence;
  const known = { ...evidence.usage };
  delete known.costMicrocents;
  return ownUsageEvidence({ kind: 'partial', known, reason: 'missing_fields' });
}

export interface UsageApplicability {
  readonly thinking?: boolean;
  readonly toolPrompt?: boolean;
  readonly inputAudio?: boolean;
  readonly outputAudio?: boolean;
  readonly unreportedMedia?: boolean;
}
/** Inline output has its own billing axis; an absent native counter is never invented. */
export function usageApplicability(req: LlmRequest, thinking = false): UsageApplicability {
  const inputAudio = req.messages.some((message) =>
    message.content.some((part) => part.type === 'media' && part.mimeType.startsWith('audio/')),
  );
  return {
    thinking,
    toolPrompt:
      (req.tools?.length ?? 0) > 0 ||
      req.providerOptions?.['tools'] !== undefined ||
      req.messages.some((message) => message.content.some((part) => part.type === 'tool_result')),
    inputAudio,
    outputAudio: req.outputModalities?.includes('audio') === true,
    unreportedMedia:
      req.outputModalities?.some((modality) => modality === 'image' || modality === 'video') ===
      true,
  };
}

/** Capture native aggregate counters before choices can change the native object.
 * Both projections use data descriptors and never invoke native accessors. */
export function chatUsageObservation(
  raw: unknown,
  deepseek: boolean,
  applicable: UsageApplicability,
): NativeUsageObservation {
  const evidence = openAiUsage(raw, deepseek, applicable);
  return { evidence, report: terminalOpenAiUsage(evidence, raw, 'chat') };
}

export function openAiUsage(
  raw: unknown,
  deepseek = false,
  applicable: UsageApplicability = {},
): UsageEvidence {
  if (raw === undefined || raw === null) return missingUsage();
  const o = new Observation();
  const gross = o.count(field(raw, 'prompt_tokens'));
  const details = field(raw, 'prompt_tokens_details');
  const outputDetails = field(raw, 'completion_tokens_details');
  o.checkContainer(raw);
  o.checkContainer(details);
  o.checkContainer(outputDetails);
  const alias = o.count(field(details, 'cached_tokens'));
  let hit = deepseek ? o.count(field(raw, 'prompt_cache_hit_tokens')) : alias;
  let miss = deepseek ? o.count(field(raw, 'prompt_cache_miss_tokens')) : undefined;
  let validSplit = true;
  if (deepseek && alias !== undefined) {
    if (hit !== undefined && hit !== alias) {
      o.contradiction();
      validSplit = false;
    } else hit = alias;
  }
  if (gross !== undefined && hit !== undefined && hit > gross) {
    o.contradiction();
    validSplit = false;
  }
  if (gross !== undefined && miss !== undefined && miss > gross) {
    o.contradiction();
    validSplit = false;
  }
  if (gross !== undefined && hit !== undefined && miss !== undefined && gross !== hit + miss) {
    o.contradiction();
    validSplit = false;
  }
  if (validSplit) {
    if (gross !== undefined && hit !== undefined && miss === undefined) miss = gross - hit;
    if (gross !== undefined && miss !== undefined && hit === undefined) hit = gross - miss;
    if (miss !== undefined) o.known.inputTokens = miss;
    if (hit !== undefined) o.known.cacheReadTokens = hit;
  }
  const output = o.count(field(raw, 'completion_tokens'));
  if (output !== undefined) o.known.outputTokens = output;
  const reasoning = o.count(field(outputDetails, 'reasoning_tokens'));
  if (reasoning !== undefined) o.known.reasoningTokens = reasoning;
  const inputAudio = o.count(field(details, 'audio_tokens'));
  const outputAudio = o.count(field(outputDetails, 'audio_tokens'));
  const media = [];
  if (inputAudio !== undefined)
    media.push({
      modality: 'audio' as const,
      direction: 'input' as const,
      units: inputAudio,
      unit: 'count' as const,
    });
  if (outputAudio !== undefined)
    media.push({
      modality: 'audio' as const,
      direction: 'output' as const,
      units: outputAudio,
      unit: 'count' as const,
    });
  if (media.length > 0) o.known.mediaUnits = media;
  verifyOpenAiTotal(o, {
    total: o.count(field(raw, 'total_tokens')),
    gross,
    cache: hit,
    regular: miss,
    output,
    inputSubset: inputAudio ?? 0,
    outputSubset: Math.max(reasoning ?? 0, outputAudio ?? 0),
  });
  return o.finish(
    validSplit &&
      hit !== undefined &&
      miss !== undefined &&
      (!applicable.thinking || reasoning !== undefined) &&
      (!applicable.inputAudio || inputAudio !== undefined) &&
      (!applicable.outputAudio || outputAudio !== undefined) &&
      !applicable.unreportedMedia,
  );
}

/** Keep the last trustworthy observation per cumulative field, without legitimizing a bad final frame. */
export class AnthropicUsageAccumulator {
  readonly #values: Record<string, unknown> = {};
  readonly #invalid = new Set<string>();
  observe(raw: unknown, authoritative: boolean): UsageEvidence {
    let currentOutputObserved = false;
    for (const key of [
      'input_tokens',
      'output_tokens',
      'cache_read_input_tokens',
      'cache_creation_input_tokens',
      'thinking_tokens',
    ]) {
      const value =
        key === 'thinking_tokens'
          ? field(field(raw, 'output_tokens_details'), key)
          : field(raw, key);
      if (value === undefined || value === null) continue;
      if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
        this.#invalid.add(key);
        continue;
      }
      this.#invalid.delete(key);
      if (key === 'output_tokens') currentOutputObserved = true;
      if (key === 'thinking_tokens')
        this.#values['output_tokens_details'] = { thinking_tokens: value };
      else this.#values[key] = value;
    }
    const evidence = anthropicUsage(this.#values, authoritative && currentOutputObserved);
    if (this.#invalid.size === 0) return evidence;
    if (evidence.kind === 'missing')
      return ownUsageEvidence({ kind: 'missing', reason: 'invalid_fields' });
    const known = evidence.kind === 'complete' ? evidence.usage : evidence.known;
    return ownUsageEvidence({ kind: 'partial', known, reason: 'invalid_fields' });
  }
}
/** OpenAI Responses reports cache and reasoning as subsets of its gross totals. */
export function responsesUsage(
  raw: unknown,
  authoritative = true,
  applicable: UsageApplicability = {},
): UsageEvidence {
  if (raw === undefined || raw === null) return missingUsage();
  const observation = new Observation();
  const input = observation.count(field(raw, 'input_tokens'));
  const output = observation.count(field(raw, 'output_tokens'));
  const inputDetails = field(raw, 'input_tokens_details');
  const outputDetails = field(raw, 'output_tokens_details');
  observation.checkContainer(raw);
  observation.checkContainer(inputDetails);
  observation.checkContainer(outputDetails);
  const cache = observation.count(field(inputDetails, 'cached_tokens'));
  const reasoning = observation.count(field(outputDetails, 'reasoning_tokens'));
  const total = observation.count(field(raw, 'total_tokens'));
  if (output !== undefined) observation.known.outputTokens = output;
  if (reasoning !== undefined) observation.known.reasoningTokens = reasoning;
  let disjoint = false;
  if (input === undefined && cache !== undefined) observation.known.cacheReadTokens = cache;
  if (input !== undefined && cache !== undefined) {
    if (cache > input) observation.contradiction();
    else {
      observation.known.inputTokens = input - cache;
      observation.known.cacheReadTokens = cache;
      disjoint = true;
    }
  }
  verifyOpenAiTotal(observation, {
    total,
    gross: input,
    cache,
    regular: observation.known.inputTokens,
    output,
    inputSubset: 0,
    outputSubset: reasoning ?? 0,
  });
  return observation.finish(
    disjoint &&
      (!applicable.thinking || reasoning !== undefined) &&
      !applicable.inputAudio &&
      !applicable.outputAudio &&
      !applicable.unreportedMedia,
    authoritative,
  );
}

export function anthropicUsage(raw: unknown, authoritative = true): UsageEvidence {
  if (raw === undefined || raw === null) return missingUsage();
  const o = new Observation();
  for (const [native, canonical] of [
    ['input_tokens', 'inputTokens'],
    ['output_tokens', 'outputTokens'],
    ['cache_read_input_tokens', 'cacheReadTokens'],
    ['cache_creation_input_tokens', 'cacheWriteTokens'],
  ] as const) {
    const value = o.count(field(raw, native));
    if (value !== undefined) o.known[canonical] = value;
  }
  const reasoning = o.count(field(field(raw, 'output_tokens_details'), 'thinking_tokens'));
  if (reasoning !== undefined) o.known.reasoningTokens = reasoning;
  return o.finish(
    o.known.cacheReadTokens !== undefined && o.known.cacheWriteTokens !== undefined,
    authoritative,
  );
}

export function geminiUsage(
  raw: unknown,
  applicable: UsageApplicability = {},
  authoritative = true,
): UsageEvidence {
  return geminiUsageObservation(raw, applicable, authoritative).evidence;
}

export function geminiUsageObservation(
  raw: unknown,
  applicable: UsageApplicability,
  authoritative = true,
): NativeUsageObservation {
  if (raw === undefined || raw === null) return { evidence: missingUsage(), report: undefined };
  const o = new Observation();
  const gross = o.count(field(raw, 'promptTokenCount'));
  const cached = o.count(field(raw, 'cachedContentTokenCount'));
  const candidates = o.count(field(raw, 'candidatesTokenCount'));
  const thoughts = o.count(field(raw, 'thoughtsTokenCount'));
  const tool = o.count(field(raw, 'toolUsePromptTokenCount'));
  if (cached !== undefined) o.known.cacheReadTokens = cached;
  if (thoughts !== undefined) o.known.reasoningTokens = thoughts;
  if (gross !== undefined && cached !== undefined) {
    if (cached > gross) {
      o.contradiction();
      delete o.known.cacheReadTokens;
    } else if (tool !== undefined || !applicable.toolPrompt) {
      const input = o.sum(gross - cached, tool ?? 0);
      if (input !== undefined) o.known.inputTokens = input;
    }
  }
  if (candidates !== undefined && (thoughts !== undefined || !applicable.thinking)) {
    const output = o.sum(candidates, thoughts ?? 0);
    if (output !== undefined) o.known.outputTokens = output;
  }
  return geminiReceipt(o, applicable, authoritative, {
    total: o.count(field(raw, 'totalTokenCount')),
    gross,
    cached,
    tool,
    candidates,
    thoughts,
  });
}

function geminiReceipt(
  observation: Observation,
  applicable: UsageApplicability,
  authoritative: boolean,
  counters: {
    readonly total: number | undefined;
    readonly gross: number | undefined;
    readonly cached: number | undefined;
    readonly tool: number | undefined;
    readonly candidates: number | undefined;
    readonly thoughts: number | undefined;
  },
): NativeUsageObservation {
  const { total, gross, cached, tool, candidates, thoughts } = counters;
  // The cache is included in the native prompt count. Tool prompts and
  // thinking are separate additive terms, unlike the OpenAI subset counters.
  const sum = observation.count(
    (gross ?? cached ?? 0) + (tool ?? 0) + (candidates ?? 0) + (thoughts ?? 0),
  );
  const exact =
    gross !== undefined &&
    (tool !== undefined || !applicable.toolPrompt) &&
    observation.known.outputTokens !== undefined;
  if (total !== undefined && sum !== undefined && (sum > total || (exact && sum !== total)))
    observation.contradiction();
  const evidence = observation.finish(
    !applicable.inputAudio && !applicable.outputAudio && !applicable.unreportedMedia,
    authoritative,
  );
  if (observation.reason !== undefined) return { evidence, report: undefined };
  const totalTokens = total ?? (exact ? sum : undefined);
  return {
    evidence,
    report: {
      ...confirmedQuantities(evidence),
      ...(gross === undefined ? {} : { grossInput: gross }),
      ...(totalTokens === undefined ? {} : { totalTokens }),
      ...(candidates === undefined ? {} : { candidateTokens: candidates }),
      ...(tool === undefined ? {} : { toolPromptTokens: tool }),
    },
  };
}
