# MVP-12 · Implementation guide

> In qualification on `development` · [Review handoff](review-handoff.md) · [Integrated results](results.md) · [Implementation record](implementation-log.md) · Reviewed 2026-12-16 · Scope extended 2026-12-17 · [Phase and decisions](../mvp-12.md) · [Current order](../../current.md#next-work--the-cli-mvp) · [Phase 2.6](../phase-2.6-conversational-authoring.md#cli-mvp-additions--2026-11-04)

Check [readiness and the accepted decisions](../mvp-12.md#readiness-on-2026-12-16) first. Use the [finding register](findings.md) for the reason behind a change. Follow the [delivery order](../mvp-12.md#delivery-order) for dependencies. For each slice reproduce the issue, change the owning behaviour, test it in context and attach a result to the [evidence record](verification.md). The files below are implementation plans. The [CLI reference](../../../reference/cli/README.md) describes what can be used today.

| Unit | Start here | First proof |
|---|---|---|
| 0 | [Baseline and test fixtures](verification.md) | Reproduce the current problem and a working counterexample. |
| 1 | [Terminal system](visual-system.md) · [Pastel profiles](palette.md) | Read the same decision and find the same key in every profile. |
| 2 | [Chat](transcript.md) | Keep a draft after an accidental interrupt and distinguish an error from a success. |
| 3 | [Delegation and Activity](delegation.md) | Open one compact group and find the actual assignment of a grandchild. |
| 3G | [Command preference](tool-choice.md) | Use an eligible direct command once and respect a declined action. |
| 3H | [Live model choice](worker-choice.md) | Compare eligible capabilities for an agent node and a specialist, then verify the recipient and effort actually used. |
| 3I | [Dynamic workflows](dynamic-workflows.md) · [Analysis](../../../analysis/dynamic-workflows-2026-12-17.md) | Change the scout output, see a different team, steer work in flight and repair one gap. |
| 3J | [Agent continuity](agent-continuity.md) | Revisit the same agent after several turns, compare a fresh independent review and verify retained context boundaries. |
| 4 | [File failure and continuity](recovery.md) | Check the intended destination, retained work and actual recipient before continuing. |
| 5 | [Home and discovery](entry-and-discovery.md) | Run a local workflow before setup and find a saved run. |
| 5.4 and 10.5 | [Chat history](chat-history.md) | Reach chat seven with Down. Remove two eligible chats and restore one without affecting a run. Repeat separately for [workflow runs and Activity](../../../reference/cli/settings.md#runs-and-activity). |
| 6 | [Decisions, input gates and consent](reviews-and-questions.md) | Read context while a card is open and answer the correct waiting run. |
| 7 | [Permissions, Settings and Web](access.md) · [Search continuity](search-continuity.md) | Explain current access, change the intended scope and verify withdrawal. [Provider qualification](../../../analysis/account-free-search-2026-12-14.md) remains independent. |
| 8 | [MCP lifecycle and tools](mcp.md) | Browse checked names without a new connection. Separate attachment, consent and unattended use. |
| 9 | [Shell and scripting](scripting.md) | Read the run outcome and preserve machine output. |
| 10 | [Settings inventory and terminology](management.md) | Match an editor's promise to the effective model, mode and charge. |
| 10.4 | [Usage and budgets](usage-and-budgets.md) | Explain recorded tokens, estimated charges and the actual stop condition. |
| 10.6 | [Diagnose mode](diagnose-mode.md) · [Analysis and Settings designs](../../../analysis/diagnose-mode-2026-12-16.md) | Record a controlled failure, stop across commands and preview the exact local support copy. |
| 10.7a | [Local and editable names](chat-titles.md#107a--local-and-editable-names) | Rename in chat or Resume, find the saved name and preserve the export target. |
| 10.7b | [Optional model titles](chat-titles.md#107b--optional-model-titles) | Enable one automatic request for a new chat. Confirm a fresh suggestion separately. Verify privacy, priority and cost. |
| 10.6d and 11 | [User manuals and website Docs](manuals.md) | Update English and Turkish guides and regenerate Docs after Diagnose mode. Check every unit again on the final build. |
| 11 | [Integrated acceptance](verification.md) | Replay all five journeys, record failures and verify rollback. |

The first implementation pass protects decisions and unsent work. The second brings the worker, recovery and first-use journeys together. The third finishes access, management and shell parity after the corresponding service and model handovers. Each pass uses the same fixtures and keeps the [existing review rules](../../current.md#next-work--the-cli-mvp).

## Design follow-up

[Node setup for isolated Auto tests](node-test-setup.md) extends units 7 and 10. Open the [interactive drawings](node-test-setup.html) locally to compare recovery paths. They illustrate the [Settings flow](../../../reference/cli/settings.md#node-for-confined-tests) with example data. They do not capture or operate the CLI.

## Related records

- [CLI acceptance corrections for F01–F12](cli-uat-corrections.md)
- [CLI incident source register](diagnose-sources.md)
- [General review corrections for PR #111](general-review-corrections.md)
- [PR #110 review corrections](pr-110-corrections.md)
- [PR #110 follow-up review of `09241d059`](pr-110-follow-up.md)
- [PR #110 review of `11bdf42d7`](pr-110-review-2026-12-22.md)
