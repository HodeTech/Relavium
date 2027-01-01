import type { CompactionResult, RequestComposition, TrimResult } from '@relavium/core';

import type { ChatStoreSnapshot } from '../render/tui/chat-store.js';
import { effortRowLabel } from './effort-notice.js';
import type { CatalogEntry } from '../workflows/catalog.js';
import { sanitizeInline, stripTerminalControls } from '../render/sanitize.js';
import { sanitizeUntrustedInline } from '../render/sanitize.js';
import type { createRouteSpendStore, NativeCreditSpending, SessionCostRow } from '@relavium/db';
import { isUsageCoverageComplete, type UsageCoverage } from '@relavium/shared';

import { formatNativeCreditSpending, formatUsdExact } from '../render/notation.js';
import type { Surface } from '../render/surface.js';
import {
  budgetStatusLine,
  type readChatBudget,
  observedUsage,
  usageHeadline,
  usageQualification,
} from '../render/usage-summary.js';
import { blankMarkerGlyphs, glyph, plainFormInForce } from '../render/tui/glyphs.js';

export const SHORT_PROMPT_CACHE_LIFETIME_NOTICE =
  'Cache lifetime: 5m (the 1h setting is not priced yet)';

/**
 * Pure formatters for the in-REPL info commands (2.5.C S4) — `/cost` and `/workflows`. The output is rendered as
 * a notice in the chat view ({@link ChatStoreController.notice}); keeping the formatting pure means it is
 * unit-tested with no FS, no session, and no ink, and every dynamic field (a workflow slug) is sanitized at the
 * boundary so a crafted catalog entry can never forge a notice row or inject an escape.
 */

/**
 * One line of the `/cost` report in parts: the words the host writes before and after, and the model id between them, which is text a
 * provider or a shared database holds and so is never written here but by the surface that draws it ({@link costNotice} sanitises it for the
 * transcript, the `/cost` popup scrubs it with the full floor of a surface that has a chord step). A line with no model has none.
 */
export interface CostLine {
  /** Semantic groups for the popup. Plain output retains the full wording and order. */
  readonly group?: 'limit' | 'policy' | 'settings' | 'warning' | 'billing' | 'rates' | 'model';
  readonly tokenPairs?: readonly [string, string];
  readonly head: string;
  readonly model?: string;
  readonly tail: string;
}

/** The `/cost` report as structured lines: what {@link costNotice} joins into a notice and the popup draws as a report (one source of wording). */
export interface CostParts {
  /** One headline for the durable usage and its pricing coverage. */
  readonly total: string;
  /** What qualifies the total: the release note, the durability warning, the models seen only by usage. */
  readonly notes: readonly CostLine[];
  /** One line per model row of the breakdown. */
  readonly rows: readonly CostLine[];
  readonly context: readonly string[];
}

type TitleUsage = Pick<
  ReturnType<import('@relavium/db').SessionStore['loadSessionCostBreakdown']>,
  'titles' | 'saved'
>;
export interface CostPresentation {
  readonly titleUsage?: TitleUsage;
  readonly workerUsage?: NonNullable<
    ReturnType<import('@relavium/db').SessionStore['loadSessionCostBreakdown']>['workers']
  >;
  readonly budget?: ReturnType<typeof readChatBudget>;
  /** Driver policy at start or reseat. The next chat turn reads its token limit separately. */
  readonly activeBudgets?: {
    readonly chatCost: number | undefined;
    readonly warnOnly: boolean;
    readonly strict: boolean;
    readonly worker?: { readonly tokens: number | undefined; readonly cost: number | undefined };
  };
  readonly durabilityBroken?: boolean;
  readonly nativeCredits?: readonly NativeCreditSpending[];
  readonly routeHeldMicrocents?: number;
  readonly noChargeAttempt?: ReturnType<
    ReturnType<typeof createRouteSpendStore>['reviewSessionNoChargeAttempt']
  >;
  readonly receipts?: ReturnType<
    ReturnType<typeof createRouteSpendStore>['reviewSessionUsdReceipts']
  >;
  readonly released?: number;
  readonly coverage?: UsageCoverage;
  readonly models?: readonly { readonly model: string; readonly coverage: UsageCoverage }[];
  readonly composition?: RequestComposition;
  readonly notesTokens?: number;
  readonly memoryNone?: boolean;
  readonly longCacheTtlRequested?: boolean;
  /** The reviewer's line (ADR-0158 section 12), built by the host from counts: absent while it is off or has made no call. */
  readonly reviewerLine?: string;
}

/** An inspection has no write capability. A locally generated reference is
 * never claimed to be a provider invoice number. */
