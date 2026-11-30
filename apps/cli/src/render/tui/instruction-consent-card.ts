import { sanitizeModelBoundText } from '@relavium/shared';
import { scrubSecrets } from '@relavium/llm';

import type { InstructionConsentRequest } from '../../instructions/loader.js';
import type { InstructionSource } from '../../instructions/discover.js';
import type { InstructionLineDiff } from '../../instructions/line-diff.js';
import type { InstructionRiskReason } from '../../instructions/risk.js';
import { formatLineChanges } from '../notation.js';
import type { ChatKey } from './chat-input.js';
import { exitKey, legendRows, waitMark } from './legend.js';
import { scrubConsentText } from './run-card-model.js';
import {
  initialToolReview,
  reduceToolReviewKey,
  toolReviewPage,
  type ToolReviewState,
} from './tool-review-model.js';
import {
  createReviewDocument,
  type ReviewDocument,
  type ReviewPage,
} from './tool-review-projection.js';
import { displayWidth, fitColumns, wrapWords } from './viewport.js';

export interface InstructionCardState {
  readonly request: InstructionCardRequest;
  readonly screen: 'sheet' | 'disclosure' | 'text';
  readonly selected: number;
  readonly page: number;
  readonly inspected: ReadonlySet<string>;
  readonly textReview?: ToolReviewState;
  readonly textKind?: 'full' | 'changes';
}

interface InstructionCardQuestion {
  readonly name: string;
  readonly link: string | undefined;
  readonly size: number;
  readonly tokens: number;
  readonly tokensRead: number | undefined;
  readonly hidden: boolean;
  readonly findings: readonly string[];
  readonly reasons: readonly string[];
  readonly targets: readonly string[];
  readonly changes: string | undefined;
  readonly approvedAt: string | undefined;
  readonly previouslyApproved: boolean;
  readonly diffRows: readonly string[];
  readonly readText: () => ToolReviewState;
  readonly readChanges?: () => ToolReviewState;
}

export interface InstructionCardRequest {
  readonly questions: readonly InstructionCardQuestion[];
  readonly ledgerUnreadable: boolean;
}

export interface InstructionCardFrame {
  readonly rows: readonly string[];
  readonly keys: readonly string[];
  readonly required: readonly string[];
  readonly disclosed: string | undefined;
  readonly lastPage: number;
  readonly review?: ReviewPage;
}

const COUNT = new Intl.NumberFormat('en-US');
const MAX_SHEET_ROWS = 12;
const WHY: Readonly<Record<InstructionRiskReason, string>> = {
  new: 'new',
  invisible: 'hidden characters',
  url: 'new address',
  command: 'new command',
  drift: 'changed beyond the drift limit',
  growth: 'size increased',
  symlink: 'link target changed',
  age: 'approval needs renewal',
  baseline_missing: 'no copy to compare',
};
const FINDING_NAMES = {
  tag_removed: 'removed tag character',
  invisible_escaped: 'escaped invisible character',
  control_escaped: 'escaped control character',
  separator_escaped: 'escaped line separator',
  surrogate_escaped: 'escaped invalid Unicode unit',
} as const;

export function instructionDisplayText(text: string): string {
  return scrubConsentText(sanitizeModelBoundText(text, { singleLine: true }).text);
}

function displayPath(path: string): string {
  // The generic terminal scrub folds ordinary whitespace. Make ambiguous path
  // spacing visible for consent and keep literal backslashes distinguishable.
  return instructionDisplayText(
    path
      .replaceAll('\\', '\\\\')
      .replace(/^ +| +$| {2,}/gu, (spaces) => '\\u0020'.repeat(spaces.length)),
  );
}

function sourceName(source: InstructionSource): string {
  return displayPath(
    source.layer !== 'global' && source.path.startsWith('~') ? `./${source.path}` : source.path,
  );
}

export function instructionSize(bytes: number): string {
  return bytes < 1_024 ? `${COUNT.format(bytes)} bytes` : `${(bytes / 1_024).toFixed(1)} KB`;
}

