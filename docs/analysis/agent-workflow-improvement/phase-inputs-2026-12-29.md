# Decisions and evidence for Phase 2.7

> Planning input · 2026-12-29 · [Index](README.md) · [Terms](../../glossary.md)

**Recommended first investment** — instrument the current paths and build a
read-only experiment in which six assignments can finish on two slots while
the parent model is unavailable. Withhold one observation, fix just that
assignment and demonstrate how the final answer changes. This exercises
queueing, custody, independence, verification and repair in one small case.
Run it through the two actual chat hosts before raising the target to 100
and then 200. The [200-session fixture](team-trial-2026-12-29.md) exercises
the worker path and a simulated collector. The final eligible consumer
still needs end-to-end qualification.

The [Phase 2.7 plan](../../roadmap/phases/phase-2.7-agent-workflow-coordination.md)
owns scope, workstreams and acceptance. The letters in the investigation
below describe the original experiments and are local to this analysis.
The [current roadmap](../../roadmap/current.md),
[delegation contract](../../reference/contracts/delegation-io.md) and accepted
decisions govern any implementation.

## Fit with work already planned

Keep the order recorded in [Wave 6](../../roadmap/current.md#wave-6--hands-voice-and-lineage)
and [Wave 7](../../roadmap/current.md#wave-7--orchestration-and-the-gate).
Reconcile existing increments against the remaining acceptance criteria before
assigning a work item. The [MVP-12 record](../../roadmap/phases/mvp-12/implementation-log.md)
and [integrated results](../../roadmap/phases/mvp-12/results.md) still carry
qualification under D106. Passing an isolated study cannot close that work.

| Existing owner | Reuse now | Evidence still owed or decision needed |
|---|---|---|
| [2.6.N](../../roadmap/phases/phase-2.6-conversational-authoring.md#26n--child-session-foundation-catalog-spawn-standardized-io-lineage) | Catalog child, standardized I/O, nested read-only tree, questions, Activity, origin checks, eligible follow-up and root accounting | Independent parent progress during a wait, addressed steering and approvals, interruption and eligible continuation, durable lineage and recovery, private artifacts, scoped cancellation and cleanup. Demonstrate cost roll-up after restart |
| Joint lineage, D52 | Current [run events](../../../packages/shared/src/run-event.ts) and existing consumer behavior | Settle child and nested-run identity together. Test old event readers, attribution, ordering and parent selection with overlapping child identifiers. Avoid committing a provisional public protocol for groups |
| [2.6.P](../../roadmap/phases/phase-2.6-conversational-authoring.md#26p--workflow-composition-the-subworkflow-node--schema_version-11) after N | Existing engine, parser, run plans, budgets, effects and checkpoints | Row 14. Demonstrate opt-in authored composition, migration instructions, nested output and cancellation, unchanged 1.0 runs and rejection of the new node in 1.0. Preserve the deferral of dynamic invocation from a workflow node |
| [2.6.O](../../roadmap/phases/phase-2.6-conversational-authoring.md#26o--on-the-fly-generation--parallel-orchestration-highest-risk) after P | Existing bounded ephemeral specialists, generated read-only inline runs, reviewed save and saved-run launch path | Row 13 and its dedicated generation security review. Require validated one-off work, independent parent use, guarded resume, explicit parallel results, private definitions and a clean catalog. Refuse malformed, secret-bearing and overprivileged proposals |
| Proposed finite group | [Existing mechanisms](coordination-2026-12-29.md#build-on-the-current-owners) and [child research](../chat-child-execution-2026-12-04.md) | N supplies the single-child foundation. O owns sibling concurrency and group waits, including catalog siblings. Reconcile the existing read-only subset before integrating parallel groups. Isolated pilots cannot close these requirements |

In particular, [ADR-0200](../../decisions/0200-chat-delegation-runs-on-independent-read-only-child-sessions.md) through [ADR-0204](../../decisions/0204-a-model-authors-a-workflow-but-the-person-confirms-its-run.md) established useful parts of the experience.
[ADR-0240](../../decisions/0240-select-live-models-for-specialists-and-workflow-nodes.md), [ADR-0241](../../decisions/0241-coordinate-dynamic-workflows-in-the-root-chat.md), [ADR-0242](../../decisions/0242-continue-eligible-agents-across-chat-turns.md) and [ADR-0245](../../decisions/0245-preserve-the-origin-of-a-delegated-message-across-session-readers.md) constrain how they compose. Use the current
model selection rule. The earlier [ADR-0231](../../decisions/0231-offer-reviewed-model-choices-to-the-chat-orchestrator.md) is withdrawn. Retain the existing
approval rules for commands, writes, network and MCP. No new permission is
implied by accepting a work list.

## Proposed order of investigation

The rows are dependency order for experiments. Shipping still follows the
roadmap and the required design decisions. The letters are local to this study.

| Step | Smallest useful deliverable | Stop or proceed on this evidence |
|---|---|---|
| A · Observe | Test-only boundary counters and exact identity sets on existing turns, ordinary workers, adaptive plans and fixed workflows | Reproduce the [order reversal](experiments-2026-12-29.md#reverse-the-release-order), simultaneous returns, missing fifth check, byte clipping and an incorrect final assertion. Attribute each loss to its first boundary |
| B · Protect ordinary work | Bounded delivery and clear diagnostics for existing calls with the same published semantics | At 16 and 17 mixed calls, prove atomic refusal where required and preservation of earlier work. A busy recipient sees an explicit outcome. At 12 large replies distinguish an intact return, a preview and an unusable report. No duplicate delivery |
| C · Prove the proposal offline | Deterministic admission, reserved returns, scheduling, revision checks and independent recomputation using a synthetic clock and no real model | Six on two, one late correction, a refused claim, a blocked recipient, one pending question and one lost notification. No hidden starts or stalls. Run generated orderings before integrating a model |
| D · Exercise both hosts privately | One finite foreground group of direct, read-only assignments with an approved route. Local coverage, inspection, scoped stop, partial review and selective repair | A blocked root model cannot block collection. The same fixture produces the same facts in Home and standalone. An unavailable final model leaves an honest local result. Existing interactions and normal single-agent latency remain intact |
| E · Qualify scale | Widen only measured combinations of workload, language, host and route. Exercise 20, 100, 200 and 256 positions, nested requests and simultaneous groups competing for resources in separate chats | Meet the [evaluation gates](evaluation-2026-12-29.md#suggested-decision-gates). Test 100 × 5 and 200 × 5 on four slots, slow receiver, compacted parent, late cancellation, unpriced call and changed source. Publish refusals and unknowns. A correct refusal protects the user but does not qualify support for that size |
| F · Assess reuse | Portability review, deterministic workflow comparison, input changes, saved-run confirmation and trial replay | Preserve fixed behavior under changed inputs and reversed order. Refuse to represent live behavior that the destination cannot enforce. See the [workflow trial](workflows-2026-12-29.md) |
| G · Evaluate cooperation separately | Compare isolated readers, a shared original input, a parent relay and [directed exchange](collaboration-2026-12-29.md#communication-protocol-to-test) on synthetic evidence | Require a measurable net increase in correct decisions or lower cost at matched quality. Count information exposure and contamination. Leave exchange disabled if a shared input performs as well |

**Decision after D.** If value comes mostly from exact checks, ship the
single-agent and authoring improvements through their own reviewed paths.
If independent work often wins but transport dominates, improve pacing and
collection before increasing concurrency. If losing a foreground group on
close is unacceptable, complete the durable design before public use. If
the gains depend on unauthorized information flow, discard that variant.

## Cross-cutting work for the root and workers

1. **During A and B**, record the differences between requested, granted,
   wired and actually offered tools, completed calls and verified outcomes.
   Include a required tool that disappears before dispatch. Preserve all
   established restrictions. See [tool use](tool-use-2026-12-29.md).
2. **During C**, start with explicit briefs and an owner-isolated live
   [task record](agent-context-2026-12-29.md#what-a-scratchpad-should-contain).
   Compare automatic host updates with model-authored annotations. Test
   compaction, correction and disposal before retaining anything new.
3. **Before D enables guidance for children**, decide which project
   instructions and skill sources can be supplied, how the operator sees
   the exact recipients and how to handle new nested instructions. Begin
   with a reviewed, versioned selection. Evaluate child-initiated skill
   reads separately. A missing decision leaves the explicit-brief path
   available. Never infer consent from the parent's active context.
4. **Before G**, decide whether the host can deliver a fact to a named
   dependent worker. Reproduce [withdrawal and stale update cases](directed-communication-2026-12-29.md)
   with real receipt and cancellation owners. Compare against sharing
   the original source. Keep blind reviews isolated.

## Decisions to resolve before changing contracts

| Question | Recommended position | What would change it |
|---|---|---|
| What does accepting 100 mean? | One immutable list, 100 accountable positions, explicit required observations and a bounded start window. Make a fresh-agent mandate separate | A truly unknown list needs adaptive discovery, followed by a new admission |
| What counts as the default worker ceiling? | Protect the published 20 unless explicitly changed by the operator. Distinguish an absent preference from an explicit unlimited choice | The [16-cell configuration trial](experiments-2026-12-29.md#confirm-what-controls-the-number-of-live-workers) shows current precedence. Resolve intent under [ADR-0202](../../decisions/0202-delegation-limits-and-budgets-are-operator-controls.md) and explain compatibility before modifying it |
| How much proof can be retained? | Require a complete, permitted final consumer path and bounded capture capacity. Admit a smaller plan only with visible changed scope | A new representation must preserve recipient decisions, expiry, retraction and every required source under equivalent tests |
| Who can consume the answer? | Specify operator, immediate parent and any required external reviewer separately. Require exact receipts at the promised boundary | A local-only output can reduce disclosure and cost if it fully answers the request |
| How far may agents talk? | Initial workers receive approved briefs and return to their immediate parent. Test directed one-hop exchange separately | A favorable controlled trial and an accepted communication and retention decision, including withdrawal and onward use |
| How long may work live? | No new persistence in the first experiment. Close visibly ends live work. Keep current durable accounting and effects | Strong evidence for resume justifies protected lineage and recovery with a deletion policy, ownership and migration |
| What can become YAML? | Only an independently validated fixed procedure whose required checks survive export | A new workflow capability needs its own decision, tests and versioning review |

For example, the [current grant registry](../../../apps/cli/src/chat/evidence-grants.ts)
limits the distinct contributors in a composed scope to 256 and cached
combinations to 4,096. A 256-member plan may need additional contributions
from discovery, questions and repair. Calculate the actual composition path.
Where supported, use disjoint local views and an allowed final result.
A digest still inherits the restrictions of its inputs. If a required
projection cannot be represented, reject it. Never reset the registry,
strip provenance or split a request to escape a limit.


## Recovery is a product choice

There are three different promises. **Inspect** means read what remains
under current authority. **Continue** means perform new eligible work with
a proven lineage and an explicit spending decision. **Resume** means
recover a previously admitted procedure under a documented checkpoint.
A saved summary can support the first. It cannot establish the other two.

| Interruption | What the person must be able to infer | Condition for further work |
|---|---|---|
| Before acceptance | No group admission occurred. Planning may already have cost money | Validate a new proposal. If acceptance is uncertain, reconcile it first |
| Admitted, waiting for a slot | Some positions have no attempt | A live claim must still match the current generation. On a fresh host require new admission unless a durable protocol proves safe recovery |
| Charged or possibly sent, no final outcome | Charge or delivery is uncertain. A cancelled view cannot change that fact | Keep the original usage owner, inspect status and block unattended repeat. Account for late settlement once |
| Local result retained, notification lost | A permitted live reader can rediscover the current result | Recover the view without starting a worker. Confirm which audience actually received it |
| Closing model requested, then a source changes | A draft may be billed and unusable | Invalidate the affected facts, recheck the current set and seek a new decision when needed |
| Partial answer accepted, gap set changes | Previous consent covered different omissions | Reopen the review. Never drop the new omission into the old agreement |
| Conversation closes or the process dies | Live assignments and capabilities end. History and unsettled obligations may remain | On reopen show only confirmed durable information. Missing evidence stays missing. Fresh authority is required |
| Archive, restore, deletion or old binary | Explain which data remains readable, pending removal or outside the selected scope | Follow supported history lifetimes and migrations. An older reader must decline incompatible recovery safely |

The **live experiment** adds no durable payload. Explain the cost of closing
before a large job starts. A future **durable option** would need an accepted
record of the admitted plan, versioned sources, minimum authorized artifacts,
settled and ambiguous attempts, reviewed gaps and a fenced owner. Separate
that design from a promise to resume model conversations. Check owner loss
and file contention across processes, schema upgrades, unreadable journals,
quota during checkpoint, restart with changed permissions, removal of one
child and expiry during a restore. Test interruption on both sides of every
commit that hands off custody. A dead owner's late callback cannot claim a
new attempt.

[CLI history](../../reference/shared-core/database-schema.md) is unencrypted
at rest under [ADR-0050](../../decisions/0050-cli-history-db-at-rest-posture.md). Do not silently turn it into a store of worker transcripts.
Decide what may be retained, where, for whom, at what byte and time limits,
what survives deletion under existing accounting duties and how recovery
is explained. Reconcile with [ADR-0222](../../decisions/0222-inspect-delegated-work-and-recover-without-replay.md), [ADR-0232](../../decisions/0232-delete-selected-chats-with-a-recoverable-record.md), [ADR-0256](../../decisions/0256-recover-individual-workflow-and-agent-history-items.md) and [ADR-0258](../../decisions/0258-allow-readers-during-selective-history-changes.md).
Keep the existing [session usage](../../../packages/db/src/session-usage-store.ts)
and [workflow effect](../../../packages/db/src/effect-journal-store.ts)
owners under [ADR-0211](../../decisions/0211-send-once-and-recover-by-operation-outcome.md), [ADR-0214](../../decisions/0214-delegated-attempts-use-the-root-chat-ledger.md) and [ADR-0080](../../decisions/0080-durable-effect-journal-and-the-tiered-effect-contract.md). Reusing a history row as a grant or
a model retry instruction fails the design.

## Delivery boundaries and review

| Area | Proposed responsibility | Keep outside |
|---|---|---|
| `packages/shared` | Strict Zod validation at a new trust boundary, identities and reviewed common outcomes | Model-generated identifiers as authority, duplicate schemas |
| `packages/core` | Pure TypeScript transitions, dependency logic, coverage and deterministic assessment. Inject time, I/O and capacity | OS calls, terminal state, database drivers, provider SDKs |
| `packages/llm` | Normalized attempts, stream settlement, usage and verified route pressure through the existing seam | Agent policy and vendor types outside adapters |
| `packages/authoring` | Existing generated restrictions, validation, portability diagnostics, round trip and sample behavior | Captured capabilities or executable free-form coordination scripts |
| `apps/cli` | Composition, operator decisions, route admission, worker lifecycle, local projections, Home and standalone parity | A second orchestration implementation per host |
| `packages/db` | Current accounting and effects. Only after a separate decision, migration and tested private retention | Ad hoc persistence, credential material and implicit reauthorization |

Begin with the existing packages. The proposal needs no new runtime dependency.
After a decision, update the single affected canonical contract in
[reference](../../reference/README.md), with compatibility tests. Record
clarifications by dated amendment and replacements by a superseding ADR.
Keep performance observations out of normative limits until qualified.

**Review scenarios.** A source is untrusted even after an agent paraphrases
it. Verify the following with benign synthetic fixtures and explicit expected
readers. Include a restricted status title, a source withdrawn between
preparation and send, a changed connection, a question answered after
cancellation, an identical name in another group, hidden work during search,
a stale result after replacement and an oversized report at the terminal.
Check that every recipient is authorized, including other workers and
models. Keep excluded content out of logs, titles, support recordings,
exports and private drafts, including derived material. The operator
can inspect the reason without opening a new transfer. Follow the
[security standard](../../standards/security-review.md) and
[logging standard](../../standards/logging-and-observability.md).

**Qualification.** For a future implementation, apply the
[testing standard](../../standards/testing.md), the repository's full
`pnpm run ci`, relevant coverage and platform checks. The 90% line and
branch floor for core, LLM and MCP is distinct from the current
`pnpm coverage:enforced` subset. Use `pnpm coverage` for all three and
`pnpm coverage:web` for CLI Web and MCP. Add both host journeys, packaged
tests and measured live profiles. Keep D64's rigor pass, a new complete
cumulative review clear of blocker, high and medium findings and a separate
security sitting for security-sensitive increments. Preserve the additional
generation review for O.

**Rollback.** Disable new admissions first. Let the existing owner drain or
visibly cancel its accepted set, reconcile pending usage, expire grants and
retain the operator's permitted inspection path. Never translate an unfinished
group into hundreds of ordinary calls. Keep old files readable. For a durable
change require a version-aware reader and a tested recovery path before
rollout. On a regression in ordinary chat or workflows, restore their earlier
path independently.

## The demo that should earn the next investment

Ask the same person to inspect one release, correct a single discrepancy
and prepare the next release's procedure. In an ordinary question they
should reach a correct answer without planning overhead. In a large review
they should locate the missing item, its source, its cost and the smallest
safe next step. On rerun they should see what changed and which promises
still hold. Require evidence for all three outcomes before presenting
this as a better overall product.
