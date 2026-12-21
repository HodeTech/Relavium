# Command isolation delivery

The maintainer commissioned this work on 2026-12-22. The
[decision](../../decisions/0266-separate-command-isolation-from-approval.md)
and the [command reference](../../reference/cli/command-permissions.md) own
the product contract. Keep the existing [Node setup](mvp-12/node-test-setup.md)
and its release evidence.

## Implementation and acceptance

1. Connect operator config, Settings, Permissions, Doctor and chat through
   the same routing rules. Apply them again at CLI process entry, including
   workflows and noninteractive runs. Verify review scope, no-side-effect
   previews, 80-column rendering, stale state, actual exits and replay.
2. Add a separately authorized offline execution profile. Test TypeScript,
   Vitest, package scripts and builds with ready dependencies. Check private
   inputs, cancellation, complete process retirement, conflicting files,
   publication limits, device capabilities and cleanup. Measure launch costs.
3. Separate service and program access from command execution. Verify that
   package preparation, test services, MCP and agent or workflow steps have
   independent authority. Preserve completed effects and expose uncertainty.

Use synthetic projects for acceptance. No raw command or project content goes
into metrics. Require two independent reviews per implementation step and
separate security review under [D64](../current.md#next-work--the-cli-mvp).
Record observed results and unqualified platforms separately.

## Acceptance map

The rows distinguish product behavior from evidence still needed. A refused
launch supplies evidence for a closed boundary only. It does not count as
an isolated success.

| # | Scenario | Evidence to collect |
| --- | --- | --- |
| 01 | Fresh Standard | No required setup, optional profile OK in Doctor |
| 02 | Compatible local Node | Discovery before transfer |
| 03 | Cancel project selection | Private binary can be reused without granting access |
| 04 | Missing Git or unsupported host | Reason and applicable next step only |
| 05 | Granted Node | Verified private workspace and no network |
| 06 | Package tests | Exact arguments, child lifetime and actual result |
| 07 | Failing test | Preserve exit status without escalation |
| 08 | Dependency acquisition | Confine transfer to the reviewed source and operation |
| 09 | Temporary service | Private loopback, no general LAN access |
| 10 | Concurrent edit | Preserve user changes during publication |
| 11 | Withdrawal | Recheck before launch and publication |
| 12 | Unconfirmed cleanup | Retain uncertainty and prevent replay |
| 13 | Parallel writers | Separate outputs and conflict detection |
| 14 | Read-only delegation | Local MCP launch and invocation stay separate |
| 15 | Remote tools | Independent service authority and model disclosure |
| 16 | Terminal floor | 80 by 24, keyboard, no colour, resize and return |
| 17 | Approval lifetime | Once, scoped chat and separate project grant |
| 18 | Broader permission | Show scope before consent, no implicit wildcard |
| 19 | Revoked authority | Review grants again without overriding restrictions |
| 20 | Three preferences | Compare the same argv without a broader profile |
| 21 | Partial platform support | Never replace required containment with local execution |
| 22 | Drift after preview | Resolve target and workspace again |
| 23 | Private and shared files | Distinguish direct access and private copies |
| 24 | Undo after a later edit | Reject conflict, never imply remote rollback |

## Local observations

On 2026-12-22 a temporary project on macOS arm64 exercised the real CLI
process capability through the tool registry and chat approval hook. For a
version query outside the Node test profile, all combinations of four modes,
three preferences and two simulated human responses matched the expected
launch decision. Plan refused every case. Isolated started none. Protected
ran only after explicit approval. The 24 combinations are distinct from
the 24 acceptance scenarios above. No live model, account or production
project was used.
