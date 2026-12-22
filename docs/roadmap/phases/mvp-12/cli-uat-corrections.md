# CLI acceptance corrections for F01–F12

The 20 December 2026 acceptance run on `fb1663642` covered 83 cases. Its
59 passes, eight failures, 11 partial results and five blocked cases describe
that revision. The follow-up on 20–21 December covered the reported paths
on `development` through `389646b07`. See the original
[findings](../../../analysis/UAT/cli-uat-2026-12-20/findings.md),
[report](../../../analysis/UAT/cli-uat-2026-12-20/report.md) and
[run log](../../../analysis/UAT/cli-uat-2026-12-20/run-log.md).

**Release remains on hold.** These changes fix the reported paths within
the existing [command contracts](../../../reference/cli/commands.md).
They add no public interface, dependency, migration or new authority.

## Reproduction and corrections

The compiled checks used macOS arm64, Node 22.23.1, pnpm 9.12.3, isolated
homes and test keyrings. Provider trials used loopback or simulated HTTP
responses with counted requests. The terminal trials used tmux. A separate
Linux arm64 GNU build on Node 22.23.2 repeated the local defaults, greeting
and MCP dry runs inside a container with external networking disabled.

| Finding and case | Correction and evidence |
|---|---|
| F01 · I05 | In a fresh macOS process, default selection now prepares the existing permission reader before resolving a custom route. Both scopes changed from exit 2 to 0 in new processes. Saving sent nothing. Explicit chat and the two inherited chats each reached the expected model once. The CLI refused a wrong route, a missing binding, unsafe permissions and a disabled provider without sending. The command test also covers an unavailable reader. |
| F02 · W15, W16 | The command checks ownership at the beginning of one read transaction with the frozen row and event log. With a live owner, a resolved gate in the right family returns 0 and an unknown gate returns 2. A pending sibling returns 6 before secret or provider preparation. The engine checks for an uncertain earlier dispatch again under its lease. In separate human and budget trials a second process returned 0 during the held request and after settlement. Each owner sent once. Follow output matched history. Retrying the first gate after a second pause preserved the next gate and its complete event log in both families. A decision of the opposite kind returned 2 while the owner was active. Expiring the lease in the command tests restored the charge warning. |
| F03 · W04 | Both example fields are required throughout the [download](../../../../site/hello.relavium.yaml), Home, README and manuals. Omission and a blank number returned 2. An explicit blank name produced `Hello, world!`, zero gave zero and Ada with 3 gave 6. The final sample also enforces the Home interval. Both −999999 and 999999 doubled correctly. ±1000000 and 1e308 returned 2, avoiding numeric overflow. |
| F04 · W13 | Cross-kind import reports “an agent” or “a workflow”. Both directions preserved the existing file and rejected the import with and without `--force`. |
| F05 · T08 | Home retains an opaque announcement identity for up to 1,000 recent decisions. A new card still requires fresh visibility and time to review. Three openings of one gate at 80×24 produced cumulative counts 1, 1, 1. All seven events and the pending decision stayed intact. Tests cover changes to the prompt, run, actions and amount. Physical speech output remains unverified. |
| F06 · R02 | The three export controls target the current command notice, live notice and live delivery channel. The removal tests retain their original test counts, witness assertions and exact matching. See verification below. |
| F07 · C23 | A blank successful text turn with no tool activity now shows one live notice. No synthetic assistant message or resend is created. Both hosts showed 10 tokens then 20 after a real answer, with two requests. Tool-only, interrupted and failed turns retained their own outcomes. The notice keeps the usage summary and identifies a fallback model even with incomplete usage. Limit and filter stops have distinct text. At 80×24 a whitespace-only reply without reported usage showed one notice and an unconfirmed count in both hosts. |
| F08 · I09 | Unsupported remote WebSocket registration explains the local restriction and the HTTPS option with `--transport http`. The dry run returned 2 with the original JSON reason. Local opt-in WebSocket, HTTPS and SSE passed. No connection was opened. |
| F09 · C16 | Offline validation keeps the editable field and gives a local correction without exposing parser text or private identifiers. Both hosts diagnosed an unmatched brace at 80×24 and 116×38. Completing the original input at 80×24 opened a valid local review without another request. Tests cover syntax, wrong kind, schema, missing fields, input and node types, unsupported keys, policy, metadata failure and editing to a valid 4,096-character definition. |
| F10 · C16 | The OpenAI adapter resolves the SDK result through a native promise so the command can observe completion. The original exit 13 reproduced before this change. Success, correction, two invalid attempts and cancellation all returned 4 on normal standalone close. Declining a saved workflow left zero runs. Two independent approvals each produced one completed run. The three workflow histories reopened with no request. See the adapter comparison below. |
| F11 · C15 | Independent perspectives used the same one-shot path as F10. Both hosts switched after ordinary text, a read, a draft and three perspectives. Only the next submission used the new model. Cancellation kept the original recipient. Reopening sent nothing and the next request used the expected model. Direct exit after perspectives returned 4. Home ended with 0. |
| F12 · C16 | Chat now offers rename or keep on a save collision. Tests insert a different file after review for both artifact kinds and verify its exact bytes, the current draft and the absence of an overwrite option. In both terminal trials a second writer created the destination during confirmation. Closing review, reopening, renaming and confirming again left two valid files, the original bytes intact and zero runs. There were no extra provider calls. Shell import keeps its own rules. |