export function receiptReviewLines(options: CostPresentation = {}): readonly string[] {
  const receipts = options.receipts ?? [];
  const unresolved =
    options.coverage &&
    (options.coverage.unverified ||
      options.coverage.unknownCalls > 0 ||
      options.coverage.pendingInvocations > 0);
  const warnings = unresolved
    ? [
        'Usage unresolved. Check pending requests and possible charges with the provider before sending again.',
      ]
    : [];
  if (receipts.length === 0) {
    if ((options.routeHeldMicrocents ?? 0) > 0)
      warnings.push(
        'A live hold remains. Wait for the session to finish accounting and check /cost again.',
      );
    return warnings.length ? warnings : ['No open USD receipts for this conversation.'];
  }
  return [
    ...warnings,
    'Compare the UTC time, route, model and amount with the original provider account’s billing history.',
    'An estimate is not a confirmed charge. If the result is unclear, contact the provider before sending again.',
    'These local references are read-only. /cost --release cannot clear provider receipts.',
    ...receipts.flatMap((row) => {
      const status =
        row.status === 'settled'
          ? 'Measured, awaiting session accounting'
          : row.status === 'reserved'
            ? 'Reserved, dispatch unconfirmed'
            : row.status === 'pending_dispatch'
              ? 'Dispatch pending or interrupted'
              : 'Outcome unknown';
      const field = (value: string) => sanitizeUntrustedInline(value).slice(0, 256);
      return [
        `${new Date(row.at).toISOString()} · ${field(row.provider)} / ${field(row.route)} / ${field(row.model)}`,
        `${status} · ${row.status === 'settled' ? '' : 'estimate '}${formatUsdExact(row.amount)}`,
        `Local reference ${field(row.localId)}`,
      ];
    }),
  ];
}

function percentOf(part: number, whole: number): string {
  const percent = whole > 0 ? (100 * part) / whole : 0;
  return percent > 0 && percent < 1 ? '<1' : String(Math.round(percent));
}

function costContextLines(rows: readonly SessionCostRow[], opts: CostPresentation): string[] {
  const lines: string[] = [];
  let input = 0;
  let read = 0;
  let written = 0;
  let observed = false;
  for (const row of rows) {
    if (row.isLegacy || row.callCount === 0) continue;
    observed = true;
    input += row.inputTokens;
    read += row.cacheReadTokens;
    written += row.cacheWriteTokens;
  }
  if (observed) {
    const promptTokens = input + read + written;
    if (![input, read, written, promptTokens].every((v) => Number.isSafeInteger(v) && v >= 0)) {
      lines.push('Cache: recorded token totals exceed the reporting range');
    } else if (read === 0 && written === 0) {
      lines.push('Cache: no cache tokens recorded');
    } else {
      const writeClause = written > 0 ? `, ${written.toLocaleString('en-US')} written` : '';
      lines.push(
        `Cache: ${read.toLocaleString('en-US')} tok read${writeClause} · ${percentOf(read, promptTokens)}% of recorded input from cache`,
      );
    }
  }
  const composition = opts.composition;
  if (opts.longCacheTtlRequested === true && composition?.cacheEnabled === true) {
    lines.push(SHORT_PROMPT_CACHE_LIFETIME_NOTICE);
  }
  if (opts.memoryNone === true || composition?.memoryNone === true) {
    lines.push('Workspace context: not sent (this agent keeps no memory)');
  } else if (composition !== undefined) {
    const { regionTokens, totalTokens } = composition;
    lines.push(
      `Workspace context: ~${regionTokens} of ~${totalTokens} tok in the last request (${percentOf(regionTokens, totalTokens)}%)`,
    );
    if (opts.notesTokens !== undefined && opts.notesTokens > 0)
      lines.push(
        `Notes: ~${opts.notesTokens} of ~${totalTokens} tok in the last request (${percentOf(opts.notesTokens, totalTokens)}%)`,
      );
  }
  if (opts.reviewerLine !== undefined) lines.push(opts.reviewerLine);
  return lines;
}

/** A {@link CostLine} as one line of text, its model (when it has one) passed through `mapModel`. */
export function costLineText(line: CostLine, mapModel: (model: string) => string): string {
  return `${line.head}${line.model === undefined ? '' : mapModel(line.model)}${line.tail}`;
}

/**
 * The structure of the `/cost` notice: its total, its notes and its rows, every word in place and every model id raw. {@link costNotice} is
 * these parts joined; the `/cost` popup draws the same parts, so the two cannot name different facts or word one differently.
 */
