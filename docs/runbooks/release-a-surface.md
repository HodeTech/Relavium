# Release a Surface

> **CLI publication is blocked.** The package verification workflow is available.
> Desktop and VS Code releases are planned.

This runbook will describe how to cut a release for each Phase-1 Relavium surface. The
three surfaces ship through three different channels, but they all build on the same
engine packages, so a release always starts from a green engine build (see
[architectural-principles.md](../standards/architectural-principles.md) §1 and
[local-dev-setup.md](local-dev-setup.md)).

For the package layout referenced below, see
[project-structure.md](../project-structure.md). For pinned versions, see
[tech-stack.md](../tech-stack.md).

## Surfaces and channels

| Surface | Artifact | Channel |
|---------|----------|---------|
| Desktop (`apps/desktop`) | `.dmg` (macOS), platform installers (Windows/Linux) | Planned direct download |
| CLI (`apps/cli`) | npm package | `npm install -g relavium` |
| VS Code extension (`apps/vscode-extension`) | `.vsix` | Planned VS Code Marketplace release |

> The [service ownership review](../roadmap/phases/phase-6-cloud-execution-portal.md#ownership-review)
> covers the API and Portal. Their releases are outside this runbook.

## Pre-release gate (all surfaces)

To be expanded. The intended shape:

1. Engine packages (`packages/shared`, `packages/llm`, `packages/core`) build and pass
   tests.
2. Versions bumped consistently across the workspace; changelog updated.
3. `pnpm build` succeeds for the target surface and its dependencies via Turborepo.

## Desktop (`.dmg`)

To be expanded. Will cover: Tauri v2 bundling per platform, code signing /
notarization (macOS), the WebView2 expectation on Windows, and producing the download
artifacts referenced in the day-one DX.

## CLI (npm)

The CLI publishes to public npm as **`relavium`** (`npm install -g relavium`). The artifact is an
**engine-inlined ESM bundle** — `tsup` inlines only the proprietary `@relavium/*` engine and externalizes
every third-party dependency, which install normally (prebuilt native addons included). The full rationale
and the bundle boundary are [ADR-0051](../decisions/0051-cli-distribution-thin-bundle-private-engine.md).

See the [CLI release workflow](../../.github/workflows/release.yml) for the executable checks.

> **Publication is refused — interim, 2026-10-22 (Wave 3 Step 9a.1).** The `publish` job first runs
> a fail-closed guard that refuses every artifact: only a verified release candidate (exact tarball,
> original ciphertext and release binding receipt) may publish, and none can exist until Wave 3 Step
> 9d's custody graph and Wave 4b's production recipient do. The current tag admission
> gate additionally rejects a `v*` push while ADR-0121 remains Proposed, **before
> native build, packaging or cross-OS smoke**. Such a rejected tag produces no
> corresponding native/package smoke evidence. Manual `workflow_dispatch` may
> exercise the build/test path but cannot publish. The independent publication
> guard still refuses npm publication, including v0.1.x patches (the
> [Interim release guard ruling](../roadmap/phases/phase-2.5.5-hardening-and-remediation.md#wave-3-steps-919-preflight-review-and-maintainer-rulings--2026-10-19)
> of 2026-10-19). Accepting the release ADR requires a separate maintainer decision.
> The steps below describe the pre-custody flow; Step 9d replaces them with the
> [custody graph](../reference/cli/packaging.md#archive-retry-and-publication).

### What the build produces

- `apps/cli/dist/index.js` — the single ESM bin (shebang, minified, **no** source map: a map would ship the
  inlined engine's TypeScript, [ADR-0051](../decisions/0051-cli-distribution-thin-bundle-private-engine.md)).
- `apps/cli/drizzle/` — `@relavium/db`'s migration set, copied beside the bundle by the `tsup` build because
  the inlined db code resolves migrations relative to the bundle (`new URL('../drizzle', import.meta.url)`).
- The published `package.json` declares the third-party runtime closure only; `@relavium/*` are
  `devDependencies` (build-time inputs, inlined — never published). `tools/bundle-closure/check.mjs` fails the
  build if that closure and the declared `dependencies` ever drift.

### Release steps

1. **Verify without publishing.** Run `workflow_dispatch` for the candidate revision.
   A `v*` tag push is a release request. Do not tag a candidate while
   [ADR-0121](../decisions/0121-pre-1-0-releases-publish-the-smoke-verified-package-test-tarball.md)
   remains Proposed.
2. **Check job results in order.**
   - `native-admission` checks reachability from `main`, tag/version agreement when applicable
     and the release policy. Manual runs may use `allow_off_main` for branches and tags
     outside the `v*` release namespace. They never publish.
   - `native-fs-assets` waits for admission and builds the native components.
   - `pack` needs both jobs. It builds the CLI, checks the runtime dependency closure and uses
     `pnpm pack` to resolve `catalog:` and `workspace:` versions in the tarball.
   - `smoke` installs that package on Linux, macOS and Windows, including a separate minimum
     Node version job on Linux.
   - `packed-cli` runs even after failures. It checks both `pack` and `smoke` outcomes and
     matches every required installation receipt to the package.
   - `publish` needs a successful `packed-cli` and a `v*` tag push. The protected `release`
     environment and the separate artifact guard still apply. A green package check alone
     cannot publish to npm.

### Maintainer obligations (not in code)

- Before enabling publication, resolve MVP-A23 under D59. Choose protected environment
  credentials or trusted publishing as specified in the
  [release plan](../roadmap/phases/phase-2.6-conversational-authoring.md#cli-mvp-additions--2026-11-04).
  Keep repository-wide publication credentials out of the workflow.

### Post-publish verification & rollback

- Verify: `npm install -g relavium@<version>` on a clean machine → `relavium --help` + a fixture
  `run … --json`. (The cross-OS smoke matrix is the gate; this is a final manual sanity check.)
- Rollback: npm disallows un-publishing a version that others may depend on after 72h. Prefer **`npm deprecate
  relavium@<bad> "use <good>"`** and publish a fixed patch; reserve `npm unpublish` for a same-day mistake.

## VS Code extension (Marketplace)

To be expanded. Will cover: packaging the `.vsix` (the extension bundles
`@relavium/core` in-process), publishing to the Marketplace, and the post-publish
smoke test (right-click a file → run a workflow).

## Post-release

To be expanded. Will cover: tagging the release in git, updating the download/install
instructions, and the rollback procedure per surface.
