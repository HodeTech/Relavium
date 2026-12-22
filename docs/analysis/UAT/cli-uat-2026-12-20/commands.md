# Command and interaction reachability

[Scenario inventory](inventory.md) · [Home](terminal.md) · [Chat](conversation.md) · [Release](release.md)

## Shell

On development `fb1663642` every [registered path](inventory.md#shell-paths) was invoked with --help in a new process using a temporary home. All 75 usages matched their invoked paths, including chat-list, chat-resume and chat-export. All exited 0 on stdout with zero stderr. Root help and the per-path output included 85 distinct long option spellings out of 87 long source entries. Both staged pricing flags were individually refused with exit 2, as the [current reference](../../../reference/cli/commands.md#relavium-models) specifies. Their current equivalents accepted and cleared a synthetic price. R01 covers reachability. The individual W, C and I cases cover effects, conflict and missing value tests at the declared boundaries.

## Terminal commands

All 22 Home entries were exercised under T04. For the 34 hosted and 33 standalone placements, start a fresh 116×38 no-colour tmux process **per placement** and a new one-turn conversation on a deterministic OpenAI-compatible fixture. Use independent temporary homes for the two hosts, a local keyring double, no real credentials and a request counter. After the visible reply, type each command and Enter, inspect the resulting surface and discard any unapproved changes. Compare the terminal output and recipient count. On an early pilot a Help overlay captured later input. Those later attempts were discarded and repeated from fresh processes.

| Commands | Observed in both hosts unless specified |
|---|---|
| /help, /activity, /agent, /skills, /workflows, /cost, /doctor | Opened help, worker and workflow state, agent, skill and project lists, a ten-token usage report and health summary. |
| /create, /author, /library, /export | Opened creation and draft choices, library and the export review. See [authoring](authoring.md) for full save and refusal paths. |
| /mode, /effort, /mcp, /settings, /permissions | Opened the respective choices, server management, operator settings and effective permission review. |
| /thinking, /details, /undo, /context | Changed reasoning panel visibility, opened details, undo review and context inspection. |
| /remember, /notes, /rename | Bare /remember had no lasting change in the captured frame. A fresh /remember with text in each host showed local note advice and made no request. Notes and rename opened their own dialogs. See C11 for stored notes and C21 for persisted titles. |
| /trim, /compact, /clear | A missing trim bound produced usage guidance. One reply was too short for compaction and made no extra call. Clear required confirmation. Longer controls are in C15. |
| /models | Opened the picker. The receiver recorded one additional request per host. A repeated capture with method and path verified GET /v1/models with zero additional generation requests. |
| /scrollback, /edit, /copy, /copy-last | Rendered a transcript, opened a test viewer with a mode 0600 file and removed the file on return. Viewer edits were absent from the live view. Captured OSC 52 payloads carried transcript and answer respectively, including the tmux wrapper. No physical clipboard paste was attempted. |
| /resume | Hosted only. Opened the chat picker. Standalone has its own shell entry. |
| /cancel, /exit | Each returned from a normal hosted chat to Home and ended a normal standalone chat. T16 records ordinary exit codes. [F10 and F11](findings.md#f10--standalone-chat-exits-with-code-13-after-draft-generation) identify paths that fail after other actions. |

These are typed-path observations. They do not cover every selection through the palette, every argument combination, physical terminal clipboard integration or every loaded mode. [The source inventory](inventory.md#interactive-hosts) enumerates the remaining variant space.

## Interleaved text and tool outcomes

For MVP-A8 two further 116×38 terminal runs used one existing and one missing text file. In both Home chat and standalone chat the scripted recipient returned a short introduction plus a read, then intermediate assistant text plus another read, then a final answer. Each host made three streaming requests carrying 2, 4 and 6 messages respectively. The first file marker appeared only after the first read. The missing filename first reached the third request. The live transcript kept both assistant passages and the final answer in order. Between them, the existing file showed a completed read and the absent file showed an x and failed. Both sessions retained the actual intermediate sentence on screen.
