# ADR-0238: Guard MCP output patterns before SDK compilation

- **Status**: Accepted
- **Date**: 2026-12-16
- **Related**: [Local-first](../standards/architectural-principles.md#3-local-first-by-default), [ADR-0052](0052-inbound-mcp-client-package-lifecycle-registration.md), [ADR-0088](0088-the-mcp-boundary-is-hostile.md), [ADR-0092](0092-output-schema-is-validated-by-the-compiler-we-already-own.md), [MCP discovery](../reference/shared-core/mcp-integration.md#tool-discovery)

## Context

The MCP input compiler deliberately ignores server patterns. The installed SDK also processes a tool's optional `outputSchema` while listing tools. Before the host sees the page it can compile server regexes and later apply them to a structured result chosen by the same server. Filtering the returned tool list is too late.

## Decision

Use the SDK's public output validator provider hook in the shared client. Before delegating to its usual validator, refuse schemas containing regular expression assertions (`pattern` or `patternProperties`) and the `regex` format, including nested occurrences. Inspect iteratively with bounded work and no schema evaluation. Refuse schema identifiers and non-local references that could select another cached schema or the SDK's meta-schema. Keep local JSON pointers under the same inspection. Distinguish assertion keywords from ordinary property names. Reject ambiguous cases where a local reference could reinterpret a name map as a schema. Use a fixed, content-free refusal. Keep the SDK's ordinary structured result checks for accepted schemas. This does not change the lenient input dialect or the authored workflow output dialect.

Fail discovery for that server if a safe validator cannot be constructed. The SDK requests a validator before returning the page, without identifying the tool to the provider. A validator that always fails at call time would allow the external action first. Ignoring output constraints could silently weaken validation. Replacing the SDK protocol or implementing another complete schema interpreter would introduce a larger maintenance and compatibility burden.

> Amended 2026-12-16 after implementation review. Bound validator creation across a discovery walk. Separate concurrent walks and refreshes. Reject asynchronous contracts, which the SDK cannot await, and unfamiliar formats, which the default validator logs verbatim. Recognize dependency maps alongside property and definition maps.

## Consequences

### Positive

Servers cannot supply executable regular expressions through this second schema path. All transports using the owned client share the guard. No dependency or SDK type crosses the package boundary.

### Negative

One unsupported output schema can stop the entire MCP startup batch, including sibling servers. The SDK prepares validators even for tools outside an application allowlist. A fixed MCP error identifies the remedy. Conservative inspection can also refuse ambiguous metadata. Server authors can omit an optional output contract or express it with supported structural constraints. This guard concerns regular expression sources. The SDK still owns its remaining output assertions and transport limits.
