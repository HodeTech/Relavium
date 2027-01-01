/** Freeze actual Node lookup edges before running either source version. */
import { byCodeUnit } from '../ci/code-unit.mjs';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire, isBuiltin } from 'node:module';
import { dirname, join, relative, resolve, sep } from 'node:path';

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const portable = (path) => path.split(sep).join('/');
const kinds = ['dependencies', 'optionalDependencies', 'peerDependencies'];

function lookup(root, name) {
  const paths = createRequire(join(root, 'package.json')).resolve.paths(name) ?? [];
  for (const base of paths) {
    const candidate = join(base, name);
    if (existsSync(candidate)) return realpathSync(candidate);
    // An anonymous CommonJS file must not be mistaken for an absent optional package.
    for (const extension of ['.js', '.json', '.node'])
      assert.ok(!existsSync(`${candidate}${extension}`), `unpackaged dependency: ${name}`);
  }
  return undefined;
}

function declaredEdges(metadata) {
  return kinds.flatMap((kind) =>
    Object.entries(metadata[kind] ?? {}).map(([name, specifier]) => ({
      kind,
      name,
      specifier,
      optional:
        kind === 'optionalDependencies' ||
        (kind === 'peerDependencies' && metadata.peerDependenciesMeta?.[name]?.optional === true),
    })),
  );
}

function verifyEdges(root, pin, roots) {
  const metadata = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const expected = new Map(pin.edges.map((edge) => [`${edge.kind}/${edge.name}`, edge]));
  const declared = declaredEdges(metadata);
  assert.equal(expected.size, pin.edges.length, `duplicate edge: ${pin.name}`);
  assert.equal(declared.length, expected.size, `edge inventory: ${pin.name}`);
  for (const edge of declared) {
    const frozen = expected.get(`${edge.kind}/${edge.name}`);
    assert.ok(frozen, `unrecorded edge: ${pin.name}/${edge.name}`);
    assert.equal(edge.specifier, frozen.specifier);
    assert.equal(edge.optional, frozen.optional);
    if (isBuiltin(edge.name)) {
      assert.equal(frozen.builtin, true, `${pin.name}/${edge.name}`);
      assert.equal(frozen.target, undefined);
      assert.equal(frozen.absent, undefined);
      continue;
    }
    assert.equal(frozen.builtin, undefined);
    const actual = lookup(root, edge.name);
    if (frozen.absent) {
      assert.equal(edge.optional, true);
      assert.equal(frozen.target, undefined);
      assert.equal(actual, undefined, `previously absent optional edge: ${pin.name}/${edge.name}`);
    } else {
      assert.ok(roots.has(frozen.target), `unpinned target: ${pin.name}/${edge.name}`);
      assert.equal(
        actual,
        roots.get(frozen.target),
        `dependency edge changed: ${pin.name}/${edge.name}`,
      );
    }
  }
}

export const dependencyArchiveMagic = Buffer.from('relavium-budget-replay-dependencies-v1\n');