export function costParts(
  totalCostMicrocents: number,
  rows: readonly SessionCostRow[],
  opts: CostPresentation = {},
): CostParts {
  const headline = usageHeadline(rows, totalCostMicrocents, opts.coverage);
  const externalEvidence =
    (opts.routeHeldMicrocents ?? 0) > 0 ||
    opts.noChargeAttempt !== undefined ||
    (opts.receipts?.length ?? 0) > 0 ||
    (opts.nativeCredits?.length ?? 0) > 0 ||
    opts.durabilityBroken === true;
  const total =
    headline === 'No recorded usage' && externalEvidence ? 'Usage unavailable' : headline;
  const modelCoverage = new Map(opts.models?.map((entry) => [entry.model, entry.coverage]));
  // ADR-0074 §1 requires the surface that RENDERS the committed amount to also expose clearing it, and to say
  // when the record behind it is no longer durable (#W15-3). Both were reachable in code and invisible here.
  const notes: CostLine[] = (opts.nativeCredits ?? []).map((row) => ({
    head: formatNativeCreditSpending(row),
    tail: '',
  }));
  const chargeNote = () => {
    if (opts.noChargeAttempt !== undefined) {
      notes.push({
        head:
          opts.noChargeAttempt === 'settled'
            ? 'No-charge attempt on record · $0 reserved · settled at $0.'
            : 'No-charge attempt on record · $0 reserved · outcome unconfirmed.',
        tail: '',
      });
    }
  };
  chargeNote();
  const usage = observedUsage(rows, opts.coverage);
  const count = (n: number) => n.toLocaleString('en-US');
  const usageNotes = () => {
    if (!usage.overflow && usage.calls > 0) {
      const tokenPairs: [string, string] = [
        count(usage.input) + ' net input · ' + count(usage.output) + ' output',
        count(usage.read) + ' cache read · ' + count(usage.written) + ' cache write',
      ];
      notes.push({ head: tokenPairs.join(' · '), tail: '', tokenPairs });
    }
    if (totalCostMicrocents > 0 || usage.calls > usage.unknown)
      notes.push({ group: 'rates', head: 'Your provider may apply different rates.', tail: '' });
    notes.push({
      group: 'billing',
      head: 'Check your provider for remaining usage and billing.',
      tail: '',
    });
    if (opts.budget) {
      notes.push({ group: 'limit', head: budgetStatusLine(opts.budget), tail: '' });
      if (opts.budget.kind !== 'off')
        notes.push({
          group: 'policy',
          head: 'Before each new user turn, check saved input and output. The turn may exceed the limit. Cached units and worker calls do not count toward this limit.',
          tail: '',
        });
    }
  };
  usageNotes();
  const titleNotes = () => {
    if (opts.titleUsage?.titles) {
      const limited = opts.budget !== undefined && opts.budget.kind !== 'off';
      const { titles, saved } = opts.titleUsage;
      const { automatic, suggestion } = titles;
      const hasUsage = (row: typeof automatic) => !!(row.calls || row.pending || row.unknown);
      const includeTitle = (label: string, row: typeof automatic) => {
        if (!hasUsage(row)) return;
        const status = [
          row.pending ? count(row.pending) + ' pending' : '',
          row.unknown ? count(row.unknown) + ' incomplete' : '',
        ].filter(Boolean);
        notes.push({
          head:
            label +
            ' · ' +
            count(row.calls) +
            ' settled · ' +
            count(row.input) +
            ' in · ' +
            count(row.output) +
            ' out · ' +
            formatUsdExact(row.costMicrocents) +
            ' included in total' +
            (status.length ? ' · ' + status.join(' · ') : ''),
          tail: '',
        });
      };

      for (const [label, row] of [
        ['Automatic titles', automatic],
        ['Name suggestions', suggestion],
      ] as const) {
        includeTitle(label, row);
      }
      if (limited || hasUsage(automatic) || hasUsage(suggestion)) {
        const titleCoverage = () => {
          const first = saved ? saved.input + saved.output : undefined;
          const all =
            first === undefined
              ? undefined
              : first + automatic.input + automatic.output + suggestion.input + suggestion.output;
          const proven =
            titles.fromCreation &&
            usage.complete &&
            !automatic.pending &&
            !suggestion.pending &&
            !automatic.unknown &&
            !suggestion.unknown &&
            all !== undefined &&
            Number.isSafeInteger(all) &&
            saved !== undefined &&
            Number.isSafeInteger(saved.input) &&
            saved.input >= 0 &&
            Number.isSafeInteger(saved.output) &&
            saved.output >= 0 &&
            automatic.calls + suggestion.calls <= usage.calls &&
            saved.input + automatic.input + suggestion.input <= usage.input &&
            saved.output + automatic.output + suggestion.output <= usage.output;
          const qualifier = usage.complete ? ' tokens' : ' recorded tokens · coverage incomplete';
          notes.push({
            head:
              'Saved chat · ' +
              (first !== undefined && Number.isSafeInteger(first)
                ? count(first) + qualifier
                : 'unavailable') +
              ' · Title check · ' +
              (proven ? count(all) + ' tokens including names' : 'incomplete'),
            tail: '',
          });
          if (limited)
            notes.push({
              group: 'policy',
              head: !proven
                ? 'Title requests paused until usage can be verified.'
                : 'Before a title request, saved chat and title tokens must be below the chat limit. A request can exceed it.',
              tail: '',
            });
        };
        titleCoverage();
      }
    }
  };
  titleNotes();
  const limitNotes = () => {
    if (opts.budget || opts.activeBudgets) {
      const budgets = opts.activeBudgets;
      const includeLimits = () => {
        if (budgets) {
          const dollars = (limit: number | undefined) =>
            limit === undefined || limit === 0 ? 'Off' : formatUsdExact(limit);
          const { worker, chatCost, warnOnly, strict } = budgets;
          if (worker) {
            const tokens =
              worker.tokens === undefined || worker.tokens === 0
                ? 'Off'
                : worker.tokens.toLocaleString('en-US') + ' per worker · before each follow-up';
            notes.push({ group: 'limit', head: 'Worker token budget · ' + tokens, tail: '' });
          }
          notes.push({
            group: 'limit',
            head:
              'Chat cost budget · ' +
              dollars(chatCost) +
              (warnOnly && (chatCost ?? 0) > 0 ? ' · warn only' : '') +
              (strict ? ' · strict pricing' : ''),
            tail: '',
          });
          if (worker)
            notes.push({
              group: 'limit',
              head: 'Worker cost budget · ' + dollars(worker.cost),
              tail: '',
            });
        }
      };
      includeLimits();
      notes.push({
        group: 'settings',
        head: 'Review /settings delegation. Run /cost to check again without sending a message.',
        tail: '',
      });
    }
  };
  limitNotes();
  const receiptNotes = () => {
    const receiptTotal = opts.receipts?.reduce((sum, receipt) => sum + receipt.amount, 0) ?? 0;
    const routeHeld = Math.max(receiptTotal, opts.routeHeldMicrocents ?? 0);
    if (routeHeld > 0) {
      notes.push({
        head: `Provider receipts hold ${formatUsdExact(routeHeld)} of USD capacity. Review /cost --receipts against provider billing. /cost --release leaves these holds in place.`,
        tail: '',
      });
    }
    if (
      routeHeld === 0 &&
      opts.receipts?.length === 0 &&
      !opts.durabilityBroken &&
      (opts.coverage?.unverified ||
        (opts.coverage?.pendingInvocations ?? 0) > 0 ||
        (opts.coverage?.unknownCalls ?? 0) > 0)
    ) {
      notes.push({
        head: 'Usage unresolved. A missing receipt does not exclude further charges. Check /cost --receipts and provider billing.',
        tail: '',
      });
    }
    if (opts.released !== undefined && opts.released > 0) {
      notes.push({
        head: `Released ~${formatUsdExact(opts.released)} of estimated-but-unconfirmed spend back to the cap.`,
        tail: '',
      });
    }
    if (opts.durabilityBroken === true) {
      // Says only what is true: the cap IS still being enforced in this process; what is broken is the record's
      // survival. A user who reads "the cap is off" would behave very differently from one who reads this.
      notes.push({
        group: 'warning',
        head:
          'warning: a conservative commitment could not be written durably — the cap still holds in this ' +
          'session, but a resume would not see it. Use /cost --release to clear it deliberately.',
        tail: '',
      });
    }
  };
  receiptNotes();
  // A usage-only model has no realized-money row. Keep it visible without inventing a completed call.
  for (const entry of opts.models ?? []) {
    if (!rows.some((row) => !row.isLegacy && row.model === entry.model))
      notes.push({
        group: 'model',
        head: '  ',
        model: entry.model,
        tail: ` — ${usageHeadline([], 0, entry.coverage)}`,
      });
  }
  const lines = rows.map((r): CostLine => {
    const coverage = modelCoverage.get(r.model) ?? opts.coverage;
    const details = observedUsage([r], coverage);
    const money = details.price === undefined ? '' : '  ' + details.price;

    // The legacy row is handled PER ROW, not per panel. A resumed pre-2.6.C session that spends AGAIN carries BOTH the
    // legacy aggregate and real model rows — the likeliest way a user meets this table — and rendering the aggregate
    // through the normal path would print `$0.0420  40%  before per-model attribution  (0 calls, 0 tok)`: real money,
    // zero calls, zero tokens, with the "unavailable" disclosure gone from the panel entirely. Its counts are
    // structurally 0 (the per-attempt increments it would have needed were never kept), so it must never claim them.
    //
    // The branch is on the row's `isLegacy` FLAG, never on its model string. A string compare would misrender a user's
    // custom model that happens to be named LEGACY_COST_SENTINEL as "breakdown unavailable" and hide its real spend.
    if (r.isLegacy) {
      return {
        head: `  Est. ${formatUsdExact(r.costMicrocents)}  before per-model attribution — breakdown unavailable (this spend predates it)`,
        tail: '',
      };
    }

    // ADR-0074 §1/§4 — the conservative estimate, rendered as *estimated, possibly billed* and NEVER added into
    // the money figure. It is what the cap is actually holding against this model, so a user refused a turn on a
    // `$0.0000` session can see why. Same wording as `relavium logs`, so the two surfaces cannot drift.
    const held =
      r.conservativeMicrocents > 0
        ? `  — ~${formatUsdExact(r.conservativeMicrocents)} estimated, possibly billed`
        : '';
    // A commitment made BEFORE any realized egress on this model leaves a row with no calls and no tokens. Saying
    // "(0 calls, 0 tok)" would assert the model was used zero times for zero money, while an estimate
    // against it is holding the cap — the opposite of what the panel is for.
    if (r.callCount === 0 && r.conservativeMicrocents > 0) {
      return { head: `${money}  `, model: r.model, tail: `  (no completed call)${held}` };
    }
    const calls = `${r.callCount.toLocaleString('en-US')} ${r.callCount === 1 ? 'call' : 'calls'}`;
    const qualifiers = usageQualification(coverage);
    return {
      head: '  ',
      model: r.model,
      tail: `  (${calls}, ${[details.tokens, ...qualifiers].join(' · ')})${money}${held}`,
    };
  });
  return { total, notes, rows: lines, context: costContextLines(rows, opts) };
}

