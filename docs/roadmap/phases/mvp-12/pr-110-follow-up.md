# PR #110 follow-up review of `09241d059`

The two reviews cover `24d861616..09241d059`. This record continues
the [earlier corrections](pr-110-corrections.md). **C** denotes the
systematic report and **D** the independent report of the same revision.
C repeats numbers in sections 5.1 and 5.2. Keep the section number for
those findings and group duplicate reports under the behaviour they
describe. D identifies its low findings by location.

For the next reviewed revision, see the
[review of `11bdf42d7`](pr-110-review-2026-12-22.md).

## Published checks

The [development run](https://github.com/HodeTech/Relavium/actions/runs/50560363280)
reported 28 successful jobs and two failures. The [workspace job](https://github.com/HodeTech/Relavium/actions/runs/50560363280/job/156010173452)
reported 37,858 passing CLI tests and a failure waiting for exit in
[Home Auto acceptance](../../../../apps/cli/src/home/home-auto-acceptance-route.test.ts).
The [required aggregate](https://github.com/HodeTech/Relavium/actions/runs/50560363280/job/156024299954)
failed too. Both W8 jobs and the coverage floor passed. The log shows the
last timeout. It does not identify which earlier input was lost.

**C blocker.** The test now observes the selected risk row, rendered
acknowledgement and input lock before saving. It waits for Home to accept
commands before sending `/exit`. On macOS arm64 with Node 22.23.1, the
following pair passed all eight cases in each of three consecutive runs.

```sh
CI=true GITHUB_ACTIONS=true pnpm --dir apps/cli exec vitest run \
  home/home-auto-acceptance-route.test.ts home/home-mode-bare.test.ts
```

**C §5.2 M24.** On the published head, [SonarCloud](https://sonarcloud.io/dashboard?id=HodeTech_Relavium&pullRequest=110)
reported OK, zero bugs, zero vulnerabilities and 950 code smells at
00:38 UTC on 2026-12-20. The [earlier deadline](implementation-log.md#workspace-deadline-after-the-full-test-suite)
and [0064 correction](implementation-log.md#activity-backfill-and-sonarcloud)
have separate evidence. The [PR description](https://github.com/HodeTech/Relavium/pull/110)
now distinguishes the 1,234 acceptance-tool results at that checkpoint
from earlier counts. The unreproducible focused total was removed.
Local corrections still require a fresh hosted run and analysis.

## Product findings

| C finding | Disposition and verification |
|---|---|
| H1 and §5.1 M1 | A predecessor chat with no name record starts at revision zero. Resume checks the name and revision again. Writer adoption checks the complete parsed session, messages, sequence and spend. A retained Home writer hands over the exact terminal time under the same claim. A moving-clock switch test complements the stale status, time, scope, directory, origin and agent tests. |
| H2 | Web and MCP receipts preserve ordinary replies and questions through resume and export. Forwarding to a worker or another workflow remains separately restricted. For a locally rejected Web result count, store a denial so a future resume can distinguish it from an uncertain request. Existing protected derivatives lack enough provenance to safely classify them as ordinary replies. There is no destructive conversion or automatic disclosure of old rows. |
| H3 and §5.1 M8 | A keyless single request with response headers can finish collecting usage after cancellation. The extra limits of 50 ms, 64 KiB and 256 reads apply only after withdrawal. The original transport limits still apply. Tests cover actual validated transport, fragmented and large replies, stalled cancellation and the late receipt. There is no retry. |
| H4–H6 | Keep actionable batch guidance and local Web or MCP refusals in the turn. Isolate summary requests from foreground planner constraints. Carry a typed validation refusal and fixed guidance for the current attempt. Check cancellation, attempt ownership, discovery feedback and invalid export origins. |
| H7–H8 and §5.1 M6–M7 | Reject malformed text before normalization. Resolve English and Turkish exclusions before selecting named recipients and check them again at admission. A parent budget or accounting stop fences new assignments and repairs, including siblings. The job and project keep the cause and usage uncertainty. |
| §5.1 M2 and M5, §5.2 M3, L28 and L32 | Carry incomplete discovery through the SDK and manager. Retire stale live display evidence even if disk cleanup cannot be confirmed, with one notice and a diagnostic. Verify contention and replacement failure. Test nested Auto management, truthful removal receipts, independent sync and cleanup warnings and explicit description omissions. |
| §5.1 M3, §5.2 M4, M19 and §5.3 M29, L16–L19 and L35–L36 | A transient diagnostic poll retains the selection. Repair needs a fresh confirmation of the damaged controls and keeps recording off. Previous folders require verification after preference reset. Distinguish stale Notes exports, report persistence failures once, avoid repeating incidents and keep late fatal amendments inside the original deadline. A second loss beyond that amendment leaves the end unconfirmed. |
| §5.1 M4 and §5.2 M1 | Reclaiming an unpriced grant clears omitted nullable owner fields, including the parent and run node. Verify reuse with a different owner. |
| §5.2 M2, M5–M7 and L15 | Doctor can reuse a cached usable key for quick display. A live negative wins. Unchecked providers stay unknown. Distinguish stale, full and unconfirmed instruction withdrawals. Retry a contended Undo sweep. Keep rejected parser values and suggestions out of CI, pipes and JSON. |
| §5.2 M8–M10, §5.3 M28 and L31 | A suggestion too large for full review at 80×24 stays local and keeps the draft. Distinguish missing approval evidence from an empty history. Scrub long commands before showing their ends and omission count on withdrawal. Keep exact approval identity and generation. Report failed worker model review through the host after popup closure. |
| §5.2 M11–M18, §5.3 M26–M27, L1–L2 and L10–L13 | Apply the chosen glyph and colour forms to prompts, review cards, Home and discard views. Keep compound keys readable. The matrix includes Models and Project on both chat hosts. Check split paste delimiters against Ink, denial focus, stopped and successful summaries, unavailable run evidence, discard holds, terminal dimensions, true colour and setup Escape waits. |
| §5.2 M25 and L37 | Emit only the model and provider in a starter definition. Keep connection metadata in the host. Explain shared input and output windows on refusal. |
| L29–L30 and L33–L34 | Stable worker references survive paging. Recheck frozen workflow evidence before use. Missing cost coverage stays unknown. Retaining eight settled runs cannot evict live stop controls. |

### Additional independent checks

| D finding | Disposition and verification |
|---|---|
| M1 | Verify primary and fallback deployment indices through refusal, node failure and workflow failure, including the CLI receipt. |
| M2 | Existing mounted editor and network suites already exercised registration, approval and attachment. Add cancellation followed by stale Ctrl+Y, nested Permissions and removal outcomes. |
| M3 | Wait for the authoring guard or acknowledged frame. Hold real child contention across the title deadline. Keep the real clock for the subprocess case and clean up the temporary macOS volume corpus. |
| Core, authoring and storage lows | Exercise the public authoring entry, UTF-16 reviewer cut, discovery fallback and slash glob, changed evidence recipient, protected origin parse and missing completion. Verify one corrupt run cannot block unrelated settlement. Split the session-host tests and retain shared fixture types. |
| MCP and access lows | Cover exact depth and name boundaries, identity proof failure without exposing peer data, an SDK start refusing after entry and partial listings. Permit explicit false for local access under normal public HTTPS checks. Reject unknown authored server IDs while retaining explicit inline definitions. |
| Provider and pricing lows | Ordinary injected fetches keep adapter dispatch. Only verified transports take over the dispatch check. Preserve the Anthropic observer path. Exercise both parser versions against the shared ID pattern and namespace check. Keep the pinned Zod 4 validator byte-identical. Test price admission, dwell and rollback. Correct the temperature repair description in the provider seam. |
| Chat and UI lows | Independent delegation cleanup reports uncertainty to its owner while allowing sibling cleanup. Escape clears integer entry. Pinning follows the selected history item. |
| CI lows | Make README frame capture opt-in. Verify skill parity in the index and working tree. Keep the command, order and condition of compiled platform probes under test. Verify the parser workload size separately from its declaration. |

## Documentation and planning

- **C L3–L9, L14, L20, L24–L25 and D documentation lows.** Align the
  reference with the plain legends, command list, chat titles, provider
  review, folder terms, cost table, Windows first run and Home navigation.
  Correct the Turkish account wording, historical status and decision
  label. Repair moved anchors and amendment references. Keep original
  record dates distinct from subsequent acceptance dates. See the
  [manual recheck](manuals.md#unit-11-results).
- **C L21, L26–L27, L38 and D tools lows.** Align the documented
  Conventional Commit scopes, paired skills and review commands. The
  usage cohort grew from 631 to 652. The reviewed mutation controls
  still require their named assertions.
- **C §5.2 M20–M23, L22–L23, D M4 and planning lows.** Review Managed
  planning separately. The [development exception](../phase-5-managed-inference.md#p00-08-isolated-development)
  and [real integration gate](../phase-5-managed-inference.md#p00-07-real-integration)
  have distinct anchors. A local rehearsal cannot satisfy the staging
  requirement. Align account ownership, execution placement, sequence,
  roadmap diagrams, platform availability, service names and decision
  status across the plans, constraints, overview, glossary and Portal
  reference. Keep private service records and commercial cases out of
  current public guidance. Existing Git history remains intact.
  ADR-0251 stays Proposed and ADR-0252 stays Accepted. This review
  grants no approval to contact a service or release a product.

See the [implementation record](implementation-log.md#second-pr-review-and-regression-checks)
for the review rounds and local results. The [remaining qualification](results.md#qualification-and-rollback)
applies independently of the automated results.
