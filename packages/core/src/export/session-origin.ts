import {
  RelaviumError,
  SessionMessageSchema,
  type CompletedSessionTurn,
  type SessionMessage,
} from '@relavium/shared';

import { firstAmbiguousOrigin } from '../engine/session-origin.js';

export class SessionExportOriginError extends RelaviumError {
  readonly code = 'session_export_origin';
  constructor() {
    super(
      'Cannot export this conversation. The source or sharing restrictions of some messages prevent a safe export.',
    );
    this.name = 'SessionExportOriginError';
  }
}

/**
 * Decide on complete turns, before dropping any rows. An omitted worker
 * message must not change which answer, tools or interruption belong to
 * the next user. The same projection drives both prompt and metadata.
 */
export function exportOrigins(
  rows: readonly SessionMessage[],
  turns: readonly CompletedSessionTurn[],
) {
  if (Number.isFinite(firstAmbiguousOrigin(rows, turns))) throw new SessionExportOriginError();
  const excluded = new Set<SessionMessage>();
  const instructions = new Map<SessionMessage, SessionMessage>();
  const bound = new Map(turns.map((turn) => [turn.user, turn]));
  const checkPart = (row: SessionMessage, item: SessionMessage['content'][number]) => {
    if (
      item.type !== 'session_evidence' &&
      item.type !== 'session_derivative' &&
      item.type !== 'session_instruction'
    )
      return;
    if (!SessionMessageSchema.safeParse(row).success) throw new SessionExportOriginError();
    if (item.type === 'session_derivative') {
      if (item.scope.export === 'refuse') throw new SessionExportOriginError();
      excluded.add(row);
      return;
    }
    const turn = bound.get(row);
    if (!turn) throw new SessionExportOriginError();
    if (item.type === 'session_evidence') {
      if (item.frames.some((frame) => frame.scope.export === 'refuse'))
        throw new SessionExportOriginError();
      if (item.purpose === 'automatic') {
        for (const message of turn.messages) excluded.add(message);
        return;
      }
    }
    instructions.set(row, { ...row, content: [{ type: 'text', text: item.instruction }] });
  };
  for (const row of rows) for (const item of row.content) checkPart(row, item);
  return {
    included: (row: SessionMessage) => !excluded.has(row),
    instruction: (row: SessionMessage) => instructions.get(row) ?? row,
  };
}
