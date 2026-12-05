# ADR-0178: Managed macOS admission retains native descriptors

- **Status**: Accepted
- **Date**: 2026-12-03
- **Amends**: [ADR-0125](0125-file-writes-preserve-security-metadata-through-a-native-host-adapter.md), [ADR-0156 §3](0156-commands-run-confined-by-the-operating-system-where-it-can.md#3-the-mechanisms-no-native-code-no-new-npm-dependency), and [Unit 8 A15](../roadmap/phases/mvp-5/unit-8-os-confinement.md#8-acceptance-criteria) for the macOS managed-volume adapter scope
- **Related**: [ADR-0175](0175-automatic-confinement-is-qualified-by-macos-profile.md), [ADR-0176](0176-macos-confinement-requires-a-verified-workspace-view.md), [ADR-0177](0177-macos-confinement-can-qualify-an-isolated-project-volume.md), [ADR-0167](0167-macos-confinement-verifies-developer-tool-targets.md), [native filesystem metadata contract](../reference/cli/native-filesystem-metadata.md)

> Amended 2026-12-04 by [ADR-0179](0179-managed-macos-cleanup-targets-a-retained-disk-object.md) for identity-bound, non-forced teardown of an enrolled macOS disk image.

> Amended 2026-12-04 by [ADR-0181](0181-managed-macos-provisioning-retains-the-checkout-destination.md) for descriptor-bound first enrollment and checked checkout publication.

## Context

ADR-0177 approves the managed APFS project route and orders a disposable
proof before product integration. The [managed-volume evidence](../roadmap/phases/mvp-5/implementation-log.md#macos-managed-project-sequential-verification)
exercises the CLI process host and native prepared writer using a separate
fixture implementation. The fixture uses descriptor-relative OS calls to
bind entries within the project volume. Node exposes a path-based filesystem
interface for opening children. A canonical pathname observation can change
before a later open and cannot by itself implement the descriptor-relative
admission required by ADR-0176 and ADR-0177.

The CLI already ships a native filesystem metadata adapter under ADR-0125.
The macOS route requires a reviewed expansion of that component's directory
and filesystem verification scope.

## Decision

**Extend the existing macOS filesystem metadata adapter with bounded,
descriptor-owned project admission for a Relavium-managed APFS volume.**
The CLI host owns enrollment, approval policy, scope selection, recovery
and status. The adapter wraps OS primitives and returns opaque handles and
closed observations for the host. It uses the existing dependency and
distribution boundary. As with the [Linux inspection amendment](0163-linux-confinement-inspects-overlay-metadata-through-the-native-adapter.md),
the native exception covers only the identified platform operations and
their tests within the existing addon.

- **Native operations.** Limit the expansion to opening, retaining and
  releasing Darwin admission descriptors, observing mount and route
  identity, and verifying the admitted source and view entries. The host
  retains attachment, provisioning and mutation. Expose the capability
  lazily to the CLI host. Older or mismatched artifacts refuse the managed
  route while existing callers use their current interfaces. Return
  closed reasons to the user and keep raw descriptors and protected
  metadata within the host.
- **Volume and protected routes.** Bind the host-owned image identity to the
  OS attachment and held mount descriptor. Open admitted descendants
  relative to held directories and verify filesystem identity, type,
  ownership and security metadata. Check every designated protected route
  through the canonical operator and OS roots, including the selected
  operator configuration path. Present protected entries
  and the last verified parents of missing entries must establish a
  separate filesystem relationship to the project. An ambiguous route,
  unknown mount, non-admitted alias, or inaccessible metadata refuses
  admission. Use protected entries for metadata verification only. Treat
  the last verified parent as absence evidence only when the missing
  component is confirmed.
- **Source and invocation.** Tie a bounded admitted source receipt and the
  private view to the enrolled project's lease. Check the content and
  security metadata during preparation. Reuse a baseline only with fresh
  source and view evidence. The process host retains the relevant
  ownership through launch, child teardown and publication. Bind the
  namespace used by the child and its exact runtime to the admitted
  observations. Merely retaining descriptors does not establish the
  identity of a subsequent pathname launch. Preserve
  separate verification of any runtime inputs, including dependency
  entries that resolve outside the managed volume. An unverified tool or
  dependency follows the existing command disposition.
- **Effects.** Use the prepared file writer and existing command-effect
  journal. Verify the admitted source version and completed private result
  before accepting the whole publication plan. Bind each checked
  preparation to the admitted parent and target identity. Keep the
  protected paths, read-only result contract and result ownership rules
  from ADR-0176. The host returns a conflict
  or uncertainty receipt if an admitted effect cannot be confirmed after
  launch. Record verified partial effects and uncertainty durably. Apply
  ADR-0174's fallback only with proof of no start.
- **Lifecycle and limits.** Bind enrollment to an explicit operator action
  and a known Git source and revision under ADR-0177. Keep allocation,
  entry and byte counts, depth, open descriptors and preparation time
  bounded. Record these limits and the stale-state cleanup bounds from
  prototype evidence before production integration, as required by ADR-0176.
  Persist the ownership record and hold an exclusive cross-process lease
  for verified reopen after interruption.
  Active invocation users retain custody until teardown. Cleanup acts on
  an identified owned attachment after its users have released it.
- **Qualification.** Check the prototype against E6, G2, G3 and the
  sequential verify-loop budget before production integration. Qualify
  each shipped profile on three complete applicable E1–E13 and G1–G6
  runs on one integrated commit, exact OS profile and candidate adapter
  artifact. Require independent native and artifact review, D64's two
  independent review rounds and separate security sitting, and the
  maintainer's ruling on a conditional G3 result. The production
  qualification record starts empty for this route. The runtime self-test
  and closed unavailable states continue to govern admission.

A separate privileged helper would add installation and authorization work
to the local CLI. A new subprocess bridge would carry additional attachment
and cancellation lifetimes across the host boundary. The existing addon
already owns the native file metadata and checked publication machinery.
Keeping the new OS observations there leaves policy and product behavior
in the TypeScript host.

## Consequences

### Positive

- The project filesystem and admitted paths remain bound to their OS
  identities across each supported invocation.
- The host can use the existing checked writer and approval outcomes on
  the managed route.

### Negative

- The macOS native adapter gains entry points and release evidence to
  maintain. D64 review and the source-bound native build checks cover the
  added operations.
- Enrollment and first preparation allocate local storage and take time.
  Reuse a verified baseline where the required evidence stays valid, and
  report a closed reason when a workspace is ineligible.

> **Amended 2026-12-04.** [ADR-0180](0180-managed-macos-checkouts-have-a-separate-mount-root.md) verifies a separate checkout mount route under the project claim.

> **Amended 2026-12-04.** [ADR-0182](0182-managed-macos-commands-bind-launch-and-publication-receipts.md) extends the private adapter to managed command launch and output evidence.
