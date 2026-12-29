# How agents can cooperate without sharing every conversation

```mermaid
flowchart LR
    P["Operator and root plan"] --> A["Local admission and scope owner"]
    A --> Q["Shared pool of eligible work"]
    Q --> B["Reader A"]
    Q --> C["Reader B"]
    Q --> D["Blind challenger"]
    B --> E["Versioned observations"]
    C --> E
    D --> E
    E --> V["Independent checks by section"]
    V --> J["One acceptance decision"]
    J --> F["Answer and evidence"]
    E -. "Reviewed cooperation only" .-> G["Recipient and purpose check"]
    G -. "Specific dependency" .-> C
    J -->|dispute| P
```

> Research proposal · 2026-12-29 · [Design index](README.md) · [Terms](../../glossary.md)

A good team can divide work, discover a dependency, correct a mistake and
explain which conclusion changed. It can also keep two reviewers genuinely
blind to each other's output. Those are different collaboration modes.
The solid arrows describe the proposed first path. The dotted path needs
a separate communication decision. The [current contract](../../reference/contracts/delegation-io.md)
does not grant arbitrary sibling access.

## Decentralize the choices that benefit from local knowledge

| Decision | Who can initiate it | Who can commit it | Does a root model turn help? |
|---|---|---|---|
| Choose a ready task | An eligible worker advertises availability and capabilities, or the host assigns from the queue | Local scheduler verifies the current claim atomically | No |
| Decide how to investigate a task | Assigned specialist within the permitted brief | Each read still passes the host's normal checks | Usually no |
| Signal a missing dependency | Worker proposes a scoped fact or a question | Host binds it to a live obligation. The root proposes a plan change if necessary | Only when the objective, scope or interpretation changes |
| Release a successor | Completion of the exact input revision | Dependency counter plus an eligibility recheck | No |
| Ask a peer to inspect a particular ambiguity | In a later trial, a worker can propose a request under a predeclared cooperative edge | Host routes a bounded request to an eligible owner or returns a classified refusal | Only for a new edge or wider scope |
| Resolve a numeric contradiction | Independent evidence checker | Deterministic comparison over matching scope and units | Only if context still needs interpretation |
| Approve a new recipient, effect or incomplete answer | Root may propose. A worker may identify the need | Operator where required, followed by current host admission | A model can explain the trade-off. It cannot grant authority |

This separates **work distribution** from **information distribution**. Pulling
the next eligible assignment solves load imbalance even when the worker cannot
see the other assignments. Sharing a finding needs a purpose and audience of
its own. A decentralized group can still have a single durable expense owner.

### When to use each topology

- **One investigator** follows a dependent trace, diagnosis or evolving plan.
  An external observation changes the next question. Stop when the requested
  answer has adequate evidence or a named fact is inaccessible.
- **Independent map** is for a known census. Partition by item or evidence
  boundary. One failure leaves independent work available. A coverage check
  reconciles the required set even when no model synthesis is needed.
- **Central interpretation** fits complementary analyses of one decision.
  The coordinator receives the evidence and disagreements necessary to decide.
  It does not relay every read or assign each next position.
- **Directed cooperation** is a later option when a discovery changes one
  other branch's investigation. Each branch makes local choices. The host
  enforces the dependency, direction, budget and lifetime agreed at admission.
- **Blind challenge followed by reconciliation** fits a disputed or consequential
  claim. First collect two isolated opinions. Then disclose only eligible claims
  to an authorized adjudicator or request a new decisive observation.
- **Hierarchical integration** is justified when a branch has its own question
  that cannot be settled mechanically. Ten labels do not require ten managers.
  Retain leaf evidence across every level. Reject an impossible chain up front.

A topology change has a cause, an incremental cost and an exit rule. Discovery
ends when the verified scope is fixed. A challenger exits after its prescribed
test. A model proposing a new peer round must identify the outstanding claim,
new information expected and the decision it could change. Stop when no such
observation remains, allowance expires or the question belongs to the operator.

## Working memory is a set of views

The [agent context design](agent-context-2026-12-29.md) separates the
private scratchpad, project guidance, skills and the public part of an
assignment. The [directed exchange trial](directed-communication-2026-12-29.md)
tests the difference between work ownership and information access.

The shared object is a **bounded record of work and evidence**. It is local
to one authorized operation. Give each reader a projection, never a common
writable transcript. A host can index more facts than any one agent may read.
A record being present, discoverable, readable, admissible and safe to export
are separate properties.

