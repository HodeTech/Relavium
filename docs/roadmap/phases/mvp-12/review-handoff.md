# MVP-12 review handoff

[Integrated results](results.md) · [Implementation and corrections](implementation-log.md) · [Open qualification](verification.md#unit-11--review-rollout-and-closing-record)

The [original local checks](implementation-log.md#integrated-local-checks-on-7b851a611)
cover `7b851a611`. The first PR head was `a367c3070`. Read the
[PR corrections](pr-110-corrections.md) and compare the current commit
with both checkpoints. For the two reports on `09241d059`, use the
[follow-up dispositions](pr-110-follow-up.md) and the
[second review checks](implementation-log.md#second-pr-review-and-regression-checks).
For the two reports and targeted review of `11bdf42d7`, see
[product dispositions and local checks](pr-110-review-2026-12-22.md).
Review the command isolation pilot, disconnected Managed examples and
manual Helsinki test workflow within their separate scopes.

## Copy into a new review

```text
Use the relavium-reviewer agent for an independent, read-only MVP-12 review.
Stay on development. Record git rev-parse HEAD. Inspect the corrections
in 11bdf42d7..HEAD and compare the full PR with 24d861616. Review the
MVP-12 implementation from a2dbd73e6..HEAD
against docs/roadmap/phases/mvp-12.md and its linked unit plans. Use the
PR #109 comparison for the baseline. Review b20440331 and a367c3070 and
their corrections separately from the MVP-12 product verdict. They
cover Managed and Portal planning, ADR-0251, ADR-0252, amendments to
ADR-0008, ADR-0012 and ADR-0015, compliance, product constraints and
roadmap ownership. Use the committed comparison, preserving concurrent
local changes.
Do not switch branches, change the tree, publish or open a PR.

Read AGENTS.md, CLAUDE.md, the review standards and the implementation
record. Check D64 and D106, ADR-0220 through ADR-0223, ADR-0227 through
ADR-0250, ADR-0253 through ADR-0256 in the context of their predecessor decisions.
Follow the narrower source and recipient rules of the Web, MCP, native
adapter, approval and credential ADRs wherever those paths are touched.

Review apps/cli including its native adapter, packages/shared, core, db,
llm, mcp and authoring, verification tools and controls, references,
EN/TR manuals and generated website Docs. Follow the actual caller
through review, cancellation, receipt, storage, restart and display.
Examine the authority and host boundaries separately from presentation.

Reproduce the critical keyboard, paste and interruption cases in both
chat hosts. Check the minimum-size dock and inspection screen, text
filtering, no-colour and inline modes. Verify grant withdrawal and
effective access, model and tool choices, worker provenance, live
intervention, selective repair, evidence reuse and durable effects.
Compare title and export identity, spending and unknown outcomes.
Reproduce the two scenarios in the maintainer walkthrough. Verify model, provider and window
provenance against the pinned relavium-catalog data, summary disclosure
for resumed chats, grouped workflow outcomes, title permissions and offline
names. Check discovery, true review coverage, folder boundaries, locks,
financial evidence, pins, summary retention, archive isolation, recovery
and exit facts for individual and grouped history operations.
Verify incident fidelity, redaction and withdrawal across commands.
Use synthetic homes and offline fixtures. Preserve real operator data.
Check script compatibility and distinguish an installed artifact
from a development build. Review the actual gate revisions and the
unmet conditions in results.md. Do not credit missing evidence.

Report severity, file and line, user impact, reproducer, expected and
observed outcome, proposed correction and regression test for each
confirmed finding. Separate unanswered qualification questions and
state what you verified, what you could not verify and your verdict.
```
