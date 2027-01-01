# PR 118 dependency review

[Review follow-up](pr-118-follow-up.md) · [Dependency policy](../../../standards/architectural-principles.md) · [GitHub alert inventory](https://github.com/HodeTech/Relavium/security/dependabot)

## Decision on 2027-01-01

Prioritize the native installation path and runtime validators alongside
the build and test tools. Keep publication and rollout subject to their
existing checks. The inventory establishes affected versions. It cannot
establish that an attack occurred or that every consumer invokes each
affected path.

GitHub reported 38 open alerts against the default branch. All 38 matched
the versions in `af1c66e92`. None of those ranges matched the three updated
manifests at `0eba6ad82`. The 38 records cover 33 distinct advisories. Some
affect several versions or packages. GitHub tracks the default branch and may add or
reclassify alerts after the comparison.

| GitHub dependency scope | Critical | High | Medium | Low | Total |
| --- | ---: | ---: | ---: | ---: | ---: |
| Runtime | 1 | 4 | 3 | 1 | 9 |
| Development | 4 | 11 | 12 | 2 | 29 |
| Total | 5 | 15 | 15 | 3 | 38 |

## What reaches each surface

- **Native installer and updater.** [Alert 107](https://github.com/advisories/GHSA-m665-v7pm-7grj)
  concerns inconsistent ZIP entry metadata. The host processes release
  archives. Authentication and archive validation remain necessary even
  with the reader update. Keep the original deflate-only features.
  GitHub also associates the crate with three other alerts, including
  features outside this build. Verify the Rust notices for the complete
  normal graph, including all three license files from `constant_time_eq`.
- **CLI.** The locked production and optional graph changes Zod,
  es-toolkit and Hono. [Alert 77](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5)
  affects collection validation. Preserve historical event reading, the
  JSON integer domain, exact URL spelling, usage accounting and
  single-read completeness in the [coordinated schema upgrade](../../../decisions/0020-zod-runtime-schema-library.md).
  The es-toolkit template and Hono Lambda notices concern particular
  consumers. Their presence in the lockfile alone does not prove the
  CLI uses these APIs.
- **Development and CI.** The critical advisories cover the
  [Vite development server](https://github.com/advisories/GHSA-p4f5-76q4-ffq7),
  [Windows batch launch](https://github.com/advisories/GHSA-ghv9-86vm-4v8m)
  and [Tinypool worker options](https://github.com/advisories/GHSA-85c8-ppgw-ccpr).
  The affected cross-spawn version was outside the locked CLI production
  graph. Vitest 4 removes Tinypool from this workspace. esbuild 0.18 came
  through database tooling. The Python pin belongs to the macOS
  confinement workload fixture. GitHub labels both as runtime.
- **Distribution.** The [workspace overrides](../../../../package.json)
  govern this lock and the corresponding native install. A registry
  consumer resolves transitive ranges in its own environment. Existing
  installed or published archives stay unchanged. Recheck the consumer
  graph before a new release.

## Version and alert inventory

The first fourteen rows refer to the [pnpm lock](../../../../pnpm-lock.yaml).
Each alert number links to its advisory. The versions on the left match
the captured ranges. The right column includes
retained versions outside the supplied ranges.

| Package | Alerts by severity | Affected versions | Updated resolution |
| --- | --- | --- | --- |
| Vite | Critical [104](https://github.com/advisories/GHSA-p4f5-76q4-ffq7) · High [70](https://github.com/advisories/GHSA-587h-7wmj-h5pm) · Medium [68](https://github.com/advisories/GHSA-698v-4r3x-3vcv), [71](https://github.com/advisories/GHSA-r825-w8mm-5pxw), [73](https://github.com/advisories/GHSA-rq7h-c2jc-7f22) · Low [74](https://github.com/advisories/GHSA-9jrq-w75r-8gcw) | 7.3.5 | 7.3.8 |
| Vitest | Medium [37](https://github.com/advisories/GHSA-82fw-gwwq-j7x9) | 3.2.6 | 4.1.12 with matching V8 coverage |
| @vitest/mocker | Medium [36](https://github.com/advisories/GHSA-82fw-gwwq-j7x9), [75](https://github.com/advisories/GHSA-qxg6-89mg-rqv8) | 3.2.6 | 4.1.12 |
| Tinypool | Critical [59](https://github.com/advisories/GHSA-85c8-ppgw-ccpr), [60](https://github.com/advisories/GHSA-5gmw-xhrv-c9v3) | 1.1.1 | Absent |
| cross-spawn | Critical [93](https://github.com/advisories/GHSA-ghv9-86vm-4v8m) · High [96](https://github.com/advisories/GHSA-m6qr-m48x-3xhh), [97](https://github.com/advisories/GHSA-w3gc-668g-rf8f) | 7.0.6 | 7.1.2 |
| brace-expansion | High [4](https://github.com/advisories/GHSA-3jxr-9vmj-r5cp), [5](https://github.com/advisories/GHSA-3jxr-9vmj-r5cp), [6](https://github.com/advisories/GHSA-3jxr-9vmj-r5cp) · Medium [52](https://github.com/advisories/GHSA-q2hr-2g5m-vwhr), [53](https://github.com/advisories/GHSA-q2hr-2g5m-vwhr), [54](https://github.com/advisories/GHSA-q2hr-2g5m-vwhr) | 1.1.15, 2.1.1, 5.0.6 | 1.1.22, 5.1.6 |
| minimatch | Medium [85](https://github.com/advisories/GHSA-g3hv-75wg-m249), [94](https://github.com/advisories/GHSA-c859-jr93-m5j4) | 9.0.9, 10.2.5 | 3.1.5, 11.0.16 |
| js-yaml | High [7](https://github.com/advisories/GHSA-52cp-r559-cp3m), [24](https://github.com/advisories/GHSA-5p4m-2wfm-xmqj), [41](https://github.com/advisories/GHSA-2883-xcg3-v3hh) | 4.2.0 | 4.3.3 |
| PostCSS | High [11](https://github.com/advisories/GHSA-r28c-9q8g-f849) · Medium [18](https://github.com/advisories/GHSA-fxqj-rqcc-2cmp) | 8.5.15 | 8.5.35 |
| source-map-js | High [62](https://github.com/advisories/GHSA-68fv-2mgg-jv7q) | 1.2.1 | 1.3.0 |
| esbuild | Medium [1](https://github.com/advisories/GHSA-67mh-4wv8-2f99) · Low [2](https://github.com/advisories/GHSA-g7r4-m6w7-qqqr) | 0.18.20, 0.27.7, 0.28.0 | 0.25.12, 0.28.2 |
| Zod | High [77](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5) | 3.25.76 | 4.6.7 |
| es-toolkit | High [105](https://github.com/advisories/GHSA-mc5p-3gj7-h877) | 1.48.1 | 1.54.0 |
| Hono | Low [106](https://github.com/advisories/GHSA-fchq-xxfc-3c5m) | 4.13.23 | 4.13.28 |
| [zip](../../../../tools/native-cli/host/Cargo.lock) | Critical [107](https://github.com/advisories/GHSA-m665-v7pm-7grj) · High [108](https://github.com/advisories/GHSA-q7v9-x93c-xqv3), [110](https://github.com/advisories/GHSA-9hj8-73fh-9963) · Medium [109](https://github.com/advisories/GHSA-8hxf-qr8p-62x4) | 6.0.0 | 9.9.0 |
| [pytest](../../../../tools/confinement-spike/workload-fixtures/requirements.txt) | Medium [100](https://github.com/advisories/GHSA-6w46-j5rx-g56g) | 8.3.4 | 9.2.0 with Pygments 2.21.1 |

## Verification and handoff

1. Read each open Dependabot alert's package, manifest and affected
   version range. Enumerate every resolved version for that package
   before and after, including multiple major versions. Count each
   alert separately. The comparison covers 33 pnpm, four Cargo and one
   Python record. No alert was dismissed.
2. Check registry publication dates against the dependency cooling
   window. The selected major changes were at least 14 days old.
   Hono 4.13.28 and Pygments 2.21.1 were published on December 22.
   No expedited exception was needed for these selections.
3. Run the frozen workspace installation and package checks. Confirm
   that the [coverage fixture](../../../../tools/ci/workspace-scheduling.test.mjs)
   rejects both under-covered packages, including beneath a directory
   named `worktrees`. Keep the original line and branch thresholds.
4. On macOS arm64 the locked Rust tests passed 46 cases with one ignored.
   Formatting and Clippy passed. The normal and local-fixture dependency
   notices each covered 156 components. Python 3.12 accepted the pinned
   wheels with required hashes and passed `pip check`. Downloading the
   x86_64 wheel set checked its hashes without executing it.
5. After integration, compare the [default-branch alerts](https://github.com/HodeTech/Relavium/security/dependabot)
   with the table and verify the resolution of each record. Retire
   individual overrides when the upstream graph resolves patched
   versions without them. Keep the existing release and qualification
   gates.

## Compatibility evidence on 2027-01-01

- The isolated macOS arm64 consumer installed the package from each
  of `af1c66e92` and `b7922c96d` using Node 22.23.1 and pnpm 9.12.3.
  The latter used all eight verified native assets from
  [run 53120700601](https://github.com/HodeTech/Relavium/actions/runs/53120700601).
  Its test archive SHA-256 was
  `d7a9ec9d8e19895f8e30d8e886de900afd54d97e1186a080099fc5c678a61775`.
  The 177 controls and ten installed smoke cases passed. Each consumer
  lock had 242 package entries. The older install matched alert 77
  through Zod 3.25.76. The updated install resolved Zod 4.6.7 and
  matched none of the 33 pnpm alert ranges. This measurement covers
  these two fresh installs only.
- The [budget replay](../../../../tools/budget-replay-compat/README.md)
  keeps the old reader and its dependencies frozen. The current producer
  uses the separately checked Zod 4 package. All six stages passed,
  including predecessor replay and the rejection controls. No live
  provider or credential lookup was needed.
- The [catalog export check](../../../../tools/model-catalog/check-export.mjs)
  pins candidate contract
  `028d5afb538823424a5c544e12eac75f622a6f4a8296aeb7ed54c917fb68f704`.
  In an isolated archive of publisher revision `0c9e7de`, run the
  [publisher comparison](../mvp-9/qualification-2026-12-13.md#signed-catalog-rehearsal)
  first with its reviewed export and then with the candidate export
  and matching fixture pins. The comparison reports were byte-identical
  after substituting the single changed contract digest. This did not
  change the publisher checkout, distribution or existing release holds.
  The publisher needs a separate review to adopt the export.
- The [two-store installation test](../../../../apps/cli/src/engine/signed-catalog/catalog-install.test.ts)
  passed using staging epoch 1, sequence 1 from each of `d9fac70` and
  `d656494`. Both reproduce the pinned 176-record projection. The newer
  233-record catalog at `0c9e7de` failed the historical digest assertion
  with identical expected and actual values before and after the migration.
  The client fixture remains pinned to the reviewed content. Synchronizing
  the newer catalog requires its own provider and pricing review.
- The [Windows ARM64 pilot](https://github.com/HodeTech/Relavium/actions/runs/53113640874/job/164475252635)
  on `af1c66e92` failed to publish a local build directory. Cleanup
  reported a sharing violation on `Relavium.exe`. The log did not identify
  the process holding the file or the original rename error. Bounded
  retries cover the runtime directory move on Windows errors 5, 32 and
  33, with the original directory identities checked between attempts.
  An occupied output, other error or persistent lock still fails the
  build. The receipt stays last. Local Python 3.13 discovery on macOS
  ran 176 tests, with 174 passes and two platform skips.
- The next [x64](https://github.com/HodeTech/Relavium/actions/runs/53120700601/job/164500408764)
  and [ARM64](https://github.com/HodeTech/Relavium/actions/runs/53120700601/job/164500408750)
  Windows jobs stopped earlier, during the archive fixture round trip.
  The new ZIP writer defaults to a DOS creator on Windows. Selecting
  that creator explicitly reproduced the same failure on macOS.
  The [test fixture](../../../../tools/native-cli/host/src/archive.rs)
  now uses the Unix creator on every platform to match
  [the package writer](../../../../tools/native-cli/bundle.py).
  The production reader and permission checks are unchanged.

## After merge

GitHub marked all 38 reviewed alerts fixed on `main` after
[PR #118](implementation-log.md#pr-118-merge-checkpoint). A subsequent
snapshot has six open alerts, #111 through #115 and #117. These are a
separate inventory. The original 38 fixes do not establish a clean
repository at a later date.
