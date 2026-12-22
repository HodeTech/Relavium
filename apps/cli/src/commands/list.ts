import { shellTable } from '../render/shell-table.js';
import { interactiveReport } from '../process/terminal-display.js';
import { formatDateTime } from '../render/notation.js';
import { runWord } from '../render/run-words.js';
import type { LocalDbNoticeContext } from '../db/checkpoint-notice.js';
import { globalArtifactsNotice } from '../authoring/global-artifacts.js';
import { acquireCommandResource, type CommandLifetime } from '../process/command-lifetime.js';
import type { Db, RunRecord } from '@relavium/db';
import { byCodeUnit } from '@relavium/shared';

import { loadResolvedConfig } from '../config/load.js';
import { EXIT_CODES, type ExitCode } from '../process/exit-codes.js';
import type { CliIo } from '../process/io.js';
import type { GlobalOptions } from '../process/options.js';
import { writeRecordLines } from '../render/records.js';
import { sanitizeInline, sanitizeUntrustedInline } from '../render/sanitize.js';
import { discoverCatalog, type CatalogEntry, type CatalogKind } from '../workflows/catalog.js';
import { openHistoryReader } from '../history/reader.js';

export interface ListCommandArgs {
  /** `--agents`: list the agent catalog instead of the workflow catalog. */
  readonly agents: boolean;
  /** `--runs`: list every recorded run, newest first, instead of a catalog (MVP-1). */
  readonly runs?: boolean;
}

export interface ListCommandDeps {
  readonly commandLifetime?: CommandLifetime;
  readonly io: CliIo;
  readonly global: GlobalOptions;
  /** Injectable history-db opener — tests pass an in-memory db; production opens `~/.relavium/history.db`. */
  readonly openDb?: (
    homeDir: string,
    captureClose?: (close: () => void) => void,
    noticeContext?: LocalDbNoticeContext,
  ) => { db: Db; close: () => void };
  /** Injectable catalog scanner — tests pass a fixture catalog without touching the filesystem. */
  readonly discoverCatalog?: typeof discoverCatalog;
}

/** The `--untagged` bucket label in the human grouping (kept distinct from any authored tag by the leading char). */
const UNTAGGED = '(untagged)';

/**
 * The `relavium list` core (**2.I**) — list the workflows (or, with `--agents`, the agents) discovered under the
 * project `.relavium/`, grouped by tag, overlaying each workflow's last-run status from durable history
 * (`loadLatestRunPerWorkflow`, the SQLite `ROW_NUMBER`-per-workflow pick). Disk is the catalog source of truth;
 * the DB only overlays status. Framework-free (no commander/ink). `--json` emits one NDJSON record per entry;
 * a project with no `.relavium/` is reported clearly (exit `0`, an empty catalog is not a fault).
 */
export function listCommand(args: ListCommandArgs, deps: ListCommandDeps): ExitCode {
  const { projectConfigDir, homeDir } = loadResolvedConfig({
    cwd: deps.global.cwd,
    configPath: deps.global.configPath,
  });
  const json = deps.global.json;

  // Run history lives in the home directory, not the project, so `--runs` needs no `.relavium/`.
  if (args.runs === true) {
    listRuns(deps, homeDir);
    return EXIT_CODES.success;
  }
  const globalNotice = globalArtifactsNotice(homeDir);
  if (globalNotice !== undefined) deps.io.writeErr(`note: ${globalNotice}\n`);

  if (projectConfigDir === undefined) {
    // Not in a project — clearly reported (2.B acceptance), not an error. stdout stays pure under --json. A
    // directory name can hold control characters (a cloned repository's), so the path is printed one-line.
    const cwd = sanitizeInline(deps.global.cwd);
    if (json) {
      deps.io.writeErr(`no .relavium/ project found from ${cwd}\n`);
    } else {
      deps.io.writeOut(`No .relavium/ project found from ${cwd}.\n`);
    }
    return EXIT_CODES.success;
  }

  const kind: CatalogKind = args.agents ? 'agents' : 'workflows';
  const entries = (deps.discoverCatalog ?? discoverCatalog)({
    projectConfigDir,
    cwd: deps.global.cwd,
    kind,
    homeDir,
  });

  // Last-run overlay (workflows only — agents have no runs). Open the read seam only when there is at least one
  // VALID workflow to overlay: an invalid entry's slug is a filename-stem FALLBACK, not a real workflow id, so
  // matching it against history could borrow an unrelated workflow's last run — and an all-invalid catalog
  // would open the db for nothing. So overlay history only for valid entries (lookupHistory below).
  const lastBySlug = new Map<string, RunRecord>();
  if (kind === 'workflows' && entries.some((entry) => entry.valid)) {
    const { reader, close } = acquireCommandResource(deps.commandLifetime, (captureClose) =>
      openHistoryReader(homeDir, deps.openDb, captureClose, {
        io: deps.io,
        invocation: deps.commandLifetime?.invocation,
      }),
    );
    try {
      for (const summary of reader.loadLatestRunPerWorkflow()) {
        lastBySlug.set(summary.slug, summary.lastRun);
      }
    } finally {
      if (deps.commandLifetime === undefined) close();
    }
  }
  // A valid workflow entry's trusted last run, or `undefined` (an invalid entry never picks up an overlay).
  const lookupHistory = (entry: CatalogEntry): RunRecord | undefined =>
    entry.valid ? lastBySlug.get(entry.slug) : undefined;

  if (json) {
    writeRecordLines(
      deps.io,
      entries.map((entry) => toJson(entry, kind, lookupHistory(entry))),
    );
    return EXIT_CODES.success;
  }

  renderHuman(deps.io, entries, kind, lookupHistory);
  return EXIT_CODES.success;
}

