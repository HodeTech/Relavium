/** Offline counterpart of relavium-catalog/test/fixtures/catalog-comparison-v1/pins.json.
 * Change together with a reviewed publisher comparison when the wire contract changes. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const pins = new Map([
  ['contract.json', '770673fe3c26791a0ad2ba3c4f257b825b4c26b5840e4c217d7eff21bc98d79d'],
  ['client-review-v1.json', '21dde0850bceef67c79acc235f4cab6cae75bb285fb7caf30f4e899b972ed347'],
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
