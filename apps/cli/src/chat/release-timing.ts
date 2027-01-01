/** ADR-0307. Use the same absolute schedule for both admission checks.
 * Never spend a continuing worker's elapsed-time credit on a new start. */
export function releaseTiming(
  base: number,
  ceiling: number,
  before: number,
  after: number,
  longestRemaining: number,
) {
  // Once the largest concurrent excess drains, every remaining reader
  // fits the original base schedule. Alternatively wait for all of them.
  const longest = Math.max(0, Math.ceil(longestRemaining));
  const claimBefore = before - Math.max(0, longest - base);
  return {
    claimBefore,
    resumeBefore: Math.max(claimBefore, after - longest),
    allowance(now: number) {
      if (!Number.isSafeInteger(now) || !(now < claimBefore)) return;
      // The extra time overlaps the other residents. Leave at least
      // half the original margin for later claims and scheduling work.
      return Math.min(ceiling, base + Math.floor((before - now) / 2));
    },
  };
}
