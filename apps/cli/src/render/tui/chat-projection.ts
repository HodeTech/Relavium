import {
  creditAdvice,
  providerAdvice,
  routeAdvice,
  ROUTE_CHARGE_HELD,
  spendingAdvice,
  turnAdvice,
} from './chat-recovery.js';
import { tokenComponents } from '../receipt-text.js';
import { launchText } from './launch-summary.js';
import { toolOutcome } from './tool-fold.js';
import { NETWORK_RESULT_WITHHELD, NETWORK_TOOL_UNAVAILABLE } from '@relavium/core';
import type { ToolDisplay } from './tool-display.js';
import { UNDO_REASON } from '../../undo/coverage-display.js';
import {
  looksLikeContextOverflow,
  scopedRefusalNotice,
  noChargeNotice,
  NO_CHARGE_UNCONFIRMED,
  PROVIDER_KEY_REJECTED,
  providerRequestNotice,
  responseProtocolNotice,
  type ManagedCommandProgress,
  type Memory,
} from '@relavium/shared';

import { sanitizeInline, sanitizeUntrustedInline, stripTerminalControls } from '../sanitize.js';
import { parseMarkdown, layoutMarkdown, type MarkdownBlock } from '../markdown/index.js';
import { CODE_GUTTER, type MarkMarkdownRow } from '../markdown/layout.js';
import type { MarkdownSpan } from '../markdown/types.js';
import { formatCacheShare, formatTokens } from './format.js';
import {
  blankMarkerGlyphs,
  glyph,
  glyphOf,
  glyphWithWord,
  withGlyphForm,
  plainFormInForce,
} from './glyphs.js';
import { noticeLines, TEXT_FORM_YOUR_TURN } from './transcript-guard.js';
import { startsWithMarginWord, type ChatGrid, type MarginRole } from './chat-grid.js';
import { screenPieces, screenText } from './screen-text.js';
import { selectionText, type SelectionRange } from './selection.js';
import { meterForms, seedMeter } from '../usage-summary.js';
import { formatDuration, formatElapsed } from '../notation.js';
import type {
  SessionViewState,
  ToolCallView,
  TranscriptEntry,
  TurnSummary,
  StopDetails,
} from './session-view-model.js';
import { exitKey, keyToken, legend, legendSeparator, type LegendExit } from './legend.js';
import type { ScrollGeometry } from './scroll.js';
import {
  displayWidth,
  spaceBlankCells,
  expandTabs,
  wrapText,
  type DisplayLine,
  type OutcomeSpan,
  type LineStyle,
} from './viewport.js';
import { clipLine } from './sheet-frame.js';

/**
 * Pure projection helpers for the `relavium chat` ink `ChatApp` (workstream **2.M**) — extracted so the
 * displayed strings are unit-tested without mounting React, reusing the 2.E `format.ts` cost/duration/token
 * formatters. Each is a thin, deterministic projection of {@link SessionViewState}; the React view only
 * arranges them in `ink` `Box`/`Text`.
 */

export { stripTerminalControls };

export const PRIVATE_INSTALL_FAILURE =
  'Private install failed. Command not started. Check the lockfile and offline image before preparing a new batch.';

export function formatManagedCommandAttention(
  progress: ManagedCommandProgress | undefined,
  offline?: 'not-sent' | 'unconfirmed' | 'retired' | 'install-failed',
): string {
  if (offline) {
    if (offline === 'install-failed')
      return 'Private install failed. Command not started. Check local engine cleanup before retrying.';
    if (offline === 'retired')
      return 'Offline environment removed. Command outcome unknown. Check before retrying.';
    const executionStatus = () => {
      if (progress) return 'Command exited with code ' + String(progress.exitCode) + '.';
      if (offline === 'not-sent') return 'Command not sent.';
      return 'Command outcome unknown.';
    };
    const status = executionStatus();
    return (
      status +
      ' No files applied. Check the local engine for jobs labeled dev.relavium.temporary-job before retrying.'
    );
  }
  const details =
    progress === undefined
      ? 'The outcome of the confined command needs verification.'
      : [
          `The confined command exited with code ${String(progress.exitCode)}.`,
          `${String(progress.confirmedWrites)} file ${progress.confirmedWrites === 1 ? 'write' : 'writes'} confirmed.`,
          ...(progress.publication === 'complete' ? [] : ['Publication needs verification.']),
          ...(progress.pendingWrite ? ['One later write needs verification.'] : []),
          ...(progress.cleanup === 'released' ? [] : ['Cleanup needs verification.']),
        ].join(' ');
  return `${details} Inspect the workspace before repeating the command.`;
}

/** The max length of a typed denial reason (`[c]`, Step 14) — bounds what rides the `ToolDeniedByUserError` into
 *  the turn outcome / `--json` / logs, so a pasted wall of text can't blow up one error line. */
export const MAX_APPROVAL_REASON_CHARS = 300;
export const MAX_APPROVAL_REASON_INPUT_CHARS = 4096;
const OMITTED_DENIAL_EXPLANATION = 'denial explanation omitted (too long)';
const DENIAL_REASON_DISCLOSURE =
  'Your reason may appear in session and redirected output. This is not a private note.';

/** Explicit privacy scope, prewrapped without truncating it on a narrow terminal. */
export function denialReasonDisclosure(columns: number): readonly string[] {
  return wrapText(DENIAL_REASON_DISCLOSURE, Math.max(1, columns));
}

function capCodeUnits(text: string, maximum: number): string {
  const lastUnit = text.charCodeAt(maximum - 1); // NOSONAR — inspect a possible split surrogate
  const end = lastUnit >= 0xd800 && lastUnit <= 0xdbff ? maximum - 1 : maximum;
  return text.slice(0, end);
}

/** Mixed host/user diagnostics, never proof of a secret-free origin or permission to retry. */
export function projectDenialExplanation(message: string): string {
  if (message.length > 4096) return OMITTED_DENIAL_EXPLANATION;
  const clean = sanitizeUntrustedInline(message).replace(/\s+/gu, ' ').trim();
  return clean.length <= 1024 ? clean : `${capCodeUnits(clean, 1023)}…`;
}

/**
 * Sanitize + bound a USER-typed diagnostic explanation for the approval seam (`[c]`, Step 14).
 * Run the existing finite secret backstop on the original input before control normalization and capping.
 * This does not recognize arbitrary personal text or secret fragments. Returns `undefined` for an
 * empty/whitespace reason so the answer degrades to a plain reject (no dangling `": "` in the denial). The value
 * flows into `ToolApprovalDecision.reject.reason`, including existing error/event/JSON diagnostic copies.
 */
export function sanitizeApprovalReason(text: string): string | undefined {
  if (text.length > MAX_APPROVAL_REASON_INPUT_CHARS) return OMITTED_DENIAL_EXPLANATION;
  const clean = sanitizeUntrustedInline(text).trim();
  if (clean.length === 0) return undefined;
  if (clean.length <= MAX_APPROVAL_REASON_CHARS) return clean;
  return capCodeUnits(clean, MAX_APPROVAL_REASON_CHARS);
}

/**
 * Vetted message families. tool_denied can combine fixed host framing with a user's diagnostic explanation;
 * it always uses bounded untrusted projection. Other codes keep their existing reason/status contracts.
 * Unknown/tool_failed messages can contain tool/model context and are not echoed.
 */
const SAFE_MESSAGE_CODES: ReadonlySet<string> = new Set([
  'tool_denied',
  'tool_unavailable',
  'context_overflow',
]);

/**
 * Error codes whose `errorMessage` is a PROVIDER-authored, already-redacted status line safe to render in-chat —
 * distinct from {@link SAFE_MESSAGE_CODES} and justified separately.
 * These carry the upstream provider's own error text (`provider_auth` → "401 Invalid API key",
 * `provider_unavailable` → "503 …", `content_filter` → the
 * moderation reason). Surfacing it is safe because the seam already scrubs secret material at the single
 * `makeLlmError` choke point (packages/llm/src/llm-error.ts `scrubSecrets`) and the run-event carries only
 * `{ code, message, retryable }` — never a raw vendor object — so the message is a provider STATUS line, not a
 * prompt/model echo (the reason `tool_failed` is deliberately excluded — its message MAY carry model/MCP
 * context). It is still terminal-sanitized here regardless (`sanitizeInline`, like every display string).
 */
const PROVIDER_MESSAGE_CODES: ReadonlySet<string> = new Set([
  'provider_auth',
  'provider_unavailable',
  'content_filter',
]);

/** Quota diagnostics can come from more than one engine path. Print only host-authored facts. */
export function providerLimitNotice(message?: string): string {
  if (message === 'The provider reported a credit or account usage limit.')
    return 'The provider reported a credit or account usage limit.';
  if (
    message === 'The provider reported a request limit. The request outcome could not be confirmed.'
  )
    return 'The provider reported a request limit. The request outcome could not be confirmed.';
  return 'The provider reported a usage limit.';
}

export function providerRejectionNotice(
  code: string | undefined,
  message: string | undefined,
): string | undefined {
  if (code === 'provider_auth' && message === PROVIDER_KEY_REJECTED) return PROVIDER_KEY_REJECTED;
  return code === 'validation' ? providerRequestNotice(message) : undefined;
}

export function hasUnconfirmedProviderOutcome(code: string | undefined, message?: string): boolean {
  return (
    message === NO_CHARGE_UNCONFIRMED ||
    (code === 'provider_unavailable' &&
      (message === 'The provider did not confirm the request outcome.' ||
        responseProtocolNotice(message) !== undefined)) ||
    (code === 'provider_rate_limit' &&
      message ===
        'The provider reported a request limit. The request outcome could not be confirmed.')
  );
}

const WRITE_FACTS = {
  missing_parent: 'File not written. The folder is missing.',
  mode: 'The current mode does not allow this write.',
  protected: 'This path is protected. Ask for the report in chat.',
  declined: 'Write declined. New content, paths or folders follow the current mode’s permissions.',
  uncertain: 'The file may have changed. Check it before continuing.',
  written: 'File written.',
} satisfies Record<NonNullable<ToolCallView['writeOutcome']>, string>;

function writeNotice(summary: TurnSummary, dash: string): string | undefined {
  const facts = summary.toolStop;
  if (!facts) return undefined;
  const messages: string[] = [];
  if (facts.uncertain) messages.push(WRITE_FACTS.uncertain);
  if (facts.written) {
    const writtenNotice = () => {
      if (facts.uncertain) return 'An earlier write completed. Inspect that change too.';
      if (summary.stopReason === 'aborted')
        return 'File written before the stop. Inspect the change.';
      return 'File written. A later step failed. Inspect the change.';
    };
    messages.push(writtenNotice());
  }
  if (facts.refusal) {
    const scope = facts.written || facts.uncertain ? `Last write attempt ${dash} ` : '';
    messages.push(scope + WRITE_FACTS[facts.refusal]);
    if (facts.refusal === 'missing_parent')
      messages.push('Review the destination before asking to create the folders.');
    if (facts.refusal === 'mode')
      messages.push('Ask for the report in chat or choose a writing mode.');
  }
  return messages.length > 0 ? messages.join(' ') : undefined;
}

function saveStatus(detail: StopDetails): string {
  switch (detail.history()) {
    case 'saved':
      return 'Saved through the stop';
    case 'not-kept':
      return (detail.earlier ? 'Earlier chat saved. ' : '') + 'This turn was not kept';
    case 'unconfirmed':
      return 'Save unconfirmed';
    case 'unavailable':
      return 'History unavailable';
  }
}

function memoryEligibility(memory: TurnSummary['memoryPolicy'], detail: StopDetails): string {
  if (!detail.retained) return 'This exchange is absent from history.';
  if (memory?.type === 'none') return 'Memory was off. Prior turns are excluded.';
  if (memory?.type === 'window') return 'Only turns in the history window are eligible.';
  if (memory?.type === 'summary') return 'A summary may replace earlier text and omit details.';
  return 'History selection is unknown.';
}

function previousExchanges(detail: StopDetails): string {
  if (detail.earlier === undefined) return 'History unavailable.';
  if (detail.earlier) return 'Earlier exchanges saved.';
  return 'No earlier saved exchanges.';
}

function callRecords(detail: StopDetails): string {
  if (detail.retained)
    return (
      (detail.history() === 'saved' ? 'Saved' : 'In memory at the stop') +
      ' · ' +
      detail.records +
      (detail.records === 1 ? ' call record.' : ' call records.')
    );
  return 'No call records kept with the chat. Check effects separately.';
}

/** Frozen at the stop. A conversation receipt never proves a later model
 * invocation, a worker delivery, or a file effect. No error body is copied. */
