import type { PreEgressHook, PreEgressInfo } from '@relavium/core';

/**
 * A worker or inline workflow has its own limits but spends from the root chat. Reserve both
 * before dispatch and settle both at the attempt boundary, before any asynchronous ledger event.
 */
export async function admitNestedAttempt(
  parent: PreEgressHook,
  nested: PreEgressHook | undefined,
  info: PreEgressInfo,
): Promise<Awaited<ReturnType<PreEgressHook>>> {
  const root = await parent(info);
  try {
    const child = await nested?.(info);
    if (root === undefined) return child;
    const reserved = child?.reservedMicrocents ?? root.reservedMicrocents;
    return {
      ...(reserved === undefined ? {} : { reservedMicrocents: reserved }),
      settle: (amount) => {
        root.settle(amount);
        child?.settle(amount);
      },
      settleAtReservedEstimate: (origin) => {
        // Only the inline engine forwards a linked route hold. The root is already its destination,
        // and the route ledger's durable receipt must not become a second session commitment.
        root.settleAtReservedEstimate(
          origin?.routeLedgerOwnsCommitment === true ? { routeLedgerOwnsCommitment: true } : origin,
        );
        child?.settleAtReservedEstimate(origin);
      },
      release: () => {
        root.release();
        child?.release();
      },
    };
  } catch (failure) {
    root?.release();
    throw failure;
  }
}
