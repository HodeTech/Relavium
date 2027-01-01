/**
 * The readable text of the activity sheet's worker views: the operator-only chat flow and the recorded result.
 *
 * A transcript entry is bounded data, not a rendered document: an assistant message arrives as one string, a tool call as
 * `JSON.stringify(input)` and a result as the tool's output summary. Painting those strings one per row turned a file read
 * into one enormous escaped line. This module gives every entry a calm block — a short heading, blank space between
 * blocks, a two-column body indent and JSON flattened into labelled rows — so the words stay complete while the shape is
 * easy to scan.
 */
import {
  isUsageCoverageComplete,
  type DelegationSnapshot,
  type DelegationTranscriptEntry,
  type InlineWorkflowNodeReceipt,
  type WorkflowAttemptEvidence,
} from '@relavium/shared';
import { deliveryRemedy, readDetail } from '../render/workflow-remedy.js';

import type { InlineWorkflowSnapshot } from '../chat/inline-activity.js';

import { displayText } from '../delegation/worker-assignment.js';
import { clipLine } from '../render/tui/sheet-frame.js';
import { formatElapsed, formatWorkerCost } from '../render/notation.js';
import { sanitizeUntrusted } from '../render/sanitize.js';
import { flowLine } from '../render/tui/flow-text.js';
import { displayWidth } from '../render/tui/viewport.js';
import { wrapRows } from './frame-model.js';
import { POPUP_TEXT_COLUMNS, wrapHanging, wrapUsage } from './popup-text.js';

const WIDTH = POPUP_TEXT_COLUMNS;
const INDENT = '  ';
const LABEL_WIDTH = 7;

/** A scalar's text, or `undefined` when the value needs structure. `null` is a value a tool can return. */
function scalarText(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value === null) return 'null';
  return undefined;
}

