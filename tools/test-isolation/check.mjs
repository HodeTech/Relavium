/**
 * Test-isolation guard — repo-local SECOND checkouts and local analysis/reviews must not enter product runs.
 *
 * The defect this closes was live, not theoretical. Measured 2026-08-10: a root `vitest list` discovered
 * **472** test files, **234** of them under `.claude/worktrees/<id>/packages/...` — a full agent-tooling
 * checkout of this same repo. A repo-wide run was therefore executing a foreign tree's tests, and the coverage
 * report was counting its sources: 48.85% lines against 96.95% once excluded.
 *
 * It hid well: `.claude/worktrees/` is excluded through `.git/info/exclude`, which is LOCAL and untracked, so
 * `git status` stayed clean and a fresh clone never even carried the rule. That is also why CI never saw it —
 * CI checks out clean. The `vitest.config.ts` exclusions defend a developer's tree; **this guard is what
 * defends CI**, by failing if those exclusions are ever weakened or removed.
 *
 * It is a tools check rather than a `*.test.ts` for a structural reason: a test running INSIDE Vitest cannot
 * observe which files Vitest chose to collect. Only a subprocess can.
 *
 * ## What it asserts, and why each one is load-bearing
 *
 * 1. **PRIMARY — no collected file lives in a second checkout, listed or not.** Consults no list: it walks the
 *    collected paths and fails on any whose ancestor carries its own `pnpm-workspace.yaml`. This is the only
 *    assertion that stays true when the exclusion list is itself the thing that is wrong, and it is here
 *    because assertion 2 alone was not enough — see below.
 * 2. **One fixture per `REPO_LOCAL_CHECKOUTS` entry, none collected.** The list is read out of
 *    `vitest.config.ts` (as text — this file is `.mjs` and the config is TypeScript, so it cannot be
 *    imported), so a new entry is probed the moment it is added. **But it proves only that every LISTED
 *    location is excluded, never that the list is COMPLETE**: because the fixtures are derived from the list,
 *    deleting `'**\/.claude\/**'` also deletes its probe, and the guard re-collects all 234 foreign suites
 *    while printing a green line. Measured, on the first version of this file. Hence assertion 1.
 * 3. **Every real source-adjacent test is collected in root AND package mode.** A single canary is not enough:
 *    a root-only include can leave every package script green with zero tests (`passWithNoTests`). The
 *    on-disk test set is the positive control for both modes. The structural rule this repo
 *    rejected (`'**\/*\/{packages,apps,tools}\/**'`) drops exactly four real files under
 *    `packages/core/src/tools/`, and a canary in `packages/shared` never notices. Passing by not running is a
 *    worse failure than the leak.
 * 4. **The list reaches BOTH excludes.** `vitest list` observes `test.exclude` only, so every assertion above
 *    is blind to `coverage.exclude` — the half that keeps a foreign tree out of the coverage denominator. The
 *    phase doc's acceptance criterion names both, so the config text is checked directly.
 *
 * Exits non-zero so CI fails loudly. Run from anywhere:
 *   node tools/test-isolation/check.mjs
 */
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(join(repoRoot, 'package.json'));

const CONFIG_PATH = join(repoRoot, 'vitest.config.ts');
const FIXTURE_DIR = '__test_isolation_fixture__';

/** Where the detector's own self-test plants its positive control. Deliberately NOT an excluded location. */
const PROBE_DIR = '__test_isolation_detector_probe__';

/**
 * Every workspace that holds at least one `*.test.ts` ON DISK — DERIVED, never hand-listed.
 *
 * A hardcoded array is the same shape the primary assertion was rebuilt to escape: it can only prove the
 * places someone remembered. If `packages/ui` gains its first test tomorrow, a static list silently stops
 * checking it. Walking the tree is non-circular — the filesystem says which workspaces have tests, and Vitest
 * must then have found them.
 */