export function stoppedTurnFields(summary: TurnSummary, detail: StopDetails) {
  const eligible = memoryEligibility(summary.memoryPolicy, detail);
  const earlier = previousExchanges(detail);
  const records = callRecords(detail);
  const incomplete =
    summary.incomplete !== undefined ||
    hasUnconfirmedProviderOutcome(summary.errorCode, summary.errorMessage) ||
    providerRejectionNotice(summary.errorCode, summary.errorMessage) !== undefined ||
    scopedRefusalNotice(summary.errorMessage) !== undefined ||
    (summary.errorCode === 'validation' && summary.errorMessage === ROUTE_CHARGE_HELD);
  const metrics = turnMetrics(summary, true, incomplete).filter(Boolean).join(' | ');
  return [
    {
      name: '',
      value:
        writeNotice(summary, '-') ??
        (summary.toolsRan
          ? 'Check any changes. Repeating a request can repeat actions.'
          : 'Review the stop before continuing.'),
    },
    { name: 'Earlier chat', value: earlier },
    { name: 'This request', value: saveStatus(detail) + '.' },
    ...(detail.retained
      ? [{ name: '', value: 'Kept the request and stop marker. Unfinished answer omitted.' }]
      : []),
    { name: 'Tool records', value: records },
    {
      name: 'Worker results',
      value: detail.activity
        ? 'Check /activity for each result and its delivery status.'
        : 'Delivery unknown. No Activity view in this chat.',
    },
    { name: 'What a new message can include', value: eligible },
    ...(detail.retained && summary.memoryPolicy?.type !== 'none'
      ? [
          { name: '', value: 'Selected turns may include receipts and answered questions.' },
          { name: '', value: 'Ordinary arguments and results stay out of receipts.' },
        ]
      : []),
    { name: '', value: 'Later request contents are unknown here.' },
    {
      name: 'Turn details',
      value: (summary.errorCode ?? summary.stopReason) + ' · Mode at start · ' + detail.mode,
    },
    { name: '', value: metrics },
    { name: 'Calls', value: detail.calls },
  ];
}

function summaryReason(summary: TurnSummary): string {
  if (summary.errorMessage === undefined) return '';
  return summary.errorCode === 'tool_denied'
    ? projectDenialExplanation(summary.errorMessage)
    : sanitizeInline(summary.errorMessage).replace(/\s+/gu, ' ').trim();
}

function toolFailure(summary: TurnSummary, plain: boolean, gap: string): string {
  // Counts name the observed failures. They cannot establish why the turn stopped.
  const failed = (summary.failedTools ?? [])
    .map(({ toolId, count }) => {
      const name = [...sanitizeInline(toolId)].slice(0, 40).join('');
      if (count > 1) return `${name} ${plain ? 'x' : '×'}${count}`;
      return name;
    })
    .filter((entry) => entry.length > 0);
  const limit = summary.toolStop?.limit;
  const failureReason = () => {
    if (limit === 'correction_limit') return 'Stopped after repeated tool errors.';
    if (limit === 'corrections_disabled') return 'Tool error. Corrections are disabled.';
    if (limit === 'stopped_commands') return 'Too many commands stopped.';
    if (summary.toolStop?.uncertain || summary.toolStop?.refusal) return undefined;
    return 'A tool failed. The outcome is unclear.';
  };
  const cause = failureReason();
  const unsuccessfulCalls = () => {
    if (failed.length)
      return 'Unsuccessful calls ' + (summary.recovery ? '(recent) ' : '') + failed.join(', ');
    return undefined;
  };
  return [cause, 'error: tool_failed', unsuccessfulCalls()].filter(Boolean).join(gap);
}

function localStop(summary: TurnSummary, notice?: string): string | undefined {
  if (summary.errorCode === undefined) {
    return (
      notice ??
      (summary.stopReason === 'stop' && summary.toolsRan === false
        ? 'No tool calls'
        : summary.stopReason)
    );
  } else if (summary.errorCode === 'turn_limit' && summary.stoppedAtCheckpoint !== undefined) {
    // The person answered the continue checkpoint "stop" (ADR-0136 §2): say that, not "error: turn_limit".
    return `stopped at a checkpoint after ${summary.stoppedAtCheckpoint} tool round${summary.stoppedAtCheckpoint === 1 ? '' : 's'}`;
  } else if (
    summary.errorCode === 'validation' &&
    (summary.errorMessage === NETWORK_RESULT_WITHHELD ||
      summary.errorMessage === 'The request exceeds the approved route limit.')
  ) {
    return summary.errorMessage;
  }
  return undefined;
}

/**
 * A one-line per-turn summary: counts/codes and selected diagnostic families, with tool denials protected
 * as mixed-origin text. The finite backstop does not promise arbitrary user content is nonsensitive.
 */
export function formatTurnSummary(summary: TurnSummary, plain = false, notice?: string): string {
  const gap = legendSeparator(plain);
  const dash = plain ? '-' : '—';
  const rejection = providerRejectionNotice(summary.errorCode, summary.errorMessage);
  const refusal = scopedRefusalNotice(summary.errorMessage);
  const unconfirmed =
    refusal !== undefined || hasUnconfirmedProviderOutcome(summary.errorCode, summary.errorMessage);
  const chargeHeld =
    summary.errorCode === 'validation' && summary.errorMessage === ROUTE_CHARGE_HELD;
  const incomplete =
    chargeHeld || summary.incomplete !== undefined || unconfirmed || rejection !== undefined;
  const reason = summaryReason(summary);

  const headline = (): string => {
    const stopMessage = localStop(summary, notice);
    if (stopMessage !== undefined) {
      return stopMessage;
    } else if (rejection !== undefined) {
      return rejection;
    } else if (refusal !== undefined) {
      return refusal;
    } else if (chargeHeld) {
      return ROUTE_CHARGE_HELD;
    } else if (unconfirmed) {
      return summary.errorCode === 'provider_rate_limit'
        ? `Provider rate limit${gap}request outcome unconfirmed`
        : ['Provider request outcome unconfirmed', responseProtocolNotice(summary.errorMessage)]
            .filter(Boolean)
            .join(gap);
    } else if (summary.errorCode === 'provider_rate_limit') {
      return `error: provider_rate_limit ${dash} ${providerLimitNotice(summary.errorMessage)}`;
    } else if (
      summary.errorCode !== undefined &&
      reason.length > 0 &&
      (SAFE_MESSAGE_CODES.has(summary.errorCode) || PROVIDER_MESSAGE_CODES.has(summary.errorCode))
    ) {
      // Explain only vetted families. A denial's fixed framing does not make its optional user text trusted.
      return `error: ${summary.errorCode} ${dash} ${reason}`;
    } else if (summary.errorCode === 'tool_failed' && summary.exhaustedWeb) {
      return `error: tool_failed ${dash} ${webLimitLabel(summary.exhaustedWeb)}. No tool corrections remain.`;
    } else if (summary.errorCode === 'tool_failed') {
      return toolFailure(summary, plain, gap);
    } else {
      return `error: ${summary.errorCode}`;
    }
  };
  let head = headline();
  if (summary.errorCode === 'context_overflow') {
    head += ` ${contextOverflowRemedy(summary.memoryPolicy, summary.toolsRan ?? true)}`;
  }
  const usageMetrics = () => {
    if (summary.recovery) {
      if (incomplete) return ['usage incomplete'];
      return [];
    }
    return turnMetrics(summary, plain, incomplete);
  };
  const deniedCount = () => {
    if (summary.deniedCalls)
      return `${summary.deniedCalls} tool call${summary.deniedCalls === 1 ? '' : 's'} denied`;
    return undefined;
  };
  const parts = [
    writeNotice(summary, dash),
    deniedCount(),
    head,
    summary.recovery ? 'History in /details' : undefined,
    // The producing model (2.5.H) — present ONLY on a within-turn failover (the view-model omits it when it equals
    // the bound model), so it surfaces exactly when attribution differs from the footer. Sanitized like every id.
    summary.model === undefined ? undefined : `via ${sanitizeInline(summary.model)}`,
    ...usageMetrics(),
  ].filter((part): part is string => part !== undefined);
  return parts.join(gap);
}

function turnMetrics(summary: TurnSummary, plain: boolean, incomplete: boolean) {
  const partial =
    summary.incomplete &&
    tokenComponents(summary.incomplete).replaceAll(' · ', legendSeparator(plain));
  const tokenMetrics = () => {
    if (incomplete && summary.tokensUsed.input === 0 && summary.tokensUsed.output === 0) {
      if (partial) return undefined;
      return 'token usage unconfirmed';
    }
    return formatTokens(summary.tokensUsed, plain);
  };
  return [
    tokenMetrics(),
    partial ? 'partial ' + partial : undefined,
    incomplete && (partial || summary.tokensUsed.input > 0 || summary.tokensUsed.output > 0)
      ? 'usage incomplete'
      : undefined,
    // `↑` is net of cache, so a turn that reused a cached prefix would read as a tiny request; say what share came from it.
    summary.cache === undefined ? undefined : formatCacheShare(summary.cache),
    // The time the SYSTEM took: a wait on an approval card is the person's, shown on its own.
    summary.durationMs === undefined
      ? undefined
      : formatDuration(Math.max(0, summary.durationMs - (summary.waitedMs ?? 0))),
    summary.waitedMs === undefined
      ? undefined
      : `${formatDuration(summary.waitedMs)} waiting for you`,
  ];
}

/** One policy-aware remedy for classified overflows and the legacy endpoint-message heuristic. */
export function contextOverflowRemedy(
  memory: Readonly<Memory> | undefined,
  toolsRan: boolean,
): string {
  const history =
    memory?.type === 'none'
      ? 'Use a shorter message or choose a model with a larger context window.'
      : memory?.type === 'window'
        ? 'Use `/trim`, shorten the message, or choose a model with a larger context window; a smaller `window_size` applies to a new session.'
        : 'Run `/compact` or `/trim`, shorten the message, or choose a model with a larger context window.';
  const continuation = toolsRan
    ? 'Check the effects of tools that already ran before asking to continue; resending can repeat them.'
    : 'Then send the revised request.';
  return `${history} ${continuation} The session is still active.`;
}

/**
 * An **actionable, secret-free recovery hint** for a failed turn's `ErrorCode` (2.5.H) — a one-line next step that
 * makes explicit **the session survives** (a failed turn settles `session:turn_completed`, never a terminal, so the
 * REPL stays live). Extends the "say so plainly" philosophy from the 2.5.A capability gap to the transport / quota /
 * limit classes. Returns `undefined` for a code that is structurally unreachable on the chat
 * `session:turn_completed.error` path: a cancel settles as `stopReason: 'aborted'` with **no** `error`, so
 * `cancelled` never appears there; `sandbox_error` and `run_timeout` are WorkflowEngine-only (a provider timeout on
 * the session path classifies as `provider_unavailable`). The returned string is ALWAYS a static host label — it
 * never interpolates the provider `message`. The session limit uses a bounded number from the view state.
 */