export function instructionDiffCount(
  diff: Extract<InstructionLineDiff, { kind: 'known' }>,
): string {
  return formatLineChanges(diff.added.length, diff.removed);
}

export function instructionDiffRows(
  diff: Extract<InstructionLineDiff, { kind: 'known' }>,
): readonly string[] {
  const edits = [
    ...diff.removedLines.map(({ index, text }) => ({ index, text, mark: '-' })),
    ...diff.added.map((index) => ({ index, text: diff.lines[index] ?? '', mark: '+' })),
  ].sort((a, b) => a.index - b.index);
  return edits.map(
    ({ index, text, mark }) => `${String(index + 1)}  ${mark} ${instructionDisplayText(text)}`,
  );
}

function clip(text: string, width: number): string {
  return displayWidth(text) <= width ? text : `${fitColumns(text, Math.max(0, width - 1))}…`;
}

function findings(source: InstructionSource): readonly string[] {
  return source.model.findings.map((finding) => {
    const point =
      finding.codePoint === undefined
        ? ''
        : ` <U+${finding.codePoint.toString(16).toUpperCase().padStart(4, '0')}>`;
    const hidden =
      finding.hidden === undefined ? '' : ` · Spelled “${instructionDisplayText(finding.hidden)}”`;
    return `${COUNT.format(finding.count)} ${FINDING_NAMES[finding.kind]}${point} · line ${COUNT.format(finding.line)}${hidden}`;
  });
}

function disclosures(question: InstructionCardQuestion, width: number): readonly string[] {
  const lines = [`File ${question.name}`];
  if (question.link !== undefined) lines.push(`Resolves to ${question.link}`);
  if (question.reasons.length > 0) lines.push(`Why it asks: ${question.reasons.join(', ')}`);
  for (const target of question.targets) lines.push(`New address: ${target}`);
  lines.push(...question.findings);
  if (question.changes !== undefined)
    lines.push(`Since approval: ${question.changes}`, ...question.diffRows);
  return lines.flatMap((line) => wrapWords(line, width));
}

function prepareTextReview(
  name: string,
  fields: () => readonly { name: string; value: string }[],
): () => ToolReviewState {
  let document: ReviewDocument | undefined;
  return () => {
    document ??= createReviewDocument({
      kind: 'operation',
      target: name,
      fields: fields(),
    });
    return initialToolReview('details', undefined, document);
  };
}

function textScreen(
  card: InstructionCardState,
  selected = card.selected,
  view?: InstructionCardState['textKind'],
): InstructionCardState {
  const question = card.request.questions[selected];
  if (question === undefined) return { ...card, screen: 'disclosure', selected, page: 0 };
  if (view !== 'full' && question.readChanges !== undefined) {
    return {
      ...card,
      screen: 'text',
      selected,
      page: 0,
      textKind: 'changes',
      textReview: question.readChanges(),
    };
  }
  return {
    ...card,
    screen: 'text',
    selected,
    page: 0,
    textKind: 'full',
    textReview: question.readText(),
  };
}

function containsHiddenPath(source: InstructionSource): boolean {
  const values = source.linkTarget === undefined ? [source.path] : [source.path, source.linkTarget];
  return values.some(
    (value) => sanitizeModelBoundText(value, { singleLine: true }).findings.length > 0,
  );
}

