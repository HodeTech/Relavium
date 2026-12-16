# ADR-0237: Add URL credential masks on original text

- **Status**: Accepted
- **Date**: 2026-12-16
- **Related**: [Secret handling](../standards/architectural-principles.md#6-secrets-never-touch-disk-or-the-frontend), [ADR-0080](0080-durable-effect-journal-and-the-tiered-effect-contract.md), [Tool projections](../reference/shared-core/built-in-tools.md), [Journal identity](../reference/shared-core/effect-journal.md), [Diagnostic backstop](../reference/shared-core/diagnostic-secret-backstop.md)

## Context

Unescaped slashes and commas can split a password before its host. Extending the existing authority rule inside repeated redaction changes the text seen by later rules. A new mask can then remove the sole evidence for masking another credential. Losing a mask can expose a value in diagnostics or journal input.

## Decision

Keep the existing projection independent. Read additional password spans from the original text, including supported line joins, and combine masks by union in source coordinates. Earlier masks must survive. Treat obvious ports, separate URLs and surrounding structured fields as boundaries. Keep scanning work linear in the text for this additional reading. Cover the full userinfo up to the last applicable `@`. Test against both recorded PR #96 baselines, `64fb8772` and `b3cf117e`.

Use the same protection for diagnostic text, range consumers and the effect projection. When a safe mapping or stable result cannot be established, hide the affected text and refuse a journal identity before prepare. Retain the existing `v5:` contract for settled projections. Preserve distinguishing public arguments in settled identities. The journal still compares digests exactly.

We rejected widening a delimiter rule in place because it changes subsequent matches. Masking every path containing an at sign would obscure ordinary public destinations and collapse distinct effect arguments.

## Consequences

### Positive

Credential-bearing URLs receive additional protection without changing the input to the older rules. A projection failure cannot turn two different effects into one reusable result.

### Negative

Ambiguous malformed URLs may conceal public text. Ordinary ports and separate links have regression controls. Where a settled projection changes, a previously recorded digest can fail the resume comparison. The existing mismatch refusal preserves the committed row. Percent-encoding credential delimiters remains advisable.
