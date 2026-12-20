import type { SessionPageRow } from '@relavium/db';
import type { OpenedSessionStore } from '../history/session-open.js';
import { findProjectConfigDir } from '../config/paths.js';
import { savedChatExportPort } from '../chat/export.js';
import { editChatName, type NameResult } from '../chat/rename.js';
import { chatReference, safeChatTitle } from '../chat/session-title.js';
import type { NativePromptFlow, NativeChordPort } from '../render/tui/native-prompt-channel.js';

interface SavedActions {
  readonly opened: OpenedSessionStore;
  readonly homeDir: string;
  readonly cwd: string;
  readonly flow: Pick<NativePromptFlow, 'select' | 'text'> & NativeChordPort;
  readonly assertAdmitting: () => void;
  readonly held?: (id: string) => boolean;
}

export function savedChatActions(deps: SavedActions) {
  return async (
    action: 'actions' | 'rename',
    row: SessionPageRow,
    signal: AbortSignal,
  ): Promise<NameResult> => {
    const { opened, flow, homeDir, cwd } = deps;
    const sessionId = row.id;
    if (row.workingDir !== cwd) return { notice: 'Open this chat in its own folder.' };
    const current = () => {
      deps.assertAdmitting();
      return (
        !signal.aborted &&
        !deps.held?.(sessionId) &&
        (opened.claimSessionWriter !== undefined || opened.db.$client.memory)
      );
    };
    const unavailable = { notice: 'Chat in use. Close it before making changes.' };
    if (!current()) return unavailable;
    const decision =
      action === 'rename'
        ? 'rename'
        : await flow.select({
            message: 'Chat actions  #' + chatReference(sessionId),
            details: [safeChatTitle(row.title) ?? 'Untitled'],
            options: [
              { value: 'back', label: 'Back to Resume' },
              { value: 'rename', label: 'Rename', guarded: true },
              { value: 'export', label: 'Review export', guarded: true },
            ],
            escape: 'back',
          });
    if (!current()) return unavailable;
    if (decision === 'rename')
      return editChatName({
        db: opened.db,
        flow,
        signal,
        id: sessionId,
        cwd,
        current,
        claim: opened.claimSessionWriter,
        expectedRevision: row.nameRevision ?? 0,
      });
    if (decision !== 'export') return {};
    const port = savedChatExportPort(
      () => ({
        store: opened.store,
        sessionId,
        claimSessionWriter: opened.claimSessionWriter,
        cwd,
        homeDir,
        projectConfigDir: findProjectConfigDir(cwd, homeDir),
      }),
      () => 'Export unavailable. Check the saved chat and project, then reopen Resume.',
    );
    try {
      const { exportReviewContent } = await import('../popups/export-popup.js');
      if (!current()) return unavailable;
      const preview = port.prepare();
      const body = exportReviewContent(preview, port.review);
      if (body.kind !== 'report') return { notice: 'Cannot show the workflow destination safely.' };
      const answer = await flow.chord({
        message: 'Review export  #' + chatReference(sessionId),
        details: body.lines,
        allow: 'Export',
        deny: 'Keep',
        escape: 'back',
        signal,
      });
      if (answer !== 'allow') return {};
      if (!current()) return unavailable;
      const written = port.commit(preview);
      await flow.select({
        message: 'Exported this chat as a workflow',
        details: [written.target, port.review],
        options: [{ value: 'back', label: 'Back to Resume' }],
        escape: 'back',
        final: 'ok',
      });
      return {};
    } catch (cause) {
      return { notice: port.failure(cause) };
    }
  };
}
