import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, sep } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { BundleClosureError } from '../bundle-closure/closure.mjs';
import { CandidateFinalizationError, finalizeCandidate, mapTrailer } from './finalize.mjs';

// The exact esbuild behind the installed tsup and the installed TypeScript compiler produce real
// upstream and final maps from tiny fixtures; tsup's writer is reproduced exactly (trailer appended
// to the chunk code, map JSON re-serialized beside it). No product build runs here.
const cliRequire = createRequire(new URL('../../apps/cli/package.json', import.meta.url));
const { build, transformSync } = createRequire(cliRequire.resolve('tsup/package.json'))('esbuild');
const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-candidate-finalizer-')));
after(() => rmSync(scratch, { recursive: true, force: true }));
const posixModes = process.platform !== 'win32';
let count = 0;

function write(path, contents, mode) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, contents);
  if (mode !== undefined) chmodSync(path, mode);
}

/** Every file below a directory, with its bytes, for unchanged-state assertions. */
function snapshot(directory) {
  const result = {};
  for (const entry of readdirSync(directory, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath ?? entry.path, entry.name);
    result[relative(directory, path).split(sep).join('/')] = readFileSync(path).toString('base64');
  }
  return result;
}

/**
 * A candidate repository whose CLI imports an engine package through its compiled JS, as the
 * product does, built with splitting so it has shared chunks and both kinds of code-splitting
 * facade: a statically and dynamically imported module (no inputs) and a pure re-export module
 * (a zero-byte input).
 */
async function fixture({ upstreamMapAtBundle = true, sourcesContent = false, tsx = false } = {}) {
  count += 1;
  const root = join(scratch, `repository-${count}`);
  const core = join(root, 'packages', 'core');
  const cli = join(root, 'apps', 'cli');
  write(
    join(core, 'src', 'index.ts'),
    "export * from './types.js';\nexport const greet = (name: string): string => `hello ${name}`;\n",
  );
  write(join(core, 'src', 'types.ts'), 'export interface Shape {\n  size: number;\n}\n');
  const program = ts.createProgram([join(core, 'src', 'index.ts'), join(core, 'src', 'types.ts')], {
    rootDir: join(core, 'src'),
    outDir: join(core, 'dist'),
    sourceMap: true,
    inlineSources: false,
    module: ts.ModuleKind.ESNext,
    target: ts.ScriptTarget.ES2022,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true,
    skipLibCheck: true,
    types: [],
  });
  assert.equal(program.emit().emitSkipped, false);
  const upstreamMap = join(core, 'dist', 'index.js.map');
  const upstreamMapBytes = readFileSync(upstreamMap);
  if (!upstreamMapAtBundle) rmSync(upstreamMap);
  write(join(root, 'packages', 'db', 'drizzle', '0000_init.sql'), 'create table t (id integer);\n');
  write(join(cli, 'drizzle', '0000_init.sql'), 'create table t (id integer);\n');
  write(
    join(cli, 'package.json'),
    JSON.stringify({ name: 'relavium', version: '0.0.0', type: 'module', dependencies: {} }),
  );
  write(
    join(cli, 'src', 'index.ts'),
    "#!/usr/bin/env node\nimport { greet } from '../../../packages/core/dist/index.js';\n" +
      "import { later } from './lazy.js';\nconsole.log(greet('cli'), later());\n" +
      "export const lazy = () => import('./lazy.js');\nexport const facade = () => import('./facade.js');\n",
  );
  write(
    join(cli, 'src', 'lazy.ts'),
    "import { greet } from '../../../packages/core/dist/index.js';\n" +
      "export const later = (): string => greet('lazy');\n",
  );
  write(
    join(cli, 'src', 'facade.ts'),
    "export { greet } from '../../../packages/core/dist/index.js';\n",
  );
  if (tsx) {
    write(join(cli, 'src', 'view.tsx'), "export const view = (): string => 'view';\n");
    write(
      join(cli, 'src', 'index.ts'),
      readFileSync(join(cli, 'src', 'index.ts'), 'utf8') +
        "import { view } from './view.js';\nconsole.log(view());\n",
    );
  }
  const built = await build({
    absWorkingDir: cli,
    entryPoints: { index: 'src/index.ts' },
    outdir: 'dist',
    format: 'esm',
    platform: 'node',
    target: 'node22',
    bundle: true,
    splitting: true,
    minify: true,
    metafile: true,
    write: false,
    sourcemap: 'external',
    sourcesContent,
    logLevel: 'silent',
  });
  const emitted = {};
  for (const output of built.outputFiles) {
    const name = basename(output.path);
    if (name.endsWith('.map')) {
      write(join(cli, 'dist', name), JSON.stringify(JSON.parse(output.text)));
    } else {
      emitted[name] = output.text;
      write(
        join(cli, 'dist', name),
        output.text + mapTrailer(name),
        name === 'index.js' ? 0o755 : 0o644,
      );
    }
  }
  write(join(cli, 'dist', 'metafile-esm.json'), JSON.stringify(built.metafile));
  if (!upstreamMapAtBundle) writeFileSync(upstreamMap, upstreamMapBytes);
  const staging = join(scratch, `staging-${count}`);
  mkdirSync(staging);
  chmodSync(staging, 0o700);
  return { root, core, cli, dist: join(cli, 'dist'), staging, metafile: built.metafile, emitted };
}

/** Refuses with `code` before writing anything: the package and staging stay exactly as they were. */
function refusesBeforeWriting(candidate, code) {
  const before = snapshot(candidate.root);
  assert.throws(
    () => finalizeCandidate({ repository: candidate.root, staging: candidate.staging }),
    (error) => error instanceof CandidateFinalizationError && error.code === code,
  );
  assert.deepEqual(snapshot(candidate.root), before);
  assert.deepEqual(readdirSync(candidate.staging), []);
}

/** The finalizer's refusal of `candidate`; accepting it fails the test. */
function refusal(candidate) {
  try {
    finalizeCandidate({ repository: candidate.root, staging: candidate.staging });
  } catch (error) {
    return error;
  }
  assert.fail('the finalizer accepted the candidate');
}

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

function editJson(path, change) {
  const value = JSON.parse(readFileSync(path, 'utf8'));
  change(value);
  writeFileSync(path, JSON.stringify(value));
}

/** Runtime outputs to which no input contributes a byte: code-splitting facades. */
function facadeNames(candidate) {
  return Object.entries(candidate.metafile.outputs)
    .filter(
      ([key, output]) =>
        !key.endsWith('.map') &&
        Object.values(output.inputs).every((contribution) => contribution.bytesInOutput === 0),
    )
    .map(([key]) => basename(key))
    .sort();
}

