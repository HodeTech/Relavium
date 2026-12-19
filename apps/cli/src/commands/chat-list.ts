import { displayWidth, wrapWords } from '../render/tui/viewport.js';
import { reportColumns, shellTable } from '../render/shell-table.js';
import { formatDateTime } from '../render/notation.js';
import { safeChatTitle } from '../chat/session-title.js';
import type { LocalDbNoticeContext } from '../db/checkpoint-notice.js';
import { acquireCommandResource, type CommandLifetime } from '../process/command-lifetime.js';
import { closeQuietly } from '../process/close-quietly.js';
import type { AgentSessionRecord } from '@relavium/shared';

import { loadResolvedConfig } from '../config/load.js';
import { openSessionStore, type OpenedSessionStore } from '../history/session-open.js';
import { EXIT_CODES, type ExitCode } from '../process/exit-codes.js';
import type { CliIo } from '../process/io.js';
import type { GlobalOptions } from '../process/options.js';
import { interactiveReport } from '../process/terminal-display.js';
import { sanitizeInline } from '../render/sanitize.js';
import { usageHeadline } from '../render/usage-summary.js';
import { writeRecordLines } from '../render/records.js';

export interface ChatListCommandDeps {
  readonly commandLifetime?: CommandLifetime;
  readonly io: CliIo;
  readonly global: GlobalOptions;
  /** Injectable session-store opener — tests pass an in-memory store; production opens `~/.relavium/history.db`. */
  readonly openSessionStore?: (
    homeDir: string,
    captureClose?: (close: () => void) => void,
    noticeContext?: LocalDbNoticeContext,
  ) => OpenedSessionStore;
}

/**
 * The `relavium chat-list` core (**2.O**) — list the past agent sessions (id, agent, title, last activity)
 * from durable `history.db`, the session counterpart of `relavium list`. JSON and interactive output use bounded summary
 * pages. Plain stdout retains the original full-record read and output. All exclude deleted rows
 * and order by last activity. Framework-free
 * (no commander/ink). `--json` emits one NDJSON record per session ([ADR-0049](../../../docs/decisions/0049-cli-machine-output-contract.md));
 * an empty history is reported clearly (exit `0` — no sessions is not a fault).
 */
export function chatListCommand(deps: ChatListCommandDeps): ExitCode {
  const { homeDir } = loadResolvedConfig({
    cwd: deps.global.cwd,
    configPath: deps.global.configPath,
  });
  const opened = acquireCommandResource(deps.commandLifetime, (captureClose) =>
    (deps.openSessionStore ?? openSessionStore)(homeDir, captureClose, {
      io: deps.io,
      invocation: deps.commandLifetime?.invocation,
    }),
  );
  try {
    if (deps.global.json) {
      opened.store.visitSessionSummaries((session) => {
        writeRecordLines(deps.io, [
          {
            ...toJson(session),
            usageCoverage: session.usageCoverage,
            unpricedCalls: session.unpricedCalls,
          },
        ]);
      });
      return EXIT_CODES.success;
    }
    if (interactiveReport(deps.io)) {
      const row = shellTable(deps.io, [
        ['Session', 36],
        ['Agent', 8],
        ['Status', 8],
        ['Last activity', 20],
      ]);
      opened.store.visitSessionSummaries({
        start: (count) => deps.io.writeOut(heading(count)),
        row: (session, usage) => {
          const headline = usageHeadline(usage, session.totalCostMicrocents, session.usageCoverage);
          row([
            session.id,
            session.agentSlug,
            session.status,
            formatDateTime(session.updatedAt) || 'Not recorded',
          ]);
          const title = safeChatTitle(session.title);
          const label =
            '"' +
            (title === undefined
              ? 'Untitled'
              : sanitizeInline(title) + (session.titleClipped ? '…' : '')) +
            '"';
          const receipt = sanitizeInline(headline);
          const combined = label + '  ' + receipt;
          const columns = Math.max(1, reportColumns(deps.io) - 4);
          const details =
            displayWidth(combined) <= columns
              ? [combined]
              : [...wrapWords(label, columns), ...wrapWords(receipt, columns)];
          deps.io.writeOut(details.map((line) => '    ' + line + '\n').join(''));
        },
      });
      return EXIT_CODES.success;
    }
    const sessions = opened.store.listSessions();

    deps.io.writeOut(heading(sessions.length));
    for (const session of sessions) deps.io.writeOut(renderLine(session));
    return EXIT_CODES.success;
  } finally {
    if (deps.commandLifetime === undefined)
      closeQuietly(deps.io, 'session store', () => opened.close());
  }
}

function heading(count: number): string {
  return count === 0 ? 'No agent sessions yet.\n' : `Agent sessions (${count}):\n`;
}

/**
 * One session as a terse human line: id, agent slug, bracketed status (the `[…]` convention `relavium list`
 * uses for its last-run status, so the column is unambiguous to a scanner), the last-activity timestamp
 * (`updatedAt` — the "last activity" chat-session.md promises; raw ISO/UTC, deterministic and unambiguous),
 * and the title (if any).
 */
function renderLine(
  session: Pick<AgentSessionRecord, 'id' | 'agentSlug' | 'title' | 'status' | 'updatedAt'> & {
    readonly titleClipped?: true;
  },
  usage?: string,
): string {
  // The title is user/model-supplied persisted text, and `id` is only schema-constrained to a non-empty
  // string (the CLI mints a UUID, but `history.db` is shared with other surfaces) — so sanitize BOTH:
  // strip ANSI/OSC/control bytes + collapse tab/newline so neither can break the one-row layout or inject a
  // terminal escape. The remaining fields are byte-constrained (agentSlug a kebab id, status an enum,
  // updatedAt an ISO timestamp).
  const label = safeChatTitle(session.title);
  const title =
    label === undefined
      ? '  "Untitled"'
      : `  "${sanitizeInline(label)}${session.titleClipped ? '…' : ''}"`;
  return `  ${sanitizeInline(session.id)}  ${session.agentSlug}  [${session.status}]  ${session.updatedAt}${title}${usage === undefined ? '' : '  ' + usage}\n`;
}

/**
 * One session as a machine record — the secret-free identity + lifecycle fields (no transcript, no key). `title`
 * / `modelId` are `null` when the row declares none, mirroring `relavium list`'s null-for-absent convention.
 */
function toJson(
  session: Pick<
    AgentSessionRecord,
    | 'id'
    | 'agentSlug'
    | 'title'
    | 'status'
    | 'modelId'
    | 'createdAt'
    | 'updatedAt'
    | 'totalCostMicrocents'
  >,
) {
  return {
    sessionId: session.id,
    agentSlug: session.agentSlug,
    title: safeChatTitle(session.title) ?? null,
    status: session.status,
    modelId: session.modelId ?? null,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    totalCostMicrocents: session.totalCostMicrocents,
  };
}
