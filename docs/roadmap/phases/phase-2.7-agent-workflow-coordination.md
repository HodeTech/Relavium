# Phase 2.7 — Agent and workflow coordination

> Status: [Implementation merged in PR #118](phase-2.7/implementation-log.md#pr-118-merge-checkpoint) · Product Phase 1 · Updated 2027-01-02 · Qualification open

**Related** — [Live execution order](../current.md) · [Phase index](../README.md#phase-index) ·
[Phase 2.6](phase-2.6-conversational-authoring.md) · [Design and experiments](../../analysis/agent-workflow-improvement/README.md) ·
[Product experiments](phase-2.7/experiments/README.md) · [Glossary](../../glossary.md) · [Product constraints](../../product-constraints.md)

The [quality-first study](phase-2.7/uat-2/quality-first.md)
implements [ADR-0310](../../decisions/0310-preserve-quality-in-review-selection.md)
on development. It covers reviewer and effort guidance, receipt
ownership, tool evidence, paired host timings and exact allocations.
The first 32 live graphs passed 13 complete contracts. Keep the
current team and effort defaults.

The [earlier handoff study](phase-2.7/uat-2/verified-handoffs.md)
adds [ADR-0309](../../decisions/0309-require-an-observed-read-before-workflow-handoff.md),
live queue checks and scripted 20–200 position comparisons. The
inspection contract and quick display path are on development.
Keep the failed call and reserved amount under the later owner decision.
Model calibration and latency qualification remain open.

The [reader and coordination study](phase-2.7/uat-2/reader-coordination.md)
measures authorization work on each host, checks proposed team sizes
and separates validated report delivery from source accuracy. Keep
the [remaining gates](phase-2.7/uat-2/reader-coordination.md#action-plan)
open for dispatch authority, independent scoring and comparative testing.

The [scale and quality follow-up](phase-2.7/uat-2/scale-and-quality.md)
records 197 of 197 selected positions after four replacements on
each live host. Keep the full-capacity refusal. Controlled team size,
structured decisions, native latency, known charges and unresolved
usage are tracked separately. The blinded and operator gates remain open.

The [operating limits study](phase-2.7/uat-2/operating-limits.md) follows
the Home account check through dispatch, the repair of several missing
readings, local usage recovery and the independent grading controls.
It keeps the release pilot and the registered campaigns separate.

The [bounded reader and engineering study](phase-2.7/uat-2/reader-time-and-triage.md)
records live clean, single repair and controlled stop checks at 200
in standalone chat and Home on `bcfb0e91c`. Retain the failed trials,
unresolved charges and grading failures. These are controlled host
pilots. Qualification remains open.

The [live dispatch and recovery study](phase-2.7/uat-2/recovery-and-dispatch.md)
records two successful four-case runs and two evening decisions with a
30-agent workflow after six failures in earlier designs. Both hosts
passed the live hundred and repair on `2041b7763`. Individual reader
timeouts stopped both live 200 trials. Keep qualification open.

The [post-merge record](phase-2.7/uat-2/after-merge.md) separates
installed timing, live readers, interrupted recovery and blind model
checks. All 16 controlled installed cases passed on `ba2774eb6`,
including four first attempts at 200 positions. Both hosts passed
a fresh Flash twenty on that candidate. The earlier hundred-reader
failures remain in the ledger. Keep the
[original Home trial](phase-2.7/qualification-results.md#o--two-installed-drivers-on-flash)
and all later uncertain usage isolated. The [200-check
comparison](phase-2.7/qualification-results.md#o--balanced-flash-readers-on-200-checks)
measures independent batches. It grants no additional capacity.
The [campaign corrections](phase-2.7/campaign-follow-up.md) trace the
matched experiments and [first UAT](phase-2.7/uat/results-2026-12-31.md)
to three reviewed changes. They preserve the release hold.
The [remaining action plan](phase-2.7/remaining-action-plan.md) maps
both UAT campaigns and the [twenty-worker chat refusal](phase-2.7/delegation-turn-limit.md)
to the outstanding workstream and exit checks.
The [development update](phase-2.7/remaining-action-plan.md#development-disposition--2027-01-01)
records two implementation steps, the [new decisions](phase-2.7/decision-register.md#uat-follow-up--2027-01-01)
and the limits of the controlled results.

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

Give an operator starting with a workflow the same ability to check the
result. They can build a procedure from scratch or from accepted work,
test it with known answers, see why a branch is waiting, recover from a
decision or failure, and compare releases. A completed run can still yield
an incomplete review. Show both outcomes and the evidence for each.

**Start here** — [Operator journeys](#operator-journeys) · [Scope](#scope) ·
[Dependencies](#dependencies-and-phase-ownership) · [Delivery order](#delivery-order) ·
[First comparison](#first-comparison-across-both-entry-points) · [First group](#first-integrated-test) ·
[Decisions](#decisions-before-implementation) · [Orchestration](#choosing-an-orchestration-model) ·
[Workstreams](#workstreams) · [Workflow lifecycle](#p27-m) ·
[Recovery levels](#recovery-levels) · [Coding scenarios](#coding-scenarios) ·
[Critical checks](#critical-checks-before-scaling) · [Operator controls](#controls-during-work) ·
[Workflow tests](#workflow-regression-tests) · [Reliability](#whole-task-reliability) ·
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
| Finish a review with three missing results and one dispute | Inspect the four exceptions, the proposed remedies and the additional cost in one place | The [repair trial](#selective-repair-trial) preserves every unaffected position. Rejecting extra work leaves a truthful partial result |
| Fix the confirmed issue | Inspect the proposed change and affected tests, keep local edits and see what was actually applied | One approved owner integrates the change and verifies the resulting candidate |
| Run the procedure next release | Inspect what can be saved, try a changed input and see what will need a new decision | A validated, versioned workflow behaves as advertised. Unrepresentable live behavior is identified before save |
| Change priorities mid-review | Hold one branch, finish an urgent section, check the cost of a wider scope and reject it | The accepted revision and existing work survive. A spending pause prevents further paid dispatch |
| Come back after the terminal closes | Find the last verified results, unsettled usage and remaining work before deciding whether to continue | Eligible evidence survives on qualified profiles. Inspection spends nothing and restores no grants |
| Build a workflow without a prior chat | Define inputs, decisions and required outputs, try a counterexample and fix the graph before saving | A failing check identifies the first incorrect producer or join and survives reopening as a repeatable test |
| Operate a saved workflow | Find the exact pending decision, inspect evidence, resolve it once and compare the result against the previous run | The operator can distinguish a source change, a definition change, a missing result and a different verdict on identical inputs |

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
   Show [live progress](#what-the-operator-sees-first) from the actual
   settlements. Once all unaffected work finishes, 198 of 199 activated
   positions succeed and one has a gap.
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

### A workflow that survives the next release

Use the same release question twice. First build a small authored comparison
from Home. Then start from the completed chat review and extract the same
portable question. The fixed procedure accepts **supplied values** for a
known inventory. It establishes agreement on those inputs only. The original
discovery, source access and selection of extra reviewers remain visible
outside that promise. The person must accept the narrower goal. Declining
it leaves the live procedure intact.

1. Select three stable checks A, B and C. Supply paired numeric values in
   the same units, with equal pairs for A and C and 21 versus 12 for B.
   Define the expected identities, comparisons and failure cases before
   building the graph. Test a join that drops B's first value. Show why
   the graph can finish but the review fails.
2. Preview labelled inputs, independent branches, the join and the final
   comparison. Run the corrected local control in isolation. Expect three
   supported comparisons, one discrepancy and zero model calls. Reverse
   completion order and get the same evidence. Keep a separate authored
   variant with an explicit human decision on a discrepancy.
3. Save the reviewed definition and, by separate choice, its sanitized
   tests. Reopen from disk in a clean project. Change B to 12 versus 12.
   The discrepancy is resolved. Remove C's required input and show what
   must be supplied before running. Never turn absence into agreement.
4. Replace A with D and change C into a mismatch. The fixed definition
   cannot cover the new inventory. Show the removal, addition and affected
   checks before offering a reviewed revision. After that revision compare
   against step 3. B is unchanged, C changed, A was removed and D is new.
   With an equal pair for D there is exactly one new discrepancy. Removing
   A would never by itself prove a finding on A was resolved.
5. For the gated variant, restore the inputs from step 1. Park on B,
   let the host hand off the run and reopen. Show the recorded run, exact
   decision and affected output. A stale answer cannot advance it. Contrast
   a valid resume with starting again after a file edit.
   Repeat the [workflow tests](#workflow-regression-tests) before promoting
   a revision. Repeat on a separate model-backed graph with independent
   evidence so that the local example cannot stand in for agent quality.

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
- Workflow design, review, rehearsal, save, launch, operation, recovery,
  regression tests and version comparison. Cover authored composition under
  existing admission, faithful reuse of portable work and a coding journey
  with one authorized integration owner.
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
- Automatic learning across jobs or rewriting future plans from history.
  [Follow-up boundaries](#follow-up-boundaries) define the evidence needed
  to consider this, independent writers and cross-run execution shortcuts.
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
| [Authoring follow-up](mvp-6/authoring-from-chat-follow-up.md), [ADR-0195](../../decisions/0195-workflow-resume-retains-the-admitted-catalog-contract.md) and [ADR-0196](../../decisions/0196-qualify-marked-workflow-admission-by-run-profile.md) | Provenance, custody, profile-specific launch and recovery | Record producer, profile, minimum reader and enabled operations. Do not activate a blocked producer via tests, copy, export or a different launch surface |
| [MVP-12 implementation](mvp-12/implementation-log.md) and [results](mvp-12/results.md) | Model admission, project revisions, actual offers, worker continuity and history restrictions | Keep D106 qualification open until its own evidence is accepted. Record overlapping gaps and reuse tests. A phase 2.7 result cannot close a missing earlier check |
| [Command isolation](command-isolation.md) and [release record](mvp-10.md) | Qualified host and platform combinations, package tests and launch boundaries | Label every trial with its profile. An unavailable command or installation path remains unavailable. No transfer of production attestation |

## Delivery order

**First priority — make one answer checkable.** Start with one investigator
and a small authored comparison. Establish what each input must change,
how the agent checks its answer and how an operator can find a mistake.
Use the same expected findings in both paths. Establish the cost of the
simplest eligible method before proposing a team.

**Second priority — protect results before starting more workers.**
Design the minimum evidence, permitted uses and independent closing check
in A and B. Exercise them with synthetic returns while E and F develop
the pool and resource controls. Bring the real paths together in G and H.
The first group must finish, explain one gap and repair it selectively
before a larger group or an adaptive plan becomes eligible.

**Third priority — prove when coordination pays.** Try changes to pending
work, then targeted exchange against an independent comparison. Exercise
recovery before general availability at either large size. Complete the
workflow lifecycle and coding journey before qualifying operating limits.
The [milestones](#milestones) govern promotion. These priorities leave
every workstream and the [predecessor order](#dependencies-and-phase-ownership)
in force.

```mermaid
flowchart TD
    A["A · Baseline and controls"] --> B["B · Intent, admission and identities"]
    A --> Early["Early comparison · one question, six inputs"]
    B --> C["C · Individual agent and tools"]
    C --> D["D · Instructions, skills and task records"]
    D --> Early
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
    Early -->|"Verify the individual result first"| G
    Early -->|"Reuse the cases"| M
    L --> N["N · Coding and integration"]
    M -->|"Repeat the diagnosis"| N
    M --> O["O · Qualification and rollout"]
    N --> O
```

Letters A through O identify workstreams with their own acceptance checks.
Arrows show integration dependencies. A supplies the fixtures for the early
comparison and D completes the agent side. Build a working vertical slice
at each milestone. Include the relevant operator controls and tests
with each slice. L completes cross-surface behavior. Waiting for L to add a
stop action would make the earlier pilots unusable. M and N can develop
in parallel after L. Only the final conversion of a coding diagnosis in
N needs M. The six stages within M share one phase milestone.

Use large synthetic fixtures early to find capacity failures. A test of
200 positions inside a workstream does not authorize an operator pilot
at that size. Follow the [rollout order](#rollout-and-rollback) for real
availability and keep scale evidence separate from permission to spend.

### Critical checks before scaling

These six risks determine whether a plan can deliver its promise. In A
build a failing control for each. Resolve the design and record the owner
before implementing its dependent path. Demonstrate the passing control
at the indicated stage and repeat it under load in O. These counterexamples
identify risks to test before making product claims.

| Question | First required proof | What blocks expansion |
|---|---|---|
| Can the last consumer use the first result? | [F](#p27-f) and [G](#p27-g) check expiry through delivery and review | No authorized path through the proposed window |
| Can a change elsewhere affect this selection? | [B](#p27-b) and [H](#p27-h) validate selections and absence. [I](#p27-i) changes the plan | Incremental and independent decisions disagree |
| Can a waiting question stop all useful work? | [E](#p27-e) and [F](#p27-f) reserve progress and show unavoidable waits | Silent starvation or an unowned wait |
| Did the readers examine the same release? | [B](#p27-b) binds inventory and bytes. [H](#p27-h) verifies the claim | A mutable scan is presented as an immutable source |
| Does the whole task succeed repeatedly? | [A](#p27-a) fixes the oracle. [O](#p27-o) measures [repeatability](#whole-task-reliability) | Per-worker success substitutes for a supported answer |
| Can the last mandatory start and close still happen? | [F](#p27-f) forecasts each launch and reserves final work | Remaining money hides a launch refusal or an unfunded close |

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
| Worker limits | Resolve the difference between an absent preference and an explicit 20. Decide whether a project value still takes precedence over the workspace value using the [worker limit cases](#worker-limit-cases). Document compatibility under [ADR-0202](../../decisions/0202-delegation-limits-and-budgets-are-operator-controls.md) | B configuration change |
| Guidance for children | Permit a reviewed selection from applicable sources. Decide eligible roles, source classes, recipients, withdrawal, tool availability and history. A change to the existing child exclusion in [ADR-0151](../../decisions/0151-repository-instruction-files-are-consented-by-content-and-labelled-as-data.md), [ADR-0152](../../decisions/0152-skills-are-a-catalog-the-model-and-the-user-can-open.md) and [ADR-0205](../../decisions/0205-relavium-ships-a-product-owned-built-in-skill-library.md) requires an explicit decision | D child projection or child skill access |
| Working memory | Separate live, owner-scoped task facts from persistent knowledge. Decide exposure to the model, operator and reviewers, memory-disabled behavior and deletion under [ADR-0149](../../decisions/0149-the-model-request-has-a-labelled-context-region.md), [ADR-0153](../../decisions/0153-relavium-keeps-project-and-global-notes.md) and [ADR-0245](../../decisions/0245-preserve-the-origin-of-a-delegated-message-across-session-readers.md) | D new projection and K retention |
| Fairness and accounting | Use one tree budget, a bounded admission window and a separate return reservation. Decide scope across chats and processes, stopped occupants and hard limits under [ADR-0203](../../decisions/0203-a-delegated-worker-can-ask-and-delegate-within-the-same-boundary.md), [ADR-0214](../../decisions/0214-delegated-attempts-use-the-root-chat-ledger.md), [ADR-0233](../../decisions/0233-check-token-budgets-against-recorded-usage.md) and [ADR-0257](../../decisions/0257-bound-local-chat-requests-and-wait-for-route-capacity.md) | E and F enforcement |
| Proof and reuse | Define accepted observation, receipt, authorized reduction, partial agreement and review expiry. Resolve any change to existing consumption semantics under [ADR-0222](../../decisions/0222-inspect-delegated-work-and-recover-without-replay.md), [ADR-0242](../../decisions/0242-continue-eligible-agents-across-chat-turns.md) and [ADR-0245](../../decisions/0245-preserve-the-origin-of-a-delegated-message-across-session-readers.md) | G and H real delivery |
| Peer transfer | Permit only declared one-hop facts to recipients with independent authorization. Preserve an isolated review path and origin restrictions. Decide whether any existing restriction needs supersession | J beyond isolated simulation |
| Recovery | Choose supported recovery profiles and storage ownership. Require durable accounting even for live-only work. Resolve the boundary with [ADR-0050](../../decisions/0050-cli-history-db-at-rest-posture.md), [ADR-0080](../../decisions/0080-durable-effect-journal-and-the-tiered-effect-contract.md), [ADR-0211](../../decisions/0211-send-once-and-recover-by-operation-outcome.md) and [ADR-0241](../../decisions/0241-coordinate-dynamic-workflows-in-the-root-chat.md) | K new storage, recovery and resume claims |
| Saving and action | Preserve the separate meanings of a scaffold, a repeatable plan, a saved definition, a launch and a verified effect under [ADR-0026](../../decisions/0026-session-export-to-workflow.md), [ADR-0194](../../decisions/0194-chat-authoring-prepares-private-run-artifacts-and-an-explicit-library.md) and [ADR-0204](../../decisions/0204-a-model-authors-a-workflow-but-the-person-confirms-its-run.md) | M and N any change in authority or export |
| Source acquisition | Choose a host-owned, bounded read path for fixed revisions and for explicitly included local edits. Decide exclusions, custody, evidence lifetime, supported platforms and revalidation under the [built-in tool rules](../../reference/shared-core/built-in-tools.md#git_inspect--read-only-typed-git) | B before promising a coherent review or sharing a read |
| Questions and pauses | Preserve [ADR-0203](../../decisions/0203-a-delegated-worker-can-ask-and-delegate-within-the-same-boundary.md) for ordinary workers. Settle group question eligibility, returning a live slot, any direct host relay, scope of a spending hold and treatment of in-flight work under 2.6.N | E before changing residency or relay, F before controlling dispatch, K and L before exposing controls |
| Verification and revision | Decide permitted grouping of obligations, preauthorized conditional selection, independence and sampling, who can accept a shared decision and which changes require a fresh review. Decide the [one missing-input repair](#first-integrated-test) separately from general replanning | B for admission, H before the first real repair in M2.7-2, I and J for broader changes |
| Workflow evidence and tests | Decide where a reviewed objective, expected results and sanitized examples live, who can write or run them, how they bind to exact definitions, retention and compatibility. Keep the [workflow format](../../reference/contracts/workflow-yaml-spec.md) and [machine output](../../reference/cli/commands.md) unchanged unless separately versioned | M before persistence, new execution or exposure to automation |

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

Identify the smallest independently verifiable deliverable in each section.
Estimate how much work can overlap, dependency density, longest chain,
repeated context, tools and likely round trips. Record uncertainty, source
volatility, impact of a mistake and the check that could catch it. Reject
choices without a viable check, route or authorized consumer. Compare the
rest on quality, time and cost through verification. Reuse facts from the
request and ordinary tool loop. Ask for bounded discovery only when the
missing information can change the decision. Keep unknowns visible.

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

The root interprets the goal, proposes revisions and resolves judgments
that require a model. The host admits work, enforces authority and spend,
records receipts and exposes local results. Core computes readiness,
claims, selection and coverage from admitted facts. The operator decides
scope and authority. Track calls for synthesis and question relay separately.
Routine assignment, polling, collection and accounting in the group path
must require zero manager calls.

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

Read checked items with the [recorded conditions](phase-2.7/qualification-results.md#o--which-results-apply).
A controlled result covers the named fixture and profile. It grants no
additional availability. Keep a combined check open when only part of
it has direct evidence. The [review checkpoint](phase-2.7/README.md#review-checkpoint)
links each step and identifies the outstanding qualification work.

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

1. Port the [chat delivery control](../../analysis/agent-workflow-improvement/experiments-2026-12-29.md#repeat-the-chat-comparison),
   [80–200 report replay](../../analysis/agent-workflow-improvement/delivery-boundaries-2026-12-30.md#repeat-the-measurement)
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
5. Establish the [six critical controls](#critical-checks-before-scaling)
   and paired agent and workflow baselines. Include the [three-check
   workflow](#a-workflow-that-survives-the-next-release), a model-backed
   review and the [coding scenarios](#coding-scenarios). Freeze expected
   results, critical exceptions, acceptable methods, user actions, cost
   ceilings and repeat counts independently of candidate output.

#### First comparison across both entry points

Demonstrate this in M2.7-1. Use the [three pairs](#a-workflow-that-survives-the-next-release)
as supplied inputs for one agent and an ordinary authored 1.0 graph.
Freeze the expected inputs, pair identities, units, direction and
exceptions outside both candidates. Check each result against that
expectation before comparing the two. Agreement alone can hide a shared
mistake. Keep the graph's execution status separate from the review result.

1. Start with A at 5 and 5, B at 21 and 12, C at 0 and 0. Show a local
   read-only preview of each input, its producer, the join and its consumer
   in the test harness. Opening the preview makes no request or run.
2. Keep all six output labels but have B's first producer read B's second
   input. The graph can complete with 12 and 12. Show the expected 21,
   the observed 12 and the first wrong producer. Present the same wrong
   assertion with a valid source reference to the agent checker.
3. Restore B and confirm the original result. Run the [six input changes](#six-input-changes)
   on the correct definition. On separate copies introduce one fault at
   a time. Have A read its right input twice, then in a fresh copy make
   C's left producer return a constant zero. Initial values hide both
   faults. Changing the corresponding left input must expose the first
   wrong producer. Restore it and rerun the identical case successfully.
4. Have an operator trace the error, choose the corrected fixture and
   repeat the isolated check. Retain the failing case for [M3](#workflow-regression-tests).
   Record what the operator saw and which check distinguished the versions.

This early demonstration uses controlled fixtures and the existing reader
and engine. A supplies the cases, C and D the single-agent path. It creates
no new save or launch authority. M still owns product authoring, rehearsal,
portable tests, actual execution, recovery and comparison.

#### Six input changes

Use the [local authored control](../../analysis/agent-workflow-improvement/workflow-controls-2026-12-30.md#six-supplied-values).
Reset to A (5, 5), B (21, 12), C (0, 0) before each row. The expected
difference set below includes direction from left to right. Check all six
producer values and origins, including the unchanged pairs. A stateful
candidate cannot carry a correction from the previous case.

| Change only | Expected differences |
|---|---|
| A left to 7 | A greater, B greater |
| A right to 7 | A less, B greater |
| B left to 12 | None |
| B right to 21 | None |
| C left to 1 | B greater, C greater |
| C right to 1 | B greater, C less |

Then omit each required input separately. Name the missing input and
prevent a claim of agreement. Zero remains a valid observation.
Run the original, faulty and corrected cases with scripted agent results
and the local graph. In M3 reopen the saved fixtures for both entry paths
and rerun in reverse order, including the failure controls.

#### Limit comparisons

Freeze the subject, active profile, unit, operator, threshold and supporting
text independently of either reader. For a maximum of 10, evaluate the
same probes under each rule.

| Effective rule | 9 | 10 | 11 |
|---|---|---|---|
| Strict `< 10` | Pass | Fail | Fail |
| Inclusive `<= 10` | Pass | Pass | Fail |

Only 10 distinguishes the verdicts. A rule difference still matters when
a particular probe agrees. Require a span that supports the operator as
well as the threshold. Never infer inclusion from a bare number. A missing
operator leaves an evidence gap. A supplied operator contradicted by the
source fails verification. Keep two supported but different rules visible
as a discrepancy.

A supplies the fixtures. C tests the individual answer. H verifies scripted
reports locally, I tests selection with incomplete inputs, M runs the
authored graph and O qualifies the real model. Each later test belongs
to its own milestone.

**Acceptance**

- [x] Prepare both paths of the [first comparison](#first-comparison-across-both-entry-points)
  with scripted answers. Reject an incorrect answer with six distinct labels.
  The corrected graph passes with zero model calls. Remove a required
  value and distinguish a missing input from an equal pair.
- [x] Establish failing controls for [combined delivery limits](#combined-delivery-limits)
  and [coverage at both scales](#verifying-coverage-at-both-scales).
  Show which boundary first loses a required identity or its eligibility
  even when later drop counters stay at zero.
- [x] Reproduce or explain the first divergence from the recorded controls
  on the chosen revision. Account for all requested identities, including
  refused starts and missing reports. The checker fails when the only
  contrary fact disappears even if counts stay constant.
- [x] A run with a simulated parent receipt cannot pass the real delivery
  gate. A test that never exercised its intended path is inconclusive.
- [x] Capture ordinary chat latency and cost before enabling any new work.
  Record the comparison plan and thresholds before evaluating holdout cases.
- [x] A checker fails when a wrong result is repeated consistently, a
  refused valid task is scored as complete or a failed trial is removed.
  Reproduce each control from its declared inputs and initial state.

See the [baseline and both retests](phase-2.7/qualification-results.md#a--reproduce-the-controls).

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
   Before splitting, identify which work can overlap and how to check the
   combined answer independently. If either is unknown, keep a capable
   individual or offer a bounded comparison. Explain the benefit, extra
   recipients, expected time and cost in one short proposal. Identify
   unknowns and the evidence that would justify changing course.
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
7. Apply the [routing factors](#choosing-an-orchestration-model) per section.
   Count obligations, planned assignments, fresh sessions and concurrent
   requests separately. Check the last required use with [F](#p27-f) and
   [G](#p27-g). Until those owners are wired, use simulated capacity in
   tests and leave group dispatch disabled.

#### Worker limit cases

Compare the [current resolver](../../../apps/cli/src/config/resolve.ts)
with the [observed cases](../../analysis/agent-workflow-improvement/experiments-2026-12-29.md#confirm-what-controls-the-number-of-live-workers).
The proposal keeps project precedence over workspace and applies a ceiling
of 20 when the operator preference is absent. An explicit operator zero
removes only that ceiling. A dash means absent. Zero in the result means
this live-worker limit is unbounded. Other limits still apply.

| Operator | Project | Workspace | Current | Proposed |
|---:|---:|---:|---:|---:|
| — | — | — | 20 | 20 |
| — | 100 | — | 100 | 20 |
| — | 0 | — | 0 | 20 |
| 20 | 100 | — | 20 | 20 |
| 0 | 4 | — | 4 | 4 |
| — | — | 4 | 4 | 4 |
| — | 0 | 4 | 0 | 20 |
| 20 | 0 | 4 | 20 | 20 |

Making workspace 4 an independent ceiling would change the last two
results to 4. Record the compatibility impact before deciding. Show
which layer supplied the value and which capped it. Keep request slots,
depth and spending separate. Use the accepted cases in B, J and N.

#### Source and dependency checks

The CLI owns acquisition and disposal. Core consumes a bounded, versioned
inventory and checked read results. Bind project, selector and exclusions,
membership and order, contents, acquisition method and limits. Recheck live
access on every use. Disclose which local changes are covered.

| Requested source | Required proof | Failure behavior |
|---|---|---|
| Fixed Git revision | Resolve a moving name once. Use one immutable tree and its matching bytes through a reviewed host capability | [Typed Git inspection](../../reference/shared-core/built-in-tools.md#git_inspect--read-only-typed-git) and a live file read cannot supply this proof. Refuse if the capability is unavailable |
| Workspace including edits | Review included files and exclusions. Use a qualified consistent snapshot or an explicitly supplied frozen set with its own identity and custody | A sequential copy of changing files can describe the resulting collection only. Hold a claim about one instant in the original workspace |
| Live worktree | Record observed versions and ranges. Recheck selection, membership and affected contents before use and publication | Report drift, re-evaluate affected claims and label the time span. Offer a fixed review for stronger claims |

Require at least one qualified immutable path for the release journey.
Enforce scope, confidentiality, links, denied paths, unsupported entries,
total bytes and cleanup even on cancellation. Pinning never authorizes
reading excluded content or introducing a new child tool.

Index each decision by its actual premises. Data edges identify consumed
versions. Decision edges capture branch predicates. Selection depends on
the candidate set, priority rule, ties and reservations. A resource edge
records competing claims on finite capacity. A change to an ordinary
permit wakes scheduling without invalidating a true observation. Authority
edges control use by recipient and purpose. An absence claim needs the
complete search domain, applicable filters, successful checks and revision.
A changed domain invalidates the absence even when no old item changed.

**Acceptance**

- [x] With two positions, one slot and one task-only choice, refuse a
  two-start promise. End the turn with an unclaimed choice and prove it
  cannot be used. Repeat with an eligible chat permission and revoke it
  between assignments. No second send can rely on the first decision.
- [x] Turkish and English controls cover negation, quoted requests, previews,
  fresh versus same reviewer, exact counts, maximum counts and bare scope
  requests. An explicit preview starts zero children.
- [x] Test 15, 16, 17 and 100 ordinary calls in a response and a later
  refusal after earlier success. No call from a rejected response dispatches.
  Earlier successful work remains available.
- [x] Exercise the [worker limit cases](#worker-limit-cases) and lower
  and higher overrides. Compare the resolved, displayed and enforced
  values. An impossible group fails before creating a child.
  A changed scope requires a new admission and leaves the original visible.
- [x] Compare a sequential diagnosis, mixed review and stable workflow with
  identical constraints. Explain different section choices locally. A
  single explicit reviewer cannot turn into a team. Count planning calls.
  Remove the independent check for the join and verify the proposer
  withdraws the unsupported split. Restore it and compare the alternatives
  at equal scope, including an eligible local computation.
- [x] Move a branch name, change an uncommitted file, replace a target with
  a link and deny a page of the inventory. Inspect the actual worker bytes
  against each source promise. Only a complete authorized search can prove
  absence. Withdrawal still blocks use of a frozen copy.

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
6. Compare individual tool rounds, one round of independent reads and,
   where supplied observations are sufficient, a host-prepared first
   request. Prepare only predetermined, authorized inputs. Apply the same
   tool policy, byte bounds, provenance, audience and freshness checks.
   Leave dependent reads sequential. Never prefetch a possible effect
   or work whose selection is undecided.
7. Coalesce equivalent immutable reads only where sharing is permitted.
   Match version, range, operation, scope, grant and independence rules.
   Keep separate consumer checks, cancellation and receipts. Bound cache
   lifetime and bytes per job. Index affected consumers for revalidation
   and retain the independent close in [H](#p27-h).

**Acceptance**

- [x] Run the same read and a prohibited action as root, catalog child,
  generated child, last-depth worker and workflow node. Compare the actual
  outgoing offer, dispatch log, result and verification. An unavailable
  delegate never becomes a model instruction to call it.
- [x] A clipped search, partial directory, changed file, zero matching tests
  and missing return cannot establish success. A deliberate second page can.
  Repeated empty reads terminate at an explicit bound. A productive
  uncapped search can continue beyond the same number of rounds.
- [x] Ask whether 10 passes a strict limit of 10. Locate the effective
  rule and run the [limit comparisons](#limit-comparisons), including
  the incomplete span. Change only the documentation to an inclusive
  limit. Report both sources and the disagreement at 10 without guessing
  intent. Change the active override, then an unrelated profile. Check
  exactly which answer changes. Repeat in English and Turkish, including
  a reversed verdict with the same numbers and a valid citation.
- [x] Refuse the same prohibited action through command, MCP, alternate
  spelling, reassignment and automatic follow-up. A queued automatic send,
  report or question answer cannot release a pause. A new deliberate user
  instruction can, subject to all other checks. Include one eligible
  dedicated inspection and the single-general-route recovery control.
  A simple deterministic check issues no unnecessary planning or review call.
- [x] In the [sizing exercise](#p27-f), a supplied-input comparison can
  use 200 single requests. It cannot qualify 1,000 required worker reads.
  Compare correctness, tokens, cost and latency as well as sends.
  A changed scope, grant or source before send blocks the prepared view.
- [x] Count physical reads, revalidations and logical checks separately
  at 20, 100 and 200 positions. A naive full rescan on every completion
  does 5 × (1 + … + 200) = 100,500 checks. For disjoint fixed inputs require
  work proportional to changed observations and their dependants plus the
  final scan. Cancel one co-reader and revoke another. Neither can affect
  the remaining eligible reader's result.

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
   approved decisions, rejected hypotheses with the evidence that ruled
   them out, open questions, remaining allowance and next safe action.
   Reopen a rejected hypothesis when its premise changes. Root also tracks
   obligations and assignments. The model proposes changes. The
   host validates owner, base revision, size and provenance before advancing
   the record. Never request or retain hidden reasoning. Start in bounded
   live memory without writing into the project.
7. Reserve space for unresolved contradictions and mandatory evidence before
   optional detail. Replace stale facts on revision and invalidate dependent
   claims. Expose a scoped fact through [2.7.J](#p27-j) only after review. At the
   record's limit, drop optional detail with an indication or hold. Close
   and dispose under [2.7.K](#p27-k). An operator can inspect what was eligible, what
   was sent and which requested checks actually happened.
8. Account for mandatory policy, project rules, role, method, assignment,
   task record, permitted facts and actual tool definitions separately.
   Track source, priority, version, bytes and tokens or a labelled estimate.
   Protect room for the next observation and answer. Drop redundant optional
   context first. Resolve conflicting procedures before selection. Evaluate
   one complementary method only after the single-skill pilot, with its own
   review, fit and effectiveness checks. A skill never adds authority.

**Acceptance**

- [x] Compare no guidance, eligible guidance and an irrelevant procedure
  using identical inputs where the guidance is optional. A required
  boundary test must have its own result.
  The presence of the skill in the request cannot satisfy that test.
- [x] Test nested rules, two same-named skills, mandatory companion removal,
  file replacement after consent, a changed model, an undersized window,
  a disabled memory source and a withdrawn recipient. Inspect the actual
  first and subsequent requests. No excluded text travels in any projection.
- [x] Touch a nested source mid-turn in Auto. Confirm the current capture
  stays fixed, a sibling can progress, the turn releases and the review
  becomes reachable. Edit the source before reload. Reject the old approval
  and invalidate only affected findings. Repeat with explicit withdrawal.
- [x] Interleave two sibling updates and a stale root update. Show independent
  records, reject the wrong owner, preserve unresolved facts through
  compaction and leave no unapproved project file or reusable grant.
- [x] For root and eligible workers compare no optional skill, an independently
  chosen correct skill and automatic selection on the same held-out tasks.
  Keep mandatory guidance in every arm. Include no-match, conflicting versions
  and an unavailable tool. Measure selection errors separately from method
  effectiveness, completed checks, cost and extra rounds. Remove optional
  context one layer at a time to measure its effect.
- [x] Compact after a failed hypothesis. Avoid repeating the same check
  while its inputs stand. Change one premise and allow the justified retry
  within the remaining budget. A sibling cannot read the rejected claim.
- [x] Complete the [first comparison](#first-comparison-across-both-entry-points)
  with one investigator. Move a decisive exception to the beginning,
  middle and end of otherwise equivalent input. Check its presence in
  the actual request separately from its correct use in the answer.
  Compare the required context alone, one relevant optional procedure
  and the same procedure with redundant permitted material. Repeat with
  persistent memory off. Inspect task facts, remaining questions and
  the next permitted check without exposing another role's private notes.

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
7. Bound question-capable admissions **before** they occupy live slots.
   Account for all residents that may ask, their ancestors, waiting frames
   and required relay turns. While independent work exists, reserve a
   feasible path for roles whose actual tool offer excludes questioning
   and further delegation. Reserve capture and dispatch as well as residency.
   If every eligible role can block or a slot is already occupied, expose
   the wait, timeout and remedy. Never promise progress on a held resource.
8. Keep fair rotation as the control. Within fair service compare the
   remaining critical path, number of released dependants, age, available
   resources, return backlog, nearest expiry and expected cost. Estimate
   downstream length from the admitted graph. Refresh affected paths on
   revision, bound estimation work and fall back to stable order when
   estimates are unreliable. A priority hint cannot bypass a hard limit.

An asking worker currently keeps its turn and live slot while its worker
clock pauses. The question has a separate timeout. Return a slot only
after a reviewed suspension protocol proves a safe checkpoint, releases
physical resources, bounds retained state and admits resumption once.
Evaluate direct host relay against the parent-model path only after the
[question decision](#decisions-before-implementation). Bind the exact
card, owner, turn, revision and expiry. Preserve skip and withdrawal.
Neither optimization is a prerequisite for honest bounded scheduling.

**Acceptance**

- [x] Six jobs on two slots finish and transfer while the root model is
  unavailable but holds no required permit. Repeated simultaneous claims
  produce exactly one initial dispatch per eligible assignment attempt. Reversing completion order preserves the required set.
- [x] At width one, each of B continuously eligible equal-cost branches
  receives service within B ordinary grants, including under new arrivals.
  Test unequal costs, slow branches, a saturated route and timed wake races.
- [x] Exercise ten sections of ten leaves. A resident lead and child under
  one live slot fail feasibility. Two live slots and one request slot can
  progress if both have a reserved return path. With one capture slot
  held by the lead, refuse the topology unless a safe alternative was
  admitted. Test depth exhaustion, nested cancellation and a cycle
  proposed while the last prerequisite is finishing.
- [x] Repeat with the root streaming on the sole shared request permit.
  The same-route worker must expose its bounded wait. Keep unrelated
  eligible work moving. Test release and cancellation through teardown.
  Silence without permit occupancy is a separate control.
- [x] At 200 positions, 20 live slots and four requests, reproduce 20
  blocked questioners, 180 pending and zero active requests in the
  unreserved control with adequate frame capacity. Show the limiting
  resource locally. In the mixed control reserve one slot for
  eligible independent work before admitting the first 19 questioners.
  Advance that work with the parent busy. Test all-question, one-slot,
  nested, timeout and late-answer cases. Count every resident until release.
- [x] Extend the [slow-consumer trial](../../analysis/agent-workflow-improvement/experiments-2026-12-29.md#compare-policies-under-a-controlled-bottleneck)
  with a long chain among short jobs, clustered and scattered slow items,
  reversed order and 1,000 seeded placements shared across policies.
  Compare arrival order, rotation, staggered starts and critical-path
  priority. Measure time until every branch starts, worst ready age, last
  delivery, missed deadlines and idle capacity. An earlier first result
  alone cannot change the default.
- [x] Offer 200 ready positions with four live places and two routes.
  Block the first route. No waiting descriptor constructs a session,
  prepares a private prompt or occupies a connection before its claim.
  Eligible work on the second route advances without moving the blocked
  work to a new recipient. Slow collection until the next return cannot
  fit, restore capacity and verify that work resumes exactly once.
  Measure peak constructed sessions, oldest wait and time to first
  verified finding alongside total completion time.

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
6. Before promising completion, walk feasible start orders with discovery,
   root work, mandatory and conditional starts, relay, repairs, independent
   review and close accounted separately. Forecast the balance **before
   each direct root launch** as well as the full bill. Include outstanding
   exposure once. Protect the minimum required work from optional spend.
   Show the base plan and the maximum approved contingency separately.
   Never count a reservation as a charge or use concurrency to escape
   the launch check. Recompute after settlement, retries, price changes,
   pauses and revisions. Keep workflow governance under [M](#p27-m).
7. Distinguish a proven bound, an estimate and an unknown cost or time.
   Decline an impossible hard promise. For a shortfall show the first
   blocked stage, verified work, remaining spendable amount, estimated
   shortfall where known, and options to review limits, narrow, inspect
   or stop. A forecast never authorizes a send or changes a cap.

**Sizing exercise** — In the controlled 200-worker case, five independent
reads in one tool round followed by an answer require 400 worker model
requests. One read per round followed by an answer requires 1,200. A
four-request window at an illustrative three seconds per request gives
lower bounds of 300 and 900 seconds of provider service respectively.
Add serial work, contention, rate limits and closing calls where applicable.
The fixture establishes counts. Measure durations separately. Batch only
independent reads within the existing response rules.

**Acceptance**

- [x] Match ledger entries to unique physical attempts across parents,
  nested workers, failed streams, cancellations, late settlement and repair.
  Race the final affordable send. Two claimants cannot spend the same balance.
  Replay the repaired fixture in isolation with 201 worker starts and 402 worker
  requests. Inject one known-safe physical retry to obtain 403 sends with
  the same start count. Reconcile actual charges independently of counts.
- [x] Replay identical slow, throttled and recovered traces against each
  fixed window and the candidate controller. No early retry, stale queued
  send or unverified price substitution is accepted. Record a turn that
  crosses its token cap in full and block the next governed turn. Test
  money separately with an unaffordable request that never leaves the host.
- [x] In two chats on a verified shared pool, inject a 429 with a 90-second
  reset while retries and new sends are pending. A capped hint alone cannot
  release the queue. With a verified reset, no affected request starts at
  60 seconds. At 90 seconds release at most one eligible probe. Expired
  requests stay expired. An unrelated pool can continue.
- [x] Run separate chats sharing a process and independent processes.
  Report actual scope. Demonstrate a bounded queue, timely cancellation,
  teardown and no leaked permit. Retain the fixed policy if gains are unclear.
- [x] With a `$10` root cap, zero other cost and serial direct workers at
  exactly `$0.0475` each, 200 would cost `$9.50`. After 190, `$9.025` is spent
  and start 191 is blocked. Predict the refusal before promising 200.
  Test one microcent below the 90% boundary, equality, concurrent
  settlements, nested spend, an unpriced close and a separately approved
  feasible plan. Keep the direct-launch rule scoped to its existing owner.
- [x] Reserve the final verification and close. Race an optional review
  against them, then raise the required cost mid-run. No optional grant
  consumes the protected amount. Report local evidence without a paid
  fallback when the revised close cannot be funded.
- [x] Compare a stronger eligible reviewer with one extra local check on
  the same disputed claim and budget. Show the proposed and actual model,
  effort, permitted audience and choice lifetime. A cheaper ineligible
  route remains excluded. Under the serial cost example above, compare
  caps of `$10.50` and `$10.51`. With `$9.4525` settled before start 200,
  only the latter clears the direct-launch check. Neither case changes
  the cap automatically or bypasses the physical send check.

<a id="p27-g"></a>

### 2.7.G — Keep every promised result usable until its real consumer

**Owners** — CLI delegation and core. **Requires** — [2.7.D](#p27-d), the
[first comparison](#first-comparison-across-both-entry-points), [2.7.F](#p27-f)
and the proof decision. Trace [delivery batches](../../../apps/cli/src/delegation/delivery-batch.ts),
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
   A notification only wakes the reader. While a handoff can still arrive
   or is outstanding, the active host must have an independent way to
   [reconcile it](#progress-without-notifications). A failed hold before
   enqueue needs its own disposition even with an empty inbox.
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
7. For each required handoff, work backwards from the last authorized
   use. Include queue delay, remaining waves, drain, human review, repair
   and synthesis where applicable. Compare the latest needed time against
   the earliest binding deadline. Recalculate remaining margin on waits,
   corrections and every dispatch. Hold threatened dependent work before
   more spend. Offer an eligible earlier use only if it satisfies the
   original consumer requirement. A later model cannot inherit that use.
8. For a group requiring longer use, seek explicit review of scope, count,
   assignment and evidence versions, named readers, purposes, consumption,
   withdrawal, review interval and repair rights. Separate permission to
   dispatch from permission to use results. A renewal is a fresh decision
   over eligible material. It cannot revive a withdrawn source. If no such
   profile is approved, narrow the promise or refuse the affected launch.

#### Progress without notifications

E owns the next wake and G owns the protected records. Before relying on
a notification, arrange a bounded check of the current generation for
outstanding reservations and committed handoffs. Keep a cursor over pending
work. Recheck the generation when going idle so a commit racing with sleep
cannot be missed. Coalesce checks per group. Bound pages and work per turn,
avoid busy polling and disarm when obligations settle or ownership ends.
A closed host follows [K](#p27-k).

Before the trial declare the maximum elapsed time from a committed return
to local reconciliation under the stated backlog and available service.
Budget for that delay before expiry. A consumer that cannot proceed must
surface a blocker within the bound. Recheck grants, deadlines and holds
before use. A wake cannot acknowledge a model delivery, renew a grant or
authorize another send.

#### Combined delivery limits

Use the [measured sets and replay](../../analysis/agent-workflow-improvement/delivery-boundaries-2026-12-30.md)
in both hosts. Give each synthetic report a unique prefix and suffix
around 900 characters. Run a second variant with five distinct local
file markers per worker. Release the same identities together, in groups
of eight and in reverse groups. Record actual batch membership. A release
group need not become one message.

At each boundary compare **sets**, including the union of new deliveries,
the final automatic request, the next ordinary summary request and local
inspection. Identify the first missing item, any lost exception and the
reason. Reproduce or explain the following controlled observations on
the chosen baseline. These are diagnostic cases. The required outcome
for the new path follows the promise made to the consumer.

| Controlled release | Failure to look for |
|---|---|
| 80 then 81 reports, eight at a time | The summary falls from 80 full reports to 73. Losing one old record can exclude an entire message |
| 100 reports, eight at a time | All 100 appear across requests, 84 in the final delivery request and 76 in the next summary |
| 200 reports, five file markers each, eight at a time in either order | 1,000 markers delivered across requests, 400 in the next summary. Both summaries contain 80 full reports but the two sets have no member in common |

Keep independent facts separately attributable before batching. Where
policy allows, rebuild a permitted view from the surviving originals.
An inseparable message or derivative retains every contributing restriction.
Never split restricted prose after the fact or weaken the [origin check](../../../packages/core/src/engine/session-evidence.ts).
An operator asking for a checked comparison may need only the exact
findings and accessible references. A promise to supply full reports to
a model requires the corresponding full deliveries.

#### Return expiry control

Use a virtual clock with 50 waves of four workers. Within a wave each worker
uses one request slot for successive equal-duration calls. All four finish
together. First model use of every result is at close. Isolate the 300-second
return limit by assuming no earlier deadline, consumption or eviction.
Time at the deadline is already too late. These are synthetic cases.

| Calls per worker | Seconds per call | Extra delay | Close in seconds | Expired returns |
|---|---|---|---:|---:|
| 2 | 3 | None | 300 | 0 |
| 2 | 3 | 6 seconds before close | 306 | 4 |
| 2 | 3.5 | None | 350 | 28 |
| 2 | 3 | 90 seconds after wave 25 | 390 | 60 |
| 6 | 3 | None | 900 | 132 |

**Storage exercise** — Use the [two-stage example](../../analysis/agent-workflow-improvement/coordination-2026-12-29.md#resource-ownership-prevents-deadlocks)
at 200 positions. At 512 bytes of index and 2 KiB of facts each, reserve
500 KiB. Four simultaneous 24 KiB captures add 96 KiB. Retaining all 200
original 24 KiB bodies instead requires 4,800 KiB for bodies alone. Measure
actual encoding, copies, object overhead, grants, contexts and histories
separately. Treat these as illustrative minimums, never production limits.

**Acceptance**

- [x] Re-run the [actual parent comparison](../../analysis/agent-workflow-improvement/experiments-2026-12-29.md#test-the-actual-parent-input)
  in both orders, a burst and a slow drain. Record exact membership at
  capture, delivery, final input and later summary. No first or last page
  silently disappears. Closing a result pane cannot acknowledge it.
- [x] Exercise [combined delivery limits](#combined-delivery-limits) at
  79, 80, 81, 82, 100, 199 and 200. At 81 compare release widths 1, 2,
  4 and 8. Isolate history eviction from expiry. Separately withdraw one
  source in the first, middle and last batch. Check the exact remaining
  eligible set and blocked derivatives. Repeat after compaction and with
  all notifications lost. Two inspections in opposite order must agree.
- [x] Test [progress without notifications](#progress-without-notifications)
  with an injected clock. Fill the return window, commit the final handoff
  as the collector sleeps and drop its notification. Repeat dropping all
  notifications. Keep local processing eligible, the parent silent and
  new starts fenced. Advance only the clock. Before inspection or any
  unrelated event, verify exact local membership and one disposition per
  handoff within the bound, zero new model sends and no duplicate release.
  Deliver a late duplicate. Repeat with a blocked reader and with expiry
  winning. Require the named hold or gap and no unauthorized use.
- [x] For 100 reports of 3,500 repeated characters plus an end marker,
  compare ASCII, Turkish, CJK and JSON-escaped quotes. Drain one batch per
  eight returns, then repeat with a full drain. Include an oversized single
  item. Account separately for failed holds, queue losses, clipping and
  absent tails. Pause producers before a promised return can be lost.
- [x] Test 255, 256 and 257 distinct contributions and the last free
  combination at 4,096. Build the same eligible set in different orders
  and group sizes. Measure intermediate combinations. Reuse an existing
  scope at capacity and refuse an unrepresentable new one. Compare any
  bulk calculation with the full restriction set for every recipient.
- [x] In Auto and Accept Edits, verify automatic returns, explicit report
  attachments and adaptive work use Ask at most. Keep Plan in Plan and
  ignore standing grants on protected turns. Check the next ordinary user
  turn separately. A report cannot supply a new approval.
- [x] Feed a chat-only Web or MCP receipt into a derived brief, scratchpad,
  peer message and workflow proposal. Include local stdio errors, range
  references, compaction and reopened memory. A worker choice or a summary
  cannot widen the audience. Verify permitted chat use and a clean
  independent input as controls under the [origin rules](../../reference/contracts/delegation-io.md#status-and-control).
- [x] Test an oversize final byte, missing destination, stale receipt,
  interrupted transfer and grant exhaustion. Ownership is continuous
  through each transition. Hold, refuse or identify the affected gap.
- [x] Use a virtual clock immediately before and at return expiry, then
  after 15 minutes with a blocked parent and more than 80 retired workers.
  Under existing task permission, expiry blocks model use. In a separately
  approved long-lived profile verify the first report survives detail
  eviction, then withdraw its source and verify all derived uses fail.
- [x] Block the parent until capacity fills. Prove bounded resident bytes,
  progress after release and independent stop. A terminal child status
  alone never marks a required observation delivered.
- [x] Reproduce every [expiry count](#return-expiry-control) with the
  isolated clock. In admission tests block impossible promises before
  launch. Inject the same delays unexpectedly at runtime and identify the
  first affected recipients. Repeat with an earlier worker deadline, an
  independent review window and withdrawal during repair. No timer,
  acknowledgement or operator pause extends the grant.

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
6. Track the exact rule and versioned evidence for selecting, skipping and
   displacing work. Invalidate the decision before publishing any new view.
   Re-evaluate the [affected dependencies](#source-and-dependency-checks),
   including competing sections and negative findings. Recompute allocation
   independently at close. Retain still-valid observations and history.
   Admission to the current required set is a separate check. Never refund
   a start, erase a finding or reassign a receipt to another occurrence.
7. Separate targeted confirmation, blind audits and mandatory high-impact
   verification. Fix the blind sampling rule, seed, strata, audience, size
   and reserves before seeing verdicts. Draw from the full eligible set,
   keep assignments independent of outcome and score missed issues among
   apparently clean cases after commitment. A failed sample triggers a
   bounded escalation decision. It cannot certify unsampled work. No sample
   replaces a mandatory check or silently uses a conditional start.

#### Verifying coverage at both scales

The existing [review deliverable](../../../packages/core/src/engine/deliverable.ts)
bounds a single list by the [node ceiling](../../../packages/core/src/limits.ts).
Five observation identities per position reach 500 at 100 positions and
1,000 at 200. Keep this guard. Verify each position against its frozen
requirements, then independently check the complete set of positions
against the accepted inventory. Recompute from the original observations
at close. A child total or a page total cannot prove either level.

Keep each finding traceable to its observations and contrary evidence.
Check the union of applicable restrictions for any combined result.
Positions, observations and distinct contributors are different counts.
Paging must preserve all three and cannot grant a larger audience.
Use the same pure comparison where chat and an authored workflow have
the same objective. Each engine retains its own execution and failure rules.

Show separately what was observed, what a deterministic check established,
what a reviewer inferred and what the person accepted as an exception.
An accepted exception leaves the underlying discrepancy intact.

#### Selective repair trial

In a separate 100-position control require a definite answer per position.
Start with positions 1–96 supported. Omit one required observation from
each of 97–99 in the submitted reports. Only 97 has an eligible original
in local storage. Positions 98 and 99 require new reads. Give position 100
two conflicting current sources. Show exactly four unresolved positions.
Freeze the criteria that can settle the dispute. Use fresh copies for
refusal, unchanged inputs and each invalidation control.

| Choice or change | Expected result |
|---|---|
| Inspect and decline further work | Preserve 96, explain the three gaps and the dispute. No paid sends or implied partial acceptance |
| Repair only the missing evidence | With eligible incremental reuse recover one existing observation locally and acquire the other two through approved reads. Show 99 supported and one dispute. Under a fresh-attempt rule repeat only the three affected assignments |
| After the three repairs, approve an independent check | Give a fresh reviewer the eligible original sources. With a decisive source verify all 100. With an inconclusive check retain 99 and the dispute. Record any additional starts and charges |
| Change a premise during repair | Invalidate the affected evidence and dependent selections before use. Reject superseded returns. Preserve unaffected results and all actual usage |

For the last row, require current evidence and let only 42 and 97 depend
on the same source. Pause the repair of 97 before committing its local
result. In separate trials replace the required source version, withdraw
the consumer's access to that source or correct a shared decision used
by both positions. Each change makes both positions ineligible pending
revalidation. Before further repair, require exactly 95 supported positions,
four gaps (42 and 97–99) and the dispute at 100. Invalidate their dependent
summary and any outstanding offer based on the old set. Compare with a
full independent calculation. Reject the late result for 97. A new source
version needs reviewed scope. Withdrawal keeps the affected evidence
unavailable. With a corrected decision, reuse still-eligible original
observations and recompute the affected conclusions locally where possible.

The independent check is a targeted review. Keep it separate from the
blind sample. Use controlled schedules here and repeat the operator
journey at the authorized 100-position pilot.

**Acceptance**

- [x] Test single lists of 499, 500, 501 and 1,000 distinct valid IDs.
  Under the current guard only the first two fit. Verify all 1,000
  observations through the [two checks](#verifying-coverage-at-both-scales).
  Remove one ID on a page and repeat another on a different page. With
  1,000 entries require 999 distinct expected observations, 199 fully
  supported positions and the exact gap. Reject a foreign position too.
- [x] Run every [selective repair](#selective-repair-trial) choice.
  Repeated inspection, duplicate reports and a denied repair leave the
  required set intact. Require zero restarts of unaffected positions
  (96 in the stable case, 95 initially supported after invalidation).
  No stale conclusion can survive by meeting a count target.
  Repeat the [six-position repair](#first-integrated-test) before leaving
  M2.7-2. Require the specific admission decision for its seventh start.
- [x] Port the [reduction controls](../../analysis/agent-workflow-improvement/reduction-trial-2026-12-29.md#experiment). Omit each
  of 500 observations and duplicate another. Expect 499 keys, 99 complete
  rows and recovery only with the correct current fact. Move the sole 21
  versus 12 difference through 100 rows and three orders. Keep all 300
  expected exception sets.
- [x] Return four of five checks from attempt A and only the fifth from B.
  Reject completion under a fresh whole-assignment rule. Accept a combined
  result only in the explicit incremental-reuse control with current
  sources. Under the fresh rule require five current reads from one attempt.
- [x] Check 1 second against 1,000 milliseconds, strict versus inclusive
  limits, reversed attribution, stale documentation, conflicting sources
  and unsupported claims with valid references. A well-formed report alone
  fails the semantic test.
- [x] Start with 100 supported scripted reports numbered 1–100. Every
  tenth source requires `< 10` and its probe is exactly 10. Include correct
  examples of both rules at 9, 10 and 11 in the other 90. Change only
  reports 10, 20, …, 100 to claim `<= 10` and pass. Preserve their real
  references and vary span location and arrival order. All 100 pass
  structure. Independently reject exactly those ten using the
  [source rules](#limit-comparisons). Restore the claims and verify all
  100. This check needs no model or authored workflow.
- [x] Add a file, remove one, and edit the first input while the last
  input is being rechecked. Verify the immutable control retains its
  original inventory and content. A live scan cannot assert atomic
  release-wide currency, even when every individual recheck succeeded.
- [x] Change or withdraw one source during synthesis. No stale result is
  accepted. Only affected conclusions lose support. A repeated commit
  cannot create a second accepted answer or another charge.
- [x] In three sections with three comparisons each, reserve one recheck
  per section, then redistribute spare slots in section and entry order.
  For all 512 mismatch patterns flip each of nine bits separately. Compare
  incremental selection with an independent full allocation across 4,608
  directed changes. Exactly 900 alter another section's selected set, 450
  removing a selection there. Hand the fixture to I for the separate
  [incomplete cases](#selection-with-missing-inputs).
- [x] Seed three missed discrepancies among 140 apparently clean results
  alongside 20 reported ones. Confirming all 20 cannot establish recall.
  Include a fixed blind sample that catches an error and one that misses
  all three. Score both against all 23. With no extra approved capacity
  show the missing audit or hold required work. Record false alarms too.
  For a separate sensitivity calculation, sampling 20 uniformly from
  those 140 without replacement misses all three with probability
  `C(137,20) / C(140,20)`, about 62.75%, even with perfect detection.
  This retrospective calculation cannot qualify a blind review.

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
   it. Reuse H's [narrow repair decision](#first-integrated-test) only
   for its approved case. Activating other named work on verified facts
   requires its own pre-admitted conditional rule and an explicit decision
   for the group profile. Other suggestions go to the root.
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
6. Where grouping is flexible, start with a small admitted sample of
   real obligations. Include its cost and count its valid results once.
   Measure duration, input overlap, tool rounds, window pressure, errors,
   communication and verification work. Let the root propose a different
   batch size for pending positions only when the expected gain exceeds
   the cost of revision. Cap revisions and require new evidence before
   reversing one. The host rejects a change that loses a required fresh
   reader, mixes incompatible audiences or leaves no feasible close.

#### Selection with missing inputs

Use the [release rule](#a-release-review-that-must-work-end-to-end).
A complete section may use its reserved first check. Until every section
has settled its selection, keep spare allowances unassigned. Show which
section is waiting, the missing evidence, remaining time and unaffected
work. At the deadline disclose the gap and undecided targets. No late
activation or silent reduction in scope is permitted.

Extend H's three-section control with `?` for an unknown comparison, `0`
for agreement and `1` for a mismatch. Enumerate the 19,171 incomplete
patterns (`3^9 − 2^9`). For each pattern complete every unknown in both
ways and intersect the independently allocated target sets across all
completions. Consider only sections already complete in the pattern.

| Pattern | What the checker must distinguish |
|---|---|
| `110 / 1?? / 00?` | Treating unknowns as agreements selects A's second difference too soon. A later difference in C can displace it |
| `000 / 00? / 011` | Both differences in C survive every completion. The initial policy still waits to spend the spare allowance |

**Acceptance**

- [x] Across 261,632 completions, treating unknowns as agreements gives
  an unsafe selection in a complete section in 3,378 patterns. Only 264
  patterns have an additional selection guaranteed beyond the completed
  sections' first checks. Compare actual selection with the conservative
  policy above, including reversed arrivals, timeout and withdrawal.
  Measure waiting time separately. The counts describe this finite
  exercise and confer no permission to start early.
- [x] Reproduce the [team fixture](../../analysis/agent-workflow-improvement/team-trial-2026-12-29.md) with actual receipts.
  Compare ten and twenty sections, no differences, twenty differences and
  twenty-one differences. Exceeding the conditional allowance creates a
  visible decision without omitting the extra difference. Test clustered
  and dispersed exceptions with both completion orders. Require the same
  selected targets and exact uncovered set. These variants extend the
  scripted fixture, which assumes one difference per section.
- [x] Remove a mandatory input before admission. Reject the infeasible
  group with zero starts. Contrast this with a fifth read that fails after
  launch. Only the latter must reproduce the 199-start intermediate state.
- [x] Run steps 1–5 of the [release journey](#a-release-review-that-must-work-end-to-end)
  with controlled providers and actual host receipts. Step 6 belongs to
  [2.7.M](#p27-m). Packaged scale qualification belongs to [2.7.O](#p27-o).
  Under the 200-start cap refuse the combined repair plan before consuming
  its last start. After approval account for 201 attempts and 1,000 current
  observations. Distinguish the 900 distinct original files from repeated
  observations in the clean fixture.
- [x] Reject duplicate or stale revisions, cyclic splits and a proposed
  replacement that loses independence. Race a revision against cancellation,
  an operator answer and an in-flight report. Keep one authoritative outcome.
- [x] For the same 200 checks compare one investigator, 10 groups of 20,
  40 groups of five and 200 fresh workers where feasible. Change the
  overlap after the sample. Verify exact remaining membership, per-item
  evidence and accounting through an accepted, declined and stale regrouping.
  Only 200 distinct fresh workers satisfy the explicit independence case.
- [x] In the [release review](#a-release-review-that-must-work-end-to-end)
  give A two mismatches, B none and the other 18 one each. A initially
  gets B's spare slot. Correct B to one. Its first mismatch now takes
  priority over A's second. Repeat before, during and after A's second
  dispatch. Recompute the 21 targets and 20 selections. Preserve eligible
  completed checks under their true identities. Show displaced, already
  checked and uncovered work separately. If A's second slot was already
  spent, B still needs a new start even when its priority is clear. Hold
  any additional start beyond the approved total for review. Never infer
  full coverage from the allocation alone.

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
7. Distinguish a hypothesis, observed fact, verified finding, dispute,
   invalidation and expiry. Keep the verification method separate from
   current permission. Track common origins, unique downstream obligations
   and affected conclusions locally. A hypothesis can direct investigation
   but cannot satisfy a check. Require stronger independent evidence before
   releasing a high-impact premise under the risk rule fixed in H. Record
   contrary evidence even if many readers repeat the same claim.
8. For shared behavior, propose a scoped decision with its version,
   exceptions, sources, expected examples, counterexample, responsible
   owner and tests. Check the evidence before owner acceptance. Record
   which eligible consumers applied that version. Verify each promised
   behavior on the integrated result before closing it. Receipt, agreement
   and implementation are separate. A correction reopens affected checks.
   Keep this record in the host's authorized views. No peer can grant
   access, publish a change or forward another worker's message.

**Acceptance**

- [x] Pilot one publisher, two permitted readers and one blind reviewer.
  A blocked parent does not delay the two eligible readers. Withhold the
  blind opinion until commitment. Test a targeted recheck as a distinct case.
- [x] Give 99 reports one common source and one report a contrary
  independent measurement. Preserve both origins and the dissent in
  either order. Correct a shared unit from seconds to minutes. Reopen
  both readers' affected conclusions. Keep the blind reviewer isolated
  throughout. If its own original source changes, revalidate that source
  separately without revealing the correction or the other verdicts.
- [x] At matched extra budget compare private revision, a fresh independent
  review, a directed challenge and an owner relay. Commit each initial
  verdict first. Count wrong-to-right changes, right-to-wrong changes
  and agreement without new support. Apply the [promotion criteria](#promotion-criteria)
  for each proposed workload and exchange policy separately. Pair with
  the same team with exchange disabled, including a planted common error
  and a useful independent correction. Report the number of dependants
  exposed before correction, remaining errors and time until affected
  results are marked stale. A pooled gain cannot qualify a losing workload.
  Retain independent work if a benefit is unproven. An audience violation
  blocks promotion.
- [x] After separate audience and capacity review, run the
  [20-section routing control](../../analysis/agent-workflow-improvement/directed-communication-2026-12-29.md#a-routing-experiment).
  For 21 versions expect 168 targeted deliveries, 189 relay hops and 4,179
  simulated broadcast attempts. Keep the broad comparison synthetic.
  With reader 74 withdrawn expect 167 directed deliveries, one missing
  current consumer and no disclosure to a blind reviewer.
- [x] Replay duplicates, a late older fact, cross-root addressing, expiry,
  concurrent edits, a feedback cycle and a full queue. Inspect actual
  recipient requests. No content crosses an ineligible edge, including
  through summaries. Measure useful corrections per added token and delay.
- [x] Introduce a false premise with eight readers and 64 downstream
  conclusions. Use dependency tracking without forwarding peer content.
  Count one originating error. Block high-impact use without the required
  check. In a correction control invalidate the exact affected set and
  keep unrelated views usable even if one reader cannot receive the fix.
- [x] In the worker-limit fixture let a consumer acknowledge the rule but
  ignore the project limit of four when the operator explicitly chose
  zero. The [integrated check](#p27-n) must fail. Change the exception
  after acceptance and reject the old verification against the new rule.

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
2. Apply the [selected control](#controls-during-work) at the authority
   that owns each dispatch. Continue capture and settlement. On an explicit
   branch or group stop, fence admission first, remove queued sends, resolve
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

#### Recovery levels

Declare the supported level **before** accepting a job, including storage
location, confidentiality, retention, removal, available offline actions
and what a crash can lose. Existing [local history](../../decisions/0050-cli-history-db-at-rest-posture.md)
is unencrypted. Require a reviewed storage and consent decision for any
additional content. Minimize what survives. Never persist a live grant.

| Level | What the operator can rely on | Qualification |
|---|---|---|
| 1 · Live work | While the host lives, inspect, steer and stop. After exit, show authorized existing history and accounting with explicit gaps | Early or restricted pilots only for large jobs |
| 2 · Recoverable results | After restart, inspect the eligible committed evidence, coverage, versions, gaps and cost through the approved review window. New work requires new admission | Required for general availability at 100 and 200 and for phase exit at both sizes |
| 3 · Resumable work | Continue the remaining work from an owned checkpoint after reconciliation, fresh validation and authorization | Separate optional group qualification. Existing workflow checkpoint obligations remain in force |

For level 2 commit the minimum promised evidence, index and disposition
before acknowledging durable capture. Distinguish captured in memory from
recoverable on disk. Refuse a durability promise without storage or consent.
If storage fails mid-job, fence affected starts, expose any uncommitted gap
and offer permitted inspection. On reopen validate identity, supported
reader, integrity, retention, visibility and current local access before
display. A historical observation cannot prove current source freshness.
Reconcile charges separately even when content is removed or unreadable.

**Acceptance**

- [x] Inject termination at each durable transition. Reopen twice. Verify
  no duplicate send, orphaned charge, resumed grant, apparent success from
  missing data or accidental owner reassignment. An earlier paid action
  stays attributable after the content becomes unreadable.
- [x] Stop one of two active roots during a question and during a stream.
  Unrelated work finishes. The final accounting includes late settlement
  exactly once. Check temporary storage, descriptors and outstanding timers.
- [x] Exercise deletion with a concurrent reader, changed policy, failed
  migration and interrupted cleanup. A second cleanup is safe. Ineligible
  content stays absent from history, export, summaries and subsequent sends.
- [x] Terminate after 186 of 200 positions are durably supported, with
  14 unstarted. On a level 2 profile recover exactly those 186 while
  eligible, identify the 14 and make zero sends on reopen. Repeat at the
  acknowledgement boundary, after expiry, with one corrupt record and
  after selective deletion. Distinguish intentional withholding from loss.
  A level 3 trial must also fence a second owner and avoid redoing the 186.
- [x] Repeat the [repair trial](#selective-repair-trial) at level 2.
  In the stable incremental case reopen before repair and after restoring
  97. Verify 96 then 97 supported, gaps at 98 and 99 after correction,
  the dispute at 100 and any unresolved cost. In a separate copy revoke
  the shared source after restoring 97. Reopen with 95 supported and the
  exact four gaps. Neither the cached summary nor a billing record can
  restore the removed content. Opening either view sends nothing.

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
6. Lead with the user's job. Show verified versus required, conditional
   work still undecided, time elapsed, a qualified remaining estimate or
   unknown, actual spend and exposure, top blocker and how many checks it
   affects. Prefer the next safe action over a list of workers. Separate a
   change to the denominator from progress. Keep every attempt reachable.

#### What the operator sees first

Use one trusted view in both hosts. Keep the current goal, verified work,
main blocker, spend and next safe action visible before the worker list.
Expand a finding to its source, applicable rule, attempt, competing evidence
and remaining uncertainty. Keep the distinction between an agent's proposed
answer and the host's verified state when text is shortened.

| Moment | First view | Inspect before acting |
|---|---|---|
| Before the release review | 180 planned, up to 20 conditional checks, four concurrent workers in this example | Why parallel work helps, who receives which data, limits and unknown charges |
| Fifth read fails | Show the affected section and missing read immediately. Show actual starts, running work, supported positions and blocked selections | Distinguish remaining scheduled work from a possible replacement. Keep independent work moving |
| Unaffected work finishes in the release example | 198 supported, one gap, one conditional target undecided. 199 of 200 starts spent | Two starts remain necessary if repair succeeds. One is still available. Explain the shortfall of one |
| Before approving repair | Show the replacement and conditional check, preserved work, additional allowance, cost range, deadline and recipients | Revalidate the offer against the current revision and balance. A changed quote requires a new decision |
| Repair is declined | Five supported in the [small group](#first-integrated-test) or 96 in the [selective repair trial](#selective-repair-trial) | Inspect usable results, request a narrower outcome or stop. Dismissal never accepts a partial answer |
| Prepare a repeat | Three supplied pairs are portable. Discovery and dynamic review selection remain outside this procedure | Inspect what was tested, what a substitute supplied and what still needs a live decision |

Test the same failure early, midway and last. For the early trace finish
four source checks and start four dependent comparisons. In the test
harness hold the next claim and settle one comparison with the gap while
the other three are running. Expect eight starts, four supported positions,
three running and one gap. Release the test barrier independently of the
view. Production dispatch never waits for rendering or inspection. Compare
each later view with the actual ledger, including when a decision card is
open. Present forecasts separately. If other failures or scope changes
arise, recalculate the remaining work before quoting a repair.

As soon as one finding is independently verified and eligible for this
viewer, make it inspectable with its sources, remaining scope and current
revision. A critical finding must be reachable from the first view while
other sections run. Show what is still provisional. On correction replace
the affected status before presenting further conclusions. On withdrawal
remove access to the underlying material. Preserve a safe explanation
where permitted. A partial view never commits a partial answer.

#### Controls during work

Expose distinct local actions with an explicit target and acknowledgement.
Interpret natural language as a proposed change when scope is ambiguous.
Never require a model turn to stop work or spending. These are group
controls. Preserve the existing owners for a workflow run and for a
parent-turn interrupt under [2.6.N](phase-2.6-conversational-authoring.md#background-work-in-chat-ui-proposal).

| Intent | What must happen | What can still happen |
|---|---|---|
| Inspect | Read the current permitted view locally | No model call or delivery acknowledgement from viewing |
| Pause new agents | Block new sessions, including replacements and descendants | Existing authorized loops can still spend. Disclose this before selection |
| Pause spending | Fence new potentially chargeable dispatches for the selected job, including queued calls, continuations, retries, fallback, review, compaction and close. Hold unknown prices too | Already sent requests can settle and incur costs. Local inspection, capture and accounting continue |
| Pause a branch | Hold its new starts and further sends at safe boundaries. Show overlapping dependencies | Already sent work settles. Eligible siblings proceed |
| Stop a branch | Cancel the selected branch and its owned descendants. Mark blocked dependants | Shared prerequisites still needed by others keep their proper owner |
| Stop all work on this job | Fence and cancel the group, including pending dispatch, questions and synthesis | Reconcile outstanding operations. Other jobs keep their own controls |

On resume recheck every applicable hold, grant, deadline, reservation and
version. Do not extend clocks or replay an uncertain send. If a suspended
loop cannot resume safely, show an interrupted attempt and offer a newly
admitted alternative. Stopping only the parent turn must preserve eligible
independent work. Closing a detail view cancels nothing.

For a priority change, added scope, new independent reviewer or removal,
preview the affected revision with preserved work, retired pending items,
new starts, invalidated findings, recipients, cost and time difference.
Show uncertain estimates as such. Let the operator inspect, apply or cancel.
Route changes through [I](#p27-i). Keep priority within fair service.
Reject a stale confirmation and refresh the difference.

**Acceptance**

- [x] Run the same complete, disputed, stopped, failed synthesis and approved
  partial cases in Home and standalone chat. At 80 × 24, after resize and
  with long Turkish or English labels, all critical decisions remain
  available by keyboard. Use text equivalents and bounded announcements.
- [x] Exercise the [first views](#what-the-operator-sees-first) at narrow
  width without color for all three failure times. Verify live counts,
  settled counts and the proposed additional allowance independently.
  Navigate from the gap to its evidence, return to
  the same selection after reordering and open the cost difference with
  zero approvals or new sends. Announce new decisions without reading
  every progress event. Verify the actual remaining work after refusal.
- [x] In controlled runs of 200 independent positions, hold one unrelated
  branch open. Release the critical finding first, 100th and last among
  the other 199. Inspect it without a parent turn, then correct or withdraw
  it with the detail view open. Verify focus, announcement, invalidation
  and the [progress measurements](#progress-measurements) in both hosts.
  Release the held branch and verify the final state. O owns packaged
  qualification.
- [x] Present identical questions from two workers. Do not guess an owner.
  Withdraw one between display and submission. A stale card cannot answer
  the surviving question. Require a newly matched card. Test a timeout
  while the parent is busy and keep unrelated branches moving.
- [x] Race two questions, an approval, a withdrawn selection and background
  completions during editing. No lost draft, wrong answer, stale approval,
  leaked excerpt or extra model request from inspection.
- [ ] Exercise keyboard control in both renderers. Test screen-reader
  navigation and announcements on the [inline renderer](../../reference/cli/accessibility.md#the-escape-hatch--the-inline-renderer)
  with `--no-alt-screen` in Home and standalone chat. Verify narrow output,
  trusted status against hostile display text and old machine consumers. A user
  can find a missing position without opening 200 agent conversations.
- [x] Pause documentation, prioritize a package, add tests to scope and
  request a blind review. Cancel one proposal and accept another while
  deliveries arrive. Compare the preview, committed revision and actual
  requests. The user's draft, prior result and cumulative cost survive.
- [x] Race each control with a queued retry, an active stream, an automatic
  child request and a closing call. From the acknowledged spending fence
  to authorized release require zero new potentially charged sends.
  Resume a branch under a wider hold and verify it stays blocked. Distinguish
  parent interrupt, group stop and late billing in both hosts.

<a id="p27-m"></a>

### 2.7.M — Design, test, operate and improve repeatable workflows

**Owners** — Authoring, core, CLI, shared, LLM and DB. **Requires** —
[2.7.L](#p27-l) for the integrated experience, [2.6.P](#dependencies-and-phase-ownership)
for authored composition and independent qualification for each launch
profile. Use [workflow design](../../analysis/agent-workflow-improvement/workflows-2026-12-29.md),
[generated validation](../../../packages/authoring/src/generated.ts),
[adaptive snapshots](../../../packages/authoring/src/adaptive-workflow.ts)
and the [export serializer](../../../packages/core/src/export/serializer.ts).

Use one procedure throughout the [release-to-release journey](#a-workflow-that-survives-the-next-release).
Start with A's [first comparison](#first-comparison-across-both-entry-points).
Reuse that fixture and its counterexamples in the integrated authoring
experience. Deliver the following stages in order. Qualify
each additional producer against the same applicable cases. A rehearsal
cannot activate a launch path.

| Stage | Owner and deliverable | Proof before advancing |
|---|---|---|
| [M1](#m1-define-the-repeatable-outcome) | Authoring and CLI map the goal to inputs, decisions, proof and exclusions | Every obligation has a check or an accepted change of scope |
| [M2](#m2-review-the-effective-graph) | Core and authoring expose what would actually execute | A valid graph that discards a required value fails the goal check |
| [M3](#m3-rehearse-and-save) | CLI and authoring run controlled examples and publish reviewed artifacts | A changed or unapproved artifact cannot inherit a test result |
| [M4](#m4-launch-and-observe) | Core, LLM and CLI execute and explain each branch | Expected routes, tools, gates, outputs, time and spend match observation |
| [M5](#m5-resolve-decisions-and-recover) | Core, DB and CLI reconcile ownership, decisions and interrupted work | One eligible continuation with no duplicated charge or effect |
| [M6](#m6-compare-runs-and-improve-the-procedure) | Authoring and CLI explain differences and test a smaller candidate | Evidence, coverage and effects survive a fresh run on changed inputs |

#### Model-backed workflow control

In addition to the numeric control, supply two short release descriptions
as inert test inputs to an ordinary authored graph. One describes a
documented limit, the other the observed limit. Each reader extracts
subject, active profile, comparison operator, value, unit and a supporting
span from its own input. Check the operator and its scope against that
source before comparing the two rules. Apply the [limit comparisons](#limit-comparisons)
after justified unit conversion.
Use the graph below as a decision flow. The [run plan](../../reference/shared-core/run-plan.md)
governs the executable edges. The higher-risk actions stay out of this test.

```mermaid
flowchart TD
    I["Reviewed input pair"] --> A["Extract the documented limit"]
    I --> B["Extract the observed limit"]
    A --> VA["Validate against the first input"]
    B --> VB["Validate against the second input"]
    VA --> J["Join by producer and check identity"]
    VB --> J
    J --> Q{"Comparable and supported?"}
    Q -->|No| G["Explain the evidence gap"]
    Q -->|Yes| C{"Same effective limit?"}
    C -->|Yes| E["Agreement with both sources"]
    C -->|No| H["Ask for a review decision"]
    H --> D["Preserve the discrepancy and the decision"]
```

Reject structurally invalid output under normal node rules. For a valid
record with an unsupported span, test the explicit gap path. Verify the
output against the supplied source independently of the reader. A human
decision can accept an exception without changing the observed values.
Test equal durations in different units, a confirmed difference, a claim
with the wrong source, and a default compared to a distinct override.
With identical values and units, require agreement for identical rules
and the review route for strict versus inclusive in either direction.
Strip the operator from the source or return a number-only span. Require
the gap route for structurally valid but unsupported evidence. Also forge
one operator to make different rules appear equal while keeping both full,
authentic spans. Require a gap at the faulty reader. Restore the operator
and expect review. A missing required output field follows the node's
validation failure path.
Inspect the actual serialized requests for cross-branch disclosure.
Only claim independent review where the destination can enforce it.
Keep this authored control separate from restricted generated profiles.

#### M1 Define the repeatable outcome

Start with a blank procedure, an existing file or an accepted investigation.
Ask which decision should be repeatable, what changes each time, what is
required versus optional, what requires a person and what must never run.
Show a concrete example of a passing and a failing outcome. Use a local
draft until the operator requests a write. Make any model-assisted drafting
an explicit, separately accounted operation.

| Entry | Available next action | Boundary to preserve |
|---|---|---|
| Authored file or new procedure | Review the effective graph in its declaring directory and propose a revision | Keep ordinary file compatibility and the [authored preflight](../../reference/contracts/workflow-yaml-spec.md#authored-workflow-pre-flight) |
| Conversation | Offer a procedure review separately from a [session export](../../reference/contracts/agent-session-spec.md#export-to-workflow) | Preserve the scaffold's conversation warning, export identity and origin restrictions |
| Adaptive work | Check the exact eligible occurrences, dependencies, tool scope and model intent against the fixed projection | Name the unrepresentable choices. Never freeze yesterday's branch selection as tomorrow's policy |
| Generated work | Distinguish a read-only inline run, a reviewed write and a saved-name request under [ADR-0204](../../decisions/0204-a-model-authors-a-workflow-but-the-person-confirms-its-run.md) | Keep the parent's foreground lifetime, restrictions and accounting for inline execution. A queued request still needs a supported launch view |
| Marked private or library work | Check source, receipt, producer and supported profile before offering an action | Preserve provenance through copies and moves. An unavailable action stays unavailable |

For each promised output trace backwards to the checked value, producer,
original input, selector, comparison and any review. Include expected
multiplicity, units, exclusions, negative cases and behavior on failure.
Classify the result as ready for review, missing specific inputs or needing
live work. Preserve the draft across correction. Offer a narrower procedure
only with an explicit difference and acceptance.

Mark any reliance on project guidance, a skill, private scratchpad or
shared fact. An eligible, independently reviewed rule may become an explicit
check or a fresh required input. Validate that it still has the same effect
on both positive and negative cases. Never import a chat's implicit context
into a node. Keep the result live when a necessary boundary cannot travel.

#### M2 Review the effective graph

Use the [authoring validator](../../../packages/authoring/src/validation.ts)
and [run plan](../../reference/shared-core/run-plan.md) to produce one
read-only preview for authoring and launch. Distinguish static checks,
runtime checks and facts still unknown. Preview performs no execution,
credential lookup, model call, tool dispatch, remote discovery or target
write. Identify the first unsafe assumption and affected outputs.

1. Show effective inputs, defaults, missing values, declared sensitive
   slots, source selection and destinations without revealing secrets.
   Resolve approved references relative to the actual file. Include inline
   definitions, inherited model intent, fallback eligibility, tool narrowing,
   output validation and the current host's restrictions. Keep temporary
   deployment choices and ambient chat context out of the definition.
2. Show the graph by stage and dependency. Distinguish control edges,
   value producers and data references. Identify independent branches,
   why each join waits and which values it retains. Check reachable paths,
   condition alternatives, skipped producers, duplicate identities and
   collisions. Preserve [ancestor-only visibility](../../decisions/0093-an-expression-sees-only-what-it-is-ordered-after.md).
   If dynamic access prevents proof, show uncertainty and require a test
   or a narrower claim. Parsing alone does not evaluate an expression.
   For each material output identify the expected input fields, the
   fields the producer reads where known and which decisions should change
   when each input changes. Separate data origin from execution order and
   recipient permission. A label alone provides no evidence of origin.
3. Highlight destructive merges, positional comparisons after a skip,
   missing required outputs, implicit defaults, unit mismatches and a gate
   whose rejection would still reach an effect. Trace an example through
   the selected path. Block the corresponding claim of equivalence.
   Keep intentional selection and historical graph execution semantics.
4. Show estimated critical path, eligible parallel width, graph size,
   dispatch and output bounds, retry and fallback exposure, required human
   waits and priced versus unpriced work. Check the [admission ceilings](../../reference/contracts/workflow-yaml-spec.md#admission-ceilings)
   including implicit edges, and [runtime limits](../../reference/contracts/workflow-yaml-spec.md#runtime-limits).
   Do not translate a 200-session request into a graph beyond its limits.
   Test both cumulative state and the next join. For ordinary serialized
   outputs, 200 × 24 KiB exceeds the 4 MiB state limit. Even at 2 KiB
   each, a join copying all 200 bodies would exceed 256 KiB. Flag a known
   breach before offering an equivalent conversion. Label estimates and
   retain runtime checks when the size is unknown.
5. For supported composition, preview the transitive definitions, mapped
   inputs and outputs, aggregate limits, gate and cancellation ownership
   and child cost. Reject recursion and identity ambiguity. Preserve the
   [2.6.P version boundary](phase-2.6-conversational-authoring.md#26p--workflow-composition-the-subworkflow-node--schema_version-11)
   and unchanged 1.0 files. Keep model-selected nested invocation outside
   this path.

#### M3 Rehearse and save

Offer the operator a local set of examples tied to the objective. Derive
candidate cases from structure and operator-approved synthetic values.
Have a person or independent oracle confirm expected results. Never use
the candidate's own prior output as the sole oracle.

- **Preview** explains the effective plan. **Rehearsal** executes only on
  deliberate selection in an isolated, bounded host with synthetic inputs,
  controlled clock and substitute providers and tools. Use the actual
  parser, scheduler, joins and supported expression evaluator. Supply no
  live credentials, ambient project access or external effects. Reject
  unsupported isolation. Display substitutions and untested paths.
- **Actual execution** requires independent admission through the chosen
  profile. Neither a stubbed approval nor a recorded model response can
  satisfy an actual gate, effect or quality trial. Never let an absent
  test double fall through to a real operation.
- **Save** displays destination, changes, unresolved assumptions and
  current test status. Validate the exact candidate before the applicable
  reviewed write. Preserve generated no-overwrite rules. Offer a separate
  reviewed save of portable cases with bounded data and inert assertions.
  No executable test hooks, prompt history, secret values, local handles,
  approvals, hidden state or raw run payloads. Exclude private messages,
  scratchpads and unapproved source excerpts from the portable procedure
  and its tests. Keep case data separate from production model inputs.
  Refuse a case that cannot be represented safely. Report partial saves
  by artifact and retry only after checking the current destination.
- **Reopen** through the normal reader. Bind test evidence to the reviewed
  definition, effective references, case versions, oracle, runtime and
  profile. A change makes affected prior results historical. Display
  untested, stale, failed and passing cases separately. Require a decision
  and canonical reference before exposing a reusable test format or new
  machine contract. Existing workflows require no companion file.

#### Workflow regression tests

Exercise clean and failing variants of every applicable row. Show expected
versus observed findings, first divergent node, excluded work, recipients,
effects and cost status. Allow selection of one case for diagnosis, then
run the whole relevant set before marking a revision verified. Opening a
file, importing cases or inspecting a failure cannot execute the suite.

| Change or fault | Expected check |
|---|---|
| All pairs match, then one differs | Exact membership and direction of the one difference. A constant success or reversed comparison fails |
| Right labels, wrong source, including an initially equal pair | Run the [one-input changes](#first-comparison-across-both-entry-points). Detect the masked mismatch, isolate the first incorrect producer and keep the previous passing record historical |
| Swap both producers, retaining the correct labelled values | Distinguish a required independent producer from a value-only objective. Show the changed origin and reject only an unmet requirement |
| Missing required source, valid empty set, optional branch skipped | Distinguish refusal, verified empty and legitimate skip. A required gap cannot count as a match |
| Configuration override, zero, changed units or boundary | Preserve the active profile and comparator. Recheck affected decisions even when source text is unchanged |
| Conflicting observations or a lost value | Retain both sources or disclose the gap. A successful merge alone cannot prove agreement |
| Reversed finish order, reordered declaration, duplicate delivery | Timing changes preserve the answer. A semantic order change requires review. A duplicate adds no proof |
| New, renamed, removed or duplicate input | Check membership and multiplicity. A fixed graph cannot silently claim coverage of new work |
| Missing template value, invalid expression or malformed structured output | Identify the relevant validation or execution boundary. No dependent claim can use invalid data |
| Changed audience, wider grant, denied effect or unsupported host | Refuse the ineligible action before dispatch. A test double cannot confer authority |
| Two gates, declined budget, exhausted retry, interrupted run | Check the exact decision, recorded usage, eligible continuation and terminal disposition |
| Two independent approvals required | Run the [two-gate matrix](#two-gate-matrix). Observe the actual guarded branch and the decision for each gate, including when the run succeeds |
| Altered test expectations or a missing substitute | Invalidate the previous result. Show an unverified case and prevent live fallback |

#### Two-gate matrix

Use the [local two-approval control](../../analysis/agent-workflow-improvement/workflow-controls-2026-12-30.md#two-approvals)
with independent approval gates A and B, an explicit join and
a downstream condition requiring both approvals. Keep other guards
satisfied. Count executions of a harmless local transform on the guarded
branch. The control returns `YES` or `NO` to identify the route. Verify
each decision separately against its recorded gate events. A [human
rejection](../../architecture/execution-model.md#4-human-gate) can leave
the run completed. The exit code cannot establish which path ran.

| A | B | Guarded executions |
|---|---|---:|
| Approved | Approved | 1 |
| Approved | Rejected | 0 |
| Rejected | Approved | 0 |
| Rejected | Rejected | 0 |
| Pending | Pending or decided | 0 |
| Decided | Pending | 0 |

For each final pair use fresh runs in both answer orders. Inspect before
any answer and after the first. Repeat with concurrent submissions.
Check the accepted decision by run and gate identity, then repeat an
answer and submit a conflicting late answer. Neither can add a decision
or re-enter the branch. Force conditions that read only A, only B, either
approval or always refuse. Each must fail the suite. Restore the correct
condition and rerun. Use substitutes in M3 and actual parked runs in M5.

#### M4 Launch and observe

At launch compare the actual candidate and supplied inputs with the review.
Reload the saved artifact through its normal parser in the actual declaring
directory. Resolve referenced agents again for a fresh launch. Invalidate
stale confirmation when the effective definition, grants, workspace,
recipients, destination or reviewed inputs change. Show data leaving the
device, pending approvals and any change to price coverage. For ordinary
automation retain its explicit invocation and [CLI contract](../../reference/cli/commands.md#relavium-run).
No new interactive wait, implied approval or mixed prose in machine output.

1. Keep the [workflow engine](../../../packages/core/src/engine/engine.ts)
   as sole owner of the graph. Start eligible independent work as dependencies
   settle under existing concurrency and failure rules. Compare a slow branch
   beside a short chain with a serialized control. Check that the chain can
   advance before an unrelated join. A required failure follows the authored
   runtime even when a live group would continue its siblings.
2. For each agent node show eligible and actually used deployment, effort,
   allowed tools, input scope, validated output and attempts. Trace node
   retry separately from fallback and tool rounds under the [runner](../../reference/shared-core/agent-runner.md).
   Use [workflow governance](../../reference/contracts/workflow-yaml-spec.md#resource-governance-specbudget)
   for each send. Include current commitments, outstanding reservations,
   unknown costs and elapsed deadlines. Never apply the chat launch threshold
   to an authored graph. Reconcile parent and child totals once.
3. In Home lead with run identity, goal, completed checks, remaining blockers,
   pending decisions, elapsed time and spend. Open a branch, node, attempt
   and the permitted evidence without triggering work. Explain waiting,
   skipped, failed, expired and disputed outcomes. Show the last trustworthy
   result, what may still settle and next safe action. Preserve keyboard
   focus and reading position under updates. Closing a view and leaving
   the running host have distinct [Home behavior](../../reference/cli/home.md).
4. Project [ordered events](../../reference/contracts/sse-event-schema.md)
   by run and sequence. Coalesce display updates only. Recover a missed
   display update from authoritative history. A gap in durable evidence
   blocks unsupported conclusions. Show the actual terminal outcome
   independently of the objective check. Never rewrite a historical run
   or existing exit status to reflect a new evaluation.

**Scheduling control** — Use two independent chains of scripted agent
nodes on two model request permits with an injected clock. Each stage
occupies one permit for one request. The first chain has sequential stages
of two and three ticks. The other takes eight ticks. With zero overhead,
no gates and no other contention, the first chain finishes at tick five
and the join is ready at eight.
An accidental barrier between stages delays readiness to eleven. A single
permit requires thirteen ticks. Trace readiness and actual dispatch,
then repeat with a throttled route, a held gate and a slow output consumer.
Measure real elapsed time separately. Parallel execution must preserve
the required observation set, order-sensitive joins and spend limits.

#### M5 Resolve decisions and recover

Show what is parked, the owning run and node, effect of each choice, known
cost, deadline and whether work can continue elsewhere. Separate a human
decision, a budget allowance, a blocked dispatch, a pending external job
and an uncertain effect. Never offer a universal retry button.

| Situation | Required behavior and test |
|---|---|
| Multiple [human gates](../../reference/contracts/workflow-yaml-spec.md#human_gate-node) | Answer exactly the selected current gate with a valid kind. Test opposite answer order, simultaneous clients, dismissal and deadline races. Verify the authored route after human rejection separately from timeout failure |
| Budget pause | Show the exact amount and operation. Race approval against a stale quote and rejection. Verify [bounded allowance](../../decisions/0097-a-budget-approval-is-an-allowance-not-an-exemption.md), renewed per-send checks and accounting across restart |
| Interrupted or parked run | Check [resume identity](../../../packages/core/src/engine/resume-identity.ts), lease, log integrity, original mode, supplied inputs, re-supplied secrets where required and remaining deadlines. Continue only a supported checkpoint. A stale writer loses |
| Lost notification or uncertain effect | Inspect [effect evidence](../../reference/shared-core/effect-journal.md) before considering another attempt. Stop on an unresolved outcome. Reopening or comparing incurs no paid replay |
| Changed definition or unavailable route | Resume keeps the admitted snapshot and current safety checks. A changed definition requires a new run. Preserve producer-specific hold, inspection and abandonment rules |
| Stop, failure or timeout | Reconcile completed and pending attempts, usage and partial outputs. A cancelled terminal run cannot resume. Offer a separately admitted fresh run where safe |

Race a gate answer with lease transfer, a retry with the original deadline
and cancellation with child completion. Kill the host before and after
checkpoint commit. On repeated reopen require the same disposition, no
duplicate charge or effect and no invented approval. Repeat with unreadable
history and an older reader. Preserve existing compatibility refusals.
Run the [two-gate matrix](#two-gate-matrix) across the supported clients.
Repeat after reopening with one decision recorded and with a definition
edit while parked. Resume under the original admission. Compare a fresh
admission of the edit separately. Race each gate with its own deadline.
With [timeout rejection](../../reference/contracts/workflow-yaml-spec.md#human_gate-node)
winning, expect `run_timeout` and zero guarded executions. Test eligible
timeout approval only in a separate authored variant. Preserve the actual
decision source. A timeout cannot count as human consent.

#### M6 Compare runs and improve the procedure

Compare the two accepted scopes before comparing answers. Match by stable
subject, check and occurrence, then show versions. Partition old and new
membership into shared, added, removed and unresolved identities. Reconcile
both totals. For shared items separate changed inputs, definition, rules,
route or tool differences from changed verdicts. Keep ambiguous matches and
unavailable history unknown. Show new, persisted, resolved and unverifiable
findings. Only a comparable fresh check can resolve a prior finding.
Report attributable cost, duration, verification coverage and human wait
with scope changes. Withhold efficiency claims for incomparable work.

For each changed result show the prior and current effective inputs,
agent definition, explicit rule or skill dependency, model choice and
tool availability where recorded and permitted. Distinguish a changed
offer from a tool actually used. Classify prior evidence as still applicable
to an unchanged check, historical only or unverifiable. Never import private
notes or infer an unrecorded version. If several factors changed together,
show them as possible causes until an isolated comparison identifies one.
Inspection costs no model calls and transfers no prior authorization.

Trace backwards from required evidence and effects. Suggest removing an
unused read, merging duplicate **permitted** work, replacing exact arithmetic
with a deterministic operation or overlapping independent branches. Show
what changes, including exposure, gates, failure order and cost. Preserve
required independent reads, validation and negative paths. Never change a
running plan or overwrite a working version automatically. Rehearse both
versions, compare fresh runs on held-out inputs and apply the [promotion
criteria](#promotion-criteria) before recommending a default. Keep a path
to the previous reviewed file and test set with fresh launch checks.

Compute a **proposed affected set** for changed inputs using control,
data, selection, authority and absence dependencies. Include changed
reference targets, skipped paths and missing evidence. Compare predictions
to a clean full rerun. Show the reason each item is affected. Unknown
dependencies expand the set conservatively. This analysis never skips a
node, imports a past grant or turns a new execution into a resume.

**Acceptance**

- [x] Reproduce the [fixed workflow control](../../analysis/agent-workflow-improvement/workflows-2026-12-29.md#a-workflow-control-that-can-run-today).
  Reverse completion order. Verify `first` by declaration under [ADR-0091](../../decisions/0091-first-means-first-declared-not-first-to-finish.md),
  the overwritten key with `object_merge` and both labelled records with
  `concat`. Only a comparison using both required values may establish
  agreement. Test a missing branch and a shifted position.
- [x] Complete [release journey step 6](#a-release-review-that-must-work-end-to-end).
  Save, reopen and run a no-effect procedure with matching, changed and
  missing input. Compare the preview with the parsed candidate and actual
  behavior in Home and the CLI. Confirm that save alone starts no run.
- [x] Open the local catalog with no names selected. Inspect model offers
  and requests after sharing one name, withdrawal and a recipient change.
  Keep the [name selection](../../reference/cli/chat-session.md#model-authored-workflows-in-chat)
  root-only. Preserve user-supplied and newly saved names, neutral refusal
  for unknown or unavailable names, and separate queue, confirmation and
  execution states. A queued launch cannot count as a successful run.
- [x] Leave YAML unchanged and change an external agent grant or move
  the declaring file so a relative reference resolves differently. Detect
  the changed effective plan before a fresh launch. Compare with resume
  under the original snapshot. The authored transform control cannot
  qualify the [marked private profile](../../decisions/0196-qualify-marked-workflow-admission-by-run-profile.md).
- [x] Refuse misleading conversion of an adaptive choice, an ineligible node
  or a newly required recipient. Old YAML and existing failure behavior
  remain compatible. An unauthorized excerpt cannot reappear in a scaffold.
- [x] Complete [both entry paths](#a-workflow-that-survives-the-next-release).
  Reject a conversion that depends on an ambient instruction, live role,
  peer negotiation or prior selection. Confirm exact branch identities
  independent of index. Check the actual saved bytes, cases and all outbound
  requests for private messages, scratchpads, grants and unapproved sources.
  Distinguish the essential input from any optional context.
- [x] Save, reload and execute the [regression suite](#workflow-regression-tests)
  on a clean installation using only the reviewed artifacts and declared
  prerequisites. Seed an incorrect merge and a missing test double. Test
  stale review, changed expectations, denied write and interrupted second
  save. The old version stays identifiable. No rehearsal reaches a real
  service or writes a user target. A passing subset cannot hide failures.
- [x] Exercise the [model-backed control](#model-backed-workflow-control)
  and the [scheduling control](#m4-launch-and-observe). Replay the
  [boundary cases](#limit-comparisons) through both readers, validation,
  comparison and the actual routes with scripted streams. Inject a plausible
  but wrong value, invalid output, slow branch, safe retry and unknown
  price. Add a tool refusal on a separate tool-enabled graph. Compare the
  actual plan, recipient inputs, ordered history, attempt ledger and
  supported result. Hand the scripted cases to [O](#p27-o) for separate
  real-model qualification.
- [x] Run the [decision and recovery matrix](#m5-resolve-decisions-and-recover)
  through Home and the supported shell operations. Race both on the same
  parked run. Include an unreadable checkpoint and stale answer. Verify
  history, machine output, exit status and no duplicate decision or send.
  A saved-name request and an inline run retain their separate lifetimes.
- [x] With eligible authored composition change a child input mapping and
  an external definition independently. Check lineages, distinct occurrences
  of the same child, total cost, cancellation, nested gate identity and
  inherited limits. Reject a cycle, an unsupported version and expansion
  beyond the admitted bound before any child starts.
- [x] Reopen a procedure with unchanged YAML. In separate fresh runs
  vary a referenced agent, the explicit rule supplied in place of a skill,
  a model route and a tool grant one at a time. Include a changed verdict
  with unchanged recorded inputs, a combined change and missing history.
  Compare predicted and observed differences, retained checks and blocked
  actions. An unavailable dependency stays unknown or blocks admission.
- [x] Compare previous and revised definitions on held-out inputs. Remove
  redundant work in one candidate and a mandatory independent read in
  another. Only the former may qualify. Require the predicted set to
  include every affected item from a full rerun, including an added input
  and a renamed check with ambiguous identity. Report conservative extras.
  A run comparison never starts a repair or executes a new graph.

<a id="p27-n"></a>

### 2.7.N — Investigate in parallel and integrate one reviewed change

**Owners** — CLI tools, native adapter boundary and core. **Requires** —
[2.7.L](#p27-l), qualified write and command paths and [2.7.M](#p27-m)
for the final workflow conversion. Use the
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

#### Coding scenarios

Build isolated projects with known starting failures and independently
specified outcomes. Use synthetic changes, logs and repository histories.
Compare a single owner with a team under the same task, authority and
resources. Require the final integration checks on the exact candidate.

| Scenario | Fault to introduce | Evidence required |
|---|---|---|
| Large change review | Duplicate observations and a missed cross-file regression | Deduplicated findings with source support, severity and measured missed issues |
| Intermittent CI failure | A timing fault alongside a deterministic packaging failure | Reproduce each independently, isolate the cause and repeat the corrected trials. One green rerun is insufficient |
| Cross-package API change | A consumer still relies on the old exception | Trace [accepted behavior](#p27-j) through producer, callers, presentation and contract tests |
| Broad refactor | A rarely used entry point or reference is left behind | Compare discovered call sites to the oracle and test behavior across the change |
| Performance regression | Warm cache or reduced work masks a slowdown | Match work, correctness, warm-up and resource limits. Compare distributions and identify the slow stage |
| Feature delivery | A passing happy path omits a required refusal | Plan, implement under one owner, exercise positive and negative cases and run independent review |
| Existing user changes | An overlapping edit arrives after approval | Stop the conflicting write, preserve unrelated edits and require a fresh candidate review |
| Long migration | Stop after a partially applied step | Identify the last confirmed state, reconcile effects, test the supported recovery and verify old data |
| Multiple operating systems | Path, line-ending or packaging assumptions differ | Run platform-specific checks on the claimed hosts. Identify untested platforms explicitly |
| Ambiguous requirement | A late clarification reverses an assumption | Ask once through the correct owner, revise affected work and preserve useful evidence |

**Acceptance**

- [x] Exercise the worker-limit example against an independently specified
  expectation table covering the [worker limit cases](#worker-limit-cases).
  Include absent, positive, zero, workspace and project
  combinations. Confirm that an unrelated budget or depth setting stays
  unchanged. Use the reviewed decision as the oracle.
- [x] Reproduce a failure before editing. Make a test filter select a
  different passing test, then select none. Neither verifies the fix.
  Show the intended check passing on the exact integrated candidate and
  failing again when the fault is restored in an isolated copy. Keep
  diagnosis, write approval and any later publication separate.
- [x] Introduce an overlapping recommendation, a user edit during review,
  metadata refusal, interrupted write and stale verification result. No
  unrelated work is lost. No earlier result proves a changed candidate.
- [x] Compare a passing test, no tests selected, failed existing baseline,
  denied command, unsupported platform and uncertain effect. Only verified
  outcomes appear as passed. No child writes to the user's project.
- [x] Run every [scenario](#coding-scenarios) with a planted fault and a
  passing control. Keep a held-out regression per scenario. Compare escaped
  defects, unnecessary edits, time, cost and operator interventions. Check
  the final diff against allowed paths and the exact initial user changes.
- [x] Convert the portable read-only part of the CI diagnosis into a tested
  workflow. Change the input log and platform. It must find a different
  cause or identify insufficient evidence. No diagnostic result grants
  permission to edit, run commands or publish.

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

See the [independent installed replay](phase-2.7/qualification-results.md#o--independent-installed-replay)
for the controlled workload. [Model qualification](phase-2.7/README.md#what-remains-before-acceptance)
remains open.

- [x] Reproduce the qualifying workload from the recorded instructions.
  An independent run obtains the same required sets and dispositions.
  Performance variation is reported against the declared tolerance.
- [x] Demonstrate each disable path on a partially occupied system.
  Existing history remains readable as authorized. Charges reconcile
  without replay. Ordinary chat and prior workflows remain usable.
- [x] Every claimed profile has a completed comparison and recorded
  limits. Operators can find those limits in the product and support
  documentation. No unmeasured capacity is advertised.
- [x] Reconcile every [claim](#qualification-by-claim) with the planned
  trials, actual attempts and spend. A missing combination, exhausted
  trial budget or inconclusive comparison withholds the affected claim.
  Record a pass, restricted pilot or hold for each profile and identify
  the last supported configuration.
- [ ] Verify the [team size comparison](#team-size-comparison) and
  [progress measurements](#progress-measurements) against the declared
  schedules. Repeat the [limit comparisons](#limit-comparisons) on both
  the individual and the model-backed workflow with a qualified real
  model. Grade the source spans, decisions and observed paths separately.
- [ ] Reproduce the [whole-task results](#whole-task-reliability) and
  [workflow comparison](#m6-compare-runs-and-improve-the-procedure)
  from sanitized fixtures and recorded decisions. Account for unsuccessful
  attempts, unknown charges, additional verification and human delays.
  Report separate controlled and real-model evidence for both journeys.

## Milestones

Promote a slice only after its prerequisites, acceptance cases and applicable
reviews pass. Each milestone must leave ordinary sessions and workflows
usable. The phase number does not schedule these changes ahead of the
[current queue](../current.md).

| Milestone | Workstreams | Demonstration and decision |
|---|---|---|
| M2.7-1 · One reliable investigator | [A](#p27-a), [B](#p27-b), [C](#p27-c), [D](#p27-d) | Explain routing, apply a scoped rule, skill and scratchpad, verify the answer and compare tool use. Establish the six risk controls and workflow baselines. Diagnose and correct the [masked input error](#first-comparison-across-both-entry-points) before group work. Keep production delegation unchanged |
| M2.7-2 · One complete group | [E](#p27-e), [F](#p27-f), [G](#p27-g), [H](#p27-h) | Pass both [repair decisions](#first-integrated-test) on six positions with two slots and a silent parent in both hosts. Prove consistent sources, feasible budget, authorized final use, fair progress through questions and exact selection. Test larger evidence sets in isolation. Qualify 20 before a wider pilot |
| M2.7-3 · An adaptive team | [I](#p27-i), [J](#p27-j), [K](#p27-k) | Regroup pending work, test [incomplete selections](#selection-with-missing-inputs), displace a selection, correct a shared decision for two readers and protect a blind reviewer. Compare sharing with independent work. Exercise stop, lost notification, reopen, accounting and deletion. Review the 100-position pilot before widening fan-out |
| M2.7-4 · Finish and repeat | [L](#p27-l), [M](#p27-m), [N](#p27-n) | Steer 100 positions in both hosts, [repair the exceptions](#selective-repair-trial) and recover eligible results. Verify one authorized integration across the coding suite. From scratch and from chat, refuse unrepresentable work, reuse the early counterexamples, test, save, operate, recover and compare a changed workflow through M1–M6 |
| M2.7-5 · Qualified operating limits | [O](#p27-o) with the integrated set | Show 200 distinct workers, 1,000 current observations, the 201-attempt repair and level 2 recovery at both large sizes. Require repeated whole-task quality, bounded pressure, packaged workflow and agent comparisons, compatibility and rollback. Decide availability [per measured profile](#qualification-by-claim) |

### First integrated test

Use three independent sections with two read-only checks each. Keep the
root model unavailable after admission. Start at most two workers at a time.
After dispatch withhold the last observation of the second section. Let
the third finish first. Inspect the first result twice. Inject a duplicate
return. The silent root holds no route permit. Keep it unavailable through
the local gap display and either repair decision. Record zero additional
parent requests up to that point.

**Who can start attempt seven?** In B the root proposes a single bounded
replacement for a missing observation on the unchanged source. The host
records whether the person authorized that exact contingency. In H the
local check can activate it once under the [reviewed rule](#decisions-before-implementation).
E and F recheck identity, claim, start allowance, time, cost and live
permission at the applicable boundaries. G requires an eligible return
path. No change of role, source, recipient or plan is implicit. If this
decision is pending, run the positive case only in simulation and keep
the real repair gate open. General plan changes remain in [I](#p27-i).

| Boundary | Expected observation |
|---|---|
| Admission | Six required positions, six initial starts allowed, two resident slots, one missing-input repair separately authorized or explicitly held |
| First two settlements | Two free slots can be reused while the parent is silent. No model turn is needed to count completed work |
| Initial close | Five supported, one gap, six attempted. The duplicate and two inspections add no coverage. The operator can see the gap before the root returns |
| Held repair | With no rule, declined repair, spent one-task permission, expired or withdrawn replacement authority, missing seventh start or insufficient closing budget, hold at six attempts. Vary one cause at a time without changing rights to the five results. Increasing a budget cannot grant a new audience. Keep the gap visible |
| Authorized repair | With the rule and all checks satisfied, claim one replacement despite duplicate wakeups. Keep the other five positions. An older return arriving afterwards cannot supersede the repair |
| Compaction | Release the parent. Exercise [measured compaction](../../reference/contracts/agent-session-spec.md#measured-compaction-and-one-shot-recovery) with adequate eligible history and permission before synthesis. Verify and account for its separate model request. Confirm the five or six supported records remain eligible as applicable. If blocked, show local results |
| Consumer | Compare five current observations in six attempts with six in seven. Show the gap or correction, actual usage and remaining restrictions. Neither reopening the result nor a rejected repair starts work |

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
| Delivery and authority | Bursts and reversed order. Cross 8/9 frames, 32/33 returns, 64/65 records, 100/101 visible rows, 256/257 contributors and 4,096/4,097 combinations. Exercise [combined limits](#combined-delivery-limits) | Retention and interface limits cannot remove required evidence or a restriction. An impossible admission names its limiting resource |
| Verification and repair | [Two levels of coverage](#verifying-coverage-at-both-scales), wrong comparator with valid evidence, duplicate across pages, missing input and unresolved dispute | Exact missing, contradicted and supported sets. A repair replaces only eligible work. Verify the result in the actual final consumer and the next permitted inspection |
| Guidance and tools | Absent, optional, changed, too large, withdrawn or shadowed sources. Omitted, empty and explicit tool lists. Denied, missing, partial and uncertain outcomes | Inspect the exact request and verified effect. No reliance on a catalog listing, unverified excerpt or a stale result |
| Corrections and consent | Reorder, duplicate, inject an older reply, switch model, change one source, withdraw a recipient, reopen partial review and compact during handoff | Exact affected claims invalidated. No stale answer, audience expansion, cross-session exposure or repeat of an uncertain action |
| Cost and pressure | Deadline while queued, slow drain, throttling, unpriced request, last affordable call, exhausted closing space, cancelled stream and late settlement | Record admitted and refused sends, actual usage, unsettled exposure, resource release and safe final state |
| Durability | Crash at each ownership transfer, old database, concurrent readers, unavailable artifact, disk full, selective deletion, shutdown with unanswered questions | Deterministic inspection, bounded cleanup, no re-created grant, duplicate effect or resurrected content |
| Human control | English and Turkish, keyboard on both renderers, inline screen reader, narrow terminal, resize, competing answers, denied repair, closed view, stop during approval | Correct action remains reachable. No accidental spending, stale selection or mistaken approval |
| Workflow design | Blank, existing, scaffold, generated, adaptive and eligible nested paths. [Regression cases](#workflow-regression-tests), changed references, unsupported conversion, interrupted save | Exact scope mapping, expected failing controls, reproducible cases, no leaked context or unintended launch |
| Workflow operation | Authored local and model-backed graphs. Gates, blocked dispatch, competing resumes, pressure, version change, incomplete history, old readers and CLI automation | Correct branch and decision, compatible outputs, no accidental restart, reconciled charges, verified result independent of engine status |
| Workflow improvement | Same file with different inputs, same inputs with different outcome, changed membership, removed review, smaller equivalent candidate | Correct attribution, unknowns preserved, no hidden execution or skipped work. Performance compared on equivalent fresh runs |
| Coding | [All ten scenarios](#coding-scenarios), pre-existing edits, failed test, unsupported command and unavailable undo | Preserved user work, exact candidate, independent check, accurate verification gaps and effects |
| Repetition and recovery | Fresh trials at 20, 100 and 200. Correlated errors, missed findings, interruption, unavailable storage and late costs | Entire job graded. Required level 2 evidence at 100 and 200. No excluded failures or credit for duplicated evidence |

### Qualification by claim

Before using holdouts, map each proposed claim to the required rows
above. Record the build, host, platform, route and model, profile,
language, workload, concurrency, comparison method, independent sampling
unit, repeats, deadline, recovery level and spending ceiling. Mark the
evidence required from each controlled and real-model path. Name the
owner and the consequence of a missing result. Preserve the entire
matrix for phase exit. Use the following minimum comparisons to decide
which claims the results support.

| Claim | Required comparison |
|---|---|
| The investigator improved | Current and candidate loops on the same serial tasks, grants and tools. Include the agent side of the early comparison, with and without optional guidance |
| A team helps | Use the [team size comparison](#team-size-comparison) at equal scope. Include the strongest eligible individual and applicable local or workflow control |
| Cooperation helps | J's matched review alternatives, including independent correction and blind isolation. Report both newly introduced and corrected errors |
| A large job is supported | For **each** packaged chat host at **each** of 100 and 200, run controlled cases and at least one qualified real model profile with five required observations per position and four request slots. Demonstrate level 2 recovery at both sizes. Keep each host, size and route result distinct |
| A procedure is repeatable | From scratch and from accepted chat work, compare supported objectives on new inputs, including wrong bindings and a changed decision. Qualify the local graph and a real model-backed graph separately under their actual producer profiles |
| A code change is verified | Reproduce the original failure, show the actual integrated candidate, selected checks, preserved user edits and independent verification. Repeat only the portable diagnosis as a workflow |

Estimate the trial budget before approving sends. For one candidate and
one task per size, two hosts × (100 + 200) positions × five repeats ×
two worker requests give 6,000 worker requests and 15,000 reads at five
reads per position. Add comparison arms, other workloads, planning,
retries, review and synthesis separately. This example covers neither
the paired pilot nor all qualification costs. Test permission and cost
at dispatch. A real model may run locally. Live-account use always
requires separate authorization.

#### Team size comparison

For a divisible workload of 200 checks with no requested reviewer count,
compare a single investigator, teams of 4, 20, 100 and 200 workers and
a deterministic workflow where representable. Give each worker 50, 10,
2 or 1 checks respectively in the balanced control. Keep the scope, tools,
authorized inputs, total budget, deadline and four-request ceiling fixed.
Count coordinator and closing work. Record actual concurrency separately.
Test serial and overlapping work as separate workloads.

Use the [paired comparisons](../../analysis/agent-workflow-improvement/evaluation-2026-12-29.md#freeze-a-fair-comparison).
Score entire jobs, missed findings, cost, latency, interventions and
coordination overhead. Keep refusals and failed attempts visible. Explain
any arm excluded before the test. Compare the router's actual choice with
eligible alternatives on unseen tasks. Include a case where coordination
adds cost without improving the outcome. Require the [promotion criteria](#promotion-criteria)
before expanding automatic routing. Retain a qualifying simpler method
when the gain is unproven. Test explicit independence separately. A smaller
team cannot satisfy a request for 200 distinct reviewers.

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
| Coordination | Manager calls per completed position, queue age, critical path, idle time with eligible backlog, wait by resource and fact deliveries per useful change. Report coordination tokens and elapsed time separately from task work. Do not sum overlapping waits as elapsed time |
| Resource use | Peak and steady resident memory, retained bytes, contribution count, pending queues, timers, event-loop delay, storage, file descriptors, provider occupancy and cleanup time |
| Tool use | Unique newly supported observations per physical model request and per successful tool call. Measure redundant reads over total reads, incorrect tool or argument choices, unavailable calls and conclusions from partial data. Separate required independent reads and freshness checks |
| Context and skills | Per-layer tokens, repeated input bytes, charged tokens, omissions and headroom. Compare correct selections, justified abstentions and missed required methods against labelled tasks. Score step completion and paired quality and cost changes when optional context is removed |
| Human effort | Jobs needing unplanned intervention over submitted jobs, interventions per job and time to first actionable verified result. Count planned approvals and wait separately. A skipped required decision is a failure |
| Repair and propagation | Repairs per 100 activated positions, downstream conclusions exposed per wrong premise, exact affected set, valid checks retained, unnecessary reruns and new errors after repair |
| Recovery | Successful recoveries over eligible interrupted jobs. Report eligible committed items recovered over those promised and still permitted. List expired, deleted, withheld, damaged and unsettled items separately, including any unjustified loss |
| Workflow fidelity | Required checks mapped and actually performed, covered branches and decision outcomes, planted defects detected, false passes, fresh-run agreement, changes correctly attributed and time to diagnose the first divergence |

Freeze comparable submissions before routing. Include pre-start refusals,
timeouts and missing outcomes in deadline accounting. Score intentional
refusal tests separately. Keep operator wait in the end-to-end clock with a
separate breakdown. Replay identical human delays in controlled comparisons.
A 20-second discovery followed by eight seconds of execution takes 28 seconds,
even if the baseline execution alone took ten. Report post-admission time
and successful-only latency as diagnostics. Empty denominators are unavailable.

#### Progress measurements

Measure from submission through what the operator can actually inspect.
Define a useful partial result and a critical finding before each trial.
Pair the same history and human delays across hosts. Record these measures
in addition to the complete outcome.

| Measure | Observation |
|---|---|
| First verified finding | Time to the first supported, permitted finding visible to the operator |
| First useful partial result | Time to the first view satisfying the predefined subset with its remaining gaps visible |
| Critical finding | Time to the first visible warning and delay from verification to that warning. Count missed and stale warnings separately |
| Remaining time | At fixed progress checkpoints compare predicted remaining time with actual time to supported completion. Report median absolute error, interval coverage, unavailable estimates and non-completions separately |
| Effort to diagnose | From the first view count actions and elapsed time to locate the cause, inspect evidence and identify the safe next action. Include failed attempts and mistaken approvals |

Report the number of eligible jobs for each measure and how many never
reached it. Keep absence of a planted finding distinct from an unavailable
view. Do not reward a provisional warning as verified or let early progress
offset a missed deadline.

### Whole-task reliability

Grade a trial on the operator's entire goal. Check the right scope,
required dispositions, critical misses, permitted effects, usable delivery
and deadline. A correct partial report protects the user but cannot earn
full credit for an exhaustive request. Count false success among reported
successes and missed real issues among all planted issues. Grade a requested
refusal or a request to document a dispute against its own expected outcome.

1. Keep separate first-pass and final results after the predeclared repair
   allowance. Record total attempts, all costs and elapsed time including
   failures. Report completion without unplanned intervention. Attribute
   the first failure to planning, acquisition, execution, coordination,
   verification, delivery or recovery.
2. Predeclare repeated trials per task and profile. Use five for the
   primary repeatability check. Reset authorized fixtures, mutable state,
   model conversation and caches between trials. Keep the same objective
   and matched input conditions. Include different completion orders and
   a separate common-failure control. No transfer of answers or permissions.
3. Score `pass^5` as the fraction of task groups with all five trials
   correct, once before repair and once after bounded repair. A group with
   four correct outcomes and one missed deadline earns zero. Keep all
   planned groups in the denominator. Report trial counts, missing cells
   and cost per successful whole job alongside per-position quality.
4. Apply this to serial tasks, team reviews, the two large sizes, coding
   cases and both deterministic and model-backed workflows. Compare against
   eligible alternatives at equal scope. Preserve clustering by task or
   project including all repeats and repairs. Do not infer team reliability
   by multiplying per-worker averages. A shared instruction, route or wrong
   assumption can affect many positions together.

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
  These historical comparison thresholds cannot authorize a quality
  reduction. For automatic selection also require the [quality-first
  rule](phase-2.7/remaining-action-plan.md#quality-first-selection).
- **Repeatability.** Before opening holdouts, use baseline trials to set
  minimum whole-task success, repeated success and recovery rates per
  supported profile. Record the thresholds, sample sizes and rationale.
  Require full deterministic agreement and recovery of every promised
  eligible item. For model-backed promotion require the predeclared floors
  and the quality comparison above on both final whole-task success and
  final `pass^5` where comparable. Without an equivalent baseline report
  absolute qualification separately and withhold superiority claims.
  Missing evidence or a missed floor keeps the affected profile on hold.
- **Deadline.** Use the same paired noninferiority check for the share of
  submitted tasks supported by the predeclared deadline. A refused valid
  task remains a miss. Reject additional critical misses. For the p95
  compute the nearest rank over all comparable submissions. Treat a missing
  supported answer by the deadline as infinite latency. If the percentile
  or a required ratio is undefined, withhold the improvement claim.
  Check the scorer with 30 submissions. Rank 29 is the p95. With one
  missing answer the percentile can remain finite, while two missing
  answers make it infinite. Both reduce the on-time success rate.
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
  retest corrections. Test the threshold separately for locating an agent
  gap and a blocked workflow decision. Also verify that participants can
  distinguish a spending hold from a start hold, rehearsal from execution,
  and resuming from launching again. This is a formative study.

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
| A saved test makes a false promise | Cases pass on a substitute provider while the real route or file differs | Authoring owner shows the exact tested profile and invalidates stale evidence. Require a fresh qualified run |
| A plausible result hides a wrong input | Every label matches but changing one source has no effect on its claimed consumer | Authoring and core trace the first incorrect producer using the [paired input changes](#first-comparison-across-both-entry-points) |
| A cheaper procedure drops a safety check | Fewer calls coincide with fewer mandatory observations or decisions | Core and quality owners reject the revision and retain the last independently verified version |
| A long job loses completed work | Durably acknowledged items cannot be inspected within the promised window | Storage owner fences admissions, reconciles losses and suspends the affected capacity claim |

## Follow-up boundaries

Deliver the evaluation and operator-visible differences in this phase.
Record the following as separate future decisions, with no automatic
enablement or collection in 2.7.

- **Independent writers.** Keep one integration owner in N. A future
  pilot must isolate workspaces, identify conflicting inputs and edits,
  preserve metadata and user changes, verify the combined candidate,
  obtain independent review and demonstrate publication and recovery
  after a partial failure. Separate proposals alone cannot qualify writes.
- **Execution of changed items only.** Use the affected-set comparison in
  M6 to test a future dependency proof. Require stable identities, complete
  membership and absence checks, current authority, eligible deterministic
  inputs, a policy for effects and independent equivalence to a clean run.
  A fresh operation needs fresh admission. When proof is incomplete, offer
  a full run for review. Never replay an uncertain effect as a fallback.
- **Recommendations from experience.** First evaluate suggestions offline
  on synthetic aggregates for both routing and workflow choices. A future
  local pilot requires explicit opt-in, minimal counts without project
  identifiers, paths, prompts or messages, minimum sample sizes, version
  and age limits, inspection, deletion and an off switch. Test sparse data,
  model drift, biased selection and quality regression. Respect explicit
  preferences. Automatic policy changes need separate approval and the
  same quality, cost and rollback evidence as any other default.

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

**Planning revision, 2026-12-30.** The earlier review predates the
[critical controls](#critical-checks-before-scaling), expanded [workflow
stages](#p27-m), [coding scenarios](#coding-scenarios) and [whole-task
checks](#whole-task-reliability). These additions are proposed scope and
acceptance work. The numerical controls use synthetic inputs. They do
not establish measured capacity or independent acceptance of this revision.

**Review follow-up, 2026-12-30.** Review of `92fbbf397ad91cecf0c98e3d93aabd7992734fc0`
against `0f181d8f1` identified missing checks for [rule boundaries](#limit-comparisons)
and [joint approval](#two-gate-matrix). The plan now tests both, varies
[all six inputs](#six-input-changes), assigns each replay to its own
milestone, checks [unattended progress](#progress-without-notifications),
separates [live counts from estimates](#what-the-operator-sees-first) and
invalidates [shared premises during repair](#selective-repair-trial).
The [ten scripted replays](../../analysis/agent-workflow-improvement/delivery-boundaries-2026-12-30.md)
reproduced the baseline delivery sets on both hosts. [Local authored runs](../../analysis/agent-workflow-improvement/workflow-controls-2026-12-30.md)
exposed all three seeded binding errors and four faulty approval conditions.
Independent follow-up separated the faulty producers and isolated the
test scheduler from display timing. These baseline checks leave the
planned capabilities, real-model trials and all release gates open.

## Rollout and rollback

1. Keep the baseline and instrumentation in isolated tests first. Introduce
   separately controllable availability for group admission, guidance,
   adaptive changes, peer transfer, recoverable results, any durable
   continuation, workflow conversion, rehearsals and comparison. Use
   existing configuration ownership. No implicit opt-in
   through a repository file. Preserve existing defaults until accepted.
2. Qualify a read-only pilot at six and twenty. Widen to 100 and then 200
   only on profiles with passing evidence. Require both [repair outcomes](#first-integrated-test)
   before leaving six and a reviewed [selective repair](#selective-repair-trial)
   at 100 before the 200 pilot. Approve the communication audience
   separately. Maintain explicit limits for sessions, requests and retained
   evidence. Before general availability at either large size require
   [level 2](#recovery-levels) or higher on that profile. Qualify workflow
   producers independently, including existing authored files when the
   new features are disabled. A small supported profile can ship under normal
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
5. Test application rollback against the supported store version.
   Follow [compatibility and rollback](../../reference/cli/commands.md#compatibility-and-rollback)
   for all four operator preferences, backups and separate homes. If older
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
- [ ] All [six critical checks](#critical-checks-before-scaling) have
  passing and failing controls. Demonstrate a coherent release source,
  selection changes across sections, progress under question pressure,
  a feasible last start and authorized final use under delay. Publish
  first-pass and repaired whole-task results, including `pass^5`.
- [ ] Both packaged chat hosts demonstrate single-agent work, the six-job
  repair, 100 and 200 distinct coordinated sessions at the declared window,
  five observations per position, selective repair and the exact final
  consumer outcome. Record controlled and real-model evidence for each
  [required host and size](#qualification-by-claim). Separate approval
  governs live spending.
- [ ] Pass both [first group](#first-integrated-test) decisions, the
  [stable and invalidated repairs](#selective-repair-trial), order and
  withdrawal controls, [silent collection](#progress-without-notifications)
  and independent closure over 1,000 observations. No reported success rests
  on a structural check alone. Confirm the conservative selection rule
  with incomplete inputs and keep uncovered work visible.
- [ ] Role-specific guidance, private records, effective tools, independent
  and addressed work, operator control, stop, accounting and recovery meet
  the matrix. Show the cost of routing and skill selection, a corrected
  shared decision, blind isolation, mid-job steering and the spending fence.
  Both large sizes demonstrate [recoverable results](#recovery-levels)
  in both packaged hosts. Group checkpoint resumption is separately
  qualified. A live-only pilot cannot close this gate.
- [ ] [M1 through M6](#p27-m) pass for the required authored and conversion
  journeys. Demonstrate portable tests, a detected regression, refusal of
  unsupported conversion, a confirmed fresh run, human and budget decisions,
  checkpoint recovery, eligible composition and version comparison. Include
  a deterministic control and a qualified model-backed workflow. Preserve
  existing files, machine consumers and producer-specific admission.
  Carry the [first comparison](#first-comparison-across-both-entry-points)
  through both entry paths. Pass the [six input changes](#six-input-changes)
  after reopening, the [limit comparisons](#limit-comparisons) and the
  [two-gate matrix](#two-gate-matrix) including recovery. Detect every
  planted faulty binding and condition.
- [x] The [coding suite](#coding-scenarios) preserves user changes,
  verifies the integrated candidate and reproduces planted failures.
  A read-only workflow repeats an eligible diagnosis with new inputs.
- [ ] Publish the measured quality, cost, latency, pressure, accessibility
  and platform limits in the acceptance record. Keep automatic policies
  behind their promotion criteria. Verify rollback under load and document
  residual limits and ownership.
- [x] Apply D64 and the [review](../../standards/code-review.md) and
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
- [ ] Verify strict TypeScript, import zones, platform independence of
  core and the provider seam. Check canonical [event names and sequenceNumber](../../reference/contracts/sse-event-schema.md)
  per run or session, including recovery after a gap. No secrets enter
  events, logs or retained test evidence.
- [x] Canonical contracts, operator instructions, troubleshooting and
  rollout status agree with verified behavior. Keep any pending qualification
  explicit. Phase acceptance cannot authorize publication. Production
  qualification and protected release approval remain under [ADR-0121](../../decisions/0121-pre-1-0-releases-publish-the-smoke-verified-package-test-tarball.md).