test('finalizes a chained candidate into private repository-relative maps and public JS only', async () => {
  const candidate = await fixture();
  const original = Object.fromEntries(
    readdirSync(candidate.dist)
      .filter((name) => name.endsWith('.map'))
      .map((name) => [name, JSON.parse(readFileSync(join(candidate.dist, name), 'utf8'))]),
  );
  const metafileBytes = readFileSync(join(candidate.dist, 'metafile-esm.json'));
  const record = finalizeCandidate({ repository: candidate.root, staging: candidate.staging });

  const names = Object.keys(candidate.emitted).sort();
  assert.ok(names.length >= 4, 'fixture has an entry, a shared chunk, a lazy chunk and a facade');
  assert.deepEqual(readdirSync(candidate.dist).sort(), names);
  for (const name of names) {
    // Only the terminal trailer is gone; every executable byte, line and column is unchanged.
    assert.equal(readFileSync(join(candidate.dist, name), 'utf8'), candidate.emitted[name]);
  }
  assert.deepEqual(readdirSync(candidate.staging).sort(), [
    'finalized.json',
    'maps',
    'metafile-esm.json',
  ]);
  assert.ok(readFileSync(join(candidate.staging, 'metafile-esm.json')).equals(metafileBytes));
  assert.deepEqual(
    readdirSync(join(candidate.staging, 'maps')).sort(),
    names.map((name) => `${name}.map`),
  );
  const sources = new Set();
  for (const name of names) {
    const map = JSON.parse(readFileSync(join(candidate.staging, 'maps', `${name}.map`), 'utf8'));
    assert.equal('sourcesContent' in map, false);
    assert.equal(map.mappings, original[`${name}.map`].mappings);
    assert.deepEqual(map.names, original[`${name}.map`].names);
    for (const source of map.sources) sources.add(source);
  }
  assert.deepEqual([...sources].sort(), [
    'apps/cli/src/index.ts',
    'apps/cli/src/lazy.ts',
    'packages/core/src/index.ts',
  ]);
  assert.equal(record.upstreamMaps, 2);
  assert.deepEqual(
    JSON.parse(readFileSync(join(candidate.staging, 'finalized.json'), 'utf8')),
    record,
  );
  // The private record hashes exactly the finalized JS and the staged maps.
  assert.equal(record.version, 1);
  assert.deepEqual(
    record.outputs.map((output) => output.path).sort(),
    names.map((name) => `dist/${name}`),
  );
  for (const output of record.outputs) {
    const bytes = readFileSync(join(candidate.cli, output.path));
    assert.deepEqual(output, { path: output.path, bytes: bytes.length, sha256: digest(bytes) });
  }
  assert.deepEqual(
    record.maps.map((map) => map.path).sort(),
    names.map((name) => `dist/${name}.map`),
  );
  for (const map of record.maps) {
    const bytes = readFileSync(join(candidate.staging, 'maps', basename(map.path)));
    assert.deepEqual(map, { path: map.path, bytes: bytes.length, sha256: digest(bytes) });
  }
  const facades = facadeNames(candidate);
  assert.equal(facades.length, 2, 'both facade kinds are exercised');
  const inputs = (name) => Object.keys(candidate.metafile.outputs[`dist/${name}`].inputs).length;
  assert.deepEqual(facades.map(inputs).sort(), [0, 1]);
  if (posixModes) {
    assert.equal(statSync(candidate.staging).mode & 0o777, 0o700);
    assert.equal(statSync(join(candidate.staging, 'maps')).mode & 0o777, 0o700);
    for (const name of readdirSync(join(candidate.staging, 'maps'))) {
      assert.equal(statSync(join(candidate.staging, 'maps', name)).mode & 0o777, 0o600);
    }
    for (const name of names) {
      assert.equal(
        statSync(join(candidate.dist, name)).mode & 0o777,
        name === 'index.js' ? 0o755 : 0o644,
      );
    }
  }
});

test('refuses a missing upstream map before the bundler can fall back to compiled JS', async () => {
  const candidate = await fixture();
  rmSync(join(candidate.core, 'dist', 'index.js.map'));
  refusesBeforeWriting(candidate, 'UPSTREAM_MAP_MISSING');
});

test('refuses a final map that the bundler silently chained to compiled JS', async () => {
  // Bundled while the upstream map was absent, then restored: only the final source set shows it.
  const candidate = await fixture({ upstreamMapAtBundle: false });
  refusesBeforeWriting(candidate, 'MAP_SOURCE_NOT_ORIGINAL');
});

for (const [label, change, code] of [
  ['embedded sources', (map) => (map.sourcesContent = ['x']), 'UPSTREAM_MAP_SHAPE'],
  ['a source root', (map) => (map.sourceRoot = 'src'), 'UPSTREAM_MAP_SHAPE'],
  ['another version', (map) => (map.version = 2), 'UPSTREAM_MAP_SHAPE'],
  ['another file', (map) => (map.file = 'other.js'), 'UPSTREAM_MAP_SHAPE'],
  ['no sources', (map) => (map.sources = []), 'UPSTREAM_MAP_SHAPE'],
  ['malformed mappings', (map) => (map.mappings = 'AAAA!'), 'UPSTREAM_MAP_SHAPE'],
  ['a non-string name', (map) => (map.names = [1]), 'UPSTREAM_MAP_SHAPE'],
  // Only a module whose types all erase (`export {};`, as types.js is) may map nothing.
  ['no mappings for executable code', (map) => (map.mappings = ''), 'UPSTREAM_MAP_UNMAPPED'],
  [
    'a URL source',
    (map) => (map.sources = ['https://example.invalid/index.ts']),
    'MAP_SOURCE_PATH',
  ],
  ['an absolute source', (map) => (map.sources = ['/index.ts']), 'MAP_SOURCE_PATH'],
  ['a backslash source', (map) => (map.sources = ['..\\src\\index.ts']), 'MAP_SOURCE_PATH'],
  [
    'an escaping source',
    (map) => (map.sources = ['../../../../outside.ts']),
    'MAP_SOURCE_NOT_ORIGINAL',
  ],
  [
    'another package',
    (map) => (map.sources = ['../../shared/src/index.ts']),
    'MAP_SOURCE_NOT_ORIGINAL',
  ],
  ['a declaration', (map) => (map.sources = ['../src/index.d.ts']), 'MAP_SOURCE_NOT_ORIGINAL'],
  ['compiled JS', (map) => (map.sources = ['index.js']), 'MAP_SOURCE_NOT_ORIGINAL'],
  [
    'a JS file under the source root',
    (map) => (map.sources = ['../src/index.js']),
    'MAP_SOURCE_NOT_ORIGINAL',
  ],
  ['a missing source', (map) => (map.sources = ['../src/missing.ts']), 'MAP_SOURCE_MISSING'],
  [
    'more sources than the bound',
    (map) => (map.sources = Array.from({ length: 4097 }, (_, i) => `../src/s${i}.ts`)),
    'UPSTREAM_MAP_SHAPE',
  ],
]) {
  test(`refuses an upstream map with ${label}`, async () => {
    const candidate = await fixture();
    editJson(join(candidate.core, 'dist', 'index.js.map'), change);
    refusesBeforeWriting(candidate, code);
  });
}

test('refuses an upstream map source that exists but is not a file', async () => {
  const candidate = await fixture();
  mkdirSync(join(candidate.core, 'src', 'dir.ts'));
  editJson(
    join(candidate.core, 'dist', 'index.js.map'),
    (map) => (map.sources = ['../src/dir.ts']),
  );
  refusesBeforeWriting(candidate, 'MAP_SOURCE_MISSING');
});

