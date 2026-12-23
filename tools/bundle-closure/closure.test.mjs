import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { BundleClosureError, checkBundleClosure } from './closure.mjs';
import { emittedInventory } from './inventory.mjs';
import { NATIVE_HELPER, NATIVE_OUTPUT_IMPORT } from '../native-fs/catalog.mjs';

// Use the exact esbuild installed behind the existing CLI tsup tool, not a new
// dependency, a copied metadata generator, or the product build. Everything is
// emitted in memory from tiny temporary source fixtures; no native/service load.
const cliRequire = createRequire(new URL('../../apps/cli/package.json', import.meta.url));
const { build } = createRequire(cliRequire.resolve('tsup/package.json'))('esbuild');
const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-emitted-closure-')));
after(() => rmSync(scratch, { recursive: true, force: true }));
mkdirSync(join(scratch, 'src'));
writeFileSync(
  join(scratch, 'src/index.ts'),
  '#!/usr/bin/env node\nimport {program} from "commander";\n' +
    'import {authority} from "./authority.js";\n' +
    'console.log(program, authority, "é", "import(\\"fake\\")");\n' +
    'export const run = () => import("./runtime.js");\n',
);
writeFileSync(join(scratch, 'src/authority.ts'), 'export const authority = new WeakMap();\n');
writeFileSync(
  join(scratch, 'src/runtime.ts'),
  'import {authority} from "./authority.js";\n' +
    'import {readFile} from "node:fs/promises";\n' +
    'export {Client} from "@modelcontextprotocol/sdk/client/index.js";\n' +
    'export const execute = () => [authority, readFile, import("./tail.js")];\n',
);
writeFileSync(
  join(scratch, 'src/tail.ts'),
  'export const sdk = () => import("@modelcontextprotocol/sdk/client/stdio.js");\n',
);

async function fixture(splitting = true, source = scratch) {
  const built = await build({
    absWorkingDir: source,
    entryPoints: { index: 'src/index.ts' },
    outdir: 'dist',
    format: 'esm',
    platform: 'node',
    target: 'node22',
    bundle: true,
    splitting,
    minify: true,
    metafile: true,
    write: false,
    external: ['commander', 'ink', '@modelcontextprotocol/sdk', '@modelcontextprotocol/sdk/*'],
  });
  const files = {};
  for (const output of built.outputFiles) {
    const path = relative(source, output.path).split(sep).join('/');
    files[path] = {
      contents: output.text,
      mode: path === 'dist/index.js' ? 0o755 : 0o644,
      kind: 'file',
    };
  }
  return {
    metafile: built.metafile,
    manifest: { dependencies: { commander: '1', '@modelcontextprotocol/sdk': '1' } },
    files,
  };
}
const original = await fixture();

