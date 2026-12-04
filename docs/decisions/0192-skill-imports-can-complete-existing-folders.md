# ADR-0192: Skill imports can complete existing folders

- **Status**: Accepted
- **Date**: 2026-12-04
- **Related**: [ADR-0190](0190-skills-use-the-slash-picker-and-reviewed-imports.md), [ADR-0152](0152-skills-are-a-catalog-the-model-and-the-user-can-open.md), [ADR-0125](0125-file-writes-preserve-security-metadata-through-a-native-host-adapter.md), [ADR-0126](0126-native-write-admission-and-recovery-keep-explicit-lifetime-proof.md)

## Context

The import review currently skips any occupied destination under `.agents/skills`.
An existing folder can be empty or hold helpers for an incomplete skill. The
Relavium checkout has twelve empty destination folders whose source skills each
contain a single `SKILL.md`. Completing them should be possible in the same
reviewed import that installs a skill at a new path.

## Decision

**A checked destination folder without `SKILL.md` can be completed through
the existing import approval. Keep the destination folder and its existing
contents in place. Publish the manifest after verifying the complete result.**

- An absent destination uses the checked directory publication of ADR-0190.
  At an existing destination, a file, link or other entry named `SKILL.md`
  blocks the import. The same applies to a destination or required path
  component that fails the native route and security checks.
- Review the source and the existing destination within the import bounds.
  Show the destination as an existing folder. List the files to copy, the
  files and folders to keep, and any conflicts. A matching directory can be
  reused. A matching regular file can be reused when its checked bytes and
  executable status match the source. A same-path difference, type mismatch,
  link or ambiguous filesystem name blocks that skill. Other candidates in
  the batch can proceed.
- For a source with only `SKILL.md`, use the existing checked, no-replace
  file publication in the reviewed destination. For a source with companions,
  publish the missing companions using checked, no-replace operations and
  verify their identities and versions along with the reused paths. The
  native manifest publication must verify the expected destination, the
  reviewed tree and the absence of `SKILL.md` at the publication boundary.
  A changed source, destination, or required companion requires a new review.
- A failure or cancellation before the manifest is published leaves the
  folder outside skill discovery. Completed companion copies can remain in
  place and can be reused after a fresh review proves they still match. The
  result identifies an incomplete copy and any unconfirmed outcome. Each
  native file operation retains the existing ownership and recovery rules of
  ADR-0126. A concurrent addition never grants authority to overwrite or
  delete that entry.
- Bulk import uses one confirmation for the exact reviewed changes. The
  catalog refreshes after publication. Skill activation and model access
  follow the separate approval rules of ADR-0152.

Moving the old folder aside and replacing it would change its identity and
the location of existing helpers. In-place completion preserves both.
The [skills reference](../reference/cli/skills.md) owns the operator steps.

## Consequences

### Positive

- Empty placeholders and compatible incomplete skills can be completed directly.
- An interrupted copy can be reviewed again with matching files already in place.

### Negative

- A multi-file import into an existing folder needs a native manifest check over
  the full reviewed file set. Verify the check on each supported native profile
  before offering that route.
- An interrupted copy may leave completed companions. The manifest is the
  discovery boundary, and the next review identifies the files that can be reused.
