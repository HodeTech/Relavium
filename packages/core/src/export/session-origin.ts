import {
  RelaviumError,
  SessionMessageSchema,
  resemblesLegacyDelivery,
  type CompletedSessionTurn,
  type SessionMessage,
} from '@relavium/shared';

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
  const excluded = new Set<SessionMessage>();
  const instructions = new Map<SessionMessage, SessionMessage>();
  const bound = new Map(turns.map((turn) => [turn.user, turn]));
  for (const row of rows) {
    if (
      row.role === 'user' &&
      row.content.some((part) => part.type === 'text' && resemblesLegacyDelivery(part.text))
    )
      throw new SessionExportOriginError();
    for (const item of row.content) {
      if (
        item.type !== 'session_evidence' &&
        item.type !== 'session_derivative' &&
        item.type !== 'session_instruction'
      )
        continue;
      if (!SessionMessageSchema.safeParse(row).success) throw new SessionExportOriginError();
      if (item.type === 'session_derivative') {
        if (item.scope.export === 'refuse') throw new SessionExportOriginError();
        excluded.add(row);
        continue;
      }
      const turn = bound.get(row);
      if (!turn) throw new SessionExportOriginError();
      if (item.type === 'session_evidence') {
        const reply = turn.terminal.content[0];
        if (
          item.frames.some((frame) => frame.scope.export === 'refuse') ||
          (!turn.interruption &&
            (reply?.type !== 'session_derivative' ||
              reply.scope.audience !== item.frames[0]?.scope.audience))
        )
          throw new SessionExportOriginError();
        if (item.purpose === 'automatic') {
          for (const message of turn.messages) excluded.add(message);
          continue;
        }
      }
      instructions.set(row, { ...row, content: [{ type: 'text', text: item.instruction }] });
    }
  }
  return {
    included: (row: SessionMessage) => !excluded.has(row),
    instruction: (row: SessionMessage) => instructions.get(row) ?? row,
  };
}