function workspacesWithTests() {
  const roots = ['packages', 'apps'];
  const found = [];
  for (const root of roots) {
    const rootDir = join(repoRoot, root);
    if (!existsSync(rootDir)) continue;
    for (const name of readdirSync(rootDir)) {
      const src = join(rootDir, name, 'src');
      if (existsSync(src) && hasTestFile(src)) found.push(`${root}/${name}`);
    }
  }
  return found;
}

function hasTestFile(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist') continue;
    if (entry.isDirectory()) {
      if (hasTestFile(join(dir, entry.name))) return true;
    } else if (entry.name.endsWith('.test.ts') || entry.name.endsWith('.test.tsx')) {
      return true;
    }
  }
  return false;
}

function fail(message) {
  console.error(`✖ ${message}`);
  process.exit(1);
}

/**
 * The plantable directory for one exclusion pattern: `**\/.claude\/**` → `.claude`, `worktrees/**` →
 * `worktrees`. A pattern that does not reduce to a plain path is rejected rather than skipped — silently
 * dropping an entry is exactly how this guard went blind the first time.
 */
function plantableDir(pattern) {
  const stripped = pattern.replace(/^\*\*\//, '').replace(/\/\*\*$/, '');
  if (/[*?[\]{}]/.test(stripped) || stripped.length === 0) {
    fail(
      `REPO_LOCAL_CHECKOUTS entry ${JSON.stringify(pattern)} is not a plantable directory path, so this ` +
        `guard cannot prove it works.\n  Use a form like '**/<dir>/**' or '<dir>/**', or add an explicit ` +
        `fixture location here.`,
    );
  }
  return stripped;
}

// --- 1. Read the list from the config itself, so the two cannot drift -----------------------------

const configText = readFileSync(CONFIG_PATH, 'utf8');
const listMatch = /export const REPO_LOCAL_CHECKOUTS = \[([^\]]*)\]/.exec(configText);
if (listMatch === null) {
  fail(`cannot find \`export const REPO_LOCAL_CHECKOUTS\` in ${relative(repoRoot, CONFIG_PATH)}`);
}
const patterns = [...listMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
if (patterns.length === 0) {
  fail(
    `REPO_LOCAL_CHECKOUTS is EMPTY in ${relative(repoRoot, CONFIG_PATH)}.\n` +
      `  A repo-local second checkout would be collected by every root run and counted in coverage.`,
  );
}

// --- 2. The list must reach BOTH excludes (assertion 4) --------------------------------------------

// A GLOBAL count of `...REPO_LOCAL_CHECKOUTS` is the wrong test, and passes the exact defect it is for: two
// spreads inside `test.exclude` and none inside `coverage.exclude` reads as 2 and goes green, while a foreign
// tree's sources sit in the coverage denominator. So each property's own array literal is inspected. The
// arrays here hold no nested brackets, which is what makes the bounded `[^\]]*` match exact rather than
// approximate; a future nested value would end the match early and fail loudly here rather than silently pass.
const coverageAt = configText.indexOf('coverage: {');
if (coverageAt === -1) {
  fail(
    `cannot find the \`coverage: {\` block in ${relative(repoRoot, CONFIG_PATH)}, so \`test.exclude\` and ` +
      `\`coverage.exclude\` cannot be told apart.`,
  );
}
const excludeArrays = [...configText.matchAll(/\bexclude:\s*\[([^\]]*)\]/g)];
const spreadsIn = (body) => (body.match(/\.\.\.REPO_LOCAL_CHECKOUTS\b/g) ?? []).length;
// `test.exclude` is the LAST one before the coverage block, `coverage.exclude` the FIRST one after it.
const testExclude = excludeArrays.findLast((m) => m.index < coverageAt);
const coverageExclude = excludeArrays.find((m) => m.index > coverageAt);
for (const [name, match, why] of [
  ['test.exclude', testExclude, "stops a foreign tree's TESTS from running"],
  ['coverage.exclude', coverageExclude, 'stops its SOURCES from entering the coverage denominator'],
]) {
  const count = match === undefined ? 0 : spreadsIn(match[1]);
  if (count !== 1) {
    fail(
      `\`${name}\` in ${relative(repoRoot, CONFIG_PATH)} spreads \`...REPO_LOCAL_CHECKOUTS\` ${count} ` +
        `time(s); it needs exactly 1.\n  ${name} ${why}. Both halves are required and they fail ` +
        `differently.\n  \`vitest list\` observes \`test.exclude\` only, which is why this is checked here ` +
        `as text — and why the count is checked PER PROPERTY: a repo-wide total of 2 is also what two ` +
        `spreads in one array and none in the other looks like.`,
    );
  }
}

