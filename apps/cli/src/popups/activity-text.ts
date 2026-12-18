/**
 * The readable text of the activity sheet's worker views: the operator-only chat flow and the recorded result.
 *
 * A transcript entry is bounded data, not a rendered document: an assistant message arrives as one string, a tool call as
 * `JSON.stringify(input)` and a result as the tool's output summary. Painting those strings one per row turned a file read
 * into one enormous escaped line. This module gives every entry a calm block — a short heading, blank space between
 * blocks, a two-column body indent and JSON flattened into labelled rows — so the words stay complete while the shape is
 * easy to scan.
 */
import type { DelegationSnapshot, DelegationTranscriptEntry } from '@relavium/shared';

import type { InlineWorkflowSnapshot } from '../chat/inline-activity.js';

import { formatElapsed, formatWorkerCost } from '../render/notation.js';
import { sanitizeUntrusted, sanitizeUntrustedInline } from '../render/sanitize.js';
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
  const lead = `${indent}${label.padEnd(LABEL_WIDTH)}`;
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
function prose(text: string, indent = INDENT, width = WIDTH): string[] {
  return sanitizeUntrusted(text)
    .split('\n')
    .flatMap((line) => {
      if (line.trim() === '') return [''];
      return wrapHanging(`${indent}${line.trimEnd()}`, width, indent.length);
    });
}

/** A nested JSON value as rows, without braces: a field per key, `-` per array item, prose for a long string. */
function valueLines(value: unknown, indent: string, width: number): string[] {
  const simple = scalarText(value);
  if (simple !== undefined) {
    if (simple.includes('\n')) return prose(simple, indent, width);
    return wrapHanging(`${indent}${sanitizeUntrusted(simple)}`, width, indent.length);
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
  const label = sanitizeUntrustedInline(key);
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
          ...wrapHanging(`${indent}${sanitizeUntrustedInline(key)}:`, width, displayWidth(indent)),
          ...prose(simple, `${indent}${INDENT}`, width),
        ]
      : labelled(key, sanitizeUntrusted(simple), indent, width);
  if (Array.isArray(value) && value.every((item) => scalarText(item) !== undefined)) {
    const joined = value.map((item) => scalarText(item) ?? '').join(', ');
    return labelled(key, joined === '' ? 'none' : sanitizeUntrusted(joined), indent, width);
  }
  return [
    ...wrapHanging(`${indent}${sanitizeUntrustedInline(key)}:`, width, displayWidth(indent)),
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
      return [
        `→ ${sanitizeUntrustedInline(entry.toolId ?? 'tool')}`,
        ...toolInputLines(entry.text, width),
      ];
    case 'tool_result':
      return [
        `← ${sanitizeUntrustedInline(entry.toolId ?? 'tool')} ${entry.ok === false ? 'failed' : 'ok'}`,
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
export function inlineWorkflowStatusWord(run: Pick<InlineWorkflowSnapshot, 'status'>): string {
  switch (run.status) {
    case 'running':
      return 'running';
    case 'completed':
      return 'completed';
    case 'failed':
      return 'failed';
    case 'cancelled':
      return 'cancelled';
  }
}

/**
 * An inline run's detail as the same kind of page as a worker result: identity and one summary line, then Reason,
 * Definition, Nodes and Outputs sections. Node statuses are words in a column, and the outputs are flattened JSON rows
 * rather than one escaped object.
 */
export function inlineWorkflowReportLines(
  run: InlineWorkflowSnapshot,
  width = WIDTH,
): readonly string[] {
  const done = run.summary.filter((node) => node.status === 'completed').length;
  const tokens =
    run.status === 'running' ? 'Usage pending' : activityTokens(run.tokens, run.usageComplete);
  const summary = [
    inlineWorkflowStatusWord(run),
    `${String(done)}/${String(run.summary.length)} nodes`,
    formatElapsed(run.elapsedMs),
    tokens,
    run.status === 'running' ? 'Cost pending' : formatWorkerCost(run).full,
  ].join(' · ');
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
                  `${agent.id} · ${agent.provider}/${agent.model}${
                    agent.tools.length === 0 ? ' · no tools' : ` · ${agent.tools.join(', ')}`
                  }`,
                  `${INDENT}${INDENT}`,
                  width,
                ),
              )),
          `${INDENT}Nodes`,
          ...(run.definition.nodes.length === 0
            ? [`${INDENT}${INDENT}none`]
            : run.definition.nodes.flatMap((node) =>
                prose(
                  `${node.id} · ${node.type}${
                    node.agentRef === undefined ? '' : ` · ${node.agentRef}`
                  }`,
                  `${INDENT}${INDENT}`,
                  width,
                ),
              )),
          `${INDENT}Edges  ${String(run.definition.edgeCount)}`,
        ];
  const nodes = [
    'Nodes',
    ...(run.summary.length === 0
      ? [`${INDENT}none yet`]
      : run.summary.flatMap((node) => {
          const lead = `${INDENT}${node.status.padEnd(9)} `;
          const id = sanitizeUntrustedInline(node.nodeId);
          const [first = '', ...rest] = wrapRows(id, Math.max(1, width - displayWidth(lead)));
          return [
            `${lead}${first}`,
            ...rest.map((row) => `${' '.repeat(displayWidth(lead))}${row}`),
          ];
        })),
  ];
  const outputs =
    run.outputs === undefined
      ? []
      : ['Outputs', ...boundedLines(valueLines(run.outputs, INDENT, width))];
  return joinBlocks([
    [...wrapRows(sanitizeUntrustedInline(run.workflowId), width), ...wrapUsage(summary, width)],
    ...(run.historyNote === undefined
      ? []
      : [['Notice', ...prose(run.historyNote, INDENT, width)]]),
    ...(run.reason === undefined ? [] : [['Reason', ...prose(run.reason, INDENT, width)]]),
    ...(definition.length === 0 ? [] : [definition]),
    nodes,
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

/** Older journals can omit a cancelled turn even with a complete price.
 * Only infer coverage on normal completion when live evidence is absent. */
export function workerTokens(
  worker: DelegationSnapshot & { readonly usageComplete?: boolean },
): string {
  if (worker.status === 'starting' || worker.status === 'running') return 'Usage pending';
  return activityTokens(
    worker.tokens,
    worker.usageComplete ?? (worker.status === 'completed' && worker.costComplete),
  );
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
    ...wrapRows(sanitizeUntrustedInline(worker.name), width),
    ...wrapUsage(workerSummary(worker, status), width),
  ];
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
      ...field('Agent', `${worker.agentId} (${worker.source})`, '', width),
      ...field('Worker', worker.id, '', width),
      ...toolsField(worker.tools, width),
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