test('refuses an unparsable upstream map and an inexact upstream map link', async () => {
  const unparsable = await fixture();
  writeFileSync(join(unparsable.core, 'dist', 'index.js.map'), '{');
  refusesBeforeWriting(unparsable, 'MALFORMED_JSON');
  for (const change of [
    (js) => js.slice(0, -mapTrailer('index.js').length),
    (js) => `${js}\n`,
    (js) => js.replace(mapTrailer('index.js'), mapTrailer('other.js')),
    (js) => `// sourceMappingURL in a comment\n${js}`,
  ]) {
    const candidate = await fixture();
    const path = join(candidate.core, 'dist', 'index.js');
    writeFileSync(path, change(readFileSync(path, 'utf8')));
    refusesBeforeWriting(candidate, 'UPSTREAM_MAP_LINK');
  }
});

test('accepts empty upstream mappings only for exactly the JS tsc emits for erased types', async () => {
  // `export {};` followed by executable code is not a module whose types all erase.
  const candidate = await fixture();
  writeFileSync(
    join(candidate.core, 'dist', 'index.js'),
    `export {};\nconsole.log(1);\n${mapTrailer('index.js')}`,
  );
  editJson(join(candidate.core, 'dist', 'index.js.map'), (map) => (map.mappings = ''));
  refusesBeforeWriting(candidate, 'UPSTREAM_MAP_UNMAPPED');
});

test('refuses final maps that embed sources, lose coverage or carry unreviewed fields', async () => {
  refusesBeforeWriting(await fixture({ sourcesContent: true }), 'EMBEDDED_SOURCES');
  for (const [change, code] of [
    [(map) => map.sources.pop(), 'MAP_SOURCE_COVERAGE'],
    [(map) => map.sources.push('../src/lazy.ts'), 'MAP_SOURCE_COVERAGE'],
    [(map) => map.sources.push(map.sources[0]), 'MAP_SOURCE_DUPLICATE'],
    [(map) => (map.x_google_ignoreList = []), 'MAP_SHAPE'],
    [(map) => (map.sections = []), 'MAP_SHAPE'],
    [(map) => (map.sourceRoot = 'src'), 'MAP_SHAPE'],
    [(map) => (map.file = 'other.js'), 'MAP_SHAPE'],
    [(map) => (map.mappings = ''), 'MAP_SHAPE'],
    [(map) => (map.version = 2), 'MAP_SHAPE'],
    [(map) => (map.mappings = 'AAAA!'), 'MAP_SHAPE'],
    [(map) => (map.names = [1]), 'MAP_SHAPE'],
    [
      (map) => (map.sources = Array.from({ length: 4097 }, (_, i) => `../src/s${i}.ts`)),
      'MAP_SHAPE',
    ],
    [(map) => (map.names = Array.from({ length: 1_000_001 }, () => '')), 'MAP_SHAPE'],
    [(map) => (map.sources = ['https://example.invalid/a.ts']), 'MAP_SOURCE_PATH'],
  ]) {
    const candidate = await fixture();
    editJson(join(candidate.dist, 'index.js.map'), change);
    refusesBeforeWriting(candidate, code);
  }
  // A facade's map stays empty in every field: sources, mappings and names each refuse alone.
  for (const change of [
    (map) => (map.sources = ['../src/facade.ts']),
    (map) => (map.mappings = 'AAAA'),
    (map) => (map.names = ['x']),
  ]) {
    const candidate = await fixture();
    editJson(join(candidate.dist, `${facadeNames(candidate)[0]}.map`), change);
    refusesBeforeWriting(candidate, 'MAP_SHAPE');
  }
});

test('removes only the exact terminal trailer that tsup appended after esbuild sized the output', async () => {
  for (const change of [
    (js) => js.slice(0, -mapTrailer('index.js').length),
    (js) => `${js}\n`,
    (js) => js.replace(mapTrailer('index.js'), mapTrailer('chunk.js')),
    (js) => `${js}${mapTrailer('index.js')}`,
  ]) {
    const candidate = await fixture();
    const path = join(candidate.dist, 'index.js');
    writeFileSync(path, change(readFileSync(path, 'utf8')));
    refusesBeforeWriting(candidate, 'FINAL_MAP_LINK');
  }
  const candidate = await fixture();
  const path = join(candidate.dist, 'index.js');
  writeFileSync(
    path,
    readFileSync(path, 'utf8').replace(mapTrailer('index.js'), `;${mapTrailer('index.js')}`),
  );
  refusesBeforeWriting(candidate, 'TRAILER_BYTES');
});

test('accounts for every emitted file and every consumed input', async () => {
  const extra = await fixture();
  writeFileSync(join(extra.dist, 'notes.txt'), 'x');
  refusesBeforeWriting(extra, 'OUTPUT_INVENTORY');
  const directory = await fixture();
  mkdirSync(join(directory.dist, 'nested'));
  refusesBeforeWriting(directory, 'OUTPUT_INVENTORY');
  const missing = await fixture();
  rmSync(join(missing.dist, 'index.js.map'));
  refusesBeforeWriting(missing, 'OUTPUT_INVENTORY');
  const unpaired = await fixture();
  editJson(join(unpaired.dist, 'metafile-esm.json'), (metafile) => {
    delete metafile.outputs['dist/index.js.map'];
  });
  refusesBeforeWriting(unpaired, 'MAP_PAIRING');
  // Exactly 256 runtime outputs pass the bound (and then lack the last one's map entry); 257 refuse.
  for (const [total, code] of [
    [257, 'OUTPUT_INVENTORY'],
    [256, 'MAP_PAIRING'],
  ]) {
    const crowded = await fixture();
    editJson(join(crowded.dist, 'metafile-esm.json'), (metafile) => {
      const runtime = Object.keys(metafile.outputs).filter((key) => !key.endsWith('.map'));
      const extra = { imports: [], exports: [], inputs: {}, bytes: 1 };
      for (let i = 0; i < total - runtime.length; i += 1) {
        metafile.outputs[`dist/extra${i}.js`] = extra;
        if (i < total - runtime.length - 1) metafile.outputs[`dist/extra${i}.js.map`] = extra;
      }
    });
    refusesBeforeWriting(crowded, code);
  }
  const unsized = await fixture();
  editJson(join(unsized.dist, 'metafile-esm.json'), (metafile) => {
    const contribution = Object.values(metafile.outputs['dist/index.js'].inputs)[0];
    delete contribution.bytesInOutput;
  });
  refusesBeforeWriting(unsized, 'METAFILE_SHAPE');
  const foreign = await fixture();
  editJson(join(foreign.dist, 'metafile-esm.json'), (metafile) => {
    metafile.inputs['../../node_modules/left-pad/index.js'] = {
      bytes: 1,
      imports: [],
      format: 'esm',
    };
  });
  refusesBeforeWriting(foreign, 'UNSUPPORTED_INPUT');
  // Only the five inlined engine packages' canonical compiled JS and the CLI's own TypeScript are
  // supported inputs, even where a non-canonical spelling names a real compiled file.
  for (const input of [
    '../../packages/ui/dist/x.js',
    'src/types.d.ts',
    'src/x.js',
    '../../packages/core/dist/../dist/index.js',
    'src/../../../packages/core/dist/index.js',
    'x/../../packages/core/dist/index.js',
  ]) {
    const unsupported = await fixture();
    write(join(unsupported.cli, 'src', 'x.js'), 'export {};\n');
    editJson(join(unsupported.dist, 'metafile-esm.json'), (metafile) => {
      metafile.inputs[input] = { bytes: 1, imports: [], format: 'esm' };
    });
    refusesBeforeWriting(unsupported, 'UNSUPPORTED_INPUT');
  }
  // An input contributing bytes to an output must be one of the metafile's inputs.
  const ghost = await fixture();
  editJson(join(ghost.dist, 'metafile-esm.json'), (metafile) => {
    metafile.outputs['dist/index.js'].inputs['src/ghost.ts'] = { bytesInOutput: 1 };
  });
  refusesBeforeWriting(ghost, 'UNSUPPORTED_INPUT');
  // A build with no runtime output refuses before anything is written.
  const empty = await fixture();
  for (const name of readdirSync(empty.dist)) {
    if (name !== 'metafile-esm.json') rmSync(join(empty.dist, name));
  }
  editJson(join(empty.dist, 'metafile-esm.json'), (metafile) => (metafile.outputs = {}));
  refusesBeforeWriting(empty, 'OUTPUT_INVENTORY');
  if (posixModes) {
    const linked = await fixture();
    symlinkSync(join(linked.dist, 'index.js'), join(linked.dist, 'alias.js'));
    refusesBeforeWriting(linked, 'OUTPUT_INVENTORY');
    // A link standing in for an expected output has the right name but is not an ordinary file.
    const replaced = await fixture();
    const map = join(replaced.dist, 'index.js.map');
    writeFileSync(join(replaced.root, 'elsewhere.map'), readFileSync(map));
    rmSync(map);
    symlinkSync(join(replaced.root, 'elsewhere.map'), map);
    refusesBeforeWriting(replaced, 'OUTPUT_INVENTORY');
  }
});