// --- 3. Plant one fixture per entry, collect, assert ------------------------------------------------

/**
 * Locations probed ALWAYS, whatever `REPO_LOCAL_CHECKOUTS` currently says, including marker-free prototypes.
 *
 * This is the answer to the hole the header describes: because the pattern-derived fixtures below come FROM
 * the list, deleting `'**\/.claude\/**'` deletes its probe too, and the guard goes green while re-collecting a
 * foreign tree. The primary structural assertion covers that on a developer's machine, but only if a second
 * checkout is actually on disk — and CI checks out clean, so there it covers nothing at all. A planted fixture
 * at a known location is a positive control that works in an empty tree.
 *
 * A hardcoded list is exactly what `workspacesWithTests` was rebuilt to avoid, and the difference matters:
 * this one may only ever GROW stale in the safe direction. An entry removed from `REPO_LOCAL_CHECKOUTS` still
 * gets probed here and fails loudly; a NEW location nobody added here is still probed by the derived fixtures.
 * Neither omission can produce a silent pass.
 */
const ALWAYS_PROBED = [
  '.claude',
  '.worktrees',
  'worktrees',
  'docs/analysis/private',
  'docs/reviews',
];

const fixtureDirs = [...new Set([...patterns.map(plantableDir), ...ALWAYS_PROBED])];
const fixtures = fixtureDirs.map((dir) => ({
  // The pattern that should be excluding it, for the error message. An always-probed location with no entry
  // gets the pattern it OUGHT to have, which is the fix to paste back into `vitest.config.ts`.
  pattern: patterns.find((p) => plantableDir(p) === dir) ?? `${dir}/**`,
  dir,
  root: undefined, // Assigned by mkdtemp: cleanup owns only this invocation's freshly-created directory.
  parent: join(repoRoot, dir),
}));

/**
 * A SYNTHETIC checkout, deliberately, not a real `git worktree`: a real one depends on git state and on the
 * working directory being a repo at all, which is the exact non-determinism `CR-90` is about. What matters is
 * the SHAPE — a nested workspace layout with its own test and source file — and that is reproducible anywhere.
 */
function plant(fixture) {
  mkdirSync(fixture.parent, { recursive: true });
  fixture.root = mkdtempSync(join(fixture.parent, `${FIXTURE_DIR}-`));
  const src = join(fixture.root, 'packages', 'probe', 'src');
  mkdirSync(src, { recursive: true });
  // The workspace marker too, so the fixture shape-matches a real second checkout for BOTH assertions: if an
  // exclusion breaks, the structural check fires alongside the leak check and the error names the cause twice.
  // Private prototypes and review reproductions have no workspace marker: the primary detector cannot
  // catch them. Keep these probes marker-free so removing either exclusion fails on a clean checkout too.
  if (!['docs/analysis/private', 'docs/reviews'].includes(fixture.dir)) {
    writeFileSync(join(fixture.root, 'pnpm-workspace.yaml'), "packages:\n  - 'packages/*'\n");
  }
  writeFileSync(join(src, 'probe.ts'), 'export const probe = 1;\n');
  writeFileSync(
    join(src, 'probe.test.ts'),
    [
      "import { describe, expect, it } from 'vitest';",
      "import { probe } from './probe.js';",
      '',
      `describe('${FIXTURE_DIR}', () => {`,
      "  it('MUST NOT be collected by a root run — see tools/test-isolation', () => {",
      '    expect(probe).toBe(1);',
      '  });',
      '});',
      '',
    ].join('\n'),
  );
}

