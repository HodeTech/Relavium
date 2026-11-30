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
