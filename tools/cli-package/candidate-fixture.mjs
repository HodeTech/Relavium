/**
 * Test-only finalized candidates for the private manifest and symbolication tests. The TypeScript sits
 * at the symbolication anchors' real repository paths with the same function names, the CLI imports
 * its canary into the project's `.relavium/` found by the same upward search as the real CLI, and the
 * exact esbuild behind the installed tsup bundles it with splitting and minify, as the CLI build does.
 * The maps are staged with repository-relative sources and recorded as the finalizer records them.
 */
import { resolveGit } from '../ci/tool-entry.mjs';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { mapTrailer } from './finalize.mjs';
import { MANIFEST_INPUTS, sealPrivateManifest } from './manifest.mjs';

export const cliRequire = createRequire(new URL('../../apps/cli/package.json', import.meta.url));
const { build } = createRequire(cliRequire.resolve('tsup/package.json'))('esbuild');
export const ts = cliRequire('typescript');
/** The directory of an installed package the CLI resolves. */
const installed = (name) => dirname(cliRequire.resolve(`${name}/package.json`));
export const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-candidate-fixture-')));
after(() => rmSync(scratch, { recursive: true, force: true }));
export const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
export const posixModes = process.platform !== 'win32';
export const PRELOAD = fileURLToPath(new URL('./frame-capture.mjs', import.meta.url));
let count = 0;
/** A fresh scratch directory name. */
export const fresh = (name) => {
  count += 1;
  return join(scratch, `${name}-${count}`);
};

export const SOURCES = {
  'packages/core/src/yaml-decode.ts': [
    "import { parse as parseYaml } from 'yaml';",
    '',
    'export function decodeHardenedYaml(text: string): unknown {',
    "  return parseYaml(text, { version: '1.2' });",
    '}',
    '',
  ],
  'packages/core/src/parser.ts': [
    "import { decodeHardenedYaml } from './yaml-decode.js';",
    '',
    'type Raw = { schema_version?: unknown; workflow?: { id?: unknown } };',
    '',
    'export function parseWorkflow(text: string): { id: string } {',
    '  const raw = decodeHardenedYaml(text) as Raw;',
    "  if (raw.schema_version !== '1.0' || typeof raw.workflow?.id !== 'string') {",
    "    throw new Error('not a workflow');",
    '  }',
    '  return { id: raw.workflow.id };',
    '}',
    '',
  ],
  'packages/authoring/src/document.ts': [
    "import { parseWorkflow } from '../../core/src/parser.js';",
    '',
    'export function detectAndParse(text: string, fileName: string): { id: string } {',
    "  if (fileName.endsWith('.relavium.yaml')) {",
    '    return parseAsWorkflow(text);',
    '  }',
    "  throw new Error('unsupported');",
    '}',
    '',
    'function parseAsWorkflow(text: string): { id: string } {',
    '  return parseWorkflow(text);',
    '}',
    '',
  ],
  'apps/cli/src/commands/import.ts': [
    "import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';",
    "import { basename, dirname, join, resolve } from 'node:path';",
    "import { detectAndParse } from '../../../../packages/authoring/src/document.js';",
    '',
    '// The real CLI walks up from its working directory to the first `.relavium/` (config/paths.ts).',
    'function projectConfigDir(cwd: string): string {',
    '  let current = resolve(cwd);',
    '  for (;;) {',
    "    const found = join(current, '.relavium');",
    '    if (existsSync(found) && statSync(found).isDirectory()) return found;',
    '    const parent = dirname(current);',
    "    if (parent === current) return join(resolve(cwd), '.relavium');",
    '    current = parent;',
    '  }',
    '}',
    '',
    '// The real command is a prepare (read, validate, place) and a commit (the write), in that order.',
    'function prepareImport(path: string, cwd: string): { id: string; text: string; target: string } {',
    "  const text = readFileSync(path, 'utf8');",
    '  const id = detectAndParse(text, basename(path)).id;',
    "  const target = join(projectConfigDir(cwd), 'workflows', `${id}.relavium.yaml`);",
    '  return { id, text, target };',
    '}',
    '',
    'export function importCommand(path: string, cwd: string): string {',
    '  const plan = prepareImport(path, cwd);',
    '  mkdirSync(dirname(plan.target), { recursive: true });',
    '  writeFileSync(plan.target, plan.text);',
    '  return plan.id;',
    '}',
    '',
  ],
  'apps/cli/src/commands/dispatch.ts': [
    "import { importCommand } from './import.js';",
    'export const executeImport = (path: string, cwd: string): string => importCommand(path, cwd);',
    '',
  ],
  'apps/cli/src/index.ts': [
    '#!/usr/bin/env node',
    "import { Entry } from '@napi-rs/keyring';",
    'try {',
    "  new Entry('relavium', 'probe');",
    '} catch {',
    '  // The preload replaces the keyring binding with one that refuses.',
    '}',
    'const [command, path, flag, cwd] = process.argv.slice(2);',
    "if (command === 'import' && path !== undefined) {",
    "  const { executeImport } = await import('./commands/dispatch.js');",
    "  executeImport(path, flag === '--cwd' && cwd !== undefined ? cwd : process.cwd());",
    '}',
    '',
  ],
};

/** Write `path` (repository-relative) under `root`. */
export function put(root, path, bytes) {
  mkdirSync(dirname(join(root, ...path.split('/'))), { recursive: true });
  writeFileSync(join(root, ...path.split('/')), bytes);
}

/**
 * A finalized synthetic candidate: its finalized dist, its staged maps with repository-relative
 * sources, the finalizer's record, the manifest inputs and the CLI installation, with an owner-only
 * staging directory and work directory (under `parent` when given).
 */
