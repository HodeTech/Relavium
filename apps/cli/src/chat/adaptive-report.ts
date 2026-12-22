import { randomUUID } from 'node:crypto';
import {
  defineWorkflowDeliverable,
  DEFAULT_TOOL_RESULT_LIMITS,
  type AdaptiveAttempt,
  type AdaptiveSettlement,
  type RunWorkflowResult,
} from '@relavium/core';
import { ADAPTIVE_LIMITS, byCodeUnit, type AdaptivePlan } from '@relavium/shared';
import { z } from 'zod';
import { containsCredentialText } from '../providers/definition-text-safety.js';
import { untrustedSecretMaskRanges } from '../render/sanitize.js';
import type { AdaptiveEvidence } from './adaptive-evidence.js';

const text = z.string().trim().min(1).max(4000);
const id = z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/u);
const notes = z.array(text).max(32);
const question = z.object({ question: id, detail: text }).strict();
const discovery = z
  .object({
    examined: z.array(id).min(1).max(16),
    areas: z.array(z.object({ input: id, detail: text }).strict()).max(32),
    uncertainty: notes,
  })
  .strict();
const conclusion = z
  .object({
    observations: z
      .array(z.object({ source: id, detail: text }).strict())
      .min(1)
      .max(64),
    hypotheses: notes,
    disagreements: notes,
    uncertainty: notes,
    omissions: z.array(text).max(30),
  })
  .strict();
const exact = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && new Set(a).size === a.length && b.every((item) => a.includes(item));
export interface AcceptedReport {
  readonly task: AdaptiveAttempt;
  readonly text: string;
  readonly evidence: AdaptiveEvidence;
  readonly empty: boolean;
}
export interface ReportOutcome {
  readonly result: AdaptiveSettlement;
  readonly report?: AcceptedReport;
  readonly question?: string;
  readonly globalStop?: keyof typeof projectStops;
}

// Only fixed host explanations cross into Activity and the planner.
export const projectStops = {
  budget: 'Conversation budget reached. Review /cost before starting new work.',
  accounting:
    'Conversation accounting could not be verified. Check /cost before starting new work.',
  policy:
    'Workflow policy does not allow this pause. Review the workflow before starting new work.',
} as const;

export function assignmentPacket(
  task: AdaptiveAttempt,
  plan: AdaptivePlan,
  reports: ReadonlyMap<string, AcceptedReport>,
  gaps: readonly string[],
  guidance?: string,
  historical = false,
  parallelToolCalls = false,
) {
  const { assignment: a, answer } = task;
  const reviewFormat =
    a.role === 'synthesis'
      ? 'Return {observations:[{source:jobId,detail:string}],hypotheses:string[],disagreements:string[],uncertainty:string[],omissions:string[]}. Cite each report. Compare actual findings and record conflicting values even when individual reviewers did not label them as disagreements. Copy the supplied gap IDs exactly into omissions.'
      : 'Return {scope:jobId,examined:inputId[],conclusion:{kind:"findings",items:[{evidenceId:inputId,detail:string}]} OR {kind:"no-findings",basis:string},uncertainty:string[],omissions:inputId[]}. Examine each input with its read tool. Check exact wording, inclusive vs exclusive limits and line numbers including blank lines.';
  const format =
    a.role === 'scout'
      ? 'Inspect each exact input path once with its granted tool. For a single input, make just one call. Return only JSON. Example for one input with id root: {"examined":["root"],"areas":[{"input":"root","detail":"observed paths and review area"}],"uncertainty":[]}. Copy inputs[].id exactly, once each in examined. Each area.input must be an assigned ID, never a discovered path. Put actual paths in detail. Only an empty unfiltered directory listing permits zero areas.'
      : reviewFormat;
  const sources = [...a.dependsOn].sort(byCodeUnit).map((job) => {
    const report = reports.get(job);
    if (!report) throw new Error('Review missing evidence.');
    return { job, attempt: report.task.attempt, report: report.text };
  });
  const packet = JSON.stringify({
    format,
    ...(a.role === 'synthesis'
      ? {}
      : {
          reads:
            parallelToolCalls && a.inputs.length > 1
              ? 'Batch independent reads within the offered limits. Reserve a request for the report.'
              : 'Use one tool call per response. Reserve a request for the report.',
        }),
    ...(historical
      ? {
          history:
            'Project inputs changed. Earlier claims are historical only. Re-read the assigned inputs and cite only current evidence.',
        }
      : {}),
    ...(answer || a.role === 'synthesis'
      ? {}
      : {
          clarify: 'Instead, if blocked, return {question:short_lowercase_id,detail:string} once.',
        }),
    jobId: a.id,
    role: a.role,
    goal: plan.goal,
    instruction: a.instruction,
    inputs: a.inputs,
    coverage: plan.required.filter(
      (item) => a.role === 'scout' || a.role === 'synthesis' || a.covers.includes(item.id),
    ),
    ...(a.role === 'synthesis' ? { gaps } : {}),
    sources,
    answer,
    guidance,
  });
  if (
    Buffer.byteLength(packet) > ADAPTIVE_LIMITS.evidenceBytes ||
    untrustedSecretMaskRanges(packet).length
  )
    throw new Error('Review the size and content of the assignment.');
  return packet;
}

