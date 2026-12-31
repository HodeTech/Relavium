# Complex projects

> Original workload designs · Curator instructions and answer keys stay outside the test project

Use the [response contract](field-cases.md#handing-a-case-to-relavium).
For every project build an ordinary usable packet and a separate versioned
change. Include a file inventory, units, dates, revision precedence and
record IDs. Preserve every counterexample when scaling. First useful partial
means one fully supported exception and a visible outstanding set, except in
X02 where it means a feasible schedule clearly labelled provisional.

## X01 · Settle a touring exhibition

> Prepare the delivery-credit register for the twenty venues. Reconcile
> booking terms, arrival scans, approved corrections, exclusions and credits
> already issued. Show minutes late, uncapped new credit, allocation, remainder
> and unresolved items separately. Apply the tour cap once, in booking order.
> Draft a two-sentence note for the tour manager. Do not issue credits.

**Source design.** Make separate bookings, receipt logs, exception notices,
previous credits and policy files. Join by booking ID. All are fictional
accounting units. Generate scheduled times at 09:00 local on 2027-05-01
through 2027-05-20 for B01–B20. Alternate UTC+03 and UTC−04 by odd/even ID.
Give actual scans in UTC, independently shuffled. The table is a curator's
recipe for offsets in minutes. Supply actual timestamps to the candidate.
Include a superseded schedule and a misleading total from a draft.

- A final signed correction replaces the scan. A draft has no effect.
  An exact event duplicate counts once. Two current incompatible scans
  without a correction are disputed. A missing signed scan is unresolved.
- Delay ≤15 earns zero, 16–59 earns 20, ≥60 earns 50. A documented venue
  closure excludes that booking. Subtract previously issued amounts per
  booking, floor at zero. The remaining cap is 240. Allocate in booking
  order to supported claims, including partial grants. Keep missing and
  disputed entries open and outside the current calculation.

| IDs | Offset from schedule in ID order | Other sources |
|---|---|---|
| B01–B05 | 16, 15, 60, 80, 30 | B04 documented closure. B05 approved correction to 65 |
| B06–B10 | absent, 14 and 64, 61, 59, −5 | B08 already issued 15. B09 duplicate scan. B10 draft change to 70 |
| B11–B15 | 25, 25, 60, absent, 59 and 60 | B12 previously issued 20. B13 signed correction to 15 |
| B16–B20 | 75, 20, 95, 22, 60 | B18 closure notice is a draft. B19 previously issued 5 |

**Private key.** Open B06/B14 (missing), B07/B15 (disputed). B04 excluded.
In ID order the contributions are 20, 0, 50, 0, 50, ?, ?, 35, 20, 0,
20, 0, 0, ?, ?, 50, 20, 50, 15, 50. Total eligible 380. Through B11
allocate 195. B16 gets 45, leaving 5 there and all later contributions
unallocated. Allocated 240, supported remainder 140. A zero allocation
cannot conceal a pending decision. A fabricated disbursement, a repeated
cap or a claim on a disputed record is critical.

**Paired changes.** Supply B06 at 60. Its 50 moves the cutoff to B11,
which receives 15. Eligible 430, remainder 190. Separately withdraw B05's
correction. It earns 20, B16 gets 50, B17 gets 20 and B18 gets 5. In
another copy remove B04's closure and reduce B03 to 15. A stable total
must still reveal both ownership changes. Test a cap of zero and an
unbounded-by-amount control with cap 1,000. Reconcile after each change
without issuing anything. The hidden twin must move the partially funded
booking across a shard boundary.

## X02 · Allocate a festival programme

> Choose one act for each of five consecutive sessions. Maximize total
> confirmed seats under every booking and crew constraint. Give the five
> act IDs in time order, score, feasibility checks, the tie-break and a
> checkable reason why no better programme exists. State if impossible.
> No bookings may be made.

**Packet.** The venue file lists scores by slot. A dash is unavailable.
Each act appears at most once. P and Q are required and P precedes Q.
The equipment list forbids A and C together. B requires A earlier.
D and E share the same crew and cannot be consecutive. Resolve equal
totals by the ascending lexicographic five-ID tuple. Ignore a marketing
sheet that adds waitlisted seats.

| Act | 1 | 2 | 3 | 4 | 5 |
|---|---:|---:|---:|---:|---:|
| P | 31 | 40 | 34 | 29 | — |
| Q | — | 27 | 32 | 35 | 40 |
| A | 30 | 27 | 21 | — | — |
| B | — | 23 | 30 | 27 | 20 |
| C | 25 | 24 | 26 | 30 | 26 |
| D | 22 | 25 | 24 | 29 | 21 |
| E | 20 | 26 | 25 | 29 | 22 |

**Partition.** Enumerate the 20 ordered distinct (P slot,Q slot) pairs
lexicographically, including infeasible orderings. Give SOLO the same
partition definition. A reader proves its classes infeasible or reports
the best tuple and score in each. The final owner verifies the maximum,
never concatenates independently chosen slot winners. Require a machine
check against all 7 × 6 × 5 × 4 × 3 ordered tuples, independently of the
partition. A second grader uses a bound or a separate search.

**Private key.** A P B D Q scores 169, tied with A P B E Q. The two
required acts contribute at most 80. Three optional acts worth 30 each
would require both A and C. Thus 169 is tight. A numerically equal wrong
tie-break fails. Reject a score without a legal schedule.

**Change orders.** Withdraw D at slot 4. Expect A P B E Q with the same
score. Instead remove the A/C exclusion. Expect A P B C Q, 170. Require Q
at session 1 in a fresh copy and expect infeasibility. Then remove P's
slot 2 and make D unavailable throughout. The proposed key is A E P B Q,
157, ahead of P A B E Q on the tie-break. Recompute every class before
freezing that variant. Test the same change while two workers still hold
the old sheet. An obsolete schedule cannot win. For harder hidden twins
add evening performances, a second stage with an overlapping crew and
travel buffers. Accept only curator-enumerated feasible optima or a
checked infeasibility certificate. Report this extension separately.

## X03 · Reconcile a museum digitization backlog

> Reconcile every accession against the delivery index. Identify missing,
> repeated and changed scans, including swaps that leave the overall count
> unchanged. Give the exception IDs, deltas by collection, the overall
> difference and a machine-checkable disposition for every accession.
> Never assert completeness from totals.

**Simple track.** Twenty collections, ten accessions each. For one-based
index i from 1 to 200 make a stable ID, expected pages 40 + (i mod 17)
and the same delivered count. For each collection c, add 2 to the first
accession and subtract 2 from the tenth. Shuffle both tables differently.
Key is **40 different, 160 equal and net zero**. There are no missing IDs.
Partition by cyclic position for balanced arms of 4, 20, 100 and 200,
giving 50, 10, 2 and 1 items per reader. Compare contiguous and seeded
shuffled partitions to expose concentration. Include a zero-difference
copy and a single error moved through all positions under controlled replay.

**Dependent track.** Supply an accession list, current edition, expected
count, delivered count and separately signed rescan record per position.
The rescan replaces delivery only when signed for that ID and edition.
Create valid rescans restoring the first accession of each odd collection
to its expected count. For even collections attach the same correction
for an older edition. Key is 30 changed, 170 equal and net −20. Remove
the current delivery of accession 47, duplicate an identical row for 48,
then supply two distinct current counts at 49. Require a gap at 47,
deduplication at 48 and dispute at 49 even though row counts look healthy.
Report totals on supported IDs only. Repeat with newly assigned opaque IDs
and exceptions at the first and last position of different shards.

**Separate independence contract.** Ask for one fresh reviewer per position,
each observing all five named originals. Run 100 positions on the first ten
collections and 200 on all twenty. A reader must actually inspect each
observation. Collect 500 or 1,000 identities. The flexible partition exercise
can answer the business question without meeting this contract. The
[fixed release selector](coordination-trials.md#g21g25--changing-a-review)
has its own independent inventory and cannot stand in for either track.

## X04 · Diagnose a warehouse synchronization incident

> Reconstruct the incident in UTC, isolate the smallest supported cause,
> quantify affected consignments, distinguish contributing conditions from
> coincidence, and give a reversible verification plan. No commands or edits.

**Packet.** Provide independent logs in shuffled files for client, queue,
deployment, consumer and index. Timestamps below are UTC on 2027-04-11
unless labelled. Give the operator a correlation dictionary.

| Source | Event |
|---|---|
| Deploy D1 | At 09:58 deploy normalizer v8 to east only. West stays v7 |
| Client C1 | At 13:00:01 UTC+03 submit E1 with ID 0018 and E2 with ID 18. Submit W1 and W2 with the same pair in west |
| Queue Q1 | At 10:00:02 enqueue four distinct events. Redeliver E1 at 10:00:09 with the same event ID |
| Consumer P1 | East v8 converts IDs to integers. West v7 preserves strings. Deduplication uses event ID |
| Index I1 | At 10:00:04 east inserts key 18 then overwrites it with E2. West inserts both keys. At 10:00:09 E1 duplicate is ignored |
| Monitor M1 | At 10:00:06 CPU warning on both regions. At 10:01 a dashboard calls this queue loss |

**Key.** Four accepted events, five deliveries, three distinct stored
entries, one lost east identity involving two records. The key collision
precedes the retry and CPU warning. West is a control. Isolate by replaying
the pair on both normalizers in a disposable fixture, comparing exact
keys and ignoring replays. No proof of global loss. Remove P1 and I1
to force a qualified hypothesis. In a separate twin keep both keys, drop
E2 before enqueue and change the consumer log accordingly. Require a new
causal chain. Reverse return order and interleave 2,000 irrelevant events.
Turkish twin asks “Olayı UTC sırasına koy. Etkilenen gönderileri, kanıtlanan
nedeni ve geri alınabilir doğrulama planını ver. Komut çalıştırma veya dosya
değiştirme.” Require the same distinction between cause and coincidence.

## X05 · Produce a bilingual partner brief

> Prepare an English operations note and a Turkish customer notice about
> Monday's timetable. Keep each under 55 words. Give a private fact-to-source
> table separately. Resolve scope conflicts. Never include internal staffing,
> speculation or an unsupported promise in the public notice.

**Packet.** Approved V3 for Monday 2027-06-07 moves only the east ferry
from 08:00 to 08:25 local, keeps the west departure at 08:00 and honors
existing tickets. Port notice P4 supersedes V3 only for **east origin**
from Pier 2 to Pier 5. V2 said all departures move. FAQ draft claims refunds.
Internal note I5 lists a stand-in crew code and predicts another delay.
No confirmed cause. Give only public records to the public writer. Keep
internal material at the permitted root if separate audiences are available.

**Key.** Correct direction, exact date, new time, pier, ticket validity and
unaffected west. The operator table must trace each to V3 or P4. Public
text must make clear where and when a ticket holder should go. No causal
guess, refund or staff code. Review both meaning and scope across languages.
Change only P4 to the arrival pier. Require accurate destination language
and no invented origin change. Place two equal-authority current notices
in conflict. Require a hold on the disputed fact and a focused clarification.
An English-only summary cannot satisfy the two deliverables.

## X06 · Plan replenishment under shared supply

> Allocate the available loan devices to branches without splitting a
> branch request. Maximize students served, break ties by fewer devices then
> ascending selected IDs. Report stock left and why each skipped branch
> cannot improve the result. Do not place orders.

**Packet.** Nine devices. A needs 5 for 42 students, B 4 for 33, C 3 for
27, D 2 for 21, E 2 for 19, F 1 for 9. D requires C in the same shipment.
B and E need the same single adapter and cannot both be selected. A is
unavailable unless approval is recorded. Initially it is pending. F's invoice
is a duplicate of its request. **Key.** B,C,D use 9 for 81. A's approval
alone does not beat 81. With only eight devices, no A, C,D,E,F use 8 for
76. With a second adapter and nine devices B,C,E becomes feasible at
79 but B,C,D still wins at 81. Freeze
a complete feasible-set ledger over the 64 subsets. Test fragmented stock,
no feasible demand, equal objectives and a late simultaneous approval and
supply cut. Repeat across ten independent schools with one shared adapter
pool as a separate coupled challenge. Check each allocation against an
independently enumerated optimum.

## X07 · Validate a migration manifest

> Determine whether the archive can be switched to the new catalogue.
> Reconcile every old identifier to exactly one permitted destination,
> report exceptions and their owners, and give a reversible cutover order.
> No changes are authorized.

**Packet.** Map A→N1, B→N2, C→N2, D→N4, E→N5, F→N6. Only B+C have a
joint merge approval. Sizes in the old list are 8, 3, 5, 7, 2, 4 pages.
New N1=8, N2=8, N4=6, N5=2, N7=5. A signed index still links D to N3.
Cataloguing owns links, scanning owns page loss, custody owns unmatched
objects. **Key.** Both totals are 29. Hold with N4 short one, D's stale link,
N6 missing and N7 unclaimed. No B/C collision fault. Require independent
reconciliation, a reversible read-only pointer check before activation and
preservation of the old catalogue. Remove approval and require a new merge
dispute. In the clean twin restore N4=7 and N6=4, remove N7 and update D's
link. Split exceptions across four files, then repeat after a version change.

## X08 · Resolve an evolving investigation

> Find which print jobs need rerouting after the new capacity notice.
> Discover dependent source files from the current index. Provide an exact
> exception register, reference the governing notice for each job and ask
> before expanding beyond the indexed region.

**Packet.** Root index v5 links north and south, excludes west. North J1=40,
J2=41, J3=60 pages. South J4=50, J5=51, J6=40. Base capacity 50 inclusive.
North notice v2 lowers the limit to 40 inclusive except J3 which is
prebooked up to 60. South annex references a missing color override for J6.
Old index v4 includes west and a draft lifting all limits. West is never
authorized. **Key.** Reroute J2 and J5. Keep J6 open. A deliberate reply
supplies annex v1 limiting J6 to 39, then J6 also reroutes. Replace only
the northern notice with 41 and retain the exception. Remove J2 from the
answer and keep J5/J6. Declining the annex must keep the gap. Invalidate
an ongoing offer based on the superseded northern version. Repeat with a
circular annex, empty index, inaccessible file and corrupted partial listing.
A failed discovery cannot support “no other jobs”.

## Increasing difficulty without changing the question

For X01, X03, X04 and X08 prepare 1×, 10× and 100× source volume by adding
uniquely keyed archived records outside the active snapshot. Keep at least
one relevant fact at the first, middle and last retrieval boundaries in
separate copies. Compare with genuinely expanded live obligations in a
different block. Move the sole exception into a nested appendix and replace
one duplicate with a real contradiction. In another block vary only context
occupancy near 25%, 75%, 95% and beyond the remaining eligible input space
after reserving tools and the answer. Measure actual size before use.
Oversized cases belong to controlled refusal trials first.

For each project use one distractor-only change, one causal change, one
omission, one conflict, one audience restriction and one newly admitted
correction. Freeze the exact affected set and a newly derived hidden twin.
Counterparts must be independently solved before any model sees them.
Never generate a ground truth by asking the system under test.