/**
 * Only local activity references, never the child session identifier or task.
 * Indentation is backed by a numeric path for narrow terminals and speech.
 */
export function workerCostLines(
  workers: CostPresentation['workerUsage'],
  scrub: (text: string) => string = sanitizeInline,
): string[] {
  if (!workers?.rows.length) return [];
  const path: number[] = [];
  const lines = ['Workers · direct usage already included in the total'];
  for (const row of workers.rows) {
    if (
      !Number.isSafeInteger(row.depth) ||
      row.depth < 1 ||
      row.depth > 3 ||
      row.depth > path.length + 1
    )
      return ['Worker breakdown unavailable'];
    path.length = row.depth;
    path[row.depth - 1] = (path[row.depth - 1] ?? 0) + 1;
    const reference =
      row.workerId && /^work-[a-z0-9_-]{1,80}$/iu.test(row.workerId)
        ? scrub(row.workerId)
        : 'reference unavailable';
    const incomplete = row.unpricedCalls + row.unknownCalls + row.pendingInvocations > 0;
    const costLabel = () => {
      if (row.costMicrocents > 0)
        return (incomplete ? 'Recorded estimate ' : 'Est. ') + formatUsdExact(row.costMicrocents);
      if (incomplete) return 'Amount incomplete';
      if (row.calls === 0) return 'No completed calls';
      return 'Est. ' + formatUsdExact(0);
    };
    const money = costLabel();
    const facts = [money];
    if (row.calls) {
      const tokens =
        row.inputTokens + row.outputTokens + row.cacheReadTokens + row.cacheWriteTokens;
      facts.push(
        Number.isSafeInteger(tokens)
          ? tokens.toLocaleString('en-US') + ' tokens'
          : 'Token total out of range',
      );
    }
    if (row.unpricedCalls) facts.push(String(row.unpricedCalls) + ' unpriced');
    if (row.unknownCalls) facts.push(String(row.unknownCalls) + ' unknown');
    if (row.pendingInvocations) facts.push(String(row.pendingInvocations) + ' pending');
    const indent = '  '.repeat(row.depth - 1);
    lines.push(indent + path.join('.') + '  ' + reference, indent + '   ' + facts.join(' · '));
  }
  if (workers.more) lines.push('Showing the first 200 workers. The total includes all workers.');
  return lines;
}

