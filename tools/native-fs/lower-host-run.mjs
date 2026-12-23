/** Bundle the production TypeScript closure afresh, then exercise it in the native image. */
import { createHash, randomBytes } from 'node:crypto';
import { buildHost, requireHostCheckout } from './host-bundle.mjs';
import { readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { creationUncertain, docker, removeOwned, success } from './docker.mjs';

requireHostCheckout();
const tag = process.argv[2];
if (typeof tag !== 'string' || !/^relavium-native-[a-z0-9-]+$/u.test(tag))
  throw new Error('Invalid native image tag');
if (!process.getuid || !process.getgid || /[:,"\r\n\0]/u.test(resolve('.')))
  throw new Error('Lower host requires a POSIX user and a valid Docker bind path');
const outfile = resolve(
  `apps/cli/src/engine/tool-host/.lower-host-${randomBytes(12).toString('hex')}.mjs`,
);
let mayRemoveBundle = true;
let container;
let unknownContainer = false;
let primary;
let primaryFailed = false;
let cleanup;
let cleanupFailed = false;
try {
  const result = await buildHost('apps/cli/src/engine/tool-host/lower-host-fixture.ts', outfile);
  const inputs = Object.keys(result.metafile.inputs).sort();
  if (
    !inputs.includes('apps/cli/src/engine/tool-host/fs.ts') ||
    !inputs.includes('packages/core/src/tools/registry.ts')
  )
    throw new Error('Missing production host or registry source');
  function digest() {
    const hash = createHash('sha256');
    for (const path of [
      ...inputs,
      'pnpm-lock.yaml',
      'tools/native-fs/lower-host-run.mjs',
      'tools/native-fs/host-bundle.mjs',
      'tools/native-fs/docker.mjs',
    ])
      hash.update(path).update('\0').update(readFileSync(path)).update('\0');
    hash.update(readFileSync(outfile));
    return hash.digest('hex');
  }
  const binding = digest();
  process.stdout.write(
    `lower host fixture source and bundle SHA256 ${binding} (${inputs.length} inputs)\n`,
  );
  const name = `relavium-lower-host-${randomBytes(12).toString('hex')}`;
  unknownContainer = true;
  const created = docker([
    'create',
    '--name',
    name,
    '--network=none',
    '--user',
    `${process.getuid()}:${process.getgid()}`,
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges',
    '--volume',
    `${resolve('.')}:/source:ro`,
    tag,
    'node',
    `/source/${outfile.slice(resolve('.').length + 1)}`,
  ]);
  unknownContainer = creationUncertain(created, name);
  if (!success(created))
    throw new Error(
      unknownContainer
        ? 'Lower host container create uncertain'
        : 'Lower host container create failed',
      { cause: created.error },
    );
  container = name;
  const child = docker(['start', '--attach', name], 120000);
  if (child.stdout) process.stdout.write(child.stdout);
  if (child.stderr) process.stderr.write(child.stderr);
  if (!success(child)) throw new Error('Lower host fixture failed');
  if (digest() !== binding) throw new Error('Lower host source or bundle changed during execution');
} catch (error) {
  primary = error;
  primaryFailed = true;
}
try {
  if (container !== undefined) mayRemoveBundle = removeOwned(container) === undefined;
  if (unknownContainer) mayRemoveBundle = false;
  if (mayRemoveBundle) rmSync(outfile, { force: true });
  else {
    cleanup = new Error(`Lower host container cleanup uncertain; retained bundle ${outfile}`);
    cleanupFailed = true;
  }
} catch (error) {
  cleanup = error;
  cleanupFailed = true;
}
if (primaryFailed && cleanupFailed)
  throw new AggregateError([primary, cleanup], 'Lower host fixture and cleanup failed');
if (primaryFailed) throw primary;
if (cleanupFailed) throw cleanup;
