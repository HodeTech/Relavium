# ADR-0223: Separate configuration from effective access in the CLI

- **Status**: Accepted
- **Date**: 2026-12-14
- **Related**: [Local-first](../standards/architectural-principles.md#3-local-first-by-default), [ADR-0172](0172-settings-edits-operator-preferences-one-row-at-a-time.md), [ADR-0193](0193-mcp-registration-and-default-agent-authority-are-separate.md), [ADR-0215](0215-offer-account-free-search-through-one-selected-route.md), [ADR-0216](0216-run-enabled-web-and-mcp-tools-without-auto-prompts.md), [ADR-0217](0217-bind-chat-network-access-to-the-reviewed-request.md), [ADR-0219](0219-read-static-pages-as-bounded-live-evidence.md), [MVP-12](../roadmap/phases/mvp-12.md)

## Context

The [current manager](../reference/cli/mcp-management.md) can test and select tools. A user reopening the manager sees a count. The live names appear in an attachment workflow. Web setup is reached through a permissions shortcut. Registration, discovery, attachment and unattended use can therefore look like a single switch.

## Decision

Use Settings for configuration and Permissions for effective access and withdrawal. Put Search, page reading and device domains under [Web access](../roadmap/phases/mvp-12/access.md). Give MCP its own management route from Settings and retain `/mcp`. Keep discoverable links from Permissions. Every entry uses the same review owner, checked state and return context. Do not grant access from a cached UI value.

Add a local, versioned, bounded **display index** of admitted tool identities from a complete reviewed discovery. Keep the [existing discovery record](../reference/shared-core/mcp-integration.md#discovery-cache-and-registry-boundaries) digest-only. Bind the optional index to its exact observation, partition and expiry. Admit only a scrubbed name and ID with a matching digest. Show no name on ambiguity or expiry. Retain no arbitrary server prose, argument schemas or credentials there. A fresh authorized check can supply volatile details. [The lifecycle](../roadmap/phases/mvp-12/mcp.md) includes cleanup, mixed versions, independent withdrawal and live revalidation.

Expose [remembered program consent](0084-consent-before-a-local-mcp-spawn.md) as a separate device-level approval. A guarded withdrawal uses the existing exact-declaration revocation record. Keep tool permission, process lifetime and per-invocation approval distinct. Deleting a registration alone cannot withdraw an approval used by other artifacts.

A connection on each open would repeatedly start processes or send data. Storing every descriptor would create unnecessary disclosure. Displaying only attached tools would omit the very options people want to inspect. A second management implementation in Permissions would duplicate approval and recovery logic.

The [provider assessment](../analysis/account-free-search-2026-12-14.md) leaves the selected search route unchanged. No service activation, implicit fallback, expanded credential use or new dependency follows from this decision.

## Consequences

### Positive

- Browsing can work offline without prompting for authority. A person can discover a service and later narrow its access from a single overview.
- The owner of each setting remains identifiable across Home and both chat hosts.

### Negative

- Even a tool name may be sensitive. Store only eligible identifiers privately, expire them with the observation, validate on every read and provide a safe unnamed fallback.
- New navigation adds return states. Test changed registrations, draft protection, nested backtracking and concurrent withdrawal in every host.

> Related scope · 2026-12-15. [ADR-0084](0084-consent-before-a-local-mcp-spawn.md).
