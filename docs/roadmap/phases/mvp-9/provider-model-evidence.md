# Provider and model baseline for MVP-9

> Observed 2026-12-12 · [Target design](provider-model-redesign.md) · [Phase evidence](../mvp-9.md#provider-model-and-mcp-journey-audit--2026-12-08)

**Scope.** Relavium `development` at `5e7fe840b`, publisher
`relavium-catalog` at `994643b`, local Pages commit `b38fcc4`. Results below
describe these inputs. They do not describe the published CLI, live account
access or production support. A [provider](../../../glossary.md#providers--tools)
can have several deployments of the same upstream model. Count those
separately unless the comparison explicitly says otherwise.

## What changed after the initial walkthrough

The earlier trace used `d8dce8798`. Inspecting its successor matters for
three proposed fixes. Treat these as behavior to preserve.

| Current behavior | Source and consequence |
|---|---|
| Reviewed catalog dispatch now reads a complete account observation. | [Resolver](../../../../apps/cli/src/providers/reviewed-model-resolver.ts) and [readRouteAccountLimits](../../../../apps/cli/src/providers/route-spending.ts) check exclusion and narrower limits. The governed adapter rechecks changes at connection start. Test exclusion after a cached adapter was built. The old built-in inventory still provides positive sightings without an equivalent complete-list marker. |
| Stale refresh reaches both types of connection. | [Model catalog port](../../../../apps/cli/src/engine/model-catalog-port.ts) awaits the native batch then checks reviewed routes. [Reviewed refresh](../../../../apps/cli/src/providers/reviewed-model-resolver.ts) checks the last attempt against 24 hours and skips environment credentials. A failed attempt and a successful list need distinct dates. |
| Resume already retains fallback destinations. | [Session host](../../../../apps/cli/src/chat/session-host.ts) and [durable data](../../../../packages/shared/src/run-event.ts) retain portable deployments and OpenAI or DeepSeek endpoint digests. Keep the repair path for a missing or changed binding. Setup also protects an existing default in [the coordinator](../../../../apps/cli/src/home/provider-setup.ts). |

## Three reproducible differences

### 1. A route label can disagree with the adapter

[The packaged definitions](../../../../apps/cli/src/engine/signed-catalog/setup-proposals.generated.json)
name `responses` for **12 of 12 OpenAI models**, including the
[starter](../../../../apps/cli/src/engine/providers.ts) `gpt-5.4-mini`.
[projectPublishedBuiltInModels](../../../../apps/cli/src/engine/published-model-roster.ts)
deduplicates by upstream ID within the provider. It prefers the default
when present, retains `catalogRouteId` for display, and accepts a native
catalog match even if `exactNativeRoute` is false. The exact-route test
protects signed tariff use. It does not bind a named adapter.

[ReviewedModelDeploymentSchema](../../../../packages/shared/src/reviewed-model-deployment.ts)
intentionally excludes built-ins. [Chat entry](../../../../apps/cli/src/commands/chat-entry-model.ts)
requires a custom provider for an explicit route, while
[model explain](../../../../apps/cli/src/commands/model-explain.ts) can find
a published built-in route. [Core resolution](../../../../packages/core/src/engine/provider-resolution.ts)
omits the supplied model for a built-in provider. The [CLI resolver](../../../../apps/cli/src/engine/providers.ts)
returns the adapter by provider ID. [defaultProviders](../../../../packages/llm/src/providers.ts)
binds OpenAI to the existing Chat Completions adapter. A separate
[Responses adapter](../../../../packages/llm/src/adapters/openai-responses.ts)
already exists for profiled routes.

**Local experiment.** Read the packaged roster with no database or installed
channel, no observations, synthetic key availability for all four built-ins,
official endpoint bases and a clock of `2026-12-12T09:00:00Z`. Project the
built-in models. Pass each OpenAI model into `resolveProviderConnection`
with a recording resolver returning `defaultProviders()[provider]`. Replace
fetch with an in-memory recorder before constructing the adapters. Stream one
synthetic text message with one function schema and medium effort, end at a
synthetic 400 and retain only path and control facts.

| Observation | Result |
|---|---|
| Built-in rows marked available in the projection | 29 of 29, with all four starters present |
| Arguments received by the recording resolver | Only the provider for OpenAI, both provider and model for the EVREN control |
| Prepared paths across those 12 OpenAI calls | 12 × `/v1/chat/completions`, zero × `/v1/responses` |
| Terra projection | Published route `responses`, reasoning shown, no tool feature, no verified catalog tariff for the connection |
| Terra prepared request | Chat Completions with medium effort and one tool schema |

This isolates the interface mismatch. It does not exercise an interactive
login, the complete chat host or a real vendor response. It establishes
neither that all 12 models reject Chat Completions nor that each needs the
same migration. For `gpt-6.1-terra` the [provider's model guide](https://developers.openai.com/api/docs/models/gpt-6.1-terra)
specifically requires Responses for tool calls. The [adapter regression](../../../../packages/llm/src/adapters/openai.test.ts)
proves handling of a simulated conflict and explicit `off` mapping. Its
synthetic success does not qualify the model for live tools. Test the
protocol and complete tool round trip together.

**A second check rules out a URL-only change.** Resolving the shipped
Terra definition with [resolveProviderProfile](../../../../packages/shared/src/provider-definition.ts)
yields the stateless Responses preset, with reasoning control enabled,
reasoning continuation off and explicit prompt cache hints omitted. The
model record declares prompt caching but lacks a streaming grant or an
exact tool qualification. The generic preset's ability to serialize tools
cannot supply those proofs. Qualify the actual second request after a tool
result and the handling of any required continuation before enabling it.

### 2. The shell and picker do not start from the same inventory

| Local comparison | Observation | Required disposition |
|---|---|---|
| [Legacy snapshot](../../../../packages/llm/src/catalog/snapshot.ts) against packaged definitions by exact provider and model | 84 snapshot rows. 29 exact matches across the four built-ins. Of these, 12 have the named-route difference above. | An equal pair does not prove route or price parity. Compare profile, recipient and economics too. |
| [exactModelMembership](../../../../apps/cli/src/engine/chat-model-membership.ts) with the provider specified, no DB rows and no refreshed overlay | All 55 remaining snapshot pairs pass this membership helper and are absent from the published built-in projection. Examples include `claude-haiku-4-5` and `claude-opus-4-5`. | Inventory compatibility cases individually. Passing membership says nothing about lifecycle, credentials, operation or actual dispatch. |
| Same packaged set by exact model ID only | 107 deployments yield 102 distinct model strings. `glm-5.3` appears on EVREN and ZAI with different evidence. | Use provider and route on all execution and economic joins. Preserve the exact spelling. |
| `gemini-4-carbon` | The snapshot output ceiling is 32,768. The packaged declaration is 65,536. The native projection already takes the smaller value when both are present. | Retain the conservative merge, expose its provenance and test the actual sent cap against the reservation. |

The [shell list composition](../../../../apps/cli/src/commands/dispatch.ts)
reads the published roster separately for built-ins and reviewed routes.
The built-in projection receives empty observations. The [picker port](../../../../apps/cli/src/engine/model-catalog-port.ts)
joins local sightings, keys, prices and preferences. The [shell listing](../../../../apps/cli/src/commands/models.ts)
also retains older output conventions. A connected picker and a complete
listing can reasonably show different rows. For a shared row, the same
operation and the same available evidence must produce the same decision.

### 3. A public listing, proof and billable route are different sets

[Catalog delivery](catalog-delivery.md#coverage-at-the-review-cut) gives the
quantitative reconciliation. For the publicly listed deployments, publisher
curation records five exact streaming conformance results, four tool round
trips and 31 deployments with normalized price candidates.
None of those five streaming records has a normalized candidate. The native
adapters have separate evidence. Adding those numbers or labelling all 107
entries usable would misrepresent the product.

## Other places where decisions diverge

| Location | Current split | What the redesign must prove |
|---|---|---|
| [Setup](../../../../apps/cli/src/home/provider-setup.ts), [portable flow](../../../../apps/cli/src/home/portable-provider-setup.ts), [inventory](../../../../apps/cli/src/providers/connection-inventory.ts) | Native key availability and reviewed connection state come from different sources. An approved listing route can still lack generation support. | One explanation for saved, connected, last checked and ready for the requested task. Preserve distinct credential lifecycles. |
| [Reviewed projection](../../../../apps/cli/src/engine/reviewed-model-catalog-view.ts), [qualification](../../../../apps/cli/src/providers/catalog-model-qualification.ts), [tool proof](../../../../apps/cli/src/providers/catalog-model-tools.ts), [adapter](../../../../apps/cli/src/providers/route-adapter.ts) | Display, draft and execution separately compose profile, evidence, bounds and feature decisions. The portable adapter currently admits only Chat Completions and Responses. | A published Messages record such as MiniMax cannot borrow the Anthropic adapter. The same restrictive result and explanation reach every consumer. |
| [Model filters](../../../../apps/cli/src/popups/model-view-filters.ts), [effort notices](../../../../apps/cli/src/chat/effort-notice.ts) and [verified text](../../../../apps/cli/src/engine/verified-text-route.ts) | Filters can consult the legacy catalog when a row lacks features. Some effort labels and tier selection helpers look up a bare model ID. Official text proof still checks snapshot membership. | Supply the already evaluated feature and effort view to presentation. Preserve the official text proof separately until its approved successor exists. |
| [Profiled Chat](../../../../packages/llm/src/adapters/profiled-chat.ts), [Responses](../../../../packages/llm/src/adapters/openai-responses.ts), [compaction](../../../../packages/core/src/engine/session-compaction.ts) | Both profiled adapters report a custom endpoint. Core treats that window as unknown even if the model detail shows a numeric limit. | Separate an advertised size, a restricted request bound and a window qualified for automatic compaction. |
| [Legacy lookup](../../../../packages/llm/src/catalog/lookup.ts), [user pricing](../../../../apps/cli/src/engine/model-catalog-view.ts), [route spending](../../../../apps/cli/src/providers/route-spending.ts) | The in-process refresh overlay and legacy prices use model-only keys with collision guards. The reviewed route path carries deployment, price basis and spend owner. | Preserve the existing safeguards during migration. Make both same-ID quotes independently addressable. Never infer that a mischarge occurred from this structural difference alone. |
| [Fallback chain](../../../../packages/llm/src/fallback-chain.ts), [output cap](../../../../packages/llm/src/output-cap.ts) | The effort fallback can consult `catalogModel(model)`. Cooldown and credential recovery use provider IDs. Capability and budget decisions may be made for several candidates. | Force two routes with the same model through different effort, cap and quota fixtures. Verify that one route's rejection cannot change another's request. |
| [Draft](../../../../apps/cli/src/authoring/catalog-draft-route.ts), [reviewer](../../../../apps/cli/src/chat/reviewer-model.ts), [delegation](../../../../apps/cli/src/delegation/host.ts) | Drafts can use a qualified catalog binding. Reviewer is narrower. A worker with a USD cap currently refuses a non-built-in primary or fallback. | Show the reason per operation. Keep each restriction until its own qualification changes. |
| [Export](../../../../packages/core/src/export/serializer.ts) and [session host](../../../../apps/cli/src/chat/session-host.ts) | Export builds the reusable agent from the session snapshot. A sequence of actual attempts can include a switch or fallback. | Preview what the exported workflow will request. Keep historical recipients and actual usage separate from the portable definition. |

## Local projection measurements

The [earlier terminal trial](../mvp-9.md#step-6-large-local-catalog-measurements--2026-12-07)
recorded warm p95 of 1,336 ms to first model rows, 2,679 ms to settled rows
and 10 ms to filter. A [later four-read result](../mvp-9.md#provider-model-and-mcp-journey-audit--2026-12-08)
of 1.2 ms median measured the connected projection with unapproved drafts.
Neither is a current end-to-end result for many active connections.

**New experiment.** Apple M5 Max, arm64, macOS 27.0.1, Node 22.23.1.
One process with the source CLI and local workspace modules, SQLite in
memory with migrations, fixed clock and no enabled built-ins. Stage 300
synthetic default Chat Completions definitions with independent HTTPS
fixture origins. Give the first 100 providers 34 models each and the
remaining 200 providers 33 each. Use the same `Model/0` style IDs across
providers, streaming enabled, context 8,192 and output 1,024. Measure
`createModelCatalogPort().load`, then approve the definitions in the fixture
store and supply matching in-memory inspection results. No real keys, price
lookups, account rows, network calls or rendering. Discard three warmups,
time 30 synchronous calls per case with a monotonic clock, report sorted
positions 15 and 29. The list-only measurement is a separate control.

| State and operation | Returned rows | p50 ms | p95 ms |
|---|---:|---:|---:|
| Drafts, connected models | 0 | 0.53 | 1.87 |
| Drafts, all models including built-ins | 10,029 | 441.80 | 493.40 |
| Approved, only `drafts.list('approved')` | 300 providers | 42.61 | 59.99 |
| Approved, connected models | 10,000 | 512.29 | 594.41 |

The dense projection alone exceeds the 150 ms warm popup target. Profile
definition decoding, profile composition, per-route reads, price resolution,
sanitization, sorting and drawing independently before assigning a cause.
No difference between these timings identifies the cost of one function.
The [catalog scale test](../../../../apps/cli/src/engine/model-catalog-scale.test.ts)
runs the same distribution with three providers in the normal suite.
For the full 300-provider measurement run
`RELAVIUM_CATALOG_BENCH=1 pnpm exec vitest run --dir apps/cli/src apps/cli/src/engine/model-catalog-scale.test.ts`
on an idle machine. It checks the complete set of provider and model pairs.

Use [paired terminal trials](provider-model-journeys.md#performance-and-invalidation)
for acceptance. Retain the same inputs as deterministic fixtures in increment 1.

## Predecessor session readers

On 2026-12-12, compiled the shared and DB source from `v0.1.1` and
`5e7fe840b` independently against the local Node 22 workspace dependencies.
Created a temporary SQLite file with each predecessor, held a connection
open, migrated the file with the current client through 0051 and reopened a
second predecessor reader. Compared a minimal built-in control with a null
legacy snapshot and a one-message transcript. Both old readers returned the
expected snapshot presence and the same owner total of 24 microcents on
both connections. The development predecessor also read the transcript.

The published `loadFull` failed on the existing removal of
`session_messages.input_tokens` in [migration 0009](../../../../packages/db/drizzle/0009_lonely_marauders.sql).
Its `loadSession` still works. Preserve history in the current client and
direct downgrade users to a compatible reader. Do not treat the old SQL
failure as a selection guard. This exercise used source readers, not the
published distribution, and did not qualify a protected writer.

### Protected conversion exercise

Repeated the source-reader exercise through 0053, 0054 and 0055 on 2026-12-12.
An ended session with one message was explicitly converted with
`createModelSelectionStore().adoptSession` using a version 1 text-only
Responses fixture. For each predecessor, the already-open and reopened
handles both read a missing legacy snapshot, the untouched control
model and the same 24 microcents. Updating the session or appending
from either old client failed. The current client still read exactly one
message. The published source retained the same pre-existing `loadFull`
limitation. The exercise does not authorize automatic conversion, enable
the pilot, or qualify a distribution binary.

Separately, verified the registry tarball for `relavium@0.1.1` against
its SHA-512 integrity, then ran the packaged entry point with the local
workspace dependencies, an empty environment apart from test paths,
terminal controls and CI mode, and a temporary home. On separate copies after
0054 and 0055, `chat-list` returned both sessions. `chat-resume protected`
returned the old generic internal error with exit 1. It did not reach
inference. Reopening each copy with the new client confirmed 24 microcents,
one message and an intact text-only restriction. That error gives no useful repair. It does not qualify an
older profile for shared default or plan writes.

## Checks run for this proposal

- **Relavium** ran targeted Vitest with `--dir apps/cli/src` and `--dir packages`
  after a root discovery pass stalled in generated native build files.
  All **844 tests in 33 files** passed across two selections. The first
  selection passed 144 CLI and 525 package tests. The 11 CLI suites covered the
  model port, roster, refresh, approved discovery command and route discovery,
  tool proof, setup defaults, entry, popup, draft and reviewer. The six
  package suites covered OpenAI, Responses, fallback, session, compaction
  reliability and the observation store.
- **Additional selection** passed 93 CLI tests in 12 files covering resumed
  reviewer, selection origin, reseat, unpriced chat, public directory, signed
  verification and installation, catalog credentials, route key operations,
  delegated host and session, and draft surfaces. Another 82 tests in four
  files covered export serialization, route spending and session usage.
- **Publisher** used the pinned contract fixture, local staging normalization
  and gzip bundle construction. Node passed 49 tests and skipped the Linux
  gzip reference check on macOS. Python 3.11 passed 33 catalog tests.
- **Limits** include no live paid inference, production signing, remote
  promotion, account entitlement verification, full CI or real-terminal
  acceptance. The existing green tests and the reproduced differences can
  coexist. The missing test is agreement across the complete journey.
