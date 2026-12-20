# Relavium CLI pre-release acceptance report

**Decision · HOLD** &nbsp; 20 December 2026 &nbsp; · &nbsp; Target 0.2.0, M3.5

Do not promote development `fb1663642116f873aeeecfacd8d7caa7ee9f5b2f`. The candidate can end a chat unexpectedly, fails to save a working local default on macOS and fails a required export verification check. Sufficient evidence for release installation, production services and human acceptance is still missing. Package metadata identifies 0.1.1. The UAT changed no product code and published nothing.

[Plan and review](plan.md) · [83 acceptance cases](cases.md) · [Findings and retests](findings.md) · [Requirements and residuals](coverage.md) · [Engineering results](release.md) · [Execution log](run-log.md)

## Outcome

| Area | Cases | Pass | Fail | Partial | Blocked |
|---|---:|---:|---:|---:|---:|
| [Workflow execution](workflows.md) | 18 | 16 | 2 | 0 | 0 |
| [Home and terminal](terminal.md) | 16 | 15 | 1 | 0 | 0 |
| [Chat and agents](conversation.md) | 23 | 15 | 3 | 5 | 0 |
| [Providers, MCP and access](integrations.md) | 14 | 9 | 1 | 4 | 0 |
| [Release and user qualification](release.md) | 12 | 4 | 1 | 2 | 5 |
| **Total** | **83** | **59** | **8** | **11** | **5** |

Eight primary scenarios failed. Eleven produced useful evidence with unresolved variants. Five require unavailable prerequisites. All other passes are scoped to their recorded layer. The [inventory](inventory.md) and [crosswalk](coverage.md) include 43 MVP additions, 33 linked journeys, 12 title controls, 24 Web rows and the remaining platform and participant variants. Those are not extra passes. No agent acted as a human participant.

## What needs attention first