// Every fixture is built before the first test is registered: a top-level await after a registration
// lets the runner finish the earlier tests and run this file's `after` hook, which removes `scratch`.
// A finalized candidate (Wave 3 Step 9a.1): esbuild emitted external maps that the finalizer moved
// out of the package; their metafile entries remain and must pair exactly with runtime outputs.
async function stagedFixture() {
  const built = await build({
    absWorkingDir: scratch,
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
    sourcesContent: false,
    external: ['commander', '@modelcontextprotocol/sdk', '@modelcontextprotocol/sdk/*'],
  });
  const files = {};
  for (const output of built.outputFiles) {
    const path = relative(scratch, output.path).split(sep).join('/');
    if (path.endsWith('.map')) continue;
    files[path] = {
      contents: output.text,
      mode: path === 'dist/index.js' ? 0o755 : 0o644,
      kind: 'file',
    };
  }
  return {
    metafile: built.metafile,
    manifest: { dependencies: { commander: '1', '@modelcontextprotocol/sdk': '1' } },
    files,
    maps: 'staged',
  };
}
const stagedOriginal = await stagedFixture();
const adapterSource = mkdtempSync(join(scratch, 'adapter-source-'));
cpSync(join(scratch, 'src'), join(adapterSource, 'src'), { recursive: true });
mkdirSync(join(adapterSource, 'src/commands'));
mkdirSync(join(adapterSource, 'src/home'));
const home = join(adapterSource, 'src/home/drive-home.tsx');
const dispatch = join(adapterSource, 'src/commands/dispatch.ts');
writeFileSync(dispatch, 'export const dispatch = () => 0;\n');
writeFileSync(join(adapterSource, 'src/commands/chat.ts'), 'export const chat = () => 1;\n');
writeFileSync(home, 'export const loadChat = () => import("../commands/chat.js");\n');
for (const command of ['provider-definition', 'provider-definition-files']) {
  writeFileSync(join(adapterSource, `src/commands/${command}.ts`), 'export const run = () => 0;\n');
}
writeFileSync(
  join(adapterSource, 'src/index.ts'),
  '\nexport const define = () => import("./commands/provider-definition.js");\n' +
    'export const defineFiles = () => import("./commands/provider-definition-files.js");\n' +
    'export const dispatch = () => import("./commands/dispatch.js");\n' +
    'export const home = () => import("./home/drive-home.js");\n',
  { flag: 'a' },
);
const adapterFixture = await fixture(true, adapterSource);
writeFileSync(dispatch, 'export { render } from "ink";\n');
const eagerInkFixture = await fixture(true, adapterSource);
eagerInkFixture.manifest.dependencies.ink = '1';
writeFileSync(dispatch, 'export const dispatch = () => 0;\n');
writeFileSync(home, 'export { chat } from "../commands/chat.js";\n');
const eagerChatFixture = await fixture(true, adapterSource);
const staged = () => JSON.parse(JSON.stringify(stagedOriginal));
function candidate() {
  return JSON.parse(JSON.stringify(original));
}
function lazyFile(value) {
  return Object.keys(value.metafile.outputs).find((path) =>
    value.metafile.outputs[path].entryPoint?.endsWith('/runtime.ts'),
  );
}
function setContents(value, path, contents) {
  value.files[path].contents = contents;
  value.metafile.outputs[path].bytes = Buffer.byteLength(contents);
}
function append(value, contents, path = lazyFile(value)) {
  setContents(value, path, `${value.files[path].contents}\n${contents}\n`);
}
function refuses(value, code) {
  assert.throws(
    () => checkBundleClosure(value),
    (error) => error instanceof BundleClosureError && error.code === code,
    `expected ${code}`,
  );
}

test('actual minified split esbuild graph retains shared authority and SDK subpaths', () => {
  const report = checkBundleClosure(candidate());
  assert.ok(report.outputs.length >= 4, 'must exercise entry, lazy runtime/tail, shared chunk');
  assert.equal(report.inputs.length, 4);
  assert.deepEqual(report.dependencies, ['@modelcontextprotocol/sdk', 'commander']);
  const owners = Object.values(original.metafile.outputs).filter(
    (output) => output.inputs['src/authority.ts']?.bytesInOutput > 0,
  );
  assert.equal(owners.length, 1, 'shared private state is hoisted exactly once by actual esbuild');
});

test('also accepts one-output ESM build during the migration', async () => {
  const value = await fixture(false);
  assert.equal(checkBundleClosure(value).outputs.length, 1);
});

test('literal/comment/regex/template import-looking text and hashbang text are data', () => {
  const value = candidate();
  append(
    value,
    'const data = ["require(\\"nope\\")", "#!", /import("nope")/, `import("nope")`];\n' +
      '/* import("nope"); require("nope"); */ console.log(data);',
  );
  assert.doesNotThrow(() => checkBundleClosure(value));
});

test('removing an emitted lazy chunk refuses even with complete build metadata', () => {
  const value = candidate();
  delete value.files[lazyFile(value)];
  refuses(value, 'MISSING_OUTPUT');
});

test('removing a chunk from both inventories still refuses its loading edge', () => {
  const value = candidate();
  const path = lazyFile(value);
  delete value.files[path];
  delete value.metafile.outputs[path];
  refuses(value, 'MISSING_CHUNK');
});

for (const path of ['dist/stale.js', 'dist/nested/hidden.js', 'dist/extra.mjs', 'dist/extra.cjs']) {
  test(`extra on-disk JavaScript is refused: ${path}`, () => {
    const value = candidate();
    value.files[path] = { contents: 'export {};', mode: 0o644 };
    refuses(value, 'EXTRA_OUTPUT');
  });
}

test('an unreferenced output present in both inventories is refused', () => {
  const value = candidate();
  value.files['dist/orphan.js'] = { contents: 'export {};', mode: 0o644 };
  value.metafile.outputs['dist/orphan.js'] = {
    imports: [],
    exports: [],
    inputs: {},
    bytes: Buffer.byteLength('export {};'),
  };
  refuses(value, 'UNREFERENCED_OUTPUT');
});

