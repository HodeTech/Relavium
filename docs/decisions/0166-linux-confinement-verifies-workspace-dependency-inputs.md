# ADR-0166: Linux confinement verifies workspace dependency inputs

- **Status**: Proposed
- **Date**: 2026-12-02
- **Build tier**: D64 rigor with a separate security sitting
- **Amends**: [ADR-0161](0161-linux-confinement-requires-a-verified-filesystem-view.md) workspace input admission and [ADR-0164](0164-linux-publication-requires-a-verified-merged-view.md) merged-view verification
- **Related**: [ADR-0156](0156-commands-run-confined-by-the-operating-system-where-it-can.md), [ADR-0161](0161-linux-confinement-requires-a-verified-filesystem-view.md), [ADR-0162](0162-linux-auto-confinement-requires-copy-on-write.md), [ADR-0164](0164-linux-publication-requires-a-verified-merged-view.md), [ADR-0165](0165-linux-verification-uses-checked-toolchain-runtimes.md), [Unit 8](../roadmap/phases/mvp-5/unit-8-os-confinement.md)

## Context

The checked Linux runtime can start an installed package manager. A Debian
ARM64 pilot matched direct `pnpm test` for a small project without installed
dependencies. In a second fixture, a default offline pnpm installation made a
relative link in `node_modules` and a package file with two hard links. The
ordinary command read the dependency successfully. The existing Linux
workspace capture refused the same command before launch. The
[evidence](../roadmap/phases/mvp-5/implementation-log.md#u8-default-pnpm-dependency-layout)
records the two distinct requirements. ADR-0165 covers installed toolchain
files. Normal dependency directories also need a verified workspace view.

Unit 8 requires representative verification projects. Requiring every
operator to reinstall dependencies in a flat copied layout would change how
they prepare ordinary projects and would leave common installations asking
for approval. The workspace projection must continue to protect credentials,
instruction files, and host objects while keeping command publication checked.

## Decision

**Prepare bounded workspace dependency inputs in the private Linux view.**
Start with `node_modules` at the workspace root and in separately admitted
project directories. Admit a relative dependency alias only when its path and
every resolved component can be accounted for in the same verified workspace
snapshot. Preserve the link's spelling in the private view and prove that it
resolves to the policy-classified input there. Missing targets, cycles,
excluded paths, mount crossings and aliases outside the workspace keep the
existing approval path. A local workspace package needs the same proof and
keeps the ordinary policy on its captured source path.

A file with multiple hard links needs independent source authority before its
contents are admitted. Accept a source whose names are all accounted for and
readable within the admitted snapshot, or use independently verified package
contents from a separately admitted source. A dependency pathname, link
count or project manifest alone cannot establish that authority. Capture only
proved inputs as independent regular files. Source versions remain checked
through capture and revalidation. The private copy gives the command no
route into an external package store. Credentials, local services and
protected objects keep the existing read and write rules.

Verify read-only dependency mounts in the effective command and observer
views. A verified alias to a first-party workspace package retains the same
writable targets as a direct path to that package. The observer reports
eligible ordinary effects at their captured workspace paths. Publication
checks those paths and identities directly. The verification fixtures
measure ordinary cache behavior with the existing isolated scratch.

The independent observer accounts for the verbatim aliases and their resolved
identities in the merged view. Revalidate dependency source receipts before
publishing eligible regular files under ADR-0164. Publication uses direct
captured workspace paths outside the installed dependency roots. A changed
or unverifiable input stops publication under the existing rules. A layout
refused before launch uses the existing approval flow. Once execution has
started, outcome verification and the existing journal govern recovery.

First prototype with the approved process and filesystem seams. Cover the
installed package-manager fixtures in Unit 8, including executable aliases,
ordinary cache behavior, cleanup and checked output. Use both default projects
and a local workspace-package fixture. Measure cold capture, warm validation
and refusal costs against the existing input limits and acceptance budgets.
Any required expansion of native authority needs a separate decision.
Complete the applicable Unit 8 gates before qualifying a platform.

Using the host package store directly would add paths and shared identities to
the namespace. Flattening dependencies would change how packages find their
peers and how tools identify files. A narrowly verified dependency view keeps
the relative layout and the existing publication boundary.

## Consequences

### Positive

- A common installed pnpm project can retain its dependency resolution and
  use the normal verification commands with checked inputs.
- The private view keeps package store custody and workspace publication
  independent.

### Negative

- Dependency traversal and verification add work. The prototype must measure
  the cold and warm costs against the existing budgets.
- A project depending on a layout or cache write that the candidate cannot
  verify keeps the existing approval flow. The supported profiles and their
  limitations belong in the platform evidence.