/**
 * `relavium list --runs` — every recorded run, newest first (`listRuns`), each with its workflow's slug where
 * history knows it. No amounts: a total needs its usage coverage qualified (ADR-0104), which `status <runId>`
 * reads per run; a listing replays no event log.
 */
function listRuns(deps: ListCommandDeps, homeDir: string): void {
  const { reader, close } = acquireCommandResource(deps.commandLifetime, (captureClose) =>
    openHistoryReader(homeDir, deps.openDb, captureClose, {
      io: deps.io,
      invocation: deps.commandLifetime?.invocation,
    }),
  );
  try {
    // Every workflow with a run appears once in the latest-run pick, which gives each run's slug.
    const slugById = new Map(
      reader
        .loadLatestRunPerWorkflow()
        .map((summary): [string, string] => [summary.lastRun.workflowId, summary.slug]),
    );
    const runs = reader.listRuns();
    if (deps.global.json) {
      writeRecordLines(
        deps.io,
        runs.map((run) => ({
          kind: 'runs',
          runId: run.id,
          workflowId: run.workflowId,
          workflow: slugById.get(run.workflowId) ?? null,
          status: run.status,
          startedAt: run.startedAt ?? null,
          completedAt: run.completedAt ?? null,
        })),
      );
      return;
    }
    if (runs.length === 0) {
      deps.io.writeOut('No runs recorded.\n');
      return;
    }
    const row = interactiveReport(deps.io)
      ? shellTable(deps.io, [
          ['Run', 36],
          ['Status', 9],
          ['Workflow', 19],
          ['Started', 20],
        ])
      : undefined;
    for (const run of runs) {
      const workflow = sanitizeUntrustedInline(slugById.get(run.workflowId) ?? run.workflowId);
      const started = run.startedAt ?? run.createdAt;
      if (row) {
        row([
          run.id,
          runWord(run.status),
          workflow,
          run.startedAt === undefined
            ? 'Not started'
            : formatDateTime(run.startedAt) || 'Not recorded',
        ]);
        continue;
      }
      // The run id is read back from history.db: one line, controls stripped, never masked (it is copied).
      deps.io.writeOut(
        `${sanitizeInline(run.id)}  ${sanitizeInline(runWord(run.status)).padEnd(9)}  ${workflow}  ${started}\n`,
      );
    }
  } finally {
    if (deps.commandLifetime === undefined) close();
  }
}

/** One catalog entry as a machine record: identity + path + validity, plus the last-run overlay for workflows. */
function toJson(entry: CatalogEntry, kind: CatalogKind, last: RunRecord | undefined): unknown {
  return {
    kind,
    slug: entry.slug,
    name: entry.name ?? null,
    tags: entry.tags,
    path: entry.path,
    valid: entry.valid,
    ...(entry.error === undefined ? {} : { error: entry.error }),
    ...(kind === 'workflows'
      ? {
          lastRun:
            last === undefined
              ? null
              : {
                  runId: last.id,
                  status: last.status,
                  completedAt: last.completedAt ?? null,
                },
        }
      : {}),
  };
}

