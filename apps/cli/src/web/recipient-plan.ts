import type { WebRecipients } from './project-search.js';

export function currentWebRecipients(plan: WebRecipients | undefined): plan is WebRecipients {
  return (
    !!plan?.labels.length &&
    plan.labels.every((label) => !!label.trim()) &&
    /^[0-9a-f]{64}$/u.test(plan.proof) &&
    plan.current()
  );
}

/** Pin the review wording as well as the provider identity. A live plan can
 * disappear before approval even when its captured checker still succeeds. */
export function reviewedRecipients(
  read: () => WebRecipients | undefined,
): WebRecipients | undefined {
  const initial = read();
  if (!currentWebRecipients(initial)) return undefined;
  const labels = Object.freeze([...initial.labels]);
  const proof = initial.proof;
  return Object.freeze({
    labels,
    proof,
    current() {
      const next = read();
      return (
        initial.current() &&
        currentWebRecipients(next) &&
        proof === next.proof &&
        labels.length === next.labels.length &&
        labels.every((label, i) => next.labels[i] === label)
      );
    },
  });
}