export function errorRecoveryHint(
  code: string | undefined,
  message?: string,
  context?: Pick<
    TurnSummary,
    | 'memoryPolicy'
    | 'toolsRan'
    | 'stoppedAtCheckpoint'
    | 'sessionTurnCap'
    | 'advice'
    | 'exhaustedWeb'
    | 'toolStop'
  >,
): string | undefined {
  if (noChargeNotice(message) !== undefined)
    return context?.advice?.host === 'plain'
      ? 'Review reported usage and any effects before sending again.'
      : 'Check /cost for usage and /cost --receipts for open USD holds. Review any effects before sending again.';
  if (scopedRefusalNotice(message) !== undefined)
    return 'Review open receipts with /cost --receipts.';
  if (hasUnconfirmedProviderOutcome(code, message)) {
    const warning =
      'The provider may have processed the request. Check its request history if available before sending again.';
    if (!responseProtocolNotice(message) || context?.advice?.host === 'plain') return warning;
    return (
      warning +
      ' Check /details and affected files, /activity for workers and workflows, and /models for tool support.'
    );
  }
  if (
    (code === 'tool_failed' || code === 'tool_denied') &&
    (context?.toolStop?.refusal || context?.toolStop?.uncertain)
  )
    return undefined;
  if (code === 'tool_failed' && context?.exhaustedWeb)
    return 'Review completed calls in /details before continuing. Repeating the request could repeat an action.';
  const check = 'Check the target before continuing. Repeating the request could repeat an action.';
  if (code === 'validation' && message !== undefined) {
    const route = routeAdvice(message, context?.advice);
    if (route) return context?.toolsRan ? route + ' ' + check : route;
    const rejection = providerRequestNotice(message);
    if (rejection !== undefined) {
      const action =
        rejection === providerRequestNotice(413)
          ? 'Shorten the message or start a fresh chat with less context.'
          : rejection === providerRequestNotice(409)
            ? 'Check the provider’s request history for a conflicting operation.'
            : rejection === providerRequestNotice(422)
              ? 'Check the selected model’s supported request fields and effort in /models.'
              : 'Check the selected model and available tools in /models.';
      return context?.toolsRan ? action + ' ' + check : action;
    }
  }
  if (context?.toolsRan) {
    if (code === 'provider_auth')
      return providerAdvice(message === PROVIDER_KEY_REJECTED, context.advice) + ' ' + check;
    if (code === 'content_filter') return 'The provider blocked the content. ' + check;
    if (code === 'tool_failed' || code === 'internal')
      return 'The turn stopped after a tool call. ' + check;
  }
  switch (code) {
    case 'provider_rate_limit':
      if (message === 'The provider reported a credit or account usage limit.')
        return creditAdvice(context?.advice);
      return 'Check the provider’s usage limit, credit balance or reset time. The session is still active.';
    case 'provider_unavailable':
      return 'Check the provider connection or choose another model in /models. The session is still active.';
    case 'provider_auth':
      return providerAdvice(message === PROVIDER_KEY_REJECTED, context?.advice);
    case 'content_filter':
      return 'The provider blocked the content by its policy. The session is still active; rephrase and resend.';
    case 'context_overflow':
      return undefined; // The visible engine fact and the same policy-aware remedy are in the summary.
    case 'validation':
      if (message === NETWORK_RESULT_WITHHELD)
        return 'Review /models. The network request already completed. Do not repeat it.';
      if (
        message === 'OpenAI Chat Completions rejected the combination of tools and reasoning.' ||
        message === 'This model requires the Responses API for tool calls.'
      )
        return 'Open /models and select a model that supports tools on this connection. Your session and effort setting are unchanged.';
      if (looksLikeContextOverflow(message))
        return `The request exceeded the model context window. ${contextOverflowRemedy(context?.memoryPolicy, context?.toolsRan ?? true)}`;
      return context?.toolsRan
        ? 'Review input limits and tool support in /models. ' + check
        : undefined;
    case 'tool_failed':
      return 'The session is still active. Check the target before continuing. Repeating the request could repeat an action.';
    case 'tool_unavailable':
      // A network tool can be configured but unable to send. Do not suggest replacing the session.
      if (message === NETWORK_TOOL_UNAVAILABLE)
        return 'Check your connection. Review /details and /permissions before continuing. The session is still active.';
      // A host/config gap — the capability arm (`fs`/`process`/`egress`/…) is not wired for the SESSION, so a plain
      // resend re-fails identically (it is not a `/mode`-style runtime toggle). Do NOT promise the model can just
      // proceed without it; guide to rephrasing / re-wiring — mirrors the tool_failed no-blind-retry correction.
      return "That tool isn't wired for this session (a host/config gap). The session is still active; rephrase to avoid needing it, or wire the capability and start a fresh session.";
    case 'tool_denied':
      if (
        message === 'Search stopped for this turn. Check the previous search before trying again.'
      )
        return 'Inspect the last search in /details before trying again. The session is still active.';
      return "The tool was denied. Check the reported reason and the session's permissions or safety requirements. Help: https://github.com/HodeTech/Relavium/blob/main/docs/runbooks/troubleshoot-tool-denials.md. The session is still active.";
    case 'budget_exceeded':
      return spendingAdvice(message, context?.advice) + (context?.toolsRan ? ' ' + check : '');
    case 'effect_needs_attention':
      // An external effect whose outcome this process cannot establish (ADR-0080). The session SURVIVES — a
      // chat discloses and continues rather than blocking, because there is no operator queue here — but the
      // hint must not suggest resending: a resend is the duplicate the journal exists to prevent. Point at
      // the target, which is the only place the truth lives.
      return 'A tool may have completed its effect before the error — this is not retried automatically, because retrying could repeat it. The session is still active; check the target before asking again.';
    case 'turn_limit':
      if (context?.stoppedAtCheckpoint !== undefined)
        return 'You stopped the turn at a checkpoint. The session is still active; send another message to continue.';
      return (
        turnAdvice(message, context?.sessionTurnCap, context?.advice) +
        (context?.toolsRan && context.sessionTurnCap === undefined ? ' ' + check : '')
      );
    case 'internal':
      // No `correlationId` on the session path (that field is WorkflowEngine-only, ADR-0036), so do not send the
      // user looking for a log id that this surface never produces — and no dangling "report it" with no channel.
      return 'An unexpected error occurred. The session is still active; try again — `/doctor` can check your setup if it keeps happening.';
    default:
      // Structurally unreachable on the session `turn_completed.error` path (`cancelled` settles as `aborted` with
      // no error; `sandbox_error` / `run_timeout` are WorkflowEngine-only) OR an unknown/future code — no hint.
      return undefined;
  }
}

/** Only ordinary completions are secondary. A stop, denied action, partial
 * usage record or model change must keep its full contrast and wording. */
function routineMetrics(summary: TurnSummary): boolean {
  return (
    summary.stopReason === 'stop' &&
    summary.errorCode === undefined &&
    summary.recovery === undefined &&
    summary.toolStop === undefined &&
    summary.deniedCalls === undefined &&
    summary.incomplete === undefined &&
    summary.model === undefined &&
    !summary.failedTools?.length
  );
}

/**
 * Project ONE transcript entry to its LOGICAL display lines — prefixes, styles, and display-boundary sanitization,
 * but NO width-wrapping (a returned `text` may still contain `\n`). The screen and the unwrapped document share
 * {@link entryContent} and {@link summaryLines}. Only the screen can judge whether Markdown left a visible
 * body, so it formats the summary after layout. The document keeps the full wording (ADR-0145 §6).
 *
 * A `user` entry becomes `> {text}` (the TEXT FORM's own prefix,
 * {@link TEXT_FORM_YOUR_TURN}, in every form of the screen: the `/edit`, `/copy` and `/scrollback` documents keep it, and
 * the screen takes it off and draws the host's marker in the margin instead, {@link wrapEntry}); a `notice` its text; an
 * `assistant` entry its text, then the one-line summary (a leading space), then the optional recovery-hint line (the
 * screen draws both at the content column without the space). A `tools` entry is up to four calls joined per row (the
 * screen draws one call per row, {@link wrapEntry}). These are the documents, byte for byte (ADR-0145 §6).
 */
export function entryLines(
  entry: TranscriptEntry,
  displays?: ReadonlyMap<string, ToolDisplay>,
  plain = false,
): DisplayLine[] {
  const lines = entryContent(entry, displays, plain);
  return entry.role === 'assistant' && entry.summary
    ? lines.concat(summaryLines(entry.summary, plain, false))
    : lines;
}

function entryContent(
  entry: TranscriptEntry,
  displays: ReadonlyMap<string, ToolDisplay> | undefined,
  plain: boolean,
): DisplayLine[] {
  if (entry.role === 'tools') {
    const toolContent = (): DisplayLine[] => {
      const lines: DisplayLine[] = [];
      for (let start = 0; start < entry.calls.length; start += 4)
        lines.push({
          style: 'notice',
          text: entry.calls
            .slice(start, start + 4)
            .map((call) => formatToolCall(call, displays?.get(call.id)))
            .join(' · '),
        });
      if ((entry.omitted ?? 0) > 0) {
        const last = lines.at(-1);
        if (last !== undefined)
          lines[lines.length - 1] = {
            ...last,
            text:
              last.text + ` · ${entry.omitted} omitted ${entry.omitted === 1 ? 'call' : 'calls'}`,
          };
        else
          lines.push({
            style: 'notice',
            text: `${entry.omitted} omitted ${entry.omitted === 1 ? 'call' : 'calls'}`,
          });
      }
      return lines;
    };
    return toolContent();
  }
  if (entry.role === 'user') {
    return [{ text: `${TEXT_FORM_YOUR_TURN}${stripTerminalControls(entry.text)}`, style: 'user' }];
  }
  if (entry.role === 'notice') {
    const text = stripTerminalControls(entry.text);
    return [
      { text: entry.turn ? formatTurnSummary(entry.turn, plain, text) : text, style: 'notice' },
    ];
  }
  return [{ text: stripTerminalControls(entry.text), style: 'assistant' }];
}

function summaryLines(
  summary: TurnSummary | undefined,
  plain: boolean,
  hasVisibleScreenReply: boolean,
): DisplayLine[] {
  if (!summary) return [];
  const lines: DisplayLine[] = [];
  const muted = hasVisibleScreenReply && routineMetrics(summary);
  const label = muted && summary.toolsRan === false ? '0 tools' : undefined;
  lines.push({
    text: ` ${formatTurnSummary(summary, plain, label)}`,
    style: 'summary',
    ...(muted ? { muted: true } : {}),
  });
  const hint = errorRecoveryHint(summary.errorCode, summary.errorMessage, summary);
  if (hint !== undefined) lines.push({ text: ` ${plain ? '->' : '→'} ${hint}`, style: 'hint' });
  return lines;
}

/** The parsed markdown of a reply, per entry: a re-wrap at a new width lays the same blocks out again. */
const entryParseCache = new WeakMap<TranscriptEntry, readonly MarkdownBlock[]>();

/**
 * `text` wrapped at `cols` as rows of `style`: the first row carries `margin` (absent: a blank margin) and every later row, a wrapped row or a line
 * after a newline, HANGS under it with a blank margin, starting at its text (the space the wrap broke at is dropped: review round 1, D-2). The one
 * way a row gets a host mark: from the host's role, never from the text. The text goes through the screen's filter BEFORE it is wrapped (review
 * round 3, R3S-1: a rewrite can change the width the wrap measures, so a row is laid out from the text as it is drawn).
 */
function hangingRows(
  text: string,
  style: LineStyle,
  cols: number,
  margin?: MarginRole,
): DisplayLine[] {
  return wrapText(screenText(text), cols, true).map((row, index) =>
    index === 0 && margin !== undefined ? { text: row, style, margin } : { text: row, style },
  );
}

/**
 * A reply's own rows: the markdown laid out at `cols` with colour, the plain text wrapped at `cols` without; either from the source as the screen
 * draws it (the filter runs before the parse and the layout: review round 3, R3S-1).
 */
export const CHAT_PROSE_COLUMNS = 84;

export interface PaintedReply {
  readonly previewOnly: boolean;
  readonly columns: number;
  readonly color: boolean;
  readonly rows: readonly DisplayLine[];
}

const readingFrames = new WeakMap<TranscriptEntry, PaintedReply>();

/** A clipped paragraph can wrap at a different word than its full layout. On the first
 * reading gesture keep exactly the painted suffix, including styles. Join only when
 * the entire suffix matches the same text, allowing for spaces consumed by wrapping. */
function pinPaintedRows(rows: DisplayLine[], frame: PaintedReply): DisplayLine[] {
  const tail = frame.rows;
  if (
    !tail.length ||
    tail.length > rows.length ||
    tail.every((row, i) => row.text === rows[rows.length - tail.length + i]?.text)
  )
    return rows;
  const paintedSuffix = () => {
    const code = tail.every((row) => row.text.startsWith(CODE_GUTTER));
    const suffix = tail
      .map((row) => (code ? row.text.slice(CODE_GUTTER.length) : row.text))
      .join('')
      .replaceAll(' ', '');
    return { code, suffix };
  };
  const { code, suffix } = paintedSuffix();
  let left = suffix.length;
  if (!left) return rows;
  const matchSuffix = (row: DisplayLine) => {
    let at = row.text.length;
    const start = code && row.text.startsWith(CODE_GUTTER) ? CODE_GUTTER.length : 0;
    while (at > start && left > 0) {
      const c = row.text.charAt(--at);
      if (c !== ' ' && c !== suffix.charAt(--left)) return undefined;
    }
    return { start, at };
  };
  const replaceTail = (row: DisplayLine, index: number, start: number, at: number) => {
    const before = rows.slice(0, index);
    if (row.text.slice(start, at).trim()) {
      const text = row.text.slice(0, at);
      let remaining = at;
      const spans = row.spans?.flatMap((span) => {
        if (remaining <= 0) return [];
        const part = { ...span, text: span.text.slice(0, remaining) };
        remaining -= part.text.length;
        return [part];
      });
      before.push({ ...row, text, ...(spans ? { spans } : {}) });
    }
    return before.concat(tail);
  };
  for (let index = rows.length - 1; index >= 0; index--) {
    const row = rows[index];
    if (!row) return rows;
    const match = matchSuffix(row);
    if (!match) return rows;
    const { start, at } = match;
    if (left) continue;
    return replaceTail(row, index, start, at);
  }
  return rows;
}

/** A paused answer keeps the live parser's provisional blocks, including a verbatim open table. */
export function readingEntry(
  text: string,
  blocks: readonly MarkdownBlock[] | undefined,
  painted: PaintedReply | undefined,
): TranscriptEntry {
  const entry: TranscriptEntry = { role: 'assistant', text };
  if (blocks) entryParseCache.set(entry, blocks);
  if (painted) readingFrames.set(entry, painted);
  return entry;
}

function replyBodyRows(
  entry: TranscriptEntry,
  source: string,
  cols: number,
  color: boolean,
  mark: MarkMarkdownRow,
): DisplayLine[] {
  cols = Math.min(CHAT_PROSE_COLUMNS, cols);
  if (!color) return hangingRows(source, 'assistant', cols);
  let blocks = entryParseCache.get(entry);
  if (blocks === undefined) {
    blocks = parseMarkdown(screenText(source));
    entryParseCache.set(entry, blocks);
  }
  return layoutMarkdown(blocks, cols, mark).map(
    (line): DisplayLine => ({ ...line, style: 'assistant' }),
  );
}

/** The screen's form of a reply's summary or hint line: the document's leading space is the content column's job on the grid (OQ8). */
function contentOfLine(line: DisplayLine): string {
  return line.text.startsWith(' ') ? line.text.slice(1) : line.text;
}