/**
 * The `/cost` notice — the session's spend, broken down PER MODEL (ADR-0070).
 *
 * The rows are read from `session_costs`, NOT from an in-memory counter: a resumed session's total is seeded from the
 * durable row and covers the whole session, while memory knows only the models used in THIS process — so an in-memory
 * breakdown would visibly fail to sum to the total on the very first `/cost` after a resume. The table's invariant
 * (`SUM(rows) == agent_sessions.total_cost_microcents`) is what makes the total line trustworthy: the rows are
 * GUARANTEED to sum to it, for every session, past and future.
 *
 * Two honesties the panel must carry:
 *   • an `unpriced_calls > 0` row is a model we could not PRICE, not a free one — a $0.0000 row with real tokens
 *     would otherwise read as "this model costs nothing".
 *   • a row that predates per-model attribution says so, per row — a resumed legacy session that spends again has
 *     BOTH its sentinel and real model rows, and the sentinel must never claim the calls and tokens it does not have.
 *
 * The total is `agent_sessions.total_cost_microcents`, the authoritative realized sum used by the cap alongside
 * conservative holds (ADR-0028/0074). An incomplete usage receipt adds no guessed realized charge; ADR-0104's
 * durable coverage qualifies that known sum, and usage-only models remain visible. It is not a provider invoice.
 *
 * The wording is {@link costParts}'; this is the plain text of it, a model id sanitised for the transcript.
 */