function isRecord(value: unknown): value is { readonly [key: string]: unknown } {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/** One field's row: `label: value`, its continuation rows under the value. */
function field(label: string, value: string, indent: string, width: number): string[] {
  const lead = `${indent}${label.padEnd(Math.max(label.length + 1, LABEL_WIDTH))}`;
  return wrapHanging(
    `${lead}${sanitizeUntrusted(value).replace(/\s+/gu, ' ').trim() || 'none'}`,
    width,
    displayWidth(lead),
  );
}

/**
 * A block of prose: every source line wrapped under the same body indent, blank lines kept as one empty row.
 * The secret scrub runs on the whole source BEFORE wrapping, so a credential split across two report rows
 * cannot evade the per-row display scrub.
 */
function prose(text: string, indent = INDENT, width = WIDTH, host = false): string[] {
  return sanitizeUntrusted(text)
    .split('\n')
    .flatMap((line) => {
      if (line.trim() === '') return [''];
      return wrapHanging(
        `${indent}${(host ? line : flowLine(line)).trimEnd()}`,
        width,
        indent.length,
      );
    });
}

/** A nested JSON value as rows, without braces: a field per key, `-` per array item, prose for a long string. */
function valueLines(value: unknown, indent: string, width: number): string[] {
  const simple = scalarText(value);
  if (simple !== undefined) {
    if (simple.includes('\n')) return prose(simple, indent, width);
    return wrapHanging(`${indent}${flowLine(simple)}`, width, indent.length);
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return [`${indent}none`];
    return value.flatMap((item) => {
      const nested = valueLines(item, `${indent}${INDENT}`, width);
      const [first = '', ...rest] = nested;
      return [`${indent}- ${first.slice(indent.length + INDENT.length)}`, ...rest];
    });
  }
  if (!isRecord(value)) return prose(String(value), indent, width);
  const entries = Object.entries(value);
  if (entries.length === 0) return [`${indent}none`];
  return entries.flatMap(([key, child]) => fieldValueLines(key, child, indent, width));
}

/**
 * A labelled value: the label and value on one row when the label fits, otherwise the label on its own row
 * and the value under a small body indent. A key longer than the report must not push its continuation rows
 * past the right edge or hang them under a label that is not there.
 */
function labelled(key: string, value: string, indent: string, width: number): string[] {
  const label = flowLine(key);
  const lead = `${indent}${label}: `;
  if (displayWidth(lead) >= width)
    return [
      ...wrapHanging(`${indent}${label}:`, width, displayWidth(indent)),
      ...prose(value, `${indent}${INDENT}`, width),
    ];
  return wrapHanging(`${lead}${value}`, width, displayWidth(lead));
}

/** One key of an object: scalar fields on one row, nested objects under a header, scalar arrays on one row. */
function fieldValueLines(key: string, value: unknown, indent: string, width: number): string[] {
  const simple = scalarText(value);
  if (simple !== undefined)
    return simple.includes('\n')
      ? [
          ...wrapHanging(`${indent}${flowLine(key)}:`, width, displayWidth(indent)),
          ...prose(simple, `${indent}${INDENT}`, width),
        ]
      : labelled(key, flowLine(simple), indent, width);
  if (Array.isArray(value) && value.every((item) => scalarText(item) !== undefined)) {
    const joined = value.map((item) => scalarText(item) ?? '').join(', ');
    return labelled(key, joined === '' ? 'none' : flowLine(joined), indent, width);
  }
  return [
    ...wrapHanging(`${indent}${flowLine(key)}:`, width, displayWidth(indent)),
    ...valueLines(value, `${indent}${INDENT}`, width),
  ];
}

/** A tool call's arguments: one labelled row per key instead of the raw JSON object. */
function toolInputLines(text: string, width: number): string[] {
  if (text === '') return [];
  const value = parsed(text);
  if (value === undefined || !isRecord(value)) return prose(text, INDENT, width);
  const entries = Object.entries(value);
  if (entries.length === 0) return [];
  return entries.flatMap(([key, child]) => fieldValueLines(key, child, INDENT, width));
}

/**
 * A tool result's words: a single `content`/`output`/`result`/`text` string is the body itself (a read_file result is the file,
 * not a JSON wrapper around it); any other value keeps its keys as rows. Unparseable text is prose.
 */
function toolResultLines(text: string, ok: boolean, width: number): string[] {
  if (text === '') return [];
  const trimmed = text.trim();
  if (ok && /^(?:ok|okay|success|succeeded|done)$/iu.test(trimmed)) return [];
  if (!ok && /^(?:failed?|failure|error)$/iu.test(trimmed)) return [];
  const value = parsed(text);
  if (isRecord(value)) {
    const entries = Object.entries(value);
    const only = entries.length === 1 ? entries[0] : undefined;
    if (
      only !== undefined &&
      typeof only[1] === 'string' &&
      ['content', 'output', 'result', 'text', 'summary'].includes(only[0])
    )
      return prose(only[1], INDENT, width);
    if (entries.length === 0) return [];
    return entries.flatMap(([key, child]) => fieldValueLines(key, child, INDENT, width));
  }
  if (Array.isArray(value)) return valueLines(value, INDENT, width);
  if (typeof value === 'string') return prose(value, INDENT, width);
  return prose(text, INDENT, width);
}

/** One entry's block: its heading, then its body. */
function entryBlock(entry: DelegationTranscriptEntry, width: number): string[] {
  switch (entry.role) {
    case 'assistant':
      return ['Assistant', ...prose(entry.text, INDENT, width)];
    case 'tool':
      return [`→ ${flowLine(entry.toolId ?? 'tool')}`, ...toolInputLines(entry.text, width)];
    case 'tool_result':
      return [
        `← ${flowLine(entry.toolId ?? 'tool')} ${entry.ok === false ? 'failed' : 'ok'}`,
        ...toolResultLines(entry.text, entry.ok !== false, width),
      ];
    case 'question':
      return ['Question', ...prose(entry.text, INDENT, width)];
    case 'answer':
      return ['Answer', ...prose(entry.text, INDENT, width)];
    case 'notice':
      return ['Notice', ...prose(entry.text, INDENT, width)];
    case 'error':
      return ['Error', ...prose(entry.text, INDENT, width)];
  }
}

/** The old inline detail's bounded output: 24,000 characters, cut with the one ellipsis. */
function boundedLines(lines: readonly string[], maxChars = 24_000): string[] {
  const out: string[] = [];
  let used = 0;
  for (const line of lines) {
    const next = used + line.length + 1;
    if (next > maxChars) {
      out.push(`${line.slice(0, Math.max(1, maxChars - used - 1))}…`);
      break;
    }
    out.push(line);
    used = next;
  }
  return out;
}

/** Every block, one empty row between them and none at either end. */
function joinBlocks(blocks: readonly (readonly string[])[]): string[] {
  const out: string[] = [];
  for (const block of blocks) {
    if (block.length === 0 || (block.length === 1 && block[0] === '')) continue;
    if (out.length > 0) out.push('');
    out.push(...block);
  }
  return out;
}

/**
 * The worker's chat flow as readable blocks: the assistant's paragraphs under `Assistant`, calls under `→ tool` with their
 * arguments flattened, results under `← tool ok|failed` with a file's content as prose rather than one escaped JSON line.
 */
export function workerChatLines(
  entries: readonly DelegationTranscriptEntry[],
  width = WIDTH,
): readonly string[] {
  return joinBlocks(entries.map((entry) => entryBlock(entry, width)));
}

/** The word an inline run's status carries in its heading and summary. */
export function inlineWorkflowStatusWord(
  run: Pick<InlineWorkflowSnapshot, 'status' | 'projectPaused'> & { readonly workflowId?: string },
): string {
  if (run.status === 'failed') {
    if (run.workflowId === 'Project review · partial') return 'partial coverage';
    if (run.workflowId === 'Project review · interrupted') return 'interrupted';
  }
  switch (run.status) {
    case 'running':
      return run.projectPaused ? 'paused' : 'running';
    case 'completed':
      return 'completed';
    case 'failed':
      return 'failed';
    case 'cancelled':
      return 'cancelled';
  }
}

/** Mask the whole identifier before shortening it or folding it to a row. */
function receiptLabel(value: string): string {
  return clipLine(flowLine(displayText(value)), 128);
}

function attemptDetails(evidence: WorkflowAttemptEvidence): string[] {
  const { stage, send, cause, stopReason, delivery, requestEvidence, usageCoverage } = evidence;
  const deliveryWords = {
    missing: 'no answer',
    whitespace: 'blank answer',
    'reasoning-only': 'reasoning only',
    truncated: 'answer cut short',
    malformed: 'invalid answer',
    refused: 'answer refused',
    'empty-collection': 'empty collection',
    visible: 'visible answer',
    structured: 'structured answer',
    'tool-calls': 'tool calls',
  };
  const sendWords = {
    'not-invoked': 'provider not called',
    invoked: 'provider called, delivery unconfirmed',
    received: 'response received',
    unknown: 'send unknown',
  };
  const stopWords = {
    stop: 'normal stop',
    length: 'length limit',
    tool_use: 'tool use',
    content_filter: 'content filter',
    error: 'error',
  };
  const facts = ['Stage ' + stage, sendWords[send]];
  if (cause) {
    const limits = {
      response_call_limit: 'too many tool calls in one response',
      tool_limit: 'tool limit reached',
      round_limit: 'tool round limit reached',
      correction_limit: 'correction limit reached',
      deadline: 'deadline reached',
      route_admission_limit: 'check the price and token limits',
      route_request_limit: 'request exceeds the approved route limit',
      route_usage_limit: 'reported usage exceeds the approved route limit',
    };
    facts.push(limits[cause]);
  }
  if (stopReason) facts.push('Stop reason · ' + stopWords[stopReason]);
  else if (stage === 'generation' && send === 'received') facts.push('Finish unconfirmed');
  if (delivery) facts.push(deliveryWords[delivery]);
  if (requestEvidence) {
    const { effort, outputTokens } = requestEvidence;
    const cap =
      outputTokens === 'omitted' ? 'omitted' : outputTokens.toLocaleString('en-US') + ' tokens';
    facts.push('Requested effort ' + effort, 'output cap ' + cap);
  }
  if (usageCoverage) {
    facts.push(isUsageCoverageComplete(usageCoverage) ? 'Usage complete' : 'Usage unverified');
    if (usageCoverage.pendingInvocations)
      facts.push(String(usageCoverage.pendingInvocations) + ' pending');
    if (usageCoverage.unknownCalls) facts.push(String(usageCoverage.unknownCalls) + ' unknown');
  }
  return facts;
}

/** A retry classification describes the error. It never authorizes another request. */
function nextStep(node: InlineWorkflowNodeReceipt): string {
  const evidence = node.evidence;
  if (node.code === 'effect_needs_attention')
    return 'Verify the effect before taking any further action.';
  if (evidence?.cause === 'route_request_limit') return 'Shorten the prompt or lower max_tokens.';
  if (evidence?.cause === 'route_admission_limit')
    return 'Check connection pricing and token limits.';
  if (evidence?.cause === 'route_usage_limit') return 'Check reported usage before repeating work.';
  if (
    evidence?.send === 'invoked' ||
    evidence?.send === 'unknown' ||
    (evidence?.usageCoverage && !isUsageCoverageComplete(evidence.usageCoverage))
  )
    return 'Check provider usage before sending anything again.';
  const delivery = deliveryRemedy(evidence);
  if (delivery) return delivery;
  if (evidence?.deploymentIndex !== undefined && evidence.stage !== 'validation')
    return evidence.deploymentIndex === 0
      ? 'Review the primary model connection.'
      : 'Review the connection for fallback ' + String(evidence.deploymentIndex) + '.';
  return 'Review the task and any completed work before continuing.';
}

function failureDetails(node: InlineWorkflowNodeReceipt): string[] {
  const { attemptNumber, failure, status, code, stoppedBy } = node;
  const details: string[] = [];
  if (attemptNumber) details.push('attempt ' + String(attemptNumber));
  if (failure === 'independent') details.push('Independent failure');
  if (failure === 'unattributed') details.push('Cause unknown');
  if (failure === 'cancelled' && status !== 'cancelled' && code !== 'cancelled')
    details.push('Cancelled');
  if (code && code !== status) {
    const causes = {
      validation: 'Validation failed',
      context_overflow: 'Context window exceeded',
      content_filter: 'Content blocked',
      provider_auth: 'Provider authentication failed',
      provider_rate_limit: 'Provider rate limit reached',
      provider_unavailable: 'Provider unavailable',
      tool_denied: 'Tool denied',
      tool_failed: 'Tool failed',
      tool_unavailable: 'Tool unavailable',
      budget_exceeded: 'Budget exceeded',
      effect_needs_attention: 'Effect unconfirmed',
      run_timeout: 'Run timed out',
      turn_limit: 'Turn limit reached',
      cancelled: 'Cancelled',
      sandbox_error: 'Sandbox error',
      internal: 'Internal error',
    };
    details.push(causes[code]);
  }
  if (stoppedBy) {
    const stops = {
      'run-failure': 'Run failed',
      operator: 'Stopped by operator',
      timeout: 'Time limit reached',
      budget: 'Budget limit reached',
      accounting: 'Usage recording failed',
      pause: 'Run paused',
      unknown: 'Stop reason unknown',
    };
    details.push(stops[stoppedBy]);
  }
  return details;
}
function nodeLines(node: InlineWorkflowNodeReceipt, width: number): string[] {
  const { status, waitingFor, moreDependencies, lastTool, retryable, evidence } = node;
  const words = status === 'not-started' ? 'not started' : status;
  const lead = INDENT + words.padEnd(9) + ' ';
  const rows = wrapHanging(
    lead + receiptLabel(node.nodeId),
    width,
    Math.min(lead.length, width - 1),
  );
  const details = failureDetails(node);
  if (waitingFor?.length) details.push('Waiting for ' + waitingFor.map(receiptLabel).join(', '));
  if (moreDependencies)
    details.push(
      String(moreDependencies) +
        (moreDependencies === 1 ? ' more dependency' : ' more dependencies'),
    );
  if (evidence) details.push(...attemptDetails(evidence));
  const read = evidence && readDetail(evidence);
  if (read) details.push(read);
  if (lastTool && lastTool !== evidence?.verifiedRead)
    details.push('Last tool ' + receiptLabel(lastTool));
  if (retryable !== undefined) details.push(retryable ? 'Retryable error' : 'Error not retryable');
  if (details.length) rows.push(...wrapHanging(INDENT + INDENT + details.join(' · '), width, 4));
  return rows;
}

export function inlineNodeProgress(run: InlineWorkflowSnapshot): string {
  // Size-limited history may retain only the initiating failure. A history
  // note is prose, so never infer the original denominator from it.
  if (run.historyNote !== undefined)
    return (
      String(run.summary.length) + (run.summary.length === 1 ? ' node retained' : ' nodes retained')
    );
  const done = run.summary.filter((node) => node.status === 'completed').length;
  return `${String(done)}/${String(run.definition?.nodes.length ?? run.summary.length)} nodes`;
}

/** One coverage and cost statement for the report and its controls. */
export function inlineWorkflowSummary(run: InlineWorkflowSnapshot): string {
  const tokens =
    run.status === 'running' ? 'Usage pending' : activityTokens(run.tokens, run.usageComplete);
  return [
    inlineWorkflowStatusWord(run),
    inlineNodeProgress(run),
    formatElapsed(run.elapsedMs),
    tokens,
    run.status === 'running' ? 'Cost pending' : formatWorkerCost(run).full,
  ].join(' · ');
}

/** Show the initiating task ahead of other nodes, even if siblings settled first. */
export function inlineWorkflowReportLines(
  run: InlineWorkflowSnapshot,
  width = WIDTH,
): readonly string[] {
  const summary = inlineWorkflowSummary(run);
  const definition =
    run.definition === undefined
      ? []
      : [
          'Definition',
          `${INDENT}Agents`,
          ...(run.definition.agents.length === 0
            ? [`${INDENT}${INDENT}none`]
            : run.definition.agents.flatMap((agent) =>
                prose(
                  `${receiptLabel(agent.id)} · ${flowLine(agent.provider)}/${flowLine(agent.model)}${
                    agent.tools.length === 0
                      ? ' · no tools'
                      : ` · ${agent.tools.map(flowLine).join(', ')}`
                  }`,
                  `${INDENT}${INDENT}`,
                  width,
                  true,
                ),
              )),
          `${INDENT}Nodes`,
          ...(run.definition.nodes.length === 0
            ? [`${INDENT}${INDENT}none`]
            : run.definition.nodes.flatMap((node) =>
                prose(
                  `${receiptLabel(node.id)} · ${flowLine(node.type)}${
                    node.agentRef === undefined ? '' : ` · ${receiptLabel(node.agentRef)}`
                  }`,
                  `${INDENT}${INDENT}`,
                  width,
                  true,
                ),
              )),
          `${INDENT}Edges  ${String(run.definition.edgeCount)}`,
        ];
  const first = run.summary.find((node) => node.failure === 'initiating');
  const others = run.summary.filter((node) => node !== first);
  const nodes =
    first && !others.length
      ? []
      : [
          first ? 'Other nodes' : 'Nodes',
          ...(others.length === 0
            ? [INDENT + (run.status === 'running' ? 'none yet' : 'none recorded')]
            : others.flatMap((node) => nodeLines(node, width))),
        ];
  const outputs =
    run.outputs === undefined
      ? []
      : ['Outputs', ...boundedLines(valueLines(run.outputs, INDENT, width))];
  return joinBlocks([
    [...wrapRows(receiptLabel(run.workflowId), width), ...wrapUsage(summary, width)],
    ...(first
      ? [
          [
            'First failure',
            ...nodeLines(first, width),
            ...prose(nextStep(first), INDENT, width, true),
          ],
        ]
      : []),
    ...(run.historyNote === undefined
      ? []
      : [['Notice', ...prose(run.historyNote, INDENT, width)]]),
    ...(run.reason === undefined ? [] : [['Reason', ...prose(run.reason, INDENT, width)]]),
    nodes,
    ...(definition.length === 0 ? [] : [definition]),
    outputs,
  ]);
}

// These historical counters contain input and output only. They cannot
// establish a total including cache or prove that an earlier worker made no call.
export function activityTokens(
  tokens: DelegationSnapshot['tokens'],
  complete: boolean | undefined,
): string {
  const { input, output } = tokens;
  if (![input, output, input + output].every((n) => Number.isSafeInteger(n) && n >= 0))
    return 'Token total out of range';
  if (!complete && input === 0 && output === 0) return 'Token usage unverified';
  const text = input.toLocaleString('en-US') + ' in / ' + output.toLocaleString('en-US') + ' out';
  return complete ? text : text + ' known · token totals unverified';
}

/** A priced, completed worker may still have an unrecorded compaction.
 * The journal's price flag cannot vouch for token coverage. */
export function workerTokens(
  worker: DelegationSnapshot & { readonly usageComplete?: boolean },
): string {
  if (worker.status === 'starting' || worker.status === 'running') return 'Usage pending';
  return activityTokens(worker.tokens, worker.usageComplete === true);
}

function workerSummary(worker: DelegationSnapshot, status: string): string {
  return [
    status,
    formatElapsed(worker.elapsedMs),
    workerTokens(worker),
    formatWorkerCost(worker).full,
  ].join(' · ');
}

/** The worker's identity header, shared by its chat flow and its result so the two name the same state. */
export function workerSummaryLines(
  worker: DelegationSnapshot,
  status: string,
  width = WIDTH,
): readonly string[] {
  return [
    ...wrapRows(flowLine(worker.name), width),
    ...wrapUsage(workerSummary(worker, status), width),
  ];
}

/** The live host distinguishes its admission decision from actual child wiring.
 * Legacy records carry neither and keep their existing tools row. */
function grantFields(worker: DelegationSnapshot, width: number): string[] {
  const grant = worker.grant;
  if (!grant) return toolsField(worker.tools, width);
  const reasons = {
    excluded: 'outside worker permissions',
    depth: 'depth limit',
    no_relay: 'no question relay',
    not_granted: 'unavailable to parent',
    not_requested: 'not selected',
  };
  const lines = [
    ...field('Granted', grant.granted.join(', '), '', width),
    ...field('Wired', worker.wiredTools?.join(', ') ?? 'unavailable', '', width),
  ];
  for (const { tool, reason } of grant.omitted)
    lines.push(...field('Omitted', tool + ' · ' + reasons[reason], '', width));
  if (grant.unknown)
    lines.push(
      ...field(
        'Unknown',
        String(grant.unknown) +
          (grant.unknown === 1 ? ' unrecognized tool' : ' unrecognized tools'),
        '',
        width,
      ),
    );
  return lines;
}

/** The Tools row, or no row when the snapshot has no grant list. */
function toolsField(tools: readonly string[] | undefined, width: number): string[] {
  if (tools === undefined) return [];
  const text = tools.length === 0 ? 'none' : tools.join(', ');
  return field('Tools', text, '', width);
}

/**
 * The worker's recorded result as a short identity block, then Task, Question, Error and Result sections with the full,
 * wrapped words. The summary is `status · elapsed · spend · tokens` so the popup's own heading and this report agree.
 */
export function workerReportLines(
  worker: DelegationSnapshot,
  result: string | undefined,
  status: string,
  width = WIDTH,
): readonly string[] {
  return joinBlocks([
    workerSummaryLines(worker, status, width),
    [
      ...field('Agent', `${flowLine(worker.agentId)} (${worker.source})`, '', width),
      ...field('Worker', flowLine(worker.id), '', width),
      ...grantFields(worker, width),
    ],
    ['Task', ...prose(worker.task, INDENT, width)],
    ...(worker.question === undefined
      ? []
      : [['Question', ...prose(worker.question, INDENT, width)]]),
    ...(worker.error === undefined ? [] : [['Error', ...prose(worker.error, INDENT, width)]]),
    ...(result === undefined ? [] : [['Result', ...prose(result, INDENT, width)]]),
  ]);
}

/** The width the activity views wrap at; exported so a test can pin the layout without a terminal. */
export const ACTIVITY_TEXT_WIDTH = WIDTH;