/** Closed labels only. Neither a tool summary nor a search result belongs in the transcript header. */
function searchLabel(state: Exclude<ToolCallView['keyedSearch'], undefined | 'not-sent'>): string {
  switch (state) {
    case 'results':
      return 'Results returned';
    case 'empty':
      return 'No matches';
    case 'unusable':
      return 'No readable sources';
    case 'budget':
      return 'Credits unavailable';
    case 'throttle':
      return 'Rate limited';
    case 'timeout':
    case 'cancelled':
    case 'unavailable':
      return 'Outcome unknown';
    case 'key':
      return 'Check search key';
    case 'access':
      return 'Account access denied';
    case 'service':
      return 'Service unavailable';
    case 'invalid':
      return 'No usable response';
    case 'oversize':
      return 'Response too large';
    case 'locked':
      return 'Unlock keychain';
    case 'lost':
      return 'Review search account';
    case 'changed':
      return 'Search access changed';
  }
}

function webLimitLabel(kind: NonNullable<ToolCallView['webLimit']>): string {
  return (kind === 'search' ? 'Search' : 'Page') + ' limit reached for this turn';
}

type NoteDisclosure = NonNullable<Extract<TranscriptEntry, { role: 'notice' }>['disclosure']>;

/** Reserve space for an action before clipping a long informational summary.
 * Only the measured heading is clickable. Expanded text remains selectable. */
function noteHeading(note: NoteDisclosure, cols: number): DisplayLine[] {
  const plain = plainFormInForce();
  const separator = legendSeparator(plain);
  const safe = (value: string) =>
    blankMarkerGlyphs(screenText(sanitizeInline(value))).replaceAll(' · ', separator);
  const summary = safe(note.summary);
  const toggle = note.expanded ? 'collapse' : 'expand';
  const click = 'Click to ' + toggle;
  const primary = note.mouse ? click : '/details when idle';
  const fallback = separator + primary;
  // Reserve the action before fitting a generic first line, even if it almost fills the row.
  if (note.id.startsWith('note:')) {
    const hint =
      [fallback, separator + (note.mouse ? 'Click' : '/details')].find(
        (candidate) => displayWidth(candidate) + 6 <= cols,
      ) ?? '';
    const text =
      clipLine(summary, Math.max(0, cols - displayWidth(hint)), plain ? '...' : '…') + hint;
    return [
      {
        text,
        style: 'notice',
        margin: 'notice',
        muted: true,
        action: { kind: 'tool-group', id: note.id },
      },
    ];
  }
  const label =
    note.compact && displayWidth(summary + fallback) > cols ? safe(note.compact) : summary;
  const available = cols - displayWidth(label);
  const suffix = [
    fallback,
    ' ' + primary,
    ...(note.mouse ? [separator + 'Click'] : []),
    separator + '/details',
    ' /details',
  ].find((hint) => displayWidth(hint) <= available);
  // A saved interruption can need every column for the instruction to check effects.
  // Prefer the complete label to a hint when the hint alone would force truncation.
  const hint = suffix ?? (available < 0 && displayWidth(fallback) + 16 <= cols ? fallback : '');
  const text = clipLine(label, Math.max(0, cols - displayWidth(hint)), plain ? '...' : '…') + hint;
  // At widths below the interactive floor keep counts and recovery steps intact.
  const protectedLabel =
    note.compact !== undefined ||
    note.id === 'resume:history' ||
    note.id.startsWith('resume:stop:');
  return hangingRows(protectedLabel && !suffix ? label : text, 'notice', cols, 'notice').map(
    (row) => ({ ...row, muted: true, action: { kind: 'tool-group', id: note.id } }),
  );
}

type ToolGroup = NonNullable<Extract<TranscriptEntry, { role: 'tools' }>['group']>;

/** The disclosure is a read-only action on this measured row. Prefer one line.
 * Never clip an outcome or a warning to make the keyboard hint fit. */
function disclosureRows(
  id: string,
  expanded: boolean,
  workflows: NonNullable<ToolGroup['workflows']>,
  cols: number,
  toolOrigin: readonly ToolCallView[],
): DisplayLine[] {
  const { summary, outcome, accepted } = workflows;
  const label =
    (expanded ? '[-] ' : '[+] ') +
    (plainFormInForce() ? summary.replaceAll(' · ', ' | ') : summary);
  const hint = legendSeparator(plainFormInForce()) + '/details';
  const text = label + (displayWidth(label + hint) <= cols ? hint : ' /details');
  return hangingRows(
    text,
    outcome === 'success' && !accepted ? 'tool' : 'notice',
    cols,
    'toolCall',
  ).map((line) => ({
    ...line,
    toolOrigin,
    action: { kind: 'tool-group', id },
  }));
}

/** The rows of one call per row, `▸` in the margin and the call's words in the content; the omitted tail is a row of its own, unmarked. */
function toolCallRows(
  entry: Extract<TranscriptEntry, { role: 'tools' }>,
  cols: number,
  displays: ReadonlyMap<string, ToolDisplay> | undefined,
): DisplayLine[] {
  const group = entry.group;
  const rows: DisplayLine[] = [];
  if (group?.workflows) {
    rows.push(...disclosureRows(group.id, group.expanded, group.workflows, cols, entry.calls));
    if (!group.expanded) return rows;
  } else if (group !== undefined) {
    const failed = entry.calls.filter(
      (call) =>
        call.outcome === 'failure' || (call.outcome === undefined && call.success === false),
    ).length;
    const skipped = entry.calls.filter((call) => call.outcome === 'denied' && call.webLimit).length;
    const stopped = entry.calls.filter(
      (call) => call.outcome === 'denied' && call.searchSkipped,
    ).length;
    const denied =
      entry.calls.filter((call) => call.outcome === 'denied').length - skipped - stopped;
    const unknown = entry.calls.filter(
      (call) =>
        call.outcome === 'unknown' ||
        (call.outcome === undefined && (!call.resolved || call.success === undefined)),
    ).length;
    const count = entry.calls.length + (entry.omitted ?? 0);
    const searches = new Set<string>();
    let unsent = 0;
    const limits = new Set<string>();
    let unsentRequests = 0;
    let sent = 0;
    let excerpts = 0;
    const guided = new Set<string>();
    for (const call of entry.calls) {
      if (call.webLimit) limits.add(webLimitLabel(call.webLimit));
      if (group.expanded || (call.outcome === 'denied' && (call.webLimit || call.searchSkipped)))
        continue;
      if (call.guidedSearch && call.guidedSearch !== 'Server text') guided.add(call.guidedSearch);
      if (call.pageExcerpt) excerpts++;
      if (call.networkNotSent) unsentRequests++;
      const state = call.keyedSearch;
      if (state === 'not-sent') unsent++;
      else if (state) {
        sent++;
        searches.add(searchLabel(state));
      }
    }
    const status = [
      ...(sent
        ? [
            sent === 1 ? 'Search sent' : String(sent) + ' searches sent',
            ...searches,
            'May use credits',
          ]
        : []),
      unsent ? (unsent === 1 ? 'Search not sent' : String(unsent) + ' searches not sent') : '',
      unsentRequests
        ? unsentRequests === 1
          ? 'Request not sent'
          : String(unsentRequests) + ' requests not sent'
        : '',
      excerpts ? String(excerpts) + (excerpts === 1 ? ' page excerpt' : ' page excerpts') : '',
      ...guided,
      ...limits,
      failed > 0 ? `${failed} failed` : '',
      skipped > 0 ? `${skipped} skipped at limit` : '',
      stopped > 0 ? `${stopped} skipped after search failed` : '',
      denied > 0 ? `${denied} denied` : '',
      unknown > 0 ? `${unknown} unresolved` : '',
      (entry.omitted ?? 0) > 0 ? `${entry.omitted} omitted` : '',
    ].filter(Boolean);
    const header = hangingRows(
      [
        `${count} tool calls`,
        ...status,
        group.expanded ? 'expanded' : 'collapsed',
        '/details',
      ].join(legendSeparator(plainFormInForce())),
      group.routine && !status.length ? 'tool' : 'notice',
      cols,
      'toolCall',
    );
    rows.push(
      ...header.map(
        (line): DisplayLine => ({
          ...line,
          toolOrigin: entry.calls,
          action: { kind: 'tool-group', id: group.id },
        }),
      ),
    );
    if (!group.expanded) return rows;
  }
  for (const call of entry.calls) {
    const toolOrigin = [call];
    const callRows = toolScreenRows(call, displays?.get(call.id), cols);
    rows.push(
      ...callRows.map(
        (line): DisplayLine =>
          group !== undefined && displays?.has(call.id) === true
            ? { ...line, toolOrigin, action: { kind: 'tool-detail', id: call.id } }
            : { ...line, toolOrigin },
      ),
    );
  }
  if ((entry.omitted ?? 0) > 0)
    rows.push(
      ...hangingRows(
        `${entry.omitted} omitted ${entry.omitted === 1 ? 'call' : 'calls'}`,
        'notice',
        cols,
      ),
    );
  return rows;
}

/**
 * The rows of one entry as the layout builds them from its text as the screen draws it (every text goes through the screen's filter before its
 * layout: {@link hangingRows}, {@link replyBodyRows}): content only, the host's roles set (see {@link wrapEntry}).
 */
function entryRows(
  entry: TranscriptEntry,
  cols: number,
  color: boolean,
  displays: ReadonlyMap<string, ToolDisplay> | undefined,
  mark: MarkMarkdownRow,
): DisplayLine[] {
  if (entry.role === 'tools') return toolCallRows(entry, cols, displays);
  const source = entryContent(entry, displays, plainFormInForce());
  const first = source[0]?.text ?? '';
  if (entry.role === 'user')
    return hangingRows(
      first.slice(TEXT_FORM_YOUR_TURN.length),
      'user',
      Math.min(cols, CHAT_PROSE_COLUMNS),
      'yourTurn',
    );
  if (entry.role === 'notice') {
    const noticeContent = (): DisplayLine[] => {
      // Fit the complete receipt first, using the same cells as the viewport.
      // A resize may remove or restore the disclosure without changing its state.
      if (entry.disclosure) {
        const original = screenText(first).replaceAll(' · ', legendSeparator(plainFormInForce()));
        if (
          entry.disclosure.expanded === undefined ||
          (!original.includes('\n') && displayWidth(original) <= cols)
        )
          return hangingRows(original, 'notice', cols, 'notice').map((line) => ({
            ...line,
            muted: true,
          }));
      }
      const header = entry.disclosure ? noteHeading(entry.disclosure, cols) : [];
      if (entry.disclosure?.expanded === false) {
        const warning = entry.disclosure.warning;
        if (warning)
          header.push(
            ...hangingRows(
              warning.replaceAll(' · ', legendSeparator(plainFormInForce())),
              'hint',
              cols,
              'notice',
            ),
          );
        return header;
      }
      return header.concat(
        noticeLines(
          entry.launches
            ? launchText(entry.launches, cols, legendSeparator(plainFormInForce()))
            : first,
          entry.hostLead,
        ).flatMap((line, index) =>
          hangingRows(
            line.text,
            'notice',
            cols,
            line.margin ?? (index === 0 && header.length === 0 ? 'notice' : undefined),
          ).map((row) =>
            !entry.informational && !entry.disclosure ? row : { ...row, muted: true as const },
          ),
        ),
      );
    };
    return noticeContent();
  }
  // Markdown can consume the last visible characters. Judge the body
  // after layout and marker removal so a lone summary keeps full contrast.
  const rows = first.trim() === '' ? [] : replyBodyRows(entry, first, cols, color, mark);
  // Format characters may survive trimming without occupying a cell.
  // Measure a copy only, keeping the original graphemes for display and selection.
  if (!rows.some((row) => displayWidth(screenModelText(row.text).replace(/\s/gu, '')) > 0))
    rows.length = 0;
  const appendSummary = (line: ReturnType<typeof summaryLines>[number]) => {
    const text = contentOfLine(line);
    const code = entry.summary?.errorCode;
    if (line.style === 'summary' && code !== undefined) {
      const stopped = code === 'turn_limit' && entry.summary?.stoppedAtCheckpoint !== undefined;
      const label = stopped ? 'stopped at a checkpoint' : 'error: ' + code;
      const start = text.indexOf(label);
      if (start < 0) rows.push(...hangingRows(text, line.style, cols));
      else
        rows.push(
          ...markedRows(text, line.style, cols, {
            start,
            end: start + label.length,
            role: stopped ? 'attention' : 'failure',
          }),
        );
    } else if (line.muted) {
      rows.push(
        ...hangingRows(text, line.style, cols).map((row) => ({ ...row, muted: true as const })),
      );
    } else rows.push(...hangingRows(text, line.style, cols));
  };
  for (const line of summaryLines(entry.summary, plainFormInForce(), rows.length > 0)) {
    appendSummary(line);
  }
  const head = rows[0];
  if (head !== undefined) rows[0] = { ...head, margin: 'agent' };
  return rows;
}

