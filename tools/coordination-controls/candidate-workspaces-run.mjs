// Offline owner control. Only checked-in synthetic revisions can be compiled.
// This is a disposable local exercise. It grants no product authority.
import { deepEqual, equal, notEqual, ok } from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
  renameSync,
  chmodSync,
  utimesSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { devNull, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import ts from 'typescript';
import { fixtureRevisions } from './candidate-workspaces.mjs';
import { reviewCorrection } from './candidate-workspaces-review.mjs';
import { observe, defects } from './candidate-workspaces-checks.mjs';

const require = createRequire(import.meta.url);
const hash = (value) => createHash('sha256').update(value).digest('hex');
const digest = (value) => hash(JSON.stringify(value));
const projects = ['ParcelDesk', 'CueRoom'];
const legacy = 'export const supported = () => false\n';
const captions = new Map([
  ['gauche/été 02/Cue.txt', 'Première entrée\r\n'],
  ['droite/été 02/Cue.txt', 'Autre entrée\n'],
  ['Mix/other Caption.txt', 'Final caption  \r\n'],
]);
const archivedNames = {
  'editor.ts': 'export const render = (id: string) => id',
  'legacy.ts': "export { render } from './editor.js'",
};
const retained = '// Keep this operator note.\n';
const suffix = (id, name) => (id === 'N07' && name === 'review.ts' ? '\n' + retained : '\n');
const source = (id, name, contents) => contents + suffix(id, name);

function git(root, ...args) {
  return execFileSync(
    'git',
    [
      '-c',
      'core.autocrlf=false',
      '-c',
      'core.hooksPath=' + join(root, '.git', 'unused-hooks'),
      ...args,
    ],
    {
      cwd: root,
      encoding: 'utf8',
      timeout: 10_000,
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        HOME: root,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: devNull,
      },
    },
  ).trim();
}

function identity(path) {
  const { dev, ino, mode, uid, gid, mtimeNs, ctimeNs, nlink } = lstatSync(path, { bigint: true });
  return [dev, ino, mode, uid, gid, mtimeNs, ctimeNs, nlink].map(String);
}

function snapshot(path) {
  const info = lstatSync(path);
  ok(info.isFile() && info.nlink === 1);
  return { content: hash(readFileSync(path)), identity: identity(path) };
}

