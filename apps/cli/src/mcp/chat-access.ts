import type { NetworkReviewAccess } from './network-review.js';

type ToolFacts = ReturnType<NonNullable<NetworkReviewAccess['chat']>>;

/** Capture one registry and acceptance decision per projection, including resumed chats. */
export function captureChatAccess(
  session: { readonly wiredTools: readonly string[] },
  facts: Omit<ToolFacts, 'inRegistry'>,
): NonNullable<NetworkReviewAccess['chat']> {
  const wired = new Set(session.wiredTools);
  return (id) => ({ ...facts, inRegistry: wired.has(id) });
}
