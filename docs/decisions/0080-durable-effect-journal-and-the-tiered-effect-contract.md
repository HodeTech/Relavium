# ADR-0080: A durable effect journal, and a tiered effect contract that says what it can keep (amends ADR-0027, ADR-0037, ADR-0040, ADR-0041)

- **Status**: Accepted
- **Date**: 2026-08-17
- **Related**:
  - [ADR-0041](0041-external-action-governance-seam.md) — the optional `ActionGuard`. **Amended here**: a baseline identity + journal floor moves *below* that seam, and its unconditional "a resumed run will never double-post" becomes conditional on the tier.
  - [ADR-0037](0037-engine-tool-execution-boundary.md) — the `ToolHost` boundary. **Amended here**: a side-effecting host throw stops being node-retryable.
  - [ADR-0040](0040-node-retry-budget-above-the-chain.md) — **Amended here**: the idempotency key it describes does not exist and never did.
  - [ADR-0027](0027-expression-sandbox.md) — **Amended here**: the same key string is renamed; the determinism reasoning is untouched.
  - [ADR-0079](0079-cross-process-run-ownership-lease-and-fencing-token.md) — the precondition. An effect journal is meaningless while two processes can own one run, and §1 of that ADR says so.
  - [ADR-0078](0078-ordered-durable-append-and-the-terminal-outbox.md) — the `DurableWriteContext` this extends once more, and the totality rule that keeps the journal *off* `#emitDurable`.
  - [ADR-0024](0024-agent-first-entry-point-agentsession.md) — why a session has no `runId` to fabricate.
  - [ADR-0077](0077-realized-cost-ledger-uses-the-conservative-commitment-barrier.md) — **Amended here**: its tool-dispatch barrier is a per-TURN money barrier, not the effect journal's per-EFFECT one, and its §"Why the tool-dispatch barrier matters beyond this ADR" predicted the wrong placement for this item.
  - [ADR-0076](0076-durable-per-attempt-realized-cost-ledger.md) — the `TurnMoneyPort` shape this extends, and its "a second key is a second thing that can disagree" reasoning.
  - [ADR-0049](0049-cli-machine-output-contract.md) — the exit-code taxonomy the `needs_attention` disposition extends.
  - [architectural-principles.md §11](../standards/architectural-principles.md) — the idempotency guarantee this rewrites.
  - [effect-journal.md](../reference/shared-core/effect-journal.md) — the one canonical home for the contract, the identities, the state machine and the table.
- **Decides**: `CR-12` and `CR-95`'s short-term fix of [phase 2.6.5](../roadmap/phases/phase-2.6.5-core-reliability-remediation.md); implementation staged behind it.

> **Refined 2026-09-14 by [ADR-0098](0098-a-session-effect-row-holds-no-result-and-never-replays.md) — for sessions only.**
>
> - A session-scoped effect row retains no result.
> - A session never replays a stored result.
> - A model-turn effect's identity never repeats across resume, reseat, compaction, or an errored, aborted or crashed
>   turn.
> - A committed effect of a turn that did not complete is disclosed on resume. That extends §6's session posture (effect-journal.md §8) — disclose, and continue — to a case it did not name.
>
> Run-scoped behaviour, including re-delivery and the resume gate, is unchanged. ADR-0098 is **Accepted** as of
> 2026-09-14 with its implementation staged for `W7`.

> **Extended 2026-09-18 (the `W7` pre-implementation review) — the attempt id becomes load-bearing on the session
> path.** §1 records `EffectAttemptId` as the audit row, "never used for dedup", and
> [effect-journal.md](../reference/shared-core/effect-journal.md) §2 calls it deliberately unstable. It still is
> never used for dedup. But ADR-0098's disclosure predicate joins a committed session row to the turn that
> persisted it, so `W7` threads a per-call, ENGINE-ASSIGNED tool-call id through `EffectDispatchPort.prepare` into
> the attempt, where every session surface writes a wiring constant today (`'session'`, `'home'`, `'agent-run'`).
> That id must be stable and unique within its session; the provider's own id is never used, because on the Gemini
> dialect it is derived from a model-chosen name. effect-journal.md §2, the `EffectAttemptId` docblock in
> `packages/shared/src/run.ts` and the store's docblock are corrected when `W7` lands. Run-scoped behaviour is
> unchanged.

