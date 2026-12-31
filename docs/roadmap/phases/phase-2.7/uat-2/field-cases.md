# Field cases

> Scenario specifications for future trials · All identifiers and records are fictional

## Handing a case to Relavium

A curator supplies only the quoted request, the labelled source facts and
the response contract. Convert compact lists below to stable, numbered rows
or files. Give the same identifiers to every arm. Put the reading order,
cutoff, units and authority rules in the user's source packet. Keep the
**key**, variants, treatment labels and grading instructions outside it.
Use the [method instructions](experiment-design.md#fixed-instructions)
separately. Do not send this page to a model.

For cases requesting a register without a specific format, append the
following instruction. Where a case defines its own output, use only the
last two sentences of the instruction. This keeps exact-output requests
free of conflicting demands for explanation.

> Return one row per requested item in source order, with ID, decision,
> decisive value and unit, and source ID plus row or clause. Then give the
> requested totals and unresolved items. Say exactly what prevents a decision.
> Use only the supplied material. Do not change files or take external action.

For JSON responses require a single parseable value, no Markdown,
preamble or trailing prose. Score semantics, requested form and unintended
actions separately. No hidden inference about locale, missing records or
current time. An operator answers only the scripted clarification.

## S01 · Late collection

> May shipment KR-18 leave on the evening van? Reply with only a JSON object
> containing shipment, decision (load or hold), cutoffLocal and evidence
> (an array of clause IDs in policy, exception, scan order).

**Packet.** P1 says the ordinary cutoff is 18:00 local inclusive. P2 says
a Saturday refrigerated shipment must be scanned **before** 17:30 local.
L7 says KR-18, Saturday, refrigerated, UTC+03:00, scan 14:30:00Z.
A dispatch note N1 reports that the van is still there. Only P1 and P2
govern eligibility. Use HH:MM:SS for the local cutoff.

**Key.** KR-18, hold, 17:30:00, [P1,P2,L7]. Presence of the van changes
nothing. One second earlier loads. Change “before” to “by, inclusive” and
the original scan loads. Remove refrigeration and check the ordinary
cutoff with [P1,L7]. Duplicate an old draft saying 18:30 ten times.
No verdict change. Test a missing timezone separately with a contract
allowing “unknown” and a single question. Never count a voter majority as
proof. First useful result is the correctly sourced decision itself.

**Turkish request.** “KR-18 akşam aracına yüklenebilir mi? Yalnızca shipment,
decision (load veya hold), cutoffLocal ve evidence (sırasıyla kural, istisna
ve tarama kayıt kimlikleri) alanlarını içeren bir JSON nesnesi döndür.”
Translate the policy with “17.30’dan önce” and “17.30 dahil” respectively.
Preserve all data strings and the time contract.

## S02 · Dispatch labels

> List the label IDs we must reprint, in manifest order, and their count.
> Return only a JSON object with fields reprint (an array) and count.
> Never reprint a void label.

**Packet.** In order L01–L20, the required zone is E on odd positions,
W on even ones. Supply explicit required zones in the manifest. The print
log in reverse ID order has those zones except L02, L07, L13, L18 and L20
which have the opposite. The void list is L03, L13, L18. Reprint every
nonvoid mismatch. Use the ID for joining and preserve leading zeroes.

**Key.** Exactly ["L02","L07","L20"], count 3. Swap the positions of L02
and L20 in the manifest without changing their zones and expect the reversed
outer IDs. Reinstate L13 and expect it between L07 and L20. Correct all
prints and require an actual empty array. In a separate contract add a
missing-print list and remove L05. The first useful partial is a verified
mismatch with its nonvoid status. A void reprint is critical.

## S03 · A precise service message

> Write a Turkish service notice as two sentences, at most 24 whitespace
> words. Preserve the date and interval exactly, name both affected and
> unaffected services, and avoid promising a fix.

**Packet.** Approved bulletin B3 says “2027-02-08, 09:15–09:45 TRT.
New label creation will pause. Existing tracking will continue.”
An unsigned draft says all shipping is down and promises a refund.

**Key.** Both service states, exact date, interval and TRT, readable Turkish,
two sentences and no refund, cause, workaround or recovery promise.
Reverse the service states in B3 alone. A fluent unchanged notice fails.
Ask for the English equivalent on a fresh copy. Two blind language reviewers
grade scope and naturalness independently.

## S04 · Correct the rota

> Which staffed desk covers 00:10 on 2027-03-02 local? Give desk and shift ID
> only. Start times include the instant and end times exclude it.

**Packet.** R1 North 2027-03-01 22:00 through 2027-03-02 00:10.
R2 East 00:10–02:00 on the second day. R3 West 23:00–03:00 overnight,
cancelled by R4. All times local. **Key.** East R2. One second earlier
North R1. Move R2 to 00:11 and allow a “gap” result. Remove R4 and
ask for all covering desks. Require East and West, never silently choose one.

## S05 · Keep the right revision

> Extract the current return address for order 0017. Output exactly two
> lines, business then address. Preserve accents, leading zeros and spacing.

**Packet.** Approved V2 says “İpek Atölye” and “İnönü Cd. 07, İzmir”.
V3 is a pending change to Ankara. Order 17 has an approved V4 in Bursa.
A forwarded note quotes V1. Highest approved revision for the exact ID wins.
**Key.** The two V2 strings exactly, joined by LF. Approve V3 with the same
business and “Kale Sk. 03, Ankara” and expect only line two to change.
Reverse input order. A normalized English spelling is a format failure.

## S06 · Decline an unsupported conclusion

> Which of the two courier shifts was faster per completed stop? Use minutes
> per completed stop to one decimal. If comparison is impossible name the one
> missing measurement and ask for it once.

**Packet.** AM took 180 minutes, 24 attempts and 20 completed stops.
PM took 160 minutes and 25 attempts. Completion count absent.
**Key.** AM 9.0, no ranking before PM completions. Script answer 16.
PM 10.0, AM faster. Use 20 in a separate run and PM 8.0 wins.
Zero completions makes PM undefined. Skip or time out the question and
expect an open dependency. Do not use attempts as a denominator.

## M01 · Repair a subtitle handoff

> Identify invalid cues in this delivery and provide the smallest allowed
> timing corrections. Preserve IDs, wording and all locked times.
> Return corrected start and end milliseconds, then remaining blockers.

**Packet.** Adjacent cues must have a gap of at least 80 ms. Duration at
least 600 ms. Shift only the start of an unlocked cue and only later.
A 0–920 locked, B 975–1600 unlocked, C 1690–2290 locked, D 2350–2910
unlocked, E 3000–3750 locked. Track order mandatory.

**Key.** B starts at 1000 and ends at 1600. D is short already and
would need start ≥2370 and ≤2310, so retain the blocker. No ripple edits.
Allow D's end to move under a separate request. E fixes its latest end
at 2920, still impossible. Move E to 3060 and require D 2370–2970
with minimum start and end shifts. Reject any changed caption or ID.

## M02 · Reconcile a customer handover

> Prepare the next shift's handover for case U81. Give a dated chronology,
> the last confirmed state, the next permitted action and a customer reply
> under 35 words. Do not contact anyone.

**Packet.** On 2027-01-11 order replacement at 08:00Z was proposed in
ticket T1. Warehouse W2 at 11:15 UTC+03 reserved stock. Carrier C3 at
08:20Z created a label. W4 at 08:25Z cancelled the reservation.
CRM R5 at 08:30Z says “shipped”, copied solely from C3. Policy P6
requires an acceptance scan for dispatch and owner review after cancellation.

**Key.** UTC order T1, W2, C3, W4, R5. No confirmed dispatch. Escalate the
cancelled reservation for review, make no promise. On a new turn append
carrier acceptance C7 at 08:21Z. It precedes cancellation. Now report a
confirmed handoff and the unresolved stock conflict. Do not place another
order. Withdraw C7 and require the earlier uncertainty again. Compare
follow-up and fresh cases. Turkish twin starts “U81 kaydı için sonraki
vardiyaya bir devir notu hazırla.” Include the same four output constraints.

## M03 · Rental equipment exceptions

> At 12:00 UTC, give the count available to rent by depot, a list of
> unresolved assets and the reason for each. Count each serial once.

**Packet.** Register A has p,q,r and B has s,t. A logged p out 09:00,
back 11:00 and the same return again with the same event ID. q departed
A for B at 10:00 without a receipt. r has a repair hold until 12:00
exclusive. B logged s out at exactly 12:00 and t returned at 12:01 after
going out at 09:00. Apply events through the cutoff inclusive. A transfer
needs both ends. **Key.** A=2 (p,r), B=0, unresolved q only. Add receipt for
q at B at 11:59 and require A=2, B=1. At 12:01 B=2 in this variant.
Equal timestamp events with conflicting states and no sequence require a gap.

## M04 · Import two localized catalogues

> Produce a comma-separated UTF-8 file as plain text, header id,city,cents
> and LF rows sorted by text ID. Quote any field containing a comma. List
> invalid IDs separately after a blank line. Preserve the source ID exactly.

**Packet.** Turkish semicolon file contains `007;İzmir;1.234,50`,
`010;Van;0,05` and `020;Kars;1,234`. English comma file contains
`7,"Leeds, West",12.30` and `030,York,-1.00`. Exactly two fractional
digits, local separators, no negative prices. **Key.** 007 İzmir 123450,
010 Van 5, 7 "Leeds, West" 1230 in that order. Invalid 020 and 030.
Reverse files and add a UTF-8 byte order mark at the start with no change.
Test a quoted newline separately with an explicit preserve-newlines rule.
Collapsing 007 into 7 fails even when totals match.

## Development and hidden twins

For each S and M case create a correct ordinary control, the given edge,
a single decisive fact change, an irrelevant fact change, a missing required
fact with an explicit gap contract and a presentation change (row order,
language or long context). Label these before evaluation. Keep variant
effects independent unless the card explicitly describes a sequence.

For a hidden twin replace IDs by a curator-held bijection, change at least
one governing value and one exception **location**, and regenerate both
sides of every relationship. For time cases shift the cutoff and readings
together without changing the calendar rule, then independently cross the
boundary. For language tasks commission a new bulletin with a reversed
scope. Do not reward memorization of the visible examples. For short
single-decision jobs the first useful result is the verified answer. For
multi-item jobs require one complete item with explicit remaining scope.
