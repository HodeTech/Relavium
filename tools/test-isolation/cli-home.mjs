import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { afterAll, expect } from 'vitest';

// Isolate the fallback to os.homedir() before CLI modules load. Tests can still
// select a more specific fixture, including a previously installed signed feed.
if (expect.getState().testPath?.split(sep).join('/').includes('/apps/cli/')) {
  const directory = mkdtempSync(join(tmpdir(), 'relavium-cli-home-'));
  const prior = { HOME: process.env['HOME'], USERPROFILE: process.env['USERPROFILE'] };
  process.env['HOME'] = directory;
  process.env['USERPROFILE'] = directory;
  afterAll(() => {
    for (const [key, value] of Object.entries(prior)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(directory, { recursive: true, force: true });
  });
}
