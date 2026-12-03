# ADR-0160: Pending native file publication makes remembered commands ask

- **Status**: Accepted — 2026-12-01, after the maintainer requested the reviewed design be accepted and implemented. Unit 6 acceptance still requires runtime evidence.
- **Date**: 2026-12-01
- **Decides**: Durable publication records for structural chat tools and the `/undo` flow, with admission, recovery and approval behavior.
- **Amends**: [ADR-0138](0138-a-file-write-is-remembered-for-the-project-and-outdates-older-grants.md) §§1, 4 and 5 and [ADR-0155](0155-file-changes-are-snapshotted-and-can-be-undone.md) §§3 and 9.
- **Related**: [ADR-0118](0118-a-command-outside-the-allowlist-asks-instead-of-failing.md), [ADR-0135](0135-concurrent-processes-on-one-operator-home-wait-for-the-allocation-claim.md), [ADR-0154](0154-the-policy-of-asking-in-auto-classes-families-and-a-decision-record.md), [ADR-0156](0156-commands-run-confined-by-the-operating-system-where-it-can.md), [command permissions](../reference/cli/command-permissions.md), [Unit 6](../roadmap/phases/mvp-5/unit-6-undo.md#8-acceptance-criteria).
- **Tier**: D64 rigor and a separate security sitting.

## Context

The [Unit 6 security sitting](../roadmap/phases/mvp-5/implementation-log.md#u6-separate-security-sitting) moved the native result's write mark ahead of later settlement and preserved the no-effect rule. The [focused D64 recheck](../roadmap/phases/mvp-5/implementation-log.md#u6-verification-checkpoint) at `07262bd6` found the surviving window between native publication and receipt of its result. The CLI may stop there and lose its chance to write the mark. A subsequent chat can then see a remembered command as fresh, even when the files it uses changed. Ordinary `write_file` and `edit_file` already record their approval-time mark before dispatch.

## Decision

A structural tool call with approval, including an uncovered Once call, or one confirmed `/undo` apply holds one durable publication record across its possible native effects. The host acquires it at the first effect boundary after the checks that can prove a no-op. Preview, prepared refusal before that boundary, saved-result replay and an all-kept revert bypass acquisition. A multi-directory or multi-entry operation holds the same record until its last effect is resolved.

### State and custody

- The operator's `~/.relavium/command-write-marks.json` accepts legacy strict v1 and strict v2. V2 adds a nonempty `pending` array. The writer emits v1 when the array is empty. A record carries a UUID, owner PID, UTC creation time and either a canonical project root HMAC digest and record HMAC, or an unkeyed discriminator. The record HMAC uses a distinct tag and binds every field. A missing or unavailable installation key creates a global record even when the grants file is absent. No record carries paths, command text, file content, or an Undo journal identifier.
- There are at most 256 pending records and 256 ordinary root marks. V1 retains its 64 KiB read bound and v2 has a 128 KiB combined bound. IDs are unique. Reject an addition over either bound and leave all pending records in place. A check for an affected remembered grant can convert dead records and reclaim their slots. A caller can retry after their resolution.
- Current writers coordinate pending insertion, conversion, ordinary mark writes, Remember's final check and append, and whole-store revocation using a short checked `.command-write-claim` under the operator state directory. It uses the existing local SQLite exclusion primitive and stores zero data bytes. Verify an owner-controlled directory and private single-link regular files. Publish the complete replacement through an exclusive sibling and atomic rename. For a transition involving pending records flush the sibling and the containing directory where supported before completion. The claim is released before native effects, approval prompts and command execution.
- A v1 reader encounters an unreadable file while v2 is visible and asks. An already-running old writer that read v1 before the transition, or an old `revoke --all`, can still replace or remove that state. Upgrade concurrent writers together for the guarantee. A launch already admitted by a process before the pending snapshot becomes visible can continue. The rule covers the fresh permission check for each new grant use. It provides process-stop recovery on checked local state. The prior same-user and power-loss limits apply.

### Effects and approval

| Observation | Disposition |
|---|---|
| Record acquisition or its durability fails | Refuse before the native effect. A record whose publication outcome is uncertain stays available for conservative recovery. |
| The entire operation proves no effect | Retire the record without ageing grants. |
| Any substep changed the workspace or returned an uncertain outcome | Advance the session epoch once when first observed. Publish the normal mark and retire the record in a single durable replacement. Pending state protects across intermediate Undo journal records. |
| Mark or retirement fails | Preserve the previous pending snapshot or its atomically published successor containing the mark. Use one fixed notice. A live process can retry only with the same effect evidence. |
| Fresh read finds a relevant owner proved dead by `ESRCH` | Convert that record to a mark dated on recovery, regardless of how far the operation got. Undo evidence stays authoritative for file recovery, and is neither read nor needed for permission recovery. |
| Owner alive, uninspectable, or PID reused | Retain the record. A reused PID is treated as live. |
| Pending schema, identity or authentication cannot be verified | Every remembered grant asks and Remember is unavailable. Malformed pending records are never dropped as foreign marks. |

Use a fresh snapshot for standing and for Remember. Pending is an admission fact independent of timestamps. In `auto`, an affected remembered command shows `auto_remembered_pending` with “remembered, but a file change may be pending”. A confirmed write keeps its existing stale reason. An affected Remember offer is withheld and the write path rechecks under the same claim. A Remember answer to a card already open can still authorize the current call once if it cannot be saved. Existing Session and verify-kind scopes, current explicit approvals, command-originated writes, and the nested-root boundary of ADR-0138 §6 retain their rules. These records are used in standalone and Home chat. Workflows, one-shot paths and Unit 8 confinement have their own contracts.

`revoke --all` withdraws grants before clearing the combined state and then forgets the key. It refuses while a readable record has a live or uninspectable owner so the operation cannot publish with its record removed. The local operator can recover unreadable state by revoking all grants. This action disables old permissions, including any unreadable pending state it removes.

```mermaid
sequenceDiagram
  participant Host as Chat host
  participant State as Operator permission state
  participant Disk as Native filesystem
  Host->>State: Publish and flush pending record
  Host->>Disk: Apply checked file effect
  alt Whole operation proved to have no effect
    Host->>State: Retire pending record
  else Applied or uncertain effect
    Host->>State: Publish write mark and retire record
  else Process stops before retirement
    Note over State: The next grant check sees pending or converts a dead owner
  end
```

**Alternatives.** Recording a permanent mark before every native call has fewer states, but ages grants after a clean before-effect refusal. A sidecar or file per operation preserves independent writes, but a legacy permission reader ignores it and mark plus retirement need two publications. The Undo journal covers neither every uncovered call nor a bounded project-wide grant lookup. Holding the claim through the native operation or the command would serialize work and could block other chats while a process runs.

## Consequences

### Positive

- A newer permission check sees a durable pending record or its settled mark after an interrupted native call.
- Clean no-ops and before-effect refusals keep grant freshness. A recovered dead operation asks conservatively.
- The permission state carries only bounded opaque data and reuses the existing local coordinator.

### Negative

- The successful path adds two checked local publications. A dead process before the effect can still age grants.
- Locked or missing keys temporarily fence all roots. Malformed state or a full store can refuse operations or require an explicit answer.
- Legacy concurrent writers and already admitted launches have the limits described above.

## Acceptance and landing

Exercise process stops before acquisition, after acquisition, after native publication, and around mark and retirement. Cover same-process fresh chat, a second process, same-root and other-root concurrency, mixed-version reads, key changes, marked and unmarked recovery, failed state write, refusal at capacity, reset and Remember's final check. Exercise covered and uncovered structural calls, multi-step partial effects, saved-result replay, an all-kept revert and directory-only effects. Show one fixed, honest reason on the card. The causal control must reject removal of pre-publication admission and retirement without a durable outcome. Run the updated D64 review and acceptance in [Unit 6](../roadmap/phases/mvp-5/unit-6-undo.md#8-acceptance-criteria).

Measure warm admission, retirement and remembered lookup independently at 0, 1 and 256 records. Report p95 with the macOS reference host, an ordinary filesystem and a keychain fixture, plus end-to-end structural calls and Undo on 1 KiB, 64 KiB and 1 MiB. The guard path targets at most 15 ms combined p95 in the ordinary warmed case. A measured miss is an acceptance decision. The existing 5 ms snapshot-capture budget still applies to capture. Record the platform evidence and [Windows runtime owed](../runbooks/windows-interrupt-evidence.md#undo-mvp-5-unit-6) in the [Unit 6 log](../roadmap/phases/mvp-5/implementation-log.md#u6-verification-checkpoint).

**Implementation review, 2026-12-01.** Admission reads the current installation key inside the claim. The checked macOS adapter verifies descriptors for the operator home, state directory and coordinator before use. It admits owner-controlled legacy directory modes and deny-only ACLs. It refuses an ACL granting additional access before publishing a pending record. The same directory check guards the durability barrier. A known grant with unverifiable file-change status uses `auto_remembered_unavailable`. Affected pending or unavailable standing outranks a paused verify grant on the card. Each approval decision samples standing once. Undo opens the pending record at its first actual publication boundary after host preflight and before the reverse intent.

**Security review, 2026-12-01.** A changed operation rechecks key continuity when it retires its pending record. If continuity is unavailable, retirement publishes the existing global write mark. macOS checks a new permission snapshot with the same ACL policy as the state directory, including inherited deny-only entries. The [native delivery amendment](0125-file-writes-preserve-security-metadata-through-a-native-host-adapter.md) limits reuse of the fixed adapter to the admission and recovery boundaries. The Undo journal records the main file result independently of any directory that must be kept.

> **Clarified 2026-12-01.** Unit 6 passed local acceptance. The [command-permissions reference](../reference/cli/command-permissions.md#the-write-marks) owns the snapshot format and independent size limits. The SQLite permission claim is separate from ADR-0135’s native allocation claim. A v1 reader encountering a v2 snapshot asks. The HMAC binds project records. Unkeyed global records can only require more approvals. The same-user and PID reuse limits apply, including a long-lived pending record if the PID is recycled. The measured 15 ms target is a combined warmed admission and retirement target, with phase timings reported independently when available.

> **Recovery clarification, 2026-12-01.** When admission meets the pending-record cap, it may recover one authenticated record from any project whose owner is proved dead. Replace that record with its normal recovery mark and append the new pending record in one durable publication. Live, uninspectable and unauthenticated records retain their existing refusal semantics.

> **Amended 2026-12-03 by [ADR-0174](0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md) (D103, OD-U9-38).** The publication suspension of remembered commands retires with the remembered grant, together with the failure `permission_state_unavailable` that a grants store which cannot begin a publication could raise. This takes effect when unit 9 ships.

### MVP-5 Unit 9 implementation update

**2026-12-04.** The command card uses session approvals and Allow once. The Remember grant, project write marks, and their automatic suspension are retired. Legacy permission commands remain for cleanup. [ADR-0174](0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md)
