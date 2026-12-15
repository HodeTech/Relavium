# Provider and model review corrections

> Reviewed 2026-12-12 · Merged 2026-12-13 · [Final checks and outstanding work](implementation-log.md#pr-106-merge-checkpoint-2026-12-13)

[PR #106](https://github.com/HodeTech/Relavium/pull/106) · [Original implementation log](implementation-log.md) · [Rollout conditions](implementation-log.md#rollout-register)

The four reviews cover `ee5514136..a14124625`. The corrections followed
`a14124625` and landed on `main` in `7d0c44f0e`. Read the [command reference](../../../reference/cli/commands.md#mvp-9-provider-model-and-catalog-commands)
for the public interface and [provider and model management](../../../reference/cli/provider-and-model-management.md)
for operator procedures. This record explains the changes and their verification.
It does not authorize deployment, a catalog trust change or an automatic retry.

## How to read the findings

A is the six-finding review. B is the blocker and nine high-priority findings
followed by a table. B table entries below follow the original row order.
C uses the B, Y, O and D identifiers. D is the systematic report with P0
through P3. Its second and third priority lists summarize more observations
than they enumerate. The dispositions cover the named cases and the six
themes supplied. The count of 231 observations in its introduction includes
underlying agent reports that were absent from the attachments.

## Build and verification

| Reports | Change and verification |
|---|---|
| A1, B blocker, C B1, D P0-1, B-10, K-03, K-09/K-10 | `b19a972c7` and `900ce2093` replace the runtime JSON input with deterministic TypeScript data. The generator checks the schema, text and digest for 19 providers and 107 setup proposals. The packaging controls exercise the real split chunks. `2cfab6360` checks the workspace mappings and the publisher export. |
| D P0-2 | `482b54a26` bounds the uncompressed manifest collection separately. A full shard has up to 47 mechanisms × 3 phases × 4,096 source records. The 128 MiB expansion cap accommodates that workload. Individual limits and the 64 MiB retained evidence budget remain in force. [Retention tests](../../../../tools/causal-controls/retention.test.mjs) exercise the 141-manifest case and rejection paths. |
| D P0-3, K-07 | Separate picker, setup and authoring cases in [the Home provider suite](../../../../apps/cli/src/home/drive-home-providers.test.ts). Check the durable pending state during cancellation and join the owning worker before teardown. The terminal cancellation test advances a controlled clock. The session-writer subprocess has a bounded startup wait. The long transcript gate retains its 15 s timeout. |
| D P1-11 | The exporter runs the workspace compiler with the current Node executable. Reviewed sort, promise ownership and control-flow findings use explicit comparisons, joined work and concrete returns. No remote issue was waived. The hosted quality gate remains authoritative. |
| D K-05, K-06, E-5 | The Windows job explicitly collects portable provider and MCP checks. The parser has direct reserved-name and depth tests. Command tests use the dispatcher, a temporary home, a local route and installed CLI processes. Native platform checks still require their corresponding hosts. |
| D L-9, P1-12 | `89c824aba` keeps chat copy out of the published validator. The [offline export check](../../../../tools/model-catalog/check-export.mjs) checks both exported digests against the publisher contract. The handoff below records the tested revisions separately from the remote PR. |

## Provider, model and catalog behavior

| Reports | Disposition |
|---|---|
| A3, A4, A5, A6, B rows 9–11, C B2, B3, D4, D E-1 through E-5, J-05, L-4, L-5 | `0f65b4f46`, `69ddeb3aa` and `d9e0cfdf0` align the command registry, help, records, exit codes and remedies. Paid commands declare effects, unsupported parent options are refused and required arguments are exposed. Known model refusals have one result record. Pricing resolves an exact deployment and supports preview and a conditional save. The references distinguish shipped options from proposed discovery and lock features. |
| B H8, rows 8 and 12, C O7–O9, D2, D3, D P1-8, F-02, F-03, L-3, L-6, L-7 | `31f574c92`, `304943b63`, `17a023c32` and `730d0eb3b` preserve pending drafts, repair context, query, selection and account identity. Operator-managed entries can reconnect, clear stale labels and return a project to inheritance. Keyless and environment-bound connections participate in setup and selection. `13fa5bca8` separates keeping the effective setting from deliberately saving it, including a model without an effort control. |
| C Y4, D6, B row 3 | `907e80eab` and `abac1b300` carry the requested effort to each attempted protocol. `408c5fc87` and `698836513` check the resolved adapter, official tool capabilities and verified USD requirements before replacing a default. Tests cover the two settings scopes, the Responses-only restriction, an incompatible Gemini model, native credits and the saved choice after refusal. A reviewed connection may offer text-only chat. |
| B H3, H5, D A-06, D-02 | `07db6eff8` and `b3e5910aa` commit the first pending credential intent at full durability. Recheck custody under the claim before publication. `3c9856cc0` binds continuation state to the reviewed account. The host refuses a changed recipient before sending subsequent work. [Credential lifecycle](../../../reference/shared-core/provider-and-model-resolution.md#approval-and-credential-lifecycle). |
| B H6, D A-02/I-03, A-03, A-04 | `a3a3ebe08` treats incomplete discovery as partial and preserves the last complete observation. `7edbe7766` supports the exact reviewed intranet addresses and a 4 KiB approval record. Plain HTTP requires a keyless loopback route. A credential-bearing deployment needs HTTPS. |
| B H9, C D5, D P1-9, P1-10, A-01, B-3, B-4, L-2, L-8 | `febd01736`, `ad47a5f2a` and `da9d43994` apply catalog stops to the governed recipient through dispatch, including retained native plans and management commands. A matching label alone cannot disqualify a demonstrably independent private recipient. `532fed44c` includes pinned withdrawals in comparisons. `462e3d59c` checks expiry again at manifest admission and tests the independent root threshold. The shipped seed, bundled model digest and selected manifest have distinct fields. |

The [signed catalog contract](../../../reference/shared-core/signed-model-catalog.md)
and [ADR-0187](../../../decisions/0187-model-catalog-is-independently-published-and-verified.md)
govern the signed path. A retained manifest is verified at its admission time.
An update must pass the current time checks. The build still ships without
a production trust profile. The export check preserves the pinned comparison
against `relavium-catalog` at `429a7d8`. The 107 proposals carry setup data.
They do not establish that 107 deployments can execute.

## Dispatch, usage and recovery

| Reports | Disposition |
|---|---|
| A2, D P1-1, P1-5, C-08, C-09, C-20, C-26 | `0c1aef57f` and `b02740930` mark dispatch before ambiguous work, require output protection and end network reads at a terminal event. A metered Chat profile without qualified stream usage makes one JSON call. A failed response can still settle with verified identity and usage. `983bc3312` checks a 4,194,304-character response with the real reviewed transport and terminal usage. Lower operator limits and ordinary reply limits still apply. |
| C O1, Y3, D P1-2 | `d70332280`, `17fe184d8` and `609cf6d0e` apply calendar windows, weekday membership, exceptions and adjacent equal multipliers. Empty quantities, free meters and zero audio counts leave other amounts intact. Missing required quantities or genuinely different applicable prices still prevent exact settlement. |
| C O2, D P1-3, C-07, C-12 | Both generation paths and the paid probe retain the refusal category. `09dc0b26d` separates 401 credential guidance, 402 funding, 403 permissions and 404 destination checks from the financial outcome. A post-dispatch status alone cannot prove that an arbitrary service did no billable work. The one-use authorization stays spent and unresolved exposure stays visible. |
| D P1-4, C-05, C-06, C-13, C-14, C-15 | Keep absent, explicit zero and inapplicable quantities distinct. The [usage evidence decision](../../../decisions/0104-unknown-provider-usage-is-durable-cost-uncertainty.md) requires evidence for omitted Gemini cache quantities. No live provider recording was supplied. An unsupported cache-write meter cannot be priced from a layout that never reports it. Native credits use matching units and caps. The [protocol profiles](../../../reference/shared-core/provider-protocol-profiles.md) distinguish EVREN token usage from actual credits charged and restrict official handling to the qualified recipient. |
| B H1, H2, rows 1 and 2, C Y1 | `d16662499` through `887f4888b` persist submission intent and the account, recipient and price basis before handing off a job. `2e622ec31` freezes the adapter’s actual default duration before quoting. `7ba55256d` keeps a live reader attached through polling, even with a parallel gate. An interrupted submit is never automatically repeated. A historical job without an independently verified reader stays paused. [Recovery procedure](../../../reference/cli/home.md#a-run-parked-on-media-jobs-alone-hostlife-1-2026-11-23). |
| D P1-6, P1-7, D-01, H-3, H-4, C Y2, O10 | [ADR-0214](../../../decisions/0214-delegated-attempts-use-the-root-chat-ledger.md) gives the root chat ownership of each worker attempt. `6819d2922` and `153ca3ebe` share reservations across inline and delegated work. `d17e02b4d` selects pending results under the turn lock. `1caabef55` closes failed subtrees and prevents a failed follow-up from returning an earlier answer. Uncertain delivery pauses automatic sending. Protected archive and receipt operations use the existing writer scope. Operators can compare open receipts with `/cost --receipts`. Only independent settlement evidence can close an uncertain charge. |
| D H-5, I-01, I-02, I-06 | Identify an eligible reviewer destination and surface lost eligibility. Validate model names and bounded strict fallback identities. `59257eaf7` distinguishes native version 1 from scoped version 2. A pre-release scoped version 1 allowance cannot be silently reinterpreted. Review and reauthorize that selection. |
| B H4, H7, rows 4–6, C O3–O6, D1, D G1–G3 | `ee03aa6bd`, `e7d14e954` and `e17e40950` refresh live registrations and tools, preserve approval through failed changes, exclude stale observations and keep expected keychain errors inside the management flow. Compare authority after transport or credential changes. Account for fragmented frames and recognized credential representations. Arbitrary transformations of provider data have no general detection guarantee. The [built-in network MCP gate](../../../decisions/0193-mcp-registration-and-default-agent-authority-are-separate.md#5-d90-network-activation-gate) remains closed. See [MCP management](../../../reference/cli/mcp-management.md). |

## Storage and references

- **D D-20 and P3 storage**. [Migration 0058](../../../reference/shared-core/database-schema.md)
  preserves full approved policies. `5ee3ea550` adds 0059 numeric and flag
  checks and an index for unresolved diagnostics. Upgrade tests check row
  order, rollback and trigger preservation. The independent SQLite exercise
  retained all 44 previous triggers and observed 48 after upgrade. Integrity
  and foreign-key checks passed. A missing head or suppressed publication
  cannot leave an accepted manifest without its matching head.
- **D P3 retention and errors**. Keep the bounded key history, protected receipts,
  pins and unresolved charges. Removing history by age alone would lose the
  evidence needed for replay or trust. No general destructive collector was
  introduced. Expected faults at the revised store and command boundaries
  have stable outcomes. The report names additional DB identifiers without
  their original operation or reproduction.
- **D J-03 through J-16 and P3 reference drift**. Update the branch checkpoint,
  guides, command status, event schema, migration list, ADR template and
  [handoff ranges](implementation-log.md#independent-review-handoff).
  Distinguish [source reader evidence](provider-model-evidence.md#predecessor-session-readers)
  from installed package verification. The corrected commands and examples
  describe what this build actually exposes.
- **D P3 usability, provenance and tests**. Distinguish picker identity, account
  binding and price basis. Keep the selected release separate from the
  shipped snapshot. Exercise a current choice, explicit promotion, loss of
  access, interrupted work and installation on disk. The publisher fixtures
  cover duplicate signatures, trust rotation and time boundaries. `1ebf251fa`
  reuses the precise verification instant when writing a receipt. A regression
  test advanced the clock by one millisecond between verification and
  persistence. Activation still checks the clock after staging.

## Verification and handoff

The first independent review covered the corrections and the delegated
ledger decision. A second round used three fresh reviewers. Its additional
cases included zero-rate and adjoining tariff windows, stale worker answers,
nested cancellation, the live media polling lifecycle, explicit default
promotion and full-size Responses delivery. A separate D64 review covered
the ledger, custody, transport and persistence changes. Its final follow-up
identified the one-millisecond receipt race.

| Source under test | Evidence |
|---|---|
| `71b5d57b0` | The 32-case wire suite rejected six mutations and passed again after each restoration. The public-header and admission controls passed 29 and 56 cases respectively, failed under mutation and passed on restoration. |
| `2e622ec31` | All 23 usage controls detected their mutations and passed after restoration. The permanent workload passed 612 cases including 71 native child processes. |
| `609cf6d0e` | The time window tests include contiguous equal prices, gaps, changed multipliers and exclusions. A separate comparison over 8,085 windows agreed with the expected reservations and settled amounts. |
| `89c824aba` | The acceptance tooling suite passed 1,204 tests. The installed CLI passed 177 controls and 10 smoke scenarios. All 37 production source map controls passed. |
| `1ebf251fa` | The catalog suite passed 45 tests, including original signatures and expiry at the exact authorization boundary. |
| `ee1104486` | Eight new [MCP command tests](../../../../apps/cli/src/commands/mcp-management.test.ts) run through dispatch. They cover validation, discovery, consent, secret changes and continued denial of built-in network attachment. Seven require a local authority store unavailable on Windows. Portable coverage remains in the Windows workflow. |

### Verification before the SonarCloud follow-up

The initial correction run used `ee1104486`. The installed
package passed all 177 controls and 10 smoke scenarios on macOS with
Node 22.23.1. All 37 production source map controls passed. The archive
SHA-256 was `173cb1b5b6abfcd2ee4039378f08bbc74ecb17b006b8764c118e8f12fd5137db`.
Migration sync, engine dependency allowlists, the CLI bundle closure,
test isolation, wire controls and both publisher digests passed.

`pnpm turbo run lint typecheck test` passed all 28 tasks on `ee1104486`.
The seven workspace suites reported 46,334 passed and 96 skipped, including
33,248 passed and 83 skipped in the CLI. Build and format checks passed all
eight tasks. Tool lint and type checking passed. That revision also passed the
four additional removal and restoration controls for dormant headers,
diagnostic reads, startup dispatch and standard input forwarding.
Each of the 278 declared source mutations still matched exactly one target.
This last check covers source locations only.

The local merge simulation with `ee5514136` produced the same tree as
`ee1104486`. Commit `ad7140f25` updates the evidence, guides
and references. Earlier mixed-source workspace runs caught an unfinished
WebSocket test setup and the admission-time race. Both corresponding tests
passed in the complete rerun.

The local package exercise uses the eight previously built native assets
from [run 48992856439](https://github.com/HodeTech/Relavium/actions/runs/48992856439)
at `a14124625`. The package and mutation checks use clean local copies of the indicated
`development` commit. Native compilation and hosted platform jobs on the
new revision are separate evidence. No live key, production publisher,
external inference or paid service is needed for these tests.

### SonarCloud follow-up

The [analysis on `ad7140f25`](https://github.com/HodeTech/Relavium/runs/150777022764)
failed one of five conditions. Reliability on new code was E and the gate
requires A. Security and maintainability were A, duplicate lines were 1.3%
and all security hotspots had been reviewed.

- [Migration 0058](../../../../packages/db/drizzle/0058_provider_route_policy_capacity.sql)
  temporarily detaches only the binding revisions and mutations present in
  its snapshots. The [upgrade test](../../../../packages/db/src/migration-0058-upgrade.test.ts)
  starts from 0057. Omitting either kind of child leaves a foreign key that
  blocks the parent drop and rolls back the transaction. A complete copy
  preserves the active and retired bindings and both pending operations.
  Databases that already applied 0058 do not rerun this migration.
- [Native diagnostics](../../../../apps/cli/src/providers/model-diagnostic.ts)
  preserve the original promise. Only a refusal by the work owner escapes
  as an admission failure. [Doctor tests](../../../../apps/cli/src/chat/doctor-deep.test.ts)
  cover a refusal before dispatch, a synchronous provider throw, a rejected
  promise and late completion. The local SonarJS S4822 check reproduced the
  finding on line 295 of the analyzed revision and cleared on the change.

The workspace run on the code in `854739fd8` passed 28 tasks, with
46,336 tests passed and 96 skipped. Build and format checks passed all
eight tasks. The installed package passed 177 controls, 10 smoke scenarios
and 37 source map controls on the same macOS setup and native assets as
above. Migration sync, test isolation and bundle checks passed.

The first independent review led to two test changes. `55e2b5bfe` covers
equal revisions on different routes and providers. `ab46924c0` checks the
original error at both outer and nested work registration. All 1,449 DB
tests and the 46 affected CLI tests passed on the updated fixtures.
Two new reviewers checked the combined changes.

### Merge conditions

The [final PR head](implementation-log.md#verification-at-the-merge)
passed hosted CI and the SonarCloud quality gate. The conditions below
record what the earlier revisions required. The macOS 26 observation
and broader platform qualification remain separate.

The earlier run on `a14124625` reported failures for packaging, source maps,
the three secrets shards, workspace checks and the quality gate. The
macOS 26 qualification observation could not be reproduced on the local OS.
The updated managed-dispatch test preserves the command result and both
close failures for diagnosis on the affected host.

- Require the normal hosted jobs on the revision being considered for merge,
  including full secrets retention and aggregation, package installation,
  Windows, the Node tiers and coverage. Local mutation samples and source
  checks do not certify all hosted shards.
- Require a new hosted SonarCloud analysis of the corrections. Verify the
  macOS 26 observation before claiming platform qualification. No checks or
  ratings were waived.
- Keep D90, production catalog activation, the [rollout register](implementation-log.md#rollout-register)
  and release authorization independent. Historical media jobs without
  account evidence and uncertain charges remain visible for review.
