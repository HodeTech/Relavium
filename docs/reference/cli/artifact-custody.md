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
Managed publication and direct library launch still require separate
qualification.

## Attended private execution

The [Phase 2.7 pilot](../../roadmap/phases/phase-2.7/implementation-log.md#eh--generated-text-work-and-sibling-waits)
covers one tool-free text agent or a private text/data workflow in an
interactive Home or standalone chat. Use the [qualifying build](../../roadmap/phases/mvp-6/implementation-log.md#attended-private-text-pilot).
Older released CLIs cannot start or continue this work. Project publication,
installed definitions, media and delegated workers have separate contracts.

1. In the originating chat prepare a private draft. Open **Review draft**
   or use `/author`. Choose **Run temporarily**. No project catalog is
   required. Plan allows inspection. Leave Plan before starting or saving.
2. Enter the task or named inputs and a positive USD ceiling. Multiline
   paste accepts up to 4,096 characters per field. Supply only ordinary
   text or data you intend to send. The workflow retains its inputs in
   history. Review the workspace, every model and limit, the actual
   values and the full effective YAML. A changed draft needs fresh review.
3. Confirm **Start once** with Ctrl+Y. Auto also requires confirmation.
   The composer remains available. Use `/activity` to inspect a running
   operation or request its stop during a turn. In the same chat open
   `/author` → **Private work** for decisions, delivery and cleanup.
   A chat can have one such operation or hosted workflow in flight.
   Starting another chat does not transfer its answers or permissions.
4. Check the actual outcome and cost. A length stop can leave partial
   text even after a successful workflow. A cancellation can still incur
   charges. Check `/cost` and run history before trying again.

A private agent runs once with the reviewed definition, task and inputs.
The host omits the parent's conversation, files, extra roots, tools,
instructions and MCP servers. It requires an eligible official route,
a bounded price and a reservation on the original chat ledger.
Named inputs are plaintext. The response is free text, even when
the definition includes [schemas](../contracts/agent-yaml-spec.md).
An explicit effort must be supported at the reviewed output limit.
Workflow checks include each effective node model and fallback. Closing
the session releases a live answer. **Keep answer privately** preserves
a bounded display with that session until explicit discard. Keep the
definition separately if needed. The checked `kept-results.json` snapshot
shares the artifact quota and permits up to 128 results across owners,
each up to 48,000 characters and 192,000 UTF-8 bytes. Closing or discarding
a result leaves usage records intact. No child transcript can be resumed.

### Sharing a result

Inspection alone supplies no chat context. **Attach result** requires
a completed answer, settled usage, a current source and a live recipient.
Review the exact bounded excerpt, recipient and mode. Shortened excerpts
are marked. Masked, incomplete or unavailable sources cannot authorize
delivery. The host screens for recognized credentials and literal named
input values. Review output for sensitive paraphrases before confirming.

Confirmation places a removable item in the composer. Write a fresh
instruction of up to 8,000 characters without expansions or other
attachments. Sending uses Plan in Plan and Ask otherwise. Each send
checks the original source, destination, mode and chat. The recipient can
quote an answer. The [origin contract](../../decisions/0245-preserve-the-origin-of-a-delegated-message-across-session-readers.md)
keeps the user's instruction separate from untrusted data in local chat
history. The permission expires with the exchange. No automatic reuse,
Notes evidence, approval evidence, delegation or direct workflow export
of that data. Withhold dependent material when a later reader cannot
prove permission. A local history record grants no future access.

## Temporary source custody

The source store records canonical reviewed YAML and immutable owner,
source, workspace and model-route receipts under
`artifacts-v1/temporary-runs/` using opaque artifact IDs. The host
associates the exact receipt with one run before dispatch. Reopening
checks the original directory and file identity, definition digest and
current verified routes. Every dispatch needs current authorization.

Incomplete stages count against quota. The first publication reserves
association capacity. **Unstarted private definitions** can discard a
complete unassociated definition. **Cancel pending start** applies before
a durable start. After settlement use **Close result delivery**. Run
history remains. An interrupted retirement can be finished in **Private
work**. Unverified incomplete stages stay protected. Preserve the operator
home and investigate the original failure. Never manually delete an
ambiguous receipt to free space.

## Text/data profile and recovery

Version 2 accepts a self-contained workflow with empty tool grants,
ordinary inputs and verified official text capability for every
candidate, including fallbacks. Preview alone can rely on sparser model
metadata. The execution check excludes custom endpoints, media, external
references, secret or file inputs, authored executable expressions,
automatic approval on expiry and effectful grants. A fresh launch uses
a strict cost cap within both current chat and authored limits. If the
workflow allows extra budget, review the exact additional amount.
Realized charges, outstanding estimates and concurrent reservations
count when enforcing the current ceiling.

Reopen the original chat and choose **Workflows and decisions**. Review
the original question and deadline. Rejecting a budget request ends the
run without another model call. For a dispatch hold, restore the same
workspace, routes and definition before choosing **Review continuation**.
Use **Resume interrupted dispatch** only for the offered original
attempt. A durable start alone cannot prove that a request was unsent.
An uncertain sibling can prevent continuation. A pending terminal
receipt must be reconciled first. For changed inputs, routes or a new
attempt, review a fresh run and consider the risk of duplicate charges.

**Abandon blocked run** requires separate confirmation. It preserves
paid work, history and partial outputs and needs no provider request.
Cancellation of paused or interrupted work also rechecks ownership,
the lease and the exact suspension. Keep unresolved scratch until
settlement. If the chat cannot reopen, use
[private closure](commands.md#private-workflow-recovery).
A stopped agent may still receive a late charge. An unconfirmed shutdown
keeps its slot reserved and prevents reuse of the affected session.
See [rollback and reader compatibility](commands.md#compatibility-and-rollback),
[storage](../shared-core/database-schema.md) and
[events](../contracts/sse-event-schema.md).

## Outstanding custody

Version 1 remains staging. Legacy unmarked sessions and workflows keep
their existing recovery behavior. This qualification does not extend to
marked media, general tools, installed or personal library launch,
automatic adoption of old global files, or unattended model-driven
execution. See the [follow-up](../../roadmap/phases/mvp-6/authoring-from-chat-follow-up.md)
for each producer's outstanding obligations.
