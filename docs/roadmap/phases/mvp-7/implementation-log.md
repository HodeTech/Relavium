# MVP-7 implementation log

- **Period**: 2026-12-13 to 2026-12-15
- **Evidence**: [Integrated results, profile status and remaining qualification](results.md)
- **Scope**: [Phase plan](../mvp-7.md) and [qualification protocol](qualification.md)
- **Decisions**: [ADR-0217](../../../decisions/0217-bind-chat-network-access-to-the-reviewed-request.md), [ADR-0218](../../../decisions/0218-isolate-search-credentials-and-journal-account-tests.md), [ADR-0219](../../../decisions/0219-read-static-pages-as-bounded-live-evidence.md), [ADR-0224](../../../decisions/0224-review-built-in-web-requests-at-use.md), [ADR-0225](../../../decisions/0225-keep-web-evidence-at-the-turn-limit.md) and [ADR-0226](../../../decisions/0226-make-web-turn-limits-optional.md)

Earlier entries describe the build at each recorded revision. For current access,
start with [standard build validation](#standard-build-and-on-demand-research)
and [optional Web limits](#optional-web-limits). Empty profile tables, private
trials and Auto versions before 6 are historical.

## PR #107 merge checkpoint (2026-12-15)

[PR #107](https://github.com/HodeTech/Relavium/pull/107) merged `development`
into `main` at 11:49:54 UTC. The [merge commit](https://github.com/HodeTech/Relavium/commit/859cc1df51f6ac3918d8611643311c3ab650eaa7)
`859cc1df5` joins `7d0c44f0e` (PR #106) and `f8b6bb29c` (PR head).
Both the head and the merge have tree `f927e7ace`. The PR covered 259
commits and 466 files. **MVP-7 implementation is complete.** The merge includes the
review corrections. [Production qualification](qualification.md#exit-checklist)
and publication remain open.

### Completed in PR #107

- [x] Deliver G30 rows 13a–13c, operator HTTP policy, request review and
  withdrawal in Home and standalone chat. See the [permission rules](../../../reference/cli/command-permissions.md#interactive-network-actions).
- [x] Deliver account-free Exa MCP, optional personal Exa API search,
  bounded page reads, source inspection and [optional limits](../../../reference/cli/settings.md#web-limits).
  Both limits default to Off. Routine public research uses Auto acceptance
  version 6. Higher-risk requests can require a one-time decision.
- [x] Complete the network part of MVP-A21. Attachment, discovery, separate
  Auto grants, dispatch and withdrawal join the local MCP lifecycle from
  PR #106. Return the [integrated evidence](results.md#activation-and-handover)
  to MVP-9 V6 and V7.
- [x] Resolve the verified [review findings](pr-107-corrections.md) and
  verify the installed package. The PR also delivered website and deployment
  tooling changes and the [MVP-12 plan](../mvp-12.md).

### Verification by revision

| Revision | Evidence |
|---|---|
| `f8b6bb29c` | [CI](https://github.com/HodeTech/Relavium/actions/runs/49520664248) passed all 30 jobs on attempt two, including eight native profiles, four installed CLI consumers and source map controls. [Website validation](https://github.com/HodeTech/Relavium/actions/runs/49520669105) passed three jobs on attempt three and skipped publication. GitHub could not assign macOS arm64 runners on earlier attempts. |
| `61cd45143` | [Full Node 22](https://github.com/HodeTech/Relavium/actions/runs/49519438460) passed all four shards. [Confinement](https://github.com/HodeTech/Relavium/actions/runs/49519444706) passed six jobs after runner retries. The [only subsequent change](https://github.com/HodeTech/Relavium/compare/61cd45143...f8b6bb29c) was one line in the website browser test. |
| `859cc1df5` | The [SonarCloud gate](https://github.com/HodeTech/Relavium/runs/152509184467) passed. The [post-merge CI run](https://github.com/HodeTech/Relavium/actions/runs/49533270107) tracks this revision separately from the PR checks above. |

On macOS arm64 the workspace passed 47,468 tests with 96 skips and the
tools suite passed 1,225 tests during the `352d839ee` verification. The
[remaining changes](https://github.com/HodeTech/Relavium/compare/352d839ee...f8b6bb29c)
left CLI and package sources unchanged. A local installation of the GitHub
tarball built at `f8b6bb29c` verified all 385 files, bootstrap, the installed
command and ten smoke cases.
The [SonarCloud check](https://github.com/HodeTech/Relavium/runs/152462750926)
passed at the PR head with 319 maintainability findings, zero reported
bugs and zero reported vulnerabilities. This analysis covers the PR.
Existing dependency alerts and the [earlier provider label timeout](../../deferred-tasks.md#pr-107-provider-label-timeout)
remain separate follow-ups.

### Remaining work after PR #107

1. [PR #108](../mvp-9/implementation-log.md#pr-108-merge-checkpoint-2026-12-16)
   completed the MVP-9 packaged scope on `main`. Continue [Web qualification](results.md#what-remains-to-qualify).
   Repeat the fixed search trials for each route and language. Preserve
   the existing quality thresholds and the separate production gates.
2. Collect the [MVP-12 baseline](../mvp-12/verification.md#unit-0--capture-before-changing-behaviour)
   independently. Follow [D106](../../current.md#next-work--the-cli-mvp)
   for implementation and MVP-10 release work. The published CLI remains
   `0.1.1`.
3. **Completed 2026-12-16.** The [website host upgrade](../../../runbooks/deploy-website-to-hetzner.md#upgrade-an-existing-host-to-staged-previews)
   and [verification](../mvp-9/implementation-log.md#website-and-catalog-verification)
   followed PR #108. CLI publication remains with MVP-10.

## Independent search assessment · 2026-12-14

The [account-free follow-up](../../../analysis/account-free-search-2026-12-14.md) checked the public Exa and Parallel tool lists against the existing admission code and sampled two public technical lookups through Tavily. These are external observations. No backup pair met the product criteria. The assessment adds no recipient, adapter, permission, live activation or claim of passing ordered integration tests. Preserve ADR-0215. [MVP-12](../mvp-12/search-continuity.md) owns the display and conditional test plan. Keep this finding independent of the ongoing Web implementation.

## Baseline and document review

The starting development revision `b9cd41a5f` and PR #106 merge
`7d0c44f0e` have the same tree, `a0e4b2128`. The former added the design
documents. The concurrent documentation commit `a7595b0a5` records
that merge and leaves source unchanged. The [MVP-9 corrections](../mvp-9/pr-106-corrections.md) preserve
the existing network attachment gate. Local MCP testing and the previous
search pilot establish no new runtime grants.

Three independent design readings covered session admission, both chat
hosts and network MCP. They identified these integration requirements.

- Apply the [row 13a](../phase-2.5.5-hardening-and-remediation.md#proposed-implementation-increments)
  exclusion of internal names before normalization loses information.
  Preserve workflow comparisons. Pin one selection before any build
  effects and intersect even when a replacement fails.
- Require a private, measured review. Tool-wide reuse and public host
  previews cannot represent a one-call authorization. Filter runtime
  grants independently of persisted agent shape and recheck recipients
  even on continuations without a tool list.
- Preserve the original discovered tool identity across both attachment
  wrappers. Require authority at native admission for setup and invocation,
  including public connections. Check project withdrawal ahead of any
  operator fallback. Keep source evidence out of generic spill and export.

Two additional readers checked the policy decision against the previous
ADRs and the implementation. The revision distinguishes runtime provenance
from an authored copy, preserves independent project withdrawal, limits
unattended approval to Auto and separates a billable management test from
a tool call inside a turn. A setup test has no right to invent a session.

## Local trials before activation

On macOS arm64 with Node 22.23.1 the CLI's width measure counted all 15
text sketches in [Experience](experience.md) and [Network MCP](network-mcp.md)
at 65 cells or less. This checks sample copy only. Real frames, narrow
terminals, focus and the participant tasks still need the running flows.

An isolated parser comparison used `parse5-sax-parser` 8.0.1 with
`parse5` 8.1.1 and `entities` 9.0.0, installed outside the workspace
with scripts disabled. The trial production audit reported no known
advisory. Each input repeated one ASCII fragment to 262,144 bytes.
After two warmups, alternate the two runners over 30 pairs. Count all
text characters, consuming 8 KiB chunks for SAX and traversing the tree
iteratively. The CLI suite ran concurrently. These measurements select
a candidate for evaluation, with no new product dependency.

| Fragment | Text characters in both | SAX p50 / p95 / max ms | Tree p50 / p95 / max ms |
|---|---:|---:|---:|
| Heading, entity, paragraph and preformatted option | 131,076 | 5.81 / 7.28 / 7.87 | 7.10 / 8.08 / 11.96 |
| Escaped comparison with indented code | 118,504 | 5.86 / 6.52 / 6.57 | 7.66 / 8.49 / 8.76 |
| Unclosed bold element before a second heading | 118,291 | 7.02 / 8.05 / 9.57 | 14.01 / 15.36 / 17.27 |

Evaluate the streaming candidate first. Equal character counts do not
establish equivalent structure, excerpt quality or event-loop latency.
The [quality corpus](qualification.md#answer-and-extraction-quality)
and dependency decision precede HTML activation.

In a second isolated trial both parsers retained the annotated passage
in 30 synthetic documents and yielded no body text in ten empty or
excluded examples. This checks normalization and sample code indentation
before integration. It does not exercise the excerpt cutoff, renderer,
network response classification or model.

A depth counter alone rejected the repeated malformed fragment because
it counted the unclosed formatting tag in every paragraph. A bounded
stack that closes through the matching tag retained the passage and
stopped a nested fixture at level 129. Using the same paired method on
the first and third fragments above, yielding between 8 KiB writes
took 7.70 and 7.98 ms at p95. The longest synchronous write took 0.49 ms
across both, compared with 7.36 ms for one large write. Cancellation
after the first chunk stopped the next write. Recheck these results
with the actual extraction code and the event loop before activation.

## Implementation sequence

1. Land 13a in shared, core and the CLI forwarding boundary. Verify the
   global-only schema, exact comparisons, immutable targets and the
   post-prepare check. Keep positive dispatch disabled.
2. Apply the common private review and invocation policy to standalone
   chat (13b), then Home (13c). Verify real configuration, replacement
   failures, approval races, prompt handling and the no-grant controls.
3. Use the same permissions flow and revocable project store for page
   selections and search. Compare extraction on the annotated corpus
   before selecting an HTML dependency. Exercise both terminal layouts.
4. Qualify the network MCP path and guided projection in controlled
   sessions. Exercise keyed search independently. Verify exact recipients,
   withdrawal, charging, no fallback and source provenance in both hosts.
5. Run the [combined matrix](qualification.md#integration-matrix), local
   gates, resource trials, rollback and installed package checks. Return
   observed outcomes to MVP-9. Separate native, participant and live
   provider evidence from controlled fixtures.

Use fresh cumulative reviews and separate security review for each
increment. The session reviewer owns authority and effect ordering, the
surface reviewer owns both renderers and the independent security reviewer
owns egress, privacy and custody. Record corrections and retest before
acceptance. No release or PR is part of these local commits.

## Provider evidence and activation limits

The [hosted MCP documentation](https://exa.ai/docs/get-started/exa-mcp)
allows limited unauthenticated trials. The [API reference](https://exa.ai/docs/reference/search)
documents the separate keyed POST with highlights. The
[service terms](https://exa.ai/terms) cover input rights and constrain
use and distribution. Neither the [privacy notice](https://exa.ai/privacy-policy)
nor the [retention options](https://exa.ai/docs/reference/security)
establishes zero retention for a public lookup or an arbitrary personal
account. Use public phrases only in separately authorized trials.
For each route, verify applicable terms for terminal display, selected
model handoff, attribution, derived answers, saved citations and export.
Treat these as unresolved until there is affirmative evidence for that
use. Maintain one guided route, with no automatic backup.

No paid trial, representative user study or cross-platform qualification
is claimed. Keep each profile unavailable until its own checks pass.

## G30 row 13a

The global schema validates and normalizes the operator's DNS list.
The CLI classifies misplaced and invalid settings. The registry owns
the target and argument vector before approval, and forwards the same
target at the dispatch and command release boundaries. The model cannot
supply this callback. No chat reads the new field as a runtime grant in
this increment. Workflow comparisons remain unchanged.

- On the baseline five CLI cases exceeded their existing deadlines.
  The same five passed with two workers. No test limits were changed.
- The four focused suites first reported 59 failing cases. After the
  implementation and shared build all 119 passed. The additional registry
  suite passed 133 cases, including mutation of the caller's request and
  the target producer's storage during approval. A full run caught one
  older spy expecting the tool identifier alone. It now asserts the exact
  admitted path as well.
- The operator Settings inventory detected an unclassified field.
  The inventory now accounts for the global table and records its file-only
  status until the Web editor lands. A preference rewrite test confirms
  that saving a different setting preserves the validated domain list.
- Running the built CLI with `--json chat-list` in a temporary operator
  home accepted a mixed-case duplicate global domain. A forbidden internal
  name and an attempt to set the table in the project each returned
  `config_error` and exit 2 without the authored value or path.
- A local comparison of the shared admission result and the DB validated
  connection used injected DNS and a recording opener. Four DNS names
  (including punycode and a numeric label), two cases, two root-dot forms
  and six port spellings agreed on all 96 hosts, ports and original URLs.
  No external request was made.
- In a separate directory, loaded the previous shared schema from
  `a7595b0a5` and compared it with the candidate. For an empty table,
  empty array, duplicate pair and 128 entries, the older schema rejected
  the new table. Removing just the table restored acceptance by both
  versions with the original mode, Auto version and onboarding preference
  intact. This is a schema rehearsal. Installed upgrade and resume remain
  separate checks.
- A local upper-bound comparison placed the match last in 128 exact
  253-character names and used HTTPS port 8443. After five warmup batches,
  100 batches of 100 comparisons each took 0.081 ms median, 0.086 ms p95
  and 0.087 ms maximum per comparison by batch mean on the machine above.
  This measures the pure predicate only during the CLI suite.
- The focused V8 run passed 602 tests across 11 suites. In the diff
  against `a7595b0a5`, all 74 instrumented added lines and 59 of 60
  branches ran in shared content and config, core registry, CLI config
  loading and errors. The remaining branch guards a non-object top-level
  input in project setting detection. The TOML parser returns a table.
  This check excludes the forwarding wrapper and does not replace the
  package-wide coverage gates.
- The corrected workspace run passed lint, typechecking and tests
  (28/28 tasks, 24 cached, 46,488 tests passed and 96 skipped).
  The CLI ran uncached with 11 workers. All seven builds passed.
  The engine dependency check, import fence and bundle closure passed.

### Row 13a review

The first cumulative review covered `a7595b0a5..1905bb11b`. The engine
reader found two one-argument call examples left in the canonical tool
reference. Both now match the exported type. The CLI reader reproduced
a recovery problem. Removing only the setting from a project file leaves
a forbidden empty table. The diagnostic now asks for the entire table to
be removed. Both new tests failed before correction, then the 88 targeted
cases passed. The separate config-trust and egress sitting reported no
finding in this scope. Activation and the later host sitting remain open.

The corrected build passed 28 workspace tasks and seven builds with
33,311 CLI tests passing and 83 skipped. In the compiled CLI an empty
project table produced the new instruction with exit 2. Removing the
table restored exit 0 in the same temporary home.

At `e47cfca2f` two further cumulative rounds were clean. Three fresh
reviewers covered the engine, the operator configuration and the shared
policy. Two more independently checked the operator experience and the
contract. The checks included 480 authority comparisons, six valid and
six invalid TOML inputs and 343 focused tests.

## Standalone chat and the private review (13b)

One invocation pins its global file and upper bound. The CLI reads that
policy before building a new host, retaining removals even when project
validation or a later step fails. An unreadable selection suspends access.
Startup mode, availability and the live permission remain separate. The
one-shot entry points get no additional authority.

For this increment the positive path requires a controlled tool host.
The installed CLI at that step had no newly enabled HTTP transport. [Standard build validation](#standard-build-and-on-demand-research) superseded this restriction. The private
[approval view](../../../reference/cli/chat-session.md#authored-http-review)
uses the existing inspection screen and host acknowledgement. The
[registry](../../../reference/shared-core/tool-registry.md#proposed-wave-3-http-authority-and-secret-provenance)
freezes the parsed HTTP arguments, including the headers, and keeps the
local disclosure out of public tool events. A result can go to the
reviewed model plan. Removals take effect at the next admission. A
recipient change stops further delivery without replaying a send.

- Two standalone interactive tests drove fresh and resumed sessions
  through clear and model replacement. Seven controlled host cases
  exercised approval, rejection, removal, suspension, recipient drift
  and the two sides of dispatch. Revocation after prepare discarded
  the pending effect. A change after sending produced just one send
  and no second model request.
- The live review includes the effective URL, host and port, method,
  effects, recipients, explicit headers and body. The registry test
  used an 80,000-character response with a marker, checking the result
  in memory, the spill port, the event stream and the effect receipt.
- The first workspace pass exposed outdated Auto assumptions in the
  standalone, Home and mode-effect tests. The mode popup now states the
  restriction and keeps the existing height at 80 columns.
- The first terminal trial called an HTTP review a file diff. After
  separating the fields and changing the legend, all 16 combinations
  passed in Ink with controlled terminal streams. These covered Home
  and standalone, 80 × 24 and 100 × 30, colour on and off and both
  alternate and inline screens. Two persistent host tests also page
  through the request and allow it once. A second set of 16 checks
  used a short GET. All fields fit on the card, Ctrl+G had no effect
  and Ctrl+Y allowed the request once. No live service was contacted.

### Local disclosure timing

Used the Ink host fixture with a synthetic monochrome alternate terminal,
an active chat, one warmup pair and 30 alternating pairs per host. A
GET to `docs.example:9443` carried 360 short repeated query fields
(about 3.6 KiB). The earlier continuous token fixture was refused before
display by secret screening. The workspace tests ran concurrently.

Counted from local disclosure construction to the first output frame
with the denial controls, then from `v` to the first full view frame,
polling at 1 ms. Denial measures input to the resolved decision.
These observations exclude deliberate consent dwell, terminal emulator
paint, network and model time. Each cell gives median / p95 / max in ms.

| Host and columns × rows | Card | Full view | Deny |
|---|---:|---:|---:|
| Standalone 80 × 24 | 10.04 / 13.29 / 14.90 | 6.87 / 8.87 / 11.63 | 1.98 / 3.44 / 3.99 |
| Standalone 100 × 30 | 14.09 / 17.07 / 18.30 | 9.07 / 11.86 / 12.07 | 2.42 / 3.33 / 3.38 |
| Home 80 × 24 | 8.16 / 9.56 / 9.72 | 7.71 / 8.89 / 9.68 | 1.54 / 1.98 / 2.01 |
| Home 100 × 30 | 10.52 / 11.68 / 11.79 | 9.16 / 10.44 / 10.85 | 1.64 / 1.99 / 2.14 |

### Additional controls

- In a separate copy of the session fixture, eight cases produced zero
  sends and no pending card. They covered an unlisted host, an empty
  ceiling, a stale recipient, a custom endpoint, Plan, a missing
  confirmer, a secret-shaped query and user information in the URL.
- A second isolated matrix exercised the primary and first fallback
  independently. All 12 checks passed for unavailable, tool-incompatible,
  unofficial, changed, withdrawn and current endpoints. The disclosure
  named both recipients. A change after admission withheld delivery.
- Scoped V8 coverage passed 881 cases with one skip across 16 suites.
  All 51 instrumented lines and 23 branches of `chat-http.ts` ran.
  In `http-review.ts` 162 lines and 61 of 69 branches ran. The CLI
  consumes compiled core. A separate run against the core source
  exercised all eight selected session-host cases, including the
  post-send handoff check. The focused runs omit some stale construction
  cleanup, error paths and unrelated tool branches. They do not replace
  the full workspace coverage run.
- The startup confirmation test also required the plain-language warning
  that edits and commands run unasked. Restoring that warning beside the
  exception for authored HTTP kept all 93 mode and confirmation tests
  green.
- The corrected workspace passed 28 of 28 lint, typecheck and test
  tasks (24 cached) and all seven builds. The CLI ran uncached with
  13 workers, 33,345 passes and 83 skips. Formatting, changed links
  and diff checks passed.

### Row 13b review and corrections

At `ceb3f4331` the engine and terminal reviewers and the separate
configuration and egress reviewer withheld acceptance. Four regression
cases reproduced the original send after cancellation and stale card
problems before the first correction.

| Observation | Correction and evidence |
|---|---|
| Stopping a turn during effect preparation still entered the POST transport. | Recheck cancellation before admission inside the discard boundary. The core test observes prepare and discard, with no admission. The chat test checks zero sends and one discard. |
| A changed model destination could receive the arguments of a refused GET. A completed POST lost the explanation for withheld delivery. | Inspect the actual request history before each handoff, including refusals. Use a host-authored reason for a withheld result. A GET and a POST with changed recipients make only their first model request. |
| A failed POST with an unknown outcome suggested resending. | Classify a reviewed write that fails after dispatch as needing attention. The failing transport case makes one call and ends with `effect_needs_attention`. |
| The selected global file could switch startup mode from Ask to Auto while a resume was opening the store. | Capture both initial ceilings before opening history. An intervening preference change refuses the build before the resumed host starts. |
| An open card survived suspension or withdrawal. An incomplete model resolver could stand in for a current recipient. | Invalidate the pending review on loss of authority. Restoration leaves the previous approval closed. Require positive freshness and endpoint identity for each recipient, including fallbacks. |
| Ink trimmed a space at a wrapped row boundary. Two bodies with different data could look identical. | Move those spaces to the next row with an explicit marker. Both rendered hosts distinguish the bodies with a wide character beside the boundary. Correct the Auto text and print-mode exclusions in the two CLI references. |

The 17 targeted regressions and controls passed across five suites.
The full type check subsequently caught two incomplete test fixtures.
They now supply the fallback attempt count and the presentation
acknowledgement required by the production types.
After correcting the fixtures, all 28 workspace tasks and all seven
builds passed. The uncached CLI suite passed 33,352 cases with 83 skips.
The import fence and the bundle closure check passed.

### Row 13b second review and corrections

The second cumulative round at `e07a16d9c` extended the tests through
model selection, interrupted history, export, keyboard input and rendering.
Eleven targeted cases failed across three focused runs before correction.

- Recheck the actual model plan by ordered occurrence, binding, supported
  protocol and model-specific streaming tool capability. A replacement
  binding can keep the same URL. A live-translation fallback failed the
  normal capability check and must also be excluded here.
- Check delivery before credential resolution and at provider admission.
  A successful network operation followed by withheld results retains
  a failed handoff instead of a tool denial. The regression makes key
  resolution refuse the changed binding, checks the interruption and
  requires advice against resending.
- An absent HTTP capability still discards the prepared claim and
  reports a capability gap. A transport that starts and fails retains
  the ambiguous outcome. A separate export test strips legacy Web byte
  counts in completed and unfinished exchanges, preserving ordinary
  calls alongside them.
- The reviewer reproduced a held Ctrl+Y approving a replacement in
  both rendered hosts. Ignore reported repeats and releases on grants.
  Restart the ordinary lockout on external invalidation. Tests exercise
  both a replacement and a repeated press during the same card.
- At 74 columns by 12 content rows, 3,500 consecutive spaces in a POST
  once required 287 pages. The corrected view shows one exact count in
  one page. The full destination and effect remain visible on later
  pages. The first frame names the count when several models can
  receive the result. Both rendered hosts exercise a long destination.

In 16 additional mounted cases the 253-character hostname and port
65535 passed at 80 × 24 and 100 × 30 in both hosts, both render modes
and both colour settings. The shortened summary withheld approval.
The full view disclosed the complete destination and the effect.

A rehearsal with a private temporary home found that the earlier
[rollback instructions](../../../reference/contracts/config-spec.md#proposed-wave-3-chat-policy-and-preferences)
would have removed a supported preference. With the new table present,
the baseline rejected `chat-list` with `config_error` and exit 2. After
backup and removal of only that table, both builds listed sessions
and reached the expected missing-session refusal on resume. Both
preserved the other three preferences and the comment byte for byte.
The offline guard observed no keyring or network operation in that trial.

For a populated session, seeded a temporary database with a scripted
one-turn chat, then used the actual CLI bundles with the offline guard
on 80 × 24 pseudo-terminals. The first harness grouped the exit keys
and required forced teardown, so it did not count as a clean exit.
With separate keys each version restored the synthetic answer, showed
one prior turn and returned the normal chat-ended code 4. The existing
first mode hint rewrote comments and ordering with its warning. With
that hint already acknowledged, both versions preserved the file byte
for byte. Each pair made 20 blocked keyring probes and no network calls.

The first workspace check caught a key type without event information.
The approval readers now use the existing `ChordKey` type. After that
change all 28 workspace checks and seven builds passed. The CLI passed
33,361 tests with 83 skipped.

### Home process comparison before Home integration

Compared the baseline built from `a7595b0a5` with the bundle at
`e07a16d9c`. Started a fresh CLI process per observation with 80 × 24
pseudo-terminals, colour off and a new temporary home. Alternated
order in 30 pairs per scenario. Measured elapsed time from spawn to
the first Home heading. The CLI's offline guard intercepted keyring
construction and prohibited network operations. Every process exited
with code 0. No network operation was attempted. Both versions made
the same number of blocked keyring probes per launch.

| State | Baseline p50 / p95 / max ms | Candidate p50 / p95 / max ms | Paired difference p50 / p95 / max ms | Probes per process |
|---|---:|---:|---:|---:|
| Empty | 644.25 / 656.05 / 662.70 | 642.59 / 660.21 / 672.42 | −0.56 / 26.59 / 35.98 | 12 |
| Saved Ask and setup skipped | 641.81 / 692.05 / 718.39 | 645.38 / 672.94 / 686.46 | −2.43 / 31.63 / 44.65 | 4 |

This is a first-frame comparison. It excludes time to effective keyboard
input and does not qualify the integrated Home with a populated profile.

### Row 13b third review and corrections

At `0ecaf56b0`, three new reviewers exercised recovery, conditional
delivery, approval and confidentiality. Nine session and input cases
failed before correction. Both new status checks also failed. After
correction all 21 focused cases passed, followed by 1,182 cases across
11 related suites and all 20 lint and type checks.

- A transport abort while the caller is live leaves a dispatched POST
  uncertain. Keep the journal outcome and require inspection. After a
  completed call, authentication and content failures preserve their own
  classification and warn about repeated effects. Delivery checks apply
  to each new attempt. A binding change after a model received the
  result cannot establish that delivery was prevented.
- A blocked disclosure or invalidation ends the turn. Withdrawing and
  suspending access while a card waits each produced a single model
  request and zero HTTP sends. The same held for a blocked query. An
  ordinary refusal still allowed the model to continue.
- Legacy repeats after a refused early Ctrl+Y restart the lockout.
  Searching inside the destination keeps the method visible. The
  approval legend identifies the one-call scope. Full inspection shows
  the byte range of the displayed values and the next gap.
- In two projection trials, seven text patterns at three widths (80,
  100 and 120 columns) and three heights (24, 30 and 40 rows) gave 129
  full-view frames per trial. Progress agreed with the inspection lock
  on forward traversal from the top and reverse traversal following a
  card. An earlier synthetic trial skipped the title and began on the
  last page without showing any frame at the top, at only eight rows.
  It reported the title gap even when the payload was inspected. This
  is outside the supported terminal dimensions and entry sequence.
- An offline lifecycle probe at the reviewed revision opened 100
  approvals, 100 invalidations and 100 cancellations with a two-model
  plan. No subscription or caller abort listener remained. The active
  resource counts before and after matched. This probe covers the
  review wrapper alone. It does not qualify idle Home memory.

All 28 workspace checks and seven builds passed. The core suite passed
6,524 cases with one skip and the CLI passed 33,368 with 83 skips.

### Row 13b fourth review and corrections

The three reviewers at `ea2876c99` found four issues. All seven new
regressions failed as expected and all 24 selected tests then passed.

- When a blocked query also had an unknown field or failed journal
  projection, generic argument correction could send it back to the
  model. End the turn before that continuation. Both cases made one
  model request and zero HTTP sends. A user decline can still continue.
- Two readers independently reproduced a stale fallback key lookup
  after a completed POST and a 429. Check the current recipients before
  each attempt's lookup. The test confirmed two model calls, one POST,
  no stale key lookup and a withheld-delivery warning.
- Ink can classify untagged CSI-u repeats as presses. Restart the wait
  indicator on a refused network grant even with this encoding. Explain
  how to release the keys without assuming a previous answer. In both
  mounted hosts the raw control byte and the CSI-u form waited until
  the last refused press aged out. A subsequent deliberate press worked.

All 28 workspace checks and seven builds passed. The CLI passed
33,375 tests with 83 skipped. Formatting and changed links passed.

### Row 13b fifth review and corrections

At `4d0acc680` the policy sitting found no remaining issue. The engine
and surface reviewers reproduced two further boundaries. Five new
regressions failed and all 31 focused tests passed after correction.

- Both terminals interpreted the first repeat of Ctrl+Y held before
  the card as an answer at 1,700 ms. Carry that chord's time through
  the shared input history. The mounted tests show the card 250 ms
  after the press, check both encodings and exercise release and retry.
- A final native binding refusal can still occur after request admission.
  Use dispatch evidence from the current attempt. With an offline native
  adapter, changing the recipient before lookup or at the final binding
  check produced one model send and the withheld-delivery warning.
  A provider authentication failure after delivery retained its class
  and counted two sends. Every scenario performed one simulated write.

All 28 workspace checks and seven builds passed. Core passed 6,527
tests with one skipped and the CLI passed 33,379 with 83 skipped.

### Row 13b sixth review and corrections

The independent config and egress sitting at `d5ac36dd2` passed with
offline controls for changed fallback identity, removal despite a failed
project read, suspension and recovery. Two other reviewers reproduced
cross-state errors. Nine new cases failed before correction. All 42
focused cases then passed.

- Match tool results to outstanding Web calls within one model response.
  A later file read can reuse an earlier identifier. The native fixture
  distinguishes a refused request from an actual completed write with
  that same identifier, and includes a distinct-identifier control.
- Carry the previous Ctrl+Y time when a search or denial field closes.
  Both hosts and both encodings now refuse a repeat after 1,700 ms in
  each case. The mounted controls still accept a later deliberate answer.

The final assertion uses the complete expected warning after lint
rejected an untyped matcher. All 28 checks and seven builds passed.
Core passed 6,530 tests with one skipped and CLI passed 33,387 with 83 skipped.

### Row 13b seventh review and corrections

At `d42e04fc0` the mounted review crossed nine pages on each 80 × 24
host and accepted one deliberate answer. Two independent reviewers
reproduced an account-only change and loss of config repair details.

- With the destination URL unchanged, the last credential check refused
  a replacement account. The offline native test failed on the generic
  error after one simulated POST. Mark only the chain's local binding
  refusal and preserve the completed-request warning. A provider-supplied
  code alone cannot make this claim.
- Keep the known setting and schema bound or the TOML position on
  initial load and refresh. Drop paths, causes, unknown names and values.
  A failed refresh still suspends the live authority.
- A prose step could inherit a saved Web grant through an omitted tool
  list. Emit an empty list there and preserve the saved agent for review.
  Explicitly exercised workflow tools keep their own step list.

The focused run passed 65 cases. Type checking caught a test treating
all workflow agent entries as inline definitions. Compare the complete
preserved definition in that test.

All 28 workspace checks and seven builds passed. Core passed 6,533
tests with one skipped and CLI passed 33,390 with 83 skipped. Six offline
built CLI checks covered `chat` and `chat resume` with a numeric bound,
bad TOML and an unknown field. All exited 2 with the intended diagnostic
and no path, unknown name or raw value.

### Row 13b eighth review and corrections

At `79f4f7580`, 30 offline engine controls plus hostname comparisons
covered HTTP dispositions, handoff timing and export round trips.
The independent security sitting passed 134 focused tests. The CLI
reviewer checked 24 display cases across 228 projected frames and
identified incomplete config diagnostics. Three regression cases failed
before correction. All 40 config tests then passed.

Follow the global schema through optional fields, refinements, arrays
and declared object keys. Keep numeric field bounds on both sides of the
MCP connection timeout range. Stop at operator-named records and unknown
fields. Preserve the fixed size cap and regular-file guidance. The
session dependency comments now identify their respective callbacks.

The first workspace run exposed a Node 22 strip-only syntax error in
the new error constructor. Moving the property to an explicit field
restored all 67 subprocess checks. The repeat passed 28 workspace
checks and seven builds, including 33,394 CLI tests with 83 skipped.
Twenty built CLI trials checked the two chat entry points offline.

### Row 13b independent closing rounds

Two cumulative reviews of `c8fa891e1` passed after the corrections.
The first combined 324 tests across nine suites with isolated config
probes and 30 terminal scenarios across 141 projected frames at three
sizes. It identified a pre-existing inconsistency on the two standalone
post-setup reloads. These join the Home refresh path in row 13c.
The second covered 48 cases across 281 frames, seven offline native
handoffs, 28 HTTP dispositions, 96 hostname comparisons and two export
round trips. Separate policy review and the local checks above cover
the controlled path. Live network qualification remains separate.

## Home and global permissions (13c)

The [Home driver](../../../../apps/cli/src/home/drive-home.tsx) takes
the initial selection before provisioning. Fresh, agent-bound and
replacement builds recheck it before a key probe. A resume checks again
after restoring display history. The [controller](../../../../apps/cli/src/render/tui/home-controller.ts)
checks candidate identity at publication and across writer drain.
The one-use model choice is consumed on successful activation.
A failed replacement leaves the old session subject to the same live
narrowing rule. Standalone setup now uses that reload on both entry paths.

The [Web access child](../../../reference/cli/chat-session.md#global-http-allowance)
shares the permissions host on all three surfaces. The input draft
stays outside observable frames. Only the canonical name reaches the
review. The existing revision-aware writer validates the exact set and
checks the operator claim at publication. A published removal narrows
the invocation before any follow-up read. Batch edits are all or
nothing. The page and search controls have their own qualification.

### Local controls

- Mounted Home, with and without an invocation owner. An older clear
  finished after the newer build failed. It did not start or replace
  the active session. The remaining domain survived a transient read
  failure and a validated removal stayed removed through recovery.
- A saved authored agent requested a POST to a non-default HTTPS port
  on a mounted Home. A scripted recipient and injected transport
  counted one send on approval and zero after withdrawal or suspension
  during a pending review. Both negative cases cleared the card.
- The popup controls used the actual writer, plus independent checks
  for an interrupted review, an unread page, repeated confirmation,
  masked paste, invalid links, a final symlink, a stale revision and a
  directory-sync warning. The warning case used a simulated result.
- On macOS a guarded 80 × 24 PTY first revealed that the native
  permission adapter had to be loaded before a save. A repeat using
  the built CLI, a private temporary home and blocked keychain and
  network operations saved only the canonical host and preserved
  preferences. Inline mode created a fresh global file.

The first workspace run identified a changed help wrap and the missing
fixed label for the standard global file. Regenerating the legend and
reviewing the diff confirmed the four shorter help states. A standard
file TOML fault again uses the fixed home-relative label. The three
new downgrade assertions ran against the previous warning in that same
in-flight run. All 30 focused cases passed on the updated sources.
A fresh full run passed 28 checks and seven builds. CLI passed 33,419
tests with 83 skipped. Changed links, formatting, diff and Node strip-only
syntax checks passed.

### Home review and corrections

Three independent readers at `af9ccffc0` checked lifecycle, both
renderers and the separate config and egress policy. The policy review
passed 29 focused checks but found an incorrect suspension report,
also reproduced in the lifecycle review. Six new regression tests
failed on the original changes.

- Report the live suspension state separately from a project read
  failure. Keep the specific safe repair, including project placement.
  Report a failed in-chat resume on the notification channel visible
  after the frame closes. Keep the old session.
- Explain invalid or oversized input inside the private entry step.
  Clear that explanation on retry or exit. A rejected save chord
  gives feedback. A cancelled review or a duplicate check now reads
  current state before reporting the old domain.
- Keep the network and history shortcuts in the permissions body.
  Reserve width for each domain's status and wrap the long selection.
  The 80 × 24 overlay and replacement projections passed with a
  populated chat, a recent decision and a long DNS name.

Using the earlier first-frame procedure with the integrated Home at
`af9ccffc0`, all 120 processes exited successfully with no network
operation. These are heading times, before measuring usable keyboard
input. The paired p95 differences were below 100 ms in both tests.

| State | Baseline p50 / p95 / max ms | Candidate p50 / p95 / max ms | Paired difference p50 / p95 / max ms | Probes per process |
|---|---:|---:|---:|---:|
| Empty | 642.66 / 679.69 / 681.80 | 642.18 / 660.75 / 673.59 | −0.48 / 29.78 / 62.74 | 12 |
| Saved Ask and setup skipped | 638.66 / 653.37 / 653.50 | 639.36 / 657.77 / 666.87 | 2.35 / 25.22 / 27.21 | 4 |

In a guarded PTY, start the built permissions command with an isolated
home and 128 synthetic domains. Measure from writing `w` until the first
domain reaches the PTY. Return to permissions between visits. Timing
includes concurrent test load and excludes the opening key guard.
Both processes exited normally, with no network operation.

| Cells | First visit ms | Next 30 visits p50 / p95 / max ms |
|---|---:|---:|
| 80 × 24 | 97.16 | 11.31 / 13.18 / 14.84 |
| 100 × 30 | 37.31 | 11.93 / 15.13 / 15.46 |

An earlier 100 × 30 run exited 9 as the workspace CLI build replaced
its output. The first isolated copy lacked migrations and failed at
startup. The table uses a fixed copy including migrations for both
sizes. These trials cover one local filesystem and no MCP servers.

The full suite identified four hand-written key hints. Use the shared
legend builder for in-body shortcuts and leave the confirmation guard's
live key state to the popup. All 86 targeted tests passed. The rerun
passed 28 workspace tasks (CLI 33,426 passed, 83 skipped) and seven
builds.

On this revision the same 30 warm visits measured 9.63 / 12.26 / 12.74 ms
at 80 × 24 and 10.93 / 14.81 / 14.94 ms at 100 × 30. The respective first
visits took 107.12 and 31.54 ms to the first domain. To distinguish
feedback from content, start 30 more processes per size in alternating
order. After the initial permissions frame settles, measure the first
Web frame (loading text, heading or first domain) and the first domain
from the same key. All 60 exited normally under the offline guard.

| Cells | First feedback p50 / p95 / max ms | First domain p50 / p95 / max ms |
|---|---:|---:|
| 80 × 24 | 7.19 / 8.73 / 9.53 | 28.99 / 32.79 / 34.98 |
| 100 × 30 | 8.48 / 10.15 / 10.71 | 33.53 / 36.90 / 38.92 |

### Second Home review and corrections

At `0ee4a2a3d` the independent policy sitting passed 84 selected checks
in seven files. The surface pass covered 24 scenarios with 336 key
transitions using local ports. The lifecycle review showed that two
interrupts during a pending clear could start a second clear. A failed
retry left an ended session in front of the user. Five regression
controls failed before the correction.

- A terminal cancellation now supersedes the requested swap. Signal
  the pending owner, reject a cancelled candidate before persistence
  or start and refuse late publication. Exercise two real interrupt
  gestures with and without invocation ownership, invalid settings,
  a late builder and a working next chat.
- The existing native reservation test expected a second automatic
  replacement after those interrupts. That conflicts with
  [ADR-0115](../../../decisions/0115-one-interrupt-keymap-for-the-interactive-cli.md#1-ctrlc-by-state).
  Require the return to Home, count both resources of the pending
  replacement and start the second chat deliberately. Both native
  processes must still coexist. The late completion can retire only its
  own process. The revised control passed independently.
- On a failed in-chat resume announce a project or workspace repair
  without echoing the parser input. Keep one compatibility notice per
  refresh in the shared mode control. Bound the early-confirmation
  notification to the narrow terminal and distinguish it from unread
  pages. The 25 editor checks passed. The Home and command references
  now describe the controls when there are no command rows.

### Repeated visits to Web access

In one protected 80 × 24 PTY with 128 domains, open the child and
return to permissions 100 times. With an unset `NODE_ENV`, heap use
after collection continued to grow. Two snapshots identified timing
entries and their retained metadata. Repeat with two explicit V8
collections at rest every ten visits, counting measures and active
resources in the synthetic process. Memory figures are MiB of heap in
use after collection. A measurement interval was unreferenced.

| CLI and renderer | At open | 10 visits | 100 visits | Measures after 100 |
|---|---:|---:|---:|---:|
| Before, inherited default | 50.77 | 53.80 | 66.97 | 16,609 |
| Before, explicit production | 50.20 | 51.66 | 52.48 | 0 |
| After, inherited default | 50.23 | 51.62 | 52.47 | 0 |

React's development renderer accumulated profiling entries. For native
interactive Home and chat, load the renderer under its production
profile if the operator did not set one. Restore the environment
before dispatch, including on failure. The final process verified the
unset environment at each sample and held three terminal handles with
no additional active resources. From visits 10 to 100 the retained
heap increased by 0.85 MiB. This is one instrumented process per row,
not an idle-RSS distribution or a result for the full Web journey.
The final CLI also passed the guarded save exercise on both renderers.

The initial implementation attached the renderer import to the generic
I/O module. The substrate graph test rejected the new dependency.
Assemble this optional preparation in the executable entry instead.
On the revised entry 123 focused tests, the 226-output bundle closure
and the compiled bootstrap checks passed. The repeated visit test
measured 4.61 / 6.48 / 104.22 ms to the first domain over 100 visits
including the first visit. The startup and test jobs ran concurrently.

On the corrected tree all 28 workspace checks and seven builds passed.
The CLI passed 33,437 tests with 83 skipped, including all 125 Home
driver cases. Changed-file formatting, links, anchors, strip-only syntax
and diff checks passed.

### Third Home review and corrections

At `785996fd7` the separate policy review passed 64 checks. The surface
reader checked 48 projections and reproduced an inconsistent removal
through the batch port. The lifecycle reader ran 11 controls and
reproduced an idle resumed chat that could not change mode.

- Use the writer's frozen set of canonical names for live withdrawal.
  Removing a mixed-case name with a final dot and a second name now
  retires both before a refresh. Restoring the file cannot revive either.
- On terminal cancellation release the active swap gate and track
  cleanup separately. Resume before the cancelled builder settles.
  Shift+Tab changes the new chat to Plan and the late result cannot
  replace it. Forward cancellation to discovery even where the embedder
  supplies no owner. Shutdown still waits for disposal of a late result.
- The batch control and both ownership variants failed before these
  corrections and passed afterwards. The additional shutdown control
  needed a live initial session in its fixture. Once it stopped only on
  the first command, both shutdown controls passed.

### Keyboard readiness

Repeat the 80 × 24 process comparison at `785996fd7` against
`a7595b0a5`, now measuring from spawn to the first typed text in
the composer. After seeing the heading, wait until the PTY disables
canonical input and echo. This avoids mistaking the terminal's own
echo for the renderer. In the empty profile dismiss initial setup
and allow 70 ms for Escape before typing. Send a fixed eight-character
probe without submitting it. Clear it before exit. All 120 launches
exited with code 0 under the offline guard. The blocked keyring probe
counts matched, with zero network operations.

| 30 alternating pairs per state | Baseline p50 / p95 / max ms | Candidate p50 / p95 / max ms | Paired difference p50 / p95 / max ms | Probes per process |
|---|---:|---:|---:|---:|
| Empty | 760.47 / 789.93 / 799.72 | 759.04 / 798.24 / 825.44 | −3.76 / 22.27 / 67.56 | 12 |
| Saved Ask and setup skipped | 674.36 / 717.29 / 718.97 | 673.49 / 714.70 / 716.34 | −3.11 / 19.41 / 20.02 | 4 |

Both paired p95 differences met the 100 ms target for these profiles.
The local fixture does not cover populated MCP and provider catalogs.

After the third corrections all 28 workspace tasks and seven builds
passed. The CLI passed 33,441 tests with 83 skipped. Changed-file
formatting, links, anchors, strip-only syntax and diff checks passed.

### Fourth Home review and corrections

At `26e036e08` the separate policy reviewer ran 86 controls. This
reader and the lifecycle reviewer both found that ending a chat
during a model change could still open the replacement's MCP client.
The lifecycle reviewer ran 16 existing checks and reproduced the late
open with a real session writer claim and an offline client. With a
store without the claim, the late result could also overwrite the
saved model. The surface reader projected 2,016 frames in 144 scenarios
and found two clipped messages at the terminal floor.

- Give both clear and model switch an abort signal through discovery,
  persistence and publication. A first interrupt stops the replacement
  and keeps the old chat. A second closes it. The four regression
  cases cover both ownership modes and a real writer claim versus a
  store without one. Hold consent or the completed builder until after
  Home returns. Assert no new client opens after cancellation and the
  original model remains in history. Single-interrupt checks submit
  another turn on the original chat.
- Applying the same signal lifetime to a successful resume initially
  broke 14 tests. The picker ends its own work on close, before adoption.
  Keep that cancellation check inside the picker. The controller owns
  the model switch through publication. The corrected focused suites
  passed 200 checks plus the two single-interrupt cases.
- A size-limit refusal and a disk-sync warning lost part of their text
  at 80 columns. Test the rendered notice with the exit key present in
  both placements. The tests first reproduced both cutoffs. The shorter
  sentences and the other repair messages fit.

A focused V8 run across 12 suites passed 341 checks. It covered 299/314
lines and 88/102 branches in the Web editor, 70/70 and 26/27 in the
invocation ceiling and 15/16 and 7/7 in renderer preparation. These
numbers describe that test selection only. They do not establish the
separate repository coverage gates.

The corrected workspace passed 28 checks and seven builds, including
33,453 passing CLI tests with 83 skipped. Changed-file formatting,
links, anchors, strip-only syntax and diff checks passed.

### Fifth Home review and corrections

At `abf3784db` the independent lifecycle pass ran 39 checks and the
separate policy sitting ran 79. Neither found a material gap. The
surface reviewer ran 144 scenarios with 1,776 successful assertions
and separately demonstrated a missed restart notice when a new domain
was off the first page.

Use the same fixed restart sentence in the chat and the Web list.
The list keeps it visible across pages while any saved name is outside
the effective set. It coexists with a save or sync notice. Both layout
tests failed before the correction. All 72 selected checks passed after
it. In a guarded PTY, open the permissions command with 127 domains,
change the file externally to add the last domain and press `r`.
The restart message reached the first page in all four runs (80 × 24
and 100 × 30, alternate screen and inline). Each process exited 0
without network activity.

The rerun passed all 28 workspace checks and seven builds. CLI passed
33,455 tests with 83 skipped. Formatting, links, anchors, strip-only
syntax and diff checks passed for the changed files.

### Sixth Home review and documentation correction

At `637798dbe` the lifecycle reviewer ran 48 checks in seven suites and
the independent policy reviewer ran 103 in five. The terminal review
covered 144 scenarios, 2,736 frame projections and 6,228 checks.
All three passed the runtime behavior. The surface reviewer identified
a misleading promise of project command withdrawal in the Home guide
and command reference. The second correction had described an older
version of the permissions popup.

Direct the reader to the shell for legacy cleanup. Distinguish the
read-only allowlist in Home from session approvals in chat. Retain the
historical card record in the command policy and point current keyboard
instructions to the post-Unit 9 policy.

With an isolated home and the offline guard, the built CLI showed the
read-only allowlist and both Web and MCP controls, with no remembered
command action. Both renderers at 80 × 24 and 100 × 30 completed a Web
refresh and exited 0. Piped usage and JSON errors went to stderr with
exit 2 and empty stdout. Group help went to stdout with exit 0.

All 28 workspace checks and seven builds passed. CLI ran 33,455 passing
tests and skipped 83. Relative link, anchor and diff checks passed.

### Seventh Home review and corrections

The three fresh reviews at `a312ea468` confirmed the distinction between
Home and old grant cleanup. The policy review passed 110 cases across
five suites. Two other exercises failed despite the earlier controls.

- During a model change with a retained writer, the old MCP client can
  take time to close. The keyboard stopped reaching the pending switch
  in that interval. The lifecycle reviewer reproduced a second publication
  after two interrupts with both ownership modes. Stop the replacement
  on Ctrl+C or Esc and check the signal again after the drain. Once
  retirement has started, return to Home without sending a command into
  the retiring session. Preserve the paused queue for resume.
- After unrelated typing, the withdrawal guard rejected Web access.
  The surface reviewer observed 18 failures and six passing controls
  across both renderers and three surfaces. Apply the guard to the
  withdrawal control only. Its Delete and Backspace aliases still use
  that control. Mention the decisions key only when rows exist.

The eight regression cases failed before the correction. The mounted
Home tests hold a scripted MCP close with the real writer claim, check
that no replacement was published and resume on the saved model. The
controller case checks queue recovery and zero persistence starts. The
permissions cases exercise both placements with and without session
approvals. Ten selected suites passed 248 tests. Formatting, strip-only
syntax, links, anchors and diff checks passed.

In guarded PTYs, send Enter, x and w with gaps above the input guard
to the bare permissions command. At 80 × 24 and 100 × 30 in both
renderers, all four runs of the prior build showed the false withdrawal refusal.
All four matching runs with the correction opened Web access and
refreshed its 127 rows. All eight processes exited 0.

All 28 workspace checks and seven builds passed. CLI reported 33,461
passing tests and 83 skipped.

### Eighth Home review and corrections

At `b925ceab4` the policy reviewer ran 81 offline tests and the surface
reviewer ran 115. Both passed. The lifecycle review ran 52 targeted
checks and independently exercised overlapping teardown. A late close
after `/clear` could erase a subsequent model switch's retirement state.
Escape or one interrupt could then leave a retired session on screen.
Two interrupts could send a cancellation into it and lose the paused
queue. A separate delayed candidate close also outlived Home shutdown.

Use the same identity check when cleaning up a predecessor after a clear
or switch. Track discarded replacements and superseded first builds until
disposal. Keep background retirement bounded. Shutdown waits for cleanup
scheduled during a swap without holding the composer closed on return.

In the new controller test, hold two successive closes and finish the
first during the second. Before correction all three cancellations failed
and the uninterrupted control passed. After the ownership fix, holding
candidate disposal separately exposed three early shutdowns. A superseded
initial build also returned early in its own test. Five focused suites
passed 170 checks with the corrections.

A local offline matrix using the CLI controller, chat store and queue
ran 48 cases. Complete, reject or time out the previous close before the
switch, during the drain, after the key or after the switch. Cross each
with Esc, one interrupt, two interrupts and uninterrupted adoption. Verify
the selected session, no command to the closing writer, one paused draft,
publication only in the control and a joined disposal at shutdown.
All 48 passed.

All 28 workspace checks and seven builds passed. CLI reported 33,466
passing tests and 83 skipped. Formatting, strip-only syntax, link,
anchor and diff checks passed.

### Ninth Home review and corrections

The independent policy and lifecycle reviewers at `48ad5ea4d` passed
110 and 188 focused tests. The surface reviewer reproduced a loss of
unsent input on cancellation during writer retirement and incorrect
advice after an early confirmation. The lifecycle review also identified
a possible wait inside standalone construction. No user path to that
last condition was observed in the serialized standalone loop.

- While a replacement owns the composer, keep edits, paste and queue
  controls paused. Announce the pause on the first such input. Keep
  Escape and the interrupt key available. Ordinary running turns still
  accept drafts. Before the fix, Up could move a waiting message to the
  old composer just before it was retired. Cancellation then recovered
  neither the message nor that draft. All four overlapping replacement
  cases now check input and queue behavior. The 48-case controller
  matrix passed again with typing, paste, Up and queue controls, including
  a single pause notice per switch.
- After an early Web confirmation the popup returns to Domains and
  discards its pending change. Tell the person to restart the review.
  Both placements reject a second answer without a new review and
  permit a deliberate retry.
- Force a second invocation snapshot inside the real standalone builder
  before its first result returns. The unowned control finished. The
  owned case timed out at 2.5 seconds. The constructor retained a task
  that was waiting for its own owner to close. Let `SessionHosts.construct`
  handle failure outside the retained task. Both cases now refuse stale
  publication, close the client once, skip the driver and retire all owners.

The six surface regressions failed before correction. Seven selected
suites passed 240 checks. Nine standalone and session suites passed 256
with one skipped. The two supersession cases passed again with the
final observer. Formatting, strip-only syntax, links, anchors and diff
checks passed.

The first workspace run failed the keyboard hint completeness check.
Render the pause notice with the shared legend and record the actual
sentence in the Home producer. The regenerated golden adds one row.
The seven recorder checks and 58 controller and completeness checks passed.

The repeat passed all 28 workspace checks and seven builds. CLI reported
33,469 passing tests with 83 skipped.

### Tenth Home review and corrections

At `84f7af5cd` the separate policy sitting passed 158 checks across
seven suites. The interface and lifecycle reviewers ran 183 and 213
checks respectively. Two additional probes demonstrated timing errors
in the previous correction.

A terminal read can submit `/clear` and deliver another event before
the command promise settles. Up could take a queued message back into
the retiring composer. A paste could also land there, and a mention
picker opened in this interval could consume subsequent interrupts
without closing. Reserve input on submission. The session still decides
whether it requested a clear. An early stop cancels the pending change
before starting the builder. Dispatch Ctrl+C through the usual router
so a visible overlay can process its dismissal.

Bind the pause notice to the individual replacement. Withdraw it on
cancellation or settlement whether showing or queued. Preserve unrelated
notifications. A recovered Home can now explain how to resume at once.

All ten new or extended cases failed before correction. Six cover same-read
input and interruption. Four exercise a real notification channel across
overlapping closes and check the surviving queue. All 275 focused tests in
nine suites passed after correction. The 48-case controller exercise passed
with the updated notice port. Formatting, strip-only syntax and diff checks
passed.

All 28 workspace checks and seven builds passed. CLI reported 33,475
passing tests with 83 skipped. Link and anchor checks passed.

### Eleventh Home review and corrections

At `6b5963723` the lifecycle reviewer ran 183 tests in four suites.
The interface reviewer ran 205 in five suites and exercised 12 mounted
variants. The independent policy sitting ran 137 checks in six suites.

A mounted chat could still advertise queue input, take-back and turn
controls during the writer drain. A transient notification did not cover
the whole pause. Give the active replacement its own hint, hide the
cursor, hold unrelated notifications and show cancellation until the
operation settles. Test the rendered rows in both layouts with and
without queued work. Check that typing and paste stay paused.

When a refresh ignored added domains and the replacement failed, the
retained chat missed its restart guidance. Deliver it once to the
surviving view when the refresh is still current. Exercise failed clear
and model switch with simultaneous removal and addition.

Four regressions failed before correction and passed after it.
The expanded nine suites passed 279 tests. The 48 controller cases
passed with assertions on the hint during drain, cancellation and
recovery.

All 28 workspace checks and seven builds passed. CLI reported 33,479
passing tests with 83 skipped. Formatting, strip-only syntax, link,
anchor and diff checks passed.

### Twelfth Home review and corrections

At `56e948af0` the independent policy sitting passed 138 tests across
six suites. The lifetime and surface reviews ran 187 and 65 checks
respectively and reproduced two gaps on additional mounted paths.

- During cancellation before retirement a second interrupt can leave
  the chat. Reserve the hint for the exit action and the number of
  queued messages at risk, keeping notifications on hold. During writer
  drain the second press cannot end the session. Keep the cancellation
  hint there.
- Capture the restart notice at the successful global read. This also
  covers a later project read failure. A retained chat receives the
  notice even when a single interrupt stopped its replacement. An
  unpublished candidate cannot display its own transcript. On disposal
  pass current guidance to the Home channel, including a return after
  writer drain. Retire that obligation on activation. A later refresh
  or shutdown supersedes it.

Before correction four armed-frame tests, four writer-drain checks and
the malformed-project case failed. All 11 selected mounted cases passed
after correction along with 366 tests in 13 related suites.

All 28 workspace checks and seven builds passed. CLI reported 33,482
passing tests with 83 skipped. Formatting, strip-only syntax, link,
anchor and diff checks passed.

### Thirteenth Home review and correction

At `fa66edec2` the separate policy sitting passed 168 tests across nine
suites. The lifecycle and interface reviewers passed 190 and 65 existing
checks respectively. Both reproduced a lost notice when the person
returned to Home before a cancelled builder rejected.

Use the invocation channel for all failed builds, just as for disposal
before activation. Keep successful builds' notice in their own transcript.
The shared channel outlives the retiring session and respects the armed
interrupt warning. A later refresh or shutdown still suppresses stale
delivery.

The six held double-interrupt cases failed before correction. Count
one notification and check actual frames on both layouts. Check retained
chats and failed project reads there too. A fresh chat can still be
showing its initial announcement. Three measured cases reached the next
message in 3.21 to 3.42 seconds including setup. Allow the existing
three-second slot to finish before testing visibility.

All 39 mounted cases passed in the full run. All 28 workspace checks
and seven builds passed. CLI reported 33,482 passing tests with 83
skipped. Formatting, strip-only syntax, link, anchor and diff checks passed.

### Fourteenth Home review and correction

At `96c9fc053` the lifecycle reviewer passed 102 checks in four suites
and the independent policy sitting passed 514 in 12 suites, with one
optional timing check skipped. The interface reviewer ran 228 existing
checks and demonstrated outdated restart guidance on both layouts.

A failed clear could queue the guidance. Removing the added domain and
clearing again before display left a stale message for the new chat.
Give restart guidance its own source. Observe the invocation's global
refresh, suspension and write withdrawal. Retire both queued and visible
guidance on change and unsubscribe at shutdown. Preserve other messages.

Both mounted regressions failed before correction and passed afterwards.
The invocation, Web editor and notification suites passed 78 checks,
including observer disposal.

All 28 workspace checks and seven builds passed, including 41 mounted
Home cases. CLI reported 33,485 passing tests with 83 skipped.
Formatting, strip-only syntax, link, anchor and diff checks passed.

### Fifteenth Home review and correction

At `16818c2a7` the independent policy sitting passed 242 tests across
12 suites. The lifecycle reviewer passed 129 in five suites and the
interface reviewer passed 242 in six. The latter also reproduced the
lost notice inside Web access itself on both layouts when a valid
global read preceded a failed project read.

Carry the same global observation into the Web editor. Include the
restart notice once beside project repair guidance and in a pending
edit review. A suspended global read cannot assert a new addition.
Both placement tests and both edit reviews failed before correction.
All 134 checks across seven selected suites passed afterwards.

All 28 workspace checks and seven builds passed. CLI reported 33,489
passing tests with 83 skipped. Formatting, strip-only syntax, link,
anchor and diff checks passed.

### Sixteenth Home review and corrections

At `53140e703` the independent policy sitting passed 884 checks in
15 suites. The lifecycle reviewer passed 139 in six suites and the
interface reviewer passed 103 in four. The latter found conflicting
recovery instructions and an inaccurate step count in the Web editor.

Breaking just the project file while editing produced both a specific
project repair and a second direction to change the global file. Keep
the specific diagnosis when refresh fails. On removal, the popup
included steps for adding a domain and pasting a link. Show only the
steps on the current path back to the domain list.

Both repair tests and all three path tests failed before correction.
The 17 editor, popup and permissions suites passed 486 tests afterwards.

All 28 workspace checks and seven builds passed. CLI reported 33,494
passing tests with 83 skipped. Formatting, strip-only syntax, link,
anchor and diff checks passed.

### Seventeenth Home review and corrections

At `20de308dd` the independent policy sitting passed 314 checks in
14 suites. The lifecycle reviewer passed 163 in six suites and the
interface reviewer passed 255 focused tests. The latter reproduced
stale feedback during two consecutive domain removals and inaccurate
controls on the two input rows.

Drop the Web editor's own obsolete feedback on refresh, review and
confirmation. Keep messages from the parent popup and the host. The
two input rows advertise Enter to open and omit the removal action.
The four placement checks failed before correction. The expanded
18 suites passed 519 tests, including notification ownership, rapid
removals with separate confirmation and refresh after a duplicate.

All 28 workspace checks and seven builds passed. CLI reported 33,499
passing tests with 83 skipped. Formatting, strip-only syntax, link,
anchor and diff checks passed.

### Eighteenth and nineteenth Home reviews

At `a8ad70079` the first round was clean. The lifecycle and interface
reviewers passed 263 and 422 checks, respectively. The independent
policy sitting passed 974 checks in 16 suites. In the next fresh round
the lifecycle reviewer passed 236 tests in seven suites and the
separate policy sitting passed 947 in 17 suites. The interface reviewer
passed 290 existing tests and reproduced an unconfirmed-sync warning
lost behind another message.

An unconfirmed directory sync still matters after refresh or close.
Keep it on the host's channel, independent of the editor and the bare
Home's feedback. Identify the prior Web edit in the message. Confirmed
changes keep their shorter feedback lifetime. Both placement cases
failed before correction. Test one publication, another notice in front,
refresh, immediate close, withdrawal of Home messages and a late attempt
from a closed popup. All 522 checks in 18 suites passed after correction.

All 28 workspace checks and seven builds passed. CLI reported 33,502
passing tests with 83 skipped. Formatting, strip-only syntax, link,
anchor and diff checks passed.

### Home acceptance at `18f853982`

Two fresh cumulative rounds, each including a separate policy sitting,
reported no findings. Counts below describe individual selections. They
overlap and must not be added together.

| Round | Implementation and lifetime | Interface | Independent policy |
|---|---|---|---|
| 20 | 213 tests in eight suites | 664 in five suites | 1,611 in 26 suites, one optional skip |
| 21 | 351 tests in ten suites | 861 in nine suites | 1,197 in 21 suites |

The first surface pass also ran 4,416 assertions in 288 local scenarios
across the three surfaces, both layouts, two terminal sizes and both
glyph modes. Six further controls checked queued Enter after a changed
selection. The second exercised both 80 by 24 layouts with long domains,
review navigation, duplicate feedback and pending changes.

This closes the controlled G30 Home increment. It does not authorize a
production transport, establish accessibility on real assistive devices
or replace the integrated qualification protocol.

## Units 3a and 5a · Project choice and network management

This increment starts from `2566b5c26`. It combines the local decisions for
[one search route](search.md#project-selection-and-failure-recovery) with
[network authority and management](network-mcp.md#complete-authority-and-management).
The next increment owns the guided wizard, request review, limits, evidence
and runtime admission. A choice here identifies a binding. It cannot
connect a server, grant an account or add a tool to a model request.

- One project revision refers to either an exact guided attachment or a
  host-verified account revision and its result recipients. A switch pins
  the previous and proposed MCP Auto decisions. Turning Search off keeps
  separate approvals visible for independent withdrawal.
- Network attachment proof includes source, registration revision, endpoint,
  transport, scope, applicable credential binding and purpose. A dedicated
  search attachment requires the single reviewed schema. A stale project
  decision continues to shadow an operator decision.
- Home and both chat surfaces share the local management projection and
  separate TTY subset review. The permissions view can transfer to full
  management and return. The [shell contract](../../../reference/cli/commands.md#mvp-9-mcp-commands)
  exposes a conditional Auto withdrawal. Managed disable, replacement
  and detach withdraw dependent Auto permission.
- The operator journal and independent local markers cover both decisions.
  Controlled tests use temporary homes, synthetic discovery, the popup
  host and shell dispatch. Cases include restored rows, stale confirmations,
  a replacement project root and independent withdrawal on all three
  surfaces. No production profile is supplied. No key or provider request
  is needed for the management checks.

The first workspace checks caught an incomplete test fixture and the
independent command grammar fixture needed a second detach example.
After correction, all 116 grammar cases passed. The workspace passed all
28 lint, typecheck and test tasks and all seven builds. The CLI reported
33,515 passed and 83 skipped. Formatting, type stripping, local links and
anchors passed on the changed files.

### First management review at `92e95aa2b`

The independent rigor, terminal and policy reviews found the following
issues. The policy sitting separately checked scope, markers, discovery
and disclosure. Production profiles remain unavailable.

| Reproduction | Correction and evidence |
|---|---|
| Start in a subdirectory, then use a sibling or rename the root. The review showed the narrower working directory. An unprovable root could reveal an operator grant. | Derive the display path and project proof together. Pin the observing project for operator targets while keeping the stored grant operator-wide. Recheck missing and replaced roots. |
| Observe a different schema in a connection test, cancelled selection or failed final check. The previous permission survived. | Retire the changed tools on the complete live listing in both scopes. The original listing returning cannot restore the grant. Verify all three paths and preserve an unchanged Auto subset. |
| One retired tool made all other Auto choices look inactive. | Project active and retired IDs separately. Show and allow editing the surviving selection. |
| The discovery disclaimer remained on the final grant and setup omitted the retention disclosure. Shell resize looked like cancellation. | Separate discovery and grant text, describe replacement, conversation and terminal retention. A resized shell refuses both decisions. Back navigation restores a full review. |
| With no servers the permissions list could not hand off to management. Visiting another server lost the return row. | Add a list action, capture the originating identity and verify first add and return after navigating to a different server. |

The focused network, registration, shell and stdio suites passed 38 tests
using temporary homes and controlled discovery. No live query was sent.
All 28 workspace tasks and seven builds passed, with 33,520 CLI tests
passed and 83 skipped.

### Second management review at `bd393a2b0`

Three fresh reviewers exercised the integrated code, including a separate
policy sitting. They reproduced a difference between calling the review
helper on a raw listing and going through the real MCP manager. The manager
had already removed skipped descriptors. That erased the original omitted
count and allowed the first descriptor with an ambiguous ID to look unique.
The manager now keeps only a count and affected admitted IDs alongside
the original filtered snapshot. Both network selection and tool retirement
consume this evidence. Initial discovery and refresh tests include duplicate
names, two names with one normalized ID and an unsupported schema.

- Derive the registration's unattended status from the effective scope.
  A saved decision which cannot be established locally needs review.
  Shell tests check the same summary before and after stop.
- Refresh the underlying list when discovery may retire a tool, including
  after dismissal and a noncached connection check. Exercise both paths
  with the actual popup. Separate an empty list and excluded tools from
  an incomplete observation. Only a completed listing can retire tools.
- Show the original quoted tool name along with its model ID in Auto.
  Describe possible third-party charges on ordinary servers and distinguish
  the dedicated account-free route.

The focused pass included 23 manager tests, 23 network management tests,
nine shell management tests and 14 registration editor tests.
All 28 workspace validation tasks and seven builds passed. The CLI ran
33,527 passing tests with 83 skips.

### Third management review at `8f2d0e7c6`

The separate policy sitting passed 47 checks. The independent rigor and
terminal reviews reproduced these issues in ordinary offline management.

- A first approval made during a connection check escaped retirement.
  Pin registration and project identity before connecting, then inspect
  and reconcile both current scopes under one operator claim after a
  complete listing. The test grants tools inside the delayed connector.
- A keyless connection check could fail on systems without user identity
  support. A simulated missing `geteuid` verifies that explicit testing
  remains possible. It cannot create an attachment. No native Windows
  qualification is implied.
- The popup lost the distinction between an explicitly stopped Auto choice
  and an attachment needing review. Display effective scope and Auto
  status in the list and details. Test the actual confirmation after
  retirement and restore focus to the overview.
- An open registration change could withdraw a more recent Auto approval.
  Bind the dependent revisions to the registration preview, including
  [shell dry runs](../../../reference/cli/commands.md#mvp-9-mcp-commands).
  State that a change withdraws dependent Auto permissions. Check the
  same race on reattachment.

Workspace validation passed all 28 tasks and seven builds. The CLI
reported 33,531 passed and 83 skipped.

### Fourth management review at `74ed1401d`

The fresh policy, terminal and rigor reviewers identified four further
management cases.

- Determine local transport eligibility from the verified endpoint in
  both paths. A public HTTPS address remains public with a local opt-in.
- Keep a saved Auto record independently withdrawable when its referenced
  attachment loses its marker. The decision needs review. It grants no
  access. Shell tests cover both current and missing attachment evidence.
- Refresh the parent even if a connection check starts with no attachments.
  Exercise another terminal making the first Auto selection during an
  uncached check. The returned list and details show the new selection.
- Explicit keyless checks can still read linked operator settings and
  settings in a directory unsuitable for private decisions. Neither test
  creates a grant. An attachable source still pins its revision before
  discovery and rechecks current decisions afterwards.

The final local checks covered 31 network permission cases, ten shell
management cases and 14 registration editor cases.
All 28 workspace validation tasks and seven builds passed, including
33,536 passing CLI tests with 83 skipped.

### Fifth management review at `7e08ebc7f`

The two independent reviewers covered conditional writes, keyless
discovery, attachment replacement and project Search handover.

- Check the configuration revision before interpreting a repeated add or
  remove. A preview involving network decisions carries both that revision
  and the dependent decision digest. Compare the entire token before saving.
- A completed keyless check in a workspace or project can finish without
  initializing private storage. Only a missing journal skips reconciliation.
  An existing journal still requires the verified path and operator claim.
- Permit a reviewed replacement of ordinary stdio tools with ordinary
  network tools. Require detachment before crossing the dedicated guided
  boundary in either direction. Explain this before discovery.
- When the model recipients change, a previous unattended approval needs
  review for the proposed Search selection. Do not present it as reusable.

The three focused suites passed all 51 tests in temporary homes.
Two native input close tests reached their 15-second limit in the first
workspace run with 13 workers. All four cases passed in isolation, then
the full workspace passed with ten workers and unchanged deadlines.
All 28 validation tasks and seven builds passed. The CLI reported
33,539 passed and 83 skipped.

### Sixth management review at `16c7daa7b`

The independent rigor and policy reviews reproduced two medium display
errors. The new tests first reproduced both on the reviewed implementation.

- Verify the recipient plan and active subset before showing an effective
  Auto permission. Throwing recipient and profile checks leave the decision
  available to stop, with its revision and IDs. A missing or empty plan
  cannot confirm the permission.
- A guided attachment with an independent Auto decision remains paused
  before project selection, while using another route and after turning
  Search off. Verify the selected binding before showing it as allowed.
  A popup test stops the paused permission while Search stays off.

The two focused suites passed 45 tests, then the additional popup case passed.
All 28 validation tasks and seven builds passed. The CLI reported
33,541 passed and 83 skipped.

### Seventh management review at `b1de55ee0`

The separate policy sitting passed 235 offline tests across ten suites.
The rigor reviewer reproduced two medium preview inconsistencies.

- Previous and proposed Search previews now compare the exact guided
  binding, tool, registration and retirement evidence. The same subject
  can receive a new decision, even for general tools. It cannot supply
  approval for the old selection. Confirmation compares the reviewed
  state again if the tool retired during review.
- A previous Auto subset can need review without changing the status
  of tools outside it. Show those as off. If the membership itself is
  unreadable, keep the unknown decision visible for review.

The retirement and real popup tests reproduced the errors before the
correction. Both focused suites then passed all 47 tests.
All 28 validation tasks and seven builds passed. The CLI reported
33,542 passed and 83 skipped.

### Eighth management review at `710eb6bc7`

The separate policy sitting passed 303 tests across 15 suites. The
rigor reviewer showed that changing the transport in TOML by hand could
leave a saved Auto decision behind on a managed disable. The changed
transport already suspended execution. The preview promised withdrawal.

Derive the impact message, conditional shell revision and withdrawal
from the same snapshot of saved attachments. Compare again under the
operator claim. Include a same-name add after manual removal and preserve
the keyless path when no private journal exists. The six new tests failed
on the prior implementation. Four focused suites passed all 74 tests
after the change.
All 28 validation tasks and seven builds passed. The CLI reported
33,548 passed and 83 skipped.

### Ninth management review at `a2750f67e`

The independent policy reviewer ran 658 offline tests across 18 suites
and reproduced an observation made with an earlier Bearer binding retiring
a later approval. Carry the reviewed binding revision from both test
entry points. Compare under the operator claim before reconciling a live
listing. Controlled tests rotate synthetic binding metadata during the
connection and keep a same-binding control. The first run reproduced
the wrong result on rotation.

The rigor reviewer measured the cost of reading a panel of 300 operator
HTTP registrations, each with one approved project tool and Auto permission.
For local management only, read related decisions during the existing
read-only store visit and pin the marker directory. Reuse the project,
parsed registration layers and credential observations for that one
projection. The projection exposes no callable target. Setup, dispatch
and a new panel still verify state independently. A regression test counts
the reads, changes the operator file and checks the next view. Eleven
focused suites passed all 148 tests.

On macOS arm64 and Node 22.23.1, a temporary operator home, one synthetic
tool per registration and no live services gave the following elapsed
times. The four observations per cell include the first read.

| Management data only | Before, ms | After, ms |
|---|---|---|
| Profiles closed | 267, 245, 242, 241 | 107, 98, 98, 96 |
| Controlled HTTP profile | 465, 471, 465, 474 | 128, 126, 127, 127 |

After two warmups, time popup opening through the first selectable row
and the 80 × 24 body renderer with the controlled profile. Use the actual
Home chat popup host. Check both the selected row and the displayed name.

| Placement | Samples | p50 ms | p95 ms | Max ms |
|---|---:|---:|---:|---:|
| Overlay | 30 | 118.27 | 122.51 | 123.31 |
| Replace | 30 | 117.99 | 120.06 | 121.97 |

This isolated measurement excludes physical terminal output. It does
not replace the paired integrated qualification.
All 28 validation tasks and seven builds passed. The CLI reported
33,551 passed and 83 skipped.

### Tenth management review at `098419170`

Both reviewers independently reproduced the same partial-save case.
After a manual removal, adding the same name can withdraw a saved
Auto decision before the config publication loses a race. Track the
registration generation on this path even without a previous TOML row.
Report the restriction and any completed Auto withdrawal in both
interfaces. The popup refreshes after this outcome.

The policy sitting passed 305 checks across 16 suites. With a competing
edit after withdrawal the new test failed on add and passed on disable
and remove before the correction. All three then reported the durable
change and preserved the competing edit. The focused suites passed all
69 tests.
Lint rejected the asymmetric exception matcher. Inspect the caught value as
`unknown` instead. All 28 validation tasks and seven builds then passed.
The CLI reported 33,554 passed and 83 skipped.

### Eleventh management review at `e41139e3d`

- Report Auto withdrawal only for dependent decisions that were not
  already off. Keep the conditional token for a never-granted or previously
  stopped decision so a later grant still invalidates the preview.
- Both the shell and popup inspect the previous attachment for the
  Auto impact of replacing it. Compare that decision at publication
  even if a manual edit has changed the transport to stdio.
- An explicit disable suspends existing decisions even if a manual edit
  already disabled the registration. The independent policy reviewer
  reproduced the earlier revival on manual restore and rechecked the
  corrected result. The old tool and Auto approval stayed unavailable.

All four regression cases reproduced the earlier behavior. The focused
pass covered 155 tests across 11 suites.
All 28 validation tasks and seven builds passed. The CLI reported
33,558 passed and 83 skipped.

### Twelfth management review at `93378cb67`

- The independent policy sitting passed 715 offline checks and identified
  an earlier gap in the same disable path. An operator can approve a
  destination before attaching a tool. Always advance the registration
  generation on explicit disable, even before the first attachment.
  The new fixture reproduced the old approval surviving a manual restore
  without any keychain call. It now requires fresh approval.
- The terminal reviewer ran 87 tests and measured two clipped notices.
  Shorten both. The 80 × 24 popup frame renderer showed the complete
  recovery and success notices with the Escape action in both layouts.

The three focused suites passed 79 tests.
All 28 validation tasks and seven builds passed. The CLI reported
33,559 passed and 83 skipped.

### Thirteenth management review at `5c5f7cd5c`

The independent rigor and UX review passed 284 checks across 14 suites.
The policy sitting passed 476 tests across 22 suites and reproduced a
late save conflict for a manually removed destination before first
attachment. Include the approved destination and dependent credential
revision in the same operator observation as the tools. The preview
uses an opaque digest and a disclosure, with no account data or key
access. Compare the observation again under the claim.

A first add without a decision still reports an ordinary conflict. An add
after approval reports the completed restriction. The second case failed
before the correction. Also check a new approval or credential invalidating
an open preview and a shell token. The focused pass covered 159 tests
across 11 suites.
All 28 validation tasks and seven builds passed. The CLI reported
33,562 passed and 83 skipped.

### Fourteenth management review at `86d6b5823`

The independent policy sitting passed 571 offline checks across 21 suites
with no findings. The rigor reviewer ran 200 checks and reproduced the
late restriction notice losing both the outcome and the next action
at 80 columns. The two new renderer tests failed before the copy change.
All 16 editor tests then passed. Exercise the actual popup confirmation
with a simulated publication fault, both dispositions, with and without
Auto withdrawal. Both 80 × 24 layouts show the complete outcome and the
`/mcp` recovery action. Shorten the unconfirmed sync notice too.
All 28 validation tasks and seven builds passed. The CLI reported
33,564 passed and 83 skipped.

### Management acceptance at `f3246a979`

Two fresh cumulative rounds passed on the same tree with separate
policy sittings. No findings remained for this increment.

| Round | Independent rigor and UX | Separate policy review |
|---|---|---|
| 15 | 413 tests in 14 suites and the built CLI in a fresh home | 846 tests in 22 suites |
| 16 | 466 tests in 18 suites and the built CLI in a fresh home | 313 tests in 14 suites |

These are overlapping independent checks. The CLI exercised registration
through removal, stale retry, the missing Auto decision and refusal of
network attachment with no production profile. Both renderers, retirement,
project precedence, the single Search choice, restoration and withdrawal
were covered offline. No live service, physical terminal or production
activation is qualified by these results.

## Guided Search setup and request preparation

Build the [single guided path](experience.md#search-setup) in the same
popup slot on all three surfaces. Reuse the reviewed registration, live
discovery, attachment and Auto operations. Verify route switches and
interruption at every durable boundary. Share query validation, turn
reservations and the bounded evidence projection for controlled calls.
Integrate session and transport admission separately before the first
model-initiated lookup. Keep each unqualified profile closed.

### Controlled setup at `2a9e26517`

Use the Project, Web access and Search path in Home, hosted chat and
standalone chat. The same popup opens a review for each durable change.
Check and use each require their own live listing with an injected
profile. Registration survives a cancelled check. Attachment survives a
failed project edit. Auto remains a separate decision. The builds without
a qualified profile retain local inspection and withdrawal.

Offline tests exercise the project choice, exact phrase and word limits,
shared turn reservations, local readiness and the serialized evidence
budget. The first full pass found a missing hint in the terminal ledger.
Use the shared key hint renderer. The next pass completed all 28 validation
tasks and seven builds with 33,615 CLI tests passed and 83 skipped.

### Guided setup review record

Each row covers the implementation at the reviewed commit and reports
the CLI pass count after corrections. Each successful full pass also ran
the 28 validation tasks and seven builds. The CLI skipped 83 tests each
time. Counts overlap across passes.

| Round | Reviewed commit | Correction and regression coverage | CLI passed |
|---|---|---|---|
| 1 | `2a9e26517` | Disclose terminal retention, preserve the last save on restriction or interrupted setup, recheck recipients, fit Unicode and serialized data without partial links and show Space on the selection step. | 33,626 |
| 2 | `8c1b165aa` | Share the model recipient plan. Preserve project precedence. Check equivalent endpoints and changed registrations. Report shortcut refusal. Give links priority over titles and preserve complete Markdown destinations. | 33,634 |
| 3 | `5a4fe902a` | Find independently revocable guided decisions after TOML removal through the bounded, read-only name projection. Recheck the project. Report incompatible schemas on either listing. The database suite passed 1,454 tests. | 33,638 |
| 4 | `e0b4817bd` | Keep Search reachable after a failed domain refresh. Show the complete active inventory. Explain effects on other projects without exposing private paths. | 33,643 |
| 5 | `382123c05` | Match the actual transport target for an empty query delimiter. Keep Search withdrawal and other Auto decisions usable when one independent marker is unreadable. | 33,648 |
| 6 | `67a319b52` | Keep the last committed outcome visible when reload fails after any of six edits. Test recovery on both renderers. | 33,654 |
| 7 | `a534e17ee` | Allow an independent Auto withdrawal with unreadable project state, distinguish an unfinished first approval from an inactive decision and show the attachment outcome before cleanup. | 33,657 |

In round 7 both independent sittings passed 195 existing offline checks.
All three additional cases failed before the correction. The focused
pass covered 94 tests. One lint pass rejected unbound methods in a new
assertion. Check the absence of the actions directly.

The large evidence fixture showed roughly 190 ms of synchronous work
near the input ceiling. Keep this projection off the UI path before
using it for network replies. These are local preparation checks. They
do not establish a service, charge, latency or rights qualification.

### Eighth guided review at `3f8e6206f`

Both fresh reviewers passed 198 checks across four suites. The rigor
reviewer also exercised 154 synthetic evidence projections within
8,192 serialized bytes. Neither sitting reported a regression or a
finding above low. The policy reviewer recorded one low disclosure gap.
The attachment step omitted the bounded schema summary and number of
tools outside the eligible listing.

The three entry point tests failed on the missing summary before the
copy change in `900270acd`. Exercise the common listing with three
inputs, two required, one excluded tool and a server description that
must stay off the screen. Check the selection on both 80 × 24 renderers
and the complete confirmation before attachment. All 145 focused tests,
28 validation tasks and seven builds passed. The CLI passed 33,657 tests
and skipped 83. There was no change to authorization or dispatch.

### Ninth guided review at `900270acd`

The new policy sitting passed 245 checks across nine suites. The new
rigor reviewer passed 198 checks across four suites. Both rechecked the
previous low on both renderers and three entry points. The remaining
low concerned returning from details or MCP management. Escape dropped
the person into Permissions or reset focus to the first row.
The three new host cases reproduced the wrong destination. At
`d3fd244e7`, restore the row on a fresh read. Reuse the current parent
after the full MCP editor and fall back to the default row if the
registration was removed. The three suites passed 124 tests. All 28
validation tasks and seven builds passed. The CLI passed 33,660 tests
and skipped 83.

The originating reviewer repeated the popup traversal and passed all
three focused cases on the correction. Rounds eight and nine had no
blocker, high, medium or regression after the last material correction.
Both tracked lows are resolved. This closes the controlled setup and
preparation increment. Model exposure, transport admission and the
integrated journeys remain separate work.

## Network MCP connection and call admission

Bind each reviewed SDK call to the original definition and one request
lifetime. Compose discovery and per-call checks in the manager and
transport. Apply the operator claim at native entry to both authenticated
and unauthenticated sends, including setup traffic. Refuse transports
without the required hooks. Verify with controlled fixtures, including
withdrawal during pending work, changed listings, cancellation and
independent calls on the same connection. Preserve the existing stdio,
management and authored paths. Keep runtime offers and production
activation closed until the next integration and qualification steps.

### Controlled network entry at `39922e80a`

The [MCP manager](../../../../packages/mcp/src/manager.ts) retains the
original tool definition, schema and connection. Each reviewed call
receives its own local check through the SDK request owner. HTTP stream
continuations recheck the call without admitting another tool operation.
A legacy SSE POST uses its root request ID. The local WebSocket fixture
observes the SDK constructor and sends inside synchronous host admission.

The CLI checks a single named registration, source authority, exact
endpoint, local permission, transport and credential binding. Keyless
HTTP takes the operator claim at native entry. Bearer transport reuses
the custody claim and checks before key access and at send. The checks
do not hold the claim over the response. The tests inject DNS and native
I/O. No live service or user key was involved.

The initial focused pass covered 532 tests in 25 suites after fixing an
unbound test method. All 28 validation tasks and seven builds passed,
with 264 MCP tests and 33,665 CLI tests passed and 83 CLI tests skipped.

### First transport review at `39922e80a`

The protocol, compatibility and separate policy reviews identified five
distinct cases. Two reviewers independently reproduced the first-use and
unguarded WebSocket cases. The original protocol suites passed 59 tests.
The targeted policy run passed ten tests.

| Observed behavior before correction | Verified change at `34b87dc66` and `7c0ca99c5` |
|---|---|
| A WebSocket without native admission advertised a reviewed tool and wrote the frame before rejecting the result. | Withhold its definitions. Preserve ordinary WebSocket behavior. |
| Cancellation while checking the call still allowed a send. | Recheck the signal, live listing, owner and request after callbacks. |
| A work owner with a prototype method was lost while copying options. | Invoke the original method on the parent. Test both successful transfer and refusal. |
| The keyless listing client allowed tool calls through both invocation routes. | Expose listing evidence alone. Refuse both routes and keep the tool count. |
| A first attachment check using only project TOML stopped before native entry on a fresh home. | A confirmed listing may create the private operator directory. The actual SDK lists three tools without invoking them or writing operator configuration. |

Regression cases failed before correction. The focused pass covered 534
tests in 25 suites. The first-use case also passed with the full synthetic
SDK response. Give the async body fixture a real scheduling boundary as
required by lint. All 28 validation tasks and seven builds passed. The
MCP suite passed 264 tests. The CLI passed 33,667 and skipped 83.

### Second transport review at `7c0ca99c5`

The new rigor reviewer passed 74 focused tests and the separate policy
sitting passed 28. Additional fixture cases reproduced two issues.
Synchronous cancellation could still enter the WebSocket constructor,
handshake or listing. An adapter could retain its request check after
settlement. Eight new assertions failed before correction. Separate the
connect signal from each request and allow later discovery on the same
connection. Retire the manager check on a throw, rejection, missing
admission or success. The focused pass then covered 542 tests across
25 suites.
All 28 validation tasks and seven builds passed at `cd4eaf801`.
The MCP suite passed 272 tests. The CLI passed 33,667 tests and
skipped 83.

### Third transport review at `cd4eaf801`

The policy reviewer passed 117 checks across eight suites. The independent
rigor reviewer passed 74 checks and reproduced a startup cleanup problem
with a nested schema and a failed hook installation. Both had left live
connections open. Keep ownership through synchronous assembly and join all
opened connections on either failure. Test the opaque exception case too.
Reading the thrown value to classify it had prevented cleanup when its
name accessor threw. Preserve it behind a local error.

Retain the receiver of each supplied method through review, the native
socket guard and the pre-key check. Exercise those methods with real
receiver state. Six cases failed before correction. The two interrupted
concurrent tests also reported pending request failures on fixture close.
Observe that pending promise independently of the later assertion.
The focused run passed 544 tests, then all 31 manager tests passed
including the added opaque exception regression. At `5660e7b98` and
`0927c44ac` all 28 validation tasks and seven builds passed. The MCP
suite passed 275 tests. The CLI passed 33,667 and skipped 83.

### Fourth transport review at `0927c44ac`

The separate policy sitting passed 147 checks across eight suites.
The rigor reviewer passed 163 checks and reproduced a cancelled call
reported as a lost connection, plus a low finding for a class-based
DNS resolver. The focused fixtures failed before correction.
Return the typed cancellation with the call phase. Test both preemption
and cancellation by the first local check, no sends, and successful reuse
of the connection. Forward DNS on the original adapter and check a
resolver with private state. The two focused runs passed 66 and 81 tests.
At `a41f2fe92` and `5ae3fa4b0`, all 28 validation tasks and seven builds
passed. The MCP suite passed 275 tests. The CLI passed 33,668 and skipped 83.

### Fifth transport review at `5ae3fa4b0`

The independent policy reviewer passed 36 checks across eight suites.
The rigor reviewer passed 70 SDK and manager checks and eight CLI checks.
Both previous corrections held. Cancellation inside the final connection
check still reached the native adapter once on HTTP and once on legacy
SSE, even though both opens reported cancellation. Two host tests with
the installed SDK reproduced this at the last check inside a synthetic
Bearer admission. Forward the temporary setup signal through the initial
fetches and check it after the listing owner returns. Verify zero native
entries. Disconnect the bridge after setup so a later abort leaves the
established session usable. The focused pass covered 548 tests and the
two SDK suites passed 18 checks including the detach assertions.

At `d3f938d07` and `f5ed34da2` all 28 validation tasks and seven builds
passed. The MCP suite passed 275 tests. The CLI passed 33,670 and skipped 83.

### Sixth transport review at `f5ed34da2`

The separate policy sitting passed 114 checks across eight suites. The
rigor reviewer passed 319 tests in 13 suites. Both cleared the material
corrections. The reviewer also reproduced a low finding in error precedence
when a reviewed call was already cancelled and the listing revision had
changed. It returned a connection error and sent nothing. The added
assertion failed before the fix. Check cancellation before reading the
listing and preserve the server and phase on the error. All 45 focused
manager and HTTP lifetime tests then passed.

At `892556a36` all 28 validation tasks and seven builds passed.
The MCP suite passed 275 tests. The CLI passed 33,670 and skipped 83.

### Seventh transport review at `892556a36`

The separate policy sitting passed 211 offline checks in eight suites.
The rigor reviewer passed 70 MCP and ten CLI checks. Both rechecked
the sixth round's low. The rigor reviewer also reproduced a medium
finding on the session admission hook. Cancelling inside the check just
before address resolution still started an uninterruptible lookup. The
new HTTP and SSE tests both failed. Check after the callback and at
the resolver itself. The reviewer independently confirmed zero DNS
and zero native connects on the corrected paths. The first focused
pass covered 550 tests.

The reviewer traced a separate failure of the legacy SSE handshake
back to `d079bd9f3`. Closing EventSource before the initial endpoint
event could leave the SDK waiting forever, even after actual network
work ended. Four installed-SDK regressions failed before correction,
covering an outstanding GET, a pending endpoint, a body abort and a
deadline. Stop the GET before closing EventSource. Deliver a bounded
stream error to the SDK on a read failure. Wait for the actual start
promise and independently retained work. Hold and then release a
synthetic native tail in each case. Also join the parent in the CLI
pre-DNS tests. All 554 focused checks across 25 suites passed. A
standalone lint pass on the body reader required explicit byte
narrowing. The corrected MCP sources passed lint and type checking.

A validation run begun before the SSE changes timed out in the new
parent-join case. Discard that mixed run. Both pre-DNS cases passed
in five separate processes each with a four-second limit. With the
files held constant at `d848fce8c` and `ef40bf4ff` all 28 validation
tasks and seven builds passed. The MCP suite passed 279 tests. The
CLI passed 33,672 and skipped 83.

### Eighth transport review at `ef40bf4ff`

Both sittings cleared the seventh round's changes. The separate policy
reviewer passed 74 MCP and 36 CLI cases. The rigor reviewer passed 74 MCP
and five CLI cases. The latter verified another older lifetime defect
with the CLI's real fetch and a synthetic 503. EventSource marks itself
closed on a rejected response, so its own close can leave the GET alive.
The upstream status refusal still reached the caller. The parent stayed
pending without a disposal.

Two adapter tests retaining work on a 503 and an unsupported media type
failed before the fix. Always abort the transport-owned stream on close,
including after startup rejects. The focused run passed 127 tests across
the installed legacy SDK, network adapters and CLI assembly.

At `11eff12cd` all 28 validation tasks and seven builds passed.
The MCP suite passed 281 tests. The CLI passed 33,672 and skipped 83.

### Ninth transport review at `11eff12cd`

The independent rigor reviewer passed 76 MCP and six CLI cases. A
separate offline exercise with the installed SDK and CLI fetch showed
one disposal and a joined parent after SSE status refusal or startup
timeout. Cancellation before resolution prevented DNS on both HTTP
and SSE. Cancellation during resolution prevented the connection.
The separate policy reviewer passed 307 checks across eight suites.
Both reported a clean round.

### Tenth transport review at `11eff12cd`

Fresh reviewers repeated the cumulative checks. The rigor sitting
passed 83 offline cases. The separate policy sitting passed 148.
The controlled listing only initialized and enumerated the server.
The reviewers confirmed the cancellation, cleanup, discovery identity
and native admission corrections across the three transports. Neither
reported a blocker, high, medium or regression. Rounds nine and ten
close this controlled transport increment. They do not qualify a service,
a credential store, platform support or runtime activation.

## Controlled session integration for units 5a and 5b

Keep the two chat hosts on their shared session builder and resume path.
Build one registry with independent stdio and reviewed network clients.
Use the current model plan, live discovery and the existing private
operator records to narrow the selection before any connection. Capture
the original definitions and check both project and unattended decisions
again at dispatch. Exercise a mixed registry, changed discovery, unsupported
models, cancellation, connection failure and withdrawal with offline endpoints.

Project the guided tool to one public phrase, validate the expanded request
against the original definition and carry it through private review and the
tier 3 journal. Keep the generic call unavailable. Share search capacity
across the turn, bound the evidence and recheck recipients on delivery.
Verify the exact model offer, private inspection and refusal, native sends,
result and durable receipt in Ask, Accept Edits, Plan and Auto. Cover
automatic delivery and resume. Version the expanded Auto acceptance and
prove that the old acceptance has no new power. Keep the controlled profile
out of ordinary CLI composition until qualification.

### Session build through `ea5154d8d`

Version two of the [Auto disclosure](../../../reference/cli/command-permissions.md#the-acceptance)
applies across hosts. Earlier acceptance is insufficient. Four fixtures
in the first full run still used version one as current. Correcting them
to use the shared constant cleared all 36 tests in the affected files.
The full run passed 28 workspace tasks and seven builds. The CLI passed
33,699 tests and skipped 83.

The controlled suite exercised 23 paths on the default chat builder, a
scripted model and an installed SDK talking to synthetic endpoints at
the native connection boundary. The mixed case ran a real stdio fixture
alongside the network connection. The tests checked the actual offer,
ephemeral review, expanded arguments, model continuation, content-free
events, withdrawal, resume and loss of recipient approval. No external
server, paid account or user credential participated.

In a local untraced projection trial with five warmups and 30 measured
iterations, the 262,029-byte single excerpt took 2.4/2.5/2.7 ms for
guided text and 2.0/2.1/2.1 ms for typed hits (p50/p95/max). Five
passages totaling 261,549 bytes took 10.2/10.7/10.7 and 8.6/8.8/8.8 ms.
At 1,048,389 bytes one excerpt took 2.4/2.7/2.7 and 1.9/2.1/2.1 ms.
Five totaling 1,047,949 bytes took 10.1/11.3/11.3 and 8.5/8.7/9.0 ms.
These synthetic repeated-word inputs exercise bounded projection only.
They do not measure terminal latency or qualify a provider.

### First session review at `ea5154d8d`

The independent UX and policy sittings found that an automatic worker
result in Auto uses a temporary Ask policy. The original test used Auto
directly and missed a network offer and potential prompt. The UX review
also reproduced loss of the current mode after a failed standalone tool
refresh. A queued draft stayed paused but a configured Auto default
could replace an explicit Ask choice. Without a queue, the chat closed.

The rigor sitting found that hidden tools could return on a connection
held through Plan. A failed connection or incompatible listing left no
explanation. A fourth search in the same batch incorrectly referred to
model settings. The policy and UX reviewers found the previous turn's
limit or refusal could suggest an unnecessary reconnect. A trial with
1,100,000 bytes of response metadata also exceeded the guided target
despite the small text excerpt.

The fixes through `3056307e6` withhold the tools through automatic
delivery, preserve the current mode and pending queue on refresh failure,
and pause further attachment attempts for that recovery. Retire stale
clients independently, keep cleanup owned, and report missing tools in
chat and diagnostics. Count the guided POST body across frames, reset
capacity on settlement and explain the limit when a batch exceeds it.
All 36 focused checks passed after rebuilding core, including a dynamic
MCP recipient change. The workspace passed 28 tasks and seven builds.
Core passed 6,534 with one skip. The CLI passed 33,704 with 83 skips.

A separate local experiment repeated the controlled session using a
second Node process on the same temporary operator home. A withdrawal
from journal preparation preceded admission and yielded zero tool sends.
A synchronous attempt inside the admission claim conflicted as expected.
After the native entry returned, withdrawal while the reply was pending
left exactly one tool send and no further offer. Both before and after
cases passed again on the corrected tree. The experiment used an
instrumented test copy, a real local permission store and synthetic
network responses. Platform and installed-entry coverage remain separate.

### Second session review at `3056307e6`

The separate policy sitting passed 126 offline checks with no finding.
The rigor reviewer passed the 26 controlled sessions and used three more
cases to inspect a later model turn. A rate limit and an MCP refusal
both appeared as successes in its receipt history. The UX reviewer found
that an explicit return to Auto could inherit the old startup origin,
and an unrelated network attachment could lose its only refresh action
when guided search was unavailable in Auto.

Keep a completed send distinct from a successful result. The registry
uses a host outcome for the live view, tool result, event and compact
history. The mode control supplies the live origin, including after a
temporary delivery policy, and both chat hosts offer tool refresh from
Permissions independently of Search. Forty focused checks passed,
including the subsequent model request and both terminal placements.
The fixes through `64695cb37` passed the workspace tasks and builds.
The CLI passed 33,708 tests with 83 skips.

### Third session review at `64695cb37`

The rigor reviewer reproduced an over-limit guided reply after an SSE
resumption. A 429 on the continuation started a second GET and waited for
the deadline. The policy sitting passed 88 checks and traced a separate
case where a server listing change blocked the send but left the private
approval open. The UX reviewer reproduced a lost paused queue in both
fresh and resumed standalone chat when a provider connection disappeared
before tool refresh.

The correction links priming and continuation bytes to the same SDK call,
keeps the original outcome uncertain on a failed resumption, and stops
the active work immediately on a refusal or byte overrun. The first
implementation of the cumulative bound still waited for 15 seconds
on oversize. The corrected offline case finished in under 300 ms in
the focused run. The listing listener clears just the affected pending
review even without cached discovery. Standalone refresh uses the existing
interactive missing-connection guard on both attempts and retains the
paused queue. The focused checks passed 44 cases including successful,
oversize and throttled continuations and an observed listing change.
The correction at `a2a9a7feb` passed 28 tasks and seven builds.
The CLI passed 33,714 checks with 83 skips.

### Fourth session review at `a2a9a7feb`

The independent policy sitting passed 170 checks. The rigor and usability
review passed 137 and identified two misleading actions. A legacy SSE
server can take sends on a different path from its stream. A text-only
model could show a refresh action instead of a model repair.

Separate the registered stream from the POST destination. Show the
approved path for a bound credential or the permitted origin and server
choice for an uncredentialed continuation. Omit session parameters.
Explain possible external charges. Both chat hosts direct an unsupported
model to `/models` and keep withdrawal available. The three focused
files passed 331 checks with one skip.
At `06f9d2f8c`, 28 workspace tasks and seven builds passed.
The CLI passed 33,718 tests with 83 skips.

### Fifth session review at `06f9d2f8c`

The policy reviewer reproduced the loss of the destination, port and
recipient count once a long MCP approval scrolled. The separate rigor
review found a paused draft could be lost after a second invocation
changed the starting default from Ask to accepted Auto. The reviewers
passed 268 and 142 offline checks respectively.

Keep the reviewed origin, port, effect and additional recipient count in
the repeated target. Check the later page on an 80 × 24 screen. Both
hosts still reread settings during refresh but resolve the current mode
without trying to start a newly configured Auto. The real standalone
command regression originally ended after one drive instead of two.
The corrected path keeps Ask and its queue through a simulated failure
of the first rebuild. Reject a broken configuration before standalone
teardown. A further check showed an unpaused queue could still run after
that refusal. Pause it in place. All seven focused checks passed.
At `b3b5ec26e`, 28 workspace tasks and seven builds passed.
The CLI passed 33,721 checks with 83 skips.

### Sixth session review at `b3b5ec26e`

The independent policy sitting passed 123 checks. The rigor reviewer
passed 33 focused tests and traced a missed exit in the actual Ink
handler. The standalone command preserved the queue but the mounted
app still exited on return from a refused refresh. Both new mounted
refusal cases failed on that revision. Keep the chat mounted unless
refresh actually requested the swap. All four accepted and refused
cases passed on the two terminal placements. Both refusal cases typed
and submitted a new line afterwards. The reviewer independently checked
both revisions with a synthetic callback comparison.
At `51d303d98` all 28 validation tasks and seven builds passed.
The CLI passed 33,725 checks with 83 skips.

### Seventh session review at `51d303d98`

The separate policy sitting passed 67 checks. The rigor and UX reviewer
passed 43 including the two host placements for the standalone app.
Four additional in-memory Home Ink checks ran at 80 × 24 with and without
the MCP action. Each dispatched the live Ask selection from Permissions
and accepted a new message after a synthetic rebuild failure. Neither
reviewer reported an attributable finding.

### Eighth session review at `51d303d98`

The rigor and UX reviewer passed 90 checks with no finding. The policy
reviewer passed 46 and identified a case in which all network tool names
collide. The definitions were hidden but their clients retained the
previous mode for discovery.

A controlled session attached `team/read_doc` and `team_read/doc`. Both
produce `mcp_team_read_doc`. With an invalidated listing after switching
from Ask to Plan the regression counted two attempts to refresh discovery.
Immediately retire a network client whose entire approved set collides.
Keep cleanup with its session and report both failed attachments. The
corrected test recorded two closes, no further listing and no invocation.
All 33 controlled sessions passed.
At `2d58c44b5` the 28 validation tasks and seven builds passed.
The CLI passed 33,726 checks with 83 skips.

### Ninth session review at `2d58c44b5`

The separate policy sitting passed 13 checks including both new guards.
The rigor reviewer identified the corresponding one-sided display case.
A general tool can already be live under the name of a newly selected
guided tool. The ID alone could report the new selection ready before a
refresh. The dispatch capability remained with the original server.

Three setup cases reported ready for the unrelated tool before the fix.
Require the exact selection revision on the guided wrapper as well as
current availability in both chat hosts. Check it on new and resumed
sessions. The three setup and 33 controlled sessions passed.
At `c25722e64` all 28 tasks and seven builds passed.
The CLI passed 33,726 checks with 83 skips.

### Tenth session review at `c25722e64`

The policy reviewer reproduced a delivery turn that lost its temporary
restrictions after the second acceptance read narrowed Auto to Ask.
The rigor reviewer found the historic no-network prompt still in the
request, the effective MCP tools absent from `/agent` and the timeout
reason missing from search receipts.

Keep the guard across the last read and restore the live mode. A real
worker completion with acceptance withdrawn as the parent turn begins
still excludes the new tools. The following turn uses Ask. The current
prompt refers to tools offered on this request. Adapt recognized older
prompts on the runtime copy, preserving the saved definition. The agent
view lists current network tools separately. A simulated 15-second
deadline before and after admission now shows the timeout and the send
state. The focused run passed 42 checks.
At `d057c1c98`, 28 validation tasks and seven builds passed.
The CLI passed 33,730 checks and skipped 83.

### Eleventh session review at `d057c1c98`

The policy sitting passed 53 cases. The rigor reviewer reproduced a
difference between the initial settings read and the chat-specific check
when a previously present global file disappeared. A separate offline
probe showed a 69-character MCP tool name could reach an adapter with a
64-character limit.

The standalone regression failed when the settings file moved. Use the
same invocation-aware policy observation before leaving the old chat.
All seven focused refresh cases then passed.
At `0ed1c6c6e` all 28 tasks and seven builds passed with 33,731 CLI
checks and 83 skips.

Limit the complete network tool ID to the common 64-character ceiling
at review and on earlier grants. Keep shorter tools and surface omissions
in the listing and diagnostics. Never shorten an ID. Seven checks passed,
including 64 and 65 characters, one usable sibling, no usable name and
the three Search setup surfaces. At `e23cf704d` all 28 tasks and seven
builds passed with 33,733 CLI checks and 83 skips.

### Twelfth session review at `e23cf704d`

The independent policy sitting passed 59 checks. The rigor and UX
reviewer passed 56. No blocker, high, medium or regression remained.
One low concerned the route to the length explanation. A fresh quick
`/doctor` report has no MCP rows, while its deeper tier requires
separate consent. Put the omitted count and reason directly in the
local notice. Both hosts now point to `/agent` and `/mcp` at refresh.
All seven focused checks passed, including the notice with and without
a surviving tool.
At `0fc2c2a05` all 28 tasks and seven builds passed. The CLI passed
33,733 tests and skipped 83.

### Thirteenth session review at `0fc2c2a05`

The separate policy sitting passed 87 offline cases. The fresh rigor
and UX reviewer passed 54 and rechecked the earlier notice. Neither
found a blocker, high, medium or regression. The remaining low concerned
two servers with a shared tool ID and a distinct usable sibling on each.
Only the shared ID disappeared, without explaining why.

Both complete and partial collision tests missed the notice before the
fix. Show an explicit local warning for a duplicate MCP tool ID. Both
cases then passed, with both distinct tools still offered in the partial
case. The change affects observations and notices only.
At `7d296c57d` the reviewer independently rechecked both tests and
closed the low. The workspace passed 28 tasks and seven builds. The CLI
passed 33,734 checks with 83 skips. Rounds twelve and thirteen close
the controlled session increment. Full command entry, including standalone
profile injection, the installed package and platform qualification
remain part of unit 6. No production profile has been activated.

## Unit 3b plan and decision review

[ADR-0218](../../../decisions/0218-isolate-search-credentials-and-journal-account-tests.md)
records how a key replacement affects projects and how to test an account
before a session exists. The first independent review identified a stale
count when another project joins while one leaves, loss of custody,
interruption before and after native admission, and late replies. Bind
the review to the project revisions and distinguish a temporary lock
from a retired generation. A test never grants chat permission. The
second reviewer requested explicit checks of the active keychain marker
at every admission and preservation of the prior dated verification
after cancellation. The reviewer confirmed both corrections on reread.

- Use the operator journal for project impact and recoverable setup.
  Keep all key material and the private verification data in an isolated
  OS service. Exercise rotation, removal and interruption on a temporary
  operator home with a synthetic store.
- Test and chat share a typed, bounded POST. Keep the intentional account
  test separate from chat effects. Verify the request, charge warning,
  credentials, refusals, bounded evidence and delivery with controlled
  services. Never start a paid request for qualification by default.
- Expose the same setup and status through both hosts, protect drafts
  and require deliberate selection for this project. Exercise granted
  authored agents and the built-in agent, including Auto and a missing
  model connection. Keep the production profile closed pending evidence.

## Unit 3b controlled implementation

The project-impact reader at `14223f070` hashes the ordered current
decision identities while it counts them. It returns neither project
names nor paths. At `7f89c6b1e` the interactive paid route raises
[Auto acceptance](../../../reference/cli/command-permissions.md#the-acceptance)
to version 3. Older acceptances no longer suffice. A version number
cannot turn on a profile.

At `82314e11a`, Home, its chat and standalone chat share a masked
account flow. Store, check and select are separate actions. Each
replacement requires new project consent. A failed keychain delete
leaves an explicit cleanup step. Local withdrawal can use the last
record after interrupted publication without inferring an active key.
The host supplies the qualified profile. No normal launch enables a
live destination.

The original built-in definition keeps its config-only exclusions.
Only its chat registration substitutes one [typed request](web-execution.md)
and a tier 3 effect for the workflow transport. The first-party chat
agent gets a runtime grant. An authored agent needs the explicit tool.
Both check the project, current billing generation, approved recipients
and current mode. They use the same turn counter as guided search.
Account tests use a separate management journal. Each confirmed test
can send at most once. No card, terminal result or journal displays a key.

The workspace passed 28 lint, type and test tasks plus seven builds.
The CLI passed 33,782 tests with 83 skips. A first gate caught two
stale pins for risk version 2. Update the acceptance cases and action
description alongside the text. The earlier hard stops remain intact.

### First keyed review at `82314e11a`

The separate policy and rigor sittings both reproduced a late send
when a synthetic synchronous keychain read took 15,050 ms. An event
loop timer could not interrupt that wait. The popup review reproduced
the Ctrl+C, charge explanation and cleanup errors using synthetic
operator data. Seven new or extended checks failed before fixes.

| Observation | Correction at `acf6cf478` |
| --- | --- |
| A synchronous wait could exceed the deadline before native admission or response completion. An access change during lookup could lose the reason for refusal. | Check the monotonic deadline across synchronous work, including admission. Keep the stopped reason through transport normalization. |
| A newer test hid a previous unresolved charge. | Keep outstanding identities and a conservative uncertainty flag beyond the bounded set. A late completion may clear its own pending entry. It cannot replace a newer result or verify the account. |
| Ctrl+C in the masked field reopened the account and Esc had the same result. | Return on Esc with a cleared field. Close the flow on cancellation. |
| The data-use explanation described account-free search after selecting the API. A saved MCP Auto stop looked like a paid-search stop. | Explain the active service and charges. Name the separate MCP decision and the project off switch. |
| A retired-value cleanup error advised removing the replacement key. | Direct each recovery to its own action. |
| An explicitly granted authored chat could run a search while reporting it unavailable. | Supply the keyed review to fresh and resumed holders of the grant without enabling built-in MCP management. |

All 105 focused checks passed after correction. The workspace passed
all 28 tasks and seven builds, including 33,789 CLI tests with 83 skips.

### Second keyed review at `acf6cf478`

All three reviewers confirmed a settlement-order issue. Confirm a
second test while the first is waiting for a response. If the first
settles during the second lookup, its journal update used to invalidate
the second confirmation. Bind the initial confirmation to the reviewed
revision. During lookup check the active identity, phase, start, key
generation and live authority. Both completion orders now have coverage.
The independent rerun observed two simulated sends and no pending
attempt.

The reviewers also identified an interrupted replacement that still
offered new chargeable actions on the old key. While staged, explain
which key remains in use, keep the existing selections and limit setup
to repair and withdrawal. Invalidate outstanding setup reviews. Do not
promise a discard action after switching. Name HTTPS port 443 and
explain that search charges can exceed the model budget on the private
card as well as in setup.

**Test isolation exception.** A reviewer ran the account suite during
construction of the new staging test. The test picked up the intermediate
working tree before the rejecting resolver was installed. It reported
the sent/key-rejected branch, consistent with a request reaching Exa
and an HTTP 401. The request used the fixed account-test phrase and a
synthetic value in a temporary home. No operator key or project content
was involved. No independent external receipt was obtained. This is
neither a qualification test nor evidence of provider readiness.
Remove all implicit network access from keyed transport. Require the
host to supply an explicit capability. Give test profiles only fake
lookup and connection functions. Wait for reviewers to finish before
editing the tree they exercise.

The controlled run at `f8958380a` passed 108 focused tests, 28
workspace tasks and seven builds. The CLI passed 33,792 tests with
83 skips.

### Third keyed review at `f8958380a`

The independent reviewers each ran the 34 isolated account and
transport checks. They found three gaps beyond those checks.

- A superseded test could disappear from the outstanding list with
  no receipt of its own. Record the identity, send status and outcome
  alongside the current operation in an append-only revision. The
  later check still owns its own verification.
- A host without a profile could conceal the earlier dated observation
  or hide an unresolved charge after removing the key. Separate the
  local observation from live eligibility. Allow a read-only view of
  unresolved tests even after removal.
- The management test did not retain the raw work owned by the host.
  Pass the owner from the shared settings operation through setup and
  confirmation. Hold a lookup beyond timeout and a close beyond receipt
  with the real work scope. Each must retain ownership until settlement.

Five checks failed before correction. All 112 focused tests passed
afterward. The preliminary readiness mismatch did not reproduce in
the actual chat. The active tool getter checks the profile again.
At `6a9d2ab30` all 28 workspace tasks and seven builds passed,
with 33,796 CLI tests and 83 skips.

### Fourth keyed review at `6a9d2ab30`

Both independent reviewers passed the 38 isolated checks. They found
a separate management path that needed the enclosing host eligibility
check already applied to chat. The private test now checks the current
host and keyed profile through native admission. Local removal remains
available. Reject a setup view whose account generation changed between
the local observation and obtaining the live binding. Never show the
old verification next to a new chargeable action. Preserve a prior-key
receipt when a rotation stopped a test before send.

All three new checks failed before correction. All 115 focused checks
passed at `0002ed128`, followed by 28 workspace tasks and seven builds.
The CLI passed 33,799 tests with 83 skips.

### Fifth and sixth keyed reviews

At `0002ed128`, both cumulative sittings passed all 41 account and
transport checks with no blocker, high, medium or regression. The
rigor reviewer found two low usability issues. Plan showed the advice
to switch to Ask without an action for authored chats. Tie that action
to the mode port independently of MCP refresh. Pending cleanup hid
the date of a successful check of the new key. Show both observations
in the account, test and selection views. Three new checks reproduced
the findings before correction. All 118 focused checks passed after
the change at `581d66858`. The workspace passed 28 tasks and seven
builds, including 33,802 CLI tests with 83 skips.

At `581d66858` two new reviewers independently passed 98 isolated
tests each and verified both fixes. Neither found a blocker, high,
medium or regression. Both identified the same low display issue when
reopening a staged replacement locally without an eligible host.
The previous check date and warning about existing project spending
were hidden. Reproduce it both without a profile and with an inactive
host. Retain the saved generation for display only. Keep the local-only
status and restrict the actions to discard and removal.

The new regression failed on the missing date before the correction.
At `b9cbf4b5a`, 119 focused checks, 28 workspace tasks and seven builds
passed, with 33,803 CLI tests and 83 skips. Both reviewers reran the
regression on that revision. Both confirmed the date, warning,
local-only status and two repair actions with no additional send.
This closes the two cumulative reviews of the controlled path.
Live service, OS and normal-entry qualification remain separate.

## Unit 4 implementation plan

Two independent readings of [ADR-0219](../../../decisions/0219-read-static-pages-as-bounded-live-evidence.md)
preceded code. The policy reviewer identified a cross-terminal lifetime
gap. Bind a launch to the generations it observed even after another
terminal removes a host and approves its replacement. Reconcile initial
and refreshed removals separately from suspension. The product review
required useful extracted text for a read, independent attempts, and
a distinction between parser choice and qualification. Both reviewers
confirmed the revised decision.

Keep the comparison journey together for review. Implement these
boundaries within that increment.

- Limit HTML work to an inert, lazy CLI parser with bounded retained
  structure. Measure the annotated corpus, malformed structure,
  cancellation and excerpt cuts. Check the actual package closure.
  The registry dates for the candidate, parse5 and entities are
  2026-11-07, 2026-11-07 and 2026-10-29 respectively. All clear the
  [cooling window](../../../standards/architectural-principles.md#9a-dependency-bump-cooling-window).
- Bind the narrowed GET to project, invocation, recipients, interactive
  mode and the reviewed URL through native admission. Update Auto
  acceptance. Repeat the removal and re-addition with an old and a new
  invocation. Preserve authored HTTP and workflow controls.
- Use the same live observations for source inspection and the optional
  structured-hit picker. Test identity, expiry, charge and refusal text,
  both terminal layouts, the page limit and direct comparison. Verify
  that attempts cannot upgrade evidence or grant permission.

## Unit 4 controlled implementation

At `afb2be236` the Auto text and action list moved together to version
4. The older acceptance no longer suffices. The hard-stop table hash
did not change. At `25e788709` the engine keeps the domain refusal fatal
and reports fixed local page recovery and limit messages. The host at
`874a15184` uses only the original built-in definition and a private,
identity-bound projection for a page. The authored tool and the workflow
tool keep their existing effect policy. No default production profile
enables a page read.

The [permission checks](../../../../apps/cli/src/web/page-permissions.test.ts)
use two independent invocations in one process, including withdrawal,
startup and refresh observations of a missing domain and a new selection
in a later generation. The [chat checks](../../../../apps/cli/src/chat/session-host.test.ts)
include an Auto comparison of two guides (30 versus 15 seconds), the
five-read bound, cancellation of an outstanding review on local withdrawal,
recipient changes, rejection, old acceptance and a redirect. The
[popup checks](../../../../apps/cli/src/popups/web-access-session.test.ts)
cover independent port selection, withdrawal and explicit selection of
multiple structured hits. Two initial batch tests exposed the previous
manual input row keeping focus when new hits arrived. Reset the row
on opening the picker.

The [annotated corpus](../../../../apps/cli/src/web/page-evidence.test.ts)
retained 30 of 30 expected passages after whitespace normalization and
checking verbatim code indentation separately. All ten empty or excluded
examples produced no evidence. The [transport checks](../../../../apps/cli/src/web/page-transport.test.ts)
use explicit lookup and native-response fixtures. The [live source checks](../../../../apps/cli/src/web/live-sources.test.ts)
exercise exact URL joins, expiration, count and byte limits. These tests
use synthetic content only. They establish no live model answer quality.

### Extraction trial

On macOS arm64 and Node 22.23.1, run the actual extractor after two
warmups for each synthetic fixture. Use the same process for 30 sequential
samples. Observe gaps with an independent immediate callback. HTML inputs
repeat the guide, broken formatting and deep nesting patterns from the
[initial trials](#local-trials-before-activation). The limit case repeats
one main paragraph. Times in milliseconds include decoding and bounding.
There is no pre-increment page operation to pair against. This trial
excludes network, startup, rendering and model response.

| Input | Reads | p50 | p95 | Worst | Largest observed gap |
|---|---:|---:|---:|---:|---:|
| 256 KiB guide | 30 | 9.42 | 9.81 | 9.98 | 1.58 |
| 256 KiB malformed formatting | 30 | 10.13 | 10.42 | 10.45 | 1.76 |
| 256 KiB nesting beyond the bound | 0 | 0.32 | 0.36 | 0.49 | 0.35 |
| 256 KiB plain text | 30 | 1.61 | 1.65 | 1.66 | 1.96 |
| 1 MiB guide | 30 | 26.66 | 27.16 | 27.40 | 1.72 |

Frozen offline installation passed after resolution. Production audits
of the prior and candidate lockfiles returned the same 58 advisory
identifiers, including two critical and 18 high. None named an added
package. These remain an open dependency review item. Local bundle
closure verified 248 outputs, 1,063 inputs and 18 declared external
dependencies. The HTML parser appears in the lazy page chunk.
Installed cross-platform proof remains a distinct gate.

### Initial full run

The first workspace run exposed an asynchronous dependency on ordinary
startup, a static import of popup-only text handling, two literal hints
and network tests still supplying the old Auto acceptance. The Home
mount failure left one waiting CLI test worker. Stop that worker and
rerun after correcting the startup path. Preserve the synchronous
boundary on an empty home. Use the existing verified project identity.
All 106 startup, input, lazy import, resume and legend checks and all
72 focused session cases passed. The second full run passed all 28
tasks and seven builds with 33,886 CLI tests and 83 skips.

### First page review at `874a15184`

The three independent sittings covered permission lifetime, extraction
and terminal use. They found two high issues in evidence. A leading
empty cell moved a value to the wrong unit and a successful HTTP status
could turn an error heading into a read. Preserve row positions, including
hidden cells. Refuse ambiguous spans. Recognize error labels in titles
and Markdown. Keep visible body content when only a hidden template
contains an article. Withhold a dangling quantity at both output limits.
Reject a bare query delimiter that would disappear on the wire. Expire
a multi-hit observation as a group.

Carry removals through a busy claim and retry against the intersection
of the observed lists. Disclose unsettled reconciliation in settings.
On launch await retirement on a verified standard global read even when
a malformed project prevents startup. Do not install new generations
after a failed initial pin. Show Refresh tools after a paused build.
Clear the port on entry. Share the downgrade note and typed config
repair advice with the single-domain path, including a refused symlink.

All 131 focused checks, 72 session cases and 106 startup and renderer
checks passed. Repeating the 30-sample extraction trial after the fixes
gave p95 values of 10.25, 11.22, 0.37, 1.70 and 28.42 ms in table order.
The largest gap was 2.10 ms.
 The first full rerun timed out in the Home model picker
after an invocation-only choice. Its file passed all 16 cases alone.
The unmodified retry passed 28 tasks and seven builds including 33,896
CLI tests and 83 skips. The initial timeout remains unexplained.
Committed the corrections at `a1f326e26` on 2026-12-14.

### Second page review at `a1f326e26`

Three new reviewers checked the cumulative implementation. Combining
a failed project load with a blocked claim exposed loss of a pending
removal on exit. Retry on launch and disclose an unresolved failure.
Keep [negative evidence](../../../../apps/cli/src/web/page-retirements.ts)
for each affected generation when reconciliation cannot publish. The
owner-only empty file in `page-retirements-v1` has a digest of a random
generation as its name. It cannot enable a host. The next claimed
publication excludes retired generations. Check this even in an existing
chat and at the final project write. If private storage itself cannot be
updated, leave removed domains off and reconcile before re-adding them.

The rigor review identified merged footnote and revision numbers,
partial units after whitespace normalization, punctuation from empty
tables, code indentation flattened inside grids and JSON error bodies.
Preserve inline annotations and normalize before applying the parser
budget. Exclude ambiguous tails, tables containing preformatted blocks,
separator-only evidence and JSON problem details. In settings give
a specific remedy at 128 selected origins, keep withdrawal available
without a current profile and fit the partial-save warning on both
80 × 24 layouts. All 138 focused and 72 session checks passed. The p95
times for the same 30-sample trial were 10.08, 10.50, 0.37, 1.71 and
30.97 ms with a maximum gap of 1.90 ms.
The complete run passed 28 tasks and seven builds with 33,903 CLI
tests and 83 skips. The correction commit is `0fea7156e`.

### Third page review at `0fea7156e`

Three fresh reviewers identified fallible setup between a successful
initial config read and reconciliation in Home and standalone chat.
Return the config and its completed launch pin together before the model
or filesystem check. Cover unmatched roots and a refused model through
the host entry points. Surface the built-in GET in Auto in `/agent`,
preserving authored and Plan exclusions. Distinguish edits of a separate
file from edits targeting the standard path, including explicit paths.
Route the known-URL row to project settings when available.
Preserve a sent guided attempt on rate limits and uncertain outcomes.
Make the cutoff check cover annotated quantities. Distinguish time
measurements from numeric error headings.

The Home test exceeded its deadline while importing the renderer under
heavy local load. Move fixture imports to collection. Two root Vitest
attempts then stopped advancing in directory enumeration. Both had the
Cargo debug dependency directory open with 63,209 directory links.
Terminate those two runners. The source-only run passed all 214 checks
and the session run passed all 72. Exclude only that native adapter's
generated Cargo target from root and CLI test discovery.
Compare collected CLI paths to both the preceding full run and tracked
test files. All three sets matched exactly at 1,362. The isolation check
collected 1,871 files overall.
All 28 tasks and seven builds passed, with 33,914 CLI tests and
83 skips. The collection and product commits are `6ae03d380` and
`cd974b27c`.

### Fourth page review at `cd974b27c`

The independent policy sitting confirmed the startup, withdrawal,
admission and receiver changes. The two other reviewers found three
remaining cases. A failed optional profile or recipient lookup hid local
withdrawal. A reference-style footnote could hide a quantity at the
excerpt boundary. Expired failed guided attempts had no expiry notice.
Retain the local stop action even when the read profile throws. Keep
numeric Markdown lines at a clear boundary and cover a long ordered
list. Record a boolean on the existing tool display when its completed
call has a source. The notice no longer depends on the wording of a
service error. Verified a 429, an unusable response and an interrupted
continuation after eviction. The session run passed 72 cases. The
combined focused run passed 216 and the final page subset passed 147
after adding the long-list control and Enter to withdraw.
All 28 tasks and seven builds passed. The CLI passed 33,917 tests
with 83 skips at `09ceaf73f`.

### Fifth page review at `09ceaf73f`

The two independent sittings traced an interrupted marker write, a host
without the page profile and long numeric reference tables. Recover a
readable marker and journal mismatch only through claimed reconciliation,
using fresh generations. No prior choice becomes valid. Keep failed
storage reads closed. Test the gap after marker publication and before
journal append. Offer targeted withdrawal on a subsequent standard host
without an active profile when there is an existing verified choice.
Preserve completed row boundaries when the unit is in the table header.
Exercise the 400-line and serialized-byte cutoffs. All 221 focused
checks passed. The 30-sample trial gave p95 of 10.11, 10.62, 0.61,
2.15 and 29.47 ms in table order with a maximum gap of 2.97 ms.
At `ddde9d318` all 28 tasks and seven builds passed, including
33,921 CLI cases and 83 skips.

### Sixth page review at `ddde9d318`

The policy sitting traced a verified removal seen by an older standard
Home that started before the first journal existed. Give that host a
synchronous withdrawal-only observer. Compute the availability of
withdrawal on opening and refreshing settings. Cover a default path,
the explicit standard path and a separate file. The latter remains
independent. The product and rigor sitting verified the HTML fix and
noted a similar low issue in Markdown tables with no outside pipes.
Recognize a matching header, separator and complete rows. The focused
run passed 225 tests plus 106 startup and renderer checks.
The full run passed 28 tasks and seven builds. The CLI passed 33,925
tests with 83 skips at `394ca4032`.

### Seventh page review at `394ca4032`

A policy review found the reverse ordering of the earlier two-terminal
case. A delayed retry could retire a newly selected unrelated generation.
Remember observed retirements by generation once the index can be read.
Recheck the global list before a delayed startup retry. Exercise a new
name and a new selection of a retired name before the earlier window
can retry.

The other reviewer found a low usability issue with escaped line feeds
in read-only source values. Project bounded logical lines after scanning
each complete field. The new 80-column check initially exposed a gap
between the diagnostic and command masks for a synthetic password
assignment. Apply both masks on the details path. Verify separate table
rows and code indentation, unchanged escaping outside the read-only
projection and a masked value. All 680 focused checks passed.
 The
workspace run at `9bc6c5725` passed all 28 tasks and seven builds
with 33,929 CLI tests and 83 skips.

### Eighth page review at `9bc6c5725`

A delayed first observation could remove a newer choice even without a
retry. Begin reconciliation at acceptance of the global source, before
project reads. Prepare the platform dependency before that read when
needed and verify the current list against the journal under the claim.
The first invocation still has its original ceiling. Cover both eligible
and withdrawal-only starts plus contention.

The product review found that an open source document could outlive
its evidence and that a full read and an excerpt looked identical in
the chooser. Invalidate the read-only document, its acknowledged frame
and the copy surface on eviction, clearing or replacement. Keep the
operator in details with an expiry notice. Show fixed labels in the
chooser and transcript. Six new cases reproduced the findings before
the fix. Focused runs passed 686 and 136 checks with overlap.
 At
`b13ed58fa`, the 257-round resume check exceeded 15 seconds with ten
workers. It passed alone in 6.68 seconds and unchanged with eight
workers. The latter run passed 28 tasks and seven builds, with 33,936
CLI tests and 83 skips.

### Ninth page review at `b13ed58fa`

A stale global removal could retire a newer project choice before the file
revision check refused publication. Check the prepared configuration under
the claim, bind each removed generation and keep the final publication
check. Test an unrelated edit, a new selection and a changed generation
with the same file.

A successful HTTP status on a common error document could be mislabeled
as a page read. Extend the heading checks and retain measured values and
ordinary guide titles. These checks are a heuristic. A publisher can
still serve irrelevant or inaccurate content. Refresh open read-only
evidence at completion and on removal of a related source. Keep a matching
line in view and require a new paint for copy. The new regression selection
failed 12 cases before the fixes. The final three suites passed 106 cases.
The workspace run at `dcfce773f` passed 28 tasks and seven builds,
with 33,956 CLI tests and 83 skips.

### Tenth page review at `dcfce773f`

The policy sitting found a low disclosure issue after an interrupted
generation publication. Preserve the stale review refusal and distinguish
an interrupted write that can require checking choices across projects.
Exercise two affected hosts and both narrow layouts.

The product sitting identified top-level JSON error envelopes returned
with HTTP 200 and an interrupted search inside live details. Treat explicit
failure markers as an attempt while retaining nested documentation examples.
Keep typing in the search field across updates, clear its value on expiry
and search the new document. Nine regressions failed before correction.
An additional match assertion exposed a surviving placeholder line below
new evidence. Start the pending search above the inserted passage. All
191 focused checks passed after that correction.
The workspace run at `b02cf867e` passed 28 tasks and seven builds,
with 33,961 CLI tests and 83 skips.

### Eleventh page review at `b02cf867e`

The independent policy sitting passed 42 offline checks and confirmed
the interrupted retirement notice. The product sitting found a flag
split by the ordinary 4,096-unit preview field limit and a JSON status
classification sensitive to case. Keep the host's read-only fields
whole within individual and aggregate bounds, and mask before line
layout. Ordinary approval field limits remain unchanged. Normalize
top-level status keys and values before checking explicit failure.
Three cases failed before correction. The six focused suites passed
469 checks including exact flag search, masking and preview bounds.
The workspace run at `a32b3ab97` passed 28 tasks and seven builds,
with 33,964 CLI tests and 83 skips.

### Twelfth page review at `a32b3ab97`

The independent policy sitting passed 44 offline checks. Product
review found that older search hits could outlive the 64-call details
window after ordinary local calls. Retire complete groups with their
display and refresh references in a pinned document. Verify the recent
host list, link removal, the pinned page and subsequent expiry. The
mixed-call check failed before correction. All 470 focused checks passed.
The workspace run at `d5df7399e` passed 28 tasks and seven builds,
with 33,965 CLI tests and 83 skips.

### Thirteenth page review at `d5df7399e`

The two independent sittings found no blocker, high, medium or
regression. The policy reviewer passed 44 tests and product review
passed 151. Address two low usability findings. Esc from manual entry
or its review returns to the originating page list and keeps only
still-live recent selections. New sites display their next-launch
restriction before project selection. Four checks reproduced the
findings. The settings and permissions suites passed 96 tests after
the corrections.
The workspace run at `e7fc9692e` passed 28 tasks and seven builds
with 33,967 CLI tests and 83 skips. The original product reviewer
reran all four cases on both chat hosts and confirmed both corrections.

### Fourteenth page review at `e7fc9692e`

The independent policy sitting passed 44 checks. Product review
passed 153 but identified a spatial-layout error outside the corpus.
A MathML fraction could join the numerator and denominator into one
number. Reject visible MathML and ruby annotation structures instead
of assigning a value. Separate tokens across omitted visual content
and recognize self-closing foreign elements. Five new checks failed
before correction. The resulting focused run passed 202 checks.
The workspace run at `e30679342` passed 28 tasks and seven builds,
with 33,972 CLI tests and 83 skips. Thirty trials per fixture gave
p95 extraction times of 10.46 ms for the 256 KiB guide, 11.05 ms for
broken HTML, 0.36 ms for rejected nesting, 1.72 ms for plain text and
28.94 ms for the 1 MiB guide. The longest observed event loop gap
across these runs was 1.99 ms.

### Fifteenth page review at `e30679342`

Independent policy review passed 44 cases. Product review passed 158
and found other structures capable of joining unrelated quantities.
Preserve native disclosure and section boundaries and separate text at
omitted elements, including icons marked hidden from accessibility tools.
A batch save that reported unconfirmed disk sync could also queue a
success notice. Give the batch one outcome. Six regressions reproduced
both findings. All 208 focused tests passed after correction.
The workspace run at `24a69a9cf` passed 28 tasks and seven builds,
with 33,978 CLI tests and 83 skips.

### Sixteenth page review at `24a69a9cf`

The independent sittings passed 44 policy and 164 product checks with
no blocker, high, medium or regression. The one low concerned identical
labels for two successful reads. Use the ordinal of the host's live ID
in the chooser and transcript, without copying a page title or URL.
The two-read assertion failed before the correction. All 208 focused
checks passed after it.
The workspace run at `150d824e7` passed 28 tasks and seven builds,
with 33,978 CLI tests and 83 skips. The original reviewer reran the
twelve live-source tests and matched the ordinals to their suffixes.

### Seventeenth page review at `150d824e7`

Fresh reviewers passed 44 policy and 164 product checks with no
blocker, high, medium or regression. Address the three low findings.
Keep the still-live selection after an early or expired confirmation.
Require another review. Report saved-turn state and the appropriate
resume route before a restart. A 429 has a distinct sent outcome.
Display only an unambiguous normalized delay or date up to a day
ahead in live details. Keep the header and date out of the receipt.
Never schedule another request. Nine cases failed before the changes.
The five related suites passed 218 tests after correction.
The first workspace run rejected a shell command in the standalone
TUI and a question-card check missed the restored answer. Direct the
operator to the native resume picker under ADR-0122. The three focused
suites passed 194 checks, including the unchanged question-card test.
The repeat passed 28 tasks and seven builds with 33,988 CLI tests
and 83 skips at `87dc4cfcf`. The product reviewer passed 181 tests
and the policy reviewer passed 23. Both confirmed the corrections.
This closes the controlled page implementation. The separate MVP-12
planning commit `915823aab` leaves the selected search route and
the profile activation requirements in place.

## Unit 6 plan

Combine the reviewed paths at the entry points. Start with a synthetic
project and operator, recorded approvals and no external services.
Mount each interactive host in both render modes. Select one search
route at a time, inspect model definitions and completed tool rows,
count exact sends and prompts, and follow the evidence into details.
Exercise limits, refusal and recovery separately so that a missing
request cannot count as an uninterrupted positive result.

Run the paired Home and local panel trials, extraction benchmark,
offline rollback and repository checks. Record the exact controls
and limitations per profile. Collect new review results against a
fixed commit. Then reconcile the reference pages, phase register,
MVP-9 handover, release notes and remaining activation gates.

## Unit 6 integrated exercise

See the [measured results](results.md) for the scenario matrix, local
trials and activation limits. At `7b32f01c7`, thirteen cases joined the
actual Home and standalone chat paths to controlled services.

### First integration review

The rigor and policy readings found three medium issues and one low in
the strength of the evidence. At `7c73599c6` compare both search wire
formats and approval receipts, drive the queue through mounted hosts
and check the final transcript on refusal and partial completion.
The reviewers rechecked the changes.

The bootstrap check also needed to cover the lazy HTML parser.
`854edca16` aligned the usage control with the changed indentation
and 622 tests in its native and scale workload, up from 612.
A clean rerun passed all 23 usage controls and 1,204 tool tests. Retain
the check that rejects concurrent changes to developer sources.

### Second integration review

A successful keyed search with no matches could look like any other
success. Its possible cost was missing. Home input also bypassed the
keyboard path in the fixture. Four checks failed before `1b948ddd4`.
Drive the mounted Ink input, observe Home and distinguish the keyed
outcome on each row. Twenty combined cases passed. Both corrections
were rechecked.

### Third integration review

The details of an unsent search could still imply a charge. Grouped
calls hid both repeated charges and partial pages. Address the two
medium findings and one low at `bb099adb8`. Check the public preview,
count sent and unsent searches independently and include a real
truncation in the combined task. The 28 combined cases passed.
The workspace passed 28 tasks and seven builds, with 34,016 CLI
tests passing and 83 skipped. The findings were rechecked.

### Fourth integration review

Two reviewers identified the same medium finding. Once the 65th call
evicted an earlier detail, three sent searches in a group could drop to
two. Reproduce the wrong count, then keep only the closed keyed status
and the page excerpt flag on the existing live row at `8d3ba99e9`.
The old targets and source text still expire. Check the group and the
individual rows. All 13 source tests passed. The original reviewer
confirmed the correction.

The first run of the 17 affected filesystem and secrets controls passed
eight. Nine stopped on stale inventory counts or a missing completed
report. At `da84d9ad0` retain all 14 original Home startup cases and
run the 27 new HTTP cases in their own suite with the shared fixture.
Keep the doctor control's 90-second limit. At `70114c205` count the
complete startup, writer, chat, registry and serializer suites and
update the independent provenance checks. Preserve the original
witnesses. The four focused files passed 82 cases. The workspace
passed 28 tasks and seven builds. The CLI passed 34,017 tests and
skipped 83.

All 17 affected controls passed on `70114c205`. The doctor control
passed all 39 cases before and after its mutation. Four cases caught
the change. Neither the test deadline nor the witness changed.

### Fifth and sixth integration reviews

At `70114c205` fresh rigor and policy reviewers reported no finding
in the fifth round. The sixth policy sitting confirmed the outcome
and custody checks. The sixth product review found a medium recovery
issue and a low coverage gap. A failed connection could be reported as
a missing host capability, sending the person to start another session.
Four mounted cases reproduced the advice. Keep the journal's unsent
classification. For that network failure, direct the person to check
their connection, details and permissions. Test the same truncated
second page in both renderers. All 156 projection and journey checks
passed. The workspace run at `cd3c53e49` passed 28 tasks and seven
builds, with 34,017 CLI tests passing and 83 skipped. The original
reviewer confirmed both changes.

### Seventh integration review

At `cd3c53e49` the independent policy and product reviews had no
blocker, high, medium or regression. One low remained. Cancelling a
keyed search during address resolution could show both an unsent
search and an unknown outcome. The before-send case reproduced the
contradiction. The after-send case already showed an uncertain outcome.
Keep that distinction on the row and in the details, without modifying
any journal or engine event. The two cases and the related source and
account tests passed all 35 selected checks. The original reviewer
confirmed the correction at `ce40947e7`. The workspace run passed
28 tasks, seven builds and 34,019 CLI tests with 83 skips.

### Eighth integration review

Two fresh readings found the earlier cancellation fix depended on a
source observation. Cancellation during journal preparation comes
before the transport can make that observation. Separately, an
admitted request with an uncertain effect could be labelled failed.
Six cases reproduced the two medium findings across the HTTP
registry, page, keyed and MCP paths.

At `2a330ddef` the registry distinguishes a host-confirmed zero send
from an uncertain outcome in the live view. At `3040c7dc7` the
interactive hosts supply that fact independently of source capture.
Keep denial, failure and uncertainty distinct in the details and
collapsed group. Preserve every journal and public event decision.
The CLI consumes the built core. A focused run started during its
rebuild still read the previous behavior. With the new build all ten
selected cases passed. The four focused files passed 340 tests with
one skip.

A CLI worker exhausted its default V8 heap near 4 GiB during the
workspace run. The test name was unavailable. Seven orphan workers
were still running during the first retry. A Home export assertion
failed and one provider test timed out. After stopping the failed retry
and its detached workers, we repeated the run with the same eight workers and
unchanged deadlines and heap settings. All 28 workspace tasks and
seven builds passed. The CLI passed 34,022 tests with 83 skipped.
Keep the first heap failure as an observation with cause unknown.
The affected registry control passed again in isolation.
The original reviewers rechecked both fixes.

### Ninth integration review

The independent policy sitting at `3040c7dc7` was clear. The product
review identified one medium issue on the original authored HTTP path.
When a POST was cancelled during effect preparation its claim was
discarded, yet the user saw an uncertain outcome. No transport receipt
exists at this point. Two assertions in the registry and authored chat
suites reproduced the error. Share the private per-call dispatch flag
with the live observer. Prior to dispatch the registry can establish
that no call was made. After dispatch require a positive observation
from the host. An interrupted transport remains uncertain. Preserve
cancellation of other tools, denial and settlement behavior.

At `cb1ac7964` and `978f0fb22`, the four focused files passed 341 cases with one skip. All twenty lint
and typecheck tasks passed. The first workspace run with seven
test workers per package hit the CLI worker heap limit again while
other workspace tasks were running. After stopping the detached workers
we repeated the run with eight workers and the other package results
cached. Timeouts, heap settings and test content stayed unchanged. All 28 tasks and seven
builds passed, including 6,535 core and 34,022 CLI cases with one
and 83 skips respectively. The exact cause of the heap failures
remains unknown. The repository's `ci:workspaces` command already
runs package test tasks serially. The original reviewer confirmed
the authored HTTP correction.

### Tenth and eleventh integration reviews

At `978f0fb22` a fresh product review and independent policy sitting
were clear. The next policy sitting was clear. The eleventh product
review found a medium recovery issue after a model destination change.
An error result from a sent request could be presented as a local denial,
losing the warning against repeating it. Reproduce it in a keyed search
with no usable results and an MCP error followed by a reused call ID.
Retain one fact per turn when the network registry returns, independent
of whether the result is useful. No query, provider ID or service content
is needed. Keep denials separate and preserve the existing recipient
check. Both regressions failed before the correction. The three focused
files passed 307 cases with one skip.
The original reviewer confirmed the correction in `9d0b56fba` and
`22ac377fb`. The repository's serial workspace test stage passed
47,243 cases with 96 skipped. The [repository checks](results.md#repository-checks)
separate this result from the incomplete package production check.

### Twelfth integration review

The new product and policy reviewers at `22ac377fb` reported no
blocker, high, medium or regression. The one low concerned a group
with a completed read and an HTTP request cancelled before dispatch.
The group showed a failure count and required expansion to confirm
that nothing was sent. The new single and plural tests reproduced it.
Display unsent requests separately from the keyed search count.
All 144 focused checks passed.

At `01e3e181c` the original reviewer confirmed the correction.
The workspace passed 47,245 cases with 96 skips. Build, format,
the 1,204 acceptance-tool tests, CLI bootstrap and bundle closure
passed.

### Thirteenth integration review

The independent product and policy reviewers found no remaining
runtime issue in the reviewed paths at `01e3e181c`. The product
reviewer identified the [live tool contract](../../../reference/shared-core/tool-registry.md#interactive-web-projections)
as a required update for the final documentation pass. The closing
two rounds had no blocker, high, medium or regression. Both used
static review of committed code and tests. The author ran the checks
separately.

This closes the controlled implementation. Read the [profile register](results.md#activation-and-handover)
and [remaining qualification](results.md#what-remains-to-qualify)
before any activation decision. The test counts do not authorize
production network access or release.

## Production qualification follow-up

On 2026-12-14 the maintainer requested all remaining work that can be
performed independently on development. Start from `d11261d90`. Use the
[protocol](qualification.md) and [previous observations](results.md).
Keep the three work groups below separate from a release decision.

1. **Step 7.** Profile the real bundle and CLI test workers. Reduce
   measured loading or retention, connect both interactive entry points
   to the same host-owned profile decisions and test a closed build.
   Do not infer qualification from a key, an SDK or a successful test.
2. **Step 8.** Exercise cross-process withdrawal and recovery, repeat
   paired measurements and the checks possible on the local platform.
   Prepare reproducible search and answer grading with synthetic data.
   Keep service rights, paid trials, participant observations and native
   platforms separate from offline coverage.
3. **Step 9.** Rehearse rollback and audit the eligibility of each
   capability against the evidence. Update the operator and reviewer
   handover. Leave every unmet profile closed. Run the repository checks
   and keep skipped, incomplete and failed results visible.

Use fixed commits for each group's independent review rounds. Reproduce
findings and recheck corrections. Changes to network authority still
require the [full acceptance bar](qualification.md#exit-checklist).

### Step 7 · Home and closed installation

`cb97d3676` moves chat imports behind session launch and separates
the terminal and driver helpers used at startup. The bundle check
walks static imports from Home. Both standalone entries and Home use
the [same installed table](../../../../apps/cli/src/web/network-targets.ts).
It had no entries at that revision. [ADR-0224](#standard-build-and-on-demand-research) later enabled validation profiles. An explicit configuration path is eligible only for
a separately qualified authored HTTP profile. No setting opts into a
build profile.

The first product and policy review found a suspension gap during Home
replacement, custom path scope and an unnecessary credential probe.
Three new regression cases failed before `1686102b1`. Refresh now
runs before asynchronous loading, custom paths stay isolated and bare
Home avoids the legacy live-only credential probe. The focused tests
and the wider host suite passed (759 tests, one skip). The second pair
confirmed these corrections and found a packaging test regression.
The old adapter fixture stopped at `HOME_ENTRY`. In `d70dd692b` it
now exercises both rejection of eager chat and acceptance of deferred
chat. All 117 packaging tests passed, as did the 1,204 tool tests.

Two further independent product and policy pairs checked the cumulative
range `5e3032c82..d70dd692b`. Neither found a blocker, high, medium
or regression. These were static checks. The author ran the tests and
[Home measurements](results.md#home-after-deferring-chat).

### Step 8 · Independent processes and trial preparation

A second Node process opens the same temporary operator and
project as a mounted chat. The parent controls DNS and connection
responses. The child runs the real writers. Its only actions are
withdrawing a search selection, a page origin or the project’s Auto
grant for the team tool. The focused run first stopped in the fixture
on a TypeScript parameter property. The child now uses the existing
`--experimental-transform-types` path. Withdrawal during resolution
returns `tool_unavailable` in the visible transcript. A quota refusal remains
`tool_denied`. See the [journey](../../../../apps/cli/src/chat/web-journey.test.tsx).

The [trial tool](../../../../tools/web-qualification/README.md) freezes
the bilingual evaluation inputs and six answer tasks. The test records
are synthetic. No trial traffic, paid model, participant score or
authority change follows from passing the tool tests.

#### Dependency maintenance

The dependency refresh followed [the cooling window](../../../standards/architectural-principles.md#9a-dependency-bump-cooling-window).
The MCP SDK moved from 1.29.0 to 1.32.2 and smol-toml from 1.7.0 to
1.9.1. Those version bumps added no direct dependency or production override.
Separately, [ADR-0219](../../../decisions/0219-read-static-pages-as-bounded-live-evidence.md)
introduced the CLI parser `parse5-sax-parser` for controlled integration.
The parser and its two transitive dependencies passed the cooling-window
check recorded in the page work above. Production review remains open. SDK types stay inside the MCP package. A temporary workspace constrained resolution to published
versions, then dropped the constraints before frozen installation.
All 14 changed versions were published by 2026-11-29. The SDK allows
both majors of its transitive `@hono/node-server`. Version 2.1.11 was
published on 2026-11-20 and requires Node 20 or newer. Local checks
covered 23 installed dependency edges and strict peers. The frozen
workspace installation reused cached packages. The MCP suite passed
281 tests. These checks establish version compatibility on this host.
Keep the production dependency review open.

#### Repeated Home tests

The first-run test could release an uninitialized callback while Home
was already loading but still importing chat. The latch now exists
before loading starts and the test observes the build. In export, a
fixed number of flushes could expire ahead of the report. The test now waits for the
workflow list, detail and chord frames before advancing. The real
answer guard and early refusal tests stay in place. Both renderers passed
the focused export check. The first-run test passed under load.

#### Independent reviews

- The first pair examined `d70dd692b..db3f3a66c`. In `afcbda3b4`,
  the correction bound the scoring inputs to exact fixtures, distinguished charges by
  outcome, counted stale results as misses and blocked critical answer errors.
  The fixture now waits for the writer before cleanup and resolves
  the temporary root and module preloads in the child.
- The next pair checked the updated range. `341946d7e` documents
  and exercises the [SDK receive limit](../../../reference/shared-core/mcp-integration.md#discovery-and-result-ingress-bounds)
  against a real child. All 282 MCP tests passed. `2240f65de` requires
  response bytes for completed lookups, compares claim support before
  rounding and checks the real temporary directory.
- A third review identified inconsistent accounting for sends.
  `91d669bf1` rejects service charges and response bytes on an unsent
  query and allows a sent throttle with no response body. The 15 scoring
  tests passed.
- Two more independent product and policy pairs reviewed
  `d70dd692b..91d669bf1`. Neither reported a blocker, high, medium or
  regression. The final low concerned recording an outdated result.
  The [guide](../../../../tools/web-qualification/README.md) and test at
  `628c1c806` distinguish a stale miss from an incorrect claim of a hit.
  The scorer is unchanged. All 15 tests passed and the reviewer
  confirmed the correction.

The reviews were static. The author ran the checks. See the
[combined evidence](results.md#follow-up-verification) for the two Node
versions and the remaining platform requirements.

### Step 9 · Rollback and handover

The [rollback exercise](results.md#downgrade) used the older session
store, both bundled CLIs and separate processes for the permission
checks. The [activation sequence](qualification.md#from-a-closed-build-to-an-approved-profile)
identifies what each candidate needs and how to record the decision. No service
trial or real account participated in this follow-up. No profile has
sufficient evidence for activation.

Two independent product and policy pairs reviewed `628c1c806..667fb2db3`.
The first found no discrepancy. The second verified the reported counts
and timings and identified one low. A Linux profile matches a platform
and architecture across both glibc and musl. The activation instructions
now require installed evidence for the entire selected scope. Partial
evidence keeps the entry closed. Neither round identified a blocker,
high, medium or regression. Both used static inspection. The author
ran the checks in the [results](results.md#follow-up-verification).

### Local validation on macOS arm64

The maintainer requested a private trial (superseded by [standard validation](qualification.md#try-the-standard-build))
on 2026-12-14. The trial build at `8e9fcbbcb`
selected a separate target at bundle time. The ordinary and trial
metafiles must each contain the expected table and exclude the other.
The [selector](../../../../apps/cli/src/web/installed-profiles.ts) still
checks the current platform, architecture, terminal and config path.
That trial kept an empty distributed table. The [standard build](#standard-build-and-on-demand-research) superseded the trial.

An unauthenticated initialization and tools listing on the public Exa
endpoint provided the schema for `web_search_exa`. It passed the local
tool mapping. No search, model request or account test was sent.
In a 110 × 30 pseudo-terminal with a temporary home, networking blocked
and the keychain replaced, a configured model reached the connection
review. Without a model, the trial pointed to `/models`. The ordinary
bundle kept both search routes unavailable under the same model setting.
With a fresh temporary home at 150 × 55, the local save wrote only the
registration and led to a separate tool check review. The page hostname
and personal key menus opened. The trial build rejected an alternate
output directory and package staging. Of 1,070 inputs in each bundle,
only the target module differed. The bootstrap runner passed all 177
checks on a temporary copy of the trial output with the matching
version on Node 22.23.1. These checks establish setup behavior only.

On the same runtime, workspace lint, typecheck and tests passed all
28 tasks with cached dependencies. The suite reported 47,266 passes
and 96 skips. All seven build tasks, bundle closure, ordinary bootstrap,
test isolation, import and dependency checks and 1,219 acceptance-tool
tests passed.

#### Trial reviews

Three independent reviews of `9d12f5ccd..979e4bf8a` identified two
corrections. Package staging affects the ordinary build even before
the trial configuration loads. The launcher at `8e9fcbbcb`
now refuses it before either build. The regression test at `8e9fcbbcb`
covers empty and nonempty values. Both real refusals left existing
output inventories unchanged. The next successful build produced the
same two entry digests. Tool lint, ordinary closure and all 1,220
acceptance-tool tests passed.

The guide starts in a disposable directory, distinguishes the shared
startup default from the effective mode and includes restoring settings.
It covers prerequisites and both search paths. Separately, `ba718e366`
formatted the website example for the repository check. The parsed
workflow and execution plan were identical and the keyless run completed.
The full format check passed.

The second group reviewed `9d12f5ccd..ef55014ca`. Home submits the
first message immediately and a later mode switch may leave tools
disconnected. The disposable project now starts in Ask. Under all
four global defaults the resolver selected the project value and
preserved the global file. A fresh terminal run with Plan saved globally
reached the guided connection review with that project setting. The
instructions repeat the model selection after restart.

The successful build points to the same disposable project instructions.
A shared check at `8e9fcbbcb`
rejects linked output directories in the launcher and the trial config.
Both link directions passed their refusal tests on macOS. The staging
and alternate output checks passed again. All 1,221 acceptance-tool
tests passed.

Two fresh product and policy pairs reviewed the cumulative range
`9d12f5ccd..022bafe9b`. Neither found a blocker, high, medium or regression.
The last low concerned an older CLI on PATH. The guide now names the
paired ordinary build and links the [downgrade evidence](results.md#downgrade).
The reviewer confirmed the correction. In Bash and Zsh the documented
project setup selected the two expected versions and wrote the local Ask
preference. The checks used the existing binaries with `--version`.

Reviews were static. The author repeated the workspace suite with
the same pass and skip counts. The final trial configuration passed
its typecheck, build, output checks and isolated terminal setup. The
ordinary bundle, tool lint and repository format checks passed.
Live search, account usage and production approval remain open.

## Standard build and on-demand research

**2026-12-15 · development · macOS arm64 · Node 22.23.1.**
[ADR-0224](../../../decisions/0224-review-built-in-web-requests-at-use.md)
at `100918d60` superseded the separate trial. The regular build at
`3ca14725d` enabled public research at the point of use, personal search
accounts and supported public HTTPS Bearer connections. Auto version 5 required fresh acceptance at that step. [ADR-0226](#optional-web-limits) superseded it with version 6. Existing restrictions and withdrawals survive.
The two reviews led to corrections in `b781a47f5` and `896e75a7b` for
tool offers, status, cleanup, controls and the reason for review.
The paid Plan test in `6595c4919` checks the cost disclosure and both
answers with an offline transport.

### Search stopped after three completed calls

The maintainer's [two reports](results.md#standard-build-validation)
reproduced the same local refusal in Ask and Auto. The local limit worked as configured.
The engine ended the turn before the model could finish its answer. [ADR-0225](../../../decisions/0225-keep-web-evidence-at-the-turn-limit.md)
at `6cf8064f3` separates local exhaustion from a stopped service.
Four failing chat cases covered excess calls in one batch and a
later attempt after the offer disappeared.

- `5e535ec7e` preserved earlier results and the provider's pairing
  data. The skipped call gets empty arguments and a fixed result.
  Only the host can classify this refusal. The ordinary correction,
  tool-round and recipient checks still apply.
- Three independent reviewers examined the runtime, policy and user
  experience. `2c2890751` carried the skipped call through the live
  display without a send. The answer and its copy exclude earlier
  progress text. A service stop retains separate guidance.
- Three fresh reviewers checked the cumulative change. `34bb0a72c`
  corrected the advice when no tool corrections remain and verified
  each search excerpt against its own call ID. It also aligned the
  Auto description and observed the Home transition directly in a
  timing-sensitive test. A separate read-only review through that
  commit found no blocking issue.

The model can still fail to produce an answer. In particular, a
provider adapter that rejects an unadvertised tool as a protocol
error can stop a later request before dispatch. The tests cover
batches of advertised calls and later calls that reach the engine.
No additional search, paid fallback or wider approval was introduced.

### Verification of the standard build

Workspace lint and type checking passed 20 tasks. The regular build
passed seven tasks. Bundle closure and the compiled bootstrap and CLI
smokes passed. The import, engine dependency and test isolation checks
passed. The two additional view tests changed Vitest's permanent usage
inventory from 622 to 624. The check caught the mismatch. `7e8bde069`
updated the count without changing the 71 native children or deadlines.
All 1,219 acceptance-tool tests passed on repeat. The full
[usage controls](../../../../tools/usage-coverage-controls/README.md)
then passed all 23 mechanisms, all 624 permanent cases and the checks
on 71 native children. Formatting passed for tracked sources and the
corrected inventory file.

In isolated 80×24 and 110×30 terminals Home showed
on-demand search and page reads. Viewing the controls did not grant
a domain or accept Auto. The personal account and third-party service
tests used fixtures. The maintainer's live report predates this fix.

The six library suites passed 13,230 tests with 13 skips across runs,
including a repeat of all 227 core files after the first review
(6,545 passed, one skipped). The combined workspace run lost a CLI
worker at its heap limit. The CLI was checked in groups, including
separate Home files. The popup timing cases passed in isolation.
The Home model-switch group also hit the heap limit in a grouped
run. All 29 tests in that file passed alone without instrumentation.
The [intermittent worker issue](results.md#follow-up-verification)
remains open. These results do not establish a single green workspace run.

After the corrections, the focused run passed 983 tests across 20
files with one skip. It covered Web, network MCP, session hosting,
both render modes, the mode controls, Home startup and the scripted
chat journeys. Use the [standard build check](qualification.md#try-the-standard-build)
for live follow-up. The [production gates](results.md#what-remains-to-qualify)
remain open.

## Optional Web limits

**2026-12-15.** [ADR-0226](../../../decisions/0226-make-web-turn-limits-optional.md)
at `a62820bd3` follows the maintainer's request after the limit fix.
A separate review checked the decision against paid search, Auto
acceptance and operator preferences. Before implementation, the
new tests failed on both the Off default and a one-search cap.

- `11f7e3bfe` added independent operator [Web limits](../../../reference/cli/settings.md#web-limits)
  and Auto version 6. Existing account and project choices survive.
  An earlier Auto acceptance cannot authorize unattended research
  with the new defaults.
- Three reviewers checked runtime behavior, product experience and
  policy. `1ba84373b` clarified when saved changes take effect, updated
  the [downgrade procedure](../../../reference/contracts/config-spec.md#proposed-wave-3-chat-policy-and-preferences)
  and covered two messages sent together, a lower search cap on
  resume and the credit warning when restoring preferences.
- Three new reviewers examined the combined changes. The separate
  review of consent, billing, privacy and storage found no blocking
  issue. `a44f67d4e` clarified when Search setup and tool refresh
  are available and how to verify [personal Exa selection](../../../reference/cli/chat-session.md#use-a-personal-exa-key).

The [controlled results](results.md#optional-web-limits) cover all three
routes. The CLI selection passed 1,637 tests across 60 files with one
skip. Four Home files passed 137 tests. Shared passed 2,001 tests with
one skip. Workspace lint and type checking passed 20 tasks. The regular
build passed seven. Bundle closure, both compiled smoke checks, tracked
source formatting, isolation, import fences and engine dependencies
passed. One acceptance-tools run observed a change of Git HEAD and
index during the coordinator check. All 1,219 tests passed on a stable
checkout at `11f7e3bfe` and again at `1ba84373b`.

In isolated 80×24 and 110×30 terminals the compiled Home opened both
rows at Off. Cancelling wrote neither setting. A separate run confirmed
the file reformat prompt, saved two searches and seven page reads,
then removed the two settings independently. No live paid account,
provider traffic or production qualification was part of this change.

## Development verification and reliability

**2026-12-15 · `322541c09`.** The [live adapter observations](results.md#live-adapter-checks)
exposed long first excerpts in guided search. Preserve the optional
publication and author lines with each link, and share the remaining
budget across passages. Reject ambiguous boundaries for that layout.
The response stayed unverified. That revision preserved the keyed
route, approval flow and 8,192-byte limit.

A separate local reproduction of a Home worker failure sampled Ink
rendering a detached layout after a model switch. Ink 7.1 clears the
static reference on direct removal. Removing the containing box could
leave the old layout attached to the root. Render Home's inline
scrollback beside that box, with the same transcript generation and
width suspension. Standalone chat owns its own scrollback.

Both the [later-link case](../../../../apps/cli/src/web/search.test.ts)
and [same-root return](../../../../apps/cli/src/render/tui/chat-header-inline-style.test.tsx)
failed on the earlier implementation. A repository test run started
before the source update also failed those two cases. Use the fresh
run in [development verification](results.md#development-verification).
Three concurrent copies of the 29 Home HTTP cases then passed under
the same 1,100 MiB heap setting. See [source inspection and chat lifetime](results.md#source-inspection-and-chat-lifetime)
for the measured UI follow-up.

Three independent reviewers examined Ink, guided search and the
privacy and test boundaries. The first round reproduced an indented
Japanese passage reduced to an ellipsis. Both the `Text` and
`Highlights` cases failed on `322541c09`. At `ab76b0c63`, a leading
indent alone no longer counts as a word boundary. The return-to-Home
test also checks that the terminal still holds the message exactly
once and that the renderer did not clear scrollback.

Three new reviewers examined the complete change. The second round
exposed a second way to lose a passage. Long indentation could fill
its share before any words were visible. A bullet could become the
last word boundary before a long Japanese passage. A follow-up also
reproduced the loss with a completed link earlier in the passage
and with an indented personal account result.

`df273f6e2` reserves a single separator after the MCP body label,
accounts for indentation before clipping and checks the token being
cut for a possible link. Completed links earlier in the text
stay visible. Both routes now exercise long passages, completed
links and cuts inside linked paths. The [verification record](results.md#development-verification)
keeps local observations separate from the service measurements.
Two fresh cumulative reviews of the corrected CLI files, one before
commit and one after, found no material regression. A separate review
checked the evidence and qualification boundaries in the eight updated
documents.

### PR 107 follow-up

The [publisher comparison](results.md#pr-107-catalog-check) caught a
change in the validator bundle. Two independent rounds examined the
shared parser correction at `b98355bdf` together with the local and
hosted checks at `83d92d150`. Each included a separate assessment
of chat permissions and URL handling. Neither round found a material
regression. The publisher, its review pins and production trust
settings remain unchanged.

## PR 107 review corrections

The [correction record](pr-107-corrections.md) covers the three reports
against `d5c841df6`. It separates the network and chat changes from the
website receiver upgrade and the MVP-12 planning edits. The earlier
[results](results.md) keep their original measurement scope.