function clear(fixture) {
  if (fixture.root === undefined) return;
  rmSync(fixture.root, { recursive: true, force: true });
  // Parent containers are shared with other invocations. Even an empty parent may be between another
  // guard's mkdir and mkdtemp; removing it would make that valid invocation fail. Only this root is ours.
}

/**
 * Resolve vitest through the module graph and spawn it with `process.execPath`, never a bare `npx`. Spawning
 * `npx` would search a writeable `PATH`, need `shell: true` for the Windows `.cmd` shim, and can reach for the
 * registry when it cannot resolve locally — the convention `tools/coverage-gate/run.mjs` documents.
 */
function collectedFiles(cwd = repoRoot) {
  let vitestEntry;
  try {
    const pkgPath = require.resolve('vitest/package.json');
    vitestEntry = join(dirname(pkgPath), require('vitest/package.json').bin.vitest);
  } catch (error) {
    // THROW, never `process.exit`, from anywhere inside the try/finally below. `process.exit` does not unwind
    // a `finally` in Node, so exiting here would leave all three fixtures on disk — and the `.claude/` one is
    // a SIBLING of `.claude/worktrees/`, so the `.gitignore` entries do not cover it. The next plain
    // `pnpm test` would then collect the leftover fixture: CR-90's own defect, self-inflicted by its guard's
    // crash path. Verified: `process.exit` inside a `try` skips the `finally` body.
    throw new Error(`cannot resolve the vitest entry point: ${error.message}`);
  }
  // `--json` returns absolute `file` paths, so nothing depends on the reporter's text layout (a `projects`
  // config prefixes `[name] `) or on the platform separator. `--filesOnly` keeps it cheap: the file set is
  // resolved without importing a single test module.
  const result = spawnSync(process.execPath, [vitestEntry, 'list', '--filesOnly', '--json'], {
    cwd,
    encoding: 'utf8',
    shell: false,
    timeout: 120_000,
    killSignal: 'SIGKILL',
    maxBuffer: 16 * 1024 * 1024,
  });
  if (result.error?.code === 'ETIMEDOUT')
    throw new Error('Vitest collection timed out after 120 seconds.');
  if (result.error?.code === 'ENOBUFS')
    throw new Error('Vitest collection exceeded the 16 MiB output limit.');
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`\`vitest list\` failed (exit ${result.status}):\n${result.stderr ?? ''}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(result.stdout);
  } catch {
    throw new Error(`\`vitest list --json\` did not return JSON:\n${result.stdout.slice(0, 400)}`);
  }
  return parsed.map((entry) => relative(repoRoot, entry.file).split(sep).join('/'));
}

/**
 * A second checkout of a pnpm monorepo carries its own `pnpm-workspace.yaml` at its root. Any collected file
 * with such an ancestor BELOW the repo root is in a tree that is not ours.
 *
 * `i = 1`, not `0`, and that is load-bearing: `i = 0` yields `candidate = ''`, whose `pnpm-workspace.yaml` is
 * the repo's OWN — every file would report as nested inside itself.
 *
 * **Recorded limitation, not a property.** "A second checkout always carries one" holds for `git worktree
 * add`, `git clone` and a full copy — every case seen here — but NOT for a sparse checkout, a
 * `--no-checkout` worktree, or a partial rsync of `packages/**`. Those would be collected with nothing in
 * their ancestry to detect, and this assertion would pass in silence, leaving only the list-based checks
 * below. W7 found exactly such partial prototypes in `docs/analysis/private`; that named location now has
 * its own marker-free probe. An unlisted partial copy still needs an explicit exclusion/probe or a second
 * structural marker (a `package.json` whose `name` matches the root's would be the obvious one).
 */