for (const path of [
  'dist/nested/a.js',
  '../evil.js',
  '/tmp/evil.js',
  'dist/../evil.js',
  'dist/a.mjs',
]) {
  test(`metadata output must be flat, relative JS: ${path}`, () => {
    const value = candidate();
    value.metafile.outputs[path] = { imports: [], exports: [], inputs: {}, bytes: 0 };
    refuses(value, 'OUTPUT_PATH');
  });
}

for (const specifier of [
  '../outside.js',
  '/tmp/outside.js',
  'file:///tmp/a.js',
  './nested/a.js',
  './a.js?x',
  './%2e%2e/a.js',
]) {
  test(`actual lazy loading rejects escaping/unsupported path ${specifier}`, () => {
    const value = candidate();
    append(value, `void import(${JSON.stringify(specifier)});`);
    assert.throws(() => checkBundleClosure(value), BundleClosureError);
  });
}

for (const [name, path, code] of [
  ['Gemini', '@google/genai', 'GEMINI_LOADER'],
  ['Anthropic', '@anthropic-ai/sdk', 'ANTHROPIC_LOADER'],
]) {
  test(`only the ${name} adapter may request its SDK, and only on demand`, () => {
    for (const kind of ['import-statement', 'dynamic-import']) {
      const value = candidate();
      value.metafile.inputs['src/index.ts'].imports.push({
        path,
        kind,
        external: true,
      });
      refuses(value, code);
    }
    const value = candidate();
    value.metafile.outputs['dist/index.js'].imports.push({
      path,
      kind: 'import-statement',
      external: true,
    });
    refuses(value, code);
  });
}

test('a relative external cannot disguise an unbundled chunk', () => {
  const value = candidate();
  value.metafile.outputs['dist/index.js'].imports.push({
    path: './outside.js',
    kind: 'dynamic-import',
    external: true,
  });
  refuses(value, 'EXTERNAL_CHUNK');
});

for (const specifier of [
  'unlisted',
  '@other/sdk/client.js',
  '@relavium/core',
  '@relavium/db/subpath',
]) {
  test(`actual lazy imports independently enforce declarations/private engine: ${specifier}`, () => {
    const value = candidate();
    append(value, `void import(${JSON.stringify(specifier)});`);
    refuses(value, specifier.startsWith('@relavium/') ? 'PRIVATE_EXTERNAL' : 'UNDECLARED_EXTERNAL');
  });
}

test('metadata-only undeclared lazy external cannot hide behind changed JS', () => {
  const value = candidate();
  value.metafile.outputs[lazyFile(value)].imports.push({
    path: 'unlisted',
    kind: 'dynamic-import',
    external: true,
  });
  refuses(value, 'UNDECLARED_EXTERNAL');
});

test('a dead manifest declaration is refused even if a tree-shaken input mentions it', () => {
  const value = candidate();
  value.manifest.dependencies.stale = '1';
  value.metafile.inputs['src/tail.ts'].imports.push({
    path: 'stale',
    kind: 'dynamic-import',
    external: true,
  });
  refuses(value, 'DEAD_DEPENDENCY');
});

for (const specifier of ['node:not-a-builtin', 'fs/not-a-builtin', 'node:fs/not-a-builtin']) {
  test(`builtin authority uses the full specifier: ${specifier}`, () => {
    const value = candidate();
    append(value, `void import(${JSON.stringify(specifier)});`);
    refuses(value, 'EXTERNAL_PATH');
  });
}

test('actual reexports are loading edges, independently of metadata', () => {
  const value = candidate();
  append(value, 'export * from "node:crypto";');
  refuses(value, 'IMPORT_DRIFT');
});

test('a metadata import absent from JavaScript is refused', () => {
  const value = candidate();
  value.metafile.outputs[lazyFile(value)].imports.push({
    path: 'node:os',
    kind: 'import-statement',
    external: true,
  });
  refuses(value, 'IMPORT_DRIFT');
});

test('removing the metadata edge alone also refuses', () => {
  const value = candidate();
  value.metafile.outputs['dist/index.js'].imports.pop();
  refuses(value, 'IMPORT_DRIFT');
});

for (const expression of [
  'process.argv[2]',
  '"./" + name',
  'new URL("./tail.js", import.meta.url)',
  '`./tail.js`',
]) {
  test(`nonliteral dynamic import refuses: ${expression}`, () => {
    const value = candidate();
    append(value, `void import(${expression});`);
    refuses(value, 'NONLITERAL_IMPORT');
  });
}

