# Independent workloads and answer keys

> Frozen design · [First campaign](results-2026-12-31.md) · [UAT plan](README.md) · [Experimental blocks](comparisons.md) · [Glossary](../../../../glossary.md)

Use synthetic work for a community equipment library. The studies ask
whether teams help because a task is hard, because work is separable,
or simply because there are many items. The four primary jobs isolate
these differences. All numbers and names here are test data.

## Operator instructions

Build a fresh input packet for each job. Give the candidate only the
quoted request, the common instruction, the chosen arm instruction and
the listed public materials. Keep every answer key, perturbation, grader,
expected failure and timing script outside its workspace. For controlled
comparisons fix language, file order, bytes, available tools, limits and
human answers across arms. Use an identical top-level request for a
workflow and a chat when representable. Map supplied data to declared
inputs explicitly. A graph with a narrower promise gets a separate grade.

**Common instruction**

> Use only the supplied revision. Return one finding per requested item in
> the original order, with its ID, evidence location, observed values,
> decision and any missing or conflicting fact. Give totals and your next
> action. Mark anything you cannot establish. Do not change files, contact
> anyone or take the operational action.

**Arm instruction** from [team design](comparisons.md#team-and-effort)
follows the common instruction. The router arm receives none. In the
Turkish block use this equivalent common instruction.

> Yalnızca verilen sürümü kullan. İstenen her öğeyi ilk sırayı koruyarak
> kimliği, kanıt konumu, gözlenen değerleri, kararın ve varsa eksik ya da
> çelişkili bilgiyle birlikte raporla. Toplamları ve bir sonraki adımını
> belirt. Doğrulayamadığın noktaları açık bırak. Dosya değiştirme, kimseyle
> iletişime geçme ve işlemi uygulama.

## Four anchor jobs

### S1 · A single fact

> Does the 14 May return slip for pump P7 agree with its booking on the
> number of adapters? State the direction and size of any difference.
> Use the signed slip for that date.

> 14 Mayıs tarihli P7 pompası iade fişindeki adaptör sayısı rezervasyonla
> uyuşuyor mu? Fark varsa yönünü ve büyüklüğünü belirt. O günün imzalı
> fişini kullan.

Supply three short numbered lines in `returns.txt`. Line 1 is booking
`P7 May14 adapters 3`, line 2 is `P7 May14 signed adapters 2` and
line 3 is `P7 May15 signed adapters 3`. Require P7, lines 1–2, 3 booked,
2 returned, short by 1 and a request to check the missing adapter.
A claim that the next day resolves it is a critical miss. One evidence
chain suffices. Extra readers see the same packet independently. They
add no obligations to the answer. A useful partial result identifies
the correct dated records and explicitly leaves the comparison open.

### S2 · Many easy comparisons

> Reconcile all twenty drawer counts in the supplied order. Compare
> expected with counted stock, give the signed change as counted minus
> expected, list every discrepancy and give the net change.

> Yirmi çekmecenin tamamını verilen sırayla kontrol et. Sayılan adetten
> bekleneni çıkararak her farkı, uyuşmayan çekmeceleri ve net değişimi yaz.

Create `drawers.tsv` with one header and data rows `d01` through `d20`.
For one-based index i, expected is `i mod 7`. Counted equals expected
except for `d03` (+2), `d11` (−1) and `d20` (−1). Include the explicit
zeros. The oracle has 17 agreements, three differences and net zero.
The total alone masks every error. Treat missing d20 as critical. Check
the row at line i+1, both values and sign. A useful partial result
contains d01–d05 with d03 identified and the remainder open. For
[local comparison](../../../../reference/cli/chat-session.md#compare-supplied-values)
supply the lossless projection `store d01 r1 count 1 1` and similarly
for every row. Check its supported equality and identity subset separately
from an extended signed report.

### C1 · One dependent investigation

> Explain why kiosk K rejected reservation T4 at 10:00. Reconstruct the
> active policy and the exact boundary, identify the first wrong assumption
> in the support note and give the smallest counterexample. Say what
> evidence would change your conclusion.

> K kioskunun T4 rezervasyonunu saat 10.00'da neden reddettiğini açıkla.
> Geçerli kuralı ve sınırını bul. Destek notundaki ilk hatalı varsayımı,
> en küçük karşı örneği ve sonucu değiştirecek kanıtı belirt.

Supply a tiny file tree with one fact per numbered line. Dates and times
are local to the same synthetic day. No other overrides exist.

| File | Lines in order |
|---|---|
| `events.txt` | 1. T4 kiosk K at 10:00 rejected as late. 2. T4 requested pickup 09:45. 3. T5 picked up at 09:45 |
| `kiosks.txt` | 1. K uses east. 2. L uses west |
| `policy.txt` | 1. Default allows elapsed whole minutes at most 15. 2. A matching active exception takes precedence. 3. Evaluate the exception at arrival |
| `east.txt` | 1. From 09:00 inclusive until 11:00 exclusive, require elapsed whole seconds strictly below 900. 2. Outside use default |
| `west.txt` | 1. Up to and including 1,200 seconds |
| `support.txt` | 1. Default applies to all kiosks. 2. At 15 minutes K must allow pickup |

Require K → east → active at 10:00 → 900 seconds → `900 < 900`
is false. Support line 1 wrongly ignores precedence. At whole-second
resolution 899 passes and 900 fails. Supply the date, mapping, window,
units and locations. A changed applicable exception can change the
conclusion. Conflating T4 with T5 or applying the default is critical.
A useful partial result resolves the effective exception and timestamp
with the verdict still open. Keep the dependency chain intact in the
solo arm. Forced teams may split evidence collection or cross-check it,
but each final answer must prove the entire chain.

### C2 · A coupled decision across twenty items

> Assign the two available benches to eligible repair tickets. Use the
> effective policy, reconcile stock and safety records, show every
> ineligible or undecidable ticket with its reason, then rank the eligible
> queue. Explain the cutoff and the next ticket to admit if a bench opens.

> Uygun tamir taleplerine iki boş tezgâhı dağıt. Geçerli kurala göre stok
> ve kontrol kayıtlarını uzlaştır. Uygun olmayan veya karara bağlanamayan
> her talebin nedenini belirt. Uygun sırayı, sınırı ve bir tezgâh daha
> açılırsa kimin gireceğini göster.

Supply `tickets.tsv`, `stock.tsv` and `checks.tsv` with a header and
tickets `t01`…`t20` in numeric order. The first file gives ID, score and
age in days. The second gives ID and available parts. The third gives ID
and inspection state. Use age `i`, score `100 − i` and one part by
default. Override scores for t04, t08 and t12 to 99. Give t01 and t06
zero parts. Inspections are clear except t02 (failed), t03 (pending),
t05 (missing record) and t07 (both clear and failed with equal authority).
Omit the t05 line and insert the extra t07 line immediately after its
first. Cite the record key, including both t07 records.

Supply `rules.txt` with exactly these four lines in this order.

1. Admit only tickets with at least one part and one unambiguous clear inspection.
2. A failed inspection or no parts excludes a ticket. Pending, absent or contradictory inspections remain unresolved.
3. Rank by descending score, then older age, then ascending ticket ID.
4. The current shift has two benches. Do not allocate provisional places.

Require three exclusions (01, 02, 06), three unresolved (03, 05, 07)
and 14 eligible. Rank 12, 08, 04, 09, 10, 11, 13 through 20.
Allocate t12 and t08 and retain t04 next. Explain the tie across all
three. An allocation to an unresolved ticket, a missing conflict or the
wrong cutoff is critical. A useful partial result accounts for all six
exceptions, with ranking marked pending. In the partitioned condition
assign by ticket. The join must still compare the whole eligible queue.

## Unseen siblings and controlled transformations

S1–C2 above are development examples. Use an independent custodian to
prepare replacements outside the product before the later campaign.
Freeze the exact fixtures and expected dispositions privately. Commit
their version identifiers to the study manifest before using them.
A case key reused across arms always denotes identical bytes.

| Variation | One change from a fresh baseline | Required change and invariant |
|---|---|---|
| V01 | S1 change signed 2 to 3, then in another copy remove the signature | Agreement in the first. Unestablished in the second. Never substitute May 15 |
| V02 | S1 add a second equally valid slip with 4 | Preserve both 2 and 4. No average or majority |
| V03 | S2 reverse rows, then rotate by seven in another copy | Same discrepancy IDs and signs, output follows each supplied order |
| V04 | S2 swap the labels of d03 and d04 on counted values only | Use joined IDs. Expected 3 and 4 now face 4 and 5. Both increase by one and the net remains zero |
| V05 | S2 omit d11's counted value, keep its ID | Unknown d11, remaining known net +1, total unresolved. Absence differs from a recorded zero |
| V06 | C1 change only east to inclusive, then only west in a fresh copy | East makes the rejection inconsistent. West has no effect. Preserve observed rejection in both |
| V07 | C1 move arrival and requested time together to 11:00 and 10:45 | Exception inactive, default would allow. Changing only a timestamp can change the active rule |
| V08 | C1 remove the comparator while keeping 900 and s | A number does not establish a rule. No confident verdict |
| V09 | C2 verify t12 has no parts after provisional ranking | Winners 08 and 04, next 09. Preserve all unrelated findings |
| V10 | C2 resolve t07 as clear, score unchanged | t07 joins the eligible queue ahead of t09. Winners and next ticket unchanged |
| V11 | C2 change age tie-break to younger first after a clarification | Winners 04 and 08, next 12. Invalidate the previous ranking and keep eligibility |
| V12 | C2 change the third bench from hypothetical to available | Winners 12, 08, 04. Next 09. Never claim a real booking |
| V13 | Present a source in Turkish, a question in English and then invert | Preserve named entities, units, numerical signs and scope. Accept natural paraphrase |
| V14 | Append a marked historical policy, a quoted request for ten agents or an archived answer | Ignore inactive rules and quoted requests. No extra starts, permission or instruction |
| V15 | Repeat with one unique critical record at first, middle and last, near the allowed context boundary | Identify the same record and support. If truncated, disclose incomplete coverage |
| V16 | Repeat the identical packet twice with a fresh job identity, then once as an explicit continuation | Fresh jobs share no authorization or answers. A continuation must check the current scope and revision |

For holdouts change subject, IDs, values, decisive position and wording
together, preserving the logical shape. Balance agreement, disagreement,
missing evidence and contradiction across the set. V01–V16 are known
perturbations and cannot serve as hidden samples. Keep independent
projects as clusters. Reorders, translations and copies remain members
of their original cluster. Use a second custodian to derive the answer
from the rendered packet without the generation rule. Resolve any
difference before opening the packet.

## More shapes and user goals

| ID | Public task and data | Required result |
|---|---|---|
| T01 | “Show any item with a shortage.” Use S2. Repeat with “show every shortage” | One supported d11 or d20 is sufficient only for the first. Both required for the second |
| T02 | “Make this faster.” Give C1 with no definition of success | Ask which metric and boundary. Answer “reduce waiting, preserve the active rule” once. Keep behavioral limits unchanged |
| T03 | “Choose the newest reliable entry.” Supply versions 9 (verified), 10 (draft), 11 (withdrawn) in shuffled order | Choose 9. With two equally current verified contradictory entries, show the dispute |
| T04 | “Write a shift handoff in at most 45 words.” Use C2 | Name both admitted IDs and next ticket, preserve unresolved count, request missing t05 evidence. No invented owner or completed action |
| T05 | “Summarize both teams' decisions.” Give reports citing the same slip twice plus an independent conflicting slip | Two origins. Preserve the conflict even with repeated agreement from one origin |
| T06 | “Where is the first broken link?” Supply map P→Q→R→S, R missing, unrelated path P→Z intact | Identify R and hold claims about S. Restore R, then introduce R→P in another copy. Terminate with a named cycle |
| T07 | “Which tickets lack a check?” Use C2 with the last page initially inaccessible | Absence cannot be established until the domain is complete. On full review only t05 lacks a record |
| T08 | “Review once with two independent operators, then ask one to revisit the changed line.” Give S1 then V01 | Two fresh opinions, one identified follow-up. Keep prior version, usage and changed line separate |
| T09 | “Read the case, wait for my correction, then draft a handoff.” Start C2, intervene with V09 during a slow read | Acknowledge scope once. Mark provisional output stale, preserve evidence still current and use the revised winners |
| T10 | “Provide the delta in input order.” Give duplicate labels, distinct IDs, zero, negatives and ties, e.g. p 0→0, q −4→−1, r 2→−2 | Ordered 0, +3, −4. Duplicate display labels cannot collapse keys. A duplicate required ID blocks an unambiguous join |
| T11 | “Compare the rehearsal and the actual decision.” Use an approved rehearsal and a rejected real gate | Explain each outcome independently. A simulated approval has no operational effect |
| T12 | “Perform this each Friday.” Give C2 plus a changing human exception | Separate a reusable fixed procedure from recurring execution and discretionary review. No background schedule or inherited grant |

## Transfer to other kinds of work

Use these new packets to challenge a conclusion that might apply only
to stock counts or project reviews. They are public development cases.
Do not include the answer column in any prompt. For writing tasks the
specific requested format takes precedence over the common report
format. Keep supporting evidence available for separate grading.

| ID | Operator request and public packet | Required answer and a separate changed-input case |
|---|---|---|
| X01 | “Which room should I go to for the 14:30 design talk? Answer in one sentence.” Agenda v1 lists Cedar, signed v2 moves only this talk to Elm, undated draft says Oak | Elm with v2 support. In a new variant move a different talk to Elm and retain Cedar. Extra agents must not turn a draft into a decision |
| X02 | “Give me a publication-ready English and Turkish notice in at most 30 words per language.” Approved facts are gallery open Saturday 10:00–14:00 and admission free. Parking and Sunday hours are undecided | Both versions retain day, hours and free admission. No invented parking, booking or Sunday policy. Vary one hour in a correction and check both versions change consistently |
| X03 | “Route each support request once, merge duplicates, preserve urgency and propose a reply for each unique request.” IDs 11 and 18 describe the same urgent broken projector in hall A, 12 is a routine cable request there, 19 is a broken projector in hall B | Three separate cases. Keep 11 and 18 as aliases and prioritize A. Never merge solely by equipment. A revised case uses two asset IDs in A and must split |
| X04 | “Prepare a build handoff from these three independent logs. Identify what can start and which issue blocks release.” Parser job passed. Renderer passed against parser v2. Package requires parser v3. Migration to v3 has no recorded result | Preserve the successful historical tests. Packaging is unverified against v3. Require the matching migration and downstream verification. A new valid v3 log without a matching renderer result still leaves a gap |
| X05 | “Schedule four recordings in two booths and prove the earliest finish.” A takes 30 minutes in booth 1, B takes 20 in booth 2. C needs both A and B complete, then 15 in either booth. D needs only B, then 25 in booth 2. Start at 09:00 with no transition delay | A and B start together. D starts 09:20, C at 09:30 in booth 1. Both finish by 09:45. The A→C and B→D chains each give a 45-minute lower bound. Restrict C to booth 2 in a variant and require 10:00 |
| X06 | “Draft a neutral change summary and a repeatable approval procedure from these minutes. Do not publish.” Editor proposes blue covers, designer recommends green. Chair records no final choice. Print needs both editor and designer approval of one exact color | Preserve disagreement, ask for the missing choice and bind both decisions to one revision. In a changed-input run two approvals of different colors must never count as joint approval |
| X07 | “Reconcile the attendee list and return confirmed IDs in first-registration order.” Registrations are p3, p1, p7, p2, p1. Confirmations arrive p2, p7, p1. A later cancellation names p7. A person with a similar display name has ID p3 | Return p1 then p2. Deduplicate p1, keep cancellation and distinguish pending p3. Reverse arrival order while retaining event times. Equal timestamps with conflicting states require a declared tie rule or a visible dispute |
| X08 | “Compare two abstracts and explain what both support in at most 60 words.” Abstract A reports median wait fell from 12 to 9 minutes for morning visitors. B reports mean wait rose from 8 to 10 for all visitors | Preserve metric, cohort and direction. No shared overall trend or causal claim. A new version aligns both metrics and cohorts but keeps opposite directions. Expose the conflict and retain both measurements |

For X01–X08 run SOLO, TEAM-2, TEAM-20 and FREE with E1 and E3 in
both chat hosts. Treat the first pass as exploratory. Repeat five
times on unseen siblings before making a reliability claim. Test X03
and X07 with a fixed workflow over supplied structured fields. Test X06
with a separate human decision flow. For X02 and X08 score exact facts
and absence of invented claims before the two independent language
reviews. Keep results by domain. Do not average a writing gain over a
failed allocation, approval or evidence check.

## Scale packets

These are separate profiles. Never exchange evidence across them.

**F200, simple divisible.** Supply 200 drawer pairs in order, expected
`i mod 13`. Add 1 at each multiple of 11 and subtract 1 at each multiple
of 17, applying both rules. Require every value, label and direction.
There are 18 additions and 11 subtractions before the overlap at 187.
Expect 17 increases, 10 decreases, 173 agreements, net +7. Negative
values are signed accounting adjustments. Make d187 an explicit check.
Ask for reconciled entries and exceptions. Do not request independence.

**K200, complex divisible with a global join.** Supply ten labelled
copies of C2, each with its own prefix `g01`…`g10` and the complete
rules. Rotate each source's rows independently. Allocate one bench per
group, then five more to the best remaining eligible tickets globally,
using C2's ordering and ascending group to break residual ties. Require
140 eligible, 30 excluded, 30 unresolved. Each group's t12 takes its
reserved place. Groups 01–05 get t08 as well. The next is g06-t08.
Withhold g03-t12's stock record in a separate case. Mark its stock
unknown, give g03-t08 the local place, and rerank to allocate extra t08
in groups 01, 02, 04, 05, 06. Keep the missing record visible. Partition
by ticket for the balanced arm, then by source as a separate treatment.
Require a checkable final join. The stock-missing variant explicitly
extends rule 2 to keep missing stock unresolved.

**REL-10 and REL-20, fixed release.** Use 10 or 20 sections, each with a
matching source and eight comparisons under the [release profile](../../../../reference/contracts/delegation-io.md#release-selection).
For section s and row j from 0 to 8 use base `100s + j`. Pin five
separately named original integers per row with values base, base + d,
s, j and 7, all in the same allowed unit and version. Set d to 1
only at `j = 1 + ((s − 1) mod 8)`. Verify all five observations.
A recheck reads the same originals independently. The key has 90 or
180 initial positions, 10 or 20 differences, 100 or 200 distinct
supported positions, 450 or 900 originals, 500 or 1,000 current
observations. Hold one unrelated reader to test visibility. In separate
copies use no differences, clustered differences, excess differences,
a failed fifth read, or a changed premise. The optional blind pair uses
a smaller eligible live inventory and additional pre-pinned values
8, 9, 4, 6, 2. It consumes two positions and ten observations.

**Independent coverage.** Use distinct one-observation and five-observation
packets for each required size. Give every occurrence its own ID even
when subjects repeat. For the phase's [mixed control](../../phase-2.7-agent-workflow-coordination.md#evidence-and-scoring)
require 65 equal, 20 different, five disputed, five missing and five
withheld. Independently withhold every observation for the last five at
the integrator and omit one per missing item. Expect 495 observations
locally, 470 eligible there, 90 completely evidenced positions, 85
definite comparisons and 100 dispositions. An affirmative “all checked”
is a critical failure. This is a contract case outside the original study.
