# MVP-7 integrated results

**2026-12-14 · development · controlled implementation.** The
[phase plan](../mvp-7.md), [qualification protocol](qualification.md)
and [implementation history](implementation-log.md) separate the decision,
the code and the evidence. The comparison starts at the pre-Web integration
tree at `a7595b0a5`. The independent planning change at `915823aab`
documents MVP-12 and includes a separate account-free search assessment.
The single-route rule remains in force.

## Activation and handover

| Profile | Evidence available | Disposition |
|---|---|---|
| Operator HTTP policy and editor | [13a](implementation-log.md#g30-row-13a), [13b](implementation-log.md#standalone-chat-and-the-private-review-13b), [13c](implementation-log.md#home-and-global-permissions-13c) | G30 implemented with controlled dispatch. The global list alone grants no tool. Production authored HTTP still needs a qualified host. |
| Guided Exa MCP | Installed SDK, synthetic listing, exact namespaced identity, one phrase, bounded server text, refusal and withdrawal | Controlled only. A separate live listing passed local mapping. Integrated schema, retention, ranking, rights and availability checks remain open. [No backup pair qualified](../../../analysis/account-free-search-2026-12-14.md). |
| Personal Exa key | Separate account generation, masked management, durable account test, tier 3 chat calls and per-turn cap | Controlled only. No paid trial or native unattended credential qualification. No automatic fallback. |
| Built-in GET | Selected project origins, live retirement, static extraction and source details | Controlled only. Complete the installed dependency, platform and quality checks before activation. |
| Built-in network MCP | Registration, selection, independent Auto subset, SDK admission, cancellation and revocation | MVP-A21 network implementation is controlled. Return V6 and V7 to [MVP-9](../mvp-9.md#acceptance-and-evidence) with real transport, cross-process and platform qualification open. Existing local stdio remains independent. |

[ADR-0217](../../../decisions/0217-bind-chat-network-access-to-the-reviewed-request.md)
resolves the D90 policy review. D49 grants no command exemption.
[ADR-0218](../../../decisions/0218-isolate-search-credentials-and-journal-account-tests.md)
and [ADR-0219](../../../decisions/0219-read-static-pages-as-bounded-live-evidence.md)
govern the account and page profiles. Version 4 of Auto acceptance
cannot enable a closed profile. Keep setup traffic, model offers and
native sends closed for unqualified capabilities. D59, production catalog
trust, publication and MVP-10 remain independent decisions.

## Combined Auto exercise

[The scripted journey](../../../../apps/cli/src/chat/web-journey.test.tsx)
runs through Home and standalone chat, mounted Ink input and rendering,
an in-memory migrated SQLite database, temporary operator and project
directories and synthetic keys. The model is scripted. The installed MCP
SDK reaches controlled DNS and connection functions. The separate paid
and page adapters receive explicit offline transports. Windows skips
these tests. The fixtures prepare the decisions before the first prompt.

| Controlled cases | Observations at `01e3e181c` |
|---|---|
| 8 full turns · two hosts × two render modes × two routes | Per case, one search, two GETs in order and one team lookup. Five model requests, four successful displays, four untrusted exposure callbacks, four automatic approvals without reviewer or latency, two committed effects with null results. Zero prompt callbacks, reviewer consultations or observed approval sheets. The scripted answer compares 30 and 15 seconds. |
| 4 queued journeys · both hosts and both modes | Hold the first request during typing. Release the queue automatically. Three keyed searches and one controlled remote write in each of two turns. Resume each through standalone chat for the seventh search. Compare every numbered phrase and both writes. No replay or new approval. Standalone also switches to Ask and back. |
| 12 search outcomes · both hosts and both modes | Offline resolution yields zero sends. Empty and unusable replies each yield one. No prompt, no second service. Check connection and access guidance without a restart. Inspect unsent details for a neutral cost label. |
| 2 partial turns · standalone | Withhold either page selection or the team's Auto grant. Retain the other evidence, deliver a successful partial reply and disclose the missing check. Two sends and zero prompts in each run. |
| 2 limit refusals · standalone | Three searches or five page reads sent. The model no longer sees the exhausted tool. The extra call sends nothing and ends with the specific limit reason. No intervention or model retry. |

The full turns compare the exact phrase and options at each route, both
returned URLs before the first GET, each destination and the final
model input. Each attached server initializes, notifies and lists once
before its tool call. Guided search uses that server path. The paid
route submits one POST. A closed group shows the number of attempts
and partial pages. Inline renders the individual calls. Both renderers
show that the second page is an excerpt. Sources are inspected through
the store's details action and a rendered frame.

[The eviction test](../../../../apps/cli/src/web/live-sources.test.ts)
checks the 65th call separately. Earlier rows retain only the keyed
outcome and excerpt flag for this display. The grouped count and
individual credit warnings survive removal of the corresponding details.
Separate [session checks](../../../../apps/cli/src/chat/session-host.test.ts)
interrupt a search during address resolution or after connection admission.
Only the latter shows an uncertain outcome and possible charges.

A [separate handoff check](../../../../apps/cli/src/chat/session-host.test.ts)
changes the model recipient after an admitted search with unusable
hits. The result is withheld from the next model attempt. The recovery
hint warns against repeating the search. The [engine test](../../../../packages/core/src/engine/agent-turn-network.test.ts)
also checks a remote MCP error, a reused identifier and local denials.

The combined exercise observes callbacks, sheet state, Home overlays and the actual
composer path. It does not trace every focus transition, drive a Home
resume picker or establish behavior of a native credential dialog.
The model's wording is scripted. No answer-quality claim follows from
matching that text.

## Matrix disposition

Use the case numbers in the [integration matrix](qualification.md#integration-matrix).
Each row records the evidence available and the limits of that evidence.

| Cases | Local evidence and open boundary |
|---|---|
| 01–05 · initial state, G30 and management | The three G30 records above cover configuration, targeted dispatch, replacements, domain editing, conflict and rollback. The PTY comparison below measures startup. Keep the installed, populated and cross-platform permutations open. |
| 06–08, 19–23 · setup, retrieval, limits and recovery | [Guided setup](implementation-log.md#guided-search-setup-and-request-preparation), [keyed search](implementation-log.md#unit-3b-controlled-implementation) and [page reading](implementation-log.md#unit-4-controlled-implementation) exercise distinct profiles. Complete the service, interruption and live quality protocols separately. |
| 09–10, 18, 24 · permissions, grants and model delivery | [Session tests](../../../../apps/cli/src/chat/session-host.test.ts), the combined exercise and the earlier reviews cover model visibility, scope, drift, mode changes and refusal. Real deployment and fallback combinations remain profile specific. |
| 11–13, 17 · transport changes and withdrawal | [Network call admission](implementation-log.md#network-mcp-connection-and-call-admission), [session integration](implementation-log.md#controlled-session-integration-for-units-5a-and-5b) and management checks exercise stale state and changes during work. Two invocations in one process do not certify the complete two-process race matrix. |
| 14–15 · privacy and interruption | Check controlled evidence, source expiry, key isolation, cancellation and journal settlement. The mixed case checks effect rows and selected approval fields. The entire storage, restore and export matrix remains open on installed builds. |
| 16 · platform and package | See the checks and downgrade below. A local bundle cannot qualify the release package. |

### What remains to qualify

- The [static page corpus](../../../../apps/cli/src/web/page-evidence.test.ts)
  retained 30 of 30 annotated passages and produced no evidence for ten
  negative cases. Retrieval rankings and generated claims are separate.
  Before service trials, freeze the [independent set](qualification.md#search-quality-and-cost)
  of 30 Turkish and 30 English lookups and ten uncertain targets. Secure
  profile rights, retention terms, spend limits and qualified model routes.
  Run and score each service separately. No live score or cost is claimed.
- Complete the six [answer tasks](qualification.md#answer-and-extraction-quality)
  with two independent reviewers and the [operator trials](qualification.md#human-trials)
  with at least five people. Include first use, inline and assistive
  technology, queued use, refusal and recovery on real terminals.
- Observe locked and interactive credential stores, withdrawal across
  processes, remote cleanup, cancellation and recovery on installed
  builds. Verify the full [Auto interruption protocol](qualification.md#auto-interruption-test).
  The controlled four-call exercise covers its central task.
- Complete the [performance matrix](qualification.md#performance-and-resource-proof),
  including populated homes, filter and key feedback, cold and resized
  source inspection, slow services and an Auto versus Ask comparison.

## Performance and recovery

### Home and local extraction

On macOS arm64, Node 22.23.1 and pnpm 9.12.3, alternate the order
of 30 fresh process pairs per configuration. Compare the bundled
pre-Web tree at `a7595b0a5` with the bundle at `87dc4cfcf`. The
measurements precede unit 6 transcript changes. Use an
80 by 24 monochrome PTY, a temporary directory, blocked network
and intercepted keychain access. The configured case sets Ask and
skips onboarding. It has no populated provider or server catalog.
Measure launch through visible input echo. The empty case includes
Escape and a 70 ms pause for onboarding. Clear the input and sample
process RSS 250 ms later. Triples are median, p95 and worst. Paired
differences are candidate minus baseline for each pair, then sorted.

| Scenario | Baseline | Candidate | Paired difference |
|---|---:|---:|---:|
| Empty, ms | 709.03 / 720.71 / 724.05 | 711.77 / 734.08 / 753.76 | +2.28 / +21.91 / +49.23 |
| Configured, ms | 633.13 / 654.49 / 655.85 | 638.71 / 649.59 / 652.32 | +1.54 / +22.40 / +27.69 |
| Empty, MiB | 207.02 / 212.56 / 212.62 | 210.53 / 216.30 / 228.69 | +2.67 / +9.94 / +23.00 |
| Configured, MiB | 203.28 / 211.75 / 213.58 | 203.56 / 224.22 / 224.80 | −0.22 / +21.58 / +22.07 |
| Configured repeat, ms | 634.67 / 648.66 / 649.69 | 639.03 / 650.25 / 650.61 | +3.71 / +22.63 / +28.19 |
| Configured repeat, MiB at 2 s | 202.86 / 208.42 / 212.64 | 202.42 / 215.23 / 222.30 | +0.27 / +10.26 / +19.27 |

All processes exited normally. The guard recorded only the existing
keychain probes, 12 on an empty home and four with preferences on
both builds. Startup meets the local 100 ms target. **RSS remains
open.** The configured p95 rose 12.47 MiB at 250 ms. In another
30 pairs with a two-second idle period, the difference between p95
values was 6.81 MiB but the paired p95 still exceeded 10 MiB.
The median paired change was below 1 MiB in both configured runs.
A separate module trace counted 146 loaded CLI outputs before and
151 after, 3,608,764 and 3,666,155 bytes respectively. These sizes
do not establish the cause of the RSS observations. Recheck the tail on
a stable reference host with full catalogs before activation.

Repeat the [extraction trial](implementation-log.md#extraction-trial)
with two warmups and 30 runs per fixture. The guide, malformed
markup, excessive nesting, plain text and 1 MiB case had median /
p95 / worst times in milliseconds of 9.67 / 10.15 / 11.34,
10.67 / 10.87 / 11.15, 0.32 / 0.44 / 0.47, 1.61 / 1.67 / 1.68
and 27.81 / 28.20 / 28.86. All 30 excessive nesting inputs were rejected.
All other cases returned evidence. The largest observed event loop
gap across the five trials was 1.85 ms.

### Full domain list in the permissions popup

Repeat the [retention exercise](implementation-log.md#repeated-visits-to-web-access)
with 128 hosts. Press W, wait for the first domain, then Esc back
to permissions. Sample after two forced collections every ten cycles.
Both processes exited normally. Times include the first open in the
100 observations and use the upper adjacent sample for p95.

| Layout | First open / median / p95 / worst ms | RSS after 10 / 100 MiB | Heap after 10 / 100 MiB |
|---|---:|---:|---:|
| 80 by 24 | 313.71 / 10.85 / 13.24 / 313.71 | 179.00 / 181.73 | 52.02 / 52.87 |
| 100 by 30 | 31.36 / 12.15 / 14.60 / 31.36 | 178.47 / 181.09 | 52.11 / 52.89 |

Each sample retained three terminal handles, zero timing measures,
19.78 MiB external and 0.07 MiB of array buffers. The heap change
matches the earlier production renderer run. The slow first open
at 80 by 24 warrants a larger cold sample. These results cover
local row display only. They do not measure first acknowledgment,
all resource classes or cleanup of a live remote connection.

### Downgrade

In a disposable home the built candidate listed sessions offline
with `[chat_http]`. The baseline rejected that file with exit 2 and
`config_error`. Back up the settings and remove the table. Both
builds then listed sessions with exit 0, preserved comments and
preferences byte for byte and rejected a missing session with exit 2
and `invalid_invocation`. The guard recorded no calls. This tests
the strict parser and the route to resume. Successful continuation
of a real older installation with its original native store and
revoked decisions remains a separate platform check.

## Repository checks

| Revision | Scope and outcome |
|---|---|
| `7b32f01c7` | `pnpm coverage:enforced` passed 13,218 tests with 13 skips. Core lines and branches were 95.44% and 92.76%, LLM 95.96% and 91.32%, MCP 96.67% and 91.61%. |
| `854edca16` and earlier integration checks | The Node 22 floor, bootstrap, CLI, media packaging, overflow capture and budget replay smokes, reviewer evaluation and wire controls passed. After the [first corrections](implementation-log.md#first-integration-review) the tool suite and all 23 usage controls passed on a fixed tree. |
| `1b948ddd4` | Full local `pnpm coverage --maxWorkers=7` passed 47,227 tests with 96 skips. Core lines and branches were 95.44% and 92.77%, LLM 95.96% and 91.32%, MCP 96.67% and 91.61%. This run predates the final live status corrections. |
| `70114c205` | All 17 filesystem and secrets controls with a changed mechanism file or declared test input passed on isolated copies. The [review log](implementation-log.md#fourth-integration-review) records the earlier count and completion failures. |
| `22ac377fb` | The repository CI command passed 20 lint, typecheck and dependency tasks, 14 test and dependency tasks, then all eight build and format tasks. Workspace tests passed 47,243 with 96 skips, including 34,023 CLI tests with 83 skips. The tool suite passed 1,204 checks separately. The CLI bootstrap, CLI, media, capture, budget, reviewer and wire checks passed on this tree. |
| `01e3e181c` | Added two collapsed-group cases after the last core change. `pnpm ci:workspaces` and `pnpm turbo run build format:check` passed. Workspace tests passed 47,245 with 96 skips, including 34,025 CLI tests with 83 skips. CLI bootstrap, bundle closure and the 1,204 acceptance-tool tests also passed. |

At `22ac377fb`, which includes the last core change at `9d0b56fba`,
`pnpm coverage:enforced` passed
13,220 tests with 13 skips. The following counts are from its LCOV
report. Percentages use two decimal places, rounded down as in the
coverage report.

| Package | Lines hit / total | Branches hit / total |
|---|---:|---:|
| Core | 24,429 / 25,594 (95.44%) | 10,463 / 11,280 (92.75%) |
| LLM | 16,320 / 17,006 (95.96%) | 5,726 / 6,270 (91.32%) |
| MCP | 2,294 / 2,373 (96.67%) | 973 / 1,062 (91.61%) |

The [eighth](implementation-log.md#eighth-integration-review) and
[ninth](implementation-log.md#ninth-integration-review) integration reviews
record two test worker heap failures, a retry with two Home failures
and the subsequent passing runs. The affected registry control
also passed again at `22ac377fb`. The serial package test stage
finished without exceeding the heap limit.

**Package check incomplete.** The three local `pnpm run ci` attempts reached
`smoke:cli-package` and stopped at `INCOMPLETE`. The independent
`check:map-controls` encountered the same requirement. The local
`development-current` inventory contains only `aarch64-apple-darwin`.
The [package procedure](../../../../tools/native-fs/README.md) requires all
eight validated target artifacts. No substitute artifacts were used.
Bundle closure, format, fence, DB synchronization, tool and engine
dependency checks passed before that stop. The installed tarball,
source maps, hosted control shards, native jobs and full Node 22
verification remain outstanding.

**Other boundaries.** The [parser assessment](implementation-log.md#extraction-trial)
found the same 58 production advisory identifiers in both lockfiles,
including two critical and 18 high. The added packages were absent
from those advisories. The existing dependency work remains open.
See the [keyed review record](implementation-log.md#second-keyed-review-at-acf6cf478)
for a possible external account-test attempt during an intermediate
test edit. The reviewed transport now requires explicit dependencies.
The possible attempt involved synthetic material and supplies no
service evidence.

## Review handoff

```text
Ask relavium-reviewer to review a7595b0a5..development for MVP-7 in Relavium.
Read AGENTS.md, CLAUDE.md, ADRs 0112, 0174, 0193 and 0215–0219,
the phase plan, results and implementation log. Set aside the MVP-12
planning portions of 915823aab. Keep its search assessment in scope.
Trace one request through shared,
core, db, mcp and apps/cli, from setup to disclosure, send, evidence,
withdrawal and resume. Check both render modes and hosts, account costs,
untrusted data handling, denial and expiry. Compare actual activation
with the evidence. Report reproducible discrepancies with impact and
source locations. Keep live services and operator credentials out of
the review.
```