/**
 * One row as the screen draws it (review round 1, S-1; OQ4 as revised after the security sitting): the host's marker glyphs (`›`, `▸`, `⇄`) blanked,
 * in the text and in every span alike (one column for one column), and the screen's filter again. The row was laid out from filtered text, so the
 * filter changes nothing in it (it is idempotent), except where the layout joined two pieces the source kept apart (markdown emphasis between an
 * emoji and a joiner: {@link screenPieces}); such a row can grow by a column, and the full-screen viewport clips a row to its cell, so a row stays
 * one physical row (review round 3, R3S-1). The documents are built from {@link entryLines}, not from these rows, and keep every byte.
 */
function screenRow(row: DisplayLine): DisplayLine {
  const text = screenModelText(row.text);
  return row.spans === undefined
    ? { ...row, text }
    : { ...row, text, spans: screenModelSpans(row.spans) };
}

/** A row's styled pieces through the screen's filter ({@link screenPieces}) with the marker glyphs blanked in each. */
function screenModelSpans(spans: readonly MarkdownSpan[]): readonly MarkdownSpan[] {
  return screenPieces(spans).map((span) => {
    const guarded = blankMarkerGlyphs(span.text);
    return guarded === span.text ? span : { ...span, text: guarded };
  });
}

/**
 * Text a model wrote, made fit for the screen outside the transcript (the reasoning, the busy line's tokens, a running tool's words): the screen's
 * filter ({@link screenText}) and the marker glyphs blanked, as {@link screenRow} does for a transcript row. Newlines kept. Run it before the text is
 * laid out or measured (review round 3, R3S-1).
 */
export function screenModelText(text: string): string {
  return blankMarkerGlyphs(screenText(text));
}

/**
 * A laid-out markdown row of the live tail, through the same filter and blank as a finished reply's row, in its text and in every span. The stream
 * was filtered before its layout (`ScreenStream`, `chat-store.ts`), so this changes the row's width only where the layout joined two pieces.
 */
export function screenStreamRow<
  Row extends { readonly text: string; readonly spans: readonly MarkdownSpan[] },
>(row: Row): Row {
  return { ...row, text: screenModelText(row.text), spans: screenModelSpans(row.spans) };
}

/**
 * The entry's own role on a row that starts with a margin word ({@link startsWithMarginWord}) and has no role of its own: `agent` for a reply and
 * for a tool call's words, `notice` for a notice. Full-screen notices keep their word. Inline writes both roles,
 * so a screen reader hears `agent you …` where the row would have read as the person's turn (review round 1, S-2). The person's own turn is not
 * given one: its words are theirs.
 */
function speakerWord(row: DisplayLine, role: MarginRole): DisplayLine {
  return row.margin === undefined && startsWithMarginWord(row.text)
    ? { ...row, margin: role }
    : row;
}

/** The role {@link speakerWord} gives a row of an entry of `kind`, none for the person's turn. */
function speakerOf(kind: TranscriptEntry['role']): MarginRole | undefined {
  if (kind === 'user') return undefined;
  return kind === 'notice' ? 'notice' : 'agent';
}

/**
 * Wrap ONE transcript entry to its rows on the grid ([ADR-0145](../../../../../docs/decisions/0145-the-cli-has-one-surface-language.md) §6,
 * MVP-11 unit 9): every row's text is CONTENT at most `cols` (the content column) wide, and the host's mark is the row's `margin`, a role of the
 * closed set, set here and nowhere else. The person's turn is the document's line without its text-form prefix, `yourTurn` on its first row; a
 * reply's first row is `agent` (drawn only as the inline renderer's word); a tool entry is one call per row with `toolCall`; an ordinary notice starts with `notice`.
 * A host lead ({@link noticeLines}) keeps its own role. A wrapped row hangs. Every row then goes through the screen's filter ({@link screenRow}),
 * and a row of a reply, a tool call or a notice that starts with a margin word gets its entry's word ({@link speakerWord}). Built in the form the
 * mounted surface asks for (ADR-0145 §5). The per-entry unit {@link wrapTranscript} caches.
 */
function wrapEntry(
  entry: TranscriptEntry,
  cols: number,
  color: boolean,
  displays: ReadonlyMap<string, ToolDisplay> | undefined,
  plain: boolean,
): DisplayLine[] {
  const frame = readingFrames.get(entry);
  const sameGrid = frame?.columns === Math.min(cols, CHAT_PROSE_COLUMNS) && frame.color === color;
  // A short, clipped preview has history above it. Inserting the hidden head here
  // would move both that history and the selected row under the pointer.
  if (sameGrid && frame.previewOnly) return frame.rows.slice();
  const marks: SourceGroup[] = [];
  const rows = withGlyphForm(plain, () =>
    entryRows(entry, cols, color, displays, (start, block, row, first, rest) => {
      marks.push({ start, block, row, first, rest });
    }),
  );
  const speaker = speakerOf(entry.role);
  const result = rows.map((row) => {
    const screened = screenRow(row);
    return speaker === undefined ? screened : speakerWord(screened, speaker);
  });
  // Blank Markdown bodies discarded above cannot own summary selections.
  if (sameGrid) {
    const pinned = pinPaintedRows(result, frame);
    if (pinned !== result) return pinned;
  }
  if (marks.length > 0 && result[0]?.style === 'assistant') sourceGroups.set(result, marks);
  return result;
}

/**
 * The whole transcript as ONE plain-text document for the `/edit` hatch (2.6.F Step 5d, ADR-0068 §e) — the same
 * sanitized content the viewport shows ({@link entryLines}), joined UNWRAPPED so the user's editor re-flows it at its
 * own width instead of inheriting the terminal's column count. Sanitized like every other display boundary: an editor
 * renders bidi/RTL overrides, so a Trojan-Source reordering (CVE-2021-42574) in model output would spoof the reading
 * order of the very transcript the user opened it to inspect.
 */
export function transcriptDocument(transcript: readonly TranscriptEntry[]): string {
  return transcript.flatMap((entry) => entryLines(entry).map((line) => line.text)).join('\n');
}

/** Latest available assistant answer, without host summaries, tools or notices. */
export function lastAssistantAnswer(transcript: readonly TranscriptEntry[]): string | undefined {
  for (let index = transcript.length - 1; index >= 0; index -= 1) {
    const entry = transcript[index];
    if (entry?.role !== 'assistant') continue;
    const text = stripTerminalControls(entry.text);
    if (text.trim() !== '') return text;
  }
  return undefined;
}

/**
 * PER-ENTRY wrap cache (2.6.F Step 4b-3, ADR-0068 §c). A `WeakMap` keyed on the IMMUTABLE, append-only transcript
 * ENTRY object → its last wrap by width, colour and glyph form. `wrapTranscript` re-wraps the whole transcript on each append (a new
 * immutable transcript reference busts the render memo) + on each scroll keypress (`liveScrollGeometry`); caching per
 * entry turns an append into O(history) map lookups + ONE `wrapEntry` (the new entry), and a re-render at an unchanged
 * `cols` is all hits. Unlike a fixed-size LRU it NEVER thrashes on a transcript larger than the cache (the Step-4b-3
 * Opus-review pathology): it holds exactly the live entries (GC reclaims a dropped one), and a resize REPLACES each
 * entry's single cached wrap rather than accumulating. The cached `lines` are shared + read-only (the viewport only
 * reads `text`/`style`).
 */
const entryWrapCache = new WeakMap<
  TranscriptEntry,
  { cols: number; color: boolean; plain: boolean; lines: readonly DisplayLine[] }
>();

/** One entry's rows, from the per-entry cache when its width, colour and glyph form match (a tool entry with live displays is never cached). */
function cachedEntryRows(
  entry: TranscriptEntry,
  cols: number,
  color: boolean,
  displays: ReadonlyMap<string, ToolDisplay> | undefined,
  plain: boolean,
): readonly DisplayLine[] {
  if (
    entry.role === 'tools' &&
    displays !== undefined &&
    entry.calls.some((call) => displays.has(call.id))
  )
    return wrapEntry(entry, cols, color, displays, plain);
  const cached = entryWrapCache.get(entry);
  if (cached?.cols === cols && cached.color === color && cached.plain === plain)
    return cached.lines;
  const lines = wrapEntry(entry, cols, color, undefined, plain);
  entryWrapCache.set(entry, { cols, color, plain, lines });
  return lines;
}

/**
 * Whether one blank row separates `entry` from the entry drawn before it (OQ3, the frame `chat-idle-80x24.png`): before each turn of the person
 * and each reply, except the first entry of all; a tool entry and a notice hug the entry above. The separator is drawn, not cached: it depends on
 * the neighbour, not on the entry.
 */
export function entryGap(previous: TranscriptEntry | undefined, entry: TranscriptEntry): boolean {
  return previous !== undefined && (entry.role === 'user' || entry.role === 'assistant');
}

/** The separator row {@link entryGap} asks for: no content, no mark. */
const GAP_ROW: DisplayLine = Object.freeze({ text: '', style: 'assistant' });

/** One step of {@link walkTranscript}: an entry, whether a separator row precedes it, and its own rows. */
interface TranscriptStep {
  readonly gap: boolean;
  readonly rows: readonly DisplayLine[];
}

/** The transcript's entries in order, each with its separator and its rows at `cols`: the ONE walk that rows, counts and spans read. */
function* walkTranscript(
  transcript: readonly TranscriptEntry[],
  cols: number,
  color: boolean,
  displays: ReadonlyMap<string, ToolDisplay> | undefined,
  previous: TranscriptEntry | undefined,
  plain: boolean,
): Generator<TranscriptStep> {
  let before = previous;
  // Within one layout, collapsed routine successes of equal length
  // share the host wording. Rebind the click and selection to their own
  // calls. Never reuse targets, exception text or a prior frame's rows.
  const headers = new Map<number, readonly DisplayLine[]>();
  for (const entry of transcript) {
    let rows: readonly DisplayLine[];
    if (entry.role === 'tools' && entry.group?.routine && !entry.group.expanded) {
      const id = entry.group.id;
      const template = headers.get(entry.calls.length);
      if (template)
        rows = template.map((line) => ({
          ...line,
          toolOrigin: entry.calls,
          action: { kind: 'tool-group', id },
        }));
      else {
        rows = wrapEntry(entry, cols, color, displays, plain);
        headers.set(entry.calls.length, rows);
      }
    } else rows = cachedEntryRows(entry, cols, color, displays, plain);
    // An entry that draws no row (a reply with neither words nor a summary) has no separator either (review round 1, C-2), and it is not what the
    // next entry follows: a turn after it at the top of the transcript gets no separator above it (review round 2, C2-4).
    yield { gap: rows.length > 0 && entryGap(before, entry), rows };
    if (rows.length > 0) before = entry;
  }
}

// Record one row index per transcript entry when laying out a viewport.
// A resize can then reuse the visible layout without wrapping the whole
// conversation a second time or retaining a second width in the cache.
interface SourceGroup {
  readonly start: number;
  readonly block: number;
  readonly row: number;
  readonly first: number | undefined;
  readonly rest: number | undefined;
}
const sourceGroups = new WeakMap<readonly DisplayLine[], readonly SourceGroup[]>();
const entryStarts = new WeakMap<readonly DisplayLine[], readonly number[]>();

export interface TranscriptAnchor {
  readonly entry: number;
  readonly source?: SourceGroup | undefined;
  readonly position: number;
}

// Soft wrapping consumes separators. Measure the content of each row
// independently of omitted spaces and hanging indentation.
function rowUnits(
  rows: readonly DisplayLine[],
  index: number,
  group: SourceGroup | undefined,
): number {
  const prefix = index === group?.start ? group.first : group?.rest;
  const content = rows[index]?.text.slice(prefix ?? 0).replace(/\s/gu, '') ?? '';
  return Math.max(1, displayWidth(content));
}

export function transcriptAnchor(
  rows: readonly DisplayLine[],
  offset: number,
): TranscriptAnchor | undefined {
  const starts = entryStarts.get(rows);
  if (!starts || offset < 0 || offset >= rows.length) return undefined;
  let low = 0;
  let high = starts.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if ((starts[middle] ?? rows.length) <= offset) low = middle + 1;
    else high = middle;
  }
  const entry = low - 1;
  const start = starts[entry];
  if (start === undefined) return undefined;
  const groups = sourceGroups.get(rows);
  const group = groups?.findLast((item) => item.start >= start && item.start <= offset);
  let position = 0;
  for (let index = group?.start ?? start; index < offset; index++)
    position += rowUnits(rows, index, group);
  return { entry, position, source: group };
}

export function reflowTranscriptOffset(
  rows: readonly DisplayLine[],
  anchor: TranscriptAnchor,
): number | undefined {
  const starts = entryStarts.get(rows);
  const start = starts?.[anchor.entry];
  if (!starts || start === undefined) return undefined;
  let end = starts[anchor.entry + 1] ?? rows.length;
  let first = start;
  let target: SourceGroup | undefined;
  if (anchor.source) {
    const source = anchor.source;
    const groups = sourceGroups.get(rows);
    const at = groups?.findIndex(
      (group) =>
        group.start >= start &&
        group.start < end &&
        group.block === source.block &&
        group.row === source.row,
    );
    if (groups && at !== undefined && at >= 0) {
      target = groups[at];
      first = target?.start ?? start;
      end = Math.min(end, groups[at + 1]?.start ?? end);
    }
  }
  let position = anchor.position;
  for (let index = first; index < end; index++) {
    position -= rowUnits(rows, index, target);
    if (position < 0) return index;
  }
  return Math.max(first, end - 1);
}