> **Refined 2026-11-12 by [ADR-0124](0124-inspect-retained-run-effects-before-file-preparation.md) — implementation pending in MVP-3 Step 2.**
> Prepared journaled filesystem calls gain a required read-only inspection before
> file preparation, preserving atomic prepare as the race backstop. One shared
> strict retained-envelope validator also governs the node resume gate and both
> replay paths; exact mapping evidence replaces presence-only matching. Session
> non-replay and the absence of a universal model-replay identity remain.
> The canonical [effect contract](../reference/shared-core/effect-journal.md#retained-evidence-and-early-inspection--mvp-3)
> specifies the refinement. Its §7 also states the existing registry order:
> full-result mapping and model bounding precede settlement of those projections;
> any earlier post-effect failure leaves prepared evidence and is never retried.
> This note does not claim implementation acceptance or new effect tiers.

## Context

A tool effect can complete at its target, the process can die before the result persists, and resume re-runs the
node. The target sees the effect twice — a duplicate ticket, deploy, payment, message or commit. `ADR-0079` closed
the precondition (two processes can no longer both own a run); this closes the effect itself.

Three facts about the tree shape the answer, and all three were verified rather than assumed.

**The dispatch surface is one chokepoint with two producers, not three peers.** `registry.ts` is the only place
where the validated args, the assembled effective args and the resolved policy target exist at once. The two
producers are the model-driven turn and the `!`-shell user command. Instrument one site; thread two contexts.

**No identity is reachable there today.** `ToolDispatchContext` carries `nodeId` and nothing else that identifies
an occurrence — no `runId`, no `sessionId`, no attempt of either family. On the session path `nodeId` is the agent
ref, constant for the session's whole life, so it is not even a per-effect discriminator.

**Neither attempt counter can key anything.** The counter that reaches the dispatch is the within-chain provider
failover count, not the node-retry count. And the node-retry count — which does exist, ADR-0040 shipped it —
restarts at 1 both on a crash-resume and on a budget approval, so `(runId, nodeId, nodeAttempt)` repeats.

The phase document proposed one key, `runId + nodeId + nodeAttempt + toolCallId + effectiveArgsHash`. It cannot
work: every retry and every resume mints a new value, so the journal can never deduplicate and "safe retry under
the same key" is unimplementable. It also contradicts two already-canonical sentences in
[action-guard-seam.md](../reference/shared-core/action-guard-seam.md) that name the retry attempt as replay
correlation and explicitly *not* the idempotency key.

## Decision

**Every effectful tool dispatch is bracketed by a durable prepare/settle pair in a new authoritative
`effect_journal` table, addressed by a discriminated `EffectCorrelation` that neither entry point can fabricate
for the other. The engine's guarantee is tiered and honest: tier 1 and tier 2 are specified but claimed by no
shipping tool, and everything that ships today is tier 3 — at-most-once dispatch *attempt*, never auto-retried.**

### 1. Two identities, because they answer two different questions

- **`EffectIdentity`** = `EffectCorrelation` (attempt dropped) + `EffectSlot` + `toolId`. It carries the table's
  UNIQUE constraint and answers *"is this row about the same effect occurrence as that one?"* — which is what
  makes two processes preparing the same effect collide rather than both dispatch. It is **not** claimed to be
  reproducible after a model replay; §2 says exactly what it is and is not.
- **`EffectAttemptId`** — the audit row: the node-retry attempt, the provider attempt, the tool-call id, and the
  owner/generation that produced it. It answers *"which occurrence was this?"* and is never used for dedup.

Both hang off **`EffectCorrelation`**, a discriminated union — `{ kind: 'run', runId, nodeId, attempt }` or
`{ kind: 'session', sessionId, turn }` — mirroring the invariant the run-event envelope already enforces at
runtime, where exactly one of `runId`/`sessionId` must be present. A session never fabricates a `runId`; a run
never borrows a session's. That is the property ADR-0024 protects and the reason the union exists rather than an
optional field.

Considered instead: the phase doc's single key (rejected — see Context); recomputing the identity on replay to
match the journal (rejected — the model regenerates its args, and a provider failover regenerates them on a
*different* model, so the recomputed value is not the stored one); and `RunFence.generation` as the occurrence
epoch (rejected — a same-owner renewal bumps it and a gate park re-acquires, so it would suppress legitimate
second effects at every park boundary).

### 2. There is no universal replay-stable identity, and the guarantee does not depend on one

Identity-level dedup works only where the args are **byte-stable across a replay**. Exactly one dispatch site in
the tree has that property: the `!`-shell command, whose args come from the user's typed line. Everywhere else the
args are model-generated, so a replay produces a different digest for the same logical intent — and a provider
failover regenerates them on a *different model*.

So this ADR does **not** claim a universal replay-stable logical identity. Claiming one is what made the phase
document's single key unimplementable, and the same trap is available here. Five separate concepts are named
instead, because collapsing any two of them is where the design goes wrong:

| concept | what it identifies | replay-stable? |
|---|---|---|
| **`EffectCorrelation`** | the run/node or session/turn the effect belongs to | yes, minus the attempt |
| **`EffectSlot`** | *which* effect within that correlation (an ordinal over the turn's tool calls) | only within one model response |
| **`EffectAttemptId`** | this one occurrence, for audit | no, by design |
| **`effectiveArgsDigest`** | a collision guard and audit fingerprint | no, except at the `!`-shell |
| **target idempotency key** | what a tier-1 target dedups on | supplied to the target, never derived from the model |

**The primary guarantee is a resume gate at node granularity, not a digest match.** Its lookup key is the
correlation **with the attempt dropped** — because the node-retry attempt resets to 1 on a crash-resume and on a
budget approval (Context), so an attempt-scoped lookup would miss the very row it exists to find.

### 2b. The gate examines every prior effect record, not only the unresolved ones

The obvious form of this gate — "an unresolved row blocks the re-run" — leaves the main crash window open, and
this ADR closes it explicitly because an earlier draft did not:

> prepare persists → the effect succeeds at the target → the row settles `committed` → the process dies before
> the tool result or `node:completed` persists → resume sees a *resolved* row, does not block → the model
> regenerates the call → **the effect fires a second time.**

A `committed` row is therefore not a green light. On resume, for a correlation with **no terminal node record**,
every prior non-benign effect record is examined and resolved by tier:

| record state | tier | resume behaviour |
|---|---|---|
| `committed` **with a replayable stored result** | any | re-deliver the stored result; do **not** re-execute |
| `committed` **without** one | 1 | safe retry under the same target idempotency key |
| `committed` **without** one | 2 | reconcile from a receipt lookup, then decide |
| `committed` **without** one | 3 | `needs_attention` — never re-executed |
| `prepared` / `dispatched` / `ambiguous` | 1 or 2 | reconcile, then decide |
| `prepared` / `dispatched` / `ambiguous` | 3 | `needs_attention` |

The rule that makes this safe to state: **if the journal did not retain enough to re-deliver the result, a
`committed` row blocks the node exactly as an unresolved one does.** Storing the result is what buys the
re-delivery, and where it is not stored the answer is refusal, never a silent re-run.

### 3. Three tiers, and today every shipping effect is tier 3

1. **Target accepts an idempotency key** → safe retry under the same key. Effectively exactly-once, and the only
   tier that may say so.
2. **Target's outcome is queryable** → reconcile from a receipt lookup before deciding. Exactly-once after
   reconciliation.
3. **Opaque, non-idempotent** → `dispatched → ambiguous → needs_attention`. **Never auto-retried.**

Tiers 1 and 2 are **reserved and fully specified, and claimed by nothing**. No shipping capability offers a
receipt lookup, and no tool injects an idempotency key. Saying this plainly is the point: the ADR's headline is a
*narrowing* of the product claim, not a new capability, and a reserved tier that no code occupies is honest where
a tier assigned by aspiration is not.

`http_request` is the nearest promotion — the egress header filter is a denylist, so an `Idempotency-Key` already
passes the wire — but the missing half is *who asserts that a given target honours it*, and that assertion is a
schema change the engine cannot verify. Shipping the first promotion beside the floor would make the first
promotion bug and the first journal bug arrive together and be indistinguishable. Deferred with its trigger: the
first user with a real webhook or payment target.

### 4. MCP is tier 3, permanently, and the reason is not a missing feature

Discovered MCP tools carry no usable annotations, and any that existed would be attacker-controlled bytes from the
very server the hostile-MCP class defends against. An annotation may never *raise* trust. Tier 3 is therefore not
a temporary state pending better metadata — it is the correct terminal answer for a tool whose semantics are
declared by an untrusted party.

An author-declared per-tool promotion (author trust, not server trust — the shape `allowedCommands` already uses)
is a coherent future escape hatch and is recorded as a follow-up rather than shipped here, for the reason in §3.

### 5. A benign-under-duplication property, declared rather than excepted

`notify` is a side effect by the letter of the contract and absurd under it: a duplicate desktop toast is not an
incident, and halting a run for one would discredit the whole mechanism. The answer is a declared
`duplicationBenign` property on the tool definition, with `notify` as its only member today — not a one-line
exception in the predicate. A one-line exception is the shape that decays: the next tool with the same property
earns a second exception somewhere else. A declared property makes the predicate a lookup and forces the next
author to state the claim rather than inherit it.

### 6. An unresolved tier-3 row stops the run; a session discloses instead of blocking

On resume, an unresolved row for this correlation means the node is **not re-run**. The row becomes
`needs_attention` and the run terminates with a distinct disposition. A human decides.

> **Amended 2026-08-18 (CR-12 implementation).** "A distinct disposition" was implemented as a distinct
> **`ErrorCode` on `run:failed`** and a distinct CLI **exit code 7** — not as `RunHandle.durability()`
> reporting `'uncertain'`, which is what §6 of the canonical spec said before this landed. The sentence above
> is left standing so the refinement is legible rather than silently rewritten.
>
> The reason is a direct conflict with [ADR-0078](0078-ordered-durable-append-and-the-terminal-outbox.md) §5.
> `durability()` answers exactly one question — did this run's terminal reach the durable log — and here it
> did: the run recorded its failure correctly. The CLI derives exit `5` from `'uncertain'`, and exit 5's
> documented remedy is "held in the outbox and retried on the next start". Nothing is pending and nothing
> will drain, so a caller following that advice waits forever instead of going to look at the target. Two
> different uncertainties were being carried on one channel; they now have one each.
>
> Two further refinements from the same implementation, recorded here rather than discovered later:
>
> - **Tiers 1 and 2 currently take tier 3's refusal.** Their reconcilers do not exist, and treating "we have
>   not built it" as "proceed" would be the fail-open this ADR rejects. The refusal names the tier.
> - **The gate is pre-flight, not only at the dispatch.** `prepare` refusing a colliding identity is not
>   sufficient on its own: it only fires if the re-run reaches the same tool at the same slot, and a model
>   that answers differently sails past it. The engine therefore reads every re-runnable node's rows before
>   anything is scheduled. Re-DELIVERY stays at the dispatch, because only the host can compute the args
>   digest the comparison needs.

The session path departs deliberately, and this is the one place this ADR reads the phase document's
`needs_attention` less than literally. A chat session has no operator queue and no run to pause; blocking the next
turn would be an interruption where the honest answer is information. So `chat-resume` **reads its unresolved rows
and discloses them once**, and does not block. That keeps tier 3's actual guarantee — never auto-retried, because
nothing re-dispatches them — while putting the fact in front of the one person who can act on it.

Considered instead: continuing with a durable "possible duplicate" warning (rejected — that is today's behaviour
with better logging, and it cannot satisfy the acceptance criterion); and an author-declared per-node
`on_ambiguous: replay` escape (rejected for now — it is a promotion mechanism, and promotions ship after the floor
is proven; trigger: the first user who reports a run they would rather have replayed).

### 7. The seam: a required port on the dispatch context, not a fourth store method

The journal port is injected on `ToolDispatchContext` with the correlation **already closed over**, mirroring
`TurnMoneyPort` — the engine stamps the identity because only the engine knows it, exactly as only the run loop
can supply the ledger's `runId`. This *extends* that precedent rather than reusing it: the money port is run-path
only, and this one must be supplied by both entry points.

**Two barriers, at different granularities — and ADR-0077 predicted this one's placement wrongly.** That ADR
put its money barrier at `agent-turn.ts`'s single `await dispatchToolCalls(...)`, deliberately *"rather than
inside `ToolRegistry.dispatch`"*, and then said the effect journal's state machine *"has to be written at exactly
this point in exactly this path."* It does not. A model turn dispatches a **loop** of tool calls, so a checkpoint
that runs once per turn cannot record which individual effect was prepared, dispatched or settled. The money
barrier is per-TURN and stays exactly where ADR-0077 put it, for exactly its reasons; the journal is per-EFFECT
and must sit at the one place a single effect is visible. ADR-0077's own stated worry — that per-call placement
"would have to be re-proven for every dispatch path" — is answered by the fact established in Context: there is
one sink, not a path per producer.

Considered instead: a fourth `RunStore` method (rejected — ADR-0079's own precedent made the lease a separate port
for the same reason, and `RunStore` is deliberately three methods); a required port on `ExecutionHost` (rejected,
and this is the closest precedent so it is argued explicitly — `ExecutionHost` is the *run's* host and does not
reach `AgentSession` at all, which is the one property the session decision requires); and an optional port
(rejected on ADR-0078 §4's exact reasoning — optional would mean a host that forgets it silently has no
guarantee, a fail-open default inside a fail-closed item).

The journal must **not** ride `#emitDurable`. That path is deliberately total for non-terminal events, so a UNIQUE
violation — which is the *successful* detection of a duplicate — would be swallowed and reported as a run failure.
It also cannot be a `RunEvent`: `run_events.run_id` is `NOT NULL` with a foreign key, and the store throws on a
session event.

### 8. Where the commit write sits, and why that placement is load-bearing

The dispatch ladder's `try` block ends in a classification that maps a throw to `tool_failed`, which is
**node-retryable**. A commit write placed inside it would mean a journal failure triggers the very duplicate the
journal exists to prevent. The settle write therefore sits outside that ladder, and this ADR amends ADR-0037 to
say that a side-effecting host throw is no longer node-retryable.

### 9. Composition, retention, and the durability scope

The journal write repeats ADR-0079's fence check inside its own `BEGIN IMMEDIATE`, using the run-history store's
check as the template, so a fenced process cannot journal an effect either. The row carries **no foreign key** to
its run: an `ambiguous` row is precisely the record an operator needs *after* the run is purged. Committed rows
are swept; **unresolved rows are never swept**, following the media-object grace precedent — without that, the
journal is the fastest-growing table in `history.db`.

The guarantee is **process-crash durability, not power-loss**: the database runs `synchronous = NORMAL`, and
CR-12's own failure statement is process death. Claiming power-loss durability by silence is the class of
overclaim this phase exists to remove.

### 10. CR-95: a mid-tool-loop budget pause is forbidden, and fails closed

A budget pause mid-tool-loop resets the node to pending and re-dispatches it from the start, repeating earlier
provider *and tool* calls — a duplicate-effect amplifier that this ADR's journal would otherwise have to absorb.
The short-term fix is non-deferrable and is decided here: **a budget pause is refused while a tool loop is in
flight, and the run fails closed instead.**

Precisely: a turn's tool loop is "in flight" from the moment its **first** tool call is dispatched until the
turn ends — not merely until that call settles. The distinction is the whole point, because the pause can only
arrive at a provider egress, which is *between* tool rounds: by then the earlier round has settled, and it is
exactly those settled effects that an approval would replay. So from the second provider egress of a turn
onward, a budget verdict that would pause does not pause — it fails the node terminally with the budget error,
**without replaying any earlier effect and without a further provider egress**. The first egress still pauses
normally: nothing external has happened yet, so a replay costs one provider call and the pause stays useful. The alternative shapes both lose: completing the loop past the cap spends money the user
capped, and pausing-then-resuming is the replay this item exists to remove. Failing closed is the only option
that neither overspends nor duplicates, and it is deliberately the more disruptive of the honest choices.

This fix does **not** depend on the journal and should land first: it removes the amplifier that would otherwise
generate the duplicates the journal has to absorb.

The long-term continuation checkpoint (provider messages, tool call/result pairs, round index) is a new
durable artifact of a different shape and is deferred with its trigger: a user who must resume a partially
completed tool loop rather than fail it.

## Consequences

### Positive

- The duplicate-free claim becomes true where it is claimed, and where it cannot be true the documents say so.
- The crash window closes at node granularity for every tier, without depending on args being reproducible — the
  property that makes a hash-only design fail silently.
- One chokepoint carries the guarantee, so a future dispatch producer inherits it rather than having to remember it.
- `CR-95`'s amplifier is closed in the same decision that would otherwise have to tolerate it.

### Negative

- **Two durable writes per effectful dispatch where there were none.** Both are small single-row writes, but they
  are on the hot path and the prepare must land *before* the effect, so it cannot be batched away.
- **Every shipping effect is tier 3**, so a crash during one halts the run and requires a human. That is strictly
  more interrupting than today — where the same crash silently duplicates — and it is the trade this ADR makes
  deliberately.
- **A release note that narrows a claim.** No new capability ships; what ships is an honest floor and the removal
  of a promise the code never kept.
- **The session path ships without an ownership guarantee.** ADR-0079 is runs-only, so two `chat-resume` processes
  on one session can still both dispatch; the journal's UNIQUE prepare detects it but cannot distinguish a live
  prepare from a dead one. Recorded as a limitation with its trigger: the first supported concurrent-resume flow.
- **A credential rotation mints a fresh identity**, so an effect whose args include a rotated reference degrades to
  tier-3 behaviour for that occurrence. Named rather than hidden.
- **Five ADRs are amended.** None is reversed, so all four are dated in-place amendments per the documentation
  standard, and the sentences being corrected are quoted rather than silently rewritten.

> Amended 2026-12-23: “All four” in the consequences is a counting error. There are five dated amendments
> listed above, covering [ADR-0027](0027-expression-sandbox.md), [ADR-0037](0037-engine-tool-execution-boundary.md), [ADR-0040](0040-node-retry-budget-above-the-chain.md), [ADR-0041](0041-external-action-governance-seam.md), [ADR-0077](0077-realized-cost-ledger-uses-the-conservative-commitment-barrier.md).

### Session privacy and disclosure refinement — 2026-10-02

[ADR-0098](0098-a-session-effect-row-holds-no-result-and-never-replays.md) now governs session correlations:
their rows keep no result, a matching prepare never replays, and the per-call engine-owned attempt id joins
all historical structural transcript rows for disclosure. That join is load-bearing **for completion evidence,
never for dedup**; run occurrence/replay semantics and `blocksResume` are unchanged. Session retention consumes
only the exact successfully read and disclosed committed snapshot, after the surface activates, and checkpoints
WAL after its owned transaction commits. The canonical contract is [effect-journal.md §8–§11](../reference/shared-core/effect-journal.md#8-needs_attention).

## 2026-10-10 — ADR-0103 lifecycle integration

Final effect health includes admitted unresolved tier-3 identities and typed/receipt failures observed before cancellation or caller catches; only matching acknowledged commit/discard clears pending identity.
See the [canonical engine lifecycle](../architecture/shared-core-engine.md#internal-departure-foundations-adr-0103)
and [CLI exit/remedy contract](../reference/cli/commands.md#exit-codes). Consolidated independent
acceptance is tracked in [current.md](../roadmap/current.md); Step 8 and final whole-wave
validation remain open. The accepted body above is preserved.

### W7 implementation landing — 2026-10-10

The approved W7 implementation and scoped independent reviews are complete. Final whole-wave
acceptance, per-item causal evidence, canonical landing checks and approved residuals are joined in
the [W7 closing register](../roadmap/phases/phase-2.6.5-core-reliability-remediation.md#w7-closing-register--2026-10-10).
This dated note preserves the earlier decision and status history; W8 and the phase remain open.

### PR #95 collision-guard correction — 2026-10-18

The maintainer review reproduced a long-argument collision: the display's prefix and
total-length marker had also fed the journal digest, losing different equal-length tails.
The dispatch now supplies the full redacted projection to the existing host-side canonical
hash. This restores §4's different-args refusal without hashing raw credentials or changing
session non-replay. The persisted version prefix also prevents a current literal preview
from matching a lossy legacy projection. All unversioned rows refuse matching prepare,
including unchanged small arguments; no fallback or migration invents an identity or
permission to repeat an effect. The exact projection and credential-equality
limits remain in [effect-journal.md](../reference/shared-core/effect-journal.md#11-secrets-what-a-row-may-hold).
This author correction is subject to fresh review and source-pinned validation in PR #95.

### PR #95 recognized-credential correction — 2026-10-18

The next independent review reproduced two incomplete recognized-value masks in the
full journal input: an opaque query value longer than 512 characters and a quoted
JSON password containing an escaped quote. Their remaining suffixes changed physical
SQLite digests despite changing only credentials. The correction consumes each complete
recognized value, preserving subsequent public fields. A new persisted digest domain
refuses older partial projections, including a current literal equal to an old projection;
it does not rewrite old rows or permit a repeated effect. This restores the existing
credential-equality requirement rather than adding a new hashing or secret-storage
decision. The exact current representation and compatibility limits remain in
[effect-journal.md §11](../reference/shared-core/effect-journal.md#11-secrets-what-a-row-may-hold).
An author sweep of the same class also reproduces multi-`@` URL userinfo retaining a
password suffix. One whole-authority projection masks through its last separator,
preserving the host and subsequent public fields. Fresh independent review and
publication validation remain required for the complete correction.

### PR #95 structural-credential correction — 2026-10-18

A separate security review at `63d8de41` confirms that a recognized credential
field could retain the rest of its value when an inner text pattern matched.
The structural field now decides before traversal; only a bounded, canonical
authentication-scheme label may survive. The same whole-value rule applies to
credential flags in both argument-vector spellings. The ambiguous `-p` port
exception does not classify explicitly named credential flags as public ports.
Native registry/store regressions retain original dispatch bytes while checking
credential equality and public-argument distinction. Prior digest domains remain
refused without rewriting history or granting retry authority. This restores the
existing §11 requirement; current details remain in its
[canonical contract](../reference/shared-core/effect-journal.md#11-secrets-what-a-row-may-hold).
Fresh independent reviews, a complete separate security sitting and corrected-source
publication checks are still required.

### PR #95 own-data projection correction — 2026-10-18

The next complete separate security sitting and library review at `c837cd41`
confirm a pre-existing own-data copying defect in the changed projection paths.
Assignment into an ordinary object could invoke an inherited setter instead of
retaining a nested public data member, causing different raw calls to share a
journal identity. Projection copies now define own enumerable data properties.
Declared-secret and media exclusions, top-level argument admission and raw host
dispatch are unchanged. The corrected persisted domain refuses earlier ambiguous
rows without rewriting history or granting retry authority. This restores the
existing different-args refusal; exact representation remains in
[effect-journal.md §11](../reference/shared-core/effect-journal.md#11-secrets-what-a-row-may-hold).
Fresh independent acceptance and source-pinned publication checks remain separate.

### PR #95 diagnostic projection order — 2026-10-18

The subsequent independent library and separate security reviews identify
truncation before recognition in tool-input and result-summary diagnostics. A
preview could remove the closing delimiter of an otherwise supported credential
shape. Both diagnostic paths now recognize complete spans before clipping. The
full journal projection and its current digest domain are unchanged; raw host
dispatch, model results and full spill content retain their existing handling.
The finite diagnostic policy lives in
[tool-registry.md](../reference/shared-core/tool-registry.md#result-bounding-and-spill-to-file);
this does not promise removal of arbitrary sensitive content. Fresh acceptance
and publication checks remain source-scoped.

### PR #95 summary normalization correction — 2026-10-18

A subsequent independent review identifies a regression in the diagnostic-order
correction: masking raw text before whitespace collapse loses the existing
recognition of multiline quoted values in one-line summaries. Summary generation
now normalizes the complete materialized text, recognizes complete spans, then
clips. The full journal projection, raw result/spill and recorded replay contract
are unchanged. The [canonical diagnostic contract](../reference/shared-core/tool-registry.md#result-bounding-and-spill-to-file)
owns this finite behavior; no historical-content rewrite is introduced.

### PR #95 corrective review landing — 2026-10-18

The complete corrective implementation at `ba14b1bd` has two NEW clean cumulative
independent review rounds and a NEW separate clean defensive security sitting.
The [correction register](../roadmap/phases/phase-2.5.5-hardening-and-remediation.md#pr-95-corrective-review-completion--2026-10-18)
owns exact source, coverage, execution limits and published-source validation.
Earlier pending review notes retain their historical attribution. Canonical
projection/compatibility contracts remain authoritative; this landing rewrites no
history and grants no automatic effect retry or whole-wave completion.


### PR #95 split-credential recognition clarification — 2026-10-18

> Amended 2026-10-18: The second maintainer systematic report identifies supported
> token families and LF/TAB-split credential suffixes escaping finite masking.
> Recognition now covers the complete supported original span before summary
> normalization or diagnostic clipping; ambiguous token-alphabet continuation
> after LF/TAB is conservatively part of that span. Ordinary spaces/punctuation
> separate surrounding public prose. This refines recognized-credential
> projection rather than promising removal of arbitrary sensitive content.
> The [finite masking contract](../reference/shared-core/built-in-tools.md#finite-diagnostic-credential-masking)
> and [journal compatibility contract](../reference/shared-core/effect-journal.md#11-secrets-what-a-row-may-hold)
> own current details. Raw dispatch/model content and historical rows are not
> rewritten, and no effect retry authority is added. New independent review,
> separate security and corrected-source publication checks remain pending in
> the [second correction register](../roadmap/phases/phase-2.5.5-hardening-and-remediation.md#pr-95-second-systematic-review-corrections--2026-10-18).

> Partially superseded 2026-11-12 by [ADR-0125](0125-file-writes-preserve-security-metadata-through-a-native-host-adapter.md):
> every built-in `write_file` call is tier 3, including overwrite/new/empty and
> byte-identical writes; `edit_file` remains tier 3. Final content alone is not
> a receipt for inode/security-metadata publication. The existing durable claim,
> resume gate, strict retained evidence and session non-replay remain; no second
> native effect journal is introduced. Historical overwrite exclusions are
> preserved above as history. The canonical [journal predicate](../reference/shared-core/effect-journal.md#3-what-is-journaled)
> and metadata contract own the new scope and crash cuts. Implementation and
> native security acceptance remain open.


> **Implementation receipt — 2026-11-13:** the MVP-3 refinement described above
> was subsequently implemented and independently accepted on `development`; the
> [implementation checkpoint](../roadmap/phases/phase-2.6-conversational-authoring.md#mvp-3-development-implementation-checkpoint-2026-11-12)
> records its scoped evidence. Earlier implementation-pending wording retains
> its historical design-checkpoint meaning. The
> [additional PR #99 correction increment](../roadmap/phases/phase-2.6-conversational-authoring.md#pr-99-correction-plan-2026-11-13)
> remains open and requires fresh acceptance; no merge or publication is claimed.


> **Clarified 2026-11-13 by accepted [ADR-0126](0126-native-write-admission-and-recovery-keep-explicit-lifetime-proof.md):**
> A post-claim native admission or cleanup failure is not proof for discarding
> a tier-3 effect. Unresolved evidence retains the existing attention/no-retry
> behavior. Caller cancellation and independent effect-attention disclosure
> are separate facts; no new tier, session replay or retry authority is added.
> The [native contract](../reference/cli/native-filesystem-metadata.md#fixed-failure-facts-and-caller-outcomes)
> owns the fixed host boundary and outcome table.

## Amendments — 2026-11-17 (PR #99 review)

> **Amended 2026-11-17.** The "implementation pending in MVP-3 Step 2" note above has since landed: MVP-3 Step 2 was implemented and accepted on `development` on 2026-11-12 (see `docs/reference/shared-core/effect-journal.md`). Final-head gates remain with the maintainer.
