import { lstatSync, opendirSync, type BigIntStats } from 'node:fs';
import { basename, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { canonicalProjectPath } from '../config/paths.js';
import { isWithinFsRoot } from '../engine/tool-host/fs-policy.js';
import { CliError } from '../process/errors.js';
import {
  scanExportCatalog,
  fileStem,
  MAX_CATALOG_DIRECTORY_ENTRIES,
} from '../workflows/catalog.js';

export function changedExport(): CliError {
  return new CliError(
    'invalid_invocation',
    'The export destination changed. Run /export again to review it.',
  );
}

const kinds = ['workflows', 'agents'] as const;

function stamp({ dev, ino, size, ctimeNs, mtimeNs }: BigIntStats) {
  return { dev, ino, size, ctimeNs, mtimeNs };
}

// Compare only catalog files, never the temporary file or directory times
// changed by our own placement. Follow a linked entry only inside the root.
function inventory(root: string) {
  const files = new Map<string, unknown>();
  const unreadable = () =>
    new CliError(
      'invalid_invocation',
      'Could not read the workflows or agents catalog. Check directory access and the entry limit.',
    );
  const include = (kind: string, dir: string, entry: { name: string }) => {
    if (!/\.ya?ml$/iu.test(entry.name)) return;
    if (entry.name.includes('\ufffd')) throw changedExport();
    const file = join(dir, entry.name);
    const linked = lstatSync(file, { bigint: true });
    const target = linked.isSymbolicLink() ? canonicalProjectPath(file) : undefined;
    const inside =
      target && isWithinFsRoot(root, target) ? lstatSync(target, { bigint: true }) : undefined;
    files.set(join(kind, entry.name), {
      dir,
      file: stamp(linked),
      target,
      inside: inside && stamp(inside),
    });
  };
  const collect = (kind: string) => {
    const path = join(root, kind);
    const catalog = lstatSync(path, { throwIfNoEntry: false });
    // discoverCatalog owns the invocation diagnostic for a non-directory.
    if (!catalog || (!catalog.isDirectory() && !catalog.isSymbolicLink())) return;
    const dir = canonicalProjectPath(path);
    if (!dir || !isWithinFsRoot(root, dir)) throw unreadable();
    const stream = opendirSync(dir);
    try {
      for (let i = 0; ; i++) {
        const entry = stream.readSync();
        if (!entry) break;
        if (i >= MAX_CATALOG_DIRECTORY_ENTRIES) throw unreadable();
        include(kind, dir, entry);
      }
    } finally {
      stream.closeSync();
    }
  };
  try {
    for (const kind of kinds) collect(kind);
    return files;
  } catch (error) {
    if (error instanceof CliError) throw error;
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') throw changedExport();
    throw unreadable();
  }
}

/** The fixed-seed path keeps ordinary catalog rules, including invalid
 * documents reserving their stems. A rewrite may ignore its own claims
 * only. Its descriptor and digest are checked by the replacement writer. */
export function exportCatalog(root: string, cwd: string, homeDir: string) {
  const before = inventory(root);
  const owners = new Map<string, string | undefined>();
  const claim = (slug: string, path: string) => {
    const id = slug.toLowerCase();
    owners.set(id, owners.has(id) && owners.get(id) !== path ? undefined : path);
  };
  for (const path of before.keys()) claim(fileStem(basename(path).toLowerCase()), path);
  const scan = (kind: (typeof kinds)[number]) => {
    const catalog = scanExportCatalog({ projectConfigDir: root, kind, cwd, homeDir });
    for (const entry of catalog.entries) claim(entry.slug, join(kind, basename(entry.path)));
    return catalog;
  };
  const workflows = scan('workflows');
  scan('agents');
  const current = (target?: string) => {
    const now = inventory(root);
    if (!target) return isDeepStrictEqual(before, now);
    const skip = join('workflows', target);
    now.delete(skip);
    const expected = new Map(before);
    expected.delete(skip);
    return isDeepStrictEqual(expected, now);
  };
  return {
    taken: new Set(owners.keys()),
    assertFits: workflows.assertFits,
    owns: (id: string) => {
      const actual = owners.get(id);
      const expected = join('workflows', id + '.relavium.yaml');
      // Replacement and inventory checks both use the exact reviewed path.
      // On a case-insensitive volume the marker can match an alias.
      if (actual !== expected && actual?.toLowerCase() === expected)
        throw new CliError(
          'invalid_invocation',
          'Export filename case changed. Restore its lowercase spelling and run /export again.',
        );
      return actual === expected;
    },
    current,
    verify: (target?: string) => {
      if (!current(target)) throw changedExport();
    },
  };
}
