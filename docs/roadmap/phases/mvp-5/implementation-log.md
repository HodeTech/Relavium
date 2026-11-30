# MVP-5 implementation log

> Last updated: 2026-11-30

## U1 design acceptance

The maintainer approved implementation after three supplied design reviews. ADR-0149 and ADR-0150 were accepted on 2026-11-30. Their dated amendment notes are in ADR-0011, ADR-0071, ADR-0081, ADR-0095 and ADR-0128. The product baseline is `73408b49` on `development`.

| Review area | Disposition |
|---|---|
| Model-bound text | Added the missing default-ignorable ranges and moved the input bound before either path. The frame encoder owns attribute escaping and separators. Each tag run keeps its own bounded finding. The environment's advisory covers provenance, authority and conflicts. |
| Workspace disclosure | Send a bounded project label and relative directory. Surface first use. Keep the rendered contract in the session reference. |
| Cache admission | Memoryless turns omit explicit caching. Candidate pricing covers base and tier writes and discounted reads. Legacy refreshed metadata keeps its existing rates. Workflow-only allowance replay remains cache-off. |
| Cache evidence | Record the pre-unit request before product changes. Use the simulator for the three marker policies and their net cost. Measure default-chat prefix size without padding. `/cost` uses recorded classes and explicitly describes empty evidence. |
| Context capture and delivery | Carry per-part estimates, determine markers after the first unmarked projection, and test omission at both builder boundaries. The resumed JSON stream must receive one context event. U6 owns its typed undo notice. |
| DB and CI | Generate migration numbers on `development` from the current journal. The existing required wire and usage mutation jobs already cover the CI wiring. Keep the pre-unit request fixture even when a later feature changes the intended request. |
| Later units | U3 and U5 use exact approval for global headless sources. U4 tests concurrent edit, delete and move, and omits proposal content from public tool events. U9 tests flag-aware invocation facts, operator-owned reviewer model selection and write or denial state through reseat and resume. These remain subject to their units' ADR and review gates. |

## U1 evidence

The first work step records offline measurements on the pre-unit product code. Product acceptance, runtime benchmarks and independent implementation review are pending.

### Pre-unit request baseline (arm A)

A fresh, synthetic 12-turn conversation ran with the ordinary, memoryless and three-turn-window projections on arm64 macOS 27.0.1 and Node 22.23.1. Each run made 15 real scripted provider attempts, including three tool rounds, and changed the advertised tool count on turn 9. The fixture pins the 45 pre-unit request digests. No provider call used the network.

| Scenario | Estimated first to last request tokens | Pre-send p50 / p95 (µs) | First token p50 / p95 (µs) |
|---|---:|---:|---:|
| Ordinary | 8,994 to 9,482 | 1,465 / 3,769 | 1,876 / 3,906 |
| Memoryless | 8,994 to 8,994 | 569 / 862 | 597 / 1,838 |
| Three-turn window | 8,994 to 9,072 | 1,013 / 1,105 | 1,061 / 2,504 |

These are one sweep of the synthetic fixture. The real default-chat arm, PTY startup measurements and cache-policy comparisons remain U1 evidence work. Use this baseline to confirm deterministic request equivalence. Confirm relative timing budgets with repeated same-machine A/B runs.


### Request foundation in progress

- The provider usage conformance tests and the Anthropic write-counter mutation ran offline. The mutation failed the exact-counter test.
- Commit `aad4d35f` adds migration 0024. The full DB package passed 1,328 tests, and `pnpm db:sync-check` confirmed the committed schema. The upgrade test preserves the legacy row, legacy writer, unique index and the three usage triggers.
- Commit `7409d866` carries tier write rates through the catalog normaliser, CLI DB projection, money fingerprint and tracker. The strict-cap fixture refuses a request whose write premium alone crosses the cap. The allowance quote uses the same bound. The budget-replay smoke passed in a PTY with six offline workers and no provider calls.
- The live catalog guard requires a maintainer decision for 15 newly published tier cache-write rates. The previous input, output and cache-read rates are unchanged. The shipped snapshot is unchanged pending the decision. The Anthropic adapter does not yet lower the cache hint. This is the ADR-0150 P1 gate.
- Fresh and resumed JSON delivery, tool-detail ordering, model reseat and native shutdown acknowledgement passed 21 targeted CLI checks. The first-use notice is delivered after the completed turn, which preserves one copy of the reply in inline Ink.
- The W7 control needed the existing shared subpath aliases in its isolated Vitest configuration. With those aliases, all six mutations failed their target assertions and the restored suites passed. The resumed NDJSON assertions extend the existing case, keeping the usage control cohort count fixed.
- The synthetic arm B drives the same 15 attempts and adds exactly 12 active-turn captures for the ordinary and three-turn-window runs. The memoryless arm captures zero times and simulates zero explicit writes.