test('refuses an orphan map entry and validates the upstream map of a zero-byte input', async () => {
  const orphan = await fixture();
  editJson(join(orphan.dist, 'metafile-esm.json'), (metafile) => {
    metafile.outputs['dist/orphan.js.map'] = { imports: [], exports: [], inputs: {}, bytes: 1 };
  });
  refusesBeforeWriting(orphan, 'MAP_PAIRING');
  // A runtime output whose own map entry was swapped for another keeps the entry count even.
  const swapped = await fixture();
  editJson(join(swapped.dist, 'metafile-esm.json'), (metafile) => {
    metafile.outputs['dist/orphan.js.map'] = metafile.outputs['dist/index.js.map'];
    delete metafile.outputs['dist/index.js.map'];
  });
  refusesBeforeWriting(swapped, 'MAP_PAIRING');
  // A runtime output must be a flat dist/<name>.js, even when its basename matches the inventory.
  const nested = await fixture();
  editJson(join(nested.dist, 'metafile-esm.json'), (metafile) => {
    const path = Object.keys(metafile.outputs).find(
      (key) => key.endsWith('.js') && key !== 'dist/index.js',
    );
    const moved = `dist/x/../${basename(path)}`;
    metafile.outputs[moved] = metafile.outputs[path];
    metafile.outputs[`${moved}.map`] = metafile.outputs[`${path}.map`];
    delete metafile.outputs[path];
    delete metafile.outputs[`${path}.map`];
  });
  refusesBeforeWriting(nested, 'OUTPUT_INVENTORY');
  // types.js contributes no byte to any output, yet its map is a consumed upstream map.
  const zero = await fixture();
  editJson(join(zero.core, 'dist', 'types.js.map'), (map) => (map.sourceRoot = 'src'));
  refusesBeforeWriting(zero, 'UPSTREAM_MAP_SHAPE');
});

test('a source root is a whole directory: a sibling that only shares its prefix is not original', async () => {
  // An upstream map naming packages/core/srcxx and a final map naming apps/cli/srcxx, both existing.
  const upstream = await fixture();
  write(join(upstream.core, 'srcxx', 'index.ts'), 'export const x = 1;\n');
  editJson(
    join(upstream.core, 'dist', 'index.js.map'),
    (map) => (map.sources = ['../srcxx/index.ts']),
  );
  refusesBeforeWriting(upstream, 'MAP_SOURCE_NOT_ORIGINAL');
  const final = await fixture();
  write(join(final.cli, 'srcxx', 'x.ts'), 'export const x = 1;\n');
  editJson(join(final.dist, 'index.js.map'), (map) => (map.sources = ['../srcxx/x.ts']));
  refusesBeforeWriting(final, 'MAP_SOURCE_NOT_ORIGINAL');
});

test('refuses a metafile whose records have the wrong type', async () => {
  for (const change of [
    (metafile) => delete metafile.outputs,
    (metafile) => delete metafile.inputs,
    (metafile) => (metafile.outputs = []),
    (metafile) => (metafile.inputs = []),
    (metafile) => (metafile.outputs['dist/index.js'] = null),
    (metafile) => delete metafile.outputs['dist/index.js'].inputs,
    (metafile) => (metafile.outputs['dist/index.js'].inputs = []),
    (metafile) => (metafile.outputs['dist/index.js'].bytes = '12'),
    (metafile) => {
      const inputs = metafile.outputs['dist/index.js'].inputs;
      inputs[Object.keys(inputs)[0]] = null;
    },
  ]) {
    const candidate = await fixture();
    editJson(join(candidate.dist, 'metafile-esm.json'), change);
    refusesBeforeWriting(candidate, 'METAFILE_SHAPE');
  }
  const absent = await fixture();
  writeFileSync(join(absent.dist, 'metafile-esm.json'), 'null');
  refusesBeforeWriting(absent, 'METAFILE_SHAPE');
});

test('reads a metafile, an upstream map or a final map of exactly its byte bound, and no more', async () => {
  // Valid JSON padded to each bound, so only the bound decides.
  for (const [path, bound] of [
    [(candidate) => join(candidate.dist, 'metafile-esm.json'), 4 * 1024 * 1024],
    [(candidate) => join(candidate.core, 'dist', 'index.js.map'), 4 * 1024 * 1024],
    [(candidate) => join(candidate.dist, 'index.js.map'), 16 * 1024 * 1024],
  ]) {
    for (const extra of [0, 1]) {
      const candidate = await fixture();
      const file = path(candidate);
      const text = readFileSync(file, 'utf8');
      writeFileSync(file, text + ' '.repeat(bound - Buffer.byteLength(text) + extra));
      if (extra === 0)
        finalizeCandidate({ repository: candidate.root, staging: candidate.staging });
      else refusesBeforeWriting(candidate, 'UNREADABLE_FILE');
    }
  }
  // Final and upstream JS over the JS bound.
  for (const path of [
    (candidate) => join(candidate.dist, 'index.js'),
    (candidate) => join(candidate.core, 'dist', 'index.js'),
  ]) {
    const candidate = await fixture();
    const file = path(candidate);
    writeFileSync(file, ' '.repeat(8 * 1024 * 1024) + readFileSync(file, 'utf8'));
    refusesBeforeWriting(candidate, 'UNREADABLE_FILE');
  }
});