export function snapshotDependencyClosure(repository, owned, pins, portableBytes) {
  assert.equal(pins.schemaVersion, 2);
  assert.ok(Buffer.isBuffer(portableBytes), 'frozen portable dependency bytes required');
  assert.ok(
    portableBytes.subarray(0, dependencyArchiveMagic.length).equals(dependencyArchiveMagic),
    'frozen portable dependency archive version',
  );
  let offset = dependencyArchiveMagic.length;
  const copied = new Map();
  const files = [];
  for (const pin of pins.packages) {
    assert.ok(pin.relativePackageRoot.startsWith('node_modules/'));
    assert.equal(
      portable(relative(owned, resolve(owned, pin.relativePackageRoot))),
      pin.relativePackageRoot,
    );
    assert.ok(!copied.has(pin.relativePackageRoot), `duplicate package root: ${pin.name}`);
    const target = join(owned, 'dependencies', pin.relativePackageRoot);
    copied.set(pin.relativePackageRoot, target);
    for (const file of pin.files) {
      assert.equal(portable(relative(target, resolve(target, file.path))), file.path);
      assert.ok(Number.isSafeInteger(file.bytes) && file.bytes >= 0, 'invalid portable byte count');
      assert.ok(
        offset + file.bytes <= portableBytes.length,
        `truncated portable archive: ${pin.name}/${file.path}`,
      );
      const bytes = portableBytes.subarray(offset, offset + file.bytes);
      offset += file.bytes;
      assert.equal(bytes.length, file.bytes, `${pin.name}/${file.path}`);
      assert.equal(digest(bytes), file.sha256, `${pin.name}/${file.path}`);
      const destination = join(target, file.path);
      mkdirSync(dirname(destination), { recursive: true });
      writeFileSync(destination, bytes);
      files.push({
        ...file,
        path: portable(relative(owned, destination)),
        package: pin.relativePackageRoot,
      });
    }
    const metadata = readFileSync(join(target, 'package.json'));
    assert.equal(digest(metadata), pin.packageJsonSha256, pin.name);
    const parsed = JSON.parse(metadata.toString('utf8'));
    assert.equal(parsed.name, pin.name);
    assert.equal(parsed.version, pin.version);
    assert.equal(pin.baselineLockPackageKey, `${pin.name}@${pin.version}`);
    if (pin.name === 'better-sqlite3') {
      const root = resolve(repository, pin.relativePackageRoot);
      assert.equal(portable(relative(repository, root)), pin.relativePackageRoot);
      assert.equal(realpathSync(root), root, `native package root redirected: ${pin.name}`);
      assert.equal(
        digest(readFileSync(join(root, 'package.json'))),
        pin.packageJsonSha256,
        'native SQLite package must match the frozen source version',
      );
      // The native build remains the documented platform exception, captured and hashed for THIS run.
      const path = 'build/Release/better_sqlite3.node';
      const bytes = readFileSync(join(root, path));
      const destination = join(target, path);
      mkdirSync(dirname(destination), { recursive: true });
      writeFileSync(destination, bytes);
      files.push({
        path: portable(relative(owned, destination)),
        bytes: bytes.length,
        sha256: digest(bytes),
        package: pin.relativePackageRoot,
        platformNative: true,
      });
    }
  }
  assert.equal(offset, portableBytes.length, 'unlisted trailing portable dependency bytes');
  // No installed portable package is read or executed. Reconstruct the immutable captured lookup graph.
  for (const pin of pins.packages) {
    const root = copied.get(pin.relativePackageRoot);
    for (const edge of pin.edges) {
      if (edge.builtin || edge.absent) continue;
      const link = join(root, 'node_modules', edge.name);
      if (existsSync(link)) {
        assert.equal(realpathSync(link), copied.get(edge.target));
        continue;
      }
      mkdirSync(dirname(link), { recursive: true });
      symlinkSync(copied.get(edge.target), link, 'dir');
    }
  }
  for (const entry of pins.rootImports) {
    assert.ok(copied.has(entry.target), entry.name);
    const link = join(owned, 'node_modules', entry.name);
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(copied.get(entry.target), link, 'dir');
  }
  // Check the reconstructed lookup, including absent edges, so root imports cannot change a peer's presence.
  for (const pin of pins.packages) verifyEdges(copied.get(pin.relativePackageRoot), pin, copied);
  files.sort((a, b) => byCodeUnit(a.path, b.path));
  const runtime = {
    files,
    packages: pins.packages.map(({ name, relativePackageRoot, edges }) => ({
      name,
      relativePackageRoot,
      edges,
    })),
    rootImports: pins.rootImports,
  };
  writeFileSync(join(owned, 'dependency-runtime.json'), `${JSON.stringify(runtime, null, 2)}\n`);
  return runtime;
}

// The previous reader and its closed graph stay frozen. Only imports from
// the current producer may select this separate, dependency-free Zod build.
export function addProducerZod(repository, owned, runtime) {
  const version = '4.6.7';
  const relativePackageRoot = 'producer/zod@' + version;
  const source = join(repository, 'node_modules/.pnpm', 'zod@' + version, 'node_modules/zod');
  assert.equal(realpathSync(source), source, 'Producer validator root changed');
  assert.equal(
    lookup(join(repository, 'packages/shared'), 'zod'),
    source,
    'Producer validator version changed',
  );
  const target = join(owned, 'dependencies', relativePackageRoot);
  const inventory = [];
  const paths = readdirSync(source, { recursive: true })
    .map(portable)
    .filter((path) => !path.startsWith('src/') && /\.(?:[cm]?js|json)$/u.test(path))
    .sort(byCodeUnit);
  for (const path of paths) {
    const original = join(source, path);
    assert.equal(realpathSync(original), original, 'Producer validator file redirected');
    assert.ok(lstatSync(original).isFile());
    const bytes = readFileSync(original);
    inventory.push({ path, bytes: bytes.length, sha256: digest(bytes) });
    const destination = join(target, path);
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, bytes, { flag: 'wx' });
  }
  assert.equal(
    digest(JSON.stringify(inventory)),
    '38fa804789a79b7c2a6a5a514ceeb0c92873ab21c3bf410afc7a7264610d23c8',
    'Changed producer Zod package requires inventory review',
  );
  const metadata = JSON.parse(readFileSync(join(target, 'package.json'), 'utf8'));
  assert.equal(metadata.version, version);
  assert.equal(metadata.name, 'zod');
  assert.deepEqual(declaredEdges(metadata), []);
  const producer = join(owned, 'producer');
  mkdirSync(join(producer, 'node_modules'), { recursive: true });
  symlinkSync(target, join(producer, 'node_modules/zod'), 'dir');
  assert.equal(lookup(producer, 'zod'), target);
  const predecessor = runtime.rootImports.find((item) => item.name === 'zod');
  assert.equal(
    lookup(join(owned, 'frozen'), 'zod'),
    join(owned, 'dependencies', predecessor.target),
  );
  runtime.packages.push({ name: 'zod', relativePackageRoot, edges: [] });
  runtime.producerZod = relativePackageRoot;
  for (const file of inventory) {
    runtime.files.push({
      ...file,
      path: portable(relative(owned, join(target, file.path))),
      package: relativePackageRoot,
    });
  }
}
