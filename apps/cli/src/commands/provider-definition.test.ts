import { existsSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readProviderDefinition } from '../providers/definition-file.js';
import { captureIo } from '../test-support.js';
import { executeLazyCommand } from './lazy-dispatch.js';

vi.mock('./dispatch.js', () => {
  throw new Error('Provider validation crossed the runtime boundary.');
});

const toml = `schema_version = 1
id = "example-ai"
name = "Example AI"
protocol = "openai-chat"
base_url = "https://api.example.com/v1"
[auth]
mode = "bearer"
[[models]]
id = "Team/Model-1"
`;
const yaml = `schema_version: 1
id: example-ai
name: Example AI
protocol: openai-chat
base_url: https://api.example.com/v1
auth:
  mode: bearer
models:
  - id: Team/Model-1
`;

let cwd: string;
beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), 'relavium-provider-definition-'));
  vi.stubEnv('HOME', cwd);
  vi.stubEnv('USERPROFILE', cwd);
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(cwd, { recursive: true, force: true });
});

async function invoke(action: 'validate' | 'import' | 'explain', argument: string, json = true) {
  const output = captureIo();
  const code = await executeLazyCommand(
    `provider.${action}`,
    { positionals: [argument], options: {} },
    {
      io: output.io,
      global: { cwd, json, color: false, configPath: undefined, verbosity: 'normal' },
    },
  );
  return { code, out: output.out(), err: output.err() };
}

function validate(file: string, json = true) {
  return invoke('validate', file, json);
}

describe('provider validate', () => {
  it('reads equivalent TOML and YAML through the same decoder and emits one offline JSON result', async () => {
    writeFileSync(join(cwd, 'example.toml'), toml);
    writeFileSync(join(cwd, 'example.yaml'), yaml);
    expect(readProviderDefinition('example.toml', cwd)).toEqual(
      readProviderDefinition('example.yaml', cwd),
    );
    const output = await validate('example.toml');
    expect(output).toMatchObject({ code: 0, err: '' });
    expect(JSON.parse(output.out)).toMatchObject({
      schemaVersion: 1,
      action: 'provider validate',
      status: 'ok',
      provider: 'example-ai',
      valid: true,
      diagnostics: [],
    });
    expect(output.out).toMatch(/"definitionSha256":"[a-f0-9]{64}"/u);
    expect(existsSync(join(cwd, '.relavium'))).toBe(false);
  });

  it.each([
    ['duplicate YAML', 'example.yaml', yaml + 'id: another\n'],
    [
      'unused YAML anchor',
      'example.yaml',
      yaml.replace('name: Example AI', 'name: &description Example AI'),
    ],
    ['YAML tag', 'example.yaml', yaml.replace('name: Example AI', 'name: !!str Example AI')],
    ['second YAML document', 'example.yaml', yaml + '---\n{}\n'],
    ['TOML table depth', 'example.toml', toml + '[a.b.c.d.e.f.g.h.i.j.k.l.m]\ntest = 1\n'],
    ['non-data TOML timestamp', 'example.toml', 'description = 2026-12-01T00:00:00Z\n' + toml],
  ])('refuses %s before a provider can use it', async (_label, file, source) => {
    writeFileSync(join(cwd, file), source);
    const result = await validate(file);
    expect(result.code).toBe(2);
    expect(JSON.parse(result.out)).toMatchObject({
      schemaVersion: 1,
      action: 'provider validate',
      status: 'refused',
      reason: 'invalid_definition',
      valid: false,
    });
    expect(result.err).toBe('');
  });

  it('limits file reads and refuses malformed UTF-8 and symbolic links', async () => {
    writeFileSync(join(cwd, 'bytes.toml'), Buffer.from([0xff]));
    writeFileSync(join(cwd, 'oversize.toml'), Buffer.alloc(256 * 1024 + 1));
    expect(readProviderDefinition('bytes.toml', cwd)).toMatchObject({
      valid: false,
      diagnostics: [{ code: 'encoding' }],
    });
    expect(readProviderDefinition('oversize.toml', cwd)).toMatchObject({
      valid: false,
      diagnostics: [{ code: 'read' }],
    });
    if (process.platform !== 'win32') {
      writeFileSync(join(cwd, 'example.toml'), toml);
      symlinkSync('example.toml', join(cwd, 'linked.toml'));
      expect((await validate('linked.toml')).code).toBe(2);
    }
  });

  it('renders field guidance without echoing rejected URLs or unknown keys', async () => {
    writeFileSync(
      join(cwd, 'bad.yaml'),
      yaml.replace(
        'https://api.example.com/v1',
        'https://api.example.com/v1?token=VALUE_SENTINEL',
      ) + 'KEY_SENTINEL: private\n',
    );
    for (const json of [true, false]) {
      const result = await validate('bad.yaml', json);
      expect(result.code).toBe(2);
      expect(result.out + result.err).toContain('base_url');
      expect(result.out + result.err).not.toMatch(/SENTINEL|private/u);
    }
  });
});

describe('provider draft lifecycle', () => {
  it('persists a draft across invocations without joining the legacy live provider set', async () => {
    writeFileSync(join(cwd, 'example.toml'), toml);
    writeFileSync(join(cwd, 'example.yaml'), yaml);
    const imported = await invoke('import', 'example.toml');
    expect(imported).toMatchObject({ code: 0, err: '' });
    expect(JSON.parse(imported.out)).toMatchObject({
      action: 'provider import',
      status: 'ok',
      state: 'draft',
      revision: 1,
      provider: 'example-ai',
    });
    expect(await invoke('import', 'example.yaml')).toEqual(imported);
    const explained = await invoke('explain', 'example-ai');
    expect(explained).toMatchObject({ code: 0, err: '' });
    expect(JSON.parse(explained.out)).toMatchObject({
      action: 'provider explain',
      state: 'draft',
      protocol: 'openai-chat',
      routeCount: 1,
      modelCount: 1,
    });
    writeFileSync(join(cwd, 'different.toml'), toml.replace('/v1', '/different'));
    expect(await invoke('import', 'different.toml')).toMatchObject({
      code: 2,
      out: '{"schemaVersion":1,"action":"provider import","status":"refused","reason":"conflict"}\n',
    });
    expect(await invoke('explain', 'example-ai')).toEqual(explained);
  });

  it('keeps an unopened home untouched for an invalid import or a missing draft', async () => {
    writeFileSync(join(cwd, 'reserved.toml'), toml.replace('example-ai', 'openai'));
    expect((await invoke('import', 'reserved.toml')).code).toBe(2);
    expect((await invoke('explain', 'example-ai')).code).toBe(2);
    expect(existsSync(join(cwd, '.relavium'))).toBe(false);
  });
});