test('decodes JS and maps strictly: no byte-order mark is removed or admitted, no invalid UTF-8', async () => {
  const bom = Buffer.from([0xef, 0xbb, 0xbf]);
  // The leading mark would change the public bytes, so the recorded size no longer matches.
  const js = await fixture();
  writeFileSync(
    join(js.dist, 'index.js'),
    Buffer.concat([bom, readFileSync(join(js.dist, 'index.js'))]),
  );
  refusesBeforeWriting(js, 'TRAILER_BYTES');
  const map = await fixture();
  writeFileSync(
    join(map.dist, 'index.js.map'),
    Buffer.concat([bom, readFileSync(join(map.dist, 'index.js.map'))]),
  );
  refusesBeforeWriting(map, 'MALFORMED_JSON');
  const invalidMap = await fixture();
  const text = readFileSync(join(invalidMap.dist, 'index.js.map'), 'utf8');
  writeFileSync(
    join(invalidMap.dist, 'index.js.map'),
    Buffer.concat([Buffer.from(`${text.slice(0, -1)},"file":"`), Buffer.from([0xff, 0x22, 0x7d])]),
  );
  refusesBeforeWriting(invalidMap, 'MALFORMED_JSON');
  const invalidUpstream = await fixture();
  const upstream = join(invalidUpstream.core, 'dist', 'index.js');
  writeFileSync(
    upstream,
    Buffer.concat([Buffer.from([0x2f, 0x2f, 0xff, 0x0a]), readFileSync(upstream)]),
  );
  refusesBeforeWriting(invalidUpstream, 'UNREADABLE_FILE');
});

test('refuses upstream and final maps whose fields have the wrong type', async () => {
  for (const change of [
    (map) => (map.mappings = 1234),
    (map) => (map.names = 'x'),
    (map) => (map.names = {}),
    (map) => (map.sources = 'x'),
    (map) => (map.sources = {}),
  ]) {
    const upstream = await fixture();
    editJson(join(upstream.core, 'dist', 'index.js.map'), change);
    refusesBeforeWriting(upstream, 'UPSTREAM_MAP_SHAPE');
    const final = await fixture();
    editJson(join(final.dist, 'index.js.map'), change);
    refusesBeforeWriting(final, 'MAP_SHAPE');
  }
  const upstream = await fixture();
  writeFileSync(join(upstream.core, 'dist', 'index.js.map'), 'null');
  refusesBeforeWriting(upstream, 'UPSTREAM_MAP_SHAPE');
  const final = await fixture();
  writeFileSync(join(final.dist, 'index.js.map'), 'null');
  refusesBeforeWriting(final, 'MAP_SHAPE');
  if (posixModes) {
    // A link standing in for an upstream map is not one.
    const linked = await fixture();
    const map = join(linked.core, 'dist', 'index.js.map');
    writeFileSync(join(linked.root, 'elsewhere.map'), readFileSync(map));
    rmSync(map);
    symlinkSync(join(linked.root, 'elsewhere.map'), map);
    refusesBeforeWriting(linked, 'UPSTREAM_MAP_MISSING');
  }
});

test('a map source must be a plain path of at most 1024 characters to an original file', async () => {
  for (const source of [
    '../src/index%2Ets',
    '../src/index.ts?x',
    '../src/index.ts#x',
    '../src/in\u0001dex.ts',
    '',
    `../src/${'a/'.repeat(510)}x.ts`,
    1,
    null,
    ['../src/index.ts'],
  ]) {
    const upstream = await fixture();
    editJson(join(upstream.core, 'dist', 'index.js.map'), (map) => (map.sources = [source]));
    refusesBeforeWriting(upstream, 'MAP_SOURCE_PATH');
    if (typeof source !== 'string') {
      const final = await fixture();
      editJson(join(final.dist, 'index.js.map'), (map) => (map.sources[0] = source));
      refusesBeforeWriting(final, 'MAP_SOURCE_PATH');
    }
  }
  // A source of exactly 1024 characters passes the path check and is then looked up.
  const bounded = await fixture();
  const longest = `../src/${'a/'.repeat(506)}xy.ts`;
  assert.equal(longest.length, 1024);
  editJson(join(bounded.core, 'dist', 'index.js.map'), (map) => (map.sources = [longest]));
  refusesBeforeWriting(bounded, 'MAP_SOURCE_MISSING');
  // One character more is refused as a path, before any lookup.
  const over = await fixture();
  const tooLong = `../src/${'a/'.repeat(507)}x.ts`;
  assert.equal(tooLong.length, 1025);
  editJson(join(over.core, 'dist', 'index.js.map'), (map) => (map.sources = [tooLong]));
  refusesBeforeWriting(over, 'MAP_SOURCE_PATH');
  // A source under a dot directory is not original TypeScript, even when the file exists.
  const dotted = await fixture();
  write(join(dotted.core, 'src', '.hidden', 'x.ts'), 'export const x = 1;\n');
  editJson(
    join(dotted.core, 'dist', 'index.js.map'),
    (map) => (map.sources = ['../src/.hidden/x.ts']),
  );
  refusesBeforeWriting(dotted, 'MAP_SOURCE_NOT_ORIGINAL');
  if (posixModes) {
    // A link to TypeScript elsewhere is not an original source file.
    const linked = await fixture();
    writeFileSync(join(linked.root, 'real.ts'), 'export const x = 1;\n');
    symlinkSync(join(linked.root, 'real.ts'), join(linked.core, 'src', 'linked.ts'));
    editJson(
      join(linked.core, 'dist', 'index.js.map'),
      (map) => (map.sources = ['../src/linked.ts']),
    );
    refusesBeforeWriting(linked, 'MAP_SOURCE_MISSING');
  }
});

/** Base64 VLQ for one signed value, as a source map writer encodes it. */
function vlq(value) {
  const digits = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let rest = value < 0 ? -value * 2 + 1 : value * 2;
  let out = '';
  do {
    let digit = rest % 32;
    rest = Math.floor(rest / 32);
    if (rest > 0) digit += 32;
    out += digits[digit];
  } while (rest > 0);
  return out;
}

test('refuses mappings that are malformed or point outside their texts, upstream and final', async () => {
  // Each mapping string passes the character check; only strict decoding or a range check refuses it.
  const pastLastLine = `AAAA;${';'.repeat(5000)}AAAA`;
  for (const [label, mappings, code] of [
    ['a truncated value', 'AAAg', 'MAPPINGS'],
    ['a two-field segment', 'AA', 'MAPPINGS'],
    ['a source index past the sources', `A${vlq(1)}AA`, 'MAPPINGS'],
    ['an empty segment', 'AAAA,,CAAC', 'MAPPINGS'],
    ['a generated column that goes back', 'EAAA,DAAC', 'MAPPINGS'],
    ['an original line past the source', `AA${vlq(100000)}A`, 'RANGE'],
    ['an original column past its line', `AAA${vlq(100000)}`, 'RANGE'],
    ['a generated line past the text', pastLastLine, 'RANGE'],
    ['a generated column past its line', `${vlq(100000)}AAA`, 'RANGE'],
  ]) {
    const upstream = await fixture();
    editJson(join(upstream.core, 'dist', 'index.js.map'), (map) => (map.mappings = mappings));
    const upstreamError = refusal(upstream);
    assert.equal(upstreamError.code, `UPSTREAM_MAP_${code}`, `upstream ${label}`);
    assert.equal(
      upstreamError.message,
      `CLI candidate finalization refused: UPSTREAM_MAP_${code} (packages/core/dist/index.js.map)`,
    );
    const final = await fixture();
    editJson(join(final.dist, 'index.js.map'), (map) => (map.mappings = mappings));
    refusesBeforeWriting(final, `MAP_${code}`);
  }
});