/**
 * Whether `entry` draws a row on `grid` (a reply with neither words nor a summary, or a tool entry with no call, draws none): the inline renderer
 * prints one entry at a time and skips such an entry when it looks for the one its next entry follows, as {@link transcriptRows} does.
 */
export function entryDrawsRows(
  entry: TranscriptEntry,
  grid: ChatGrid,
  color = false,
  displays?: ReadonlyMap<string, ToolDisplay>,
  plain = !color,
): boolean {
  if (!Number.isFinite(grid.content) || grid.content < 1) return false;
  return cachedEntryRows(entry, grid.content, color, displays, plain).length > 0;
}

/**
 * Flatten the completed transcript into width-wrapped, style-tagged {@link DisplayLine}s at `cols` (the low-level form: the chat's callers
 * pass a grid to {@link transcriptRows}, which calls this at the content column's width). Every entry's rows are {@link wrapEntry}'s (content
 * only, the host's mark as the row's `margin`, a wrapped row hanging), with one blank row before a turn and a reply ({@link entryGap}).
 * `previous` is the entry drawn before `transcript[0]` (the inline renderer prints one entry at a time). Every text is sanitized at the display
 * boundary ({@link entryLines}), so a streamed or pasted control sequence can neither forge a row nor inject ANSI. The scroll math is defined
 * over the returned line count: one line is one terminal row.
 */
export function wrapTranscript(
  transcript: readonly TranscriptEntry[],
  cols: number,
  color = false,
  displays?: ReadonlyMap<string, ToolDisplay>,
  previous?: TranscriptEntry,
  plain = !color,
): DisplayLine[] {
  if (!Number.isFinite(cols) || cols < 1) return [];
  const out: DisplayLine[] = [];
  const starts: number[] = [];
  const groups: SourceGroup[] = [];
  for (const step of walkTranscript(transcript, cols, color, displays, previous, plain)) {
    starts.push(out.length);
    if (step.gap) out.push(GAP_ROW);
    const marks = sourceGroups.get(step.rows);
    if (marks) for (const mark of marks) groups.push({ ...mark, start: out.length + mark.start });
    for (const line of step.rows) out.push(line);
  }
  entryStarts.set(out, starts);
  if (groups.length) sourceGroups.set(out, groups);
  return out;
}

/**
 * The transcript's rows on the chat's grid (MVP-11 unit 9): wrapped at the content column ({@link ChatGrid.content}). The ONE function the
 * viewport's rows, the scroll geometry, the drag-copy and the inline renderer read, so the width they lay the transcript out at cannot differ
 * (a source-pin test holds every other caller off {@link wrapTranscript} and {@link liveScrollGeometry}). A suspended grid has no rows.
 */
// Scroll, viewport and selection consume the very same immutable wrapped rows.
// A wheel burst no longer allocates and flattens the entire history for each notch.
const transcriptLayoutCache = new WeakMap<
  readonly TranscriptEntry[],
  {
    cols: number;
    color: boolean;
    plain: boolean;
    displays: ReadonlyMap<string, ToolDisplay> | undefined;
    rows: DisplayLine[];
  }
>();

export function transcriptRows(
  transcript: readonly TranscriptEntry[],
  grid: ChatGrid,
  color = false,
  displays?: ReadonlyMap<string, ToolDisplay>,
  previous?: TranscriptEntry,
  plain = !color,
): DisplayLine[] {
  if (previous !== undefined)
    return wrapTranscript(transcript, grid.content, color, displays, previous, plain);
  const cached = transcriptLayoutCache.get(transcript);
  if (
    cached?.cols === grid.content &&
    cached.color === color &&
    cached.plain === plain &&
    cached.displays === displays
  )
    return cached.rows;
  const rows = wrapTranscript(transcript, grid.content, color, displays, undefined, plain);
  transcriptLayoutCache.set(transcript, { cols: grid.content, color, displays, plain, rows });
  return rows;
}

/** The live scroll geometry ({@link liveScrollGeometry}) of the transcript on the chat's grid. */
export function transcriptScrollGeometry(
  transcript: readonly TranscriptEntry[],
  grid: ChatGrid,
  measuredHeight: number,
  color = false,
  displays?: ReadonlyMap<string, ToolDisplay>,
  plain = !color,
): ScrollGeometry {
  return {
    totalLines: transcriptRows(transcript, grid, color, displays, undefined, plain).length,
    height: measuredHeight,
  };
}

/**
 * What a drag-copy of `range` puts on the clipboard (OQ9): the selected cells of the transcript's rows on the grid, the CONTENT a person sees
 * and nothing of the margin (the rows' text is content only), so the person's turn copies as their words without a `> ` (the `/copy` document
 * is the text form with it). The one copy path of both chat hosts.
 */
export function transcriptSelectionText(
  transcript: readonly TranscriptEntry[],
  grid: ChatGrid,
  range: SelectionRange,
  color = false,
  displays?: ReadonlyMap<string, ToolDisplay>,
  plain = !color,
): string {
  return selectionText(
    transcriptRows(transcript, grid, color, displays, undefined, plain).map((line) => line.text),
    range,
  );
}

/**
 * The rows `transcript[index]` occupies in {@link transcriptRows} on `grid`, its separator row excluded: `[start, end)`. Counted in ONE walk
 * over the prefix that includes the entry, so the separator before it is counted where it is drawn and the entry's rows are the very rows
 * drawn (the measured-frame acknowledgement reads it: a two-pass count that wraps the entry alone loses its separator and claims one row too
 * few). `undefined` for an index outside the transcript or a suspended grid.
 */
export function transcriptEntrySpan(
  transcript: readonly TranscriptEntry[],
  index: number,
  grid: ChatGrid,
  color = false,
  displays?: ReadonlyMap<string, ToolDisplay>,
  plain = !color,
): { readonly start: number; readonly end: number } | undefined {
  if (!Number.isInteger(index) || index < 0 || index >= transcript.length) return undefined;
  if (!Number.isFinite(grid.content) || grid.content < 1) return undefined;
  let row = 0;
  let at = 0;
  for (const step of walkTranscript(
    transcript.slice(0, index + 1),
    grid.content,
    color,
    displays,
    undefined,
    plain,
  )) {
    if (step.gap) row += 1;
    if (at === index) return { start: row, end: row + step.rows.length };
    row += step.rows.length;
    at += 1;
  }
  return undefined;
}

/**
 * The LIVE alt-screen scroll geometry for a scroll keypress (2.6.F Step 4b-2, [ADR-0068](../../../../docs/decisions/0068-full-screen-tui-renderer-ink7-harness.md) §c):
 * the transcript wrapped at the CURRENT width for an up-to-the-tick `totalLines`, paired with the viewport's
 * last-measured `height`. The owner reads this by wrapping the store's transcript AT the keypress (a rare, user-driven
 * event — never per frame) so `reduceScroll` sees the freshest bottom, rather than the `onMeasure`-lifted geometry ref
 * which lags by up to one commit: a burst of streamed lines landing between a commit and its post-commit measure
 * effect would leave the ref's `totalLines` UNDER-counted, and `settle` would then resume-follow against that stale
 * (too-small) bottom — yanking a paused reader to the tail on a single PgDn (Step-4b-2 Sonnet review). The `height`
 * lag is benign by contrast: it only changes on a resize / live-region reflow (which re-renders + re-measures), and
 * the viewport re-clamps the window against its own fresh `props.lines.length` regardless.
 */
export function liveScrollGeometry(
  transcript: readonly TranscriptEntry[],
  cols: number,
  measuredHeight: number,
  color = false,
  displays?: ReadonlyMap<string, ToolDisplay>,
): ScrollGeometry {
  return {
    totalLines: wrapTranscript(transcript, cols, color, displays).length,
    height: measuredHeight,
  };
}

/**
 * What `Esc` says while a turn runs (ADR-0145 §2, the decide class: it stops the turn and keeps the session, EA7). One constant for the
 * busy line, the abort hint under streamed content and the paused-display line, so the key says the same words on every state of the turn.
 */
export const STOP_THE_TURN = exitKey.decide('stops the turn');

/** What `Esc` says while a compaction or a `!` command runs: the same abort, stated for what is being cancelled. */
const CANCEL_IT = exitKey.decide('cancels it');

/** The in-flight busy line: its text plus whether it renders as a DIM, truncate-end STATUS line (compaction /
 *  shell / the pre-token "Working…" line) or as PLAIN, full-width streaming CONTENT (the answer token line). */
export interface BusyLine {
  readonly text: string;
  readonly dim: boolean;
}

/**
 * Assemble the in-flight busy line (2.5.H) — extracted from the ink render so its branch matrix is unit-tested
 * without mounting React. Four states in priority order:
 *  1. the labeled compaction moment (ADR-0062 §7);
 *  2. the `!`-shell command line (2.5.D);
 *  3. the pre-first-token live-turn STATUS — `Working… {elapsed} · Esc stops the turn`, a whole-second timer + the abort
 *     hint, so a running turn never reads as a frozen bare spinner;
 *  4. the streaming answer CONTENT — with a leading `…` elision marker when the live buffer's head scrolled out (a
 *     VISIBLE loss, not the old silent drop).
 * Every dynamic value (`busyCommand`, `liveTokens`) is terminal-sanitized here at the display boundary. `elapsedMs`
 * is `undefined` before a turn starts; a status line then shows no timer. Returns the text + a `dim` flag the
 * caller maps to `<Text dim wrap>` (status) vs `<Text>` (content).
 */
export function formatBusyLine(input: {
  readonly plain?: boolean;
  readonly spinner: string;
  readonly hideStopHint?: boolean;
  readonly compacting: boolean;
  readonly busyCommand?: string | undefined;
  readonly liveTokens: string;
  readonly liveTokensTruncated: boolean;
  readonly elapsedMs?: number | undefined;
  /** True when the pre-token label should read "Thinking…" rather than "Working…" (2.5.H). This is the DERIVED
   *  "the model is plausibly reasoning" signal — the caller computes it via {@link reasoningLabelActive} (reasoning
   *  streamed this turn AND no tool call is currently executing), NOT the raw "any reasoning streamed" flag, so a
   *  tool round shows "Working…". Absent/false ⇒ a plain (or tool-running) turn shows "Working…". */
  readonly reasoningActive?: boolean | undefined;
  /** The terminal's width, for the row estimate. Absent ⇒ the projection's fallback. */
  readonly columns?: number | undefined;
  /** How many rendered rows the streaming content may occupy (including the host's stream footer). Absent ⇒ unbounded, the
   *  INLINE renderer's behaviour: it has no fixed-height frame to overflow. */
  readonly maxRows?: number | undefined;
}): BusyLine {
  const plain = input.plain === true;
  const spinner = plain ? glyphOf('running', true) : input.spinner;
  const dots = plain ? '...' : '…';
  const status = (text: string, exit: LegendExit): BusyLine => {
    if (input.hideStopHint === true) return { text, dim: true };
    const hint = legend([], exit, plain);
    const columns = input.columns;
    const fitted =
      columns === undefined
        ? text
        : clipLine(text, Math.max(0, columns - displayWidth(hint) - 3), dots);
    return { text: fitted ? legend([{ text: fitted }], exit, plain) : hint, dim: true };
  };
  if (input.compacting) {
    return status(
      spinner + (plain ? ' Summarizing conversation...' : ' ⟳ Summarizing conversation…'),
      CANCEL_IT,
    );
  }
  if (input.busyCommand !== undefined) {
    return status(
      `${spinner} ! ${screenText(sanitizeInline(input.busyCommand))}${plain ? ' - running' : ' — running'}`,
      CANCEL_IT,
    );
  }
  // While a card waits for the person there is no busy line: the sheet takes the prompt block's place and its rule carries the wait clock
  // (ADR-0147 §2: the `Waiting for your answer` row and its spinner retired).
  // The streamed answer is the model's, drawn in the content column of the grid above the prompt (unit 9): the margin beside it is the host's and
  // blank. It goes through the screen's filter and its marker glyphs are blanked, as a finished reply's rows are ({@link screenModelText}): the
  // margin is exact in the layout, not on a terminal that measures a character wider (ADR-0145 §6, OQ4 as revised after review round 1). Both run
  // HERE, before the tail's row estimate below and before Ink lays the line out: a rewrite of the filter can change the width (review round 3).
  // Tabs expanded here too, before the row math: a terminal moves a tab to its next stop, which the layout counts as 0 columns (round 2, S2-1).
  const sanitized = expandTabs(screenModelText(stripTerminalControls(input.liveTokens)));
  if (sanitized.length === 0) {
    const label = (input.reasoningActive === true ? 'Thinking' : 'Working') + dots;
    const elapsed = input.elapsedMs === undefined ? '' : ` ${formatElapsed(input.elapsedMs)}`;
    return status(`${spinner} ${label}${elapsed}`, STOP_THE_TURN);
  }
  // The alt screen's live region is a FIXED-HEIGHT box: an unbounded busy line does not scroll, it collides with its
  // siblings and overwrites them. Bound it to the caller's row budget, the same discipline the reasoning panel uses.
  // The inline renderer passes none — it has no frame to overflow.
  const { body, tailed } =
    input.maxRows === undefined
      ? { body: sanitized, tailed: false }
      : tailToRenderedRows(sanitized, input.columns, input.maxRows);
  const elided = input.liveTokensTruncated || tailed;
  return { text: `${spinner} ${elided ? dots : ''}${body}`, dim: false };
}