function nestedCheckoutOf(fileRel) {
  const parts = fileRel.split('/');
  for (let i = 1; i < parts.length; i += 1) {
    const candidate = parts.slice(0, i).join('/');
    if (existsSync(join(repoRoot, candidate, 'pnpm-workspace.yaml'))) return candidate;
  }
  return undefined;
}

/**
 * Prove the detector above actually fires, BEFORE trusting it to pass.
 *
 * Without this, `nestedCheckoutOf`'s match branch is never executed by the guard: the listed fixtures are
 * (correctly) excluded from collection, so the structural walk only ever sees this repo's own paths and
 * returns `undefined` every time. The one demonstration that it works was a manual check against a real
 * worktree that happened to be present on one developer's machine — not repeatable, and absent on a fresh
 * clone or in CI. A refactor that broke the ancestor walk would have shipped green forever.
 *
 * A pure-function self-test rather than a second `vitest list`: it exercises the same walk, the same `i = 1`
 * boundary and the same marker file, for none of the cost.
 */
function selfTestDetector() {
  const probe = mkdtempSync(join(repoRoot, `${PROBE_DIR}-`));
  const probeRel = relative(repoRoot, probe).split(sep).join('/');
  try {
    mkdirSync(join(probe, 'packages', 'probe', 'src'), { recursive: true });
    writeFileSync(join(probe, 'pnpm-workspace.yaml'), "packages:\n  - 'packages/*'\n");
    const inside = `${probeRel}/packages/probe/src/probe.test.ts`;
    if (nestedCheckoutOf(inside) !== probeRel) {
      throw new Error(
        `the nested-checkout detector FAILED its own self-test: it did not flag ${inside}, which sits under a` +
          `\n  directory carrying its own pnpm-workspace.yaml. The primary assertion is not working, so a` +
          `\n  green result from this guard would mean nothing.`,
      );
    }
    // And it must not fire on our own tree — an over-eager detector would fail every run for the wrong reason.
    if (nestedCheckoutOf('packages/core/src/dag.test.ts') !== undefined) {
      throw new Error(
        "the nested-checkout detector flags this repo's OWN files. Check the `i = 1` loop bound.",
      );
    }
  } finally {
    rmSync(probe, { recursive: true, force: true });
  }
}

const cleanupAll = () => {
  for (const fixture of fixtures) clear(fixture);
};

let files;
try {
  selfTestDetector();
  for (const fixture of fixtures) plant(fixture);
  files = collectedFiles();
} catch (error) {
  // Explicit cleanup BEFORE reporting, rather than a `finally` plus a `process.exit` inside the try — Node
  // does not unwind a `finally` on `process.exit`, and a leaked fixture is CR-90's own defect self-inflicted.
  cleanupAll();
  fail(error instanceof Error ? error.message : String(error));
}
cleanupAll();

// --- 4. The PRIMARY assertion: no collected file may live in a second checkout, listed or not ------
//
// The fixture probes above prove that every LISTED location is excluded. They cannot prove the list is
// COMPLETE — and that distinction is not academic. Because the fixtures are derived from the list, deleting
// `'**/.claude/**'` also deletes its probe: the guard then re-collects all 234 foreign suites and reports
// green. Measured, on the first version of this file.
//
// So the real test is structural and runs against the filesystem rather than a glob (which is what makes it
// safe here — `vitest.config.ts` cannot express this, a script can). `nestedCheckoutOf` is defined above,
// beside the self-test that proves it fires.

const foreign = new Map();
for (const file of files) {
  const root = nestedCheckoutOf(file);
  if (root !== undefined) foreign.set(root, (foreign.get(root) ?? 0) + 1);
}
if (foreign.size > 0) {
  fail(
    `${[...foreign.values()].reduce((a, b) => a + b, 0)} collected file(s) belong to a SECOND checkout of ` +
      `this repo:\n` +
      [...foreign]
        .map(([root, n]) => `    ${root}/  (${n} file(s), has its own pnpm-workspace.yaml)`)
        .join('\n') +
      `\n  Add it to REPO_LOCAL_CHECKOUTS in vitest.config.ts.` +
      `\n  This check does not consult that list — it walks the collected paths — so it stays true even when` +
      `\n  the list is the thing that is wrong.`,
  );
}