## Chat exit and restoration

On `7c0e107fb` both simulated OpenAI Chat Completions and Anthropic
Messages returned a draft at delays of 0, 385 and 1,500 ms. All six
draft-only trials made one request, exited 4 and showed no resume hint.
Adding a durable turn gave the hint. Both `/exit` and two Ctrl+C presses
closed the terminal normally.

The OpenAI trials reopened a declined workflow launch and two confirmed
launches. The Anthropic trials reopened a turn with a draft, a declined
launch and a confirmed launch. Reopening sent nothing. One new exchange
in each history brought it to four messages without changing the run
count. SQLite integrity checks returned `ok` and foreign-key checks
returned no rows. These were isolated profiles with simulated transports.

## Review and verification

Three independent reviewers examined the first fixes through `c9cb47145`.
The next commits took a consistent read of active decisions and kept
usage, stop reasons and model information on empty completions. Three
fresh reviewers checked the result through `141a29574`. The next two
commits cover lease expiry during a long read, a pending sibling before
dispatch, attribution when usage is missing, local field guidance and
overflow in the sample.

The workspace run on `7c0e107fb` caught a missing lease holder in the
early gate refusal. The final product change restores the owner and time to
check again from the same snapshot. It omits malformed identifiers and
keeps the fixed media message. The existing Home regression and the
added command checks passed. Terminal testing also caught duplicate
save advice. The first line now confirms that the draft survived and
the destination line explains how to recover.

A separate D64 security review of `fb1663642..7c0e107fb` found no
regression in approval, replay, key handling, cancellation, diagnostics,
MCP admission or verification strength. No runtime dependency, SDK type
at the provider boundary or extra authority was introduced. This review
applies to the corrections only. The reviewer also checked the
final ownership and collision diagnostics in `5afb1b9bb`.

### Export checks

On the original checkout the R02 preflight rejected all three anchors. The fixed
command-notice control passed all 20 tests. Removing it failed four tests.
The live-notice and delivery controls each passed all 229 tests, then
failed three and one respectively on removal or misrouting. All original
counts passed again after restoration.

The three `pnpm check:secrets-mutations --shard N/3` runs and
`pnpm test:acceptance-tools` used the same clean `141a29574` checkout
with the frozen lockfile. All 141 controls and 1,240 tests passed. The three
export controls and `gate-consumed-stdin-prompt-authority` also passed
separately on `7c0e107fb`. The later diagnostics change left the export sources,
controls and case counts untouched.

### Build and regression checks

The four additional reply cases bring the permanent usage suite to 659
cases with the same 71 native children and timeouts. In the
first run on `7c0e107fb`, all 23 controls completed. During the permanent
suite the database workers for `after-commit` and `lock-release` missed
the five-second readiness deadline while other suites ran. A separate
clean run of `pnpm check:usage-mutations` on `389646b07` passed all 23
controls across eight groups and the permanent suite with unchanged
limits.

The workspace run passed 14 of 14 tasks with 52,416 tests passing and
98 skipped across seven packages. Build passed 7 of 7 tasks. Lint and
type checking passed 20 of 20. The last test-only edit replaced an
untyped matcher during the workspace run. The budget and media suites also
passed separately with 69 cases. The acceptance tools detected
that edit and refused the concurrent run. On the stable `389646b07`
checkout all 1,240 passed again. Test counts overlap.

Test isolation, tool lint and types, bundle closure, CLI
smoke, budget replay, wire checks, 177 compiled startup controls and the
six-language website smoke passed. The two manuals and generated guide
are synchronized.

## Remaining qualification

R02 still lacks the full eight-target native inventory. The contribution
build covers one target, so package smoke and private map verification
remain incomplete. Package installation, rollback and removal with
one verified archive are still open. The [qualification plan](verification.md)
also requires the remaining platform and real terminal checks, OS keyrings,
screen readers, 18 tasks with real participants, live provider and Web
evidence, actual billing, production performance, hosted CI on the release
revision and maintainer sign-off. The original partial and blocked cases
retain their dispositions. No release was built for distribution and no
production account was used.

## Reviewer handoff

```text
Review fb1663642..389646b07 on development for CLI UAT F01–F12. Check
apps/cli and packages/llm under ADR-0011, ADR-0058, ADR-0075, ADR-0079,
ADR-0083, ADR-0104 and ADR-0139. Inspect replay and spending controls,
local authoring errors, prompt preservation and event counts. Verify all
three export controls still fail on removal and pass after restoration.
Keep the package and live qualification requirements separate.
```
