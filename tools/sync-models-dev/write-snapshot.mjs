import { mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

// A same-filesystem rename publishes only a complete snapshot. The private
// sibling directory keeps the staging name exclusive even across concurrent syncs.
export function writeSnapshot(target, source, write = writeFileSync) {
  const scratch = mkdtempSync(join(dirname(target), '.catalog-'));
  try {
    const staged = join(scratch, 'snapshot.tmp');
    write(staged, source);
    renameSync(staged, target);
  } finally {
    rmSync(scratch, { force: true, recursive: true });
  }
}
