/** Candidate for relavium-catalog/test/fixtures/catalog-comparison-v1/pins.json.
 * Change only after running the publisher comparison. The Zod 4 handoff is recorded
 * in docs/roadmap/phases/phase-2.7/pr-118-dependencies.md. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const pins = new Map([
  ['contract.json', '028d5afb538823424a5c544e12eac75f622a6f4a8296aeb7ed54c917fb68f704'],
  ['client-review-v1.json', 'ef5a3107ff0bba97b4668c2d5573bf7fb05c4dfc1822cdc593823bdd590c13a9'],
  ['native-review-v1.json', '3bd9ab701d72fe4d207039c79c742e86349db8b08872f56b529b8091f3d0ab2e'],
]);
const root = mkdtempSync(join(tmpdir(), 'catalog-export-'));
try {
  const target = join(root, 'review');
  execFileSync(
    process.execPath,
    [fileURLToPath(new URL('./export-contract.mjs', import.meta.url)), target],
    { stdio: 'inherit' },
  );
  const digest = (name) =>
    createHash('sha256')
      .update(readFileSync(join(target, name)))
      .digest('hex');
  for (const [name, pin] of pins)
    assert.equal(digest(name), pin, 'Publisher review required for ' + name);
  const contract = JSON.parse(readFileSync(join(target, 'contract.json'), 'utf8'));
  for (const key of ['validator', 'schema', 'examples']) {
    const { name, sha256 } = contract[key];
    assert.equal(digest(name), sha256, 'Export digest mismatch for ' + key);
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}