| Priority and owner | Observation | Required proof before closing |
|---|---|---|
| Blocker · Verification team | [F06](findings.md#f06--three-export-controls-no-longer-match-the-current-implementation). Three stale export controls fail preflight and all three affected shards. | Keep format-specific notices covered. Re-run the acceptance tools and all affected controls on a clean revision. |
| High · Chat lifecycle | [F10](authoring.md#standalone-exit-finding). One simulated OpenAI draft request sufficed for exit 13 instead of 4. A matched Anthropic control exited normally. | Confirm draft-only exit, a normal turn plus a draft, save, decline, launch and restoration with both adapters. Check the resume hint when a durable turn exists. |
| High · Chat lifecycle | [F11](conversation.md#termination-after-independent-perspectives). After three independent perspectives, changing model closed the chat with 13. The new recipient got no call. | Apply and cancel a model switch, prove the next recipient, then exit normally and restore. Track both termination paths until a shared cause is proven. |
| High · Provider selection | [F01](findings.md#f01--a-working-local-model-cannot-be-saved-as-the-default-on-macos). A working, approved local model was refused as both project and operator default on macOS. Linux controls succeeded. | In fresh macOS processes save both defaults and send once through each, retaining withdrawal and disabled-provider checks. |
| Medium · CLI interaction | [F02, F05, F07 and F09](findings.md). Incorrect active-run status on retry, repeated accessibility announcement, invisible empty completion and misleading offline validation warning. | Repeat active and settled decisions, reopen an unchanged gate, compare empty and tool-only replies, and validate malformed and valid YAML. Check effects and messages independently. |
| Low · Onboarding and guidance | [F03, F04, F08 and F12](findings.md). Optional sample inputs, article typo, unsupported transport guidance and impossible in-chat --force advice. | Align examples and remedies with controls available at each point, then repeat the documented user actions. |

The 12 findings describe observed problems. Some may share a cause. In the affected trials, repeated confirmations produced no duplicate dispatch. All three examined chat histories reopened after the unexpected exit. Two retained one completed workflow each. The declined launch had zero runs. The tests provide no general data-loss guarantee.

## What worked

- **Entry and scripting.** [All 75 help paths and 89 slash placements](commands.md) were exercised. The keyless sample ran with edited values. Workflow runs, terminal exits, output filtering, pause, rejection, protected input and storage-failure controls have separate evidence.
- **Conversations.** File changes retained mode, explicit denial preserved contents, and independent edits survived undo. [Authoring](authoring.md) verified private revisions, project saves and the 64 versus 65 agent-reference limit. [The worker trial](conversation.md#nine-direct-workers-and-two-descendants) used nine direct workers and two descendants. The token guard retained drafts after an 85-token limit was exceeded and after resumption.
- **Local controls.** [Permission withdrawal](permissions.md) held across processes. [Recording](diagnostics.md) exercised 28 script invocations, concurrent writers, stop, quota, rotation and support reports. An explicitly updated signed catalog verified 138 deployments, including after export and import. [Web](web.md) achieved four passes and 20 partial results at its controlled layer.
- **Portability.** [A populated 0.1.1 profile](release.md#upgrade-and-readback) upgraded from five to 66 migration records. Two messages, eight events and the original identity survived. Three separate arm64 native profiles passed. A Linux source build also ran the sample and the local default control. The [site and manuals](release.md#manuals-and-public-site) passed the local browser and fixture checks.

## Real model and engineering evidence

[Sixteen real local turns](local-model.md) with Devstral 24B made 24 requests and returned success at the process level. Only four of eight inventory and totals questions produced the requested final numbers. Two additional missing-file responses lacked evidence that the model checked the intended path. Both transcript tasks were correct. The local model sometimes omitted reads or described work without completing it. These observations warrant a broader task-quality evaluation. They establish no general accuracy rate or confirmed CLI cause.

The initial Node 22 workspace suite passed 52,389 tests with 98 skipped. The Node 24 CLI passed all 38,155 executed tests in a fresh eight-worker run. Earlier signal and recording failures under load are retained in the [run comparison](release.md#repeated-runs-under-load). Enforced [shared-package coverage](release.md#coverage-by-package) passed at 94.16% lines and 91.53% branches. This excludes the CLI. The [full local gate](release.md#full-gate-disposition) failed seven of 29 steps. Two required a complete package. Four stopped on the same stale export controls. One archive assertion failed during CI-environment replay. The [fresh retry of that workspace step](release.md#clean-ci-environment-replay) passed 52,388 tests with 99 skips, including a pass for both archive checks. The six other failed steps remain unresolved.

The [timing comparison](release.md#timing) found zero inline idle writes and p95 below 100 ms for the measured interactions. Esc from Help took 45.59 ms at p95, 21.88 ms longer than the baseline. The larger startup delta under load was much smaller in the second series. Physical terminal testing remains open.

## Decision owners and next qualification

1. **CLI and tooling owners** should reproduce the three high-impact product findings and the failed verification controls first. Resolve each remaining finding or record an explicit disposition. Re-run W15, W16, T08, C15, C16, C23, I05 and R02 first, then the [combined journeys](coverage.md#combined-checks-and-title-variants) with unchanged IDs. A new product revision needs its own evidence.
2. **Release engineering** must produce the eight-target native inventory and test the same verified package across supported consumers, including installation, rollback and removal. Obtain green CI for the exact revision. Resolve the installer finding, versioned notes, provenance, deployment authorization, branch and tag controls, accepted release policy and separate D64 reviews.
3. **Platform and usability owners** must complete the Windows matrix and Settings, x64, physical terminal and keychain trials, real file metadata cases, performance traces, screen readers and the 18 participant tasks. No first-time user was available. The acceptance target requires at least five per task with at least 80% unassisted within its target.
4. **Integration owners** must provide approved live three-provider, account, multilingual Web and billing evidence. A local compatible model cannot certify production accounts. Reconcile controlled failures against the selected recipient and charge before approval.
5. **Maintainer** should review remaining gaps against the [acceptance rules](plan.md#evidence-and-release-decision) and keep promotion on hold until every mandatory criterion is satisfied or explicitly disposed of by its owner.

The setup used disposable homes, projects, fixtures and isolated repositories. The intended CLI MVP scope excludes non-runnable desktop, editor and managed service implementation. The agent review is an acceptance recommendation. Separate security, provider, platform, participant and publication approvals were neither requested nor granted.
