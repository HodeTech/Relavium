# ADR-0194: Chat authoring prepares private run artifacts and an explicit library

- **Status**: Accepted
- **Date**: 2026-12-05
- **Amends**: [ADR-0058](0058-relavium-authoring-package-and-conversational-authoring.md) (entry and publication sequence), [ADR-0105](0105-filesystem-roots-are-invocation-grants-not-project-authority.md) (pulls forward private artifact custody, not broader tool access).
- **Related**: [ADR-0060](0060-session-ctx-prompt-interpolation.md), [ADR-0094](0094-a-tool-grant-is-checked-when-the-plan-is-built.md), [ADR-0125](0125-file-writes-preserve-security-metadata-through-a-native-host-adapter.md), [ADR-0130](0130-chat-modes-ask-prompts-plan-reads-accept-edits-accepts.md), [ADR-0139](0139-a-workflow-run-is-hosted-inside-the-home.md), [ADR-0148](0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md), [ADR-0149](0149-the-model-request-has-a-labelled-context-region.md), [ADR-0153](0153-relavium-keeps-project-and-global-notes.md), [ADR-0158](0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md), [ADR-0174](0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md), [ADR-0195](0195-workflow-resume-retains-the-admitted-catalog-contract.md), [product constraints](../product-constraints.md), [follow-up plan](../roadmap/phases/mvp-6/authoring-from-chat-follow-up.md).

## Context

MVP-6 separates an explicit authoring flow from ordinary chat. It validates a
model-produced workflow, shows its definition, saves to a project catalog and
offers a separately confirmed run. Ordinary chat may write plausible YAML in
its answer or ask prematurely for a future run input. Generic filesystem tools
correctly refuse the protected operator and project configuration directories.

A supplied PR-description review example exposes a second problem: text
branches cannot be joined with an object-only merge; generated-draft policy
also refuses template filters. The current completion card names the workflow
run without displaying the actual report. The operator wants to perform a
one-off local text task without adding catalog files, then decide what to keep.

## Decision

**Provide one reviewed authoring experience from ordinary chat, the existing
authoring flow and a source-qualified artifact library. Validation, execution,
durable retention and publication are distinct actions owned by the person.**
The parser, generated-grant ceiling, no-overwrite publishing and independent
launch consent of ADR-0058 remain binding.

### Scope amendment

