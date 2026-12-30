/** One grant per reviewed lifetime. Once any required authority is lost,
 * a later successful lookup can support only a fresh review. Never use
 * this for temporary readiness, a held seat or an ordinary read error. */
export function reviewGrant() {
  let withdrawn = false;
  return (check: () => boolean) => {
    if (withdrawn) return false;
    try {
      if (check()) return !withdrawn;
    } catch {
      // An unavailable owner cannot confirm this grant.
    }
    withdrawn = true;
    return false;
  };
}