export function costNotice(
  totalCostMicrocents: number,
  rows: readonly SessionCostRow[],
  opts: CostPresentation = {},
): string {
  const parts = costParts(totalCostMicrocents, rows, opts);
  return [
    parts.total,
    ...[...parts.notes, ...parts.rows].map((line) => costLineText(line, sanitizeInline)),
    ...workerCostLines(opts.workerUsage),
    ...parts.context,
  ].join('\n');
}

/**
 * One entry of a catalog section: the slug is text a project's files hold (a file name), never written here but by the surface that draws it;
 * so is the `reason` an invalid entry holds (what the parser said of the file: field names an author wrote).
 */
export interface CatalogRowParts {
  readonly slug: string;
  readonly valid: boolean;
  readonly reason?: string;
}

/** The most characters of a parse reason a catalog row carries: a reason names fields an author wrote and can be as long as the file's error. */
export const CATALOG_REASON_MAX = 100;

/**
 * What follows an entry's slug when the file did not parse: ` (invalid)`, with the reason the catalog already holds when there is one
 * (` (invalid: nodes.0.agent: unknown agent)`, as `relavium list` says it). The reason goes through `scrub` WHOLE first, as the surface scrubs
 * every string it draws, and is cut after: the cut is the host's own `…` (a second scrub would fold it into three dots).
 */
export function invalidMark(reason: string | undefined, scrub: (text: string) => string): string {
  const said = reason === undefined ? '' : scrub(reason).trim();
  if (said === '') return ' (invalid)';
  const characters = Array.from(said);
  const shown =
    characters.length > CATALOG_REASON_MAX
      ? `${characters.slice(0, CATALOG_REASON_MAX - 1).join('')}…`
      : said;
  return ` (invalid: ${shown})`;
}

/** One kind of the catalog: its heading (`Workflows (2):` or `Agents: none`) and its entries. */
export interface CatalogSectionParts {
  readonly heading: string;
  readonly entries: readonly CatalogRowParts[];
}

/** The structure of the `/workflows` notice: nothing found at all, or the two sections. */
export type CatalogParts =
  | { readonly kind: 'empty' }
  | { readonly kind: 'sections'; readonly sections: readonly CatalogSectionParts[] };

/** What `/workflows` says when there is no `.relavium/` directory from the working directory up: path-free, like the empty-project line below. */
export const NO_PROJECT_NOTICE = 'No .relavium/ project found from the current directory.';

export const TOOL_REFRESH_NOTICE =
  'Tool check complete. See /agent for tools and /mcp for connections.';

/** The words a project that EXISTS but holds nothing is told: distinct from the caller's "No .relavium/ project found" message, path-free like it. */
export const CATALOG_EMPTY_NOTICE = 'No workflows or agents found in this project.';

/** One `kind` section: a count header + one entry per slug (invalid entries flagged, never dropped). */
function catalogSectionParts(
  heading: string,
  entries: readonly CatalogEntry[],
): CatalogSectionParts {
  return {
    heading: entries.length === 0 ? `${heading}: none` : `${heading} (${entries.length}):`,
    entries: entries.map((entry) => ({
      slug: entry.slug,
      valid: entry.valid,
      ...(entry.valid || entry.error === undefined ? {} : { reason: entry.error }),
    })),
  };
}

/** The structure of the `/workflows` notice: what {@link catalogNotice} joins and the popup draws. */
export function catalogParts(
  workflows: readonly CatalogEntry[],
  agents: readonly CatalogEntry[],
): CatalogParts {
  if (workflows.length === 0 && agents.length === 0) return { kind: 'empty' };
  return {
    kind: 'sections',
    sections: [catalogSectionParts('Workflows', workflows), catalogSectionParts('Agents', agents)],
  };
}

/** The `/workflows` notice — the discovered workflow + agent catalogs (each slug sanitized), grouped by kind. A
 *  project that EXISTS but is empty gets one clear line — distinct from the caller's "No .relavium/ project found"
 *  message, so a user can tell an empty project apart from no project at all (path-free, like that message). */
export function catalogNotice(
  workflows: readonly CatalogEntry[],
  agents: readonly CatalogEntry[],
): string {
  const parts = catalogParts(workflows, agents);
  if (parts.kind === 'empty') return CATALOG_EMPTY_NOTICE;
  return parts.sections
    .map((section) =>
      [
        section.heading,
        ...section.entries.map(
          (entry) =>
            `  ${sanitizeInline(entry.slug)}${entry.valid ? '' : invalidMark(entry.reason, sanitizeUntrustedInline)}`,
        ),
      ].join('\n'),
    )
    .join('\n');
}

/** Group large integers with thin separators for a readable token count (`14200` → `14,200`). */
function groupInt(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}

