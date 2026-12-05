# ADR-0165: Linux verification uses checked toolchain runtimes

- **Status**: Accepted — 2026-12-02
- **Date**: 2026-12-02
- **Build tier**: D64 rigor with a separate security sitting
- **Amends**: [ADR-0161](0161-linux-confinement-requires-a-verified-filesystem-view.md)'s runtime file admission
- **Related**: [ADR-0156](0156-commands-run-confined-by-the-operating-system-where-it-can.md), [ADR-0162](0162-linux-auto-confinement-requires-copy-on-write.md), [ADR-0164](0164-linux-publication-requires-a-verified-merged-view.md), [Unit 8](../roadmap/phases/mvp-5/unit-8-os-confinement.md), [Linux shell pilot](../roadmap/phases/mvp-5/implementation-log.md#u8-stock-macos-profile-and-linux-shell-pilot)

## Context

Linux confinement supplies the running Node executable and the checked system
Git executable with their runtime files. A package-manager test also needs
its launcher, the package's code and the shell used by its script. On Debian
ARM64, npm reached Node and failed at `spawn sh`. A prototype supplied the
checked system shell and both verified launcher paths used on that guest.
The shell fixture and the npm script then matched the ordinary path. The
prototype used Node as the npm entry point. The standard `npm test` command
still needs an admitted package-manager launcher. The pnpm bundle exceeds the
workspace's 8 MiB individual-file limit, so copying it into the project is
also unsuitable as a production runtime strategy.

The existing approved design separates the private workspace from verified
runtime inputs and checks output before publication. The current runtime
mount implementation has a finite descriptor budget. A package with many
runtime files needs its own bounded preparation and proof. Unit 8 requires
compatibility for the installed verification workloads and keeps the normal
approval flow for toolchains that cannot be verified.

## Decision

**Prepare a checked read-only runtime for each supported Linux verification
toolchain.** Admit a runtime only through a reviewed rule for the selected
installed entry point. The rule identifies the helper executables, libraries,
script files and necessary aliases. Verify the source authority, exact
identities and regular-file contents needed by the rule. Use the existing
process-host seam. The launch keeps the operator's command, working directory
and arguments. A release under D100 uses the existing prepared command.

- Start with the measured system shell layout alongside the existing Node and
  Git runtimes. Admit only the shell and aliases that resolve to the verified
  executable in the supported layout. The read-only publication observer keeps
  a separate, minimal runtime for its fixed program.
- Continue using held file descriptors for small runtime sets. Prototype a
  private read-only tree for a larger installed package. Verify its members
  individually against the admitted runtime inventory. Hold the validated tree
  identity through launch and verify the effective read-only binding for the
  supported wrapper and filesystem. Keep preparation outside paths writable
  by the command. Exclude configuration, credentials, service endpoints,
  special files and paths outside the admitted inventory.
- Reuse a prepared runtime only with a valid installed-version receipt and
  recheck it before use. Bound files, bytes, preparation time and retained
  handles. Measure cold preparation, repeated launches, and rejection costs
  on the supported profiles. Apply the workspace's existing admission and
  publication bounds to project files and effects.
- Admit each standard verification command after measuring its exact launcher,
  normalized output, created files and cleanup. Use the existing approval path
  for missing or unverified runtimes. Keep automatic activation gated by the
  full applicable evidence from Unit 8 and ADR-0156.

Mounting broad host directories would expose files that the verification
command does not need. Widening the workspace copy limits would put installed
runtime assets under the workspace's publication rules and add copy work to
launches. Mapping a single shell can prove subprocess startup, while the
standard package-manager command also needs its installed launcher and code.
Use the measured shell proof as the first case of the runtime preparation.

## Consequences

### Positive

- The launcher can admit common verification tools while maintaining a small,
  reviewable filesystem view and the user's existing approval behavior.
- Failed verification is attributed to the toolchain and keeps the established
  approval path available for the affected call.

### Negative

- Installed toolchain layouts differ by distribution and package manager.
  Each layout needs a reproducible rule and accepted platform evidence.
- Larger runtimes require additional preparation and verification. Their
  measured cost determines whether a profile qualifies for automatic use.
