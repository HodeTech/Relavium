# Artifact custody and qualified admission

[ADR-0194](../../decisions/0194-chat-authoring-prepares-private-run-artifacts-and-an-explicit-library.md),
[ADR-0195](../../decisions/0195-workflow-resume-retains-the-admitted-catalog-contract.md)
and [ADR-0196](../../decisions/0196-qualify-marked-workflow-admission-by-run-profile.md)
govern the progression of a reviewed conversational draft into a private run
and an explicitly retained artifact. This reference records the implemented
custody and disclosure, not authorization to activate a pending profile.
The [implementation record](../../roadmap/phases/mvp-6/implementation-log.md)
owns qualification evidence and minimum-build evidence.

## Private previews

Open `/author` in an interactive chat. Generation sends only the person's
selected description, artifact kind and current selected model route through
the isolated auxiliary request. Local validation accepts the native field's
single-line YAML flow form or JSON, not ordinary multiline paste yet.
Neither operation is a launch grant. The selected model and verified routes
are checked before generation or review; known local metadata is required.

Session-owned **Keep privately** is distinct from **Keep in memory and close**.
The checked operator directory `~/.relavium/artifacts-v1/` carries
`kept-drafts.json`, an exclusively claimed recoverable pending snapshot and
bounded canonical definitions (128 records operator-wide, at most 48,000
characters / 192,000 UTF-8 bytes per definition, 32 MiB publication bound,
64 MiB bounded recovery read). Each record binds its owner session, opaque
id, artifact kind and digest; replacement and discard need explicit user
decisions. Reopen validates current owner and exact identity; an obsolete,
unverifiable definition remains discardable. Plan cannot durably keep or
discard. No model tool can address this store through a generic protected
path exception. This store is not a workspace or a permission grant.

## Text/data profile and recovery

The first profile is version 2 and strictly tool-free. Its static
classifier and keyless route checks require positive official text capability
for every effective model candidate. No custom endpoint, media, external
reference, secret/file input, authored executable expression or effectful
grant qualifies. Current configuration and the reviewed receipt must agree
before an eventual launch. A definition passing static inspection does not
authorize launch.

Production private launches and dispatching continuation are **not available
yet**. Ordinary project workflows and legacy resumes keep their existing
behavior. The v1 record is unqualified staging, and a future profile cannot
reuse v2 as its marker. The storage and event contracts are in
[database-schema.md](../shared-core/database-schema.md) and
[sse-event-schema.md](../contracts/sse-event-schema.md).

For a durable v2 admission hold, the run remains paused. The Home shows
model admission review separately from a human gate or media job. Selecting
the hold offers an independently confirmed permanent close; default No and
Escape preserve the run. Closing makes no provider call, preserves prior
history and commits cancellation only under the exact reviewed suspension
and current lease. Restoration of a supported original route/workspace will
be required for dispatching continuation once that path qualifies. A lost
source or workspace is not a reason to confer fresh execution authority.

## Outstanding custody

Private execution receipts, temporary run-file lifecycle and provenance,
independent result attachment and explicit installed/personal library
publication and launch remain acceptance gates. No implicit adoption of old
global artifact files, model-initiated launches or widening of a reviewed
grant is introduced by the preview or protected-history increments.
