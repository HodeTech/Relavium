# MVP-7 integrated results

**2026-12-15 · Implementation complete on `main` through [PR #107](implementation-log.md#pr-107-merge-checkpoint-2026-12-15). Production qualification and release evidence remain open.** The
[phase plan](../mvp-7.md), [qualification protocol](qualification.md)
and [implementation history](implementation-log.md) separate the decision,
the code and the evidence. The comparison starts at the pre-Web integration
tree at `a7595b0a5`. The independent planning change at `915823aab`
documents MVP-12 and includes a separate account-free search assessment.
The single-route rule remains in force. See the [PR 107 review corrections](pr-107-corrections.md)
for changes after the hosted checks at `d5c841df6`.

## Activation and handover

**2026-12-15** · [Standard build validation](qualification.md#try-the-standard-build)
supersedes the private trial. All implemented transport profiles ship in
the ordinary development build for testing. The table describes the
remaining production evidence, independent of development availability.

| Profile | Evidence available | Disposition |
|---|---|---|
| Operator HTTP policy and editor | [13a](implementation-log.md#g30-row-13a), [13b](implementation-log.md#standalone-chat-and-the-private-review-13b), [13c](implementation-log.md#home-and-global-permissions-13c) | G30 implemented with controlled dispatch. The global list alone grants no tool. Production authored HTTP still needs a qualified host. |
| Guided Exa MCP | Installed SDK, synthetic listing, exact namespaced identity, one phrase, bounded server text, refusal and withdrawal | [Live adapter check](#live-adapter-checks) returned usable text for 60 of 70 calls before the excerpt layout correction. Human scoring, retention, availability and service rights remain open. [No backup pair qualified](../../../analysis/account-free-search-2026-12-14.md). |
| Personal Exa key | Separate account generation, masked management, durable account test, tier 3 chat calls and optional per-turn cap | [Live adapter check](#live-adapter-checks) returned five hits on each of 70 calls. Retrieval missed target. Independent billing and native unattended use remain open. No automatic fallback. |
| Built-in GET | Public pages on demand, selected project origins, live retirement, static extraction and source details | Two [live adapter reads](#live-adapter-checks) and a maintainer report of a completed page read in Ask. Installed dependency, platform and quality checks remain open for production. |
| Built-in network MCP | Registration, selection, independent Auto subset, SDK admission, cancellation and revocation | MVP-A21 network implementation is controlled. Return V6 and V7 to [MVP-9](../mvp-9.md#acceptance-and-evidence) with real transport, installed cross-process and platform qualification open. Existing local stdio remains independent. |

[ADR-0217](../../../decisions/0217-bind-chat-network-access-to-the-reviewed-request.md)
resolves the D90 policy review. D49 grants no command exemption.
[ADR-0218](../../../decisions/0218-isolate-search-credentials-and-journal-account-tests.md)
and [ADR-0219](../../../decisions/0219-read-static-pages-as-bounded-live-evidence.md)
govern the account and page profiles as amended by
[ADR-0224](../../../decisions/0224-review-built-in-web-requests-at-use.md).
Auto version 6 covers routine public research on the interactive
development build. An earlier acceptance cannot enable it. Production
catalog trust, publication and MVP-10 remain separate decisions.

## Live adapter checks

**2026-12-15 · macOS arm64 · Node 22.23.1 · `89de3172f`.** The
[fixed cases](../../../../tools/web-qualification/README.md) had identifier
`web-2026-12-14-02d50469d73c98e3ef8ec7b20138419e00faab904ff3dabe8f93fb7185403ffc`.
See the [qualification criteria](qualification.md#search-quality-and-cost)
for interpretation. **Retrieval is below target.** The figures predate
the excerpt layout correction. They record a direct observation, without a
committed collector or per-call receipts for independent reproduction.

The harness invoked the two installed search adapters directly with
the same public prompts. Each route received 30 English and 30 Turkish
lookups plus ten controls. The first route alternated. Each case
requested five suggestions once per route. The personal account came
from the local OS credential store with the maintainer's permission.
The keyed search type stayed at `auto`. No retry, route substitution
or automatic page visit occurred. Counts below refer to admitted
searches. MCP setup and discovery can use additional network requests.

| Route | Admitted | Usable replies | Shortened replies | Total projected bytes | Median / p95 / max ms |
|---|---:|---:|---:|---:|---:|
| Exa API | 70 | 70 | 64 | 552,817 | 1,043 / 1,812 / 2,458 |
| Exa MCP | 70 | 60 | 57 | 488,005 | 1,255 / 1,637 / 1,735 |

Time spans adapter entry to return, including failures, setup and
cleanup within the call. Bytes measure the serialized local observation
including unusable outcomes. No wire size or model token count follows.
At [Exa's published rate](https://exa.ai/pricing) of $7 per 1,000
Auto calls with five results, 70 calls have a list value of $0.49.
Actual credits and the account balance were not observed.

For the API, compare the expected URLs with the projected destinations.
Ignore fragments, trailing slashes and the .NET view selector for this
diagnostic. A URL match still needs version and passage review.
The last three columns count matches within the first five, out of ten
for each category.

| Language | First three / 30 | First five / 30 | API identifiers | Versions | Concepts |
|---|---:|---:|---:|---:|---:|
| English | 21 | 22 | 9 | 5 | 8 |
| Turkish | 15 | 19 | 10 | 5 | 4 |

Both languages missed the first-five minimum of 24. Turkish also
missed the first-three minimum of 18. Prioritize release-specific
sources and Turkish concepts in the next independent evaluation.
Keep the original questions and thresholds fixed.

- English misses were `api-4`, `version-6` through `version-10`,
  `concept-6` and `concept-7`.
- Turkish misses were `version-3`, `version-6`, `version-7`,
  `version-9`, `version-10`, `concept-2` through `concept-4`
  and `concept-6` through `concept-8`.

The MCP response is one unverified observation. Only ten of the 60
non-control lookups (70 calls including controls) retained five visible URL labels. A target appeared in a
URL line for 17 English and 14 Turkish lookups. These labels provide
no verified hit count or ranking. Ten responses yielded **No usable
response**. They were English and Turkish `api-9` and `version-4`,
English `version-10`, `concept-8` and `control-1`, and Turkish
`concept-3`, `concept-5` and `control-4`. The outcome does not
distinguish provider refusal from unusable content.

This observation exposed a [layout change](search.md#preserve-useful-evidence-within-the-budget).
An early long passage could consume the excerpt before later links.
After the initial correction, four informal format probes retained five
labels each within 8,192 bytes and another returned no usable response.
The record lacks their individual dates, revisions and case IDs. Exclude
those probes from qualification evidence.
The [subsequent whitespace and link checks](#final-review-corrections)
used offline fixtures. The original measurements remain unchanged.

Separately, direct page reads of `https://react.dev/` and
`https://relavium.ai/` each made one request. They returned 7,477 and
2,716 bytes of extracted text in 574 and 423 ms respectively, both
without an excerpt marker. This checks the page adapter only.

The exercise used no live model and produced no independently graded
answers. It cannot score control abstention, passage quality, recipient
changes or a person's understanding of the approval. No provider output,
credentials or private inputs accompany this record. Confirm applicable
[service terms](https://exa.ai/terms) and [team retention settings](https://exa.ai/docs/admin/security/zero-data-retention)
for each deployment before production use.

## Optional Web limits

[ADR-0226](../../../decisions/0226-make-web-turn-limits-optional.md)
replaces the original fixed limits. The [controlled journeys](../../../../apps/cli/src/chat/web-journey.test.tsx)
sent four searches and six page reads in one turn on each of the
three routes with no saved limits. A mixed batch with caps of one
and two sent exactly one search and two page reads, skipped the
other two calls and finished the answer. Two waiting messages shared
the same follow-up allowance. On resume a changed cap of one admitted
the seventh paid search and skipped the eighth. These results used
synthetic accounts. See [Settings](../../../reference/cli/settings.md#web-limits)
and [personal Exa setup](../../../reference/cli/chat-session.md#use-a-personal-exa-key).

## Standard build validation

**2026-12-15.** [Try the regular build](qualification.md#try-the-standard-build).
The maintainer reported a successful page request in Ask. Separate Ask
and Auto searches showed three completed calls followed by a fatal
local limit. The transcripts establish neither result quality nor
whether the extra call was in the same model response.

[ADR-0225](../../../decisions/0225-keep-web-evidence-at-the-turn-limit.md)
keeps the answer possible in both cases. In the [controlled chat tests](../../../../apps/cli/src/chat/web-journey.test.tsx),
we set the search cap to three. The model requested five searches
in one response. Three went out, with three prompts in Ask and none
in Auto. The model received all three results. The two excess calls
stayed local. Each received a fixed error
and empty arguments in the next model request. The scripted answer
completed. An extra search or page read in a later response also left
the answer available. A stopped service or revoked route retained
its own refusal. See the [review and verification record](implementation-log.md#standard-build-and-on-demand-research).
Live answer quality and production qualification remain open.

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
| 2 partial turns · standalone | Withhold either page selection or the team's Auto grant. Retain the other evidence, deliver a successful partial reply and check the scripted model’s disclosure of the missing check. This does not establish that a live model will make the disclosure. Two sends and zero prompts in each run. |
| 2 limit refusals · standalone | Three searches or five page reads sent. The model no longer sees the exhausted tool. The extra call sent nothing and ended the turn at that revision. [Current behavior](#standard-build-validation) preserves the opportunity to answer. |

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

### Withdrawal from a second process

On macOS arm64, add ten [mounted journeys](../../../../apps/cli/src/chat/web-journey.test.tsx)
to the combined exercise. A [second Node process](../../../../apps/cli/src/web/fixtures/withdraw.ts)
uses the same temporary home, project and native permission state.
The service and model remain controlled. These cases use the alternate
screen and skip Windows.

- In eight cases the first model request offers the target tool.
  Withdraw during resolution of the keyed search, guided search,
  page read or team call, once per host. Each transcript ends with
  `tool_unavailable`. No search, GET or MCP tool invocation reaches the
  fixture. Initialization and listing can precede withdrawal.
- In two more cases the controlled MCP endpoint receives one lookup.
  Withdraw the team Auto grant before the host receives its result.
  Both hosts preserve the committed effect, deliver the result to
  the model, remove the tool from the next offer and send no repeat.
  None of the ten cases opens an approval sheet or calls the confirmer.

## Matrix disposition

Use the case numbers in the [integration matrix](qualification.md#integration-matrix).
Each row records the evidence available and the limits of that evidence.

| Cases | Local evidence and open boundary |
|---|---|
| 01–05 · initial state, G30 and management | The three G30 records above cover configuration, targeted dispatch, replacements, domain editing, conflict and rollback. The PTY comparison below measures startup. Keep the installed, populated and cross-platform permutations open. |
| 06–08, 19–23 · setup, retrieval, limits and recovery | [Guided setup](implementation-log.md#guided-search-setup-and-request-preparation), [keyed search](implementation-log.md#unit-3b-controlled-implementation) and [page reading](implementation-log.md#unit-4-controlled-implementation) exercise distinct profiles. Complete the service, interruption and live quality protocols separately. |
| 09–10, 18, 24 · permissions, grants and model delivery | [Session tests](../../../../apps/cli/src/chat/session-host.test.ts), the combined exercise and the earlier reviews cover model visibility, scope, drift, mode changes and refusal. Real deployment and fallback combinations remain profile specific. |
| 11–13, 17 · transport changes and withdrawal | [Network call admission](implementation-log.md#network-mcp-connection-and-call-admission), [session integration](implementation-log.md#controlled-session-integration-for-units-5a-and-5b) and management checks exercise stale state and changes during work. The [second process](#withdrawal-from-a-second-process) covers four withdrawals and one admitted outcome on both hosts. Repeat the remaining barriers and key changes on installed builds. |
| 14–15 · privacy and interruption | Check controlled evidence, source expiry, key isolation, cancellation and journal settlement. The mixed case checks effect rows and selected approval fields. The entire storage, restore and export matrix remains open on installed builds. |
| 16 · platform and package | See the checks and downgrade below. A local bundle cannot qualify the release package. |

### What remains to qualify

- The [static page corpus](../../../../apps/cli/src/web/page-evidence.test.ts)
  retained 30 of 30 annotated passages and produced no evidence for ten
  negative cases. Retrieval rankings and generated claims are separate.
  The [independent set and forms](../../../../tools/web-qualification/README.md)
  now cover 30 Turkish and 30 English lookups and ten uncertain targets.
  The [live adapter exercise](#live-adapter-checks) leaves retrieval
  below target. Complete the service rights, retention, independent
  billing and model checks. Score each route separately after addressing
  the observed misses. The corrected MCP excerpt needs a fresh evaluation.
- Complete the six [answer tasks](qualification.md#answer-and-extraction-quality)
  with two independent reviewers and the [operator trials](qualification.md#human-trials)
  with at least five people. Include first use, inline and assistive
  technology, queued use, refusal and recovery on real terminals.
- Observe locked and interactive credential stores, withdrawal across
  processes, remote cleanup, cancellation and recovery on installed
  builds. Verify the full [Auto interruption protocol](qualification.md#auto-interruption-test).
  The controlled four-call exercise covers its central task.
- Complete the [performance matrix](qualification.md#performance-and-resource-proof),
  including installed startup, real-terminal source inspection,
  slow services and an Auto versus Ask comparison. Local checks cover
  [source inspection](#source-inspection-and-chat-lifetime), first and
  repeated panel visits and server filtering.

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
both builds. Startup meets the local 100 ms target. **The initial RSS trial missed the target.** The configured p95 rose 12.47 MiB at 250 ms. In another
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

### Home after deferring chat

Repeat the [Home startup method](#home-and-local-extraction),
including the 250 ms sample, after deferring chat. Compare `a7595b0a5` with `cb97d3676` and then
`1686102b1`. Each cell lists the median / p95 / worst paired difference
for 30 pairs. The third case adds 300 synthetic HTTP registrations to
the configured home. The model catalog is empty in these runs.

| Home | First, ms | First, MiB | Repeat, ms | Repeat, MiB |
|---|---:|---:|---:|---:|
| Empty | 7.42 / 17.06 / 43.59 | 1.32 / 7.95 / 18.41 | 1.16 / 20.97 / 24.50 | 1.45 / 5.73 / 6.35 |
| Configured | 1.78 / 28.98 / 32.01 | −2.39 / 6.63 / 11.16 | −3.89 / 33.07 / 46.62 | −0.88 / 8.80 / 9.46 |
| 300 registrations | 1.97 / 16.47 / 17.56 | 0.38 / 7.95 / 16.91 | −1.34 / 16.57 / 25.56 | −1.44 / 4.36 / 4.52 |

All 360 processes exited normally. Existing intercepted keychain
probes stayed at 12 for the empty home and four otherwise. No Web
connection occurred. Both local runs met the paired p95 targets.
An earlier exploratory build had one baseline and two candidate
terminations during the timing exercise. Preserve those as failures
of that pilot. The complete runs used separate builds and samples.

A separate module trace combined loaded output names with esbuild
input contributions. The configured home dropped from 914 inputs
and 3,593,184 contributed bytes at `d11261d90` to 873 inputs and
3,299,026 bytes at `1686102b1`. This trace describes loaded code.
It cannot attribute individual allocations or establish a portable
memory guarantee.

### Home with both catalogs

Add 300 staged provider drafts containing 10,000 models and 300
synthetic HTTP registrations. Use the same comparison with the
`628c1c806` product code and 30 pairs per run. Keep all observations.
The first run overlapped parallel test workers. A second run followed
the test jobs.

| Scenario | Baseline | Candidate | Paired difference |
|---|---:|---:|---:|
| Concurrent, ms | 754.22 / 1,412.81 / 1,448.05 | 764.80 / 1,595.44 / 1,751.40 | −1.26 / +608.95 / +744.91 |
| Concurrent, MiB | 203.16 / 211.41 / 212.03 | 203.94 / 208.45 / 211.58 | −0.36 / +5.42 / +9.07 |
| After tests, ms | 610.41 / 629.63 / 630.94 | 611.09 / 631.34 / 639.40 | −2.93 / +27.50 / +28.33 |
| After tests, MiB | 201.69 / 205.61 / 205.70 | 202.23 / 206.64 / 217.75 | +0.80 / +5.36 / +21.14 |

The concurrent trial missed the 100 ms startup target. Both binaries
took over a second during part of that run. The paired median alone
would conceal the tail. After the jobs finished, the paired p95
met both startup and RSS targets. One memory pair exceeded 10 MiB.
All 120 processes exited normally with four intercepted keychain probes
each and no connection observed. The local repeat cannot establish a
portable bound under contention. Keep the concurrent result for the
installed comparison.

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
at 80 by 24 prompted the larger cold sample below. These results cover
local row display only. They do not measure first acknowledgment,
all resource classes or cleanup of a live remote connection.

### Populated permissions and MCP lists

On the post-refresh CLI, use the same offline PTY setup with 128
domains, 300 HTTP registrations and 300 staged provider drafts
containing 10,000 models. Alternate
80 by 24 and 100 by 30 across 30 fresh processes per size and panel.
In each process open once, return and open again. The timer starts at
W in Permissions or Enter after typing `/mcp` in Home. Observe loading
or the destination, then the first server or domain. Measure End to
the last domain or the filter key `9` to the previously hidden `server029`.
These are output timings under concurrent test load. Triples are
median / p95 / worst in milliseconds.

| Panel and size | First acknowledgment | First rows | Warm rows | Warm navigation or filter |
|---|---:|---:|---:|---:|
| Domains 80 by 24 | 6.07 / 7.42 / 8.02 | 30.72 / 40.85 / 47.70 | 11.53 / 13.15 / 13.71 | 4.06 / 4.98 / 7.56 |
| Domains 100 by 30 | 6.64 / 10.16 / 11.32 | 30.77 / 37.53 / 42.36 | 11.88 / 13.46 / 17.11 | 4.84 / 5.81 / 6.48 |
| MCP 80 by 24 | 45.99 / 81.55 / 96.31 | 113.28 / 172.56 / 177.87 | 44.31 / 59.37 / 60.69 | 4.86 / 7.95 / 16.94 |
| MCP 100 by 30 | 38.30 / 65.33 / 77.88 | 112.97 / 192.13 / 221.71 | 47.70 / 59.38 / 62.75 | 5.67 / 8.60 / 8.65 |

All 120 processes exited normally. No connection was observed. The
earlier slow first domain open did not recur. The MCP cold p95 exceeded
150 ms at both sizes. The first acknowledgment and warm panel targets
held, including the local server filter. The domain list uses navigation
keys. An exploratory attempt to filter that list with digits timed out.
This sample covers local lists only. Check the installed package and
interactive service states separately.

### Source inspection and chat lifetime

**2026-12-15 · `322541c09` · macOS arm64 · Node 22.23.1.** Mount the
[Ink chat hosts](../../../../apps/cli/src/render/tui/surface-matrix/chat-host.tsx)
in monochrome. Fill the live list with 32 synthetic reads in one
turn, each with a 1,280-character path segment and 1,740 characters
of page text. Measure from the store's details action to the first
rendered **Sources for this turn** heading. Close each detail view.
Resize the same mount for the second size. Exclude two warmups per
cell and keep the next 30 samples. Numbers are median / p95 / worst
in milliseconds, using nearest ranks.

| Host and renderer | 80×24 | 100×30 |
|---|---:|---:|
| Home inline | 9.47 / 16.05 / 16.32 | 7.67 / 10.29 / 10.70 |
| Home alternate | 15.45 / 19.56 / 19.84 | 11.34 / 15.26 / 18.14 |
| Standalone inline | 14.02 / 22.75 / 24.46 | 11.91 / 24.71 / 48.62 |
| Standalone alternate | 12.97 / 21.16 / 23.98 | 11.97 / 26.62 / 33.27 |

All local p95 readings stayed under 100 ms. The test terminal uses
Ink's 1,000 fps harness setting. Keyboard dispatch, terminal delivery
and operator time are outside this measurement.

In a separate 80×24 run, keep Home mounted for 100 fresh sessions
per renderer. In each, complete a synthetic read, inspect the source,
close details, clear the source book and exit chat. The same root
released its static node after each return. With forced collection
every 20 cycles only the current test references to one store and
one source book remained live. There was one resize listener throughout.
Sampled heap from cycle 20 to 100 rose from 195.97 to 197.52 MiB inline
and from 198.14 to 199.61 MiB in the alternate screen. The emulator
retains printed rows. This observation covers local UI lifetime.
Installed idle RSS and cancelled live clients still need separate checks.

### Downgrade

These observations predate optional Web limits. For an installation
with saved limits, follow the [current downgrade steps](../../../reference/contracts/config-spec.md#proposed-wave-3-chat-policy-and-preferences)
for the target version.

In a disposable home the built candidate listed sessions offline
with `[chat_http]`. The baseline rejected that file with exit 2 and
`config_error`. Back up the settings and remove the table. Both
builds then listed sessions with exit 0, preserved comments and
preferences byte for byte and rejected a missing session with exit 2
and `invalid_invocation`. The guard recorded no calls. This tests
the strict parser and the route to resume. Successful continuation
of a real older installation with its original native store and
revoked decisions remains a separate platform check.

Repeat with a synthetic session written by the `a7595b0a5` store
and a 110 by 30 monochrome PTY. Use the post-refresh bundle. Create
then withdraw a project search choice, a page destination and a team
tool’s Auto permission using the current writers and synthetic
identities. Back up the config and remove only `[chat_http]`. List
and resume on the old and new binaries. Each renders the earlier
assistant reply and echoes a local draft. Interrupt before submission.
Both exit with code 4 after Ctrl+C. The old store reads the original two messages,
title, working directory, token and cost totals, without the draft.

After each resume and again after restoring the candidate settings,
a separate process observes all three withdrawals and unchanged
search and Auto withdrawal revisions. The guard intercepted 20
keychain probes and no network operation. With the mode hint already
acknowledged, the remaining settings, registration and comments stayed
byte-identical. A separate trial without that acknowledgment triggered
the ordinary settings rewrite on first use. Values survived but comments
and formatting changed. Keep the backup. This exercise covers local
bundles and synthetic decisions, without a real credential, installer
or restoration of the authority store itself.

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

**Package check incomplete.** The first three local `pnpm run ci` attempts reached
`smoke:cli-package` and stopped at `INCOMPLETE`. The independent
`check:map-controls` encountered the same requirement. The local
`development-current` inventory contains only `aarch64-apple-darwin`.
The [package procedure](../../../../tools/native-fs/README.md) requires all
eight validated target artifacts. No substitute artifacts were used.
Bundle closure, format, fence, DB synchronization, tool and engine
dependency checks passed before that stop. The installed tarball,
source maps, hosted control shards, native jobs and hosted full Node 22
verification remain outstanding.

**Other boundaries.** The [parser assessment](implementation-log.md#extraction-trial)
found the same 58 production advisory identifiers in both lockfiles,
including two critical and 18 high. The added packages were absent
from those advisories. This comparison predates the [dependency refresh](implementation-log.md#dependency-maintenance).
The old count cannot describe the revised lockfile. Production review remains open.
See the [keyed review record](implementation-log.md#second-keyed-review-at-acf6cf478)
for a possible external account-test attempt during an intermediate
test edit. The reviewed transport now requires explicit dependencies.
The possible attempt involved synthetic material and supplies no
service evidence.

### Follow-up verification

Local macOS arm64 runs used pnpm 9.12.3. Keep revision and scope
together. No run below certifies the hosted release package.

| Tree and Node | Observation |
|---|---|
| Post-refresh working tree · 22.23.1 | `pnpm run ci` completed 20 lint and typecheck tasks including dependencies, 14 test and dependency tasks and eight build and format tasks. The test stage passed 47,263 with 96 skips, before the added SDK case. Package production and the independent map check again stopped at `INCOMPLETE`. |
| `afcbda3b4` · 22.13.0 | Four isolated, serial-per-shard runs passed 47,258 tests with 101 skipped. The five extra [terminal cases](../../../../apps/cli/src/render/tui/terminal-widths.test.ts) require the pinned Unicode version. This predates the additional stdio test. |
| `628c1c806` · 22.13.0 | Fresh typecheck and build passed. `pnpm test:node-floor` passed 2,948 with five skips. The seven stdio and 15 grading tests passed separately. The corrected process fixture also passed the ten withdrawal cases with a relative temporary directory at `2240f65de`. |
| Post-refresh working tree · 22.23.1 | `pnpm coverage:enforced` passed 13,221 tests with 13 skips. Core line and branch coverage was 95.44% and 92.75%, LLM 95.96% and 91.32%, MCP 96.67% and 91.63%. |
| `2240f65de` at launch · 22.23.1 | Full local `pnpm coverage --maxWorkers=6` passed 47,265 with 96 skips. This includes one README capture outside workspace packages. Core lines and branches were 95.44% and 92.75%, LLM 95.96% and 91.32%, MCP 96.67% and 91.61%. |
| Through `628c1c806` · 22.23.1 | All 1,219 acceptance-tool tests passed. Bootstrap, CLI, media packaging, overflow capture, budget replay, reviewer evaluation and wire checks passed separately. |

At `628c1c806` on Node 22.23.1 the workspace lint, typecheck and
test command passed 28 tasks including cached dependencies. The total
was 47,264 tests passed with 96 skips, including 34,043 CLI passes
and 83 skips. All eight build and format tasks passed. The test
isolation, DB synchronization, tool types and lint, import fences,
engine dependencies and CLI bundle checks passed. The closure had
254 outputs, 1,069 inputs and 18 declared external dependencies.

At the same revision, a separate Node 24.23.0 installation passed
strict peer checks with the frozen lockfile, typecheck, build, 282 MCP
tests, 667 targeted CLI tests with one skip, 15 scoring tests, compiled
CLI bootstrap and bundle closure. This covers the local CI runtime
on the affected paths. pnpm emitted Node’s `DEP0169` warning during
installation and command dispatch.

The local [native validation](../../../../tools/native-fs/README.md)
for `aarch64-apple-darwin` passed on Node 24.23.0 with 85 Rust tests
and 13 Node lifecycle cases. The five declared Rust exclusions were
four child fixtures and the optional timing exercise. The inventory
remains `development-current` for a single target.

The five affected local controls passed on isolated copies. They cover
resume grants, both export notices, startup Auto dispatch and live config
observation. One export check correctly rejected a concurrent HEAD
change after its test phases. It passed on the fixed `91d669bf1` tree.
Earlier control counts above belong to their respective revisions.

**Resource observations.** An overcommitted first Node floor run hit a
worker heap limit and exceeded a chat projection timing ratio. The repeat used
one worker per shard. No product threshold changed. A diagnostic preload
also tripped the leaf export check. The normal invocation passed.
Several Node 22.23.1 parallel attempts, including a coverage run and a
workspace test run, lost a worker at the default heap limit. A fatal
report contained no JavaScript stack. One sample before a failure
showed a Home model-switch case. In isolated copies, 48 selected
repetitions and six parallel copies of all 29 Home HTTP tests passed.
An eight-file diagnostic exceeded its harness deadline. The repeated
group passed 861 with one skip. At that point the cause was unresolved.
The [follow-up](#development-verification) reproduced and corrected
one path. Continue to track independent worker failures in CI.

## Development verification

**2026-12-15 · `322541c09` source · macOS arm64 · pnpm 9.12.3.**
The [review record](implementation-log.md#development-verification-and-reliability)
covers the reproduced rendering and excerpt problems. These runs used
the ordinary validation build. A source run does not qualify an
installed release.

| Node | Checks and outcomes |
|---|---|
| 22.13.0 | Frozen offline install with strict peers, typecheck, build, bootstrap and bundle closure passed. The runtime slice passed 2,948 with five skips. The additional Home, inline header, Web journey and search files passed 151. |
| 22.23.1 | Workspace lint and typecheck passed 20 tasks including dependencies, test passed 14 and build and format passed eight. The test stage passed 47,318 with 96 skips. CLI accounted for 34,088 passes and 83 skips. |
| 22.23.1 | Isolation, DB sync, tooling types and lint, import fences, engine allowlists and bundle closure passed. The latter counted 254 outputs, 1,071 inputs and 18 declared externals. Compiled bootstrap, CLI, media, capture and budget checks passed separately, as did all 1,219 acceptance-tool and 21 reviewer tests. |
| 24.23.0 | Frozen offline install with strict peers, typecheck and build passed. MCP passed 282, targeted CLI passed 945 with one skip and the scorer passed 15. Bootstrap, bundle closure and CLI smoke passed. pnpm reported `DEP0169`. |

`pnpm coverage:enforced` passed 13,230 with 13 skips. Core line and
branch coverage was 95.45% and 92.68%, LLM 95.96% and 91.32%,
MCP 96.67% and 91.62%. The first full coverage run timed out in one
Home model picker test. All 16 tests in that file passed separately.
On a fresh copy, `pnpm coverage --maxWorkers=7` passed 47,319 with
96 skips at the same percentages. This includes a README capture that
the workspace suite does not collect. The timeout setting stayed unchanged.

After the review correction at `ab76b0c63`, `pnpm ci:workspaces`
passed 47,320 tests with 96 skips, including 34,090 CLI passes and
83 skips. Build, format, bundle closure, compiled bootstrap and CLI
smoke passed. The wire controls passed on isolated copies. The two
touched files passed 66 tests on all three Node versions. Both 22.13.0
and 24.23.0 repeated the CLI build, bootstrap and bundle check.

**The local package gate remains incomplete.** `pnpm run ci` reached
`smoke:cli-package`. Both that stage and the independent map check
returned `INCOMPLETE` on the single-target inventory. Keep the
[eight native artifacts](../../../../tools/native-fs/README.md),
installed tarball, platform execution and hosted control results tied
to the matching GitHub run. The local checks above cannot replace them.

### Final review corrections

At `df273f6e2`, workspace lint, typecheck and tests passed with 47,326 tests and
96 skips. The CLI contributed 34,096 passes and 83 skips. Build,
format, bundle closure and the compiled bootstrap and CLI checks
passed. Both touched test files passed all 72 cases on 22.13.0,
22.23.1 and 24.23.0. The older and newer runtimes also passed fresh
CLI builds, bootstrap and bundle closure. Full local coverage passed
47,327 tests with 96 skips, including the extra README capture.
Line and branch coverage was 95.45% and 92.68% for core, 95.96%
and 91.32% for LLM, and 96.67% and 91.61% for MCP.

An offline exercise combined five result blocks with Japanese, Korean,
Turkish, German and Greek passages. Vary long indentation, labels,
optional metadata, passage length and an earlier completed link.
All 320 guided and 180 keyed cases retained the five destinations and
text from each passage. The largest serialized observations measured
8,192 and 8,191 bytes respectively. These synthetic checks measure
local formatting only.

## PR 107 catalog check

The [first CI run](https://github.com/HodeTech/Relavium/actions/runs/49423761678)
at `6432aaaa2` stopped on the Intel macOS native cleanup test at
`stage_index.rs` line 3234. That case passed ten consecutive local
ARM64 runs. The failed jobs were repeated on the same revision.
The native leg passed. The retry completed the eight targets, package
consumers and source map controls. Its workspace job failed the
publisher comparison. The [separate Node 22 run](https://github.com/HodeTech/Relavium/actions/runs/49423928613)
passed. These results belong to that first revision.

The validator bundle included the new chat-specific domain rules
through the common authority parser. Its manifest no longer matched
the [approved publisher comparison](../mvp-9/qualification-2026-12-13.md#publisher-comparison).
At `b98355bdf`, chat checks the original DNS spelling and requires
the common parser to return that host over HTTPS without credentials.
The parser retains responsibility for ports and credentials. All six
exported files matched a clean build of `7d0c44f0e` byte for byte.
The reviewed pins stayed unchanged. In an offline comparison, both
functions agreed with their previous versions on all 19,200 input
combinations. The sample varied the scheme, user information, host,
port and suffix. This was a one-off comparison without a committed
case generator or digest.

At `83d92d150`, local and hosted CI run `pnpm check:catalog-contract`
after the build. The local check runs before package production.
The contract and scheduling checks failed before correction and
passed afterward. On Node 22.13.0 and 24.23.0, the same contract
check, 239 shared tests and 65 scheduling and local gate cases passed.

On Node 22.23.1 the workspace passed 47,330 tests and full coverage
passed 47,331, both with 96 skips. Core line and branch coverage was
95.45% and 92.68%, LLM 95.96% and 91.32%, MCP 96.67% and 91.62%.
The local CI command passed the publisher check and reached the
single-target package limitation. The 1,220 acceptance-tool tests,
21 reviewer tests, compiled bootstrap and CLI smoke passed separately.

At `9d03c106c` the [hosted CI run](https://github.com/HodeTech/Relavium/actions/runs/49434466027)
passed all 30 jobs on the second attempt, including the publisher comparison,
coverage, eight native targets, four package installation checks and source
map controls. The first attempt could not acquire a macOS ARM64 runner.
The [full Node 22 run](https://github.com/HodeTech/Relavium/actions/runs/49434466041)
passed all 12 jobs on the second attempt. The first hit the same Rust cleanup
assertion on macOS ARM64 as the earlier Intel job. The cause remains
unconfirmed. Neither the native code nor its test threshold changed.

### PR 107 checks at d5c841df6

At `d5c841df6`, [CI](https://github.com/HodeTech/Relavium/actions/runs/49447489330)
passed all 30 jobs on attempt two. Attempt one hit the 60-second limit at
`drive-home-providers.test.ts:368`. On macOS with Node 24.23.0, the
shortened picker and setup label cases each passed six local repetitions
(9.9–10.6 seconds). The cause of the hosted timeout remains open in
[deferred tasks](../../deferred-tasks.md#pr-107-provider-label-timeout).
The [full Node 22 run](https://github.com/HodeTech/Relavium/actions/runs/49447511943)
passed all 12 jobs on the first attempt. The [website workflow](https://github.com/HodeTech/Relavium/actions/runs/49447495373)
passed validation and skipped deployment. SonarCloud reported 0 bugs,
0 vulnerabilities and 291 code smells. These observations cover that
revision only. They do not establish results for the subsequent review
corrections or qualify any production profile.

## Review handoff

To repeat the review, use the fixed PR head below. For the delivered
scope and checks, see the [merge checkpoint](implementation-log.md#pr-107-merge-checkpoint-2026-12-15).

```text
Ask relavium-reviewer to review a7595b0a5..f8b6bb29c for MVP-7 in Relavium.
Read AGENTS.md, CLAUDE.md, ADRs 0112, 0174, 0193 and 0215–0219,
the phase plan, results and implementation log. Set aside the MVP-12
planning portions of 915823aab. Keep its search assessment in scope.
Check the Home import boundary, installed table, SDK receive limit,
two-process tests and tools/web-qualification against the protocol.
For the current activation review 8e9fcbbcb..f8b6bb29c with ADR-0224.
For the limit correction review 6595c4919..f8b6bb29c with ADR-0225.
Check batched and later overages, call pairing, recipient changes,
service failures, withdrawal, live labels and the correction budget.
Check public reads, anonymous discovery only after admission, previously
restricted choices and the real account boundary.
For optional Web limits review 3488883b9..f8b6bb29c with ADR-0226.
Check Auto v6, earlier paid accounts, queue grouping, new and resumed
chats, limit removal, operator-only storage and both settings readouts.
Compare the model offer, once-only cards and paid versus free labels.
Check the final MCP highlights layout, the fallback for ambiguous
headers and the lifetime of inline scrollback on return to Home.
Keep the intervening website work separate from network qualification.
Trace one request through shared, core, db, mcp and apps/cli from
setup to disclosure, send, evidence, withdrawal and resume. Check
both render modes and hosts, account costs,
untrusted data handling, denial and expiry. Compare actual activation
with the evidence. Report reproducible discrepancies with impact and
source locations. Keep live services and operator credentials out of
the review.
```