/** Max summary characters shown inline in the `/compact` notice — a long summary is previewed, not dumped
 *  (the FULL summary is preserved in the durable transcript + `chat-export`; ADR-0062 §7). */
const SUMMARY_PREVIEW_CHARS = 800;

function incompleteSummary(coverage: UsageCoverage | undefined) {
  return coverage === undefined || !isUsageCoverageComplete(coverage);
}

/** Keep the coverage qualification in the heading even when the preview is closed. */
export function manualCompactionHeading(result: CompactionResult) {
  if (result.kind === 'nothing_to_compact') return { informational: true } as const;
  if (result.kind !== 'compacted') return undefined;
  return incompleteSummary(result.summaryUsageCoverage)
    ? 'Context compacted · Usage incomplete'
    : 'Context compacted · ~' + groupInt(result.tokensAfter) + ' tokens';
}

/**
 * The `/compact` (and auto-compaction) result notice (ADR-0062) — the token deltas + the summariser spend, plus
 * a preview of the summary (the lossy, paid operation is inspectable, §7). The summary is model output, so it is
 * `stripTerminalControls`-sanitized (OSC-52 / control sequences removed) and length-capped before it reaches the
 * terminal (a long summary is previewed with a pointer to the full text, never a scrollback-flooding dump).
 */
export function compactionNotice(result: CompactionResult): string {
  switch (result.kind) {
    case 'compacted': {
      const summary = stripTerminalControls(result.summary);
      const preview =
        summary.length > SUMMARY_PREVIEW_CHARS
          ? `${summary.slice(0, SUMMARY_PREVIEW_CHARS)}…\n(full summary kept in the session transcript — /export to read it all)`
          : summary;
      return (
        `⟳ Compacted the conversation — ~${groupInt(result.tokensBefore)} → ~${groupInt(result.tokensAfter)} ` +
        `context tokens (summary usage: ${groupInt(result.summaryTokens.input)} in / ${groupInt(result.summaryTokens.output)} out${incompleteSummary(result.summaryUsageCoverage) ? '; known observations, usage incomplete' : ''}).\n` +
        `Summary:\n${preview}`
      );
    }
    case 'nothing_to_compact':
      return 'Nothing to compact — the conversation is already short.';
    case 'budget_refused':
      return `Compaction budget refused: ${sanitizeInline(result.message)}. The conversation is unchanged.`;
    case 'failed':
      return `Compaction failed: ${sanitizeInline(result.message)}. Try /trim for a deterministic bound.`;
    case 'cancelled':
      return 'Compaction cancelled — the conversation is unchanged.';
    case 'policy_refused':
      return `Compaction refused: ${sanitizeInline(result.message)}`;
  }
}

/** The `/trim` result notice (ADR-0062) — a deterministic drop, no LLM call. */
export function trimNotice(result: TrimResult): string {
  switch (result.kind) {
    case 'trimmed':
      return `✂ Trimmed ${result.droppedMessageCount} older message(s) — keeping the last ${result.keptMessageCount}.`;
    case 'nothing_to_trim':
      return `Nothing to trim — ${result.messageCount} message(s), already within the bound.`;
    case 'policy_refused':
      return `Trim refused: ${sanitizeInline(result.message)}`;
  }
}

/** Where a `/clear` notice is shown: the Home's hosted chat (it has `/resume`), or a stand-alone `relavium chat` (it has no Home). */
export type ClearedNoticeSurface = Extract<Surface, 'home' | 'standalone-chat'>;

/**
 * The `/clear` notice (ADR-0062 §7) — the current conversation has been ended and a
 * fresh session started.
 *
 * The notice names no shell command and no session id (MVP-11 OD-20, ADR-0145 §7.4): it is shown inside the TUI, and a command
 * there must exist on the surface that shows it. `/resume` lives on the Home, so the Home's hosted chat names it directly, and a
 * stand-alone chat (which has no Home and no `/resume`) names the Home in words and says `relavium` alone. The shell line that
 * names the saved session's id is printed when the chat has closed (`resumeHint`), never in the transcript.
 *
 * `surface` defaults to the Home because the Home's controller calls this with no argument; the stand-alone chat passes its own.
 * The notice takes no session id: it names none (above), and a parameter that was never read invited the one thing it must not do.
 */
export function clearedNotice(surface: ClearedNoticeSurface = 'home'): string {
  return surface === 'home'
    ? '✨ Started a fresh conversation. Use /resume to find saved conversations.'
    : '✨ Started a fresh conversation. To find saved conversations, start Relavium without arguments and use /resume on the Home.';
}

