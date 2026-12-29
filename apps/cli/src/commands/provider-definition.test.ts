import { installProviderPredecessor } from './provider-predecessor.test-support.js';
import { recordingCase, verifyRecording } from '../diagnostics/recording.test-support.js';
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as database from '@relavium/db';
import { createProviderDraftStore } from '@relavium/db/provider-drafts';
import { CATALOG_SNAPSHOT } from '@relavium/llm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as catalogProfile from '../engine/signed-catalog/catalog-profile.js';
import { bundledProviderDefinitions } from '../engine/signed-catalog/setup-proposals.js';
import { readProviderDefinition } from '../providers/definition-file.js';
import { previewProviderRoute } from '../providers/route-preview.js';
import { captureIo } from '../test-support.js';
import { executeLazyCommand } from './lazy-dispatch.js';
import type { CommandInput } from './input.js';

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

async function invoke(
  action: 'enable' | 'disable' | 'remove' | 'validate' | 'import' | 'explain' | 'init' | 'export',
  argument: string,
  json = true,
  options: CommandInput['options'] = {},
) {
  const output = captureIo();
  const code = await executeLazyCommand(
    `provider.${action}`,
    { positionals: [argument], options },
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
    [
      'excessive YAML nesting',
      'example.yaml',
      yaml + 'deep: ' + '['.repeat(40) + '1' + ']'.repeat(40),
    ],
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

  recordingCase('records a validation refusal through the CLI command', async () => {
    await verifyRecording(['validation_failed'], async () => {
      writeFileSync(join(cwd, 'bad.yaml'), 'PRIVATE_INPUT: bad');
      expect((await validate('bad.yaml', true)).code).toBe(2);
    });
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

  it('suggests supported enum values without echoing the rejected value', async () => {
    writeFileSync(join(cwd, 'bad.yaml'), yaml.replace('openai-chat', 'WRONG_PROTOCOL_SENTINEL'));
    const output = await validate('bad.yaml', false);
    expect(output.err).toContain('openai-chat, openai-responses, anthropic-messages, gemini');
    expect(output.err).not.toContain('WRONG_PROTOCOL_SENTINEL');
  });

  it('admits the same large portable model list in both formats', async () => {
    const ids = Array.from(
      { length: 500 },
      (_, index) => `Team/Model-${index}-${'-'.repeat(243)}x`,
    );
    writeFileSync(
      join(cwd, 'many.toml'),
      toml.slice(0, toml.indexOf('[[models]]')) +
        ids.map((id) => `[[models]]\nid = "${id}"\n`).join(''),
    );
    writeFileSync(
      join(cwd, 'many.yaml'),
      yaml.slice(0, yaml.indexOf('models:')) +
        'models:\n' +
        ids.map((id) => `  - id: "${id}"\n`).join(''),
    );
    const fromToml = await validate('many.toml');
    const fromYaml = await validate('many.yaml');
    expect(fromToml.code).toBe(0);
    expect(fromYaml).toEqual(fromToml);
  });

  it.each(['', '\n'])(
    'rejects credential-shaped text in a portable note with separator %j',
    async (separator) => {
      const pasted = 'sk-' + 'fixture' + separator + 'only1234567890';
      writeFileSync(join(cwd, 'example.yaml'), yaml + `description: ${JSON.stringify(pasted)}\n`);
      const refused = await invoke('import', 'example.yaml');
      expect(refused.code).toBe(2);
      expect(refused.out).not.toContain(pasted);
      expect(JSON.parse(refused.out)).toMatchObject({ valid: false, reason: 'invalid_definition' });
      expect(existsSync(join(cwd, '.relavium'))).toBe(false);
    },
  );
});

describe('provider draft updates', () => {
  it('distinguishes a saved draft, an identical import and a stale replacement in text output', async () => {
    writeFileSync(join(cwd, 'original.toml'), toml);
    writeFileSync(join(cwd, 'revised.toml'), toml.replace('/v1', '/v2'));
    const original = readProviderDefinition('original.toml', cwd);
    if (!original.valid) throw new Error('Expected a valid draft fixture.');
    const replace = '1:' + original.definitionSha256;
    expect((await invoke('import', 'original.toml', false)).out).toContain(
      'Saved draft example-ai',
    );
    expect((await invoke('import', 'original.toml', false)).out).toContain('Draft already saved');
    expect((await invoke('import', 'revised.toml', false)).err).toContain('A different draft');
    expect((await invoke('import', 'revised.toml', false, { replace })).out).toContain(
      'Saved revision 2 of example-ai',
    );
    expect((await invoke('import', 'original.toml', false, { replace })).err).toContain(
      'The draft changed since inspection',
    );
  });

  it('compares the current definition and preserves read-only inspection on updater conflicts', async () => {
    writeFileSync(join(cwd, 'original.toml'), toml);
    writeFileSync(join(cwd, 'revised.toml'), toml.replace('/v1', '/v2'));
    const original = readProviderDefinition('original.toml', cwd);
    const revised = readProviderDefinition('revised.toml', cwd);
    if (!original.valid || !revised.valid) throw new Error('Expected valid draft fixtures.');
    const replace = '1:' + original.definitionSha256;
    const nonexistent = await invoke('import', 'revised.toml', true, { replace });
    expect(JSON.parse(nonexistent.out)).toMatchObject({ reason: 'draft_not_found' });
    expect(existsSync(join(cwd, '.relavium'))).toBe(false);

    expect((await invoke('import', 'original.toml')).code).toBe(0);
    expect(JSON.parse((await invoke('import', 'revised.toml')).out)).toMatchObject({
      reason: 'conflict',
    });
    const saved = await invoke('import', 'revised.toml', true, { replace });
    expect(saved.code).toBe(0);
    expect(JSON.parse(saved.out)).toMatchObject({
      revision: 2,
      definitionSha256: revised.definitionSha256,
      state: 'draft',
    });
    expect(
      JSON.parse((await invoke('import', 'original.toml', true, { replace })).out),
    ).toMatchObject({ reason: 'conflict' });
    const repeated = await invoke('import', 'revised.toml', true, {
      replace: '2:' + revised.definitionSha256,
    });
    expect(JSON.parse(repeated.out)).toMatchObject({ revision: 2 });
    const explained = await invoke('explain', 'example-ai');
    expect(JSON.parse(explained.out)).toMatchObject({
      revision: 2,
      definitionSha256: revised.definitionSha256,
      replaceVersion: '2:' + revised.definitionSha256,
    });
    expect(
      JSON.parse(
        (
          await invoke('import', 'original.toml', true, {
            replace: '2:' + revised.definitionSha256,
          })
        ).out,
      ),
    ).toMatchObject({ revision: 3, definitionSha256: original.definitionSha256 });
    expect(
      JSON.parse((await invoke('import', 'revised.toml', true, { replace })).out),
    ).toMatchObject({ reason: 'conflict' });
  });
});

it.each([
  { recorded: true, code: 1, status: 'failed', reason: 'invalid_saved_draft' },
  { recorded: false, code: 2, status: 'refused', reason: 'draft_not_found' },
])(
  'classifies a missing draft table for replacement when recorded=$recorded',
  async ({ recorded, code, status, reason }) => {
    writeFileSync(join(cwd, 'fixture.toml'), toml);
    expect((await invoke('import', 'fixture.toml')).code).toBe(0);
    const original = readProviderDefinition('fixture.toml', cwd);
    if (!original.valid) throw new Error('Expected a validated fixture.');
    if (recorded) {
      const client = database.createClient(join(cwd, '.relavium', 'history.db'));
      try {
        client.sqlite.exec('DROP TABLE provider_definition_drafts');
      } finally {
        client.sqlite.close();
      }
    } else installProviderPredecessor(join(cwd, '.relavium'), '0030_shallow_lord_tyger');
    const result = await invoke('import', 'fixture.toml', true, {
      replace: '1:' + original.definitionSha256,
    });
    expect(result).toMatchObject({ code, err: '' });
    expect(JSON.parse(result.out)).toMatchObject({ status, reason });
    const inspection = await invoke('explain', 'example-ai');
    expect(inspection.code).toBe(code);
    expect(JSON.parse(inspection.out)).toMatchObject({ status, reason });
  },
);

it('classifies partial registry damage before checking legacy provider collisions', async () => {
  writeFileSync(join(cwd, 'fixture.toml'), toml);
  expect((await invoke('import', 'fixture.toml')).code).toBe(0);
  const original = readProviderDefinition('fixture.toml', cwd);
  if (!original.valid) throw new Error('Expected a validated fixture.');
  const client = database.createClient(join(cwd, '.relavium', 'history.db'));
  try {
    client.sqlite.exec('PRAGMA foreign_keys = OFF');
    client.sqlite.exec('DROP TABLE llm_providers');
  } finally {
    client.sqlite.close();
  }
  const result = await invoke('import', 'fixture.toml', true, {
    replace: '1:' + original.definitionSha256,
  });
  expect(result).toMatchObject({ code: 1, err: '' });
  expect(JSON.parse(result.out)).toMatchObject({
    status: 'failed',
    reason: 'invalid_saved_draft',
  });
});

it('omits a credential-shaped identifier removed from an earlier schema-valid draft', async () => {
  writeFileSync(join(cwd, 'fixture.toml'), toml);
  const initial = await invoke('import', 'fixture.toml');
  expect(initial.code).toBe(0);
  const checked = readProviderDefinition('fixture.toml', cwd);
  if (!checked.valid) throw new Error('Expected the fixture definition.');
  const synthetic = 'sk-' + 'fixtureonlyabcdefghijkl';
  const client = database.createClient(join(cwd, '.relavium', 'history.db'));
  try {
    const store = createProviderDraftStore(client.db);
    const saved = store.get('example-ai');
    if (saved === undefined) throw new Error('Expected the saved draft.');
    const changed = await store.replace(
      {
        ...checked.definition,
        routes: [
          {
            id: synthetic,
            protocol: 'openai-chat',
            base_url: 'https://example.com/v1',
            auth: { mode: 'bearer' },
          },
        ],
      },
      saved,
      { verifyRegistry: () => true },
    );
    if (changed.kind !== 'updated') throw new Error('Expected the schema-valid fixture revision.');
    const repaired = await invoke('import', 'fixture.toml', true, {
      replace: '2:' + changed.draft.definitionSha256,
    });
    expect(repaired.code).toBe(0);
    expect(repaired.out).not.toContain(synthetic);
    expect(JSON.parse(repaired.out)).toMatchObject({
      revision: 3,
      removedRoutes: [],
      removedRouteIdentifiersOmitted: true,
    });
  } finally {
    client.sqlite.close();
  }
});

describe('qualified model inspection', () => {
  async function explain(model: string, options: CommandInput['options'] = {}, json = true) {
    const output = captureIo();
    const code = await executeLazyCommand(
      'models.explain',
      { positionals: [model], options },
      {
        io: output.io,
        global: { cwd, json, color: false, configPath: undefined, verbosity: 'normal' },
      },
    );
    return { code, out: output.out(), err: output.err() };
  }

  it('can explain every exact shipped pair while keeping published routes authoritative', async () => {
    const packaged = bundledProviderDefinitions();
    let legacy = 0;
    for (const model of Object.values(CATALOG_SNAPSHOT)) {
      const { provider, modelId } = model;
      const published = packaged
        .find(({ id }) => id === provider)
        ?.models?.find(({ id }) => id === modelId);
      const result = await explain(provider + '/' + modelId);
      expect(result.code, modelId).toBe(0);
      expect(result.err).toBe('');
      const row: unknown = JSON.parse(result.out);
      if (published !== undefined) {
        expect(row).toMatchObject({
          provider,
          model: modelId,
          source: 'builtin-catalog',
          route: published.route ?? 'default',
        });
        continue;
      }
      legacy += 1;
      expect(row).toMatchObject({
        provider,
        model: modelId,
        source: 'builtin-snapshot',
        route: 'default',
        contextTokens: model.contextWindowTokens,
        maxOutputTokens: model.maxOutputTokens,
      });
      expect(row).not.toHaveProperty('toolRoundTrip');
      expect(row).not.toHaveProperty('textStreaming');
      expect(row).not.toHaveProperty('lifecycle');
    }
    expect(legacy).toBe(55);
    expect(existsSync(join(cwd, '.relavium'))).toBe(false);
  });

  it('keeps the compatibility lookup exact and disables it under signed authority', async () => {
    const id = 'anthropic/claude-haiku-4-5';
    const legacy = await explain(id, { route: 'default' }, false);
    expect(legacy.out).toContain('Built-in snapshot');
    expect(legacy.out).toContain('Native API Messages');
    expect(legacy.out).not.toContain('Published catalog');
    expect((await explain(id, { route: 'other' })).code).toBe(2);
    expect((await explain('openai/claude-haiku-4-5')).code).toBe(2);
    expect((await explain('anthropic/Claude-haiku-4-5')).code).toBe(2);
    const mismatch = await explain('openai/gpt-5.5', { route: 'default' });
    expect(mismatch.code).toBe(2);
    expect((await explain('openai/gpt-5.5', { route: 'default' }, false)).err).toContain(
      '--route responses',
    );
    expect(JSON.parse(mismatch.out)).toMatchObject({
      reason: 'model_route_not_found',
      routes: ['responses'],
    });
    const profile = vi.spyOn(catalogProfile, 'catalogChannelProfile').mockReturnValue({
      channel: 'stable',
      publicRoots: [],
      base: 'https://catalog.example.test',
    });
    try {
      expect((await explain(id)).code).toBe(2);
    } finally {
      profile.mockRestore();
    }
  });

  it('keeps the exact built-in listing in a fresh home without opening history', async () => {
    const reader = vi.spyOn(database, 'openReadOnlyClient').mockImplementation(() => {
      throw new Error('The bundled lookup unexpectedly opened history.');
    });
    try {
      mkdirSync(join(cwd, '.relavium'));
      expect(JSON.parse((await explain('openai/gpt-5.5')).out)).toMatchObject({
        route: 'responses',
        source: 'builtin-catalog',
      });
      expect((await explain('openai/gpt-5.5', { route: 'default' })).code).toBe(2);
      expect(JSON.parse((await explain('gemini/gemini-4-carbon')).out)).toMatchObject({
        maxOutputTokens: 65536,
        source: 'builtin-catalog',
      });
      expect(reader).not.toHaveBeenCalled();
    } finally {
      reader.mockRestore();
    }
  });

  it('reports the known native tool restriction on a compatibility entry', async () => {
    const result = await explain('gemini/gemini-3.5-live-translate-preview', {}, false);
    expect(result.out).toContain('This model does not support tool calls.');
    expect(result.out).not.toContain('tool access are unverified');
  });

  it('labels differing snapshot limits without replacing the published declaration', async () => {
    const id = 'gemini/gemini-4-carbon';
    const human = await explain(id, {}, false);
    expect(human.out).toContain('Published catalog · Maximum output  65536');
    expect(human.out).toContain('Built-in snapshot · Maximum output 32768');
    expect(human.out).toContain('an explicit output cap is limited to the snapshot maximum');
    const incomplete = await explain('anthropic/claude-haiku-5-5', {}, false);
    expect(incomplete.out).toContain('Published catalog · Context window  Unknown');
    expect(incomplete.out).toContain('Built-in snapshot · Context window 1000000');
    expect(JSON.parse((await explain(id)).out)).toMatchObject({ maxOutputTokens: 65536 });
  });

  it('distinguishes the native API from a published route without probing an account', async () => {
    const result = await explain('openai/gpt-6.1-terra', {}, false);
    expect(result.code).toBe(0);
    expect(result.out).toContain('Route responses · Published catalog');
    expect(result.out).toContain('Native API Chat Completions · Destination unchecked');
    expect(result.out).toContain('Selecting this model does not switch APIs.');
    expect(result.out).toContain(
      'Official endpoint only · This model requires the Responses API for tool calls.',
    );
    expect(JSON.parse((await explain('openai/gpt-6.1-terra')).out)).not.toHaveProperty('nativeApi');
  });

  it.each([
    ['openai', 'responses', 'gpt-6.3-astra', 128000],
    ['openrouter', 'default', 'openai/gpt-6.3-astra', 128000],
    ['amazon-bedrock', 'responses', 'us.openai.gpt-6.3-astra', 130000],
    ['amazon-bedrock', 'responses', 'global.openai.gpt-6.3-astra', 130000],
  ] as const)(
    'explains %s/%s/%s as packaged metadata without opening setup',
    async (provider, route, model, maxOutputTokens) => {
      const id = provider + '/' + model;
      const result = await explain(id);
      expect(result.code).toBe(0);
      expect(JSON.parse(result.out)).toMatchObject({
        provider,
        model,
        route,
        source: provider === 'openai' ? 'builtin-catalog' : 'published-catalog',
        contextTokens: 1050000,
        maxOutputTokens,
        textStreaming: 'unverified',
        toolRoundTrip: 'unverified',
      });
      expect(await explain(model, { provider, route })).toEqual(result);
      const human = await explain(id, {}, false);
      expect(human.out).not.toContain('Public listing only');
      if (provider === 'openai') expect(human.out).toContain('Native API');
      else expect(human.out).not.toContain('Native API');
      expect((await explain(id, { route: 'other' })).code).toBe(2);
      expect((await explain(provider + '/' + model.toUpperCase())).code).toBe(2);
      expect(existsSync(join(cwd, '.relavium'))).toBe(false);
    },
  );

  it('keeps a private registration separate from matching packaged listings', async () => {
    writeFileSync(join(cwd, 'private.yaml'), yaml.replace('example-ai', 'openrouter'));
    expect((await invoke('import', 'private.yaml')).code).toBe(2);
    expect((await explain('openrouter/Team/Model-1')).code).toBe(2);
    expect(JSON.parse((await explain('openrouter/openai/gpt-6.3-astra')).out)).toMatchObject({
      source: 'published-catalog',
    });
  });

  it('reports streaming and tool round trips independently for each exact published model', async () => {
    expect(JSON.parse((await explain('evren/deepseek-v4.1-flash')).out)).toMatchObject({
      textStreaming: 'recorded',
      toolRoundTrip: 'verified',
    });
    expect(JSON.parse((await explain('evren/glm-5.3')).out)).toMatchObject({
      textStreaming: 'recorded',
      toolRoundTrip: 'unverified',
    });
  });

  it('explains a previously registered operator model when a public provider later claims the name', async () => {
    writeFileSync(join(cwd, 'provider.yaml'), yaml);
    expect((await invoke('import', 'provider.yaml')).code).toBe(0);
    const client = database.createClient(join(cwd, '.relavium', 'history.db'));
    try {
      client.sqlite.prepare('INSERT INTO signed_catalog_provider_ids VALUES (?)').run('example-ai');
    } finally {
      client.sqlite.close();
    }
    const result = await explain('example-ai/Team/Model-1');
    expect(result.code).toBe(0);
    expect(JSON.parse(result.out)).toMatchObject({ source: 'operator-draft', revision: 1 });
  });

  it('keeps route-specific limits separate and preserves the exact opaque model ID', async () => {
    writeFileSync(
      join(cwd, 'provider.yaml'),
      yaml +
        `    limits: { context_tokens: 32768 }
  - id: Team/Model-1
    route: local
    limits: { max_output_tokens: 2048 }
routes:
  - id: local
    protocol: openai-chat
    base_url: http://127.0.0.1:11434/v1
    auth: { mode: none }
`,
    );
    expect((await invoke('import', 'provider.yaml')).code).toBe(0);
    const qualified = 'example-ai/Team/Model-1';
    const ambiguous = await explain(qualified);
    expect(ambiguous.code).toBe(2);
    expect(JSON.parse(ambiguous.out)).toMatchObject({
      reason: 'ambiguous_route',
      routes: ['default', 'local'],
    });
    const local = await explain('Team/Model-1', { provider: 'example-ai', route: 'local' });
    expect(local.code).toBe(0);
    expect(local).toEqual(await explain(qualified, { route: 'local' }));
    const entry: unknown = JSON.parse(local.out);
    expect(entry).toMatchObject({
      source: 'operator-draft',
      revision: 1,
      route: 'local',
      reference: { provider: 'example-ai', model: 'Team/Model-1' },
      maxOutputTokens: 2048,
    });
    expect(entry).not.toHaveProperty('contextTokens');
    expect(JSON.parse((await explain(qualified, { route: 'default' })).out)).toMatchObject({
      contextTokens: 32768,
    });
    expect(JSON.parse((await explain('example-ai/team/model-1')).out)).toMatchObject({
      reason: 'model_not_found',
    });
    expect((await explain(qualified, { route: 'local' }, false)).out).toContain(
      'Context window  Unknown',
    );
  });

  it('separates invalid invocation from a classified registry failure', async () => {
    const malformed = await explain('example-ai/Team/Model-1', { provider: true });
    expect(malformed.code).toBe(2);
    expect(JSON.parse(malformed.out)).toMatchObject({
      status: 'refused',
      reason: 'invalid_model_reference',
    });
    mkdirSync(join(cwd, '.relavium', 'history.db'), { recursive: true });
    const failed = await explain('example-ai/Team/Model-1');
    expect(failed).toMatchObject({ code: 1, err: '' });
    expect(JSON.parse(failed.out)).toMatchObject({
      status: 'failed',
      reason: 'registry_unavailable',
    });
    const native = await explain('openai/gpt-5.5');
    expect(native.code).toBe(1);
    expect(JSON.parse(native.out)).toMatchObject({ reason: 'registry_unavailable' });
  });

  it('escapes Unicode line separators without changing the decoded model ID', async () => {
    const model = 'Team/Model' + '\u2028' + 'Suffix';
    writeFileSync(
      join(cwd, 'separator.yaml'),
      yaml.replace('Team/Model-1', '"Team/Model\\u2028Suffix"'),
    );
    expect((await invoke('import', 'separator.yaml')).code).toBe(0);
    const machine = await explain('example-ai/' + model);
    expect(machine.code).toBe(0);
    expect(JSON.parse(machine.out)).toMatchObject({ reference: { model } });
    expect(machine.out).not.toContain('\u2028');
    const human = await explain('example-ai/' + model, {}, false);
    expect(human.out).not.toContain('\u2028');
    expect(human.out).toContain('Team/Model' + String.fromCharCode(92) + 'u2028Suffix');
  });

  it('reports unreadable local authority separately from missing built-in models', async () => {
    mkdirSync(join(cwd, '.relavium'), { recursive: true });
    writeFileSync(join(cwd, '.relavium', 'history.db'), 'unreadable fixture');
    const result = await explain('openai/gpt-5.5');
    expect(result.code).toBe(1);
    expect(JSON.parse(result.out)).toMatchObject({
      status: 'failed',
      reason: 'registry_unavailable',
    });
  });

  it('classifies an incomplete migration journal as saved registry damage', async () => {
    const file = join(cwd, '.relavium', 'history.db');
    const client = database.createClient(file);
    try {
      client.sqlite.exec('CREATE TABLE __drizzle_migrations (id INTEGER)');
    } finally {
      client.sqlite.close();
    }
    const outcome = await explain('example-ai/Team/Model-1');
    expect(outcome).toMatchObject({ code: 1, err: '' });
    expect(JSON.parse(outcome.out)).toMatchObject({
      status: 'failed',
      reason: 'invalid_saved_draft',
    });
  });

  it('does not borrow shipped metadata from another provider or create a local registry', async () => {
    expect(JSON.parse((await explain('openai/gpt-5.5')).out)).toMatchObject({
      source: 'builtin-catalog',
      route: 'responses',
    });
    expect(JSON.parse((await explain('anthropic/gpt-5.5')).out)).toMatchObject({
      reason: 'model_not_found',
    });
    expect(JSON.parse((await explain('openai/constructor')).out)).toMatchObject({
      reason: 'model_not_found',
    });
    expect(JSON.parse((await explain('openai/a/%2f/b')).out)).toMatchObject({
      reason: 'invalid_model_reference',
    });
    expect(JSON.parse((await explain('new-host/gpt-5.5')).out)).toMatchObject({
      reason: 'draft_not_found',
    });
    const pasted = 'sk-' + 'fixtureonly1234567890';
    const missing = await explain('openai/' + pasted);
    expect(missing.out).not.toContain(pasted);
    expect(missing.err).not.toContain(pasted);
    expect(existsSync(join(cwd, '.relavium'))).toBe(false);
  });
});

describe('provider scaffold and export', () => {
  it('scaffolds YAML, imports a draft and exports portable TOML without overwriting', async () => {
    const init = await invoke('init', 'example-ai', true, { output: 'example.yaml' });
    expect(init.code).toBe(0);
    expect(JSON.parse(init.out)).toMatchObject({ format: 'yaml', output: 'written' });
    expect(existsSync(join(cwd, '.relavium'))).toBe(false);
    const scaffold = join(cwd, 'example.yaml');
    writeFileSync(
      scaffold,
      readFileSync(scaffold, 'utf8') +
        'routes:\n  - id: local\n    protocol: openai-chat\n    base_url: http://127.0.0.1:11434/v1\n    auth: { mode: none }\n',
    );
    const imported = await invoke('import', 'example.yaml');
    expect(imported.code).toBe(0);
    const exported = await invoke('export', 'example-ai', false, { output: 'copy.toml' });
    expect(exported.code).toBe(0);
    const bytes = readFileSync(join(cwd, 'copy.toml'), 'utf8');
    const stdout = await invoke('export', 'example-ai', false);
    expect(stdout).toMatchObject({ code: 0, out: bytes, err: '' });
    expect(await invoke('import', 'copy.toml')).toEqual(imported);
    const existing = await invoke('export', 'example-ai', true, { output: 'copy.toml' });
    expect(existing.code).toBe(2);
    expect(JSON.parse(existing.out)).toMatchObject({ reason: 'conflict' });
    expect(readFileSync(join(cwd, 'copy.toml'), 'utf8')).toBe(bytes);
  });

  it('uses explicit formats for stdout and refuses a mismatched file suffix', async () => {
    const refused = await invoke('init', 'example-ai', true, {
      format: 'yaml',
      output: 'bad.toml',
    });
    expect(refused.code).toBe(2);
    expect(existsSync(join(cwd, 'bad.toml'))).toBe(false);
    const directory = await invoke('init', 'example-ai', true, { output: 'directory.yaml/' });
    expect(directory.code).toBe(2);
    expect(existsSync(join(cwd, 'directory.yaml'))).toBe(false);
    const result = await invoke('init', 'example-ai', true, { format: 'yaml' });
    expect(result.code).toBe(0);
    expect(JSON.parse(result.out)).toMatchObject({
      format: 'yaml',
      definition: { id: 'example-ai', schema_version: 1, auth: { mode: 'bearer' } },
    });
  });

  it('exports a large normalized JSON result independently of file formatting limits', async () => {
    const file = 'large.yaml';
    writeFileSync(
      join(cwd, file),
      JSON.stringify({
        schema_version: 1,
        id: 'example-ai',
        name: 'Example AI',
        protocol: 'openai-chat',
        base_url: 'https://api.example.com/v1',
        auth: { mode: 'bearer' },
        models: Array.from({ length: 500 }, (_, index) => ({
          id: `Team/${'m'.repeat(425)}${index}`,
          name: 'Sample',
          limits: { context_tokens: 8192, max_output_tokens: 1024 },
        })),
      }),
    );
    expect((await invoke('import', file)).code).toBe(0);
    expect((await invoke('export', 'example-ai', false)).code).toBe(2);
    const json = await invoke('export', 'example-ai');
    expect(json.code).toBe(0);
    expect(JSON.parse(json.out)).toMatchObject({ status: 'ok', format: 'toml' });
  });
});

describe('provider draft lifecycle', () => {
  it.each(['enable', 'disable', 'remove'] as const)(
    'distinguishes %s storage failures from refusals',
    async (action) => {
      const invalid = await invoke(action, 'Bad Provider');
      expect(invalid.code).toBe(2);
      expect(JSON.parse(invalid.out)).toMatchObject({
        status: 'refused',
        reason: 'invalid_provider',
      });
      const unavailable = await invoke(action, 'example-ai', true, { force: true });
      expect(unavailable.code).toBe(1);
      expect(JSON.parse(unavailable.out)).toMatchObject({
        status: 'failed',
        reason: 'unavailable',
      });
    },
  );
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
    const conflict = await invoke('import', 'different.toml');
    expect(conflict).toMatchObject({ code: 2, err: '' });
    expect(JSON.parse(conflict.out)).toEqual({
      schemaVersion: 1,
      action: 'provider import',
      status: 'refused',
      reason: 'conflict',
      valid: true,
      diagnostics: [],
      ...validationEvidence('different.toml'),
    });
    expect(await invoke('explain', 'example-ai')).toEqual(explained);
  });

  it('keeps an unopened home untouched for an invalid import or a missing draft', async () => {
    writeFileSync(join(cwd, 'reserved.toml'), toml.replace('example-ai', 'openai'));
    expect(JSON.parse((await validate('reserved.toml')).out)).toMatchObject({
      valid: true,
      localImportIdAllowed: false,
    });
    expect((await invoke('import', 'reserved.toml')).code).toBe(2);
    const missing = await invoke('explain', 'example-ai');
    expect(missing.code).toBe(2);
    expect(JSON.parse(missing.out)).toMatchObject({ reason: 'draft_not_found' });
    expect(existsSync(join(cwd, '.relavium'))).toBe(false);
  });

  it('reports the same default route identity from validation, import and inspection', async () => {
    const name = 'named.yaml';
    writeFileSync(
      join(cwd, name),
      yaml +
        'routes:\n  - id: local\n    protocol: openai-chat\n    base_url: http://127.0.0.1:11434/v1\n    auth: { mode: none }\n',
    );
    const seen: string[] = [];
    for (const [action, argument] of [
      ['validate', name],
      ['import', name],
      ['explain', 'example-ai'],
    ] as const) {
      const result = await invoke(action, argument);
      expect(result.code).toBe(0);
      const record: unknown = JSON.parse(result.out);
      expect(record).toMatchObject({ route: 'default' });
      if (
        typeof record !== 'object' ||
        record === null ||
        !('routeKey' in record) ||
        typeof record.routeKey !== 'string'
      )
        throw new Error('Expected the route fingerprint.');
      expect(record.routeKey).toMatch(/^[0-9a-f]{64}$/u);
      seen.push(record.routeKey);
    }
    expect(new Set(seen).size).toBe(1);
    const local = await invoke('explain', 'example-ai', true, { route: 'local' });
    expect(local.code).toBe(0);
    expect(JSON.parse(local.out)).toMatchObject({
      route: 'local',
      state: 'draft',
      routeCount: 2,
    });
    expect(local.out).not.toContain(seen[0]);
    const missing = await invoke('explain', 'example-ai', true, { route: 'absent' });
    expect(missing.code).toBe(2);
    expect(JSON.parse(missing.out)).toMatchObject({ reason: 'route_not_found' });
  });

  recordingCase(
    'records returned publication failures without inferring failure from every refusal',
    async () => {
      writeFileSync(join(cwd, 'occupied'), 'preserve');
      await verifyRecording(['storage_failed'], async () => {
        const result = await invoke('init', 'example-ai', true, {
          output: 'occupied/example.yaml',
        });
        expect(result.code).toBe(1);
        expect(JSON.parse(result.out)).toMatchObject({ reason: 'commit_failed' });
      });
    },
  );
  it('emits controlled machine outcomes for an inaccessible registry on both entry points', async () => {
    writeFileSync(join(cwd, 'example.toml'), toml);
    mkdirSync(join(cwd, '.relavium', 'history.db'), { recursive: true });

    const imported = await invoke('import', 'example.toml');
    expect(imported).toMatchObject({ code: 1, err: '' });
    expect(JSON.parse(imported.out)).toEqual({
      schemaVersion: 1,
      action: 'provider import',
      status: 'failed',
      reason: 'commit_failed',
      valid: true,
      diagnostics: [],
      ...validationEvidence('example.toml'),
    });

    const explained = await invoke('explain', 'example-ai');
    expect(explained).toMatchObject({ code: 1, err: '' });
    expect(JSON.parse(explained.out)).toEqual({
      schemaVersion: 1,
      action: 'provider explain',
      status: 'failed',
      reason: 'registry_unavailable',
    });
  });

  it.skipIf(process.platform === 'win32').each([
    ['symbolic link', symlinkSync],
    ['hard link', linkSync],
  ])('refuses a history path with a %s during both import and inspection', async (_label, link) => {
    writeFileSync(join(cwd, 'example.toml'), toml);
    expect((await invoke('import', 'example.toml')).code).toBe(0);
    const history = join(cwd, '.relavium', 'history.db');
    const relocated = join(cwd, 'copied.db');
    renameSync(history, relocated);
    link(relocated, history);

    const explained = await invoke('explain', 'example-ai');
    expect(explained.code).toBe(1);
    expect(JSON.parse(explained.out)).toMatchObject({ reason: 'registry_unavailable' });
    writeFileSync(join(cwd, 'other.toml'), toml.replace('example-ai', 'other-ai'));
    const imported = await invoke('import', 'other.toml');
    expect(imported.code).toBe(1);
    expect(JSON.parse(imported.out)).toMatchObject({ reason: 'commit_failed' });
    const original = database.createClient(relocated);
    try {
      expect(
        original.sqlite.prepare('SELECT provider_id FROM provider_definition_drafts').all(),
      ).toEqual([{ provider_id: 'example-ai' }]);
    } finally {
      original.sqlite.close();
    }
  });

  it('reports invalid saved drafts consistently and preserves the row for recovery', async () => {
    writeFileSync(join(cwd, 'example.toml'), toml);
    expect((await invoke('import', 'example.toml')).code).toBe(0);
    const opened = database.createClient(join(cwd, '.relavium', 'history.db'));
    const marker = '0'.repeat(64);
    try {
      opened.sqlite
        .prepare('UPDATE provider_definition_drafts SET definition_sha256 = ?')
        .run(marker);
      const inspected = await invoke('explain', 'example-ai');
      const repeated = await invoke('import', 'example.toml');
      for (const result of [inspected, repeated]) {
        expect(result).toMatchObject({ code: 1, err: '' });
        expect(JSON.parse(result.out)).toMatchObject({
          status: 'failed',
          reason: 'invalid_saved_draft',
        });
      }
      expect(
        opened.sqlite.prepare('SELECT definition_sha256 FROM provider_definition_drafts').get(),
      ).toEqual({ definition_sha256: marker });
    } finally {
      opened.sqlite.close();
    }
  });
});