test('import options require an explicit future review', () => {
  const value = candidate();
  append(value, 'void import("commander", {with: {type: "json"}});');
  refuses(value, 'UNKNOWN_LOADER');
});

for (const loader of [
  'require("commander")',
  '__require("commander")',
  'module.require("commander")',
  'globalThis["require"]("commander")',
  '(0, eval)("import(\\"hidden\\")")',
  'new Function("return import(\\"hidden\\")")',
  'process.getBuiltinModule("module")',
  'process.dlopen({}, "/tmp/addon.node")',
  'import {Worker as W} from "node:worker_threads"; new W("./hidden.js")',
  'new Worker("./hidden.js")',
  'import {createRequire as r} from "node:module"; r(import.meta.url)("hidden")',
  'import Module from "module"; Module._load("hidden")',
  'import * as loader from "node:module"',
  'import {register as r} from "node:module"',
  'void import("node:module")',
  'import {runInNewContext as r} from "node:vm"',
]) {
  test(`unreviewed loading capability refuses: ${loader}`, () => {
    const value = candidate();
    append(value, `${loader};`);
    refuses(value, 'UNKNOWN_LOADER');
  });
}

for (const kind of ['require-call', 'require-resolve', 'file-loader', 'new-kind']) {
  test(`unknown metadata loader kind refuses in every input and output: ${kind}`, () => {
    for (const metadata of [true, false]) {
      const value = candidate();
      const imports = metadata
        ? value.metafile.inputs['src/tail.ts'].imports
        : value.metafile.outputs[lazyFile(value)].imports;
      imports.push({ path: 'commander', kind, external: true });
      refuses(value, 'LOADER_KIND');
    }
  });
}

test('malformed JavaScript cannot be certified by valid metadata', () => {
  const value = candidate();
  append(value, 'export const broken = ;');
  refuses(value, 'JS_SYNTAX');
});

test('missing input references and absent contributed input refuse', () => {
  const value = candidate();
  value.metafile.inputs['src/tail.ts'].imports.push({
    path: 'src/absent.ts',
    kind: 'import-statement',
  });
  refuses(value, 'MISSING_INPUT');
  const other = candidate();
  other.metafile.outputs[lazyFile(other)].inputs['src/absent.ts'] = { bytesInOutput: 1 };
  refuses(other, 'MISSING_INPUT');
});

test('one authority input cannot be independently copied into another output', () => {
  const value = candidate();
  value.metafile.outputs['dist/index.js'].inputs['src/authority.ts'] = { bytesInOutput: 1 };
  refuses(value, 'DUPLICATE_INPUT');
});

test('source path aliases cannot claim an independently bundled authority', () => {
  const value = candidate();
  value.metafile.inputs['src/other/../authority.ts'] = JSON.parse(
    JSON.stringify(value.metafile.inputs['src/authority.ts']),
  );
  refuses(value, 'INPUT_PATH');
});

test('third-party implementations and CommonJS inputs are refused', () => {
  const value = candidate();
  value.metafile.inputs['node_modules/commander/index.js'] = {
    format: 'esm',
    bytes: 1,
    imports: [],
  };
  refuses(value, 'BUNDLED_DEPENDENCY');
  const other = candidate();
  other.metafile.inputs['src/authority.ts'].format = 'cjs';
  refuses(other, 'INPUT_FORMAT');
});

for (const path of [
  'src/chat/chat.test.ts',
  'src/render/tui/question-card.test.tsx',
  'src/test-support.ts',
  'src/chat/test-support.ts',
  'src/commands/chat-mode-control.test-support.ts',
  'src/render/tui/surface-matrix/registry.ts',
  'src/render/tui/legend-golden/golden.ts',
  'src/engine/fixtures/worker.ts',
  'fixtures/x.ts',
]) {
  test(`a test, a fixture or a test harness among the inputs is refused: ${path}`, () => {
    const value = candidate();
    value.metafile.inputs[path] = JSON.parse(
      JSON.stringify(value.metafile.inputs['src/authority.ts']),
    );
    refuses(value, 'HARNESS_INPUT');
  });
}