/**
 * The compact mid-stream abort hint (2.5.H / EA7). The pre-first-token STATUS line carries "· Esc stops the turn"
 * inline, and the compaction/shell status lines carry their own "· Esc cancels it" — but once answer CONTENT
 * streams the busy line becomes full-width, wrapping text with no room for the affordance, even though `Esc`
 * still aborts the whole turn. Returns the standalone hint the caller renders as a dim line BENEATH the streaming
 * content, or `undefined` for a STATUS line (`busy.dim`) that already shows its inline hint — so the affordance
 * is visible for the ENTIRE turn without ever double-printing. Keyed off the same `dim` flag the caller maps, so
 * there is one source of truth for status-vs-content.
 */
export function streamingAbortHint(busy: BusyLine): string | undefined {
  return busy.dim ? undefined : legend([], STOP_THE_TURN);
}

/**
 * Whether the pre-token busy line should read "Thinking…" (vs "Working…") — the turn streamed reasoning AND no tool
 * call is currently executing (2.5.H). During a tool round the model idle-waits on the tool, so the label falls
 * back to "Working…" rather than claiming the model is thinking while a tool runs. Extracted + exported so this
 * derivation (the fix for the "Thinking… during tool execution" mislabel) is unit-tested, not just inline glue.
 * NOTE: `liveToolCalls` is bounded (`MAX_LIVE_TOOL_CALLS`); in the pathological >bound parallel-tools case an
 * evicted-but-still-unresolved old call could read as resolved here — cosmetic-only (the panel + tool lines are
 * unaffected), acceptable given the generous bound and this engine's typically-ordered resolution.
 */
export function reasoningLabelActive(
  hasReasoning: boolean,
  liveToolCalls: readonly ToolCallView[],
): boolean {
  return hasReasoning && !liveToolCalls.some((call) => !call.resolved);
}

/** The collapsible "thinking" panel (2.5.H): a header (always, carrying the Ctrl+T toggle hint) + the reasoning
 *  BODY only when EXPANDED. The caller renders it only when the turn actually streamed reasoning. */
export interface ReasoningPanel {
  readonly header: string;
  /** The reasoning text — present only when EXPANDED (`visible`); absent when collapsed. */
  readonly body?: string;
}

/** A row of the in-flight turn drawn above a docked sheet, by its role: the view colours it as the prompt block colours the same row. */
export interface DockedTurnRow {
  readonly style?: 'tool' | 'notice';
  readonly outcome?: OutcomeSpan;
  readonly text: string;
  readonly tone: 'warning' | 'tool' | 'reasoning' | 'note';
}

/**
 * The rows of the reasoning panel's body a docked sheet leaves it, at most, expanded or not ({@link dockedTurnRows}): the sheet's rule must never
 * stand under a screenful of the model's words.
 */
export const DOCKED_REASONING_BODY_ROWS = 3;
/**
 * The indent of a reasoning body row above a docked sheet, inside the content column: the docked rows stand on the grid (unit 9), so the margin
 * already keeps the model's words off the column where the sheet's rule begins; the indent sets the body under its header, as a panel's body.
 */
const DOCKED_REASONING_INDENT = '  ';

/**
 * The in-flight turn as it stays on screen while a sheet is docked ([ADR-0147](../../../../../docs/decisions/0147-a-system-started-question-is-a-sheet-with-a-frame-and-a-wait-clock.md)
 * §1, ADR-0129 "the conversation visible above it"): the lead row's warnings (newest first, one row), this turn's tool-call lines with their
 * outcomes, the reasoning panel's header and body, and the interrupt note, each cut to `columns`. NOT the busy line: under a card that waits it
 * would say `Working…`, which is false. At most `maxRows`. The HOST's rows come first (unit 8 fix wave 2, S2-2): the warnings row, the interrupt
 * note and the newest tool lines keep their room, and the reasoning gets only what is left: its header, then at most
 * {@link DOCKED_REASONING_BODY_ROWS} rows of its body (the newest, `…` where the rest was cut), each set in by two columns, so the model's words
 * never fill the rows above the sheet and none of them begins where the sheet's rule does. Pure; it reads the glyph form in force (the caller
 * runs it inside `withGlyphForm`).
 */
export function dockedTurnRows(input: {
  readonly warnings: readonly string[];
  /** The words of each call ({@link toolCallText}): the mark is the margin's, drawn by the host's `MarginRow` (unit 9), so a row here has none. */
  readonly toolLines: readonly (string | ReturnType<typeof describeCall>)[];
  readonly reasoning: ReasoningPanel | undefined;
  readonly interrupt: string | undefined;
  readonly columns: number;
  readonly maxRows: number;
}): readonly DockedTurnRow[] {
  const width = Math.max(1, Math.floor(input.columns));
  const maxRows = Math.max(0, Math.floor(input.maxRows));
  const row = (text: string, tone: DockedTurnRow['tone']): DockedTurnRow => ({
    text: clipLine(text, width, plainFormInForce() ? '...' : '…'),
    tone,
  });
  const warning =
    input.warnings.length === 0
      ? []
      : [
          row(
            [...input.warnings]
              .reverse()
              .map((said) => `${glyph('warning')} ${screenText(stripTerminalControls(said))}`)
              .join('  '),
            'warning',
          ),
        ];
  const interrupt = input.interrupt === undefined ? [] : [row(input.interrupt, 'note')];
  // The newest tool lines take the rows the warnings and the interrupt note leave; the reasoning takes what the tool lines leave.
  const toolRoom = Math.max(0, maxRows - warning.length - interrupt.length);
  const tools =
    toolRoom === 0
      ? []
      : input.toolLines.slice(-toolRoom).map((line) => {
          if (typeof line === 'string') return row(line, 'tool');
          const source = screenText(line.text);
          const clipped = { ...row(source, 'tool'), style: line.style };
          return line.outcome.end <= clipped.text.length &&
            clipped.text.startsWith(source.slice(0, line.outcome.end))
            ? { ...clipped, outcome: line.outcome }
            : clipped;
        });
  const reasoning = dockedReasoningRows(input.reasoning, width, toolRoom - tools.length);
  // Drawn in the turn's own order; a room smaller than the host's own rows keeps the newest of them (the interrupt note last).
  const rows = [...warning, ...tools, ...reasoning, ...interrupt];
  return rows.slice(Math.max(0, rows.length - maxRows));
}

/** The reasoning panel's rows above a docked sheet, in at most `room` rows: its header, then the newest rows of its body, set in, capped. */
function dockedReasoningRows(
  panel: ReasoningPanel | undefined,
  width: number,
  room: number,
): readonly DockedTurnRow[] {
  if (panel === undefined || room < 1) return [];
  const header: DockedTurnRow = { text: clipLine(panel.header, width), tone: 'reasoning' };
  const inner = Math.max(1, width - DOCKED_REASONING_INDENT.length);
  const body = panel.body ?? '';
  const lines = body === '' ? [] : body.split('\n').flatMap((line) => wrapText(line, inner));
  const keep = Math.min(DOCKED_REASONING_BODY_ROWS, room - 1, lines.length);
  if (keep < 1) return [header];
  const shown = lines.slice(-keep);
  if (shown.length < lines.length) shown[0] = `…${shown[0] ?? ''}`;
  return [
    header,
    ...shown.map(
      (line): DockedTurnRow => ({
        text: clipLine(`${DOCKED_REASONING_INDENT}${line}`, width),
        tone: 'reasoning',
      }),
    ),
  ];
}

/**
 * The max terminal ROWS the EXPANDED reasoning body may occupy (2.5.H). The store already bounds the reasoning
 * buffer to {@link MAX_LIVE_TOKEN_CHARS} (4000) CHARACTERS, but on a short/narrow terminal that wraps to many
 * dozens of rows in the live (non-`<Static>`) region — a churning, flickering panel that buries the answer below
 * it. Tailing the DISPLAYED body to the last N rendered rows (see {@link formatReasoningPanel}) keeps the panel
 * compact regardless of terminal size, while the FULL reasoning is still persisted from the raw events.
 */
export const MAX_REASONING_PANEL_LINES = 12;

/** The assumed width when the caller passes no live column count (a headless/test render, or a non-TTY stdout with
 *  no `.columns`). 80 is the conventional terminal width + the 80×24 degrade floor the harness pins. */
const REASONING_PANEL_FALLBACK_COLUMNS = 80;

/**
 * Tail `text` to its last {@link MAX_REASONING_PANEL_LINES} RENDERED rows at the given width — a long logical line
 * counts as `⌈len / columns⌉` wrapped rows (never < 1), so both many short lines AND one very long line are bounded.
 * When the single most-recent logical line alone exceeds the row budget its HEAD is sliced so the tail still fits.
 * Returns the kept body + whether anything was dropped (`tailed`), so the caller can show the head-elision marker.
 *
 * The row count is APPROXIMATE, not exact: `.length` (UTF-16 units) stands in for ink's display-width wrap, so a
 * wide-glyph (CJK/emoji) line under-counts and a combining-mark line over-counts — the panel can render up to ~2×
 * on wide text; the prepended `…` marker in {@link formatReasoningPanel} can add one more row. This matches the
 * store's existing `.length`-based cap; the bound is a
 * cosmetic anti-flicker guard, so an off-by-a-row on unusual scripts is acceptable.
 */
function tailToRenderedRows(
  text: string,
  columns: number | undefined,
  maxRows: number = MAX_REASONING_PANEL_LINES,
): { body: string; tailed: boolean } {
  // `>= 1` (not `> 0`): a fractional 0<columns<1 would floor to 0 and make `rowsOf` divide by zero. In practice
  // the caller always passes an integer ≥ 1 (`process.stdout.columns` / the Home's `size.cols`), so this is a floor.
  const width =
    columns !== undefined && Math.floor(columns) >= 1
      ? Math.floor(columns)
      : REASONING_PANEL_FALLBACK_COLUMNS;
  const rowsOf = (line: string): number => Math.max(1, Math.ceil(line.length / width));
  // Drop ONE trailing newline before splitting: a live buffer cut off right after a line break (very common
  // between stream chunks) ends in '\n', which `split` turns into a phantom empty last segment. That segment
  // would cost a full budget row (`rowsOf('')` clamps to 1) and could prematurely drop a REAL line + flash the
  // elision marker for content that hasn't arrived yet. Stripping exactly one '\n' treats the not-yet-filled
  // next line as zero rows while KEEPING any intentional trailing blank line (a "\n\n" loses only the last).
  const lines = (text.endsWith('\n') ? text.slice(0, -1) : text).split('\n');
  const kept: string[] = [];
  let rows = 0;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i] ?? '';
    if (rows + rowsOf(line) > maxRows) {
      // The tail is full. If we have kept nothing yet, this single (oldest-included) line is itself taller than the
      // whole budget — keep only its last budget×width chars so the most recent reasoning still shows. Otherwise
      // stop: the already-kept newer lines fill the budget and older ones are dropped.
      if (kept.length === 0) {
        kept.unshift(line.slice(line.length - maxRows * width));
      }
      return { body: kept.join('\n'), tailed: true };
    }
    kept.unshift(line);
    rows += rowsOf(line);
  }
  return { body: kept.join('\n'), tailed: false };
}

/**
 * Project the in-flight reasoning into the collapsible panel (2.5.H). Collapsed (default): a dim header with the
 * Ctrl+T toggle hint, so the user knows thinking is available without it flooding the view. Expanded: the header +
 * the reasoning BODY — terminal-sanitized at this display boundary (newline-preserving, it is multi-line prose),
 * bounded to ~the last {@link MAX_REASONING_PANEL_LINES} rendered rows (an approximate width count — see
 * {@link tailToRenderedRows}) so a full 4000-char buffer cannot wrap into a flickering, screen-filling panel on a
 * short terminal, with a leading `…` elision marker when the buffer's head scrolled out — via the store's char cap
 * (`liveReasoningTruncated`) OR this row tail (parity with the answer stream).
 */