function validationEvidence(file: string) {
  const parsed = readProviderDefinition(file, cwd);
  if (!parsed.valid) throw new Error('Expected a valid test definition.');
  return { definitionSha256: parsed.definitionSha256, ...previewProviderRoute(parsed.definition) };
}

it('requires an explicit matching version to reconnect a removed import with a fresh review', async () => {
  writeFileSync(join(cwd, 'example.toml'), toml);
  const first = await invoke('import', 'example.toml');
  expect(first.code).toBe(0);
  const { db, sqlite } = database.createClient(join(cwd, '.relavium', 'history.db'));
  try {
    const store = createProviderDraftStore(db);
    const provider = 'example-ai';
    const saved = store.inspect(provider);
    if (!saved) throw new Error('Missing import');
    expect(
      store.changeLifecycle(
        {
          provider,
          expectedVersion: saved.draft,
          expectedLifecycle: saved.lifecycle,
          state: 'removed',
        },
        () => true,
      ),
    ).toMatchObject({ kind: 'saved' });
    expect((await invoke('import', 'example.toml')).code).not.toBe(0);
    expect(
      (
        await invoke('import', 'example.toml', true, {
          replace: '2:' + saved.draft.definitionSha256,
        })
      ).code,
    ).not.toBe(0);
    const added = await executeLazyCommand(
      'models.add',
      {
        positionals: ['example-ai/Another'],
        options: { contextTokens: '4096', maxOutputTokens: '512' },
      },
      {
        io: captureIo().io,
        global: { cwd, json: true, color: false, configPath: undefined, verbosity: 'normal' },
      },
    );
    expect(added).toBe(2);
    expect(store.inspect(provider)?.lifecycle.state).toBe('removed');
    expect(
      (
        await invoke('import', 'example.toml', true, {
          replace: '1:' + saved.draft.definitionSha256,
        })
      ).code,
    ).toBe(0);
    expect(store.inspect(provider, 'default')).toMatchObject({
      draft: { revision: 2, origin: 'operator' },
      lifecycle: { state: 'enabled' },
      approval: undefined,
    });
  } finally {
    sqlite.close();
  }
});