test('a product source whose name only resembles a harness is not refused', () => {
  const value = candidate();
  for (const path of [
    'src/chat/fixture.ts',
    'src/render/tui/matrix.ts',
    'src/protests.ts',
    'src/fixturesque.ts',
  ]) {
    value.metafile.inputs[path] = JSON.parse(
      JSON.stringify(value.metafile.inputs['src/authority.ts']),
    );
  }
  // the extra inputs are not part of any output, which the closure check does not require of an input: only the harness names are refused
  assert.doesNotThrow(() => checkBundleClosure(value));
});

test('ordinary builds reject a runtime graph too large for the candidate map inventory', () => {
  const value = candidate();
  const outputs = value.metafile.outputs;
  const chunk = outputs[lazyFile(value)];
  for (let n = Object.keys(outputs).length; n < 257; n += 1) {
    outputs['dist/extra-' + n + '.js'] = chunk;
  }
  refuses(value, 'OUTPUT_INVENTORY');
});

test('entry inventory requires exactly the configured entry', () => {
  const value = candidate();
  value.metafile.outputs['dist/index.js'].entryPoint = 'src/runtime.ts';
  refuses(value, 'ENTRY_POINT');
  const other = candidate();
  other.metafile.outputs[lazyFile(other)].entryPoint = 'src/index.ts';
  refuses(other, 'ENTRY_POINT');
});

test('JS byte drift, unexpected permissions and hashbang drift each refuse', () => {
  const byteDrift = candidate();
  byteDrift.files[lazyFile(byteDrift)].contents += ' ';
  refuses(byteDrift, 'OUTPUT_BYTES');
  for (const entry of [true, false]) {
    const value = candidate();
    const path = entry ? 'dist/index.js' : lazyFile(value);
    value.files[path].mode = entry ? 0o644 : 0o755;
    refuses(value, 'OUTPUT_MODE');
    // A set-id or sticky bit is part of the mode, not ignored beside it.
    const special = candidate();
    special.files[path].mode = entry ? 0o4755 : 0o2644;
    refuses(special, 'OUTPUT_MODE');
    const other = candidate();
    setContents(
      other,
      path,
      entry
        ? other.files[path].contents.replace('#!', '//')
        : '#!/usr/bin/env node\n' + other.files[path].contents,
    );
    refuses(other, 'HASHBANG');
  }
});

test('a symbolic link cannot satisfy an emitted runtime file', () => {
  const value = candidate();
  value.files[lazyFile(value)].kind = 'symlink';
  refuses(value, 'OUTPUT_KIND');
});

for (const mutate of [
  (value) => {
    value.metafile.inputs = [];
  },
  (value) => {
    value.metafile.outputs = null;
  },
  (value) => {
    value.manifest.dependencies = null;
  },
  (value) => {
    value.metafile.inputs['src/index.ts'].bytes = -1;
  },
  (value) => {
    value.metafile.inputs['src/index.ts'].imports = null;
  },
  (value) => {
    value.metafile.outputs['dist/index.js'].exports = [7];
  },
  (value) => {
    value.metafile.outputs['dist/index.js'].inputs = null;
  },
]) {
  test('malformed independent inventory shape refuses', () => {
    const value = candidate();
    mutate(value);
    refuses(value, 'METADATA_SHAPE');
  });
}

