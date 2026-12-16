# Use and create skills

A skill is a reusable procedure that the user or model can open when relevant. It can help an agent review a release note the same way each time. It does not select a model or expand tool access.

## Try an existing skill

In chat open `/skills`. Use Left and Right to browse **Skills**, **Rules**, **Built-in** and **Import**. Read the description and source. Enter uses a ready skill or starts its review. On Home, Enter inspects the source. In chat, use `d` to deactivate an active skill.

## Write a project skill

Save the following as `.agents/skills/release-check/SKILL.md` under the project. Match the folder name and the `name` field. The directory is `.agents`, separate from the agent YAML catalog.

```text
---
name: release-check
description: Check a release note against the supplied changes.
---
1. List each claim in the draft.
2. Match each claim to a supplied change.
3. Return an edited note and list any unsupported claims.
```

Start a new chat in the project and find `release-check` in `/skills`. Review and activate it. Send “Changes: CSV export. Draft: Export CSV twice as fast.” Check whether the revised note removes the unsupported speed claim.

## Share with care

A personal skill can live at `~/.agents/skills/release-check/SKILL.md`. A closer project definition can shadow it. Check which source is selected. When importing a skill, review the proposed destination and copied files. Approval of `SKILL.md` does not certify scripts or other files. Review each command independently.

For discovery, naming and path rules see [Skills and scoped rules](../../../reference/cli/skills.md).
