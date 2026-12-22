import {
  initialModels,
  modelReviewFrame,
  modelReviewKey,
  type ModelReviewState,
} from './model-review-card.js';
import { scrubSecrets } from '@relavium/llm';
import { sanitizeModelBoundText } from '@relavium/shared';

import type { InstructionConsentRequest } from '../../instructions/loader.js';
import type { InstructionSource } from '../../instructions/discover.js';
import { findInstructionAddresses } from '../../instructions/detection-rules.js';
import type { InstructionLineDiff } from '../../instructions/line-diff.js';
import type { InstructionRiskReason } from '../../instructions/risk.js';
import { formatLineChanges } from '../notation.js';
import { redactSourceExcerpt } from '../sanitize.js';
import type { ChatKey } from './chat-input.js';
import { plainFormInForce } from './glyphs.js';
import { clipLine } from './sheet-frame.js';
import {
  exitKey,
  legendItems,
  legendSeparator,
  renderedLegendRows,
  type LegendRender,
  waitMark,
} from './legend.js';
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
  readonly models?: ModelReviewState;
  readonly request: InstructionCardRequest;
  readonly screen: 'sheet' | 'disclosure' | 'text';
  readonly selected: number;
  readonly page: number;
  readonly inspected: ReadonlySet<string>;
  readonly textReview?: ToolReviewState;
  readonly textKind?: 'full' | 'changes';
}

const LAYERS: Record<InstructionSource['layer'], string> = {
  project: 'Project',
  local: 'Local override',
  extra: 'Explicit file',
  rules: 'Project rules',
  global: 'Global',
  skill: 'Skill',
  rule: 'Rule',
  nested: 'Nested',
};
interface InstructionCardQuestion {
  readonly origin: string;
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
  readonly renewal: boolean;
  readonly catalogGroup?: string;
  readonly detailLines?: readonly string[];
  readonly onDemand?: 'manual' | 'scoped';
  readonly shadowsGlobal?: boolean;
  readonly readText: () => ToolReviewState;
  readonly readChanges?: () => ToolReviewState;
}

export interface InstructionCardRequest {
  readonly projectReview?: import('../../chat/adaptive-project.js').AdaptiveReview;
  readonly modelReview?: import('../../delegation/worker-choices.js').ChoiceReview;
  readonly available?: InstructionConsentRequest['available'];
  readonly questions: readonly InstructionCardQuestion[];
  readonly ledgerUnreadable: boolean;
}

export interface InstructionCardFrame {
  readonly rows: readonly string[];
  readonly keys: readonly string[];
  readonly keyRows: readonly LegendRender[];
  readonly required: readonly string[];
  readonly disclosed: string | undefined;
  readonly lastPage: number;
  readonly review?: ReviewPage;
}

function instructionKeys(...args: Parameters<typeof renderedLegendRows>) {
  const keyRows = renderedLegendRows(...args);
  return { keyRows, keys: keyRows.map((row) => row.text) };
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
  return scrubConsentText(sanitizeModelBoundText(scrubSecrets(text), { singleLine: true }).text);
}

export function instructionDisplayPath(path: string): string {
  // Keep ambiguous spacing, stripped tags, and literal escape text distinguishable.
  return instructionDisplayText(
    redactSourceExcerpt(path)
      .replaceAll('\\', '\\\\')
      .replace(/^ +| +$| {2,}/gu, (spaces) => '\\u0020'.repeat(spaces.length))
      .replace(/[\u{E0000}-\u{E007F}]/gu, (tag) => `\\u{${tag.codePointAt(0)?.toString(16)}}`),
  );
}

function sourceName(source: InstructionSource): string {
  return instructionDisplayPath(
    source.layer !== 'global' && source.path.startsWith('~') ? `./${source.path}` : source.path,
  );
}

export function instructionSize(bytes: number): string {
  return bytes < 1_024 ? `${COUNT.format(bytes)} bytes` : `${(bytes / 1_024).toFixed(1)} KB`;
}

export function instructionDiffCount(
  diff: Extract<InstructionLineDiff, { kind: 'known' }>,
): string {
  return formatLineChanges(diff.added.length, diff.removed.length);
}

/** The raw and model bindings share LF line numbers. Escaping a control can hide a credential
 * from a scrub of the model text alone, so suppress the corresponding lines in that view. */