| View | Content and writer | Reader and lifetime |
|---|---|---|
| Task pool | Host-owned positions, dependencies, claims, progress and blockers. A worker can suggest work | Scheduler and authorized operator. Workers see the minimum needed for their own current assignment |
| Private working context | Per-agent dialogue, tool material and current hypothesis under existing context policy | Original eligible agent only. No shared scratchpad, hidden reasoning or provider replay token |
| Evidence | Bounded observations, negative results, permitted references, source versions, omissions and restrictions. Worker statements are proposals | Named consumer while current and permitted. Release by reviewed disposition, never by the convenience of an idle-session eviction |
| Claim and decision view | Scoped propositions, source references, support, contradiction, uncertainty, outcome and supersession | Entitled operator and eligible integrators. Preserve why a conclusion changed through the live review |
| Optional retrieval | A bounded index of current permitted material, built locally from authorized sources | Only within the same scope. A failed lookup proves no absence. Direct required IDs always bypass ranking |
| Reusable knowledge | Separate user-owned instructions, skills or [Notes](../../reference/cli/notes.md) through existing workflows | No automatic promotion from a finding to a standing rule. A future reuse rechecks consent, purpose and source freshness |

Respect session [memory and origin rules](../../reference/contracts/agent-session-spec.md#session-context)
including memory-disabled profiles. Do not reintroduce excluded context through
a task board. [Adaptive project memory](../../../apps/cli/src/chat/adaptive-memory.ts)
already separates results, idle context and a potential fixed plan. Group
evidence needs its own bounded reservation within aggregate pressure controls.
History, [Activity](../../reference/cli/chat-session.md) and the evidence view
are different readers. A local row is never a capability.

### Read and update discipline

1. The host binds the task to the original input identity, version, operation,
   current assignment and permitted reads. A worker cites a handle only for
   evidence the host observed the worker obtain. A generated locator alone
   is untrusted. Retain sufficient scope to verify a negative observation.
2. Give each claim a subject, predicate, scope, time or release, units and
   source lineage. New observations are immutable. A correction points to the
   earlier claim. No last-writer-wins update can erase opposing evidence.
3. Index current facts by the exact obligation and reverse dependencies.
   Store actual content once within its permitted lifetime. Deduplicate
   references only where identity and disclosure match. A source shared by
   five summaries remains one independent source.
4. First retrieve exact required facts. For optional context, filter by
   authority before local keyword ranking, then cap by bytes and model room.
   Prioritize unresolved questions, contrary observations and recent changes.
   Show an omission indicator to eligible readers. Hidden records must not be
   inferable from counts or search rank in another reader's view.
5. On change or withdrawal, invalidate the matching observation and derived
   claims synchronously. Separate permission loss from source change. Follow
   reverse links to block stale drafts, summaries, caches and messages. Keep
   unaffected claims current. Revalidate before sending or publishing.
6. If pressure persists, discard optional indexes and reproducible previews
   first. Slow admission, then surface any gap that cannot be protected.
   Keep bounded tombstones until stale callbacks can no longer attach.
   Clear live views on disposal. A new persistent store needs a retention
   and deletion decision before any payload is written.

## Communication protocol to test

**First pilot.** Use local host facts, existing worker-to-immediate-parent
returns, the existing question relay and a non-consuming operator view.
Preserve [origin and derivative restrictions](../../decisions/0245-preserve-the-origin-of-a-delegated-message-across-session-readers.md).
No colleague can browse a sibling's report. Already sealed briefs remain
independent of new results. When an onward transfer is unavailable, offer
a fresh operator instruction with clean input, an existing eligible reviewed
handoff or a gap. Do not advise a mode change to solve a recipient restriction.

**Later directed trial.** Plan a small number of explicit producer → consumer
edges with the class of fact, consumer purpose, allowed source, permitted
deployments, reply path, maximum payload and expiry. Validate both inbound
and outbound use against the current operator decision. Every intermediate
consumer must already be allowed. The protocol can avoid a paid manager
turn without bypassing the host. Keep final report ownership with the
immediate parent. An allowed fact exchange cannot consume that return.

| Interaction | What travels | What constitutes progress | What it cannot do |
|---|---|---|---|
| Availability or claim | Host-generated work facts for a compatible assignment | One current claim wins. A conflicting request observes a refusal | A message cannot reserve a task, lock a file or grant a tool |
| Observation | One verified reference or bounded permitted excerpt for a declared dependency | Recipient obtains the exact current version under current authority | A positive tone, role label or copied message cannot establish truth |
| Negative result | Disproved hypothesis, conditions, attempted check and evidence | Avoid repeating exactly that test against those inputs | Cannot suppress a materially different environment or revision |
| Challenge | Conflicting claim references and the smallest distinguishing check | A new observation rules out an interpretation or leaves an explicit dispute | Cannot force a second opinion to agree |
| Question | One correlated question for the immediate parent or operator | Exact reply, skip or timeout on the same live revision | Never a permission grant or general message to the group |
| Correction or retraction | Identity of the superseded fact and affected work | Consumers mark dependent conclusions stale before further use | Cannot recall an earlier provider request or unspend a charge |
| Progress hint | Coalescible change notification with a local cursor | A subscriber refreshes a permitted snapshot on loss or gap | Cannot advance a receipt, expenditure or completion state |

A sender does not choose an arbitrary destination string. The host resolves
the admitted edge. Serialize updates per assignment. Deduplicate repeated
events by owner, generation, revision, message and recipient. Store the
last acknowledged version per subscriber. Sequence numbers provide order
within their owner. Dependency references establish causality between owners.
Do not impose a total conversation order across independent workers.

The receiver can inspect, receive, challenge and accept a claim separately.
A discarded response must be safe to read again. A lost acknowledgement after
a paid send requires outcome reconciliation. If a consumer is slow, coalesce
only hints. Keep current required evidence pinned or suspend the producer.
If a cursor is too old, rebuild the authorized view. Do not append every
missed update to a prompt.

For the first directed experiment, try **one hop, two eligible recipients
per observation, one challenge round, no automatic forwarding**, with a
bounded aggregate byte and token allowance. These are lab parameters. Exclude
blind tasks. Deny dependency cycles on admission. Expire unanswered requests
with a visible blocker. No cross-project, cross-session or network message bus
is needed. A new connection or transfer class requires a separate decision.

### Why traffic shape matters

For 100 workers producing ten facts each, delivering every fact to the other
99 workers produces 99,000 copies. At an assumed 200 tokens per copy that
is 19.8 million input tokens before history replay. A parent plus up to two
affected peers yields at most 3,000 copies or 600,000 nominal tokens. Parent-only
delivery is 1,000 copies. The host can aggregate exact facts locally
without sending them to a model. Those arithmetic comparisons exclude protocol
overhead, compaction, caching and actual provider billing.

A single model handling one report every two seconds has an illustrative
service rate of 0.5 reports per second. Four workers returning one report
every four seconds collectively offer one per second. Without a bounded
consumer the backlog grows by roughly 30 reports per minute during steady
load. A larger queue postpones overflow. Remove per-report model decisions
where possible. Measure the alternative bottlenecks in host validation,
serialization, state updates and the final join.

## Worked handoff and correction

An importer reads a date without a timezone. Two reports compare its value
with the release notes for two different regions.

1. Both positions depend on the same version of the parser rule. A reader
   establishes that an unspecified zone means UTC. Under the initial policy
   each authorized reviewer inspects the original rule itself, or the parent
   performs the common comparison. No cross-worker payload is needed.
2. In the directed trial, the host can release one current finding to the two
   authorized region readers. Each can verify it against the cited source.
   A separate blind reviewer receives only the original inputs.
3. A region reader finds a per-project override. It proposes an exception
   scoped to that project. The host holds affected claims. UTC remains a
   valid default. The override means one example is wrong.
4. When the override changes, invalidate the affected example and the
   aggregate conclusion. A fresh comparison can reuse the unrelated region.
   Withdrawn permission blocks the transfer even if the bytes are unchanged.
5. A valid answer explains the default, the override and their different
   scopes. Count the shared parser observation once. Report the blind result
   as independent only if it consumed no peer conclusion.

## What makes a specialist useful

A role has one question, named inputs, permitted operations, an expected
observation, a stopping condition and a reason to ask for help. The brief
records exclusions and evidence that could overturn the worker's initial
interpretation. Send volatile task details after stable authorized role
instructions. A role name does not prove expertise or confer authority.
Measure whether the worker found a fact inaccessible or missed by the
baseline, and whether that fact changed the decision.

Keep separate choices for **continue**, **start fresh**, **hand off selected
evidence** and **inspect existing result** under [ADR-0242](../../decisions/0242-continue-eligible-agents-across-chat-turns.md). Count any context
preparation or summarization. Continue only when identity, authority, prior
context and question still match. Start fresh for independence. Measure
cost, error correlation and right-to-wrong answer changes before promoting
any exchange or persistent memory experiment. See [evaluation](evaluation-2026-12-29.md).