/** Encode absolute segments ([column] or [column, source, line, column, name?]) per generated line. */
function encode(lines) {
  let source = 0;
  let line = 0;
  let column = 0;
  let name = 0;
  return lines
    .map((segments) => {
      let generated = 0;
      return segments
        .map((segment) => {
          let out = vlq(segment[0] - generated);
          generated = segment[0];
          if (segment.length >= 4) {
            out += vlq(segment[1] - source) + vlq(segment[2] - line) + vlq(segment[3] - column);
            [source, line, column] = [segment[1], segment[2], segment[3]];
          }
          if (segment.length === 5) {
            out += vlq(segment[4] - name);
            name = segment[4];
          }
          return out;
        })
        .join(',');
    })
    .join(';');
}

test('refuses a name past the names, NaN padding and positions one past their texts', async () => {
  const upstreamMap = (candidate) => join(candidate.core, 'dist', 'index.js.map');
  const finalMap = (candidate) => join(candidate.dist, 'index.js.map');
  // A name index one past the names: upstream, which records none, and final.
  const unnamed = await fixture();
  editJson(upstreamMap(unnamed), (map) => {
    assert.deepEqual(map.names, []);
    map.mappings = 'AAAAA';
  });
  assert.equal(refusal(unnamed).code, 'UPSTREAM_MAP_MAPPINGS');
  const named = await fixture();
  let names = 0;
  editJson(finalMap(named), (map) => {
    names = map.names.length;
    map.mappings = `AAAA${vlq(names)}`;
  });
  assert.ok(names > 0);
  refusesBeforeWriting(named, 'MAP_MAPPINGS');
  // Zero-payload padding that would decode NaN: an upstream name index, and a final generated
  // column followed by a segment far past its line, which a NaN column would hide.
  const padding = `${'g'.repeat(205)}A`;
  const paddedUpstream = await fixture();
  editJson(upstreamMap(paddedUpstream), (map) => (map.mappings = `AAAA${padding}`));
  assert.equal(refusal(paddedUpstream).code, 'UPSTREAM_MAP_MAPPINGS');
  const paddedFinal = await fixture();
  editJson(finalMap(paddedFinal), (map) => (map.mappings = `${padding}AAA,${vlq(100000)}`));
  refusesBeforeWriting(paddedFinal, 'MAP_MAPPINGS');
  // The final text is measured without the stripped trailer: the finalized index.js ends with a
  // newline, so column 1 of its empty last line is past it.
  const trailer = await fixture();
  editJson(finalMap(trailer), (map) => {
    const code = trailer.emitted['index.js'];
    assert.ok(code.endsWith('\n'));
    map.mappings += `${';'.repeat(code.split('\n').length - map.mappings.split(';').length)}C`;
  });
  refusesBeforeWriting(trailer, 'MAP_RANGE');
  // A segment one line past the generated text, final and upstream.
  const pastFinal = await fixture();
  editJson(finalMap(pastFinal), (map) => {
    const lines = pastFinal.emitted['index.js'].split('\n').length;
    map.mappings += `${';'.repeat(lines - map.mappings.split(';').length + 1)}A`;
  });
  refusesBeforeWriting(pastFinal, 'MAP_RANGE');
  const pastUpstream = await fixture();
  const js = readFileSync(join(pastUpstream.core, 'dist', 'index.js'), 'utf8');
  editJson(upstreamMap(pastUpstream), (map) => {
    map.mappings += `${';'.repeat(js.split('\n').length - map.mappings.split(';').length + 1)}A`;
  });
  assert.equal(refusal(pastUpstream).code, 'UPSTREAM_MAP_RANGE');
  // An original line one past its source, and a column one past its line's end.
  const source = readFileSync(join(pastUpstream.core, 'src', 'index.ts'), 'utf8').split('\n');
  for (const mappings of [`AA${vlq(source.length)}A`, `AAA${vlq(source[0].length + 1)}`]) {
    const candidate = await fixture();
    editJson(upstreamMap(candidate), (map) => (map.mappings = mappings));
    assert.equal(refusal(candidate).code, 'UPSTREAM_MAP_RANGE', mappings);
  }
});

test('checks each original position against its own source, upstream and final', async () => {
  // The .tsx fixture bundles index.ts and the one-line view.tsx into index.js: two sources.
  const invalid = await fixture({ tsx: true });
  let view = -1;
  editJson(join(invalid.dist, 'index.js.map'), (map) => {
    assert.equal(map.sources.length, 2);
    view = map.sources.findIndex((source) => source.endsWith('view.tsx'));
    // Line 5 exists in index.ts but not in view.tsx.
    map.mappings = encode([[], [[0, view, 5, 0]]]);
  });
  assert.ok(view >= 0);
  refusesBeforeWriting(invalid, 'MAP_RANGE');
  // The last line of index.ts and the caret end of view.tsx's only line are inside their own source.
  const valid = await fixture({ tsx: true });
  editJson(join(valid.dist, 'index.js.map'), (map) => {
    const index = map.sources.findIndex((source) => source.endsWith('index.ts'));
    const indexLines = readFileSync(join(valid.cli, 'src', 'index.ts'), 'utf8').split('\n');
    const viewLines = readFileSync(join(valid.cli, 'src', 'view.tsx'), 'utf8').split('\n');
    assert.ok(indexLines.length > viewLines.length + 2);
    map.mappings = encode([
      [],
      [
        [0, index, indexLines.length - 2, indexLines[indexLines.length - 2].length],
        [1, 1 - index, 0, viewLines[0].length],
      ],
    ]);
  });
  finalizeCandidate({ repository: valid.root, staging: valid.staging });
  // An upstream map with two sources: column 25 of the first line is inside index.ts, not types.ts.
  const upstream = await fixture();
  const types = readFileSync(join(upstream.core, 'src', 'types.ts'), 'utf8').split('\n');
  const index = readFileSync(join(upstream.core, 'src', 'index.ts'), 'utf8').split('\n');
  assert.ok(types[0].length < 25 && index[0].length >= 25);
  editJson(join(upstream.core, 'dist', 'index.js.map'), (map) => {
    map.sources = ['../src/index.ts', '../src/types.ts'];
    map.mappings = encode([[[0, 1, 0, 25]]]);
  });
  assert.equal(refusal(upstream).code, 'UPSTREAM_MAP_RANGE');
});

test('admits original .tsx CLI sources', async () => {
  const candidate = await fixture({ tsx: true });
  finalizeCandidate({ repository: candidate.root, staging: candidate.staging });
  const map = JSON.parse(readFileSync(join(candidate.staging, 'maps', 'index.js.map'), 'utf8'));
  assert.ok(map.sources.includes('apps/cli/src/view.tsx'), JSON.stringify(map.sources));
});

