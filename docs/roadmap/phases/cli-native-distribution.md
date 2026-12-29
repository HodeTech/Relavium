# Native CLI distribution and updates

> Status: Paused after private rehearsal · 2026-12-28 · No public rollout authorized
>
> [Resume here](cli-native-distribution/README.md) for PR #117, blocked checks and the next steps.
> The [implementation record](cli-native-distribution/implementation-log.md) identifies
> the reviewed changes, verified installations and outstanding evidence.
> The exit criteria below apply to the full target set unless otherwise stated.

**Goal** — A user installs once without system Node.js, npm, a compiler or administrator
rights, types `relavium` and lands on Home. Updates preserve work and never require
running a new shell script for each release. Cloudflare R2 is the primary distribution
store. GitHub hosts the source, release workflow and notes.

**Review path** — [Decisions](#decisions-for-review) · [1. Packages](#1-packages-and-launcher) ·
[2. Delivery](#2-release-and-update-infrastructure) · [3. Experience](#3-experience-and-migration) ·
[Acceptance](#release-rehearsal-and-uat) · [Go or stop](#rollout-and-stop-conditions)

```mermaid
flowchart LR
    Code["Protected release tag"] --> Build["Build, sign and test each final package"]
    Build --> Gate["Review exact release set"]
    Gate --> Objects["R2 downloads"]
    Objects --> Verify["Verify public bytes"]
    Verify --> Trust["R2 signed metadata, timestamp last"]
    Web["Website or offline kit"] --> Setup["Verify installer"]
    Setup --> Client["Local installer and updater"]
    Trust --> Client
    Objects --> Client
    Client --> Stage["Check in separate directory"]
    Stage --> Ready["Switch when safe"]
    Ready --> Home["relavium opens Home"]
    Build --> Package["Existing npm tests"]
    Package --> Gate
```

## Decisions for review

| Choice | Recommendation | Cost or constraint |
| --- | --- | --- |
| What ships | A small native launcher and versioned directory with a verified Node LTS runtime, CLI and matching native modules. | More disk space and responsibility for runtime patches. Preserves ESM chunks, real migration files, native loaders and Node subprocesses. |
| Where users get releases | R2 Standard with dedicated public download and metadata domains. Keep GitHub Releases as a changelog and links. | We operate domain, cache, signing, retention and recovery. Avoid competing sources of the latest version. |
| How releases earn trust | OS signing, provenance and The Update Framework (TUF). Test the actual signed archives and promote those exact bytes. | Requires key custody, metadata renewal even between releases and an independent restore exercise. |
| Who updates | Retain Manual as default, Notify and Automatic patches by explicit choice. Website installations manage themselves. | People running the published 0.2.0 need a one-time manual action. An existing npm grant does not silently expand to a new origin. |
| First launch | Qualify macOS arm64, Windows x64 and Linux x64 glibc first. Prepare all eight targets from the start. | Publish only proven targets. Never silently drop an existing supported install path. |

**Decisions and release prerequisites**

1. Keep the pilot targets within the approved [native code exception](#approval-and-boundaries).
   The installer must run before the packaged Node runtime is available.
   A small Rust helper can reuse the existing build toolchain and a maintained
   TUF client. A shell-only entry point would need separate verification and
   recovery logic for Unix and Windows. Keep product policy in TypeScript.
2. Confirm who can maintain the [signing roles](#key-custody-and-renewal).
   If independent custody or an eligible platform identity is unavailable,
   revisit that part of the design before scheduling public delivery.
3. Confirm that the website can switch per target while npm continues to serve
   existing users. Choose the release number only after compatibility review.

### Baseline and scope

This is a follow-up to [MVP-10](mvp-10.md#release-evidence) in build phase 2.6.
Carry forward the tested archive, populated-history readback, first-use, real
terminal, live service, [Web and network MCP](mvp-7/results.md#what-remains-to-qualify)
and protected admission requirements. A previous release's attestation covers only
that release. Use the [project vocabulary](../../glossary.md) and
[local-first constraint](../../product-constraints.md#local-first-in-phase-1).

- **Published** — [0.2.0](mvp-10.md#verified-publication) opens Home and has no
  updater. The [current installers](../../usermanuals/en/getting-started/installation.md)
  stage an npm package with the user's Node runtime.
- **Development baseline** — `89a99c12a` implements [update choices](../../reference/cli/commands.md#relavium-update)
  against npm. The [service](../../../apps/cli/src/updates/service.ts) shares
  preferences and the [installer](../../../apps/cli/src/updates/installer.ts)
  checks ownership. Preserve the UI and shell contract while separating installation sources.
- **Feasibility only** — A local arm64 Mac trial compressed to 64.1 MB with gzip
  and used about 289 MB on disk. The sample ran there and on an emulated Debian
  x64 container without system Node on PATH. Changing the runtime with unchanged
  CLI and database schema did not qualify a real upgrade. No Windows, production
  signing, credential continuity or cross-schema result is inferred.
- **Outside these three steps** — Rewriting the TypeScript engine, requiring
  a single physical file, changing project tool permissions, modifying IDE settings,
  collecting usage data, adding package managers, differential downloads, removing
  npm or changing the product license. Start with complete packages. Revisit
  smaller updates only after measuring transfer and disk costs.

### Approval and boundaries

See [packaging decision](../../decisions/0275-install-a-private-cli-runtime-per-platform.md)
and [delivery decision](../../decisions/0276-authorize-native-releases-and-updates.md).
The maintainer approved the Rust scope and tough client for implementation and
isolated tests on 2026-12-27. [ADR-0277](../../decisions/0277-use-tough-and-python-tuf-for-native-delivery.md)
records the library choices. The maintainer separately approved the two
public read endpoints, bypass rule, protected GitHub environments and
private qualification work. See [operator status](../../runbooks/native-delivery.md#what-is-connected).
Keep signing custody, release and the website switch under separate approval.

1. **Packaging and bootstrap.** Extend [ADR-0051](../../decisions/0051-cli-distribution-thin-bundle-private-engine.md)
   and [ADR-0111](../../decisions/0111-cli-meta-operations-use-a-lazy-packaged-runtime.md)
   with a platform package around the same CLI. Supersede the single-channel
   decisions in [ADR-0271](../../decisions/0271-stage-the-website-cli-installation.md)
   and [ADR-0273](../../decisions/0273-stage-the-windows-cli-installation.md).
   The [TypeScript rule](../../standards/architectural-principles.md#2-one-language--typescript)
   and both agent guides allow Rust for the launcher and the installation
   and update helper. [ADR-0125](../../decisions/0125-file-writes-preserve-security-metadata-through-a-native-host-adapter.md)
   separately authorizes the filesystem adapter.
2. **Release and update trust.** Supersede the npm-only part of
   [ADR-0274](../../decisions/0274-check-and-stage-cli-updates-by-user-choice.md)
   and explicitly authorize the native artifact set alongside the npm path in
   [ADR-0121](../../decisions/0121-pre-1-0-releases-publish-the-smoke-verified-package-test-tarball.md).
   Decide dependencies, signing roles, operator access, network consent, recovery
   and expiry. Preserve the pre-1.0 cutoff and earlier custody transition.
   Record reversals through successor ADRs under the [documentation rules](../../standards/documentation-style.md#7-adrs-english-madr).
3. **Ownership.** CLI maintainers own UI, lifecycle and installer integration.
   Release engineering owns the build, signing workflow, R2 and restore runbook.
   The maintainer appoints a release approver and key custodians before provisioning.
   Independent security reviewers cover each step. Confirm distribution rights
   for every bundled component under the [repository review](open-source-review.md).
   No license change is assumed.

Keep product logic in `apps/cli` and packaging in `tools`. Keep `@relavium/core`
platform-free, SDKs inside `@relavium/llm` adapters, and `@relavium/shared`,
`@relavium/authoring` and `@relavium/mcp` unchanged. Consume `@relavium/db`
migrations as built. Any storage compatibility work needs its own DB review.
Keep [packaging](../../reference/cli/packaging.md),
[commands](../../reference/cli/commands.md) and [database](../../reference/shared-core/database-schema.md)
as contract owners. Put exact new wire and on-disk formats in a linked CLI
reference during implementation. Keep operational procedures in the
[release runbook](../../runbooks/release-a-surface.md).

## 1. Packages and launcher

**Deliverable** — a repeatable, unpublished build for each candidate and a
per-user launcher. This step uses fixtures and local archives only. Start the
signing eligibility and hardware inventory in parallel with packaging.

### Platform matrix

| Target | Qualification work |
| --- | --- |
| macOS arm64 and x64 | Start on Apple Silicon. Test Intel hardware and Rosetta detection independently. Verify minimum OS, quarantine, notarization, keychain access and terminal title. |
| Windows x64 and arm64 | Start on x64. Verify native ARM64 and emulated shells separately. Test PowerShell 5.1 and 7, CMD, Unicode user directories, console handles, locked files and user PATH. |
| Linux glibc x64 and arm64 | Start on x64. Test the oldest supported libc, CPU and C++ runtime on real target hosts. Exercise desktop keyring and a headless session with no secret service. |
| Linux musl x64 and arm64 | Qualify separately. Require a verified runtime and all target modules. If an upstream build is missing, evaluate a reproducible source build in CI before advertising that target. |

A 32-bit shell on a 64-bit Windows host should select the native OS target.
Native Windows x86 has no official Node 24 archive or verified filesystem
adapter here. Node 22 x86 would require a separate runtime and adapter
qualification. Do not offer it. The signed Node distribution currently
also lacks Linux arm64 musl. Keep this target explicit and unavailable.

The [adapter inventory](../../../tools/native-fs/catalog.mjs) is the starting list.
For each target record OS floor, CPU features, libc, runtime, ABI, native libraries,
hardware and test result. Resolve OS, native and process architecture and libc
on the device. Browser detection only suggests a tab. On ambiguity show the
detected platform and supported choices before downloading. Never guess glibc,
substitute an emulated binary silently or compile dependencies on a customer host.

### Produce the package once

1. Use the repository's [toolchain](../../tech-stack.md) and frozen lockfile.
   Start with the validated Node 24 LTS line. Pin the exact reviewed patch, official
   distribution signature and digest per target. Exercise the next LTS in parallel.
   Keep the [npm compatibility checks](../../decisions/0206-node-22-compatibility-is-verified-in-two-tiers.md).
2. Consume the same finalized minified CLI, lazy imports, Drizzle migrations,
   catalog, notices and verified [native adapter inventory](../../reference/cli/native-filesystem-metadata.md)
   as the npm candidate. Keep its required inventory intact. Materialize locked
   production dependencies outside the JS bundle. Build SQLite against the selected
   Node ABI in CI and include the matching keyring module and QuickJS assets.
   No download hooks or rebuilds at install time. Assign an owner to monitor
   runtime and component advisories. A runtime-only fix still gets a fresh CLI
   version, full tests and release notes. Apply the [dependency review window](../../standards/architectural-principles.md#9a-dependency-bump-cooling-window)
   and document any urgent security exception.
3. Produce ordinary files under a single root with no workspace links. Audit
   paths, modes, licenses, private paths, maps, dependency closure and unexpected
   binaries. Create a component inventory, SBOM and build provenance. Package
   Unix as tar.gz and Windows as ZIP. Verify the final signed output again in step 2.

### Launch and maintain

- Use `~/.local/bin/relavium` on Unix and a user-owned `%LOCALAPPDATA%\Relavium\bin`
  on Windows. Resolve one validated version directory at startup. Keep installation
  state separate from `~/.relavium` and projects. Validate ownership and directory
  ancestry before replacing a launcher. Start through absolute paths and exclude
  inherited runtime injection options from the internal runtime.
- Run the packaged runtime under the Relavium name where signature and platform
  checks permit it. Preserve the terminal title, arguments, streams, signals,
  exit codes, working directory, pipes and JSON output. Never add the private Node
  executable to general PATH. Leave the user's project runtime and
  [command isolation](../../decisions/0265-check-node-setup-by-host-capability.md)
  eligibility independent.
- Keep normal startup small and offline. Launch the versioned maintenance helper
  only for installation, checks, repair or updates. It owns verification and file
  operations. The CLI owns policy and presentation. Use a bounded protocol with
  fixed operations and trusted install locations. Reject arbitrary commands,
  URLs, paths and incompatible protocol versions. Never execute an updater supplied
  by a project. Keep the stable launcher compatible with the previous helper.
- Update the launcher itself only as a signed, verified target. Use a side-by-side
  replacement and retain the last working launcher. On Windows finish replacement
  after the old handle closes. If the installed launcher cannot read the candidate,
  require the verified installer before switching the application.

**Step 1 exit**

- [ ] Each pilot package opens Home, runs [the saved example](../../../site/hello.relavium.yaml),
      reopens its history and loads its native modules in a clean account with
      no system Node, npm or compiler. Test a read-only project and a relocated path.
- [ ] Exercise subprocesses, guarded writes, missing modules, wrong ABI and launcher
      replacement. No test uses a developer checkout as a hidden dependency.
- [ ] Compare at least 30 paired runs per pilot on the same hardware. Record
      archive and installed sizes, peak upgrade space and p50/p95 for help, first
      Home content, input readiness and the workflow. Investigate archives over
      80 MB or a Home p95 regression over 10% before promotion.

## 2. Release and update infrastructure

**Deliverable** — rehearse a signed release, recovery and key rotation end to end
in isolation. Prepare an independently reviewed production procedure. The website
switch follows step 3. Signing access, paid resources, DNS changes and publication
each require the appropriate operator approval.

### R2 layout and access

Use separate production buckets with [custom domains](https://developers.cloudflare.com/r2/buckets/public-buckets/).
The hosts below are connected. Recheck zone ownership, certificate issuance and
HTTPS on both before each rollout. Keep `r2.dev` disabled. Downloads need no
account, cookies, query tokens or Worker.

| Location | Contents and policy |
| --- | --- |
| `downloads.relavium.ai` | Immutable installers, native archives, channel descriptors, notices, SBOMs and release proofs. Use TUF consistent-snapshot names for targets. Cache only successful immutable objects for up to one year. Disable content transformation and verify exact length and bytes. |
| `updates.relavium.ai` | TUF metadata. Keep all numbered roots and versioned metadata. Bypass edge caching for metadata, including the mutable timestamp. Forbid stale-on-error and cached 404s on both hosts. |
| Isolated rehearsal | Different buckets, endpoints, test keys and root. No production credentials. Use a separate test build for fault injection. Never allow a project, environment variable or CLI flag to substitute production trust roots. |
| Private recovery copy | Retain the exact public release set, metadata history, provenance, approval evidence references and restore instructions under separate access outside the public account. Exclude signing secrets. Reconstruct a fresh repository from this copy in a drill. |

- Configure [bucket locks](https://developers.cloudflare.com/r2/buckets/bucket-locks/)
  on immutable download prefixes. Use create-only writes for numbered metadata,
  including the root chain. Never apply a prefix lock that also covers the
  mutable `timestamp.json`. Retain all public release bytes initially.
  Review retention, licensing and emergency removal before enabling indefinite locks.
  Keep private evidence, debug files and unapproved candidates out of public buckets.
- Use [conditional writes](https://developers.cloudflare.com/r2/reference/consistency/).
  Create immutable keys only if absent. On conflict or lost response reconcile
  exact length and digest. A 404 alone cannot settle an in-flight write. Advance
  the timestamp only against the previously read object version using a conditional
  write. Use ETags for concurrency, never as release digests. Serialize promotions
  and renewals. Stop on disagreement and re-read authoritative state.
- Keep R2 configuration authority outside the publisher. Issue
  [short-lived credentials](https://developers.cloudflare.com/r2/api/s3/temporary-credentials/)
  through a restricted issuer with bucket and path limits. Separate upload,
  metadata and renewal identities. Keep parent credentials outside builds.
  Verify the actual issuer can enforce the required operations, including
  denial of deletes. Use a restricted write service if the selected API cannot.
  npm OIDC grants no R2 rights. No signing or storage secrets in PRs, logs,
  clients, source distributions or untrusted jobs.
- Budget from actual stored bytes and operation counts. At 64.14 MB per target,
  eight targets and four releases a month, a year adds roughly 24.6 GB before
  proofs, installers and backups. 100,000 complete downloads transfer about
  6.41 TB. [R2 pricing](https://developers.cloudflare.com/r2/pricing/) includes
  separate request classes. Include metadata refreshes, retries and cache misses.
  Alert on abnormal cost, error rate or unavailable objects. Use aggregate
  service health and synthetic checks only. Bound operational log access and
  retention. Never infer unique users from download counts.

### Signing and first trust

1. **Bootstrap.** Deliver a small versioned helper with the trusted TUF root
   embedded. A reviewed website installer pins helper length and SHA-256 per target.
   Download to a private temporary file, verify before execution, and stop on any
   failure. Require the expected platform publisher where available. The short
   shell route still trusts the website and TLS. Also offer signed downloads with
   independent verification instructions and a separately published publisher
   identity or fingerprint. Never trust a checksum retrieved only beside its binary.
   Keep the helper version independent of the application. Generate website
   pins from the final signed helper inventory in a separately reviewed site
   change. Exercise both the old and new helper before retiring either URL.
   Routine CLI releases then need no installer script change.
2. **Platform identity.** Verify upstream Node signatures and redistribution
   terms. Sign owned macOS binaries with Developer ID, validate nested modules,
   JIT, hardened runtime, quarantine and [notarization](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution).
   Test actual Gatekeeper behavior online and offline. Use timestamped Authenticode
   for Windows and validate the expected publisher. Confirm an eligible certificate
   provider early. [Microsoft's list](https://learn.microsoft.com/en-us/azure/artifact-signing/quickstart)
   does not currently include Türkiye for Public Trust. Do not assume access or
   ask users to disable protections. Provide a detached signature for Linux.
3. **Update verification.** Evaluate [tough](https://github.com/awslabs/tough)
   for the native helper and a compatible repository publisher. Pin dependencies
   only after ADR, maintenance, license and interoperability review. Exercise the
   [TUF specification](https://theupdateframework.github.io/specification/latest/)
   against an independent implementation. Use the same verifier on first install,
   subsequent updates and offline import. No custom cryptography or unsigned fallback.
4. **Selection.** Require signed target metadata for both the channel descriptor
   and the selected archive. Bind version, OS, architecture, libc, minimum launcher,
   length, digest and data compatibility to the release evidence. Use only fixed
   HTTPS origins and bounded requests. Reject unexpected redirects. Keep a signed
   recommendation for each supported release line as well as the current stable
   version so that a new minor cannot hide a patch for an older supported line.
   Exact requests must still be eligible, signed and unwithdrawn.

### Key custody and renewal

Use separate [TUF roles](https://theupdateframework.io/docs/metadata/). Proposed
lifetimes below are operating targets to verify in rehearsal. They concern update
metadata. Normal offline use of the installed CLI has no calendar cutoff.

| Role | Proposed custody and maintenance |
| --- | --- |
| Root | Offline, two of three independently recoverable keys. One year validity, ceremony 90 days before expiry. Verify delegation, succession under old and new thresholds and recovery from a lost key. Establish real custody before launch. |
| Targets | Protected release signer isolated from storage. Ninety days validity. Review by day 60. Sign approved release sets, withdrawals and renewals only. |
| Snapshot | Dedicated signer binds the complete approved metadata set. Fourteen days validity. Renew at least weekly and on target changes. |
| Timestamp | Restricted online signer. 48 hours validity, refresh every 12 hours. Alert on a missed renewal and page the release owner below 24 hours. |

A renewal job may only reissue freshness for the latest validated set. It cannot
authorize new binaries. Check expiry externally even in quiet months. Persist
trusted versions across restarts and clock changes. Rehearse revocation, consecutive
root updates from the oldest supported client, expired metadata, incorrect system
time and a fresh installation. If trust cannot be established, explain the next
safe action and preserve the running installation. Never reset trust on retry.
For example, after expiry show “Update information expired. Check the system
clock or try again later. You can keep using this version.” Suspend automatic
installation until verification succeeds again.

### Promotion order

1. **Build.** Extend [the release workflow](../../../.github/workflows/release.yml).
   Keep rehearsal dispatches unable to publish. For production require a protected
   pushed tag on `main`, matching stable version, full successful push CI on that
   SHA and the existing release guards. Keep the
   [maintainer checks](../../runbooks/release-a-surface.md#maintainer-obligations-not-in-code)
   on tag authority, workflow identity, environment protection and npm trust.
   Preserve the four npm consumers and
   [native producers](../../../.github/workflows/native-fs.yml). Require the
   declared target set before starting. A missing required runner blocks that set.
2. **Sign and qualify.** Separate unprivileged builds from protected signing.
   Verify source and input digests before signing. Finish notarization and
   packaging before recording final hashes. Test those exact archives without
   signing rights. Record commit, tag, workflow attempt, target, toolchain,
   provenance, checks and digests in one immutable release inventory. Verify
   the inventory without executing package content in the publishing job.
3. **Approve.** Require human review of that inventory and production evidence
   for the current attempt in the protected release environment. Keep the npm
   archive approval and Web/MCP evidence binding intact. Bind native evidence to
   the inventory digest as well. A new attempt needs fresh approval.
   A failed required target cannot be silently removed from the approved set.
4. **Publish.** Upload approved immutable objects first. Check hashes from
   R2 and over both cold and warm public HTTPS paths. Publish the same commit's
   verified npm artifact via the existing trusted publisher while both channels
   are maintained. Verify registry bytes and provenance. Publish numbered TUF
   metadata in dependency order, verify availability, then change the timestamp
   last. Only then confirm a clean consumer install and publish links and notes.
5. **Reconcile.** Journal each completed action and its digest. If any result is
   uncertain, stop before the next step. Inspect R2, npm and visible metadata.
   Retry missing work with identical bytes only. Never rebuild under an approved
   identity. If npm is already visible, record that exposure separately. Withhold
   native promotion until reconciled. A defective published build gets a new
   version. A withdrawal advances signed metadata and removes recommendations.
   It cannot erase existing downloads. Block affected public paths and purge
   caches when necessary.

### Local transaction and recovery

```mermaid
stateDiagram-v2
    [*] --> Current
    Current --> Checking : User action or permitted check
    Checking --> Current : No eligible change or failure
    Checking --> Staged : Verify and test separately
    Staged --> Current : Cancel or reject
    Staged --> Waiting : Active sessions or backup needed
    Waiting --> Staged : Revalidate after safe close
    Staged --> Selected : Exclusive switch
    Selected --> Current : Healthy first open
    Selected --> Recovery : Startup failure
    Recovery --> Current : Compatible repair confirmed
```

- Serialize writers per installation. Before downloading check available space
  for archive, expansion, retained copies and any backup. Stream to private
  storage with size, time and retry bounds. On interruption restart safely.
  Verify full bytes before extraction and reject links, out-of-root entries,
  duplicate or case-colliding names, special files and excessive expansion.
  Test version, SQLite, adapter and sample with a synthetic home.
- Pin each running process to its resolved directory. Exclude new starts during
  activation. Wait for active chats, runs, child processes and shared-history
  users to finish. Recheck consent, ownership, target freshness, withdrawal,
  running version and data compatibility under the lock. Replace a small durable
  selection record atomically on the same volume. A crash must leave either
  the prior complete version or a validated candidate. Keep a repair entry point
  independent of loading the application or opening its database.
- Track data state separately from the launcher. A migration requires explicit
  confirmation, exclusion of older writers and a consistent, verified private
  backup. If older uncoordinated clients cannot be excluded, hold the migration
  until a supported cutover is proven. Automatic patches must be compatible
  with the previous reader and writer. Retain the last good version and every
  in-use version. Clean only verified, installer-owned inactive directories.
- Keep ordinary update commands forward-only. Offer explicit local recovery
  only for a trusted, unwithdrawn last good copy with proven read/write compatibility.
  Keep trust counters intact. If migration has begun or compatibility is uncertain,
  block automatic fallback, preserve the data and offer repair or a reviewed restore
  to a separate location. Never overwrite newer conversations with an older backup.

**Step 2 exit**

- [ ] A clean rehearsal client verifies both origins, installs, updates and
      recovers while the old process completes normally. Verify production
      signing prerequisites separately from test signatures.
- [ ] Exercise conflicting publishers, interrupted uploads, one-channel publication,
      stale caches, expired metadata, rotation and independent restore. Renewals
      cannot introduce a target. Rehearsal identities cannot write to production.
- [ ] Stop the installer at each durable boundary and reopen twice. Check locks,
      selected files, preferences and history with compatible and incompatible
      schemas. Confirm no partial build becomes runnable.

## 3. Experience and migration

**Deliverable** — a reviewed site preview, installed CLI experience, migration
and support instructions validated with the same candidate. Preserve the
[Home entry point](../../decisions/0122-the-home-is-the-interactive-product.md),
[surface language](../../reference/cli/surface-language.md) and
[accessibility contract](../../reference/cli/accessibility.md).

### Install and first use

- Offer one **Install Relavium** action on the website. Show the suggested OS,
  easy platform switching, one copyable command for the selected shell and
  a direct signed download. Keep the hero short. Put exact version, size, minimum
  OS, verification and offline instructions under details. No Node setup prompt
  for supported native targets. Offer the existing npm route only where applicable.
- Preserve the existing [Bash](../../../site/install.sh),
  [PowerShell](../../../site/install.ps1) and [CMD](../../../site/install.cmd)
  routes for bookmarks and automation. Introduce separate versioned native
  entry points. Point the primary website action to these only after rollout
  approval. Legacy requests for pinned npm releases retain their meaning.
  An unsupported target gets an explicit alternative before installation.
  A verification failure never triggers a switch to npm. Check download
  exit status and digest before running a helper, including from CMD. No elevation,
  shell profile edits, policy bypass or silent PATH changes. Explain any proposed
  user PATH addition, verify actual command resolution in a fresh shell and offer
  the absolute path if the user declines.
- Show detected target, selected version, destination, download progress, then
  **Installed · Run relavium**. Keep progress on interactive stderr. Give one
  recovery action on failure and a stable exit status for scripts. Respect approved
  system trust, proxies and corporate CAs without exposing credentials or
  relaxing TLS. For offline installation supply a verified helper, release set,
  complete trust chain and current metadata. If stale, request a fresh offline kit.
- Open Home without another setup wizard. Keep the existing first-run sample.
  No network for launching, reading preferences or showing a cached result.
  Separate optional update preferences from provider onboarding.

### Update experience

Open `/update` on Home or between turns. Show the running and selected version,
installation type, last successful check and preference before making a request.
Use one operator-owned preference source for this screen and `/settings updates`.
Keep [shell and JSON behavior](../../reference/cli/commands.md#relavium-update)
compatible. Distinguish downloaded, pending activation and actually running versions.

| State | Proposed visible behavior |
| --- | --- |
| Manual | **Check now** explains the destination and transport metadata before first contact. Never ask for an account. |
| Notify | After the first Home frame, check at most once per 24 hours across terminals. For long sessions reuse that same reservation when idle. No background daemon. Show one quiet action on Home, outside the transcript. |
| Automatic patches | Offer only to a verified, self-managed installation. Use the newest eligible patch on the current line. A new line, incompatible data change or required launcher intervention waits for explicit review. |
| Available | Show version, size, compatibility, short release notes and actions to install, skip this version or change settings. A manual check still finds skipped versions. |
| Downloading | Show progress and cancel. If the user revokes consent or skips the candidate, stop pending automatic activation. Keep typing, scroll and running work responsive. |
| Ready | **Ready for next start**. If other sessions are using the installation, explain what must finish. Never close terminals or discard unsaved drafts, pending approvals or child work. |
| Offline or failed | Preserve the last successful check and current command. Distinguish connectivity, clock, trust, space, permission and ownership failures. Explain what still works and offer retry, repair or instructions. Never claim “up to date” after a failed check. |

Example at interactive width, with illustrative versions only.

```text
Updates                                Manual
Running 0.3.1     Available 0.3.2      64 MB
Fixes history recovery after an interrupted session.

› Download and install
  Release notes
  Skip this version
  Update preferences

Your open chats will stay open.          Esc back
```

Use bounded plain text for all remote copy. Strip control sequences, disable
automatic link opening and keep errors free of local secrets. Do not send
project names, provider information, prompts, identifiers or usage reports.
Explain that distribution hosts see normal request data such as IP addresses.
Keep the [model catalog](../../reference/shared-core/signed-model-catalog.md)
and its independent trust and network preferences separate.

### Migration and uninstall

| Starting point | Transition and verification |
| --- | --- |
| Existing Relavium npm command | Replace a verified user-owned Relavium launcher after the new installation passes its tests. Preserve a recoverable copy and recheck ownership before switching. Keep npm package files and all user data. |
| Ambiguous or system command | Explain the conflicting command and the absolute path. No elevation, guessing or replacing unrelated files. |
| Native update | Keep choice, skip and cache state separate from npm. Keep the previous compatible native version for explicit recovery. |
| Repair or removal | Allow independent verification and repair. Remove only owned files after sessions exit. Preserve projects, history, backups and keychain entries. |

On 2026-12-27 the maintainer prioritized fresh installations and requested
that the new installer take over a recognized npm command. Follow the
[handoff contract](../../reference/cli/native-distribution.md) for recognition,
backup, repair and restoration. There is no legacy preference importer, support
matrix for old npm versions or automatic transfer of prior network consent.
Exercise command conflicts with disposable fixtures. Concurrent installers must
serialize or refuse a changed command. Verify real credentials only on
disposable OS accounts.

**Step 3 exit**

- [ ] Update [website sources](../../../site/README.md), [installer generator](../../../tools/website/build-installers.py),
      site tests, [root instructions](../../../README.md), CLI README, release notes,
      English and Turkish manuals and generated site docs together. Verify all
      current website locales, mobile, keyboard, RTL, copied commands and old links.
- [ ] Test the [deployed site procedure](../../runbooks/deploy-website-to-hetzner.md)
      on an isolated preview. The former site remains deployable and its installer
      still recognizes supported legacy paths. Verify public claims per target.
- [ ] Complete the rehearsal and UAT below. Obtain a separate go-live decision.

## Release rehearsal and UAT

Start with a private test repository, independent root and two consecutive
candidate versions plus an incompatible upgrade fixture. Use seeded copies of
history and test accounts. Reserve clean machines and real terminals in step 1.
For each row record source SHA, artifact digest, hardware, OS, shell, initial
state, action, expected and observed result, reviewer, evidence reference and
pass, fail or blocked. Mark simulated versus physical and automated versus
human observations. Never count a missing result as a pass.

| Scenario | Acceptance evidence |
| --- | --- |
| Clean install and first success | A new user copies the suggested command, opens Home, runs the sample and reopens a saved run without developer help. No local toolchain, elevated access or unintended network. |
| Launcher and tools | Exercise terminal titles in supported terminals, pipes, spaces, Turkish characters, long paths, signals, interactive chat, model changes, SQLite, keyring, file permissions, QuickJS, MCP and isolation. Loading a module alone is insufficient. |
| Migration | From a verified npm command fixture and previous native versions when available, compare chats, costs, grants, preferences, saved runs and credential references after two opens. Probe an older writer and a separately restored copy. |
| Policy and concurrency | With a controlled clock and recorded test requests prove zero update traffic in Manual, one shared daily attempt in Notify, skip and revocation, explicit cross-line review, a long idle session, two simultaneous starts and no activation during a run. |
| Distribution failures | Reject wrong targets, incomplete archives, mismatched signatures, stale or mixed metadata, changed launcher, revoked key and missing native dependency. Exercise proxy, offline kit, 404, timeout, throttling, low disk and reboot at commit. Preserve the last usable command. |
| Recovery | Rehearse compatible recovery, interrupted migration, withdrawn build, compromised signing role, R2 outage, partial npm publication and restore to a clean origin. Verify a fresh install and a long-offline client after recovery. |
| Usability | Test 80×24, narrow resize, mouse, keyboard, color off, screen reader, native scrollback, real Windows console and assistive trials. Ask participants to install, find the running version, defer a patch and recover with their history intact. Record where help was needed. |
| Release readiness | Repeat the [release evidence](mvp-10.md#release-evidence) including authorized provider, Web and network MCP checks on the release candidate. Identify exactly which evidence applies to which package and target. |

### Engineering gates

- [ ] For each workstream follow [D64](../current.md#wave-gating-decisions),
      [code review](../../standards/code-review.md) and
      [security review](../../standards/security-review.md). Plan two independent
      rounds with fresh reviewers, fix confirmed findings and repeat the cumulative
      review until no blocker, high or medium remains. Hold a separate security
      sitting on launch, signing, egress, filesystem writes and migration.
- [ ] Enforce strict TypeScript, no unsafe casts or `any`, seam and import checks,
      frozen dependencies, lint, typecheck, builds, regressions and
      [coverage](../../standards/testing.md#coverage-expectations) including
      the 90% line and branch target for core, LLM and MCP. Cover CLI journeys,
      native tests and actual installed packages separately.
- [x] Keep [content checks](../../decisions/0272-scope-push-checks-to-content-changes.md)
      fast for prose. The [classifier](../../../tools/ci/change-scope.mjs)
      lists the eligible site paths. Give executable bootstrap, installer generator,
      trust pins and delivery changes mandatory platform and negative tests
      even if only site files change. Verify previous and new paths on renames.
      A content-only pass cannot qualify a release.

## Rollout and stop conditions

1. **Private rehearsal** — no customer traffic. Test the exact delivery procedure
   on isolated infrastructure. Rehearse withdrawal and restore before requesting
   production access. Resolve signing, license and operational prerequisites.
2. **Maintainer checkpoint** — review the proposed target set, UAT evidence,
   remaining limits, support contacts and rollback instructions. Merge through
   `development` → `main` only after review. Recheck production admission against
   the actual protected tag and final signed bytes. A preview never admits a release.
3. **Limited introduction** — after release approval, offer the verified stable
   package to volunteers through direct instructions. Leave the existing website
   default in place. Exercise the actual public path on each proposed target and
   collect explicit feedback. Do not assign cohorts or track installations.
   This limits promotion only. Public R2 objects and a published npm version
   are accessible immediately. A confidential pilot must remain in rehearsal.
4. **Website rollout** — after a separate site approval, make native the default
   only on passing targets. Verify from an empty account and a migrated account.
   Keep the previous site bundle and signed artifacts. Check availability,
   metadata freshness and synthetic installs at launch, after 24 hours and after
   seven days. Revisit npm retention separately after migration evidence.

**Stop immediately** on missing approval, compromised custody, wrong bytes,
unexplained credential loss, data corruption, unexpected network access or a
failed required journey. The release owner freezes promotions, keeps renewal
only for a known-safe set, withdraws affected targets and publishes recovery
guidance. Restore the previous site if needed. A site rollback alone cannot
withdraw an installed package. Security and storage owners verify containment
and recovery before the maintainer resumes rollout.

**Completion** requires the exact release inventory, target support table,
review dispositions, user trial results, verified restore and incident contacts
in the phase record. Keep private traces outside tracked docs.
Implementation approval covers local work and isolated rehearsal.
No deployment, repository setting, secret, DNS
record, npm release or installation changes follow from its existence.
