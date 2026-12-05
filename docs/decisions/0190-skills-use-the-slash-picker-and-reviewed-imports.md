# ADR-0190: Skills use the slash picker and reviewed imports

- **Status**: Accepted
- **Date**: 2026-12-04
- **Related**: [ADR-0056](0056-cli-in-app-slash-command-system-and-manifest.md), [ADR-0145](0145-the-cli-has-one-surface-language.md), [ADR-0151](0151-repository-instruction-files-are-consented-by-content-and-labelled-as-data.md), [ADR-0152](0152-skills-are-a-catalog-the-model-and-the-user-can-open.md)

## Context

The `/skills` popup can inspect a skill, and an interactive chat can activate it by name or
from the popup. The operator has to find that action separately from the `/` picker. Projects
that also use other coding tools may already have skill folders with supporting files beside
their `SKILL.md`. Relavium needs a predictable invocation and import path for those projects.

## Decision

**Offer skills as a section of the interactive slash picker. Use `.agents/skills` as the active
source layout and offer explicit, reviewed copies from known project skill directories.**
This amends the palette and direct invocation decisions of ADR-0152. Its catalog, consent,
budgets, rule behavior and model tools govern both entry points.

> Amended 2026-12-04 by [ADR-0192](0192-skill-imports-can-complete-existing-folders.md).
> Reviewed imports can also complete a compatible destination folder without a skill manifest.

- The chat picker lists the effective skill for each name from the same current inventory as
  `/skills`. Selecting it prepares `/skill-name ` in the editor so the operator can add a
  request. Submitting `/skill-name [request]` follows `/skills <name> [request]`, including
  content review on first use and activation before the request. A bare invocation activates
  the skill for the next prompt. The Home can prepare the same invocation and enter a chat
  through its normal session start, where the chat owns review and activation. Disabled,
  skipped and shadowed files remain inspectable in `/skills` with a reason. In chat the popup
  exposes use or review as the primary action for a skill and keeps a secondary details action.
- Built-in command names, including commands exclusive to another surface, retain their
  meaning. `/skills <name>` addresses a colliding skill. The picker shows the invocable
  spelling. A skill entry delegates to one existing dispatcher and grants no tools. The
  built-in manifest and machine-facing help stay static.
- Among `.agents/skills` sources, the nearest directory in the project chain wins, followed
  by the outer project directories and `~/.agents/skills`. A nearer invalid or unapproved
  source keeps the name reserved. Show the effective source and any shadowed copies. Folder
  version metadata never silently changes priority. `.relavium/skills` remains outside skill
  discovery and import because `.relavium` is the private operator and application area.
- `/skills` offers a local **Import skill** action for valid skill folders found in the known
  `.claude/skills` and `.opencode/skills` directories on the current project chain. List
  candidate locations without activating them or exposing their content to the model. Review
  the origin, exact destination under the corresponding `.agents/skills`, file list and any
  scripts before confirming a copy. Keep the original and all existing destination files.
  If a same-named skill already exists at the destination, display the conflict and leave
  both versions available for inspection at their original paths. When several external
  candidates share a name, identify each by source and let the operator pick one.
- Use the existing bounded file readers and a checked, no-replace publication for the copy.
  Preserve the folder layout, including supported regular helper files. Refuse linked,
  protected, changed, oversized or unsupported inputs with a readable reason. A cancelled
  or unsuccessful import must leave no discoverable partial skill. Re-read the inventory
  after success. Import approval covers copying files. Normal approval for the exact
  installed manifest still governs activation and model access.

Using foreign locations as active sources would give app-specific files a second meaning and
make identical names load differently after a tool switch. A reviewed copy makes the active
version visible in the project tree. A dynamic registry of executable slash commands would
expand the permission surface. Picker entries here open the existing skill flow.

See the [skills reference](../reference/cli/skills.md) and [slash command reference](../reference/cli/commands.md).

## Consequences

### Positive

- Skills are discoverable and callable from the same editor that runs built-in commands.
- Existing skill folders can be imported with their supporting files and a visible source.

### Negative

- An imported folder is a copy. Upstream edits require a deliberate update to the active version.
- The import surface must verify both the reviewed source and the destination. The bounded scan,
  preview, separate activation and checked publication are acceptance criteria.