export function instructionModelPreview(
  source: InstructionSource,
  end = source.model.text.length,
): string {
  const model = redactSourceExcerpt(source.model.text, end);
  if (source.normalizedText === source.model.text) return model;
  const raw = redactSourceExcerpt(source.normalizedText);
  if (raw === source.normalizedText) return model;
  const originalLines = source.normalizedText.split('\n');
  const checkedLines = raw.split('\n');
  return model
    .split('\n')
    .map((line, index) =>
      line === '' || originalLines[index] === checkedLines[index] ? line : '[REDACTED]',
    )
    .join('\n');
}

export function instructionDiffRows(
  diff: Extract<InstructionLineDiff, { kind: 'known' }>,
): readonly string[] {
  const before = redactSourceExcerpt(diff.previousLines.join('\n')).split('\n');
  const current = redactSourceExcerpt(diff.lines.join('\n')).split('\n');
  const edits = [
    ...diff.removed.map((index) => ({ index, text: before[index] ?? '', mark: '-' })),
    ...diff.added.map((index) => ({ index, text: current[index] ?? '', mark: '+' })),
  ].sort((a, b) => a.index - b.index);
  return edits.map(
    ({ index, text, mark }) => `${String(index + 1)}  ${mark} ${instructionDisplayText(text)}`,
  );
}

