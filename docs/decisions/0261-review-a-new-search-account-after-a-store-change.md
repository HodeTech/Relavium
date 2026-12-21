# ADR-0261: Review a new search account after a store change

- **Status**: Accepted
- **Date**: 2026-12-21
- **Related**: [Local first](../standards/architectural-principles.md#3-local-first-by-default), [search accounts](0218-isolate-search-credentials-and-journal-account-tests.md), [project recovery](0259-review-account-free-search-after-a-store-identity-change.md), [Web review](0224-review-built-in-web-requests-at-use.md)

## Context

After a verified identity mismatch in the local permission store,
Settings offered only account-free search and Off. A person willing
to enter a key again could neither create a fresh paid account nor
review its use. Rebinding the store would also restore unrelated grants.
Looking up the previous key would rely on the very identity we rejected.

## Decision

Extend the [separate journal](0259-review-account-free-search-after-a-store-identity-change.md)
to a new Exa API account. Keep the original store closed. Apply the
same narrow mismatch test. Bind the new account marker to that change
and its keychain service to the separate journal identity. Start empty.
Never copy an old key, permission or approval.

Retain the normal masked entry, explicit save, optional reviewed test,
withdrawal and cleanup. Saving alone cannot select the paid route.
Require a separate project choice bound to the fresh key generation and
current recipients. Share the existing project marker so a superseded
route cannot revive on restoration. Recheck the store and binding at
each decision and before send. Reject stale operations. Keep recovery
unavailable for other storage errors, attachments and page permissions.

## Consequences

### Positive

- A person can authorize paid search without granting unrelated access
  or altering the previous account. Account-free search and Off remain
  independent choices.

### Negative

- Restoring or replacing the store can strand a key in its separate
  keychain service. Explain the scope before saving and offer removal
  while that scope is active. Preserve older records for the operator.
- A key can be shared by several projects within this scope. Retain
  the impact review before replacing or removing it.
