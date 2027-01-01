# Deferred tasks — parked work

> Last updated: 2026-12-20

These 638 entries are outside the current delivery plan. Some have a
later owner or a trigger. Others still need a decision. Preserve the original
severity and review context. Move an item to [planned work](deferred-tasks.md)
when it is taken up, or to [history](deferred-tasks-history.md) with closure evidence.

## Watch list

| Finding | When to revisit |
|---|---|
| [Unknown host write outcome](#phase-265-w2-residuals-adr-0085-2026-08-25) · High | Before relying on a host whose asynchronous write may never return. |
| [Anthropic `redacted_thinking` replay](#agentrunner-1o--reasoning-replay-follow-ups) · High | Define an opaque continuation contract and its persistence and provider boundaries. |
| [CR-70, in-turn overflow and CR-95](#phase-265-deferrals--cr-93-and-cr-95-long-half-recorded-2026-09-06-cr-70-cr-94-remainder-and-the-in-turn-overflow-continuation-recorded-2026-09-14-the-errored-or-aborted-turn-residual-the-pre-upgrade-free-page-bytes-and-the-estimators-calibration-recorded-2026-09-18) · High | D67 puts CR-70 and overflow recovery after observing the released recovery path. CR-95 still needs a safe way to resume mid-loop. |
| [CR-93](#phase-265-deferrals--cr-93-and-cr-95-long-half-recorded-2026-09-06-cr-70-cr-94-remainder-and-the-in-turn-overflow-continuation-recorded-2026-09-14-the-errored-or-aborted-turn-residual-the-pre-upgrade-free-page-bytes-and-the-estimators-calibration-recorded-2026-09-18) | Before the first multi-tenant host. |
| [Wave 3](#wave-3-approved-later-wave-ownership--2026-10-16) | Steps 9c–19 remain paused. Older assignments to a step retain their original scope. |

## File changes since the previous review

A dagger (†) marks 139 entries whose named file changed between `a39d248c9`
and `a6393fa48`. Recheck these findings against the changed code
before drawing a conclusion. The comparison used exact repository paths
in the original review ledgers from Wave 3 step 9a.1 through NI. It found
147 matches across 74 files. The initial sweep put five in [planned work](deferred-tasks.md) and
three in [history](deferred-tasks-history.md#sweep-of-2026-12-16). Other triggers,
including renamed files and changes described without a path, require a
separate check.

## Finding a review

- [PR #95 masking](#pr-95-masker-edge-cases--approved-deferrals-2026-10-21-and-2026-10-22), [Wave 3](#wave-3-step-9a1--recorded-low-findings-2026-10-24),
  [PR #96](#pr-96-review--recorded-findings-and-sonar-dispositions-2026-11-04), [MVP-1](#mvp-1-1b--recorded-low-findings-2026-11-05) and [PR #97](#pr-97-review--fixed-findings-and-recorded-lows-2026-11-06)
- [Phase 2.6.5](#phase-265-deferrals--cr-93-and-cr-95-long-half-recorded-2026-09-06-cr-70-cr-94-remainder-and-the-in-turn-overflow-continuation-recorded-2026-09-14-the-errored-or-aborted-turn-residual-the-pre-upgrade-free-page-bytes-and-the-estimators-calibration-recorded-2026-09-18), [MVP-11 decisions](#decisions-needed-maintainer-call),
  [engine and surface work](#multimodal-forward-obligations-carry-the-not-yet-coded-pieces--see-adr-0031) and [validation](#schema--validation-hardening)
- [MVP-3](#mvp-3b-mvp-3c-mvp-3d-and-the-pr-99-reviews-2026-11-16-to-2026-11-18), [MVP-4](#pr-101-review-2026-11-21--findings-answered-refuted-and-deferred),
  [MVP-8](#mvp-8-step-1-review-2026-11-22--the-lows-left-open-on-purpose) and [PR #102](#pr-102-review-2026-11-24--findings-answered-refuted-and-deferred)

The group headings, owners and dates below identify the original reviews.
An old “Scheduled” label describes its original destination. Dates and
references to nearby entries are historical. The [sweep](deferred-tasks-history.md#sweep-of-2026-12-16)
records the moves, merges and closures.

## PR #95 masker edge cases — approved deferrals (2026-10-21 and 2026-10-22)

Under the [masker acceptance bar](phases/phase-2.5.5-hardening-and-remediation.md#wave-3-pr95-increment-implementation-checkpoint-and-review-round-corrections--2026-10-20)
that the maintainer set on 2026-10-21, a low finding in the open-ended masker work
(`packages/llm/src/scrub-secrets.ts` and core's twin projection in `packages/core/src/tools/bounding.ts`) is
recorded here instead of being corrected in the review loop, and under the round cap of the same day so is
every medium and low finding of round 10, the last round, after which only high findings are corrected. The
entries up to round 9 are not regressions against base `9902e0a0`; the round-10 entries say when they are, in the
shapes they name. The maintainer counted round 10's GEN-R10-1 (a `.env` password in a structured result's
summary) as high on 2026-10-22, so its summary half is corrected and only its journal half is recorded here, and
approved the two private-key block gaps the author found after round 9. The shapes that neither masker reads by design stay described in
their canonical homes, [built-in-tools.md](../reference/shared-core/built-in-tools.md) for core and
[error-handling.md](../standards/error-handling.md) for the scrubber; this list holds the review findings and the
re-checks they need. **Trigger for every entry:** a real tool result, journal entry or diagnostic that carries the
shape, or the next change to the rule the entry names. The generative harnesses that found them are not part of
the repository, so each entry names the input and the property to re-check by hand or in a test.

- [~] **Approved deferral (maintainer, 2026-10-21). A header label split by a JSON escape is not joined in a
  summary.** *Low, unchanged from base.* *(author)* `boundForModel({ stdout: 'api-k\tey: <value>' })` shows the
  value in its summary, while the same text as a string result is `[redacted]`. The summary's second reading
  (`visitEscapedSeparators`) runs the standalone, scheme-label and split-credential rules, not the split
  header-label join, which rewrites the text instead of reporting ranges. **Re-check:** whether a real tool output
  splits a header label across a line break; a fix reports the joined labels as ranges of the escaped view.
  *(low · packages/core/src/tools/bounding.ts)*
- [~] **Approved deferral (maintainer, 2026-10-21). A private-key block split across array elements shows its
  body in the journal and display projections.** *Low, unchanged from base.* *(author)*
  `redactSecretShapedValue(['--private-key', '<BEGIN marker>', 'MIIE…', '<END marker>'])` keeps `'MIIE…'` and the
  END marker, and `{ argv: ['ssh', '-i', '<BEGIN marker>\nMIIE…', '…\n<END marker>'] }` stays whole. Both
  projections read each string alone; only a summary reads a structured value's JSON as one text. **Re-check:**
  `redactSecretShapedWalk` under `projectSecretShapedValue` and `redactSecretShapedValue`; a fix changes `v5:`
  journal digests, so it needs the compatibility review of
  [effect-journal.md](../reference/shared-core/effect-journal.md#11-secrets-what-a-row-may-hold) §11.
  *(low · packages/core/src/tools/bounding.ts)*
- [~] **Approved deferral (maintainer, 2026-10-21). A summary does not read a key's unquoted value behind an
  escaped line break and indentation.** *Low, unchanged from base.* *(round 9 critic, CRIT-R9-1)*
  `boundForModel({ stdout: 'database:\n  password:\n  Qx7vT2mN9pL4kR8s\n  user: app' })` shows the value, while
  the same text as a string result is masked. The key rule reads a value behind escaped separators only when a
  quote opens it (`escapedValueStart`), and the summary's escaped-separator view runs no key rule. **Re-check:** a
  fix lets the summary's key rule read an unquoted value behind escaped separators and spaces, or runs it over
  `escapedSeparatorView`; the journal is unchanged. *(low · packages/core/src/tools/bounding.ts)*
- [~] **Approved deferral (maintainer, 2026-10-21). Core does not read a credential glued to a terminal
  sequence's final byte.** *Low, unchanged from base.* *(round 9, R9-GEN-4)* `ESC[1msk-<body>` and
  `ESC[0mBearer <token>` keep the credential: the SGR final byte `m` is a word character, so the standalone and
  scheme rules see no boundary; built-in-tools.md names the limit. **Re-check:** read those two rules in a view
  where CSI sequences are filled, as the backstop's normalized probe does. *(low · packages/core/src/tools/bounding.ts)*
- [~] **Approved deferral (maintainer, 2026-10-21). The quoted value's later-closing rule has tests but no causal
  control.** *Low, partial.* *(round 9, TST-R9-2)* The mutations that keep a single reading, drop the kept
  backslashes or skip the summary's second closer are each killed by
  `closes a quoted value at the later of its readings with and without the masks`, but no declaration in
  `tools/secrets-controls/mutations.mjs` targets it. **Re-check:** add a control (for example `keepingEscapes`
  returning `ranges`) when the secrets family is next extended, with its counts.
  *(low · tools/secrets-controls/mutations.mjs)*
- [~] **Approved deferral (maintainer, 2026-10-22). A private-key block cut off before its END marker is not
  masked.** *Unchanged from base; found by the author after round 9, outside any review finding.*
  `redactSecretShapedText('<BEGIN marker>\nMIIE…')` and the summary of the same text keep the whole body, as does
  a block whose END marker starts more than 20,000 characters after its BEGIN marker (`PEM_BODY_MAX`):
  `visitPemBlocks` masks only a BEGIN…END pair, and the LLM backstop reads no private-key block. A real tool output
  can cut a key short (`head -n 5 key.pem`, a tool that clips its own output). built-in-tools.md names the limit.
  **Re-check:** mask an unclosed BEGIN marker through its base64 body lines in every projection, linear at admitted
  size; a journal change needs the compatibility review of
  [effect-journal.md](../reference/shared-core/effect-journal.md#11-secrets-what-a-row-may-hold) §11.
  *(packages/core/src/tools/bounding.ts)*
- [~] **Approved deferral (maintainer, 2026-10-22). A structured result's summary does not read a private-key
  marker split by a line break or tab.** *Unchanged from base; found by the author after round 9.*
  `boundForModel({ a: '<BEGIN marker>\nMIIE…\n-----END RSA PRIVATE\nKEY-----' })` shows the block in its summary,
  while the same text as a string result is `[redacted]`: JSON escapes the line break or tab, so the wrapped-marker
  patterns, which read raw whitespace, see none; more than one space still collapses in the summary's one-line
  pass. built-in-tools.md names the limit. **Re-check:** read the wrapped markers in `escapedSeparatorView` as well
  (`visitEscapedSeparators`). *(packages/core/src/tools/bounding.ts)*
- [~] **Approved deferral (round cap, 2026-10-21). A summary reads a wrapped private-key marker only within its
  whitespace bounds.** *Medium, regression against base.* *(round 10, R10-SCRUB-1)*
  `boundForModel('PRIVATE_KEY=-----BEGIN PRIVATE KEY-----\nMIIE…\n-----END PRIVATE\n        KEY-----')` shows the
  body in its summary, which base masked: the wrapped patterns take one to eight whitespace characters between
  `PRIVATE` and `KEY` and up to 40 characters of type words, and the key's unquoted value takes the BEGIN marker
  before the one-line pass can pair the block. A line break with seven or more spaces of indentation in CRLF text,
  nine tabs and a 31-column hanging indent leak the same way. built-in-tools.md names the bound. **Re-check:** let
  each whitespace run grow as one simple quantifier (`PRIVATE\s+KEY`, type words separated by `\s+` with a bounded
  word count) under the admitted-size case deadline, and add summary tests with nine or more whitespace characters
  behind a key prefix. *(medium · packages/core/src/tools/bounding.ts `visitPemBlocks`)*
- [~] **Approved deferral (round cap, 2026-10-21). A U+E000 in a structured result brings back walk-first masking
  in its summary.** *Medium, regression against base.* *(round 10, R10-SCRUB-2, INT-R10-1 and PR95-R10-SEC-1)*
  `boundForModel({ icon: ' ok', private_key: '<BEGIN marker>\nMIIEAAAAfirst', rest: 'MIIEBBBBsecond\n<END marker>' })`
  shows the second half of the body and the END marker in its summary; `{ argv: ['mysql', "--password='correct",
  'horse', "battery'"], icon: '' }` shows `horse` and `battery'`. The summary marks each whole-masked value with
  a U+E000 placeholder and, when the result's JSON already holds that character, falls back to the walk's masks
  applied before the text rules. A planted character or a glyph (a Nerd Font icon) is enough. built-in-tools.md
  names the limit. **Re-check:** pick a placeholder that the result's JSON does not hold (an unused private-use code
  point or a nonce) so that the unwalked reading always runs, and add tests with U+E000 beside a cross-member PEM
  block and an argv password. *(medium · packages/core/src/tools/bounding.ts `structuredSummaryText`)*
- [~] **Approved deferral (round cap, 2026-10-21). A private-key block ends at its first END marker even where
  another rule's match is glued to it.** *Medium, regression against base since `b89ac62e`.* *(round 10,
  R10-SCRUB-3)* `redactSecretShapedText("api_key='x Wsecret12 -----BEGIN RSA PRIVATE KEY-----' ?sig=<24 a>-----END RSA PRIVATE KEY-----")`
  is `api_key='x Wsecret12 [redacted]` (base: `[redacted] ?sig=[redacted] RSA PRIVATE KEY-----`), and
  `'<BEGIN marker>\n?s=<26 characters><END marker>W<END marker>'` leaves `W<END marker>`, which base masked; base's
  rules ran in turn, so the glued match erased the marker. built-in-tools.md names the relaxation. **Re-check:** end
  a block only at an END marker that no other rule's match is glued to, or read a value's closing quote inside a
  PEM range as closing. *(medium · packages/core/src/tools/bounding.ts `visitPemBlocks`, `visitSecretKeyValues`)*
- [~] **Approved deferral (round cap, 2026-10-21). Whitespace inside a wrapped marker's type words has no killing
  test.** *Medium, test gap.* *(round 10, TST-R10-1)* Changing either wrapped pattern's type class
  `[A-Z0-9\s]{0,40}` to `[A-Z0-9 ]{0,40}` leaves every bounding case passing, while the summary of
  `PRIVATE_KEY=-----BEGIN RSA\nPRIVATE KEY-----\nMIIE…\n-----END RSA PRIVATE KEY-----`, or of the same split in the
  END marker, then shows the body. **Re-check:** add both inputs to `reads a private-key marker that a line break, a
  tab or a doubled space splits in a summary` and run both class mutants.
  *(medium · packages/core/src/tools/bounding.test.ts)*
- [~] **Approved deferral (round cap, 2026-10-21). The summary's no-throw handling of a whole-masked value with no
  JSON form has no killing test.** *Low, test gap.* *(round 10, TST-R10-2)* With `jsonValue` reduced to
  `return JSON.stringify(value);`, `boundForModel({ password: 10n, ok: 1 })` and
  `boundForModel(['--password', 10n, 'x'])` reject and every test still passes; the existing no-JSON-form test holds
  no credential key. **Re-check:** add both inputs (summaries `{"[redacted],"ok":1}` and
  `["--password","[redacted]","x"]`) and run the mutant. *(low · packages/core/src/tools/bounding.test.ts)*
- [~] **Approved deferral (maintainer, 2026-10-22). The journal projection of JSON text keeps a value whose escaped
  opening quote an earlier mask took.** *Unchanged from base; the journal half of GEN-R10-1, whose summary half is
  corrected.* `redactSecretShapedText(JSON.stringify({ stdout: 'DATABASE_URL=postgres://db.example.com/app?sslmode=require\nPOSTGRES_PASSWORD="<v>"\n' }))`
  shows `<v>`: the query value runs on through the JSON-escaped line break and the next line's key and takes the
  backslash of the value's escaped quote. A summary opens such a value where that mask keeps its backslashes; the
  journal does not, so `v5:` digests do not change, and a test pins that. **Re-check:** drop the `throughCloser`
  gate of the kept opening in `visitSecretKeyValues`, with the compatibility review of
  [effect-journal.md](../reference/shared-core/effect-journal.md#11-secrets-what-a-row-may-hold) §11.
  *(packages/core/src/tools/bounding.ts)*

## Wave 3 Step 9a.1 — recorded low findings (2026-10-24)

[Closed findings](deferred-tasks-history.md#wave-3-step-9a1--recorded-low-findings-2026-10-24--december-sweep)

The internal rigor pass over Step 9a.1 at `1f247772`, run before its round 13 under the
[2026-10-23 acceptance amendment](phases/phase-2.5.5-hardening-and-remediation.md#wave-3-step-9a1-implementation-checkpoint--2026-10-22),
corrected every verified code defect and test gap it could close inside the increment. These low findings are
recorded instead: each needs a change of scope (a new CI leg, a refactor of a Step 7b script) or concerns a
local-only path no claim covers. **Trigger for every entry:** the next change to the file it names, or a
real run that shows the shape.

- [~] **The local consumer installs under the shared temporary directory.** *Low, unchanged since Step 7b.*
  *(rigor pass, SEC-1/PLAT-6)* `consume.mjs` installs the packed CLI under `mkdtemp(tmpdir())`, so the
  installed CLI's optional bare requires (for example `ws`'s `require('bufferutil')`, loaded by the
  `provider list` smoke case) fall through to `<tmpdir>/node_modules`, which another local user can create on
  a POSIX host with a shared `/tmp`. CI runners are single-tenant and macOS's per-user temporary directory is
  not shared; packaging.md names the limit. **Re-check:** install under a per-user parent no other user can
  write (for example a 0700 directory in the user's cache directory), with a test that plants
  `<temporary>/node_modules/bufferutil` and shows it never runs, as round 10's corepack test does.
  *(low · tools/cli-package/consume.mjs)*
- [~] **An interrupt during the consumer's publication leaves its receipt.** *Low.* *(rigor pass, PLAT-4)*
  `publish()` runs inside `completeConsumer`'s interrupt scope, and the interrupt path removes the fixtures,
  smoke roots and installation but not `installed-consumer.json`, so a consumer interrupted while publishing
  exits 130 beside a success receipt (the producer empties its artifact directory in the same case). A later
  local run into the same report directory then fails on the `wx` write; CI uploads only on success.
  **Re-check:** write the receipt under a temporary name and rename it after the interrupt scope returns, or
  retract it on the interrupt path, with a test that interrupts during `publish`.
  *(low · tools/cli-package/consumer-lifetime.mjs)*
- [~] **Two producers can share one artifact directory.** *Nit.* *(rigor pass, PLAT-9)* Both pass the
  emptiness check (`mkdirSync` recursive plus `readdirSync`), so one seal can read the other's tarball. It
  needs user error: the local check always uses a fresh root. **Re-check:** require that the directory does
  not exist yet and create it without `recursive`, or take an exclusive lock file first.
  *(nit · tools/cli-package/produce.mjs)* *Re-checked in Step 9a.2a (2026-10-24), which changed
  `produce.mjs` to add the symbolication work directory and the producer-Node refusal, which runs before the
  emptiness check: unchanged, still needs user error.*
- [~] **The consumer's and the smoke worker's composition has no node test.** *Low, unchanged since Step 7b.*
  *(rigor pass, F6 and F7)* `consume.mjs` hands `completeConsumer` the `supportRoot` that
  `runInstalledSmoke` uses and gives the local source lookup `isolatedGitEnvironment()`, and the worker picks
  its `node_modules` owner with `installedModulesOwner` and its root with `createInstalledSmokeRoot`; each
  line can be changed wrongly without a node test failing, and a CI consumer, never interrupted, would not
  notice a wrong `supportRoot`. The helpers themselves are tested. **Re-check:** export the consumer's
  composition with ports, as `produce.mjs` is, and assert that one `supportRoot` binding reaches both calls and
  that the Git call's environment equals `isolatedGitEnvironment()`.
  *(low · tools/cli-package/consume.mjs, tools/cli-package/smoke/worker.mjs)* †
- [~] **The Windows interrupt, deadline and mode branches are not exercised.** *Low.* *(rigor pass, F14 and
  MCG-9)* `stopLiveCommands`' taskkill path, `runCommand`'s ungrouped deadline, `forwardInterrupts`' skip of
  ungrouped children, `stopBoundedChildren`'s fallback and the inventory's `not-observable-windows` mode
  evidence run only on Windows, and `pnpm test:acceptance-tools` runs only on Linux; packaging.md says so.
  **Re-check:** a Windows leg of the interrupt-free lifecycle checks (a stage past its deadline is killed at
  once with `graceMs > 0`) and of `tools/bundle-closure/closure.test.mjs`.
  *(low · tools/cli-package/process.mjs, tools/cli-bootstrap/process.mjs, tools/bundle-closure/inventory.mjs)* †

Round 13, the acceptance round at `cf97b7f1` (no blocker, high or medium finding; security sitting clean),
reported ten verified findings, six of them distinct. Under the 2026-10-23 bar they are recorded here; the
documentation-only ones were also corrected in the acceptance commit, which changes no code.

- [~] **`forwardInterrupts`' group-wide forwarding has no test.** *Low.* *(round 13, TCA-9A1-R13-1)*
  `forwardInterrupts` sends the signal to each child's process group (`process.kill(-child.pid, signal)`), as
  its docblock says, but changing it to `process.kill(child.pid, signal)` passes `process.test.mjs` and
  `check.test.mjs`: the forwarding test checks only the leader's own marker. Every stage child today is
  detached into its own group, so the real composition behaves the same. **Re-check:** in the forwarding
  harness, have the detached child start a non-detached grandchild in its group that writes a marker on
  SIGINT, and assert both markers. *(low · tools/cli-package/process.mjs)*
- [~] **A rule that lowers the exit code would let the guard exit 0.** *Nit, code half.* *(round 13,
  CRIT-9A1-R13-N1)* `release-guard.mjs` sets `process.exitCode = 1` once, so a rule that set
  `process.exitCode = 0` or called `process.exit(0)` would make the publish guard exit 0; today's rule always
  throws, and the guarantee that no way of invoking the guard skips the refusal holds. The wording that said
  the entry point "exits 1" is corrected. **Re-check:** when Step 9d replaces the rule, re-assert the code before
  the final line and keep it with an `exit` listener, with a test for each variant.
  *(nit · tools/cli-package/release-guard.mjs)* †

Observed in 9a.1's push CI and its preflight for 9a.2 (2026-10-24):

- [~] **A migration-running database test lacks the explicit timeout its siblings carry.** *Low.* *(author,
  push CI run 40050981969)* In `packages/db/src/session-effect-turns.test.ts`, the parametrized case
  `refuses issuance inside an outer %s transaction before any key can escape a rollback` runs every migration
  per case under vitest's default 5 s, while its siblings that migrate pass `30_000`; on the advisory Windows
  runner the `exclusive` case took 7.7 s and failed. 9a.1 changed no database source. The advisory Windows job
  failed 6 times in the last 40 CI runs, each a default 5 s timeout on a different SQLite- or
  process-heavy test (`fs-workspace-admission`, `concurrency.e2e`, the runner-abort ownership case and this
  one); the job was advisory then and every required job passed. **Since 2026-11-04 the Windows job is a required
  check** (the PR #96 review ruling), so such a timeout now blocks a merge; it has been green for 14 consecutive runs
  since 2026-10-25 (D64 round 2 on the PR #96 correction). **Re-check:** measure the failure's cause and rate before
  changing a bound, then give the case its siblings' `30_000` and review the other three tests' bounds against the
  Windows runner, when the file is next edited or the Windows job next fails on any run. *(low ·
  packages/db/src/session-effect-turns.test.ts)*
- [~] **`--verbose` never prints a real stack.** *Low, for Step 10a.* *(9a.2 preflight)*
  `apps/cli/src/process/render-user-facing.ts` (`ownErrorStack`) prints a stack only when `stack` is an own
  data property, but V8 defines a real error's `stack` as an accessor (get/set), so a thrown `Error` prints
  nothing under `--verbose`; `render-error.test.ts` constructs a data `stack`, so the tests pass. Step 10a
  replaces this raw-stack branch (row 10a). **Re-check:** the replacement prints a real error's frames, tested
  with a thrown `Error` rather than a constructed property. *(low · apps/cli/src/process/render-user-facing.ts)*

## Wave 3 Step 9a.2a — recorded low findings (2026-10-24)

The internal rigor pass over Step 9a.2a at `1ab4c134`, run before its first review round under the
[2026-10-23 acceptance amendment](phases/phase-2.5.5-hardening-and-remediation.md#wave-3-step-9a1-implementation-checkpoint--2026-10-22),
corrected both high findings, every medium one and every low or nit it could close inside the increment
([checkpoint](phases/phase-2.5.5-hardening-and-remediation.md#wave-3-step-9a2a-implementation-checkpoint--2026-10-24)).
These are recorded instead. **Trigger for every entry:** the next change to the file it names, or a real run
that shows the shape.

- [~] **The symbolication child is not sandboxed.** *Low; a named limit.* *(rigor pass, SEC-9A2A-2)*
  `captureFrames` runs the candidate CLI's runtime import closure — packages that before 9a.2a ran only in the
  consumer jobs — as the producer's user, with network access, in the job whose sibling `staging` directory
  holds the private maps and manifest. Its isolated environment and owner-only work directory confine it,
  and, within the capture process only, the refusal of any module outside the candidate and the refused
  keyring and native addons (added after review round 1); a thread or subprocess the candidate started
  without the preload (an eval Worker, a `node -e` child) would have none of them, and `relavium import`
  starts none, though nothing enforces that or that it stays offline. packaging.md names the limit.
  **Re-check:** when Step 9b designs the custody job, run the capture child and every descendant under an
  OS sandbox or a separate user that cannot read `staging`. *(low · tools/cli-package/symbolicate.mjs)*
  *Re-checked after rounds 1 and 2 (2026-10-24): the module confinement narrows the limit; the record and
  packaging.md now say the refusals are in-process only.* *Re-recorded 2026-10-25 (Step 9b preflight
  decisions): Step 9b adds a library and synthetic controls and designs no custody job, so the trigger moves
  to Step 9d, which designs the release job.* †
- [~] **Two packs of one source can differ in the packed manifest's key order.** *Low, for Step 9c.* *(rigor
  pass, integration lens)* Two productions of the same tree packed the five `@relavium/*` `devDependencies`,
  which pnpm rewrites from `workspace:*` to versions at pack time, in different orders (`core, llm, shared,
  mcp, db` and `core, db, shared, llm, mcp`; the source order is alphabetical). Every other tarball entry was
  byte-equal and the sorted contents agree, but the two tarballs' SHA-256 differ (`84065f84…` and
  `d0f5b8da…`). The package-test receipt binds the one tarball it inspected, so nothing is wrong today; a
  release candidate simply cannot be rebuilt to the same digest. **Re-check:** in Step 9c's no-rebuild rules,
  never compare a rebuilt digest, or make the published manifest's key order deterministic, with a test that
  packs twice and compares the digests. *(low · tools/cli-package/prepack.mjs and pnpm's pack step)*

Round 3, the acceptance round at `a92a7602` (no blocker, high or medium finding and no regression; the security
sitting, plan, correctness and integration lenses and the critic clean), reported three verified findings. The
wording nit is corrected in the acceptance commit, which changes no code (the PLAT-9 re-check note above now
names both `produce.mjs` changes, INT-9A2A-R3-1); the two test gaps are recorded here.

- [~] **Symbolication's three read bounds have no test.** *Low.* *(round 3, TCA-9A2A-R3-1)* `symbolicate.mjs`
  reads the dirty source copy under 8 MiB (`readSourceRevision`), the staged map under 16 MiB (`mapsOf`) and
  each re-hashed frame file under 16 MiB; raising all three tenfold leaves `symbolicate.test.mjs` passing. It is
  defense in depth: the manifest step reads the same maps and sources under the same bounds, and every file is
  bound by digest. **Re-check:** one case per site, as `manifest.test.mjs`'s bounded reads do — pad the dirty
  copy, the staged map (re-recording its manifest digest) and a dist chunk (re-sealing) one byte past the bound
  and expect a refusal before any digest comparison — then rerun the three mutants.
  *(low · tools/cli-package/symbolicate.mjs, tools/cli-package/symbolicate.test.mjs)* †
- [~] **No test shows that an injected anchor table is enforced.** *Nit.* *(round 3, TCA-9A2A-R3-2)* A mutant
  that loops over the module's `ANCHORS` instead of the `anchors` argument survives: the only injected table
  that reaches mapping, `[...ANCHORS, ANCHORS[0]]`, repeats a reached anchor. Production uses the default.
  **Re-check:** add an anchor whose source the manifest maps and whose call site resolves in the source revision
  but that no captured frame reaches, and expect `ANCHOR_UNMAPPED`. *(nit · tools/cli-package/symbolicate.test.mjs)* †

## Wave 3 Step 9a.2b — recorded low findings (2026-10-24)

The internal rigor pass over Step 9a.2b at `77ee5d0a`, run before its first review round under the
2026-10-23 acceptance amendment, corrected its high finding, every medium one and the lows it could close
inside the increment
([checkpoint](phases/phase-2.5.5-hardening-and-remediation.md#wave-3-step-9a2b-implementation-checkpoint--2026-10-24)).
These are recorded instead. **Trigger for every entry:** the next change to the file it names, or Step 9d
for the two release entries.

- [~] **The runner's cleanup and its copies' placement have no test.** *Low.* *(rigor pass, F5)* Removing
  `runMapControls`' removal of its own temporary root, or moving a control's copies out of the staging, passes
  every test; the real runner shows the placement, but nothing asserts it. **Re-check:** a test that runs the
  runner's composition with recording ports (as `produce.test.mjs` does) and asserts every `scratch` path lies
  under the staging and the temporary root is gone afterwards. *(low · tools/cli-package/map-controls-core.mjs)* †
- [~] **An interrupted runner can leave its own temporary directory.** *Low.* *(rigor pass, PLAT-9A2B-6 =
  SEC-9a2b-5 = INT-2; round 2, CRIT-9A2B-R2-1)* The producer's interrupt handler empties the artifact directory and
  exits, so `runMapControls`' `finally` never removes `relavium-map-controls-*/artifact`; and an interrupt after
  `producePackage` returned, during the final identity check, leaves the baseline public tarball and its
  `package_test` receipt in it. Nothing private.
  **Re-check:** remove the runner's root from the interrupt path too (for example with `exitOnInterrupt` around
  the run), with an interrupt test. *(low · tools/cli-package/map-controls-core.mjs)* †
- [~] **The runner's own self-check refusals have no test.** *Low.* *(rigor pass, CRIT-9A2B-2)*
  `PACKED_CLI_MAP_CONTROL_CHECKOUT_CHANGED`, `_RESTORE`, `_NO_ANCHOR_CHUNK`, `_TARGET`, `_KIND` and `_ORIGIN` are
  checked only by reading and, for the target and kind checks, by a runner mutation run. **Re-check:** unit
  tests that drive each refusal through the runner's composition with stubbed ports. *(low ·
  tools/cli-package/map-controls-core.mjs)* †
- [~] **Release artifacts are not bound to a successful `ci` run at their commit.** *Medium, for Step 9d.*
  *(rigor pass, PLAT-9A2B-2 = CLM-9A2B-4 = INT-1)* A release dispatch with `allow_off_main`, or of an intermediate
  commit, writes a `package_test` receipt at a commit no `ci` run (so no map-controls run) ever covered;
  packaging.md now says the mode is a claim and when it is backed, and the interim guard refuses every such
  artifact. **Re-check:** Step 9d's release graph or custody validator requires a successful `ci` run (with
  `map-controls`) at exactly the candidate's commit. *(medium · .github/workflows/release.yml)*
- [~] **The release pack job keeps its `pnpm` dependency cache.** *Low, for Step 9d.* *(rigor pass,
  CLM-9A2B-8)* `release.yml`'s pack job sets `cache: pnpm` while `ci.yml`'s `pack-cli` and `map-controls` refuse
  it; the store holds only content-addressed public registry packages, which packaging.md permits, so no map
  can enter it. **Re-check:** when Step 9d rebuilds the release graph, drop the cache or record why the release
  pack keeps it. *(low · .github/workflows/release.yml)*

Round 2, the acceptance round at `0f73c253` (no blocker, high or medium finding and no regression; the plan and
correctness lenses clean, the security sitting one low), reported seven verified findings. The plan's increment
count, the freshness line and the interrupted-runner wording are corrected in the acceptance commit, which changes
no code (INT-9A2B-R2-1, INT-9A2B-R2-2, CRIT-9A2B-R2-1, the last also amending the entry above); these are recorded.

- [~] **The workflow-level environment of the map-controls job is not pinned.** *Low.* *(round 2, SEC-9A2B-R2-1 =
  TCA-9A2B-R2-3)* `checkMapControls` pins the job's own `env` but not ci.yml's top-level `env`, which every job
  inherits, nor a job `container` or `services` key; a workflow-wide `NODE_OPTIONS` preload or a secret would reach
  the controls step with every pin passing. **Re-check:** pin `Object.keys(workflow.env)` to the two Turbo keys the
  job overrides, assert `job.container` and `job.services` are undefined, and add the negative cases.
  *(low · tools/ci/require-packed-cli.test.mjs)* †
- [~] **A narrowed set of anchor-bearing chunks goes unnoticed.** *Low.* *(round 2, TCA-9A2B-R2-1)* The verdict
  derives the per-chunk ids from the runner's own chunk count, required only to be at least one, so a regression
  that drops a chunk (for example `.slice(0, 1)` on the derivation) leaves the runner green with 21 controls.
  **Re-check:** derive the expected count independently — every ANCHORS source covered by at least one controlled
  chunk — or test the composition with recording ports. *(low · tools/cli-package/map-controls-core.mjs)* †
- [~] **Removing a refused control build's `dist` has no test.** *Low.* *(round 2, TCA-9A2B-R2-2)* Deleting the
  `rmSync` in `pack()` passes everything; the bundler's maps would stay in the candidate's `dist` (inside the
  producer's owner-only root) until the next build. **Re-check:** with the composition test of the F5 entry, assert
  `dist` holds no `.map` file after each refused control build. *(low · tools/cli-package/map-controls-core.mjs)* †

## Wave 3 Step 9b.1 — named limits (2026-10-25)

Recorded with the Step 9b.1 implementation
([checkpoint](phases/phase-2.5.5-hardening-and-remediation.md#wave-3-step-9b1-implementation-checkpoint--2026-10-25)).
**Trigger for every entry:** the next change to the file it names, or a release producer on that platform.

- [~] **The custody tests do not run on Windows, and `encryptOnce` refuses there.** *Low; a named limit.*
  No Windows job runs `test:acceptance-tools`; the `gpg` on the Windows image's PATH is Git for Windows'
  MSYS2 build in `usr\bin`, and MSYS2's own GnuPG under `C:\msys64` is installed off PATH, neither exercised
  here, and the tests use POSIX process and permission tools (`ps`,
  owner-only modes), so `docs/runbooks/local-dev-setup.md` sends Windows developers to WSL. Windows modes
  say nothing about access and no ACL check exists, so since round 2 (SEC-9B1-R2-2) no private root
  qualifies there and every encryption refuses `PRIVATE_ROOT` before any GnuPG call. **Re-check:** before
  a release producer runs on Windows, add an ACL-based owner-only check for the private root and its work
  directory, then run the custody tests on that runner and record which of the two `gpg.exe` builds `resolveGpg` selects
  and whether its Windows path handling and gpgconf's line ending pass. *(low ·
  tools/cli-package/custody.mjs, tools/cli-package/gnupg.mjs)*
- [~] **An interrupted custody test run can leave its ephemeral key home.** *Low; test-only.* *(rigor pass,
  SEC-9B1-PS-2)* `gpg-fixture.mjs` removes the round-trip key's home, its synthetic secret export and its
  agent in `after()`, which a SIGINT to `node --test` skips: the `rg-*` and `rge-*` directories under the
  temporary directory and an orphaned `gpg-agent` remain. The key is synthetic and never decrypts a
  product archive. **Re-check:** stop the agent and remove both directories from a process exit hook as
  well. *(low · tools/cli-package/gpg-fixture.mjs)*
- [~] **The pre-check counts only the keys GnuPG lists.** *Low; fail-closed.* *(rigor pass, SEC-9B1-PS-5)*
  `--show-keys` omits a key an import would reject, for example one whose user ID packet was removed, so a
  recipient file holding such a key before the pinned one passes the one-key rule. GnuPG then encrypts to
  the first key in the file and refuses it, and `KEY_CONSIDERED` and the recipient check refuse any other
  outcome, so nothing is published. **Re-check:** count primary-key packets independently of import
  filtering if a recipient file is ever produced by anything but `gpg --export`. *(low ·
  tools/cli-package/custody.mjs)*
- [~] **Secret material GnuPG neither lists nor reads is admitted.** *Low; round 1, R1-COR-2.* A binary
  secret key appended after the armored public block is ignored by GnuPG's listing and encryption, so the
  pre-check admits the file and the ciphertext is published. The secret stays in the recipient file and
  never reaches the ciphertext, the record or a log. **Re-check:** refuse any byte after the armored public
  block's end line (or any secret-key packet tag in a packet walk) if recipient files are ever produced by
  anything but `gpg --armor --export`. *(low · tools/cli-package/custody.mjs)*
- [~] **The atomic publish has no fault-injection test.** *Low; round 1, T-9B1-R1-3.* `publish` writes a
  temporary sibling and hard-links it to the final name; writing the final name directly also passes every
  test, because no test makes the write fail midway. **Re-check:** inject a write failure (a full
  filesystem or a writer port) and assert no file exists under the final name afterwards. *(low ·
  tools/cli-package/custody.mjs)*
- [~] **The GnuPG 2.2.8 floor is enforced, never exercised.** *Low; a named limit.* The version check
  refuses an older GnuPG, but the tests ran only on 2.5.21 (local) and 2.4.4 (Ubuntu 24.04), so neither
  encryption nor the `gpg -d | tar -x` recovery is proven on 2.2.8. **Re-check:** run the custody tests
  against GnuPG 2.2.8 (for example in a container that ships it) before a recovery runbook names that
  version. *(low · tools/cli-package/gnupg.mjs)*

## Wave 3 Step 9b.1 — recorded low findings (2026-10-25)

Recorded with the Step 9b.1 acceptance after round 4
([acceptance](phases/phase-2.5.5-hardening-and-remediation.md#wave-3-step-9b1-acceptance--2026-10-25)).
**Trigger for every entry:** the next change to the file it names, or Step 9d's release integration.

- [~] **A temporary sibling that cannot be removed after the link reports `UNEXPECTED`.** *Low; round 4,
  COR-9B1-R4-1.* `publish` removes its `.partial` sibling in a `finally`. If that removal fails (`EACCES`,
  `EROFS`, `EIO`) after `linkSync` succeeded, `encryptOnce` refuses `UNEXPECTED` with no record although the
  ciphertext is published; the sibling, ciphertext only and never plaintext, stays beside it, and a retry
  refuses `ALREADY_ENCRYPTED`. Example: make the destination 0500 right after the link. **Re-check:** make the
  removal best-effort once the link succeeded, or refuse with a code that says the ciphertext was published, and
  inject that failure in a test alongside T-9B1-R1-3's. *(low · tools/cli-package/custody.mjs)*
- [~] **No test pins the metafile's 4 MiB bound.** *Low; round 4, T-9B1-R4-1.* The container's record-bound
  tests pad from `RECORD_BYTES` itself, so changing `'metafile-esm.json'` to 8 MiB passes every test while the
  contract says 4 MiB; `manifest.test.mjs` pins the other two values. The container and `seal.mjs` share the
  constant, so every record still stays within its reader's bound. **Re-check:** assert `RECORD_BYTES`'s literal
  values, or pad the metafile to a literal 4 MiB plus one byte. *(low · tools/cli-package/manifest.mjs)* †
- [~] **No test builds the container from a real finalizer's staging.** *Low; round 4, INT-9B1-R4-1.* The
  container requires the finalizer record's exact key sets, but every container and custody test uses
  `candidate-fixture.mjs`'s hand-written record and a stub metafile. A field added to `finalize.mjs`'s record
  would pass every gate and refuse `CONTAINER_RECORD` on every real staging. A reviewer's probe built,
  encrypted, decrypted and extracted a real production's staging at `147c2788` without a refusal. **Re-check:**
  build and read back the container once from a real production's sealed staging (map-controls' seal port holds
  one), or pin the record's key set in `finalize.test.mjs`; at the latest in Step 9d. *(low ·
  tools/cli-package/container.mjs, tools/cli-package/finalize.mjs)* †
- [~] **The overlap check misses containment through a bind mount.** *Low; round 4, CRIT-9B1-R4-1.* `within`
  compares device and inode along each path's own ancestors. It catches one directory reached by two spellings
  (a case-insensitive variant, or a bind mount of exactly that directory), but not a root that is a bind mount
  of a directory inside the destination, or the reverse: the work directory and its plaintext then sit inside
  the destination's tree while GnuPG runs. A bind mount needs privileges to set up. The acceptance commit
  narrows the contract's sentence; `custody.mjs`'s comment still says a bind mount can give one directory two
  spellings, without the limit. **Re-check:** in Step 9d, create the root and destination as fresh sibling
  directories of the job, or compare against the mount table, before relying on the refusal; narrow the comment
  on the next change to `custody.mjs`. *(low · tools/cli-package/custody.mjs)*

## Wave 3 Step 9b.2 — named limits and handoffs (2026-10-25)

Recorded with the Step 9b.2 implementation
([decisions](phases/phase-2.5.5-hardening-and-remediation.md#wave-3-step-9b2-preflight-decisions--2026-10-25)).
The release modules are library code with synthetic controls only: nothing outside their tests calls them.
**Trigger for every entry:** Step 9d's release integration, or the next change to the file it names.

- [~] **An orphaned ciphertext can never be sealed.** *Low; a named limit.* Only a record the gate returned in
  the same process seals, so a ciphertext whose seal never succeeds before its process exits — after a crash, or
  a refusal on an input the gate does not check, such as a malformed origin or an entry added to the
  destination after encryption — is named by no record. The gate refuses a linked or unresolvable destination,
  any entry but the tarball and a different tarball before encrypting, which removes the likeliest causes. The candidate then needs manual recovery
  (packaging.md's missing-asset state); it is never re-encrypted. **Re-check:** in Step 9c's reservation
  states, classify such a directory as incomplete and route it to manual recovery. *(low ·
  tools/cli-package/release-custody.mjs)*
- [~] **Reuse cannot re-check the ciphertext's recipients.** *Low; a named limit.* `verifyRetainedCandidate`
  binds each asset's size and SHA-256 to the receipt, and the receipt's recipient to the expected history, but
  re-reading the ciphertext's public-key packets (`ENC_TO`) needs GnuPG, which reuse never calls. The digest
  ties the bytes to the ones the sealer re-read after encryption checked their single recipient. **Re-check:**
  if a retained ciphertext can ever come from anything but the sealer, verify its recipients with the isolated
  runner before reuse. *(low · tools/cli-package/release-binding.mjs)*
- [~] **A sibling left after the receipt's link keeps the candidate from reuse.** *Low; a named limit (rigor
  pass, SIT-9B2-6).* When the sealer cannot remove its `.partial` sibling after the link, the receipt is
  published and the seal succeeds, but `verifyRetainedCandidate` admits exactly three entries and refuses
  `CANDIDATE_ENTRIES` until the sibling is removed by hand; a test pins that state. **Re-check:** in Step 9c's
  state classification, report such a directory as sealed with a stray sibling. *(low ·
  tools/cli-package/release-custody.mjs)*
- [~] **The fixture denylist covers only the fingerprints the fixtures' pins file lists.** *Low; a named limit
  (rigor pass, CLAIM-9B2-2).* `two-encryption-subkeys.asc` carries a second encryption subkey,
  `7BC68AC7D2944C2AB3240A521D784594073951D5`, that `custody-fixtures/pins.json` does not list, so a production
  history naming it would load. The loader reads no key material (it makes no GnuPG call), and encrypting to it
  would still need its armored key in the committed recipient file. **Re-check:** list every committed fixture
  fingerprint in the denylist when the fixtures are next generated. *(low · tools/cli-package/release-recipient.mjs)*
- [~] **`encryptOnce` called directly follows a link spelled with a trailing separator.** *Low; a named limit
  (round 2, COR-R2-2).* 9b.1's `plainDirectory` and `privateDirectory` lstat the path as given, and `lstat('link/')`
  follows the link, so a direct caller of `encryptOnce` can encrypt into a linked destination or use a linked
  private root. The release gate requires both paths in normalized absolute form and refuses a link itself, so
  no release path reaches this; nothing outside the gate and the tests calls `encryptOnce`. **Re-check:** on the
  next change to `custody.mjs`, require normalized absolute paths there too. *(low · tools/cli-package/custody.mjs)*
- [~] **The release entry points accept the test ports.** *Low; a named limit (round 1, SIT-R1-5).*
  `encryptCandidate` forwards `encryptOnce`'s `run` and `gpg` ports and `sealReleaseBinding` takes a `write`
  port, in production scope too, so an in-process caller could replace GnuPG and defeat its checks. Like the
  brand, the ports guard against an honest mistake, not hostile code in the same process. **Re-check:** in Step
  9d, call both without ports from the release job and add a permanent control that no product call passes
  them. *(low · tools/cli-package/release-custody.mjs)*
- [~] **The release modules do not run on Windows.** *Low; a named limit.* Like the 9b.1 tests, the release
  tests run only in `test:acceptance-tools`, which no Windows job runs; `encryptCandidate` refuses there
  through `encryptOnce`'s `PRIVATE_ROOT`, while reuse is platform-neutral but unexercised. **Re-check:** with
  the 9b.1 Windows limit. *(low · tools/cli-package/release-binding.mjs)*
- [~] **Step 9d handoffs.** *Scheduled → Step 9d.* Wire `encryptCandidate` and `sealReleaseBinding` into the
  originating job, with the origin from `originFromEnvironment`; bind the receipt's `origin` to the trusted run
  and attempt (on reuse, the original run) and `mapCheck` to a successful `ci` run with the product map
  controls at `source.commit`; derive release smoke's public inventory and package metadata from the
  digest-verified tarball with the package-test inspector; check the production recipient before any
  reservation, so a recipient refusal never leaves an incomplete reservation; if the package-test receipt
  travels beside the tarball, widen the gate's, the sealer's and reuse's directory admission together, since all
  three admit exact entries (round 2, CRIT-9B2-R2-1); replace the interim guard; then update
  `release-scope.test.mjs`'s interim control that no product path or workflow names a release module, keeping
  its permanent controls (the loader takes no argument and its test seam stays out of product code; only the
  gate imports `encryptOnce`); and include `tools/cli-package/custody-fixtures/pins.json` in every checkout
  that loads the production recipient, because the loader reads it as its denylist. The guard test's
  non-canonical `relavium-0.1.1.tgz.gpg` name is corrected with the guard. *(scheduled ·
  tools/cli-package/release-custody.mjs, tools/cli-package/release-guard-core.mjs)*

## Wave 3 Step 9b.2 — recorded low findings (2026-10-26)

Recorded with the Step 9b.2 acceptance after round 4
([acceptance](phases/phase-2.5.5-hardening-and-remediation.md#wave-3-step-9b2-acceptance--2026-10-26)).
**Trigger for every entry:** Step 9d's update of `release-scope.test.mjs` and the release modules, or the next change
to the file it names.

- [~] **The `custody.mjs` control does not decode identity or legacy octal escapes.** *Low; round 4, PLAN-9B2-R4-1,
  COR-R4-2.* `namesFile` decodes `\x`, `\u`, `\u{…}` and percent escapes, but a specifier such as
  `'./custo\dy.mjs'` (an identity escape) or a sloppy-mode octal escape still loads `custody.mjs` unseen. The
  spelling is deliberate, never an honest mistake. **Re-check:** also match a variant with each stray backslash
  removed and octal escapes decoded, or refuse any backslash in a specifier. *(low ·
  tools/cli-package/release-scope.test.mjs)*
- [~] **The static controls skip `tools/lint-fixtures/assert-fence.mjs`.** *Low; round 4, PLAN-9B2-R4-2.* The scan
  treats all of `tools/lint-fixtures/` as test-only, but `assert-fence.mjs` is CI tooling (`pnpm lint:fence-check`), so
  a `custody.mjs`, fixture or test-seam reference there passes the controls. **Re-check:** exempt only the quarantined
  `.ts` fixtures and add the script to the scan's own assertion. *(low · tools/cli-package/release-scope.test.mjs)* †
- [~] **The closure's specifier scan has blind spellings.** *Low; round 4, SIT9B2-R4-L1, COR-R4-3, T-R4-3.* A comment
  between `from` or `import` and the specifier, a specifier containing the other quote character, and computed member
  access such as `process['getBuiltin' + 'Module']` each pass the closure control, which proves reuse starts no
  process. Each spelling is deliberate, and today's closure contains none. **Re-check:** strip comments and tokenize
  string literals properly before scanning, and refuse computed access on `process` in closure files. *(low ·
  tools/cli-package/release-scope.test.mjs)*
- [~] **The loader reads the root by path after its link check.** *Low; round 4, COR-R4-4.* `lstat` then `readdir`
  and the two reads leave a window in which a swapped root is read through a link and branded. Only a committed,
  maintainer-owned directory is read in production. **Re-check:** open the root with `O_DIRECTORY | O_NOFOLLOW` and
  compare its device and inode before and after the reads, as `readOrdinaryFile` does for files. *(low ·
  tools/cli-package/release-recipient.mjs)*
- [~] **Some exact rules have no isolating test.** *Low; round 4, T-R4-1, T-R4-2, T-R4-4.* No history puts its current
  entry before a retired one, so choosing the last entry would pass; the toolchain's prerelease suffix (its character
  set and 64-character bound) and the target's digit count (three admitted, four refused) are unpinned; and a nit:
  the sealed-link case asserts the first link's target, and the non-POSIX fallback of the linked-tarball case removes
  the tarball instead. **Re-check:** add those cases on the next change to the release tests. *(low ·
  tools/cli-package/release-recipient.test.mjs, tools/cli-package/release-binding.test.mjs,
  tools/cli-package/release-custody.test.mjs)*

## PR #96 review — recorded findings and Sonar dispositions (2026-11-04)

[Closed findings](deferred-tasks-history.md#pr-96-review--recorded-findings-and-sonar-dispositions-2026-11-04--december-sweep)

Recorded by the PR #96 review correction. The review's verified high and medium findings and SonarCloud's 27 bugs and
10 vulnerabilities were fixed in that correction; these are the verified lows and the code smells the maintainer
ruled on 2026-11-04 to record rather than refactor now. **Trigger for every entry:** the next change to the file it
names, unless the entry names another.

**Sonar code smells (gate-neutral; maintainability stays A):**

- [~] **Cognitive complexity (`S3776`) in fifteen functions.** *Low.* `packages/core/src/tools/bounding.ts` (five,
  18–38), `packages/llm/src/scrub-secrets.ts:411`, `tools/cli-package/source-map.mjs:47` (35), `map-controls-core.mjs`,
  `release-custody.mjs`, `candidate.mjs`, `release-binding.mjs`, `symbolicate.mjs`, `ustar.mjs`,
  `tools/bundle-closure/closure.mjs` and `inventory.mjs`. Each is security-critical redaction or release tooling, so a
  refactor needs its own mutation sweep and review. *(low · the files named)* †
- [~] **Regex complexity (`S5843`): eight reports on seven patterns.** *Low.* `bounding.ts`'s scheme and key rules
  (the key rule reported twice) and five `scrub-secrets.ts` rules: their "complexity" is the length of a finite name or shape alternation (as the existing
  `NOSONAR` notes say), and each is a causal-control anchor. The three `S5869` reports on `scrub-secrets.ts:138` are
  the `i` flag making `A-Z` and `a-z` overlap, not a duplicate. **Re-check:** split a rule only with its controls.
  *(low · packages/core/src/tools/bounding.ts, packages/llm/src/scrub-secrets.ts)* †
- [~] **`S1994` on the closing-view loop.** *Low.* `bounding.ts`'s backward scan tests `next` but steps `index`; a
  `while` rewrite must keep the step that its `continue` skips. *(low · packages/core/src/tools/bounding.ts)*
- [~] **`S6582` in `media-store-paths.ts` (three).** *Low.* The optional-chain rewrites are equivalent, but the lines
  are filesystem causal-control anchors; change them with those controls. *(low · packages/db/src/media-store-paths.ts)* †

**Redaction:**

The [A4 URL finding](deferred-tasks-history.md#url-credentials) closed before MVP-12.

- [~] **A glued `-pSECRET` (`mysql -uroot -pSecret`) is not masked.** *Low.* A glued `-p` is ambiguous with
  `cp -pR` and `tar -pxf`, so only the separate and `=` spellings are read. *(low · packages/core/src/tools/bounding.ts)*
- [~] **The object-key rule masks count keys such as `max_tokens`.** *Low.* Its plural folding reads `tokens` as
  `token`, so two calls that differ only in `max_tokens` share a journal identity. The argv rule reads words as written
  and does not. *(low · packages/core/src/tools/bounding.ts)*
- [~] **Zero-width characters break the `sk-` and `Bearer` shapes; header names are matched with hyphens only.**
  *Low; verified.* *(low · packages/llm/src/scrub-secrets.ts)* †
- [~] **A model-supplied tool name reaches an error message unmasked and unbounded.** *Low; verified.* *(low ·
  packages/core/src/tools/errors.ts:21)* †
- [~] **Two redaction engines and two fixed-point copies; the parity test compares booleans only.** *Low; verified.*
  *(low · packages/core/src/tools/bounding.ts, packages/llm/src/scrub-secrets.ts)* †
- [~] **Permanent causal controls for this correction's three mechanisms.** *Low.* The credential-flag words, the
  `,`/`/` password reading and the omitted-media bytes are pinned by permanent tests and a manual mutation sweep (every
  mutant killed), not by `check:secrets-mutations` controls. The secrets evidence has about 15 MiB of headroom per
  shard. *(low · tools/secrets-controls/mutations.mjs)* †

**Release, custody and tooling (verified lows):**

- [~] **`isProductionRecipient` accepts seam values; the distinction rests on a grep control.** *(low ·
  tools/cli-package/release-recipient.mjs:52)* Trigger: Step 9d or Wave 4b.
- [~] **A revocation is visible only in the committed recipient snapshot.** *(low · docs/reference/cli/packaging.md)* †
- [~] **`resolveGpg` checks `isFile`, not `X_OK`.** *(low · tools/cli-package/gnupg.mjs:33)*
- [~] **A developer's own `core.excludesFile` directory can let private untracked files into the candidate.** The
  public tarball is not affected; an explicit `RELAVIUM_GIT_EXCLUDES_FILE` naming a directory already fails in Git.
  *(low · tools/cli-package/candidate.mjs)*
- [~] **`prepack.mjs` selects the finalizer by environment variable; `symbolicate.mjs` may load TypeScript from a parent
  directory.** The closure check is equivalent for the first. *(low · tools/cli-package/prepack.mjs:36,
  tools/cli-package/symbolicate.mjs:306)* †
- [~] **`runCommand` does not follow detached grandchildren after a successful exit; `causal-controls` starts a
  detached group without a Ctrl-C handler; the smoke's cleanup can skip its PID kill after a parse error.** *(low ·
  tools/cli-package/process.mjs, tools/causal-controls/, tools/cli-package/smoke/)*
- [~] **`mcp-orphan.e2e` scans the process table by fixture name, which sibling tests share; `vi.waitFor` keeps its
  1-second default.** *(low · packages/mcp)*
- [~] **The case-insensitive custody tests run in no CI job.** *Medium as reviewed, low in practice.* Ubuntu skips
  them and no macOS or Windows job runs `custody.test.mjs`; the local `pnpm run ci` on macOS runs them. A CI lane
  needs a macOS job inside `ci`'s success aggregation. *Re-checked 2026-11-18, still open:* `ci.yml` gained one macOS job
  (`macos-native-metadata`, advisory), but it runs only `fs-macos-metadata.test.ts`; no macOS or Windows job runs `custody.test.mjs`. *(low ·
  tools/cli-package/custody.test.mjs:855, .github/workflows/ci.yml)* †
- [~] **CI no longer runs the real-GnuPG AEAD refusal.** *Low.* *(2026-11-05)* `ubuntu-latest` moved to ubuntu-26.04,
  whose GnuPG reports SEIPDv1 for the AEAD-advertising fixture, so the custody test now reads GnuPG's own status line
  and expects admission there. The real OCB refusal runs only where GnuPG picks OCB (the local `pnpm run ci` on
  macOS); the synthetic status rewrites still cover the refusal logic on every runner, and the test's diagnostic
  says which branch ran. The status line is also the only evidence: a GnuPG that wrote AEAD but reported `2 9` would
  pass both the product and the test. **Re-check:** with the macOS lane above, or a packet-level `gpg
  --list-packets` check of the ciphertext. *(low · tools/cli-package/custody.test.mjs, tools/cli-package/custody.mjs)*

**D64 round 1 on this correction (2026-11-04, at `f25fb83d`).** A cumulative round of four scoped reviewers and a
separate security sitting, with one adversarial verifier per medium-or-higher finding, read the whole correction ([D61
checkpoint](phases/phase-2.5.5-hardening-and-remediation.md#d61-checkpoint--pr-96-merged-2026-11-04)). Its five
confirmed medium findings and the lows in the correction's own code and documents were fixed in the follow-up; these
lows are recorded:

- [~] **The argv rules are program-agnostic, so a value a boolean flag precedes is masked and calls that differ only
  there share one journal identity.** `-u`/`--user` masks any colon-bearing value (`docker run -u app:app`, `date -u
  +%H:%M`, `python -u C:\a.py`), and a boolean flag whose last word names a credential (`--ask-vault-password
  site.yml`) masks the next argument, and the one after it when that is itself a credential flag (round 3); on a crash-resume where the model changes exactly that element, the slot replays
  the committed result instead of refusing. Fix ideas: exclude drive paths and `+` formats from the pair shape, or
  verb-first flags (`ask`, `skip`, `with`, `generate`). Documented in built-in-tools.md and effect-journal.md §11.
  *(low · packages/core/src/tools/bounding.ts · round-1 F3, SEC-5)*
- [~] **Common credential spellings are outside the argv rules:** curl short-option clusters (`-su alice:pw`, `-sSu`,
  `-kualice:pw`), `-U`/`--proxy-user`, `--oauth2-bearer`, `--pass`, `--proxy-pass`, `--tlspassword`, openssl's
  `-passin pass:…` and keytool's `-storepass`/`-keypass`. None is a regression; documented as a limit in
  built-in-tools.md. *(low · packages/core/src/tools/bounding.ts · round-1 F6, SEC-4)*
- [~] **A binary buffer is counted at its `byteLength`, while its JSON form (`{"0":200,…}`) is about nine times
  larger.** The seam refuses the buffer in `tool_result.result`, so the model never receives it, but one under the
  ceiling is settled into the journal at the larger size, and an `ArrayBuffer` (JSON `{}`) is previewed needlessly.
  *(low · packages/core/src/tools/bounding.ts:114 · round-1 F4)*
- [~] **A dispatch result that holds inline media under the ceiling fails the next request:** the seam refuses raw
  media bytes in `tool_result.result` (ADR-0031), and only an over-ceiling result becomes a media-free preview.
  Pre-existing; builtins use the attachment rail. *(low · packages/core/src/tools/registry.ts · round-1 DOC-3)* †
- [~] **The approval preview scrubs the joined command with the text rules only,** so an argv-rule credential masked
  in `toolInput` (`curl -u alice:pw`, `--password pw`) shows verbatim in `agent:approval_requested` and the prompt.
  Pre-existing for `--password`; the correction widened the gap to `-u` and the last-word flags. Build the process
  preview from the argv projection; an approval-path change, so it keeps that path's security sitting. *(low ·
  packages/core/src/tools/registry.ts:963 · round-1 SEC-3)* †

**D64 round 3 (2026-11-04, at `07f653e7`).** One medium finding (round 2's fix let a flag-shaped password show) and a
second claim downgraded to low were fixed by making both readings add masks only; the round's lows were fixed with
them but these:

- [~] **The hash-object answer check `names.length !== batch.paths.length` is equivalent to `<` within one batch:** an
  extra line is compared with the next batch's first file, so only a crafted answer across batches tells the two
  apart, and no test builds one. *(low · tools/cli-package/candidate.mjs:353 · round-3 RT3-1)*

**D64 round 4 (2026-11-05, at `7a12ee6f`).** One medium finding (the `,`/`/` reading skipped a nested URL) and a
downgraded claim (a masked `--flag=value` name shown) were fixed, with the round's lows; recorded with them:

- [~] **Eleven more test cleanups check a process with `alive()` and then kill it**, the race that failed
  `consumer-lifetime.test.mjs` once on the Linux CI (ESRCH when the process exits in between; fixed there in
  `93a8b033`): `tools/cli-bootstrap/witness.test.mjs:488,552`,
  `tools/cli-package/process.test.mjs:252,409,424,495,523,581`, `produce.test.mjs:593,806` and `check.test.mjs:218`.
  Replace each with a kill that ignores ESRCH only. *(low · the files named · round-4 CI-R4-1)* †

**Resolution (maintainer, 2026-11-05).** No fifth round: one careful pass removed the `,`/`/` URL reading, which could
not be shown to only add masks under the repeated projection, and showed the argv rules to be a superset of the base
([D61 checkpoint](phases/phase-2.5.5-hardening-and-remediation.md#d61-checkpoint--pr-96-merged-2026-11-04)). The
earlier cases are in [history](deferred-tasks-history.md#pr-96-review--recorded-findings-and-sonar-dispositions-2026-11-04--december-sweep). See [A4](deferred-tasks-history.md#url-credentials).

**The review's unverified first-pass lows, triaged at `f25fb83d` (2026-11-04).** Two agents checked all 86 against the
merged head: 81 still hold (78 entries below once duplicates merge), R1a-06 was fixed by `e8121aa4`, R1a-04 and R9a-05
are entries above, and R6-04 and R7-12 were refuted. Line numbers are at `f25fb83d`. The two roadmap lows the review
named without entries were R12b-03 (DONE entries whose bodies described the open state: four, and three more the D64 round 2 found) and R12b-04 (entries the
MVP pulled without an annotation); both were fixed on 2026-11-04.

*Release, custody and packaging tooling:*

- [~] `gnupg.mjs`'s header says no gpg call does key discovery. Only encryptArgs passes `--no-encrypt-to`,
  `--no-auto-key-locate` and `--no-auto-key-retrieve`. The version, `--show-keys` and recipient-listing calls use
  `isolated()` without those flags, and `gnupg.test.mjs` asserts the three flags for encryption only. *(low ·
  tools/cli-package/gnupg.mjs:67 · first-pass R1a-01)*
- [~] encryptOnce in `custody.mjs` publishes the bytes from its first read of `ciphertext.gpg`, but GnuPG lists the
  recipients of the file at that path, and the later byte-equality check cannot prove the listed file was those bytes:
  a same-user swap restored before the second read passes. Listing a private copy of the verified bytes, as the
  recipient path does, closes it. *(low · tools/cli-package/custody.mjs:384 · first-pass R1a-03)*
- [~] The end-to-end secret-key refusal in `custody.test.mjs` uses an armored secret export, which `custody.mjs`
  refuses by a byte check before any GnuPG call. The sec/ssb colon branch is tested only with synthetic records, and
  no test gives real GnuPG a standalone binary secret export. *(low · tools/cli-package/custody.test.mjs:380 ·
  first-pass R1a-05)*
- [~] The production recipient loader in `release-recipient.mjs` reads `recipient.asc` only for size and file kind and
  discards the bytes, so the loaded recipient is never checked against its pins. It also accepts a history entry whose
  primary equals its subkey, which encryptOnce refuses later as RECIPIENT_UNUSABLE. Comment the read as shape-only or
  check the pinned subkey against the key at load. *(low · tools/cli-package/release-recipient.mjs:169 · first-pass
  R1b-05)*
- [~] `release-scope.test.mjs`'s reach controls skip every file named `*.test.*`, `*-fixture.mjs` or under test/,
  tests/ or `__tests__/`, so a product or tooling file with such a name or location is invisible to them. The register
  records only the lint-fixtures case (PLAN-9B2-R4-2). *(low · tools/cli-package/release-scope.test.mjs:53 ·
  first-pass R1b-06)*
- [~] `release-recipient.mjs` requires the recipient directory to list exactly `pins.json` and `recipient.asc`. An
  extra entry such as a Finder .DS_Store refuses with PRODUCTION_RECIPIENT_INVALID, the same code as bad JSON or
  non-canonical bytes, and no runbook mentions it. Give unexpected entries their own fixed code. *(low ·
  tools/cli-package/release-recipient.mjs:163 · first-pass R1b-07)*
- [~] In `release-scope.test.mjs` only the `custody.mjs` control decodes escapes and ignores case. The release-module,
  fixture and loader-seam controls match case-sensitive regexes on raw text, so '`./Release-Custody.mjs`' or
  './release-custody%2Emjs' pass the release-module control. The scan also skips .jsx, .sh, .ps1 and non-package
  .json, which the test name and `packaging.md` do not say. *(low · tools/cli-package/release-scope.test.mjs:61 ·
  first-pass R2-03)*
- [~] verifyRetainedCandidate in `release-binding.mjs` lists the candidate directory without lstat-ing it, so a
  symlinked candidate directory is accepted; only its entries are lstat-ed. `packaging.md`'s Reuse paragraph names no
  linked-directory refusal, though the sealer refuses a linked destination. *(low ·
  tools/cli-package/release-binding.mjs:339 · first-pass R2-04)*
- [~] `release-binding.test.mjs` asserts verifyRetainedCandidate.length === 1 as proof the reuse API takes no GnuPG
  binary or run port, but function arity does not limit an options object's keys. The closure test in
  `release-scope.test.mjs` is the real control. Delete the assertion or replace it with a comment that points there.
  *(low · tools/cli-package/release-binding.test.mjs:955 · first-pass R2-05)*
- [~] The v1 release binding receipt carries toolchain, target and inputs, which are checked only for format and never
  bound, and mapCheck and origin, which are shape-only until Step 9d. These fields freeze when v1 is released.
  `packaging.md`'s sentence "Every field is a claim until Step 9d binds the last two" also conflicts with its table,
  which gives Step 9d trust to packageVersion and source as well. *(low · tools/cli-package/release-binding.mjs:4 ·
  first-pass R2-06)*
- [~] `production-failure.mjs`'s filter forwards any printable-ASCII line of up to 240 characters that starts with '✗
  CLI ' from captured child output. The header's "at most a repository-relative path" is therefore enforced by the
  producers, not the filter, and the PACKED_CLI_ code tail has no length bound. Reword the header or tighten the
  pattern. *(low · tools/cli-package/production-failure.mjs:9 · first-pass R2-07)*
- [~] `seal.mjs` writes `package-test-receipt.json` in place with the wx flag and no temporary file, fsync or rename.
  A hard kill mid-write leaves a truncated receipt that fails closed but blocks every re-seal with ALREADY_SEALED.
  Write a sibling, fsync it and link it to the final name. *(low · tools/cli-package/seal.mjs:187 · first-pass R3-01)* †
- [~] `container.mjs` checks `finalized.json`'s outputs only by path and SHA-256 and its upstreamMaps only as an
  integer, so a recovered container can carry different outputs[].bytes or upstreamMaps and still pass. `packaging.md`
  already states that the metafile has no digest but does not mention these `finalized.json` fields. *(low ·
  tools/cli-package/container.mjs:104 · first-pass R3-02)* †
- [~] buildPrivateContainer in `container.mjs` reads every staged record and map into memory, up to 16 MiB each for up
  to 256 maps, before it checks the 128 MiB total. `packaging.md` says the total is "refused before the archive is
  assembled", which is true for the archive but not for the reads. Sum the lstat sizes before reading. *(low ·
  tools/cli-package/container.mjs:189 · first-pass R3-03)* †
- [~] Five negative cases in `seal.test.mjs` pass undefined as the expected refusal: the empty graph, a missing chunk,
  a missing hash record, a missing metafile and a missing public document. assert.throws then accepts any exception,
  including a TypeError from a broken fixture. Assert ENOENT at minimum, or give a missing expected file a fixed
  PACKED_CLI_ code. *(low · tools/cli-package/seal.test.mjs:127 · first-pass R3-04)*
- [~] No test pins finalizeCandidate's behavior on a re-run or after a crash. By reading it fails closed, because the
  first run unlinks `dist/metafile-esm.json` and a half-replaced dist is refused, but a reordering could let a re-run
  succeed on mixed state without a test failing. Add a second-finalize test and a half-replaced-candidate test. *(low
  · tools/cli-package/finalize.mjs:527 · first-pass R3-05)* †
- [~] `seal.mjs`'s `finalizedPublicFiles` turns backslashes in metafile output keys into slashes, while `finalize.mjs`
  refuses any key that is not exactly `dist/<name>.js`. The two sides can therefore accept different keys. Drop the
  `replaceAll` and add a `dist\index.js` case to `seal.test.mjs`. *(low · tools/cli-package/seal.mjs:66 · first-pass
  R3-06)* †
- [~] The same size and count bounds are written as separate literals in `finalize.mjs`, `seal.mjs`, `manifest.mjs`,
  `container.mjs` and `symbolicate.mjs`: 256 outputs, 8 MiB JS, 16 MiB map, 4 MiB metafile, 1 MiB `finalized.json` and
  128 KiB documents. A change to one copy does not reach the others. Export one frozen limits object and import it
  everywhere. *(low · tools/cli-package/seal.mjs:68 · first-pass R3-07)* †
- [~] ustarEntry in `ustar.mjs` silently truncates a path longer than 100 bytes and would write a size of 8 GiB or
  more past its 12-byte field. The container's read-back catches the bad header only as CONTAINER_PATH or
  CONTAINER_UTF8. Refuse both cases in the writer and add negative writer tests. *(low ·
  tools/cli-package/ustar.mjs:37 · first-pass R4a-02)*
- [~] The USTAR reader is tested only against archives from the repository's own writer (`ustar.mjs`, also used by
  `ustar-fixture.mjs`). The one platform-tar test runs in the other direction: it extracts the writer's output with
  tar. A symmetric error in field offsets or the checksum would pass. Feed a platform `tar --format=ustar -c` archive
  through readUstar and inspectPackageArchive. *(low · tools/cli-package/ustar.test.mjs:65 · first-pass R4a-03)*
- [~] `archive.mjs`'s gzip check validates only ID1, ID2, CM and FLG, so MTIME, XFL and the OS byte vary by host and
  are bound into the receipt's sha256. The comment suggests a canonical header that the code does not enforce. Reword
  the comment, or pin MTIME and document the OS byte. *(low · tools/cli-package/archive.mjs:54 · first-pass R4a-04)*
- [~] The public package mode rule (`dist/index.js` 0755, every other file 0644) is written twice: once in
  `archive.mjs`'s inspector and once in `ustar-fixture.mjs`. The fixture claims to produce the exact shape the
  inspector accepts, so the two copies can drift without a test failing. Export one function and import it in the
  fixture. *(low · tools/cli-package/archive.mjs:199 · first-pass R4a-05)*
- [~] On failure or interrupt, `produce.mjs`'s emptyArtifact removes every entry in the caller's artifact directory,
  not only the ones the producer created, so a file another process writes there during the build is deleted. This is
  related to the recorded PLAT-9 entry "Two producers can share one artifact directory". Remove only what the producer
  created. *(low · tools/cli-package/produce.mjs:94 · first-pass R4a-06)*
- [~] When the local package check in `check.mjs` fails, the developer sees Node's uncaught-error dump of the whole
  runCommand result, including unbounded child stdout and stderr, not the fixed '✗ CLI' lines `production-failure.mjs`
  prints. `check.test.mjs` asserts only the exit code. Print only the fixed lines and rethrow a fixed code. *(low ·
  tools/cli-package/check.mjs:61 · first-pass R4b-03)*
- [~] `process.test.mjs`'s grace-validation test passes String(graceMs) as the second argument to assert.throws, which
  makes it the failure message, not a matcher. Any synchronous throw passes, including an unrelated TypeError. Match
  the AssertionError code instead. *(low · tools/cli-package/process.test.mjs:569 · first-pass R4b-04)*
- [~] The case-insensitive placement assertions in `paths.test.mjs` run only if an uppercased path happens to exist,
  so on case-sensitive Linux CI they are skipped silently and no skip is reported. Probe case sensitivity explicitly
  and call t.skip with a reason. *(low · tools/cli-package/paths.test.mjs:35 · first-pass R4b-05)*
- [~] resolvePnpm's comment in `process.mjs` says it resolves the action's standalone executable, but only Windows
  accepts a .exe. On POSIX, a non-JS pnpm binary is skipped and PINNED_PNPM_NOT_FOUND is thrown. The function also
  reads the whole target file only to check a 128-byte prefix. *(low · tools/cli-package/process.mjs:78 · first-pass
  R4b-06)*
- [~] In `check.mjs`'s finally block, rmSync runs before `interrupts.dispose()`. If the removal throws after an
  interrupt, dispose is skipped and the process exits 1 instead of 128 plus the signal number. Nest the removal in its
  own try/finally. *(low · tools/cli-package/check.mjs:64 · first-pass R4b-07)*
- [~] The consumer's cold-store `pnpm add` in `consume.mjs`, which builds better-sqlite3 and esbuild, depends on
  runCommand's implicit 300-second default timeout. The bound is not named, justified or tied to `check.mjs`'s
  deadline. Pass an explicit, named timeoutMs. *(low · tools/cli-package/consume.mjs:88 · first-pass R4b-08)*
- [~] publicPackage in `binding.mjs` admits any scripts object in the public manifest, including preinstall, install,
  postinstall and prepare, which npm runs on users' machines. The current apps/cli scripts are benign. Refuse the
  install-lifecycle keys. *(low · tools/cli-package/binding.mjs:201 · first-pass R4b-09)*
- [~] `prepack.test.mjs`'s 'tsup: false' case expects an exact MODULE_NOT_FOUND, but its fixture symlinks the real
  root node_modules, so the result depends on tsup not being hoisted there. If it ever were, the test would fail
  loudly rather than pass vacuously. Give the fixture an isolated empty node_modules. *(low ·
  tools/cli-package/prepack.test.mjs:181 · first-pass R4b-10)*
- [~] decodeMappings in `source-map.mjs` accepts non-canonical VLQ. 'B' (negative zero) and zero-padded continuation
  digits ('gA', up to seven digits) decode to the same value as 'A', so two byte strings for one map both pass, and
  `source-map.test.mjs` pins the padded form as accepted. Refuse them, or document that canonical form is not
  enforced. *(low · tools/cli-package/source-map.mjs:120 · first-pass R5b-02)*
- [~] decodeMappings in `source-map.mjs` bounds memory only by the 16 MiB input size, not by line, segment or field
  count. Every ';' allocates an array: a probe measured 87 MiB of retained heap for 2 MiB of ';', so roughly 700 MiB
  at the bound. A run of digits grows the field array until a separator. Refuse more than five fields inside the loop
  and cap lines at the generated line count. *(low · tools/cli-package/source-map.mjs:97 · first-pass R5b-03)*
- [~] mapsOf in `symbolicate.mjs` maps only SourceMapError and SyntaxError to MAP_DECODE. A staged map that lacks
  sources or names, or is null, throws a raw TypeError, which is printed as UNEXPECTED. mapsOf also never runs the
  generated or original range checks itself. Validate the map shape and run both range assertions inside the try.
  *(low · tools/cli-package/symbolicate.mjs:332 · first-pass R5b-04)* †
- [~] `symbolicate.test.mjs` asserts that the host Node has module.registerHooks. The root `package.json` admits Node
  22.13, and `packaging.md` says the producer needs 22.15, so the file fails on 22.13 and 22.14 instead of skipping.
  CI uses Node 24 and is unaffected. Skip the capture cases without registerHooks, or state the 22.15 floor for the
  tools tests. *(low · tools/cli-package/symbolicate.test.mjs:991 · first-pass R5b-05)* †
- [~] `source-map.test.mjs` and `symbolicate.test.mjs` run only in Ubuntu jobs. The now-required Windows job runs
  neither, so `symbolicate.mjs`'s realpath dirname containment is not exercised against file:///C:/ URLs or native
  path casing. A mismatch fails closed as a spurious refusal. Run both files on windows-latest, or unit-test the
  frame-to-dist mapping with win32 paths. *(low · tools/cli-package/symbolicate.mjs:348 · first-pass R5b-06)* †
- [~] The symbolication frame record is produced inside the candidate's own process, and `frame-capture.mjs` calls the
  global Error.captureStackTrace, so code the candidate loads first could forge call sites. The anchors show that the
  runtime agrees with the maps, not that the runtime is honest. `packaging.md`'s Symbolication paragraph should say
  the record is self-reported. *(low · tools/cli-package/frame-capture.mjs:46 · first-pass R5b-07)*

*Engine and redaction:*

- [~] projectInput in `registry.ts` falls back to the unprojected arguments when the projection is not a plain record.
  On the journal path, that is the value the journal identity must never see. It is unreachable today because the walk
  preserves plain objects, but it fails open. Fail closed on the journal path. *(low ·
  packages/core/src/tools/registry.ts:1137 · first-pass R8-06)* †
- [~] makeSummary in `bounding.ts` cuts the one-line summary at 500 UTF-16 code units, so it can leave a lone high
  surrogate in outputSummary. The byte preview is code-point safe and the summary is not. Cut on a code-point
  boundary. *(low · packages/core/src/tools/bounding.ts:1717 · first-pass R8-07)*
- [~] Review history is written into code and test names, for example 'PR95 review round N' describe titles,
  SECRETS_B7/B8 labels and 'a review caught…' or 'A PR #96 review found…' comments, in `bounding.ts`, its tests,
  `registry.test.ts` and `archive.mjs`. The PR #96 correction added more. Name tests by the property they assert and
  keep the history in the register; the labels are mutation-control ids, so rename them together with their controls.
  *(low · packages/core/src/tools/bounding.test.ts:1453 · first-pass R8-08)*
- [~] ToolResultLimits are never validated at the engine boundary. A NaN maxBytes makes every result count as
  truncated, while `bounding.ts`'s byte slicers never stop, so the preview is the whole text, head and tail both,
  bounded only by lines. Only the default limits are wired today. Validate the limits as finite non-negative integers
  at dispatch, or fall back to the default. *(low · packages/core/src/tools/bounding.ts:1818 · first-pass R8-09)*
- [~] The LLM diagnostic backstop in `scrub-secrets.ts` does not recognize JSON-escaped URL slashes
  (`https:\/\/user:pass@host`) or percent-encoded separators (`Bearer%20TOKEN`, `https%3A%2F%2F…`), so those
  credentials pass unmasked. The new `diagnostic-secret-backstop.md` Limits bullet does not list these forms. Accept
  `\/` as a separator or document the limit. *(low · packages/llm/src/scrub-secrets.ts:82 · first-pass R9a-03)* †
- [~] The Bearer/Basic label fragment with its LF/TAB tolerance and the label-repeat groups are hand-copied into three
  regexes in `scrub-secrets.ts`: the header, standalone-label and label-run rules. A policy change must be repeated in
  each copy, and the comments do not name the others. Compose the fragments from named strings, as `terminal-safe.ts`
  does, and move the secrets mutation anchors along with them. *(low · packages/llm/src/scrub-secrets.ts:140 ·
  first-pass R9a-06)* †

*Test and control harnesses:*

- [~] `tools/causal-controls/provenance.mjs`'s `exactReplacement` applies a control's `after` text with a string
  replacement, so a future `after` containing a `$` replacement pattern (`$&`, `$$`, `$n`, or a dollar sign followed
  by a backtick or quote) would be written as different bytes than declared. No anchor uses those sequences today; the
  fix is a replacer function (`text.replace(control.before, () => control.after)`) plus a `run.test.mjs` case. R7-10
  reports the same defect. *(low · tools/causal-controls/provenance.mjs:195 · first-pass R6-02)*
- [~] `tools/fs-policy-controls/mutations.mjs` sets each control's expectedTests from a file-keyed nested ternary
  whose final default is 19, so a new control on an unlisted file silently receives 19. A wrong guess still fails
  loudly as declared-workload drift. Make `control()` require expectedTests, as mediaControl already does, and drop
  the table. *(low · tools/fs-policy-controls/mutations.mjs:248 · first-pass R6-03)* †
- [~] The `tools/overflow-capture/check.mjs` header claims the real stdin/file/signal boundary, but caller-abort emits
  a synthetic SIGTERM. Only the POSIX 'hang' mode sends a real signal, and cleanup-race cannot reach its race branch
  today, so it passes either way. State in the header that cleanup-race is a future-regression guard, or drive
  caller-abort with a real child.kill('SIGTERM'). *(low · tools/overflow-capture/check.mjs:1 · first-pass R6-05)*
- [~] `tools/fs-policy-controls/README.md:144` says 'The complete 19-case temporary regression' in the present tense.
  That control (MEDIA_TEMP_NATIVE_IDENTITY_PRECISION) now declares 23 cases, and line 5 says the temporary suite grew
  to 23. Change it to 23-case, or mark the paragraph as history. *(low · tools/fs-policy-controls/README.md:144 ·
  first-pass R6-06)* †
- [~] `tools/secrets-controls/mutations.mjs` pins whole-file case counts by hand (CORE_PROJECTION_CASES,
  REGISTRY_CASES, LLM_SCRUB_CASES), so any new test in `bounding.test.ts` breaks every coreProjectionControl phase
  until someone edits the number. Add a helper that prints the current per-file counts from the harness's own
  collection, and document a refresh step in the README. *(low · tools/secrets-controls/mutations.mjs:339 · first-pass
  R6-07)* †
- [~] `tools/secrets-controls/README.md` (581 lines, one heading) is a per-round changelog that names retired control
  IDs inline, so finding the current inventory means reading the whole file. Keep one current table (id, path,
  workload, witness count), move round history to a dated section, and list retired IDs once. *(low ·
  tools/secrets-controls/README.md:327 · first-pass R6-08)* †
- [~] The `tools/secrets-controls/mutations.mjs` header still says 'Steps 3–5 and 7', although the file also declares
  the PR95 and Wave 2 controls. `README.md:556` names `deferred-tasks.md` as plain text, not as a relative link.
  Update the header and link `../../docs/roadmap/deferred-tasks.md`. *(low · tools/secrets-controls/mutations.mjs:1 ·
  first-pass R6-09)* †
- [~] Two negative-control loops accept any refusal: `tools/bundle-closure/closure.test.mjs`'s escaping-specifier loop
  accepts any BundleClosureError, and `tools/cli-package/smoke/native-process.test.mjs`'s observed-group loop accepts
  any thrown error. A mutation can therefore pass for the wrong reason. Use the existing refuses(value, code) helper,
  and assert AssertionError or a message for the native vectors. *(low · tools/bundle-closure/closure.test.mjs:230 ·
  first-pass R7-04)* †
- [~] The test 'output cap counts UTF-8 bytes' in `tools/cli-bootstrap/witness.test.mjs` cannot tell bytes from UTF-16
  units, because its emoji payload exceeds the 4,096 cap either way. A probe showed that a units-counting mutant of
  `process.mjs:65` still passes, and that 'é'.repeat(3000) separates the two. Switch to that payload. *(low ·
  tools/cli-bootstrap/witness.test.mjs:407 · first-pass R7-05)* †
- [~] `tools/bundle-closure/closure.mjs` refuses loader and code-generation capabilities only by identifier name or
  string-literal element access. Computed forms such as globalThis['req'+'uire'], a template-literal key, or
  ({}).constructor.constructor pass, although the comment claims it refuses 'acquisition/aliasing'. Document the guard
  as best-effort drift detection, or refuse computed access on globals and .constructor chains. *(low ·
  tools/bundle-closure/closure.mjs:202 · first-pass R7-06)* †
- [~] `tools/bundle-closure/check.mjs` reports every non-BundleClosureError failure, including a TypeError or EACCES,
  as 'cannot read valid build inventory — build the CLI first', with no message, which hides the real cause. Print
  error.code or error.message for non-closure errors, and keep the build hint for ENOENT. `prepack.test.mjs:164`
  matches the prefix. *(low · tools/bundle-closure/check.mjs:30 · first-pass R7-07)* †
- [~] `tools/budget-replay-compat/system-tools.mjs` hard-codes C:`/Windows/System32/tar.exe` and C:/Program Files/Git
  for Windows, while `tools/cli-package/process.mjs` derives taskkill from SystemRoot. A Windows install on another
  drive fails with a generic assertion. Derive the paths from SystemRoot and ProgramFiles, and name the variable in
  the error. *(low · tools/budget-replay-compat/system-tools.mjs:9 · first-pass R7-08)*
- [~] On Windows, the timeout kill in `tools/causal-controls/process.mjs` and `tools/cli-bootstrap/process.mjs`
  reaches only the direct child, and both resolve only on 'close'. A grandchild holding the pipe can therefore leave
  the join unsettled after the timeout. Use taskkill /T on win32, or resolve on 'exit' after a bounded drain. CI runs
  these families on Ubuntu only, and the README admits descendant ownership is not asserted. *(low ·
  tools/causal-controls/process.mjs:20 · first-pass R7-09)*
- [~] `tools/causal-controls/provenance.mjs` gives filesystem phases the operator's whole environment, with the real
  HOME and TMPDIR. Secrets phases keep TMPDIR and redirect only HOME, and the bootstrap harness redirects TMP, TEMP
  and TMPDIR. The README says only that the filesystem environment is 'byte-for-byte equivalent to its predecessor'.
  Either redirect `TMP*` (and HOME for filesystem), or state the isolation choice per family in the causal README.
  *(low · tools/causal-controls/provenance.mjs:174 · first-pass R7-11)*
- [~] `tools/cli-package/smoke/README.md:101` says 'Step 8d adds an eighth required case', but 4b1f6f6b later inserted
  two cases before it, and REQUIRED_SMOKE_CASES now lists actual-native-bootstrap-lifecycle as the tenth. Name the
  case IDs instead of ordinals. *(low · tools/cli-package/smoke/README.md:101 · first-pass R7-13)* †
- [~] The `provenance.test.mjs` test titled 'owned helpers and redirected root directories cannot be symlinked'
  symlinks only a helper file, so root-directory refusal in captureOwnedTools is untested. In
  `native-process.test.mjs` the sentinel loop's `mode` variable is unused. Add a root-directory symlink case and drop
  or use `mode`. *(low · tools/causal-controls/provenance.test.mjs:67 · first-pass R7-14)* †
- [~] `tools/fs-policy-controls/outcome.test.mjs` and `process.test.mjs` are dead re-export shims that no script runs.
  The `require-packed-cli.test.mjs` listing guard covers only five tools directories, so a new unlisted test elsewhere
  would never run. Delete the shims and extend the guard to every `tools/*` directory with `*.test.mjs`, exempting
  db-sync. This consolidates R6-10 and R7-01. Nits: `ci.yml:250-251` repeats the same job heading twice. (Consolidates
  R6-10 and R7-01.) *(low · tools/ci/require-packed-cli.test.mjs:606 · first-pass R13-08)* †

*Documentation and roadmap (trigger: Gate 0's stale-entry sweep, or the next change to the file):*
*[2026-11-18: the stale-entry sweep ran for this register only, not for the phase 2.6 bullets or the other documents named below, so these entries stay parked.]*

- [~] The rule that refuses an unsettled or member-collapsing journal projection is still stated in three reference
  docs: `built-in-tools.md:212-218`, `tool-registry.md:258-264` and `effect-journal.md:409-418`. Commit 0826f30a had
  to add the member-name clause to all three. Make `tool-registry.md` the one home and have the other two link to it.
  The `error-handling.md` half of the finding was fixed by 964994c7, which moved the backstop's shape list to
  `diagnostic-secret-backstop.md`. *(low · docs/reference/shared-core/effect-journal.md:409 · first-pass R10-03)* †
- [~] `docs/reference/cli/packaging.md` keeps a 905-character status line and per-step 'implementation boundary — Step
  7a…9b.2' sections. `effect-journal.md:389` ('PR95 increment tightened') and `built-in-tools.md:257` ('a documented
  relaxation') also carry history in contract text. Keep one status line per reference doc, write the contract in the
  present tense, and move step history to the phase register. *(low · docs/reference/cli/packaging.md:3 · first-pass
  R10-06)* †
- [~] Commit 964994c7 put only the 2026-10-25 corrections of ADR-0105 and ADR-0106 into the dated '> Amended' form,
  and those still sit under their old ### headings. ADR-0106 keeps 21 other dated ### correction sections and ADR-0105
  keeps 14, none in the blockquote form that `documentation-style.md` requires. ADR-0106's Decision also repeats 256
  KiB, 25 MiB and the 24-hour age that it says have canonical homes elsewhere. Convert them or document the
  correction-section convention. The D64 round 1 on the correction (DOC-10) found the same: either convert the
  sections or accept a dated `### <title> — YYYY-MM-DD` correction section in documentation-style.md §7. *(low ·
  docs/decisions/0106-media-publication-requires-bounded-verified-bytes.md:220 · first-pass R10-07)*
- [~] The Step 9b preflight ruling in `phase-2.5.5-hardening-and-remediation.md:10105` still says 'Windows has no
  GnuPG on its image'. Lines 10179-10181 and 10346-10347 record that the image ships Git for Windows' MSYS2 gpg. Add a
  dated note to the ruling pointing to the correction. *(low ·
  docs/roadmap/phases/phase-2.5.5-hardening-and-remediation.md:10105 · first-pass R12a-02)* †
- [~] The NI row of the phase 2.5.5 increment table (line 3707) still says its Windows clause 'closes after three
  green advisory Windows runs', although the clause closed on 2026-10-26 (run 3 of 3 at line 10068, restated at
  10696). Add the closure to the row. *(low · docs/roadmap/phases/phase-2.5.5-hardening-and-remediation.md:3707 ·
  first-pass R12a-03)* †
- [~] `phase-2.5.5-hardening-and-remediation.md:9274` says the merged PR95 head moved the scrub-secrets pin 89→103,
  and :9374 says the follow-up moved it 89→111. Git history settles it: a3e164b5 set the pin to 103 but left the
  README at 89, and c64f3c39 moved the pin 103→111 and the README 89→111. Line 9374 should say 'pin 103→111, README
  89→111'. *(low · docs/roadmap/phases/phase-2.5.5-hardening-and-remediation.md:9374 · first-pass R12a-04)* †
- [~] `phase-2.5.5-hardening-and-remediation.md:9435` labels correction commits '(round N)', meaning the correction
  made after round N, while the round table at :9454 lists the same commit as round N+1's reviewed head. Add '(the
  correction after round N)' so readers do not match the label to the wrong round. *(low ·
  docs/roadmap/phases/phase-2.5.5-hardening-and-remediation.md:9435 · first-pass R12a-05)* †
- [~] The entries in `docs/roadmap/deferred-tasks.md` carry only round-review tags (R10-SCRUB-1, TCA-9A1-R13-1,
  SEC-9B1-PS-2, COR-R4-2), and the detailed reports they come from are Git-ignored, so the tags cannot be resolved
  from the repository. Give entries a stable register ID and keep the round tag as provenance. *(low ·
  docs/roadmap/deferred-tasks.md:521 · first-pass R12b-07)*
- [~] `phase-2.6-conversational-authoring.md:8` says 'The phase scope, exit criteria and milestones are unchanged'
  right after introducing the CLI MVP additions table, which adds MVP-A items. The M2.6-1 row and Required-ADR rows 9
  and 11 were also edited. Reword to 'the scope lines and exit criteria are unchanged; the CLI MVP additions table
  adds items'. *(low · docs/roadmap/phases/phase-2.6-conversational-authoring.md:8 · first-pass R12b-10)* †
- [~] `phase-2.6-conversational-authoring.md:357` still lists 'The CLI e2e suite migrates the developer's real
  ~/.relavium/history.db' as an open obligation tracked in `deferred-tasks.md`, but `deferred-tasks.md:2572` marks it
  DONE 2026-07-13 (PR #76 review fold). Mark it closed in the phase record. *(low ·
  docs/roadmap/phases/phase-2.6-conversational-authoring.md:357 · first-pass R12b-11)* †
- [~] `docs/roadmap/current.md:34` dates Phase 1's M2 to 2026-06-21, but `phase-1-engine-and-llm.md:795` records M2 as
  reached on 2026-06-16 (PR #27). 2026-06-21 is the last workstream merge. Write 'Complete (M2 2026-06-16; last
  workstream 2026-06-21)'. *(low · docs/roadmap/current.md:34 · first-pass R11-03)* †
- [~] `docs/roadmap/current.md:69-74` states D64's security-tier bar without 'and no regression', which the register's
  D64 amendment includes. `current.md:365` lists D65 as six splits plus #61 and omits G30's rows 13a–13c, although
  `current.md:207-209` and the register's split table include them. The register's own summary at :10660 repeats 'six
  recorded splits plus #61'. Copy the register's D64 wording and count seven splits. *(low ·
  docs/roadmap/current.md:69 · first-pass R11-04)* †
- [~] `docs/roadmap/current.md` still carries history that D66 says belongs to the registers: the D8 row's 'Recorded
  here because the shipped state contradicted this table for four days', the D3 row's execution detail, the Wave 2
  merged block with commit SHA, and the Departures section's 'Discharged 2026-07-26; kept here because…'. Keep one
  status line per closed decision with a register link. *(low · docs/roadmap/current.md:338 · first-pass R11-05)* †
- [~] The repository has no mechanical check behind its 'moved verbatim' claims, such as the one in
  `phase-2.5.5-hardening-and-remediation.md`'s 'Moved by the PR #96 review correction' note. The earlier D66 move
  silently dropped 983 lines. Add a small tools/ script that normalizes link text and whitespace and requires every
  moved line to appear in the destination. *(low · docs/roadmap/phases/phase-2.5.5-hardening-and-remediation.md:11125
  · first-pass R11-07)* †

## MVP-1 1b — recorded low findings (2026-11-05)

[Closed findings](deferred-tasks-history.md#mvp-1-1b--recorded-low-findings-2026-11-05--december-sweep) · See the [linked export root](deferred-tasks-history.md#export-destination), [upgrade warning](deferred-tasks.md#release-notes) and [export naming](deferred-tasks-history.md#reference-corrections).

D64 rounds 1 (at `5f2a0eb8`), 2 (at `60bc9727`), 3 (at `224b8f69`) and 4 (at `b70f9def`) of MVP-1's security
increment found nine, two, two and one medium findings, all fixed before the next round, and the lows below that
were not fixed with them. Round 5 (at `df685a52`) found no blocker, high or medium finding; its nine lows are the
next group below, and the separate security sitting's two lows (at `ab5e46e1`) are the last.
**Trigger for every entry:** the next change to the file it names.

- [~] **On the checkpoint path the engine checks a gate decision's fit only after passive admission.** *Low.*
  *(round 1, gate-2)* A direct engine caller (the coming desktop and VS Code `resume_run`, or any embedder of
  `@relavium/core`) that sends `input_provided` to an approval gate while a `context:` source is briefly missing, or
  an unresolved effect row blocks the resume, gets the run written `run:failed` instead of `invalid_decision` with
  the run left parked. The CLI refuses a misfit before any engine work, so it is not affected. **Re-check:** do the
  fit check in `#prepareCheckpointGate` right after the pending gate is found, before `prepareResumeAdmission`, and
  add a core test with a failing context. *(low · packages/core/src/engine/engine.ts)* †
- [~] **A long output value row soft-wraps to column 0.** *Low.* *(round 1, outputs-5)* Hard line breaks in an
  output value are indented under its key, but a single row wider than the terminal wraps to column 0 of the next
  visual row, where padded text can look like a summary row. The comment now says so. **Re-check:** wrap value rows
  at the terminal width with the continuation indented (the TUI path knows the column count), or bound a row's
  width. *(low · apps/cli/src/render/run-outputs.ts)* †
- [~] **One damaged row in any non-terminal run stops every reconcile and outbox drain.** *Low.* *(round 1,
  liveness-2)* `listInterruptedRuns` throws `CorruptRunEventError` for the whole listing, so `reconcile()` rejects,
  and the CLI's best-effort catch hides it: a crashed run stays `running` on every Home open and `run`/`gate` start,
  and a held terminal is never drained. `status` already isolates per run (`readPerRunOrDegrade`). The dependency
  predates 1b; 1b's liveness now relies on it. **Re-check:** isolate failures per run in the interruption listing
  and name an unreadable run once. *(low · packages/db/src/run-history-store.ts)* †
- [~] **The compiled-CLI MCP orphan probe reads the developer's real keychain.** *Low; test-side.* *(round 1,
  keys-6)* Since the key pre-flight, `agent run` in `tools/cli-smoke/check.mjs` asks the keychain before the env
  var, so a stored Relavium Anthropic key shadows the synthetic one, and on macOS a keychain prompt could hold the
  probe until its step timeout. Nothing is sent: consent refuses the first call and the server never answers the
  second. **Re-check:** run the probe's bundle under the keyring-denied module guard the package smoke uses, so the
  synthetic env key is the only one resolved. *(low · tools/cli-smoke/check.mjs)*

- [~] **A `/clear` after a `/models` rescue rebuilds on the agent the session left.** *Low.* *(round 2, keys-1)* A
  `chat-resume` deferred for a missing key, rescued with `/models`, then `/clear`ed, rebuilds on the resumed
  snapshot's agent: the `/clear` rebuild closure captures `built.agent` once, and a reseat does not update it. The new
  pre-flight then ends the REPL with a refusal naming the abandoned provider. Nothing is lost; the printed
  `chat-resume` reopens on the rescued provider. The root cause predates 1b: ADR-0059's ADR-0112 amendment rules that
  an explicit model choice survives a rebuild, and that is not implemented yet. **Re-check:** with ADR-0112's rebuild
  rule, have the `/clear` rebuild take the agent of the session being cleared. *(low · apps/cli/src/commands/chat.ts)* †
- [~] **A direct engine caller can send a payload with `approved` or `rejected`.** *Low.* *(round 2, gate-1)* The fit
  check reads the decision kind only, and the gate's output is `decision.payload ?? { decision }`, so an embedder that
  approves an approval gate with `payload: { decision: 'rejected' }` routes downstream on the payload. The CLI cannot
  send one (only `--input` carries a payload), and the spec now says the check reads the kind only. **Re-check:**
  refuse a payload on an `approved`/`rejected` human-gate decision in `#assertDecisionFitsGate`, as budget gates
  already do. *(low · packages/core/src/engine/engine.ts)* †
- [~] **Run outputs no longer join a query name split by whitespace.** *Low.* *(round 2, outputs-3)* Dropping the CLI's
  diagnostics-only residual (round 1, outputs-2) also dropped its split-query-name probe, so an output holding
  `?access_ token=<value>` (a hard-wrapped URL, say) prints the value; round 1's head masked it. The shared scrubber
  does not join query names by design, and its query rule is private, so a per-leaf probe would be a second copy of a
  security rule. commands.md states the limit. **Re-check:** export a query-only probe from the shared scrubber and
  apply it per leaf. *(low · apps/cli/src/render/run-outputs.ts, packages/llm/src/scrub-secrets.ts)* †

- [~] **A held terminal the log has already moved past is never written, and its run is never settled.** *Low.*
  *(round 3, liveness-1)* The drain retries an outbox entry whose sequence number is at or below the run's durable
  last one, the store's append guard refuses it every time, and the run counts as held, so the repair skips it on
  every start. It takes three rare events in a row: a held terminal from a gate deadline, a drain that cannot land
  it during the next `relavium gate`, and that resume then dying after writing past it. The run stays `running`, and
  `status` keeps calling it held. **Re-check:** in `#drainTerminalOutbox`, drop an entry whose sequence number is at
  or below the log's last one (it can never land) instead of holding its run, and add a CLI reconcile test. *(low ·
  packages/core/src/engine/engine.ts)* †
- [~] **Only `relavium status` says the terminal outbox cannot be read.** *Low.* *(round 3, liveness-2)* An outbox
  that exists but cannot be read (root-owned after a `sudo` run, a directory at its path) holds every run, so no
  start or Home open settles anything until it can be read. Holding is the safe choice, and the reference now says
  so, but `run`, `gate`, `budget resume` and the Home swallow the reconcile result and print nothing. **Re-check:**
  have `reconcile()` report an unreadable outbox, and print one fixed line on stderr and in the Home naming the
  file. *(low · packages/core/src/engine/engine.ts, apps/cli/src/history/reconcile.ts)* †
- [~] **An export larger than the parser accepts is never recognized as the session's own.** *Low.* *(round 3,
  export-2)* Past the parser's 2,097,152-character bound, a later `/export` of the same session writes another
  file (`<slug>-2`, …) rather than rewriting the first, and the run hint it prints names a file `relavium run`
  refuses. It needs a session whose attachments or shell output reach that size. **Re-check:** refuse to write a
  scaffold over the bound, pointing at `relavium chat-export <sessionId> --out <path>`. *(low ·
  apps/cli/src/chat/export.ts)* †
- [~] **An `/export` before the first completed exchange is not found by a later one.** *Low.* *(round 3,
  export-4)* With no title yet, the export's id is `exported-session-<sessionId>`; once a title exists, a later
  `/export` searches only the title's slug, so it writes a second file and the empty first one stays in the catalog.
  **Re-check:** also search the fallback id for the session's own export (renaming it on rewrite), or refuse
  `/export` while there is nothing to export. *(low · apps/cli/src/chat/export.ts)* †

- [~] **A project config key with a line break can fake a line under an `/export` refusal.** *Low.* *(round 4,
  export-1)* A config error names the keys it refused, and a REPL command's output keeps its line breaks (only
  terminal controls are stripped), so a quoted `project.toml` key holding a newline and a made-up `exported session
  to …` line prints that line under `export failed:`. It needs a hostile config swapped in after the chat started.
  `doctor` and the top-level error renderer already print such a message on one line. **Re-check:** print the
  refusal through `sanitizeInline`, or name a config error by its code only, and check the other REPL commands
  that show config text. *(low · apps/cli/src/commands/chat.ts)* †
- [~] **Two kinds of output name the name probe does not read as an API-key header.** *Low.* *(round 4,
  outputs-2)* The probe reads a name as serialized JSON, where a tab or line break inside the key becomes `\t` or
  `\n`: the escape's letter hides the header name's boundary, so an opaque value under `"\nx-api-key"` or
  `"x-api-key\t"` is shown (it was before round 4 too). And a name the scrubber masks up to its end is not a label
  by design, so an opaque value under `Bearer x-api-key` is shown, as it was before the member view. Both need a
  key no real header block produces cleanly. **Re-check:** turn control characters in the key into spaces before
  the probe, and pin both escapes. *(low · apps/cli/src/render/run-outputs.ts)* †
- [~] **The VS Code gate event cannot tell an input gate from an approval gate.** *Low; reference only.* *(round 4,
  gate-1)* `relavium.onHumanGatePending` carries `{ runId, nodeId, promptText, timeoutMs }`: no `gateType` to
  choose between Approve and an input field, and no `gateId` to resume a run with more than one gate pending.
  Nothing implements it yet. **Re-check:** add both when the VS Code surface is built. *(low ·
  docs/reference/vscode/extension-api.md)*

- [~] **The exit-code table says every exit 5 is retried, but the next start drops a raced one.** *Low; reference
  only.* *(round 5, liveness-1)* The table row and the note on what 5 and 6 mean say a held terminal is retried on
  the next start. When a concurrent reconcile has already written the run's terminal, the next start's drain finds
  the run closed and drops the entry instead. The exit-5 note in the same section states this, and the remedy the
  two lines give (re-check after the next invocation) still gives the right answer. **Re-check:** qualify both
  lines ("…or drops it when the log already ends in a terminal"). *(low · docs/reference/cli/commands.md)* †
- [~] **The `reconcile()` docstring leaves out two kinds of run it does not settle.** *Low; comment only.* *(round
  5, liveness-2)* A run whose repair write throws is skipped and retried on the next reconcile, and a run parked on
  a media job is resumable and left alone like one parked at a gate. The docstring names neither; nothing it states
  is false. **Re-check:** add "a run whose repair write failed" to the runs left for a later reconcile, and say
  "parked at a gate or on a media job". *(low · packages/core/src/engine/engine.ts)* †
- [~] **Before a `/models` rescue, `/clear` in a resumed session without a key ends the REPL.** *Low.* *(round 5,
  keys-1)* A message and `/compact` consult the send guard and are refused with a pointer to `/models`; `/clear`
  does not, so it rebuilds on the resumed session's keyless agent, the key pre-flight refuses that, and the REPL
  ends with a remedy naming only the missing key and the same `chat-resume`. Nothing is sent or lost, and
  chat-session.md says a `/clear` whose build fails ends the REPL. Round 2's keys-1 is the same `/clear` after the
  rescue. **Re-check:** in `clearSession`, check the send guard first, as `compactHistory` does. *(low ·
  apps/cli/src/commands/chat.ts)* †
- [~] **The desktop gate overlay reference gives an input gate no Reject.** *Low; reference only.* *(round 5,
  gate-1)* routes-and-screens.md gives an `input` gate an input field only, while the engine accepts `rejected` there
  and the VS Code reference and `relavium gate --reject` offer it. `apps/desktop` holds only a README. **Re-check:**
  with round 4's gate-1, when the desktop surface is built: "an input field and Reject for an `input` gate". *(low ·
  docs/reference/desktop/routes-and-screens.md)*
- [~] **An output name that is a secret shape still masks its value when a delimiter or control character follows
  the shape.** *Low; fails closed.* *(round 5, outputs-1)* Round 4's check keeps the value only when the name's own
  scrub ends in `[REDACTED]`. The scrubber's Basic/Bearer token cannot end on `,` `;` `}` `"` `'` or `\`, and a
  trailing tab or line break is written as `\t` or `\n` in the serialized view, so a value under `Basic plan,`,
  `"Basic auth"` or `Basic plan\r` (the last header of a naively split CRLF file) is masked whole, with the masked
  note. **Re-check:** strip trailing delimiters and control characters from the name's own scrub before the end
  check, rerun the round-4 oracle with these names, and pin `Basic plan,` and `Basic plan\n`. *(low ·
  apps/cli/src/render/run-outputs.ts)* †
- [~] **An output name that already ends in `[REDACTED]` masks its value, through an unpinned clause.** *Low; fails
  closed.* *(round 5, outputs-2)* The `own !== key` clause in `namesCredential` makes `Bearer [REDACTED]` or
  `…?token=[REDACTED]` (an already-redacted log line used as a key) a label, while `Bearer token` keeps its value.
  Dropping the clause passes every test. **Re-check:** decide what the clause is for, and pin the choice with a
  `{ v: { 'Bearer [REDACTED]': 'x' } }` case. *(low · apps/cli/src/render/run-outputs.ts)* †
- [~] **Two output names that mask to the same text show only the later value.** *Low.* *(round 5, docs-1; extends
  round 2's key collision)* Since round 4 a name that is a secret shape keeps its value, so `Basic plan` and `Basic
  support` in one object both become `Basic [REDACTED]` and only `Basic support`'s value is shown, in the first
  member's position; commands.md says such a name's value is kept. The masked note points at the full record.
  **Re-check:** suffix a colliding name (`Basic [REDACTED] (2)`, as core's bounding walk reports collisions) or mask
  every colliding value, and pin a `Basic plan` + `Basic support` case. *(low · apps/cli/src/render/run-outputs.ts,
  docs/reference/cli/commands.md)* †

- [~] **A live run whose process is stopped for longer than the lease TTL is settled by the next start.** *Low;
  liveness only.* *(security sitting, sec-1)* A run whose owner is suspended for more than 60 seconds (SIGSTOP, or
  Ctrl+Z on the plain driver) has an expired lease, so the next `run`, `gate`, `budget resume` or Home open takes
  it over and writes `run:failed{internal}`. On Linux, timers do not count suspend, so after a laptop resume the
  owner's heartbeat can lag by up to 20 seconds, and a scheduled run that starts at wake can be the trigger. On
  macOS the monotonic clock counts sleep, so an overdue heartbeat fires on wake. Integrity holds: the takeover
  bumps the generation, so the woken owner is fenced (exit 6) and there is one terminal; a tool call between wake
  and the fence is the window ADR-0079 §6 accepts. **Re-check:** store the owner's pid and boot id on the lease row
  and skip a same-host takeover while that pid is alive, as an ADR-0079 amendment. *(low ·
  packages/core/src/engine/engine.ts, packages/db)* †

## MVP-1 1a milestone review — recorded low findings (2026-11-06)

[Closed findings](deferred-tasks-history.md#mvp-1-1a-milestone-review--recorded-low-findings-2026-11-06--december-sweep)

The milestone review of MVP-1's UX increment 1a (at `624bb2e7`, the `relavium list` sink fix included) found four
medium findings, all fixed: a budget pause's summary pointed at `relavium gate`, `status <runId>` showed a finished
run's open gate as pending, the run-path tool pre-flight grew with nodes times grant length before the node ceiling,
and the chat's catalog-ceiling output cap ran into ADR-0082's 120-second absolute deadline. Round 2 (at `d8762a23`)
found one more medium, also fixed: the round-1 run-id latch let a resumed run's summary point a gate restored from its
checkpoint at `relavium gate`, although such a gate can be a budget gate `gate` declines. Round 2's wording and
`status` test lows (history-9/docs-3, history-10 in part, history-11, security-2/docs-4) were fixed with it, except
that the pending gate's node-id sanitizer stayed unpinned. Round 3 (at `32d1a8a7`) found one more medium, also fixed:
round 2's fix sent such a gate to `relavium status` for the command that continues it, which `status` printed only for
a budget gate; it now prints one for every pending human gate too, and the node-id sanitizer is pinned with it
(history-14, docs-2, security-1). Round 4 (at `8e7f41f2`) found one more medium, also fixed: `status <runId>` printed
an approved gate's step as `stopped` under its completed run, because no `node:completed` closes a gate's step row;
it now reads the decision from the log and prints `completed`. Round 5 (at `3354dda1`) found no blocker, high or
medium finding, so 1a is accepted; its docs-1 low, two entries below that still called `status`'s commands complete,
is fixed in this register. The lows below were not fixed. **Trigger for every entry:** the next change to the file it
names.

- [~] **A fenced run's summary can still point at `relavium gate`.** *Low.* *(runid-3)* When an inline gate prompt
  delivers a stale `run:paused` after the run was fenced (exit `6`), the TUI summary takes the paused branch while
  stderr says another process owns the run. Following either is harmless (`gate` is idempotent or refused).
  **Re-check:** pass the exit disposition to the summary and point a fenced run at `relavium logs`. *(low ·
  apps/cli/src/render/tui/final-summary.ts)* †
- [~] **`list --runs` loads every column of every run.** *Low.* *(history-2)* The listing reads full run rows,
  inputs and outputs included, to print five fields, and offers no bound; `| head` instead exits `9` under
  `pipefail`. **Re-check:** a projection-only recency query, and a `--limit N` option. *(low ·
  apps/cli/src/commands/list.ts, packages/db)*
- [~] **No dispatch-level test passes `--runs` or a `<runId>` through.** *Low; test-side.* *(history-6)* A refactor
  that dropped either argument in `dispatch.ts` would turn `status <runId>` back into the active listing, or
  `list --runs` into the catalog, with every test green. **Re-check:** one `executeCommand` case per argument.
  *(low · apps/cli/src/commands/dispatch.ts)* †
- [~] **Commit `e4783366` credits the 85th `run.test.ts` case to the run-id test.** *Low; history only.*
  *(docs-2)* The case that moved the secrets workload from 84 to 85 is the 2.6.A pre-flight test from `97714f9d`.
  Commits are immutable; the pins themselves are right. **Re-check:** if the workload pins gain a provenance note,
  credit `97714f9d`. *(low · tools/secrets-controls/mutations.mjs)* †
- [~] **`mcp_call` with no declared server passes the run-path pre-flight.** *Low.* *(preflight-2)* `relavium run`
  wires the MCP arm only when an inline agent declares `mcp_servers`, so an agent granting `mcp_call` without one
  passes and fails with `tool_unavailable` at its first call. built-in-tools.md now says so. **Re-check:** give the
  pre-flight a conditional `mcp` arm and refuse `mcp_call` when no server is declared. *(low ·
  packages/core/src/validate-catalog.ts, apps/cli/src/commands/run.ts)* †
- [~] **`gate` and `budget resume` do not re-run the tool pre-flight.** *Low.* *(preflight-3)* Only a run started
  before 1a, by `relavium@0.1.x`, can carry a grant the pre-flight would refuse; resuming it fails with
  `tool_unavailable` at the tool's first call, after the user decided the gate. built-in-tools.md now says so.
  **Re-check:** call the pre-flight beside the catalog check in `gate.ts`, before the MCP connect and the engine
  build. *(low · apps/cli/src/commands/gate.ts)* †
- [~] **`/export`'s run hint names a scaffold the pre-flight refuses.** *Low.* *(preflight-6)* A chat that used an
  egress or os tool exports a workflow granting it, and the printed `relavium run <id>` exits `2` naming the tool.
  **Re-check:** check the exported workflow against the run profile and replace the hint with a note naming the
  tools, or say so in chat-session.md's `/export` row. *(low · apps/cli/src/commands/chat.ts)* †
- [~] **The larger chat cap moves auto-compaction earlier and grows budget-shaped thinking.** *Low; recorded in
  ADR-0101's 2026-11-06 note.* *(budget-3, budget-4)* Pre-send compaction reserves the effective cap, so on a
  200k-window model with a 64,000-token ceiling it starts at about 68% of the window instead of 80%; and on a model
  whose effort tiers are budget-shaped, the thinking budgets derive from the effective cap and grow about 8–16× on the
  64,000-ceiling models from low to max (51,200 tokens at max), less on `claude-opus-4-1`.
  **Re-check:** reserve the configured estimate rather than the inserted default for the compaction decision, and
  derive budget-shaped tiers from a fixed reference cap. *(low · packages/core/src/engine/agent-session.ts,
  packages/llm/src/adapters/anthropic.ts)* †

- [~] **The summary's budget command has no decision flag.** *Low.* *(runid-6)* The TUI summary prints
  `relavium budget resume <runId> --gate <gateId>`, and copied as printed it exits `2` asking for `--approve-amount`
  or `--abort`. The plain renderer and `status` print a command for each decision (history-16 covers the `secret`
  input case). **Re-check:** keep the allowance context on
  the view's budget notice and print `budgetResumeHints`. *(low · apps/cli/src/render/tui/final-summary.ts)* †
- [~] **The summary embeds a run id in a command without the shell-inert check.** *Low.* *(security-3)* Only the
  budget command is checked; the `logs`, `gate` and `status` lines put the sanitized id in backticks, so a non-UUID id
  from a tampered `history.db`, resumed by quoting it, prints a command that differs from the id or parses as a flag.
  **Re-check:** apply `resumeCommandBase`'s test to the run id and fall back to display text. *(low ·
  apps/cli/src/render/tui/final-summary.ts)* †
- [~] **A run whose terminal is held still lists its open gates.** *Low.* *(history-8)* The finished-run guard reads
  the projection, so a run held at exit `5` while paused shows the FINISHED banner beside a pending gate and a
  copyable `budget resume`, and `--json` pairs `terminalHeld: true` with non-empty gates. Acting on them answers
  `nothing to resume`. **Re-check:** treat `terminalHeld` as finished for the gate guard and the `stopped` mapping.
  *(low · apps/cli/src/commands/status.ts)* †
- [~] **`status`'s own `completed` terminal entry is unpinned.** *Low; test-side.* *(history-10, remainder)* Removing
  `'completed'` from `TERMINAL_STATUSES` in `status.ts` passes every test, while a completed run with a stale outbox
  entry would then read held. **Re-check:** a completed run with a stale outbox entry expecting `terminalHeld: false`.
  *(low · apps/cli/src/commands/status.test.ts)* †
- [~] **The CLI's issue count stops at ten.** *Low.* *(preflight-10)* The pre-flight reports ten nodes and one summary
  issue, and the CLI prints the first issue with `(and 10 more issues)`, so the summary holding the real count never
  shows. **Re-check:** render the summary issue, or put the total in the first message. *(low ·
  apps/cli/src/commands/drive.ts, packages/core/src/validate-catalog.ts)* †
- [~] **The pre-flight still scans the agent list once per node.** *Low.* *(preflight-11)* The per-grant memo is
  consulted after `inlineAgent`'s linear find, so an adversarial 2 MiB file with tens of thousands of agents and nodes
  stalls about 2.3 s before the node ceiling, roughly doubling the time to its exit-`2` refusal. **Re-check:** build an
  agent map once per call. *(low · packages/core/src/validate-catalog.ts)* †
- [~] **The pre-flight's bounded test passes without the memo.** *Low; test-side.* *(preflight-12)* Dropping the
  per-grant memo keeps every test green while round 1's 944 KB file then takes about 3 s in the pre-flight.
  **Re-check:** count iterations of a grant across many nodes rather than measuring output. *(low ·
  packages/core/src/validate-catalog.test.ts)* †
- [~] **Nothing pins `agent run`'s `oneShot`.** *Low; test-side.* *(budget-6)* Deleting `oneShot: true` from
  `agent-run.ts`, or the builder's guard on the deadline, keeps every test green, though a one-shot would then send
  the catalog ceiling with a long deadline. **Re-check:** an `agent run` case asserting no cap on the wire and the
  default deadline, and a builder case with `oneShot` and an authored `max_tokens`. *(low ·
  apps/cli/src/commands/agent-run.test.ts, apps/cli/src/chat/session-host.test.ts)* †
- [~] **`officialEndpointOf` is untested.** *Low; test-side.* *(budget-7, docs-2; round-1 budget-5's other half)*
  Making it report a custom endpoint, or a throwing resolver, as official keeps every test green; unreachable for
  Anthropic today, which refuses a custom base URL. **Re-check:** the two `buildChatSession` cases expecting no cap
  on the wire. *(low · apps/cli/src/chat/session-host.test.ts)* †
- [~] **A chat reply longer than 30 minutes still times out.** *Low.* *(budget-8)* The 30-minute cap is below 25
  tokens per second for every ceiling above 45,000, so a healthy reply that streams past it fails as a billed,
  rolled-back timeout; ADR-0101's 2026-11-06 note states both bounds without the trade. **Re-check:** state the
  residual, or cap the chat's `max_tokens` at what the deadline can stream so the reply ends as `length`. *(low ·
  apps/cli/src/chat/session-host.ts, docs/decisions/0101-configured-output-estimates-apply-only-when-the-wire-is-uncapped.md)* †
- [~] **The scaled deadline also bounds a stall, and the stall is retried.** *Low.* *(budget-9, security-4)* A
  pre-content timeout is retryable and the session primary gets two attempts, so a piped `chat --json` on an endpoint
  that keeps the stream open without content waits about 60 minutes per call (each fallback entry adds its own), instead
  of about 4. Each attempt stays bounded and SIGINT cancels it. **Re-check:** keep the default deadline until
  the first content chunk, or for non-interactive drivers, and say so in the note. *(low ·
  apps/cli/src/chat/session-host.ts, apps/cli/src/commands/chat.ts)* †
- [~] **The deadline is sized from the requested cap, not the effective one.** *Low.* *(budget-11)*
  `chatAttemptDeadline` reads `agent.max_tokens` before the wire clamp, so `claude-opus-4-1` with a configured
  128,000 gets 30 minutes for a 32,000-token wire, and a cost-capped chat sending the implicit 4,096 keeps 120 s
  although 4,096 at 25 tokens per second needs 164 s. The note says "effective cap". **Re-check:** size it from the
  planned wire cap, or reword the note and config-spec. *(low · apps/cli/src/chat/session-host.ts)* †

- [~] **The summary's `relavium gate <runId>` asks for `--gate` when two human gates wait.** *Low.* *(runid-8,
  docs-3)* A fan-out paused with no inline prompter (a piped stdin, `--secret-inputs-stdin`) announces both gates, and
  the summary prints one `relavium gate <runId>` with no `--gate`; copied as printed it exits `2` naming the pending
  gates. The same holds beside a gate restored from the checkpoint that is a human one. `relavium status <runId>`
  prints a command for each gate. **Re-check:** print one `relavium gate <runId> --gate <gateId>` per gate through
  `resumeCommandBase`, or point at `status` when more than one human gate may be pending. *(low ·
  apps/cli/src/render/tui/final-summary.ts)* †
- [~] **`list --runs --json`'s record shape is only partly pinned.** *Low; test-side.* *(history-15)* Dropping
  `workflowId`, or replacing the documented `null` for a deleted workflow's slug or a missing start time with a
  fallback, keeps every test green. **Re-check:** assert one whole record with `toEqual`, plus a soft-deleted
  workflow's run and a never-started run. *(low · apps/cli/src/commands/list.test.ts)*
- [~] **The 30-minute chat cap and the `max_cost_microcents = 0` mapping are unpinned.** *Low; test-side.*
  *(budget-12)* The deadline tests read `MAX_CHAT_ATTEMPT_TIMEOUT_MS` rather than its value, so 10 or 60 minutes
  passes; and treating any defined `max_cost_microcents` as a cap, the documented unbounded `0` included, would
  restore the 4,096-token default with every test green. **Re-check:** assert the cap by value, and a
  `buildChatSession` case with `maxCostMicrocents: 0` expecting the catalog ceiling on the wire. *(low ·
  apps/cli/src/chat/session-host.test.ts)* †

- [~] **The summary's human-gate line has no decision flag.** *Low.* *(runid-10)* The human-gate twin of runid-6:
  `relavium gate <runId>` copied as printed exits `2` asking for `--approve`, `--reject` or `--input`. `status` prints
  a command for each decision (history-16 covers the `secret` input case). **Re-check:** keep the gate type on the view's human-gate entry and print
  `humanGateResumeHints`, together with runid-6 and runid-8. *(low · apps/cli/src/render/tui/final-summary.ts)* †
- [~] **`status`'s gate commands omit `--secret-stdin` for a run with a `secret` input.** *Low.* *(history-16,
  docs-1)* `gate` and `budget resume` refuse such a run without `--secret-stdin`, so the `approve:` and `reject:`
  lines `status` prints exit `2` as printed; the refusal names the full remedy. **Re-check:** read the masked secret
  names from `run:started` and print the piped `--secret-stdin` form `gate.ts`'s `secretPipeHint` builds, for human
  and budget hints alike. *(low · apps/cli/src/commands/status.ts, apps/cli/src/gate/pending.ts)* †
- [~] **A run id of `list` turns a printed `gate` command into `gate list`.** *Low.* *(security-1)* `list` passes
  `resumeCommandBase`'s shell-inert check, so `status` prints `relavium gate list --gate <id> --approve`, which runs
  the listing and exits `0` with nothing resolved. Engine run ids are UUIDs; only a crafted `history.db` holds this.
  **Re-check:** refuse a run id that names a `gate` subcommand in `resumeCommandBase`, and make `gate list` reject
  decision flags. *(low · apps/cli/src/gate/budget.ts, apps/cli/src/commands/descriptors.ts)* †
- [~] **No test has a shell-inert run id beside a hostile gate id at the `status` call site.** *Low; test-side.*
  *(docs-2)* The identifier test makes both ids hostile, so a call site that sanitized one of them before building
  the command would keep every test green and print an invented gate id. **Re-check:** a case per id, each expecting
  the flags-only sentence. *(low · apps/cli/src/commands/status.test.ts)* †
- [~] **No pre-flight test has two inline agents.** *Low; test-side.* *(preflight-13)* A lookup that ignores
  `agent_ref`, or reads the first agent's grant for every node, passes every test. **Re-check:** two agents, one
  granting `web_search` and one `read_file`, a node bound to each, in both list orders; land it with preflight-11's
  agent map. *(low · packages/core/src/validate-catalog.test.ts)* †
- [~] **A reply that fills a 200k window fails where the 4,096 cap ended it as `length`.** *Low.* *(budget-13)* On a
  64,000-ceiling model with a 200k window, a first message of about 180k tokens with nothing foldable skips
  compaction, suppresses overflow recovery and is sent with the catalog ceiling; the provider stops with
  `model_context_window_exceeded`, which fails and rolls back the exchange. **Re-check:** cap the default at the room
  the window leaves, or map that stop with committed content to `length`; or record it in ADR-0101's note beside
  budget-3 and budget-8. *(low · apps/cli/src/chat/session-host.ts, packages/llm/src/adapters/anthropic.ts)* †

- [~] **The decided-gate relabel is tested only on a finished run with an approval.** *Low; test-side.* *(runid-11,
  history-17, docs-2)* Every `status` test that decides a gate seeds `decideAfterPause`, which approves and then
  completes the run, and the paused-run test checks the substring `g [human_in_the_loop]`, not its `running` label.
  Limiting the relabel to finished runs, recording only approvals in `decidedGateNodes`, or relabelling a still-pending
  gate's step under a paused run as `completed` each keeps every test that calls `statusCommand` green. The code at
  `3354dda1` is correct; real-engine probes print `completed` for a decided gate and `running` for the waiting one
  under a paused run, and `completed` after a rejection. **Re-check:** a paused two-gate case, one gate decided and one
  pending, expecting `completed` and `running` plus the pending gate's hints; a rejected-decision case through a
  decision option on `decideAfterPause`; and the paused-run test asserting `  running   g [human_in_the_loop]\n`.
  *(low · apps/cli/src/commands/status.test.ts, apps/cli/src/test-support.ts)* †
- [~] **An approved budget gate lists its agent node twice, each row with the node's full cost.** *Low;
  pre-existing.* *(runid-12)* A budget approval re-dispatches the node at attempt 1, so a second `node:started`
  inserts a second step row, and the one `node:completed` closes both, since `stepMatch` matches on run, node and
  attempt 1, with the settled cost on each. `status <runId>` prints `completed agent [agent]` twice, and a `--json` consumer that sums
  step costs gets twice the run's spend. The projection predates 1a; `status <runId>` now shows it for finished runs
  too. **Re-check:** close the gated attempt's row when its budget gate resolves, or give the re-dispatch its own
  attempt number. *(low · packages/db/src/run-history-store.ts)* †
- [~] **An empty `fallback_chain: []` misses the chat's catalog-ceiling default.** *Low.* *(budget-14)*
  `withChatOutputDefault` checks whether the key is present, not whether the chain has entries, and the schema
  accepts an empty chain. An Anthropic chat agent that authors `fallback_chain: []` keeps the adapter's 4,096-token
  cap and the 120-second deadline instead of the ceiling and the scaled deadline that config-spec.md and ADR-0101's
  notes promise. No Relavium generator writes an empty chain; removing the key or setting `[chat].max_tokens` works
  around it. **Re-check:** treat an empty chain as no chain, with a unit case expecting the ceiling; land it with
  budget-6 and budget-7. *(low · apps/cli/src/chat/session-host.ts)* †
- [~] **Two comments overstate since round 4.** *Low; comment-only.* *(docs-3)* `ActiveRunStatus.gatesUnavailable`'s
  comment says it is `true` whenever the run's log could not be read, but a finished run's damaged log leaves it
  unset. `decidedGateNodes`'s comment says the projection never closes a human gate's step row, but a gate that times
  out without approval is settled with `node:failed`, which closes it. **Re-check:** say "an active run's" in the
  first and "a decided human gate's step row" in the second. *(low · apps/cli/src/commands/status.ts,
  apps/cli/src/gate/pending.ts)* †
- [~] **A gate message can soft-wrap into a fake command row above `status`'s real ones.** *Low.* *(security-1)*
  `sanitizeInline` collapses tabs and line feeds but keeps runs of spaces, and the gate message has no length bound.
  A message padded to a guessed terminal width can place a row that looks like `    approve: relavium gate …` with an
  attacker-chosen suffix directly above the real `approve:` and `reject:` lines round 3 added. It needs a guessed
  width, leaves a stray `"` row visible, and a gate message can already carry a plain-prose instruction; the same
  class as round 1's outputs-5 in 1b's register. **Re-check:** bound the printed message's width, wrap it with an
  indented continuation, or put a fixed label row between it and the commands; land it with outputs-5. *(low ·
  apps/cli/src/commands/status.ts)* †

## PR #97 review — fixed findings and recorded lows (2026-11-06)

[Closed findings](deferred-tasks-history.md#pr-97-review--fixed-findings-and-recorded-lows-2026-11-06--december-sweep) · See [nested output masking](deferred-tasks-history.md#command-and-output-masking), [numeric bounds and MCP display](deferred-tasks-history.md#schema-and-validation) and [preflight release notes](deferred-tasks.md#release-notes).

Four reviews of the `development` → `main` checkpoint PR #97 (at `077650a8`) reported about sixty findings, several
rated high. Six verification agents checked each against the code at that commit, with probes, and none held as
high: the gate-type bypass is unreachable from the CLI, the live-run start race was recorded and fails closed, and
the `/export` race needs a concurrent writer. Eight held as medium. By the maintainer's rulings of 2026-11-06 six are
fixed before the PR merges and two are resolved in the record, so the correction owes a D64 rigor pass, a new complete
round and a separate security sitting. The verified PR #97 triage register of 2026-11-06 remains local.

**Fixed (medium):** reconcile's repair could relabel a completed run failed when its owner held its terminal in
the outbox meanwhile (it now reads the outbox again under its claim); a bare Enter on an approval, review or
budget-amount card approved; a card whose gate a deadline decided stayed open and dropped the later answer silently;
the Windows readiness budget; the ADR-0119 and ADR-0120 drafts. **Resolved in the record (medium):** the URL-password
reversal against `main` is stated ([A4](deferred-tasks-history.md#url-credentials)). The [M8 finding](deferred-tasks-history.md#workflow-defaults) names the cloned-repository vector
and closed before MVP-12. **Fixed (low):** the drain now reads the outbox before the open runs (A2); reconcile leaves a run
younger than one lease TTL alone, which narrows 1b's liveness-1 (A1); a crashed run with an unresolved external effect
is settled as `effect_needs_attention` (A4); Esc at the rejection reason cancelled the run (Ctrl-C there still
cancels it: the card watches its input for the key, since Clack reports both as one cancel); the card promised
`auto-reject` where the run fails; `/export`'s own-export rewrite re-checks the file before it replaces it; the
ADR-0118 draft (HMAC grants); history-12; the doc and comment items. The register's plan also listed B3's `?? []` and
B2's missing-vertex fail-closed as one-line fixes; they were recorded below instead. The lows below were not fixed.
**Trigger for every entry:** the next change to the file it names.

- [~] **A corrupt or schema-mismatched outbox line lets reconcile settle its run failed.** *Low.* *(A3)* The
  outbox skips a line it cannot parse, so its run holds no terminal and the repair settles it. A truncated line
  is ADR-0078's accepted floor; a complete line a newer binary wrote is not. **Re-check:** a JSON object with a
  string `runId` that fails the schema holds its run; count unreadable lines and print one fixed diagnostic; never
  hold every run on one bad line, since the file is never compacted. *(low · apps/cli/src/engine/terminal-outbox.ts,
  packages/core/src/engine/engine.ts)* †
- [~] **Isolating an unreadable run would drop its outbox entry.** *Low.* *(A5)* The round-1 liveness-2 fix must also
  make the listing report the unreadable run and the drain hold its entry; a run simply left out of the list has its
  entry dropped as already landed. *(low · packages/db/src/run-history-store.ts, packages/core/src/engine/engine.ts)* †
- [~] **Reconcile's result is discarded.** *Low.* *(A6)* `reconcileInterruptedRuns` and the `run`/`gate` calls
  swallow everything, which hides A3, A5 and a wiring regression. **Re-check:** return a structured outcome and print
  one fixed, secret-free line. *(low · apps/cli/src/history/reconcile.ts)*
- [~] **The run-terminal type set is repeated across packages.** *Low; nit.* *(A8)* **Re-check:** one exported set in
  `@relavium/shared`. *(low · packages/core, packages/db)*
- [~] **The gate-type fit checks skip a missing or non-gate node.** *Low.* *(B1, B2, B3)* Unreachable from the CLI
  (the snapshot schema and the gate producers rule it out), but an embedder's executor can pause an `agent` vertex as
  an approval gate and resume it with `input_provided`; a missing vertex may stall `#resume`; an unknown `gateType`
  throws a `TypeError`. **Re-check:** carry `gateType` on the pending gate and check against it, throw
  `invalid_decision` for a missing vertex, and treat an unknown type as accepting nothing. *(low ·
  packages/core/src/engine/engine.ts, packages/core/src/engine/gate-decision-fit.ts, apps/cli/src/gate/decision.ts)* †
- [~] **An input gate records an empty value on a bare Enter and offers no Reject.** *Low; product call.* *(B8)*
  *(low · apps/cli/src/gate/clack-prompter.ts)* †
- [~] **`gate list` hides the gates of a run a crash left `running`.** *Low.* *(B9)* `status` and `gate` still reach
  them, against commands.md's "the listing and the resume can never disagree". **Re-check:** read every non-terminal
  run. *(low · apps/cli/src/commands/gate-list.ts)* †
- [~] **The own-export rewrite does not fsync the directory.** *Low.* *(C3)* A power loss can bring the old version
  back; the old-or-new promise holds. *(low · apps/cli/src/process/owned-storage.ts)* †
- [~] **Check locked keychain messages in chat (C6).** [Provider resolution](../../apps/cli/src/engine/providers.ts)
  distinguishes several states. Verify the two `missingKeyMessage` paths in
  [the session host](../../apps/cli/src/chat/session-host.ts) with a locked
  keychain and an absent key. Keep the remedies distinct. *(low)* †
- [~] **The chat output default looks the catalog up by model id alone.** *Low.* *(C7)* An Anthropic agent with an
  OpenAI model id gets that model's ceiling; harmless, since Anthropic refuses the id. **Re-check:** require the
  entry's provider to match. *(low · apps/cli/src/chat/session-host.ts)* †
- [~] **The session builders fall back to an env-only key resolver.** *Low; latent.* *(C5)* Every production caller
  passes a keychain-aware one. **Re-check:** make `providers` required. *(low · apps/cli/src/chat/session-host.ts)* †
- [~] **The secret walk and the media walk have no depth bound.** *Low; fails closed.* *(D5)* About 3,000 levels
  make the summary `[unserializable]`. **Re-check:** a depth cap with a fixed marker. *(low ·
  packages/core/src/tools/bounding.ts)*
- [~] **The release tooling refuses semver build metadata and some legal package names.** *Low; fails closed.*
  *(F3)* *(low · tools/cli-package/archive.mjs)*
- [~] **The MCP-orphan guarantee is not tested on Windows.** *Low.* *(F6)* `check.mjs` uses `/bin/ps` and the e2e
  suite skips win32. *(low · tools/cli-smoke/check.mjs, apps/cli/src/harness/mcp-orphan.e2e.test.ts)*
- [~] **Five more Windows tests sit on Vitest's 5 s default.** *Low.* *(F1)* `concurrency.e2e` (twice),
  `fs-workspace-admission` (twice) and `session-effect-turns` timed out in the same slow-runner cohort over 58 runs.
  **Re-check:** watch at least 20 Windows runs after the readiness budget, then give these their own budget if they
  recur. *(low · packages/db, apps/cli)*

**D64 round 1 of the correction (2026-11-06, at `13979d60`)** found one medium, ADR-0118's grant label storing
`argv[0]` verbatim, and fixed it with the lows below it in the correction's own records and tests (the own-run
guard pinned again, the TTL rule bounded on both sides, the event contract's reconcile codes, a logs run-id test,
an own-export identity that also compares `size`, `mtime` and the bytes' SHA-256, so a same-length rewrite inside one
tick of a coarse filesystem clock is caught and its tests no longer depend on the clock, ADR-0118's Session answer and its
"what a grant does not bind" limit, ADR-0120's escape order). These were recorded:

- [~] **A late answer can still be dropped without a notice.** *Low.* *(gates-2, security-7)* The card closes
  when the deadline's `human_gate:resumed` reaches the run view. An answer that lands after the deadline claimed
  the gate but before that event arrives — the timer's few milliseconds, or seconds while the deadline's write
  waits on a busy `history.db` — reaches `engine.resume`, which ignores a decided gate in silence. **Re-check:** keep
  the card registered until its gate's `human_gate:resumed` is seen, or have `resume` report whether it applied the
  decision. *(low · apps/cli/src/commands/drive.ts, packages/core/src/engine/engine.ts)* †
- [~] **A paste or a hotkey can still answer a gate card.** *Low; pre-existing.* *(security-2)* Clack's confirm
  takes `y`/`n` and `h`/`j`/`k`/`l`/space as answers, so a stray paste such as "The deploy looks wrong" approves an
  approval or budget-amount card; only a bare Enter is now safe. The MCP consent prompt shares it. The chat
  approvals have a paste floor (ADR-0057); the gate card has none. **Re-check:** filter the card's input to one
  unmodified keypress and drop bracketed paste, with a real-Clack paste test. *(low ·
  apps/cli/src/gate/clack-prompter.ts, apps/cli/src/mcp/consent-prompt.ts)* †
- [~] **A raced own-export rewrite can leave two exports of one session.** *Low.* *(export-2)* When the file
  changed but still names this session (a second terminal's `/export`, an editor's atomic save), the export
  moves to the next id, and later `/export`s update the lower one. **Re-check:** prevent the duplicate without
  writing over the changed file: an editor's save keeps the session's marker, so a file that changed after it was
  recognized stays as it is, as the changed-file contract says. *(low · apps/cli/src/chat/export.ts)* †
- [~] **No Windows job runs the own-export identity tests.** *Low.* *(export-3)* **Re-check:** add
  `owned-storage-replace.test.ts` and `export-project.test.ts` to the Windows filesystem step. *(low ·
  .github/workflows/ci.yml)* †
- [~] **Check stored status and slugs in `chat list` (sinks-2).** Home now
  routes its slug through `workRowText`. [The command](../../apps/cli/src/commands/chat-list.ts#L88)
  formats the fields directly. Verify storage guarantees and cover corrupted
  rows before deciding what still needs escaping. *(low)* †
- [~] **The reconcile guard against an in-flight resume, and the drain's own-run guard, are unpinned.** *Low;
  test-side; pre-existing.* *(reconcile-1)* The own-run test now pins `#runs` again; the `#resumingRuns` half and the
  drain's claim never had a test. *(low · packages/core/src/engine/run-lease.test.ts)*

**D64 round 2 of the correction (2026-11-06, at `82db354e`)** found two mediums, both in Proposed drafts. ADR-0118's
label took `argv[0]`'s base name before the grammar check, so the secret last segment of a webhook URL passed whole
as `command`, or the tail of an assigned secret, could become the label; the label now names only an `argv[0]` that
is a bare name resolving on the `PATH`. ADR-0120's approval escape covered only controls and bidi characters, so a
zero-width or tag-character run could hide content in an approved diff; it now covers every default-ignorable and
format code point. Fixed with them: the stale gate contracts in `drive.ts` and `prompter.ts`, the decided-elsewhere
notice (above), the hollow directory test and the forged-hash test, the own-export re-check reading the file before
comparing its stat fields (it now reads only the same regular file, no-follow and non-blocking, as `/export`'s own
read does, so a FIFO swapped in no longer blocks and a permission change moves the export on), the `logs`
skipped-row note printing `history.db`'s `seq` raw, and three doc sentences (D3's credential names, the ReDoS
entry's commands, the glossary's and the vision's auto-reject timeout). Recorded:

- [~] **A Reject chosen before an approve deadline still loses to it while the optional reason is typed.** *Low;
  pre-existing.* *(gates-2)* The rejection reaches the engine only when the reason prompt settles, so an `approve`
  deadline that elapses meanwhile approves the gate and the card closes with the notice. **Re-check:** on a card with
  an approve deadline, submit the rejection as soon as Reject is chosen, or show the time left at the reason prompt.
  *(low · apps/cli/src/gate/clack-prompter.ts)* †

**D64 round 3 of the correction (2026-11-07, at `4f259890`)** found two mediums. Closing a card when a deadline
decided its gate opened the run's next card at once, so the keys the user was still typing for the closed card
answered it (Clack's `y` approves); after such a close the run's later gates are now left for the command its
summary names. The card also tells its own decision by what it returned, no longer by a `decidedBy` of `cli`, which
every CLI decision shares. ADR-0120's escape still let U+2028 and U+2029 through, which JavaScript reads as line breaks and a
terminal draws as nothing; the escape is now a closed set (every `\p{C}` code point, every separator but the ASCII
space, every default-ignorable code point and U+2800, with TAB shown as a tab mark). Fixed with them: tests for the
reconcile re-read's per-run check and its claim release, for a deadline deciding another gate while a card is open
and for the legacy budget card's Enter; tests for a swap between the own-export check's last `lstat` and its open;
`gate list`'s ids and `status`'s attempt number on one line; the card-close comments; and ADR-0118's masked spans and
Positive consequence, and ADR-0120's plain drawing, against ADR-0114 §5. Recorded:

- [~] **No test drives a FIFO swapped in between the own-export check's `lstat` and its open.** *Low; test gap.*
  *(export-1)* `O_NONBLOCK` is what keeps that open from blocking; a test would hang its worker on a regression
  rather than fail. **Re-check:** run the case in a child process with a `spawnSync` timeout. *(low ·
  apps/cli/src/process/owned-storage.ts)*
  **Checked 2026-11-24 (PR #102 review; stays open):** the entry is about the own-export identity check (`identityIfUnchanged`,
  `apps/cli/src/process/owned-storage.ts`, whose comment still says no test drives it), not about the forced write. The forced write
  of `chat-export --force` is another path: `2de9eefe` moved it to `process/forced-write.ts`, and `chat/export-force.test.ts` ("a FIFO
  at the target") now drives a FIFO there, there from the start and swapped in after the look, with a **late reader** (a helper that
  reads the FIFO after a second, so a write that waits shows as elapsed time and the test fails instead of hanging its worker). The
  same technique would close this entry for the own-export check: swap a FIFO in between the `lstat` and the open, with a late reader
  at the other end, and assert that the check answers "changed" in under a second. It was not done. †

**D64 round 4 of the correction (2026-11-07, at `2d7f0714`)** found two mediums. Round 3's own fix left the pause
that parked a gate in place after the gate resumed, so once a card closed under the user every later event attempted a
departure and re-mounted the live view, which then stacked one frame per event and drew no streamed text; a resumed
gate now clears it. ADR-0120's closed escape still drew a trailing ASCII space as nothing and dropped a line's
ending from the comparison; whitespace at a line's end now shows a mark per character, and a changed or mixed line
ending shows as `<CR LF>` or `<LF>`, so a whitespace-only or ending-only change never renders as an unchanged line.
Fixed with them: a test that the TTL check runs before the claim, tests that something already at the own export's
path is refused before it is opened, a test for a legitimate attempt number, `gate list`'s empty-result line and
`gate`'s two idempotent notices on one line, ADR-0120's blank-drawing list (U+16FE4, U+1D159) and its plain drawing,
ADR-0118's card and Positive wording, and three comments. Recorded:

- [~] **Keys typed into a card closed under the user reach the shell when the CLI exits.** *Low.* *(security-3)*
  Nothing reads the input once the card closes, so the cooked line discipline keeps the rest of a typed reason, and
  the shell reads it when the run parks and the CLI exits `3`. **Re-check:** keep a raw-mode reader that discards
  input until the view re-mounts, or drain pending input before exit. *(low · apps/cli/src/commands/drive.ts)* †

**D64 round 5 of the correction (2026-11-07, at `882a2ff8`)** found no medium in the code; reconcile came back clean.
It found two in ADR-0120. A new file written entirely in CR LF still looked like its LF twin, since only a differing
or mixed ending was marked; the card now states each side's endings whenever they are not all LF. And secret masking
could hide code a model chose: `Bearer $(curl …|sh)` is masked like `Bearer sk-…`. A masked span holding anything but
credential characters is now flagged, and approving waits until the user reveals it with a deliberate key. Fixed with
them: the escape notation escapes a literal `<U+`, visible right-to-left text and the hand-kept blank list are stated,
ADR-0118 draws each argument on its own line, a test that a chmod after recognition is refused, a test for `gate`'s
resolved-id notice, `/export`'s "next free id" wording, and the card-ownership comments and test names. Recorded:

- [~] **No test pins `gate`'s "already settled" notice sanitizer.** *Low; test gap.* *(sinks-1)* Reaching it needs a
  paused run whose stored id carries controls. **Re-check:** seed one through the run store and resume it with a
  closed handle. *(low · apps/cli/src/commands/gate.ts)* †

**D64 round 6 of the correction (2026-11-07, at `2cc865c7`)** found one medium in the correction: commands.md still
said a losing rejection does not stop later gates, which cbe39064 changed; it now says the run parks on them. It also
found a medium that predates the correction (`d5ed56f4`, already on `main`): the whole gate card ran under the 250 ms
cleanup timer, so every card a person took longer than that to answer printed a false "Run cleanup is still pending"
under it and threw off its redraws. By the maintainer's ruling it is fixed here: the card's timer starts only when the
card is aborted. Fixed with them: the own export's stat fields pinned one at a time, independent of the filesystem
clock (round 5's chmod test needed a fine-grained ctime), the export docblock's wording, the reconcile comment that
called the drain order the protection, the race test's name, and ADR-0118's and ADR-0120's wording after the
narrowing. Recorded:

- [~] **Two CR-92 "not relabelled failed" tests now pass because of the TTL rule.** *Low; test erosion.*
  *(reconcile-1)* They reconcile a run younger than one lease TTL, so the repair never reaches it; the property stays
  pinned by engine.test.ts and history/reconcile.test.ts. **Re-check:** reconcile on a host clock past start + TTL.
  *(low · packages/core/src/engine/m2-e2e-harness.e2e.test.ts, apps/cli/src/harness/durability.e2e.test.ts)* †
- [~] **A deadline that fires while the live view unmounts stops later inline prompts though no card was drawn.**
  *Low.* *(gates-3)* The notice prints and the run parks on its next gate. **Re-check:** set the refusal only when a
  card was drawn. *(low · apps/cli/src/commands/drive.ts)* †
- [~] **No test pins that `/export` moves past a changed own export to another of the session's own exports.**
  *Low; test gap.* *(export-2)* **Re-check:** two own exports, the first changed during the replace. *(low ·
  apps/cli/src/chat/export.ts)* †

**D64 round 7 of the correction (2026-11-07, at `72dee66a`)** found one medium in the correction: round 6's
commands.md sentence said a decision from another process closes an open card, but another process's decision never
reaches the run view; it now says only a deadline does, and what happens otherwise. It found a second medium that
predates the correction, recorded below by the maintainer's ruling. **The maintainer merged PR #97 at `72dee66a`
(merge commit `c04e6c13`, 2026-11-07), before a round came back clean and before the correction's separate security
sitting was held.** Round 7's medium and its lows (the reconcile comments, the TTL rule's either-way clock, two test
comments and a test name) were fixed on `development` after the merge. Recorded:

- [~] **No test pins the own-export read's size-plus-one bound.** *Low; test gap.* *(export-1)* A file that grows
  between the descriptor's `fstat` and the read is caught only by that extra byte. **Re-check:** grow the file from an
  `fstatSync` hook in the race test. *(low · apps/cli/src/process/owned-storage.ts)* †

## Wave 3 NI — recorded low findings (2026-10-25)

Round 1 of the native-identity increment at `fc5af701` accepted it with these lows
([acceptance](phases/phase-2.5.5-hardening-and-remediation.md#wave-3-ni-acceptance--2026-10-25)). **Trigger for
every entry:** the next change to the file it names.

- [~] **The lifecycle smoke's precondition reads can revert to numbers unnoticed.** *Low; test-side.* *(round 1,
  PLAN-NI-R1-1)* Restoring `fs.lstatSync(candidate.owned).ino` at `tools/budget-replay-compat/lifecycle-smoke.mjs`
  lines 325 and 369 still passes `pnpm smoke:budget-replay`: in the collision mode a bigint and a Number never
  compare strictly equal, and in the other modes the real inodes differ. Production's retention identity is
  witnessed separately. **Re-check:** assert both values are bigints before the comparison; reverting either read
  must then fail the smoke. *(low · tools/budget-replay-compat/lifecycle-smoke.mjs)*
- [~] **Nothing tests the projection's `mtimeMs` formula.** *Low.* *(round 1, NI-T-1)* Replacing it in
  `packages/db/src/media-store-paths.ts` `exactStats` with whole milliseconds (`Number(info.mtimeNs / 1_000_000n)`)
  or whole seconds passes every media-store test. The bit-identical claim rests on an author probe of 307 files, and
  a silent change could shift `listHandles()`'s `mtimeMs` and the sweep's age inputs by up to a second.
  **Re-check:** a case that sets a fractional and a negative fractional mtime and asserts the projection is
  `Object.is`-equal to `lstatSync(path).mtimeMs`; both mutants must fail. *(low ·
  packages/db/src/media-store-paths.ts)* †
- [~] **The catalog's dense-multibyte case catches only a byte bound below 1.5 times the character cap.** *Low.*
  *(round 1, NI-T-2)* `apps/cli/src/workflows/catalog.test.ts` writes three-byte characters to about
  1.5 × `MAX_SOURCE_CHARS` bytes, so `BigInt(MAX_SOURCE_CHARS * 3)`, `* 2` or a `>=` boundary in `catalog.ts`'s
  precheck still pass, although a file of four-byte characters just under the character cap would then be refused.
  **Re-check:** use four-byte characters to within one character of 4 × `MAX_SOURCE_CHARS` bytes; the 3×, 2× and
  `>=` mutants must fail. *(low · apps/cli/src/workflows/catalog.test.ts)* †

## Native file identity on Windows — approved increment (2026-10-24)

[Closed findings](deferred-tasks-history.md#native-file-identity-on-windows--approved-increment-2026-10-24--december-sweep)

Scoped limits recorded with NI (2026-10-25):

- [~] **ReFS, Dev Drive, FAT and exFAT do not give unique, stable 64-bit file IDs.** *Low; Windows ReFS/Dev
  Drive and FAT/exFAT volumes.* Microsoft documents that the 64-bit identifier "is not guaranteed to be unique on
  ReFS", and that a FAT file ID is derived from the position of the file's directory entry, which renaming a file
  to a longer name moves. NI makes every comparison exact, so the claim is exact identity on filesystems whose
  64-bit file IDs are unique, such as NTFS, ext4 and APFS. On ReFS two files could share an index; on FAT or exFAT
  a replacement created in a freed directory entry could inherit the pinned ID, so a check would admit it (fail
  open), whatever the comparison's precision. Minimal example: a pinned directory `selected` on a FAT volume is
  renamed to `selected-old` and a new `selected` is created in the freed entry. **Re-check:** if ReFS, Dev Drive,
  FAT or exFAT workspaces become a supported target, read the 128-bit `FILE_ID_INFO` identity, pair the identity
  with a second discriminator such as creation time, or refuse such volumes; native code or a dependency needs an
  ADR. *(low · `apps/cli/src/engine/tool-host/fs-policy.ts`, `packages/db/src/media-store-paths.ts`)*
- [~] **The causal-control source graph's hard-link check still compares `ino` as a number.** *Low; tooling,
  fail-closed.* `tools/usage-coverage-controls/source-graph.mjs` asserts that each copied source file's `ino`
  differs from its original's, so a collision can only refuse a copy falsely; four causal families share the
  file, and NI left it unchanged rather than perturb them. **Re-check:** switch both reads to `{ bigint: true }`
  the next time that file changes. *(low · `tools/usage-coverage-controls/source-graph.mjs`)*

## Phase 2.6.5 deferrals — `CR-93` and `CR-95` (long half), recorded 2026-09-06; `CR-70`, `CR-94` (remainder) and the in-turn overflow continuation, recorded 2026-09-14; the errored-or-aborted turn residual, the pre-upgrade free-page bytes and the estimator's calibration, recorded 2026-09-18

[Closed findings](deferred-tasks-history.md#phase-265-deferrals--cr-93-and-cr-95-long-half-recorded-2026-09-06-cr-70-cr-94-remainder-and-the-in-turn-overflow-continuation-recorded-2026-09-14-the-errored-or-aborted-turn-residual-the-pre-upgrade-free-page-bytes-and-the-estimators-calibration-recorded-2026-09-18--december-sweep)

**Phase closure — 2026-10-11:** W8 merged to `main` in PR #92 and Phase 2.6.5 is complete
with approved deferrals, 49/51 items closed. The
[merge checkpoint](phases/phase-2.6.5-core-reliability-remediation.md#w8-merge-checkpoint--2026-10-11)
joins all seven exit criteria. CR-70/93 and every scoped residual below retain their
existing severity, trigger and narrowed claim; none is marked implemented by phase closure.
CR-70's measurement/recovery prerequisite has merged, but its trigger also requires release
observation and a surface needing carrying. CR-93 remains due before the first multi-tenant
surface ships. CR-95's long continuation and the exact-capacity residual remain separate.

> Written to satisfy [exit criterion 2](phases/phase-2.6.5-core-reliability-remediation.md): a deferral carries
> its **severity**, its **trigger**, and — the part usually skipped — **the product claim it narrows**. The decisions are recorded in the phase register or, for the in-turn continuation, in ADR-0096 §5; only the WORK is deferred.
>
> **A third item, `CR-94`, was not deferred here, and is now decided (2026-09-13).** This note once said no
> maintainer call had been made. One has since been made, in
> [ADR-0097](../decisions/0097-a-budget-approval-is-an-allowance-not-an-exemption.md): the minimum correct allowance
> is built in `W7`, and only the lease's model binding and expiry are deferred. That deferral is recorded below,
> together with the other deferrals the `W7` ADRs made.

- [~] **Carrying tool history into the model's context (`CR-70`).** *High (product).* **Decided and deferred on
      2026-09-13** by the maintainer, in
      [ADR-0095](../decisions/0095-what-an-agent-session-remembers-across-turns.md) §2. `W7` implements a session that persists the *structure* of its tool history (ADR-0095 §1). It carries no prior turn's tool rounds into the next request, so a coding agent re-reads a file it read the turn before.
      - **The claim it narrows.** [agent-session-spec.md](../reference/contracts/agent-session-spec.md) had implied
        that the transcript carries tool messages across turns. It now says they are not carried.
      - **Trigger.** [ADR-0096](../decisions/0096-a-request-is-measured-before-it-is-sent.md)'s measurement and
        recovery have shipped and been observed in a release, and a surface needs carrying. The coding-assistant
        surface is the named candidate.
      - **Constraints the future design inherits** (ADR-0095 §2): in-process only; never across a reseat; a pure
        request projection with a per-turn byte ceiling; no synthesized `read_media` message; engine notes behind
        ADR-0081's role boundary; ids unique per session; validity proven by the live conformance suite; a
        user-scoped `[preferences]` toggle.
      *(high · packages/core/src/engine/agent-session.ts, turn-messages.ts; `CR-70`, ADR-0095)*
      **Scheduled 2026-11-04 (D67):** v0.2.1, right after the CLI MVP's v0.2.0, designed together with ADR-0096 §5's
      in-turn overflow continuation ([current.md](current.md#next-work--the-cli-mvp)); the trigger above is unchanged.
      **What the schedule waits for (stated 2026-11-18, stale-entry sweep):** the trigger needs ADR-0096's measurement and recovery
      *observed in a published release*. The latest published release is `v0.1.1` (cut 2026-06-28; `v0.1.0` is older), which predates ADR-0096 (accepted
      2026-09-14), so no published release carries that recovery yet: the observation can start only after `v0.2.0` is published,
      and `v0.2.1` is the earliest release this item can ship in.
      **Investigation note 2026-11-15:** the maintainer retained that schedule.
      [ADR-0128](../decisions/0128-content-free-tool-receipts-ground-later-chat-turns.md)
      (Accepted 2026-11-15) adds only bounded content-free call/outcome receipts; it
      neither implements raw carrying nor closes this item, and this item's trigger and
      constraints are unchanged. Reuse the
      [ADR-0128 acceptance cases](../decisions/0128-content-free-tool-receipts-ground-later-chat-turns.md#acceptance-and-landing-obligations)
      when designing the separate full-content projection.
  The [phase wording](deferred-tasks-history.md#reference-corrections) was corrected separately. Content-free activity records do not satisfy CR-70.

- [~] **Binding a budget allowance to its model, and giving it an expiry (`CR-94`, remainder).** *Medium.*
      [ADR-0097](../decisions/0097-a-budget-approval-is-an-allowance-not-an-exemption.md) builds the minimum
      correct allowance in `W7`: dispatch-owned, shown, and durable. The lease's two remaining properties are
      deferred.
      - **The claim it narrows.** An approved amount is quoted at one catalog price. **Restated 2026-09-18:** the
        amount is frozen and never recomputed, so if the model's price rises between the quote and the re-run, the
        approved step's first call can exceed it and the step **fails closed** — an approval that kills the step it
        was meant to authorise. That is the failure mode, stated plainly rather than as "is honoured even if the
        price changes".
      - **Trigger.** The first surface on which an approval can be exercised after the quoted model or its price has
        changed — for example an approval queue that outlives a catalog refresh. **`W7` builds the first such
        surface** (`relavium budget resume`, moved here from 2.6.K), and mitigates it rather than inheriting it: the
        command REFUSES a quote whose price no longer matches, telling the user to reject and re-run. Binding the
        allowance to the model it was quoted for, and expiring it, stay deferred behind that refusal.
      *(medium · packages/core/src/engine/budget-governor.ts; `CR-94`, ADR-0097 §3)*

- [~] **Interruption cases ADR-0119 does not retain.** *Medium as first recorded in the closed entry above; not re-rated.* Split out on 2026-11-18. The
      [spec's *Not retained* text](../reference/contracts/agent-session-spec.md#interrupted-turns--adr-0119) is canonical (session-ending cancellation, process death, an
      unclassified throw, a refusal before the message was accepted, a turn in which no provider engaged, and the other cases it lists); there today's rollback
      stays, and a tool that ran in such a turn is disclosed only by [ADR-0098](../decisions/0098-a-session-effect-row-holds-no-result-and-never-replays.md)'s effect row at the next resume.
      **Trigger.** The first surface that needs to show, or resume from, what a failed turn did in one of these cases — a coding assistant replaying a half-finished edit,
      or an audit view over a session's tool use. *(medium · apps/cli/src/chat/persister.ts, packages/core/src/engine/agent-session.ts; ADR-0119, ADR-0098)*

- [~] **Two at-rest residuals `secure_delete` does not cover: a blocked WAL checkpoint, and pages freed before the
      upgrade.** *Low.* Recorded 2026-09-18 with the `secure_delete` decision, and sharpened the same day after a
      maintainer probe on this tree found a planted token absent from `history.db` and present in `history.db-wal`.
      `W7` opens the connection with `PRAGMA secure_delete = ON` and checkpoints the WAL with `TRUNCATE` after the
      legacy clear and after each session-scope sweep, which is what makes the guarantee true — in WAL mode the
      zeroing write is a new frame while the old page image waits in the `-wal` file for a checkpoint.
      - **Residual 1: a checkpoint that cannot run.** A concurrent reader (another `relavium` process holding the
        database open) makes `wal_checkpoint(TRUNCATE)` return a busy result, and old bytes can remain in the
        main database and WAL until the next successful checkpoint. Logical clearing/deletion still commits;
        physical erasure is deferred, not claimed complete. Every later open and session sweep retries the
        checkpoint, including an empty sweep.
      - **Residual 2: pages freed before the upgrade.** `secure_delete` is not retroactive, and `chat-resume` has
        been sweeping committed session rows — which held `result_json` — since long before this change. Only a
        `VACUUM` reclaims those pages, which decision 15 did not take: it needs an exclusive lock other processes
        may contend for.
      - **The claim it narrows.** [ADR-0098](../decisions/0098-a-session-effect-row-holds-no-result-and-never-replays.md)'s
        "no tool result at rest" and [ADR-0050](../decisions/0050-cli-history-db-at-rest-posture.md)'s scoped note
        hold **after a successful checkpoint**, for bytes freed from the upgrade onward — not for a database's
        whole history, and not while a checkpoint is blocked.
      - **Trigger.** A threat model where the file itself is the adversary's prize — a shared or backed-up
        `history.db`, or a move off the single-user local posture ADR-0050 assumes.
      *(low · packages/db/src/client.ts, apps/cli/src/db/open.ts, apps/cli/src/engine/effect-retention.ts;
      ADR-0098, ADR-0050)*

- [~] **The token estimate is not calibrated against real usage.** *Low.* Decided 2026-09-18: `W7` ships the
      heuristic alone. [ADR-0096](../decisions/0096-a-request-is-measured-before-it-is-sent.md) §2 invariant 4
      binds any calibration that is added later — same-shape requests only, gross input including cached tokens,
      reset on a model or provider change — and nothing is built now.
      - **The claim it narrows.** None that ships: ADR-0096 §1 already states that the estimate is a heuristic and
        does not bound the real token count. What it costs is precision — a cache-heavy or tool-heavy session can
        compact slightly earlier or later than a calibrated estimate would.
      - **Trigger.** Measured evidence that the heuristic's error is causing needless compaction or missed
        overflows, which the classified `context_overflow` kind makes observable for the first time.
      *(low · packages/llm/src/adapters/shared.ts, packages/core/src/engine/agent-session.ts; ADR-0096 §2)*

- [~] **Recovering a context overflow that arrives after a tool round (the in-turn continuation).** *High.*
      [ADR-0096](../decisions/0096-a-request-is-measured-before-it-is-sent.md) §5 recovers an overflow only before
      any tool round runs, because re-running the turn would fire its tools again. An overflow at round one or later
      fails the turn, and says that tools had already run.
      - **The claim it narrows.** Overflow recovery covers only a turn that has not yet dispatched a tool.
      - **Trigger.** The first user whose tool-heavy turn dies at round one or later.
      - **Shape.** Compact the prior history, keep this turn's tool pairs, and re-issue only the failed round's call.
        That is the same durable-continuation family as `CR-95`'s long half, and it should be designed with it.
      *(high · packages/core/src/engine/agent-session.ts, agent-turn.ts; ADR-0096 §5)*

- [~] **Process-global catalog and parameter-learning state is not tenant-safe (`CR-93`).** *Medium today,
      High for cloud.* The model catalog and the learned-parameter state live in process-global mutable
      structures. For one local user that is correct and cheap. For a multi-tenant process it means one
      tenant's learning steers another tenant's requests, and one tenant's catalog refresh is visible to all.
      **The claim it narrows:** nothing in a shipped Phase-1/2.6 document — the surfaces that exist today are
      single-user by construction ([ADR-0008](../decisions/0008-local-first-phase-1-cloud-phase-2.md), and
      [ADR-0050](../decisions/0050-cli-history-db-at-rest-posture.md) for the CLI's single-user at-rest posture), so no current
      guarantee is wider than the code. What it narrows is a FUTURE claim: the cloud and managed execution
      modes ([ADR-0012](../decisions/0012-managed-inference-dual-mode.md)–[ADR-0015](../decisions/0015-managed-mode-data-handling-and-compliance.md))
      cannot be described as tenant-isolated while this stands. **Trigger:** the first multi-tenant surface —
      `apps/api`, or any managed-mode gateway that serves more than one account from one process. It must be
      scoped per run/session/tenant BEFORE that ships, not after.
      *(medium · packages/llm/src/catalog/, packages/llm/src/model-catalog.ts; `CR-93`)*

- [~] **A mid-tool-loop budget pause replays the whole loop (`CR-95`, long half).** *High.* The
      **short-term half is closed and shipped** ([ADR-0080](../decisions/0080-durable-effect-journal-and-the-tiered-effect-contract.md)
      §10, 2026-08-18): `agent-turn.ts`'s `turnCommitted = toolTurn > 0` guard refuses a `BudgetPauseError`
      once the turn has dispatched tools, so the replay cannot happen. What is deferred is making the pause
      WORK: checkpointing the continuation — provider messages, tool call/result pairs, round index — so an
      approved mid-loop pause resumes from where it stopped instead of re-running paid provider calls and
      re-performing tool mutations. **The claim it narrows:** `pause_for_approval` in
      [workflow-yaml-spec.md](../reference/contracts/workflow-yaml-spec.md) reads as a general "suspend and
      continue" for any node; for a tool-using agent turn it is a **refusal**, not a suspension, and the
      refusal is disruptive by design. **Trigger:** any surface that pauses a tool-using turn on budget and
      expects it to continue — a desktop approval prompt mid-turn, or a cloud run that pauses for a quota
      top-up. Until then the fail-closed refusal is the honest answer.
      *(high · packages/core/src/engine/agent-turn.ts; `CR-95`, ADR-0080 §10)*

## Phase 2.6.5 `W3` residuals (PR #86, merged 2026-08-30)

[Closed findings](deferred-tasks-history.md#phase-265-w3-residuals-pr-86-merged-2026-08-30--december-sweep) · See the [durable-event test](deferred-tasks-history.md#resource-limits-and-output) and [reference corrections](deferred-tasks-history.md#reference-corrections).

The PR #86 review returned 18 findings. An independent verification round reproduced or refuted each. Seven
were fixed before the merge. **Ten were open at merge.** W8/PR #92 closed the blocker where
[an un-pulled stream dropped the terminal event](deferred-tasks-history.md#phase-265-w3-residuals-pr-86-merged-2026-08-30--december-sweep).
The `whenDrained()` finding remains open. The original findings are recorded here with the
severity, the trigger and the product claim each narrows, per exit criterion 2.

- [~] **`whenDrained()` does not atomically reserve the slot it grants.** *Medium.* Several producers each get
  a resolved promise for the same free slot; measured peak `capacity + N − 1` (11 against a ceiling of 4 with
  8 producers). **The claim it narrows:** "a hard per-consumer ceiling". **Trigger:** concurrent producers,
  i.e. any `max_parallel` above 1. **Do not apply the obvious fix:** a permit with a consume/release lifecycle
  was prototyped and measured to REINTRODUCE the freeze — `agent-turn.ts` awaits readiness before `foldChunk`,
  and `tool_call_*`, `reasoning_start/end`, `stop`, `media_*` and `tool_result` emit nothing, so every such
  chunk leaks a permit. The correct shape moves the await to the emit site, which revises CR-30's producer-await
  and therefore wants an ADR. **ADR-0087 is Accepted with this explicitly OUT of scope** (its Correction 2), so
  its §1 "bounded per consumer" must not be read as a guarantee that holds today. **Corrected 2026-10-10:**
  neither the un-parked fast path nor `#wakeDrainWaiters` reserves outstanding grants. At capacity 2,
  six parked producers and two immediate pulls before their continuations can wake three producers
  and reach depth 3. This is a second schedule of the same residual, not a new deferral; the dated
  [ADR correction](../decisions/0087-consumed-streams-size-bounds-and-run-retention.md#w8-preflight-correction--2026-10-10)
  preserves the original claim and its correction. *(packages/core/src/engine/event-stream.ts)*

- [x] **Dispatch headroom was computed without reservations.** *Medium.* Retry timers can dispatch from the same
  headroom during a batch's durable `node:started` awaits, so a pre-selected batch still starts.
  **The claim it narrows:** ADR-0086 §4's 500-dispatch cap as an exact bound. **Trigger:** a retrying node
  concurrent with a wide ready batch near the cap. *(packages/core/src/engine/engine.ts)*
  Resolved on 2026-12-30 in the [private recovery work](phases/phase-2.7/implementation-log.md#eh--generated-text-work-and-sibling-waits).
  Reserve each fresh start before a batch yields and each retry before
  publishing its promise. A refusal or interrupted claim frees its slot.
  Cover simultaneous retries, a wide batch and a restored existing start
  at the ceiling in `packages/core/src/engine/engine.test.ts`.

- [~] **A redundant `conditionId:handle` edge counts toward fan-out.** *Medium.* The handle is stripped and the
  edge counted as ordinary width, so the same semantic workflow is admitted written one documented way and
  refused written the other. **The claim it narrows:** the spec's statement that a condition's branches are
  alternatives and do not count toward width. **Trigger:** an author who writes the redundant explicit edge
  form the spec documents. *(packages/core/src/limits.ts)*

- [~] **A human-gate payload skips the CR-32 bounds.** *Medium.* `measureNodeOutput` is called and its breach
  discarded, and no aggregate state check runs there. **The claim it narrows:** the 256 KiB per-node and 4 MiB
  accumulated-state contracts. **Trigger:** a gate whose decision carries a payload — the one node output a
  user supplies directly. **Narrowed 2026-09-04:** the discard is deliberate and now documented (ADR-0087
  Correction 5 + the canonical spec) — the gate is already resolved and its vertex already marked completed, so
  refusing there would strand a resumed run with no terminal. What remains open is the residual that leaves: the
  run-level total catches an abusive payload only *at the next node that adds to it*, so a gate that is the
  run's LAST node is never checked at all. *(packages/core/src/engine/engine.ts)*

- [~] **`JSON.stringify` is used as a size measure and validates nothing.** *Medium.* Nested functions and
  symbols vanish, `Map`/`Set` become `{}`, array holes become `null`, and a custom `toJSON` changes the value —
  so a live run and a resumed one can see different data. **The claim it narrows:** that checkpoint/resume
  replays the same state. **Trigger:** any node output holding a non-JSON value.
  *(packages/core/src/engine/size-bounds.ts)*

- [~] **A terminal event has no size bound in either direction.** *Low.* `measureDraft` returns before it
  measures, so the "measured and never refused" wording in ADR-0087 §2, `size-bounds.ts` and the workflow spec
  described an intention no code held; all three now say **exempt** (ADR-0087 Correction 4). The decision not to
  refuse a terminal is correct and unchanged — what is open is that its `outputs`, `partialOutputs` and
  `error.message` have no transitive cap of their own, so the ADR's "events are bounded by size" is narrower
  than its title. **The claim it narrows:** that title. **Trigger:** a run whose final outputs are large.
  Adding a cap would be a NEW bound and wants its own decision. *(packages/core/src/engine/size-bounds.ts)*

- [~] **`retainedSettledRuns` lives in `ADMISSION_CEILINGS`, which is the wrong home.** *Low.* Nothing about it
  is checked at admission — it is a runtime retention limit (ADR-0087 §4), grouped with ceilings that refuse a
  file before it runs. **The claim it narrows:** none directly; it misfiles a constant and quietly enrols it in
  ADR-0086 §9.3's (also unimplemented) host-override promise. **Trigger:** a reader or a host looking for it.
  Not moved here because removing a member from an exported const is a public-API change.
  *(packages/core/src/limits.ts)*

- [~] **ADR-0086 §9.3's host override does not exist.** *Medium.* The ADR promises ceilings "resolve from named
  constants that a host may override" so an operator "does not fork the engine". There is no such seam.
  **The claim it narrows:** the migration story ADR-0086 offers for a previously-valid workflow. **Trigger:** a
  legitimate outlier above any ceiling. Either build the seam or supersede that clause. *(packages/core/src/limits.ts)*

<a id="the-default-chat-agent-cannot-rename-move-copy-or-delete-a-file-found-2026-11-15"></a>

## Default chat agent file operations

- [~] **Decide whether copying needs a dedicated file tool.** The
  [default agent](../../apps/cli/src/chat/default-agent.ts) can move, rename
  and delete files under [ADR-0155](../decisions/0155-file-changes-are-snapshotted-and-can-be-undone.md). See the [structural tests](../../apps/cli/src/engine/tool-host/fs-structural.test.ts).
  No separate `copy_file` is offered. Keep any command-based copy or rename
  acceptance and refusal evidence separate from file-tool approval and undo.
  See the [original request](deferred-tasks-history.md#evidence-for-partially-resolved-findings).
  *(medium, maintainer decision)*

## Decisions needed (maintainer call)

### MVP-11 follow-ups (2026-11-24)

[Closed findings](deferred-tasks-history.md#mvp-11-follow-ups-2026-11-24--december-sweep)

> What [MVP-11](phases/mvp-11.md)'s Step 1 left open or created. The four ADRs ([0145](../decisions/0145-the-cli-has-one-surface-language.md), [0146](../decisions/0146-the-home-and-the-chat-share-one-calm-layout-and-the-first-run-has-no-dead-end.md), [0147](../decisions/0147-a-system-started-question-is-a-sheet-with-a-frame-and-a-wait-clock.md), [0148](../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md)) were accepted on 2026-11-24; the evidence is in [step-1-evidence.md](phases/mvp-11/step-1-evidence.md). Each open entry has an owner.

- [~] **The deep-tier redaction of a provider's error is exact-match only** (`engine/providers.ts`): a provider that echoes a partial or masked form of the key can reach a doctor row. Pre-existing; the popup keeps the scrub and adds none. *Trigger:* the next change to `validateProviderKey`'s error path, with a superset oracle (masks may only be added). *(low · apps/cli/src/engine/providers.ts)*
- [~] **A key-shape hint on the first-run key step** (a key that looks like another provider's is about to be sent to the chosen host). Candidate for the flows step; it would only warn, because key formats change and a heuristic can block a valid key. *Trigger:* the flows step decides, or a report. *(low, UX)*

### MVP-11 PR #103 review follow-ups (2026-11-28)

[Closed findings](deferred-tasks-history.md#mvp-11-pr-103-review-follow-ups-2026-11-28--december-sweep) · See [layout and input](deferred-tasks-history.md#layout-and-input), [popup coverage](deferred-tasks-history.md#baseline-and-inventory) and [the workspace decision](#mvp-11-unit-7-follow-ups-2026-11-27).

> What the external review of [PR #103](https://github.com/HodeTech/Relavium/pull/103) (MVP-11) found that was verified and **left open on purpose**: a decision only the maintainer can make, or a low finding whose fix is structural. Findings that were fixed in the pull request are in its verification record, not here. The ids in brackets (A1, B4, D1, E8 and so on) are the verification ledger's own. Each decision entry names its options; none is decided here.

**Decisions for the maintainer** (owner: maintainer)

- [~] **Gate messages on `--json` (A1).** The human paths (`status`, `gate list`, the clack prompter) now draw a gate's message through `sanitizeUntrustedInline`; `status --json` and the engine's event (`engine.ts` near line 3642) still emit it raw, because [ADR-0049](../decisions/0049-cli-machine-output-contract.md) makes the JSON a machine contract. *Options:* (a) scrub the field on `--json` too (a secret-shaped upstream message is masked; the field's bytes change); (b) leave it raw and document that a consumer must treat it as untrusted. *Trigger:* the maintainer rules. *(medium; needs a secret-shaped upstream output)*
- [~] **The inline spinner repaints on a timer (B4).** [ADR-0145](../decisions/0145-the-cli-has-one-surface-language.md) §9 says nothing repaints on a timer in the inline renderer; the inline busy line spins at about 12.5 Hz (`chat-ink.tsx` near 3137, `chat-store.ts` near 1084). Pre-existing. *Options:* (1) amend §9 to "no timer repaint while idle or waiting"; (2) a static inline busy line (no spinner, at most one elapsed update a second). *Trigger:* the maintainer rules. *(medium)*
- [~] **Approval-card chord tokens (A7).** An approved command line is drawn verbatim, so a line can contain `[Ctrl+Y]`-shaped text that reads like the card's own key. *Options:* (a) escape chord-shaped tokens in the command line; (b) accept it verbatim ("what you see is what you approve"). *Trigger:* the maintainer rules. *(low)*
- [~] **The native prompt's invisible-character set (A2).** The ranges the prompt still accepts are listed in the unit 7 follow-ups ("Native text and masked fields still accept invisible characters"); the maintainer rules the set. *Trigger:* the maintainer rules. *(low)*
- [~] **History shows another project's root whole (E8).** [ADR-0145](../decisions/0145-the-cli-has-one-surface-language.md) §8 says a path is project-relative or from `~`, as given only outside both; the log said a privacy exception (`projectLabel`, `…/last/two`) covered another project's root. That helper no longer exists (it went with `69adb29d`), and the History rows draw such a root whole through `placeLabel` (`notation-surfaces.test.ts` pins `/srv/shared/project` whole); the log lines that claimed otherwise are corrected. *Options:* (a) bring a truncating label back for History; (b) accept the whole path and say so in §8. *Trigger:* the maintainer rules. *(low, privacy)*
- [~] **A first `Esc` is sometimes not enough on a loaded runner (M38).** `home-flow-popups-hosts.test.tsx` (the four refused-`Ctrl+Y` journeys) says `Esc` up to six times, 500 ms apart, until the card is gone: on CI the card was still open (`chord`, busy, `(wait)` drawn) after one `Esc` and after the 2-second wait that followed. The retry made the journey green; **the cause of the dropped first `Esc` was not found.** `nativeActionBusy` is true for as long as the card is open, so waiting for it to clear before the `Esc` would be wrong, and the test therefore no longer pins that one `Esc` leaves. *Next step:* reproduce under load (the CI runner is about one sixth of the author's machine) and read where the `Esc` is dropped (the opening guard, the host's unseen-input path, or the Home's input gate); then restore a single `Esc`. *Trigger:* the maintainer asks for it, or the test is flaky again.
- [~] **The regenerated catalog's two rows (E5, E9).** The snapshot says `deepseek-v4-flash` takes image input (the adapter is text-only, so a picker promises what the adapter refuses) and `gpt-5.6-luna` lost `temperature: false` (a missing flag is read as accepted, so a temperature may now be sent). The fix is an override table in `tools/sync-models-dev`; where it did not land in the pull request, a live provider check decides, and the OpenAI key is not pre-authorised for samples. *Trigger:* the next `pnpm sync:models`, or a provider refusal. *(medium; close this entry if the override landed)*
- [~] **`=before N` is drawn as ` before N …` in the tool review (D2).** Cosmetic. *Options:* fix the words or accept. *Trigger:* the next change to the tool review's labels. *(low)*

**Deferred, no owner yet** (owner: unassigned; each parks on its trigger)

- [~] **The one `/models` popup miss on the runner: the cause was not found.** `drive-home-providers.test.ts` ("picker save") waited 5 s for the popup after one `Enter` and saw no frame (CI run `46150128847`); the file took 44 s there and 40 s here, and six concurrent runs under thirty busy loops and a whole-suite run under four workers all passed. Three mechanisms fit and none was observed: the host refused an open while the card before it was on its way out, the Home dropped a key it had not seen drawn, or the popup's code took over 5 s to load. `openModelsPopup` now repeats the line on the bare Home (every 10 s, up to 30 s) and, when it gives up, names its tries and what the Home said; **a retry is a remedy, not a diagnosis**, like M38's. *Trigger:* it fails again with more than one try in its message (the notice names the refusal), or the next change to `popup-host.ts`'s gate.
- [~] **Limits left alone on purpose by the sweep of the tests' time limits (2026-11-28).** The 1,090 `vi.waitFor` calls in `apps/cli` that use vitest's one-second default (none failed under four workers and thirty busy loops; it cannot be set from the config, and a setup file would have to be copied by `tools/wire-conformance/check.mjs` and added to the usage-coverage `rootFiles`); the wall-clock bounds that guard a cost's shape or the application's own timers (`run-outputs` 5 s IS its assertion; `fs-path-component`, `fs-stage-inventory` and `fs-discovery-ignore-work` 500 to 1,000 ms, which have causal controls; `chat-projection` 100 ms, a latency promise; `native-invocation-native` 4,000 and 4,100 ms against a 4,200 ms deadline); `packages/` (no failure there); and the hook and test limits of the files the causal controls run, which `tools/causal-controls/timeout-setup.mjs` fences at 15 s (a sweep that raised four of them failed three secrets shards). *Trigger:* any of them fails on CI, with the failure rate and the cause measured first.

- [~] **`Ctrl+C` in the `/workflows` export card brings the popup back (C15).** `[r]` passes `onLeave`, `[x]` does not, so `Ctrl+C` there reopens `/workflows` where [ADR-0148](../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) (the unit 8 note) says it closes everything. The export card's Review chord ends with `escape: 'cancel'`, and the native prompt channel ends both `Esc` and `Ctrl+C` in the same cancel, so the card cannot tell them apart. *Fix:* give that step `escape: 'back'`, as the run launch does (the legend then says `Esc back` and `[Ctrl+C] denies`, and the goldens move), and let the card report a leave. *Trigger:* the next change to the export card, or the maintainer asks.
- [~] **The popup host's `onFault` hook is not wired (C19).** `fail(cause)` used to drop the cause; the host now hands it to an optional `onFault` after the popup is closed and the person told, and ignores a hook that throws. Nothing passes the hook yet (`drive-home.tsx`, `chat-ink.tsx` and the surface-matrix hosts would), so a throwing popup handler still leaves only "closed unanswered". *Trigger:* the next change to how a popup's failure is reported to the work owner.
- [~] **A popup's dimmed backdrop leaves the tail of a longer hint beside its box.** In the `/workflows` popup over a Home with one run, the Home's own hint (`… ↓ 1 run · [Ctrl+C] exit (twice)`) is wider than the popup, and its last cells (`wice)`) stay visible to the right of the popup's legend row. [ADR-0148](../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) says the backdrop keeps its words, so this is the design, but a cut word reads as a defect. Found while making the README's tour (the frame was left out of it). *Options:* blank the backdrop row a popup's legend stands on, or accept it and say so in the ADR. *Trigger:* the next change to the popup frame's backdrop, or the maintainer asks.
- [~] **`lazy-load.test.ts`'s `LAZY` list is hand-kept (E16).** A popup module imported statically but missing from it passes the test. *Fix:* derive `LAZY` from `popups/*.ts` minus the eager list. *Trigger:* the next popup added.
- [~] **Structural guards miss computed forms (E18).** `popup-absolute-only.test.ts` (`position={POS}`, an aliased `useInput`) and `glyph-table-only.test.ts` (`String.fromCodePoint(0x2713)`, `‣`) look at literal forms. *Trigger:* the next change to either guard.
- [~] **The surface matrix lacks the stand-alone chat's pre-chat Ink screens (E19).** Provider setup, the resume picker and the restore-retry (`standalone-provider-setup.ts`, `commands/chat.ts`) have no row, so "every surface" is 178 of 180 and also lacks these. *Trigger:* the next change to `product-surfaces.ts`.
- [~] **Matrix escape hatches (E20).** `NOT_COVERED_YET` and `knownFailure` check only that the reason is longer than 30 characters; by design, recorded. *Trigger:* a row appears in both the product table and `NOT_COVERED_YET`.
- [~] **The lint fence is passed by `globalThis['process']`, destructuring, `Reflect.get` and a computed `require` (E21)**, and `assert-fence.mjs` still calls it airtight. *Fix:* correct the comment and the label; ban the forms if one appears. *Trigger:* the next change to `eslint.config.mjs` or `assert-fence.mjs`.
- [~] **The fence fixture does not pin a type import of a banned module (E22)**, and check 5 does not assert `allowTypeImports !== true`. *Trigger:* the next change to `assert-fence.mjs`.
- [~] **The fence looks at direct imports only (E23).** `home-attention.ts` reaches `@relavium/db` through `home-store.ts`, and `home-projection.ts` reaches `node:util` through `default-agent.ts`, while a document says "imports nothing from `node:`". *Fix:* amend the sentence or move the constant. *Trigger:* the next change to either module.
- [~] **Real-time waits in two sheet tests (E27).** `card-wait.test.tsx` and `sheet-frame-grid.test.tsx` wait on the wall clock. *Fix:* wait on a predicate. *Trigger:* either file is flaky on CI, or the next change to it.
- [~] **A media `AbortSignal` test checks only the type (E25b).** *Trigger:* the next change to the media path's cancellation.
- [~] **Migration `0023` hard-codes its kind and mode lists (E4).** They are not derived from `SESSION_RECORD_KINDS` and `CHAT_MODES`; a new mode could fail on an upgraded database. *Fix:* a drift test that reads the migration. *Trigger:* a new record kind or chat mode.
- [~] **Inline reseat and the three documents (B8).** After a `/models` reseat on the inline renderer, `/copy`, `/edit` and `/scrollback` carry only the entries since the reseat (`accessibility.md` and `chat-session.md` now say so). *Fix:* keep the carried entries for the documents. *Trigger:* a report, or the next change to the reseat's view.
- [~] **The inspection limit is off by one at 8192 (D6).** The cap counts required inspection intervals (8,192, `chat-session.md`), and `inspected` also holds the required target's own interval, so a document with exactly 8,192 separate required intervals plus a target that does not merge with them yields 8,193 and is refused with "Inspection limit exceeded"; it fails closed (Allow stays locked, deny works). *Trigger:* the next change to `tool-review-projection.ts`.
- [~] **A non-diff approval's `[v]` is labelled "full diff" (D4).** Wording only. *Trigger:* the next change to the inspection popup's labels.
- [~] **`shownExactly` refuses a secret-shaped path (M6).** `engine/mcp-consent-gate.ts` near line 467: a path that looks like a secret is not "shown exactly", so the consent card refuses it (the safe direction). *Trigger:* a report of a legitimate path refused.
- [~] **Unit 8's frames (F22).** `mvp-11/unit-8/` has no README of its own (`mvp-11/README.md` lists the frames), and the review reports frames and clipped captions that no longer match the build (01, 04, 09, 11, 14, 17, 18, 24, 25); the plan's concept frames are drawings, not screenshots. Not inspected here. *Fix:* redraw or mark superseded. *Trigger:* a reviewer asks, or the next change to a frame.
- [~] **The History search and the `@` list lay out at 74 columns while the content column is 68 (B9).** A long name can reach the margin's gutter; the documents do not say so. *Fix:* use the content width, or write the exception. *Trigger:* the next change to those lists in `chat-ink.tsx` or `home-app.tsx`.
- [~] **The question card's own answer is not screened for width-risk characters (A6)** (`question-card.ts` near 247 to 266; the prompt editor's half is in the unit 9 follow-ups). *Trigger:* the next change to the card.
- [~] **The `@` picker inserts a raw file name (A16)** with no control or bidirectional filter (`chat-ink.tsx` near 1998). *Fix:* refuse names where `sanitizeInline(path) !== path`. *Trigger:* the unit 7 `@` follow-up, or a report.
- [~] **Focus keys on the work page (C9).** [home.md](../reference/cli/home.md) names typing and a paste as the keys that return focus to the prompt; `Tab`, `PgUp`/`PgDn` and `Ctrl+R` do too. A product choice, not a documentation fix; the document is left as written. *Trigger:* the next change to the work page's keymap.
- [~] **A screen-transform freeze was reported and not reproduced (C12).** `home.md` makes no such claim; pre-existing and unproven. *Trigger:* it is reproduced.
- [~] **No error boundary round the Home or chat body (C18, M71).** [ADR-0148](../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) gives each popup a boundary that closes it unanswered so that a throw does not cancel a hosted run; the Home and chat body have none, so a render throw there ends the screen by the renderer's error path. Designed that way for now. *Trigger:* a reproduced render throw.
- [~] **`/resume` is never dim in the Home-hosted chat's palette (M1).** The bare Home passes `hasSavedSessions` (`home-controller.ts` near 3817); the Home-hosted chat branch omits it on purpose, with a comment, and [ADR-0145](../decisions/0145-the-cli-has-one-surface-language.md) §7 does not record it. *Trigger:* the next change to the palette's availability.
- [~] **Architecture and upkeep (M69, M70, M74, M75, M76, M77).** `home-controller.ts` is about 4,970 lines with 48 dependencies and a hand-kept list of seven timers (`stopHostedTimers`); the "one overlay record" ends at the state-to-flag mapping (`homeOverlayFlags`, `overlayFlagsFrom` are written by hand); four status-to-role maps and three cost formatters remain (`history-model.ts`, `run-detail-model.ts`, `format.ts`, `home-workflows-popup.ts`); the wall-clock ratio test `perf-budget.e2e.test.ts` is only as steady as the runner, and `terminal-widths.test.ts` runs 37 to 44 s against vitest's 60 s worker limit; `home/` and `render/tui/` depend on each other at the directory level; the depth-two `openChild` of the popup host has no production caller and `agent-sheet.ts` is a shim for a frozen test. *Trigger:* the next change that adds a timer, an overlay or a popup, or a structural pass (the controller's split is also in the unit 7 follow-ups).
- [~] **The unreadable global artifacts directory's message names no command (M5).** `GLOBAL_ARTIFACTS_UNREADABLE` says "check directory access before moving or importing files"; no fix needed now. *Trigger:* a report.
- [~] **The tmux measurement table has no provenance in git (E12).** `tmux-measurements.test-support.ts` is a hand-copied table; the measurement script and its raw output are not committed, so the table and the viewport could change together and stay green. Its header now names the source. *Fix:* commit the script and the raw output when available. *Trigger:* the next measurement run.
- [~] **`surface-language.md` is not yet a page of links (F8).** It restates rules that live in the ADRs and the reference pages (the wait clock, the grid, the Runs screen); the two words that had drifted are corrected (yellow, "landing or work page"). *Fix:* replace each restatement with a link. *Trigger:* the next change to a rule it restates.
- [~] **The first-run popup opens in the second frame, not the first (C7).** `onRendererReady` opens the offer after the Home's first frame, so the plain Home is drawn once and the popup follows over it; the ADR and `home.md` said "first frame" and now say what is built. *Fix:* start the controller with the popup open. *Trigger:* a measured flicker on a real terminal, or a maintainer ask (the older line under *unit 7 follow-ups* is the same item).

### MVP-11 close-out follow-ups (2026-11-28)

See [the command inventory](deferred-tasks-history.md#baseline-and-inventory) and [release notes](deferred-tasks.md#release-notes).

> What the close-out audit ([closeout-evidence.md](phases/mvp-11/closeout-evidence.md)) found and left open on purpose: the code was final at `03d923f3` when the audit was written, so tests and comments were not touched in unit 10 (the CI fixes of the pull request changed a little production code afterwards: see the evidence's header). None is a blocker.

- [~] **`render/no-shell-remedy.test.ts` holds 36 reasoned allow-list entries, 16 of them drawn inside the TUI** (script-only by design, OD-20), and its wrong-remedy check is surface-aware only for the 26 files in `FILE_SURFACES`. *Trigger:* the next change to a file on the list; every entry should name the surface that offers the command.
- [~] **No automated source sweep for money notations** (`render/notation.ts` is the one module; a grep found no hand-formatted amount, but nothing fails a new one), and `keyHint`/`legendItems` (24 call sites outside `legend.ts`) are exempt from the required exit label. *Trigger:* a report, or the next change to `legend.ts`.
- [~] **`check-fs-mutations-2of2` failed once in the unit 10 gate with `Native child target body receipt missing` (`provenance.mjs:156`) at a load average of 56 and passed alone in 721 s with the same tree.** One failure in two runs; the cause is not confirmed (the native child's receipt may race a loaded machine). *Trigger:* it fails again in CI or locally on a quiet machine: then read the lane's receipt writer and the native child's deadline; until then do not run the gate beside other heavy work (the isolated-worktree recipe and a still machine).
- [~] **CI on `development` was red from 2026-11-26 to 2026-11-28 and nobody read it** (`home-flow-popups-hosts.test.tsx` failed on every run from unit 7 on; `tool-review-screen.test.ts` and the worker timeout joined in unit 9): the local gate and the suites passed because this machine has several times the runner's cores. Fixed in the pull request's second head (see the close-out evidence). *Trigger:* any push to `development`: read its CI run before the next unit; test-time budgets are about the runner (60 s per file without a turn of the event loop, 5 s per test), and `pnpm exec vitest run --maxWorkers=2` is the closest local imitation.

### MVP-11 unit 9 follow-ups (2026-11-27)

The [conjunct script decision](deferred-tasks-history.md#layout-and-input) also covers the PR #103 finding.

> What the six review rounds and security sittings of [unit 9](phases/mvp-11/implementation-log.md) (the transcript grid) left open on purpose. None is a blocker, high or medium finding at the final head; the log's "Unit 9: decisions, accepted limits and what is owed" table is the longer record. Several need the maintainer.

- [~] **The screen's protection was measured on tmux 3.7b only.** The screen filter and the width rewrites (the classes a terminal draws wider than the layout library measures) were verified against widths measured on tmux, per code point and as sequences (sequence differentials over about 1,500,000 strings: random, natural paragraphs in 35 scripts and a pairwise product of 823 character classes, 0 undercounts at every seed including a held-out one); iTerm2, Terminal.app, VTE, the VS Code terminal and Windows Terminal were not measured, and a terminal in a CJK ambiguous-width locale or without ZWJ support can still wrap a row into the margin (autowrap-off, `ESC[?7l`, was judged Ink-wide and not done). *Trigger:* the Windows runbook rows 46 to 50 and a measurement on the other terminals (`r2s9/measure.py` is the recipe: write the string after an `A`, read the cursor with `ESC[6n`).
- [~] **The screen draws ordinary text differently in five narrow cases so that it cannot be wider than the layout counted** (round 3, 2026-11-27): every skin tone is not drawn (tmux joins a tone to only 74 of the 138 modifier bases; `☝🏽` and `🏃🏽` drew 4 columns where 2 were counted); the nine text-default emoji bases (☝ ⛹ ✌ ✍ 🏋 🏌 🕴 🕵 🖐) gain U+FE0F; Thai and Lao are drawn decomposed (a drag-copy of the screen copies that form); U+0600 and U+06DD are dropped; the Mongolian free variation selectors are dropped; a lone regional indicator carries a ZWNJ; a ZWJ before a pictograph is dropped unless an emoji sequence precedes it. `/copy`, `/edit`, `/scrollback` and the session file keep every byte. The approval card escapes these classes visibly (`<U+XXXX>`) and the question card escapes all labels of a set when two would draw alike. *Trigger:* the maintainer's ruling after measuring iTerm2, Terminal.app, VTE, the VS Code terminal and Windows Terminal; a terminal that joins tones correctly could keep them.
- [~] **The measure counts a cluster of more than one code point by the sum of its code points unless tmux was shown to join it** (wave 5, 2026-11-28; the default was inverted after five sittings each found a width class the earlier lists lacked). On tmux natural text is exact (72 sentences in 35 scripts: 0 % wider, except Sinhala 4.55 % for its ZWJ yansaya); a terminal that draws a conjunct in fewer cells than the sum (a clustering terminal) gets Hindi rows wrapped early (about 20 % more rows for a Hindi paragraph). Joining_Type is approximated by script (V8 does not expose it). *Trigger:* a measurement of iTerm2, Terminal.app, VTE, the VS Code terminal and Windows Terminal; a terminal that clusters correctly could keep the narrower measure behind a capability test.
- [~] **The pre-fitting of text that Ink would fit itself is by the repo's measure, and Ink's own truncation is not relied on** (it was found on the real binary to cut by one count and slice by another): the `@` picker, the history search, the native prompt, the palette query, the unwindowed draft (a cluster wider than the row is drawn `?`, display only), the denial reason and the run screen. Not driven on the real binary: the card-form native prompt and the run screen (in-process tests only). *Trigger:* the next change to `native-prompt-view.tsx` or `RunApp.tsx`.
- [~] **The live stream's forced cut** after 1,024 held units can undercount by one column once in about 300 joins (a ZWJ chain across the cut; the margin of at least 6 absorbs it), and an unterminated `ESC ]` makes the terminal stream show nothing more of the live tail (the committed reply is complete; existing behaviour). Not fixed: an exact cut needs a neutral position and none exists. *Trigger:* a report.
- [~] **The word rule does not fold a punctuation lead** (`‘you`, `"you`, `«you»`, `·you`, `…you`, `*you`, `-you`) or a lookalike letter of another script; ruled by the lead as noise cost (a quotation or a bullet would fire the word on ordinary prose). *Trigger:* a report.
- [~] **`tmux-measurements.test-support.ts` is about 3,900 lines** (the measured sequence classes and 581 tmux values of the seed-9401 sample) and `tmux-whitelist.test-support.ts` holds the whitelist evidence compactly (counts, the zero set as 331 ranges, generators); the differential generators stay in the session scratchpad, not the repository. *Trigger:* trim the first file if its size is a nuisance; each entry is a real tmux 3.7b value.
- [~] **Marker glyphs are blanked on model-written rows** (the person's turn too): a breadcrumb `Settings › Privacy` shows and drag-copies as `Settings   Privacy`; `/copy`, `/edit` and `/scrollback` keep the glyph. Accepted as the cost of the defence in depth. *Trigger:* the maintainer's ruling; a placeholder (`·`) instead of a space is a candidate.
- [~] **The inline role word fires on ordinary prose that starts with `You`, `Note`, `Tool` or `Agent`** (a speech reader hears `agent You can …`); case is folded on purpose (speech does not distinguish it). Look-alike letters of the four words are not folded: Cyrillic, Greek, Latin small capitals (`ʏᴏᴜ`, `nᴏte`), IPA (`yɵu`), the Latin alpha and script g (`ɑgent`, `aɡent`), Armenian (`yօս`), Cherokee (`Ꭺgent`); a confusable-skeleton fold (UTS #39) would catch them. Below 28 columns the word `agent` does not fit its margin. *Trigger:* a report from a screen-reader user.
- [~] **The status line drops `turns` at 80 and 81 columns** where the frame's own session fit before (the 74-column budget; the frame draws `ask` and `ctx 18%`, the code `ask mode` and `ctx 18% used`); a test pins today's behaviour. *Trigger:* the maintainer decides whether the frame or the wording wins.
- [~] **The prompt editor's draft wrap keeps the break space** (a draft that fills a row exactly wraps to a row with one leading space) and the editor does not pass a pasted draft through the screen filter: its cursor math needs the whitespace-retaining wrap. *Trigger:* the next change to `prompt-window.ts`.
- [~] **Small nits:** the tail-follow window can start on a separator row (two blanks under the header, about 3 in 10 scrolled captures); a single transient frame was seen once in about 25 question-card openings (not reproduced in 12 replays); a `/clear` intro hugs the previous chat's last summary row; `1 omitted calls` (singular/plural; the documents carry the same sentence); `transcript-guard.ts` holds `TEXT_FORM_YOUR_TURN` and `noticeLines` only (rename with its two fence-list entries); the Windows runbook row 35 and a few `/agent` lines still say "sheet" (unit 8 made it a popup).
- [~] **`popups/report-hosts.test.tsx` "the Home's own landing does not change" failed in two of the first eight loaded runs of the unit 9 tree and never again in the next ten** (last assertion: a popup was open after `/workflows`); not reproduced alone (6 runs), under 12 or 24 concurrent copies, or beside a full suite. Candidate cause, unconfirmed: a late popup from the held `/cost` report port under extreme load (the machine's load average was about 50 at the first failures). *Trigger:* it fails again in CI: then wait for the report port's lazy load in the test.

### MVP-11 unit 7 follow-ups (2026-11-27)

> What the two review rounds and the three focused security sittings of [unit 7](phases/mvp-11/implementation-log.md) (the Home as two pages, the directory-scoped work page, the chat's presentation) left open on purpose. None is a blocker, high or medium finding; the log's "Unit 7: decisions, accepted limits and what is owed" table is the longer record. Several need the maintainer.

- [~] **`logs`, `status` and `gate` do not accept the 8-character id every Home row ends with** (`relavium logs 4f6f0f4c` → `no run found`; the History footer and the unreadable card show the whole id). *Decision:* read-only commands accept an unambiguous prefix of 8 or more characters (git-style); `gate` stays whole (a consent path). *Trigger:* the maintainer's ruling.
- [~] **A Home opened in a subdirectory of a project, or in a directory with no work of its own, shows nothing of the project's runs and sessions** and gives no pointer (the Home lists this directory only). *Decision:* a quiet one-line pointer on an empty Home (`/resume lists sessions from other directories`), and whether the project root (not the cwd) should be "this directory" for a monorepo. *Trigger:* the maintainer's ruling.
- [~] **A failed run is Attention while it was *created* within 7 days** (`created_at` is the indexed column): a gated run created 8 days ago that failed a minute ago is a Runs row. *Trigger:* the maintainer confirms or asks for completion time (needs an index).
- [~] **Old rows recorded under a non-canonical `project_root`** (a relative `.` or `work`, a trailing slash, a symlink spelling) are invisible to every Home (History "all" still lists them); no migration was written. *Trigger:* the maintainer asks for a one-time normalisation.
- [~] **`relavium run` refuses a workspace at or inside `<repo>/.relavium` and, by a lexical check only, a credential-store alias** (an alias whose real target is a credential store, e.g. to `~/.azure`, is not refused at admission; the first leg's floor still refuses the reads). *Trigger:* the maintainer confirms the `.relavium` refusal or asks for a policy-based check.
  The PR #103 finding F21/E10 refers to this same scripted exit-2
  refusal. The changelog calls it out under Security. The maintainer’s
  confirmation is still outstanding.
- [~] **The directory-changed check (a repointed symlink under an open Home) leaves three residuals**: the start leg's MCP spawn uses the spelled cwd after the consent card (a swap there spawns in the other directory before the check refuses and tears it down); the resume leg is not re-checked after its awaits; the hosted run's tools follow the link at run time. Each needs write access to the link's parent. *Trigger:* a report, or the next change to `run-host.ts`.
- [~] **The Home's refresh cost**: the failed-in-window count is O(failed runs of ALL projects in 7 days) (50,201 failed rows: 19 ms) and the paused reads cost the paused runs of all projects (1,516 paused: 1.6 ms). *Trigger:* 10,000 failed runs a week or 10,000 paused runs across projects: add the index `(project_root, status, created_at DESC, id DESC) WHERE deleted_at IS NULL` (a migration with its plan pin).
- [~] **Hang-class mutants** (loops that lose their progress step cannot be stopped by any test timeout): `growInTurn`, `drainSlideQueue`, the `hintRow` span loop, `urgentIndicators`, `entryIndexOf` (the `ENTRY_SCAN_MAX` bound does not guard a lost step). Not a production risk (the loops are well-founded); a `maxIterations` guard in each would make a mutation run safe. *Trigger:* the next change to any of them.
- [~] **The held opener is a take-back, not a drop**: a held key shows one character for 30–100 ms; repeat rates slower than 150 ms are not recognised; a value that starts with the opener's character twice within 150 ms loses both. *Trigger:* a report; revisit with the kitty keyboard protocol's release events.
- [~] **Native text and masked fields still accept invisible characters of the class they refuse** (U+0600–0605, 06DD, 070F, 0890–0891, 08E2, 17B4–17B5, 180B–180D, 180F, 2065, 206A–206F, FE00–FE0E, FFF0–FFF8, 110BD, 110CD, 13430–1343F, 1BCA0–1BCA3, E0080–E0FFF; several are legitimate in scripts) and the confirmation's visible folds (NFKC of full-width forms and ligatures, host glyphs blanked, chord tokens replaced, key-shaped values redacted) differ from the started value. *Trigger:* the maintainer rules the set; or draw them visibly in both places.
- [~] **Typed-text sinks not probed for control characters**: the palette query, reverse search, the mention query, popup text fields other than the native ones. The chat's picker rows still use the plain sanitiser (the Home's use the full row scrub); a key-shaped file name draws raw after a pick (`Enter` refuses it); a draft restored after a resumed chat keeps the `@name` text without its attachment (it sends plain text); two files that differ only by a zero-width character draw the same picker row. *Trigger:* the next touch of the editor path.
- [~] **The Home's work page at fewer than 7 list rows** (an open palette block, a notice with its own reservation, exotic sizes): the lowest sections go first and vanish with no marker (documented in the allocator). *Trigger:* a report.
- [~] **Open Home polish from the observation sittings** (low): the hosted-run row names the run by its short id (a workflow name needs `RunHostSnapshot.active.workflow`); the chat's `/help` `Ctrl+C` verb names both destinations; the popup covers 4 of the 5 prompt-block rows of a chat at 80×24 (ADR-0148 geometry); the first-run popup is not in the Home's very first frame; the exit summary keeps the old footer words; `entryLines` words one omitted call as "1 omitted calls"; the second `Ctrl+C` on the Home keeps losing an unsent draft (registered, ADR-0115). *Trigger:* unit 10's polish sweep.
- [~] **Structure**: `createHomeController` is over 3,300 lines (extract the slide machine and the "screen origin and row-focus return" block; the `HomeDeps.pageSlide` seam has no production caller); `render/notation.ts` imports `render/tui/viewport.js` (move the display-width helpers to a leaf); the Gemini adapter classifies a connection failure as `unknown`. *Trigger:* the next change to those files, or unit 10.

### MVP-11 unit 8 follow-ups (2026-11-27)

[Closed findings](deferred-tasks-history.md#mvp-11-unit-8-follow-ups-2026-11-27--december-sweep) · The [inspection height decision](deferred-tasks-history.md#layout-and-input) also covers unit 8.

> What the three review rounds of [unit 8](phases/mvp-11/implementation-log.md) (the sheets with a wait clock, the inspection popup, the Home's management popups and the Runs screen, the `/mode` redesign) left open on purpose. None is a blocker, high or medium finding at the final head; the log's "Unit 8: decisions, accepted limits and what is owed" table is the longer record. Several need the maintainer.

- [~] **A widening in `/mode` is one `Enter` with no dwell on the highlighted row.** Two reviewers proposed counting an `Enter` on `accept-edits` or `auto` only after that row's frame was acknowledged for `POPUP_SELECT_SETTLE_MS` and after the quiet gap; the plan ruled one key (OD-25, D84) and the guards are the opening guard (500 ms, the frame seen, plain `Enter` only) and the record of the widening; `Shift+Tab` and a typed `/mode auto` are as fast. *Trigger:* the maintainer's ruling.
- [~] **The blank row before a popup's legend that frames 01 to 17 draw is not delivered** (the 80×24 body cannot afford one row for every popup). *Trigger:* the maintainer confirms, or a taller floor.
- [~] **The MCP consent card of a hosted leg is outside the sheet frame** and the question card has no `(wait)`. *Trigger:* a rule row that fits the worst admissible card (520-character executable and directory) or a lockout layer for the question.
- [~] **A resize from 90 to 80 columns leaves a stale clipped row** on the plain Home, the Runs screen and the Home gate card (it reproduces on the plain Home that unit 8 did not touch). *Trigger:* the next change to the Home's resize path; check with the matrix's resize cells.
- [~] **`openHomeWorkflows` and `openHomeAgents` are closure factories above complexity 15** (the pattern of `doctor-session` and `models-session`; Sonar may flag them). *Trigger:* a Sonar run on the PR; split into a state class if it flags them.
- [~] **Small follow-ups:** the `chat.mode-prompt` matrix cell draws the old native startup-default card that no product path opens (retire it with `static-rows-properties.test.tsx`'s use); `render/tui/help-sheet.ts` holds the Home's key table and its name is stale; `[c] chat` on an agent flashes `Working…` for about 110 ms and nothing names the agent afterwards; the `/run` confirmation popup returns at eight rows instead of eleven after a resize; backdrop fragments (`twice)`, `ice)`) stay beside popups at 80 columns; the matrix has no `End` key, so no cell shows the highlight on the last run of an overflowing detail (the golden recorder covers it); the inline wait clock drops the time across a year boundary; six defensive duplicates in the popup handlers (the reducer already gates the same keys) are kept as defence in depth. *Trigger:* the next touch of each.
- [~] **A key within 500 ms of a reopened popup is dropped without a word** (the opening guard of ADR-0148 §3 acts on a popup that `[x]` or a refused `[r]` brought back; the legend offers the key meanwhile). *Trigger:* a report; consider a one-line cue or skipping the settle for a popup the person has just left.
- [~] **The Home's work row still draws a stored workflow slug's `[Enter]` as typed** (unit 7's `workRowText`; the gate card's title folds key lookalikes since unit 8). Reachable only with a tampered database (workflow ids are kebab-case). *Trigger:* the next change to the work row's scrub.
- [~] **Two untested wiring fallbacks and one memory:** the refused-reopen fallbacks in `drive-home.tsx` and the matrix `home-host.tsx` (they say the flow's word on the Home's channel), and the Runs screen's `activeFocus` (proven on the binary only). *Trigger:* the next change to either.

### MVP-11 unit 6 follow-ups (2026-11-26)

[Closed findings](deferred-tasks-history.md#mvp-11-unit-6-follow-ups-2026-11-26--december-sweep)

> What the two review rounds and the focused sitting of [unit 6](phases/mvp-11/implementation-log.md) (the flows and the first run as popups) left open on purpose. None is a blocker, high or medium finding; the log's "Unit 6: decisions, accepted limits and what is owed" table holds the rest.

- [~] **The secret scrub's `sk-` rule does not redact a key glued to a word character** (`yyyysk-ant-api03-…`, `_sk-ant-…`; with `/`, a space or `-` before it the key is `[REDACTED]`): a `/import` refusal that quotes a path the person typed re-displays text they typed into an unmasked field. Nothing leaves the machine; before unit 6 the same text reached the screen through the relative name. *Trigger:* the next change to `packages/llm/src/scrub-secrets.ts`, with a superset oracle (masks may only be added; the secrets controls pin its anchors). *(low · packages/llm/src/scrub-secrets.ts:136)*
- [~] **`storedWords().interrupted` says "the default was not saved" whenever the flow is aborted, even after the starter write was published** (`onboarding/wizard.ts` ~765, used by `chooseStarter` and `report()`). Unreachable today because `drive-home.tsx` publishes synchronously and returns before `report()` reads the signal; only that timing keeps the sentence true now that `Esc` cancels in the starter wait. *Trigger:* any change that lets the publication await after it has published; choose the line from the starter's outcome once the write has returned. *(low · apps/cli/src/onboarding/wizard.ts)*
- [~] **`SHELL_PROVIDER_REMEDY` replaces a `/pricing` refusal that merely quotes `provider add <word>` in a model id** with "Connect … with /providers first". Misleading, still a refusal, nothing is written; kept because the guarantee that a popup names no shell command outranks the sentence. *(low · apps/cli/src/render/tui/pricing-card.ts)*
- [~] **Home's refusal of a config rewrite while no card is open is unpinned** (`drive-home.tsx` `publishPreference`, `|| !native`; ADR-0148 §6): every caller runs inside an open flow, so no public seam reaches it. *Trigger:* the next change to the publication path; inject or export `publishPreference` and pin it. *(low, test)*
- [~] **Five real-clock host test files take about 160 s sequentially** (`drive-home-providers`, `home-flow-popups-hosts`, `home-project-init`, `keyless-journey`, `native-prompt-framed-hosts`; 0 failures in 30 runs at low load and in 6 under load 37); two single tests sit at ~9.9 s against a 30 s ceiling. *Trigger:* the CI time budget bites, or the next gate speed-up; move them onto the injected clock (`native-prompt-lock.test.ts` shows the pattern). *(low, test)*
- [~] **Polish found by the observation sittings** (each low, UX; none breaks a flow): chat `/export`'s `Esc` closes silently where `Ctrl+N`, an early `Ctrl+Y` and a stray key say `Nothing exported…`; a failed write shows the generic storage sentence; `/pricing`'s write wait shows an empty body; `/init`'s failure says the same thing twice; the stand-alone first-run end frame (about 36 ms) says "Connected" twice; an empty `/resume` page still names `↑/↓ select`, `PgUp/PgDn page` and `Page 1`; `/doctor`'s `[r]` moves the cursor to the first row; the first-run `Official endpoint:` hint wraps like a row; `Esc` back from the key step resets the consent cursor to `Not now`; the cancel words and `Ctrl+N` verbs differ per flow. *Trigger:* the polish pass of MVP-11's close-out, or the usability run. *(low, UX)*
- [~] **A skip on ANY existing config is not remembered** (no lossless-rewrite check exists in `config/write.ts`): a person with a machine-written config sees `Setup skipped · not saved, it opens again next launch` every launch until they connect a provider. *Trigger:* a maintainer decision (a lossless check, or one more consent), or a report. *(low, UX · apps/cli/src/config/write.ts)*

### ADR-0137 follow-ups (2026-11-20)

[Closed findings](deferred-tasks-history.md#adr-0137-follow-ups-2026-11-20--december-sweep)

> What [ADR-0137](../decisions/0137-permissions-is-a-sheet-and-esc-steps-back-out-of-the-full-view.md) §6 left undecided. Each names its own trigger, so each is parked.

- [~] **Opening the permissions sheet during a running turn.** A peer does; a card can then arrive and compete for the keyboard. *Trigger:* the maintainer asks for it, or the MVP-8 run view needs it.
- [~] **A withdraw-all key in the sheet** (`relavium permissions revoke --all` is the one place). *Trigger:* a maintainer request.
- [~] **The sheet's intents on the desktop and the VS Code extension.** *Trigger:* those surfaces start.
- [~] **A secret split by a control character is not masked by the scrub** (`pass\x1b[0mword=…`): the command card's title and the sheet's session rows run the same `scrubbedCommandLine`, which reads the raw text. The person saw the whole argv on the card. The zero-width (Cf) variant of the same split behaves the same. *Trigger:* the next change to the shared scrub, with a superset oracle (masks may only be added).
- [~] **The sheet's load-time scrub of an absurd set of session approvals** (dozens of megabyte-sized commands, each approved for the session): the scrub runs over the whole argv before the 400-character cut, so opening the sheet blocks for seconds. It needs the model to call `run_command` with such a command and the person to approve it that many times. *Trigger:* the next change to `scrubbedCommandDisplay`, or a report.
- [~] **Partial legacy revocation.** `revokeById` is gone. Check what the
  [legacy store](../../apps/cli/src/permissions/command-grants.ts#L354) reports if
  a multi-record withdrawal fails after its first tombstone. Test a reload and
  a concurrent writer alongside [B·H2](#report-b-systematic-review). *(low)*
- [~] **In the Home, a card that arrives while the sheet is open is dropped on the next key, not on arrival** (the standalone chat closes the sheet in an effect the moment it arrives). The sheet opens only at an idle prompt with nothing running, so no card can arrive while it is open today; the key-time close is the defence. *Trigger:* the first entry above (opening the sheet during a running turn), when the Home needs the same effect-time close.
- [~] **A split escape sequence can end a `relavium permissions` run** (a slow or packet-splitting link such as SSH can deliver the first byte of an arrow key as a lone `Esc` after ink's 20 ms window; the sheet closes and the run exits 0, nothing withdrawn). On the typed `/permissions` it only closes the sheet. *Trigger:* a report, or a keyboard layer that handles split sequences.
- [~] **A populated Home plus the sheet is taller than a 24-row terminal** (about 29 to 32 lines; the palette is 33 to 35): the legend, being last, stays visible and the top of the strip scrolls off. *Trigger:* the next change to the Home's layout budget.
- [~] **`relavium permissions` inherits the Home's start-up requirements** (a working directory a chat cannot use, a configuration that cannot be loaded, an unusable history database, the start-up reconcile): it opens the Home with the sheet open instead of a host of its own, to reuse the terminal ownership. *Trigger:* a standalone, smaller host for interactive one-shot commands (the MVP-8 hub, or a second command that needs one).
- [~] **Below 80×24 the Home's own "Terminal too small… Ctrl+C twice to exit" sits above the sheet's "Enlarge the terminal…"**; the first `Ctrl+C` closes the sheet (and ends a `relavium permissions` run), so the Home's hint is false there. *Trigger:* the next change to the Home's small-terminal view.
- [~] **"Any other key cancels" is not literally true while a session-wide or remember question waits** (`Ctrl+Y` answers the card once, `Ctrl+N` denies, a full-view key such as `[b]`, `p` or `/` cancels the question **and** does its own job). The card's rows say it and the full view's copy them (step 6, round 2). No key grants anything it did not before. *Trigger:* the next change to `tool-review-card.ts` or `tool-review-screen.ts` (re-homed 2026-11-28: MVP-11's Step 3a reworded the legends the builder owns; four prose literals of the approval card and one of `tab-host-history.ts` that say `any other key cancels` stay outside the builder, as the hint ledger records).

### Open decisions (collected 2026-11-18)

> Entries whose own text asks for a maintainer decision before any work starts. They were moved here, unchanged apart from the
> status note on the first, in the 2026-11-18 stale-entry sweep; design questions that sit inside a larger entry stay where they are.

- [~] **⚠ OpenAI Sora 2 + Videos API SHUT DOWN 2026-09-24 — the Sora arm is dead code awaiting a maintainer decision (affects 1.AH A3).**
  *Status 2026-11-18 (stale-entry sweep):* the date below has passed. A web search on 2026-11-18 found OpenAI's model page and several
  secondary write-ups agreeing that the Sora 2 models and the Videos API were shut down on 2026-09-24 and that OpenAI named **no
  replacement** (the official deprecations page was not opened directly, so treat this as reported, not verified here). The Sora arm is
  still in `packages/llm/src/adapters/openai.ts` (the `video` dispatch and `pollMediaJobSora`) and nothing in the repository records a
  decision. The reason the original entry gives for "no live exposure" (the host `media_surface` wiring was still to come) is out of date — the CLI wired it in
  PR #52 — but the shipped catalog snapshot (`packages/llm/src/catalog/`) lists no `sora` model, so no shipped model id routes to the arm. **Decision needed (maintainer):** remove the arm now, as the entry below prescribes when no replacement is announced, or
  keep it until a replacement video API is chosen. The original entry follows.
  **⚠ OpenAI Sora 2 + Videos API DEPRECATED — provider shutdown 2026-09-24 (affects 1.AH A3).** OpenAI
  announced the Sora 2 video models (`sora-2`, `sora-2-pro`, `sora-2-2025-10-06`, `sora-2-2025-12-08`,
  `sora-2-pro-2025-10-06`) + the `videos.*` API shut down **2026-09-24**. The 1.AH A3 OpenAI/Sora async-video
  adapter targets exactly these (`videos.create`/`retrieve`/`downloadContent` + `pollMediaJobSora`). **Impact is
  narrow:** only the Sora adapter arm + its tests; the engine async-job LRO ([ADR-0045](../decisions/0045-async-media-job-loop-poll-checkpoint-resume-cancel.md)),
  the shared `encode/decodeMediaJobId` codec, the generative-seam conformance, and the **Gemini/Veo (A4)** adapter
  are provider-agnostic and **unaffected**. No live exposure today — A3 is not runtime-reachable until the
  Phase-2 host `media_surface` wiring. **Action (maintainer call, before 2026-09-24):** when OpenAI announces a
  replacement video model/API, retarget the A3 arm; otherwise **disable/remove** the Sora arm (the `generateMedia`
  `video` dispatch + `pollMediaJobSora` + their tests) leaving the seam + Veo intact. Low priority until a
  replacement lands or the date nears. *(packages/llm/src/adapters/openai.ts; 1.AH/Phase-2)*
- [~] **CI speed · Y4 and Y5.** Both proposals remain deferred. They change
  the meaning of the causal controls without shortening the critical path.
  See the [settled decisions and measurements](deferred-tasks-history.md#evidence-for-partially-resolved-findings)
  for the alternatives considered on 2026-11-18.

### Multimodal forward-obligations (carry the not-yet-coded pieces — see ADR-0031)

[Closed findings](deferred-tasks-history.md#multimodal-forward-obligations-carry-the-not-yet-coded-pieces--see-adr-0031--december-sweep)

- [~] **Host-side SSRF enforcement in `EgressCapability.fetch` (DNS resolve + connect-by-validated-IP + per-hop redirect re-validation)** — the shared SSRF range-primitive (1.AE) covers the **policy** half
  (literal format checks on URLs and hostnames); the **mechanism** half — resolving a hostname to its
  IP, validating the IP against the same range block, pinning the connection to that IP (connect-by-validated-IP),
  and re-validating on every redirect hop — belongs to the host-side `EgressCapability.fetch` (already
  defined in `packages/core/src/tools/types.ts`). When the desktop or CLI surface implements that fetch
  hook, it must apply these runtime checks. The current `assertHttpsBaseUrl` and `refineInFlightMediaPart`
  URL validation are construction-time / seam-ingestion-time policy; they catch malformed URLs but cannot
  catch DNS rebinding or a public hostname resolving to a private IP. **Scope split (resolving the earlier "Phase 2" framing):** the **media** url-carrier mechanism is **pulled into 1.AF** on a new bytes-shaped media-egress capability ([ADR-0043](../decisions/0043-media-egress-failover-rematerialization-ssrf.md)); the **CLI tool** `EgressCapability.fetch` **landed in 2.5.E** ([ADR-0057](../decisions/0057-cli-chat-modes-and-per-tool-approval.md)) — `apps/cli/src/engine/tool-host/egress.ts` over the shared `connectValidated` connect-by-validated-IP mechanism (`packages/db/src/safe-egress.ts`), with the Host/`:authority`-header strip; the **desktop** surface's fetch hook still lands when the desktop implements it. *(packages/core/src/tools/types.ts; security-review.md; media → 1.AF/ADR-0043; CLI tool → 2.5.E/ADR-0057; desktop → surface fetch hook)*
- [~] **MCP admission and dialer canonicalize a url differently.** The admission parses the AUTHORED string
  with `extractEgressAuthority`; the dialer parses `new URL(spec.url).href`, i.e. the WHATWG-canonicalized
  form. They diverge on the expanded IPv6 form (`[0:0:0:0:0:0:0:1]` vs `::1`), on IDNA/UTS-46 mappings
  (`127。0。0。1`, `ⓛocalhost`, fullwidth text), and on anything else `new URL` normalizes. **Every divergence
  fails CLOSED today** — the `host:port` scope stops matching, the range block then refuses the resolved
  private host — so the exposure is a usability one: an author who writes the expanded IPv6 form of a local
  endpoint gets a server that is admitted and then permanently refused. But the invariant the code comment
  asserts ("the dialer's scope is derived from the SAME parse the admission approved") is not true, and it is
  untrue in the one place a `host:port` policy is compared. Fix by canonicalizing once at admission and
  passing the canonical string down. Note the parse-time `z.string().url()` is a third reader of the same
  bytes. *(medium · apps/cli/src/engine/mcp-servers.ts; ADR-0088 §2.2)*
- [~] **Native DNS work can outlive caller cancellation (G31; reconciled 2026-10-12).**
  The earlier medium finding about unnormalized MCP resolver errors and unbounded caller wait no
  longer describes the source: `createMcpFetch` now normalizes unknown failures to a fixed
  `SafeEgressError`, races caller cancellation and checks cancellation before late connection entry;
  its owning MCP operation supplies the deadline instead of a second nested fetch timer. The remaining
  resource limit is Node's nonabortable `dns.promises.lookup`: background `getaddrinfo` can occupy a
  libuv threadpool slot until the OS resolver times out, even after the caller's deadline rejects.
  Retained-work ownership does not make that native resolver abortable. This is the existing low-priority
  follow-up G31 asks to file, not a new waiver of MCP caller deadlines. Evaluate a bounded resolver
  implementation or explicit host concurrency/resource controls when DNS background work is addressed;
  preserve validated-IP connection and late-abort refusal. Wave 2 records this source-backed limitation
  and reruns the existing caller-cancellation/error regressions; it does not implement a new resolver.
  *(G31 · packages/db/src/safe-egress.ts; apps/cli/src/engine/mcp-fetch.ts; ADR-0088 §2.1;
  [Wave 2 scope](phases/phase-2.5.5-hardening-and-remediation.md#wave-2-preflight-and-proposed-execution-plan--2026-10-12))*
- [~] **`allow_local_endpoint` may name a host whose RESOLUTION an attacker steers.**
  `isPrivateOrLocalHost` treats `*.local` / `*.internal` / `*.localhost` as local from the suffix alone, so
  `http://svc.local:4000` is an opt-in to whatever the LAN's mDNS responder claims. Since 2.6.5 `W4` the
  dialer refuses a public or metadata answer and pins the private one, so the residual is narrower than it
  was: a LAN-adjacent attacker who answers with its own RFC1918 address becomes the MCP server, with no
  consent gate (ADR-0084 covers `stdio` only). Consider restricting what the opt-in may name to an IP
  literal or `localhost`, or extending consent to a network server. *(medium ·
  packages/shared/src/content.ts, apps/cli/src/engine/mcp-servers.ts; ADR-0088 §4)*
- [~] **MCP `stdio` spawn — `npx` dependency pinning ([ADR-0052](../decisions/0052-inbound-mcp-client-package-lifecycle-registration.md) §2).** *[Moved 2026-11-18: the entry this continues, "MCP `stdio` spawn — consent before a local spawn", is closed and now sits in the [closed record](deferred-tasks-history.md#multimodal-forward-obligations-carry-the-not-yet-coded-pieces--see-adr-0031--closed-entries).]* The **other half** of the entry above, deliberately left open: consent answers *"may this program run?"*, not *"is this program the same code it was yesterday?"* An approved `npx -y @acme/server` re-resolves the package on every spawn, so the registry — not the grant — decides what executes, and the fingerprint cannot see it (the declaration is byte-identical). Pin the package version/integrity for the built-in auto-install servers, and consider surfacing the resolved version at the consent prompt. Unscheduled: it needs a decision on where a lockfile for a *tool the user declared* would live. *(packages/mcp/src; apps/cli; ADR-0052 §2; ADR-0029 trust model)*
- [~] **MCP lazy connect.** [ADR-0193](../decisions/0193-mcp-registration-and-default-agent-authority-are-separate.md) preserves startup initialization, live discovery and ADR-0084 spawn consent. The local discovery cache conveys no authority to connect lazily. Moving connection to first tool use requires its own reviewed decision.
- [~] **Other MCP follow-ups.** A generalized secret resolver and legacy ToolId comment cleanup remain open.
- [~] **Streaming media triad (`media_start`/`media_delta`/`media_end`) — host-deferred ([ADR-0046](../decisions/0046-inline-media-out-via-generate-streaming-triad-deferred.md) §4).**
  1.AG Section B delivers inline media-out through the non-streaming `generate()` path (the in-flight
  `media` `ContentPart` is de-inlined at `#emitDurable`). The **streaming** triad stays RESERVED: its Node
  de-inline needs a host hook reaching the *pure* adapter (the output twin of `resolveForEgress`, since
  `media_end` is handle-only and the adapter has no `MediaStore`) or the desktop Rust CAS ([ADR-0032](../decisions/0032-desktop-rust-media-de-inline-amends-0018.md)).
  Acceptable because a media-output turn is typically terminal/single-shot, so token-streaming its short
  accompanying text is low value against a frozen-seam change. Wire at **1.AH** (the progressive-preview surface). *(packages/llm/src/types.ts seam; 1.AH)*
- [~] **OpenAI agentic image-gen via the Responses API — wire deferred ([ADR-0046](../decisions/0046-inline-media-out-via-generate-streaming-triad-deferred.md) §3).**
  The normalized delivery **shape** is defined (a `providerExecuted: true` `tool_result` carrying a
  normalized `media` part — ADR-0031 §4.3/#7) and 1.AG Section B wires the two Chat-Completions inline
  cases (Gemini `responseModalities` → `inlineData`, OpenAI inline audio → `audio`). OpenAI image output is
  **not** a Chat-Completions modality (`modalities` is `text`/`audio` only); agentic image-gen is the
  Responses API `image_generation` built-in tool — a **separate request surface** the Chat-Completions
  adapter does not call. Wire the Responses-API path (request + `image_generation_call` output-item parse →
  the already-defined providerExecuted media shape) when a Phase-1 model needs it. *(packages/llm/src/adapters/openai.ts; post-1.AG)*
- [~] **Rate-carrying media representation for raw PCM (1.AH A1 known-limitation).** OpenAI TTS `pcm` is headerless
  16-bit LE PCM at 24 kHz, but the seam's `MediaMimeTypeSchema` forbids MIME parameters, so the bare `audio/L16`
  cannot carry `;rate=24000` (RFC 2586's default is 8 kHz) — a consumer of an `audio/L16` part must assume 24 kHz.
  Mirrors the pre-existing chat-audio `pcm16 → audio/L16` convention; the self-describing containers (mp3/opus/aac/
  flac/wav) are unaffected. A rate-carrying media representation (or dropping bare-PCM from the offered set) is the
  fix. Low priority — opt-in niche format only. *(packages/shared/src/content.ts MediaMimeTypeSchema; packages/llm/src/adapters/openai.ts; low · 1.AH/Phase-2)*
- [~] **Node-retry of a PARKED media job — deferred (1.AG Section D, ADR-0045 §3 "MAY re-dispatch").**
  The node-retry budget (1.S) wraps the executor `#dispatch`; an async media job parks AFTER dispatch returns, and
  the engine's out-of-band poll loop settles a deadline/poll failure as `node:failed` (retryable for a timeout) directly
  — it does NOT re-enter the node-retry wrapper, so a parked media job is not automatically re-dispatched (a fresh paid
  submit) on a retryable timeout. ADR-0045 §3 makes this a **MAY** ("the loop itself never silently re-submits"), so the
  current behavior is conformant; re-dispatching a parked-then-failed media node through the node-retry budget is an
  additive refinement. *(packages/core/src/engine/engine.ts #pollMediaJob; post-1.AG)*
- [~] **Per-modality pre-egress media cost estimate (A6)** — ADR-0028's governor is token-based and
  cannot price a media-gen call. Add a `[defaults].media_cost_estimate` config default (the media
  analogue of `max_tokens_estimate`, in [config-spec.md](../reference/contracts/config-spec.md)) **and** a
  per-model media rate in `pricing.ts`/`model_catalog`; the governor estimates `units × rate` pre-egress.
  **Decided in [ADR-0044](../decisions/0044-media-access-governance-read-media-save-to-cost.md)** (disjoint cost class folded into the existing `max_cost_microcents` cap — **no new cap dimension**; a distinct media count/bytes cap is deferred as additive). *(config.ts; pricing.ts; database-schema.md; wired at 1.AF)*
- [~] **`partialRef` partial-write semantics (A3, reserved)** — `media_delta.partialRef` ships in the
  frozen triad (1.AD) but is **reserved, host-implementation-defined**; the `MediaStore` contract defines
  only `put(completeBytes)`. Specify append-vs-per-delta-put semantics when the surface that renders
  progressive previews lands. *(1.AH / Phase E)*
- [~] **`read_media` `workspace` authz scope kind (A8, reserved)** — `read_media` authz is a generic
  `handle → allowedScopes: Set<Scope>` with `Scope = { kind:'session', id }` today; the
  `{ kind:'workspace', id }` kind is **reserved (documented, not implemented)** so cross-session /
  shared-asset reads are an additive scope kind, no handle-model migration. Implement only when a
  shared-asset feature has a real consumer. *(reserved; [ADR-0044](../decisions/0044-media-access-governance-read-media-save-to-cost.md) ships the `session` kind at 1.AF, defers the `workspace` kind)*
- [~] **`MediaStore` retention/GC + `media_objects` table (defaulted)** — per-distinct-reference
  `refcount` + `last_referenced_at` + grace window, separate from the 90-day `run_events` prune; GC owner
  is the host (Rust desktop / filesystem CLI). **Decided in [ADR-0042](../decisions/0042-engine-media-storage-substrate-mediastore-deinline-retention.md)** — a `media_references` refcount junction + a 7-day-default grace window + a terminal-state sweep; lands with the table at **1.AF**. *(database-schema.md; 1.AF)*
- [~] **Retire the `vision` derived alias (OQ6 default)** — `CapabilityFlags.vision` is kept as a derived
  alias of `media.input.image` for live consumers (`db.supports_vision`, adapter `supports.vision`);
  schedule removal once those migrate to `media.input.image`. *(types.ts; a later cleanup)*

### 1.AE forward-obligations (PR #32)

- [~] **Conformance test additions — image-in, audio-in, pdf-in per provider** — the 1.AE media input
  wiring (OpenAI `image_url`/`input_audio`, Anthropic `image`/`document` blocks, Gemini `inlineData`)
  is unit-tested but the conformance replay fixtures don't yet exercise media-in scenarios. Add recorded
  fixture-replay conformance tests per provider: image-in (all three), audio-in (OpenAI, Gemini), pdf-in
  (Anthropic, Gemini). Requires real API calls to record fixtures, then replay — do in a follow-up after
  the PR lands. *(packages/llm/src/conformance/; 1.AE follow-up)*
- [~] **`mediaUnits` mapping (OpenAI audio tokens, others nil for now)** — `Usage.mediaUnits` ships as
  an optional field (ADR-0031 decision #4) but no adapter populates it yet. OpenAI reports
  `completion_tokens_details.audio_tokens` which maps to `{ modality: 'audio', direction: 'output',
  units: n, unit: 'count' }` (the RAW token count — audio_tokens are tokens, not seconds); Anthropic and Gemini report no media-specific billing counters in their
  current usage shapes. Wire OpenAI audio-token billing at 1.AF when the engine surfaces usage to the
  session; leave Anthropic/Gemini nil until those providers add billing counters. **Report the raw
  `audio_tokens` count (no fabricated tokens→seconds conversion) to avoid mis-billing** ([ADR-0044](../decisions/0044-media-access-governance-read-media-save-to-cost.md)).
  *(packages/llm/src/adapters/openai.ts; 1.AF)*
- [~] **OpenAI reasoning-model capability matrix (`OPENAI_REASONING_CAPS`)** — o1/o3/o4-mini have a
  separate media capability surface (no audio input, restricted tools, etc.). The current `openai.ts`
  uses one `OPENAI_SUPPORTS` matrix for all GPT models; reasoning models need their own matrix selected
  by model id, paralleling how DeepSeek already has `DEEPSEEK_SUPPORTS`. Wire when reasoning-model
  media support is specified. *(packages/llm/src/adapters/openai.ts; 1.AF/1.AG)*
- [~] **Handle and URL media source resolution in adapters (`1.AF` MediaStore integration)** — `handle`
  sources (`media://sha256-<hex>`) and `url` sources are accepted at the seam boundary but skipped
  (not wired) in the adapter content-building functions (`toOpenAiUserContent`, `toAnthropicContentBlocks`,
  `toGeminiMediaPart`) with `// handle: resolved at egress by MediaStore (1.AF)` / `// url/handle
  audio: deferred to 1.AF` comments. The engine's `deInlineMedia` + `MediaStore` contract resolves
  handles at egress; URL sources are fetched through `EgressCapability.fetch` (the SSRF mechanism
  half). Wire when the engine plumbing lands (1.AF). *(packages/llm/src/adapters/{openai,anthropic,gemini}.ts; 1.AF)*

### 1.AF P4 forward-obligations — engine policy landed, HOST WIRING deferred (review 2026-06-19)

> The 1.AF P4 engine-pure **policy** (read_media tool + scope-set authz + Range gate, the D15 load-check,
> the D17 cost governor, the save_to write port, the media-reference store) landed and is fully tested.
> The comprehensive 46-agent review confirmed the **host/surface wiring** below is **not yet present** —
> so D12/D15/D17 are inert end-to-end until a host (CLI/desktop, 1.AH/Phase-2) wires them. Recorded here
> so the roadmap is not read as "live end-to-end." None is a defect in the landed policy; each is the
> deferred mechanism/wiring half. *(1.AF is ✅ Done — all PRs merged #33/#34/#35/#36, 2026-06-20; the items
> below remain: `read_media` (D12) was deferred to 2.M, then **split into a dedicated, security-reviewed follow-up**
> (maintainer-approved, 2026-06-26) — the 2.M chat REPL shipped without it (it is engine/db + cross-surface
> security-sensitive work usable by both `run` and `chat`, orthogonal to the REPL). **D15/D17/D8 are now wired by the
> CLI (✅ PR #52, 2026-06-25, checked off below [Moved 2026-11-18: those entries now sit in the [closed record](deferred-tasks-history.md#1af-p4-forward-obligations--engine-policy-landed-host-wiring-deferred-review-2026-06-19--closed-entries)])** — the desktop/VS Code surfaces reuse the same injectable ports
> (Phase-3/Phase-4); the `save_to` multi-feeder semantics remain.)*

- [~] **`read_media` host `MediaReadAccess` impl + base64 encoder (D12 mechanism)** — there is no host
  factory that bridges `MediaReferenceStore.describe()` + `MediaStore.readRange()` (which returns
  `Uint8Array`) into the `MediaReadAccess` the tool needs (whose `readRange` returns an in-flight **base64**
  `MediaSource`). Until a host provides one, `read_media` cannot be invoked successfully. *(packages/db; read_media D12 follow-up)*
- [~] **`read_media` session-scope population (D12 authz data, ADR-0044 §1)** — nothing writes
  `session`/`workspace` `media_references` rows (the only writer, `createMediaReferencePort`, writes `run`
  refs only), so `describe().allowedScopes` is always `[]` and every read denies. The input-transfer
  scope-population at the node/session boundary is unimplemented. **Acceptance when it lands (recorded 2026-09-18,
  [ADR-0095](../decisions/0095-what-an-agent-session-remembers-across-turns.md) §1):** a session that ran
  `read_media` resumes and exports with the attachment recorded on the TOOL row as structure and no `user` row
  inside the turn — the synthesized media message is never persisted, or turn identity by structure breaks.
  *(packages/core engine input-transfer + AgentSession; read_media D12 follow-up)*
- [~] **Workflow delegation and media dispatch (CR-73, D12).** Chat now supplies
  `invokeAgent` through [the session host](../../apps/cli/src/chat/session-host.ts)
  and [AgentSession](../../packages/core/src/engine/agent-session.ts).
  Revisit workflow-agent dispatch when a host supplies its own delegate.
  Track `mediaRead` and `requestingScope` with [CR-50](#phase-265-w5-residuals--cr-50-adr-0089-1-2026-09-02)
  when a media-reference producer exists. Keep unavailable tools hidden.
  See [2.6.N](phases/phase-2.6-conversational-authoring.md).
- [~] **`save_to` multi-feeder output semantics** — an output node with several feeders captures a record;
  `save_to` requires exactly one media handle across it (0/>1 → node failure). Document the "which handle"
  contract + add a mixed-feeder test. *(low · workflow-yaml-spec.md + packages/core; 1.AH)*
- [~] **`save_to` accepts only the `run.id` namespace at LOAD time** — a non-`run.id` ref in `save_to`
  (e.g. `{{ run.outputs[...] }}`) parses, creates a spurious DAG edge, and fails only at runtime. Add a
  load-time check restricting `save_to` to `run.id` so the author gets an immediate error. *(low · packages/core load path)*
- [~] **`save_to` url double-fetch** — a `url`-sourced media part in a save_to output is fetched twice (the
  save_to de-inline + the node:completed emit de-inline; the put dedupes the bytes). Thread one de-inlined
  result into both paths to fetch once. *(low · packages/core/src/engine/engine.ts `#performSaveTo`)*
- [~] **Host-GC orchestration is CLI-local (2.S)** — `runHostMediaGc` (the 3 ordered steps: clean-terminal
  reclaim-retry, grace-window byte reclaim, CAS-orphan sweep + the `orphanMinAgeMs` concurrent-writer age-guard)
  is host-agnostic but lives in `apps/cli/src/engine/media-gc.ts`, so the Phase-3 desktop / Phase-6 cloud hosts
  can't reuse it. When a 2nd host wires media GC, promote the pure orchestration to `@relavium/db` (or a shared
  host-helper) and pin the mechanism in a `docs/reference/` home so the hosts can't drift. *(med · apps/cli → @relavium/db; Phase-3+)*
- [~] **Keychain no-raw-key IPC test (ADR-0044 §4 acceptance gate)** — ADR-0044 §4 makes "the keychain bridge
  never returns a raw key from an IPC command" an **explicit 1.AF test deliverable**, bundled with the media
  IPC/byte-delivery review surface. That IPC surface is the desktop/Tauri command layer, which is **unbuilt at
  1.AF** — there is no keychain IPC command to assert against yet — so the test is deferred to the 1.AH host
  bridge that introduces it. The Node-side keychain seam (ADR-0006) exists, but the *no-raw-key-over-IPC* gate
  is meaningful only once the IPC command exists. **Owner: 1.AH (the keychain/media IPC bridge).** Recorded so
  the ADR-0044 §4 acceptance is not silently dropped. *(apps/desktop keychain IPC + a direct test; 1.AH)*
- [~] **Surface `Usage.mediaUnits` on `cost:updated` (the disjoint per-unit observability axis)** — ADR-0031 A6
  / ADR-0044 §3 intend the per-unit media usage (image per-count, audio/video per-second; a token-based
  provider's audio as `unit:'count'`) to be observable on the `cost:updated` event. Realized media **spend**
  already folds into `cumulativeCostMicrocents` (D17), but the per-unit **counts** are not surfaced: `CostUpdatedEventSchema`
  lives in `@relavium/shared`, which cannot import `MediaUnitsEntry` from `@relavium/llm` (the layering forbids
  shared→llm). Surfacing it requires **relocating `MediaUnitsEntrySchema` to `@relavium/shared`** (llm re-exports
  it; `UsageSchema` keeps using it) — a seam-shape move that wants its own PR. The canonical docs (sse-event-schema.md)
  now reflect the current state (field deferred). *(low · @relavium/shared seam move + run-event.ts + agent-turn.ts emit; a later PR)*

> **2026-06-19 — second (Sonnet) review pass on PR #35.** A full re-review (9 dimensions, double-verified)
> on top of the first review's fixes confirmed **0 blockers/highs in reachable code**; ~17 small fixes
> landed in the follow-up commit. The items below are the **deferred** remainder *[Moved 2026-11-18: the `read_media` result-shape entry has since closed and now sits in the [closed record](deferred-tasks-history.md#1af-p4-forward-obligations--engine-policy-landed-host-wiring-deferred-review-2026-06-19--closed-entries)]* — a read_media *result-shape*
> contract that the 1.AH wiring must resolve coherently (it touches the inert read_media path, so fixing it in
> isolation now risks conflicting with the 1.AH host design), plus one test-injection gap.

- [~] **Budget-governor media-cost block/warn/fail path has no non-zero-estimate test.** No shipped model
  carries a `mediaOutputRates` row, so `estimateMediaCost` always returns 0 and the governor's media-driven
  `warn`/`fail`/`pause` arm is never exercised end-to-end (the units×rate math IS covered in `mediaCost`/
  `estimateMediaCost` unit tests). Add coverage when a media-priced model lands (or refactor the governor to
  accept an injectable estimator). *(low test gap · packages/core/src/engine/budget-governor.test.ts)*

### Engine/seam policy & surface follow-ups (2026-06-09 hardening-analysis pass)

[Closed findings](deferred-tasks-history.md#engineseam-policy--surface-follow-ups-2026-06-09-hardening-analysis-pass--december-sweep)

> A hardening-analysis pass over the seam / fallback / byte-delivery / i18n surfaces (validated against the
> current ADRs) produced these recorded rulings and deferrals. Each stands on Relavium's own architecture.

- [~] **Score-threshold / partial-success fallback — DECIDED out-of-scope for Phase 1 (Y2).** `FallbackChain`
  (1.K) routing is **binary** classified-retryable-vs-fatal only ([phase-1](phases/phase-1-engine-and-llm.md)
  1.K acceptance); a cross-provider *quality* judgment is a provider-superior decision that ADR-0011's
  capability-gated **lowest-common-denominator** seam explicitly fences out. Quality/score fallback stays an
  **author/node concern** (a judge / `condition` node + branch in the DAG), **not** an `LLMProvider`-seam or
  1.K concern — do **not** fold it into 1.K under any framing. Promote to a separate candidate-ADR **only** if
  a concrete multi-workflow demand for engine-native quality-fallback appears, and even then it must sit
  **above** the seam, never amend the `LLMProvider` contract. *(in-1.K scope: the fallback trigger is a typed
  `LlmError`/run-event, never a string-sentinel — see phase-1 1.K acceptance.)* *([ADR-0011](../decisions/0011-internal-llm-abstraction.md); 1.K)*
- [~] **Per-host/per-provider TLS-verify granularity — DEFERRED draft-proposal (MD-TLS).** The stance today
  is a single global never-disable ([security-review.md](../standards/security-review.md)), which is strictly
  safer. Per-host granular TLS (for a self-signed / private-CA local gateway) reintroduces the MITM surface
  and would need its own ADR + opt-on/opt-out tests. **Decided: keep the global never-disable stance**;
  revisit a per-host **opt-IN** only when a real private-CA self-hosted consumer lands (the BYOK
  custom-baseURL opt-in-local path already covers the realistic local-endpoint case). *(security-review.md)*
- [~] **i18n CI key-parity + data/code separation (Phase 2+ surface).** When the desktop / CLI / VS Code
  surfaces add i18n: a CI test that **fails** on a missing/extra translation key (parity), **zero conditional
  logic in translation data** (data ≠ code), and a dead/unused-string lint. Recorded now; lands with the
  Phase-2/3/4 surface i18n work (no consumer yet). **Scheduled → 2.6.L** (the CLI `en`+`tr` catalog is the
  first consumer). *(a `docs/standards/` entry or skill; Phases 2–4)*
- [~] **Pre-egress token-estimate accuracy — watch item (1.AC).** The ADR-0028 governor blocks on
  `worstCaseNextEstimate(maxTokens)` from `[defaults].max_tokens_estimate`. Record the open
  question: does the estimate need provider-accurate token counting (from the seam's model meta /
  usage feedback) to avoid systematic over/under-blocking, or is the declared estimate enough?
  No change now — re-evaluate with real 1.AC telemetry. *(1.AC; ADR-0028)*
- [~] **Configurable sub-100% budget warning threshold (ADR-0028 amendment).** `budget:warning`
  today is emitted only when a pre-egress estimate would already exceed the cap, on the `on_exceed: warn`
  path (`thresholdPct` reports the observed spent/limit fraction at that point). A user-facing
  early-warning threshold (e.g. `warn_at_pct: 80`) requires amending ADR-0028 to add both a
  config default and a per-workflow `budget.warn_at_pct` field, plus a decision on whether it
  throttles/queues subsequent egresses or only surfaces a one-time advisory event. Deferred until
  there is concrete surface demand or telemetry showing operators need an earlier signal.
  *(1.AC; ADR-0028; config-spec.md; workflow-yaml-spec.md)*

## PR #95 independent review — unactioned findings (2026-10-18)

An independent systematic review of [PR #95](https://github.com/HodeTech/Relavium/pull/95) at `19c99968`
reported no blocker or high finding. Its medium and two of its four low findings (`LOW-3`, `LOW-4`) were corrected in `a3e164b5`
([disposition table](phases/phase-2.5.5-hardening-and-remediation.md#independent-review-of-the-published-head-and-its-corrections));
`LOW-2`'s change was reverted in `ebbec1c0` and `LOW-1` and `LOW-2` are the approved deferrals below *(reworded 2026-11-18 in the
stale-entry sweep: the entry said "three of its four", which the revert contradicted)*;
what follows was **not** actioned in that pass. **Owner rulings, 2026-10-19:** the maintainer approved an owner for
every open item ([rulings](phases/phase-2.5.5-hardening-and-remediation.md#wave-3-steps-919-preflight-review-and-maintainer-rulings--2026-10-19)).
These entries retain their original Wave 3 assignments and remain parked while the wave is paused,
including the explicit LOW-1 and LOW-2 deferrals. Items
marked *(reviewer)* are quoted from that review and were not re-verified by the author; items marked *(author)* were
measured or counted here.

- [~] **Approved deferral (maintainer, 2026-10-19). `LOW-2` (the 1 s default `waitFor` on a real child) was examined and deliberately not changed.** *Low.* The only wait that observes a real child booting is `holdNativeToolProcess`'s marker wait, whose sole caller sits inside `drive-home.test.ts` waits (lines 633 and 637) that use the 1 s default and enclose the boot, so a longer inner bound cannot help; a retune must raise those outer waits together. No failure was reproduced (0 in dozens of loaded runs). `testing.md` also states that no readiness or case deadline is extended to pass the workspace gate. **Trigger: a recorded boot-time failure.** *(low · apps/cli/src/commands/native-forwarding.test-support.ts, apps/cli/src/home/drive-home.test.ts)*
- [~] **Scheduled → Wave 3 17b. Join-table test nits.** *Nit.* The `process-close.test.ts` gate margin is nominally 100 ms but `waitFor`'s 50 ms poll makes it 100–150 ms, so a publication more than about 150 ms late is invisible; the three rejection cases assert the message but not the `ProcessCapabilityError` class; the `mcp-orphan.e2e.test.ts` comment's statement that its cases have only ever run on POSIX is historical and unverifiable; the abort case's `await spawned.promise` is unbounded (a spawn that never happens fails only as the 5 s case timeout), its closed-child `waitFor` carries no tag, and the 100/300/3,000 ms margins are bare literals. *(nit · apps/cli/src/engine/tool-host/process-close.test.ts, apps/cli/src/harness/mcp-orphan.e2e.test.ts)*
- [~] **Approved deferral (maintainer, 2026-10-19). Native-lifetime watchdogs are fixed 5 s bounds inside 10 s cases (`LOW-1`).** *Low.* The watchdogs in
  `apps/cli/src/process/native-process-owner.test.ts`, `engine/tool-host/os-native-lifetime.test.ts`,
  `render/editor-native-lifetime.test.ts`, `render/fixtures/native-editor.mjs` and
  `tools/cli-package/smoke/native-process.test.mjs` assert that a slow-but-correct close did not trip them, so a
  loaded runner produces red without a defect. *(author)* The constants are **coupled** — the Home editor case
  has a 5 s fixture watchdog, a 3 s ready wait, a 6 s release wait and a 10 s case bound — so raising one alone
  does nothing, and three runs of the three vitest files (52 tests) passed at a load average of 80–96 on macOS.
  The reviewer could not observe the Windows root cause either. **Trigger: a Windows trace that names the bound
  that fired**; retune the coupled set together then. *(low · the files above)*
- [~] **Scheduled → Wave 3 17a (all four sites together). Raw exit-code literals where `EXIT_CODES` names exist.** *Nit.* *(reviewer)* reported
  `result === 5 || result === 7 || result === 8` in `apps/cli/src/chat/session-surface-lifetime.ts:54`; *(author)*
  the same literals occur in four places: that site, `commands/workflow-lifetime.ts:178`,
  `process/command-lifetime.ts:110` and `commands/drive.ts:225`. Behaviour-neutral, but it sits on the exit-code
  precedence that the review's red-team matrix held, so rerun the precedence tests with the change.
  *(nit · the four files above)*
- [~] **Scheduled → Wave 3: `session-ink-input.ts` → 15c, `HomeDeps.exit` → 14a, the `lazy-dispatch.ts` cause-wrap → 10a. CLI lifetime and API-drift nits.** **Not pulled into the CLI MVP (checked 2026-11-04):** D65 moved only row 15c's #63 part into MVP-3; the `session-ink-input.ts` half is 15c's "PR #95 input-listener fold-in", which stays with 15c's paused remainder, and the other two halves stay with 14a and 10a. *Nit, (reviewer).* `chat/session-ink-input.ts:40-42,124-131` guards only
  the `readable` listener (Ink's kitty `data` path is latent because `kittyKeyboard` is unused);
  `home/drive-home.tsx:165-166,1067,1115-1116` keeps `HomeDeps.exit` although the owned path never calls it;
  `commands/lazy-dispatch.ts:49` imports the media route without the cause-wrap the sibling routes carry.
  *(nit · the files above)*
- [~] **Scheduled → Wave 3: the purity-guard root set → 10a; the remaining test-evidence nits → 17b. Test-evidence nits.** *Nit, (reviewer).* `process/pure-substrate-graph.test.ts:117-133` — the purity-guard
  root set omits the ADR-0111 eager-boot files (the reviewer verified that opaque marking fixes it); three
  no-argument `toHaveBeenCalled()` positives outside `native-process-owner.test.ts`;
  `packages/llm/src/adapters/list-models-lifetime.test.ts:122` labels a fake-`fetch` case "real installed SDK";
  `apps/cli/src/harness/concurrency.e2e.test.ts:434-441` uses a fixed 100 ms contention margin;
  `tools/cli-package/consumer-lifetime.test.mjs:54-59` pre-marks every synthetic case `passed: true` (by design;
  real detection is the packed-consumer CI). *(nit · the files above)*
- [~] **Scheduled → Wave 3 19b: the duplicate headings. Tooling and documentation nits (open half).** The duplicate headings stay with 19b. *Nit, (reviewer).* *Premise corrected 2026-10-19:* the repeated headings are the 2.5.5.A–I sub-stream headings and the Wave 2/Wave 3 "Decisions presented together before implementation" pair, not Wave 2 checkpoint sub-headings. Repeated heading texts in the phase register, whose later occurrences
  take a `-1` slug suffix. *(author)* A scan finds repeated H2–H4 headings (the 2.5.5.B–I sub-stream headings and the
  Wave 2 checkpoint's sub-headings among them); no link is broken today. *(nit · the files above)*

## Phase 2.6.5 `W5` residuals — `CR-55` ([ADR-0089](../decisions/0089-media-correctness-four-boundaries.md) §4, 2026-09-02)

> Recorded, not implied. `CR-55` closed the "a missing media rate reads as a price of zero" defect on both cost
> paths and extended `strict_cost_cap` to an unpriced modality. These two are reachable and named rather than
> left to be rediscovered — the phase rule is close it or name it, and each of these is genuinely a separate
> decision rather than an unfinished part of this one.

- [~] **The pre-egress estimate has no billed-UNIT predicate, so a rate can clear the gate and still not price
      the call.** `estimateMediaCost` keys only on `{modality}`; the realized `mediaCost` additionally requires
      `unitMatchesBilledModality` (image=count, audio/video=second). A token-based provider reports audio as a
      raw token **count** (`openai.ts` maps `completion_tokens_details.audio_tokens` that way, deliberately —
      ADR-0044 §3 forbids a fabricated tokens→seconds conversion). So `models pricing <m> --audio 0.001` clears
      a `strict_cost_cap` refusal, and the realized fold *still* reports `audio` unpriced and contributes 0.
      The estimator cannot fix this alone: it does not know which unit the provider will report. The honest
      options are a per-COUNT audio rate alongside the per-second one, or refusing the `--audio` remedy for a
      provider known to bill audio by token. **The call is not mis-billed** — `priced: false` reaches the event
      and `/cost` says *price unknown* — but the strict gate admits a call it provably cannot price.
      *(medium · packages/llm/src/budget-estimator.ts, packages/llm/src/cost-tracker.ts; ADR-0089 §4)*
- [~] **The media-rate INHERITANCE branch has no test, because nothing to inherit ships.** `mediaRates`
      (`apps/cli/src/engine/model-catalog-view.ts`) resolves `userRate ?? catalogRate`, and no shipped snapshot
      row carries a media rate — so deleting the catalog fall-through keeps the suite green. The test names the
      gap and pins `catalogPricing(id)?.mediaOutputRates` as `undefined` so it fails loudly the day a snapshot
      ships one; closing it properly needs that snapshot row (or a fixture catalog).
      *(low · apps/cli/src/engine/model-catalog-view.test.ts; ADR-0089 §4(c))*
- [~] **A capability skip that SUCCEEDS on a later entry still emits nothing** (`CR-51`). When the chain skips
      a tool- or attachment-incapable model and a later entry serves the request, the run completes correctly
      and no event says a model was passed over — `agent-turn.ts` drops a `skipped` attempt record before any
      emit. The two loud cases are covered (a load-time refusal for an authored tool grant, and a
      reason-carrying `bad_request` when the whole chain is skipped), so this is the residual quiet case:
      a fallback silently doing its job, which is also the case where the user is least harmed. Closing it
      needs an event or a host notice channel that does not exist for chain skips today.
      *(low · packages/core/src/engine/agent-turn.ts; ADR-0071 §12, `CR-51`)*
- [~] **A wrong shipped `toolCall`/`attachment` row has no user override** (`CR-51`). These fields were inert
      before this wave; now they deny service, and `admitRefreshedModels` deliberately refuses to let any
      refresh shadow a shipped id (a money guard). So a false-negative in the generated snapshot cannot be
      corrected by `models refresh`, by the DB catalog, or by any setting — only by a release. Reachable for a
      user pointing a custom `base_url` at a shipped id whose upstream row is wrong. An escape hatch would
      need a deliberate decision about which side errs: today the snapshot wins, which is right for money and
      arguably wrong for capability.
      *(medium · packages/llm/src/catalog/lookup.ts; `CR-51`)*
- [~] **The widened `onUnpriced` modality argument is unproven at the CLI host boundary.** The governor's own
      test proves `checkPreEgress` passes `[modality]` to an injected sink, and `effort-notice.test.ts` proves
      `unpricedModelNote` renders the right sentence from it — but the three hand-written arrow functions that
      join them (`apps/cli/src/commands/run.ts`, `commands/gate.ts`, `chat/session-host.ts`) have no test
      exercising them with a non-empty `modalities`. That is structurally the same "TypeScript accepts a shorter
      parameter list, so the argument dies silently" risk this wave already fixed one layer down. The existing
      `session-host.test.ts` coverage is for the unpriced-MODEL (no-modality) shape only.
      *(medium · apps/cli/src/commands/{run,gate}.ts, apps/cli/src/chat/session-host.ts; ADR-0089 §4)*
- [~] **No single test runs `models pricing --image` from argv to `ModelPricing.mediaOutputRates`.** Coverage
      exists as four adjacent segments — argv→args (`dispatch.test.ts`), args→real store (`models-pricing.test.ts`),
      store row→listing (`model-catalog-store.test.ts`), listing→overlay (`model-catalog-view.test.ts`) — each
      pair joined by a shared TypeScript type and, for the CLI registration half, by the pre-existing
      commander↔manifest parity test. The seams are typed, so the risk is real but bounded.
      *(low · apps/cli; ADR-0089 §4(c))*
- [~] **A `node:failed` message can carry an unsanitized model id.** The new strict refusal interpolates the
      model id into `BudgetExceededError.message`, which reaches the terminal renderer through
      `run:failed.error.message`. The CLI's own `unpricedModelNote` sanitizes for exactly this reason, but
      `packages/core` cannot import a surface sanitizer, and the pre-existing unpriced-**model** refusal has the
      same shape — so this is a replicated pattern, not a new class. The correct fix is host-side stripping of
      `node:failed` / `run:failed` message text, which is broader than `W5`.
      *(low · packages/core/src/engine/budget-governor.ts; security-review.md)*

## Phase 2.6.5 `W5` residuals — `CR-54` ([ADR-0043](../decisions/0043-media-egress-failover-rematerialization-ssrf.md) §3, 2026-09-02)

> `CR-54` pinned the two paths that produce a url at first resolution — the node output and the human-gate
> resume payload. ADR-0043 §3 has a second clause these do not reach.

- [~] **"An input URL re-hosted at INGEST" is still open for the surfaces that can carry one.** A `url`
      media part arriving on an `AgentSession` user message, or inside an MCP `tool_result` folded into a
      transcript, is not pinned — it can reach `#materializeMedia` and be handed to an adapter as a live
      url, and a second attempt may resolve to different bytes. `MEDIA_URL_SOURCE_ENABLED` is `true`, so
      this is a live path, not a hypothetical. The workflow half is closed; the session half is not.
      *(medium · packages/core/src/engine/agent-session.ts; ADR-0043 §3, `CR-54`)*
- [~] **A pinned object is orphaned when the dispatch fails after the pin.** The pin runs at the dispatch
      boundary, so a node that then fails — a `save_to` template that will not resolve, a bounding breach —
      has already written bytes into the CAS. `#recordProducedMedia`, the only thing that registers a handle
      for the D11 terminal sweep, runs on the **durable event draft**, and a failed node emits `node:failed`
      with no output — so the object is never recorded and never reclaimed by any mechanism. Small and real.
      Closing it means recording a reference for a pinned-but-never-emitted object, or sweeping the CAS
      against `listObjectHandles` for row-less blobs past their age floor (the media GC already has that
      shape). A test comment asserted the opposite until a review checked it.
      *(low · packages/core/src/engine/engine.ts, apps/cli/src/engine/media-gc.ts; ADR-0042 §4, `CR-54`)*
- [~] **A transient re-host failure fails the node rather than retrying the re-host.** A media pin that
      fails on a network blip is classified non-retryable ON PURPOSE — `retryable: true` means "re-dispatch
      the node" in this engine, and the node's own work already succeeded, so retrying would make a second
      paid generative call to fix a CDN hiccup downstream of it. The right answer is a bounded retry around
      the RE-HOST alone, which never re-invokes the executor. Until then a blip on a large video fails a
      node whose model call was fine.
      *(medium · packages/core/src/engine/engine.ts, media-pin-error.ts; ADR-0040, `CR-54`)*
- [~] **`MediaStore.put` / `putStream` take no `AbortSignal`.** The fetch half of a pin honours the run
      signal; the STORE half cannot be interrupted by a cancel, a run timeout or a node deadline. Moving
      the pin to the dispatch boundary means an uncancellable write no longer corrupts a node's terminal —
      it now only delays one — but a very large write still holds a cancelling run open for its duration.
      *(low · packages/shared/src/content.ts, packages/db/src/media-store.ts; ADR-0042, ADR-0085)*
- [~] **A post-terminal `node:completed` can still reach a live `subscribe()` observer.** Reproduced by a
      review and confirmed PRE-EXISTING (it occurs with `CR-54` fully reverted, because the emit's own
      de-inline `await` had the same window). Never persisted — `#authorizeWrite` refuses a `lost`/`done`
      run — so this is a delivery artefact, not a durability breach.
      *(low · packages/core/src/engine/engine.ts; ADR-0036, ADR-0085)*

## Phase 2.6.5 `W6` residuals — `CR-61` (`AgentSession`, 2026-09-03)

- [~] **An agent's `output_schema` is honoured on a workflow node and ignored by `AgentSession`.** `CR-61`
  wired lowering-plus-enforcement on the `agent` node path (ADR-0092 §3/§4), but
  `packages/core/src/engine/agent-session.ts` does not read `output_schema` at all — verified by grep, zero
  occurrences — so `relavium chat` and `relavium agent run` neither lower it to `responseFormat` nor
  validate the response. The **same agent definition therefore behaves differently depending on which
  first-class entry point runs it**, which is the property [ADR-0024](../decisions/0024-agent-first-entry-point-agentsession.md)
  exists to deny. Not widened here because wiring it is new behaviour on a shipping surface, not a doc fix.
  *(M · packages/core/src/engine/agent-session.ts; agent-yaml-spec.md, agent-session-spec.md)*
  The 1.V follow-up describes the same decision. If sessions need this,
  consider `responseFormat` and validation matching the workflow node.

- [~] **A model's integer beyond ±2^53 is rounded before `output_schema` sees it, and the engine keeps the
  rounded value.** `output_schema` validates the result of `JSON.parse`, which is lossy for integers outside
  the safe range: a model returning `9007199254740993` is validated — and stored as the node's output — as
  `9007199254740992`. So a `const`/`enum`/`multipleOf`/boundary check can pass against a number the model did
  not produce, and the run's output silently differs from the response. **Pre-existing** (the agent path has
  always used `JSON.parse`), surfaced by `CR-61` making the conformance check meaningful. A correct fix is
  lossless number parsing or refusing an out-of-range numeric token before parse; both are real work, so the
  boundary is documented in [json-schema-subset.md](../reference/shared-core/json-schema-subset.md) and
  recorded here rather than claimed fixed. *(M · packages/core/src/engine/agent-runner.ts)*

## Phase 2.6.5 `W6` residuals — `CR-61` ([ADR-0092](../decisions/0092-output-schema-is-validated-by-the-compiler-we-already-own.md), 2026-09-03)

- [~] **An authored `pattern` can hang the whole engine process, and no deadline can interrupt it.**
  ADR-0092 §2 enforces an authored `pattern` in `strict` mode, reasoning that the ReDoS concern belongs to
  an untrusted *server's* regex. Half an argument: catastrophic backtracking needs a vulnerable regex AND a
  hostile string, and the string is **model output**, which an indirect prompt injection can steer.
  Measured on `^(a+)+$` against `"a"×n + "!"` — 19 chars 9.6 ms, 23 chars 18.1 ms, 27 chars 286 ms, ~40
  chars minutes. Backtracking is **synchronous**, so ADR-0085's node deadline never gets a turn and a
  cancel cannot land either: the failure is the whole process, not one node. It also sits against
  ADR-0027's precedent that an author's *code* is resource-capped precisely so an authored construct cannot
  hang the engine.
  **Maintainer ruling 2026-09-03: record, do not mitigate yet.** The three candidate mitigations each have
  a real cost — a nested-quantifier heuristic both misses cases and can falsely refuse a valid pattern
  (`CR-62` hit that class seven times in one wave); refusing `pattern` is ADR-0092's already-rejected (a1)
  and pushes authors back to unvalidated schemas; a linear-time matcher is a new runtime dependency needing
  its own ADR.
  **Partly mitigated the same day, after that ruling, by an option it did not have.** A declared
  `maxLength` now GATES the pattern: the compiler builds `z.string()…pipe(z.string().regex(…))`, and a
  pipeline returns INVALID without running its second schema — 8010 ms chained versus 0.1 ms piped on the
  measurement above. So the residual is now specifically **a `pattern` with no `maxLength` beside it**;
  json-schema-subset.md tells authors to declare one and says what happens when they do not. This note
  described the hazard as wholly unmitigated for a day after it stopped being so.
  *(M · packages/shared/src/json-schema-compiler.ts)*
  The [catalog-default case](deferred-tasks-history.md#workflow-defaults)
  is a separate path.

## Phase 2.6.5 `W6` residuals — `CR-62` ([ADR-0093](../decisions/0093-an-expression-sees-only-what-it-is-ordered-after.md), 2026-09-03)

`CR-62` narrowed an expression's `run.outputs` to the reading node's transitive closure and refuses a
**literal** out-of-closure read at parse. ADR-0093 says in its Decision and its Negative section that this
closes the common case and **explicitly does not close the class**. These are what it left, written out
here so the residue sits on a backlog rather than only inside an ADR's Negative section.

- [~] **The non-literal read is still a silent `false`.** A computed key (`run.outputs[k]`), a rebound
  `run`, or any expression the masker cannot confidently lex is passed over. The read then resolves to
  `undefined` in the VM and a `condition` comparing it takes the false branch with no error — the original
  defect, at a smaller surface. The only exhaustive detector is ADR-0093's alternative (b), VM-side
  accessors; note its recorded cost was **overstated** and is corrected in the ADR's 2026-09-03 amendment
  (a VM-side accessor needs no ADR-0027 §3 amendment; the real cost is that it can only fail after the run
  has started). *(M · packages/core/src/expression/)*
- [~] **The scan is silent on more spellings than the documents say.** Every home describes the blind spot
  as "a computed key, an aliased binding, or a value flowing through a variable"; in fact the scan also
  abandons on any `/` it cannot classify as a comment (so any expression containing DIVISION is unscanned),
  on a nested template literal, on an HTML-like comment, on any `run` token not written as a member access,
  and on any BACKSLASH in code position (an identifier escape — added 2026-09-04, and the list growing again
  is itself the argument for the rewording below). Each is a deliberate bail toward silence — the alternative was a false refusal — but "computed or
  aliased" understates it. Either widen the coverage or make every home say *"a read the scan cannot
  confidently resolve"*. *(S · docs + packages/core/src/expression/literal-output-reads.ts)*
- [~] **A read of a node that is not in the workflow is reported by nothing, ever.** Not a hand-off to the
  runtime resolver — that covers template fields and never fires for an expression. Refusing it here is
  only safe once the scan's anchoring is beyond doubt, since a mis-anchored match would then make every
  bracket key refusable. *(S · packages/core/src/dag.ts)*
- [~] **Decide whether an edge locator should name its endpoints.** A `WorkflowGraphError` on an edge reads
  `edge #1` — a 0-based positional index — while `nodes`/`agents`/`inputs`/`context` all resolve to an
  authored name. Pre-existing, but `CR-62`'s edge-`condition` refusal makes it the locator authors meet
  most often. Endpoints are kebab ids and would pass `SAFE_ID_LABEL`. *(S · packages/core/src/parser.ts)*

## Phase 2.6.5 `W6` residuals — `CR-64` ([ADR-0094](../decisions/0094-a-tool-grant-is-checked-when-the-plan-is-built.md), 2026-09-02)

[Closed findings](deferred-tasks-history.md#phase-265-w6-residuals--cr-64-adr-0094-2026-09-02--december-sweep)

> The CLI reference-resolution item is closed in MVP-6. The two existing engine-wide legacy resume
> admission questions below are unchanged by ADR-0058: the dispatch-time grant floor still applies.
> They are not claimed as closed by freezing referenced definitions in new snapshots.

- [~] **Check grant admission for legacy gate resumes.** The
  [engine](../../packages/core/src/engine/engine.ts#L7301) already enforces
  final grants for marked profiles under [ADR-0195](../decisions/0195-workflow-resume-retains-the-admitted-catalog-contract.md) and [ADR-0196](../decisions/0196-qualify-marked-workflow-admission-by-run-profile.md).
  Verify unmarked snapshots and MCP declarations separately before changing
  `toolGrantsFinal` on the `relavium gate` path. Preserve the dispatch floor.
  *(low, ADR-0094 §2)*
- [~] **A paused run can be stranded by a check it passed before.** `resumeFromCheckpoint` rebuilds the plan
      from the FROZEN snapshot, so a run that paused at a gate — with a widening node downstream that was
      never dispatched, and which may have been about to run fine — now fails at resume, permanently: the
      author cannot fix it, because the resume reads the snapshot rather than the file on disk.
      `agent-session.ts` records the opposite instinct for a session ("a RESUME does not re-admit… admission
      governs what is ADMITTED", citing ADR-0083 for the run half), but `buildRunPlan` already applies
      ADR-0086's ceilings on resume the same way — so this is an engine-wide question about whether a resume
      re-admits at all, not one `CR-64` may settle alone. The dispatch-time `resolveGrant` floor is
      unaffected either way.
      *(medium · packages/core/src/engine/engine.ts, dag.ts; ADR-0094, ADR-0083, ADR-0086)*

## Phase 2.6.5 `W5` residuals — `CR-50` ([ADR-0089](../decisions/0089-media-correctness-four-boundaries.md) §1, 2026-09-02)

> `CR-50` closed its DELIVERY half: a `read_media` call now reaches the model as media on all three
> providers, over a marked engine-synthesized `user` message. What remains is a **producer**, not a wire.

- [~] **Nothing creates a `session`/`workspace` media reference, so `read_media` can authorize nothing.**
      `MediaReferencePort` records only `run`-scope rows, and `describe` deliberately excludes those
      (ADR-0044 §1 — a run-lifetime reference never grants read). Wiring the host delegate today would give
      the model a tool that answers `unknown media handle` to every call, which is worse than the current
      fail-closed absence. Closing it needs a place where a handle ENTERS a session or workspace and a
      reference is recorded there — the natural home is an `AgentSession` de-inline choke point, which the
      session does not have at all today (the workflow engine's is in `engine.ts`).
      *(medium · packages/core/src/engine/agent-session.ts, packages/db/src/media-reference-store.ts;
      ADR-0042 §3-4, ADR-0044 §1, `CR-50`)*
- [~] **The CLI chat has no media producer either.** `read_file` fail-closes on a binary/media file (the
      durable-handle arm is unwired in `apps/cli/src/engine/tool-host/fs.ts`) and `@`-mention injects text,
      so even with the two items above a chat session would have no handle to read. These three close
      together or not at all.
      *(medium · apps/cli/src/engine/tool-host/fs.ts, apps/cli/src/chat/session-host.ts; `CR-50`)*
- [~] **`MediaReadAccess.readRange` now has no engine caller.** `CR-50` removed the tool's byte delivery, so
      the delegate's `readRange` arm and `validateByteRange` are exercised only by their own unit tests until
      the 1.AH desktop `read_media(ref)` display command lands. Retained deliberately (ADR-0089 §1 names that
      command as the caller) and re-homed in [testing.md](../standards/testing.md) as an OPEN acceptance
      criterion — recorded here so "wired but dead" is a known state rather than a discovery.
      *(low · packages/core/src/tools/types.ts; ADR-0089 §1)*
- [~] **The synthesized media message has no reader but the model.** It lives in the turn's context window
      and nowhere else: `AgentSession` re-appends only the user text and the final assistant text, so it
      never reaches `history.db` or an export, and no event is emitted for it. The provenance preamble's
      stated audience — "anyone reading a transcript or an exported workflow" — does not exist, and no
      surface can show the user that an image was placed in the conversation on their behalf. Closing it is
      a surface change (an event, or persistence), which ADR-0089 §1 did not decide. Its Negative is
      amended in place with the correction.
      *(low · packages/core/src/engine/agent-session.ts; ADR-0089 §1)*
- [~] **`read_media` is advertised to models that cannot receive an image.** The tool is offered on grant
      alone, so a model with no image input can call it, get a descriptor, and then have the whole turn die
      when the continuation is pre-skipped by every plan entry — a chain-exhausted failure for choosing a
      tool the engine offered. `CR-51` built the per-model capability metadata that would let the advertise
      filter drop it; wiring that (or turning the refusal into a correctable `isError`) is the fix.
      *(medium · packages/core/src/engine/agent-session.ts, packages/core/src/tools/registry.ts; `CR-50`, `CR-51`)*
- [~] **Media over the inline ceiling cannot be delivered to a model at all.** `read_media` now refuses a
      video, a PDF, or an image over 256 KiB with a correctable error naming the limit — honest, but it
      means a screenshot or a photo often cannot be shown. The real fix is a delivery path that does not
      inline: `resolveForEgress` returning a provider-hosted ref (a Gemini `fileUri`, an OpenAI `file_id`)
      instead of base64, which ADR-0031 already reserves the sidecar for.
      *(medium · packages/llm/src/fallback-chain.ts, packages/db/src/media-store.ts; ADR-0031, ADR-0089 §1)*
- [~] **`count` is silently ignored for an audio/video generative node.** Gemini's Veo hard-codes
      `numberOfVideos: 1` and the OpenAI TTS/Sora paths carry no count either, so an author writing
      `count: 3, duration_seconds: 4` gets ONE four-second clip. The BILLING now matches that (duration
      only — it used to charge `count × duration`, a 3× over-charge on a successful call), but the author's
      declaration is still accepted and then disregarded. Either refuse `count` on an audio/video generative
      node at validation, or carry it into the adapter request. Whichever: the accounting and the adapter
      must move together, which is precisely what they did not do.
      *(medium · packages/core/src/engine/agent-runner.ts, packages/llm/src/adapters/gemini.ts; ADR-0045 §5)*
- [~] **Token rates from the DB are not range-validated, only the media ones are.** `mediaRates` now refuses
      a negative / non-finite / unsafe-integer value fail-closed, but `rowToUserPricing`'s
      `input`/`output`/`cached` columns take the same unchecked path from the same user-writable file. A
      negative token rate is the same cap bypass on the dominant cost axis. Left out of PR #88 only because
      the media columns are what `W5` added; the fix is the same predicate.
      *(medium · apps/cli/src/engine/model-catalog-view.ts; ADR-0089 §4, ADR-0050)*
- [~] **Three more pasted remedies still use `<angle-bracket>` placeholders.**
      `provider.ts:198` and `models.ts:140,303` tell the user to run
      `relavium provider set-key <name>`; `<` is a shell redirection, so the pasted command tries to read
      stdin from a file named `name` and fails. Strictly less bad than the `W5` case fixed in
      `budget-governor.ts` / `effort-notice.ts` — those carried a `>` too, which CREATES a file named
      `--image` in the user's cwd — but the same defect. Left out of PR #88 only because those files are
      untouched by the wave; the fix is the same bare-word substitution.
      *(low · apps/cli/src/commands/provider.ts, models.ts)*
- [~] **Three functions this wave touched sit over the 15 cognitive-complexity threshold.**
      `models-pricing.ts` (37), `budget-governor.ts:checkPreEgress` (16) and `dispatch.ts`
      `buildModelsPricingArgs` (17). SonarCloud reports them as issues, not gate failures, and they are
      branch-heavy for real reasons (each price flag has its own unit, its own validation and its own
      remedy sentence). Two others from the same wave were decomposed when the fix also removed a
      duplication — `dispatchToolCalls` and `countUnpinnedMedia` — which is the bar the rest should meet:
      refactor when it buys something beyond the number.
      *(low · apps/cli/src/commands/models-pricing.ts, dispatch.ts, packages/core/src/engine/budget-governor.ts)*

[Gemini signatures](#agentrunner-1o--reasoning-replay-follow-ups) is tracked with the related review.

## Phase 2.6.5 `W5` residuals — `CR-53` ([ADR-0089](../decisions/0089-media-correctness-four-boundaries.md) §2, 2026-09-02)

> `CR-53` closed its INGEST half: a url media body now streams from the network into the store under a size
> ceiling, an idle deadline and the run `AbortSignal`, and `put` is reserved for sub-ceiling bodies. Three
> clauses of its own acceptance did not land. Named here rather than left inside a closed checkbox.

- [~] **The ADAPTER still returns whole base64 for generated media.** `packages/llm` is untouched by
      `CR-53`: Imagen and OpenAI image output return `{ kind: 'base64', data }`, and only Veo's `url`
      fallback arm streams. The defect text — "audio and video responses are read into a full buffer and
      converted to base64" — describes the adapter path, so the common generative case still pays it.
      Closing it needs a download-lease shape on the `generateMedia` seam.
      *(medium · packages/llm/src/adapters/gemini.ts, openai.ts; ADR-0089 §2, `CR-53`)*
- [~] **DELIVERY is still whole-buffered.** `resolveForEgress` does `get(handle)` then base64-encodes the
      whole object, and `readRange` slices a fully-read buffer — the third buffering site ADR-0089's own
      Context names, and the only one on the path a provider re-upload takes. Ingest streams; delivery does
      not, so "end to end" is true of one direction.
      *(medium · packages/db/src/media-store.ts; ADR-0043 §2, ADR-0089 §2)*
- [~] **No test measures peak MEMORY.** The acceptance says "a large-media test asserts peak memory stays
      bounded". What ships counts what the source produced and asserts it stops at the bound — honest, and a
      real property, but it proves the transfer is cut off rather than that the resident set is bounded. The
      mutation that would close it: a harness sampling RSS inside the body generator, in a separate process,
      comparing the streamed path against `readBounded`.
      *(low · packages/db/src/media-egress.test.ts; `CR-53` acceptance)*
- [~] **`readBounded`'s double buffer was documented, not collapsed.** ADR-0089 §2's third bullet says it is
      collapsed; what shipped routes media around it instead and records what it costs. Bypassing is
      arguably the better answer — but it is a different one from the Accepted text, and the text egress
      path still pays ~2× peak. Either collapse it or amend §2.
      *(low · packages/db/src/safe-egress.ts; ADR-0089 §2)*

## Phase 2.6.5 `W2` residuals ([ADR-0085](../decisions/0085-the-node-executor-owes-liveness-and-the-engine-enforces-it.md), 2026-08-25)

The first two are **named by ADR-0085 itself** — §7 and §6 each accept a risk rather than close it, and an
accepted risk with no tracked home is indistinguishable from one nobody noticed. The ADR's §9 requires this
recording, and a Sonnet review round caught that §7 already claimed it in the present tense while the file
had never been touched.

- [~] **Executor quarantine, and the trigger that would make it necessary
  ([ADR-0085](../decisions/0085-the-node-executor-owes-liveness-and-the-engine-enforces-it.md) §7).**
  ADR-0085 declines quarantine and records the reasoning: on the only host that exists, the CLI runs one
  workflow per process and exits, so an abandoned dispatch outlives the run by at most the process. But
  `WorkflowEngine` holds ONE `#executor` across a reusable `#runs` map and accepts repeated `start()` calls,
  so a later run enters the same handler object — `retryable: false` bounds re-dispatch *within* a run and
  nothing bounds it across runs. **Trigger: the first long-lived host that drives more than one run through
  one `WorkflowEngine`** — the desktop app or the VS Code extension, neither of which has source today. That
  host must either add a quarantine or MEASURE that accumulation is harmless; ADR-0085 does not license
  assuming the latter. *(medium · packages/core/src/engine/engine.ts; ADR-0085 §7)*
- [~] **Bound the host persistence seam, or decide what a run may do when it cannot learn whether its own
  write landed ([ADR-0085](../decisions/0085-the-node-executor-owes-liveness-and-the-engine-enforces-it.md) §6).**
  `RunStore.persistEvent` is `Promise`-typed and `#emitDurable` catches a REJECTION but still awaits a
  promise that never settles, so a hanging store hangs the run and no timer in ADR-0085 changes that. Not
  reachable on the shipping SQLite store (bounded and fail-loud at ~25 s), real for a future async or cloud
  store. **This is the half of ADR-0036's "structurally impossible" claim that stays conditional.** Deferred
  deliberately: bounding a durable write raises a question ADR-0085 must not answer in passing — what a run
  is allowed to do when the outcome of its own write is unknowable. *(high · packages/core/src/engine/engine.ts;
  ADR-0085 §6; Phase-2 cloud store)*
- [~] **`onAuthError` is forwarded to the chain and exercised by nothing above it.**
  `agent-runner.ts` and `agent-session.ts` both conditionally spread `onAuthError` into `ChainCapabilities`;
  deleting BOTH lines leaves the entire core suite green (1337/1337, measured 2026-08-27), and no core test
  references it. **Deliberately NOT filed as a `CR-21`-class defect, and the distinction is the point:**
  `setTimer`/`newAbortController`/`attemptTimeoutMs` were HIGH because production hosts DO set them, so the
  engine was silently dropping values real callers supplied. No host sets `onAuthError` at all — not
  `build-engine.ts`, not `session-host.ts`, and no desktop or extension construction exists — so nothing is
  being defeated today. The feature itself is genuinely tested one layer down, against `FallbackChain`
  directly. This is a trap for whoever wires it next, not a live defect. *(medium · packages/core/src/engine/{agent-runner,agent-session}.ts)*

- [~] **`W2`'s own commit history does not meet `commit-style.md`, and the maintainer accepted it.** Of the
  34 commits on this branch, 31 subjects exceed the ~72-char guidance and 20 use a comma-separated
  multi-scope (`fix(llm,core,shared): …`) where the standard asks for the primary scope with the rest named
  in the body. Raised as a Low finding in the PR #85 review; the maintainer's call on 2026-08-28 was to
  leave it. The reason is worth recording, because it is a real trade and not an oversight: rewriting the
  history changes every SHA on an open PR, which un-anchors the inline review comments the fourteen findings
  were attached to — a worse outcome for a branch whose whole value is its reviewability. **The remedy is
  forward-looking:** `W3` writes them correctly from the first commit rather than fixing these. *(low ·
  [commit-style.md](../standards/commit-style.md))*

- [~] **A cross-process resume RENEWS the node `timeout_ms`, where it does not renew the run cap.** Found by
  an adversarial pass on this round's own findings, not by the round itself. A node `running` at the crash is
  absent from the checkpoint, so resume seeds it `pending` and re-runs it; `#nodeDeadlineStartMs`
  (`engine.ts`) is in-memory and never checkpointed, so `#armNodeDeadline` arms the full authored value. The
  behaviour is defensible — the prior attempt's work is discarded, so charging its elapsed time would bill
  the author for nothing, and the run-level cap still bounds the total — and it is now stated in ADR-0085 §2
  rather than left to be inferred. Open only as a QUESTION for the maintainer: if the bound should be
  absolute across a resume as well, it needs a durable `nodeDeadlineStartMs` on the checkpoint, which is a
  spec change (`CheckpointState`) and therefore its own item. *(low · packages/core/src/engine/engine.ts,
  checkpoint.ts)*

- [~] **`attemptTimeoutMs` has no upper bound, so `armLongTimer`'s multi-hop path is configuration-reachable.**
  The PR #85 round asked for an absolute-deadline rewrite of `armLongTimer` with an injected clock; declined,
  and the reasons matter because two of the first-pass reasons were themselves wrong. It is NOT blocked by the
  ADR append-only rule — [documentation-style.md](../standards/documentation-style.md) §7 permits amending an
  Accepted ADR in place with a dated note — and multi-hop is NOT unreachable by construction:
  `ChainCapabilities.attemptTimeoutMs` is caller-supplied and validated only as finite-and-positive, and
  `packages/shared/src/deadline.test.ts` already exercises a thirty-day chain. What is true is narrower and
  sufficient: no shipped surface passes a large value (zero hits for `attemptTimeoutMs` across `apps/**`), the
  spec's largest documented `timeout_ms` is 24 h — single-hop — and the drift a late hop introduces is always
  LATE, never early, which is the safe direction for a liveness backstop. Injecting a clock would also break
  the `SetTimer`→`SetDeadlineTimer` assignability ADR-0085 §9 deliberately relies on. Revisit if a surface
  ever exposes `attemptTimeoutMs`, or add a `MAX_TIMER_DELAY_MS` ceiling at its validation instead — the
  cheaper fix. *(low · packages/shared/src/deadline.ts, packages/llm/src/fallback-chain.ts)*

## Phase 2.6.5 `W1` residuals (PR #83, merged 2026-08-24)

[Closed findings](deferred-tasks-history.md#phase-265-w1-residuals-pr-83-merged-2026-08-24--december-sweep) · The [M8 workflow-default finding](deferred-tasks-history.md#workflow-defaults) closed before MVP-12.

Named rather than left implicit, because every one of them was examined during `W1` and consciously left
open — an unstated residual reads as an oversight, and the review that found the seven `PR83-*` defects said
so directly: these "should remain visible rather than disappear behind the green test suite."

- [~] **Terminal-outbox drain, callable from any surface ([ADR-0078](../decisions/0078-ordered-durable-append-and-the-terminal-outbox.md) §4/§5).**
  `drainTerminalOutbox` is a `WorkflowEngine` method. **Narrowed 2026-11-05 (MVP-1 1b):** `run`, `gate`,
  `budget resume` and Home open now drain through `reconcile()` (the Home through a reconcile-only engine,
  `apps/cli/src/history/reconcile.ts`). What stays open: `chat` and `agent run` run on `AgentSession` and have
  no engine to drain with, and `status` NAMES a held run (`terminalHeld` in `--json`) without draining it. The real fix
  lifts it off the engine onto its host ports (`store` + `terminalOutbox` + `runLeases` + `mediaReferences`),
  so any surface can call it at startup. **Acceptance:** a held terminal is retried before `status` reads the
  run; a drain failure stays non-fatal and preserves the entry; the entry is removed only once the exact
  terminal is durably present. Deliberately NOT done inside `status` as a read command — draining claims a run
  lease, and a status read must not take ownership of a run another process may be finishing.
  *(packages/core/src/engine/engine.ts; apps/cli/src/commands/status.ts; ADR-0078 §4/§5)*

- [~] **Consent overflow can be approved without being read ([ADR-0084](../decisions/0084-consent-before-a-local-mcp-spawn.md) §7).**
  The prompt shows 12 arguments / environment entries and states how many more exist, asking the user to open
  the artifact. That bounds terminal abuse well, but a declaration whose dangerous part sits in the hidden tail
  can still be approved. A premium trust experience would require an explicit view/acknowledge step when
  overflow exists. *(apps/cli/src/mcp/consent-prompt.ts; ADR-0084 §7)*

- [~] **The effect audit's occurrence is coarser than its type promises ([ADR-0080](../decisions/0080-durable-effect-journal-and-the-tiered-effect-contract.md)).**
  `effect-journal-store.ts` records openly that the provider-attempt and provider tool-call identity are not
  threaded to dispatch. Nothing load-bearing depends on them — the dedup key is the identity and the resume
  gate reads the scope — but an operator-facing journal should eventually carry the exact occurrence
  `EffectAttemptId` describes. *(packages/db/src/effect-journal-store.ts)*

- [~] **Two SonarCloud CRITICALs are declines, not debt — mark them Accepted in the UI.**
  `WorkflowEngine#emitDurable`'s closure (23) and `dispatch` (22) are both over the cognitive-complexity
  threshold and neither can be split without harm: in both, the branches ARE the ordering the surrounding
  comments exist to protect. `#emitDurable`'s extraction would reinsert the microtask hop that reordered the
  log once already. Resolving them requires a maintainer action in SonarCloud, not a code change.
  *(packages/core/src/engine/engine.ts; packages/core/src/tools/registry.ts)*

## Interpolation engine (1.L2) follow-ups

> A comprehensive multi-dimensional pre-merge review of **1.L2** (PR #15, merged 2026-06-12) confirmed
> the engine sound and folded every actionable finding. Two cross-layer forward-obligations were
> deliberately deferred (each marked in a code comment); recorded here so the 1.M / 1.R implementers
> see them. The security-critical deferrals — re-tainting `run.outputs` for a secret-derived node
> output, and carrying resolved-interpolation provenance into the untrusted-content-as-data boundary —
> are already **1.O acceptance criteria** (phase-1 §1.O), so they are not duplicated here.

- [~] **Frozen `ctx` checkpoint transport must use `structuredClone` (→ ctx-threading, not 1.R).**
  `resolveContext` returns an `Object.freeze`d **null-prototype** map so a `__proto__`/`constructor`
  context key is a safe own property. That guard is in-memory only: persisting/transporting it via
  `JSON.stringify` → `JSON.parse` (esp. with a reviver, or merged into `{}`) can re-materialize
  `__proto__` as a real setter. **NB (2026-06-15): ctx-threading landed (the ctx-threading PR) and RE-RESOLVES `ctx` at
  run start AND on resume — it is never carried in `CheckpointState`, so there is nothing to transport.**
  This obligation therefore stays dormant; it only becomes live if a future revision decides to CHECKPOINT
  `ctx` (instead of re-resolving it), at which point that transport MUST use `structuredClone` (never a
  JSON round-trip) and pin it with a test. *(packages/core/src/interpolation/resolve.ts)*

## AgentRunner (1.O) / reasoning-replay follow-ups

> **2026-06-14 1.O pre-implementation review.** [ADR-0039](../decisions/0039-same-provider-reasoning-replay.md)
> scopes the same-provider signed-reasoning replay to **Anthropic signed (non-redacted) thinking** — the case
> 1.O's headline acceptance needs. Two harder per-provider cases are explicitly deferred (recorded here, not
> shipped half-built) because each needs a canonical opaque-continuation carrier (a seam-shape addition tracked
> against [ADR-0030](../decisions/0030-llm-seam-shape-amendment-reasoning-response-format-provider-executed.md)).

- [~] **Anthropic `redacted_thinking` replay** — the inbound fold drops the opaque `data`
  (`{ type: 'reasoning', text: '', redacted: true }`), so a redacted block can never be lowered back. Faithful
  replay needs the canonical reasoning `ContentPart` to carry an opaque continuation payload; until then a
  `redacted` part is carried as-is and not replayed, and redacted-thinking continuations are out of 1.O scope.
  *(high · packages/llm/src/adapters/anthropic.ts:126-127, packages/shared/src/content.ts:447-450; ADR-0030 follow-up)*
- [~] **Gemini `thoughtSignature` on a TEXT or `inlineData` part** — a named deferral of
  [ADR-0090](../decisions/0090-a-continuation-token-rides-the-part-it-belongs-to.md), which scopes itself to
  the FUNCTION-CALL signature (the half that can 400). Google attaches the token to any `Part`, including a
  plain text part and an `inlineData` part on the image models, and neither `text` nor `media` has a field for
  one — while the streaming fold concatenates text and loses part order, so even capturing it would have
  nowhere to put it back. The failure here is degraded quality rather than a rejected request. Closing it
  needs a part-order-preserving fold, which is a larger change than the carrier decision.
  *(medium · packages/llm/src/adapters/gemini.ts, packages/shared/src/content.ts; ADR-0090)*
  This also covers the CR-50 note on Gemini text and media signatures
  (originally rated low). Keep the part ordering requirement.
- [~] **A continuation token is lost when a chain RETURNS to its issuing entry after a foreign hop** — the
  strip latch tracks the last ATTEMPTED entry, not each part's issuer, so `[gemini → openai → gemini]` inside
  one turn strips a gemini-issued token from a request going back to gemini. The result is a lost
  continuation, never a foreign token replayed — i.e. the pre-`CR-52` behaviour, never worse. Closing it needs
  per-part issuer provenance the seam does not carry.
  *(low · packages/llm/src/fallback-chain.ts; ADR-0090, `CR-52`)*
- [~] **A `reasoning` signature still strips on the PROVIDER boundary, not the model one** — `CR-52` tightened
  the `tool_call` latch to (provider, model) because that part is unconditionally replayed; the reasoning
  latch keeps ADR-0039's accepted provider-only rule. A same-provider cross-model advance can therefore
  replay one model's signed thinking to another. Pre-existing, out of `CR-52`'s scope, and narrowing an
  Accepted decision belongs in its own ADR rather than a fold.
  *(low · packages/llm/src/fallback-chain.ts; ADR-0039)*
- [~] **Per-attempt model attribution for `agent:token` / `agent:reasoning`** — `cost:updated` is always
  per-attempt-accurate, but the two mid-stream events `agent:token.model` and `agent:reasoning.model` (EA6, 2.5.H)
  use `activeModel` (updated from the *succeeding* attempt record, which fires after the stream), so a
  *cross-model pre-content failover* attributes that turn's tokens/reasoning to the prior model (reasoning arrives
  before text, so it shares the same window). A precise fix needs a `FallbackChain` `onAttemptStart`/attributed-stream
  hook (a seam change). *(low · packages/core/src/engine/agent-turn.ts; packages/llm/src/fallback-chain.ts)*
- [~] **Multi-tool result order.** The [turn loop](../../packages/core/src/engine/agent-turn.ts)
  awaits calls in sequence. If dispatch becomes parallel, return results in
  `toolOrder` even when calls finish out of order. *(low)*

> **2026-06-14 (PR #18 final review follow-ups).** Confirmed by the multi-dimensional pre-merge review;
> non-blocking, recorded so they aren't dropped.

- [~] **Parse-time `run.outputs`/`read_file` gate on system-bound fields** — 1.O assembles `system` from
  authored text only (secure), but `system_prompt_append` is collected as a `{{ … }}` reference site
  (`collect.ts`) so the contract *implies* dispatch resolution. A future PR that admits **trusted**
  `{{ inputs }}`/`{{ ctx }}` in system fields must add a parse-time gate **rejecting** untrusted
  `run.outputs`/`read_file` references there (analogous to the secret-taint gate — do **not** drop the field
  from `nodeReferenceSites`, which would remove the existing secret-leak protection). A pinning test already
  asserts an untrusted `run.outputs` value never reaches the system string.
  **MVP-6 outcome:** session-only expansion is restricted at parse and construction by ADR-0060.
  Workflow system fields remain literal; the future workflow-interpolation gate stays conditional
  on that separate feature. *(medium · packages/core/src/interpolation/analyze.ts, collect.ts; SEC-1)*
- [~] **Multimodal tool-result through the adjacent-message + redaction paths** — all 1.O coverage exercises
  text/JSON tool args + content; confirm image/media tool-result blocks survive the Anthropic adjacent-role
  merge (no dropped blocks / no double-merge with `stripReasoningParts`) and the redaction path. *(low · packages/llm/src/adapters/anthropic.ts; 1.AF)*
- [~] **Checkpoint/resume of a mid-tool-loop turn** — whether a run paused/resumed between tool dispatches
  reconstructs the message history (assistant turn + partial tool results) consistently. **NB (2026-06-15):
  1.R (PR #22) resumes only at GATE boundaries; a crash mid-tool-loop is non-resumable → reconciled to
  `run:failed` (a started-but-unfinished node re-runs from `pending`). Faithful mid-loop resume needs
  persisted agent message history (`CheckpointState` carries none today) → Phase-2.** *(medium · 1.R/Phase-2)*

## Node-type handlers (1.P) follow-ups

> **2026-06-14 1.P implementation + pre-merge review.** The six non-agent handlers (condition / transform /
> fan_out / fan_in / input / output) landed behind the 1.N seam. A comprehensive multi-dimensional review
> confirmed 18 findings; all blocker/high/medium/low/nit items were folded **in the 1.P PR** — including a
> BLOCKER secret-leak (the `input` handler emitted raw `secret`-typed inputs into events; fixed by threading
> `secretInputNames` onto `NodeExecContext` and masking in the input handler + the expression scope). The
> items below are the deliberately-deferred forward work (maintainer-approved), recorded so they aren't lost.

- [~] **True `wait_first` early-cancellation of losing branches** — `merge_strategy: first` is implemented
  executor-only: the engine still waits for all branches to settle, then the `fan_in` handler takes the first
  by `branchNodeIds` order. Genuine early-cancel (abort the still-running sibling branches the moment the
  first settles) needs an **engine-owned per-branch cancellation primitive** — the current single run-wide
  `AbortSignal` cannot cancel one branch without cancelling the run, and a handler cannot cancel sibling
  vertices. The engine's own run-loop docblock (`packages/core/src/engine/engine.ts`, the header comment)
  records it as a future capability rather than a wiring the executor already reads. Promote to a scoped
  1.N/engine change (possibly an ADR) only when a real workflow needs it. *(This pointer deliberately names
  no line number: the previous one, `engine.ts:26-28`, quoted a "1.P refinement" phrase that ADR-0091's
  wording fix then deleted — a citation that decays the moment the thing it cites is corrected.)*

  **Precondition, added 2026-09-03 with [ADR-0091](../decisions/0091-first-means-first-declared-not-first-to-finish.md).**
  A future ADR that wants race semantics owes one thing this deferral does not yet answer: how the WINNING
  BRANCH ID is durably pinned at the moment it is selected. Without that, a replay from a checkpoint can pick
  a different winner and produce a different run from the same snapshot. (An earlier draft of ADR-0091 said
  race semantics were *forbidden* by ADR-0027 — they are not; §4 is about expression purity and §7 pins
  `branches` order for a `custom` `merge_fn`, whose input `first` never uses. The constraint is real but it
  is a precondition, not a veto.) The COST of the current behaviour is now pinned by an engine test: the join
  waits for a genuinely still-pending loser, and a failing loser fails the run even when the winner is
  already done. *(low · packages/core/src/engine/engine.ts, packages/core/src/engine/node-handlers/fan-in.ts; run-plan.md §fan-in)*
- [~] **Should a merge with ZERO value-producing branches be refused at parse?** — opened 2026-09-03 by
  [ADR-0091](../decisions/0091-first-means-first-declared-not-first-to-finish.md)'s amendment. Now that a
  `condition`/`parallel` predecessor is a control edge rather than a branch, a merge whose only
  predecessors are control edges combines nothing: `first` → `null`, `concat` → `[]`, `custom` →
  `branches: []`, `object_merge` → `{}`. **`object_merge` is the reason this is a question rather than a
  shrug**: it is the one strategy that previously refused a phantom loudly, and it now succeeds quietly.
  The amendment deliberately did NOT add a parse rejection — such a merge loads today, and refusing it
  would stop a workflow from loading to improve a value that is meaningless under either reading — but a
  merge that combines nothing is an authoring mistake in every case anyone has been able to name, and
  refusing it is exactly the "found before money is spent" property `W6` exists for. Needs a maintainer
  ruling, not more analysis. *(S · packages/core/src/dag.ts, docs/reference/shared-core/node-types.md)*

## Node retry (1.S) follow-ups

> **2026-06-15 1.S implementation (ADR-0040).** The above-chain node-retry budget (Part A — the run loop
> re-dispatches a whole node on a retryable failure, with backoff, bounded by `retry.max`, applied to
> agent/condition/transform/merge nodes) landed. Part B is deferred:

- [~] **retry-from-node — re-run a settled run from a chosen node (ADR-0040 Part B) → Phase-2.** Deferred
  because the in-memory engine cannot satisfy the design intent simultaneously: re-running on the **same
  `runId`** (so the host dedups completed-upstream side effects via `runId+nodeId+retryCount`) would append
  a **second terminal event** to a settled run, breaking the exactly-one-terminal invariant (ADR-0036) and
  the 1.R Checkpointer fold; a **new `runId`** keeps a single terminal but loses upstream side-effect dedup.
  Reconciling both needs the real persistent store + a **run-attempt model** (a re-run row referencing the
  original) — Phase-2, which already owns the surface trigger. The in-run budget (Part A) is the landed 1.S
  deliverable. *(medium · packages/core/src/engine/engine.ts; ADR-0040 Part B; Phase-2)*

## AgentSession (1.V) follow-ups

[Closed findings](deferred-tasks-history.md#agentsession-1v-follow-ups--december-sweep)

> **2026-06-16 — 1.V `AgentSession` (ADR-0024) + 1.AC budget governor (ADR-0028) merged in PR #26** (after two
> pre-merge review passes + a Sonnet multi-dimensional review). The in-memory `AgentSession` entry point landed —
> multi-turn `start`/`sendMessage`/`cancel` over the **shared turn core** (`runAgentTurn`), the hard turn cap →
> `turn_limit`, session-wide cost, emission via an injected `SessionEventSink`. The deferrals below were decided
> while building it; each has a clear later home, recorded so it isn't lost. The still-open follow-ons are **1.W**
> (wire the `SessionEventSink` onto the `RunEventBus` + per-session `sequenceNumber`/`SessionHandle`), **1.X**
> (session persistence + the durable `SessionMessage` schema), resume **1.Y**, export **1.Z**, and the deferred
> cost-event persistence (below) — those are workstreams, tracked in
> [phase-1-engine-and-llm.md](phases/phase-1-engine-and-llm.md), not deferred items.

- [~] **Session budget pause/resume (1.V × 1.AC).** `AgentSession` threads the ADR-0028 `preEgress` hook as a
  pass-through but has no pause/resume gate machinery: a `BudgetPauseError` settles the turn LOUDLY as
  `budget_exceeded` (`#settleTurnError`) and is not re-raised — corrected 2026-09-18; the earlier wording here
  described a re-raise that no longer happens. The run path maps a budget pause to
  a `paused` node outcome via the human-gate seam; a budgeted session needs the analogous suspend/resume
  lifecycle. Wire it when sessions gain a budget (surface phases). **Scheduled → 2.6.K** (with the EA4-ride
  sibling below). *(medium · packages/core/src/engine/agent-session.ts; ADR-0028)*
  The 2.5.E follow-up proposes the EA4 pause machinery for this same
  problem. A budget display or next-message checkpoint does not establish
  safe resumption in the middle of a turn.
- [~] **Per-session tool narrowing (ADR-0029 narrow-only).** 1.V grants the bound agent's `tools` verbatim; a
  session cannot yet **narrow** them per-session (it may only ever narrow, never widen). Add a session-level
  narrow when a surface needs to restrict a session's tools below the agent's grant.
  *(low · packages/core/src/engine/agent-session.ts; ADR-0029)*

[Session output schemas](#phase-265-w6-residuals--cr-61-agentsession-2026-09-03) is tracked with the related review.

- [~] **`@`-glob / directory expansion.** Single-file injection ships; `@src/**/*.ts` glob / whole-directory
  expansion is deferred (ADR-0061). **Scheduled → 2.6.E.** *(low · apps/cli/src/render/tui/mention.ts)*
- [~] **`@`-mention of a binary / media file.** The reader fail-closes on a binary file (parity with `read_file`);
  a durable media-handle injection path (ADR-0031) is a follow-up. *(low · apps/cli/src/render/tui/mention.ts)*

## Phase 2.5.E (chat modes + per-tool approval) follow-ups

[Closed findings](deferred-tasks-history.md#phase-25e-chat-modes--per-tool-approval-follow-ups--december-sweep)

> **2026-07-02 2.5.E ([ADR-0057](../decisions/0057-cli-chat-modes-and-per-tool-approval.md), Accepted).** The
> reseat-less mode system + per-tool approval + mid-turn abort + the host arms shipped. These bounded pieces
> were deliberately deferred (each is additive, none blocks the mode system's security guarantees):

[Session budget pauses](#agentsession-1v-follow-ups) is tracked with the related review.

- [~] **fs hard-link aliasing — the pnpm virtual-store read exemption (accepted residual, ADR-0057 review record).**
  The hard-link aliasing READ guard (`st.nlink > 1` ⇒ refused) is disabled ONLY for pnpm's `node_modules/.pnpm/…`
  virtual store (`isPnpmStorePath`), so dependency-source reads work on Linux (where pnpm hard-links). The bounded
  residual: a **compromised dependency** (a malicious postinstall, or a hard-link path-traversal in the extractor —
  the node-tar CVE class) could plant a cross-boundary hard link UNDER `node_modules/.pnpm/` that a later read would
  follow; the same actor already has local RCE, and the sensitive-read floor still refuses a NAMED secret store even
  there. A future opt-out (`allow_aliased_reads` config, or resolving the inode's other name against a tool-known
  pnpm store root) would let a stricter deployment disable even this. *(low · apps/cli/src/engine/tool-host/fs.ts)*
- [~] **Target-scoped filesystem approval cache.** Keep the [2.6.M](phases/phase-2.6-conversational-authoring.md#26m--the-first-class-toolbelt-breadth--rendering)
  follow-up for narrowing eligible file approvals to the reviewed path scope. Preserve
  protected-path refusals. The earlier proposal to cache HTTP hosts or MCP servers
  is superseded for MVP-7 by [ADR-0217](../decisions/0217-bind-chat-network-access-to-the-reviewed-request.md).
  A request-specific review never creates a reusable network approval.

## Phase-2 CLI (2.D) follow-ups

[Closed findings](deferred-tasks-history.md#phase-2-cli-2d-follow-ups--december-sweep)

> **2026-06-22 2.D (`relavium run`) implementation.** The CLI was wired to `@relavium/core` — the first
> real engine consumer. The planned scope-splits it leans on (rich `ink` TUI → 2.E; finalized `--json`
> envelope → 2.F; interactive gate prompt + `relavium gate` resume → 2.G; durable run history → 2.H;
> provider keys from the OS keychain → 2.C) are tracked as their own workstreams in
> [phases/phase-2-cli.md](phases/phase-2-cli.md) and summarized in the `### relavium run` *Implementation
> status* note in [../reference/cli/commands.md](../reference/cli/commands.md), so they are **not**
> duplicated here. The one item below is an unscheduled security follow-up with no numbered workstream yet.

- [~] **CLI `ToolHost` — the built-in host capabilities are wired for the CLI; the DESKTOP surface remains.**
  2.D originally built the tool registry with an empty `ToolHost` (`createToolRegistry({ tools: BUILTIN_TOOLS,
  host: {} })`). For the CLI this is now **closed**: 2.5.A wired the `fs` + `process` arms and 2.5.E wired the
  `egress` + `os` arms via `assembleToolEnv`, all behind the fail-closed approval floor (see the **RESOLVED**
  block below *[Moved 2026-11-18: the RESOLVED entries now sit in the [closed record](deferred-tasks-history.md#phase-25a-tool-environment-factory-follow-ups--closed-entries)]*, [ADR-0055](../decisions/0055-cli-host-capability-seam-tool-environment-factory.md) +
  [ADR-0057](../decisions/0057-cli-chat-modes-and-per-tool-approval.md)). What remains: the **desktop/Tauri**
  surface has no tool host wired yet (Phase 3), and its host-side `EgressCapability.fetch` SSRF hardening tracks
  with the SSRF item above. Until the desktop host is wired, a desktop workflow calling a capability-backed
  built-in tool surfaces a clean "tool unavailable" failure, never a half-implemented or unsafe execution.
  *(medium · desktop tool host; Phase 3; security-review.md; egress → the SSRF item above)*
- [~] **VS Code docs claim a SQLCipher `history.db` "same store as CLI" — contradicts ADR-0050.** The
  Phase-4 VS Code docs ([reference/vscode/extension-api.md](../reference/vscode/extension-api.md) L46/67,
  [phases/phase-4-vscode.md](phases/phase-4-vscode.md) L376/378) still carry the pre-ADR-0050 assumption that
  the extension host opens the **SQLCipher** `history.db` that is **"the same store as CLI/desktop"**. Per
  [ADR-0050](../decisions/0050-cli-history-db-at-rest-posture.md) the CLI store is `better-sqlite3`
  **unencrypted** and a SQLCipher file cannot be the same physical file; there is no cross-surface shared
  session/run store until a Phase-3/4 ADR reconciles it. Reword the VS Code at-rest posture once the
  cross-host physical-store decision lands. *(low · Phase 4 forward-design docs; blocked on the cross-host
  store decision; surfaced during the 2.5.J encrypted-wording sweep)*
- [~] **Run-resume reconstruction reads (`loadRun` + `loadRunEvents` + `loadStepExecutions`) are separate
  reads at the caller level — the same torn-read class 2.5.I S1 fixed for session `loadFull`.** A concurrent
  writer committing between them could yield a run row + event/step reads from different snapshots. Lower
  impact than the session case: run history is **event-sourced** and the checkpoint fold tolerates partial
  state, so a torn read self-heals on the next fold. If tightened, wrap the caller-level reconstruction in one
  read transaction (as `loadFull` now does). **Scheduled → 2.6.H.** *(low · packages/db run-history-store consumers + the resume
  caller; surfaced during 2.5.I S1 review)*
- [~] **`relavium run` maps any `run:paused` to exit 3 (gate-paused); revisit when media host-wiring lands.**
  `run.ts` returns `EXIT_CODES.gatePaused` (3) for any `run:paused`, which is correct in 2.D because a
  human gate is the **only** `run:paused` source (no `mediaStore`/media-job host is wired, so a media-only
  park — a valid `run:paused` carrying `pendingMediaJobNodeIds` and no gates, per `RunPausedEventSchema` /
  1.AG §D — can never be emitted). When the media host capability lands (the same surface as the deferred
  media-egress work, ~2.S), a media-only park would be reported as "gate-paused" with no gate; at that point
  decide whether exit 3 (and the rendered message) should distinguish a gate park from a media park.
  **Scheduled → 2.6.K.** *(low · apps/cli/src/commands/run.ts; media host-wiring / 2.S)*

### 2.I read-command follow-ups (PR #48 multi-agent review, 2026-06-24)

[Closed findings](deferred-tasks-history.md#2i-read-command-follow-ups-pr-48-multi-agent-review-2026-06-24--december-sweep)

> The PR #48 review (7-dimension multi-agent pass) returned **0 blocker / 0 major**; the fix-now items (the
> catalog special-file guard + the doc/contract corrections) and the cheap test/code nits landed in the PR.
> The items below were verified-real but graded **fix-followup** — none blocks merge.

- [~] **Residual read-command test pins.** A few low-risk coverage gaps remain after the PR's test additions:
  `pendingHumanGates` with `expiresAt` present and with multiple simultaneous gates; `list --json` no-project
  stderr + invalid-entry `error` machine-contract; the `status` "no node activity" fallback. The production code
  is correct (verified); these are operator-surface pins. *(low · apps/cli/src/**/*.test.ts; testing.md)*
- [~] **Phase-doc structural views still omit `gate list`.** The §2.I heading + acceptance now name `gate list`,
  but the two Mermaid graphs and the from-scratch wave/dependency tables describe the original plan node and
  were left unchanged (they are the plan, not a live tracker). Fold `gate list` in if those diagrams are ever
  regenerated. *(nit · docs/roadmap/phases/phase-2-cli.md)*
- [~] **Offset/cursor pagination for the history read commands (cloud-scale only).** Split out on 2026-11-18 from the closed entry
  [History-read query indexes](deferred-tasks-history.md#2i-read-command-follow-ups-pr-48-multi-agent-review-2026-06-24--closed-entries), which keeps only the index work
  (migration 0005, `{ limit }` top-N on the Home reads). Still open: `listRuns` and `listSessions` take only `{ limit }` (no offset or cursor), and `relavium list` and
  `loadLatestRunPerWorkflow` still return the full set. Genuinely unneeded at single-user CLI scale. **Trigger:** add a cursor API before the desktop or cloud surfaces drive these
  reads at volume. *(low → scale · packages/db/src/run-history-store.ts, packages/db/src/session-store.ts; database-schema.md)*

## Phase 2.5.A (tool-environment factory) follow-ups

> **2026-06-28 2.5.A ([ADR-0055](../decisions/0055-cli-host-capability-seam-tool-environment-factory.md)).**
> The shared CLI **tool-environment factory** landed the `fs` + `process` `ToolHost` arms behind one
> `assembleToolEnv({ profile, fsScopeTier, workspaceDir })` seam, the advertise-filter, the `tool_unavailable`
> (EA1) fail-closed backstop, and real failed-turn usage (EA2). This directly advanced the 2.D *"CLI `ToolHost`
> is fail-closed"* item above. The `fs`/`process` halves were wired + security-reviewed in 2.5.A; the **`egress`
> and `os` halves + the write-capable chat tier landed in 2.5.E** ([ADR-0057](../decisions/0057-cli-chat-modes-and-per-tool-approval.md))
> behind the per-tool approval floor (see the resolved items below *[Moved 2026-11-18: now in the [closed record](deferred-tasks-history.md#phase-25a-tool-environment-factory-follow-ups--closed-entries)]* + the *Phase 2.5.E follow-ups* section). The
> 2.5.A items were confirmed by the PR #60 review passes and deliberately **not** taken in-PR — none blocked the milestone.

- [~] **Residual fs TOCTOU on the PARENT directory (no `openat` in Node).** The read path (`readJailedFile`)
  and the write paths (append + temp/rename) all open the FINAL component with `O_NOFOLLOW`, so a final-component
  symlink swapped in after the jail's `realpath` fails closed. The unclosable residual is a swap of a PARENT
  directory component to an out-of-jail symlink between the `realpath` and the open — Node exposes no
  `openat`/`openat2` (nor Linux `RESOLVE_BENEATH`) to pin the parent by fd, so a pure-path open re-walks the
  (possibly swapped) parents. The window is narrowed to the gap between `jailExisting`/`jailWriteTarget`'s
  `realpath` and the immediately-following open. Additionally, `O_NOFOLLOW` is `0` on **Windows**, so even the
  final-component guard there rests on the pre-op `lstat` alone (the non-race case). Reads are bounded, and the
  write arm now serves the approval-gated `chat-read-write` chat as well as the author-trusted workflow-run path;
  the **ADR-0057 mandatory security review explicitly re-assessed and accepted** this Windows-only parent-swap
  residual for the write-capable surface (the protected-paths refusal + fs jail still hold). Close the gap with a
  native `openat`-based helper (or a Rust-side resolver) if an untrusted-read surface raises the bar. *(low · apps/cli/src/engine/tool-host/fs.ts)*
- [~] **Deliberate non-fixes from the PR #60 excellence review (recorded, not bugs).** Each was weighed and
  skipped with a reason: (a) **no host-arm memoization** (fs scope-checker, process base-env, exec cache) —
  each would cache a security-relevant `realpath` on an I/O-dominated cold path, defeating the per-call
  re-resolution that catches a mid-session symlink swap; (b) **no tool-name prefix on the shared fs helper
  errors** (`jailExisting`/`assertInScope`/`lexicalTarget`) — they back read/write/list, so a single prefix
  would need `toolName` threading for marginal gain (write-only messages *are* prefixed); (c) the generic
  `guarded()` catch-all stays **reason-only** (the I3 boundary). Re-open only if a concrete need appears.
  *(nit · apps/cli/src/engine/tool-host/)*

## Schema / validation hardening

See the [MCP compiler case](deferred-tasks-history.md#schema-and-validation).

- [~] **`z.unknown()` payload presence** — `agent:tool_call.toolInput`, `node:completed.output`,
  `human_gate:resumed.payload` validate even when absent. Decide presence per field (force the
  key via a `.superRefine` hasOwnProperty check, or document absence is OK) and add accept/reject
  tests. *(minor · run-event.ts:64,93,124)* **Deferred 2026-06-07:** the obvious per-member
  `.superRefine` is infeasible — these events are members of `z.discriminatedUnion`, which rejects a
  `ZodEffects` member; the correct fix adds the `hasOwnProperty` check to the existing outer
  `RunEventSchema.superRefine` (where the runId/sessionId cross-check already lives). Low value, left
  for the consumer that needs the guarantee.

## Tooling / CI

- [~] **Local `format:check` via turbo** — CI now runs `turbo run format:check`; consider routing
  the root `format:check` npm script through turbo too so local + CI share the cache. *(minor · package.json:21)*
  **Deferred 2026-06-07:** low-value cache nit that needs a task rename to avoid turbo recursion
  (`//#format:check` is bound by name to the `format:check` script); CI already runs through turbo,
  so only the local cache-share is missing. Not worth the rename churn now.
- [~] **Leakwatch secret-scanning CI gate** — CI has no secret-scan step. The HodeTech standard
  scanner is **Leakwatch** (never gitleaks); the blocking `ci.yml` step is wired once a
  distribution path for the binary onto Actions runners exists (private release / action). Until
  then scanning runs locally with the installed binary, and test fixtures keep building any
  key-shaped strings via `join()` so no contiguous key literal ever sits in the tree. Exceptions,
  when the gate lands, are documented per finding — never blanket-ignored.
  *(blocked → distribution path · ci.yml, security-review.md)*
- [~] **Automate the dependency cooling window.** The
  [review policy](../standards/architectural-principles.md) §9a already
  covers the wait and security exceptions. Revisit native enforcement
  when changing the pnpm major version. *(tooling)*

## Sonar code-quality backlog

> **2026-06-14 (PR #18 review).** Verified Sonar findings in **already-merged** code (1.L/1.L2/1.T/0.x),
> outside the 1.O diff — kept out of the 1.O feature PR (a behaviour-preserving refactor of merged,
> tested code is its own change, not feature scope). Pick these up in a dedicated `chore: sonar cleanup`
> pass. The 1.O-diff findings (the `tryParseJson` fence regex → string ops, and the `#nodeEmit`
> duplicate cases → fallthrough) were fixed in PR #18; they are **not** listed here.

- [~] **2026-07-29 Sonar sweep — ~30 findings in already-merged code, outside the Wave 0 diff.** Recorded
      per this section's standing policy: a behaviour-preserving refactor of merged, tested code is its own
      change, not feature scope. Highest-value first: `chat-ink.tsx:1151` cognitive complexity **91 → 15**
      (the same god-file 2.5.5.I declines to decompose — hand it to 2.6.M's render-v2), `bounding.ts:165/:180`
      two regexes at complexity 38 and 57, `references.ts:154` a regex with **super-linear backtracking**
      (the only finding here with a runtime-safety edge — it parses `{{ }}` filter arguments, so treat it as
      2.5.5.A scope, not cosmetic), `agent-session.ts:545` complexity 17, `create-prompter.ts:70` a nested
      ternary, three `RunApp.tsx` array-index keys, two `'never' is overridden` union types, two
      `.some()` → `.includes()`, `openai.ts:481` nested template literals, `node.ts:60` `String.raw`, plus
      ~10 test-only nits (`toHaveLength`, parameterised tests, `test.skip()`).
- [~] **2026-09-02 Sonar sweep during the PR #87 review — three findings in code the wave did not touch.**
      Same standing policy: a behaviour-preserving refactor of merged, tested code is its own change. The
      findings inside the `W4` diff were fixed in it (`scanSchema` and `isMetadataOrLinkLocal` split along the
      JSON type union and the address family; `buildServerToolDefs`'s gate sequence extracted verbatim into
      `admitTool`); these three are outside it:
      - `apps/cli/src/commands/run.ts:153` — `runCommand` cognitive complexity **26 → 15**. A ~300-line
        orchestration (parse → engine → drive → outcome → exit code) with the CLI's densest test coverage
        around it. The natural seam is per-phase extraction; it wants its own change, not a review fold.
      - `packages/shared/src/content.ts:1430` — `extractEgressAuthority` **24 → 15**. A security-critical URL
        parser where each branch is a documented refusal case. Its sibling `isMetadataOrLinkLocal` has already
        shipped one bug from branch interaction (`::1` read as metadata), so a refactor here needs the same
        before/after verdict sweep that one got, deliberately and not incidentally.
      - `packages/db/src/safe-egress.ts:198` — "prefer an optional chain" on
        `local !== undefined && target.host === local.host && target.port === local.port`. **Declined, not
        deferred:** `local?.host === target.host && local?.port === target.port` is equivalent but reads as
        two independent comparisons, losing the "there IS an authored opt-in AND it matches" structure that is
        the whole precondition of the local-endpoint policy. Worth marking won't-fix in SonarQube rather than
        re-surfacing each sweep.

      **Not actioned, with reasons:** the `--ignore-scripts` findings on all four workflows are declined —
      `pnpm.onlyBuiltDependencies` (root `package.json`) already allowlists the only two packages permitted
      to run install scripts, and adding the flag would break both while weakening nothing else; the
      `ci.yml` reserved-lane TODO was deleted in Wave 0 rather than deferred (it was superseded by
      `models-catalog.yml`'s live nightly lane).
      *(chore · a dedicated `chore: sonar cleanup` pass)*

- [~] **Duplicated SQL literal in the initial migration (0.x)** — Sonar flags a 4× literal in the
  generated drizzle migration. Migrations are **append-only / generated** (never hand-edited), so this is
  informational — only act if the literal recurs in the *schema source* a future migration regenerates.
  *(critical-by-Sonar / likely won't-fix · packages/db/drizzle/0000_organic_the_santerians.sql:118)*

## Phase-2.6 out-of-scope carry-forward

> Items explicitly marked out-of-scope in
> [phase-2.6-conversational-authoring.md](phases/phase-2.6-conversational-authoring.md) that had no
> prior tracking entry in this file. Recorded 2026-07-08 so they don't get lost. Each maps to a
> concrete later phase or decision gate.

- [~] **Dynamic runtime `invoke_workflow` from a workflow agent node.** Deferred past Phase 2.6 by decision
      **D57** (2026-07-26): a running workflow's agent node selecting a sub-workflow at runtime by model
      judgment is the unauthored composition 2.6.P's *authored surface == executable surface* invariant
      exists to prevent, and it has no cost-governance boundary. 2.6.P ships the **authored** `subworkflow`
      node only. **Owner:** a dedicated ADR + security review covering target selection, the nested-run
      event namespace, and cost/resource governance — before any implementation.
      *(medium · `packages/core` engine + an `invoke_workflow` tool)*

- [~] **Rewind a message and the changes it made.** [ADR-0155](../decisions/0155-file-changes-are-snapshotted-and-can-be-undone.md) provides
  snapshots and `/undo` for chat file tools. A conversation rewind combined
  with file rollback still needs a design, including how to describe command
  effects that cannot be undone. *(medium, Phase 3 or a dedicated ADR)*
- [~] **Workflow-run `egress`/`os` arms in `build-engine.ts`.** The chat surface has `egress` and
  `os` wired behind the per-tool approval floor (2.5.E). The workflow-run path (`build-engine.ts`)
  deliberately wires only `fs`+`process` — the `egress`/`os` arms are not threaded into the workflow
  `ToolHost` factory. Revisiting this boundary requires its own ADR (the tool-environment factory
  design in [ADR-0055](../decisions/0055-cli-host-capability-seam-tool-environment-factory.md) /
  [ADR-0057](../decisions/0057-cli-chat-modes-and-per-tool-approval.md) was scoped to chat-first).
  **Owner:** a dedicated ADR before any implementation; likely Phase 3+ when workflows gain the
  full tool surface. *(medium · apps/cli/src/engine/build-engine.ts + assemble.ts)*
- [~] **Multi-pane dashboard.** A split-pane or multi-tab dashboard layout for the Home (e.g.
  chat on the left, run monitor on the right) is explicitly **desktop canvas territory**
  ([ADR-0007](../decisions/0007-desktop-is-not-an-ide.md) — the CLI is not an IDE shell). The
  desktop app ([Phase 3](../roadmap/phases/phase-3-desktop.md)) owns the visual multi-pane
  experience; the CLI stays single-viewport. *(medium · apps/desktop)*
- [~] **`plugin` ToolSource loader.** The `ToolSource` type already defines `'builtin' | 'mcp' |
  'plugin'` (`packages/core/src/tools/types.ts`), but the `plugin` variant has no loader, no
  resolver, and no runtime wiring. Plugins loaded from npm packages or user-supplied JS/TS files
  need a sandboxed execution environment and an installation/security model distinct from both
  built-in tools and MCP. Deferred until there is concrete demand beyond the existing built-in +
  MCP tool surface (both of which are sufficient for Phase-2.6 toolbelt parity). *(medium ·
  packages/core/src/tools; [Phase 4 — VS Code](../roadmap/phases/phase-4-vscode.md) / post-Phase-3)*

### 2.6.F (full-screen renderer) — deferred by ADR-0067 / ADR-0068 (recorded 2026-07-09)

[Closed findings](deferred-tasks-history.md#26f-full-screen-renderer--deferred-by-adr-0067--adr-0068-recorded-2026-07-09--december-sweep)

- [~] **`vitest` 5 + `eslint` 10 toolchain migrations.** The [ADR-0067](../decisions/0067-node-supported-floor-22-reaffirm-better-sqlite3.md)
  floor bump to Node `>=22` makes `vitest` 5 (needs `>=22.12`) *eligible*; `eslint` 10 (needs `>=20.19`)
  was already reachable. Both are **explicitly out of Step-scope** — each is its own independent migration
  PR with its own breakage risk, never riding the governed floor bump ([node-runtime-upgrade.md §5/§8](phases/node-runtime-upgrade.md)).
  Not Phase-2.6 work; pick up when the toolchain is bumped on its own track. *(med · pnpm-workspace catalog + configs)*
- [~] **Mouse click / drag / text-selection / copy-on-select / hover / URL-open.** [ADR-0068](../decisions/0068-full-screen-tui-renderer-ink7-harness.md)
  ships **wheel-only** mouse (DECSET 1000+1006, codes 64/65) in 2.6.F. Full mouse — click-to-position,
  click-to-expand, drag text-selection + copy-on-select (pbcopy/wl-copy/OSC-52), hover, Cmd/Ctrl-click
  URL/file-open — and per-terminal scroll-speed normalization pull in motion tracking (1002/1003), hit-test
  geometry, a clipboard bridge, and per-terminal quirks. **Deferred to [Phase 3 — desktop](phases/phase-3-desktop.md)
  / a later CLI polish PR.** *(med · apps/cli/src/render/tui + a clipboard bridge)*
- [~] **Flip the mouse-wheel default OFF → ON-with-opt-out.** [ADR-0068](../decisions/0068-full-screen-tui-renderer-ink7-harness.md)
  ships wheel-scroll **opt-in** (`[preferences].mouse` default off) for the first release — keyboard
  PgUp/PgDn covers the core need and mouse capture disables native copy-on-select. After real-terminal
  validation (SSH/tmux/VS Code/iTerm2/Warp) with the 2.6.F harness, flip the default to **on-with-`--no-mouse`**
  (the field norm). A tracked 2.6.F follow-up, not a defect. *(low · apps/cli config default + validation matrix)*
- [~] **Step 4b: bound / scroll the LIVE REGION when it alone exceeds the terminal height.** The alt-screen chat
  bounds the whole tree to the terminal `rows` with the transcript viewport flex-growing above a FIXED live region
  (prompt / approval / warnings / footer). When the live region ALONE is taller than the terminal (a huge pasted
  multi-line prompt, or a big approval block + warnings on a short terminal), the viewport measures height ≤ 0 and
  renders nothing (acceptable), but the fixed live region then overflows the `height={rows}` container — and the
  observed failure mode is WORSE than a clean top-clip (Step-4b-1 Sonnet review, empirical): at `rows` 1–2 two
  distinct fixed status lines visually MERGE onto one terminal row (character-level overlap), and at `rows` 3 a whole
  fixed line (the compose prompt) silently vanishes — the alt buffer has no scrollback to reach the lost content.
  Long-term give the live region its own bounded/scrollable box or guarantee the viewport a minimum height.
  *(low · apps/cli/src/render/tui/chat-ink.tsx ChatView layout)*
- [~] **Step 4b-3: on an EXTERNAL SIGTERM/SIGHUP/SIGQUIT, unmount the live ink instance BEFORE the alt-exit (avoid the
  final-frame dump on the primary buffer).** With the ink render option `alternateScreen:false` (Step 4b-3), the hoist's
  signal handler `alt.restore()`s (DECRST-1049 → primary) then `process.exit(128+signo)`; `process.exit` is intercepted
  by ink's signal-exit, which fires ink's `unmount` → ink renders its FINAL frame onto stdout — now the PRIMARY buffer —
  leaving a screenful of transcript above the recovered shell prompt (Step-4b-3 Opus review). COSMETIC (the terminal IS
  recovered: buffer + cursor + raw mode + bracketed paste all restored; external-signal-only, not a keyboard path). The
  clean fix is to thread the current session's `instance.unmount` up to the hoist (driveHome parity) and call it BEFORE
  `alt.restore()`, so ink's final frame lands on the alt buffer that is then discarded — a small cross-seam wiring
  (ChatDriveContext `onInstance` → a loop ref → the signal handler). *(low · apps/cli/src/{commands/chat.ts,render/tui/chat-ink.tsx})*
- [~] **`relavium run` TUI → full-screen + retained scrollable run-history.** [ADR-0068](../decisions/0068-full-screen-tui-renderer-ink7-harness.md)
  scopes the 2.6.F full-screen renderer to the **Home + `chat`**; the `relavium run` `RunApp` stays inline
  (no `useInput` → kernel `Ctrl-C → SIGINT` cooperative cancel preserved). Making it full-screen + giving it
  a retained, scrollable per-node token history requires the **COOKED→RAW cancel rework** (an in-process
  SIGINT handler, as `ChatApp` has) — the single riskiest cancel change, deliberately kept out of 2.6.F.
  **Owner:** a focused follow-up (candidate 2.6.G run-detail browser, or its own PR) with a real-TTY cancel
  test. *(med · apps/cli/src/render/tui/{ink-renderer.ts,RunApp.tsx,run-view-model.ts})*
- [~] **Bracketed-paste teardown symmetry — drop the redundant Home `DISABLE_BRACKETED_PASTE` write (Step-2 Sonnet
  review).** ink 7's `App` has an unconditional unmount-cleanup that writes `ESC[?2004l` on EVERY unmount (verified
  against ink 7.1.0 source), so the Home's manual defensive `writeControl(DISABLE_BRACKETED_PASTE)` on the
  signal/exit teardown (`drive-home.tsx`) is redundant, and the standalone `ChatApp` correctly relies on ink's
  cleanup with no manual write (an asymmetry, not a bug). When **2.6.F Step 4** re-introduces `writeControl` for the
  alt-screen (DECSET 1049) control writes, resolve this cleanly: drop the redundant Home paste-DISABLE (and its
  `home-input` `DISABLE_BRACKETED_PASTE` export + the drive-home test assertion) so both surfaces rely on ink's
  unmount cleanup uniformly. Low; deferred to ride Step 4's `writeControl` rework rather than churn it twice.
  *(low · apps/cli/src/home/drive-home.tsx + render/tui/home-input.ts; Step 2.6.F-4)*

- [~] **The Anthropic adapter's non-streaming `generate()` cannot carry a large `max_tokens`.** The SDK refuses a
  non-streaming request whose cap implies a >10-minute generation (empirically: `claude-opus-4-5` is accepted at
  ~21 000 and refused at ~24 000), and **every** Anthropic row in the catalog has a `maxOutputTokens` of 32 000 or
  more. So the ADR-0071 §7 clamp — which holds the cap AT the ceiling — cannot bring a large authored cap back
  under that threshold: `generate()` still fails, just with the SDK's message instead of a provider 400. Reachable
  only through the public seam (`LlmProvider.generate`, the conformance harness, `validateProviderKey`), because
  the engine's own agent turn takes `stream()`; the seam's other callers all pass a tiny cap. Resolve by either
  capping the non-streaming Anthropic request under the SDK threshold, or failing with a typed, actionable
  `bad_request` naming `stream()` rather than surfacing an SDK string.
  *(medium · packages/llm/src/adapters/anthropic.ts; found by the 2.6.Q Step-5 Opus review)*

- [~] **Auto-open a PR for additive catalog drift.** ADR-0071 §9 wants new models to "merge automatically" while a
  moved shipped-model price stays a red human-reviewed check. The red check ships (`.github/workflows/models-catalog.yml`
  `weekly-catalog-check` runs `pnpm sync:models`, red ONLY on a moved/vanished shipped-model price; additive drift is green). The *automatic*
  half — a bot PR that runs `pnpm sync:models` and commits the additive diff — is deferred because it needs a
  third-party `create-pull-request` action pinned to a verified commit SHA (the repo pins every action by SHA;
  inventing one unseen is the supply-chain risk rule 3 forbids). Add it as a second job once the SHA is verified.
  Until then a maintainer runs `pnpm sync:models` locally when the weekly check goes red — which also forces the
  `--accept-price-changes` human decision on a moved price, exactly as §9 intends.
  *(low · .github/workflows/models-catalog.yml; ADR-0071 §9)*

- [~] **Per-model capability gating: `tool_call`/`attachment` + a withheld-parameter notice.** The 2.6.Q capability
  gating (ADR-0071 §12) carries all four per-model `requestCapabilities` in the catalog and WITHHOLDS the two safe
  silent param-drops — `temperature` and `structured_output` — at the adapters. `tool_call` and `attachment` change
  request MEANING (dropping tools leaves the agent unable to act; dropping an image input changes what the model
  sees), so silently withholding them is wrong: they need a LOUDER signal — a config/authoring-time validation, or a
  gate-level notice like the effort gate (ADR-0066 §6). The catalog data is already parsed and carried, so this is
  the wiring only. Likewise, a user-facing notice for the two silent withholds (so a dropped `temperature` is *said
  out loud*, §6's standard) is a follow-up — the correctness fix (no 400) shipped first.
  *(low · packages/llm/src/adapters/* + a gate-level check; ADR-0071 §12; found by the 2.6.Q capability review)*

- [~] **Surface a user↔catalog price DIVERGENCE on the ongoing surfaces, not only at set-time.** ADR-0071 §5 promises a
  user price that diverges from the catalog is surfaced in the `/models` picker and `/cost`, not just echoed by
  `models pricing` when it is set. Today only the set-time echo is wired: the picker and `/cost` show the effective
  (user) price without flagging that it OVERRIDES a different catalog price. Add a divergence marker to both so a
  stale/wrong override is visible on the surfaces a user actually reads, per §5's intent.
  *(low · apps/cli/src/render/tui/model-picker-view.tsx + the /cost breakdown; ADR-0071 §5; found by the 2.6.Q review)*

## Full-project review (2026-07-19) — deliberately unscheduled findings

[Closed findings](deferred-tasks-history.md#full-project-review-2026-07-19--deliberately-unscheduled-findings--december-sweep)

> **2026-07-19 — full-project review.** A 377-finding multi-agent code review at HEAD `f88b0e8` was
> adversarially verified down to 373 confirmed findings — one agent per finding tried to refute it against
> the code, a second audited its materiality — with the toolchain green throughout (lint, typecheck, all 226
> test files passing): every finding below is a defect a green build cannot catch. The bulk (176 of the 205 triaged work items)
> now live in [phases/phase-2.5.5-hardening-and-remediation.md](phases/phase-2.5.5-hardening-and-remediation.md).
> Sixteen of the review's findings turned out to duplicate items already recorded in this file — each already
> carries an accurate `Scheduled →` marker (2.6.B/2.6.H/2.6.I/2.6.K/2.6.M/2.6.Q) or an accurate "no owner yet"
> note, and the review's own triage confirmed none needed a new entry or a marker change. The items below are
> the ones the triage deliberately left **unscheduled**: small enough to pick up opportunistically, or
> genuinely unowned by any phase or workstream.

- [~] **Implement outbound MCP only if a workstream takes ownership.**
  The proposed `createMcpAdapter` would expose an agent or workflow as
  a server and deliver the `mcp_call` trigger. ADR-0034 and ADR-0052
  leave it for later. Inbound tools do not supply a server. The
  [documentation correction](deferred-tasks-history.md#reference-corrections)
  closed before MVP-12. *(medium, full-project review #141)*

## Wave 3 approved later-wave ownership — 2026-10-16

- [~] **Scheduled → Wave 4b: production recipient key constraints.** Approved with the Wave 3
  Steps 9–19 rulings (2026-10-19, [Step 9 mechanics ruling](phases/phase-2.5.5-hardening-and-remediation.md#wave-3-steps-919-preflight-review-and-maintainer-rulings--2026-10-19)):
  the confirmed production recipient for encrypted release custody must be an OpenPGP v4 key
  with a cv25519 or RSA≥3072 encryption-capable subkey. Wave 3 Step 9 implements custody with
  synthetic keys only; an actual release fails closed until this recipient, its offline
  recovery check and backup ownership exist. *Added 2026-10-25 (Step 9b preflight decisions):* the key
  must not advertise the AEAD feature, because custody requires SEIPDv1 with MDC and AES-256 so that
  `gpg -d | tar -x` with GnuPG ≥ 2.2.8 stays true; and the committed recipient file is the export of the
  primary with only the pinned encryption subkey (`gpg --armor --export '<subkey fingerprint>!'`),
  because a second usable encryption subkey refuses. *Added after Step 9b.1's review round 1:* its
  cipher preferences must include AES256, since custody passes an AES-256 preference and refuses any
  other cipher. *Added with Step 9b.2:* the recipient is committed at
  `tools/cli-package/release-recipient/` as `recipient.asc` and `pins.json`, whose history is append-only
  (exactly one `current`, a rotated recipient `retired`, never removed); a fixture fingerprint refuses. Wave 4b
  then updates `release-recipient.test.mjs`'s absence test and `release-scope.test.mjs`'s interim control that no
  recipient directory is committed. Any expiry margin is passed as the `now` the custody check uses. The
  loader sees one revision of `pins.json` and cannot detect a removed or rewritten entry, so Wave 4b adds a
  control that every committed revision keeps the previous one's entries, with only `current` becoming
  `retired` (rigor pass, CLAIM-9B2-3). With the files committed, Wave 4b also replaces the absence test with a
  load through `loadProductionRecipient()` itself, so the production path's own denylist and root wiring are
  exercised: in Wave 3 the absent directory refuses before either is read (round 1, TEST-9B2-R1-4).

### MVP-3b, MVP-3c, MVP-3d and the PR #99 reviews (2026-11-16 to 2026-11-18)

[Closed findings](deferred-tasks-history.md#mvp-3b-mvp-3c-mvp-3d-and-the-pr-99-reviews-2026-11-16-to-2026-11-18--december-sweep)

> Subheading added in the 2026-11-18 stale-entry sweep: these entries were filed under the 2026-10-16 Wave 3 ownership heading above
> because that was the last section of the file when they were written. Their text is unchanged.

- [~] **ADR-0119 — an Esc at an approval card is recorded `cancelled` although the tool never ran.** The registry throws
  `ToolCancelledError` from several points before `def.dispatch`, and the engine cannot tell them from a call that executed, so
  the next request says "one marked cancelled has an unknown outcome" and the model may spend a call re-verifying a file that
  was never touched. Conforms to ADR-0128's `cancelled` ("execution state unknown"); a registry mark for "never reached
  dispatch" would let the engine record `denied`/`error` instead but needs a vocabulary decision. *(low · packages/core/src/tools/registry.ts, agent-turn.ts)*
- [~] **ADR-0119 — hardening: latch an interruption event that arrives with no pending user message.** The persister fails
  closed on a contradictory event but writes nothing, without a latch, when `interruption` is set and `beginUserTurn` was never
  called (completed turns behave the same today; every production caller calls it). *(low · apps/cli/src/chat/persister.ts)*
- [~] **A way to remove an interrupted turn (the removal path ADR-0119 names).** An Esc after the provider returned its first chunk now keeps the
  user's message — and anything they pasted or `@`-mentioned — in `history.db`, in every later request of the session and
  in the `/export` file's `metadata.relaviumExport.messages` (and possibly the session title and export file name);
  ADR-0119 points at `/rewind` (2.6.E), which does not exist, and the CLI has no session delete. Until a removal path ships,
  the residual recorded in the security-review sitting stands. Needs: `/rewind` or "discard the last interrupted turn", and
  a decision whether Esc should keep the turn when the user's message carried `@`/`!` content. *(medium · privacy ·
  docs/standards/security-review.md, apps/cli/src/chat/persister.ts)*
- [~] **`ask_user` — follow-ups of a structured mid-turn question (MVP-3d; ADR-0132 Accepted, merged in PR #99 on 2026-11-18).** Built with
  multi-select, free text, a docked card in the chat and the Home, and no timeout. Its D64 round, separate security sittings, the full gate and the maintainer's merge of PR #99 (2026-11-18) have all happened; a real-provider
  sample of `ask_user` is not recorded in these notes. Still open, recorded in the ADR: a validation warning for a workflow node that grants `ask_user` (it is inert,
  like `invoke_agent`); `Esc` at a card when a driver wires no `onAbort`; letting `Ctrl+T` pass through an open card.
  *(The stored question/answer form this item once listed is done: [ADR-0133](../decisions/0133-an-ask-user-question-and-its-answer-are-kept-with-the-session.md), no migration — its D64 round, separate security sitting and a focused corrective sitting have run (2026-11-16); the named residual is model-authored question text in a user-role block.)* *(medium · product · docs/decisions/0132-…)*
- [~] **Resume audit lows (2026-11-16, from the `chat resume` report).** None blocks a resume; each is a wording or small-state gap. (1) On a resumed
  session every plain chat turn is "ambiguous" (ADR-0128's choice), so the model gets the 109-byte "some earlier tool activity may not be listed" sentence
  even when no tool ever ran — an ADR-0128 amendment to tell a turn that predates receipts from one that has none. (2) After `/compact` or `/trim` the
  resumed turn count shrinks, so the hard `max_turns` limit that fires on turn 4 live does not on resume, and the banner says "1 earlier turn".
  (3) A `/effort` override is lost on a plain resume (document it, or persist it on the row). (4) *(done 2026-11-16: a `/models` reseat now writes the
  switched model to the adopted row when the persister starts, and — D64 round — the OLD persister no longer writes its model and `ended` back over it when the Home's build-first reseat tears the old session down.)* (5) A second process opening the same session fails on the `UNIQUE` row rather than saying it
  is open elsewhere. (6) An agent whose MCP server is gone makes the session unresumable. (7) `@` attachments are re-sent every turn (a context-size risk).
  *(low · resume · apps/cli/src/chat, packages/core/src/engine/session-resume.ts)*
- [~] **ADR-0132/0133 — lows from the D64 cumulative round (2026-11-16).** The round's mediums are fixed; these lows are recorded, none blocks.
  *Card UI:* the model's `header` and the Review tab's rows are drawn at column 0, outside the host gutter, so a header such as `● ● · [Review]`
  can imitate the tab strip (the accepted "approval-sounding header" residual, not the option rows); the own-answer field draws its block cursor at
  the end while `←`/`→` move the real one; the Review tab ellipsises long answers although the contract says "exactly as it will be sent"; the settle
  clock is wall-clock `Date.now()` (use `performance.now()`); typing or opening the field refuses the 500th character (`>=`); the `n/500` counter
  threshold and the Esc/Ctrl-C key-to-abort chain have no mounted-host test; the abort listener's removal on settle is unpinned. *Core/shared:* the stored
  part's `outcome === 'ok'` half of the pairing could be a part-level refine (three consumers re-check it, so it is inert); `new Intl.Segmenter` is
  built at module load in `ask-user.ts` (a runtime without it would fail the whole `@relavium/core` import; construct it lazily); the model-facing
  description does not mention that older answers can be evicted from view; a `not_asked` second call reads `ask_user — ok (no question text kept)`
  (wording); `askUserRecord` clips own text by code unit before the schema (an astral split would drop the record). *Resume/persister:* the bare
  `catch` around the adopt write swallows every error with no latch, and the adopt write (like every flush) resets `exported_workflow_path` and an
  `exported` status; the restore notice still says "targets, previews, results and diff statistics are unavailable" next to answers it now shows, and
  "N more saved questions" counts calls, not questions. *Tests:* ±1 boundaries at the 2,560-byte turn budget and the 1,232 line limit, duplicate
  result rows, the omitted-line entry in the restore budget, the empty-`other` refine, and an interrupted turn that kept an answered question have
  no committed test. *Docs:* the stored `ask` shape's field table is split between `built-in-tools.md`, `database-schema.md` and ADR-0133 §1 (keep one
  home); ADR-0133's commit (`ebe8b361`) has no scope or trailer and bundles the reseat-durability fix its message does not mention.
  *(low · apps/cli/src/render/tui, packages/core/src/tools/ask-user.ts, apps/cli/src/chat)*
- [~] **ADR-0133 — lows from the separate security sitting (2026-11-16).** The sitting's one medium (a skipped call stored question text the
  person never saw) is fixed — amendment 7; these three lows are recorded, none blocks. (1) *Look-alike host glyphs (amendment 9):* the entry's
  `› ` / `  └ ` rows are protected by refusing the exact glyphs; a look-alike the rules do not refuse (U+23BF `⎿`, U+23A3, U+221F, U+231E, U+276F,
  U+FF1E, `»`) can open a continuation row of a long wrapped question and read as a host row, live and restored, when the break lands on the
  right column. Display only. Give the entry's continuation rows a hanging indent or gutter as the card has, or widen the refused set (one home:
  `HOST_GLYPH` in `packages/core/src/tools/ask-user.ts`). (2) *A quoted string can read as more of the note (amendment 8):* a model question
  containing `→ chose “…”; own text “…` plus a look-alike quote reads as an answer clause inside its own JSON string; the compaction prompt
  (`authored-system-prompt.ts`) calls a recorded answer "the user's decision", so a summary may restate it as one. Escape `→` and the quote
  look-alikes (U+201C–U+201F, U+FF02, U+2033, U+3003, U+05F4) in the note's strings, or refuse them in model text, and reword the prompt so only
  the recorded answer counts. Escaping a 3-byte character to 6 bytes is the same 2× as an escaped quote, but re-run the per-note cap sweep when it is built. (3) *The masker's
  `&` boundary (amendment 10; existing behaviour):* `password=Tr0ub4dor&3xyz` is stored as `[redacted]&3xyz`. Treat under the masker acceptance
  bar, with the other masker items. *Not examined by the sitting:* real terminal and font rendering of the look-alikes, how a live model reacts
  to planted text, the standalone `chat` reseat ordering and two-process leases, the inline renderer's scrollback, and the desktop and VS Code
  surfaces (none exists). The corrective sitting on the fix (also no blocker/high/medium) adds: (4) the headers of tabs a person never reached
  stay in the model's view after a skip (ADR-0133 amendment 7(a)); keep the first header plus a count, or only the visited headers (the
  answer type would have to report them). (5) The ask notice sentence says the note shows "what the assistant asked and how the person
  answered", which reads slightly off for a header-only skip note; rewording it changes the ADR-0128 notice bytes and the pinned reserve
  (795), so do it with the next notice change. (6) An unpaired surrogate in the person's own text now fails the turn as a host fault instead of
  silently dropping the record; the CLI cannot produce one (input is decoded from UTF-8), so it matters only to a future host.
  *(low · apps/cli/src/render/tui, packages/core/src/engine/turn-receipts.ts, packages/core/src/tools/ask-user.ts)*
- [~] **MVP-4 step 4 round 2: lows left open on the command card.** (1) Strong right-to-left letters in an argument can be reordered
  within the one-line title by a terminal that applies bidi (VTE, Konsole), so `mv <heb1> <heb2>` may read swapped on the title while
  each row below shows its argument whole; *Once* needs only the title. Cure: when an argument holds a strong RTL letter, require every
  row on screen for *Once* too (a new rule, so a decision). (2) `/permissions` lists a session approval without the time it was given.
  (3) A card with `Standing: remembered for this project` in `ask` does not say why it still asks, or point to `/permissions`.
  (4) The chat names a remembered file `remembered-commands file` and the CLI `remembered-command file`; the list headers differ
  between the chat and `relavium permissions list`. *(low · apps/cli/src/render/tui/tool-review-card.ts, apps/cli/src/permissions)*
- [~] **ADR-0129 follow-ups.** A terminal bell or notification when a card waits while the terminal is
  unfocused; a side-by-side diff on wide terminals; per-file review of a multi-file change; the
  narrow-the-scope key and editable "always" pattern for command cards (MVP-4). *(low · product)*

- [~] **`surface-db-acquisition.test.ts` hung five cases once in CI under coverage (2026-11-16) — cause not found.** On PR #99 head `a15c8f8e`
  the push-event run's `engine coverage floor (llm, mcp)` job failed: of the file's 15 cases, `chat` (close failure) and both `chat-resume` and
  both `home` cases each ran 15.0 s (the 5 s case timeout plus the 10 s `afterEach` hook that awaits the raw case), and `agent` (no close
  failure) failed its 1 s `vi.waitFor` (`ACTUAL_SURFACE_REACHED_SQLITE_SETUP`); the other nine passed. The pull-event run of the **same SHA**
  passed the same job (the whole file in 4.5 s, every case under the reporter's 300 ms line), and so did every earlier run (file total 4.5–5.5 s
  at `56c63ab0`, `b2dff860`, `f29d44ae`). Measured locally on a quiet 18-core machine and under 18 and 54 CPU spinners, with and without
  `--coverage`: 27 of 27 runs passed, slowest case 180 ms quiet, 643 ms at 3× load, the file 5.4 s at 3× load — so neither the MVP-3d
  import growth (case cost is unchanged in CI) nor CPU contention reproduces it. The failing log has no stderr, crash or resource message. By reading
  the code (not confirmed in CI), the design can amplify one missed window into a cascade: when a surface has not reached SQLite setup,
  `disposeCommand` awaits a `result` that may never settle, so the next cases would wait out `afterEach` too. **Open:** if it recurs, capture the state at the first stuck case (open handles, pending
  imports, the fixture's `faultEnabled` and close attempts) before touching any timeout; bounding that await would stop the cascade but would
  not explain the stall. *(low · apps/cli/src/commands/surface-db-acquisition.test.ts, db-fault-acquisition.test-support.ts; one occurrence in about twelve CI runs of the file)*
- [~] **SonarCloud: 44 open issues on PR #99, none gating (2026-11-16, head `a15c8f8e`).** The quality gate is **OK** (new reliability, security and
  maintainability ratings all 1; duplicated lines 0.9 % against 3 %; hotspots 100 % reviewed, none to review), so nothing here blocks the
  merge. The 44 are issues Sonar reports as open (`OPEN`/`CONFIRMED`, since the PR's leak period) and are separate from the 207 initial reports
  and 45 follow-ups the PR's Sonar record already dispositions: S3776 cognitive complexity ×10 (CRITICAL), S3358 nested ternary ×8, S6479 index
  keys ×6, S5906 `toHaveLength` ×5, S4624 nested template ×3, S7780 `String.raw` ×3, S7718 catch-parameter name ×3, S6353 `\d` ×2, S7758
  `fromCodePoint` ×2, S6606 `??` ×1, S6035 character class ×1. Four came from the last push (created 18:28 UTC): S5906 at
  `apps/cli/src/chat/restored-transcript.test.ts:632` and `apps/cli/src/render/tui/question-card-record.test.ts:78,79`, and S4624 at
  `apps/cli/src/render/tui/question-card-record.ts:46`. The rest sit mainly in `tool-review-view.tsx` (8), `ask-user.ts` (5), `denial-text.ts` (4)
  and `question-card-model.ts` / `question-card.ts` (6). **Decision (maintainer, 2026-11-16): leave the accepted source untouched and take them in a separate
  Sonar-only increment** — the cognitive-complexity refactors reach `persister.ts`, `turn-receipts.ts`, `ask-user.ts` and `agent-session.ts`,
  paths the security sittings reviewed, so changing them re-opens the full gate and the review rounds. Each issue needs a source action or a
  verified remote disposition; setting a remote status needs a maintainer token. *(low · apps/cli, packages/core)*
- [~] **PR #99 independent review (2026-11-17): verified findings left open.** Six read-only verifiers re-derived each claim; about a third were refuted
  or are accepted ADR behaviour (for the record: the `#foldableEvidence` trim offset, retention rules #1/#2, #5, #7, #8, #10, #11, #14, #15, #16, U-5, U-8,
  U-9, #17). Verified and **not** fixed in that round, low unless noted. (1) DB-2: `media-write.ts` leaves a 0-byte `.save-to.<uuid>.tmp` when
  `handle.stat` throws or `nlink !== 1`; the cleanup's own identity test refuses an unproven path, so the reviewer's "assign `owned` earlier" does not
  change those branches — decide whether to remove an O_EXCL-created temp after a failed stat. (2) C-3: `gate` resume loads config from the resumer's
  cwd (`gate.ts` ~296-299, pre-existing): persist the fs tier on the run row or resolve config from `saveToRoot`. (3) C-6: an execute-time `stale_file`
  after `createParents()` is journaled `ambiguous` and blocks resume by design (`tool-registry.md` ~896-915); only the pre-mutation `stale_file` throws are
  provably effect-free, and a "refused before native work" marker for those would let them discard. (4) #19: `os.ts` ~255 clipboard/notify children
  inherit the whole environment on purpose (`os.ts` ~30-34); add a deny-filter for `RELAVIUM_*`, `*_API_KEY`, `*_TOKEN`, `*_SECRET` and keep `DISPLAY` and
  `DBUS_*`. (5) The overflow-after-tool residual, now an ADR-0119 amendment. (6) UX: U-2 type-ahead is dropped for 250 ms without a hint; U-3 the inline
  renderer can push the question card off screen (cap the live tool region); U-8 the legend lacks "1–n choose"; U-12 an empty new file shows no body row;
  U-13 a parked `↑` draft is invisible and not sent; U-14 Backspace on an empty denial reason cannot return to the card; U-18 the approval card shows no
  protected-path warning although the fs floor refuses. (7) Docs and evidence: the analysis archive redaction is incomplete (`_archive/synthesis-raw.json`
  names one product four times and four more competitors, `deep-analysis-raw.json:5`, `managed-inference-business-model-2026-06-03.md:71,75,78,211`);
  the release-admission regex accepts only a bare `Accepted` status line while 22 ADRs use `Accepted — date, by …` (`native-release-admission.mjs`; add a
  test for that form and for a multi-status file before ADR-0121 is accepted); the `pnpm-workspace.yaml` "cooled" comment for turbo 2.11.11 has no
  recorded justification (the version was at most about 2.8–4 days old at the bump; the publish date is not verifiable offline, and §9a asks for a stated
  reason under seven days); ADR-0128's dated notes (`0128` ~267, `agent-session-spec.md` ~361) still say its reviews are owed and need checking against
  the MVP-3c rounds; `native-assets.json` publishes Rust test names. (8) Delivery lows from the review's section 3.7 (a `Cargo.lock`↔notices heading
  check, 8 native legs on every docs-only PR, npm and PnP consumers, a `prepublishOnly` gate, `cargo audit`). *(low · various)*

<a id="native-adapter-follow-ups"></a>

- [~] **Native adapter increments 2 and 3 and remaining proof gaps.**
  Keep Linux and Windows parity (H2, N-4, N-5, N-6), Rust safety comments,
  reader bounds, retained multi-process probes, network homes, reservation
  expiry and Windows handle behaviour with the next native work. The
  [original analysis and measurements](deferred-tasks-history.md#evidence-for-partially-resolved-findings)
  include the completed allocation fix and CI evidence. The [PR #100 security
  review](deferred-tasks-history.md#native-adapter-review) closed separately.
  *(medium, native filesystem metadata)*
- [~] **Entries leaked by a crashed producer are never reclaimed, so repeated crashes can fill the 128 inventory slots and refuse every native write (found 2026-11-18 by a security sitting; pre-existing, not changed by Inc 1).**
  An independent run of 40 SIGKILLs of a three-writer process left 84 retained entries (28 `.prepare`, 50 `.reserved`, 6 `.record`) and three recovery passes removed none; a rerun with 15 kills left 39 and removed 1.
  Recovery retains every `.reserved` and `.prepare` and every `.record` whose stage it cannot prove; some retained `.record`s belong to dead producers whose stage directory is already gone (killed between the
  directory removal and the marker removal), so `cleanup_record` returns `Changed` (`open_parent(&record.stage)`) and recovery retains them. At 128 entries every native write is refused (`changed:not_needed`, reported as
  `effect_needs_attention`) and the contract forbids removing entries by hand. The design is conservative on purpose (never delete evidence that cannot be proven) but nothing bounds the leak. **Open design question
  (needs an ADR):** a supported removal of a dead producer's `.record` whose stage is proven absent (identity-checked, claim the marker, remove only the marker) and, separately, of a dead producer's `.reserved` or
  `.prepare` that is proven empty. Candidate for Inc 2 or its own increment. A refused pre-pin cleanup leaks the same way: after a stuck holder made it wait two seconds (a security sitting broke the source recheck
  and grabbed the claim right after `reserve` released it) stage failed `changed:uncertain` and left the `.reserved` plus an empty `.relavium-fs-stage-v1.<pid>.<nonce>/payload` directory in the project, and a recovery
  pass retained the `.reserved`. *(medium · apps/cli/native/fs-metadata)*
- [~] **PR #99 review corrections — what the 2026-11-17 implementation left undone (small).** (1) S-2 (review-document cost): the document is now built once
  per frozen preview and not at all in `plan`, but a build in `ask`, `accept-edits` and `auto` still runs when the preview event arrives, before any card
  needs it (about 300 ms per MiB of diff). Deferring it needs `ToolDisplay.document` (`tool-display.ts`) to become lazy; the retention loop reads
  `document.sourceBytes` and the call list's "preview unavailable" marker reads `document === undefined`. (2) C-2: `tools/fs-policy-controls/floor.cases.mjs`
  (~72-76) lists the credential classes its mutation cases cover; extend it with `.gnupg`, `.password-store`, `Library/Keychains`,
  `.local/share/keyrings`, `.config/op` and `gh/hosts.yml`, and expect the pinned fs control inventory counts to move. Windows GnuPG keeps its home in
  `%APPDATA%\gnupg` (no leading dot), which the floor still does not cover. (3) U-7 reserves more than strictly needed: the card strips the `target ` label only from the
  first row and the second row has spare columns, so a reviewer's probe puts the real headroom at about 15 columns (about 137 characters instead of 122 at
  80 columns); not worth a second budget. *(low · apps/cli/src/render/tui, apps/cli/src/engine/tool-host)*
- [~] **PR #99 D64 round (2026-11-17): lows left open.** Four independent reviewers (approval logic, card/TUI, fs/core/db, honesty and pins) found one high, three
  mediums and the lows below; the high and the mediums are fixed. (1) A double-tap of `n` after card A can deny card B before its frame is acknowledged — a
  `user` denial for a call never shown, after which ADR-0117 §3 refuses an identical repeat for the turn; ignore a second `n` for about 150 ms after the review
  state changes. (2) `accept-edits` as a start mode is enforced only by the shared schema; `auto` also needs `source === 'global'` in
  `StartingModeAuthority.resolve`, so a card-approved or model-written `[preferences].default_mode = "accept-edits"` in an operator-selected
  workspace-local `--config` (ADR-0112) would start the next `/clear`, reseat or restart without a card for edits: give `accept-edits` the same
  global-source check, and give a repository `accept-edits` an actionable `OperatorConfigError` instead of the generic enum message (`load.ts` ~72).
  (3) **Closed 2026-11-19 (MVP-4 step 4, round 2, commit `c5bd43be`; ruled by the maintainer):** a repository's `[chat].allowed_commands` and globs no longer widen what an operator's own `auto` runs without a card: in `auto` only a remembered grant or a session approval skips the card, a listed command asks ([ADR-0118](../decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md), amended 2026-11-21). (4) **Closed 2026-11-19 (MVP-4 step 2, commit `066c8b64`): `reduceApprovalKey` is deleted** with the legacy prompt. It had mapped `y`, `a`, `1` and `2` to an approve with no
  visibility gate and was unreachable — **since 2026-11-17 it answered nothing** (only Esc and the Ctrl+T reasoning toggle); the dead legacy prompt around it is its own entry below; `agent:approval_requested` is still published for plan refusals,
  headless refusals and auto-approved writes with no card (ADR-0130 amendment 4). (5) A masked substring in a target does not lock Allow (conforms to
  ADR-0120; consider requiring a reveal for any mask in the target field); typing in the denial-reason box can drop characters typed in the same tick (`reviewPage`
  is reset after every state change); "Review unavailable — the tool identity does not fit; enlarge terminal" is also shown when the identity is invalid
  because a mask matched, where enlarging does nothing; there is no wide, CJK or emoji target test of the card; a last changed line whose ending-token row is
  cut counts as not shown on the card; repeated Shift+Tab mid-turn adds one notice row per press. (6) A `.prepare` that vanishes mid-scan is skipped without a retry
  (documented in the native contract); `list_directory` and `find_files` names still show Unicode format characters (only glob headers escape them);
  `GH_CONFIG_DIR` outside `gh` and Windows `%APPDATA%\gnupg` are not covered; glob headers are not counted in `sizeBytes` and the escape can expand a name up to
  6×; `hasSegmentRun` leaves `..` segments alone on purpose. *(low · apps/cli)*
- [~] **PR #99 separate security sitting (2026-11-17): residuals after the fixes.** The sitting found one high, two mediums and one low; all four are fixed (the approval
  keys now need a 400 ms dwell and a 300 ms quiet gap; `[a]` only on a page that shows everything it grants; the card names the canonical path when parents are created;
  `list_directory` no longer resolves a link target). Left open, all low: (1) **Closed 2026-11-17:** a `y` that was the first key after 1.5 s with no other key, and a lone `a` followed by Enter, could not be told from a deliberate press; the maintainer
  moved every answer key to a Ctrl chord (`Ctrl+Y`, `Ctrl+G` then Enter, `Ctrl+N`, `Ctrl+R` — ADR-0129 note 12), so no letter typed at a card answers it. A bare `v` still opens the full view
  (inspection only, grants nothing). (2) `read_file`, `find_files`, `search_files` and `list_directory` with a planted link as the root still tell "escapes the allowed filesystem scope" from "does not exist"
  (and a search over a directory holding such a link counts an existing out-of-scope target as skipped, a missing one as unreadable), so the existence of a protected
  store is still observable (contents never are); (2b) the question card's `QUESTION_SETTLE_MS` guard still reads the wall clock (`Date.now()`) where the approval guard now uses a monotonic one. (3) Windows: the canonical-path comparison is exact, so a new intermediate
  directory name with a trailing dot or space is normalised by `mkdir` and is now refused as `stale_file`; the link tests are skipped on Windows. (4) The workflow-level
  `TURBO_TOKEN`/`TURBO_TEAM` environment applies to every job in `ci.yml` (it predates this change). (5) A shortened target on a call without a diff is not treated as a
  clipped body for `[a]`; the target already has its own mandatory-inspection lock. *(low · apps/cli, .github)*
- [~] **Full view and tool details: left out of ADR-0134 on purpose (2026-11-17).** (1) A readable leading-tab glyph: a tab is `<TAB>` per character, so every indent of a Go or Makefile source reads `<TAB><TAB>func …`; drawing a leading run differently would change a safety notation and needs its own decision. (2) Syntax highlighting (a new dependency: ADR), word-level highlight inside changed lines, and a side-by-side layout on wide terminals. (3) Mouse-wheel scrolling in the full view (the alternate screen reports the wheel; the full view ignores it). (4) `End` on a document whose last line is longer than a page lands at that line's start, not its tail (`PgDn` walks through it, every page reachable). (5) `Tab`/`Shift+Tab` is listed even when the only change is already on screen. (6) The call list drops its right-hand text (`+a −r`, the outcome word) when it cannot fit — never at the 80-column floor — and its tool column follows the visible window, so it can shift while scrolling. (7) The nav legend says `[p] Unicode codes` and the status rule `Unicode code points`: one concept, two words. (7b) Found by the second security sitting, outside this change: a space at a row's cut is drawn raw at the end of the row (a `run_command` target `rm -rf …ddddd /` reads `Run rm -rf …ddddd` with a lone `/` on the next row), so the separating space is invisible and `[p]` does not mark it either; it comes from the ADR-0120 projection and affects the card's title and body rows alike. (7c) A terminal that draws a cluster wider than `string-width` counts (a conjunct chain, a keycap plus mark) is invisible to the measured acknowledgement — the standing ADR-0069 assumption. (7d) Rows and cut targets can be SHORTER than the room allows for text whose clusters the width estimate over-counts (decomposed Hangul, skin-tone emoji, a keycap followed by a modifier): a row ends at about two thirds of the page, a cut target keeps fewer characters than fit. Wasted columns only — never wider than the page, no byte lost; an upward probe after the downward halving would fix it (found by the ADR-0134 tests, accepted). (8) Found by the ADR-0134 review, not in its diff: searching again with the same query (`/` then Enter) finds the same occurrence, because a search starts at the cursor's own offset inclusive (`findLineMatch`), so "No later visible match" is never reached by repeating it. (9) The call list shows `ToolDisplay.target` — sanitised and bounded, but not secret-masked, exactly as the transcript's `→ target` row already does (a `run_command` target is the whole command); the review document masks it. Nothing new is exposed, but one masking policy for both would be cleaner. *(low · apps/cli/src/render/tui)*
- [~] **Full view and tool details: seven SonarCloud cognitive-complexity findings left open (PR #99, 2026-11-17).** After PR #99's push, SonarCloud's gate was OK (all four new-code ratings 1, duplication 0.8%) and 98 non-gating `CODE_SMELL`s were open; 43 were new from the ADR-0134 commit and 36 of them were fixed in source (the `KeyRow` splitter is now a linear single pass, `keyLabelParts`, after Sonar's S8786 showed its regular expression backtracked quadratically — 5,000 `[` took 10 ms, 100,000 took 3.4 s — though a row is bounded by the terminal's width, so it was not exploitable; nested ternaries became helpers or statements, `.at()`/`toReversed()`, row keys that do not depend on position, `toHaveLength`). The maintainer chose to leave the seven S3776 findings open rather than refactor consent-path code without a new D64 round: `reduceFullReviewKey` (`tool-review-model.ts`, complexity 38 of 15), `projectReviewRow` (`tool-review-projection.ts`, 27) and `projectReviewPage` (17), the full view's chrome and status builders (`tool-review-screen.ts`, 21 and 21), and `tool-review-scroll.ts` (20 and 18). Splitting them is behaviour-preserving work that the 1,320 tests of the eight review files can check, but it touches the approval and inspection path, so it needs the tiered bar's new complete round and a separate security sitting. The other 40 open findings are the older non-gating set and are unchanged.
  **Analysis (2026-11-18, read-only; counts from SonarCloud's public API for `main` at `002dda58`, project `HodeTech_Relavium`; the open-finding total of 233 was confirmed live).**
  Sonar lists **11** open S3776 findings in the six review files, not seven, plus two in neighbouring files that MVP-4 rewrites anyway (`chat-store.ts` ~521 `handleReviewInput`
  at 45 and the `chat-ink.tsx` ~1385 `useInput` at 102); the repository has 233 open S3776 findings in all, so this entry's scope is the approval path only. The 11:
  `reduceFullReviewKey` (`tool-review-model.ts` ~658, 29 — the 38 above predates the nested-ternary fixes), `reduceToolReviewKey` (~357, 27), `toolReviewPage` (~516, 16),
  `projectReviewRow` (`tool-review-projection.ts` ~590, 27), `projectReviewPage` (~367, 18), `cardStartLine` (~338, 17), `fullWarnings` (`tool-review-screen.ts` ~98, 21),
  `keyLabelParts` (~429, 16), `contextStartLine` (`tool-review-scroll.ts` ~203, 20), `changeJump` (~255, 18) and `cardWarnings` (`tool-review-card.ts` ~167, 26). The "chrome and
  status builders (21 and 21)" and "`projectReviewPage` (17)" above do not map one-to-one onto this list. `reduceToolReviewKey`, `cardWarnings` and perhaps `toolReviewPage` are
  likely to be rewritten by MVP-4's chord and card work; `projectReviewRow` is defect-dense (ADR-0134 found a high and quadratic mediums there), so refactor it only behind a
  differential fuzz, or leave it. **Recommendation:** fold the refactors into MVP-4 as a droppable ride-along after the keymap and card work, behind test-only commits that need no
  round: golden characterization of `reduceFullReviewKey` driven through `reduceToolReviewKey` (key probes, a state grid, the `b`/`r`/`/`/`c` pins), a vendored pre-refactor
  baseline with seeded differential sweeps for the pure functions, and a store property test. One cumulative D64 round and one sitting then cover everything; a stand-alone
  increment costs two rounds and discards about four of the refactors. A mutation sweep over the five pure files is practical (about 11 s per run). There is no local sonarjs
  lint, so the counts are confirmable only by a fresh Sonar analysis. *(low · apps/cli/src/render/tui)*

### PR #99 merge CI observations (2026-11-18)

[Closed findings](deferred-tasks-history.md#pr-99-merge-ci-observations-2026-11-18--december-sweep)

- [~] **One secrets-control shard's verify step hit a 10-second test limit on `main`'s merge run (2026-11-18); rate measured at about 1 in 27 job runs.** In the `push` run `44232410834` of the merge
  commit `002dda58` (its tree is identical to `bb6f1671`'s), `Wave 2 secrets causal controls (shard 1 of 3)` failed about two minutes in, at step "Verify causal outcome and worker
  lifecycle guards": `tools/cli-package/smoke/native-process.test.mjs:189`, "two same-directory copied Nodes share verified runtime support and acknowledge the actual descendant",
  took 13,966 ms against its 10,000 ms limit. The same step passed in the two final-head runs of the identical tree (that shard took 27 and 33 minutes there). One occurrence, so
  it is neither called flaky nor dismissed. **Measured (2026-11-18):** the same test took 0.2 to 1.5 s in 26 other secrets-shard job runs (11 workflow runs from `43709041301` to
  `44222406356`; the filesystem shards were not read), and 13.97 s in the failing one, about ten times the largest of the others; the neighbouring tests of that run were normal (a 1,004 ms case that is a 1 s
  watchdog by design), so one test's copy-and-start phase stalled. The test copies the Node binary twice (`copyFixtureNode`, `copyFileSync`) inside a 10 s case bound, and its
  inner 4 s readiness poll and 5 s watchdog start only after the copy, so a slow disk on a fresh runner can exhaust the case bound before either inner bound can fire; which phase
  stalled was not recorded. One failure in 27 is about 3.7% per job run (a small sample), and the test runs in every secrets shard, so a commit whose pipeline runs twice has roughly a 10-20% chance of one red `ci`, which a re-run clears.
  The case sits under the approved `LOW-1` deferral above (fixed 5 s bounds inside 10 s cases; "a loaded runner produces red without a defect"); its trigger, a recorded failure that names the bound that fired, is now met for the 10 s case bound on Linux. The retune is the coupled set
  (case bound, readiness poll, watchdog), so raise the outer case bound together with a measurement of which phase stalled, not alone. **Re-run (2026-11-18):** attempt 2 of the failed job
  passed (started 15:45 UTC, 35 min 49 s), the `ci` aggregate followed (16:21 UTC) and the run's conclusion is `success`, so `main`'s three required checks are green again.
  Second occurrence is the trigger to retune; until then the entry stays open as a measured low. **Update (2026-11-19):** PR #100's CI review raised this test's case bound to 30 s (`6f20bd2e`, with a comment); the bound was raised alone, not
  together with the readiness poll and the watchdog, and the stalled phase is still not measured, so the retune above is only half made. No second timeout of this test has been recorded since. *(low · tools/cli-package/smoke)*
- [~] **The scheduled `model-catalog` run was red on 2026-11-18 at 16:02Z: the live DeepSeek effort test hit its five-second default (found 2026-11-19 while reviewing the repository's runs; unrelated to PR #100).** Run `44342569457` (a `schedule` run on `002dda58`),
  job `effort conformance (live)`: `packages/llm/src/conformance/effort.conformance.test.ts` > `deepseek-v4-pro accepts every tier the catalog claims (low, medium, high, max)` failed with "Test timed out in 5000ms" (the run's other 543 tests passed). The test makes one real
  provider request per distinct wire tier in a loop and has no timeout of its own, so it runs under the five-second default; it is a live network probe, so its duration is the provider's. The same workflow's scheduled runs passed on 2026-11-12 to 2026-11-17 except one on 2026-11-16 (15:29Z), which failed in a different job
  (`shipped-price-change guard`) that was not read here; that is two red runs of eight, with different causes, so no rate is claimed for this one. None of the file's four live cases (Anthropic, OpenAI, Gemini, DeepSeek) sets a timeout, so the other three have only not exceeded five seconds yet. Candidate fix: give the live cases a budget sized to their request count
  (the probe-tier count times a per-request bound) and keep the five-second default for the offline test. *(low · packages/llm/src/conformance, .github/workflows/models-catalog.yml)*

## MVP-4 step 2 follow-ups (2026-11-19)

- [~] **A held `Ctrl+Y` on a slow key repeat can pass every approval-card guard (found 2026-11-19, step 2 security review).** The guards of [ADR-0129](../decisions/0129-the-approval-card-is-docked-bounded-and-says-only-what-matters.md) notes 9 to 11 refuse a held key by the 300 ms quiet gap and the 2 s lockout, but a `Ctrl+Y` held from before any card exists, on a key-repeat interval of 300 ms or more (an accessibility setting), counts as a foreign key while no card is open and its repeats at the card are not foreign, so after the card has been up for a few seconds one repeat passes every layer. Simulated at repeat intervals from 300 to 1,800 ms for the approval card and the continue checkpoint alike (the checkpoint inherits the guard, so it is no weaker than the card); it needs a key held for seconds. A fix (a refused affirmative key starts its own held window) makes a person who is merely a little early wait longer, so it is a trade for the maintainer: decide the window, then change `approvalKeyRefusal` for both cards. Low. **Not scheduled; needs a ruling.**
- [~] **Repository-wide rot of `#proposed-…` doc anchors (found 2026-11-19, step 2 documentation review; pre-existing).** About fifty links in `docs/` (including appended-only ADRs and the phase register) point at headings that lost their "Proposed" prefix when their contracts were accepted (`#proposed-mvp-3-interaction-contract`, `#proposed-prepared-writes-and-live-previews--mvp-3`, `#proposed-standard-environment-key-consent--mvp-2`, …). Several targets also moved or were renamed, so the repair is per link, not a prefix strip. A link checker over `docs/` (headings slugged the GitHub way, `analysis/` and `reviews/` excluded) lists them; the ADR links need dated notes rather than edits. Low. **Owner: the next documentation sweep.**

## PR #101 review (2026-11-21) — findings answered, refuted and deferred

> Three independent reviews of [PR #101](https://github.com/HodeTech/Relavium/pull/101) (`development`→`main`, head `9c5985ac`, 210 files, opened 2026-11-21) produced three reports (A, B and C). Every claim was checked against the code and the other documents before it was classified. What was **fixed**, what was **refuted** and what **needs a human** is in the phase record's [PR #101 review corrections](phases/phase-2.6-conversational-authoring.md#pr-101-review-corrections--2026-11-21), with the commits; this section holds what stays **open**. The ids (M, L, B, H, K, S, U, T, V) are the reports' own. *Owner: maintainer decision* means a ruling is needed before any work; *not assigned* means no owner or trigger was recorded. Lows are as the reports wrote them: they were not re-probed in this pass unless an entry says so.

### Report A (code and security review)

[Closed findings](deferred-tasks-history.md#pr-101-report-a--december-sweep)

- [~] **The grants directory's mode and ownership are not validated when it already exists (A·M1).** `appendLine` creates `~/.relavium` with the owner-only mode only when it makes the directory (`mkdirSync` with a mode); one that exists world-writable, or owned by someone else, keeps its mode, and the `0600` file inside it can be replaced by whoever owns the directory. The same-account limit already stands (ADR-0118 §2); this is a shared or tmp-style home. The review points at the private-directory discipline of `fs-policy.ts` (not a symbolic link, no group or other bits, own uid) for the parent. Decide whether an existing directory is repaired or refused. **Owner: maintainer decision.** *(medium · apps/cli/src/permissions/command-grants.ts)*
- [~] **Core coverage is measured but not enforced (A·M10).** The `coverage` job of `.github/workflows/ci.yml` fails only for `llm` and `mcp` under their floor; `packages/core` is reported and not gated, and `tools/ci/workspace-scheduling.test.mjs` pins the shape. **Owner: maintainer decision** (enforce core when Wave 3's coverage items finish, and align that pin). *(medium · .github/workflows/ci.yml)*
- [~] **Report A lows, as written (L1–L3, L5, L6, L8–L14, L18, L19, L21–L27).** (L1) an all-zero or low-entropy keychain entry is accepted as a key (same-user attacker); (L2) a negative keychain state is not cached (a perf amplifier); (L3) `appendLine` itself checks no bound (its callers do); (L5) `isProtectedTarget` is optional in the mode deps, a fail-closed default is suggested; (L6) the 128 KiB injection bound counts UTF-16 units, not bytes; (L8) an argv holding NUL is accepted by the allowlist and by a grant; (L9) an explicit executable path can spawn outside the jail (the author-trust model); (L10) `GRANT_NUMBER` is six digits (the store holds at most 1,024); (L11) `findProjectConfigDir` swallows an error, so a chat and `permissions` could disagree on the root; (L12) an uppercase `D` arms a withdrawal; (L13) an armed withdrawal is dropped silently on `Esc`; (L14) typing on a very small terminal is dropped silently; (L18) a missing runtime root is protected lexically only (`fs-native-metadata.ts`); (L19) the host-denied error is generic (hard to triage); (L21) an abort listener in `fs-native-write.ts` needs `checkCancellation`; (L22) `builtins-identifier-order.test.ts` has a 5 s timeout; (L23) `secret-context.test.ts` has a 20 ms sandbox timeout; (L24) `scrubbedCommandLine` over-masks (documented); (L25) `ci.yml` has no `pull_request` trigger (documented policy, C4); (L26) the pins of the heavy files (shards 2 and 3) were not independently verified; (L27) `.gitattributes` LF pinning may need to cover future native-adjacent files. Not carried as entries: L4 (tombstones are unauthenticated: a documented design), L7 (the M3 refutation), L15 (a too-large card is not drawn: by design), L16 (verified, no change), L20 (a replaced lock is non-retryable: expected), L28–L31 (documents: fixed), L32 (two commits without the trailer: acknowledged, history not rewritten). **Owner: not assigned** (L25: maintainer decision). *(low · apps/cli, .github)*
- [~] **Pre-existing on `main`, not in PR #101's diff (A·M4, A·M5, A·L17).** `apps/cli/native/fs-metadata/src/macos.rs` and `stage_index.rs` are not in `git diff 1e71f652..9c5985ac` (they came with PR #100): M4 resolves the optional `getumask` with `dlsym` and a `transmute` (a hostile `DYLD_INSERT_LIBRARIES` could supply the symbol; L17 is the ABI assumption), and M5 returns `is_unlinked = false` on Windows, so a delete-pending entry stays a name-only proof (ADR-0135 leaves Windows unproven). **Owner: ADR-0125, ADR-0127 and ADR-0135's own increments** (Inc 2 and 3 of the native adapter). *(medium · apps/cli/native/fs-metadata)*

### Report B (systematic review)

[Closed findings](deferred-tasks-history.md#pr-101-report-b--december-sweep)

- [~] **A partial append makes the whole store unreadable until `revoke --all` (B·H2, C·K8).** `writeSync` can stop part-way (a full disk), leaving a torn last line; the fold is fail-closed on purpose (a torn line may be a tombstone), so every remembered command reads as "no grants" and the person is told "not remembered". The recovery is `relavium permissions revoke --all` (documented). The follow-up is a truncate-back of the torn bytes that is safe against another writer appending at the same moment; related: there is no `fsync`, and two processes can pass the bound together so the next fold exceeds it. **Owner: maintainer decision** (fail-closed stays unless a safe truncate-back is designed). *(medium · apps/cli/src/permissions/command-grants.ts)*
  The legacy withdrawal path still writes tombstones. Check a short
  append separately from a multi-record withdrawal interrupted between records.
- [~] **`revoke --all` clears an account-wide key while the file is per home (B·H15).** Documented in [command-permissions.md](../reference/cli/command-permissions.md) on 2026-11-21 (one keychain entry per account, one file per `HOME`). The design option is to scope the keychain account by home, so a test home cannot clear the real key. **Owner: maintainer decision.** *(medium · apps/cli/src/permissions, apps/cli/src/commands/permissions.ts)*
- [~] **UI and code, from Report B's medium table.** (a) The sheet's window can hide the recovery note when the project section is unreadable or empty and there are many session rows (`permissions-sheet.ts`): make the section fixed chrome or add a marker. (b) [Card height is tracked with D7](deferred-tasks-history.md#layout-and-input). (c) `chat.ts` counts a stdout TTY with piped stdin as interactive, so the `/permissions` sheet can open with no keyboard: gate on `stdinIsTty`. (d) `HOME=''` or a relative `.relavium` can write into the working directory, and a parent workspace's `.relavium` shares one grant set with every project below it: clarify or document the scope. (e) The registry records a delivery-card rejection plus a same-tick abort as `cancelled` after the effect (the pre-effect case was fixed): decide and test. (f) `invocationKey` is keyed on the raw arguments, so `{"command":"ls"}` and `{"command":"ls","args":[]}` (one argv) get different keys and a denied repeat can open a new card (`agent-turn.ts`). **Owner: not assigned.** *(low to medium · apps/cli/src/render/tui, apps/cli/src/commands, packages/core)*
- [~] **Tests, from Report B's medium and low lists.** The Windows symlink-swap test of `appendLine` is skipped on Windows (`command-grants.test.ts`); the non-TTY bare `permissions` test does not assert exit 2, empty stdout, the help on stderr and the `--json` envelope (`run.test.ts`); the "home cannot be resolved" test does not run the real `catch` (`chat-command-grants.test.ts`); the checkpoint suite has no "a continue does not reset the correction budget" test (`agent-turn.test.ts`); `permissions-sheet-view.test.tsx` (a 5 s timeout) and the grant store's FIFO test (an 800 ms wall-clock bound) fail under load while the assertion holds; the case-variant-root test returns early on Linux and proves nothing there; `run.test.ts` Home and bare-permissions cases can read a real `~/catalog/models-dev.json` through `seedFileCatalogOnce` (inject a temp home). **Owner: not assigned.** *(low · apps/cli)*
- [~] **Report B lows.** (1) The question card's `onAbort` is optional, so a host that omits it leaves `Esc` and `Ctrl+C` unable to close the card (`chat-ink.tsx`). (2) `CARD_ENTER_NOTE` says "Press the key again": an early `Enter` cancels the question, and `Ctrl+G` or `Ctrl+O` must be pressed again. (3) The Home sheet's key-time close is unreachable while a card is open; close in an effect. (4) `Ctrl+Shift+C/Y/N` does not exclude the shift, so a terminal's copy chord can arrive as an interrupt or an answer (`interrupt-keymap.ts`). (5) `answerApproval` carries no request or call id (a stale answer is theoretical). (6) `run_command`'s parameter description says "permitted by the configured command policy", which does not describe the interactive card (`builtins.ts`). (7) Model-controlled command text can imitate a key token such as `[Ctrl+Y]`; `ask_user` filters them, the command card does not (a fixed warning or a data marker is the cure). (8) `default-agent.ts`'s headless prompt mentions `run_command`, which is hidden on plain, `--json` and one-shot surfaces. (9) `CHAT_LIMIT_KEYS` is exported and unused. (10) `render/editor.ts` holds a second tokenizer that extends an open quote to the end of the line (older than this PR, and at odds with the "one grammar" claim). (11) A hand-built `argv: []` target produces an empty preview that the event schema rejects: normalize it. (12) The armed sheet's `Backspace` arming key is not on its legend. **Owner: not assigned.** *(low · apps/cli, packages/core)*
- [~] **Code comments and messages that the documents now contradict (found by this sweep, which edits documents only).** `chat-mode.ts` ~91 says *Remember* "writes the exact argv to the project's grants file" (it writes a keyed digest, never the argv); `packages/shared/src/config.ts` ~286 says "both empty/absent ⇒ `!` denied" (true only where nothing can ask; an interactive chat shows a card); `apps/cli/src/commands/permissions.ts` ~69 to 78 say `revoke --all` "clears the entry" and removes an unreadable path (a locked keychain keeps the entry, and a directory at the path is exit `1`); `session-host.ts` ~889 says a one-shot `agent run` "reads none of these keys" while it passes `max_turns` (moot for one turn); the card's not-shown sentence names *This session* and *Remember* even where *Remember* is withheld for another reason (a code carrier, a covered command); `tool-review-card.ts` could build that sentence from `offers`. **Owner: not assigned.** *(low · apps/cli)*
- [~] **No replayable mutation-sweep artifact (Report B, evidence).** The sweep counts the PR quotes (24, 45, 75, 97 and 59 mutants) have no committed runner, mutant list, report or log, so "every surviving mutant killed or equivalent" cannot be replayed, the Remember-cancellation guards and the split-secret test included. **Owner: maintainer decision** (whether a replay harness is committed). *(medium · process)*

### Report C (adversarial pass, decisions and open questions)

[Closed findings](deferred-tasks-history.md#pr-101-report-c--december-sweep)

- [~] **K2: an approved process command is not a file write (recorded in [ADR-0138](../decisions/0138-a-file-write-is-remembered-for-the-project-and-outdates-older-grants.md) §6).** `sed -i`, `prettier --write` and `make` approved on a card do not outdate grants; counting every approved process command was rejected (a *Once* for `ls` would outdate everything). Revisit if a hole is shown. **Owner: maintainer decision.** *(medium · apps/cli/src/chat/chat-mode.ts)*
- [~] **K4: runners such as `npm test`, `make` and `pytest` are not flagged as running project code.** The code-carrier table names the common ways of hiding a script in one argument and says it is not a boundary; adding a card warning for runners was left as a possible addition. **Owner: maintainer decision.** *(low · apps/cli/src/chat/command-facts.ts)*
- [~] **K10: the "failed calls ended the turn" line lists rejected calls too (V6a-17).** Label a rejection apart from a failure. **Owner: not assigned.** *(low · apps/cli/src/render)*
- [~] **K13: the VS Code spec's *Allow Always* appends to a committed workflow (V4b-09).** Not verified beyond the text: [extension-api.md](../reference/vscode/extension-api.md) says *Allow Always* appends the quoted command line to "that workflow's `allowedCommands`", the exposure [ADR-0118](../decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) rejected for the chat (a repository file makes one person's consent every clone's). The spec now records it as an open decision. **Owner: Phase 4 (the extension), with an ADR; maintainer decision.** *(medium · docs/reference/vscode)*
- [~] **The denial-reason box shows about 40 characters and then "… N characters hidden", while the sent text is cut at 300 characters with no mark (V6a-03).** The cut is documented; the mark is missing. *(low · apps/cli/src/render/tui)*
- [~] **The Home's refused `/permissions` has no hint (V6a-13).** [ADR-0137](../decisions/0137-permissions-is-a-sheet-and-esc-steps-back-out-of-the-full-view.md) asked for the per-command hint; the Home says `/permissions accepts no arguments.` only. *(low · apps/cli/src/render/tui/home-controller.ts)*
- [~] **A committed `run_command` that is replayed opens the approval card first (V1-06; not verified here).** The command does not run, but the person answers a card for a command that will not. Not probed in this pass; the report marked it single-sourced. **Owner: not assigned.** *(medium · packages/core replay, apps/cli)*
- [~] **Report C lows and tests.** Lows: wrapped argument lines can look like new arguments (V6a-05); a mouse drag re-wraps the transcript twice per event (V6a-16, a performance medium); the `Enter`-bound "allow this session" row shows while the lock is open (V6a-06); `Runs in:` is cleaned with `sanitizeInline` where `escapeReviewCharacter` shows the character (V6a-07); `--json` `permissions` output includes `outputHelp` (V5-03); `permissions --allow-fs-root` is accepted on the bare group and refused on a subcommand (V5-04); a `chatIsInteractive` stdin fault exits 9 (V5-02); the limit error says "limit of N" where N is the default (V5-07); `CommandGrantStore.revokeAll` is not called (V2-05); the question card's settle uses `Date.now` (V6a-02); a keychain delete failure is swallowed (V2-09); the typed flag is also set by a refused `d` and a very small terminal counts it as typing (V6a-10, V6a-11); keys below the Home's lower bound never reach the sheet and `nativeActionBusy` drops `Ctrl+C` while `home.md` says "always" (V6a-14, V6a-15); the torn-tombstone test's name claims more than it measures (V2-04). Tests: the redact-before-cap test passes under cap-first order (V6b-03); the first `Ctrl+G` cycle does not verify nothing was approved (V6b-04); the `Shift+Enter` test does not catch its mutation (V6b-08); the `Ctrl`/`Alt` test does not catch the guard and `Ctrl+digit` is untested (V6b-09); the "no second exit after exit" tests do not tell the two exits apart (V6b-11); the card `Enter` test does not verify the card took the `Enter` (V6b-12); the sheet host tests do not catch the typed rule (settle and dwell refuse first, V6a-09); real-time races at about 250 ms can false-fail under load (V6b-10). Unverified single findings (not probed): `returnedRefusalSummary` leaves a plan or headless refusal bare (B1-F4), test-only `as unknown as ToolDef` casts (B1-F6 to F8), display clocks and paste drop (C1-3, C1-4). **Owner: not assigned.** *(low · apps/cli)*
- [~] **Documents (Report C, V4a and V4b).** ADR-0118 and ADR-0136 still repeat reference content (the canonical-home rule; ADR-0137's duplicates were replaced and its amendment ledger written, [ADR-0137](../decisions/0137-permissions-is-a-sheet-and-esc-steps-back-out-of-the-full-view.md)); ADR bodies carry the process log (ADR-0137 about 67 KB, ADR-0118 about 51 KB) which belongs in the register or the phase record; ADR-0136's "revision" reference is broken (V4a-10); the PR description says `Ctrl+C` stops everywhere (not during a keychain read) and "one high" (the phase record records two, steps 2 and 4), and its checklist is stale (V4b-04, V4b-05): the PR body is the maintainer's to edit. **Owner: maintainer decision** for the ADR split; the PR body is a human edit.

### Closed by the PR #101 fix increment, and what its own review round left open

[Closed findings](deferred-tasks-history.md#closed-by-the-pr-101-fix-increment-and-what-its-own-review-round-left-open--december-sweep) · See [command review masking](deferred-tasks-history.md#command-and-output-masking).

**Open after the increment's own review round** (a security sitting, a correctness review; every item below was probed by its reviewer):

- [~] **`titleHidesArguments`' `shown.includes(secret)` clause is pinned by no test** (it survived 1,498 tests; without it the fuzz's title leaks rise from 32 to 306). A test over the quote-heavy corpus that asserts the title never shows what an argument row masks. *(low · apps/cli/src/render/tui/command-card-masking.test.ts)*
- [~] **A turn's per-round cost is quadratic in `packages/llm/src/inert-data.ts`**: every provider call deep-copies the whole request and its brand probes throw a `TypeError` per object per call, each paying V8's stack-trace capture (87% of the backstop test's time). Caching inspected objects or probing without throwing would speed every long turn. It is security-sensitive code. **Owner: not assigned.** *(low · packages/llm/src/inert-data.ts)*
- [~] **`tool --password <value>` is masked by neither scrubber** (a bare value after a flag has no secret shape). Pinned by a named test as recorded, not promised: a detector that learns the shape turns that test into a masked case. *(low · packages/core/src/tools/bounding.ts)*
- [~] **The `!` chip in the live attachment bar shows the raw line** (the person's own typing, local only); the transcript's stored note and the frame are scrubbed. *(low · apps/cli/src/render/tui/attachments.ts)*
- [~] **An arrow key while a withdrawal is armed only drops the question** (ADR-0137's pinned behaviour). Disarming and moving would be friendlier; it changes a pinned test and the documented behaviour, so it is a maintainer decision. *(low · apps/cli/src/render/tui/permissions-sheet.ts)*

### SonarCloud gate on PR #101 (2026-11-21)

[Closed findings](deferred-tasks-history.md#sonarcloud-gate-on-pr-101-2026-11-21--december-sweep)

The pull-request gate was red on one condition: `new_reliability_rating` C, from the one bug among 63 open findings (S7727: `answerRows` in `question-card.ts` passed a two-parameter function straight to `.map`, which would hand it the array as a third argument). The other four conditions passed (security A, maintainability A, duplication 1.5%, hotspots 100%). The bug is fixed with 15 more findings that were real and cheap. The remaining 47 are code smells that no gate condition counts.

- [~] **Four S1940 ("use the opposite operator") are deliberate and must not be "fixed".** *(Marked false positive on `main` on 2026-11-22; the pull-request status is per branch.)* `!(renewed > latest)` in `command-grants.ts` and `!(toolTurn < allowedRounds)` / `!(interval >= 1)` in `agent-turn.ts` fail closed when an operand is `NaN`; the opposite operator would be false for `NaN` and fail open. Each carries its comment. They stay open on the pull request; a maintainer may mark them false positive in SonarCloud (a status is per branch, see the note on `main`'s gate). *(low · apps/cli/src/permissions/command-grants.ts, packages/core/src/engine/agent-turn.ts)*
  Only the PR-specific disposition is retained here. The false-positive
  markings on `main` were recorded on 2026-11-22.
- [~] **What is still open from that list, and what the cleanup's review found.** One 8-parameter function (S107, `reduceToolReviewKey`), the complexity of `ToolReviewHost` (`tool-review-view.tsx`), `session-view-model.ts` and `chat-projection.ts`, `modeDecision` (S3776) and the sequential `await` in `agent-turn.ts` (S9382, on purpose). Plus three lows: the guards in `hiddenSpan` (`bounding.ts`; the review found no input that reaches them, so they are defensive or dead, and pinning or removing them needs a unit test with a whitespace-only run); several pins of the card (the `fullChrome` call-site arguments, the unavailable-review order, the title indentation) live only in the two slow host files (`tool-review-host`, `command-card-host`, about 130 s and 60 s), so the fast review tests would not catch a regression there; and the SonarCloud re-analysis of the 38 cannot be read until `main` or a pull request is next analysed. *(low · apps/cli/src/render/tui, apps/cli/src/chat, packages/core/src/tools/bounding.ts)*

## MVP-8 step 1 review (2026-11-22) — the lows left open on purpose

[Closed findings](deferred-tasks-history.md#mvp-8-step-1-review-2026-11-22--the-lows-left-open-on-purpose--december-sweep)

Four review rounds and an opus security sitting covered the step; the findings are recorded in the phase record's [MVP-8 step 1 implementation record](phases/phase-2.6-conversational-authoring.md#mvp-8-step-1-implementation-record-2026-11-22). The entries below are the lows that were not fixed, each with its trigger or owner. *Owner: MVP-8 step 3 or 4* means the step that builds the surface the entry concerns.

- [~] **Gate-notice command rows wider than 80 columns with UUID ids.** Each `approve:` and `reject:` row is about 117 columns with real ids and wraps once; `relavium status` prints the same rows. *Owner: none yet.* [MVP-11](phases/mvp-11.md) (the successor of the "common-language increment") takes the display helpers, not the command rows of `logs.ts`, and a row that is a command to copy must keep its full id, so this needs its own decision. *Trigger:* the maintainer asks for it, or a later output-format increment. *(low · apps/cli/src/commands/logs.ts)*
- [~] **The node page inspects one attempt: the last, or with `n` the first that failed.** A node that failed on three attempts shows the first and the last, and no key walks the second; the attempt rows list every attempt with its status, duration, tokens and cost, but only the inspected attempt has its error, output and trace on the page. *Trigger:* a report, or a retry-from-a-node action (Phase 3), which needs an attempt picker anyway; the fix is `[` and `]` to step through `attemptNumbers`, which the page's read already carries. *(low · apps/cli/src/render/tui/tab-host-node.ts, `foldFirstFailed`)*
- [~] **A re-dispatched node's first-dispatch tool trace is not carried.** A budget-approved redispatch discards the first dispatch's calls from the terminal's `toolActivity`, while the attempt's cost still sums both dispatches. The reference says the trace is that of the attempt that produced the terminal, which does not say this. *Owner: MVP-8 step 1 reference note (written with the step's closing record), or carry the calls if a person needs them.* *(low · packages/core/src/engine/engine.ts)*
- [~] **Length gates on the text columns the summary reads select without one.** *Half closed 2026-11-23 (MVP-8 step 4, increment 4a): `run_pins.ref` and `project_root` are gated in `listPins` (an over-long value comes back as a 64-code-point preview with `oversized` set, and the pin is removed by its row), pinned by `packages/db/src/run-pins-rowid.test.ts`, "the length gates".* What is still open: `runs.project_root`, `workflow_id` and `id` (in `listRunSummaries`) have no SQL length gate, so a crafted oversized value is read into JavaScript whole; the display is still bounded. Needs same-user write access to `history.db`. *Trigger:* a report, or the next change to `listRunSummaries`; the fix is the same `length(CAST(col AS BLOB))` gate the documents use. *(low · packages/db/src/run-history-store.ts; security sitting round 5, 2026-11-22)*
- [~] **A recovering surface would show a prepare-phase refusal as measured.** `dispatchRanAndThrew` treats every `execution_failed` as a tool that ran, but the registry also raises it for a recoverable refusal before dispatch. Unreachable today: only workflow nodes supply the clock, and they never recover tool failures. *Trigger:* a surface that both recovers tool failures and supplies the elapsed clock (the session path in step 4 or later). *(low · packages/core/src/engine/agent-turn.ts)*
- [~] **A tie rule in the last-attempt picker is dead code.** `lastAttemptRow`'s `>=` against `>` cannot be reached with a tie, because both callers pass collapsed rows; the mutant is equivalent. Remove the branch when the picker is next touched. *(low · apps/cli/src/history/run-detail-model.ts)*

## MVP-8 step 2 review (2026-11-22) — the lows left open on purpose

[Closed findings](deferred-tasks-history.md#mvp-8-step-2-review-2026-11-22--the-lows-left-open-on-purpose--december-sweep)

Three review rounds and an opus security sitting covered the step; the findings are recorded in the phase record's step-2 implementation record. The entries below are the lows that were not fixed, each with its trigger.

- [~] **A guarded write is checked against the last ASKED sequence during the re-take window.** After a stale-card re-take, a store fault on one write followed by a second guarded write whose expected value equals a head another writer has already produced could land. It needs a writer without a fence or an async store; the fence check normally refuses it. *Trigger:* any unfenced writer, or the first non-synchronous store. *(low · packages/core/src/engine/engine.ts:5468, `headGuard` in `#emitDurable`)*
- [~] **A write that commits but returns an error moves the durable head away from the park head.** A lost acknowledgement makes the next conflict report a head other than `#reclaimedHead`, so the run is classified as ownership loss (exit 6, no terminal) instead of a store fault (exit 5). Unreachable on synchronous `better-sqlite3`. *Trigger:* the first async or cloud store. *(low · packages/core/src/engine/engine.ts:5493, `movedSincePark`)*
- [~] **The retained-head branch of `??=` in `#reclaim` has no test, and its reachability is unproven.** *Trigger:* any change to the park or re-take path. *(low · packages/core/src/engine/engine.ts:4407)*
- [~] **A stale card's media URL is fetched before the refusal.** An in-process gate resume pins media in the decision payload after the re-take and before the first acknowledged write, so a stale card's media is fetched and then the write is refused. No credential is involved and media garbage collection removes the orphans. *Trigger:* a media-bearing stale card in a Home run (re-triggered 2026-11-23: step 3 built the Home's gate and budget cards and its review did not dispose this entry, so it waits for the first case that can show it). *(low · packages/core/src/engine/engine.ts:2031, `#pinMediaValue` in `#resume`)*
- [~] **A successor that parks legitimately can be refused its re-take while a stale card holds the vacant lease.** Its gate deadline or Ctrl-C then exits 6 without recording the timeout. The window is one transaction. *Trigger:* the first Home-run stale card reproduced by a test in step 4 or later (re-triggered 2026-11-23: step 3 built the Home's gate cards and its review did not dispose this entry, so it waits for a test that can show the window). *(low, availability · packages/core/src/engine/engine.ts:4396 `#reclaim`, and the terminal re-take at :4506)*
- [~] **No stale-card test covers the budget-gate path, or a gate deadline or the run timeout firing at a stale park.** By reading, both take the same `#emitDurable` path as the covered cases. *Trigger:* the next change to the budget gate or the deadline path. *(low, test gap · packages/core/src/engine/stale-gate-card.e2e.test.ts:269; apps/cli/src/engine/stale-gate-card.native.test.ts:470)*
- [~] **A non-terminal write refused as ownership loss is still delivered to `handle.subscribe` observers after the stream closes.** No CLI subscriber exists today. *Trigger:* the first run-handle subscriber in `apps/cli/src/home` or `apps/cli/src/run-core`. *(low, first CLI subscriber · packages/core/src/engine/engine.ts:5448 and :5553, `#deliverDurableAsk`)*
- [~] **The conflict check relies on `instanceof`.** Two copies of `@relavium/shared` would make `isAppendConflictError` false, so a stale card would fall back to the store-fault path; `isLeaseFencedError` has the same pattern. *Trigger:* a bundling change that duplicates `@relavium/shared`. *(low · packages/shared/src/run.ts:224 and :259; used at packages/core/src/engine/engine.ts:5495 and :5497)*
- [~] **No test uses separately spawned OS processes.** The native proof runs both terminals in one process on separate SQLite connections. *Trigger:* a cross-process CI test. *(low, test gap · apps/cli/src/engine/stale-gate-card.native.test.ts)*
  *Update 2026-11-24 (PR #102 review, `26025249`):* two interleaved, barrier-held tests of the same window now exist on the in-memory reference store (`packages/core/src/engine/stale-gate-card.e2e.test.ts`, "two engines deciding the SAME gate at once, interleaved"), and they closed the cross-process TOCTOU entry. They prove the lease and the compare-and-append in both orders. What stays open here is what no in-process test shows: signals, timers and the operating system's own scheduling across real processes, and an interleaving on the SQLite store.

## MVP-8 step 3 review (2026-11-23) — the lows left open on purpose

[Closed findings](deferred-tasks-history.md#mvp-8-step-3-review-2026-11-23--the-lows-left-open-on-purpose--december-sweep)

The first review round of the step found these lows, which were not fixed; the fixes of the round are in the phase record's step-3 implementation record, which is written after the step's gate (the closing record of step 3 does not exist yet, and this line stays as it is until it does). Each has a location and its trigger. *Owner: MVP-8 step 4 or 5* means the step that builds the surface the entry concerns.

- [~] **`RunCard.update()` has no production caller.** The card holds the gates it read when it opened and never re-reads them (a re-read after an answer would offer the gate twice), so the method that folds a re-read into an open card is exercised only by tests. *Trigger:* a surface that re-reads an open card (the Active tab, step 4), or the next change to the card model; until then it is dead code and may be removed. *(low · apps/cli/src/render/tui/run-card-model.ts, `update`)*
  The step 5 review counted twelve tests using the method. Remove
  them with it or wire it when the card phases change.
- [~] **The run view reads `not held` for a moment after an answer.** Between the answer and the resumed leg naming its run, `locate` reports a leg still preparing as another run's once this run has ended here, so a view left open on a run just answered flashes `○ not held` before `▶ running`. Cosmetic; the next poll corrects it. *Trigger:* a report, or the run drill-down of step 4, which rewrites `locate`. *(low · apps/cli/src/render/tui/run-screen.ts, `locate`)*
- [~] **A card dismissed while its answer is in flight loses the host's reply.** `Esc` or `Ctrl+C` disposes the card, and `send` drops the reply (`if (disposed) return`), so a refusal (`busy`, a stale gate, a price that moved) is never shown; the answer itself is safe (the host decides it). *Trigger:* a report of an answer whose refusal was not seen; the fix is to surface the reply as the landing's notice when the card was already gone. *(low · apps/cli/src/render/tui/run-card-model.ts, `send`)*
- [~] **The exit guard vanishes silently when the first chat finishes building.** A chat that arrives while the card only asks takes the screen and closes the card (`exitGuard: undefined`), with no word that the exit was dropped. The run is untouched. *Trigger:* a report, or the chat status line of step 5. *(low · apps/cli/src/render/tui/home-controller.ts, the build-success arm of `submit`)*
- [~] **A running leg has no indicator in chat mode.** The `▶` row and the `Enter shows it` hint are drawn on the landing only; a person inside an in-Home chat while a run executes sees nothing of it until the chat ends. The exit guard still protects the run. *Owner: MVP-8 step 5 (the chat's status line), or a report.* *(low · apps/cli/src/render/tui/home-app.tsx, the chat frame)*
- [~] **The owner registration in the `HostedRunLifetime` constructor would leak if `notices.clear`, `#legIo` or `#createResources` threw first.** `#hostLeg` registers the leg's owner, then clears the notices, builds the leg's io and its resources; a throw in any of those leaves an owner registered that nothing retires. Practically unreachable: the first two cannot throw, and the third is a test seam. *Trigger:* any change that lets one of them throw, or a `createResources` that can fail. The fix is a `try` around the three that calls `cleanupFailed` and `finish`. *(low · apps/cli/src/home/run-host.ts, `#hostLeg`)*
- [~] **A failed MCP close after a leg ends the whole Home within three seconds.** `reportMcpCloseFailure` makes the leg's cleanup unacknowledged, `cleanupFailed` arms the invocation's finite-exit bound, and a long-lived Home ends with it. That is ADR-0139 §6's choice (a cleanup that cannot be acknowledged is infrastructure uncertainty), and it is heavy for a process that lives for hours. *Trigger:* a report of a Home ended by an MCP close fault, which would be an ADR amendment, not a fix here. *(low, ADR choice · apps/cli/src/home/hosted-run-lifetime.ts, `cleanupFailed`)*
- [~] **A budget rejection of a run with masked slots still asks for the secrets.** A resume reads the masked slots of the run's record and asks for each before it knows the decision is a rejection, which the shell's `relavium budget resume` does too (shell parity). *Trigger:* a report, or the next change to the resume port; the fix is to skip the secret port for a decision that needs none. *(low · apps/cli/src/home/run-host.ts, `#acquireResume`, and apps/cli/src/render/tui/run-card-model.ts, `createGateResumer`)*
- [~] **A paste below 80×24 is not counted as typing on the gate card.** Below the minimum the card is the enlarge line and no key reaches it; a key is told to the card as unseen input (so a chord soon after it is refused), but a bracketed paste returns in `usePaste` before it reaches the controller. The painted-frame check (no frame is painted below the minimum) still refuses the chord. *Trigger:* a report, or the next change to the paste route; the fix is the same `card.unseenInput()` the key route calls. *(low · apps/cli/src/render/tui/home-app.tsx, `usePaste`)*
- [~] **A held `Ctrl+C` in the run view arms the run's cancel and then cancels it on auto-repeat.** The ladder asks for two presses inside two seconds and nothing else: there is no minimum gap between them, so a key held down through the first press delivers the second a repeat later and the run is cancelled (cooperatively, by design, and a cancelled run cannot be resumed). The approval and exit-guard chords have quiet-gap and lockout layers for exactly this; the interrupt keymap has none. *Trigger:* a report of a run cancelled by a held key, or the next change to the interrupt keymap; the fix is a minimum gap (the quiet gap of the chord guard) before the second press counts. *(low, review nit · apps/cli/src/render/tui/interrupt-keymap.ts, `pressRunViewInterrupt`; apps/cli/src/render/tui/home-controller.ts, `handleScreenInterrupt`)*
- [~] **A budget abort on a card with several gates is unguarded by design, so a double-tapped `Ctrl+N` can abort the next budget gate at once.** The abort is never delayed (refusing is the safe answer), and answering one gate moves the cursor to the next, so a second `Ctrl+N` of a double tap lands on the next budget gate's abort. Each abort stops one step at its budget and nothing else. *Trigger:* a report, or the next change to the card's guard; the fix is to restart the lockout after an abort that leaves another gate under the cursor, or to let the abort keep its dwell only when one is. *(low, review nit · apps/cli/src/render/tui/run-card-model.ts, the budget-abort branch of the answer guard; pinned by apps/cli/src/render/tui/run-card-keys.test.ts)*
- [~] **The exit guard's `stay` does not stamp the shared chord history.** `Esc`, `Ctrl+C` and `Ctrl+N` close the card through `set({ exitGuard: undefined })` without telling the Home's one history that a card was resolved by a key, so a key held on after a `Ctrl+N` that stayed reaches the next card with no lockout. The confirm path stamps it (`decide`). *Trigger:* a report, or the next change to the exit guard; the fix is the guard's `resolved(stamp)` call on a stay. *(low, review nit · apps/cli/src/render/tui/home-controller.ts, `routeExitGuardKey`)*
- [~] **A sibling-close rejection skips the owned path's terminal restoration.** The owned path's closing block awaits its cleanups under `Promise.allSettled`, then reports the first failure with `await Promise.all(closing)`, which throws out of the `finally` before the control writes that restore the terminal (`DISABLE_BRACKETED_PASTE`, `DISABLE_MOUSE`, `SHOW_CURSOR`) and before the post-exit line, so one failed sibling close leaves the terminal modes for the process's exit to undo. Pre-existing in the closing block, not made worse by step 3. *Trigger:* a second owned-path cleanup failure reproduced, or the next change to `drive-home.tsx`'s closing block. *(low · apps/cli/src/home/drive-home.tsx, the `Promise.allSettled(closing)` block)*
- [~] **A note published while a chord card is open was drawn at column 0 without the gutter.** `note` and `committedNote` published into the open card's snapshot, and the card draws a note above its body, outside the gutter that marks the card's own rows. No caller does it today (opening a chord card clears the note, and none publishes one while the card is up). *Trigger:* any caller that publishes a note during a chord card; the channel now holds such a note until the card settles and shows it on the next frame (hardened in code with the round-4 fixes, pinned by `apps/cli/src/render/tui/chord-card-host.test.tsx`), so this entry closes when that test is on `main`. *(low, hardening · apps/cli/src/render/tui/native-prompt-channel.ts, `note` and `committedNote`)*

## MVP-8 step 4 review (2026-11-23) — round 1: closed by the fixes, and what is left open

[Closed findings](deferred-tasks-history.md#mvp-8-step-4-review-2026-11-23--round-1-closed-by-the-fixes-and-what-is-left-open--december-sweep)

The first review round of the step was verified finding by finding (a third of the first-pass severities moved), and its fixes landed as one increment on `development`. Each closed entry names the test that pins it; each was proved by a mutation (the guard removed, the test failing). What the fixes did not do is below, each with a location and its trigger.

### Still open after round 1

[Closed findings](deferred-tasks-history.md#mvp-8-step-4-launch-review--december-sweep)

- [~] **ADR-0140 §2's "`Enter` on another process's run shows its node boundaries" is not built.** The Active tab's other rows are read-only and `Enter` only says why; a run of another process cannot be opened to its detail from the tab. *Owner: not assigned; needs a maintainer decision on whether step 4 closes without it.* *Trigger:* the node drill-down for a run another process owns is built (ADR-0140 §2). *(medium · apps/cli/src/render/tui/tab-host-active.ts, `foldActiveKey`)*
- [~] **The node page reads the run's events at every open instead of reusing the run detail's.** `readNodeDetail` pages the log again for each node opened (`pageRunEvents`, up to 20,000 events), where the detail already holds them. *Trigger:* a report of a slow node page on a long log, or the next change to `readNodeDetail`; the fix is to hand the detail's events to the loader. *(low · apps/cli/src/history/node-detail-source.ts, about line 139)*
- [~] **`loadDetail` has no cancellation.** A detail load that is slow (the outbox is a file) cannot be abandoned: leaving the detail drops the result, not the read. *Trigger:* a report of a slow or hung outbox read, or the next change to `openHistoryDetail`; the fix is an abort signal handed to `listHeld`. *(low · apps/cli/src/render/tui/home-controller.ts, `openHistoryDetail`, about line 1788)*
- [~] **`loadRunSnapshot` reads the whole frozen snapshot with no SQL size gate before the 1 MiB check.** The Home takes the snapshot through `loadRunSnapshot` (`frozenSnapshot` in `drive-home.tsx`), which selects the snapshot and `input_json` whole; `readSnapshotNodes` then refuses text over 1 MiB, after it is in memory. Needs same-user write access to `history.db`. *Trigger:* a report, or the next change to `loadRunSnapshot`; the fix is a reader that gates the document in SQL as `loadRunDetail` does and never selects `input_json`. *(low · packages/db/src/run-history-store.ts, `loadRunSnapshot`; apps/cli/src/home/drive-home.tsx, `frozenSnapshot`)*
- [~] **A pin removed by its row id can remove another pin if a second process wrote between the list and the key.** SQLite hands the number of a deleted last row to the next insert and `VACUUM` may renumber the table, so a row id is good for the listing it came from and no longer (documented on `PinRecord.rowid`, and now on `unpinRow`). The window is one list read to one key press, and only a pin whose key cannot be spelled has no other handle. *Trigger:* a report of a wrong pin removed, or a second writer to the pin table while a list is open; the fix is to remove by row id AND the listed key text in one statement. *(low · apps/cli/src/home/pin-port.ts, `unpinRow`; packages/db/src/run-pins.ts, `unpinByRow`)*
- [~] **The batched state-event read holds the state events of every active run at once.** `batchedStateEvents` returns one map of every requested run's events, built chunk by chunk and kept whole until the caller is done (`batched-state-events.ts`, the loop at about lines 21 to 35), so the memory of a listing grows with the number of runs it covers, not with a chunk. Its callers are `relavium status` (every active run) and `relavium gate list` (every run it lists), neither of which caps the run count. *Trigger:* active-run counts in the hundreds, or a report of a listing's memory; the fix is to hand each chunk to the caller and drop it. *(low · apps/cli/src/history/batched-state-events.ts, `batchedStateEvents`; apps/cli/src/commands/status.ts, gate-list.ts)*
- [~] **The kept gate count can be one gate behind for up to a lease TTL.** Two events in one millisecond leave the run's row (`status`, `updated_at`) as it was, so the Active tab's count of a paused run is read again only at the next event or after one TTL; the gate card reads the log afresh when it opens. *Trigger:* a report of a count that disagrees with the card, or a summary read that carries the run's last event sequence (then the key is that sequence). *(low · apps/cli/src/history/active-source.ts, `gateKeyOf`)*

## MVP-8 step 4 review (2026-11-23) — rounds 2 to 4: closed by the fixes, and what is left open

[Closed findings](deferred-tasks-history.md#mvp-8-step-4-review-2026-11-23--rounds-2-to-4-closed-by-the-fixes-and-what-is-left-open--december-sweep)

Rounds 2 and 3 are fixed in `8909d502` and `c7c44874` (round 1 is `daf29b6b`); the step-4 implementation record, which the phase record will carry after the step's gate, will list what each round found. Round 4 ran four read-only reviewers at `c7c44874`: correctness, bounds and resources; UX, keys and documents; tests, isolation and this register; and an opus security sitting. It found no blocker, no high and no security finding. Its two mediums were a test gap (the node page's `N` was never pressed) and the launch refusals, whose paths were cut off at 80 columns; both and its lows are fixed in the commit that adds this section, and what it left is below.

### Still open after round 4

- [~] **R4-A: after `p` removes a row whose pin is not in the catalog, the cursor stays at its index, which can be another project's pin of the same name, and a second `p` removes that one.** The removed pin can be re-created only from the project that owns it. History has the same fallback after a missing pin is removed. *Trigger:* a report of a pin removed by a repeated key, or a repeat guard for `p`; the fixes are to leave the cursor on a heading, to name the removed pin's project root in the message, or to move to the nearest row with a different identity. *(low · apps/cli/src/render/tui/tab-host-workflows.ts, `pinOnDefined`; apps/cli/src/render/tui/tab-host-history.ts, the pin fold)*
- [~] **R4-B: the catalog-row unpin finds the project root again at the key press, not from the list.** If a `.relavium/` appears or goes between the working directory and the listed root after the list was read, `p` acts on a same-slug pin under the new root, or says "Nothing was removed". Within the cooperating-storage assumption. *PLAUSIBLE.* *Trigger:* a shared workspace or a second writer to the project's `.relavium/`; the fix is to carry the listed root into the unpin. *(low · apps/cli/src/home/drive-home.tsx, the unpin; apps/cli/src/home/pin-port.ts, `unpinItem`)*
- [~] **R4-C: "Open the list again" names no key.** On Defined, `←` is a no-op and a refused `r` does not read the list again, so a stale row repeats its refusal until the person leaves the tab and returns. *Trigger:* a report; the fix is to read Defined again on a refusal, or to name the way out. *(low · apps/cli/src/render/tui/tab-host.ts, the Defined legend; apps/cli/src/home/run-launch.ts, `launchMoved`)*
- [~] **R4-D: the export card's clash sentence puts its remedy last.** `authoring.ts` names the two paths and then "rename one"; the card wraps and shows both, but the row after Close ("Not exported. …", `export-card.ts`) clips the remedy. *Trigger:* a report, or the next change to that sentence. *(low · apps/cli/src/authoring/authoring.ts, the clash message; apps/cli/src/render/tui/export-card.ts)*
- [~] **R4-E: the History and node folds test `key.backspace` only.** The sibling chat input folds `backspace` or `delete`. Works on the pinned ink; no hedge. *Trigger:* an ink upgrade that changes the key the terminal sends for Backspace. *(low · apps/cli/src/render/tui/tab-host-history.ts; tab-host-node.ts)*
- [~] **R4-F: the `exiting` guard in `closeScreen` has no test.** `if (exiting) return` at `home-controller.ts` (after `requestExit`) keeps a frame of a closing run from being a Home prompt; no test drives it. *Trigger:* the next change to `closeScreen`. *(low · tests)*
- [~] **R4-G: two waits in the Home's driver tests are real.** `drive-home.test.ts` waits `SHEET_CONFIRM_DWELL_MS + SETTLE_MARGIN_MS` (about one second) in the `d` loop, and a `waitFor` of five seconds depends on the real 1,500 ms Active poll. The commit's "waits on the sheet's own events" is true of the `d` loop only. *Trigger:* a flake report under load. *(low · apps/cli/src/home/drive-home.test.ts)*
- [~] **R4-H: the Permissions tab's allowlist heading counts use the capped lengths.** The allowlist is read with a cap of fifty entries (`MAX_ALLOWLIST_ENTRIES`, `readAllowlist`), and the heading counts the capped lengths, so it understates when the file holds more. *Trigger:* a repository whose allowlist is longer than the cap. *(low · apps/cli/src/permissions/chat-permissions.ts, `readAllowlist`; apps/cli/src/render/tui/tab-host.ts, the allowlist heading)*
- [~] **R4-I: the first History draw folds up to eighteen whole event logs synchronously.** Not measured. *Trigger:* a measured slow first draw on a long history. *(low · apps/cli/src/history/history-source.ts, the first read)*
- [~] **R4-J: commit `c7c44874`'s message calls the outbox's missing-file case "missing-file"; the test that pins it is the ENOTDIR case, and the ENOENT case is a separate test.** The commit is not amended; the step-4 implementation record will state the correct cases. *(note · commit message only)*
- [~] **R4-K: a key that changes nothing on History returns a new state and a new cost map, so the tab's state identity changes and every ignored key re-renders the list.** `foldListKey`'s `stay()` (`apps/cli/src/render/tui/tab-host-history.ts`) rebuilds the cost map on each call, and the tab host compares the identity of the history state it gets back (`apps/cli/src/render/tui/tab-host.ts`, the fold's result). Not measured; nothing reads the identity for History today. *Trigger:* a measured redraw cost on a long list, or a change that reads the identity. *(low)*
- [~] **R4-L: two `stay()` paths of History have no test.** Enter on an empty list and the unknown-key fallthrough return `stay()` (`foldListKey`), and only the moving-key path that asks again is pinned. *Trigger:* the next change to `foldListKey`'s early returns. *(low · tests)*

## MVP-8 step 5 review (2026-11-23) — what the reviews closed, and what is left open

[Closed findings](deferred-tasks-history.md#mvp-8-step-5-review-2026-11-23--what-the-reviews-closed-and-what-is-left-open--december-sweep)

Step 5 had a reviewer for each increment, three security sittings (increment 5a, and increments 6 and 7 together; all PASS, with lows fixed) and an external review of `15b30d68..8dbe6172`. The external review's verified findings were fixed or registered here; the closed findings are in history. Each open entry names a location and a trigger.

### Still open after step 5

[Closed findings](deferred-tasks-history.md#mvp-8-step-5-follow-up-fixes--december-sweep)

- [~] **A Yes on a media continue ties the Home to the job, and leaving the Home cancels the run.** The resumed leg keeps polling, holding the lease and the Home's one leg slot until the job settles (the pause is already announced, so no new `run:paused` reaches the drive); a SIGHUP or the confirmed exit guard cancels it cooperatively, the run becomes `run:cancelled` and cannot be resumed, and the paid job's output is never fetched. The question says so before the Yes. *Follow-up:* a hosted media leg returns to the park on exit or a signal instead of cancelling (needs the host's teardown and the engine's cancel-versus-park rule to be designed). *(medium-low · apps/cli/src/home/run-host.ts teardown; packages/core/src/engine/drive.ts)*
- [~] **No shell command continues a media park.** `relavium run` and `gate` still have no path for a run parked on media only; a command is a product decision. *Trigger:* the maintainer asks for it. *(low · apps/cli/src/commands)*
- [~] **The `/agent` `File` row is absent after a `/clear`, after a `/models` reseat and in a resumed session.** Each holds the agent's definition and not the file (a `/clear` rebinds the definition by value, as the MCP consent label already does), so the sheet names no file rather than a file whose content may since have changed; the tool marks are kept. Carrying the label through `createClearRebuild` and the Home's `startChat(bound)` would show it again after a `/clear`. *Trigger:* a report, or the next change to the `/clear` rebuild. *(low · apps/cli/src/commands/chat.ts, apps/cli/src/home/drive-home.tsx)*
- [~] **`/agents` Sessions does not tell an in-progress session from a finished one** (`listSessionPage` has no status). *Trigger:* a session status is stored, or a report. *(low · apps/cli/src/home/sessions-port.ts, tab-host-sessions.ts)*
- [~] **After one of several gates is answered, the card's new sentence (`1 of 3 gates answered; 2 still wait.`) is visible only briefly.** `accepted()` publishes `phase: 'answered'` with the notice (`run-card-model.ts` ~264), `input` ignores every key outside `open` (~315), and the next re-read reopens the card and drops the notice (`update()` ~363-372). *Trigger:* a report, or the next change to the card's phases. *(low)*
- [~] **Chord-guard gaps left on purpose:** `Ctrl: Y` with a space after a colon (not matched, so that `control: a plan` stays intact), and a Latin capital I or the digit 1 as the `l` of `Ctrl`. The gutter and the real key line at the bottom of the card are the defence. *(low · apps/cli/src/render/tui/run-card-model.ts)*
- [~] **Skipped workflow files and catalog byte accounting.** Rejected
  files can spend the byte budget before later files are reached.
  `takenWorkflowIds` cannot see an id inside a skipped file. Revisit on
  a report or a change to duplicate detection. [PR #102 bounded token cost](deferred-tasks-history.md#evidence-for-partially-resolved-findings).
  [M8](deferred-tasks-history.md#workflow-defaults) is independent. *(low)*
- [~] **Two `canonicalRoot` functions, with different fallbacks for a path that does not resolve** (the pins' keeps the path as given; the command grants' returns a normalised absolute path). Do NOT unify them: the grants' value is HMAC-digested into a remembered grant's key, so unifying could silently re-key grants. *(info · packages/db/src/run-pins.ts; apps/cli/src/permissions/command-grants.ts)*

[RunCard.update](#mvp-8-step-3-review-2026-11-23--the-lows-left-open-on-purpose) is tracked with the related review.

- [~] **The project-and-paused run read scans the project's runs because `status` is not in an index** (DB-1: 5–50 ms at 20,000 runs, at most every 5 s; an index is a migration), and `pin-port.counts()` reads at most 200 pins for a table over 200 rows. *Trigger:* a measured slow strip, or the next migration. *(low · packages/db)*
- [~] **Launch digest coverage.** The [launch check](../../apps/cli/src/home/run-launch.ts#L123)
  binds the workflow and referenced agent sources and checks file scope.
  Consider settings, consent, keychain state, pricing, catalog and live MCP
  offers separately under the cooperating-storage model. *(info)*
- [~] **Commit hygiene (the maintainer's):** commits in three ranges are not green one by one (`00827d82` to `ced42a23`: the effect-journal wiring pins; `7f659aa8` to `51638cf6`: the cohort count; `d415b0d4`: fixtures), so `git bisect` is unreliable there; `8dbe6172` has no scope, no `Refs:` and no trailer, and mixes the help-sheet rewrite, the `openResume` refactor and the `/agents` palette command with the two tabs; many subjects exceed 72 characters; `tools`, `roadmap` and `decisions` are not in the scope list. The trailers of the earlier commits name Haiku 5.5, while the Sonnet 5.5 sub-agents wrote most of the step's code. *Not changed: the maintainer ruled to leave the history as it is; the pull request description states it.*
- [~] **Environment:** `apps/cli/native/fs-metadata/target/debug/deps` stalls directory reads (an `ls` takes about a minute) and at least four vitest processes are stuck in the uninterruptible state on it (pids 12865, 16647, 74913, 92478); a plain `vitest run` in `apps/cli` may hang until it recovers. *(Update 2026-11-24: the `target` stall is gone after `pnpm turbo run build`, and the three untracked `.claude/__test_isolation_fixture__-*` directories (empty trees, left by a killed `lint:test-isolation` run) were removed.)* Every run in this step passed explicit files with a configuration that skips `native/`.

- [~] **SonarCloud on PR #102 at the merge (2026-11-24): the gate was OK and the 138 open findings are all intentional.** The final head `f9cf2627` had no bug, no vulnerability, reliability, security and maintainability A, duplication 0.4%, hotspots 100% reviewed, and 138 open smells (all `MINOR`): **132 × `S7758`** (`charCodeAt` instead of `codePointAt`: the highlighters and the table and markdown scanners read UTF-16 code units on purpose, [ADR-0144](../decisions/0144-fenced-code-is-highlighted-by-an-in-house-lexical-scanner.md)), **5 × `S9382`** (an `await` in a loop: `seedFixtureRuns` and the test-support event writer persist in order, `createSlotSecretPort` asks the secrets one after another, the exit facts are written in order, and `followLogs` polls) and **1 × `S6582`** (`tokensEqual` in `history/change-probe.ts`: the suggested optional chain, `a?.x === b?.x`, would make two missing tokens equal, and the function says a missing token is never equal). They are not fixed and must not be "fixed". *Trigger:* someone with a SonarCloud token marks them "Won't fix" or "False positive" on `main`, where a pull request's marks do not reach (the status is per branch, see the note on `main`'s gate after earlier merges); no token is stored in the repository or by the assistant. *(info · apps/cli, packages/shared; `main`'s analysis of the merge commit `c17e9763` finished at 08:05Z with the gate OK, no bug, no vulnerability and 162 `S7758` open there)*

## PR #102 review (2026-11-24) — findings answered, refuted and deferred

> Three independent reviews of [PR #102](https://github.com/HodeTech/Relavium/pull/102) (`development`→`main`, head `a8b48018`, 418 files, 126 commits) and three security sittings on the fixes produced the findings. What was **fixed**, what was **refuted**, what was **registered** and what **needs the maintainer** is in the phase record's [PR #102 review corrections](phases/phase-2.6-conversational-authoring.md#pr-102-review-corrections--2026-11-24), with the commits; this section holds what stays **open**. The [Windows runbook](deferred-tasks.md#terminal-qualification) remains open. The ids are the reports’ own.

### Not built, though a document describes it

- [~] **The Defined tab has no workflow detail page ([ADR-0140](../decisions/0140-management-browsers-the-run-drill-down-and-the-durable-run-detail.md) §2).** `Enter` on a row says `No workflow detail yet. r runs it, x exports it, p pins it.` (`06014523`); the page (description, declared inputs with their type, required and secret marks, node count, the three latest runs) needs a bounded read of the workflow's detail and of its latest runs on the Defined port, and a page on the `tab-host` slot. The person cannot see a workflow's inputs before the launch form asks for them. *Trigger:* the maintainer asks for it, or the next change to the Defined tab. *(medium, UX · apps/cli/src/render/tui/tab-host-workflows.ts, `foldDefinedKey`; apps/cli/src/home/defined-port.ts; P1-6)*
- [~] **A strip row for an agent opens nothing ([ADR-0140](../decisions/0140-management-browsers-the-run-drill-down-and-the-durable-run-detail.md) §6 table: "An agent | the agent detail, if it is in the catalog").** The row stays a display row, and `↑`/`↓` skip it ([home.md](../reference/cli/home.md) says so). The Active tab's node boundaries for another process's run (§2) is the same kind of gap and has its own entry in the [step 4 section](#mvp-8-step-4-review-2026-11-23--round-1-closed-by-the-fixes-and-what-is-left-open). *Trigger:* the maintainer asks for it. ([MVP-11](phases/mvp-11.md) draws the strip's focus and its place under the prompt in Step 6, not what a row opens.) *(low, UX · apps/cli/src/render/tui/home-controller.ts and home-attention.ts; D1-2)*
- [~] **Scope and grants on launch confirmation.** The [confirmation](../../apps/cli/src/home/run-launch.ts#L934)
  now includes file scope and reference evidence. Decide whether a repository
  can widen `fs_scope` on a single Yes. When changing the summary, check which
  effective grants can be shown before launch and which require connecting to
  the MCP server. *(PR #102, maintainer decision)*

### Decisions the maintainer owes

[Closed findings](deferred-tasks-history.md#pr-102-decisions-and-catalog-limits--december-sweep) · See [local MCP approval withdrawal](deferred-tasks-history.md#reviews-and-permissions).

- [~] **The node page's whole-text scrub corrupts indented JSON where a header- or query-named member holds an object or an array** (`{"x-api-key":{"nested":"x"}}`): the page masks its emitted pretty-printed text once more as a whole after the member rule, which rewrites the serialization; the summary has no such pass (it masks leaf by leaf and by member). [home.md](../reference/cli/home.md) describes the second pass and two tests pin it. Removing it is a behaviour change to a documented guarantee. *Trigger:* the maintainer decides. *(low-medium · apps/cli/src/history/node-detail-model.ts, `buildOutputPreview`; P2 "Render"; **MAINTAINER DECISION**)*
- [~] **[ADR-0142](../decisions/0142-a-literal-search-is-linear-and-its-work-budget-charges-what-it-reads.md) was accepted without the separate security sitting it named while Proposed.** The ADR says so itself and records the maintainer's acceptance on the evidence under Verification; the per-line charge it calls the worst case is what a sitting would examine. *Trigger:* the maintainer asks for the sitting. *(low, process · docs/decisions/0142; **MAINTAINER DECISION**)*
- [~] **`--force` over an existing file whose id is declared by another file writes a second file with the same id** (P05-4): `import --force` of an agent named `old-name.agent.yaml` in a project that holds `reviewer.agent.yaml` with the same id; the next `export` or `run` of that id then fails loudly, and nothing is lost. The product choice is to replace the declaring file, refuse, or write the canonical name. Reported by the fix agent and the review; not probed again here. *Trigger:* the maintainer decides. *(low · apps/cli/src/authoring/authoring.ts; **MAINTAINER DECISION**)*

### Residuals of the fixes

- [~] **Forced-write residuals.** What the directory pin and the after-the-fact check (`75c87a44`, `2de9eefe`, `34151720`) do not do. (a) The pin **narrows** a race and does not close it: Node has no `openat` or `renameat` on a directory descriptor, every step names the directory again, and a second principal with write access to `.relavium/` who swaps the directory's name for a link fast enough can still place the temporary or the replaced file in the swapped-to directory (the second security sitting did it with `renamex_np` and `RENAME_SWAP` in a loop); there is an instant between a check and the next system call that no check reaches. (b) A temporary created in a directory that is swapped away afterwards stays there, an orphan its name no longer reaches. (c) The detection after the rename (the name must hold the file that was written, the directory must still be the approved one) **reports, and cannot undo**: the replacement has happened, and the person is told in fixed words (`The file may have been written to another directory, because the target directory was changed by something else while it was being written. Check where it went, then retry.`). (d) A write without `--force` is an exclusive create, one system call after its look; it was not seen to escape in 51,141 raced tries, and has no after-the-fact check. (e) **Windows is untested**: every link, FIFO and race test is skipped there; reparse points, a rename over an open file and the device names on the `wx` path have no evidence. *Trigger:* (a) to (d) Node gains directory-descriptor calls, or the native adapter takes the write; (e) the Windows filesystem step. *(low · apps/cli/src/process/forced-write.ts, apps/cli/src/authoring/authoring.ts, apps/cli/src/chat/export.ts; `75c87a44`, `2de9eefe`, `34151720`)*
- [~] **`list_directory` reports a FIFO, a socket or a device as `file`.** `DirEntry.type` has no fourth value, so the answer is a lie for those three. *Trigger:* the next change to `listOne`, or a fourth value in the entry type. *(low · apps/cli/src/engine/tool-host/fs.ts, `listOne`; packages/core/src/tools/types.ts)*
- [~] **`.git` is not pruned from `search_files` and `find_files`** (only `.git/config` and `config.worktree` are refused on read). Whether discovery should prune it is a policy question. *Trigger:* the maintainer decides, or a report of a search that walks a large `.git`. *(low · apps/cli/src/engine/tool-host/fs.ts)*
- [~] **`MEDIA_RESUME_REFUSALS.liveLease` ("That run is being continued by another process.") has no retry hint**, and the host reports it as a refusal with the typed reason `rejected` (P02a-3); the Home cannot say "try again". The change belongs in `run-core/resume-run.ts`, with the wording of [ADR-0139](../decisions/0139-a-workflow-run-is-hosted-inside-the-home.md) §3. *Trigger:* the next change to the media resume refusals. *(low · apps/cli/src/run-core/resume-run.ts)*
- [~] **`resumeRun` reads the project root with `statSync(projectRoot, { throwIfNoEntry: false })`**, which suppresses only a missing entry: an `EACCES` or an `ELOOP` on the recorded directory throws after a secret has been asked, where it should fall back to the resumer's working directory as a missing one does (the review reported exit 9). Not fixed in this round. *Trigger:* the next change to `resolveSaveToRoot` in `resume-run.ts`; the fix is a `try`/`catch` and a test for `EACCES`. *(low · apps/cli/src/run-core/resume-run.ts, `resolveSaveToRoot`, about line 107)*
- [~] **A degraded gate read is cached like a good one.** The Active tab keeps each paused run's gate count while its row has not moved and for up to one lease TTL (`parkEntryOf` in `active-source.ts`); an entry whose read failed (`count` undefined, shown as "gate state not read") is stored by the same rule, so one transient fault shows for up to a TTL. Read in the code; `06014523` did not change it. *Trigger:* a report, or the next change to `parkEntryOf`; the fix is not to cache a failed read. *(low-medium · apps/cli/src/history/active-source.ts; T07a-3)*
- [~] **M-E4: a read that races a consent-log append sees a torn last line, and the fold closes for one extra prompt.** Documented in [ADR-0084](../decisions/0084-consent-before-a-local-mcp-spawn.md)'s note of 2026-11-24 and in the reference: skipping a torn line is unsafe because it may be a tombstone. Nothing to fix. *(info · apps/cli/src/engine/mcp-consent.ts)*
- [~] **Two credential-name classifiers can drift.** `CREDENTIAL_MEMBER_NAMES` in `apps/cli/src/render/output-masking.ts` (an exact list for output members) and `SECRET_WORDS` in `packages/core/src/tools/bounding.ts` (which masks more, for example `password_hint` and `input_tokens`). They serve different surfaces and were not unified. *Trigger:* the next change to either list. *(low · both files; P1-14)*
- [~] **`stripTerminalControls` keeps ZWSP, U+2060 to U+2064, U+FEFF and the tag characters.** Deliberate (ZWJ and ZWNJ are kept for emoji and shaping, [security-review.md](../standards/security-review.md)), but an output can hide text with them. `ask_user` text already refuses them ([ADR-0132](../decisions/0132-the-model-can-ask-the-user-a-structured-question.md)). *Trigger:* the maintainer asks for a stricter floor. *(low · apps/cli/src/render/tui/chat-projection.ts)*
- [~] **`run_pins` has no `pinned_at` index and no CHECK on the ref shape, `PinList.truncated` is not shown, and a moved project directory orphans workflow pins** (they show as `? other project`). The History pin-cap sentence counts other projects' pins without listing them (P07b-4). Each needs a migration or a new screen, so none was done in this round. *Trigger:* the next migration, or a report. *(low · packages/db/src/run-pins.ts, packages/db/src/schema.ts; apps/cli/src/render/tui/tab-host-history.ts)*
- [~] **The table parser trims a cell's edges with `String.prototype.trim()`**, which also strips a no-break space (U+00A0) and an ideographic space (U+3000) that GFM keeps; so a table loses them at the edge of a cell before the layout runs, and [ADR-0143](../decisions/0143-a-wide-table-keeps-its-grid-and-records-are-the-last-resort.md) decision 6 ("nothing is dropped") is false there. Small: trim ASCII only, and check `stream.ts` for the same rule. *Trigger:* the next change to `parser.ts`. *(low · apps/cli/src/render/markdown/parser.ts, `cells`; P2 "Render")*
- [~] **`InMemoryRunStore.persistEvent`'s duplicate-sequence check is O(n)** (a test double; nothing in production uses it). *(info · packages/core/src/engine/execution-host.ts, `InMemoryRunStore`)*

### Test gaps and report items not addressed

- [~] **Test gaps not closed.** `Ctrl+C` and `Esc` reach the strip and sheet tests through `handleKey`, not the stdin path of `RootApp` (T08a-3); CJK and emoji are not in the strip and sheet tests (T08a-1/2); and no test swaps a FIFO in after the own-export check (the [parked entry](deferred-tasks-parked.md) was checked and stays open). *Trigger:* the next change to those tests. *(low · apps/cli/src/render/tui, apps/cli/src/process/owned-storage.ts)*
- [~] **Report items that no fix of this round addressed and that were not re-verified here.** From the 24-agent review: M-8 (an Alt or Option combination that arrives as `Esc b` cancels a form like one `Esc`), U01-3 (the gate and budget card's dwell is never tested with a non-zero duration), P07a-2 (a `CliError` description is swallowed when the Defined, Agents or Sessions read fails), P07a-3 (a synchronous whole-log fold when History or the node page opens; the same as R4-I in the [step 4 section](#mvp-8-step-4-review-2026-11-23--rounds-2-to-4-closed-by-the-fixes-and-what-is-left-open)), T08b-2 and T08b-3 (the pinned-row `r`/`x` mapping and "a secret reaches the run" tests do not exercise their subject). From the 12-stream review: the `/models` picker reaches about 32 rows at 80×24 (pre-existing), `defined-port`'s pin-count drift across processes, the outbox stamp is not in the change token so a held run can read stale for 60 s, a stale comment in `chat-ink.tsx` and `Ctrl+C` in the review view not clearing an armed state (both marked "needs confirmation" by the review), `terminalOutboxStamp` returning `'absent'` on Windows and `undefined` on POSIX (same mark), 14 duplicate test names and two `as unknown as` test doubles. From the 8-stream review: M-H2 (the `fetchPage` boundary `>` against `>=`), M-H3 (`modelsUsed` is capped before it is scrubbed), M-H4 (`unattributedMicrocents` also subtracts boundary-sourced cost), M-R1 (chord-token detection does not cross a line break), M-R2 (the records guard can force a short generated table to literal), M-C2 (`readHistory` accumulates a whole log), M-C3 (`releaseMcp()` answering false waits for ever), M-C5 (`resumeGateSecrets` tests `stdin instanceof Readable`) and M-E3 (an ASCII fold is not chunked, so a one-megabyte line blocks the event loop). Each is a claim of a report; none was probed. *Trigger:* a report, or the next change to the file it names. *(low to medium · the files named in the phase record's list)*
