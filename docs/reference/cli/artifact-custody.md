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

In an interactive chat, explicitly request creation of a workflow or agent.
A clear creation request prepares a private in-memory draft without a
chooser; `review draft` opens its review. The manual `/author` flow remains.
Generation sends only the person's
selected description, artifact kind and current selected model route through
the isolated auxiliary request. Local validation accepts the native field's
single-line YAML flow form or JSON, not ordinary multiline paste yet.
Neither operation is a launch grant. The operator-confirmed [text sample test](chat-session.md#create-and-describe-an-artifact) is not private execution or a durable artifact result. The selected generation route is checked before a generation request and all
returned private candidates must match it. An explicitly requested project
workflow can instead name multiple verified routes, with no tools and separate
save and launch confirmation. A pasted definition checks its own declared
routes against verified current capabilities before review. If the local capability-cache
row is sparse, a tool-free preview may use separately verified explicit
shipped/current text support and the actual official adapter route; this
does not confer tool or media capability. A conflicting generative surface,
custom endpoint or unknown route still refuses under the official proof.
[ADR-0209](../../decisions/0209-chat-drafting-can-use-a-qualified-catalog-connection.md)
also admits an exact catalog-backed text deployment for tool-free generation.
The in-memory review records the definition, provider lifecycle, approval
and credential-binding revisions. Reopening the review checks the current
binding again. Disabling and enabling the connection requires a new draft.
A generated project definition resolves each referenced catalog model to one
current deployment before saving.
Catalog-backed private previews can be inspected in memory. The current
durable Keep, personal library, sample and private execution profiles
retain their separate admission. A definitive provider refusal shows the
relevant credential, account-limit or model remedy. An uncertain charge
is disclosed separately. This disclosure does not retry the request or
release the spending reservation.

Session-owned **Keep privately** is distinct from **Keep in memory and close**.
The checked operator directory `~/.relavium/artifacts-v1/` carries
`kept-drafts.json`, an exclusively claimed recoverable pending snapshot (published atomically
from a flushed stage; incomplete, uncommitted stages do not count as recovery
intents) and
bounded canonical definitions (128 records operator-wide, at most 48,000
characters / 192,000 UTF-8 bytes per definition, 32 MiB publication bound,
64 MiB bounded recovery read). Each record binds its owner session, opaque
id, artifact kind and digest; replacement and discard need explicit user
decisions. Reopen validates current owner and exact identity; an obsolete
definition that no longer qualifies for preparation remains discardable if
its inventory record passes integrity checks. A digest mismatch rejects the
entire snapshot before listing or discarding; that record cannot be removed
through this flow. Plan cannot durably keep or
discard. New private preparation and retention use the same source credential
screening as personal copies. Legacy private inventory parsing preserves the
previous screening contract so a definition that fails current preparation can
still be discarded; reopening always revalidates the current policy. No model
tool can address this store through a generic protected
path exception. This store is not a workspace or a permission grant.

## Template library

The user-operated [template browser](chat-session.md#template-library) has
two distinct non-project sources. Bundled entries are product-owned offline
definitions, identified by stable source/id/version; the installed catalog
does not create files or scan operator state. A selected template becomes a
new canonical review-only private draft on the current verified text route.

Personal copies are operator-owned, not session-owned. Their separate lazy
store is `~/.relavium/library-v1/`, with `templates.json`,
`.templates.pending` and the checked exclusive `.claim`. It reuses the
private-definition checked snapshot, descriptor and atomic recovery protocol,
without sharing its namespace or temporary-run quota (ADR-0194 C expressly
sets independent per-store limits). The state is capped
at 128 records; individual canonical definitions at 48,000 characters /
192,000 bytes; each snapshot at 32 MiB, with the current plus pending
publication/recovery capped at 64 MiB. Records carry independent opaque IDs,
kind, validated slug metadata, canonical content digest, originating session
and receipt ID/digest, and a non-authorizing `generated-tool-free-v1` ceiling.
Origin metadata persists only with the personal copy, supports exact-origin
idempotency, and is not transcript data or session authority.
A repeated Keep of the exact same origin/digest is idempotent, not an
overwrite. Discard requires exact personal record ID/digest and consent.

Inventory checks bounded metadata, digest and credential screening; selecting
a definition revalidates the actual canonical YAML and empty tool ceiling
before preparing a new private receipt. A minimal agent's explicit current
model copy preserves the source and does not confer runtime rights. Missing
stores read as empty without provisioning. Plan does not create a claim or
settle a pending publication; it reports unresolved recovery instead. The
existing owner-only storage assumptions apply. The store is not an execution
workspace, global fallback catalog, or model-accessible tool path.
Managed publication, private launch and library launch qualification remain
open.

## Temporary source custody (internal)

The private source preparation path now stores the canonical reviewed YAML
and immutable owner, source, workspace and model-route receipts under
`artifacts-v1/temporary-runs/` using opaque artifact IDs. The host associates
the exact receipt with a single run ID before starting a marked workflow.
Reviewing a source does not resolve credentials or start it. Reopening
checks the original directory and file identity, definition digest and
current verified routes; the association is not a new authorization.
Incomplete publication stages retain their existing bytes and count against
the shared quota. Association capacity is reserved from the first source
publication. In the internal store, an explicitly discarded, never-associated complete source can
be removed without deleting unrelated incomplete stages. Its durable retirement
intent permits finishing the same removal after an interruption; incomplete
source publications without such an intent remain unavailable for discard.
An unresolved retirement intent must be settled before new allocations. There is
no production CLI recovery action for this operation yet. Associated sources
remain retained until durable settlement and dependency-aware retirement
are qualified.

This is an internal custody mechanism, not a model-accessible directory or
a presently available chat or library launch action. Production activation must
include the custody recovery path.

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

User-facing private execution, interrupted-stage recovery, terminal source
retirement and full result provenance,
independent result attachment and explicit installed/personal library
publication and launch remain acceptance gates. No implicit adoption of old
global artifact files, model-initiated launches or widening of a reviewed
grant is introduced by the preview or protected-history increments.
