# relavium

![Node](https://img.shields.io/badge/node-%E2%89%A5%2022-339933?logo=nodedotjs&logoColor=white)
![Local-first](https://img.shields.io/badge/local--first-BYOK-0aa)
![License](https://img.shields.io/badge/license-proprietary-555)

[Relavium](https://relavium.ai/) runs AI agents and workflows in your terminal.
Start a conversation, review an edit, then turn the work into a YAML workflow
you can check into Git and run in CI. Try the local example without a
provider account.

## Install

Use **Node.js 22 or newer**.
The CLI uses native SQLite and OS keychain libraries. If no compatible
SQLite binary is available, installation may need local build tools.

**Upgrading from 0.1.x?** Finish or cancel running workflows, close every copy
of the old CLI and privately back up your operator directory (normally
`~/.relavium`). Opening Home or starting a new run can mark an older
process's active run as crashed. The first database access upgrades history
in place. Keep your backup and access to the OS keychain.

```bash
node --version
npm install -g relavium --allow-scripts=better-sqlite3
relavium --version
```

npm 12 needs permission to prepare the SQLite driver. Earlier npm versions
may still run other dependency scripts. On macOS or Linux, the
[installation guide](../../docs/usermanuals/en/getting-started/installation.md) also covers
a per-user Bash installation.

These instructions cover **0.2.0**. If you have **0.1.1**, try the
[file example](#run-a-workflow-from-the-shell) or use a
[source build](https://relavium.ai/docs#source) to try Home.
Run `relavium --help` to see the commands in your installation.

## Quick start

In a new practice folder, open an interactive terminal at least 80 columns
wide and 24 rows high.

```bash
relavium
```

1. If **Get started** opens, choose **Try a sample workflow**. If you land
   on Home, open `/workflows`. Press `s` if there are no valid workflows.
   Otherwise, open a new terminal for the
   [shell example](#run-a-workflow-from-the-shell).
2. Review `Ada` and `3`. Wait for **Run sample** to unlock and press
   `Ctrl+Y`. Look for `Hello, Ada!` and `Count = 6`.
3. Choose **Change inputs** and try 5. The count should be 10.
   Choose **Back to Home**. The sample saves no files or run history.

Type `/` in Relavium to browse commands. Use `/exit` on Home to return
to your shell. For screen readers and native terminal scrollback, start
with `relavium --no-alt-screen`.

## Start a conversation

On Home, use `/providers` to [connect an account](https://relavium.ai/docs#providers)
or a local model server. Review the destination and billing details before
entering a key in the masked field. Choose a model in `/models`, then send
a short message on Home.

> Write a two-sentence release note. We added CSV export and filters now
> survive a refresh. Use only these two facts. Do not run commands.

Check that both changes appear. Use `/details` to inspect tool calls and
`/cost` for recorded usage and estimates. Type `/exit` to return to Home.
Use `/resume` to find the conversation again.

For a file change, choose **Ask** in `/mode` first. Check the proposed path
and diff. Press `Ctrl+N` to deny or wait for the card to unlock and press
`Ctrl+Y` to approve the displayed action. Other modes and earlier grants
can allow actions without prompting. Review `/permissions` before continuing.
A command can run with your user account's access. Check its isolation
status separately.

Use `/export` in chat to save a workflow draft. The file can include
conversation text. Review the destination, contents and agent references
before running it or sharing it.

## Run a workflow from the shell

Save [hello.relavium.yaml](https://relavium.ai/hello.relavium.yaml) in your
practice folder. Review the file, then run the following from that folder
in your shell. This example works in 0.1.1 and 0.2.0.

```bash
relavium run ./hello.relavium.yaml --input who=Ada --input times=3 --json
```

Look for the `run:completed` event. Its `outputs.out` should contain
`"greeting":"Hello, Ada!"` and `"count":6`. To inspect the saved run, replace
`RUN_ID` in `relavium logs RUN_ID` with the full `runId` from that event.

## Commands

| Goal | Shell command for 0.2.0 |
| --- | --- |
| Start a standalone chat | `relavium chat` |
| Choose a saved chat interactively | `relavium chat resume` |
| Continue the latest chat in this folder | `relavium chat --continue` |
| List saved chats | `relavium chat list` |
| Export a chat by its full ID | `relavium chat export SESSION_ID` |
| List local connections | `relavium provider list` |
| See the local model inventory | `relavium models` |
| Create an agent or workflow | `relavium create` |
| List workflows in this project | `relavium list` |
| Find previous runs | `relavium list --runs` |
| Inspect one run | `relavium status RUN_ID` |
| Find pending human decisions | `relavium gate list` |

Replace `SESSION_ID` or `RUN_ID` with the complete ID from the relevant list.
The older spellings `chat-list`, `chat-resume` and `chat-export` still work.

## Exit codes

For `run --json`, parse each line of standard output as one JSON event.
Keep diagnostics on standard error separate. A successful workflow exits
with `0`. Exit `1` can mean execution or storage failed. Exit `2` can mean
the workflow requested an unsupported tool before execution. For a pause
(`3`), inspect the run and keep the same local history to resume it.
Standalone chat normally returns `4` when you leave.

For codes `5` through `9`, check history, outstanding effects and charges
before retrying. Repeating a command can duplicate a change or a paid call.
See [Scripts and CI](https://relavium.ai/docs#automation).

## Keys and local history

Relavium stores provider keys in the OS keychain. For built-in providers,
it checks the keychain first, then `RELAVIUM_<PROVIDER>_API_KEY`, then an
eligible standard provider variable. Review the source if prompted.
Custom endpoints cannot use a standard provider variable.

The CLI keeps local history in an unencrypted database that can contain
prompts, outputs and tool results. Keep secrets
out of prompts, command arguments and exported files. Your selected model
provider receives requests and can charge for them. Connected tools can
contact other services.

[User guide](https://relavium.ai/docs) ·
[Command finder](https://relavium.ai/docs#commands) ·
[Privacy](https://relavium.ai/docs#privacy) ·
[Source](https://github.com/HodeTech/Relavium)

## License

Proprietary software. © HodeTech, all rights reserved. See the `LICENSE`
file included in the package for the terms of use.