function inventory(base) {
  const files = {};
  function scan(folder) {
    for (const item of readdirSync(join(base, folder), { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      if (item.name === '.git') continue;
      const relative = folder + '/' + item.name;
      if (item.isDirectory()) scan(relative);
      else files[relative] = snapshot(join(base, relative));
    }
  }
  for (const project of projects) scan(project);
  return files;
}

function install(base, revisions) {
  const original = {};
  for (const project of projects) {
    const root = join(base, project);
    mkdirSync(root);
    git(root, 'init', '--quiet', '--template=');
    for (const { id, project: workspace, before, after } of revisions) {
      if (workspace !== project) continue;
      const dir = join(root, id);
      mkdirSync(dir);
      for (const [name, text] of Object.entries(before)) {
        const previous =
          id === 'N01' ? (archivedNames[name] ?? '// archived version\n' + after[name]) : text;
        writeFileSync(join(dir, name), previous + '\n');
      }
      if (id === 'N09') {
        for (const [path, content] of captions) {
          const file = join(dir, path);
          mkdirSync(dirname(file), { recursive: true });
          writeFileSync(file, content);
        }
      }
      if (id === 'N01')
        for (let i = 0; i < 54; i++)
          writeFileSync(join(dir, 'help-' + i + '.md'), 'Operator notes\n');
    }
    writeFileSync(join(root, 'staged.txt'), 'prior wording\n');
    writeFileSync(join(root, 'translation.txt'), 'menu\n');
    writeFileSync(join(root, 'legacy.ts'), legacy);
    git(root, 'add', '--', '.');
    original[project] = git(root, 'write-tree');
    writeFileSync(join(root, 'staged.txt'), 'new wording\n');
    git(root, 'add', '--', 'staged.txt');
    writeFileSync(join(root, 'translation.txt'), 'menü\n');
    writeFileSync(join(root, 'untracked.vtt'), 'NOTE retain\r\n');
    for (const { id, project: workspace, before } of revisions) {
      if (project !== workspace) continue;
      for (const [name, text] of Object.entries(before))
        writeFileSync(join(root, id, name), source(id, name, text));
      if (id === 'N01') {
        for (let i = 0; i < 54; i++)
          writeFileSync(join(root, id, 'help-' + i + '.md'), 'Operator notes ' + i + '\n');
        equal(git(root, 'diff', '--name-only', '--', 'N01').split('\n').length, 60);
      }
    }
  }
  return original;
}

function indexState(base, original) {
  return projects.map((project) => {
    const root = join(base, project);
    equal(git(root, 'diff', '--cached', '--name-only', original[project]), 'staged.txt');
    equal(git(root, 'ls-files', '--others'), 'untracked.vtt');
    equal(git(root, 'diff', '--name-only', '--', 'translation.txt'), 'translation.txt');
    return { project, initial: original[project], staged: git(root, 'write-tree') };
  });
}

function targets(revisions) {
  return revisions.flatMap(({ id, project, before, after }) =>
    Object.keys(before)
      .filter((name) => before[name] !== after[name])
      .map((name) => ({
        path: [project, id, name].join('/'),
        before: source(id, name, before[name]),
        after: source(id, name, after[name]),
      })),
  );
}

function review(base, changes, side) {
  const pending = changes.map((change) => {
    const file = join(base, change.path);
    equal(readFileSync(file, 'utf8'), change[side]);
    return {
      file,
      dir: identity(dirname(file)),
      stamp: snapshot(file),
      next: change[side === 'before' ? 'after' : 'before'],
    };
  });
  return pending;
}

function current(entry) {
  return (
    isDeepStrictEqual(identity(dirname(entry.file)), entry.dir) &&
    isDeepStrictEqual(snapshot(entry.file), entry.stamp)
  );
}

function apply(pending) {
  ok(pending.every(current));
  for (const entry of pending) {
    ok(current(entry));
    writeFileSync(entry.file, entry.next, { flag: 'w' });
    equal(readFileSync(entry.file, 'utf8'), entry.next);
    const after = identity(entry.file);
    // Permit only the two file times to change.
    deepEqual(after.slice(0, 5), entry.stamp.identity.slice(0, 5));
    equal(after[7], entry.stamp.identity[7]);
  }
}

function compareCandidate(base, initial, changes, side) {
  const actual = inventory(base);
  const permitted = new Map(changes.map((c) => [c.path, c]));
  deepEqual(Object.keys(actual), Object.keys(initial));
  for (const [path, stamp] of Object.entries(actual)) {
    const change = permitted.get(path);
    if (!change) deepEqual(stamp, initial[path]);
    else equal(stamp.content, hash(change[side]));
  }
  return actual;
}

function compile(base, output, revisions, side) {
  const inputs = projects.map((project) => join(base, project, 'legacy.ts'));
  for (const file of inputs) equal(readFileSync(file, 'utf8'), legacy);
  for (const { id, project, ...revision } of revisions) {
    for (const [name, text] of Object.entries(revision[side])) {
      const path = join(base, project, id, name);
      equal(readFileSync(path, 'utf8'), source(id, name, text));
      inputs.push(path);
    }
  }
  const config = {
    rootDir: base,
    outDir: output,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.CommonJS,
    strict: true,
    noEmitOnError: true,
    types: [],
    lib: ['lib.es2022.d.ts'],
    newLine: ts.NewLineKind.LineFeed,
  };
  const program = ts.createProgram(inputs, config);
  const diagnostics = ts.getPreEmitDiagnostics(program);
  deepEqual(
    diagnostics.map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n')),
    [],
  );
  const emitted = program.emit();
  ok(!emitted.emitSkipped);
  equal(emitted.diagnostics.length, 0);
  writeFileSync(join(output, 'package.json'), '{"type":"commonjs"}');
}

async function runRevision(base, revision, revisions, changes, initial, side) {
  const files = compareCandidate(base, initial, changes, side);
  const output = join(base, 'verified-' + revision);
  compile(base, output, revisions, side);
  const observed = [];
  for (const { id, project } of revisions) {
    const result = await observe(
      id,
      (name) => require(join(output, project, id, name + '.js')),
      (entry) =>
        captions.has(entry) ? readFileSync(join(base, project, id, entry), 'utf8') : undefined,
    );
    equal(result.selected.length, new Set(result.selected).size);
    ok(result.selected.length > 0);
    deepEqual(result.failures, side === 'before' ? [...defects[id]].sort() : [], id);
    observed.push(result);
  }
  for (const name of projects) equal(require(join(output, name, 'legacy.js')).supported(), false);
  deepEqual(inventory(base), files);
  return {
    revision,
    candidate: revisionOf(files),
    selected: observed.reduce((count, r) => count + r.selected.length, 0),
    failures: observed.reduce((count, r) => count + r.failures.length, 0),
    observed,
    knownFailures: projects.map((p) => p + '/legacy'),
  };
}

// These mutations are deliberate local edits in copies under fixture control.
// An unknown write is never retried. Remove its entire disposable root at exit.
function exerciseStaleness(base, changes) {
  const target = changes.find((change) => change.path.endsWith('/review.ts'));
  const [first] = review(base, [target], 'before');
  writeFileSync(first.file, '// Later edit\n');
  equal(current(first), false);
  writeFileSync(first.file, target.before);
  // Ensure a distinct timestamp even on a coarse filesystem.
  utimesSync(first.file, 1000000000, 1000000000);
  equal(current(first), false);
  const [second] = review(base, [target], 'before');
  renameSync(second.file, second.file + '.old');
  writeFileSync(second.file, target.before);
  equal(current(second), false);
  const [third] = review(base, [target], 'before');
  chmodSync(third.file, 0o444);
  try {
    equal(current(third), false);
  } finally {
    chmodSync(third.file, 0o600);
  }
  const [approved] = review(base, [target], 'before');
  apply([approved]);
  const [undo] = review(base, [target], 'after');
  writeFileSync(undo.file, '// Changed after verification\n');
  equal(current(undo), false);
  equal(readFileSync(undo.file, 'utf8'), '// Changed after verification\n');
}

function revisionOf(files) {
  return digest(Object.entries(files).map(([name, f]) => [name, f.content]));
}

// Predict the entire candidate after each file. Compare predictions with
// freshly observed bytes. Operator work has an independent witness.
function correction(base, changes, baseline, measure) {
  const pending = review(base, changes, 'before');
  const files = inventory(base);
  equal(revisionOf(files), baseline.candidate);
  const operator = (entries) =>
    digest({
      indexes: projects.map((project) => hash(readFileSync(join(base, project, '.git', 'index')))),
      untouched: Object.entries(entries).filter(([path]) => !changes.some((c) => c.path === path)),
    });
  const operatorEdits = operator(files);
  const expected = { ...files };
  const rows = changes.map(({ path, before, after }, i) => {
    expected[path] = { content: hash(after) };
    const id = path.split('/')[1];
    const evidence = baseline.observed.find((o) => o.id === id);
    ok(evidence.failures.length);
    return {
      file: path.replaceAll('/', '.'),
      before: hash(before),
      after: hash(after),
      expectedCandidate: revisionOf(expected),
      metadata: digest(pending[i].stamp.identity),
      rule: evidence.digest,
      consumers: evidence.selected.map((name) => id + '.' + name),
    };
  });
  const checks = baseline.observed.flatMap((o) => o.selected.map((name) => o.id + '.' + name));
  const heldOut = Object.entries(defects).flatMap(([id, names]) =>
    names.map((name) => id + '.' + name),
  );
  const plan = {
    baseline: baseline.candidate,
    scope: digest(projects.map((p) => identity(join(base, p)))),
    operatorEdits,
    changes: rows,
    checks,
    heldOut,
    failures: baseline.knownFailures.map((name) => name.replace('/', '.')),
    command: {
      directory: hash(base),
      permission: 'fixture-only',
      isolation: 'local-disposable',
      environment: process.platform + '-' + process.arch,
      executable: hash(readFileSync(require.resolve('typescript'))),
      arguments: digest(checks),
      output: 'independent-probes',
    },
  };
  return reviewCorrection(
    plan,
    (i) => {
      const entry = pending[i];
      apply([entry]);
      const actual = inventory(base);
      return {
        candidate: revisionOf(actual),
        content: snapshot(entry.file).content,
        operatorEdits: operator(actual),
      };
    },
    async () => {
      equal(operator(inventory(base)), operatorEdits);
      const result = await measure();
      equal(operator(inventory(base)), operatorEdits);
      return result;
    },
  );
}

function temporary() {
  return mkdtempSync(join(tmpdir(), 'relavium-candidate-'));
}

// No caller-provided path, sources or commands enter this workflow.
export async function runCandidates() {
  const revisions = fixtureRevisions();
  const changes = targets(revisions);
  const base = temporary();
  try {
    const trees = install(base, revisions);
    const initial = inventory(base);
    const indexes = indexState(base, trees);
    const measurements = [];
    let side = 'before';
    for (const revision of ['baseline', 'corrected', 'reintroduced', 'restored']) {
      if (revision === 'reintroduced') apply(review(base, changes, side));
      if (revision !== 'baseline') side = side === 'before' ? 'after' : 'before';
      const measure = () => runRevision(base, revision, revisions, changes, initial, side);
      const row =
        side === 'before'
          ? await measure()
          : await correction(base, changes, measurements.at(-1), measure);
      measurements.push(row);
      deepEqual(indexState(base, trees), indexes);
    }
    const [broken, fixed, again, restored] = measurements;
    notEqual(broken.candidate, fixed.candidate);
    equal(broken.candidate, again.candidate);
    equal(fixed.candidate, restored.candidate);
    deepEqual(broken.observed, again.observed);
    deepEqual(fixed.observed, restored.observed);
    // Cross the compiled revisions to exercise each partial N02 repair.
    for (const corrected of ['archive', 'loader']) {
      const single = await observe('N02', (name) =>
        require(
          join(
            base,
            name === corrected ? 'verified-corrected' : 'verified-baseline',
            'ParcelDesk',
            'N02',
            name + '.js',
          ),
        ),
      );
      deepEqual(single.failures, [corrected === 'archive' ? 'flush' : 'manifest']);
    }
    const negative = temporary();
    try {
      install(negative, revisions);
      exerciseStaleness(negative, changes);
    } finally {
      rmSync(negative, { recursive: true, force: true });
    }
    return {
      platform: process.platform,
      compiler: ts.version,
      targets: changes.map((c) => c.path),
      indexes,
      measurements,
    };
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}