export async function candidate({ sources = SOURCES, parent = scratch } = {}) {
  const root = fresh('candidate');
  const staging = fresh('staging');
  count += 1;
  const work = join(parent, `work-${count}`);
  for (const directory of [staging, work]) {
    mkdirSync(directory, { recursive: true });
    chmodSync(directory, 0o700);
  }
  mkdirSync(join(staging, 'maps'));
  for (const [path, lines] of Object.entries(sources)) put(root, path, lines.join('\n'));
  for (const path of MANIFEST_INPUTS) {
    put(
      root,
      path,
      path.endsWith('.json') ? `${JSON.stringify({ synthetic: path })}\n` : `# ${path}\n`,
    );
  }
  put(root, 'apps/cli/tsup.config.ts', "export default {\n  target: 'node22',\n};\n");
  put(root, 'apps/cli/package.json', JSON.stringify({ name: 'relavium', type: 'module' }));
  // The CLI's installation: the build tools the test process reads link to the repository's, and
  // `yaml`, the one runtime package the packed CLI loads, is a copy inside the candidate laid out as
  // pnpm installs it (the package below the root's `node_modules/.pnpm`, linked from the CLI's), because
  // the preload refuses any module outside the candidate.
  const modules = join(root, 'apps', 'cli', 'node_modules');
  mkdirSync(join(modules, '@napi-rs'), { recursive: true });
  for (const name of ['typescript', 'tsup', '@napi-rs/keyring']) {
    symlinkSync(installed(name), join(modules, ...name.split('/')), 'junction');
  }
  const store = join(root, 'node_modules', '.pnpm', 'yaml', 'node_modules', 'yaml');
  cpSync(installed('yaml'), store, { recursive: true });
  symlinkSync(store, join(modules, 'yaml'), 'junction');
  const cli = join(root, 'apps', 'cli');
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
    sourcemap: 'external',
    sourcesContent: false,
    external: ['yaml', '@napi-rs/keyring'],
    write: false,
    logLevel: 'silent',
  });
  const outputs = [];
  const maps = [];
  for (const file of built.outputFiles) {
    const name = posix.basename(file.path.replaceAll('\\', '/'));
    if (name.endsWith('.map')) {
      const map = JSON.parse(file.text);
      map.sources = map.sources.map((source) =>
        posix.normalize(posix.join('apps/cli/dist', source)),
      );
      const bytes = Buffer.from(JSON.stringify(map));
      writeFileSync(join(staging, 'maps', name), bytes);
      maps.push({ path: `dist/${name}`, bytes: bytes.length, sha256: digest(bytes) });
    } else {
      // An external map leaves no link in the code: this is already the finalized JS.
      const code = file.text;
      assert.equal(code.includes(mapTrailer(name)), false);
      put(cli, `dist/${name}`, code);
      const bytes = Buffer.from(code);
      outputs.push({ path: `dist/${name}`, bytes: bytes.length, sha256: digest(bytes) });
    }
  }
  writeFileSync(
    join(staging, 'finalized.json'),
    JSON.stringify({ version: 1, outputs, maps, upstreamMaps: 0 }),
  );
  const archive = {
    sha256: 'a'.repeat(64),
    package: { version: '0.1.1' },
    files: outputs.map((output) => ({ path: `package/${output.path}`, sha256: output.sha256 })),
  };
  return { root, cli, staging, work, archive, outputs };
}

export const TREE = 'b'.repeat(40);
export const COMMIT = 'c'.repeat(40);
/** Git as the manifest asks it: the commit's tree. */
export const git = async (command, args) => {
  assert.equal(command, resolveGit());
  assert.deepEqual(args, ['--no-replace-objects', 'rev-parse', '--verify', `${COMMIT}^{tree}`]);
  return { stdout: `${TREE}\n`, stderr: '' };
};

/** Seal the manifest of a dirty local candidate, whose source revision is its own copy. */
export function seal(fixture) {
  return sealPrivateManifest({
    candidate: fixture.root,
    staging: fixture.staging,
    checkout: fixture.root,
    source: COMMIT,
    dirty: true,
    archive: fixture.archive,
    run: git,
  });
}

/** Re-record the finalized digests of the staged maps only, after a deliberate map change. */
export function rerecordMaps(fixture, mutateRecord = () => {}) {
  const record = JSON.parse(readFileSync(join(fixture.staging, 'finalized.json'), 'utf8'));
  record.maps = readdirSync(join(fixture.staging, 'maps')).map((name) => {
    const bytes = readFileSync(join(fixture.staging, 'maps', name));
    return { path: `dist/${name}`, bytes: bytes.length, sha256: digest(bytes) };
  });
  mutateRecord(record);
  writeFileSync(join(fixture.staging, 'finalized.json'), JSON.stringify(record));
}

/** Re-record every finalized digest after a deliberate change, then seal a fresh manifest. */
export function reseal(fixture) {
  const outputs = readdirSync(join(fixture.cli, 'dist')).map((name) => {
    const bytes = readFileSync(join(fixture.cli, 'dist', name));
    return { path: `dist/${name}`, bytes: bytes.length, sha256: digest(bytes) };
  });
  rerecordMaps(fixture, (record) => (record.outputs = outputs));
  rmSync(join(fixture.staging, 'manifest.json'), { force: true });
  fixture.archive.files = outputs.map((output) => ({
    path: `package/${output.path}`,
    sha256: output.sha256,
  }));
  return seal(fixture);
}

/** The finalized chunk that holds the core call sites. */
export function coreChunk(fixture) {
  return readdirSync(join(fixture.cli, 'dist')).find((name) =>
    JSON.parse(readFileSync(join(fixture.staging, 'maps', `${name}.map`), 'utf8')).sources.includes(
      'packages/core/src/parser.ts',
    ),
  );
}
