import {
  resemblesLegacyDelivery,
  type CompletedSessionTurn,
  type SessionMessage,
} from '@relavium/shared';

/** Before ADR-0245 a status or control read could consume a report without
 * ever producing an automatic delivery. The receipt retains no body. A
 * successful status of exactly two JSON bytes is the empty array, which
 * cannot have carried a report. Match by ID even with interleaved calls. */
function ambiguousWorkerRead(turn: CompletedSessionTurn): boolean {
  const indexWorkerReads = () => {
    let reads: Map<string, string> | undefined;
    for (const message of turn.messages) {
      for (const part of message.content) {
        if (
          part.type === 'tool_call' &&
          (part.name === 'delegation_status' || part.name === 'delegation_control')
        ) {
          reads ??= new Map();
          reads.set(part.id, part.name);
        }
      }
    }

    return reads;
  };
  const reads = indexWorkerReads();
  if (!reads) return false;
  for (const message of turn.messages) {
    for (const part of message.content) {
      if (part.type !== 'tool_result') continue;
      const name = reads.get(part.toolCallId);
      if (!name) continue;
      if (part.outcome === 'ok' && !(name === 'delegation_status' && part.resultBytes === 2))
        return true;
      reads.delete(part.toolCallId);
    }
  }
  return reads.size > 0;
}

/** Both readers check complete exchanges before applying a trim or compaction
 * boundary. A later summary may quote an exchange outside that boundary. */
export function firstAmbiguousOrigin(
  ordered: readonly SessionMessage[],
  turns: readonly CompletedSessionTurn[],
): number {
  const legacy =
    ordered.find(
      (row) =>
        row.role === 'user' &&
        row.content.some((part) => part.type === 'text' && resemblesLegacyDelivery(part.text)),
    )?.sequenceNumber ?? Number.POSITIVE_INFINITY;
  for (const turn of turns) {
    if (turn.user.sequenceNumber >= legacy) break;
    const source = turn.user.content[0];
    const reply = turn.terminal.content[0];
    if (source?.type === 'session_evidence') {
      if (
        !turn.interruption &&
        (reply?.type !== 'session_derivative' ||
          reply.scope.audience !== source.frames[0]?.scope.audience)
      )
        return turn.user.sequenceNumber;
      continue;
    }
    // An interruption has no answer, but an older recorded question could
    // still quote a report. Current protected questions are structural only.
    if (
      reply?.type === 'session_derivative' ||
      (turn.interruption &&
        !turn.messages.some((row) =>
          row.content.some((part) => part.type === 'tool_result' && part.ask),
        ))
    )
      continue;
    if (ambiguousWorkerRead(turn)) return turn.user.sequenceNumber;
  }
  return legacy;
}
