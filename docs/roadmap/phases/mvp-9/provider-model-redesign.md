# MVP-9 provider and model redesign

> Target design · Revision 2 · 2026-12-12 · Phase 2.6 · D104 · 2.6.I and 2.6.Q
>
> [Decisions on all 16 findings](#review-disposition) ·
> [Execution and recovery](provider-model-execution.md) ·
> [Delivery order](#delivery-sequence)

**Make one promise to the operator.** When someone chooses a model, Relavium
can show who will receive the next request, which API it will use, which
features can run and which spending rule applies. The actual attempt must
match that choice. If a material condition changes, explain what changed
before sending. Afterward, the run can explain what happened even if the
catalog has moved on.

Start with a single difficult case. All 12 packaged OpenAI rows name
Responses. In an offline experiment the built-in path constructed 12 Chat
Completions requests. Changing a label, a default effort or one adapter
cannot fix the identity lost between the picker and the call. Rebuilding
the connected view for 10,000 models took 594 ms at p95 before rendering
in a separate local test. **Reuse the prepared view, make each decision
with one set of rules and check current authority at each send.**

[Evidence and reproductions](provider-model-evidence.md) ·
[Catalog delivery](catalog-delivery.md) ·
[User journeys, metrics and tests](provider-model-journeys.md) ·
[Parent acceptance](../mvp-9.md#acceptance-and-evidence)

## Scope and starting point

The [phase plan](../mvp-9.md#units-and-dependencies) records local work
through Step 6. Build on the registry, approvals, signed installer, spend
ledger, protocol adapters, Home and scripting surfaces already there.
The [current roadmap](../../current.md#next-work--the-cli-mvp) keeps
MVP-7 → MVP-9 → MVP-10. This design changes no milestone, accepted decision,
publication setting or release gate.

- **In scope** are the four built-ins, curated deployments, operator-defined
  HTTPS, reviewed intranet and local routes, discovery, selection, defaults,
  model controls, every inference entry, accounting, history, migration and
  the publisher. Preserve the [2.6.I](../phase-2.6-conversational-authoring.md#26i--provider--mcp-management-from-the-home)
  Home and MCP journey and complete the [2.6.Q](../phase-2.6-conversational-authoring.md#phase-2-6-q)
  transition through V7.
- **Out of scope** are new protocol families, loading executable provider
  plugins, new sign-in systems, unrequested provider failover, remote
  telemetry and an MCP redesign. No new package or runtime dependency is
  needed for the first slices. Network MCP activation remains behind
  [D90](../../../decisions/0193-mcp-registration-and-default-agent-authority-are-separate.md#5-d90-network-activation-gate).
- **Later surfaces** can supply the same host operations from desktop and
  VS Code. **Phase 2 (cloud and managed)** can implement the same ports with
  their own credential and billing authorities. No desktop shell, gateway,
  cloud service or publisher dependency enters local request execution.

## One route from intent to receipt

```mermaid
flowchart TD
  P["Curated evidence and release selection"] --> G["Verified generation or eligible offline floor"]
  D["Public directory"] --> B["Browse providers"]
  G --> B
  B --> R["Operator reviews a connection"]
  H["Built-in rules and local definitions"] --> R
  R --> S["Local facts by deployment and revision"]
  G --> S
  O["Account observations, prices and preferences"] --> S
  S --> V["Prepared local view"]
  V --> E["Evaluate one operation"]
  I["Chat, CLI, agent, node, fallback or resume intent"] --> E
  E --> U["Explain, select or repair"]
  E --> A["Prepare exact candidate and measured request"]
  A --> F["Host rechecks current binding, policy and spend"]
  F -->|changed| U
  F -->|admitted| W["Bound protocol adapter and host transport"]
  W --> T["Normalize output, usage and outcome"]
  T --> L["Settle once and retain evidence"]
  L -->|permitted next attempt| E
```

The diagram shows the destination after qualification. During transition
the [current offline sources](catalog-delivery.md#the-three-client-inputs)
remain distinct. A choice in the UI never becomes a reusable authorization.
The preview and the final check use the same rules at different times.

### Identity and lifetime

Separate the requested model, its occurrence in a plan, the chosen
recipient, a compatible interaction, the permission for one send and
the resulting evidence. One identity cannot safely stand in for another.

| Question | What to carry | Lifetime and limits |
|---|---|---|
| What did the author request? | Provider and exact case-sensitive upstream model, plus the authored operation and overrides. Keep model-maker identity for display. | Portable YAML and input flags. Resolve exact IDs before aliases or the documented legacy spelling. The model can contain slashes. |
| Which position requested it? | Plan revision, owning node or agent, primary or fallback position and expected effective pair. | Keep stable over retries and checkpoint recovery. Review new associations after edits or import. |
| Which offering did the person select? | A specific provider, route and model, tied to the actual recipient and protocol through the route identity. Distinguish fixed official, legacy custom and reviewed deployments. | Local defaults, favorites, session selection and each fallback. A preference may outlive a connection. A route name reused at a different destination requires review. |
| What can continue between tool rounds? | A bounded interaction with a compatible issuer, binding, protocol and recipient. | In memory only for opaque continuation. Expiry, incompatible transition or rotation ends reuse. A durable accepted job has its own recovery path. |
| May this attempt run now? | Current host evidence for the recipient, profile, registration, approval, binding, policy, account constraints, catalog and requested features. Include the applicable spending owner and quote. | Private to one operation. Recheck before dispatch. A key rotation invalidates account observations and pending proofs even if the route fingerprint is unchanged. |
| What actually ran? | The admitted deployment, effective controls, evidence references, meter units and attempt disposition, linked to the existing durable usage identity. | Historical evidence. A catalog change, deletion or alias edit cannot rewrite it. Preserve explicitly unknown attribution for old rows. |

Use the [identity and binding reference](../../../reference/shared-core/provider-and-model-resolution.md#binding-identity-and-credential-selection).
Keep the existing custom-only reader intact. Introduce a versioned selection
reader for official named routes before writing any such choice. Require
an explicit, reviewed mapping from built-in code to each official protocol
and credential audience. A catalog edit cannot create that mapping.

### Ownership and deletion plan

| Owner | Responsibility | Responsibility to retire once consumers move |
|---|---|---|
| `@relavium/shared` | Own versioned data validation, exact identities, profile composition and stable cross-package decision vocabulary. Keep pure comparison and arithmetic beside the existing shared rules. | Local copies of identity parsing, field precedence and hand-built string keys outside the canonical helpers. |
| `@relavium/llm` | Own the pure evaluation of deployment capabilities and qualified meters, finite wire mappings, keyless protocol factories and attempt normalization. Supply an immutable view to request planning. | Bare-ID economic and control lookups in new execution, mutable process-wide catalog authority and provider-only factory selection for model calls. Keep the native implementations. |
| `@relavium/db` | Provide compatible readers, batched projections, version checks, atomic publication and idempotent receipt storage. Keep registry, account facts, preferences, public generations and history distinct. | Whole-registry decoding on navigation, per-row database lookups and independent stores claiming the last word on the same public fact. |
| `@relavium/core` | Derive the operation and request requirements, resolve every candidate through an injected port, measure it, apply grants, budget, fallback, cancellation and continuation rules. Zero platform imports. | Built-in shortcut in `resolveProviderConnection`, provider-only planning and separate guesses about limits or tools. |
| `@relavium/authoring` | Consume the same read-only resolution facts for authored references and diagnostics. Preserve offline validation without a credential or network requirement. | Independent membership and eligibility guesses during import, draft validation and launch preparation. |
| CLI host | Compose snapshots, credentials, approved transports, live checks, pricing persistence, refresh coordination and lifecycle commands. Keep capability evaluation pure and host I/O explicit. | Independent native and reviewed admission policy in `engine/`, `providers/`, `chat/` and `authoring/`. Retain the distinct custody implementations that the policies require. |
| Home, chat, shell and renderers | Collect intent, request a named view, render reasons and request a scoped action. | Second catalog reads in commands, provider-specific admission in popups, guessed fixes from error text and writes initiated by rendering. |
| `relavium-catalog` | Curate public facts and evidence, select and promote compatible artifacts, produce the directory and coverage reports. | Hand-aligned publication inventories and independently edited client copies of catalog facts after the transition. |

Keep these modules in the existing dependency graph. Protocol SDK imports
stay in `packages/llm/src/adapters/`. A host passes neutral data and confined
operations through the [LLM seam](../../../reference/shared-core/llm-provider-seam.md).
The pure policy cannot read a key, start an SDK, fetch a list, write a
preference or reserve money. The CLI never implements another wire encoder.

### Test the design by adding one provider

| Proposed addition | Smallest change that should be sufficient | Evidence before rollout |
|---|---|---|
| A new model on a qualified route | Reviewed catalog data and evidence for that exact deployment. A new local model follows its reviewed manual path. | Search, controls, effective bounds, price disposition, a real entry fixture and lifecycle behavior. No new model-name branch in a renderer or the engine. |
| A new provider using a supported protocol, auth type and meters | A normalized definition, permitted discovery recipe, evidence and publication selection. Connect it through the existing registration flow. | Listing, selection, an exact request, tool support if claimed, cancellation and billing. No vendor-specific wizard, SQL table or fallback rule. |
| A gateway with a new wire quirk | A reviewed, finite compatibility option and adapter conformance cases. The client learns the behavior before curation references it. | Older clients refuse unsupported behavior explicitly. Keep other providers' golden requests unchanged. |
| New account operation, billing unit or protocol | Separate design and decision where required, typed host and adapter support, usage and recovery fixtures, then compatible data. | Keep the unsupported operation disabled until qualified. A new protocol family remains outside this increment. |

Use a synthetic compatible provider with a slash-containing model ID as the
maintainability test. A second registration should be able to reuse the same
model ID at a different price without changing any consumer or sharing any
observation, rate, grant or credential.

## How resolution works in the target design

The host assembles immutable local facts at a single evaluation time.
The LLM evaluator combines them with the effective plan entry, operation
requirements, active consumer and any measured request. It returns
the selected deployment or unresolved choices, the evidence behind each
decision, effective controls and bounds, pricing disposition and a primary
reason with a remedy. The host associates the contributing revisions
and earliest expiry with the result. UI, shell and core consume that
result. Only the host can authorize a real start.

| What is known | What the caller may do |
|---|---|
| Published or account-only information | Browse and inspect. Offer setup or evidence review if supported. |
| Several eligible local choices without a binding | Show recipients and scope. Resolve ambiguity under the caller's rules before preparing a request. |
| Selected route with missing evidence or a known blocker | Name the missing check or refusal and keep the selection repairable. Never substitute a different target. |
| Qualified operation without a measured request | Select it and prepare the request. Explain any conditions still to check. |
| Prepared request with a current quote or permitted unpriced disposition | Ask the host to admit this exact request once. Any material change invalidates the preparation. |

A card can therefore say “supports tools” before the workspace has
authorized a particular tool. It cannot promise the actual request will
fit a cap until measurement. The following steps are common to all callers.

1. **Collect intent.** Resolve scope using the [selection order](../../../reference/shared-core/provider-and-model-resolution.md#selection-order).
   An authored agent, node override, saved chat and fresh chat have different
   inputs. Apply the effective node model before checking the primary.
   [Resolve each position](provider-model-execution.md#one-binding-for-each-plan-entry)
   independently. Preserve where the winning choice
   came from and which higher-priority choice needs repair.
2. **Build candidates.** Join the admitted public release, fixed official
   implementations and reviewed local records by exact deployment. Keep
   independent connections with the same model visible. Bind the saved
   recipient first. In a fresh chat a scoped default can identify a route.
   A generated project artifact needs exactly one current approved deployment
   per catalog reference under ADR-0209, even with an active chat default.
   Ask for a route where permitted or return a deterministic headless repair.
   Never break a tie by list order, last use, lower price or provider name.
3. **Evaluate the operation.** Apply the [field authorities](../../../reference/shared-core/provider-and-model-resolution.md#resolution-by-field)
   to the facts and the [active consumer](provider-model-execution.md#activation-by-consumer).
   Report separate answers for discovery,
   connection, account evidence, capability, request fit, permission and
   spending. Return all relevant reasons and one primary remedy. Missing
   evidence stays unknown. A refusal is local unless the provider actually
   declined a dispatched request.
4. **Prepare a request.** Intersect the qualified route profile with the
   agent's requested features, allowed tools, policy and request context.
   Derive controls, estimated input, output reservation, cache treatment
   and an applicable quote from the same candidate. Freeze the measured
   request. Use the most restrictive credible wire limit and conservative
   metering bounds. A byte ceiling, a token estimate and an authoritative
   context window answer different questions.
5. **Admit once per attempt.** The host compares current facts with the
   intended target and charge, reserves through the existing owner when
   required, then performs the final guarded connection start. Keep network
   waits outside database transactions. A change after reservation but
   before dispatch releases proven unsent exposure. Rebuild from current
   facts or ask for repair according to the changed field. The picker
   cannot skip this check and a retry cannot borrow it.
6. **Settle or stop.** Attribute each real attempt once, including failed,
   cancelled and auxiliary requests. Preserve measured counters, estimated
   cost and confirmed charge separately. An unresolved dispatch stays
   uncertain. Apply the [ordered outcome rules](provider-model-execution.md#one-disposition-per-send)
   before any layer repeats or advances. Only a safe, classified
   progression can re-enter step 3 for the applicable candidate.
   Keep original ownership through completion even if another route is
   selected meanwhile.

### A worked decision across two turns

Consider a person selecting Terra with tools and medium effort. The same
intent should produce these outcomes at successive stages of the migration.

| Stage | Evidence and decision | Observable result |
|---|---|---|
| Existing native connection | A named Responses record exists but only Chat Completions is bound. | Show the actual protocol. The first increment stops the incompatible tool request before a charge and offers an eligible alternative. A new catalog row alone cannot clear this refusal. |
| Qualified pilot | Fixed official target, matching adapter, tool round trip and effort are qualified. Local authority and the applicable spending rule pass. | The scoped selection, effective request, recorded attempt and next tool-result request all identify the same Responses deployment. No Chat Completions request is made. |
| Change after selection | The user rotates the key in another process while a tool result is waiting. | Retain the completed attempt and its cost. Invalidate account evidence and the old continuation. Stop and explain the interrupted operation. A new turn requires a fresh binding check. Never repeat the completed tool to recover its result. |
| Reopen later | The old route is unavailable and a different route has the same model name. | Explain the historic attempt from its receipt and show the new candidate as an explicit choice for future work. Never transfer the old continuation to it. |

Test the same sequence with a capped account and an unpriced route. The
strict case must stop before dispatch even if the user just completed
setup. A successful uncapped attempt can still have an unknown charge.

### Where the rules intentionally differ

| Situation | Decision and observable result |
|---|---|
| Account lists a new ID | Show it in account details with its source. Keep managed selection tied to the admitted roster. Offer a reviewed manual definition where permitted. Keep current legacy CLI eligibility behind an explicit compatibility path until a migration ruling. |
| Listing omits an ID | Require [proven coverage](provider-model-journeys.md#account-evidence-and-refresh-order) for the current binding before inferring absence. Preserve manual entries, narrow legacy exceptions and the last admissible evidence after a failed refresh. |
| Evidence changes mid-turn | Invalidate a withdrawn deployment or changed authority before the next send. For an existing stream retain its owner and settlement. A cosmetic edit only invalidates display. A narrower limit forces remeasurement. Changed evidence cannot silently reroute a request. Only a separately authorized fallback can advance before output is committed and when the failure policy permits it. |
| Tools and reasoning | Evaluate the combination on each protocol. Distinguish provider default from explicitly mapped `off`. Distinguish recorded round trips from [interactive use](../../../decisions/0227-use-provider-evidence-for-interactive-catalog-models.md). Offer explicit text-only use when allowed, before opening tool hosts. Show a reason for any fallback-specific adaptation. |
| Limits and compaction | Display declared, enforced and authoritative context separately. Keep [ADR-0099](../../../decisions/0099-compaction-has-an-idle-budget-outcome-and-an-unknown-window-policy.md) until exact evidence and an accepted decision permit a new class. Check every attemptable fallback. Retain bounded manual behavior for unknown windows. |
| Chat, draft, worker and reviewer | Use one evaluator with different operation requirements. Preserve [draft isolation](../../../decisions/0209-chat-drafting-can-use-a-qualified-catalog-connection.md), [reviewer scope](../../../decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md) and [worker budgets](../../../decisions/0202-delegation-limits-and-budgets-are-operator-controls.md). A chat success grants no other role. |
| Money | [ADR-0208](../../../decisions/0208-provider-account-limits-govern-uncapped-byok.md) allows otherwise authorized uncapped BYOK with unverified costs. Strict or capped work needs enforceable evidence in the right unit. Keep the [basis and settlement rules](../../../reference/shared-core/provider-and-model-resolution.md#budget-and-billing-admission) for retries, media, nested work and resume. |
| Discovery, provider probe and inference | Each needs its own approved operation. Label a check that can generate a bill before it runs. Listing or checking the account never performs a hidden generation. A successful probe is evidence for its tested scope only. |

## Review disposition

The six independent readings of the first design produced ten high
and six medium findings after consolidation. This revision selects a
behavior and a falsifiable acceptance case for each. **All 16 have a
design disposition.** See the [rollout register](implementation-log.md#rollout-register)
for the subsequent implementation, measured scope and remaining gates.
The numbers below identify the [implementation increments](#delivery-sequence).
A dependent behavior stays off until its gate passes.

| Finding and owner | Chosen behavior | First proof required |
|---|---|---|
| [H1 · Plan identity](provider-model-execution.md#one-binding-for-each-plan-entry) · shared, core, CLI | Bind the effective entry independently of the model pair. Keep YAML portable. | 2–3 · Same pair, different routes, override, reorder, old budgets and import. |
| [H2 · Old readers](provider-model-execution.md#reader-and-writer-transition) · DB, CLI | Version a required boundary and protect state from stale writes. | 2 · Actual earlier binaries, including one already open, cannot reinterpret or overwrite new choices. |
| [H3 · Uncertain sends](provider-model-execution.md#one-disposition-per-send) · LLM, core | Outcome precedes retry class at every layer. | 5 · Ambiguous A starts once, B and node replay zero. Safe distinct B remains reachable. |
| [H4 · Continuation](provider-model-execution.md#continuation-and-input-media) · LLM, core | Preserve compatible interaction state only. Materialize media for its actual audience. | 5–6 · New signal, changed issuer, A → B → A and rotation. One tool effect. |
| [H5 · Paid checks](provider-model-journeys.md#connection-checks-and-billing) · CLI, DB | Separate saving, discovery and generation. Own each billable check independently. | 5–6 · Denied starter, permitted alternative, interrupted swap and diagnostic batch. |
| [H6 · Account coverage](provider-model-journeys.md#account-evidence-and-refresh-order) · DB, CLI | Exclude only inside proven coverage. Keep bounded account facts separate from roster membership. | 2–4 · Catalog expansion after a filtered list and timeout cannot invent absence. |
| [H7 · Keyboard intent](provider-model-journeys.md#rendered-selection-and-focus) · CLI | Bind confirmation to the rendered destination and material facts. | 4 · Queued Enter during removal never selects a neighbor. |
| [H8 · Text-only use](provider-model-journeys.md#the-lifetime-of-text-only-use) · CLI, core | Persist the explicit restriction through chat continuations. | 2, 4–6 · Tool proof changes and resume cause no unintended attachment or tool call. |
| [H9 · Withdrawals](catalog-delivery.md#withdrawal-across-a-reader-upgrade) · publisher, CLI | Publish compatible withdrawal evidence and advance the authorized floor before a breaking change. | Publisher track and 8 · Pinned reader skips a generation and receives incompatible metadata. |
| [H10 · Accepted jobs](provider-model-execution.md#accepted-jobs-and-mixed-resume) · core, DB | Recover the proven original job independently of new admission. | 7 · One result and settlement while the next node remains parked. |
| [M1 · Name collisions](catalog-delivery.md#ownership-and-effective-changes) · DB, CLI | Retain origin and local identity. Require explicit adoption under a free name. | 2–3 · Publish, withdraw, reopen offline and re-import a colliding name. |
| [M2 · Override scope](catalog-delivery.md#ownership-and-effective-changes) · shared, publisher | Preserve V1 model-wide patches. Review every affected deployment. | 3 · Two routes change, unrelated controls and proofs stay fixed. |
| [M3 · Refresh order](provider-model-journeys.md#account-evidence-and-refresh-order) · DB | Order by start within a binding and coverage domain. | 4 · Equal timestamps, reversed completion and clock rollback. |
| [M4 · Dated IDs](provider-model-journeys.md#account-evidence-and-refresh-order) · LLM, CLI | Preserve narrow Anthropic display and availability behavior with exact execution. | 3 · A saved dated choice retains its request and receipt. |
| [M5 · Useful completion](provider-model-journeys.md#release-evidence) · CLI, product | Broaden a blocked search reversibly. Require correct interpretation and recovery. | 4 and 9 · Test the blocked search and completed task with representative users. |
| [M6 · Mixed rollout](provider-model-journeys.md#independent-verification-during-rollout) · CLI, LLM | Expose support by active consumer. Observe the actual transport independently. | 3–7 · One path active, one legacy, a deliberate mismatch and pilot suspension. |

### Decision boundaries

- [ADR-0210](../../../decisions/0210-bind-each-plan-entry-to-its-selected-deployment.md)
  covers local choices and activation. Keep [ADR-0186](../../../decisions/0186-provider-identities-resolve-to-approved-routes.md)
  and the existing official/custom separation. The host maps each supported
  official protocol explicitly. An existing official selection stays on
  its previous protocol until the person opts into the new target.
- [ADR-0211](../../../decisions/0211-send-once-and-recover-by-operation-outcome.md)
  covers outcomes, media and continuation. Preserve current spending rules,
  including eligible uncapped work. Recheck the exact profile and
  implementation for each feature combination. Learned refusals are
  bounded to that combination and binding. Keep context and compaction
  authority under [ADR-0099](../../../decisions/0099-compaction-has-an-idle-budget-outcome-and-an-unknown-window-policy.md).
- [ADR-0212](../../../decisions/0212-preserve-operator-intent-across-provider-refreshes.md)
  covers first use, user control and evidence. Preserve explicit legacy
  entry and readable historical choices. Require positive deployment
  evidence in the normal picker. Reconcile the 55 unmatched pairs and
  account-only IDs individually before retirement, under the
  [machine output contract](../../../decisions/0049-cli-machine-output-contract.md).
- [ADR-0187](../../../decisions/0187-model-catalog-is-independently-published-and-verified.md),
  [ADR-0188](../../../decisions/0188-model-spend-uses-the-approved-route-and-records-its-basis.md)
  and [ADR-0108](../../../decisions/0108-provider-headers-stay-gated-until-keychain-custody.md)
  continue to govern distribution, spending and credential custody.
  Preserve approved environment-only automation and require fresh
  authorization for custom endpoints.

The three decisions were accepted on 2026-12-12 for staged implementation.
Each live reference changes with its implementing increment. Release and
platform qualification remain separate.

A single global registry with mutable “current model” state would simplify
one chat but break concurrent nodes and pinned runs. A complete rewrite
before the first working slice would hide behavior changes inside a data
migration. Prefer **parallel comparison of pure results with one real writer
and one dispatch path**. A comparison cannot construct a second live request,
read a second credential, reserve a second charge or activate new permissions.

## Delivery sequence

Deliver the following increments inside the existing V1–V7 coverage
areas. Start each dependent increment from its accepted predecessor.
Cross-package work splits into package-scoped changes, in dependency order.

- **P0** covers truthful routing, compatible readers and shared rules
  (1–3). Start publisher comparison as soon as the contract is ready.
- **P1** covers the fast local view and correct dispatch in parallel,
  followed by the first qualified official route (4–6).
- **P2** completes the remaining families, catalog changeover and retirement
  (7–9). Qualify the signed channel independently of MVP-9 completion
  under [ADR-0227](../../../decisions/0227-use-provider-evidence-for-interactive-catalog-models.md).

```mermaid
flowchart LR
  A["1. Capture and protect"] --> B["2. Identity readers"]
  B --> C["3. Pure resolution"]
  B --> P["Publisher compatibility and coverage"]
  C --> D["4. Local projections"]
  C --> E["5. Admission and accounting"]
  E --> F["6. Official Responses pilot"]
  D --> F
  P --> F
  F --> G["7. All consumers"]
  G --> H["8. Verified cutover"]
  P --> H
  H --> J["9. Retirement and handover"]
```

### Implementation and review plan

The nine increments are the delivery dependencies. The
[four implementation steps](implementation-log.md#pr-106-merge-checkpoint-2026-12-13)
merged in PR #106. A checked
item below has the stated local proof. An open item can include delivered
code. Use the [rollout register](implementation-log.md#rollout-register)
to see which consumers can run, which are exercised with fixtures and
which still require evidence before activation. Each change has a committed implementation, independent
cumulative review and corrections, then a fresh cumulative review and
verified corrections. Keep the additional D64 acceptance gates. Run the
affected suites, workspace checks and build against the actual revision.

| Step | Increments and owners | Proof before continuing |
|---|---|---|
| 1 · Native routing | 1 · LLM capabilities and OpenAI adapter, core turn errors, CLI roster, model explanation and picker | Distinct published and native protocols. Exact official tool refusal before any send. Text, fallback and custom controls. |
| 2 · Resolution and persistence | 2–3 · shared references, DB choice and observation readers, LLM decisions, core plan and CLI resolution | Ordered identities, older readers and writers, origin, account scope, compatible selection and zero unexplained decision differences. |
| 3 · Experience and execution | 4–6 · local projection, picker, account coordination, attempt owner, diagnostic and interaction paths, official pilot | Rendered selection, consent and spend, terminal latency, correct outcome and two-round tool continuity across actual hosts. |
| 4 · Adoption and handover | 7–9 · remaining consumers, publisher contract, offline transition and retirement | Family conformance, migration and suspension, recovery, production and user evidence, handover and removal of obsolete paths only after equivalence. |

### 1. Capture and protect the current paths · V1, V3, V5, V6

- [x] **CLI and LLM** turn the [offline experiments](provider-model-evidence.md)
  into deterministic fixtures for the picker, shell, model-aware resolver,
  adapter request and receipt. Use the real entry points with synthetic
  accounts. Include all starters, Terra with and without tools, and an
  explicitly selected legacy Chat Completions model.
- [x] **Immediate mitigation** show the effective native protocol and separate
  published route in details and diagnostics. Stop an explicitly incompatible
  tool request locally when the incompatibility is established. Offer a
  qualified alternative. Keep working legacy text behavior. Remove generic
  advice to turn reasoning off where it cannot establish tool support.
- [x] **Exit** reproduce the old mismatch, then demonstrate accurate status
  or a pre-send refusal on the same fixtures. Freeze CLI outputs, receipts,
  supported legacy requests and local timing baselines before migration.

### 2. Introduce compatible readers · V1, V2

- [ ] **Shared → LLM → DB → core → CLI** inventory every stored and transient
  reference. Add versioned readers for official named and reviewed routes,
  retaining the legacy built-in and custom representations. Validate unknown,
  retired, ambiguous and identical names on different routes.
- [ ] Exercise the [per-store reader and writer transition](provider-model-execution.md#reader-and-writer-transition).
  Include ordered bindings, provider origin, the text-only restriction,
  a durable diagnostic owner alongside runs and sessions, and observation coverage and ordering.
  Require revisioned native credential publication across replacement, removal,
  environment precedence and restart before relying on native continuity.
  Compare migrations on published, development and interrupted fixtures.
  Verify identical history totals, no inferred approvals, downgrade diagnostics
  and concurrent reader behavior. Start the [publisher work](catalog-delivery.md#work-in-the-two-repositories)
  against the approved contract. **Exit** with old writers still authoritative.

### 3. Extract the pure evaluator · V1, V3, V5

- [x] **Shared and LLM** consolidate profile, feature, lifecycle, limit, evidence
  and pricing decisions. Pass the effective model on the built-in path too.
  Separate the portable request identity, local selection and ephemeral proof.
  **Core** requests operations through a port and consumes the result.
- [ ] Include per-consumer activation, legacy aliases, shared overrides
  and the precise effect of publication on a private registration.
  Run old and proposed decisions on the same immutable facts without
  side effects. Compare reason, protocol, controls, capabilities, context
  authority, price unit and source. **Exit** with every difference classified,
  a reviewed fixture for each intended change and no unexplained difference.

### 4. Replace repeated reads and refresh jobs · V2, V4, V6

- [ ] **DB and CLI** batch local facts, prepare an indexed view and invalidate
  affected entries on revision or time changes. Read it once per operation.
  Move the popup, shell list, explain and provider detail to its projections.
  Share refresh coordination while keeping the different sources separate.
- [ ] Prove material-change confirmation, safe search recovery and
  [ordered account refresh](provider-model-journeys.md#account-evidence-and-refresh-order).
  **Exit** with scope-aware parity, no blocking network, no stale response
  overwriting another binding, and the [latency and memory gates](provider-model-journeys.md#performance-and-invalidation)
  on sparse and dense inventories. A current view cannot authorize dispatch.

### 5. Unify attempt admission and accounting · V2, V3, V5

- [ ] **LLM, DB, core and CLI** carry each candidate through estimation, request
  measurement, reservation, live recheck, dispatch, stream close, settlement
  and recovery. Preserve per-attempt deadlines, concurrency and abort behavior.
  Scope rate-limit cooldown by documented shared quota or exact binding.
  Scope credential refresh to the current binding. Preserve existing retry limits.
- [ ] Route paid setup, replacement, native `provider test`, custom `provider probe`,
  `provider list --verify` and `/doctor --deep` through the same admission and disposition logic.
  Qualify [interaction ownership](provider-model-execution.md#continuation-and-input-media).
  Activate saved-binding checks and first-run disclosure together.
  **Exit** after independent accounting comparisons, known and unknown cost,
  partial receipts, revocation between tool rounds, no duplicate dispatch after
  restart, and two simultaneous spenders competing for the last allowance.
  No new route is enabled by this increment.

### 6. Prove one official named route end to end · V1–V6

- [x] **OpenAI Responses** is the first pilot. Use code-qualified official
  targets, the existing encoder and independently qualified bounds, usage
  and continuation. Verify the starter and Terra, every other packaged row
  separately, a same-ID alternative and an unsupported request. Do not infer
  support for a model from another member of the family.
- [ ] Exercise a rejected starter with another permitted model, optional
  test, one saved binding, keyboard refresh race and persistent text-only
  choice. Capture actual transport and reopen the stored receipt.
  In a separate tool-enabled session exercise setup → choose → first answer → tool call → result → second
  response → cancel → resume → inspect cost. Cover both picker and shell.
  **Exit** when selected, sent and recorded identities agree and any blocked
  combination stops before I/O. A pilot fixture never authorizes production.

### 7. Migrate all consumers by family · V1–V6

- [ ] Qualify native Anthropic, Gemini, DeepSeek and the remaining OpenAI
  operations, reviewed Chat Completions and Responses, then approved local
  and intranet cases. Give each family a comparison report and explicit
  activation decision. Preserve listing-only and unsupported states.
- [ ] Migrate startup, default edits, chat switching, resume, compaction,
  reviewer, drafts, workers, workflow overrides, fallback, media, history
  and export using the [journey matrix](provider-model-journeys.md#execution-and-recovery-tests).
  Qualify [accepted job recovery](provider-model-execution.md#accepted-jobs-and-mixed-resume)
  independently of each new producer. Replace one consumer at a time.
  Retire that consumer's old branch for the migrated cohort only
  after compatibility is proved.
- [ ] **Exit** when the old and new paths cannot both dispatch, every consumer
  has a trace to its decision and the exact-deployment tests fail if model
  identity, binding validation or spending ownership is removed.

### 8. Qualify the verified catalog and transition · V4, V5, V7

- [ ] **Publisher and CLI** complete the [operating trial and recovery](catalog-delivery.md#promotion-and-recovery).
  Prove shipped model and price coverage, key rotation, corrective promotion,
  offline import, cold startup, pinned runs, revocation during outage
  and [withdrawal across a reader upgrade](catalog-delivery.md#withdrawal-across-a-reader-upgrade).
  Separate bundled-seed activation from background network enablement.
- [ ] **Exit** with a reconciled inventory, approved production ownership,
  service evidence, compatible legacy commands and full operator recovery.
  If a production gate is open, leave its activation off and record the gap.

### 9. Remove duplicates and hand over · V6, V7

- [ ] Delete superseded discovery orchestration, independent membership
  branches, model-only live lookups, old setup generation and legacy
  metadata fetching after their individual exit conditions. Retain required
  legacy readers and history. Protect the new import boundaries in CI.
- [x] Update the [resolution](../../../reference/shared-core/provider-and-model-resolution.md),
  [protocol](../../../reference/shared-core/provider-protocol-profiles.md),
  [catalog](../../../reference/shared-core/signed-model-catalog.md),
  [database](../../../reference/shared-core/database-schema.md),
  [configuration](../../../reference/contracts/config-spec.md),
  [events](../../../reference/contracts/sse-event-schema.md) and
  [CLI](../../../reference/cli/provider-and-model-management.md) references in
  the increments that change them. Reconcile the glossary, runbooks and adapter
  procedure at handover.
- [ ] **Exit** only with the [phase acceptance evidence](../mvp-9.md#acceptance-and-evidence)
  and [review gates](provider-model-journeys.md#release-evidence). Keep the
  MCP acceptance and release guard visible.

## Migration and stop conditions

| Artifact | First compatible step | Changeover and recovery |
|---|---|---|
| Preferences, defaults and saved chats | Read old built-in pairs, custom deployment pins and fallback endpoint digests. Preserve project identity, scope, effort and settings. | Apply the [reader and writer transition](provider-model-execution.md#reader-and-writer-transition) per artifact. No new write until incompatible interpretation and stale overwrite are excluded. |
| Legacy URL and connection | Retain historical records. Present the effective old target and proposed independent provider identity. | Follow [fresh authorization](../mvp-9.md#transition-to-the-provider-registry). No implicit transfer of a key, endpoint, grant or old rate. Preserve old evidence on cancellation. |
| Workflow, checkpoint and export | Keep portable references and existing [admission on resume](../../../decisions/0195-workflow-resume-retains-the-admitted-catalog-contract.md). Read all existing history. | Resolve each target locally. Reject changed recipients at a safe boundary. Export does not serialize keychain or local authority. Recover outstanding receipts before any retry. |
| Prices, observations and ledger | Retain existing units, precision, uncertainty and effective basis. Snapshot old totals by owner and unit. | Add provenance forward. Ambiguous history stays legacy. Invalidate observations on binding change. Reconcile before enabling writes. No recalculation of history at today's rates. |
| Runtime and catalog | Compare pure outcomes per family and keep an eligible baseline. | Disable new admissions for a failing family. Revert the reader only where old semantics are still authorized and lossless. Otherwise repair forward. Preserve in-flight ownership, current withdrawals and trust high-water marks. |

**Stop expansion** on any unexplained recipient, feature, control, price or
history difference, a duplicate charge, a send after refusal, or stale authority
used after a change. Restore a qualified path or give an explicit repair.
A slow projection calls for a performance fix. It cannot justify skipping a
live admission check. Record the affected cohort, revisions, checks, remaining
limitations and decision to resume in the parent phase record.
