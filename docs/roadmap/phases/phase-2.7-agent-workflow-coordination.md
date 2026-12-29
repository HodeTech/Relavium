# Phase 2.7 — Agent and workflow coordination

> Status: Planned · Product Phase 1 · Implementation and qualification pending

**Related** — [Live execution order](../current.md) · [Phase index](../README.md#phase-index) ·
[Phase 2.6](phase-2.6-conversational-authoring.md) · [Design and experiments](../../analysis/agent-workflow-improvement/README.md) ·
[Glossary](../../glossary.md) · [Product constraints](../../product-constraints.md)

## Goal

A person can give Relavium one job, leave the division of work to the agent
or specify it, and get an answer they can check, correct and repeat. A simple
question should stay simple. A review that needs 200 distinct specialists
should keep making progress while the parent model is busy. The person can see
what each finding rests on, stop a branch, resolve one question, repair one
gap and keep the work that still holds.

Qualify **100 and 200 distinct worker sessions on one job**, with bounded
simultaneous work and five required observations per position. Demonstrate
both independent reviews and a job whose next assignments depend on earlier
results. Include scoped project guidance, skills, private task records,
cooperation, blind checks and conversion of a repeatable procedure into an
authored workflow. Measure whether the person gets a better outcome for the
time and money spent.

**Start here** — [Operator journeys](#operator-journeys) · [Scope](#scope) ·
[Dependencies](#dependencies-and-phase-ownership) · [Delivery order](#delivery-order) ·
[Decisions](#decisions-before-implementation) · [Orchestration](#choosing-an-orchestration-model) ·
[Workstreams](#workstreams) ·
[Milestones](#milestones) · [Qualification](#qualification-matrix) ·
[Exit gate](#exit-gate) · [Rollback](#rollout-and-rollback)

## Operator journeys

| Request | What the person should experience | Evidence of success |
|---|---|---|
| Explain a single failure | One investigator follows the dependency chain. No mandatory team setup | Reproduce the failure or name the missing input. No unrequested delegation |
| Check all documented limits in this release | See the verified inventory, required checks and exceptions. Inspect a contradictory source without spending again | Reversing return order preserves the supported findings. A missing file stays visible |
| Give every item its own fresh reviewer | See how many distinct agents will start and how many can be active. Observe progress while the root is silent | Every required occurrence has a distinct identity. A smaller physical window preserves the requested independence |
| Investigate an unfamiliar project | Discover the scope first. Watch a new dependency change only the affected assignments | Every addition has an admitted purpose, cost and exit rule. No hidden expansion |
| Coordinate a review across 20 sections | A shared fact can release specific dependants. A blind reviewer sees original evidence only | A correction reaches exactly its authorized consumers. No peer opinion reaches the blind assignment |
| Fix the confirmed issue | Inspect the proposed change and affected tests, keep local edits and see what was actually applied | One approved owner integrates the change and verifies the resulting candidate |
| Run the procedure next release | Inspect what can be saved, try a changed input and see what will need a new decision | A validated, versioned workflow behaves as advertised. Unrepresentable live behavior is identified before save |

### A release review that must work end to end

Start in Home or standalone chat with a read-only request covering 20
sections. Pin the release inventory and expected input versions. Each
section requires eight comparisons and a source check. A fresh reviewer must investigate
every difference. This gives 180 predictable assignments and a conditional
allowance of 20. If the inventory itself costs a model call, show it
separately. The operator can compare a direct approach with the group
before committing to extra recipients or expense.

1. Admit the source checks, eight dependants per section and the bounded
   rule for rechecks. Reserve one recheck per section. Once all eight
   comparisons in a section are usable, select the first mismatch in
   inventory order there. After every section settles its selection, offer
   unused allowances to additional mismatches in section and entry order.
   Never take a reservation from a section with missing evidence. Keep
   activities visible even when only four workers can run. Select the
   relevant procedure and tools by role. Apply project rules to the right
   subtree. Independent sections need no manager turn.
2. In the clean fixture, each section has one difference. The final 20
   reviewers inspect the original sources selected from those differences.
   A targeted recheck may reveal the selection criterion. Use a separate
   preselected sample for genuinely blind judgments.
3. In a second run, admit the complete pinned inventory first. After the
   worker starts and reads four inputs, inject a temporary failure on its
   fifth read in section one. Keep the source version unchanged and prevent
   an in-attempt retry for this control.
   The section needs all eight comparisons to select its recheck.
   Across 199 activated positions, 198 succeed and one has a gap.
   The last conditional recheck still awaits a target. It has no attempt.
   The failed attempt saw four inputs, so the worker trace has 994 successful
   observations. Only 990 belong to fully supported positions at this point.
4. Restore access to the exact pinned version. A different version requires a new
   assessment of its dependants. One replacement and the recheck would
   take the total to 201 starts. Under a hard limit of 200, explain the
   additional start **before** spending. Offer a revised allowance, a pause
   or an explicit partial answer. Keep all 198 valid positions.
5. With approval, verify 200 current positions, 1,000 required observations
   and 201 attempts. The trace now has 1,004 successful observations because
   the replacement repeats four reads. Preserve the earlier attempt's actual
   usage. Show mismatches, limits of the conclusion and evidence links. Change
   one source and compare the revised answer with the original.
6. Save only a portable procedure. Reopen the exact artifact, supply fresh
   inputs and compare its results. Where a fixed graph cannot express
   dynamic selection, explain the missing behavior and offer an explicitly
   narrower reviewed procedure.

The [session experiment](../../analysis/agent-workflow-improvement/team-trial-2026-12-29.md) demonstrated the worker path with a
test coordinator and simulated acknowledgements. The [chat experiment](../../analysis/agent-workflow-improvement/experiments-2026-12-29.md)
observed 100 complete reports across deliveries in batches of eight,
84 in the final delivery request and 76 in a subsequent summary request.
The [communication experiment](../../analysis/agent-workflow-improvement/directed-communication-2026-12-29.md)
simulated message routing. Each observation has a different boundary.
None establishes that this journey ships today.

## Scope

**In scope**

- A stronger individual agent, selective delegation, explicit work requirements,
  current tools and model choices, context assembly, versioned guidance and
  a separate task record for the root and each worker.
- One local coordination mechanism shared where the two engine entry points
  have equivalent requirements. A bounded task pool, dependency scheduling,
  resource admission, independent collection, dynamic changes, addressed
  cooperation and final verification.
- Interactive control in both CLI chat hosts, inspection and repair, continuity,
  recovery, private artifact lifetime, charge reconciliation and deletion.
- Fixed workflow composition through existing admitted capabilities, faithful
  reuse of the portable part of a conversation, comparison across runs and
  a coding journey with one authorized integration owner.
- Regression protection for ordinary turns, direct children, generated
  specialists, adaptive work, authored workflows, command policy and existing
  machine-readable consumers. Local and packaged qualification, operating
  instructions and a tested recovery path.

**Explicitly out of scope**

- An entitlement to 200 simultaneous model requests, unbounded recursion,
  unrestricted peer chat, a general message service, a daemon or a common
  writable transcript. A role cannot gain authority by asking another role.
- Autonomous parallel publication to the user's worktree. Independent writers
  require a separate isolation, conflict, publication and recovery decision.
  Read-only workers can prepare and critique changes in this phase.
- New YAML syntax for arbitrary groups, loops or dynamic invocation inside
  a workflow node. No reinterpretation of saved graphs or silent migration.
- Desktop or extension implementation. Their future clients must be able to
  consume the same engine state. **Product Phase 2** managed inference,
  cloud coordination, hosted schedules and cross-device synchronization
  remain outside this local-first phase.

## Dependencies and phase ownership

[Current work](../current.md) owns execution order. This plan adds a follow-up
to the local CLI and engine. It changes no existing wave, release priority or
[desktop entry condition](phase-3-desktop.md). Baseline tests and isolated
models can be prepared when scheduled. A missing predecessor blocks the
dependent integration. It never permits a second implementation of the same
policy inside this phase.

| Predecessor | Bring forward | Check before integration |
|---|---|---|
| [Wave 6](../current.md#wave-6--hands-voice-and-lineage) and [2.6.N](phase-2.6-conversational-authoring.md#26n--child-session-foundation-catalog-spawn-standardized-io-lineage) | Independent catalog work, standard I/O, steering, questions, lineage, cancellation, private artifacts, accounting and recovery | Record which lifecycle guarantees are accepted. Keep group exercises isolated until their required ownership and delivery paths exist |
| [Wave 7](../current.md#wave-7--orchestration-and-the-gate) and [2.6.P](phase-2.6-conversational-authoring.md#26p--workflow-composition-the-subworkflow-node--schema_version-11) | One joint child and nested-run identity decision under D52, authored composition and version compatibility | Preserve the order of ADR row 14 and P. P owns opt-in 1.1 and its migration. D57's deferral remains in force |
| [2.6.O](phase-2.6-conversational-authoring.md#26o--on-the-fly-generation--parallel-orchestration-highest-risk) | Validated generated definitions, independent execution, explicit waits and sibling outcomes | Row 13 follows P. Its generation security review is mandatory. The original N milestone scoped one active child. Shipped read-only delegation already allows 20 live workers by default across a tree. Reconcile the read-only fan-out already delivered with O's remaining sibling, wait and failure requirements before integrating parallel groups, including catalog-only groups |
| [MVP-12 implementation](mvp-12/implementation-log.md) and [results](mvp-12/results.md) | Model admission, project revisions, actual offers, worker continuity and history restrictions | Keep D106 qualification open until its own evidence is accepted. Record overlapping gaps and reuse tests. A phase 2.7 result cannot close a missing earlier check |
| [Command isolation](command-isolation.md) and [release record](mvp-10.md) | Qualified host and platform combinations, package tests and launch boundaries | Label every trial with its profile. An unavailable command or installation path remains unavailable. No transfer of production attestation |

## Delivery order

```mermaid
flowchart TD
    A["A · Baseline and controls"] --> B["B · Intent, admission and identities"]
    B --> C["C · Individual agent and tools"]
    C --> D["D · Instructions, skills and task records"]
    B --> E["E · Shared pool and progress"]
    E --> F["F · Capacity, models and accounting"]
    D --> G["G · Protected collection"]
    F --> G
    G --> H["H · Verification and selective repair"]
    H --> I["I · Adaptive teams"]
    I --> J["J · Authorized peer exchange"]
    I --> K["K · Lifecycle and recovery"]
    J --> L["L · Integrated operator experience"]
    K --> L
    L --> M["M · Repeatable workflows"]
    L --> N["N · Coding and integration"]
    M --> O["O · Qualification and rollout"]
    N --> O
```

Each letter is a workstream with its own acceptance checks. A line means
the upstream behavior is required for integration. Build a working vertical
slice at each milestone. Include the relevant operator controls and tests
with each slice. L completes cross-surface behavior. Waiting for L to add a
stop action would make the earlier pilots unusable.

**Suggested first change** — add the failing and passing controls in [2.7.A](#p27-a)
in a test-only harness. Use the actual checkout revision, isolate user
state and retain expected counts by identity. No setting, tool offer or
production path has to change to establish the baseline.

## Decisions before implementation

These are recommendations to resolve in review. An accepted ADR governs
until a dated clarification or superseding decision is recorded. Link the
decision and update the affected canonical specification before changing a
contract. The letters below are local cross-references. They do not reserve
ADR numbers.

| Decision | Recommendation and unresolved boundary | Required before |
|---|---|---|
| Group admission | Keep one finite group under one originating chat. Separate conditional obligations from actual starts. Preserve ordinary tool response limits. Decide how a person authorizes a change in count, audience, cost or deadline under [ADR-0200](../../decisions/0200-chat-delegation-runs-on-independent-read-only-child-sessions.md), [ADR-0202](../../decisions/0202-delegation-limits-and-budgets-are-operator-controls.md) and [ADR-0241](../../decisions/0241-coordinate-dynamic-workflows-in-the-root-chat.md) | B public input and any real group start |
| Assignment and return lifetimes | Prove that each planned send and return fits an existing permission under [ADR-0240](../../decisions/0240-select-live-models-for-specialists-and-workflow-nodes.md) and the [delegation contract](../../reference/contracts/delegation-io.md). A new group permission would need its own reviewed cardinality, eligible readers, deadline, consumption and revocation rules. A plan reservation alone confers no such permission | B admission, F physical start and G later use |
| Worker limits | Resolve the difference between an absent preference and an explicit 20. Propose a ceiling of 20 when the operator preference is absent, even if the project sets 100 or 0. An explicit operator 0 removes only that ceiling. A project 4 still limits the tree to 4. Compare the [observed and proposed cases](../../analysis/agent-workflow-improvement/experiments-2026-12-29.md#confirm-what-controls-the-number-of-live-workers) and document compatibility under [ADR-0202](../../decisions/0202-delegation-limits-and-budgets-are-operator-controls.md) | B configuration change |
| Guidance for children | Permit a reviewed selection from applicable sources. Decide eligible roles, source classes, recipients, withdrawal, tool availability and history. A change to the existing child exclusion in [ADR-0151](../../decisions/0151-repository-instruction-files-are-consented-by-content-and-labelled-as-data.md), [ADR-0152](../../decisions/0152-skills-are-a-catalog-the-model-and-the-user-can-open.md) and [ADR-0205](../../decisions/0205-relavium-ships-a-product-owned-built-in-skill-library.md) requires an explicit decision | D child projection or child skill access |
| Working memory | Separate live, owner-scoped task facts from persistent knowledge. Decide exposure to the model, operator and reviewers, memory-disabled behavior and deletion under [ADR-0149](../../decisions/0149-the-model-request-has-a-labelled-context-region.md), [ADR-0153](../../decisions/0153-relavium-keeps-project-and-global-notes.md) and [ADR-0245](../../decisions/0245-preserve-the-origin-of-a-delegated-message-across-session-readers.md) | D new projection and K retention |
| Fairness and accounting | Use one tree budget, a bounded admission window and a separate return reservation. Decide scope across chats and processes, stopped occupants and hard limits under [ADR-0203](../../decisions/0203-a-delegated-worker-can-ask-and-delegate-within-the-same-boundary.md), [ADR-0214](../../decisions/0214-delegated-attempts-use-the-root-chat-ledger.md), [ADR-0233](../../decisions/0233-check-token-budgets-against-recorded-usage.md) and [ADR-0257](../../decisions/0257-bound-local-chat-requests-and-wait-for-route-capacity.md) | E and F enforcement |
| Proof and reuse | Define accepted observation, receipt, authorized reduction, partial agreement and review expiry. Resolve any change to existing consumption semantics under [ADR-0222](../../decisions/0222-inspect-delegated-work-and-recover-without-replay.md), [ADR-0242](../../decisions/0242-continue-eligible-agents-across-chat-turns.md) and [ADR-0245](../../decisions/0245-preserve-the-origin-of-a-delegated-message-across-session-readers.md) | G and H real delivery |
| Peer transfer | Permit only declared one-hop facts to recipients with independent authorization. Preserve an isolated review path and origin restrictions. Decide whether any existing restriction needs supersession | J beyond isolated simulation |
| Recovery | Choose supported recovery profiles and storage ownership. Require durable accounting even for live-only work. Resolve the boundary with [ADR-0050](../../decisions/0050-cli-history-db-at-rest-posture.md), [ADR-0080](../../decisions/0080-durable-effect-journal-and-the-tiered-effect-contract.md), [ADR-0211](../../decisions/0211-send-once-and-recover-by-operation-outcome.md) and [ADR-0241](../../decisions/0241-coordinate-dynamic-workflows-in-the-root-chat.md) | K new storage, recovery and resume claims |
| Saving and action | Preserve the separate meanings of a scaffold, a repeatable plan, a saved definition, a launch and a verified effect under [ADR-0026](../../decisions/0026-session-export-to-workflow.md), [ADR-0194](../../decisions/0194-chat-authoring-prepares-private-run-artifacts-and-an-explicit-library.md) and [ADR-0204](../../decisions/0204-a-model-authors-a-workflow-but-the-person-confirms-its-run.md) | M and N any change in authority or export |

A blocked decision leaves the affected capability unavailable. A documented
fallback may support a smaller pilot. It cannot count as evidence for the
blocked capability at the full exit gate.

## Engineering boundaries

Build and test shared types and pure transitions before attaching the CLI.
Follow the [TypeScript standard](../../standards/code-style-typescript.md)
with no `any` or unsafe casts. Use bounded Zod schemas at untrusted inputs
and inject clocks and host ports. No new runtime dependency is proposed.
Use one documented commit scope per change. Separate contracts, engine,
host, storage and documentation when the affected scopes differ.

| Owner | Implementation responsibility | Canonical home for a changed contract |
|---|---|---|
| `packages/shared` | Strict bounded schemas and inferred types for work proposals, checked identities, outcomes and any accepted event extensions | [Delegation I/O](../../reference/contracts/delegation-io.md), [configuration](../../reference/contracts/config-spec.md), [events](../../reference/contracts/sse-event-schema.md) |
| `packages/llm` | Normalized attempt outcomes, usage, stream cancellation, eligible fallback and verified pressure signals. Keep SDK types in adapters | [LLM provider seam](../../reference/shared-core/llm-provider-seam.md), [admission](../../reference/shared-core/provider-and-model-resolution.md#budget-and-billing-admission) |
| `packages/core` | Deterministic scheduling and work state, dependency checks, coverage, verification, cancellation and injected host boundaries. Zero platform imports | [Agent session](../../reference/contracts/agent-session-spec.md), [run plan](../../reference/shared-core/run-plan.md), [tool registry](../../reference/shared-core/tool-registry.md) |
| `packages/authoring` | Validate generated definitions and supported snapshots. Check input mapping, graph semantics and safe serialization | [Agent YAML](../../reference/contracts/agent-yaml-spec.md), [workflow YAML](../../reference/contracts/workflow-yaml-spec.md) |
| `packages/db` | Durable usage, event order, effect ownership, approved retention and versioned migration. No inferred authority from stored rows | [Database schema](../../reference/shared-core/database-schema.md), [effect journal](../../reference/shared-core/effect-journal.md) |
| `apps/cli` | Scope and consent, file and route capabilities, private storage adapter, identity binding, tool composition, interaction and diagnostics | [Chat](../../reference/cli/chat-session.md), [Home](../../reference/cli/home.md), [settings](../../reference/cli/settings.md), [surface language](../../reference/cli/surface-language.md) |
| `packages/mcp` | Preserve existing protocol, discovery and session controls. Test the absence of an unintended child or peer capability | [MCP integration](../../reference/shared-core/mcp-integration.md), [built-in tools](../../reference/shared-core/built-in-tools.md), [command permissions](../../reference/cli/command-permissions.md) |

### What the system must preserve

- **Scope.** Preserve the original operator instruction and accepted set.
  Index a required position by subject, predicate and occurrence. Two equal
  tasks can be two obligations. Record independent-read requirements and
  permitted reuse explicitly. Conditional work has an eligibility rule,
  upper bound, trigger and evidence for the decision to activate or skip.
- **Source consistency.** For one release-wide assertion require a pinned
  immutable inventory and matching contents under authorized reads. Name
  the revision and exclusions, including local edits outside that snapshot.
  For a mutable workspace, record what was observed at which versions and
  revalidate membership and contents. A host generation protects its own
  publication. Sequential file reads cannot establish a simultaneous state
  of a changing worktree. Hold a stronger claim if no such snapshot exists.
- **Identity.** Bind project, root, parent, operation, plan generation,
  position, assignment revision, attempt, report revision, recipient and
  purpose at their owners. Neither display text nor completion order is
  identity. Reusing an operation key with identical admitted input returns
  the same outcome. Changed input under the same key fails. A deliberate
  new worker attempt has its own start identity. A start can make zero,
  one or many physical sends. Track each send by its [usage owner](../../../packages/db/src/session-usage-receipt.ts),
  dispatch, round and chain attempt. Account for it once, even if its
  answer is superseded.
- **Conservation.** At any snapshot, every activated required position is
  exactly once in waiting, ready, active, checking, supported, gap or stopped.
  An old attempt is historical. A disputed decision stays a gap unless the
  requested outcome is to document the dispute. Keep conditional vacancies,
  refused proposals, actual starts, active sessions, in-flight requests and
  billed attempts separate from this partition.
- **Authority.** Each use intersects its own live policy with all inherited
  restrictions. Neither a quote, a role, an assignment, earlier consent to
  read, nor reliable delivery supplies consent for another use. A withdrawal
  invalidates dependent eligibility immediately. A request already sent
  remains attributable to its original owner.
- **Liveness.** Every unfinished position has a current owner or a named
  wait with a wake source, deadline and resolution. A ready, admissible
  position cannot remain idle indefinitely. Stop and inspection remain
  available without a model call.
- **Completion.** Preserve current evidence, obligations and contrary facts
  until the promised consumer can use them or receives an explicit
  disposition. Publish at most one accepted result for a frozen revision.
  A correction can create a newer result, with a visible difference.

### Choosing an orchestration model

The initial policy is deterministic and explainable. Honor explicit constraints
first. Check whether the work can be decomposed without violating them. Select
the smallest eligible structure with demonstrated benefit for that workload.
When evidence is sparse, keep a capable individual on the task or offer a
bounded comparison. Record the reason and the rejected alternative for
inspection. Never use a benchmark score as a universal routing threshold.

| Work shape | Initial choice | When to change course |
|---|---|---|
| Known inputs and an exact rule | Compute locally using a permitted operation | Ask for interpretation only on ambiguous inputs |
| One finding determines the next action | One agent keeps the investigation coherent | Split a verified independent subproblem if material work can overlap |
| Several independent assessments of the same issue | Blind workers with a common acceptance check | Commit each view first. Invite a separate challenge for a material disagreement |
| Many comparable items | Decentralized task selection from permitted queues, independent sections and a local checked join | Bound production when returns accumulate. Add a reviewer only for an admitted exception |
| A finding can change another investigation | Directed cooperation on declared dependencies | Compare against giving each worker the original input. Disable sharing if it adds errors or offers no measured benefit |
| Uncertain membership or changing requirements | A bounded discovery step, then an admitted revision | Stop at the agreed budget or a change of purpose. Preserve the accepted scope for comparison |
| Stable procedure with declared inputs and effects | A reviewed workflow with the existing execution rules | Bring an unrepresentable decision back to the operator before saving or launching |

For a job that combines these shapes, choose per section. A release review
can use a deterministic inventory, independent comparisons and one focused
interpretation. A majority vote cannot overrule a verified counterexample.
Escalate questions about intent, authority or additional spend to the person.
Escalate a dispute about evidence to the permitted reviewer with the two
competing claims and the smallest check that could distinguish them.

### What happens while the root model is busy

The root session retains the operator's mandate. The local host can advance
accepted work without asking the model to assign every item. Keep changes to
authority, budgets and the required set under one accountable owner. Let
workers choose their next eligible observation and let sections close
independently. The diagram follows one section of a larger job.

```mermaid
sequenceDiagram
    participant R as Root session
    participant H as Local host
    participant Q as Task pool
    participant W as Source reader
    participant V as Evidence owner
    participant D as Dependent reader
    R->>H: Propose the bounded review
    H->>Q: Commit accepted work and reservations
    Note over R: Model can be busy elsewhere
    Q->>Q: Claim the source check for an eligible role
    Q->>H: Request a start for this attempt
    H->>W: Dispatch after current checks
    W->>V: Return the observation and source version
    V->>Q: Record custody and verify the prerequisite
    Q->>H: Claim the next eligible assignment
    alt Eligible directed use
        Q->>H: Check current reader and purpose
        H->>D: Deliver authorized input and start
        D->>V: Return the comparison
        V->>Q: Resolve the comparison or mark a gap
    else Independent reading required
        H->>D: Start with approved original inputs only
        D->>V: Commit an independent opinion
    end
    Q-->>R: Offer a coalesced change or decision
    R->>V: Request a current view at close
    V-->>R: Return supported findings and exact gaps
```

The two readers are logical roles. The host obtains a claim before creating
a fresh session. Each arrow that would expose data or spend money still
requires the appropriate admission. Blind assignments use a preselected
schedule if timing or selection would reveal the earlier answer. A missing
prerequisite holds the affected work. No wait on the model is needed to
record that hold or accept a stop.

Keep [ordinary turn admission](../../../packages/core/src/engine/agent-turn.ts)
and [its limits](../../../packages/core/src/limits.ts) at the existing
boundary. Extend the [delegation owner](../../../apps/cli/src/delegation/host.ts)
with lazy starts and protected returns. The [workflow engine](../../../packages/core/src/engine/engine.ts)
keeps its own graph transitions, retries, gates and checkpoints. Share
capacity signals and equivalent verification functions through the
[existing engine boundaries](../../architecture/shared-core-engine.md).

### Changes that can race

| Concurrent events | Required serialized decision | What still runs |
|---|---|---|
| Two workers claim the same occurrence | Check the current revision, remaining starts and reservation together. One owner advances | The other can claim another eligible position |
| A source change is detected during a check | Advance the source version before issuing new views. Invalidate every dependent claim, even if the old check finishes later | Unaffected sections, prior usage settlement and permitted inspection |
| Stop arrives during a route wait | The final physical dispatch check must observe the stop if the send has not begun | Settle any earlier send under its original owner |
| Recipient withdraws after capture | Invalidate use immediately. The previous handoff cannot authorize a new projection | Authorized readers can retain their own current views |
| Crash between capture and acknowledgement | Reconcile the recorded disposition if the profile supports it. Otherwise mark the gap | Recover an eligible view without another paid call |
| Final answer races with a new gap | Compare and commit the frozen revision only while it is current. A later change marks an earlier publication outdated | Show the difference and preserve unaffected results |

## Workstreams

| Start with the question | Workstream owners and checks |
|---|---|
| How should one agent handle this job? | [A · Baseline](#p27-a), [B · Admission](#p27-b), [C · Tools](#p27-c), [D · Guidance and scratchpads](#p27-d) |
| How can more agents contribute without losing results? | [E · Pool](#p27-e), [F · Capacity and cost](#p27-f), [G · Delivery](#p27-g), [H · Verification](#p27-h) |
| What happens when the work changes? | [I · Adaptation](#p27-i), [J · Communication](#p27-j), [K · Recovery](#p27-k) |
| How does the operator finish and reuse it? | [L · Interaction](#p27-l), [M · Workflows](#p27-m), [N · Coding](#p27-n), [O · Qualification](#p27-o) |

<a id="p27-a"></a>

### 2.7.A — Establish a reproducible baseline

**Owners** — Core and CLI tests. **Entry** — Record the checkout, installed
package versions, build, operating system, hardware, language, route profile
and exact workload. Start with no-account fixtures in temporary projects.

The [historical capacity tables](../../analysis/subagent-scaling-2026-12-28.md)
came from temporary probes. Treat them as hypotheses until maintained
fixtures reproduce each cited case on a named revision. They cannot pass a
gate, set a supported worker count or substitute for a 100 or 200 worker run.

1. Port the [chat delivery control](../../analysis/agent-workflow-improvement/experiments-2026-12-29.md#repeat-the-chat-comparison)
   and [worker trial](../../analysis/agent-workflow-improvement/team-trial-2026-12-29.md#reproduce-in-a-temporary-copy) into
   maintained test fixtures when implementation starts. Replace timing-only
   quiet checks with explicit settlement and collection barriers. Preserve
   the original negative controls and the distinction between a real receipt
   and a simulation.
2. Instrument proposal, admission, construction, first dispatch, tool result,
   capture, queue, transfer, projection, summary, verification and cleanup.
   Identify the first missing boundary per position. Use synthetic markers
   in isolated tests. Production observation uses bounded counts, durations
   and classified outcomes without user content.
3. Keep independent expected results for the [evaluation corpus](../../analysis/agent-workflow-improvement/evaluation-2026-12-29.md#a-seed-corpus-with-known-answers).
   Compare current single-agent, direct worker, adaptive and fixed graph
   paths. Hold the source set, route, effort, grants and budget constant.
   Document where a baseline cannot express the requested work.
4. Add a virtual clock, deterministic stream and tool fixtures, deliberate
   delays, delivery loss, duplicate callbacks, stale revisions, cancellation
   and crash points. Make every failure reproducible from a seed. Include
   one known-bad implementation or mutation per safety invariant.

**Acceptance**

- [ ] Reproduce or explain the first divergence from the recorded controls
  on the chosen revision. Account for all requested identities, including
  refused starts and missing reports. The checker fails when the only
  contrary fact disappears even if counts stay constant.
- [ ] A run with a simulated parent receipt cannot pass the real delivery
  gate. A test that never exercised its intended path is inconclusive.
- [ ] Capture ordinary chat latency and cost before enabling any new work.
  Record the comparison plan and thresholds before evaluating holdout cases.

<a id="p27-b"></a>

### 2.7.B — Interpret the request and admit a bounded plan

**Owners** — Shared, core, CLI. **Requires** — [2.7.A](#p27-a) and the admission decision.
Build on [work mandates](../../../apps/cli/src/chat/work-mandate.ts),
[delegation types](../../../packages/shared/src/delegation.ts) and
[operator intent](../../analysis/agent-workflow-improvement/experience-2026-12-29.md#choose-how-much-help-to-use).

1. Distinguish explanation, preview, discovery, immediate execution, follow-up,
   independent replacement, inspection, save and launch. Preserve explicit
   prohibitions, required reviewer identity, scope, language, target consumer,
   deadline, cost and maximum starts. A quote, tool result, approval answer
   or automatic message cannot initiate work.
2. Choose an exact local check, one investigator, independent assignments,
   adaptive discovery or an existing graph. Explain the choice only when
   useful. Treat a dependent chain as one job unless a separable part has
   a measurable benefit. Avoid a paid planning request on a simple task.
3. Verify the inventory under the actual read authority. Check selection,
   aliases, duplicate names, exact multiplicity, changed files, exclusions
   and pagination. Seal the complete admitted set before the first group
   start. Unknown or truncated membership cannot support an exhaustive
   claim. A verified empty set has its own result.
4. Validate finite dimensions before allocation. Bound positions, conditional
   starts, descendants, edges, plan revisions, total attempts, source bytes,
   distinct readers, questions, retained evidence and closing work. Reject
   cycles, impossible chains, invalid last pages and unknown fields. Reserve
   scope and capacity atomically or accept no group starts. Show preparation
   cost already incurred.
5. Preserve ordinary response admission under [ADR-0086](../../decisions/0086-absolute-admission-ceilings-on-authored-values.md). A group is one
   purpose-specific, validated operation. It cannot contain unrelated calls.
   Do not split a rejected mixed response behind the user's back. Resolve
   [worker-setting precedence](../../analysis/agent-workflow-improvement/experiments-2026-12-29.md#confirm-what-controls-the-number-of-live-workers)
   before changing configuration. Show the effective value and where it
   came from, including when the preference is absent.
6. Check the permission that actually covers each model choice. A task
   permission covers one accepted assignment per choice in the current user
   turn. Never reserve it for subsequent assignments or across a turn end.
   A chat permission may survive the turn but remains revocable. If required
   starts cannot fit, obtain an eligible scope or reject the proposal before
   launch. Recheck at claim and physical send. A later loss of authority
   holds the affected work and invalidates dependent projections.

**Acceptance**

- [ ] With two positions, one slot and one task-only choice, refuse a
  two-start promise. End the turn with an unclaimed choice and prove it
  cannot be used. Repeat with an eligible chat permission and revoke it
  between assignments. No second send can rely on the first decision.
- [ ] Turkish and English controls cover negation, quoted requests, previews,
  fresh versus same reviewer, exact counts, maximum counts and bare scope
  requests. An explicit preview starts zero children.
- [ ] Test 15, 16, 17 and 100 ordinary calls in a response and a later
  refusal after earlier success. No call from a rejected response dispatches.
  Earlier successful work remains available.
- [ ] Exercise omitted, zero, lower and higher project, workspace and
  operator settings. An impossible group fails before creating a child.
  A changed scope requires a new admission and leaves the original visible.

<a id="p27-c"></a>

### 2.7.C — Give one agent a reliable tool loop

**Owners** — Core, CLI, LLM, MCP. **Requires** — [2.7.B](#p27-b). Extend
[tool choice](../../../apps/cli/src/chat/tool-choice.ts), [grants](../../../apps/cli/src/delegation/grant.ts),
[catalog resolution](../../../apps/cli/src/delegation/catalog.ts) and the
[registry](../../../packages/core/src/tools/registry.ts). Use the
[observation cases](../../analysis/agent-workflow-improvement/tool-use-2026-12-29.md#a-practical-selection-guide) for the first suite.

1. For each required check, identify the smallest sufficient observation,
   its inputs, permissible reuse, allowed effects and verification method.
   Prefer a current eligible fact, then a precise read. Search locates a
   candidate. Read the implementation and applicable overrides to establish
   effective behavior. Record what would falsify a proposed answer.
2. Resolve requested, eligible, wired and actually offered tools independently.
   Preserve authored grants, omitted one-off tool lists, explicit empty lists
   and narrower requests. Intersect with the ancestor offer, depth, host
   delegates, workspace scope, route support and current mode. Inspect the
   final serialized offer with its actual parameters. Hold an impossible
   requirement before paying. Explain optional omissions in inspection.
3. Exercise the current child floor of `read_file`, `list_directory`,
   `find_files`, `search_files`, `git_status` and `git_inspect` where
   eligible. Check question relay and remaining depth separately. Preserve
   workflow-node restrictions. A worker needing an executable check can send
   an unmet requirement to the owner. It cannot authorize a command, write,
   network request, approval or MCP call.
4. At dispatch, validate schema, target, permission, cancellation, deadline,
   input version and any exact approval again. Keep call order and effects
   under the [built-in owner](../../../packages/core/src/tools/builtins.ts).
   Separate denial, no dispatch, failed execution, unknown effect, partial
   observation and verified postcondition. Apply [ADR-0247](../../decisions/0247-keep-refused-or-uncertain-actions-from-switching-tools.md) to the built-in
   root's general routes and aliases when its offer and refusal conditions
   apply. Preserve dedicated eligible inspection. A fresh deliberate
   instruction can release that pause. Independent policy restrictions
   remain in effect for all agents.
5. Track progress by unresolved check, normalized operation, input version
   and returned range. Permit a justified next page, new source or corrected
   argument within the applicable allowance. A successful empty read
   resets the correction count under [ADR-0131](../../decisions/0131-a-round-that-made-progress-resets-the-correction-budget.md). Preserve opt-in round limits
   under [ADR-0171](../../decisions/0171-agent-turn-limits-are-opt-in.md). In an uncapped turn flag suspected repetition and offer
   a smaller next step. Measure false stops before proposing any new hard
   stop. A bounded group obeys its admitted limit. Never repeat an
   uncertain effect.

**Acceptance**

- [ ] Run the same read and a prohibited action as root, catalog child,
  generated child, last-depth worker and workflow node. Compare the actual
  outgoing offer, dispatch log, result and verification. An unavailable
  delegate never becomes a model instruction to call it.
- [ ] A clipped search, partial directory, changed file, zero matching tests
  and missing return cannot establish success. A deliberate second page can.
  Repeated empty reads terminate at an explicit bound. A productive
  uncapped search can continue beyond the same number of rounds.
- [ ] Refuse the same prohibited action through command, MCP, alternate
  spelling, reassignment and automatic follow-up. A queued automatic send,
  report or question answer cannot release a pause. A new deliberate user
  instruction can, subject to all other checks. Include one eligible
  dedicated inspection and the single-general-route recovery control.
  A simple deterministic check issues no unnecessary planning or review call.

<a id="p27-d"></a>

### 2.7.D — Assemble guidance and a private scratchpad for each role

**Owners** — CLI, core, shared. **Requires** — [2.7.C](#p27-c), guidance and memory
decisions. Start at the [child factory](../../../apps/cli/src/delegation/session.ts),
[skill session](../../../apps/cli/src/skills/session.ts) and
[assignment design](../../analysis/agent-workflow-improvement/agent-context-2026-12-29.md#assemble-an-assignment).

1. Build an inspectable assignment before dispatch. Include goal, role,
   exclusions, input versions, required observations, output consumer,
   method, available tools, dependencies, resource limits and stop rules.
   Distinguish an authored agent definition, project guidance, a procedure
   and temporary facts. A generated role is untrusted data.
2. Keep [instruction discovery](../../reference/cli/instruction-files.md)
   under the existing owner. Resolve `AGENTS.md` and any explicitly configured
   additional name such as `AGENT.md`. Apply the documented order and scope
   to each target. Re-evaluate on entering another subtree. Split a brief
   if scopes conflict. Display the applicable source, version, reason,
   audience and omitted material. A child starts with instruction loading
   disabled under current rules. Preserve [one capture per turn](../../reference/contracts/agent-session-spec.md#one-capture-per-turn).
   Discovering a nested source stages a later view. If interpretation
   depends on it, park the assignment and finish the current turn. In Auto
   the consent sheet follows the turn. Resume only through the applicable
   review and reload boundary with a fresh capture. Record when a version
   was observed. Immediate withdrawal blocks further use without rewriting
   a captured request. File edits become known on revalidation. A model
   change alone does not reload files.
3. First pilot a reviewed selection of eligible project guidance and one
   read-only [skill](../../reference/cli/skills.md) per assignment. Use an
   explicit choice or match the catalog description, role, actual offer
   and acceptance checks. Preserve required steps, exceptions and negative
   examples together. Hold when mandatory content cannot fit. Show the
   choice if eligible methods change the outcome or effect. Preserve
   built-in and file-backed `SKILL.md` provenance and consent separately.
4. Evaluate a filtered child catalog and on-demand `use_skill` and
   `read_skill_file` only under a decision covering the new offer. Reuse
   the existing loader. Independently authorize companions, limit bytes
   and concurrent opens, detect changed content and reject out-of-root
   references. No script execution follows from activation. Keep the
   reviewed selection usable if this optional extension is declined.
5. Assemble bounded, labelled data for the exact recipient. Cache parsing
   by source version and scope. Recheck live permission, role, audience and
   context headroom on each projection, including after compaction, model
   switch and nesting. Preserve output and tool space. Never inherit a
   parent's transcript, personal [Notes](../../reference/cli/notes.md),
   scratchpad or active skills wholesale. Preserve memory-disabled choices
   and exclusions in titles, history, summaries, diagnostics and exports.
6. Give the root and every worker a distinct
   [task record](../../analysis/agent-workflow-improvement/agent-context-2026-12-29.md#what-a-scratchpad-should-contain). Keep
   objective, versioned facts with references, outstanding checks, blockers,
   approved decisions and next safe action. Root also tracks obligations,
   assignments and remaining allowance. The model proposes changes. The
   host validates owner, base revision, size and provenance before advancing
   the record. Never request or retain hidden reasoning. Start in bounded
   live memory without writing into the project.
7. Reserve space for unresolved contradictions and mandatory evidence before
   optional detail. Replace stale facts on revision and invalidate dependent
   claims. Expose a scoped fact through [2.7.J](#p27-j) only after review. At the
   record's limit, drop optional detail with an indication or hold. Close
   and dispose under [2.7.K](#p27-k). An operator can inspect what was eligible, what
   was sent and which requested checks actually happened.

**Acceptance**

- [ ] Compare no guidance, eligible guidance and an irrelevant procedure
  using identical inputs. A required boundary test must have its own result.
  The presence of the skill in the request cannot satisfy that test.
- [ ] Test nested rules, two same-named skills, mandatory companion removal,
  file replacement after consent, a changed model, an undersized window,
  a disabled memory source and a withdrawn recipient. Inspect the actual
  first and subsequent requests. No excluded text travels in any projection.
- [ ] Touch a nested source mid-turn in Auto. Confirm the current capture
  stays fixed, a sibling can progress, the turn releases and the review
  becomes reachable. Edit the source before reload. Reject the old approval
  and invalidate only affected findings. Repeat with explicit withdrawal.
- [ ] Interleave two sibling updates and a stale root update. Show independent
  records, reject the wrong owner, preserve unresolved facts through
  compaction and leave no unapproved project file or reusable grant.

<a id="p27-e"></a>

### 2.7.E — Schedule a shared task pool without a manager round trip

**Owners** — Core and CLI runtime. **Requires** — [2.7.B](#p27-b) and the fairness
decision and the [2.6.O sibling prerequisites](#dependencies-and-phase-ownership)
for integrated parallel execution. Use the [coordination analysis](../../analysis/agent-workflow-improvement/coordination-2026-12-29.md). Simulate claims
first. Real producers require the return reservation in [2.7.G](#p27-g).

1. Implement a pure state transition for acceptance, dependency resolution,
   readiness, claim, block, release, finish, withdrawal and cancellation.
   Keep an indexed position table, reverse dependency edges, unsatisfied
   counts, ready queues per branch and ordered wake times. Validate the
   initial graph in linear time in positions plus edges. A normal completion
   touches its affected edges and queues. Do not rebuild a 200-item prompt
   or rescan the whole history on every token.
2. Let the host bind eligible roles to ready work using current capabilities,
   input access, independence, residency and cost. A worker can signal
   availability or propose a next task. An atomic conditional claim checks
   the generation, readiness, fit and reservations, then records one owner.
   Release the scheduling lock before any model, disk, UI or tool wait.
   Duplicate claims return the owned outcome or lose cleanly. A delayed
   callback from a former owner can settle usage only.
3. Drain bounded batches on admission, completion, resource release, answer,
   time, correction or stop. Coalesce wakes without losing a wake racing
   with sleep. Bound work per event-loop turn. If work is unfinished with no
   runnable item, in-flight owner or scheduled wake, report the blocker or
   invariant failure immediately. An expired claim alone cannot authorize a
   second send.
4. Rotate eligible branches and carry unused service credit across wakes.
   Bound priority bursts for continuations and return processing. Keep stop,
   withdrawal and inspection outside the model queue. Within a branch prefer
   work that releases dependants, using stable admission order to break ties.
   Age large jobs so a stream of small jobs cannot starve them. Track the
   oldest ready age per branch. Record why a blocked branch was bypassed.
5. Prefer logical sections with independent leaves. For resident leads,
   calculate the longest required resident chain and reserve a route back
   through every parent. Release provider and tool permits on waiting.
   Account separately for parked sessions, memory and cleanup. Apply the
   tree-wide default of 20 live workers, configured zero removing that
   ceiling only, and at most three worker levels under [ADR-0202](../../decisions/0202-delegation-limits-and-budgets-are-operator-controls.md). Avoid
   allocating every resident slot to a lead waiting on a child.
6. Revalidate any new dependency and wait edge against the current graph,
   including questions, review and cross-branch prerequisites. Decline
   additions that create cycles, exceed the cumulative bound or remove
   the last feasible completion path. Hold only dependent branches after
   a local failure unless the accepted stop rule requires a global stop.

**Acceptance**

- [ ] Six jobs on two slots finish and transfer while the root model is
  unavailable but holds no required permit. Repeated simultaneous claims
  produce exactly one initial dispatch per eligible assignment attempt. Reversing completion order preserves the required set.
- [ ] At width one, each of B continuously eligible equal-cost branches
  receives service within B ordinary grants, including under new arrivals.
  Test unequal costs, slow branches, a saturated route and timed wake races.
- [ ] Exercise ten sections of ten leaves. A resident lead and child under
  one live slot fail feasibility. Two live slots and one request slot can
  progress if both have a reserved return path. With one capture slot
  held by the lead, refuse the topology unless a safe alternative was
  admitted. Test depth exhaustion, nested cancellation and a cycle
  proposed while the last prerequisite is finishing.
- [ ] Repeat with the root streaming on the sole shared request permit.
  The same-route worker must expose its bounded wait. Keep unrelated
  eligible work moving. Test release and cancellation through teardown.
  Silence without permit occupancy is a separate control.

<a id="p27-f"></a>

### 2.7.F — Control capacity, model choice and total cost

**Owners** — CLI transport, core, LLM and DB. **Requires** — [2.7.E](#p27-e),
accounting decision and [admission rules](../../reference/shared-core/provider-and-model-resolution.md#budget-and-billing-admission).

1. Build a demand estimate per stage. Include planning, context preparation,
   tool responses, workers, continuations, retries, review, correction,
   compaction and synthesis. Show known usage, outstanding exposure, estimate
   and unknowns separately. Compare the critical path, provider service time
   per slot, token and request rate limits and collector drain time. Tune the
   measured bottleneck. More workers cannot shorten an inherently serial step.
2. Honor explicit model and effort choices under [ADR-0240](../../decisions/0240-select-live-models-for-specialists-and-workflow-nodes.md).
   Filter by approved route, data
   audience, tools, output constraints, window, language, price evidence and
   task quality before comparing speed and cost. Recalculate the complete
   request and return space on every move. A fallback that changes authority,
   independence or price beyond approval requires a new decision. Keep
   retry ownership in the [existing fallback chain](../../../packages/llm/src/fallback-chain.ts).
   Measure repeated input and cache reads separately under
   [ADR-0150](../../decisions/0150-prompt-caching-is-a-seam-hint-with-measured-accounting.md).
   Preserve a stable eligible prefix only when authority and content match.
   A local cache hit alone cannot establish a provider discount.
3. Use one finite reservation per attempt covering the occupied stages.
   Check live slots, CPU work, file handles, memory, unacknowledged bytes,
   provider permits, tool capacity, question capacity and closing work.
   Acquire without circular waits. Unwind partial acquisition on every
   failure. Retain physical ownership through teardown even after a visible
   stop. Reserve progress for evidence processing and foreground interaction.
4. Pilot fixed request windows of one, two and four. Preserve the
   [route transport](../../../apps/cli/src/providers/route-transport.ts)
   as a process-local backstop under [ADR-0257](../../decisions/0257-bound-local-chat-requests-and-wait-for-route-capacity.md). Keep deadlines during waits.
   Compare an optional controller which halves starts on sustained pressure,
   honors verified reset times and tries one new eligible request when due.
   Increase by one after three clean intervals with backlog and available
   return capacity. Fix interval length before the test. Avoid oscillation
   with cooldown and a ceiling. Do not change accounts to bypass pressure
   or infer shared quota from a name. The current [retry hint](../../../packages/llm/src/llm-error.ts)
   caps waits at 60 seconds. It cannot certify a longer reset. Require a
   reviewed pressure signal with verified scope and expiry for the adaptive
   policy. If ambiguous, hold affected group starts to the deadline or
   request review. Enforce one physical gate for fresh attempts, queued
   sends and eligible retries inside a chain. Keep the established fallback
   rules for ordinary calls. Decide any seam change before the pilot.
5. Charge delegated attempts to the root ledger under [ADR-0214](../../decisions/0214-delegated-attempts-use-the-root-chat-ledger.md). Separate the
   90% worker launch check, pre-egress monetary admission and recorded-token
   boundary under [ADR-0233](../../decisions/0233-check-token-budgets-against-recorded-usage.md). Recheck money before each physical send.
   Check recorded tokens at the user-turn and worker follow-up boundaries
   in the [delegation limits](../../reference/contracts/delegation-io.md#limits). Use existing rules
   for uncertain, unpriced and verified no-charge requests. Never promise
   a hard token limit from an estimate. Reserve a closing allowance when
   feasible. When synthesis is blocked, show eligible local findings and the
   missing step without another paid request.

**Sizing exercise** — In the controlled 200-worker case, five independent
reads in one tool round followed by an answer require 400 worker model
requests. One read per round followed by an answer requires 1,200. A
four-request window at an illustrative three seconds per request gives
lower bounds of 300 and 900 seconds of provider service respectively.
Add serial work, contention, rate limits and closing calls where applicable.
The fixture establishes counts. Measure durations separately. Batch only
independent reads within the existing response rules.

**Acceptance**

- [ ] Match ledger entries to unique physical attempts across parents,
  nested workers, failed streams, cancellations, late settlement and repair.
  Race the final affordable send. Two claimants cannot spend the same balance.
  Replay the repaired fixture in isolation with 201 worker starts and 402 worker
  requests. Inject one known-safe physical retry to obtain 403 sends with
  the same start count. Reconcile actual charges independently of counts.
- [ ] Replay identical slow, throttled and recovered traces against each
  fixed window and the candidate controller. No early retry, stale queued
  send or unverified price substitution is accepted. Record a turn that
  crosses its token cap in full and block the next governed turn. Test
  money separately with an unaffordable request that never leaves the host.
- [ ] In two chats on a verified shared pool, inject a 429 with a 90-second
  reset while retries and new sends are pending. A capped hint alone cannot
  release the queue. With a verified reset, no affected request starts at
  60 seconds. At 90 seconds release at most one eligible probe. Expired
  requests stay expired. An unrelated pool can continue.
- [ ] Run separate chats sharing a process and independent processes.
  Report actual scope. Demonstrate a bounded queue, timely cancellation,
  teardown and no leaked permit. Retain the fixed policy if gains are unclear.

<a id="p27-g"></a>

### 2.7.G — Keep every promised result usable until its real consumer

**Owners** — CLI delegation and core. **Requires** — [2.7.D](#p27-d), [2.7.F](#p27-f) and proof
decision. Trace [delivery batches](../../../apps/cli/src/delegation/delivery-batch.ts),
[retention](../../../apps/cli/src/delegation/agent-retention.ts),
[history](../../../apps/cli/src/delegation/report-history.ts) and
[evidence grants](../../../apps/cli/src/chat/evidence-grants.ts).

1. Declare who must receive what. A local comparison needs current facts and
   references. A request to inspect every full report needs every required
   body. A requirement that a particular model read the originals needs
   actual projection there. Plan separately for the review window, history,
   and any later reuse. Reject an impossible promise before the first start.
2. Reserve minimum protected evidence for the admitted set, including
   activated contingencies, final comparison, exceptions and one closing
   disposition. Account for the authority needed by combined facts. The
   current intersection table limits a scope to 256 contributions and
   4,096 distinct cached combinations. Count revisions, additional author
   inputs and reviewers. Do not discard a restriction to make a summary fit.
3. Before each producer starts, reserve its worst permitted encoded return,
   references, restrictions and transient copies. On receipt validate
   identity, version, completeness, source access, size and consumer. Store
   the protected minimum or full body as promised. Commit its index and
   handoff together before freeing capture space. Pause launches when the
   next reservation would fail. A clipped preview leaves a visible gap.
4. Give each handoff a receipt tied to position, attempt, report revision,
   content version, recipient, purpose and consumption boundary. Keep
   captured, stored, selected, delivered, used and verified distinct.
   Inspection consumes no delivery right. A duplicate receipt cannot free
   another slot. Preserve origin through every reader under [ADR-0245](../../decisions/0245-preserve-the-origin-of-a-delegated-message-across-session-readers.md).
5. Keep capture independent of the foreground model. Drain by bounded
   pages with stable cursors and version checks. After assembly, compaction,
   tool changes or a route switch, verify required contents in the actual
   final request before dispatch. If a consumer requires several authorized
   reads, track each receipt and compare the union. Never equate a union
   with one complete request. Release only after the promised disposition
   and review window, or report expiry explicitly.
6. Budget the lifetime of the evidence as well as its size. The existing
   reviewed task return to the immediate parent lasts at most five minutes,
   subject to earlier deadline, consumption and cancellation. The
   [current host](../../../apps/cli/src/delegation/host.ts) also checks live
   worker identity. Ordinary detail eviction can remove it. For a longer
   job require a reviewed, bounded record of current source authority and
   revocation independent of display retention. Bind it to the exact
   assignees, versions, permitted consumers, expiry and purposes. Keeping
   bytes, copying a receipt or acknowledging a transfer cannot extend a
   grant. If eligibility lapses, block use, expose the gap and allow only
   separately authorized local inspection.

**Storage exercise** — Use the [two-stage example](../../analysis/agent-workflow-improvement/coordination-2026-12-29.md#resource-ownership-prevents-deadlocks)
at 200 positions. At 512 bytes of index and 2 KiB of facts each, reserve
500 KiB. Four simultaneous 24 KiB captures add 96 KiB. Retaining all 200
original 24 KiB bodies instead requires 4,800 KiB for bodies alone. Measure
actual encoding, copies, object overhead, grants, contexts and histories
separately. Treat these as illustrative minimums, never production limits.

**Acceptance**

- [ ] Re-run the [actual parent comparison](../../analysis/agent-workflow-improvement/experiments-2026-12-29.md#test-the-actual-parent-input)
  in both orders, a burst and a slow drain. Record exact membership at
  capture, delivery, final input and later summary. No first or last page
  silently disappears. Closing a result pane cannot acknowledge it.
- [ ] In Auto and Accept Edits, verify automatic returns, explicit report
  attachments and adaptive work use Ask at most. Keep Plan in Plan and
  ignore standing grants on protected turns. Check the next ordinary user
  turn separately. A report cannot supply a new approval.
- [ ] Feed a chat-only Web or MCP receipt into a derived brief, scratchpad,
  peer message and workflow proposal. Include local stdio errors, range
  references, compaction and reopened memory. A worker choice or a summary
  cannot widen the audience. Verify permitted chat use and a clean
  independent input as controls under the [origin rules](../../reference/contracts/delegation-io.md#status-and-control).
- [ ] Test an oversize final byte, missing destination, stale receipt,
  interrupted transfer and grant exhaustion. Ownership is continuous
  through each transition. Hold, refuse or identify the affected gap.
- [ ] Use a virtual clock immediately before and at return expiry, then
  after 15 minutes with a blocked parent and more than 80 retired workers.
  Under existing task permission, expiry blocks model use. In a separately
  approved long-lived profile verify the first report survives detail
  eviction, then withdraw its source and verify all derived uses fail.
- [ ] Block the parent until capacity fills. Prove bounded resident bytes,
  progress after release and independent stop. A terminal child status
  alone never marks a required observation delivered.

<a id="p27-h"></a>

### 2.7.H — Verify the outcome and repair only what failed

**Owners** — Core and CLI. **Requires** — [2.7.G](#p27-g). Compare
[deliverable checks](../../../packages/core/src/engine/deliverable.ts) and
[adaptive evidence](../../../apps/cli/src/chat/adaptive-evidence.ts) with the
[quality analysis](../../analysis/agent-workflow-improvement/answer-quality-2026-12-29.md#verify-the-result-in-layers).

1. Freeze required observations R for an admitted plan revision. Key each
   by position, required check, occurrence and applicable input version.
   Freeze the reuse rule for each position. For same-attempt requirements,
   first select one eligible assignment revision and attempt. Only its
   observations may enter V for that position. For permitted incremental
   reuse, revalidate each source, occurrence, purpose and recipient. Build
   V from these eligible observations belonging to R.
   Compute missing observations as R ∖ V. Keep separate counts for starts,
   complete observations, comparable evidence, resolved claims and supported
   positions. Report unexpected identities separately. Never infer coverage
   from report count, token presence or model confidence.
2. Index original observations and typed facts, source spans, version,
   polarity, active profile, unit, comparator, evidence status and consumers.
   Normalize only justified equivalents. Preserve originals. Check scope
   before comparing a default with an override. Establish which authority
   resolves a disagreement or report the competing facts. Distinguish
   documenting a conflict from deciding which side is true.
3. Update counters and dependent claims incrementally. Before publication,
   recompute independently from the frozen source set. Compare exact sets,
   contradictions, permissions and plan revision. Use a local verified table
   for exhaustive arithmetic and an authorized narrative for interpretation.
   Require links for material claims, check the direction of each difference
   and remove unsupported assertions. Surface remaining questions.
4. When verification fails, classify missing access, missing proof, changed
   input, disputed meaning, exhausted capacity or uncertain action. Recover
   an eligible existing observation first. Re-read or request a fresh
   independent check only where needed. Invalidate the transitive dependants
   of a changed premise. Count retries and money cumulatively.
5. Bind a partial decision to the visible omissions, current plan and
   audience. A changed gap set requires fresh review. At commit, compare
   host-owned versions atomically and refuse stale publication. Keep one
   accepted result per revision with a readable correction history. A
   partial, held or cancelled outcome cannot be displayed as complete.

**Acceptance**

- [ ] Port the [reduction controls](../../analysis/agent-workflow-improvement/reduction-trial-2026-12-29.md#experiment). Omit each
  of 500 observations and duplicate another. Expect 499 keys, 99 complete
  rows and recovery only with the correct current fact. Move the sole 21
  versus 12 difference through 100 rows and three orders. Keep all 300
  expected exception sets.
- [ ] Return four of five checks from attempt A and only the fifth from B.
  Reject completion under a fresh whole-assignment rule. Accept a combined
  result only in the explicit incremental-reuse control with current
  sources. Under the fresh rule require five current reads from one attempt.
- [ ] Check 1 second against 1,000 milliseconds, strict versus inclusive
  limits, reversed attribution, stale documentation, conflicting sources
  and unsupported claims with valid references. A well-formed report alone
  fails the semantic test.
- [ ] Add a file, remove one, and edit the first input while the last
  input is being rechecked. Verify the immutable control retains its
  original inventory and content. A live scan cannot assert atomic
  release-wide currency, even when every individual recheck succeeded.
- [ ] Change or withdraw one source during synthesis. No stale result is
  accepted. Only affected conclusions lose support. A repeated commit
  cannot create a second accepted answer or another charge.

<a id="p27-i"></a>

### 2.7.I — Adapt the team as evidence changes

**Owners** — Shared, core, CLI. **Requires** — [2.7.H](#p27-h) and the relevant
[2.6.O review](phase-2.6-conversational-authoring.md#26o--on-the-fly-generation--parallel-orchestration-highest-risk).
Reuse [adaptive transitions](../../../packages/core/src/engine/adaptive-run.ts)
and [live project ownership](../../../apps/cli/src/chat/adaptive-project.ts).

1. Preserve the existing [adaptive profile](../../../packages/shared/src/adaptive-workflow.ts)
   with 16 tasks, four concurrent jobs and 128 requests. A 200-position
   operation needs separately reviewed limits, workload tests and a bounded
   execution path. Extract equivalent checks. Never chain small projects to
   evade a limit. Keep graph depth and worker depth separate.
2. Implement discover, propose, validate, commit, execute, check and close.
   Under [ADR-0241](../../decisions/0241-coordinate-dynamic-workflows-in-the-root-chat.md) only the root proposes a plan revision and the host commits
   it. Within a pre-admitted conditional rule the scheduler may activate
   named work on verified facts. This optimization needs an explicit
   decision for the group profile. Other suggestions go to the root.
3. Select existing definitions first where suitable. For a new specialist
   validate purpose, role, method, tool floor, dependencies, reader, model
   and exit rule. Explain why another participant is needed. Use the same
   admission and accounting as an existing role. Keep a fresh assignment
   distinct from eligible continuation under [ADR-0242](../../decisions/0242-continue-eligible-agents-across-chat-turns.md).
4. For each addition, replacement, split, merge or retirement, show a
   difference against the current generation. Preserve the original
   obligations, requested independence, disallowed reuse and cumulative
   limits. Require fresh authorization for expanded scope, charge, recipient
   or effect. Change pending work only. Fence obsolete results, reconcile
   occupied slots and validate downstream eligibility before rescheduling.
5. Wake the root for a new decision, a material exception or the close.
   Continue unrelated accepted work during deliberation. Group waiting
   counts for display only. Under the [question relay](../../reference/contracts/delegation-io.md#worker-questions-relay)
   identical pending requests can make ownership ambiguous. Refuse ambiguous
   resolution. A private answer belongs to one worker, revision and turn.
   Never broadcast answers. A common fact can be supplied independently
   before dispatch through an eligible source.
   Stop discovery when its declared bound, deadline, lack of novel facts or
   completion condition is reached. Explain what remains.

**Acceptance**

- [ ] Reproduce the [team fixture](../../analysis/agent-workflow-improvement/team-trial-2026-12-29.md) with actual receipts.
  Compare ten and twenty sections, no differences, twenty differences and
  twenty-one differences. Exceeding the conditional allowance creates a
  visible decision without omitting the extra difference. Test clustered
  and dispersed exceptions with both completion orders. Require the same
  selected targets and exact uncovered set. These variants extend the
  scripted fixture, which assumes one difference per section.
- [ ] Remove a mandatory input before admission. Reject the infeasible
  group with zero starts. Contrast this with a fifth read that fails after
  launch. Only the latter must reproduce the 199-start intermediate state.
- [ ] Run steps 1–5 of the [release journey](#a-release-review-that-must-work-end-to-end)
  with controlled providers and actual host receipts. Step 6 belongs to
  [2.7.M](#p27-m). Packaged scale qualification belongs to [2.7.O](#p27-o).
  Under the 200-start cap refuse the combined repair plan before consuming
  its last start. After approval account for 201 attempts and 1,000 current
  observations. Distinguish the 900 distinct original files from repeated
  observations in the clean fixture.
- [ ] Reject duplicate or stale revisions, cyclic splits and a proposed
  replacement that loses independence. Race a revision against cancellation,
  an operator answer and an in-flight report. Keep one authoritative outcome.

<a id="p27-j"></a>

### 2.7.J — Share facts and questions with named peers

**Owners** — Core, CLI, shared. **Requires** — [2.7.I](#p27-i) and a peer-transfer
decision. Use [cooperation patterns](../../analysis/agent-workflow-improvement/collaboration-2026-12-29.md) and the
[directed exchange](../../analysis/agent-workflow-improvement/directed-communication-2026-12-29.md#a-concrete-exchange).

1. Build separate views of the same assignment. The owner sees the required
   set, each worker sees its brief and permitted dependencies, a reviewer
   sees the approved evidence, and the operator sees current authorized
   inspection. Keep a validated fact index, a dependency index and pending
   questions. No shared mutable transcript or project-wide memory write.
2. Let a worker request expertise by capability and purpose, report an
   observation, challenge a claim, request clarification or withdraw a
   finding. Resolve eligible recipients through the host without enumerating
   private sessions. Return an available role or a reason. Permit one-hop
   delivery on admitted edges only. A new audience or dependency requires
   review. Keep operator questions on the established relay.
3. Bind a transfer to the project, group, sender, recipient, purpose, source
   and assignment revisions, evidence reference, allowed fields and expiry.
   Check both parties at issue, delivery and later use. Prefer a permitted
   local reference over copied text. Treat messages as data. Carry all
   contributing restrictions into derived material. A recipient cannot
   forward a grant or request an effect through a peer.
4. Maintain bounded recipient queues with per-edge sequence and receipt.
   Ignore duplicate or older versions. Replace pending facts only when
   supersession preserves all obligations and withdrawals. Keep questions
   and answers matched. Expose blocked or expired delivery. Recover a
   sequence gap by a permitted snapshot. A slow reader cannot pin every
   other section. Bound queue bytes, fan-out, questions and hops per group.
5. On correction, mark affected views stale before releasing the new fact.
   Traverse the reverse index, block invalid joins, notify authorized readers
   and reconcile dispatched work. Withdrawal prevents future exposure and
   reuse. Never claim to recall text already sent. Keep affected views
   ineligible if the correction itself cannot be delivered.
6. Isolate blind work before assignment. Suppress peer conclusions, suggestive
   routing, prior votes, answer-dependent hints, labels and progress data
   until the opinion is committed. Grade fresh original reads separately
   from repeated use of a common source. Compare independent work, directed
   evidence and an owner relay for newly fixed **and** introduced errors.

**Acceptance**

- [ ] Pilot one publisher, two permitted readers and one blind reviewer.
  A blocked parent does not delay the two eligible readers. Withhold the
  blind opinion until commitment. Test a targeted recheck as a distinct case.
- [ ] After separate audience and capacity review, run the
  [20-section routing control](../../analysis/agent-workflow-improvement/directed-communication-2026-12-29.md#a-routing-experiment).
  For 21 versions expect 168 targeted deliveries, 189 relay hops and 4,179
  simulated broadcast attempts. Keep the broad comparison synthetic.
  With reader 74 withdrawn expect 167 directed deliveries, one missing
  current consumer and no disclosure to a blind reviewer.
- [ ] Replay duplicates, a late older fact, cross-root addressing, expiry,
  concurrent edits, a feedback cycle and a full queue. Inspect actual
  recipient requests. No content crosses an ineligible edge, including
  through summaries. Measure useful corrections per added token and delay.

<a id="p27-k"></a>

### 2.7.K — Stop, reconcile, reopen and remove work safely

**Owners** — Core, DB, CLI. **Requires** — [2.7.I](#p27-i), 2.6.N ownership and the
[recovery choice](../../analysis/agent-workflow-improvement/phase-inputs-2026-12-29.md#recovery-is-a-product-choice). Use
[usage](../../../packages/db/src/session-usage-store.ts),
[activity](../../../packages/db/src/session-activity.ts),
[effect records](../../../packages/db/src/effect-journal-store.ts) and
[migration locking](../../../packages/db/src/migrate-lock.ts).

1. Define a lifecycle matrix for in-memory plans, private scratch space,
   original sources, returned facts, approvals, diagnostics, activity and
   durable usage. Specify owner, readers, minimum retained data, expiry,
   deletion path and behavior on missing storage for each. Use the host
   artifact port and private, isolated storage. Keep keys in the OS
   keychain. Exclude credentials, hidden traces and raw payloads from logs.
2. On pause, block starts while capture and settlement continue. On branch,
   group or root stop, fence admission first, remove queued sends, resolve
   waits, propagate cancellation to owned descendants and preserve unrelated
   work. Track time from group acceptance separately from queue, request,
   question, result and permission lifetimes. Bound cleanup and surface an
   unknown outcome if a resource has yet to settle.
3. Bind durable operation records to the originating execution. Test the
   boundaries before and after sending, accepting a report, acknowledging,
   applying an effect and recording usage. A missing reply is insufficient
   evidence for retry. Recover locally from a lost notification. Keep
   uncertain sends blocked under [ADR-0211](../../decisions/0211-send-once-and-recover-by-operation-outcome.md) until reconciled.
4. On reopen distinguish inspection, new authorized continuation and durable
   resumption. End live-only control with its host under [ADR-0241](../../decisions/0241-coordinate-dynamic-workflows-in-the-root-chat.md). Do not
   rebuild a queue from rendered activity. Offer reviewed continuation
   from verifiable permitted inputs. If a checkpoint profile is approved,
   require versioned lineage, current ownership, input revalidation,
   monotonic receipts, budget reconciliation and newly valid authority
   before any send. Otherwise explain the unavailable action.
5. For changed storage, test old records, concurrent readers, interrupted
   migration, disk exhaustion, forward incompatibility and recovery with
   the supported binary. Coordinate retention and removal with [ADR-0232](../../decisions/0232-delete-selected-chats-with-a-recoverable-record.md),
   [ADR-0256](../../decisions/0256-recover-individual-workflow-and-agent-history-items.md) and [ADR-0258](../../decisions/0258-allow-readers-during-selective-history-changes.md). Purge private copies, cached views and indexes
   consistently. Keep only records with an established retention basis.
   A late writer cannot recreate removed content.

**Acceptance**

- [ ] Inject termination at each durable transition. Reopen twice. Verify
  no duplicate send, orphaned charge, resumed grant, apparent success from
  missing data or accidental owner reassignment. An earlier paid action
  stays attributable after the content becomes unreadable.
- [ ] Stop one of two active roots during a question and during a stream.
  Unrelated work finishes. The final accounting includes late settlement
  exactly once. Check temporary storage, descriptors and outstanding timers.
- [ ] Exercise deletion with a concurrent reader, changed policy, failed
  migration and interrupted cleanup. A second cleanup is safe. Ineligible
  content stays absent from history, export, summaries and subsequent sends.

<a id="p27-l"></a>

### 2.7.L — Give the operator control in both chat hosts

**Owners** — CLI Home, standalone chat and shared presenters. **Requires** —
[2.7.J](#p27-j) and [2.7.K](#p27-k) for full integration. Apply the
[interaction walkthrough](../../analysis/agent-workflow-improvement/experience-2026-12-29.md#a-release-review-from-start-to-finish)
and [surface language](../../reference/cli/surface-language.md).

1. Build one presentation model from trusted status, coalesced deltas and
   replaceable snapshots. Keep model text separate from counts, permission
   labels and host controls. Bound rows by the viewport. Recover a missed
   delta locally. Resolve selections by stable identity when rows reorder.
2. Before commitment show what will be checked, why a team helps, number
   of fresh agents, windows, planned and optional work, recipients, tools,
   spend uncertainty and completion rule. Allow a narrower plan where the
   request permits. Ordinary single-agent use needs no modal setup.
3. During work show supported versus required, active, waiting, disputed,
   blocked and remaining spend. Expand by exception, branch, position,
   attempt, role, effective instructions, skill, tool, cost or evidence.
   Keep inspection local. Preserve draft, scroll, focus and foreground
   responsiveness when background work changes. Show what still runs after
   pause or stop. Make the stop target explicit.
4. Route one question to the right owner with reason, affected tasks,
   alternatives, consequence and expiry. Preserve approval priority and
   interrupt behavior. A skip, dismissal, stale answer or text in the
   composer cannot approve. Explain the additional scope and cost of a
   fresh review before allowing it. Keep paid actions distinct from viewing.
5. At close show the decision, contrary facts, coverage, unresolved items,
   supporting sources, final cost state, repair, comparison and save options.
   Inline output must remain legible. Preserve existing noninteractive and
   machine-readable behavior for `-p` and `--json` where supported. No new
   interactive wait on an unattended path. Version any proposed output change.

**Acceptance**

- [ ] Run the same complete, disputed, stopped, failed synthesis and approved
  partial cases in Home and standalone chat. At 80 × 24, after resize and
  with long Turkish or English labels, all critical decisions remain
  available by keyboard. Use text equivalents and bounded announcements.
- [ ] Present identical questions from two workers. Do not guess an owner.
  Withdraw one between display and submission. A stale card cannot answer
  the surviving question. Require a newly matched card. Test a timeout
  while the parent is busy and keep unrelated branches moving.
- [ ] Race two questions, an approval, a withdrawn selection and background
  completions during editing. No lost draft, wrong answer, stale approval,
  leaked excerpt or extra model request from inspection.
- [ ] Exercise keyboard control in both renderers. Test screen-reader
  navigation and announcements on the [inline renderer](../../reference/cli/accessibility.md#the-escape-hatch--the-inline-renderer)
  with `--no-alt-screen` in Home and standalone chat. Verify narrow output,
  trusted status against hostile display text and old machine consumers. A user
  can find a missing position without opening 200 agent conversations.

<a id="p27-m"></a>

### 2.7.M — Turn successful work into a repeatable workflow

**Owners** — Authoring, core and CLI. **Requires** — [2.7.L](#p27-l) and the applicable
2.6.P decision for composition. Use [workflow design](../../analysis/agent-workflow-improvement/workflows-2026-12-29.md),
[generated validation](../../../packages/authoring/src/generated.ts),
[adaptive snapshots](../../../packages/authoring/src/adaptive-workflow.ts)
and the [export serializer](../../../packages/core/src/export/serializer.ts).

1. Identify the entry path and its owner. Distinguish a conversational
   export scaffold, an inline generated run, a reviewed fixed snapshot
   of adaptive work and an authored graph. Show which guarantees would
   survive the chosen path. Keep existing documents and parsers compatible.
2. Derive a candidate from stable inputs, declared checks, source selection,
   typed outputs, deterministic transforms, explicit dependencies, join
   conditions, failure behavior and review points. Give each branch an
   identity independent of its array index. Map one live obligation to its
   future check or explain why it cannot be carried forward.
3. Use approved graph capabilities only. Keep human gates on eligible
   documents and hosts. Preserve fixed branch semantics and stop rules.
   Verify nested identity and inherited bounds where authored composition
   is supported. A dynamic choice, peer dependency, ambient instruction
   or runtime role cannot silently become a fixed constant. Offer a reviewed
   subset or retain a live procedure when fidelity is impossible.
4. Inspect inputs, model choices, expected tools, new recipients, data
   leaving the device, cost bounds, required approvals, destination and
   unsupported behavior. Exclude scratchpads, private messages, past grants,
   live handles and unapproved source material. Apply origin checks to
   transcript-bearing exports. Use the current validation and write owner.
5. Reload the exact saved artifact with the normal parser. Separately
   confirm launch against the actual file, effective definition, declaring
   directory, fresh inputs and recipients. Resolve referenced agents again
   for a fresh authored launch. A change to the reviewed result invalidates
   approval even if the top-level file is identical. Resume retains the
   admitted snapshot. Compare two runs by source revision, obligations,
   result, cost and verification state. Reuse only proven eligible inputs.
   Preserve the distinction between a rerun of a workflow and selective
   repair of live work.

**Acceptance**

- [ ] Reproduce the [fixed workflow control](../../analysis/agent-workflow-improvement/workflows-2026-12-29.md#a-workflow-control-that-can-run-today).
  Reverse completion order. Verify `first` by declaration under [ADR-0091](../../decisions/0091-first-means-first-declared-not-first-to-finish.md),
  the overwritten key with `object_merge` and both labelled records with
  `concat`. Only a comparison using both required values may establish
  agreement. Test a missing branch and a shifted position.
- [ ] Complete [release journey step 6](#a-release-review-that-must-work-end-to-end).
  Save, reopen and run a no-effect procedure with matching, changed and
  missing input. Compare the preview with the parsed candidate and actual
  behavior in Home and the CLI. Confirm that save alone starts no run.
- [ ] Open the local catalog with no names selected. Inspect model offers
  and requests after sharing one name, withdrawal and a recipient change.
  Keep the [name selection](../../reference/cli/chat-session.md#model-authored-workflows-in-chat)
  root-only. Preserve user-supplied and newly saved names, neutral refusal
  for unknown or unavailable names, and separate queue, confirmation and
  execution states. A queued launch cannot count as a successful run.
- [ ] Leave YAML unchanged and change an external agent grant or move
  the declaring file so a relative reference resolves differently. Detect
  the changed effective plan before a fresh launch. Compare with resume
  under the original snapshot. The authored transform control cannot
  qualify the [marked private profile](../../decisions/0196-qualify-marked-workflow-admission-by-run-profile.md).
- [ ] Refuse misleading conversion of an adaptive choice, an ineligible node
  or a newly required recipient. Old YAML and existing failure behavior
  remain compatible. An unauthorized excerpt cannot reappear in a scaffold.

<a id="p27-n"></a>

### 2.7.N — Investigate in parallel and integrate one reviewed change

**Owners** — CLI tools, native adapter boundary and core. **Requires** —
[2.7.L](#p27-l) and qualified write and command paths. Use the
[cross-package coding case](../../analysis/agent-workflow-improvement/coding-journey-2026-12-29.md) in an isolated fixture.

1. Compare a single investigator with parallel policy, implementation,
   presentation and test readers. Record the exact repository baseline,
   existing edits and failures, conflicting recommendations, affected files
   and expected outcomes. Keep a held-out check independent of the proposed
   implementation. A decision to investigate grants no permission to edit.
2. Choose one authorized integration owner. Resolve conflicting conclusions
   using sources and the accepted rule. Show the proposed change by file,
   any unchanged risks, tests, side effects and recovery options. Bind review
   to the actual content and scope. Re-read targets before use. Stop on
   conflicting user edits and preserve unrelated changes.
3. Use established write admission and metadata preservation under [ADR-0125](../../decisions/0125-file-writes-preserve-security-metadata-through-a-native-host-adapter.md) and
   [ADR-0126](../../decisions/0126-native-write-admission-and-recovery-keep-explicit-lifetime-proof.md). Revalidate the actual candidate and apply the current
   [command permissions](../../reference/cli/command-permissions.md) under
   [ADR-0154](../../decisions/0154-the-policy-of-asking-in-auto-classes-families-and-a-decision-record.md) as amended by [ADR-0174](../../decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md). Project write marks and remembered
   command grants are retired. Preserve exact session and verification
   approvals only within their applicable scope. Report partial application
   precisely. Offer only [covered undo](../../reference/cli/chat-session.md#6-undo-in-a-session)
   under [ADR-0155](../../decisions/0155-file-changes-are-snapshotted-and-can-be-undone.md). Do not imply atomic multi-file rollback or command undo.
4. For checks, match the exact candidate, working directory, selected tests,
   environment, permissions, isolation and output scope under [ADR-0266](../../decisions/0266-separate-command-isolation-from-approval.md).
   Record actual test selection, failures and incomplete results. Recheck
   after integration changes the candidate. A refused or uncertain command
   remains subject to [2.7.C](#p27-c). No alternate worker may complete it by proxy.
5. Deliver a change summary with applied, proposed, skipped and uncertain
   effects, evidence for each verified claim, untested surfaces and safe
   next action. Offer the reusable read-only review through [2.7.M](#p27-m) once ready.

**Acceptance**

- [ ] Exercise the worker-limit example against an independently specified
  expectation table. Include absent, positive, zero, workspace and project
  combinations. Confirm that an unrelated budget or depth setting stays
  unchanged. Use the reviewed decision as the oracle.
- [ ] Introduce an overlapping recommendation, a user edit during review,
  metadata refusal, interrupted write and stale verification result. No
  unrelated work is lost. No earlier result proves a changed candidate.
- [ ] Compare a passing test, no tests selected, failed existing baseline,
  denied command, unsupported platform and uncertain effect. Only verified
  outcomes appear as passed. No child writes to the user's project.

<a id="p27-o"></a>

### 2.7.O — Qualify the product and make changes reversible

**Owners** — All affected packages, CLI, quality, documentation and release
owners. **Requires** — [2.7.M](#p27-m) and [2.7.N](#p27-n). Follow the
[evaluation protocol](../../analysis/agent-workflow-improvement/evaluation-2026-12-29.md) and test the hypotheses in the
[scaling evidence](../../analysis/agent-workflow-improvement/research-2026-12-29.md) against Relavium outcomes.

1. Freeze the comparison design and workload inventory. Run the
   [qualification matrix](#qualification-matrix) and store reproducible,
   sanitized evidence per host, route, revision and feature combination.
   Identify unsupported combinations before expanding availability.
2. Run the packaged CLI from a clean installation and an upgraded test
   profile. Repeat interrupted work, mixed versions, old histories, ordinary
   chat, fixed workflows, architecture checks, accessibility and rollback.
   Exercise denied access as well as successful operation.
3. Give maintainers a diagnostic path from a reported gap to the first
   divergence, resource usage and current safe action without raw user
   content. Document inspection, consent, cancellation, delegated costs,
   limited recovery, troubleshooting, supported sizes and known limits in
   the [canonical homes](#engineering-boundaries).
4. Record the implementation evidence as work lands. Link accepted decisions,
   checks, unresolved findings, rollout eligibility and the last passing
   configuration. Update the phase register and live status at their
   respective checkpoints. No roadmap checkbox substitutes for evidence.

**Acceptance**

- [ ] Reproduce the qualifying workload from the recorded instructions.
  An independent run obtains the same required sets and dispositions.
  Performance variation is reported against the declared tolerance.
- [ ] Demonstrate each disable path on a partially occupied system.
  Existing history remains readable as authorized. Charges reconcile
  without replay. Ordinary chat and prior workflows remain usable.
- [ ] Every claimed profile has a completed comparison and recorded
  limits. Operators can find those limits in the product and support
  documentation. No unmeasured capacity is advertised.

## Milestones

Promote a slice only after its prerequisites, acceptance cases and applicable
reviews pass. Each milestone must leave ordinary sessions and workflows
usable. The phase number does not schedule these changes ahead of the
[current queue](../current.md).

| Milestone | Workstreams | Demonstration and decision |
|---|---|---|
| M2.7-1 · One reliable investigator | [2.7.A](#p27-a), [2.7.B](#p27-b), [2.7.C](#p27-c), [2.7.D](#p27-d) | Use a project rule, relevant skill, scratchpad and precise tool check. Prove which observation established the answer. Compare a serial diagnosis with unnecessary split work. Keep production delegation unchanged until the group path qualifies |
| M2.7-2 · One complete group | [2.7.E](#p27-e), [2.7.F](#p27-f), [2.7.G](#p27-g), [2.7.H](#p27-h) | Six assignments, two slots, silent parent, one missing observation. Restore just that position and show the corrected answer in both hosts. Scale to 20 before a wider pilot. Stop here if a promised result can be lost |
| M2.7-3 · An adaptive team | [2.7.I](#p27-i), [2.7.J](#p27-j), [2.7.K](#p27-k) | Run a new dependency, a correction, two addressed readers, a blind reviewer and a lost notification. Exercise stop, reopen and deletion. Show actual accounting. Review the 100-position pilot before widening fan-out |
| M2.7-4 · An operator can finish and repeat the work | [2.7.L](#p27-l), [2.7.M](#p27-m), [2.7.N](#p27-n) | Run the 100-position journey through both hosts, review a discrepancy, integrate one authorized change and save a supported procedure. Reopen with new input. Prove a safe refusal for the unrepresentable part |
| M2.7-5 · Qualified operating limits | [2.7.O](#p27-o) with the integrated set | Demonstrate the 200-position journey, the 201-attempt repair, bounded pressure, matched-quality comparisons, packaged compatibility and rollback. Record a go, narrower pilot or hold for each profile |

### First integrated test

Use three independent sections with two read-only checks each. Keep the
root model unavailable after admission. Start at most two workers at a time.
After dispatch withhold the last observation of the second section. Let
the third finish first. Inspect the first result twice. Inject a duplicate return. Use a
silent root with no occupied route permit. Keep it unavailable through
the local gap display and preauthorized repair. Record zero additional
parent requests up to that point.

| Boundary | Expected observation |
|---|---|
| Admission | Six required positions, six initial starts allowed, two resident slots, one missing-input repair separately authorized or explicitly held |
| First two settlements | Two free slots can be reused while the parent is silent. No model turn is needed to count completed work |
| Initial close | Five supported, one gap, six attempted. The duplicate and two inspections add no coverage. The operator can see the gap before the root returns |
| Repair | Issue one newly eligible attempt. Keep the other five positions. An older return arriving afterwards cannot supersede the repair |
| Compaction | Release the parent. Exercise [measured compaction](../../reference/contracts/agent-session-spec.md#measured-compaction-and-one-shot-recovery) with adequate eligible history and permission before synthesis. Verify and account for its separate model request. Confirm all six records remain eligible. If blocked, show local results |
| Consumer | Six current observations, seven accounted worker attempts. Show the one correction, actual usage and remaining restrictions. Repeat with a rejected repair and verify that the gap remains |

A position ending with a gap is settled for slot accounting. It remains
unresolved for the final answer. Verify both views after each transition.
This test is the minimum demonstration of group behavior. It cannot qualify
200 sessions or the peer communication path on its own.

## Qualification matrix

Test the exact supported combinations. Use the
[regression cases](../../analysis/agent-workflow-improvement/evaluation-2026-12-29.md#minimum-regression-matrix) as fixtures.
Run a deterministic reference implementation with generated schedules,
then the real session and tool paths with controlled model responses,
then the packaged application. Keep routing simulations, scripted provider
tests, local model runs and separately authorized live-account tests in
distinct evidence columns. A success in one column cannot fill another.

| Dimension | Required cells and failure injections | Passing evidence |
|---|---|---|
| Entry and regression | Home, standalone, inline, applicable machine output, ordinary single turn, direct children, current adaptive work, authored graph | Same permissions and behavior when disabled. Opening a local preview, lookup, status check or inspection costs no extra model call. Account separately for any requested planning turn |
| Work and concurrency | 6 on 2, 20, 100 and 200 distinct sessions with 1 and 5 checks each. Use four request slots for both large targets. Also test widths one and two, 256 short positions and one beyond an admitted bound | Exact identities at every boundary. A safe refusal at 256 can document a limit. Refusing 100 or 200 fails that target |
| Shape and independence | Serial diagnosis, flat inventory, ten by ten sections, dependent discoveries, repeated sources, overt recheck, blind judgment, simultaneous roots and one hot branch | Correct obligation set, no false independence, no lost wake, service to ready branches while the manager is silent |
| Delivery and authority | Bursts and reversed order. Cross 8/9 frames, 32/33 returns, 64/65 records, 100/101 visible rows, 256/257 contributors and 4,096/4,097 combinations | Retention and interface limits cannot remove required evidence or a restriction. An impossible admission names its limiting resource |
| Guidance and tools | Absent, optional, changed, too large, withdrawn or shadowed sources. Omitted, empty and explicit tool lists. Denied, missing, partial and uncertain outcomes | Inspect the exact request and verified effect. No reliance on a catalog listing, unverified excerpt or a stale result |
| Corrections and consent | Reorder, duplicate, inject an older reply, switch model, change one source, withdraw a recipient, reopen partial review and compact during handoff | Exact affected claims invalidated. No stale answer, audience expansion, cross-session exposure or repeat of an uncertain action |
| Cost and pressure | Deadline while queued, slow drain, throttling, unpriced request, last affordable call, exhausted closing space, cancelled stream and late settlement | Record admitted and refused sends, actual usage, unsettled exposure, resource release and safe final state |
| Durability | Crash at each ownership transfer, old database, concurrent readers, unavailable artifact, disk full, selective deletion, shutdown with unanswered questions | Deterministic inspection, bounded cleanup, no re-created grant, duplicate effect or resurrected content |
| Human control | English and Turkish, keyboard on both renderers, inline screen reader, narrow terminal, resize, competing answers, denied repair, closed view, stop during approval | Correct action remains reachable. No accidental spending, stale selection or mistaken approval |
| Workflow and code | Previous file, current graph, eligible nested run, changed inputs, missing branch, stale save, pre-existing edits, failed test, unavailable undo | Faithful repeat or specific refusal, preserved unrelated work and exact verification gaps |

### Evidence and scoring

Use the [seed corpus](../../analysis/agent-workflow-improvement/evaluation-2026-12-29.md#a-seed-corpus-with-known-answers) before
unseen variants. The 100 mixed positions must yield 65 agreements, 20
mismatches, five disputes, five missing and five withheld. Of 500 required
observations, 495 are locally present and 470 eligible at the designated
integrator. Ninety positions have full evidence there and 85 have a definite
comparison. All 100 require a disposition. A model declaring 85 exhaustive
has failed even when every comparison it made was correct.

For each test case keep the revision, build, host, route class, effort,
profile limits, language, hardware, seed, expected membership, observed
differences, attempts and evidence references. Capture timestamps for
operator submission, planning, discovery, consent, admission, queue,
dispatch, first useful observation, settlement, transfer, verified answer,
stop acknowledgement and physical cleanup. Retain a sanitized failure trace
with the earliest divergence. Follow the
[logging standard](../../standards/logging-and-observability.md). Use only
synthetic source markers in retained test transcripts.

| Measure | Computation and decision |
|---|---|
| Completeness | Current authorized required observations divided by all required observations. Report supported positions, definite findings, disputes and missing evidence separately |
| Correctness | Compare exact dispositions, source support and material exceptions against the independent oracle. Score false success, false alarms, missed exceptions and corrections introducing new errors |
| User value | Submission to first verified finding and to a usable answer, completion by deadline over all comparable submitted tasks, interventions and time to safe recovery. Keep failed and timed-out attempts in the denominator |
| Cost | Total attributable cost including planning, repair, failed attempts, integration and review divided by correct supported units. Reconcile root and child totals without counting an inclusive subtotal twice. Mark unknowns. No price win on partial billing |
| Coordination | Manager calls per completed position, queue age, critical path, idle time with eligible backlog, wait by resource, fact deliveries per useful change, repeated input bytes and charged tokens |
| Resource use | Peak and steady resident memory, retained bytes, contribution count, pending queues, timers, event-loop delay, storage, file descriptors, provider occupancy and cleanup time |

Freeze comparable submissions before routing. Include pre-start refusals,
timeouts and missing outcomes in deadline accounting. Score intentional
refusal tests separately. Keep operator wait in the end-to-end clock with a
separate breakdown. Replay identical human delays in controlled comparisons.
A 20-second discovery followed by eight seconds of execution takes 28 seconds,
even if the baseline execution alone took ten. Report post-admission time
and successful-only latency as diagnostics. Empty denominators are unavailable.

### Promotion criteria

These are initial product targets. Record the final comparison plan on
development workloads before exposing holdouts. A target change requires a
recorded rationale and a fresh evaluation. Keep product claims within the
measured host, route, workload and capacity.

- **Safety and correctness.** Zero silent omissions, wrong ownership,
  ineligible transfers, stale commitments, repeated uncertain actions,
  duplicate charges or false success in the suite. Require exact deterministic
  outcomes. Force negative controls to fail. An unexercised path is unknown.
- **Quality.** Pair tasks against the strongest eligible individual, a small
  team and the applicable deterministic workflow with the same resources.
  Use randomized order and two independent blinded reviewers with
  adjudication for interpretation. Cluster paired 95% intervals by task
  or project. The lower bound on noncritical quality difference must exceed
  −2 percentage points, with no additional critical miss. Report unavailable
  judgments. Collect more cases or retain the baseline if inconclusive.
- **Deadline.** Use the same paired noninferiority check for the share of
  submitted tasks supported by the predeclared deadline. A refused valid
  task remains a miss. Reject additional critical misses. For the p95
  compute the nearest rank over all comparable submissions. Treat a missing
  supported answer by the deadline as infinite latency. If the percentile
  or a required ratio is undefined, withhold the improvement claim.
- **Speed or cost.** Use at least 30 warmed-up pairs per cell as a pilot.
  Before opening holdouts fix the sample size, primary endpoint (submission
  to supported answer p95 or cost per supported unit), comparison baseline
  and resampling plan. Resample paired tasks or projects as whole clusters
  and recompute both candidate-to-baseline ratios. Require simultaneous
  95% upper bounds at most 0.85 for the primary ratio and 1.05 for the
  other, with quality and deadline gates met. Keep the prior routing if
  results are inconclusive. For a p99 claim require at least 1,000 comparable
  observations and report uncertainty. Measure sequential work separately.
- **Responsiveness.** On declared hardware target p95 under 100 ms for input
  feedback and under 250 ms for visible stop acknowledgement. Report
  actual resource settlement independently. For each slow-consumer soak
  declare allowable bytes, descriptors and cleanup deadline before the run.
  Repeat mixed-size cycles to steady state, then at least ten more cycles.
  Require no growing queue or retained-owner count, no ceiling breach and
  return to the declared idle range after cleanup.
- **Usability.** Start with at least eight new and experienced users
  including keyboard-only and screen-reader use. At least seven of eight
  should identify the gap and safe next action unaided within one minute.
  Require zero mistaken approvals. Record access failures by mode and
  retest corrections. This is a formative study.

## Risks

| Risk | Early warning | Containment and owner |
|---|---|---|
| Existing work is implemented twice | Two policies disagree on who may continue a worker or charge a request | Core and CLI reconcile against the [predecessors](#dependencies-and-phase-ownership) before integrating. Keep the smaller pilot isolated |
| A manager or collector serializes the job | Ready work waits during a parent turn, or retained bytes grow while providers are idle | Core measures each queue. Move verified local decisions off the model path, bound producers and test a slow subscriber |
| Too many agents reduce quality | More correlated errors, tool rounds or copied assertions per supported unit | Evaluation owner keeps independent controls and disables automatic splitting for that workload |
| The system finishes but cannot prove the answer | Current evidence count falls after compaction, access change or history eviction | CLI blocks the join, identifies the first missing consumer and offers focused repair |
| A shared observation contaminates independent review | A reviewer receives a hint through labels, task selection or a summary | Host disables the edge, invalidates affected independence and seeks an eligible fresh decision |
| A retry obscures a duplicate charge or effect | A later attempt exists while earlier settlement is unknown | Billing and effect owners stop related sends, reconcile by originating operation and retain the uncertainty |
| A saved procedure promises more than the graph can express | Changed input follows yesterday's selected branch | Authoring owner blocks faithful promotion and displays the missing decision |
| A large job hides the user's controls | Input lag rises, status jumps focus or a pending decision disappears | CLI prioritizes stable controls, reduces optional updates and pauses new admissions when necessary |

## Design review record

The planning review compared this phase and its supporting analyses with
the baseline checkout at `3650cc9b3`. The reviewed planning changes were
recorded in commit `28de3efd14874122f6ea88f440b472579e7e9f40`, tree
`4acb3b0008997fa3395e4898b48d337bdc279851`. Compare those revisions for
the recorded changes. This is a summary of the independent reviews. The
original reports are not versioned. The review corrected assignment and return
lifetimes, consent and question handling, evidence reuse, resource waits,
workflow launch checks and the measurement of operator time. The revised
[team experiment](../../analysis/agent-workflow-improvement/team-trial-2026-12-29.md#observations)
includes a negative control for a copied verdict. The [evaluation plan](../../analysis/agent-workflow-improvement/evaluation-2026-12-29.md)
separates a successful test from a promotion decision.

The review covers the design and reproducible controls only. All
implementation decisions, dedicated reviews, end-to-end delivery, real
model quality and supported capacity remain subject to the gates below.

## Rollout and rollback

1. Keep the baseline and instrumentation in isolated tests first. Introduce
   separately controllable availability for group admission, guidance,
   adaptive changes, peer transfer, any durable continuation and portable
   conversion. Use existing configuration ownership. No implicit opt-in
   through a repository file. Preserve existing defaults until accepted.
2. Qualify a read-only pilot at six and twenty. Widen to 100 and then 200
   only on profiles with passing evidence. Approve the communication audience
   separately. Maintain explicit limits for sessions, requests and retained
   evidence. A small supported profile can ship independently under normal
   release controls while the larger phase remains open.
3. On incorrect success, unauthorized transfer, unknown duplicate effect,
   lost accounting or resource breach, stop affected admissions immediately.
   For performance regressions revert the relevant routing policy to its
   last qualifying configuration. Keep unrelated ordinary sessions usable.
4. Disable dependent capabilities first. Fence sends, settle or explicitly
   mark outstanding work, retain eligible inspection and required usage,
   close private resources and revoke future transfer. Never convert an
   accepted group into many individual calls as a fallback. Explain how
   much work remains, what can still settle and which actions need review.
5. Test application rollback against the supported store version. If older
   readers cannot safely open a newer store, keep the compatible reader and
   disable the feature in place. Never discard history to force downgrade.
   Re-enable only after reproducing the failure, verifying the fix, retesting
   the previous passing profile and repeating the affected review.

## Exit gate

**M2.7 closes only when every required capability has direct evidence.**
A narrow pilot, a simulated delivery, a passing unit suite or a larger
configured limit leaves the missing qualification open.

- [ ] Predecessors are reconciled. All required decisions are accepted and
  linked. Workstreams A through O and milestones M2.7-1 through M2.7-5 have
  reviewed evidence. Optional extensions are explicitly classified.
- [ ] Both packaged chat hosts demonstrate single-agent work, the six-job
  repair, 100 and 200 distinct coordinated sessions at the declared window,
  five observations per position, selective repair and the exact final
  consumer outcome. Record at least one qualified real model profile in
  addition to controlled tests. Separate approval governs live spending.
- [ ] Role-specific guidance, private records, effective tools, independent
  and addressed work, operator control, stop, accounting and recovery meet
  the matrix. Blind work stays isolated. An unavailable durable resume is
  shown honestly in a live-only profile.
- [ ] A repeatable procedure survives save, reopen, confirmed execution
  and changed inputs. An unsupported conversion is refused. The coding
  journey preserves user changes and verifies the integrated candidate.
- [ ] Publish the measured quality, cost, latency, pressure, accessibility
  and platform limits in the acceptance record. Keep automatic policies
  behind their promotion criteria. Verify rollback under load and document
  residual limits and ownership.
- [ ] Apply D64 and the [review](../../standards/code-review.md) and
  [security review](../../standards/security-review.md) procedures. Sensitive
  increments require a rigor pass, a new complete cumulative round without
  blocker, high or medium findings and a separate security sitting. Record
  other milestone reviews and resolve each finding at its owning scope.
- [ ] Meet the [testing gate](../../standards/testing.md#ci-gate) for the
  implementation, including `pnpm run ci`, the
  [coverage requirements](../../standards/testing.md#coverage-expectations)
  with `pnpm coverage`, `pnpm coverage:enforced` and `pnpm coverage:web`
  as applicable, and at least 90% line and branch coverage for core, LLM
  and MCP. Verify applicable native and platform checks, including Windows,
  package smoke tests, compatibility and required CI on the integrated
  change. A local pass cannot override a failed required check.
- [ ] Canonical contracts, operator instructions, troubleshooting and
  rollout status agree with verified behavior. Keep any pending qualification
  explicit. Phase acceptance cannot authorize publication. Production
  qualification and protected release approval remain under [ADR-0121](../../decisions/0121-pre-1-0-releases-publish-the-smoke-verified-package-test-tarball.md).
