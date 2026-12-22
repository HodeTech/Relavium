import { recordingCase, verifyRecording } from '../diagnostics/recording.test-support.js';
import { readFileSync } from 'node:fs';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClient } from '@relavium/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readProviderDefinition } from '../providers/definition-file.js';
import { previewProviderRoute } from '../providers/route-preview.js';
import { captureIo } from '../test-support.js';
import type { CommandInput } from './input.js';
import { executeLazyCommand } from './lazy-dispatch.js';

let home: string;
let workspace: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'relavium-route-approval-'));
  workspace = join(home, 'workspace');
  mkdirSync(join(workspace, '.git'), { recursive: true });
  vi.stubEnv('HOME', home);
  vi.stubEnv('USERPROFILE', home);
  writeFileSync(
    join(workspace, 'provider.toml'),
    `schema_version = 1
id = "example-ai"
name = "Example AI"
protocol = "openai-chat"
base_url = "https://api.example.com/v1"
[auth]
mode = "bearer"
[[routes]]
id = "local"
protocol = "openai-chat"
base_url = "http://127.0.0.1:11434/v1"
[routes.auth]
mode = "none"
`,
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true, force: true });
});

async function run(action: string, arg: string, options: CommandInput['options'] = {}) {
  const output = captureIo();
  const code = await executeLazyCommand(
    action,
    { positionals: [arg], options },
    {
      io: output.io,
      global: {
        cwd: workspace,
        json: true,
        color: false,
        configPath: undefined,
        verbosity: 'normal',
      },
    },
  );
  const result: unknown = JSON.parse(output.out());
  expect(output.err()).toBe('');
  return { code, result };
}

function policy(route: string, credential: 'none' | 'keychain' | 'environment' = 'none') {
  const draft = readProviderDefinition('provider.toml', workspace);
  if (!draft.valid) throw new Error('Missing fixture definition.');
  const preview = previewProviderRoute(draft.definition, route);
  if (preview === undefined) throw new Error('Missing fixture route.');
  return `schema_version = 1
[[bindings]]
provider = "example-ai"
route = "${route}"
route_key = "${preview.routeKey}"
definition_sha256 = "${draft.definitionSha256}"
credential_source = "${credential}"
expires_at = "2090-01-01T00:00:00Z"
allow_operations = ["bind"]
`;
}

function savePolicy(path: string, text: string) {
  writeFileSync(path, text, { mode: 0o600 });
}