test('thin CLI inventories actual files from its package root and refuses missing/extra/symlink chunks', () => {
  const root = mkdtempSync(join(scratch, 'adapter-'));
  const tooling = join(root, 'tools/bundle-closure');
  const pkg = join(root, 'apps/cli');
  mkdirSync(tooling, { recursive: true });
  mkdirSync(join(pkg, 'dist'), { recursive: true });
  symlinkSync(
    fileURLToPath(new URL('../../node_modules', import.meta.url)),
    join(root, 'node_modules'),
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  for (const name of ['check.mjs', 'closure.mjs', 'inventory.mjs']) {
    copyFileSync(fileURLToPath(new URL(name, import.meta.url)), join(tooling, name));
  }
  for (const path of [
    'native-fs/catalog.mjs',
    'native-fs/assets.mjs',
    'native-fs/profile.mjs',
    'native-fs/profile-catalog.mjs',
    'ci/code-unit.mjs',
    'ci/tool-entry.mjs',
    'cli-package/files.mjs',
  ]) {
    mkdirSync(dirname(join(root, 'tools', path)), { recursive: true });
    copyFileSync(fileURLToPath(new URL(`../${path}`, import.meta.url)), join(root, 'tools', path));
  }
  function stage(bundle) {
    writeFileSync(join(pkg, 'package.json'), JSON.stringify(bundle.manifest));
    writeFileSync(join(pkg, 'dist/metafile-esm.json'), JSON.stringify(bundle.metafile));
    for (const [path, file] of Object.entries(bundle.files)) {
      writeFileSync(join(pkg, path), file.contents);
      chmodSync(join(pkg, path), file.mode);
    }
  }
  function run() {
    const result = spawnSync(process.execPath, [join(tooling, 'check.mjs')], {
      cwd: tmpdir(),
      encoding: 'utf8',
      timeout: 10_000,
    });
    assert.equal(result.error, undefined);
    return result;
  }
  stage(eagerInkFixture);
  const ink = run();
  assert.notEqual(ink.status, 0);
  assert.match(ink.stderr, /DISPATCH_IMPORT.*ink/u);
  for (const path of Object.keys(eagerInkFixture.files)) rmSync(join(pkg, path));
  stage(eagerChatFixture);
  const eager = run();
  assert.notEqual(eager.status, 0);
  assert.match(eager.stderr, /HOME_IMPORT.*commands\/chat\.ts/u);
  for (const path of Object.keys(eagerChatFixture.files)) rmSync(join(pkg, path));
  stage(adapterFixture);
  const initial = run();
  assert.equal(initial.status, 0, initial.stderr);
  // An ordinary build is map-free: a planted map or unreviewed file in dist refuses.
  writeFileSync(join(pkg, 'dist/index.js.map'), '{}');
  assert.match(run().stderr, /MAP_OUTPUT/u);
  rmSync(join(pkg, 'dist/index.js.map'));
  writeFileSync(join(pkg, 'dist/notes.txt'), 'x');
  assert.match(run().stderr, /EXTRA_OUTPUT/u);
  rmSync(join(pkg, 'dist/notes.txt'));
  assert.equal(run().status, 0);
  writeFileSync(join(pkg, 'dist/extra.js'), 'export {};');
  assert.match(run().stderr, /EXTRA_OUTPUT/u);
  rmSync(join(pkg, 'dist/extra.js'));
  const lazyOutput = lazyFile(adapterFixture);
  const lazy = join(pkg, lazyOutput);
  rmSync(lazy);
  assert.match(run().stderr, /MISSING_OUTPUT/u);
  symlinkSync(join(pkg, 'dist/index.js'), lazy);
  assert.match(run().stderr, /OUTPUT_KIND/u);
  rmSync(lazy);
  writeFileSync(lazy, adapterFixture.files[lazyOutput].contents);
  chmodSync(lazy, 0o644);
  const linkedDirectory = join(pkg, 'dist/linked');
  symlinkSync(dirname(lazy), linkedDirectory, process.platform === 'win32' ? 'junction' : 'dir');
  assert.match(run().stderr, /OUTPUT_KIND/u);
});

test('POSIX modes require actual evidence; Windows graph evidence is explicitly narrower', () => {
  const value = candidate();
  delete value.files['dist/index.js'].mode;
  refuses(value, 'OUTPUT_MODE');
  const windows = candidate();
  windows.modeEvidence = 'not-observable-windows';
  refuses(windows, 'MODE_EVIDENCE');
  for (const file of Object.values(windows.files)) delete file.mode;
  assert.equal(checkBundleClosure(windows).modeEvidence, 'not-observable-windows');
  const missing = candidate();
  missing.modeEvidence = 'unverified';
  refuses(missing, 'MODE_EVIDENCE');
});

test('a finalized candidate passes with paired staged maps; an ordinary build may not carry maps', () => {
  const value = staged();
  const maps = Object.keys(value.metafile.outputs).filter((path) => path.endsWith('.map'));
  assert.ok(maps.length >= 4);
  assert.equal(checkBundleClosure(value).outputs.length, maps.length);
  value.maps = 'none';
  refuses(value, 'MAP_OUTPUT');
  const implicit = staged();
  delete implicit.maps;
  refuses(implicit, 'MAP_OUTPUT');
});

for (const [label, mutate, code] of [
  [
    'an unpaired runtime output',
    (value) => delete value.metafile.outputs['dist/index.js.map'],
    'MAP_PAIRING',
  ],
  [
    'an orphan map',
    (value) =>
      (value.metafile.outputs['dist/orphan.js.map'] = {
        imports: [],
        exports: [],
        inputs: {},
        bytes: 1,
      }),
    'MAP_PAIRING',
  ],
  [
    'map metadata with inputs',
    (value) =>
      (value.metafile.outputs['dist/index.js.map'].inputs = {
        'src/index.ts': { bytesInOutput: 1 },
      }),
    'MAP_OUTPUT',
  ],
  [
    'map metadata with imports',
    (value) =>
      value.metafile.outputs['dist/index.js.map'].imports.push({
        path: 'commander',
        kind: 'import-statement',
        external: true,
      }),
    'MAP_OUTPUT',
  ],
  [
    'map metadata with an entry point',
    (value) => (value.metafile.outputs['dist/index.js.map'].entryPoint = 'src/index.ts'),
    'MAP_OUTPUT',
  ],
  [
    'map metadata with exports',
    (value) => (value.metafile.outputs['dist/index.js.map'].exports = ['run']),
    'MAP_OUTPUT',
  ],
  [
    'a nested map',
    (value) =>
      (value.metafile.outputs['dist/nested/index.js.map'] = {
        imports: [],
        exports: [],
        inputs: {},
        bytes: 1,
      }),
    'OUTPUT_PATH',
  ],
  ...[-1, 1.5, '7'].map((bytes) => [
    `map metadata with malformed bytes ${JSON.stringify(bytes)}`,
    (value) => (value.metafile.outputs['dist/index.js.map'].bytes = bytes),
    'METADATA_SHAPE',
  ]),
  ['an unknown map mode', (value) => (value.maps = 'external'), 'MAP_MODE'],
]) {
  test(`staged closure refuses ${label}`, () => {
    const value = staged();
    mutate(value);
    refuses(value, code);
  });
}

test('runtime code may never link a map, in an ordinary build or a finalized candidate', () => {
  // Node honours both comment forms; V8 and DevTools also honour the legacy `@` marker.
  for (const link of [
    '//# sourceMappingURL=index.js.map',
    '//@ sourceMappingURL=index.js.map',
    '/*# sourceMappingURL=index.js.map */',
  ]) {
    for (const value of [candidate(), staged()]) {
      setContents(value, 'dist/index.js', `${value.files['dist/index.js'].contents}${link}`);
      refuses(value, 'MAP_LINK');
    }
  }
});

test('the emitted inventory refuses maps and unreviewed files and admits only named private files', () => {
  const pkg = mkdtempSync(join(scratch, 'inventory-'));
  mkdirSync(join(pkg, 'dist'));
  writeFileSync(join(pkg, 'dist/index.js'), '#!/usr/bin/env node\n');
  writeFileSync(join(pkg, 'dist/metafile-esm.json'), '{}');
  assert.deepEqual(Object.keys(emittedInventory(pkg, { privateFiles: ['metafile-esm.json'] })), [
    'dist/index.js',
  ]);
  // An unnamed build file is not private: a finalized candidate's dist holds no metafile at all.
  assert.throws(
    () => emittedInventory(pkg),
    (error) => error instanceof BundleClosureError && error.code === 'EXTRA_OUTPUT',
  );
  for (const [path, code] of [
    ['dist/index.js.map', 'MAP_OUTPUT'],
    ['dist/nested/chunk.js.map', 'MAP_OUTPUT'],
    ['dist/notes.txt', 'EXTRA_OUTPUT'],
    ['dist/nested/metafile-esm.json', 'EXTRA_OUTPUT'],
  ]) {
    mkdirSync(dirname(join(pkg, path)), { recursive: true });
    writeFileSync(join(pkg, path), 'x');
    assert.throws(
      () => emittedInventory(pkg, { privateFiles: ['metafile-esm.json'] }),
      (error) => error instanceof BundleClosureError && error.code === code,
      path,
    );
    rmSync(join(pkg, path));
  }
});

test('the emitted inventory never lists dist through a link', () => {
  const pkg = mkdtempSync(join(scratch, 'linked-dist-'));
  mkdirSync(join(pkg, 'real-dist'));
  writeFileSync(join(pkg, 'real-dist', 'index.js'), '#!/usr/bin/env node\n');
  symlinkSync(
    join(pkg, 'real-dist'),
    join(pkg, 'dist'),
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  assert.throws(
    () => emittedInventory(pkg),
    (error) => error instanceof BundleClosureError && error.code === 'OUTPUT_KIND',
  );
});

test(
  'the emitted inventory records a special file named like a chunk without reading it',
  { skip: process.platform === 'win32' },
  () => {
    const pkg = mkdtempSync(join(scratch, 'fifo-'));
    mkdirSync(join(pkg, 'dist'));
    assert.equal(spawnSync('mkfifo', [join(pkg, 'dist', 'chunk.js')]).status, 0);
    // Reading a FIFO would block until a writer appears, so the inventory runs in a bounded child.
    const run = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '--eval',
        `import { emittedInventory } from ${JSON.stringify(new URL('inventory.mjs', import.meta.url).href)};
process.stdout.write(JSON.stringify(emittedInventory(${JSON.stringify(pkg)})));`,
      ],
      { encoding: 'utf8', timeout: 10_000, killSignal: 'SIGKILL' },
    );
    assert.equal(run.signal, null, 'the inventory blocked on a FIFO');
    assert.equal(run.status, 0, run.stderr);
    const { kind, contents } = JSON.parse(run.stdout)['dist/chunk.js'];
    assert.deepEqual({ kind, contents }, { kind: 'other', contents: '' });
  },
);

