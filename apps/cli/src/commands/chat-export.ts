import { incident } from '../diagnostics/source.js';
import type { LocalDbNoticeContext } from '../db/checkpoint-notice.js';
import { acquireCommandResource, type CommandLifetime } from '../process/command-lifetime.js';
import { closeQuietly } from '../process/close-quietly.js';
import { toUserFacing } from '../process/errors.js';
import { ChatNameError } from '@relavium/db';
import { SessionExportedEventSchema } from '@relavium/shared';

import { exportSession, SESSION_EXPORT_REVIEW_NOTICE } from '../chat/export.js';
import { loadResolvedConfig } from '../config/load.js';
import { openSessionStore, type OpenedSessionStore } from '../history/session-open.js';
import { EXIT_CODES, type ExitCode } from '../process/exit-codes.js';
import type { CliIo } from '../process/io.js';
import type { GlobalOptions } from '../process/options.js';
import { displayPathHere } from '../render/display-roots.js';
import { PLAIN_SESSION_EXPORT_NOTICE } from './plain-export-notice.js';
import { sanitizeInline, stringifyJsonLine } from '../render/sanitize.js';

/**
 * `relavium chat-export <sessionId>` (2.P) — export a persisted session to a `.relavium.yaml` **scaffold** for
 * review before commit ([ADR-0026](../../../docs/decisions/0026-session-export-to-workflow.md)). It writes the
 * file (cwd `<id>.relavium.yaml` by default, `--out <path>` to override, never overwriting without `--force`),
 * marks the session row `exported` with the written path (provenance), and prints the path — or, under
 * `--json`, emits a single `session:exported` event. Framework-free (no commander/ink). An unknown sessionId or
 * an existing target file (without `--force`) is a clean exit-2 invocation fault; success is exit 0.
 */

export interface ChatExportCommandArgs {
  readonly sessionId: string;
  /** `--out <path>`: write the scaffold here (absolute, or relative to cwd) instead of `<id>.relavium.yaml`. */
  readonly out?: string;
  /** `--force`: overwrite an existing file at the target path. */
  readonly force: boolean;
}

export interface ChatExportCommandDeps {
  readonly commandLifetime?: CommandLifetime;
  readonly io: CliIo;
  readonly global: GlobalOptions;
  /** Injectable session-store opener — tests pass an in-memory store; production opens `~/.relavium/history.db`. */
  readonly openSessionStore?: (
    homeDir: string,
    captureClose?: (close: () => void) => void,
    noticeContext?: LocalDbNoticeContext,
  ) => OpenedSessionStore;
  /** Wall-clock (ms) for the `exported` row timestamp + the event timestamp (injectable for tests). */
  readonly now?: () => number;
}

export function chatExportCommand(
  args: ChatExportCommandArgs,
  deps: ChatExportCommandDeps,
): ExitCode {
  const now = deps.now ?? Date.now;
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
  let release: (() => void) | undefined;
  try {
    release = opened.claimSessionWriter?.(args.sessionId);
    const verify =
      opened.claimSessionWriter === undefined ? undefined : () => release !== undefined;
    const result = exportSession({
      ownsWriter: verify,
      store: opened.store,
      sessionId: args.sessionId,
      cwd: deps.global.cwd,
      homeDir,
      ...(args.out === undefined ? {} : { outPath: args.out }),
      force: args.force,
    });

    deps.io.writeErr(deps.global.json ? SESSION_EXPORT_REVIEW_NOTICE : PLAIN_SESSION_EXPORT_NOTICE);

    // A human line names the file project-relative or from ~ (ADR-0145 §8); the machine event below keeps the path as written.
    const shownPath = displayPathHere(result.path, deps.global.cwd, homeDir);

    // A session with no captured `agentSnapshot` exports an `agents:`-less scaffold (the CLI persister always
    // captures one, so this only bites a NULL-snapshot row from another surface/migration): warn that its
    // `agent_ref` must resolve against the workspace registry before `relavium run` will accept it.
    if (result.record.agentSnapshot === undefined) {
      deps.io.writeErr(
        `note: this session has no stored agent — set agent_ref in ${sanitizeInline(shownPath)} to a workspace agent before running it.\n`,
      );
    }

    // A successful placement is final. Stale provenance, like a storage refusal,
    // is reported separately without replaying a write or reinstalling a snapshot.
    const exportedAt = new Date(now()).toISOString();
    try {
      opened.store.markExported({
        source: result.source,
        path: result.path,
        at: exportedAt,
        verify,
      });
    } catch (cause) {
      if (!(cause instanceof ChatNameError) && toUserFacing(cause).code !== 'storage_unavailable')
        throw cause;
      incident('persistence_failed');
      deps.io.writeErr('note: scaffold written but could not mark the session exported\n');
    }

    if (deps.global.json) {
      // The machine output is the one documented `session:exported` event (validated at the boundary).
      const event = SessionExportedEventSchema.parse({
        type: 'session:exported',
        sessionId: args.sessionId,
        timestamp: exportedAt,
        sequenceNumber: result.sequenceNumber,
        workflowPath: result.path,
      });
      deps.io.writeOut(`${stringifyJsonLine(event)}\n`);
    } else {
      // The path comes from `--out` or the launch directory, text a person typed or a repository named: one row, no terminal controls.
      deps.io.writeOut(`Exported session ${args.sessionId} to ${sanitizeInline(shownPath)}\n`);
    }
    return EXIT_CODES.success;
  } finally {
    try {
      release?.();
    } finally {
      release = undefined;
      if (deps.commandLifetime === undefined)
        closeQuietly(deps.io, 'session store', () => opened.close());
    }
  }
}