| Scenario | Stable policy simulated read / write | Full policy simulated read / write | Pre-send p50 / p95 (µs) |
|---|---:|---:|---:|
| Ordinary | 123,619 / 25,074 | 125,647 / 23,046 | 1,496 / 2,273 |
| Memoryless | 0 / 0 | 0 / 0 | 758 / 866 |
| Three-turn window | 123,581 / 23,697 | 123,665 / 23,613 | 1,120 / 1,390 |

The ordinary scenario's modeled net benefit against no explicit cache was 52,494,300 µ¢ for the stable policy and
53,660,400 µ¢ for the full policy over the same 15 attempts. These are synthetic estimates calculated with the
committed catalog. The first three requests, the independent minimum and the expiry and twenty-position boundaries
have deterministic assertions. The manual-compaction request has a separate canary test for context omission.

The full-suite run observed worker scheduling delays in the pre-send samples. The harness test deadline
remains the CI hang guard. Isolated repeated comparisons still own the relative timing acceptance budget.

A real headless default chat built through the CLI measured 1,627 estimated tokens for its system prompt
and five offered tools. The first request, including the region and observation, measured 1,845 tokens.
This short request does not meet the 2,048-token engine marker floor.

The other scripted cases exercise a pause beyond the five-minute lifetime, resume with a rebuilt frame,
one manual compaction and enough real tool calls to exceed the retained receipt budget.

| Case | Requests | Observed simulation result |
|---|---:|---|
| Pause | 15 | The first request after the gap read 0 and wrote 9,398 tokens. The next read 9,362. |
| Resume | 15 | The first request after rebuilding the frame read 0 and wrote 9,407 tokens. The next read 9,371. |
| Compaction | 16 | The summariser received zero region and tail bytes. The next request read 9,315 tokens. |
| Receipt saturation | 24 | Eight earlier receipt blocks remained at the final request and the history disclosed evicted detail. |

The mixed-history and fallback report fixtures confirm that the popup and plain report show the same
cache share and composition. Build, lint, typecheck and tests passed all 24 tasks on `8feb7918`.
The compiled CLI smoke, the database sync check and the budget replay smoke passed.
The usage control suite ran all 23 declared mutations and restored the permanent 583-case cohort.

Repeated interactive startup and latency measurements, remaining per-surface wire acceptance, native lowering
and the independent review rounds remain part of U1 acceptance.

### Catalog approval evidence

The models.dev sync proposed the following additions to the published catalog. The table shows the
new write rate per million tokens above the existing context threshold. The additions use the 5-minute Anthropic and 30-minute OpenAI write rates. The on-disk catalog still uses its
prior rates pending approval.

| Model | Threshold | Cache write USD per million tokens |
|---|---:|---:|
| `claude-haiku-5-5` | 100,000 | 0.625 |
| `gpt-5.6` | 272,000 | 10 |
| `gpt-5.6-luna` | 272,000 | 0.5 |
| `gpt-5.6-sol` | 272,000 | 10 |
| `gpt-5.6-terra` | 272,000 | 5 |
| `gpt-6-astra` | 272,000 | 25 |
| `gpt-6-luna` | 272,000 | 0.25 |
| `gpt-6-sol` | 272,000 | 5 |
| `gpt-6.1-sol` | 272,000 | 5 |
| `gpt-6.1-terra` | 272,000 | 2.5 |
| `gpt-6.2-astra` | 272,000 | 20 |
| `gpt-6.2-astra-healthcare` | 272,000 | 20 |
| `gpt-6.2-sol` | 272,000 | 5 |
| `gpt-6.2-sol-healthcare` | 272,000 | 5 |
| `gpt-daybreak-blue-latest` | 272,000 | 10 |

Primary references for the write classes are [Claude Haiku 5.5 pricing](https://platform.claude.com/docs/en/models/haiku-5-5/overview)
and [OpenAI API pricing](https://developers.openai.com/api/docs/pricing). The proposed alias rates above are the values returned by models.dev.
