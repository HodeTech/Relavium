# ADR-0206: Node 22 compatibility is verified in two tiers

- **Status**: Accepted
- **Date**: 2026-12-06
- **Related**: [ADR-0067](0067-node-supported-floor-22-reaffirm-better-sqlite3.md) (the floor itself), [ADR-0068](0068-full-screen-tui-renderer-ink7-harness.md) (the renderer that needs the floor), [testing.md](../standards/testing.md), [.github/workflows/ci.yml](../../.github/workflows/ci.yml)

> Amended 2026-12-24: [ADR-0272](0272-scope-push-checks-to-content-changes.md) narrows the per-commit scope for verified content changes from 2026-12-24.

## Context

The Node 22.13.0 compatibility leg ran the complete workspace typecheck, test and build suite on
every push, with `--concurrency=1` and `--maxWorkers=1`. That was a deliberate reliability measure
when the collection was small: it kept admitted-size and native-concurrency cases from competing
for the same runner.

The collection has since grown to roughly 32,000 tests. The leg reached its 55-minute limit on
PR #103, PR #104 and four PR #105 heads; the CLI test phase alone consumed over 43 minutes before
the timeout. Five completed runs alone spent about 276 runner-minutes without producing a
successful full-floor result. A timeout increase from 45 to 55 minutes had already been tried and
did not change the outcome.

Two existing checks already cover important parts of the same ground on every commit:

- the required Node 24 workspace checks run the full suite;
- `installed CLI (minimum-linux)` installs and exercises the real packed CLI on Node **22.0.0**,
  the published floor, in about 1–2 minutes.

The remaining gap is a genuine Node 22.13.0 run of the runtime-sensitive code, not a second
identical full-suite run on every push.

## Decision

Node 22 compatibility is verified in **two tiers**.

**Per commit (advisory `floor-check`, target 8–15 minutes).** Node 22.13.0 runs:

1. the workspace typecheck and build, with the existing no-read/no-write Turbo cache isolation;
2. `pnpm test:node-floor`, a curated one-file-worker slice covering the runtime-sensitive areas:
   Unicode/terminal wrapping, terminal selection, native SQLite, filesystem, child processes and
   abort, session persistence and resume, provider streaming, and the engine lifecycle;
3. the existing `installed CLI (minimum-linux)` Node 22.0.0 check, unchanged.

**Full proof (advisory `node-floor-full`, nightly and on demand).** The complete Node 22.13.0
suite is split into four Vitest shards in `.github/workflows/node-floor-full.yml`, each with
`--maxWorkers=1` so the admitted-size cases keep their unchanged elapsed-time budgets. It runs on
the nightly schedule and on a manual dispatch of that workflow. The four shards together are the
complete suite; no test, threshold or case is removed.

The Node 22 cache remains isolated from Node 24 (`--force` reads no cache; the job-level
`TURBO_TOKEN`/`TURBO_TEAM` blanks stop writes). The Node 22.13.0 floor itself and the Node 22.0.0
published-CLI check are unchanged.

The scheduled full run executes on the repository's default branch, **`main`**. A regression that
exists only on `development` and falls outside the per-commit targeted slice is therefore not covered
by the nightly until it reaches `main`. To run the complete suite on `development`, dispatch the
workflow against that ref once it is available on the default branch:

```bash
gh workflow run node-floor-full.yml --ref development
```

(or choose `development` as the ref for a manual `Node 22 full compatibility` dispatch in the
Actions UI). GitHub exposes a workflow's scheduled and manual entry points only after the workflow
is present on the default branch.

## Consequences

### Positive

- A per-commit Node 22 failure is visible in minutes, not after a 55-minute timeout.
- The full suite still runs on a cadence, so Node 22 coverage is not traded away for speed.
- The required Node 24 suite and the installed minimum-CLI check remain untouched.

### Negative

- A Node 22 regression outside the targeted slice is found on the nightly run, not on the commit
  that introduced it. The sharded full run is the release-candidate evidence.
- The targeted list is curated. A new runtime-sensitive area must be added to
  `tools/ci/node-floor-tests.mjs` when it lands; the nightly full run is the backstop.
- The nightly run consumes four runners for about 15–25 minutes. That is a deliberate trade for
  keeping complete evidence without paying it on every push.

### Neutral

- The job remains advisory. Promoting it to a required check is a separate branch-protection
  decision; this ADR changes the verification cadence, not the required-check set.