const leaked = files.filter((f) => f.includes(FIXTURE_DIR));
if (leaked.length > 0) {
  // The two causes read very differently, so the message names which one this is. A LISTED location that
  // leaked means the pattern does not do what it says; an always-probed one that leaked means the entry that
  // used to cover it was removed — the failure the `ALWAYS_PROBED` control exists for, and the one the
  // derived fixtures cannot see because deleting an entry deletes its probe.
  const missed = fixtures.filter((fx) => leaked.some((f) => f.startsWith(`${fx.dir}/`)));
  const listed = missed.filter((fx) => patterns.some((p) => plantableDir(p) === fx.dir));
  const unlisted = missed.filter((fx) => !patterns.some((p) => plantableDir(p) === fx.dir));
  fail(
    `a repo-local checkout leaked into the root test run (${leaked.length} file(s)):\n` +
      leaked.map((f) => `    ${f}`).join('\n') +
      (listed.length === 0
        ? ''
        : `\n  Listed in REPO_LOCAL_CHECKOUTS but NOT excluded: ` +
          listed.map((fx) => JSON.stringify(fx.pattern)).join(', ')) +
      (unlisted.length === 0
        ? ''
        : `\n  MISSING from REPO_LOCAL_CHECKOUTS (vitest.config.ts): ` +
          unlisted.map((fx) => JSON.stringify(fx.dir)).join(', ') +
          `\n  These are probed unconditionally precisely because a derived probe disappears with the entry` +
          `\n  it came from — removing one would otherwise go green on a clean checkout.`) +
      `\n  A root run must see this repo's tests and nothing else — a second checkout's suites are not ours` +
      `\n  to run, and its sources are not ours to count against the coverage floor.`,
  );
}

const expected = workspacesWithTests();
const silent = expected.filter((ws) => !files.some((f) => f.startsWith(`${ws}/`)));
if (silent.length > 0) {
  fail(
    `these workspaces yielded NO test files: ${silent.join(', ')}` +
      `\n  REPO_LOCAL_CHECKOUTS (vitest.config.ts) is excluding real tests. That is worse than the leak it` +
      `\n  prevents: the suite goes green by not running. Narrow the pattern.` +
      `\n  Collected ${files.length} file(s) in total.`,
  );
}

/** Every real source-adjacent test must be collected, not merely one canary per workspace. */
function workspaceTests(dir) {
  const tests = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist') continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) tests.push(...workspaceTests(path));
    else if (entry.name.endsWith('.test.ts') || entry.name.endsWith('.test.tsx')) {
      tests.push(relative(repoRoot, path).split(sep).join('/'));
    }
  }
  return tests;
}

// A root-only include can preserve the root file set yet silently empty package runs (passWithNoTests).
// Compare both modes against the on-disk files; neither expected set is derived from the Vitest patterns.
try {
  const rootFiles = new Set(files);
  for (const workspace of expected) {
    const sourceTests = workspaceTests(join(repoRoot, workspace, 'src'));
    const packageFiles = new Set(collectedFiles(join(repoRoot, workspace)));
    const missing = sourceTests.filter((file) => !rootFiles.has(file) || !packageFiles.has(file));
    if (missing.length > 0) {
      throw new Error(
        `${workspace} lost real test files in root or package collection:\n` +
          missing.map((file) => `    ${file}`).join('\n'),
      );
    }
  }
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}

console.log(
  `✓ test isolation holds: ${files.length} file(s) collected, none from a repo-local checkout ` +
    `(${fixtures.length} location(s) probed, ${expected.length} workspaces with tests on disk all collected).`,
);