export function formatReasoningPanel(input: {
  readonly plain?: boolean;
  readonly liveReasoning: string;
  readonly liveReasoningTruncated: boolean;
  readonly visible: boolean;
  /** Live terminal width in columns, for bounding the expanded body to the last N RENDERED rows. Render-only +
   *  cosmetic (parity with `nowMs`): the owner passes `process.stdout.columns` / its resize-tracked width. Absent
   *  or < 1 ⇒ the {@link REASONING_PANEL_FALLBACK_COLUMNS} default, so the row bound still applies headless/in tests. */
  readonly columns?: number | undefined;
}): ReasoningPanel {
  const header = `${input.plain ? '* Reasoning |' : '✻ Reasoning ·'} ${keyToken('Ctrl+T')} ${input.visible ? 'hide' : 'show'}`;
  if (!input.visible) {
    return { header };
  }
  // The reasoning is the model's words in the live region, drawn in the content column like the streamed answer, and filtered and blanked as it is.
  const { body, tailed } = tailToRenderedRows(
    expandTabs(screenModelText(stripTerminalControls(input.liveReasoning))),
    input.columns,
  );
  const elided = input.liveReasoningTruncated || tailed;
  const reasoningPrefix = () => {
    if (elided) {
      if (input.plain) return '...';
      return '…';
    }
    return '';
  };
  return { header, body: `${reasoningPrefix()}${body}` };
}

/**
 * A tool-call annotation line for the in-flight turn — the namespaced tool id and whether its result has
 * arrived. Never renders the tool's arguments or result bytes (those can carry user/secret data); only the id,
 * which (being model-named) is sanitized so it cannot inject terminal control sequences.
 */
export function formatToolCall(call: ToolCallView, display?: ToolDisplay): string {
  return `${glyph('toolCall')} ${toolCallText(call, display)}`;
}

/**
 * The words of a tool-call row without the host's `▸` that leads it: the margin draws the mark on the grid (unit 9), the content column carries
 * this. {@link formatToolCall} is the two joined, so the plain driver and the documents keep today's row byte for byte.
 */
export function toolCallText(call: ToolCallView, display?: ToolDisplay): string {
  return describeCall(call, display).text;
}

export function toolScreenRows(
  call: ToolCallView,
  display: ToolDisplay | undefined,
  cols: number,
): DisplayLine[] {
  const { text, outcome, style } = describeCall(call, display);
  return markedRows(text, style, cols, outcome, 'toolCall');
}

// Break spaces are dropped from continuation rows. Carry only the intersecting
// part of the typed outcome across each wrap, never a match in the target.
function markedRows(
  text: string,
  style: LineStyle,
  cols: number,
  outcome: OutcomeSpan,
  margin?: MarginRole,
): DisplayLine[] {
  const source = screenText(text);
  let offset = 0;
  return hangingRows(source, style, cols, margin).map((row) => {
    if (offset > 0) while (source[offset] === ' ') offset++;
    const start = Math.max(0, outcome.start - offset);
    const end = Math.min(row.text.length, outcome.end - offset);
    offset += row.text.length;
    return end > start ? { ...row, outcome: { start, end, role: outcome.role } } : row;
  });
}

// Preserve full contrast for unfinished decisions and warnings, including wrapped suffixes.
function toolLineStyle(
  call: ToolCallView,
  display: ToolDisplay | undefined,
  role: OutcomeSpan['role'],
): 'tool' | 'notice' {
  if (role === 'failure' || role === 'attention') return 'notice';
  if (
    call.reviewed ||
    display?.reviewed ||
    call.undoUncovered ||
    display?.undoUncovered ||
    (call.writeOutcome && call.writeOutcome !== 'written')
  )
    return 'notice';
  if (
    call.webLimit ||
    call.pageExcerpt ||
    (call.keyedSearch && call.keyedSearch !== 'results' && call.keyedSearch !== 'empty') ||
    call.networkNotSent ||
    (call.guidedSearch && call.guidedSearch !== 'Server text')
  )
    return 'notice';
  return 'tool';
}

export function describeCall(
  call: ToolCallView,
  display?: ToolDisplay,
): { text: string; outcome: OutcomeSpan; style: 'tool' | 'notice' } {
  const outcome = toolOutcome(call, display);
  // A mark is never alone: the word stands beside the glyph (`denied` is the cancelled glyph with the call's own word).
  const marks = {
    success: glyphWithWord('completed'),
    failure: glyphWithWord('failed'),
    denied: `${glyph('cancelled')} denied`,
    unknown: '? outcome unknown',
    running: plainFormInForce() ? '... running' : '… running',
  };
  // The host's `▸` is the row's margin on the grid (and leads `formatToolCall`'s string, which the plain driver and the documents write); the tool's
  // id and its target are not the host's (a model names the id, a path names the target), so a glyph of the speaker marker's set in either is blanked
  // here, where the words are built, for every consumer of this string (ADR-0145 §6). The target is sanitised by the store that built it; the row
  // strips terminal controls from it again (and makes it one line) rather than trust that. The screen's filter is the drawing site's (`screenText`).
  const name = blankMarkerGlyphs(sanitizeInline(stripTerminalControls(call.toolId)));
  const outcomeRole = (): OutcomeSpan['role'] => {
    if (outcome === 'denied') return 'failure';
    if (outcome === 'running') return 'accent';
    if (outcome === 'unknown') return 'attention';
    return outcome;
  };
  const label = (status: string, suffix = '', role: OutcomeSpan['role'] = outcomeRole()) => {
    const start = screenText(name).length + 1;
    return {
      style: toolLineStyle(call, display, role),
      text: name + ' ' + status + suffix,
      outcome: { start, end: start + status.length, role },
    };
  };
  if (call.launch === 'refused' && outcome === 'success')
    return label('launch refused · /details', '', 'attention');
  // History retains only success/error. A successful saved launch request
  // can still be waiting for confirmation, so never infer execution there.
  if (call.toolId === 'run_workflow') {
    const workflowLabel = () => {
      if (outcome === 'success' && call.workflowStatus !== 'completed')
        return label(
          glyph('completed') +
            (call.workflowStatus === 'queued' ? ' queued for confirmation' : ' request accepted'),
          '',
          'attention',
        );
      if (outcome === 'failure' && call.workflowStatus === 'failed') {
        const action = call.workflowCause === 'response_call_limit' ? 'Use smaller batches. ' : '';
        return label(
          glyph('failed') + ' failed',
          legendSeparator(plainFormInForce()) + action + 'See /activity',
        );
      }
      if (outcome === 'failure' && call.workflowStatus === 'refused')
        return label(glyph('failed') + ' refused');
      return undefined;
    };
    const workflow = workflowLabel();
    if (workflow) return workflow;
  }
  const gap = legendSeparator(plainFormInForce());
  if (call.commandExecution?.route === 'blocked') {
    const execution = call.commandExecution;
    const blockedReason = () => {
      if (execution.privateInstallFailed) return 'private install failed';
      if (execution.inspection) return 'check program and folder';
      return 'access required';
    };
    return label('not started', gap + blockedReason(), 'attention');
  }
  if (call.commandExecution) {
    const execution = call.commandExecution;
    const commandLabel = () => {
      const { route, exitCode, offline } = execution;
      const executionRoute = () => {
        if (route === 'local') return 'local';
        return 'isolated' + gap + (offline ? 'private network only' : 'network off');
      };
      const suffix =
        gap +
        executionRoute() +
        (offline?.review ? gap + String(offline.review) + ' to review' : '') +
        (offline?.omitted ? gap + 'outputs skipped' : '') +
        (call.reviewed || display?.reviewed ? gap + 'reviewed' : '') +
        toolTarget(call, display, outcome);
      if ((outcome === 'success' || outcome === 'failure') && exitCode !== 0)
        return label('exit ' + String(exitCode), suffix, 'failure');
      return label(marks[outcome], suffix);
    };
    return commandLabel();
  }
  const resultLabel = () => {
    if (call.searchSkipped && outcome === 'denied')
      return label(
        glyph('cancelled') + ' skipped',
        gap + 'Previous search failed' + gap + 'not sent',
      );
    if (call.webLimit && outcome === 'denied')
      return label(
        marks[outcome],
        gap +
          (call.webLimit === 'search' ? 'Search limit' : 'Page limit') +
          gap +
          'skipped this turn' +
          gap +
          'not sent',
      );
    const target = toolTarget(call, display, outcome);
    const limit = call.webLimit ? gap + webLimitLabel(call.webLimit) : '';
    const stats =
      display?.stats === undefined
        ? ''
        : `${gap}+${display.stats.addedLines} -${display.stats.removedLines}`;
    const uncovered = display?.undoUncovered ?? call.undoUncovered;
    const undo = uncovered === undefined ? '' : `${gap}not undoable${gap}${UNDO_REASON[uncovered]}`;
    // A fixed word, never a command or a verdict's text: the reviewer approved this one in place of a card (ADR-0158 section 10).
    const reviewed = display?.reviewed === true || call.reviewed === true ? gap + 'reviewed' : '';
    const write =
      call.writeOutcome && call.writeOutcome !== 'written'
        ? gap + WRITE_FACTS[call.writeOutcome]
        : '';
    return label(marks[outcome], write + target + limit + stats + undo + reviewed);
  };
  return resultLabel();
}

function toolTarget(
  call: ToolCallView,
  display: ToolDisplay | undefined,
  outcome: ReturnType<typeof toolOutcome>,
): string {
  const arrow = plainFormInForce() ? ' -> ' : ' → ';
  const gap = legendSeparator(plainFormInForce());
  if (call.guidedSearch) return call.guidedSearch === 'Server text' ? '' : gap + call.guidedSearch;
  if (call.networkNotSent) return gap + 'Request not sent';
  if (call.keyedSearch === 'not-sent') return gap + 'Search not sent';
  if (call.keyedSearch) {
    const keyedSearchLabel = (
      search: Exclude<ToolCallView['keyedSearch'], undefined | 'not-sent'>,
    ): string => {
      const cost = gap + 'May use credits';
      if (outcome === 'unknown') return cost;
      if (['timeout', 'cancelled', 'unavailable'].includes(search))
        return gap + 'Outcome unknown' + cost;
      return gap + 'Sent' + gap + searchLabel(search) + cost;
    };
    return keyedSearchLabel(call.keyedSearch);
  }
  // The preview names the service for review. Only show facts about the request here.
  if (call.toolId === 'web_search')
    return outcome === 'running' && display?.target === 'Exa API' ? gap + 'May use credits' : '';
  if (display?.target === undefined) return call.pageExcerpt ? arrow + 'Page excerpt' : '';
  const target = blankMarkerGlyphs(sanitizeInline(stripTerminalControls(display.target)));
  // Blank glyphs and isolated Hangul vowels or tails have no visible target.
  // Measure a copy so real file names keep their original characters.
  const visible = spaceBlankCells(screenText(target)).replace(
    /[\s\u1160-\u11ff\ud7b0-\ud7ff]/gu,
    '',
  );
  return displayWidth(visible) > 0 ? arrow + target : '';
}

/**
 * The context-fullness footer segment (ADR-0062 §7) — the LAST completed turn's input tokens as a percentage of
 * the model's context window, so an impending auto-compaction is ANTICIPATED rather than a surprise. `undefined`
 * (segment omitted) until a turn has completed AND the window is known (a custom base-URL model has no catalog
 * window). Clamped to [0, 100] so a preamble-heavy over-window turn never prints a nonsensical >100%.
 */
function formatContextFullness(state: SessionViewState): string | undefined {
  const pct = contextFullnessPercent(state);
  return pct === undefined ? undefined : 'Window used ' + String(pct) + '%';
}

/** The figure behind {@link formatContextFullness}, 0 to 100, or `undefined` when there is none to give (no turn completed, or the window is unknown). */
export function contextFullnessPercent(state: SessionViewState): number | undefined {
  const { lastInputTokens, contextWindowTokens } = state;
  if (
    lastInputTokens === undefined ||
    contextWindowTokens === undefined ||
    contextWindowTokens <= 0
  ) {
    return undefined;
  }
  return Math.min(100, Math.max(0, Math.round((lastInputTokens / contextWindowTokens) * 100)));
}

/**
 * The persistent session footer: the bound model, the running cost, the completed-turn count, and the context
 * fullness (ADR-0062 §7). A compact, always-visible status line beneath the prompt. The model name is sanitized
 * before display; the fullness is numbers-only.
 */
export function formatSessionFooter(state: SessionViewState): string {
  const parts = [
    state.model === undefined ? undefined : sanitizeInline(state.model),
    chatCostForms(state).full,
    chatLimitLabel(state),
    `${state.turnCount} ${state.turnCount === 1 ? 'turn' : 'turns'}`,
    formatContextFullness(state),
  ].filter((part): part is string => part !== undefined);
  return parts.join(' · ');
}

/**
 * The short form always keeps the token count and its coverage together.
 * Monetary estimates are removable as a unit at compact widths.
 */
export function chatCostForms(state: SessionViewState) {
  return meterForms(
    state.meter ?? seedMeter([]),
    state.usageCoverage,
    state.cumulativeCostMicrocents,
    state.unpricedCalls ?? 0,
  );
}

const capCount = new Intl.NumberFormat('en-US');
/** The cap applies to saved input + output. Never use the observed token meter as its numerator. */
export function chatLimitLabel(state: SessionViewState): string | undefined {
  const limit = state.chatTokenCap;
  if (limit === undefined || limit === 0) return undefined;
  return limit === 'unverified' || !Number.isSafeInteger(limit) || limit < 0
    ? 'Chat cap unverified'
    : 'Chat cap ' + capCount.format(limit);
}
