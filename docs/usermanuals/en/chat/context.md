# Instructions and notes

Give the model enough information to make a decision. Put shared conventions in project instructions, personal preferences in notes and single-task evidence in the message.

## Add project instructions

In a practice repository, create `AGENTS.md` in the root with a rule like “For release notes, list only changes demonstrated by a test.” Start a new chat from that folder. When prompted, press `v` to inspect the file and check its source. For a new file, Ctrl+Y selects **Approve this text** when offered. Ctrl+N selects **Skip for now**. A changed file can ask again. A closer directory can contribute additional guidance.

Open `/context` to check what is active, review or withdraw approval. Use `/doctor` to investigate a skipped file. Use `/settings context` to inspect automatic loading and compaction settings.

A repository can suggest behavior through `AGENTS.md`, `AGENTS.local.md` or scoped rules. Read them as you would someone else's code. Their text can reach the model. They cannot directly grant command access.

## Save a preference

Enter one of these in chat. The first is for this project. The second is available across projects.

```text
/remember Release notes here use British spelling.
/remember --global I prefer short summaries.
```

Open `/notes` to inspect project notes, global notes and proposed entries. Check the scope and source before accepting a suggestion. Compare any **From your words** quote with what you meant. Global proposals from the model wait for review. Delete outdated notes and start a fresh chat if previous context still contains the old guidance.

## Decide what belongs where

Keep private values out of instructions and notes. A rule for a specific file group belongs in `.relavium/rules/`. A reusable procedure with several steps fits a [skill](skills.md). If the agent repeats old details, check notes, active instructions and [session context](sessions.md) separately.

After a failed turn, inspect `/details` and `/activity`. A saved answer may have been shortened or withheld from the next model. If a write lacked a folder, review the exact parent and file before approving creation. Check the target on disk before trying again. A partial change can survive an error.

See [instruction discovery](../../../reference/cli/instruction-files.md) and [notes](../../../reference/cli/notes.md).

## From the shell

Run `relavium chat --no-instructions` to compare a new chat without instruction discovery.