/** The view store sees display material only. Raw consent snapshots stay with the loader. */
export function prepareInstructionCard(request: InstructionConsentRequest): InstructionCardRequest {
  return {
    ledgerUnreadable: request.ledgerUnreadable,
    questions: request.questions.map(({ source, verdict, tokensRead }) => {
      const name = sourceName(source);
      const diff = verdict.diff?.kind === 'known' ? verdict.diff : undefined;
      const diffRows = diff === undefined ? [] : instructionDiffRows(diff);
      return {
        name,
        link: source.linkTarget === undefined ? undefined : displayPath(source.linkTarget),
        size: source.bytes.length,
        tokens: source.tokens,
        tokensRead,
        hidden: source.model.findings.length > 0 || containsHiddenPath(source),
        findings: findings(source),
        reasons: verdict.reasons.map((reason) => WHY[reason]),
        targets: (verdict.newTargets ?? []).map(instructionDisplayText),
        changes: diff === undefined ? undefined : instructionDiffCount(diff),
        approvedAt: verdict.approvedAt,
        previouslyApproved: !verdict.reasons.includes('new'),
        diffRows,
        readText: prepareTextReview(name, () =>
          scrubSecrets(source.model.text)
            .split('\n')
            .map((line, index) => ({
              name: String(index + 1),
              value: instructionDisplayText(line),
            })),
        ),
        ...(diffRows.length === 0
          ? {}
          : {
              readChanges: prepareTextReview(name, () =>
                diffRows.map((row) => ({ name: 'change', value: row })),
              ),
            }),
      };
    }),
  };
}

/** The report's approval step uses the same scrubbed identity and findings as the consent sheet. */
export function instructionApprovalDisclosure(
  request: InstructionConsentRequest,
  width: number,
): readonly string[] {
  const question = prepareInstructionCard(request).questions[0];
  if (question === undefined) return [];
  return [
    ...disclosures({ ...question, diffRows: [] }, width),
    ...wrapWords(
      instructionSize(question.size) + ' · ' + COUNT.format(question.tokens) + ' estimated tokens',
      width,
    ),
  ];
}

export function openInstructionCard(request: InstructionCardRequest): InstructionCardState {
  return { request, screen: 'sheet', selected: 0, page: 0, inspected: new Set() };
}

function reviewRows(terminalRows: number): number {
  return Math.max(1, Math.min(16, terminalRows - 8));
}

function requiredPages(index: number, lineCount: number, rows: number): string[] {
  return Array.from(
    { length: Math.ceil(lineCount / rows) },
    (_, page) => `${String(index)}/${String(page)}`,
  );
}