function clip(text: string, width: number): string {
  return clipLine(text, width, plainFormInForce() ? '...' : '…');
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
  const separator = legendSeparator(plainFormInForce());
  const { tokens, tokensRead } = question;
  const estimate = `${instructionSize(question.size)}${separator}${COUNT.format(tokens)} estimated tokens`;
  const read =
    tokensRead === undefined || tokensRead >= tokens
      ? ''
      : `${separator}${COUNT.format(tokensRead)} at current limit`;
  const lines = [
    `File ${question.name}`,
    question.origin,
    ...question.findings,
    estimate + read,
    `Approval log${separator}~/.relavium/instruction-consent.ndjson`,
    'A risky change can require approval again. Withdraw in /context with [t].',
  ];
  lines.push(...(question.detailLines ?? []));
  if (read !== '') lines.push('The model used for a request can change the estimate.');
  if (question.link !== undefined) lines.push(`Resolves to ${question.link}`);
  if (question.reasons.length > 0) lines.push(`Why it asks: ${question.reasons.join(', ')}`);
  for (const target of question.targets) lines.push(`New address: ${target}`);
  if (question.changes !== undefined) lines.push(`Since approval: ${question.changes}`);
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

function pathFindings(source: InstructionSource): readonly string[] {
  const hasFindings = (value: string) =>
    sanitizeModelBoundText(value, { singleLine: true }).findings.length > 0;
  return [
    ...(hasFindings(source.path) ? ['The file path contains hidden characters.'] : []),
    ...(source.linkTarget !== undefined && hasFindings(source.linkTarget)
      ? ['The linked target contains hidden characters.']
      : []),
  ];
}

/** Project the card's display fields and defer scrubbed review document creation until inspection. */
export function prepareInstructionCard(request: InstructionConsentRequest): InstructionCardRequest {
  return {
    available: request.available,
    ledgerUnreadable: request.ledgerUnreadable,
    questions: request.questions.map(
      ({ source, verdict, tokensRead, catalog, onDemand, files }) => {
        const name = sourceName(source);
        const diff = verdict.diff?.kind === 'known' ? verdict.diff : undefined;
        const identityFindings = pathFindings(source);
        const targets = verdict.newTargets ?? [];
        const decoded =
          catalog === undefined
            ? undefined
            : sanitizeModelBoundText(catalog.description, { singleLine: true });
        const visibleTargets =
          targets.length === 0
            ? undefined
            : findInstructionAddresses(
                redactSourceExcerpt(source.normalizedText + '\n' + (catalog?.description ?? '')),
              );
        const detailLines = [
          ...(source.includedFrom === undefined
            ? []
            : ['Included from ' + instructionDisplayPath(source.includedFrom)]),
          ...(decoded === undefined
            ? []
            : ['Catalog description · ' + instructionDisplayText(decoded.text)]),
          ...(catalog?.shadowsGlobal === true ? ['This project skill shadows yours.'] : []),
          ...(files ?? []).map(
            (file) => (file.script ? 'Script · ' : 'File · ') + instructionDisplayPath(file.path),
          ),
        ];
        return {
          origin:
            source.includedFrom === undefined
              ? LAYERS[source.layer]
              : 'Included text · ' + LAYERS[source.layer],
          name,
          link:
            source.linkTarget === undefined ? undefined : instructionDisplayPath(source.linkTarget),
          size: source.bytes.length,
          tokens: source.tokens,
          tokensRead,
          hidden:
            source.model.findings.length > 0 ||
            identityFindings.length > 0 ||
            (decoded?.findings.length ?? 0) > 0,
          ...(catalog === undefined
            ? {}
            : {
                catalogGroup: instructionDisplayPath(catalog.group),
                shadowsGlobal: catalog.shadowsGlobal,
              }),
          ...(onDemand === undefined ? {} : { onDemand }),
          detailLines,
          findings: [...identityFindings, ...findings(source)],
          reasons: verdict.reasons.map((reason) => WHY[reason]),
          targets: [
            ...new Set(
              targets.map((target) =>
                visibleTargets?.has(target) === true
                  ? instructionDisplayText(target)
                  : '[REDACTED]',
              ),
            ),
          ],
          changes: diff === undefined ? undefined : instructionDiffCount(diff),
          approvedAt: verdict.approvedAt,
          previouslyApproved: !verdict.reasons.includes('new'),
          renewal:
            verdict.reasons.includes('age') &&
            verdict.diff === undefined &&
            !verdict.reasons.includes('baseline_missing'),
          readText: prepareTextReview(name, () =>
            [...(decoded === undefined ? [] : [decoded.text]), instructionModelPreview(source)]
              .join('\n')
              .split('\n')
              .map((line, index) => ({
                name: String(index + 1),
                value: instructionDisplayText(line),
              })),
          ),
          ...(diff === undefined || diff.changed === 0
            ? {}
            : {
                readChanges: prepareTextReview(name, () =>
                  instructionDiffRows(diff).map((row) => ({ name: 'change', value: row })),
                ),
              }),
        };
      },
    ),
  };
}

/** The report's approval step uses the same scrubbed identity and findings as the consent sheet. */
export function instructionApprovalDisclosure(
  request: InstructionConsentRequest,
  width: number,
): readonly string[] {
  const question = prepareInstructionCard(request).questions[0];
  if (question === undefined) return [];
  return disclosures(question, width);
}

export function openInstructionCard(request: InstructionCardRequest): InstructionCardState {
  return {
    request,
    ...(request.modelReview ? { models: initialModels() } : {}),
    screen: 'sheet',
    selected: 0,
    page: 0,
    inspected: new Set(),
  };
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
  const plain = plainFormInForce();
  const separator = legendSeparator(plain);
  const project = card.request.projectReview;
  if (project) {
    const perPage = Math.max(1, bodyRows - 1);
    const body = project.lines.flatMap((line) => wrapWords(instructionDisplayText(line), width));
    const pages = Math.max(1, Math.ceil(body.length / perPage));
    const page = Math.min(card.page, pages - 1);
    const required = Array.from({ length: pages }, (_, index) =>
      ['project', width, perPage, index].join('/'),
    );
    const ready = required.every((key) => card.inspected.has(key));
    const keyRows = [
      legendItems(
        [
          { keys: '←/→', verb: 'page' },
          { keys: 'Esc', verb: 'cancel' },
        ],
        plain,
      ),
      legendItems(
        ready
          ? [{ keys: 'Ctrl+Y', role: 'ok', verb: project.action, ...waitMark(locked) }]
          : [{ keys: '→', verb: 'review every page' }],
        plain,
      ),
    ];
    return {
      rows: [
        fitColumns(project.title + separator + String(page + 1) + ' / ' + String(pages), width),
        ...body.slice(page * perPage, (page + 1) * perPage),
      ],
      required,
      disclosed: required[page],
      lastPage: pages - 1,
      keyRows,
      keys: keyRows.map((row) => row.text),
    };
  }
  if (card.request.modelReview && card.models)
    return modelReviewFrame(card.request.modelReview, card, card.models, width, bodyRows, locked);
  const questions = card.request.questions;
  const hasChanges = questions[card.selected]?.readChanges !== undefined;
  if (card.screen === 'text' && card.textReview !== undefined) {
    const page = toolReviewPage(card.textReview, width, bodyRows + 3, 3);
    const position = page?.position;
    const pagePosition = () => {
      if (position === undefined) return '';
      return `${separator}${COUNT.format(position.above + 1)}${plain ? '-' : '–'}${COUNT.format(position.total - position.below)} of ${COUNT.format(position.total)}`;
    };
    const shown = pagePosition();
    return {
      rows: [
        `Instruction ${card.textKind === 'changes' ? 'changes' : 'text'}${separator}${COUNT.format(card.selected + 1)}/${COUNT.format(questions.length)}${shown}`,
        ...(page?.rows ?? []),
        ...(card.textReview.message === '' ? [] : [card.textReview.message]),
      ],
      ...instructionKeys(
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
        plain,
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
      `Instruction details${separator}${COUNT.format(card.selected + 1)}/${COUNT.format(questions.length)}${separator}page ${COUNT.format(page + 1)}/${COUNT.format(lastPage + 1)}`,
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
      ...instructionKeys(
        [
          { keys: 'Tab', verb: 'next file' },
          { keys: '↑/↓', verb: 'page' },
          { keys: 'p', verb: hasChanges ? 'read changes' : 'read text' },
        ],
        exitKey.step(['b', 'Esc']),
        width,
        displayWidth,
        plain,
      ),
    };
  }

  const required: string[] = [];
  const only = questions.length === 1 ? questions[0] : undefined;
  const previouslyApproved = only?.previouslyApproved === true;
  const consentTitle = () => {
    if (questions.some((question) => question.origin !== 'Project'))
      return 'Read these instructions?';
    if (only === undefined)
      return `Read ${COUNT.format(questions.length)} instruction files from this project?`;
    if (previouslyApproved) {
      if (only.renewal) return 'Approval is due for renewal. Read this file again?';
      if (only.approvedAt === undefined) return 'Read this instruction file again?';
      return `File changed since approval on ${only.approvedAt.slice(0, 10)}. Read it again?`;
    }
    return 'Read this instruction file from this project?';
  };
  const title = consentTitle();
  const rows = [
    ...wrapWords(title, width),
    'Files give advice to your model. They grant no permissions.',
    ...(previouslyApproved
      ? ['Approving replaces the approved text and resets the change count.']
      : []),
    card.request.ledgerUnreadable
      ? 'Local approval history unavailable. You may be asked again.'
      : 'Approving saves a fingerprint locally. Small edits may skip review.',
    `Withdraw later${separator}/context then [t]${separator}[r] revisits skipped files`,
  ];
  const available = card.request.available;
  if (available && available.owned + available.approved + available.autoAccepted > 0)
    rows.push(
      `${COUNT.format(questions.length)} pending${separator}${COUNT.format(available.approved)} approved${separator}${COUNT.format(available.autoAccepted)} auto-accepted${separator}${COUNT.format(available.owned)} global by ownership`,
    );
  // Reserve the legend, omitted count and mandatory review instruction even
  // when every source needs disclosure. The detail pages preserve full names.
  const hidden = questions.some((question) => question.hidden);
  const summaryLimit = Math.min(
    rows.length + 4,
    MAX_SHEET_ROWS - 4 - Number(hidden),
    size.rows - 5,
  );
  let omitted = 0;
  const groups = new Map<string, number[]>();
  for (const [index, question] of questions.entries()) {
    if (question.catalogGroup === undefined) continue;
    const group = groups.get(question.catalogGroup) ?? [];
    group.push(index);
    groups.set(question.catalogGroup, group);
  }
  let reasonLine: string | undefined;
  for (const [index, question] of questions.entries()) {
    const { name, size, tokens, tokensRead, changes, reasons } = question;
    const group =
      question.catalogGroup === undefined ? undefined : groups.get(question.catalogGroup);
    if (group !== undefined && group.length > 1) {
      if (group[0] !== index) continue;
      const bytes = group.reduce((total, member) => total + (questions[member]?.size ?? 0), 0);
      const estimated = group.reduce(
        (total, member) => total + (questions[member]?.tokensRead ?? 0),
        0,
      );
      const row = `${question.catalogGroup}${separator}${COUNT.format(group.length)} skills${separator}${instructionSize(bytes)}${separator}~${COUNT.format(estimated)} catalog tokens`;
      if (rows.length < summaryLimit) rows.push(clip(row, width));
      else omitted += group.length;
      for (const member of group) {
        const details = questions[member];
        if (details !== undefined)
          required.push(...requiredPages(member, disclosures(details, width).length, bodyRows));
      }
      continue;
    }
    const estimate = `~${COUNT.format(tokens)} tokens`;
    const read =
      tokensRead === undefined || tokensRead >= tokens
        ? ''
        : `, ${COUNT.format(tokensRead)} at current limit`;
    const delivery =
      question.catalogGroup !== undefined
        ? `~${COUNT.format(tokensRead ?? 0)} catalog tokens`
        : question.onDemand === 'manual'
          ? 'on request'
          : question.onDemand === 'scoped'
            ? 'on a match'
            : estimate + read;
    const summary = `${question.origin}${separator}${name}${separator}${instructionSize(size)}${separator}${delivery}${question.shadowsGlobal === true ? separator + 'shadows yours' : ''}`;
    const link = question.link === undefined ? undefined : `  Resolves to ${question.link}`;
    const needsRows = link === undefined ? 1 : 2;
    const shown = rows.length + needsRows <= summaryLimit;
    const tag = changes === undefined ? reasons[0] : `changed ${changes}`;
    const summaryLine = tag === undefined ? summary : `${summary}${separator}${tag}`;
    if (shown) {
      rows.push(clip(summaryLine, width));
      if (link !== undefined) rows.push(clip(link, width));
    } else omitted += 1;
    // Changed counts and the first tag alone can hide why the host is asking.
    // Show every reason here or require the page containing it and any destinations.
    if (previouslyApproved && reasons.length > 0) {
      const line = `It asks because: ${reasons.join(', ')}`;
      if (
        displayWidth(line) <= width &&
        rows.length + Number(!shown) < MAX_SHEET_ROWS - 3 - Number(hidden)
      )
        reasonLine = line;
    }
    if (
      !shown ||
      question.targets.length > 0 ||
      (reasonLine === undefined && reasons.length > (changes === undefined ? 1 : 0)) ||
      question.hidden ||
      displayWidth(summaryLine) > width ||
      (link !== undefined && displayWidth(link) > width)
    ) {
      required.push(...requiredPages(index, disclosures(question, width).length, bodyRows));
    }
  }
  if (omitted !== 0) rows.push(`${COUNT.format(omitted)} more in the preview`);
  if (reasonLine !== undefined) rows.push(reasonLine);
  if (hidden) rows.push('Hidden characters are listed in the preview.');
  const pending = required.some((item) => !card.inspected.has(item));
  if (pending) rows.push('Review details before approving.');
  // A stable negative row keeps Skip and the consequence of Escape together,
  // regardless of the label or wait marker on the affirmative.
  const keyRows: LegendRender[] = [];
  if (!pending) {
    const approvalVerb = () => {
      if (hidden) return 'Approve anyway';
      if (only?.renewal) return 'Renew approval';
      if (previouslyApproved) return 'Approve changed text';
      return 'Approve this text';
    };
    keyRows.push(
      legendItems(
        [
          {
            keys: 'Ctrl+Y',
            role: 'ok',
            verb: approvalVerb(),
            ...waitMark(locked),
          },
        ],
        plain,
      ),
    );
  }
  keyRows.push(
    ...renderedLegendRows(
      [
        { keys: 'Ctrl+N', role: 'danger', verb: 'Skip for now' },
        {
          keys: 'v',
          verb: pending ? 'review details' : hasChanges ? 'read the changes' : 'read the text',
        },
      ],
      exitKey.decide('skips for now'),
      width,
      displayWidth,
      plain,
    ),
  );
  return {
    rows,
    required,
    disclosed: undefined,
    lastPage: 0,
    keyRows,
    keys: keyRows.map((row) => row.text),
  };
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
  if (card.request.projectReview) {
    if (key.eventType === 'release' || key.meta || key.hyper || key.super)
      return { kind: 'foreign' };
    if (key.ctrl && input === 'c') return { kind: 'interrupt' };
    if (key.escape || (key.ctrl && input === 'n')) return { kind: 'skip' };
    if (key.ctrl && input === 'y')
      return key.eventType !== 'repeat' &&
        !key.shift &&
        frame?.required.length &&
        frame.required.every((id) => card.inspected.has(id))
        ? { kind: 'approve' }
        : { kind: 'foreign' };
    if (frame && (key.leftArrow || key.rightArrow))
      return {
        kind: 'navigate',
        next: {
          ...card,
          page: Math.max(0, Math.min(frame.lastPage, card.page + (key.leftArrow ? -1 : 1))),
        },
      };
    return { kind: 'foreign' };
  }
  if (card.request.modelReview && card.models)
    return modelReviewKey(card.request.modelReview, card, card.models, frame, input, key);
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