const failure = (reason: string): ReportOutcome => ({ result: { state: 'failed', reason } });
export function assessAssignment(
  task: AdaptiveAttempt,
  evidence: AdaptiveEvidence,
  result: RunWorkflowResult,
  gaps: readonly string[],
  entered: boolean,
): ReportOutcome {
  const node =
    result.status === 'refused' || result.status === 'queued'
      ? undefined
      : result.summary?.find((row) => row.nodeId === 'inspect');
  const proof = node?.evidence;
  const uncertain = proof?.send === 'unknown' || proof?.send === 'invoked' || (!proof && entered);
  const deliveryProblem = (): ReportOutcome | undefined => {
    const failureClass =
      result.status === 'failed' || result.status === 'refused' ? result.failureClass : undefined;
    if (failureClass === 'budget' || failureClass === 'accounting' || failureClass === 'policy')
      return {
        globalStop: failureClass,
        result: {
          state: uncertain ? 'unknown' : 'failed',
          reason:
            projectStops[failureClass] +
            (uncertain ? ' Delivery uncertain. Verify provider usage.' : ''),
        },
      };
    if (uncertain)
      return {
        result: {
          state: 'unknown',
          reason: 'Delivery uncertain. Verify provider usage before any new work.',
        },
      };
    if ((result.status === 'failed' && result.cancelled) || failureClass === 'cancelled')
      return { result: { state: 'cancelled', reason: 'Cancelled.' } };
    if (proof?.delivery === 'empty-collection')
      return failure('Empty report. Check the required fields before repair.');
    if (proof?.delivery === 'malformed')
      return failure('Invalid report format. Check the required fields before repair.');
    if (proof?.cause === 'response_call_limit')
      return failure('Too many calls. Split into batches of at most 16.');
    if (proof?.delivery === 'reasoning-only' || proof?.stopReason === 'length')
      return failure('No complete answer. Narrow the job or review the output allowance.');
    return undefined;
  };
  const problem = deliveryProblem();
  if (problem) return problem;
  if (
    result.status !== 'completed' ||
    node?.status !== 'completed' ||
    proof?.send !== 'received' ||
    proof.stopReason !== 'stop' ||
    proof.delivery !== 'structured' ||
    proof.stage !== 'generation' ||
    proof.cause
  )
    return failure(
      proof?.delivery === 'missing'
        ? 'Empty answer. Review one new attempt.'
        : 'No verified report. Check scope, format, tools and usage.',
    );
  const output = result.outputs['result'];
  const body = JSON.stringify(output);
  if (
    !body ||
    Buffer.byteLength(body) > ADAPTIVE_LIMITS.perTaskBytes ||
    // Leave space for a full job and coverage observation. Count escaped
    // report bytes inside the model-facing envelope.
    Buffer.byteLength(JSON.stringify(body)) > DEFAULT_TOOL_RESULT_LIMITS.maxBytes - 20 * 1024 ||
    untrustedSecretMaskRanges(body).length ||
    /(?:choice|adaptive|work)-[a-f0-9]{32}|[\p{Cc}\p{Cf}]|\\u00(?:0[0-8bcef]|1[0-9a-f]|7f)/iu.test(
      body,
    )
  )
    return failure('Report unavailable. Narrow the job and remove protected data.');
  const assessBody = (): ReportOutcome => {
    const { assignment: a } = task;
    const ask = question.safeParse(output);
    if (ask.success && !containsCredentialText(ask.data))
      return {
        result: { state: 'question', question: ask.data.question },
        question: ask.data.detail,
      };
    const required = a.inputs.map((item) => item.id);
    if (!exact(evidence.examined, required))
      return failure(
        'Incomplete inspection. Check file and directory targets and read the assigned inputs.',
      );
    let empty = false;
    if (a.role === 'scout') {
      const assessDiscovery = (): ReportOutcome | undefined => {
        const parsed = discovery.safeParse(output);
        if (!parsed.success)
          return failure(
            'Invalid discovery report. Return only examined, areas and uncertainty in the requested JSON format.',
          );
        if (
          !exact(parsed.data.examined, required) ||
          parsed.data.areas.some((area) => !required.includes(area.input))
        )
          return failure(
            'Use only the assigned input IDs in examined and areas. Put discovered paths in detail.',
          );
        if (
          (parsed.data.areas.length === 0) !== evidence.empty ||
          (evidence.empty && parsed.data.uncertainty.length)
        )
          return failure('Discovery did not establish review areas or a verified empty scope.');
        empty = evidence.empty;
        return undefined;
      };
      const problem = assessDiscovery();
      if (problem) return problem;
    } else if (a.role === 'synthesis') {
      const parsed = conclusion.safeParse(output);
      if (
        !parsed.success ||
        !exact([...new Set(parsed.data.observations.map((o) => o.source))], a.dependsOn) ||
        !exact(parsed.data.omissions, gaps)
      )
        return failure('Check sources and omitted work against the coverage list.');
    } else {
      const operationId = randomUUID();
      const expected = defineWorkflowDeliverable({
        kind: 'review',
        operationId,
        scope: a.id,
        required,
      });
      if (
        !expected?.assess(
          { operationId, status: 'completed', output, evidence: proof },
          evidence.examined.map((evidenceId) => ({ operationId, evidenceId, current: true })),
        ).usable
      )
        return failure('Check citations, scope and missing inputs.');
    }
    if (containsCredentialText(output)) return failure('Protected content in report.');
    return {
      result: { state: 'usable', bytes: Buffer.byteLength(body) },
      report: { task, evidence, empty, text: body },
    };
  };
  return assessBody();
}
