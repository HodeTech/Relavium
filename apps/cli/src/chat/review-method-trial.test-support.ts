/** Fixed inputs for the optional method comparison. The caller owns
 * transport. Tests never acquire a connection or a credential here. */
import {
  AgentSession,
  ReviewRecord,
  createAbortController,
  type SessionStreamEvent,
} from '@relavium/core';
import { effortTiersFor, type LlmProvider, type LlmRequest } from '@relavium/llm';
import { AgentSchema, SessionContextSchema } from '@relavium/shared';
import { z } from 'zod';
import { activeBody } from '../skills/active.js';
import { captureReviewContext, reviewContextPort, type ReviewGuidance } from './review-guidance.js';
import { recommendReviewMethod } from './review-method.js';

export const tasks = [
  {
    subject: 'latency',
    clause: 'latency must be below 49 ms',
    probes: '48,49,50',
    expected: [true, false, false],
    selection: 'suggested',
  },
  {
    subject: 'capacity',
    clause: 'capacity must be at least 33 seats',
    probes: '32,33,34',
    expected: [false, true, true],
    selection: 'no-match',
  },
  {
    subject: 'margin',
    clause: 'margin must exceed 72 points',
    probes: '71,72,73',
    expected: [false, false, true],
    selection: 'conflict',
  },
  {
    subject: 'duration',
    clause: 'duration must not exceed 19 days',
    probes: '18,19,20',
    expected: [true, true, false],
    selection: 'no-match',
  },
] as const;
export const variants = ['mandatory', 'explicit', 'automatic', 'extra'] as const;
const triple = z.tuple([z.boolean(), z.boolean(), z.boolean()]);
export function gradeProbes(text: string, expected: readonly boolean[]) {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { complete: false, correct: 0 };
  }
  const decisions = triple.safeParse(parsed);
  if (!decisions.success) return { complete: false, correct: 0 };
  return {
    complete: true,
    correct: decisions.data.filter((value, i) => value === expected[i]).length,
  };
}
interface Trial {
  task: (typeof tasks)[number];
  variant: (typeof variants)[number];
  audience: ReviewGuidance['audience'];
  provider: LlmProvider;
  keyFor: () => string;
}
export async function runMethodTrial({ task, variant, audience, provider, keyFor }: Trial) {
  const reader = {};
  const record = new ReviewRecord({
    reader,
    objective: 'Review the three measurements.',
    current: () => true,
    supported: () => true,
    resolve: () => false,
    remaining: () => 1,
  });
  const source = (path: string, text: string, digit: string, skill = false) => {
    const name = skill ? 'bounds/SKILL.md' : path;
    return activeBody(
      {
        kind: skill ? 'skill' : 'nested_instruction',
        label: skill ? 'bounds' : path,
        layer: skill ? 'skill' : 'nested',
        path: name,
        ledgerPath: name,
        relPath: name,
        rootKey: skill ? path : 'project',
        sha256: digit.repeat(64),
        realDigest: digit.repeat(64),
      },
      text,
      4096,
    );
  };
  const rule = source('guide/AGENTS.md', 'Required rule: ' + task.clause, '1');
  const note = source('guide/sub/AGENTS.md', 'Repeated rule: ' + task.clause, '2');
  const chosen = source(
    'project',
    'Test equality first. Below and exceed are strict. At least and must not exceed include equality.',
    '3',
    true,
  );
  const other = source('operator', 'Excluded alternative procedure.', '4', true);
  const host: ReviewGuidance = {
    record,
    reader,
    audience,
    targets: ['guide'],
    active: { projection: () => [rule, note, chosen, other] },
    enabled: () => true,
    skills: () => true,
    instructions: () => true,
    memory: () => true,
    current: () => true,
    tools: [],
    windowTokens: 8192,
    reservedTokens: 1024,
    authorized: (_, owner) => owner === reader,
    method: (body) => ({
      body,
      audience,
      readOnly: true,
      description: body === chosen ? 'Check latency margin duration' : 'Check margin',
      requiredTools: task.subject === 'duration' ? ['read_file'] : [],
    }),
  };
  const suggestion = recommendReviewMethod(host, [task.subject]);
  const select = (body: typeof rule, mandatory = false) => ({
    body,
    mandatory,
    targets: host.targets,
    requiredTools: [],
  });
  const explicit = variant === 'explicit' || variant === 'extra';
  const method = explicit
    ? [select(chosen)]
    : variant === 'automatic' && suggestion.state === 'suggested'
      ? [suggestion.selection]
      : [];
  const view = captureReviewContext(host, [
    select(rule, true),
    ...method,
    ...(variant === 'extra' ? [select(note)] : []),
  ]);
  if (view.state !== 'ready') throw Error('Missing review context');
  const withMethod =
    task.subject !== 'duration' &&
    (explicit || (variant === 'automatic' && task.selection === 'suggested'));
  let sends = 0;
  const inspect = (request: LlmRequest) => {
    const user = JSON.stringify(request.messages.filter((m) => m.role === 'user'));
    const wire = JSON.stringify(request);
    if (
      ++sends !== 1 ||
      request.tools?.length ||
      request.model !== 'deepseek-flash' ||
      request.reasoningEffort !== 'off' ||
      request.maxTokens !== 96 ||
      !user.includes(rule.text) ||
      user.includes(chosen.text) !== withMethod ||
      user.includes(note.text) !== (variant === 'extra') ||
      wire.includes(other.text) ||
      request.system !== agent.system_prompt ||
      suggestion.state !== task.selection ||
      view.audience !== audience ||
      view.omitted.length !== Number(explicit && task.subject === 'duration') ||
      !view.current() ||
      view.project({}) !== undefined
    )
      throw Error('Unexpected method request');
  };
  const agent = AgentSchema.parse({
    id: 'reader',
    provider: provider.id,
    model: 'deepseek-flash',
    tools: [],
    max_tokens: 96,
    reasoning_effort: 'off',
    system_prompt:
      'Apply the required rule in the supplied data to the measurements in order. Return only a JSON array of three booleans. True means allowed.',
  });
  const events: SessionStreamEvent[] = [];
  const session = new AgentSession({
    agentRef: agent.id,
    agent,
    sessionId: 'method',
    context: SessionContextSchema.parse({ workingDir: '/fixture', fsScopeTier: 'sandboxed' }),
    deps: {
      ...reviewContextPort(view, reader, { ...agent, current: host.current }),
      resolveProvider: () => provider,
      // Wrapping stream would lose the native dispatch acknowledgement.
      preEgress: (info) => {
        const context = info.allowanceQuoteContext;
        if (context?.route !== 'text' || info.inputTokensEstimate > 4096)
          throw Error('Missing reader quote');
        inspect(context.request);
      },
      resolveEffortTiers: effortTiersFor,
      keyFor,
      tools: [],
      registry: {
        has: () => false,
        list: () => [],
        dispatch: () => Promise.reject(Error('Unexpected tool')),
      },
      reserveEffectTurnKey: () => 1,
      sleep: () => Promise.resolve(),
      newAbortController: createAbortController,
      emit: (e) => events.push(e),
    },
  });
  const timer = setTimeout(() => session.cancel(), 30000);
  try {
    session.start();
    await session.sendMessage('Measurements: ' + task.probes);
    const end = events.at(-1);
    const answer = events
      .filter((e) => e.type === 'agent:token')
      .map((e) => e.token)
      .join('');
    const charges = events.filter((e) => e.type === 'cost:updated');
    const charge = charges[0];
    const settled =
      sends === 1 &&
      charges.length === 1 &&
      charge?.priced === true &&
      end?.type === 'session:turn_completed' &&
      end.stopReason === 'stop' &&
      !end.error &&
      !end.deliveryUncertain &&
      charge.model === agent.model &&
      charge.costMicrocents > 0 &&
      charge.cumulativeCostMicrocents === charge.costMicrocents &&
      charge.attemptNumber === 1 &&
      charge.inputTokens > 0 &&
      charge.outputTokens > 0 &&
      !events.some((e) => e.type === 'cost:usage_disposition' || e.type === 'agent:tool_call');
    return {
      settled,
      calls: sends,
      selection: suggestion.state,
      withMethod,
      cost: charge?.costMicrocents ?? 0,
      input: charge?.inputTokens,
      output: charge?.outputTokens,
      cache: charge?.cacheReadTokens,
      ...gradeProbes(settled ? answer : '', task.expected),
    };
  } finally {
    clearTimeout(timer);
    session.cancel();
    record.close();
  }
}
