# MVP-12 unit 3 — Follow delegated work from the chat

> [Development results](results.md#integrated-chat-and-history) · Plan dated 2026-12-14 · [Phase plan](../mvp-12.md) · [Failed turns and result reuse](recovery.md)

A person who starts a large review should see the answer take shape, know which worker needs attention and be able to check the assignment, model and result of a worker three levels down. Opening Activity must never change what the main agent receives.

## Evidence and scope

The delegation experiment (E) and the model wiring review (W) studied `a32b3ab9`. This plan checks the relevant paths at `e30679342`. E describes three rounds, nine workers and one configuration. Its tool outputs can support a test case. Its reported timings, token counts, accuracy and child call counts are observations from that run. W combines source inspection with three direct checks. In particular, W's inference about the final headless model request still needs a captured request. See the [baseline checks](recovery.md#baseline-checks) for what was rerun.

| Input | Current evidence and action |
|---|---|
| Launch transcript example, U02 IA-13, U05 T-07 and T-23, S05, S06, S07, S09 and S10 P1-11 | `delegation/host.ts` emits start and settlement prose. Chat also renders the tool completion, then emits delivery messages. The existing one-line dock leaves that transcript intact. Apply 3A and 3B to both interactive hosts, the registry, help, glossary and surface inventory. |
| E §§3.1–3.2, 4.1, 4.10 and 5, W §§4–6, 8.2 and 8.5–8.7 | A launch receipt can precede construction. A child can get fewer tools than requested, and each host lists only its own children. Show direct evidence of grants and ancestry in 3B–3C. Keep the model's direct-child boundary. |
| E §§3.3–3.6, 4.2–4.9, 4.11, 5–7 and W §9.12 | A faithfully repeated claim can still be false. No branch in the final experiment encountered the intended false claim. Keep rooted glob semantics, expose scope and use a seeded test in 3D. |
| W §§1–3, 6–7, 8.3–8.7 and 9.1–9.9, 9.11 | Align guidance, actual offers and host enforcement in 3C. Address missing saved-workflow discovery, confirmation, inline history and reviewed writes in 3E. |
| E §8 and W §§8.1, 9.10 · verify at source | Compare the package list with the [workspace](../../../../packages/) including the UI placeholder. Check the repository’s `.claude/skills` and `.agents/skills` guidance separately from runtime [skill discovery](../../../reference/cli/skills.md). Eliminate drift in 3F. |

Units 1 and 2 supply terminal measurement, selection, status roles and the chat projection. Contract and fixture work can start independently. Extend the [delegation contract](../../../reference/contracts/delegation-io.md), [built-in tools](../../../reference/shared-core/built-in-tools.md), [chat guide](../../../reference/cli/chat-session.md), [skills](../../../reference/cli/skills.md) and [surface language](../../../reference/cli/surface-language.md) with each slice that ships. Keep event and storage changes in their [event](../../../reference/contracts/sse-event-schema.md) and [database](../../../reference/shared-core/database-schema.md) homes.

## 3A · One launch summary per turn

These are illustrative layouts. The first line belongs in the transcript. The second is the existing transient dock above the composer.

```text
  Started 9 workers · 1 needs attention · /activity
  Activity   5 running · 1 waiting · 3 finished      ↓ open
```

1. At the host boundary correlate a launch to the session, originating parent turn, host call identity and accepted worker ID. Carry the link through the delegate and live observer. Use an explicit outcome for a refusal without a worker. Never match prose, adjacent lines, timestamps, names or model-supplied IDs. A successful tool dispatch can return a refused launch.
2. In the full-screen renderer, at the first accepted direct launch render one compact line. A single worker may show its bounded name. Update the same anchor in place for every additional accepted launch by that parent in that turn, across tool rounds and intervening prose. Count distinct direct workers. Indicate descendants separately in Activity. A follow-up on the same worker changes its result revision, never the launch count. Start a new anchor at the next parent turn. In inline mode, keep the changing count in the live area. Flush one immutable summary to the static transcript when the turn settles or is interrupted. Subsequent changes belong in the dock, Activity or a fresh attention notice. Never repaint printed scrollback.
3. Suppress the matched routine notices and success rows in the interactive projection only. Keep the individual calls available in `/details` for their normal lifetime and every worker in Activity subject to retention. Preserve all structural pairs, model results, usage accounting and machine output. An uncorrelated call stays visible. Never collapse arbitrary assistant text that looks like host output.
4. Preserve refusals, errors, cancellations, unanswered questions, dropped frames, uncertain delivery and grant omissions. Use one short count and next action for simultaneous identical notices, with every reason reachable from the selected group. A question demanding a response still uses the normal question flow. Do not hide an approval, failure or unrelated action behind a disclosure. A child build failure changes the group to attention even if the launch call succeeded.
5. Replace routine delivery chatter with one provenance notice per dispatched batch immediately before its answer. Keep results and questions distinguishable in a mixed batch. Show a later failure or pause beside that notice. Never move the answer back to an earlier anchor. Preserve the operator's scroll position by identity on updates, including when new work arrives below the viewport.
6. Use the recent-work window only for visibility. While open or visible, the dock and the current Activity list use the [same worker counts](#counting-workers). Keep the launch group after the dock expires. A restored turn without reliable launch links shows its recorded calls under a compact `Delegation calls` label, without invented acceptance, worker counts or delivery. A model or a user typing that label creates no host record.

Start in `apps/cli/src/delegation/host.ts`, `commands/chat.ts`, `render/tui/chat-store.ts`, `render/tui/chat-projection.ts`, `render/tui/agents-panel.tsx` and the transcript restoration path. Preserve current history and plain-output contracts. At 40 columns prefer `9 workers · 1 waiting · /activity`. At smaller widths preserve the attention state and the usable opener first. No spinner or per-token redraw is needed for a settled group.

## 3B · Activity and the assignment inspector

Use **Activity** in the palette, help, heading and dock. Describe it as “Inspect workers and workflows in this chat.” Keep Home's Work page distinct. This user-opened bottom inspector is available while a turn runs. It leaves conversation visible and never takes an answer on behalf of a waiting worker. Keep the existing **Agents** and **Workflows** tabs. Within Agents call a live instance a **worker**, and label the source **Catalog agent** or **One-off worker**.

```text
  Activity                      Agents 6       Workflows 1
  2 running · 1 waiting · 2 done · 1 failed

  Current
  − Review                    running          1m 12s
    − Copy                    running             48s
  >   Terms                   waiting             20s
      Layout                  done                16s
    + Examples                done                 9s  1 failed

  ← → tabs  ↑ ↓ move  Enter inspect  Space fold  r refresh
  Esc back  ↑ on first worker returns to chat
```

The sixth worker in this drawing is folded under Examples. A lead can finish with a failed descendant. Show that fact separately from the lead's own status. The left edge belongs to the host. Treat every name and task as untrusted content.

| Intent | Required interaction |
|---|---|
| Open | `/activity` and `Down` on an empty composer with work open the same view in Home chat and standalone chat. Preserve draft, cursor, queue, pending question and transcript anchor. A nonempty draft or attachment retains its normal navigation. Down uses the dock visibility rule below. With no work, `/activity` explains what appears here. Without an interactive host, name the interactive route and identify `/workflows` as the project catalog only. |
| Scan | Default to the tab with work. Show waiting or failed roots first on initial open, expanding branches with attention. Sort siblings by start order with stable ID ties. Keep branches together even when some children settle. Freeze order while navigating. Refresh status in place and append arrivals without stealing selection. Remember selected ID, scroll and folds per tab. |
| Navigate | `Left/Right` switches tabs, `Up/Down` moves between selectable visible rows, `Space` folds or unfolds a branch, `Enter` inspects, `r` refreshes the current view. A closed branch reports hidden count and highest-priority condition. At narrow widths replace indentation with a level and a readable parent breadcrumb. Show full names on detail and disambiguate collisions with short unique IDs. |
| Return to chat | On the top-level list, an unmodified Up on the first selectable item at the logical top closes Activity. Apply to both tabs, whether opened by Down or `/activity`. Show **↑ return to chat** at that boundary. Keep Esc available everywhere. |
| Inspect | Open a summary with model, effort and task extract immediately visible. Offer **Assignment**, **Chat flow**, **Result** and **Children** when applicable. Sections are steps in the existing child popup. Children returns to the selected subtree in the original list. Do not nest another popup for every level. `Esc` goes one level back, then restores the same row or closest surviving ancestor. |
| Stop | Offer `s` only for live work the host can currently stop. For a lead show the number of active descendants affected and require an explicit confirmation with Cancel selected. Re-read session, ID, revision, descendants and status at action time. Reconfirm if the affected set changed. Stop the selected subtree through its owning host. Never stop siblings. A race reports “Already finished” or “Stop requested” until the host actually settles. |
| Act on an answer | A waiting row shows who asked and who must relay it. Return to the pending chat question when available. Keep answer, skip, timeout and stop distinct. Only the parent relay can answer, and an answer grants no permission. A newly opened card pre-empts inspection and owns the keyboard. |
| Inspect earlier work | Separate **Earlier in this session**. Show recorded details read-only with actual omissions, never a live marker, Stop or a fabricated chat flow. Make missing live data explicit after resume. Copy only on an explicit action, from the same current sanitized view. |

Use the shared compact legend and overflow mechanics. On short terminals prioritize status, selected row, parent identity, Enter and Back. Preserve a route to all secondary actions in the worker menu, including fold and refresh when shortcuts do not fit. Test parity with plain glyphs, no colour, wide characters, long identifiers and reduced motion. No tree state may depend on colour or indentation alone.

### Counting workers

At `27e098343`, [visibleAgents](../../../../apps/cli/src/render/tui/agents-panel.tsx)
filters the host's direct workers by age. Live includes starting and running.
A live question counts as waiting instead of working. Settled counts only
non-live rows with an end time in the last **60 seconds inclusive**.
The panel's six-row drawing limit is applied later. The
[inspector](../../../../apps/cli/src/popups/activity-session.ts) can also show
older entries and restored summaries. The same label can therefore look
wrong while both computations work as written.

Use one immutable, revisioned projection for the dock, the opener and the
inspector in both hosts. Separate three questions.

| Question | Population | Rule |
|---|---|---|
| How many did this turn start? | Accepted direct launches in that parent turn | Keep the 3A anchor stable across settlement, delivery and follow-ups. |
| What is happening now? | All tracked workers in this chat since opening or resuming, including descendants | Count each host-owned identity once at its latest revision. Use this same population for the dock and **Current** on Agents. |
| What happened earlier? | Validated historical summaries outside the current set | Show **Earlier · N recorded** separately. Disclose pruning or missing data. Workflows have their own count and tab. |

- Classify once. Starting and running with a pending question count as
  **waiting**. Other live workers count as **running**, including a lead
  still collecting children. **Finished** includes done, failed and stopped.
  Expand the breakdown in Activity. Preserve explicit idle or unknown states
  separately when present. Sum disjoint states to the current count. A
  failure badge is a subset of finished. A folded branch, filter, viewport,
  page, duplicate label, timeout callback or message delivery changes no
  total. A reopened worker moves from finished to running once. Ignore an
  older settlement for a superseded revision.
- Show the dock while any work is live, while there is unresolved attention
  or through 60 seconds after the latest current settlement. Preserve the
  hosted and inline workflow indicators independently. Expiry removes the
  hint and its Down binding together. Keep `/activity` available for older
  work. No history-only session takes over ordinary composer recall. Never
  close an open inspector on expiry. Use a cancellable expiry wake-up and
  event updates, with no per-token tree scan or idle animation.
- With nine running and five finished at ages 59,999, 60,000, 60,001,
  70,000 and 80,000 ms, the old filter returns two finished. Require
  **Activity · 9 running · 5 finished** before and after the boundary.
  On narrow screens keep **Activity · 14 workers · ↓ open** and any
  attention first. If storage has dropped current identities, retain
  trustworthy aggregates with an omitted count or say **Partial**. Never
  present a bounded page as the whole chat.

**Workflow-only state.** If only a workflow is present, open Workflows.
If both tabs have current work, prefer the one with an unanswered decision,
then the last visited current tab, then Agents. Restored rows alone never
outrank live work. Announce count and selected identity on entry, then
state transitions only. Do not announce elapsed seconds. A historical
question has no answer action.

### Keyboard boundary

In [Home chat](../../../../apps/cli/src/render/tui/home-controller.ts) and
[standalone](../../../../apps/cli/src/render/tui/chat-ink.tsx) Down already
opens the bottom inspector. Do not build a second expanded dock. Route
the boundary through the [popup reducer](../../../../apps/cli/src/popups/popup-reducer.ts)
and [popup host](../../../../apps/cli/src/popups/popup-host.ts) as an
Activity-only action. Preserve the generic move behavior everywhere else. Skip dividers and disabled rows. If an earlier
item or page exists, reach it first. From an empty tab with no selectable
work, Up on Close returns. Inside a detail, scrolling body, field, menu or
confirmation keep the existing owner. Never bind modified arrows, wheel
events or a pasted escape sequence to dismissal.

Consume the closing event and suppress its repeats across the focus handoff.
Require fresh user input before queue recall, history movement or another
open. Restore the exact composer, chips, queue, transcript position and live
turn. A newly arriving question owns input first. Test focus loss, an
arrival or reorder at the top, one item, a folded first root, the last
item vanishing, a page boundary, held Up, and Down then Up during streaming.
No turn stop, question answer, implicit send or new worker action.

### What the person can verify

```text
  Terms     Waiting for an answer             Level 3 of 3
  Review / Copy / Terms                       One-off worker
  Model       example-model       From parent at launch
  Effort      High requested · High sent
  Task        Compare the two labels in the approval view.
  Tools       2 granted · 1 omitted at depth limit
  Delivery    Question sent to Copy · answer pending
  Usage       2 reads · 18s · 1,260 tokens · price unknown

  > Assignment       Task, role, context and files
    Chat flow        Tool calls and messages
  No children at the depth limit
```

- **Assignment** shows the actual normalized task sent to the worker, clearly separated from role, supplied context and workspace-relative file references. Preserve lines and wrap to terminal cells. Reveal longer content on request, with omitted lengths or an unavailable reason. Show labelled follow-ups separately with order and whether each is queued, received or discarded. Describe the absence of inherited instructions, skills, Notes and conversation. No raw system instructions, provider payload, hidden reasoning or credentials. A submitted assignment and a task actually sent are different when startup failed.
- **Model and effort** capture the launch provider label, model and requested effort from the clamped definition. Respect explicit `off`, unset and catalog defaults. Show the producing model per completed turn from `tokensUsed.model` where present. For fallback or multiple turns show changes by turn. Only label an effort **sent** with evidence from the effective gate and selected adapter mapping for that attempt. Otherwise distinguish withheld, capped, unsupported, default and unknown. Never infer provider internals, or read a later parent footer as historical fact.
- **Calls and usage** follow [unit 10.4](usage-and-budgets.md) and show observed call counts, successes, errors, refusals, missing evidence and elapsed time. Distinguish successful dispatch from task success. If only a partial count survives, label it. Show the worker's own spend and tokens with coverage status. [Root accounting](../../../decisions/0214-delegated-attempts-use-the-root-chat-ledger.md) already includes delegated attempts. Never sum a subtree into the total twice or present an unknown price as zero.
- **Result** separates final, partial, stopped, empty and unavailable. State both capture and delivery truncation where known. Name the immediate recipient and show [delivery evidence](recovery.md#worker-results-after-a-stop). A parent's answer is separate from a child's report.

### Ownership and storage

Introduce an operator-only tree projection in `delegation/host.ts` beside the shared admission counter. Register each worker once with an explicit parent, root and result revision. Route live operator reads and subtree stops through the owning host. Bound snapshots and page long lists even when the live ceiling is unlimited. Use incremental updates for changed nodes and ancestors, with one snapshot per refresh. Reject cycles and cross-session links. Unknown parents produce **Parent unavailable**. Preserve a child summary when its nested host closes. Do not expose transitive IDs or results through model-facing `status` or `control`.

Extend `home/hosted-activity.ts`, `home/activity-history.ts`, `popups/activity-session.ts` and `popups/activity-text.ts`. The live assignment is an immutable, sanitized copy held only for inspection. Use the existing task, role, file and context maxima plus a 64 KiB UTF-8 display budget per worker and 1 MiB across assignments per session. Keep the task first, drop oldest settled displays before active ones, mark every cut and never evict execution state. Clear copies on disposal. Sanitize before wrapping, clipping, storage or copying. Apply the same filter to restored fields.

Today `#settle` and `#stop` journal only at depth zero. Extend `chat/session-activity.ts` to record bounded settled descendant summaries with optional parent identity, depth, revision, non-sensitive model and effort evidence, truncation and delivery status. Keep full assignments, raw receipts and live flow out of that store. Maintain the existing shared history bound in `packages/db/src/session-activity.ts`. Validate both legacy and new versions on read, reject mismatched IDs or impossible statuses, expose partial history and handle a pruned parent. Detail must be useful even when only a summary remains. No restarted children, new durable child sessions or model access to the journal.

## 3C · Make the actual grant legible

1. In `packages/shared/src/delegation.ts` and `apps/cli/src/delegation/{catalog,host}.ts` derive one bounded grant comparison for catalog and ephemeral launches. Preserve acceptance, refusal and the short compatibility note. Return a machine-readable summary of the launch grant and omissions with fixed reason categories. Include remaining depth and whether relay is available. Limit names to recognized built-ins, count unknown IDs and bound the prose independently of the tool list. Validate the longest legal request against the strict receipt schema. Keep a launch grant distinct from tools actually wired after the worker builds.
2. Give the child its effective tool boundaries and remaining depth in a short host-authored explanation at launch. Distinguish a depth limit, no relay, no parent grant, an excluded tool class, and a tool outside an explicit request. Compute this from policy, never from the wording of a model request. Wording such as “You cannot delegate further at level 3 of 3” avoids another impossible call. The host still refuses attempts independently.
3. Correct E's generalization about defaults. In `buildEphemeralAgent` omitted `tools` uses the allowed set intersected with the parent's offer. An explicit empty list requests none. A supplied list narrows the set. A catalog definition retains its authored subset and route, subject to the same limits. Test all four cases, including depth one, a lower operator ceiling, the normal three levels and a refused fourth. Keep [operator budgets](../../../decisions/0202-delegation-limits-and-budgets-are-operator-controls.md) and [question relay](../../../decisions/0203-a-delegated-worker-can-ask-and-delegate-within-the-same-boundary.md) intact.
4. Align `chat/default-agent.ts`, `chat/session-host.ts`, `engine/tool-host/assemble.ts`, `packages/core/src/tools/{builtins,delegates}.ts` and `skills/builtin.ts`. Version the built-in prompt and keep prior definitions recognizable on resume. Build optional guidance from the actual host capabilities and qualify it against the current turn's offered tools. Never rewrite a catalog agent's prompt. Keep model-visible schemas within host validation and configuration-only values private. Update obsolete comments about a one-level limit, child delegates and role as a system prompt. The actual role is labelled user-role data.
5. Exercise advertised, wired, mode-filtered and dispatch-available sets separately. A nested host can have delegation delegates. Check root interactive eligibility explicitly for workflow tools. Remove unusable save instructions and hide `save_agent` where the dedicated gate is absent. Keep the dispatch refusal and direct users to operator-reviewed authoring. Explain missing capabilities in `/agent` and `/doctor` without exposing payloads. When delegation is unavailable, offer direct work within scope. A text evaluation is never described as a worker that can inspect files.
6. Teach the parent to pass task-specific context and approved file references explicitly. Never auto-copy instructions, skills, the parent transcript or Notes to children. Retain the independent read-only host, no effect approval, no command execution, no MCP, no web tools, no child output store. A relay asks the person once through the owner, never through two competing controls. Keep queued messages, skipped answers and explicit stops distinct across follow-ups.

## 3D · Make negative search results interpretable

E found zero matches for `SKILL.md` and twelve for `**/SKILL.md` under a specific root. A bare filename matches the current directory even if the walk visited descendants. Matching uses a path relative to the selected directory. `list_directory` also requires `recursive: true` for descendants. Retain this behavior to avoid silently widening reads.

- Add the paired examples to the three tool descriptions, model-visible parameter help, `/details` and [file tool reference](../../../reference/shared-core/built-in-tools.md). For a bare glob and zero results, include a bounded scope hint in the tool result. Say “No match at this level. Use `**/name` to include subdirectories.” Render the example as literal text. For a nonrecursive list, explain that both recursion and a matching glob are needed. Do not echo arbitrary patterns or silently run another search.
- Keep `incomplete` about traversal and omissions within the admitted scope. A false value gives no evidence about ignored, confidential, out-of-pattern or non-text content. A true value can mean a skipped in-scope file even without a stopping limit. Preserve reason and skip counters, and the list tool's own truncation semantics.
- The current `discover` increments `filesScanned` for a regular candidate **before** the final read and skip checks in both find and search. Find can open a candidate without reading its content. Search charges bytes read even on some skipped files. Label this existing count as candidates, distinguish returned files, search hits, distinct matching files and bytes read, and never infer a total from a partial page. Add a successful text-file count only where measured. Keep the original fields compatible.
- In the delegation brief, separate **observed**, **reported by a worker** and **unverified**. For a consequential absence claim, use a second permitted method or pattern, record the scope and limitations and compare the results. If the assignment restricts checking, state that absence is unresolved. Repeating the same source is a recheck. An independent source requires different evidence. Show the child report's provenance through each hop. A model's own label alone cannot earn a host verification mark.
- Seed a scripted child with a known false absence claim. Supply a fixture with a root README, nested manifests, one ignored subtree and a partial scan. Assert the parent receives the claim as data, the next check resolves the discrepancy, and the final fixture distinguishes the reported claim from the observation. Also test a restricted brief that must end with uncertainty. Compare ordinary and targeted checks with the same tree digest, timestamp, model, effort, limits, repeated trial count, measured latency and tokens. Record contradictions and misses. The reported 2× time and 7.5× input cost from one pair of workers justify selective checks, never a universal budget multiplier or accuracy claim.

## 3E · Find and review workflows without expanding worker authority

The model can discover catalog agents, while the operator can browse project workflows in `/workflows`. W correctly identifies the gap between these actions. The existing queue accepts a syntactically valid slug before testing catalog membership. Also, W's statement about the absence of history needs qualification. Inline Activity keeps eight recent runs and preserves the stop control for every active run admitted by the engine. If more than eight are active, the list shrinks as they settle. The separate mixed journal can retain settled summaries after resume, without a durable workflow run or live node detail.

1. Add **Share workflow names with this chat** as a deliberate action in the interactive chat’s `/workflows` report. Home keeps its existing catalog actions. Default off. Review the exact valid project slugs to share, the receiving chat and model, and let the person select or withdraw names. Keep this choice in memory for this project and chat only. Clear on reset, project or route change and restart. Newly discovered names require fresh selection. Never include personal library entries, invalid items, paths, YAML, descriptions, secrets or input values. Exclude credential-shaped slugs and ambiguous collisions.
2. Add the delegate-backed, read-only `list_workflows` to the interactive root only when explicitly shared, granted and wired. Update the built-in registry, delegate availability, typed host, receipt labels and tests. Use existing catalog discovery, recheck the current identity and permission on each read and return only still-valid selected names, in bounded deterministic pages. Provide distinct empty and unavailable responses. Keep the general `.relavium` read refusal. No catalog contents in the always-on prompt.
3. Keep the existing ability to request a known slug supplied by the user or newly saved in this chat. Bind such requests to their origin. Never allow repeated guesses to probe the unshared catalog. Check the launch port before queueing. Validate the selected document and source identity at queue and again on launch. Return a common neutral refusal for unknown or ineligible requests. If changed, show the operator the changed selection and require renewed review. Deduplicate repeated slugs and respect the bounded queue. Clear abandoned requests. `Queued` means the person must still review inputs and confirm launch.
4. In `authoring/workflow-tool.ts`, the built-in preview and unit 6 inspection, add a readable review of the generated document before publication. Show destination, steps, tools, inputs and assumptions with a scrollable, sanitized YAML view tied to the exact submitted version. Preserve strict parsing, generated policy, slug equality, Plan refusal, protected destination review even in acting modes, no overwrite and uncertain-write handling. After save, offer `/workflows` to inspect. Saving never grants a run.
5. Keep inline execution foreground, input-explicit, read-only and cancellable. Preserve validation and independent runtime restrictions, deadlines, usage and budget admission. Test denied secrets, file inputs, output writes, network/MCP, gates, unsupported references, triggers, tools, unsafe patterns and template extensions against `packages/authoring/src/generated.ts` and the inline host. Validate the built-in examples with the same policy. The Workflows tab labels **Inline**, **Saved run** and **Earlier in this session** separately. Include the saved leg only where Home owns one. Expose omitted outputs, failed ledger reads and recent-history limits.

## 3F · Keep project guidance consistent

Link the package summary in the repository guides to [project structure](../../../project-structure.md). Confirm authoring and MCP are listed there and distinguish planned UI from packages with manifests. At the inspected revision all twelve tracked skill manifests matched across the two repository trees. Use `.agents/skills` as the editable source for shared procedures and generate or verify the compatibility copies required by the repository guide. Document the sync operation in the existing skills index. Test missing, extra and divergent manifests and helper files by relative path and content, with an explicit exception for the guide's index. Do not rely on timestamps, broad filesystem scans, linked folders or an extra runtime scan. Keep global, project and built-in discovery, consent and precedence unchanged.

## 3G and 3H · Select an eligible tool and worker

Apply the [command preference](tool-choice.md) to the built-in root after
3C inventories effective tools. [Live model choice](worker-choice.md) uses
that same inventory and [usage evidence](usage-and-budgets.md). Build
inspection of inherited settings first. Apply [ADR-0240](../../../decisions/0240-select-live-models-for-specialists-and-workflow-nodes.md)
to explicit choices. Catalog agents keep their authored selection.

## 3I · Coordinate dynamic workflows

[Unit 3I](dynamic-workflows.md) uses 3E for fixed workflows and 3H for
current capabilities. Preserve separate counts for attempts, workflow
nodes and delegated workers. Link a question or decision to its exact
owner. Keep the root able to inspect and steer adaptive work without
giving a node the root's tools.

## 3J · Continue after a completed assignment

Use [agent continuity](agent-continuity.md) across later parent turns.
Retain the existing direct worker send and immediate parent boundary.
Add non-consuming lookup. Offer the same agent, a new agent with an
authorized handoff or a blind independent assignment. Keep idle contexts
discoverable after dock expiry. Show prior and current report versions
separately. Operator-only tree inspection never grants transitive control.

## Acceptance and evidence

- [ ] Capture both chat hosts with one, nine and twenty parallel workers, mixed catalog and one-off launches, refusals, delayed failures, interleaved assistant text and two separate turns. Nine accepted launches occupy **one** transcript row before attention notices and at most **one** dock row. Individual details remain reachable. No tool-result count, sequence or cost changes.
- [ ] Pass [Q11 and Q12](verification.md#repeatable-integration-journeys), including the age boundary and zero input leakage on Up. Count changes are announced once per meaningful transition. Both renderers keep a complete keyboard route.
- [ ] Navigate a three-level tree while it updates. Fold an active branch, inspect a waiting grandchild, read its assignment and return to the same selection. Stop one lead during settlement. Verify sibling continuity, no duplicate delivery and release only after the underlying call ends. Test duplicate names, late callbacks, partial history and an unavailable parent.
- [ ] Cover successful and failed startup, changed parent effort, explicit off, fallback, unavailable attempt data, multiple follow-ups and missing price evidence. Inspecting, scrolling, refreshing, copying and closing make **zero** provider calls and consume **zero** results. Validate sanitization before clipping and after restoration.
- [ ] Capture normalized outgoing requests with an offline provider fixture for Home, standalone, one-shot, plain, JSON, nested, leaf and workflow execution. Vary skills, relay, mode, unwired delegates and resumed built-ins. Compare prompt guidance, visible schema, effective tool offer and dispatch outcomes. A disabled arm cannot run by name.
- [ ] Pin all three glob tools, the seeded false report, absence without permission to recheck and a changing tree. Record fixture results separately from optional real-model trials. No model mistake is a test prerequisite.
- [ ] Exercise catalog opt-in, revocation, renamed or removed slugs, invalid selection, double launch, rejection, cancellation and the ninth inline run. Bind review to the saved bytes. Reload a legacy journal, corrupt one row, exceed the mixed history limit and verify the disclosure.
- [ ] Extend the baseline tests with projection, request, integration and terminal fixtures. Run the phase's strict typing, lint and coverage gates. Keep the engine platform-pure, SDK types within the LLM seam and storage in the host. Require D64 full review and independent security review for the inspector, durable metadata, output reuse, catalog disclosure and approval changes. Durable child execution, effectful workers and subworkflow nodes stay with Phase 2.6.N/O/P.