describe.skipIf(process.platform === 'win32')('provider rebind', () => {
  it('requires an explicit policy in a pipe and records a named local route idempotently', async () => {
    await run('provider.import', 'provider.toml');
    expect(await run('provider.list', '')).toMatchObject({
      code: 0,
      result: { name: 'example-ai', routes: [{ state: 'draft' }, { state: 'draft' }] },
    });
    expect(await run('provider.rebind', 'example-ai')).toMatchObject({
      code: 2,
      result: { reason: 'binding_policy_required' },
    });
    const file = join(home, 'binding.toml');
    savePolicy(file, policy('local'));
    const approved = await run('provider.rebind', 'example-ai', {
      route: 'local',
      bindingPolicy: file,
    });
    expect(approved).toMatchObject({
      code: 0,
      result: {
        status: 'ok',
        state: 'draft',
        route: 'local',
        approvalRevision: 1,
        credentialSource: 'none',
      },
    });
    expect(
      await run('provider.rebind', 'example-ai', { route: 'local', bindingPolicy: file }),
    ).toEqual(approved);
    const inspected = await run('provider.explain', 'example-ai', { route: 'local' });
    expect(inspected).toMatchObject({
      result: {
        routeApproval: { state: 'approved', revision: 1, credentialSource: 'none' },
      },
    });
    const recorded = inspected.result;
    if (
      recorded === null ||
      typeof recorded !== 'object' ||
      !('providerUuid' in recorded) ||
      typeof recorded.providerUuid !== 'string'
    ) {
      throw new Error('Expected the stable provider UUID in inspection.');
    }
    expect(recorded.providerUuid).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
    );
    const unapproved = await run('provider.explain', 'example-ai');
    expect(unapproved.result).toHaveProperty('providerUuid', recorded.providerUuid);
    expect(unapproved.result).not.toHaveProperty('routeApproval');
    expect(await run('provider.list', '', { verify: true })).toMatchObject({
      code: 0,
      result: {
        name: 'example-ai',
        keySet: null,
        verified: null,
        routes: [
          { id: 'default', state: 'draft' },
          { id: 'local', state: 'reviewed' },
        ],
      },
    });
  });

  it('requires the current identity migration before approving an older registry', async () => {
    await run('provider.import', 'provider.toml');
    const db = createClient(join(home, '.relavium', 'history.db'));
    try {
      db.sqlite.exec('DROP TABLE operator_provider_lifecycle');
      db.sqlite.exec('DROP TABLE project_chat_model_defaults');
      db.sqlite.exec('DROP TABLE model_picker_preferences');
      db.sqlite.exec('DROP TABLE signed_catalog_withdrawals');
      db.sqlite.exec('DROP TABLE catalog_retry_windows');
      db.sqlite.exec('DROP TABLE route_unpriced_grants');
      db.sqlite.exec('DROP TABLE catalog_price_history');
      db.sqlite.exec('DROP TABLE catalog_price_admissions');
      db.sqlite.exec('DROP TABLE route_price_overrides');
      db.sqlite.exec('DROP TABLE route_spend_attempts');
      db.sqlite.exec('DROP TABLE signed_catalog_heads');
      db.sqlite.exec('DROP TABLE signed_catalog_provider_ids');
      db.sqlite.exec('DROP TABLE signed_catalog_receipts');
      db.sqlite.exec('DROP TABLE signed_catalog_key_sets');
      db.sqlite.exec('DROP TABLE provider_model_observations');
      db.sqlite.exec('DROP TABLE provider_discovery_refreshes');
      db.sqlite.exec('DROP TABLE operator_provider_identities');
      db.sqlite.exec('ALTER TABLE provider_definition_drafts DROP COLUMN catalog_managed');
      db.sqlite.exec(
        readFileSync(
          new URL('../../../../tools/test-support/rewind-selection-migration.sql', import.meta.url),
          'utf8',
        ),
      );
      db.sqlite.exec('DELETE FROM __drizzle_migrations WHERE created_at >= 1796606916883');
    } finally {
      db.sqlite.close();
    }
    const file = join(home, 'binding.toml');
    savePolicy(file, policy('local'));
    const invoke = () =>
      run('provider.rebind', 'example-ai', { route: 'local', bindingPolicy: file });
    expect(await invoke()).toMatchObject({
      code: 2,
      result: { reason: 'registry_upgrade_required' },
    });
    const before = await run('provider.explain', 'example-ai', { route: 'local' });
    expect(before.result).not.toHaveProperty('routeApproval');
    expect(before.result).not.toHaveProperty('providerUuid');
    expect((await run('provider.import', 'provider.toml')).code).toBe(0);
    expect(await invoke()).toMatchObject({
      code: 0,
      result: { approvalRevision: 1 },
    });
    expect((await run('provider.explain', 'example-ai', { route: 'local' })).result).toHaveProperty(
      'providerUuid',
    );
  });

  recordingCase(
    'records returned registry failures without copying an identity or policy',
    async () => {
      await run('provider.import', 'provider.toml');
      const file = join(home, 'binding.toml');
      savePolicy(file, policy('local'));
      const database = join(home, '.relavium', 'history.db');
      chmodSync(database, 0o644);
      try {
        await verifyRecording(['storage_failed'], async () => {
          expect(
            await run('provider.rebind', 'example-ai', { route: 'local', bindingPolicy: file }),
          ).toMatchObject({ code: 1, result: { reason: 'registry_unavailable' } });
        });
      } finally {
        chmodSync(database, 0o600);
      }
    },
  );
  it('refuses authority writes when restored registry permissions expose history', async () => {
    await run('provider.import', 'provider.toml');
    const file = join(home, 'binding.toml');
    savePolicy(file, policy('local'));
    const registry = join(home, '.relavium');
    const database = join(registry, 'history.db');
    const invoke = () =>
      run('provider.rebind', 'example-ai', { route: 'local', bindingPolicy: file });
    for (const [path, exposed, privateMode] of [
      [registry, 0o755, 0o700],
      [database, 0o644, 0o600],
    ] as const) {
      chmodSync(path, exposed);
      expect(await invoke()).toMatchObject({ code: 1, result: { reason: 'registry_unavailable' } });
      chmodSync(path, privateMode);
    }
    const wal = database + '-wal';
    writeFileSync(wal, '', { mode: 0o600 });
    chmodSync(wal, 0o644);
    expect(await invoke()).toMatchObject({ code: 1, result: { reason: 'registry_unavailable' } });
    rmSync(wal);
    expect(await invoke()).toMatchObject({ code: 0, result: { approvalRevision: 1 } });
  });

  it('refuses policy mismatch, expiration and the wrong credential source', async () => {
    await run('provider.import', 'provider.toml');
    const file = join(home, 'binding.toml');
    const text = policy('local');
    const invoke = () =>
      run('provider.rebind', 'example-ai', { route: 'local', bindingPolicy: file });
    savePolicy(file, text.replace('2090-01-01', '2000-01-01'));
    expect(await invoke()).toMatchObject({
      code: 2,
      result: { reason: 'binding_policy_expired' },
    });
    savePolicy(file, text.replace('"bind"', '"generate"'));
    expect(await invoke()).toMatchObject({
      result: { reason: 'binding_policy_mismatch', valid: true, diagnostics: [], route: 'local' },
    });
    savePolicy(file, policy('local', 'environment'));
    expect(await invoke()).toMatchObject({ result: { reason: 'credential_source_mismatch' } });
    expect(
      (await run('provider.explain', 'example-ai', { route: 'local' })).result,
    ).not.toHaveProperty('routeApproval');
  });

  it('requires UTC expiry with seconds and accepts the explicit zero offset', async () => {
    await run('provider.import', 'provider.toml');
    const file = join(home, 'binding.toml');
    const text = policy('local');
    const invoke = () =>
      run('provider.rebind', 'example-ai', { route: 'local', bindingPolicy: file });
    savePolicy(file, text.replace('T00:00:00Z', 'T00:00Z'));
    expect(await invoke()).toMatchObject({ code: 2, result: { reason: 'binding_policy_invalid' } });
    savePolicy(file, text.replace('T00:00:00Z', 'T00:00:00+00:00'));
    expect(await invoke()).toMatchObject({ code: 0, result: { approvalRevision: 1 } });
  });

  it('refuses a policy from the workspace even when its exact bytes and permissions match', async () => {
    await run('provider.import', 'provider.toml');
    const file = join(workspace, 'binding.toml');
    savePolicy(file, policy('default', 'keychain'));
    expect(await run('provider.rebind', 'example-ai', { bindingPolicy: file })).toMatchObject({
      code: 2,
      result: { reason: 'binding_policy_invalid' },
    });
  });

  it.skipIf(process.platform === 'win32')(
    'refuses shared permissions and symbolic links',
    async () => {
      await run('provider.import', 'provider.toml');
      const file = join(home, 'binding.toml');
      savePolicy(file, policy('default', 'keychain'));
      chmodSync(file, 0o644);
      expect(await run('provider.rebind', 'example-ai', { bindingPolicy: file })).toMatchObject({
        code: 2,
        result: { reason: 'binding_policy_invalid' },
      });
      chmodSync(file, 0o600);
      const linked = join(home, 'linked.toml');
      symlinkSync(file, linked);
      expect(await run('provider.rebind', 'example-ai', { bindingPolicy: linked })).toMatchObject({
        code: 2,
        result: { reason: 'binding_policy_invalid' },
      });
    },
  );
});
