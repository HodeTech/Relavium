# ADR-0179: Managed macOS cleanup targets a retained disk object

- **Status**: Accepted
- **Date**: 2026-12-04
- **Amends**: [ADR-0178](0178-managed-macos-admission-retains-native-descriptors.md)'s native operation boundary for managed image teardown
- **Related**: ADR-0156, ADR-0174, ADR-0175, ADR-0176, ADR-0177, ADR-0178

## Context

The accepted managed APFS route requires the host to attach an enrolled image,
verify that the mounted volume belongs to its backing file and keep the volume
owned until command teardown. The native adapter can observe mount and file
identities. Currently the host invokes the macOS utility to detach using a BSD
device name. The independent review found that the name can be assigned to a
different disk after observation and before cleanup. It also found that a
failed cleanup could exit the record's lease and lose the evidence for retry.

On local Darwin 27.0.0 (26A434), both Apple attachment utilities rejected an
inherited file descriptor as input. In a disposable experiment the registry
identified the system disk image helper. The native observer confirmed that
the helper held a vnode with the same identity as the enrolled backing file.
This is positive attachment evidence on one local profile. The detach API and
interrupted-owner behavior have yet to be verified.

## Decision

Allow the existing macOS adapter to evaluate **ordinary, non-forced managed
image teardown by a retained operating-system object**. The CLI continues to
own when to act. The native capability must prove that the request targets the
original live disk instance using the operator's normal privileges, without
elevation or authorization UI. A BSD name, volume name, path or filesystem UUID
alone has insufficient authority.

Start with the documented descriptor operations available on the candidate
OS profile. A complete procedure must unmount the owned filesystem and release
the original image device. One successful unmount is insufficient. Apple's
published Disk Arbitration client lowers `DADiskCreateFromIOMedia` through the
BSD name, and its request sends that disk identifier to the daemon. A retained
I/O Kit object and an ordinary successful Disk Arbitration eject therefore
provide insufficient evidence on their own. Require OS-backed proof that each
mutation continues to target the original object through completion.

1. On successful attach, bind the retained backing descriptor, observed helper
   instance and its backing vnode, APFS mount descriptor, and the kernel's live
   media identity. Resolve and verify the whole image associated with the
   mounted volume. Accept an opaque native teardown handle only after those
   checks agree. Capability mismatch or unverified identity refuses admission.
2. Keep the project lease, attach state and command ownership for the whole
   active lifetime. Before teardown, stop admitting users and join every admitted
   process and publication. Prove the retained media identity again, including
   whenever a mount descriptor must be released to let unmount proceed. Allow
   a bounded retry only after the previous operation has settled and the same
   media object is still verified. Completion must confirm that the original
   attachment has gone and the expected mount directory is restored.
3. Persist a bounded recovery receipt under the project lease before each
   mutating OS call and update it with verified progress. A blocked or uncertain
   operation preserves the backing data and receipt. A timeout or cancellation
   leaves an uncertain effect until the OS operation settles or a new observation
   reconciles it. On reopen after interruption, use the receipt and fresh OS
   observations to distinguish a completed detach from a recoverable prior
   attachment. Refuse cleanup when the outcome, object identity or absence of
   active users is ambiguous. Preserve that refusal across process exit and
   prevent a second attach or command launch. The CLI distinguishes busy,
   uncertain and unavailable states and preserves any already-confirmed command
   result separately.
4. Keep this capability exclusive to the managed image protocol. The existing
   generic writer and other operating systems receive no additional authority.
   The host may continue using the system utility for attachment, with the
   backing-vnode proof required after it runs. Other managed mutating disk
   operations are outside this adapter change.

If the platform APIs cannot guarantee target identity through the asynchronous
request, the profile remains unavailable. The managed project checkout,
verified private dispatch, checked publication and exact-profile evidence
requirements of ADR-0175 through ADR-0178 continue to apply.

## Verification

Use a disposable enrollment on the target profile. Confirm an attach receipt,
an ordinary busy refusal, teardown of the owned media after its user exits,
process interruption before and after attach, interruption during teardown,
and preservation of an unidentified attachment. Observe recovery from a second
process and a distinct media identity. Publish no teardown capability without
an independent native and artifact review, the Unit 8 D64 review cycle, and
the required exact-profile runs. No test operates on an existing operator disk.

## Consequences

- Managed teardown can qualify only after attachment and cleanup target the
  same verified operating-system object. The existing platform gates remain.
- The additional capability and durable recovery receipt need independent
  review and exact-profile evidence. A profile whose system APIs cannot
  provide that identity remains unavailable.

## References

- [Apple Disk Arbitration disk object API](https://developer.apple.com/documentation/diskarbitration/dadisk-h)
- [Apple Disk Arbitration disk and volume guide](https://developer.apple.com/library/archive/documentation/DriversKernelHardware/Conceptual/DiskArbitrationProgGuide/ManipulatingDisks/ManipulatingDisks.html)
- [Apple Disk Arbitration disk object implementation](https://github.com/apple-oss-distributions/DiskArbitration/blob/main/DiskArbitration/DADisk.c#L253-L373)
- [Apple Disk Arbitration client request](https://github.com/apple-oss-distributions/DiskArbitration/blob/main/DiskArbitration/DiskArbitration.c#L206-L249)

> **Amended 2026-12-04.** [ADR-0180](0180-managed-macos-checkouts-have-a-separate-mount-root.md) verifies a separate checkout mount route under the project claim.
