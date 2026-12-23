# Start a Chat Session (CLI)

> These steps use the [development build](../../runbooks/local-dev-setup.md#3-run-a-surface).
> The published CLI 0.1.1 lacks `/models` and `--allow-fs-root`. See step 6 for its resume commands.

This is the **fastest** way into Relavium: open a conversation with an agent, watch it use
tools on your machine, and get useful work done — **no YAML up front**. It is the
agent-first entry point of the product arc: *start as an agent, ship the workflow, own
every run.* Later you can export the conversation to a committed workflow, but here you
just talk.

`relavium chat` sits beside `relavium run` on the **same** `@relavium/core` engine: `run`
drives a workflow DAG, `chat` drives an [agent session](../../reference/contracts/agent-session-spec.md).
This walkthrough teaches the chat REPL by using it end-to-end. For the exact command
surface, flags, and exit codes, see the canonical
[chat-session reference](../../reference/cli/chat-session.md) — this tutorial links to it
rather than restating it.

## What you will accomplish

- Launch an interactive agent session with `relavium chat`.
- Pick the agent the session runs as.
- Hold a multi-turn conversation, with each turn persisted automatically.
- Watch the agent call a built-in tool and see the result stream back.
- Understand the filesystem scope the agent is confined to.
- End the session cleanly — and know it is resumable.

## Prerequisites

- Build the CLI from this checkout. The examples use `relavium` for
  `node apps/cli/dist/index.js` from the repository root.
- At least one LLM provider key in the OS keychain — see
  [add-a-provider-key.md](../../runbooks/add-a-provider-key.md). The key is read from the
  keychain exactly as for `relavium run`; it never appears in a session row, a message, or
  an event payload.
- *(optional)* An `.agent.yaml` if you want to bind a specific agent. With none, the
  chat-mode default agent/model from project config applies — the `[chat]` defaults live in
  [config-spec.md](../../reference/contracts/config-spec.md).

You do **not** need a `.relavium.yaml` workflow to start a chat — that is the point.

## Steps

1. **Launch the session.** With a TTY attached, `relavium chat` opens an `ink`-rendered
   interactive REPL. The session is **auto-persisted and resumable** from the moment it
   starts — there is no separate save step:

   ```bash
   relavium chat
   ```

2. **Pick an agent.** A session binds **one agent for its whole lifetime** (there is no
   mid-session *agent* switching). The **model** can be changed mid-chat with `/models` — a
   host-side **reseat** (see
   [chat-session.md](../../reference/cli/chat-session.md#model-reseat-models)). Name the agent
   at launch — a path or a `.relavium/` id:

   ```bash
   relavium chat --agent ./agents/coder.agent.yaml
   relavium chat --agent code-reviewer            # resolved inside .relavium/
   ```

   The model and its fallback chain come from that agent — the same fallback chain a
   workflow `agent` node uses.

3. **Have a multi-turn conversation.** Type a message; the assistant turn streams back
   (tokens live), then the prompt returns for your next turn. Each prompt is one user
   turn, appended **append-only** and persisted before the next turn begins:

   ```text
   › what does this repo's build script do?
   › now add a --watch flag and explain the change
   ```

4. **Watch the agent use a tool.** When the agent needs to act on your machine — read a
   file, run a command you approve — it issues a tool call and the result streams back
   inline. Chat uses the **same** built-in `ToolRegistry` as a workflow agent (the same
   tools, the same result shapes), catalogued in
   [built-in-tools.md](../../reference/shared-core/built-in-tools.md):

   ```text
   › summarize ./README.md
   read_file ✓ completed → ./README.md
   The README describes …
   ```

5. **Check the filesystem scope.** The default `sandboxed` scope keeps the
   chat in the workspace. To include another directory, set `fs_scope = "project"`
   under `[chat]` and grant the directory at launch with `--allow-fs-root`.
   In chat, `full` is limited to the same [project scope](../../reference/shared-core/built-in-tools.md#filesystem-permission-tiers).
   The project or workspace can select a subset of those grants with
   [`extra_roots`](../../reference/contracts/config-spec.md#chat-filesystem-root-selectors).
   A selector cannot grant access by itself. An empty list selects none.

   Command approval depends on the mode and the operation. In interactive
   chat a command outside the allowlist can prompt you. Auto can handle
   eligible requests under its own policy. Inspect `/permissions` before
   continuing. See [command approval](../../decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md)
   and [command isolation](../../decisions/0266-separate-command-isolation-from-approval.md).

6. **End the session.** Type `/exit` to close the REPL cleanly. The process exits with the
   distinct **chat-session-ended** code `4`, so a wrapper script can tell "the user quit
   the chat" apart from a successful workflow run (`0`) or a hard failure (`1`):

   ```text
   › /exit
   ```

   On version 0.1.1, run `relavium chat-list`, copy your saved session
   ID and use `relavium chat-resume <sessionId>`. In a development
   build, use `relavium chat list` and `relavium chat resume <sessionId>`.
   See the [chat-session reference](../../reference/cli/chat-session.md).

## What just happened

`relavium chat` opened an [agent session](../../reference/contracts/agent-session-spec.md)
on the [same engine](../../architecture/shared-core-engine.md) that runs workflows.
The agent used the tools allowed for this session. Each turn kept the
workspace and approval rules in force.

Relavium saves retained conversation history locally in `history.db`.
The database is [unencrypted at rest](../../decisions/0050-cli-history-db-at-rest-posture.md).
Keep sensitive text out of prompts and review any export before sharing it.
Provider keys stored through Relavium stay in the OS keychain.

## Next steps

- Turn this conversation into a committed, reviewable workflow scaffold — export it to a
  `.relavium.yaml` (linear agent-node chain + transcript metadata), reviewed before commit
  (see [ADR-0026](../../decisions/0026-session-export-to-workflow.md) and the
  [chat-session reference](../../reference/cli/chat-session.md#export-to-workflow)).
- See the full chat command surface and flags:
  [chat-session reference](../../reference/cli/chat-session.md).
- Preview the planned desktop experience in [Build your first workflow (desktop)](../desktop/build-your-first-workflow.md).
- Run a committed workflow headless in CI: [Run a workflow in CI (CLI)](run-a-workflow-in-ci.md).