function groupWorkflows(entries: readonly CatalogEntry[]) {
  const byTag = new Map<string, CatalogEntry[]>();
  for (const entry of entries) {
    const tags = entry.tags.length > 0 ? entry.tags : [UNTAGGED];
    for (const tag of tags) {
      const bucket = byTag.get(tag) ?? [];
      bucket.push(entry);
      byTag.set(tag, bucket);
    }
  }
  const tags = [...byTag.keys()].sort((a, b) => {
    // Untagged sinks to the bottom; named tags sort alphabetically.
    if (a === UNTAGGED) return 1;
    if (b === UNTAGGED) return -1;
    return byCodeUnit(a, b);
  });
  return { tags, byTag };
}

/** Render the catalog grouped by tag (workflows) or flat (agents) to a terse, human-readable listing. */
function renderHuman(
  io: CliIo,
  entries: readonly CatalogEntry[],
  kind: CatalogKind,
  lookupHistory: (entry: CatalogEntry) => RunRecord | undefined,
): void {
  const heading = kind === 'workflows' ? 'Workflows' : 'Agents';
  if (entries.length === 0) {
    io.writeOut(`No ${kind} found under .relavium/${kind}/.\n`);
    return;
  }
  io.writeOut(`${heading} (${entries.length}):\n`);

  const table = () =>
    interactiveReport(io)
      ? shellTable(
          io,
          [
            ['ID', 23],
            ['Name', 27],
            [kind === 'agents' ? 'Definition' : 'Last run', 19],
          ],
          '    ',
        )
      : undefined;
  const entryStatus = (entry: CatalogEntry, last?: RunRecord) => {
    if (entry.valid) {
      if (kind === 'agents') return 'Available';
      if (last) return runWord(last.status);
      return 'No run recorded';
    }
    return (
      'Invalid' + (entry.error === undefined ? '' : ' - ' + sanitizeUntrustedInline(entry.error))
    );
  };
  const cells = (entry: CatalogEntry, last?: RunRecord) => [
    sanitizeUntrustedInline(entry.slug),
    entry.name === undefined ? '-' : sanitizeUntrustedInline(entry.name),
    entryStatus(entry, last),
  ];
  const renderEntries = (rows: readonly CatalogEntry[]) => {
    const row = table();
    for (const entry of rows) {
      const last = kind === 'agents' ? undefined : lookupHistory(entry);
      if (row) row(cells(entry, last));
      else if (kind === 'agents') io.writeOut(`  ${entryLine(entry, undefined)}\n`);
      // A workflow without history has a last-run label, while agents have no such field.
      else io.writeOut(`    ${entryLine(entry, last ?? null)}\n`);
    }
  };
  if (kind === 'agents') return renderEntries(entries);

  // Workflows: group by tag (an entry appears under each of its tags; untagged → one bucket), sorted.
  const { tags, byTag } = groupWorkflows(entries);
  for (const tag of tags) {
    // An authored tag is artifact text, sanitized at the sink like every catalog field this listing prints.
    const header = tag === UNTAGGED ? UNTAGGED : `#${sanitizeUntrustedInline(tag)}`;
    io.writeOut(`  ${header}\n`);
    renderEntries(byTag.get(tag) ?? []);
  }
}

/**
 * A single catalog line: `slug — name  [last: status]  (invalid: reason)`. `last` is omitted for agents.
 *
 * Every field read from a catalog file is **sanitized at the sink**, as `relavium list --runs` does for a workflow
 * id. An invalid entry's slug is its file name, and a name is free authored text: `/export` writes a session's
 * title there, and a cloned repository can commit any name, tag or file name. This line goes to
 * `process.stdout.write` with no `renderError` boundary in front of it.
 */
function entryLine(entry: CatalogEntry, last: RunRecord | undefined | null): string {
  const parts = [sanitizeUntrustedInline(entry.slug)];
  if (entry.name !== undefined && entry.name !== entry.slug) {
    parts.push(`— ${sanitizeUntrustedInline(entry.name)}`);
  }
  if (last !== undefined) {
    parts.push(`[last: ${last === null ? '—' : sanitizeInline(last.status)}]`);
  }
  if (!entry.valid) {
    // **Sanitized at the SINK.** A parse reason is artifact-derived by definition — it names fields an author
    // wrote — and this line goes to `process.stdout.write` with no `renderError` boundary in front of it. A
    // review reproduced `ESC[2J` and `U+202E` reaching a real terminal through it. The producing schema is
    // echo-safe now too; both halves, because the next reason to reach this line will be written by someone
    // who has not read that one.
    const reason = entry.error === undefined ? '' : `: ${sanitizeUntrustedInline(entry.error)}`;
    parts.push(`(invalid${reason})`);
  }
  return parts.join('  ');
}
