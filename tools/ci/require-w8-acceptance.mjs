import { isMainModule } from './tool-entry.mjs';
import assert from 'node:assert/strict';

export function requireW8Acceptance(needs) {
  assert.ok(
    needs !== null && typeof needs === 'object' && !Array.isArray(needs),
    'W8_ACCEPTANCE_RESULTS_MISSING',
  );
  for (const id of ['wire-mutations', 'usage-mutations']) {
    const job = needs[id];
    assert.ok(
      job !== null && typeof job === 'object' && job.result === 'success',
      `W8_ACCEPTANCE_JOB_NOT_SUCCESSFUL: ${id}`,
    );
  }
}
if (isMainModule(import.meta.url)) {
  requireW8Acceptance(JSON.parse(process.env.RELAVIUM_W8_JOB_RESULTS ?? 'null'));
}
