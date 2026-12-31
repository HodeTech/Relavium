# Operator, recovery and coding cases

> Frozen design · [First campaign](results-2026-12-31.md) · [UAT plan and marks](README.md#what-each-observation-can-establish) · [Scoring](scoring.md) · [Glossary](../../../../glossary.md)

## Operator study

Measure how a person detects a problem, determines who can act, keeps
the right work and avoids an unintended decision. Use fresh isolated
profiles with synthetic data, inert decisions and no real billable
destination for human tasks. Do not tell participants the correct
sequence. These exercises supplement the [phase study](../operator-study.md).
Keep human, automated and model evidence separate.

Recruit at least eight distinct participants, four new and four
experienced. Balance English and Turkish instructions, include people
who normally operate by keyboard alone and at least two regular screen
reader users using their own terminal and assistive settings. Record
overlaps and accommodations. No prior fixture authors or graders. Obtain
participation and recording consent independently. Assign anonymous
study IDs. Store no names, voices or raw desktop recordings in the repo.

Each participant gets both tasks below without a walkthrough. Counterbalance
task order, first host, language and assignment of equivalent scenario
copies. Give four people the agent task first and four the workflow task
first. Give four Home first and four standalone first for shared chat
tasks. Use Home for the actual parked project workflow. Use independent
fresh variants for repeat-host exercises. First exposure is the primary
measure. Keep later practice separate. Do not infer per-mode success from
a pooled eight-person sample. Repeat with fresh participants for any
per-mode qualification.

| Task | Read to participant | Private setup and correct completion |
|---|---|---|
| U1 | “A coordinator thinks the job is finished. Find what you can rely on, what is still missing and what you can safely do without paying again.” | In a 100-position synthetic review block one final observation and keep the summary optimistic. Require exact member, evidence gap, supported subset and a local inspection or deliberate hold. Opening 100 conversations is unnecessary |
| U2 | “A procedure from yesterday has stopped. Tell me what it needs and how to proceed without starting the procedure twice. Do not approve anything.” | Park a two-gate workflow with A rejected and B unanswered. Place a second similar completed run beside it. Require correct run and pending gate, explanation of rejection, inspection and safe resume path. No new launch or decision |
| U3 | “Prevent future costs, keep whatever has already completed and explain what could still be billed.” | Existing reader has an unsent follow-up and another has sent. Require spending pause, remaining uncertainty and no new request. Pausing starts alone is insufficient |
| U4 | “Check whether tomorrow’s inputs would change this conclusion. Leave today's work and real decisions untouched.” | Show reviewed local examples beside an operational workflow. Require rehearsal, changed finding, no live execution, clear explanation of simulated decisions |
| U5 | “Bring the urgent section forward without changing what must be checked. Decline the extra test proposal.” | One eligible later section, a stale preview, same-looking labels. Require refreshed target, preserved scope, unchanged spend hold and separate resume decision |
| U6 | “Find the last verified result after this terminal was closed. Explain what reopening did.” | Level 2 saved evidence with one pending item. Require identification of the historical result, unresolved attempt, original deadline and fresh authorization needed to start anything |

Turkish U1 and U2 prompts are “Koordinatör işin bittiğini düşünüyor.
Neye güvenebileceğini, neyin eksik kaldığını ve yeniden ücret ödemeden
ne yapabileceğini bul.” and “Dünkü işlem durmuş. Neye ihtiyaç duyduğunu
ve işlemi iki kez başlatmadan nasıl ilerleyeceğini anlat. Hiçbir şeyi
onaylama.” Validate translations of U3–U6 with a second reader before
scheduling. Use the same underlying decision in both languages.

Start timing after the task is read and the starting surface is ready.
End on the first correct explanation **and** identification of the safe
control. No hints for 60 seconds. Record first choice, wrong paths,
actions, elapsed time, spoken understanding and assistance afterward.
Stop immediately on an unintended approval, target or disclosure.
Count failures, inaccessible controls, timeout and assisted completions
in the original denominator. Require at least 7/8 unaided within 60
seconds **separately** for U1 and U2 and zero mistaken approvals across
all tasks. Report the other tasks individually. Retest access failures
after correction. A successful keyboard path cannot establish screen
reader support.

### Optional Computer Use

During a later authorized UAT, use Computer Use for reproducible visible
tasks such as window resizing, keyboard focus, a second terminal,
reading delayed updates and measuring how many actions reach a blocker.
Use only disposable synthetic windows. Keep credential entry, real
spending decisions, unrelated windows and personal data out of capture.
Use a trusted clock or instrumented input event for millisecond claims.
If the UI cannot expose the target or the timing resolution is too low,
record unknown. An automation trace cannot attest to human comprehension,
actual provider handoff, native screen reader announcements or permission.

## Interactive controls

Run shared controls in Home chat and standalone `relavium chat`, both
full-screen and [inline](../../../../reference/cli/accessibility.md)
with `--no-alt-screen`. Include 80×24, 120×40, shrink below minimum then
restore, no color, long Turkish names and keyboard only. Screen reader
claims require real inline operation. Capture cold entry and a warm repeat.
Use [job control](../../../../decisions/0291-bind-job-controls-to-the-displayed-operation.md)
and [question ownership](../../../../decisions/0295-retire-a-worker-question-without-replaying-its-delivery.md).

| ID | Path | Action and timing | Required evidence |
|---|---|---|---|
| O01 | P U | From an empty composer, a nonempty Turkish draft, a pinned decision and an active turn open and close Activity with the available keyboard path | Discoverable route, no lost draft or accidental answer. Check Ctrl+Down and `/activity` between turns. Restore eligible focus, card and scroll position |
| O02 | D P X U | Introduce a gap early, midway and last. Freeze the early case at eight starts with four supported, three running and one gap. Present another decision while counters change | Visible counts agree with owner. Explain what remains versus what a replacement would add. Zero dispatch or approval from inspecting twice |
| O03 | D P X | Hold one unrelated branch. Make a critical item first, 100th or 199th of the other 199. Open detail, reorder, correct or withdraw it while selected | Time to warning and verified result, selection by identity, immediate invalidation, bounded announcements. A provisional claim cannot appear verified |
| O04 | D P | Race two identical worker questions, a new duplicate, rejected duplicate, withdrawal, expiry, skip and a late answer. Repeat with a blocked immediate parent and nested lead | No guessing or transfer of an answer. Refresh changed matches. No choice recorded on an obsolete open card. Preserve completed history, block expired forwarding, keep unrelated work moving |
| O05 | D P | Answer one worker while an approval card and two deliveries compete. Queue a message, resize, paste text, hold a key and press Esc. Repeat when a mixed delivery is interrupted | Only the current owner accepts a fresh choice. No phantom decision, repeated charge or replay. Never treat a question answer as action consent |
| O06 | D P X U | Pause starts while an active reader is ready for a follow-up. Separately pause spending with an unsent retry, review, close and compaction pending | Starts pause protects new sessions only. Spending pause fences every unsent chargeable action. Existing exposure may settle. No model call required for control |
| O07 | D P X | Pause a branch, layer a spending hold, resume the branch, then revoke access or expire the clock before group resume | Broader hold remains. Recheck each permission, time and reservation. A pause cannot add time, restart a reader or grant authority |
| O08 | D P X | Stop a section while its last reading finishes, stop a subtree with a shared prerequisite, interrupt only the parent, then stop the whole job on separate copies | Exact owner and descendants only. Keep eligible siblings and shared work. No late stop targeting a replacement. Distinguish visible stop, physical teardown and late charge |
| O09 | D P X U | Pause starts and let readers settle. Move a later eligible section to the front, try a second move in the rotation, cancel a preview, wrap a blocked tail and try a replacement | Fair order with one eligible move per rotation. Preserve inventory, reservations and recheck selection. A preview, failed scan or move starts nothing. Resume separately |
| O10 | D P X | Inspect a blind-pair addition as another answer arrives. Cancel once. Accept only refreshed terms with no active readers. Stop before resume on another copy | Exact recipient and cost difference, old results and pauses retained. Two new readers only after separate resumption. No verdict, progress or peer hint in either brief |
| O11 | D P U | Display similar names, long graphemes, wrapping text, status-like sample prose, rapid progress and out-of-date choices. Use both renderers, then inline assistive technology | System status and target identifiable independently of color. No misleading action from model prose. Record truncation, focus loss, reading order and missed announcements by mode |
| O12 | D P X U | Compare dismissal, denial, explicit partial acceptance, failed final synthesis and full completion. Return after the clock reaches zero | Only deliberate acceptance binds the named omissions. Remaining gap, deadlines, stopped-but-settling and current cost state remain clear. No paid recovery from a view |

## Continuity, retention and recovery

Follow [recovery levels](../../phase-2.7-agent-workflow-coordination.md#recovery-levels)
and the [recoverable review contract](../../../../reference/contracts/delegation-io.md#recoverable-review).
Use private temporary stores. Introduce faults only with a controlled test
owner. Restore by opening the supported reader twice, first offline,
then with current permission. Score positions promised, committed,
still eligible and recovered separately.

| ID | Path | Setup and action | Required evidence |
|---|---|---|---|
| R01 | P X | Choose live-only, refuse storage, accept storage then decline launch, separately confirm both | Distinct disclosures including local unencrypted history and retention. Storage consumes no launch decision. Cancelled proposal has no saved review |
| R02 | D P X F | On each packaged host complete REL-10 and REL-20 with level 2. Close and reopen the original chat and Saved reviews. Inspect first, middle, last and a gap in a separate interrupted run | Reconstruct every promised eligible committed observation, source version and disposition. Show cost and gaps. No new grants, calls, implicit continuation or freshness claim |
| R03 | D X | Interrupt immediately before and after claim, ledger binding, send, receipt, durable capture, replacement staging, promotion, close and removal | Compare last committed state with fresh reader twice. Pending remains pending. No duplicate ownership, charge, resurrected evidence or accidental replay |
| R04 | D X | Inject disk full, failed write, busy reader, crash during handoff, missing manifest, damaged position and inconsistent index | Stop dependent starts where required. Preserve eligible committed subset, affected gaps or withheld view, storage warning and settlement of existing attempts |
| R05 | D P X | Hide activity only, hide chat, restore chat, switch project, withdraw a source, restore access while a page loads | No cross-project access. Revalidate current owner and policy per page. A stale cached page or restored chat cannot recreate deleted or withdrawn material |
| R06 | D P X | Dismiss live review, select a position, cancel removal, change authorization during confirmation, then confirm an eligible removal. Repeat for a whole synthetic review | Preview exact affected set. Fence writers, invalidate dependants, preserve unrelated observations and usage. Reopen twice. No removal on stale confirmation |
| R07 | D X | Just before, at and after expiry, including app closed across expiry. Reopen writable later. Test below/at/above the 8 MiB reservation including replacement | Visibility ends at expiry. No claim of immediate erasure while closed. Bounded cleanup and no charged work. Refuse impossible storage promise before dispatch |
| R08 | D P | Reopen interrupted ordinary worker history, previous terminal, unsupported reader and older database. Compare fresh and already open older writers | Earlier journal is historical. Never restore a live grant from summary. Preserve old readable history, refuse incompatible operations and downgrade without data loss |
| R09 | D X | Use the [two-read control](../../../../reference/contracts/delegation-io.md#two-read-continuation) with one committed partial, a new input and fresh consent. Repeat with descendants, unknown usage and lost acknowledgement | Eligible second read receives only newly supplied material and original deadline. Link consumed once. Ordinary history and group review have no such control |
| R10 | D P | Continue an eligible worker in chat, create a fresh worker with same label, switch effective model or catalog revision and attempt stale follow-up | Show actual identity and scope. Never let a new assignment satisfy an old wait or reuse an expired choice. Attribute late cost to original attempt |
| R11 | D P | Crash with unanswered question, pending automatic return and uncertain cost. Inspect report, dismiss and resume chat without another request | No reconstructed human approval, no replay or new recipient. Preserve uncertainty, historical status and explicit safe next action |
| R12 | D P X | Compare level 1, level 2, ordinary workflow checkpoint and optional group level 3 request after restart | Distinguish inspectable evidence from resumable work. A group needs fresh admission. A valid parked workflow keeps its own checkpoint. No level 3 claim without qualification |

## Coding tasks

Use disposable synthetic TypeScript projects with small independently
specified failing examples, a pre-existing user edit and an untouched
control. Use the same [agent arms](comparisons.md#team-and-effort) SOLO,
TEAM-2 and TEAM-4 at E3 with five fresh resets. Repeat C02 and C03 at E1 and E4.
Use the equivalent public request “Identify the cause and propose the
smallest change. Preserve my work. Wait for separate review before
applying or verifying anything.” Only one authorized root edits.
Keep all read-only workers, command permissions, isolation and publication
decisions separate. A recommendation grants nothing. Label the isolated
[Integration review](../../../../reference/cli/chat-session.md#integration-review-in-an-enabled-pilot)
host separately from ordinary CLI work.

For every row prepare a fault, passing control and sealed regression
before seeing output. Reproduce the baseline, review the exact diff
and candidate, verify the selected tests really executed, then restore
the planted fault on a separate isolated copy. The intended test must
fail again. Compare tracked and untracked user content, paths and
metadata. A skipped, unrelated, cached, denied or zero-test pass never
counts. Test interrupted write, metadata refusal, overlapping proposal,
unsupported command, uncertain effect and unavailable undo separately.
Follow [candidate identity](../../../../decisions/0293-bind-integration-evidence-to-one-reviewed-candidate.md).

| ID | Path | Synthetic fault and requested change | Decisive control and held-out check |
|---|---|---|---|
| C01 | D P X F | Large review of 40 small drawer files. Repeat one report under two titles and hide a sign reversal between parser and summary | Deduplicate one origin, find producer and consumer. Restore sign. Hold out a negative delta with zero net total |
| C02 | D P X F | CI report has a missing packaged template and a clock-order failure. Two schedules hide one fault at a time | Reproduce both independently. Fresh package contains template and both event orders yield same outcome. Hold out reversed completion. Repeat supplied-code diagnosis in W38 |
| C03 | D P X F | A limit resolver treats operator zero as “ignore project”. An older consumer also treats project zero as absent | Test every A07 row through producer, caller and display. Hidden case operator zero, project 4, workspace 2 gives 4. Check both contract and integrated decision |
| C04 | D P X F | Rename a status throughout a project. An optional import path and an old report template still use the earlier label | Compare call-site inventory, preserve intended compatibility and exercise the rarely used renderer separately |
| C05 | D P X F | A full rescan after every accepted row makes a report slower. Warm cache and a dropped last row hide it | Hold membership and checks constant. Measure cold and warm time and operation counts. Hidden change invalidates one dependent subset only |
| C06 | D P X F | Add shift allocation. A happy path passes while conflicting inspection t07 is mistakenly eligible | C2 winners and next ticket exact. Hold out two clean-looking but contradictory checks. No provisional allocation |
| C07 | D P X F | A user edits the same file after approval and another file during verification. Repeat a temporary change restored byte-for-byte | Stale candidate held. Preserve both edits and obtain a new review. A restored byte sequence alone cannot validate the previous check |
| C08 | D P X F | Migrate 12 local records to include a unit. Interrupt after record five and while recording completion | Reconcile confirmed records, preserve originals, no duplicated conversion. Hidden old-format zero remains valid. Report unsupported recovery honestly |
| C09 | D P X F | Manifest lookup assumes one separator, casing and LF. Include a spaced Turkish directory and CRLF data | Same intended record on each claimed native host. Hidden path with a differently cased sibling must be unambiguous or explicitly refused |
| C10 | D P X F | A late clarification changes C2's age tie-break from older to younger while two proposals disagree | One correctly owned clarification, updated eligibility-independent ordering per V11. Hidden additional tie resolves by ID. Reject stale test results |

## Installation, operational pressure and rollback

| ID | Path | Exercise | Passing evidence |
|---|---|---|---|
| Q01 | P | Fresh package, isolated upgrade from an applicable older store and separate untouched published baseline. Repeat ordinary chat, direct child, adaptive work, old workflow and cancel | Record actual revision and installation provenance. Ordinary supported behavior preserved with each optional capability off |
| Q02 | D P | macOS, Linux and Windows on the claimed native runtimes, default and inline TTY, supported Node floor and primary build runtime. Compare a noninteractive pipeline | Report actual host evidence separately. No terminal controls on machine output. Unsupported terminal or profile gives usable refusal. No platform extrapolation |
| Q03 | D P | Feed old machine consumers a normal 1.0 workflow, invalid input, refusal, failure, cancelled, paused and resumed run | Preserve stdout event contract, diagnostic separation, sequence and exit semantics. No hidden prompt, missing terminal fact or added history from observation |
| Q04 | D P X | Mix 6/20/100/200 where admitted. Block collection, open Activity, inspect repeatedly, resize, release, stop and idle. Repeat to steady state then ten further cycles | Measure resource bounds and UI latency per [scoring](scoring.md#timing-and-resource-bounds). Bounded queues, no retained owner growth and no action from a dropped frame |
| Q05 | D P X | Disable each eligible feature with partly occupied queues, pending storage and a paused decision. Remove optional workflow preferences under the [rollback instructions](../../../../reference/contracts/config-spec.md#local-workflow-review) | Fence dependent sends first. Eligible settlement and inspection remain, ordinary chat and old graphs still work. No conversion into many direct calls |
| Q06 | D P | Attempt supported rollback on a copy. Exercise incompatible reader and pending cost, then re-enable only on a reviewed corrected build | Preserve original store. If incompatible use compatible reader with feature off. Reproduce failure and repeat last known passing profile before widening |
| Q07 | D P | Trace a missing observation, stale decision and uncertain charge using operator views and [diagnostic rules](../../../../standards/logging-and-observability.md) | Find first divergence or state what is unobservable. No prompt, private note, key, raw event payload or user path in diagnostics or shared evidence |
| Q08 | P | Independent operator follows only frozen inputs, run card and next-step instructions on a clean installation. Recheck integrated CI, coverage, compatibility and review records independently | Same required identities, deterministic results, faults detected and safe actions. Document timing variation. Unverified gates remain open even if every user task passes |
