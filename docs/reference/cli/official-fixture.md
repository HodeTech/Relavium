# Offline official provider vectors

[Phase 5, R5-02](../../roadmap/phases/phase-5-managed-inference.md#r5-02-define-the-official-provider-reader) has a separate private reader exercise in `apps/cli/src/managed/catalog.test.ts`. Run it from `apps/cli` with `../../node_modules/.bin/vitest run src/managed/catalog.test.ts src/engine/signed-catalog/public-directory.test.ts`. No runtime command consumes these bytes.

Catalog produces six synthetic technical rows, revisions 11–16. Each is canonical single-line UTF-8 JSON without the LF separator. The trusted comparison row must come independently from the reviewed fixture. The caller supplies the minimum acceptable revision. Missing trust, unknown fields, an older revision or a conflicting body cannot supply a selection. Withdrawal removes the choice. Portal separately approves offers. This reader neither grants account access nor chooses a gateway origin.

Keep the reserved identity and prefix out of generic v1, setup, operator entries and stored workflows. This exercise leaves transport authentication, production anti-rollback, compatibility rollout and the official account adapter to their respective Phase 5 tasks.