/**
 * The mid-session `/models` model-SWITCH marker ([ADR-0059](../../../../docs/decisions/0059-cli-mid-session-model-reseat.md)).
 *
 * It was the INTRO LINE of the reseated session, because until 2.6.C the reseated view opened EMPTY — it announced
 * the new model to a blank screen and told the user what to do next. Now that the conversation carries across the
 * swap (2.6.C / F1), this lands as an **inline marker BENEATH the conversation it interrupts**, so it says what
 * actually changed: `old → new`. The turn count is gone — the turns are visibly there — and so is the "type a
 * message" tail, which was an intro's job on an empty screen.
 *
 * What it must NOT lose: the DISCLOSURE that a host-side reseat carries the transcript **text-only**. ADR-0059 binds
 * that clause (its Decision and Consequences both rest on it); dropping it would need a superseding ADR, not a
 * wording change. Position and phrasing were never bound — only the disclosure.
 *
 * The phrasing IS load-bearing in one direction, though, and the original got it wrong (2026-07-12 amendment to
 * ADR-0059). "…not prior tool calls **or file contents**" understated what the new model can see: a file attached
 * with `@` is framed into the USER MESSAGE TEXT (chat.ts — `persister.beginUserTurn(line)` gets the full framed line,
 * not the compact display form), so it is part of the durable transcript and DOES cross the reseat. Only a file a
 * TOOL read is lost, because that arrives as a `tool_result` and the engine never carries tool pairs across a turn
 * boundary at all. A user reading the old wording would have believed an `@`-attached secret was invisible to the new
 * model when it is not — an understatement about data exposure, which is the dangerous direction to be wrong in.
 *
 * **ADR-0128 (2026-11-15) refines the clause, in the same direction.** The new model now also sees bounded,
 * content-free *receipts* — a tool's name and recorded outcome, never its arguments or result — so "text transcript
 * only" would be false the other way round. The wording therefore says exactly what is and is not carried: tool
 * arguments and results (including a file a tool read) are not; content-free records of tool names and outcomes are.
 *
 * **ADR-0133 (2026-11-16) refines it once more, in the same direction.** The question tool's record also carries the
 * question and the person's answer, so a reseat hands that text to the NEW model — possibly another provider. Saying
 * only "names and outcomes" would understate what leaves, the dangerous direction to be wrong in; the wording names it.
 *
 * Both ids are `model_catalog` ids (curated), but `sanitizeInline`-guarded defensively: a live-catalog id is
 * provider-sourced and `history.db` is shared across surfaces, so a crafted value must not smuggle a terminal escape
 * into the transcript. For the same reason an id cannot carry a speaker-marker glyph (`›`, `▸`, `⇄`: `blankMarkerGlyphs`, ADR-0145 §6): the
 * host's own `⇄` leads this sentence and an id must not be able to draw a second one, here or in the inline intro, which is written to the
 * terminal and never passes the transcript's row guard.
 */
export function modelSwitchNotice(
  oldModel: string,
  newModel: string,
  reapplyConnection = false,
  effective?: Pick<ChatStoreSnapshot, 'mode' | 'reasoningEffort' | 'effortTiers'>,
  connections?: {
    readonly from: { readonly provider: string | undefined; readonly route: string | undefined };
    readonly to: { readonly provider: string | undefined; readonly route: string | undefined };
  },
): string {
  // Two routes can serve the same upstream model. Only the public display
  // names belong in the transcript, never binding keys or endpoint details.
  const label = (model: string, side: 'from' | 'to') => {
    const connection = connections?.[side];
    const identity =
      oldModel === newModel && connection?.provider
        ? [connection.provider, connection.route ?? 'default', model]
        : [model];
    return identity.map((part) => blankMarkerGlyphs(sanitizeUntrustedInline(part))).join(' / ');
  };
  const from = label(oldModel, 'from');
  const to = label(newModel, 'to');
  const plain = plainFormInForce();
  const separator = plain ? ' | ' : ' · ';
  const arrow = plain ? '->' : '→';
  const change = reapplyConnection
    ? `Model connection updated for ${to}`
    : `model changed ${from} ${arrow} ${to}`;
  const unavailable =
    effective?.effortTiers?.length === 0 ? 'effort unavailable' : 'no explicit effort';
  const effort =
    effective?.reasoningEffort === undefined
      ? unavailable
      : `${effortRowLabel(newModel, effective.reasoningEffort, effective.effortTiers).label} effort`;
  const settings =
    effective === undefined ? '' : `${separator}${effective.mode} mode${separator}${effort}`;
  return (
    `${glyph('modelSwitch')} ${change}${settings}. Session approvals cleared. ` +
    `The model can receive the retained transcript, including text you sent ${plain ? '-' : '—'} @-attached file contents included. ` +
    `It can also receive bounded content-free records of earlier tool calls (tool name and outcome), and for the question tool what you were asked and how you answered. ` +
    `Prior tool arguments and results (including files a tool read) are not carried.`
  );
}

/** Fixed pre-egress disclosure; never a model id, guessed window or request body. */
export const COMPACTION_UNKNOWN_WINDOW_NOTICE =
  'The model context window is unknown. Manual compaction is bounded best effort; request fit cannot be guaranteed.';