export function projectInstructionCard(
  card: InstructionCardState,
  size: { readonly cols: number; readonly rows: number },
  locked: boolean,
  canCopy = false,
): InstructionCardFrame {
  const width = Math.max(1, Math.min(96, size.cols - 2));
  const bodyRows = reviewRows(size.rows);
  const questions = card.request.questions;
  const hasChanges = questions[card.selected]?.readChanges !== undefined;
  if (card.screen === 'text' && card.textReview !== undefined) {
    const page = toolReviewPage(card.textReview, width, bodyRows + 3, 3);
    const position = page?.position;
    const shown =
      position === undefined
        ? ''
        : ` · ${COUNT.format(position.above + 1)}–${COUNT.format(position.total - position.below)} of ${COUNT.format(position.total)}`;
    return {
      rows: [
        `Instruction ${card.textKind === 'changes' ? 'changes' : 'text'} · ${COUNT.format(card.selected + 1)}/${COUNT.format(questions.length)}${shown}`,
        ...(page?.rows ?? []),
      ],
      keys: legendRows(
        [
          { keys: 'Tab', verb: 'next file' },
          { keys: ['↑/↓', 'PgUp/PgDn'], verb: 'scroll' },
          ...(hasChanges
            ? [{ keys: 't', verb: card.textKind === 'changes' ? 'full text' : 'changes' }]
            : []),
          { keys: 'p', verb: 'file details' },
          ...(canCopy && page?.valid === true ? [{ keys: 'c', verb: 'copy page' }] : []),
        ],
        exitKey.step(['b', 'Esc']),
        width,
        displayWidth,
      ),
      required: [],
      disclosed: undefined,
      lastPage: 0,
      ...(page === undefined ? {} : { review: page }),
    };
  }
  if (card.screen !== 'sheet') {
    const question = questions[card.selected];
    const lines = question === undefined ? [] : disclosures(question, width);
    const lastPage = Math.max(0, Math.ceil(lines.length / bodyRows) - 1);
    const page = Math.min(lastPage, card.page);
    const rows = [
      `Instruction details · ${COUNT.format(card.selected + 1)}/${COUNT.format(questions.length)} · page ${COUNT.format(page + 1)}/${COUNT.format(lastPage + 1)}`,
      ...lines.slice(page * bodyRows, (page + 1) * bodyRows),
    ];
    return {
      rows,
      required: [],
      disclosed:
        question !== undefined && card.screen === 'disclosure'
          ? `${String(card.selected)}/${String(page)}`
          : undefined,
      lastPage,
      keys: legendRows(
        [
          { keys: 'Tab', verb: 'next file' },
          { keys: '↑/↓', verb: 'page' },
          { keys: 'p', verb: hasChanges ? 'read changes' : 'read text' },
        ],
        exitKey.step(['b', 'Esc']),
        width,
        displayWidth,
      ),
    };
  }

  const required: string[] = [];
  const only = questions.length === 1 ? questions[0] : undefined;
  const previouslyApproved = only?.previouslyApproved === true;
  const title =
    only === undefined
      ? `Read ${COUNT.format(questions.length)} instruction files from this project?`
      : previouslyApproved
        ? only.approvedAt === undefined
          ? 'Read this instruction file again?'
          : `${clip(only.name, Math.max(16, width - 16))} changed since you approved it on ${only.approvedAt.slice(0, 10)}. Read it again?`
        : 'Read this instruction file from this project?';
  const rows = [
    ...wrapWords(title, width),
    'Files give advice to this chat. They grant no permissions.',
    ...(previouslyApproved
      ? ['Approving replaces the approved text and resets the change count.']
      : [
          'Approving saves a fingerprint of each file here.',
          'A later change asks again only when it looks risky.',
        ]),
  ];
  if (card.request.ledgerUnreadable) rows.push('Saved approvals could not be read.');
  // Reserve two legend rows and one overflow row. Link targets of visible sources take their own row.
  const summaryLimit = Math.min(rows.length + 4, Math.max(2, size.rows - 5));
  let omitted = 0;
  const hidden = questions.some((question) => question.hidden);
  for (const [index, question] of questions.entries()) {
    const { name, size, tokens, tokensRead, changes, reasons } = question;
    const estimate = `~${COUNT.format(tokens)} tokens`;
    const read =
      tokensRead === undefined || tokensRead >= tokens ? '' : `, ${COUNT.format(tokensRead)} read`;
    const summary = `${name} · ${instructionSize(size)} · ${estimate}${read}`;
    const link = question.link === undefined ? undefined : `  Resolves to ${question.link}`;
    const needsRows = link === undefined ? 1 : 2;
    const shown = rows.length + needsRows <= summaryLimit;
    const tag = changes === undefined ? reasons[0] : `changed ${changes}`;
    const reason = tag === undefined ? '' : ` · ${tag}`;
    if (shown) {
      rows.push(clip(`${summary}${reason}`, width));
      if (link !== undefined) rows.push(clip(link, width));
    } else omitted += 1;
    if (
      !shown ||
      question.hidden ||
      displayWidth(name) >= width ||
      (link !== undefined && displayWidth(link) > width)
    ) {
      required.push(...requiredPages(index, disclosures(question, width).length, bodyRows));
    }
  }
  if (omitted !== 0) rows.push(`${COUNT.format(omitted)} more in the preview`);
  if (previouslyApproved && only.reasons.length > 0 && rows.length < MAX_SHEET_ROWS - 3)
    rows.push(clip(`It asks because: ${only.reasons.join(', ')}`, width));
  if (hidden) rows.push('Hidden characters are listed in the preview.');
  const pending = required.some((item) => !card.inspected.has(item));
  if (pending && rows.length < MAX_SHEET_ROWS - 3)
    rows.push('Review the listed details before approving.');
  const keys = legendRows(
    [
      ...(pending
        ? []
        : [
            {
              keys: 'Ctrl+Y',
              verb: hidden
                ? 'Approve anyway'
                : previouslyApproved
                  ? 'Approve the new text'
                  : 'Approve',
              ...waitMark(locked),
            },
          ]),
      { keys: 'Ctrl+N', verb: 'Skip this session' },
      {
        keys: 'v',
        verb: pending ? 'review details' : hasChanges ? 'read the changes' : 'read the text',
      },
    ],
    exitKey.decide('skips this session'),
    width,
    displayWidth,
  );
  return { rows, required, disclosed: undefined, lastPage: 0, keys };
}