test('a refusal names at most a validated repository-relative subject, never a host path', async () => {
  const input = (path) => (candidate) =>
    editJson(join(candidate.dist, 'metafile-esm.json'), (metafile) => {
      metafile.inputs[typeof path === 'function' ? path(candidate) : path] = {
        bytes: 1,
        imports: [],
        format: 'esm',
      };
    });
  const upstreamMap = (candidate) => join(candidate.core, 'dist', 'index.js.map');
  const finalMap = (candidate) => join(candidate.dist, 'index.js.map');
  for (const [change, code, subject] of [
    [(c) => rmSync(upstreamMap(c)), 'UPSTREAM_MAP_MISSING', 'packages/core/dist/index.js'],
    [
      (c) => editJson(upstreamMap(c), (map) => (map.version = 2)),
      'UPSTREAM_MAP_SHAPE',
      'packages/core/dist/index.js.map',
    ],
    [
      (c) => editJson(upstreamMap(c), (map) => (map.sources = ['../src/missing.ts'])),
      'MAP_SOURCE_MISSING',
      'packages/core/dist/index.js.map',
    ],
    [
      (c) => editJson(upstreamMap(c), (map) => (map.sources = [`${c.root}/x.ts`])),
      'MAP_SOURCE_PATH',
      'packages/core/dist/index.js.map',
    ],
    [
      (c) => writeFileSync(upstreamMap(c), '{'),
      'MALFORMED_JSON',
      'packages/core/dist/index.js.map',
    ],
    [
      (c) => writeFileSync(upstreamMap(c), ' '.repeat(4 * 1024 * 1024 + 1)),
      'UNREADABLE_FILE',
      'packages/core/dist/index.js.map',
    ],
    [
      (c) => rmSync(join(c.core, 'dist', 'types.js')),
      'UNREADABLE_FILE',
      'packages/core/dist/types.js',
    ],
    [
      (c) => editJson(finalMap(c), (map) => (map.version = 2)),
      'MAP_SHAPE',
      'apps/cli/dist/index.js.map',
    ],
    [
      (c) => writeFileSync(finalMap(c), ' '.repeat(16 * 1024 * 1024 + 1)),
      'UNREADABLE_FILE',
      'apps/cli/dist/index.js.map',
    ],
    [
      (c) => writeFileSync(join(c.dist, 'index.js'), `${c.emitted['index.js']}\n`),
      'FINAL_MAP_LINK',
      'apps/cli/dist/index.js',
    ],
    [(c) => writeFileSync(join(c.dist, 'metafile-esm.json'), '{'), 'MALFORMED_JSON', 'metafile'],
    [input('src/missing.ts'), 'MAP_SOURCE_MISSING', 'apps/cli/src/missing.ts'],
    [input('../../node_modules/x/index.js'), 'UNSUPPORTED_INPUT', 'node_modules/x/index.js'],
    [
      (c) =>
        editJson(join(c.dist, 'metafile-esm.json'), (metafile) => {
          metafile.outputs['dist/index.js'].inputs['src/ghost.ts'] = { bytesInOutput: 1 };
        }),
      'UNSUPPORTED_INPUT',
      'apps/cli/src/ghost.ts',
    ],
    // Metafile strings that escape the repository, are absolute or are not plain paths: no subject.
    [input(`${'../'.repeat(12)}private-notes.js`), 'UNSUPPORTED_INPUT', undefined],
    [input((c) => `../../..${c.root}/private-notes.js`), 'UNSUPPORTED_INPUT', undefined],
    [input((c) => `${c.root}/private-notes.js`), 'UNSUPPORTED_INPUT', undefined],
    [input('../../node_modules/x y/index.js'), 'UNSUPPORTED_INPUT', undefined],
    [input(`../../${'x'.repeat(200)}.js`), 'UNSUPPORTED_INPUT', undefined],
    [
      (c) =>
        editJson(join(c.dist, 'metafile-esm.json'), (metafile) => {
          const extra = { imports: [], exports: [], inputs: {}, bytes: 1 };
          metafile.outputs[`${c.root}/x.js`] = extra;
          metafile.outputs[`${c.root}/x.js.map`] = extra;
        }),
      'OUTPUT_INVENTORY',
      undefined,
    ],
  ]) {
    const candidate = await fixture();
    change(candidate);
    const error = refusal(candidate);
    assert.ok(error instanceof CandidateFinalizationError, `${code}: ${error}`);
    assert.equal(
      error.message,
      `CLI candidate finalization refused: ${code}` +
        (subject === undefined ? '' : ` (${subject})`),
    );
    assert.equal(error.message.includes(scratch), false);
  }
});

test('requires an empty private staging directory outside the candidate', async (t) => {
  const candidate = await fixture();
  for (const [staging, code] of [
    ['relative-staging', 'STAGING_PATH'],
    [join(scratch, 'absent-staging'), 'STAGING_PATH'],
    [join(candidate.root, 'apps'), 'STAGING_PATH'],
    [scratch, 'STAGING_PATH'],
    [undefined, 'STAGING_PATH'],
    [join(candidate.root, 'apps', 'cli', 'package.json'), 'STAGING_PATH'],
  ]) {
    assert.throws(
      () => finalizeCandidate({ repository: candidate.root, staging }),
      (error) => error instanceof CandidateFinalizationError && error.code === code,
    );
  }
  writeFileSync(join(candidate.staging, 'left-over'), 'x');
  refusesBeforeWritingIgnoringStaging(candidate, 'STAGING_NOT_EMPTY');
  rmSync(join(candidate.staging, 'left-over'));
  if (posixModes) {
    // A file outside the candidate is not a directory, however private its mode.
    const file = join(scratch, `staging-file-${count}`);
    writeFileSync(file, '');
    chmodSync(file, 0o700);
    assert.throws(
      () => finalizeCandidate({ repository: candidate.root, staging: file }),
      (error) => error instanceof CandidateFinalizationError && error.code === 'STAGING_PATH',
    );
    for (const mode of [0o755, 0o500]) {
      chmodSync(candidate.staging, mode);
      try {
        refusesBeforeWriting(candidate, 'STAGING_NOT_PRIVATE');
      } finally {
        chmodSync(candidate.staging, 0o700);
      }
    }
    // An owner-only directory another account owns refuses too, before anything is written.
    const realUid = process.getuid();
    const uid = t.mock.method(process, 'getuid', () => realUid + 1);
    try {
      refusesBeforeWriting(candidate, 'STAGING_NOT_PRIVATE');
    } finally {
      uid.mock.restore();
    }
    const link = join(scratch, `staging-link-${count}`);
    symlinkSync(candidate.staging, link);
    assert.throws(
      () => finalizeCandidate({ repository: candidate.root, staging: link }),
      (error) => error instanceof CandidateFinalizationError && error.code === 'STAGING_PATH',
    );
    // A real owner-only directory inside the candidate, named through a linked parent outside it.
    const inside = join(candidate.cli, 'private');
    mkdirSync(inside, { mode: 0o700 });
    chmodSync(inside, 0o700);
    const alias = join(scratch, `alias-parent-${count}`);
    symlinkSync(candidate.cli, alias);
    assert.throws(
      () => finalizeCandidate({ repository: candidate.root, staging: join(alias, 'private') }),
      (error) => error instanceof CandidateFinalizationError && error.code === 'STAGING_PATH',
    );
    // The same real directory refuses when the repository itself is named through a link.
    const aliasRoot = join(scratch, `alias-root-${count}`);
    symlinkSync(candidate.root, aliasRoot);
    assert.throws(
      () => finalizeCandidate({ repository: aliasRoot, staging: inside }),
      (error) => error instanceof CandidateFinalizationError && error.code === 'STAGING_PATH',
    );
    rmSync(inside, { recursive: true });
    // A child whose name merely starts with two dots is inside the candidate.
    const dotted = join(candidate.root, '..private');
    mkdirSync(dotted, { mode: 0o700 });
    chmodSync(dotted, 0o700);
    assert.throws(
      () => finalizeCandidate({ repository: candidate.root, staging: dotted }),
      (error) => error instanceof CandidateFinalizationError && error.code === 'STAGING_PATH',
    );
    rmSync(dotted, { recursive: true });
    // Staging must be named canonically even outside the candidate.
    const outside = join(scratch, `outside-staging-${count}`);
    mkdirSync(outside, { mode: 0o700 });
    chmodSync(outside, 0o700);
    const outsideAlias = join(scratch, `outside-alias-${count}`);
    symlinkSync(scratch, outsideAlias);
    assert.throws(
      () =>
        finalizeCandidate({
          repository: candidate.root,
          staging: join(outsideAlias, `outside-staging-${count}`),
        }),
      (error) => error instanceof CandidateFinalizationError && error.code === 'STAGING_PATH',
    );
  }
});

