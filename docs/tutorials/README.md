# Tutorials

Tutorials are **learning-oriented walkthroughs**: start from zero and build something
real end-to-end. They differ from [runbooks/](../runbooks/README.md), which assume you
already know why and just need the steps. A tutorial teaches the concept while you do
it.

Every tutorial is grounded in the canonical [reference](../reference/README.md) specs
and links to them rather than restating them (see
[documentation-style.md](../standards/documentation-style.md) §6).

## Start with the CLI

| Goal | Tutorial |
|------|----------|
| Talk to an agent and inspect a tool call | [Start a chat session](cli/start-a-chat-session.md) |
| Run a committed workflow in a pipeline | [Run a workflow in CI](cli/run-a-workflow-in-ci.md) |

If you're new to Relavium, start with chat. You can then [export a conversation](../decisions/0026-session-export-to-workflow.md)
to a workflow scaffold, review the YAML and commit it before trying automation.

## Planned interfaces

The [desktop canvas](desktop/build-your-first-workflow.md) and
[VS Code extension](vscode/trigger-from-vscode.md) pages illustrate proposed interactions.
Neither app is available to install in this build.