export type InstructionKeyResult =
  | { readonly kind: 'approve' | 'skip' | 'interrupt' | 'foreign' | 'copy' }
  | { readonly kind: 'navigate'; readonly next: InstructionCardState };

export function reduceInstructionKey(
  card: InstructionCardState,
  frame: InstructionCardFrame | undefined,
  input: string,
  key: ChatKey,
): InstructionKeyResult {
  if (key.ctrl === true && key.meta !== true && input === 'c') return { kind: 'interrupt' };
  if (card.screen === 'sheet') {
    if (key.escape === true || (key.ctrl === true && key.meta !== true && input === 'n'))
      return { kind: 'skip' };
    if (key.ctrl === true && key.meta !== true && input === 'y') return { kind: 'approve' };
    if (key.ctrl !== true && key.meta !== true && input === 'v') {
      const pending = frame?.required.find((id) => !card.inspected.has(id));
      if (pending === undefined) return { kind: 'navigate', next: textScreen(card) };
      const [selected, page] = pending.split('/').map(Number);
      return {
        kind: 'navigate',
        next: { ...card, screen: 'disclosure', selected: selected ?? 0, page: page ?? 0 },
      };
    }
    return { kind: 'foreign' };
  }
  if (key.escape === true || (key.ctrl !== true && key.meta !== true && input === 'b'))
    return { kind: 'navigate', next: { ...card, screen: 'sheet', page: 0 } };
  if (key.ctrl === true || key.meta === true) return { kind: 'foreign' };
  if (key.tab === true) {
    const span = Math.max(1, card.request.questions.length);
    const selected = (card.selected + (key.shift === true ? span - 1 : 1)) % span;
    return {
      kind: 'navigate',
      next: card.screen === 'text' ? textScreen(card, selected) : { ...card, selected, page: 0 },
    };
  }
  if (input === 'p')
    return {
      kind: 'navigate',
      next: card.screen === 'text' ? { ...card, screen: 'disclosure', page: 0 } : textScreen(card),
    };
  if (card.screen === 'text' && card.textReview !== undefined) {
    if (input === 't' && card.request.questions[card.selected]?.readChanges !== undefined)
      return {
        kind: 'navigate',
        next: textScreen(card, card.selected, card.textKind === 'changes' ? 'full' : 'changes'),
      };
    const reviewed = reduceToolReviewKey(
      card.textReview,
      input,
      key,
      true,
      frame?.review,
      false,
      0,
    );
    if (reviewed.kind === 'copy') return { kind: 'copy' };
    return reviewed.kind === 'state' &&
      reviewed.state.screen === 'full' &&
      !reviewed.state.searching
      ? { kind: 'navigate', next: { ...card, textReview: reviewed.state } }
      : { kind: 'foreign' };
  }
  if (
    key.downArrow === true ||
    key.pageDown === true ||
    key.upArrow === true ||
    key.pageUp === true
  ) {
    const change = key.downArrow === true || key.pageDown === true ? 1 : -1;
    const page = Math.max(0, Math.min(frame?.lastPage ?? 0, card.page + change));
    return page === card.page ? { kind: 'foreign' } : { kind: 'navigate', next: { ...card, page } };
  }
  return { kind: 'foreign' };
}