function refusesBeforeWritingIgnoringStaging(candidate, code) {
  const before = snapshot(candidate.root);
  assert.throws(
    () => finalizeCandidate({ repository: candidate.root, staging: candidate.staging }),
    (error) => error instanceof CandidateFinalizationError && error.code === code,
  );
  assert.deepEqual(snapshot(candidate.root), before);
}

test('re-checks the finite closure and the migration copy on the finalized files', async () => {
  if (posixModes) {
    const mode = await fixture();
    chmodSync(join(mode.dist, 'index.js'), 0o644);
    assert.throws(
      () => finalizeCandidate({ repository: mode.root, staging: mode.staging }),
      (error) => error instanceof BundleClosureError && error.code === 'OUTPUT_MODE',
    );
  }
  const migration = await fixture();
  writeFileSync(join(migration.cli, 'drizzle', '0000_init.sql'), 'drifted\n');
  assert.throws(
    () => finalizeCandidate({ repository: migration.root, staging: migration.staging }),
    (error) => error instanceof CandidateFinalizationError && error.code === 'MIGRATION_COPY',
  );
});

test('ordinary engine package builds stay map-free', () => {
  const root = new URL('../../', import.meta.url);
  for (const name of ['shared', 'llm', 'core', 'authoring', 'db', 'mcp']) {
    const path = fileURLToPath(new URL(`packages/${name}/tsconfig.build.json`, root));
    const read = ts.readConfigFile(path, ts.sys.readFile);
    assert.equal(read.error, undefined);
    const { options } = ts.parseJsonConfigFileContent(read.config, ts.sys, dirname(path));
    assert.equal(options.sourceMap, false, name);
    assert.equal(options.declarationMap, false, name);
    assert.notEqual(options.inlineSourceMap, true, name);
    assert.notEqual(options.inlineSources, true, name);
  }
});

test('only a named candidate CLI build emits maps, and those maps embed no sources', () => {
  // The real tsup config, compiled by tsup's own esbuild and evaluated beside a copy of the CLI
  // manifest and installation, with and without the candidate variable.
  const cli = fileURLToPath(new URL('../../apps/cli/', import.meta.url));
  const workspace = join(scratch, 'tsup-config');
  const directory = join(workspace, 'apps', 'cli');
  mkdirSync(directory, { recursive: true });
  const fingerprints = { corpusHash: 'a'.repeat(64), harnessHash: 'b'.repeat(64) };
  write(
    join(workspace, 'tools', 'reviewer-eval', 'fingerprints.mjs'),
    `export const reviewerFingerprints = () => (${JSON.stringify(fingerprints)});\n`,
  );
  for (const path of [
    'cli-package/install-compat.cjs',
    'website/install-common.cjs',
    'website/install-unix.cjs',
    'website/install-windows.cjs',
  ]) {
    write(join(workspace, 'tools', path), readFileSync(join(cli, '../../tools', path), 'utf8'));
  }
  const source = readFileSync(join(cli, 'tsup.config.ts'), 'utf8');
  writeFileSync(
    join(directory, 'config.mjs'),
    transformSync(source, { loader: 'ts', format: 'esm' }).code,
  );
  copyFileSync(join(cli, 'package.json'), join(directory, 'package.json'));
  symlinkSync(join(cli, 'node_modules'), join(directory, 'node_modules'), 'junction');
  const evaluate = (staging) => {
    const env = { ...process.env };
    delete env.RELAVIUM_CLI_CANDIDATE_STAGING;
    if (staging !== undefined) env.RELAVIUM_CLI_CANDIDATE_STAGING = staging;
    const script = `const { default: config } = await import(${JSON.stringify(
      pathToFileURL(join(directory, 'config.mjs')).href,
    )});
const options = {};
config.esbuildOptions?.(options, { format: 'esm' });
process.stdout.write(JSON.stringify({
  sourcemap: config.sourcemap,
  options,
  fingerprints: {
    corpusHash: JSON.parse(config.define.__RELAVIUM_REVIEWER_CORPUS_HASH__),
    harnessHash: JSON.parse(config.define.__RELAVIUM_REVIEWER_HARNESS_HASH__),
  },
}));`;
    const result = spawnSync(process.execPath, ['--input-type=module', '--eval', script], {
      env,
      encoding: 'utf8',
      timeout: 30_000,
    });
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  };
  assert.deepEqual(evaluate(join(scratch, 'private-staging')), {
    sourcemap: true,
    options: { sourcesContent: false },
    fingerprints,
  });
  assert.deepEqual(evaluate(undefined), { sourcemap: false, options: {}, fingerprints });
});

test('keeps exact staged and public modes whatever the umask', { skip: !posixModes }, async () => {
  const candidate = await fixture();
  // A umask that removes the owner's write bit would leave every file read-only without exact modes.
  const previous = process.umask(0o277);
  try {
    finalizeCandidate({ repository: candidate.root, staging: candidate.staging });
  } finally {
    process.umask(previous);
  }
  assert.equal(statSync(join(candidate.staging, 'maps')).mode & 0o777, 0o700);
  for (const name of ['metafile-esm.json', 'finalized.json']) {
    assert.equal(statSync(join(candidate.staging, name)).mode & 0o777, 0o600, name);
  }
  for (const name of readdirSync(join(candidate.staging, 'maps'))) {
    assert.equal(statSync(join(candidate.staging, 'maps', name)).mode & 0o777, 0o600, name);
  }
  for (const name of Object.keys(candidate.emitted)) {
    assert.equal(
      statSync(join(candidate.dist, name)).mode & 0o777,
      name === 'index.js' ? 0o755 : 0o644,
      name,
    );
  }
});

test('compares staging and the candidate by the letter case the filesystem stores', async (t) => {
  const candidate = await fixture();
  const parent = dirname(candidate.root);
  const variant = join(parent, basename(candidate.root).toUpperCase());
  if (!existsSync(variant)) {
    t.skip('case-sensitive filesystem');
    return;
  }
  const inside = join(candidate.cli, 'private');
  mkdirSync(inside, { mode: 0o700 });
  chmodSync(inside, 0o700);
  // Another letter case of a path inside the candidate is not its canonical name.
  assert.throws(
    () =>
      finalizeCandidate({
        repository: candidate.root,
        staging: join(variant, 'apps', 'cli', 'private'),
      }),
    (error) => error instanceof CandidateFinalizationError && error.code === 'STAGING_PATH',
  );
  // Nor does another letter case of the repository hide the canonical staging inside it.
  assert.throws(
    () => finalizeCandidate({ repository: variant, staging: inside }),
    (error) => error instanceof CandidateFinalizationError && error.code === 'STAGING_PATH',
  );
});
