/** Thin filesystem/exit adapter for the ADR-0111 emitted ESM graph guard of an ordinary build. */
import { readFileSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BundleClosureError, checkBundleClosure } from './closure.mjs';
import { MODE_EVIDENCE, emittedInventory } from './inventory.mjs';

const packageDirectory = fileURLToPath(new URL('../../apps/cli/', import.meta.url));

// Inspect the emitted graph. Even a type-only named specifier inside a
// value import can retain the whole runtime in the Home startup path.
function checkHomeImports(outputs) {
  const home = Object.keys(outputs).find(
    (path) => outputs[path].entryPoint === 'src/home/drive-home.tsx',
  );
  if (!home) throw new BundleClosureError('HOME_ENTRY', 'Home needs a lazy entry');
  const pending = new Set([home]);
  for (const path of pending) {
    const { inputs, imports } = outputs[path];
    for (const input of ['src/chat/session-host.ts', 'src/commands/chat.ts']) {
      if (inputs[input]?.bytesInOutput > 0)
        throw new BundleClosureError('HOME_IMPORT', `Home eagerly loads ${input}`);
    }
    for (const edge of imports) {
      if (!edge.external && edge.kind === 'import-statement') pending.add(edge.path);
    }
  }
}

// The shared dispatcher is evaluated even on plain or JSON chat. Walk
// static edges only. A later interactive choice may import the terminal UI.
function checkDispatchImports(outputs) {
  const entry = Object.keys(outputs).find(
    (path) => outputs[path].entryPoint === 'src/commands/dispatch.ts',
  );
  if (!entry)
    throw new BundleClosureError('DISPATCH_ENTRY', 'expected the lazy command dispatcher');
  const pending = new Set([entry]);
  for (const path of pending) {
    for (const edge of outputs[path].imports) {
      if (edge.kind !== 'import-statement') continue;
      if (!edge.external) pending.add(edge.path);
      else if (/^(?:react|ink)(?:\/|$)/u.test(edge.path)) {
        throw new BundleClosureError(
          'DISPATCH_IMPORT',
          `headless commands eagerly load ${edge.path}`,
        );
      }
    }
  }
}

function checkPortableProviderImports(outputs) {
  const entries = ['provider-definition', 'provider-definition-files'].map((command) => {
    const entry = Object.entries(outputs).find(
      ([, output]) => output.entryPoint === `src/commands/${command}.ts`,
    )?.[0];
    if (entry === undefined)
      throw new BundleClosureError(
        'PROVIDER_DEFINITION_ENTRY',
        'portable commands need a lazy entry',
      );
    return entry;
  });
  const allowedParsers = new Set(['yaml', 'smol-toml', 'zod', 'zod/v4']);
  const pending = new Set(entries);
  for (const path of pending) {
    for (const edge of outputs[path].imports) {
      if (edge.kind !== 'import-statement') continue;
      if (!edge.external) pending.add(edge.path);
      else if (!isBuiltin(edge.path) && !allowedParsers.has(edge.path)) {
        throw new BundleClosureError(
          'PROVIDER_DEFINITION_IMPORT',
          `offline provider definition commands load ${edge.path}`,
        );
      }
    }
  }
}

try {
  // An ordinary build is map-free: its metafile is the only unpublished file it may leave in dist.
  const metafile = JSON.parse(
    readFileSync(join(packageDirectory, 'dist/metafile-esm.json'), 'utf8'),
  );
  const report = checkBundleClosure({
    metafile,
    manifest: JSON.parse(readFileSync(join(packageDirectory, 'package.json'), 'utf8')),
    files: emittedInventory(packageDirectory, { privateFiles: ['metafile-esm.json'] }),
    modeEvidence: MODE_EVIDENCE,
    maps: 'none',
  });
  checkPortableProviderImports(metafile.outputs);
  checkHomeImports(metafile.outputs);
  checkDispatchImports(metafile.outputs);
  console.log(
    `✓ CLI finite ESM closure: ${report.outputs.length} output(s), ${report.inputs.length} input(s), ` +
      `${report.dependencies.length} declared external dependencies; engine inlined; map-free; ` +
      (report.modeEvidence === 'posix'
        ? 'POSIX modes verified.'
        : 'POSIX modes not observable on Windows (graph evidence only).'),
  );
} catch (error) {
  console.error(
    error instanceof BundleClosureError
      ? `✗ CLI bundle closure: ${error.message}`
      : '✗ CLI bundle closure: cannot read valid build inventory — build the CLI first.',
  );
  process.exitCode = 1;
}
