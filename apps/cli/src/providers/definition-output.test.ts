import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { readProviderDefinition } from './definition-file.js';
import {
  definitionFormatFromPath,
  publishProviderDefinition,
  renderProviderDefinition,
  scaffoldProviderDefinition,
} from './definition-output.js';

describe('portable provider file output', () => {
  it.each(['toml', 'yaml'] as const)('round-trips an editable %s definition', (format) => {
    const path = mkdtempSync(join(tmpdir(), 'relavium-portable-output-'));
    try {
      const file = `example-ai.${format}`;
      const definition = scaffoldProviderDefinition('example-ai');
      const text = renderProviderDefinition(definition, format);
      if (text === undefined) throw new Error('Expected editable template bytes.');
      expect(definitionFormatFromPath(file)).toBe(format);
      expect(text.endsWith('\n')).toBe(true);
      writeFileSync(join(path, file), text);
      expect(readProviderDefinition(file, path)).toMatchObject({ valid: true, definition });
    } finally {
      rmSync(path, { force: true, recursive: true });
    }
  });

  it('publishes the portable bytes without replacing an existing file or leaving a temp file', () => {
    const root = mkdtempSync(join(tmpdir(), 'relavium-portable-publish-'));
    try {
      const target = join(root, 'provider.toml');
      expect(publishProviderDefinition(target, 'first\n')).toBe('written');
      expect(publishProviderDefinition(target, 'second\n')).toBe('conflict');
      expect(readFileSync(target, 'utf8')).toBe('first\n');
      expect(readdirSync(root)).toEqual(['provider.toml']);
      if (process.platform !== 'win32') expect(statSync(target).mode & 0o077).toBe(0);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });
});
