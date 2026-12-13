# Auto mode during Web research and MCP calls

> Design evidence · 2026-12-13 · [Interaction decision](../decisions/0216-run-enabled-web-and-mcp-tools-without-auto-prompts.md) · [Phase plan](../roadmap/phases/mvp-7.md)

## What causes an interruption

A person asks for a current answer, a comparison of two guides and a
lookup on a team server. Consider the lifecycle of a single question.

| Stage | Useful choice | Interruption to avoid |
|---|---|---|
| Enable | Which service, project, destinations, tool set and potential charges are acceptable? | A fresh setup for the same approved scope whenever a chat starts. |
| Select Auto | Has this operator accepted what this version can do? | Repeating a version disclosure for each tool or query. |
| Execute | Does the exact call still have authority? | Turning a failed check into an approval, identity prompt or another model call. |
| Recover | What succeeded, what did not run, and what remains uncertain? | Replaying the whole request after the operator repairs access. |

The [existing Auto decision](../decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md)
already separates ordinary execution from the closed command stops. The
[network MCP amendment](../decisions/0193-mcp-registration-and-default-agent-authority-are-separate.md#5-d90-network-activation-gate)
adds a durable, exact unattended decision at setup. Neither requires a
new per-chat Web lease. The earlier plan's five-call renewal would stop
a sixth legitimate lookup across turns without a change of destination,
account or mode. Remove that renewal and keep independent resource limits.

## Findings from seven client designs

The review covered published behavior, configuration, selected policy
implementations and tests. It included no comparative usability trial.
Model-hosted search and a local page request expose different data to
different parties. One client's mode name cannot establish another
client's permissions.

| Pattern observed | Strength | Consequence for Relavium |
|---|---|---|
| A classifier or agent answers an eligible prompt | Can assess context beyond a static allowlist. | Adds a recipient, latency and a failure path. Keep ordinary network actions out of the command reviewer. |
| Rules match a query, URL, tool or server | The operator can limit a task without answering every call. | Resolve effective scope before the model request. Check the exact target again at send. |
| A hosted index is available even with command networking off | Search can work without giving the shell general network access. | Search, direct GET, MCP and shell remain independent. A link does not authorize a read. |
| Category switches for browser and MCP | A person can predict which features might interrupt. | Show effective status next to Search, Read pages and each server. One broad category cannot identify a remote write tool. |
| A permissive mode accepts all configured tools | Few interruptions, including on long tasks. | Preserve ease of use within the selected set. A newly discovered tool must not silently join it. |
| Permission depends on remote descriptions of effects | Can reduce prompts for tools described as read-only. | [MCP tool annotations](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) cannot increase trust. Preserve [tier 3](../reference/shared-core/effect-journal.md#5-why-mcp-is-permanently-tier-3) for all discovered tools. |
| An unattended operation cannot obtain an interactive answer | A blocked request can finish without waiting for a person. | Never fabricate a human response, consent or credential. Keep [elicitation](https://modelcontextprotocol.io/specification/2025-11-25/client/elicitation) separate from tool approval. Stop unsupported interactions and report the outcome. |

## Local check at `3df14a3e8`

[Mode evaluation](../../apps/cli/src/chat/chat-mode.ts) already assigns
`auto_pass` to governed egress in accepted Auto. The existing
[Auto control](../../apps/cli/src/chat/chat-mode-auto-acts.test.ts)
covers a representative HTTP request. The [management test](../../apps/cli/src/commands/mcp-management.test.ts)
keeps built-in network attachment unavailable. Both facts can hold at once.

In a temporary Vitest probe build a fresh interactive `buildTurnPolicy`
per mode, current Auto acceptance, an empty approval cache, no reviewer,
a recording decision log and a prompt returning Allow once. Include
`http_request`, `web_search`, `mcp_call`, `mcp_docs_lookup` and
`mcp_docs_publish` in the governed set. Submit this sequence three times
with action `egress`, an example hostname for HTTP and blank previews
otherwise. Invoke the success hook on each approved test decision.

| Effective mode | Decisions | Prompt calls | Approved by policy or test answer | Auto passes |
|---|---:|---:|---:|---:|
| Auto | 15 | 0 | 15 | 15 |
| Ask | 15 | 15 | 15 | 0 |
| Accept Edits | 15 | 15 | 15 | 0 |
| Plan | 15 | 0 | 0 | 0 |

The four probe cases and 186 existing tests passed. At `53bf76f8e` we
repeated the matrix with the optional command reviewer enabled, then in
shadow mode. In each run of the sequence, fail the test if the reviewer
is consulted or receives a shadow request. The eight additional cases
and the same 186 existing tests passed. All three configurations produced
the table above. In total, **45 of 45 synthetic Auto decisions passed
with zero prompts and zero reviewer calls**. Ask and Accept Edits each
invoked the test prompt 45 times. Plan rejected all 45.

The existing tests cover acceptance, risk version, withdrawal, unattended and reviewer
controls, MCP management, attached client and authority storage. Re-run
the durable portion with the following command.

```bash
pnpm exec vitest run \
  apps/cli/src/chat/{auto-acceptance,auto-risks-store,auto-risks-text}.test.ts \
  apps/cli/src/chat/{chat-mode,chat-mode-auto-acts,chat-mode-auto-abort}.test.ts \
  apps/cli/src/chat/{chat-mode-withdrawal,chat-mode-unattended}.test.ts \
  apps/cli/src/chat/{chat-mode-host-acceptance,chat-mode-reviewer}.test.ts \
  apps/cli/src/commands/mcp-management.test.ts \
  apps/cli/src/mcp/{attached-client,authority-store}.test.ts
```

This checks policy decisions with synthetic identifiers. It demonstrates
neither registration nor a successful provider call. No actual remote
operation, new Auto scope, renderer or network activation was tested by
the probe. The [integrated acceptance run](../roadmap/phases/mvp-7/qualification.md#auto-interruption-test)
must observe the model offer, actual sends and absence of interruptions
together. A missing tool can also produce zero prompts.