test(
  'the emitted inventory reports set-id and sticky bits in the mode',
  { skip: process.platform === 'win32' },
  () => {
    const pkg = mkdtempSync(join(scratch, 'special-mode-'));
    mkdirSync(join(pkg, 'dist'));
    writeFileSync(join(pkg, 'dist', 'index.js'), '#!/usr/bin/env node\n');
    chmodSync(join(pkg, 'dist', 'index.js'), 0o4755);
    assert.equal(emittedInventory(pkg)['dist/index.js'].mode, 0o4755);
  },
);

function nativeCandidate() {
  const value = candidate();
  const path = lazyFile(value);
  const loader = readFileSync(new URL('../native-fs/loader.cjs', import.meta.url), 'utf8');
  value.files['dist/native-fs/loader.cjs'] = { contents: loader, kind: 'file', mode: 0o644 };
  value.metafile.inputs[NATIVE_HELPER] = {
    bytes: 1,
    format: 'esm',
    imports: [{ path: NATIVE_OUTPUT_IMPORT, kind: 'dynamic-import', external: true }],
  };
  value.metafile.outputs[path].inputs[NATIVE_HELPER] = { bytesInOutput: 1 };
  value.metafile.outputs[path].imports.push({
    path: NATIVE_OUTPUT_IMPORT,
    kind: 'dynamic-import',
    external: true,
  });
  value.files[path].contents +=
    `\nexport const metadata = () => import('${NATIVE_OUTPUT_IMPORT}');`;
  value.metafile.outputs[path].bytes = Buffer.byteLength(value.files[path].contents);
  return value;
}

