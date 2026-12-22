# MVP-12 unit 4 — Finish a report after a tool failure

> [Development results](results.md#entry-decisions-and-shell) · Plan dated 2026-12-14 · [Phase plan](../mvp-12.md) · [Activity and worker assignments](delegation.md)

When an attempted write ends a long review, answer four questions in order. Did this file change? Which parts of the conversation survived? Which reports reached the main agent? What can I do next without repeating earlier actions?

## The reported incident

The pasted transcript shows a failed `write_file`, a `tool_failed` terminal summary naming both `read_file` and `write_file`, usage totals and a warning about possible repeated actions. The person could send a new message and chose a different destination. They recall possibly using Ask. S11 also describes an interrupted multi-worker review and incomplete reports. Treat these as reproduction targets. There is no verified session record connecting them to each other or establishing mode, target, arguments, approval, exact cause or the content of the next request.

**What the error establishes.** `apps/cli/src/render/tui/chat-projection.ts` builds the workspace hint from static text. The listed failures can include earlier calls in the same turn. The footer cannot tell which one was fatal, whether a parent directory was missing, whether a write took effect or whether a result was kept. Cache percentage measures a provider's accounting. It says nothing about retained messages.

**What current code does.** In `apps/cli/src/engine/tool-host/fs.ts`, `discover` applies root ignore rules to find and search. `readOne` for a literal path, `listOne` and `admitWriteTarget` have their own scope and file checks. Git ignore status alone does not prohibit a direct write. A confined, ordinary report under an ignored directory should be writable with the same mode rules as a visible sibling. Preserve the distinction between Git tracking, search visibility, read permission and write permission. Never move a private report into a potentially tracked location as an automatic workaround.

**One concrete failure path.** `prepareWrite` checks whether a missing parent may be created. Without `createDirs: true` the write throws `FsCapabilityError`. In `packages/core/src/tools/registry.ts`, an ordinary failure of a governed write does not receive the pre-effect correction reserved for `ToolPreparationError`. Thus an otherwise fixable parent-directory omission can end a turn before its approval card. The [probe](#baseline-checks) reproduced the filesystem branch. It did not run the original chat. Other possibilities include exhausted corrections, an unavailable target or a failure outside preparation. Do not choose between them from the pasted footer.

## Baseline checks

On 2026-12-14 at `e30679342`, macOS arm64, Node 22.23.1, a disposable workspace and separate temporary operator home exercised `createNodeFsCapability` with sandboxed scope and writes enabled. Create a root ignore file containing `/ignored/`. Create sibling folders `ignored` and `visible`. For each row prepare the same five-byte text, execute once on successful preparation, release the prepared operation and compare a literal host read with the file bytes. The paths below describe the fixture only.

| Attempt | Ignored | Visible |
|---|---|---|
| Write `report.md` directly in each existing folder, no parent creation | Succeeded, bytes and literal read matched | Same |
| Write `deep/report.md` with the subfolder absent, parent creation off | Preparation failed with `FsCapabilityError` | Same |
| Write `deep/report.md` with parent creation on | Succeeded, bytes and literal read matched | Same |

From the workspace root, the bare `report.md` glob returned no rows in find, search or recursive list. Find and search both reported zero candidates and `incomplete: false`. With `**/report.md`, find and search saw the two visible files. Find charged zero content bytes and searching the fixture literal charged ten. Recursive listing returned all four. This is a controlled check of the CLI filesystem implementation and native publication, outside the model loop, journal and approval UI. Remove only the temporary fixture. Convert it into a permanent paired regression, then run the same cases through the full chat stack.

**Registry check.** A second disposable fixture at `24a69a9cf` repeated the two destinations through `createToolRegistry`, the production `write_file` definition, a fresh in-memory run effect journal and a controlled approval hook. The same four outcomes appeared in both trees. A missing parent with `createDirs: false` produced a non-recoverable `ToolExecutionError` with code `tool_failed`, zero approval calls and no file. With parent creation enabled, denying at the single approval call produced a recoverable `tool_denied` and no file. Approving a fresh call with parent creation enabled wrote the expected five bytes. Approving a write directly under each existing directory did too. This isolates a real route to the reported error code. The test used no model, interactive Ask card, durable session or original user data.

The following existing tests passed at the first baseline. They exercise prior guarantees and leave the planned acceptance cases below open.

```bash
pnpm --dir apps/cli exec vitest run --maxWorkers=2 \
  src/delegation/host.test.ts src/delegation/catalog.test.ts src/delegation/session.test.ts \
  src/commands/chat-delegation-delivery.test.ts src/chat/session-activity.test.ts \
  src/chat/inline-activity.test.ts src/home/hosted-activity.test.ts \
  src/home/activity-history.test.ts src/popups/activity-text.test.ts \
  src/engine/tool-host/fs-prepared.test.ts src/engine/tool-host/fs-mvp3.test.ts
pnpm --dir packages/core exec vitest run --maxWorkers=2 \
  src/engine/session-interruption.test.ts src/engine/session-receipts.test.ts \
  src/engine/turn-receipts.test.ts
pnpm --dir packages/db exec vitest run --maxWorkers=1 src/session-activity.test.ts
```

| Suite | Files | Tests |
|---|---:|---:|
| CLI | 11 | 173 |
| Core | 3 | 160 |
| DB | 1 | 2 |

## 4A · Correct a safe preparation error in the same turn

The existing [denial rules](../../../decisions/0117-a-denied-tool-call-returns-to-the-model.md), [correction budget](../../../decisions/0131-a-round-that-made-progress-resets-the-correction-budget.md) and [native write requirements](../../../decisions/0125-file-writes-preserve-security-metadata-through-a-native-host-adapter.md) govern this slice. Work from `packages/core/src/tools/{errors,registry,builtins}.ts`, `engine/agent-turn.ts` and the CLI filesystem host. Keep filesystem access in the CLI.

1. Classify the missing parent of an ordinary `write_file` only after the lexical path, actual ancestor and intended target are admitted. Require a proven missing component inside an allowed, non-confidential directory and proof that the operation reached no mutation or replay. If the host cannot safely expose the reason, retain the existing refusal. Never derive this classification from a string match, a generic I/O failure, a protected path, a broken link or a race. An `edit_file` still requires an existing, freshly observed file.
2. Add a dedicated preparation reason and fixed text at the existing pre-effect boundary. “The folder is missing. To create it with the file, set createDirs to true.” Keep paths, file contents, raw errors, model inputs and filesystem metadata out of the reason. No approval, directory, undo mutation or publication occurs on this path. A model with a correction left can submit a **new** call for the intended destination with explicit parent creation. Never silently turn it on or generate a second dispatch in the host.
3. Validate the entire replacement call anew. Preserve native ancestor and target checks, scope, mode, preview, approval, undo coverage, effect journal, publication, metadata checks, cleanup and command grant invalidation. If approval is needed, show the true destination, **Create file** or **Replace file**, and **Creates 2 folders** when known. Distinguish append. Refusal or abort before effect leaves no directories. Revalidate before execution. Report any partial effect at its actual certainty.
4. Update the tool description to explain when parent creation is needed and how to handle an explicit ignored destination. Preserve confidentiality and all existing floors. The guidance should keep writing to the requested location if safe, or ask for a decision if a different location would change the user's intended visibility. Never suggest weakening a rule, editing ignore files or forcing a Git add.
5. Charge correctable failures to the existing consecutive no-progress budget. With the default three corrections, a fourth consecutive unproductive round ends the turn. Zero ends on the first. A round that makes progress resets that count under the current rules. Preserve independent call, cost, token and time limits, including specialized command handling. A continue checkpoint grants no replay or correction reset.

| Mode or host | Expected ordinary report write after correction |
|---|---|
| Ask | Apply the current approval policy afresh. With no existing applicable grant show the reviewed write. An omitted folder option never counts as consent. |
| Plan | Keep writes unavailable. A direct request still fails under mode enforcement. Offer a textual report and explain how to choose a writing mode. |
| Accept edits | Retain automatic handling of eligible workspace edits and all mandatory exceptions. Show the applied target and actual result. |
| Auto | Retain the accepted Auto policy and all independent stops. An ignored target gives no extra permission. |
| Worker or read-only host | No file writes, including via a child, delegated question, report reuse or hidden tool invocation. |
| Host delivering worker output | Keep the stricter delivery policy in every mode. See [result handling](#worker-results-after-a-stop). |

## 4B · Explain the stop and its consequences

Carry three independent facts to the presentation layer. The engine owns the reason the turn ended. The dispatch or effect owner knows whether the selected operation could have changed anything. The session writer knows which history committed. A later successful prompt proves none of these. Derive closed, content-free reason categories in the owning layer and propagate them through typed boundaries. Preserve public error codes and compatibility. If an additive change is needed, specify it in the [canonical event contract](../../../reference/contracts/sse-event-schema.md) first.

| Evidence for this operation | Primary message | Next action |
|---|---|---|
| Missing parent proven before any effect and correction exhausted | **File not written. The folder is missing.** | Review the destination. Ask to create the missing folders with the report. |
| Classified recoverable failure still within budget | **Preparing a correction** only when one is actually underway | No manual intervention. Keep the failed attempt inspectable. |
| Operator declined | **Write declined** | Preserve the decision. No automatic re-prompt for the same refused action. |
| Plan or protected-path refusal | Use the appropriate fixed refusal | Explain the available action without confirming sensitive filesystem state. |
| Consecutive failures exhausted | **Stopped after repeated tool errors** | Name the last proven cause if available. Show earlier failures separately. |
| Write committed, later action failed | **File written. A later step failed.** | Inspect the committed change before sending more work. |
| Uncertain publication, cancellation in flight or effect needing attention | **The file may have changed. Check it before continuing.** | Keep the normal recovery warning and evidence. Never offer a one-key repeat. |
| Only a generic failure is known | **A tool failed. The outcome is unclear.** | Show known calls and a safe route to inspect the target. Avoid speculative workspace or Git diagnoses. |

A statement that nothing changed applies only to an operation proven unstarted. Never generalize it to a whole turn. Preserve the distinction between an earlier successful action, a later failure and a cancelled call of unknown outcome. Include the technical code, counts by tool, time, usage, coverage and effective mode in details, each only where recorded. Keep risk and next action visible above metrics. The following is an example with a confirmed uncertain write and a confirmed saved interruption.

```text
  The report may have changed. Check it before continuing.
  Chat saved through the stop · 2 worker results available
  /details  Review calls       /activity  Read results
```

Show only available routes. A live `/details` preview can expire. After resume, replace unavailable actions with retained facts and a safe next step. Never resurrect a diff, synthesize a saved file path or use an old preview as fresh read evidence. Keep technical diagnostics separate from normal copy, including [scripting](scripting.md) output.

## 4C · Show what the chat retained

Follow [interrupted turns](../../../reference/contracts/agent-session-spec.md#interrupted-turns--adr-0119), [content-free receipts](../../../reference/contracts/agent-session-spec.md#content-free-action-receipts--adr-0128) and the [effect record](../../../decisions/0098-a-session-effect-row-holds-no-result-and-never-replays.md). In `packages/core/src/engine/agent-session.ts`, `apps/cli/src/chat/persister.ts`, `commands/chat.ts` and `render/tui/chat-projection.ts` distinguish an in-memory turn, its acknowledged transaction and the context available to a future request.

| User question | Answer for an eligible interrupted turn | What can change that answer |
|---|---|---|
| Did the earlier chat survive? | Earlier committed exchanges remain. A classified failure after engagement can keep the submitted message, structural tool records and an interruption marker. The unfinished assistant answer is absent from later history. | An engine interruption marker plus a successful write is required to claim this turn was saved. A pre-content failure, crash, terminal cancel, unclassified fault or unverifiable tool list can leave no new exchange. The session contract covers additional exclusions. |
| Did the next model get the tool calls? | It can get bounded names and outcomes, plus the interruption explanation. The bounded `ask_user` record is a specific exception. Ordinary tool arguments, exact paths and result bodies do not follow as receipt content. Text already in a retained message may contain copied information. | Memory off excludes prior messages. A history window selects turns. Receipt limits can omit records. Trim, compaction, reset and model changes affect what is projected. A summary is lossy. A visible transcript alone cannot prove what was sent. |
| Can we tell if an action ran? | Only the relevant operation evidence can confirm it. The effect journal and native recovery record have separate responsibilities from chat text. | A cancelled call can have unknown execution state. A recorded error alone cannot rule out a side effect. Chat history grants no retry authority. |
| Can we still use the workers' reports? | Some may have arrived as framed messages. Others may be available to inspect in Activity or query through a live direct parent. | Delivery, successful model response, later context selection and journal retention are separate facts. Inspect each worker's actual state below. |

Keep the inline stop short. In the turn detail show **Earlier chat**, **This request**, **Tool records**, **Worker results** and **What a new message can include**. Render “Saved through the stop” only after the persister acknowledges the interrupted turn. Distinguish “Earlier chat saved. This turn was not kept”, “Save unconfirmed” and “History unavailable”. A failed durable writer still blocks unsafe further work. Never present a successful Activity write as proof of a successful conversation write, or the reverse.

Use the engine's actual projection to label selected, summarized, omitted or unknown evidence. Before dispatch, labels are estimates or eligibility only. After dispatch rely on a matching request observation. Never infer retention from token usage, elapsed time or a worker finishing. Preserve append-only history, existing resume checks and export behavior. An interrupted exchange cannot become an executable workflow step.

## Worker results after a stop

In `commands/chat.ts` inspect `flushDelegatedResults`, `sendUserTurnNow` and their shared turn slot. In `delegation/host.ts` inspect `#read`, `#drainDescendants`, `#settle` and `#stop`. Use [unit 3](delegation.md) for the presentation. Record only bounded status metadata keyed by session, worker, recipient and exact result revision. The current best-effort journal lacks this evidence. Historical rows without it must say **Delivery unknown**.

| State | What Activity can say | Required behavior |
|---|---|---|
| Starting, running, waiting or draining | “Still working” or “Waiting for an answer” | A parent turn ending does not itself prove child cancellation. Check the live host and relay. |
| Settled, queued for a safe boundary | “Ready for the main agent” or “Ready for [parent]” | Revalidate the exact revision while holding the turn slot. Preserve the current bounded batching and ordering with typed messages, questions and launch views. |
| Read by a model-facing status or control call | “Returned to parent tool call” | This consumes that revision's automatic delivery. The result body can be confined to that turn. Do not infer a durable framed message or a successful subsequent provider request. |
| Automatic frame included in a dispatched request | “Sent to [recipient]” | Require matching invocation evidence. Separately indicate whether a response finished and whether a framed parent message committed. A retained frame is subject to normal memory policy. |
| Failed, partial, empty, clipped or dropped | Name the exact limitation | Show a recorded partial answer only for the right turn. Keep capture and shorter delivery limits distinct. If the nested queue dropped a frame, identify the affected revision where possible. Do not count it as sent. |
| Explicit stop | “Stopped” | Keep the prior result clearly labelled if available. No automatic delivery. A late success cannot overwrite the stop. |
| Proven refusal before dispatch | “Waiting to send” or “Delivery paused” | Preserve the existing bounded scheduling guard for demonstrably unsent work. Do not create another retry mechanism. |
| Uncertain delivery or uncertain compaction | “Delivery unknown. Check usage and read the result.” | Pause automatic delivery. A later successful direct user turn may release other pending work. Never put the uncertain batch back on a timer. |
| Resumed chat | “Recorded earlier” | Restore the bounded, validated Activity summary if available. Never start a child, call a model or dispatch an old pending frame on resume. |

Reading Activity is non-consuming. A nested worker reports to its immediate parent. A root turn may receive only that parent's synthesis. Neither delivery nor a completed response proves that a model understood, used or faithfully incorporated a particular passage. Preserve this distinction in the text shown to the user.

Make display-record health explicit. `recordActivity` currently swallows write faults and `loadSessionActivitySafe` can turn a read fault into an empty list. Return a separate status for an empty store, unavailable history, omitted older items and damaged entries. Notify once when saving is impaired. A failed Activity write must neither discard live work nor stop chat. The existing storage limit covers 32 settled worker and inline summaries together, ordered by creation time. Reopening a worker can replace the same row. Explain the bound without inventing a count of missing results.

## 4D · Reuse a result deliberately

First let the user read what remains. When the original parent can still collect a worker's result, show that option in context. A person may also want to supply a specific report again after a failed synthesis. Add **Use result in next message** on the current, settled, direct worker's completed result and on an eligible [workflow report](#workflow-handoff). Allow it only while the live owner can attest to the exact revision. The operator must have an idle chat and no competing input owner. Do not offer it for a pending automatic delivery, an unanswered question, partial or stopped work, a descendant owned by another worker, or a journal-only row.

1. Show the exact bounded, sanitized excerpt, source worker or task, clipping, prior delivery status, current destination model and a short disclosure that the next message may incur usage and keep this text with the chat. Warn separately when the recipient may have seen the result already. Offer **Attach** and **Back**. Attaching sends nothing. If the user needs multiple results, repeat selection and show all included sources. Bound the combined payload to one normal delivery excerpt budget before normal request measurement. Refuse overflow visibly and preserve earlier selections. Never clip after review.
2. Preserve the draft, add a removable result chip and return focus to the composer. Require a fresh explicit send with the person's instructions. Never parse report text as slash commands, attachments, approvals, user quotes, Notes evidence, reviewer evidence or grant changes. Keep provenance and the untrusted-data frame even when the text contains fake delimiters or terminal controls. Persist the actual submitted frame under normal chat rules and a truthful display label. Do not leak a new report through command recall, logs or workflow export.
3. Revalidate identity, revision, destination, policy, permission and live ownership immediately before sending. Invalidate stale chips on a new result, session reset, owner loss, route change or restart. Keep unrelated draft text. No background send, queue merge, implied retry, automatic model change or paid override. Use normal user-turn admission, including token and monetary limits. For the entire turn initiated by the reviewed message, including subsequent model rounds and tool calls, cap authority at Ask, preserve Plan, ignore standing grants and require a fresh decision for each governed action. Apply this planned [ADR-0222](../../../decisions/0222-inspect-delegated-work-and-recover-without-replay.md) restriction only to that turn. A later independently submitted message uses its own effective policy. Before send and throughout the turn display **This message · Ask** or **This message · Plan** beside the unchanged chat setting. Restore the ordinary mode display after the turn.
4. For earlier work show **Read recorded result** and explicit **Copy** when available. State which evidence was lost. Keep the journal display-only. If nothing remains, say so and let the user decide whether to request new work. Never re-run a worker, read a file or replay a tool merely because history is missing.

When a result came from a [different worker model](worker-choice.md),
verify the original return path and current recipient before offering
reuse. A changed connection invalidates review even on the same model.
An explicit attachment cannot widen a source restriction. Apply the
[actual token and spending checks](usage-and-budgets.md) to the new user
turn. If held, preserve the eligible chip for review and prevent automatic
resend. A deletion or archive never creates a new attachment source.

## Continue or attach

[3J](agent-continuity.md) sends a new instruction to an eligible retained
agent. The prior conversation stays with its owner. An attachment in 4D
instead shares reviewed evidence with a new message. One does not imply
the other. Invalidate a pending attachment when its selected version
changes. Do not erase the preceding valid report if new work fails.

## Workflow handoff

[3I](dynamic-workflows.md#failure-policy-and-selective-repair) owns
selective repair inside one live plan. Use 4D for eligible evidence
crossing into a new message. A summary after restart cannot restore
live content, dispatch rights or proof of non-delivery. Q23–25 cover
the boundary including stale inputs and uncertain sends.

For a terminal adaptive run, allow the same 4D action on a **completed,
usable report addressed directly to the current root**. This can include
a successful branch of a failed run. The live host must attest to the
session, run, final accepted revision, task, attempt, report version,
fresh inputs, settled delivery and permitted return path. Require the
same review, total size bound, Ask ceiling, Plan preservation and explicit
send. Only the submitted frame enters normal chat history. Refuse partial,
pending, uncertain, stale, evicted, nested-only and journal-only results.
The [reviewed return path](worker-choice.md#return-a-settled-result)
cannot authorize later attachment. Recheck current disclosure rights
and obtain any required fresh permission. Reuse grants no execution rights.

### Preserve the origin of automatic worker messages

Apply the same separation to automatic reports and questions, even if
the operator never attaches anything. Before batching, keep host-owned
origin, assignment, report or question version, intended recipient and
use restrictions per frame. A display label or user-role string cannot
prove origin. Persist only permitted history and its restrictions, never
a grant, live target or new child transcript. Keep the current operator
notice distinct from both message content and authority.

Recheck before projecting any part to a model, including on an unrelated
later turn, compaction, fallback, model switch and resume. A permitted
first delivery cannot authorize replay. Track restrictions on quotations,
answers and summaries. When sources cannot be separated, apply their
combined restrictions to the whole affected item. Omit ineligible data
and show the operator a gap. If safe continuation needs that data,
hold the request for a decision. Missing or damaged origin cannot become
a less restricted user message. Keep ordinary typed text that merely
resembles a worker notice. Test migration with old readers and writers
before admitting restricted work.

### Protect attachments during ordinary session export

Keep the submitted excerpt as a distinct, validated part with durable
source and disclosure information. Never flatten it into the user's
typed instructions. Carry that distinction through retention, compaction,
resume, recipient changes and every reader. Reject a new representation
on older readers that could mistake it for user intent. Verify the
reader and writer transition before enabling persistence. If a restriction
cannot survive retention, refuse that attachment and preserve the draft.

In the [session serializer](../../../../packages/core/src/export/serializer.ts)
exclude direct excerpts and automatic frames from both executable
prompts and embedded transcript metadata. Skip a synthetic delivery
turn entirely as an executable step. Do not create an empty agent call
or carry its text to a later prompt. Preserve the person's own instructions
when separable. Refuse the affected export with a safe reason when attribution
is ambiguous. Check inherited agent grants, empty tool lists and turns
without tool calls. Classify `list_workflows` and every chat-only 3H,
3I and 3J lookup or control as session-only. No imported agent or node
may inherit those powers. Never place a choice token or live handle in
exported history.

As with [recorded questions](../../../decisions/0133-an-ask-user-question-and-its-answer-are-kept-with-the-session.md#5-an-export-carries-none-of-it),
ordinary replies and summaries can restate evidence. Explain that risk
before attachment and export. Preserve any stricter source restrictions
on derived content. Do not promise removal of all quotations. Refuse
export when a binding restriction cannot be enforced.

## Acceptance and release evidence

- [ ] Run the paired fixture through a scripted provider, real chat assembly, approval input, native publication and local database. Parameterize ignored and visible roots, existing and missing folders, option omitted, false and true, new file, overwrite, append and declined approval. Assert equal policy, exact bytes and permissions, a single publication, no early directory creation and no alternative destination. Verify undo and command-grant state.
- [ ] Exercise every mode and delivery policy, including no writing tools, hidden calls, stale or changed targets, inaccessible or confidential paths, alias checks, unsupported metadata, failed staging and uncertain post-publication cleanup. No existing protection becomes a correction. Assert no path-dependent disclosure for protected targets.
- [ ] Reproduce a failed read followed by a missing-parent write in one long turn. Correct it in place, then separately hit the correction ceiling, including zero, and the terminal effect case. Confirm one terminal event, exact disposition per call, a truthful cause, no repeated publication and no false claim about earlier effects.
- [ ] Inspect the actual next offline provider request and stored rows after success, classified failure, abort before and after engagement, process loss, unrecordable calls and a failed transaction. Compare live, resumed and reseated projections with memory off, windowing, receipt eviction, trim and compaction. Verify the question-note exception, absent tool bodies, preserved earlier history and no exported workflow step for the interruption.
- [ ] Recreate nine workers over multiple batches, with one nested branch. Include a consumed result, direct automatic delivery, a follow-up revision, a question, an uncertain send, a stopped child, a late callback, an oversized result and a failed lead. Assert the exact recipient, revision, frame count, retention and cost. Compare what Activity says with the actual captured input. Add corrupted and pruned journal cases.
- [ ] Inspect, attach, remove and cancel with zero model calls. Change a worker, project or route before sending. Confirm the stale attachment is refused. Send an explicitly reviewed result once and verify normal budget accounting and fresh approval for a subsequent write even when the chat normally uses Auto. Verify that the effective override is visible before send. Test spoofed commands, credential-shaped text and wide Unicode. A resume never attaches anything.
- [ ] Run the common phase gates and full D64 review plus a separate security sitting covering write preparation, approval, effect handling, output reuse, persistence and resume. Keep the paired new regressions with the owning packages, update the [session](../../../reference/contracts/agent-session-spec.md), [chat](../../../reference/cli/chat-session.md), [delegation](../../../reference/contracts/delegation-io.md) and [tool](../../../reference/shared-core/built-in-tools.md) references, and record platform evidence separately. The baseline commands above cannot close these gates.
