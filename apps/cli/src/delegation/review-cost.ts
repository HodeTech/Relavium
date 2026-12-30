import { REVIEW_LIMITS } from '@relavium/shared';

function amount(n: number | undefined): n is number {
  return n !== undefined && Number.isSafeInteger(n) && n >= 0;
}

/** Only the direct child launch has this headroom check. Actual attempts
 * still go through the root governor, even if the launch was free. */
export function directLaunchHeld(cap: number, spent: number) {
  return cap > 0 && spent >= cap - Math.floor(cap / 10);
}

/** Upper bounds in the reviewed launch order. Count earlier commitments
 * even if the corresponding transport is still settling. Include the
 * replacement in starts when one has been promised. Unknown prices hold. */
export function forecastReviewCost(input: {
  readonly cap: number;
  readonly spent: number;
  readonly outstanding: number;
  readonly starts: readonly { readonly direct: boolean; readonly microcents: number | undefined }[];
  readonly close: number | undefined;
}) {
  const { cap, spent, outstanding, starts, close } = input;
  if (
    !amount(cap) ||
    !amount(spent) ||
    !amount(outstanding) ||
    !amount(close) ||
    starts.length > REVIEW_LIMITS.attempts
  )
    return { state: 'unknown' } as const;
  let committed = spent + outstanding;
  if (!amount(committed + close) || (cap > 0 && committed + close > cap))
    return { state: 'close' } as const;
  for (const [index, job] of starts.entries()) {
    if (!amount(job.microcents)) return { state: 'unknown' } as const;
    if (job.direct && directLaunchHeld(cap, committed))
      return { state: 'launch', start: index + 1, committed } as const;
    committed += job.microcents;
    if (!amount(committed + close) || (cap > 0 && committed + close > cap))
      return { state: 'budget', start: index + 1 } as const;
  }
  return { state: 'fits', includingClose: committed + close } as const;
}
