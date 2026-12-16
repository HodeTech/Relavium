import { existsSync } from 'node:fs';
import { basename } from 'node:path';
import { homedir } from 'node:os';
import { expect, it } from 'vitest';

it('isolates both home fallbacks before loading any CLI code', () => {
  const home = homedir();
  expect(basename(home)).toMatch(/^relavium-cli-home-/u);
  expect(process.env['HOME']).toBe(home);
  expect(process.env['USERPROFILE']).toBe(home);
  expect(existsSync(home)).toBe(true);
});
