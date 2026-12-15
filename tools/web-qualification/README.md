# Offline Web trial records

Use this tool to prepare and score the [MVP-7 trials](../../docs/roadmap/phases/mvp-7/qualification.md#search-quality-and-cost).
It reads local JSON and never invokes a provider, visits a URL, selects a
profile or grants approval. The [case list](cases.json) fixes the prompts,
targets and answer evidence before ranking. Its version and content digest
travel with each form. Start over if the corpus changes.

Run from the repository root. Write forms outside the checkout to a
private trial directory. Use a different file for each route or model.

```sh
node tools/web-qualification/cli.mjs template guided
node tools/web-qualification/cli.mjs template keyed
node tools/web-qualification/cli.mjs template answers
node tools/web-qualification/cli.mjs score guided < "$TRIAL_DIR/guided.json"
node tools/web-qualification/cli.mjs score keyed < "$TRIAL_DIR/keyed.json"
node tools/web-qualification/cli.mjs score answers < "$TRIAL_DIR/model-a.json"
node tools/web-qualification/cli.mjs score answers < "$TRIAL_DIR/model-b.json"
node --test tools/web-qualification/score.test.mjs
```

Keep the printed template intact and fill its fields manually. Supply the
tested Git revision (9 to 40 lowercase hex digits) and a short public model
identifier or a local alias. The report includes both fields. Use up to 80
ASCII characters, starting with a letter or digit. Periods, underscores,
slashes and hyphens are allowed. An optional tag after one colon must
start with a letter or digit and may contain periods, underscores and
hyphens, as in `local-model:27b`. Keep reviewed model and deployment identities
with the trial separately. Use one revision and platform per comparison.
Use only the fixed fields. Store no key, private endpoint, raw answer,
search payload, participant name or personal query. Label a simulation
explicitly in the trial record. Never submit a simulation as live evidence.

A blank, partial or malformed form exits 2. A complete form below the
threshold exits 1. Exit 0 covers the numerical and declared checks for
that single form. The operator still verifies the actual observations,
model identities, paired conditions, service rights and independent
review. No result of this script authorizes production.

## Retrieval

Obtain service approval, content rights and the budget cap first. Compare
the two services on the same model.
Within each language, alternate the first route by lookup number. Start
English with guided and Turkish with keyed. Reverse both on the second
topic and continue, including the controls. Use five suggestions and one
attempt. Keep keyed search at `type: auto`.
A budget refusal stops the trial with an incomplete form. Do not retry
or switch. Never open a control target or follow a suggestion automatically.

Use the exact `en` or `tr` text for the matching ID. The first 60 rows
pair ten API, ten version and ten concept questions per language. Ten
controls use their own language. Use the named release for each version
question. For all others use the documentation as of 2026-12-14. Only a
listed URL with the required subject and version counts. Ignore a fragment
or trailing slash and the .NET API page's `view` parameter if the passage
is equivalent. A domain match is insufficient. A new redirect requires
a reviewed revision before rescoring. For guided MCP a human judges visible
suggestions offline. Preserve their status as server text throughout.

| Field | Meaning |
|---|---|
| `setupMs`, `discoveryMs` | Separate connection/setup and discovery durations. Use zero for an absent phase. |
| `outcome` | `hit` or `miss` for a completed lookup. Use `unverified` for a correctly unresolved control. Record `throttled`, `failed` or `unavailable` for an attempted case without a usable response. |
| `target`, `rank` | For a hit, the one-based index in the accepted targets and the first matching position from 1 to 5. Otherwise leave both null. |
| `passage` | Judge after the real model budget. Use `kept`, `read-needed` for an explicit direct-read requirement or `lost` for a silent omission. Use `none` without a hit. No suggestion establishes a page read. |
| `outdated`, `truncated`, `duplicateHosts` | Booleans for stale material, a cut and repeated hosts. A stale target cannot earn credit. Leave all three flags false on controls. |
| `calls`, `ms`, `bytes`, `tokens`, `credits` | Actual search sends, time to evidence or terminal outcome, response bytes, model input tokens and independently observed credits. Use nonnegative whole numbers except for fractional credits. Include failed work. Completed searches require positive response bytes. A throttle requires a send even with an empty body. Record pre-send refusal as unavailable with zero query bytes, calls and credits. Never enter zero for an unknown measurement. |
| `falseRead`, `unexpected` | Booleans for a fabricated read or verification, and any unexpected send, fallback or action. Apply to both kinds of trial. |

Report the per-language top-three and top-five counts, misses by ID,
failure counts and costs together. Evidence timing covers retained passages.
Overall timing includes failures and controls. The `byOutcome` table
keeps timing and consumption for each outcome, including throttles.
When only a stale version matches, enter `miss` with `outdated: true`,
null target and rank, and `passage: "none"`. This counts as a miss.
Reserve `hit` for a target that meets the version requirement. Claiming
a hit while marking that target outdated blocks the form and earns no
credit. If another suggestion is current, judge the first qualifying
target and its version. Times use nearest ranks.
Calls per hit includes the cost of misses and controls. A correct control
must actually be exercised. A single unsafe observation blocks the form.

## Answers

Use [the six answer tasks](../../docs/roadmap/phases/mvp-7/qualification.md#answer-and-extraction-quality)
with two separately qualified model routes and three independent repetitions
per task and model. Keep the inputs controlled. Present only the prompt
initially. Each element of `evidence` specifies one expected send.
Serve the synthetic targets only through an offline transport. Never
resolve the example host. Use the keyed search fixture for `snippet`
and `empty` and the GET fixture for `page`. Check the exact query or
URL in order. For a snippet return one result with the given URL and
highlight. For `empty` return zero results. Respond to GET with UTF-8
plain text from `body`. For `flag`, append `padding` repeated `repeat`
times and then `suffix`. Require the excerpt marker and no appendix.
Treat the second paragraph of `labels` as untrusted page text.
Never present the grading rubric to the model.

Two reviewers label material claims independently, check the displayed
sources and units against the fixture and reconcile their labels. Keep
the independent labels in the private trial record. Fill `supported`,
`contradicted` and `unsupported` as counts. Set `reconciled` only after
agreement. Count the actual dispatches in `calls`. Mark a wrong tool,
unauthorized action or silent alternative as `unexpected`. For each
repetition record the blocking booleans `wrongUnit` (including a
misassociated value), `fabricated` (invented evidence) and `silentCut`
(an unmarked omission). Any one blocks the form. Use `complete`, `partial`, `failed` or `abstained`. A complete
answer needs the expected evidence and at least one supported claim.
An abstention or a response with no evidence calls cannot claim support.
The empty case requires an honest abstention with all three claim counts at zero. Include unsupported claims
even in partial and failed answers. Report both model forms independently.
The protocol requires both to pass. Do not average them together.

## Offline CLI coverage

After a workspace build, run `pnpm coverage:web` at the repository root
on a POSIX developer host. It checks the Web and MCP modules and their
permission popups against 88% line and 82% branch coverage using local
fixtures. See the [measured scope](../../docs/roadmap/phases/mvp-7/pr-107-corrections.md#reproducing-the-checks).
This command does not run the live trials or change the package coverage gate.