test('native shim exception requires byte-equivalent pinned loader and one trusted lazy source edge', () => {
  assert.ok(checkBundleClosure(nativeCandidate()).outputs.length > 0);
  for (const change of [
    (value) => {
      value.files['dist/native-fs/loader.cjs'].contents += '\n// unreviewed';
    },
    (value) => {
      delete value.files['dist/native-fs/loader.cjs'];
    },
    (value) => {
      value.files['dist/native-fs/loader.cjs'].mode = 0o755;
    },
    (value) => {
      value.metafile.inputs[NATIVE_HELPER].imports[0].kind = 'import-statement';
    },
    (value) => {
      value.metafile.inputs['src/other.ts'] = value.metafile.inputs[NATIVE_HELPER];
      delete value.metafile.inputs[NATIVE_HELPER];
    },
    (value) => {
      delete value.metafile.outputs[lazyFile(value)].inputs[NATIVE_HELPER];
    },
  ]) {
    const value = nativeCandidate();
    change(value);
    refuses(value, 'NATIVE_LOADER');
  }
});

test('reviewed native shim does not admit loader acquisition or arbitrary binary imports in ESM', () => {
  for (const [code, expected] of [
    ["import {createRequire as other} from 'node:module';", 'UNKNOWN_LOADER'],
    ["process.dlopen({}, './native-fs/x86_64-apple-darwin.node');", 'UNKNOWN_LOADER'],
    ["import('./native-fs/other.node');", 'OUTPUT_PATH'],
  ]) {
    const value = nativeCandidate();
    const path = lazyFile(value);
    value.files[path].contents += code;
    value.metafile.outputs[path].bytes = Buffer.byteLength(value.files[path].contents);
    refuses(value, expected);
  }
});