Pull forward only the operator-selected catalog use from
[2.6.N](../roadmap/phases/phase-2.6-conversational-authoring.md#26n--child-session-foundation-catalog-spawn-standardized-io-lineage)
and the user-reviewed, one-at-a-time preparation and execution subset of
[2.6.O](../roadmap/phases/phase-2.6-conversational-authoring.md#26o--on-the-fly-generation--parallel-orchestration-highest-risk),
including private artifact custody and the dedicated generation-security and
measurement gates. Model-started delegation, concurrent/background children,
recursive or nested orchestration, child lineage, automatic result delivery
into model context and general workflow composition remain out of this slice.
Private workflow execution depends on ADR-0195, including resume authority.

> Amended 2026-12-05 by [ADR-0196](0196-qualify-marked-workflow-admission-by-run-profile.md):
> initial private workflow execution is limited to the independently qualified,
> user-operated, tool-free text/data contract and its producer-specific gates.
> The generated-artifact policy remains a ceiling, not activation of read-only
> tool grants. Other profiles and saved/library launch paths require separate
> qualification; the one-shot agent contract stays separate. No launch
> follows from design acceptance alone.

### A. Authoring and validation from a conversation

> Amended 2026-12-05 by [ADR-0197](0197-explicit-chat-drafting-does-not-need-a-choice-popup.md):
> a clear literal user creation request may prepare a foreground in-memory
> draft directly. Review, retention, publication and execution remain
> separate; the change does not activate model-started execution.


- Keep the isolated auxiliary authoring request. A live interactive chat may
  offer an authoring action in response to the person's creation request; this
  is an intent hint, not a draft, model-facing file API or execution grant. At
  idle, the person chooses the action and reviews/edits the exact request and
  artifact kind before generation. Only their selected request, kind and
  bounded product guide go to the selected model: no transcript, repository
  context, tool results, Notes, attached reports or tool advertising. The
  main model cannot supply instruction text to that isolated call. Charge
  generation and its bounded correction to the existing auxiliary budget.
  `/author` and `/create` use the same seam. Plain/JSON, one-shot agents,
  interrupted/retired turns and auxiliary requests do not offer this action.
  Only the explicitly opened authoring flow may deliver its draft to the
  owning live chat; no other auxiliary request can open or replace a review.
- The person can also paste typed YAML for validation only, without a generation
  call. Reuse `@relavium/authoring` and the CLI's deterministic preflight:
  strict parse, graph, selected artifact kind, current model route, tool
  admission and generated policy. Use injected host facts, no provider call,
  arbitrary model path, file write or MCP connection. Return bounded,
  value-free diagnostics. Separate validation from destination lookup; a
  valid private draft need not have a project catalog. Validation is not
  evidence of available runtime credentials. Preserve the effective session
  route unless the user selects another configured route. The guide is
  kind-aware and lazy, with tested parallel text aggregation and structured
  data examples. Do not invent model names, input values or fields.
- A successful candidate is canonical definition data with a session-owned
  opaque receipt, not an authority token. One pending draft slot per chat;
  keep the current draft or explicitly replace it, never silently overwrite.
  The person opens review at idle; do not seize the composer or approval
  surface. Bound request, definition, diagnostics and correction limits by
  the existing authoring ceilings. Queue and delivery remain tied to the live
  owning operation; cancellation/retirement revokes late delivery. Plan can
  validate, generate within its existing authoring budget, inspect or keep in
  memory only; no durable Keep, publication or launch. Ask, Accept Edits and
  Auto require the same independent user decisions.
- Complete the dedicated 2.6.O security review before enabling generated
  execution: schema validity alone is insufficient; clamp explicit tool
  grants to the current parent grant and the narrower ADR-0058 generated
  policy; prohibit secret values and secret input slots in generated
  definitions; treat generated prompts as untrusted data, not operator
  authority. Check ADR-0060 taint handling of invocation data, retained results
  and later edits and ensure no hidden context transfer. Unknown tools and
  models that cannot be verified refuse; unknown capability is not proof of
  support. The generated path is sandboxed data processing/read-only only:
  no commands, network/OS tools, MCP, file output, external references or
  authored regular-expression validators. A model cannot delegate a run.

### B. Review, source identity, launch and publication

> Amended 2026-12-23: [ADR-0200](0200-chat-delegation-runs-on-independent-read-only-child-sessions.md) amended the single-activity rule below
> for chat-owned delegated workers. The workflow launch rules retain their separate scope.

- Review includes kind, name, purpose, effective model routes and effort,
  input/output shape, tool grant and workspace, destination or **No project
  selected; temporary run only**, with full safe YAML inspection. Offer
  **Run temporarily**, **Save to project**, **Edit**, **Keep draft** and
  discard as appropriate. Save without a project requires explicit selection
  or creation of the target project; never infer publication consent from
  the cwd. Refusing Save preserves any kept draft and finished result.
- Invocation values (ordinary named inputs, standalone task text, admitted
  secrets for eligible hand-authored project runs) do not edit the definition.
  Gather only actual required inputs at run time; preserve multiline text or
  visibly refuse oversize values. Model and effort overrides for this run
  do not rewrite a template; review and validate the resulting effective
  definition anew and freeze it for execution. Editing prompt, tools, schema
  or other definition content creates a new candidate/variant requiring
  complete validation and new review. A new project/personal copy is a
  separate user action. Review never substitutes a provider key, a previous
  approval, or a wider mode for these decisions.
- Introduce a distinct typed host-owned private launch source and receipt.
  Bind exact canonical reviewed bytes/digest, kind, source store/root identity,
  owner and artifact identity, independent verified execution workspace and
  optional project identity, route/effort and non-authorizing grant ceiling.
  Private storage is not an execution directory or filesystem grant. Use
  common preparation, budget/gates and RunHost/AgentSession host; do not send
  a private pathname through the existing project-catalog-only identity
  contract or loosen that contract. Private and personal library workflows
  must be self-contained. Project imports may embed validated referenced
  definitions from their verified original project before entering private
  review; never resolve external references relative to scratch or library.
- A private run may use a verified non-project workspace without creating
  `.relavium` project catalog files. Generated runs require sandboxed scope
  and only admitted read-only capabilities; no usable workspace means no
  project data access (if safe execution cannot be established, refuse).
  Before execution recheck all source/workspace identities, current host
  policy, explicit generated grants and route. A material change, stale
  receipt or ambiguous ownership returns to review. One independent visible
  confirmation and single-start ownership are required. Preserve actual
  execution workspace identity and approved authority ceiling durably on
  new private workflow runs under ADR-0195. A persisted ceiling never grants
  a current invocation access; missing/replaced roots or changed scope block
  dispatch until explicitly reviewed under current authority, and no resume
  may exceed the original ceiling. Starting a fresh run from reviewed data is
  the remedy when identity or the required scope cannot be restored.
- Run one user-owned activity at a time per originating chat; no background
  child session, recursive launch or command delegation. Existing workflow
  parallel nodes stay within the ordinary engine's policy. Wait or cancel
  through existing host behavior; parked workflows hold their durable history
  and can resume in Home under ADR-0195. An independent one-shot AgentSession
  uses existing task and ADR-0060 named-plaintext invocation semantics; its
  schema fields are metadata, not newly enforced input/output validation.
  It has no resumable child transcript. Parent permissions and lifetime stay
  independent. No duplicate launch on repeated consent/concurrent stale UI.
- Save publishes exact reviewed definition through the native no-clobber
  publication path, with concrete target, identity recheck, collision/rename
  handling and independent consent. For a private or library copy preserve
  the source and provenance; ambiguous completion requires inspection before
  retry. No call to model-facing generic file tools may perform these writes.

### C. Private custody and generated provenance

Choose `~/.relavium/artifacts-v1` as the first production CLI host storage
implementation of the 2.6.N artifact-store custody/lifecycle port for
operator-owned artifacts. Key ownership by originating session and independent
host-assigned artifact id, associate admitted workflows by run id, never
infer ownership from a model path. No child-lineage API or generic scratch
descriptor is issued to model tools by this subset. The operator-only
`~/.relavium/library-v1` is the long-lived personal-definition namespace
using the same host storage/custody machinery. Do not invent a second
executor, cleanup mechanism or model-accessible path for either.

Both namespaces are lazy, bounded, owner-only (POSIX 0700 directories/0600
files; existing Windows operator-profile ACL assumption). Reuse the
[Notes custody model](../reference/cli/notes.md#2-the-store): one bounded
cross-process writer claim per operator artifact custody transaction, checked
regular-file descriptors, canonical identities, refused symlinks/aliases,
exclusive stages, sync and atomic publication, recovery intent, exact digest
comparison under the claim, and owner-checked retirement. Recheck parent and
target identity before mutation. Do not declare uncertain writes absent or
delete uncertain state; report unavailable/recovery pending. Missing stores
read as empty without provisioning. Claim contention refuses or waits within
a fixed bounded admission; never races a second writer. Protected-path floors
apply to the entire store, including provenance and results. This is an
operator-owned local boundary, not protection from arbitrary same-OS-user
tampering.

Apply the existing 48,000-character definition ceiling and bound encoded bytes
at storage/admission. Cap private definitions at 128 per operator and personal
definitions at 128; bound the result of each retained one-shot to 48,000
characters and 192,000 UTF-8 bytes of separately classified data. Bound
aggregate store bytes to 64 MiB each, including staged metadata; reaching
a cap refuses new durable Keep/allocation with a user discard/export remedy,
never evicts unresolved data or silently truncates a definition. Unretained
results may be visibly clipped with their status preserved. The canonical
storage reference will own the exact representation and bounds at implementation.

| Item | Retention and recovery decision |
| --- | --- |
| Memory-only draft, including Plan | Own live session only; drop on retirement unless explicitly kept outside Plan. |
| Kept draft or explicit personal definition | Recover on owner reopen until explicit discard; export is separate. Never evict to admit more. |
| Temporary definition | Allocate only for confirmed temporary run; retain while active, parked, or delivery/cleanup is unsettled. Release after settlement once no dependency remains; a separate Keep preserves it. |
| Workflow snapshot, checkpoint, history and paid cost | Existing durable run store owns the record and retention; no duplicate checkpoint or automatic deletion with private scratch. |
| Pending workflow result delivery | Owner-scoped run association survives reopen; resolve only through existing durable run detail. Retain until delivered/discarded under owner checks; no model projection. |
| One-shot result | Bounded live originating-session projection; not a checkpoint. Explicit Keep stores bounded data with the private owner, otherwise not restored. |
| Queued prompt | Existing parent chat queue only; never copied into scratch, invocation or delivery state. |
| Parked run | Keep its admitted definition/association until authoritative terminal state or supported retirement; refuse discard that would strand it. |

Persist generated provenance in host-owned records bound to canonical digest,
artifact id, source and admitted generation ceiling. Copy/create/rename/import
and publication update this provenance with the same recoverable custody
transaction and checked exact bytes (journal the intent before visible project
publication). For a managed project publication, keep a protected project
provenance reference as well as the operator-owned record, so either retained
association makes a missing counterpart an inspection/refusal, not an
unmanaged launch. No approval capability is serialized in a portable
definition. Validate every supported reader — Home, shell, direct file, standalone agent,
project lookup, private and personal selection — against the same provenance
admission. Keep managed path/id and digest associations through rename and
copy. A changed or mismatched known managed entry is not hand-authored by
default; refuse launch/publication until it has been reviewed and revalidated
under the generated ceiling. An unresolved recovery, conflicting/missing
metadata for a managed identity or an unavailable provenance ledger fails
closed. Do not classify origin from a filename. An exported definition is
ordinary data with no authority; a reviewed re-import of a recognized managed
digest retains the generated ceiling. For an externally supplied unknown
definition, preserve the existing ordinary explicit manual authored-artifact
contract, never auto-trust it as a library or private entry. This is a
host-managed provenance guarantee, not an assertion that arbitrary externally
edited/copied bytes carry unforgeable origin outside the host. Older readers
that cannot uphold managed provenance are not supported to launch managed
artifacts; enable custody only after the compatibility boundary in ADR-0195
and prove the supported downgrade remedy.

### D. Result projection

- Show the actual final text/Markdown or structured data via the existing safe
  bounded renderer, with route, effort, cost and truthful terminal/parked/
  partial/cancelled status. No fabricated report. A workflow result remains
  in its normal durable run history; its originating-chat association can
  reopen the owned detail. A standalone one-shot result is live session-owned;
  explicit Keep can retain the bounded result under the private owner. Keep
  or refusal of publication does not turn a result into instructions.
- Use a distinct display-only host result record/projection, not a chat
  message or ADR-0149 host notice. Result bytes are not part of the ordinary
  transcript export, memory projection, compaction, request reconstruction
  or automatic Notes/approval evidence. Durable association metadata restores
  the display on chat reopen; explicitly kept one-shot results restore only
  in the owner’s result view. Exporting a result is a separate user action.
- Only **Attach result** may put an explicitly reviewed, bounded portion in a
  subsequent user-role request, as clearly labeled untrusted attachment data
  distinct from the person's own typed instruction. Preserve that provenance
  through persistence/reopen, compact/trim, model reseat and history
  projection; an attachment is not admissible as the person's quoted words
  for ADR-0158 approval review or ADR-0153 Notes evidence. If reliable
  separation is unavailable, refuse attachment rather than flatten into typed
  user text. No implicit result injection or transfer of secrets or historical
  named invocation values.

### E. Installed library

Ship a lazy, versioned offline bundled catalog of benign text-analysis
templates (PR-description reviewer, review-summary, software architect,
project manager, analyst) and small text/structured-data workflows. Bundled
templates have no tools or side effects. A personal definition follows the
same bounded benign data-processing/read-only execution subset as private
authoring; trusted hand-authored project artifacts continue through the
ordinary explicit project launch path, not this library's shortcut. Library
customization cannot grant command execution. Entry from `/create`, the
agent/workflow pickers and `/library` shares a source-qualified browse view:
Project, Library (bundled/personal), Temporary. Never fall back to the
library after a project id fails; no implicit global lookup or adoption of
old `~/.relavium/{agents,workflows}`. A library choice carries explicit kind,
source, stable id and version/identity; per-run variants do not overwrite the
template. Explicit Keep personal, export, discard or project publication
honor the same owner, cap, provenance and no-clobber checks.

Considered equipping chat with general publishing tools, automatically saving
every candidate, automatically executing a valid draft, equating old global
folders with project catalogs, and adding a new executor/child-session
substrate. Rejected each: it would conflate authority, creation, persistence,
execution or ownership with another independent action. The isolated
generation request and direct typed private source preserve these distinctions.

## Consequences

### Positive

- A natural-language request can become a validated artifact without entering
  future inputs or editing a project file.
- The operator can run a small reviewed definition and inspect its actual
  result, then choose explicitly where to keep it.
- A reusable library does not silently change established project discovery
  or the authority of generated artifacts.

### Negative

- Requires a new host-owned source, provenance and lifecycle boundary with
  dedicated security sittings and representative corpus measurements.
  Implement against the existing engine and storage primitives; refuse
  unsupported identity, custody, route, lifecycle or permission conditions.
- Requires typed result provenance, not just another notice or message.
  Attachment ships only when provenance survives every supported projection.
- This is not completion of general 2.6.N/O/P orchestration. Canonical contracts
  and the follow-up acceptance evidence must land with implementation, not
  be inferred from acceptance of this decision.
