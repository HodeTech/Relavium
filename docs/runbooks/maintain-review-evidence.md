# Maintain review evidence

Use this procedure when opening or closing a review round and before reclaiming local disk space.
Follow the [review record standard](../standards/documentation-style.md#12-local-review-records).
Keep raw logs, inventories and local paths out of Git and public reports.

## Capture a round

1. Use the standard timestamped review filename. Keep notes, probes and test fixtures separate.
   Run temporary checks in an isolated scratch directory and check its cleanup on exit.
2. Identify the base, reviewed revision, reviewer, scope and round. Keep one immutable baseline
   and a diff for each candidate. Include the necessary untracked inputs explicitly.
   For a working tree record file digests and permissions. Check that the snapshot can reproduce
   the reviewed inputs before relying on it.
3. Reference shared inputs by digest. Keep the lockfile, tool versions and install options.
   Exclude dependency trees, unrelated build output and secrets. Preserve any exact binary or
   generated artifact the review actually tested when needed to substantiate a decision.
4. Record each command, exit status, completion state and output digests. An empty log proves
   nothing alone. Corroborate expected silence with a matching completed run and independent
   result or mark it unverified. Reruns get a new record.
5. In the local index, date the coverage cutoff. Link earlier and later rounds and point to the
   recorded acceptance decision with its exact revision. A filename containing `final` carries
   no authority. Keep the tracked disposition self-contained for readers without the archive.

## Audit storage before cleanup

- Inventory regular files without following symlinks. Count bytes, empty files, dependency
  directories and scratch fixtures. Group potential copies by size, then compare SHA-256 digests.
  Matching contents can represent distinct observations. Logical duplicate bytes are an upper
  bound on possible savings, especially with shared storage or hard links.
- Trace references from decisions, manifests, other snapshots and later rounds. Preserve original
  acceptance, pending and disputed evidence, including referenced copies. Keep unknown items
  unverified until their provenance is established. Never rename a sealed pack to update status.
- For confirmed disposable scratch or regenerable dependencies outside sealed evidence, record
  the owner, reason, exact scope, recovery source and retention decision before removal.
  Verify the remaining manifests, links and reproducibility after cleanup. Stop if the bytes
  changed during inspection or the recovery source cannot be verified.
