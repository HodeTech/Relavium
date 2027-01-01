# PR 118 review · independent delegation and Sonar

2027-01-01 · Development review · Phase 2.7

[Phase index](README.md) · [Decision](../../../decisions/0304-separate-completed-direct-reads-from-new-assignments.md) · [Delegation contract](../../../reference/contracts/delegation-io.md) · [Pull request](https://github.com/HodeTech/Relavium/pull/118)

## What interrupted the user

The reported approval did not exist. The model turned a transfer
refusal into an instruction to the user. Opening Activity could not
approve the ten rejected calls. No work was queued for approval.
Do not repeat a batch without checking which workers actually started.

The two transcripts describe different failures. The counts below
come from the recorded launches, receipts and tool outcomes for those
two chats. Assistant prose alone cannot establish these counts.
The investigation read existing records without continuing either chat.

| Observation | New hierarchy | Later request after twenty direct reads |
| --- | --- | --- |
| Accepted work for the new request | Ten leads and twenty children | None of ten lead calls |
| Where it stopped | Tool selection at the lead | Parent transfer check before launch |
| Evidence | Each lead had only `delegate_task` and `delegation_status`. All twenty children had empty grants and empty wired lists. | Earlier single-read results and their derivatives were in scope. Ten attempts received transfer refusals. |
| Completed child reads for this request | 0 of 40 | 0 of 40 |
| Useful next action | Give each lead the read capability its children require. Ask it only to coordinate. | Start independently with the new brief. Inspect prior results locally if needed. |

In the first chat each lead made three model requests and each leaf
made one. A completed conversation can contain zero successful tool
calls. Sixteen later reads by the main assistant were separate work.
All four file discovery and reading tools were absent at the children
because the lead lacked them. Depth alone did not prevent reads.

The second transcript includes restored history. The earlier direct
batch had eighteen usable results and two failures. One listing hit
the 200-entry limit. Another worker lacked a usable final answer.
The record does not establish why that answer was missing. Two
automatic deliveries carried six and seven results. The counts measure
different things and must not be added. The restoration banner does
not establish that resuming caused the earlier refusals.

## What changed

A report can influence a new brief even when the brief never quotes
the report. Reading a result in the parent gives no permission to
send derived material to another worker. This holds even on the same
model. The original check stopped that transfer. Its recovery text
implied that the user could approve it somewhere.

The [contract](../../../reference/contracts/delegation-io.md) now
explains when the engine sets aside historical direct-read material,
including answers and stored summaries, before a new user turn.
The original stays available. An inseparable summary may also omit
other context. Reading a report again can restrict the rest of that
turn. A user who needs an independent assignment under a still-active
restriction can start a new chat with only the new brief.

Activity can show recorded results and eligible actions for a selected
worker. It cannot turn a refused call into an approved one. A notice
about earlier evidence being unavailable on a connection requires no
action. Actual consent prompts for other operations remain separate.

A nested temporary reader that explicitly requests reads now stops
if none survive admission or wiring. Intentionally text-only work
remains valid. A lead with a read grant can itself read. Check actual
calls to verify a request for coordination only.

## Reproduction and regression checks

Use [delivery tests](../../../../apps/cli/src/commands/chat-delegation-delivery.test.ts)
and [host tests](../../../../apps/cli/src/delegation/host.test.ts) with
the [projection tests](../../../../packages/core/src/engine/session-evidence.test.ts).
Run with the workspace packages built.

```sh
pnpm --dir packages/core exec vitest run src/engine/session-evidence.test.ts
pnpm --dir apps/cli exec vitest run src/chat/evidence-grants.test.ts src/delegation/host.test.ts src/commands/chat-delegation-delivery.test.ts
```

Both CLI paths exercise a new user request after twenty direct reads.
The scripted planner issues ten briefs with read access, collects only
their new IDs and receives ten summaries. Each of twenty distinct
children performs two successful reads, two children per lead. The
old result marker and old derived answer are absent from the new
request. Each lead receives precisely the two expected child reports. The
parent does not receive the raw leaf answers.

The four combinations cover one group with 30 slots and two groups
of five leads with the default 20 slots on each surface. The latter
uses paged context lookups for automatically inherited leads. It checks
completion before starting the next group without reading reports.
Selected routes, including an explicit inherit choice, and pinned
effort can still restrict later launches. The test does not demonstrate
30 concurrent workers on a 20-slot tree or guarantee that a live model
will choose this schedule. The provider is scripted. There is no paid
model qualification here.

### Additional replay with two earlier failures

A local fixture variation at `c579fb8d9` repeated all four cases
with eighteen completed readers. For direct reader 19, list a
directory with more than 200 entries. For reader 20, read the file
and end with an empty answer. Assert both recorded failures, allow
automatic returns, acknowledge them separately and wait for the
delivery frames before issuing the new instruction. Also check that
the prior error text and automatic answer are absent from the next
user request. Keep all four hierarchy assertions above.

The first attempt at this variation mistook an automatic parent turn
for the next human turn and failed the marker check in all four cases.
After fixing the fixture to distinguish those requests, all four
passed without product changes. This reproduces the outcome mix,
without claiming the original missing answer had the same cause or
that automatic deliveries always have the same grouping. This was
an extra local experiment outside the committed test matrix.

## Shared budget regression

The expanded guidance changed admission for a parent request when a
worker already held part of a 9,000,000 microcent budget. Both
`fail` and `pause_for_approval` expected the parent to reach the
inline workflow and the inline request to be refused. Instead, the
parent stopped before it had a workflow result. The two failures
reproduced in isolation.

At `97bbc9ef2` shorten the delegation instructions by 857 UTF-8
bytes. Keep the exact count, call limits, grants, route and attribution
rules. The [five budget cases](../../../../apps/cli/src/chat/inline-worker-budget.test.ts)
and [thirty prompt checks](../../../../apps/cli/src/chat/default-agent.test.ts)
passed together. No price, spending limit, provider receipt, test
expectation or approval policy changed to achieve this result.

The direct delivery controls also require precise guidance for twenty
additional workers, consecutive tool rounds in the same user turn,
single-call routes and a bounded status wait. At `0cfb43055` restore
the exact phrases after four prompt assertions failed, keeping a net
842-byte reduction relative to `c579fb8d9`. The four direct and four
nested controls passed together with the shared budget controls and
prompt check.

## Original Sonar report

The [original check](https://github.com/HodeTech/Relavium/runs/164301814751)
on `4585551895b69ff8c7ef39aaa41894c02d58fe92` failed one condition.
New reliability was D against A. Security and maintainability were A,
duplication was 0.1% and the hotspot review condition passed. The
open issue search covered 615 distinct keys in 151 files under 39
language-specific rules. Sonar marked 170 critical, 216 major and
229 minor. Only one was classified as a bug. The remaining 614 were
code smells.

The bug was `typescript:S2871` in the portable workflow test helper.
The assertion checks two multisets of node IDs. Both sides now use
the same locale-independent code unit comparison and retain duplicate
IDs. This explains the gate failure. It does not explain either
delegation incident.

The [issue ledger](pr-118-sonar.csv) records the original file and
line on that commit for each key. The category points to the review
decision below. Compare by issue key with the [current PR findings](https://sonarcloud.io/project/issues?id=HodeTech_Relavium&pullRequest=118). Counts describe the original analysis. A changed
line alone is insufficient evidence of closure.

| Category | Rules | Decision |
| --- | --- | --- |
| Ordering | S2871, S4043, S1994, S1121 | Make comparison, iteration and state assignment explicit. Preserve multiplicity and traversal order. |
| Control flow | S3358, S3776 | Of 185 nested conditionals and 156 complex functions, prioritize status, navigation and decision paths. Split out display and action decisions. Keep remaining stateful paths visible for further work with transition tests. |
| Parsing | S5843, S6353, S6397, S8786 | Separate preview and review patterns. Bound worker IDs, separate spaces from task content and avoid rescanning partial numeric runs. Check English and Turkish instructions. |
| Guards | S6582, S3626 | Simplify presence checks where the comparison still rejects a missing object. Preserve explicit exits where TypeScript requires a returned value. Keep distinct guards when both sides may be absent. |
| Diagnostics | S7722, S7723, S5906, S3863 | Use fixed error text, explicit construction, collection assertions and consolidated imports. |
| Local structure | S7721, S4323, S7737, S7750, S7753, S7778 | Move independent helpers out of closures and simplify aliases, defaults and list operations where equivalent. |
| Clocks | S1940 | Preserve rejection of invalid readings. Reversing a negated comparison can admit NaN. |
| Lifetime | S7059, S7503, S7747, S6671 | Keep startup tied to the completion promise, asynchronous rejection semantics, listener snapshots during reentry and existing Error subclasses. |
| Contracts | S107, S2004, S4138, S7784 | Keep signatures, transaction ownership, counted key presses and JSON normalization until a separate change can demonstrate equivalent contracts. |
| SQLite | CreateOrReplaceCheck, S1138, S1192 | The 19 PL/SQL findings target pinned SQLite migrations. SQLite trigger syntax, writer guards and migration checksums govern these files. Leave the SQL intact. |

The review left the quality profile, thresholds, exclusions and remote
finding states untouched.

## Reanalysis and remaining work

The [intermediate check](https://github.com/HodeTech/Relavium/runs/164328142539)
at `c579fb8d9` removed 293 of the original keys from the open set,
including S2871. Two new keys brought this scan to 324. Reliability was C. These rows were new to this scan and
are outside the original ledger.

| Key | Check | Correction in `841ee6d93` |
| --- | --- | --- |
| `AaLO0YJOuQVapMteWQaz` | S7727 in `delegation/host.ts` | Forward only the tool ID to the predicate. Apply this consistently in grants, admission and wiring. The original single-argument predicate ignored extra arguments. |
| `AaLO0X2UuQVapMteWQay` | S5906 in `chat/comparison-run.test.ts` | Assert the identity of the mounted popup snapshot with `toBe`. Keep both the frame wait and the selected-row check. |

The four focused files passed 395 tests after both corrections.
The [code check](https://github.com/HodeTech/Relavium/runs/164334496900)
on `f63dd2cf2760b65a89bd1d1a866a8056271717ee` passed. Both new keys
were absent. Reliability, security and maintainability were A.
Duplication was 0.1%. Sonar reported zero bugs, vulnerabilities
or hotspots and 322 code smells. Severity among those smells
was 161 critical, 101 major and 60 minor. Severity is distinct
from issue type.

The [ledger](pr-118-sonar.csv) marks each of the 322 carried keys
with `yes` and gives the corresponding line on `f63dd2cf2`.
The other 293 were absent from the open set. This comparison
uses the PR's open issues across all result pages. It does not
reclassify an absent key as an individually verified code fix.

### Review queue for the 322 carried findings

- **149 complex functions and 87 nested conditionals.** Split the
  remaining decisions by behavior. Start with the pressure simulation,
  composition review and procedure flow. Preserve the service trace,
  display order, quoted costs, cancellation and resume evidence.
  For binding checks retain equal acceptance and rejection of the
  same schema and input matrix. A display-only change must not
  initiate a request or change the selected action.
- **41 optional-chain suggestions.** Keep explicit ownership and
  presence checks where two absent values might compare equal.
  Simplify individual guards only with missing-record, stale-record
  and matching-record cases.
- **12 clock checks, eight lifecycle checks and six API or transaction
  checks.** Keep the invariants in the table above. Evidence for a
  replacement must cover invalid time samples, reentrant listeners,
  cancellation, rollback and the original serialized workflow.
- **19 SQL dialect findings.** Leave migration bytes unchanged. Review
  dialect attribution separately from migration authoring. Do not
  change or exclude SQL to alter the score.

A passing reliability gate alone cannot close this queue.
