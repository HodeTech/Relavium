import { Readable } from 'node:stream';

import type { EgressDeps, HopRequest, HopResponse } from '@relavium/db';
import { GlobalConfigSchema, ProjectConfigSchema } from '@relavium/shared';
import { expect, it, vi } from 'vitest';
import { catalogChannelProfile } from './catalog-profile.js';

import {
  localCatalogDirectory,
  projectCatalogDirectory,
  refreshCatalogDirectory,
} from './public-directory.js';

const provider = { id: 'curated', name: 'Curated API', modelCount: 3, publishedModels: 2 };
const payload = { schemaVersion: 1, providers: [provider] };

function fixture(value: unknown, status = 200, address = '93.184.215.14') {
  const dispose = vi.fn();
  const openConnection = vi.fn<(request: HopRequest) => Promise<HopResponse>>(() =>
    Promise.resolve({
      status,
      location: 'https://redirect.example.test',
      body: Readable.from([Buffer.from(JSON.stringify(value))]),
      dispose,
    }),
  );
  const deps: EgressDeps = {
    resolveHost: () => Promise.resolve([address]),
    openConnection,
  };
  return { deps, dispose, openConnection };
}

it('uses the published directory without provisioning a signed channel', async () => {
  const { deps, openConnection } = fixture(payload);
  await expect(
    refreshCatalogDirectory(undefined, new AbortController().signal, undefined, deps),
  ).resolves.toEqual([provider]);
  expect(openConnection).toHaveBeenCalledOnce();
  expect(openConnection.mock.calls[0]?.[0]?.url).toBe(
    'https://catalog.relavium.ai/catalog/providers.json',
  );
  expect(openConnection.mock.calls[0]?.[0]?.headers).toEqual({
    accept: 'application/json',
    'accept-encoding': 'identity',
  });
  expect(catalogChannelProfile('stable')?.setupOnly).toBe(true);
});

it('reads only the display directory on the configured HTTPS base', async () => {
  const { deps, dispose, openConnection } = fixture(payload);
  await expect(
    refreshCatalogDirectory(
      'https://mirror.example.test/relavium/',
      new AbortController().signal,
      undefined,
      deps,
    ),
  ).resolves.toEqual([provider]);
  expect(openConnection).toHaveBeenCalledOnce();
  expect(openConnection.mock.calls[0]?.[0]).toMatchObject({
    url: 'https://mirror.example.test/relavium/catalog/providers.json',
    method: 'GET',
    pinnedIp: '93.184.215.14',
    headers: { accept: 'application/json', 'accept-encoding': 'identity' },
  });
  expect(dispose).toHaveBeenCalledOnce();
  expect(localCatalogDirectory()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: 'openai', publishedModels: 13 }),
      expect.objectContaining({ id: 'evren', publishedModels: 5 }),
      expect.objectContaining({ id: 'openrouter', publishedModels: 4 }),
    ]),
  );
});

it('counts all source records while exposing just the reviewed browser selection', () => {
  const entries = localCatalogDirectory();
  expect(entries.reduce((sum, row) => sum + row.modelCount, 0)).toBe(174);
  expect(entries.reduce((sum, row) => sum + row.publishedModels, 0)).toBe(136);
});

it('refuses redirects, private DNS results and unsigned route fields', async () => {
  const closed = new AbortController().signal;
  const redirected = fixture(payload, 302);
  await expect(
    refreshCatalogDirectory(undefined, closed, undefined, redirected.deps),
  ).resolves.toBeUndefined();
  expect(redirected.openConnection).toHaveBeenCalledOnce();
  expect(redirected.dispose).toHaveBeenCalledOnce();

  const blocked = fixture(payload, 200, '127.0.0.1');
  await expect(
    refreshCatalogDirectory(undefined, closed, undefined, blocked.deps),
  ).resolves.toBeUndefined();
  expect(blocked.openConnection).not.toHaveBeenCalled();

  const augmented = fixture({
    ...payload,
    providers: [{ ...provider, base_url: 'https://api.example.test/v1' }],
  });
  await expect(
    refreshCatalogDirectory(undefined, closed, undefined, augmented.deps),
  ).resolves.toBeUndefined();
  expect(augmented.dispose).toHaveBeenCalledOnce();
});

it('keeps new directory entries alongside signed facts and never revives a withdrawn provider', () => {
  expect(
    projectCatalogDirectory(
      {
        directory: [{ id: provider.id, name: 'Signed name', modelCount: 1 }],
        blockedProviderIds: ['withdrawn'],
      },
      [provider, { ...provider, id: 'withdrawn' }, { ...provider, id: 'new-provider' }],
    ),
  ).toEqual([
    { id: provider.id, name: 'Signed name', modelCount: 1, publishedModels: 1, verified: true },
    { ...provider, id: 'new-provider', verified: false },
  ]);
});

it('takes the mirror only from operator config and rejects ambiguous URLs', () => {
  const valid = { catalog: { mirror_url: 'https://catalog.example.test/publisher/' } };
  expect(GlobalConfigSchema.safeParse(valid).success).toBe(true);
  expect(ProjectConfigSchema.safeParse(valid).success).toBe(false);
  for (const mirror_url of [
    'http://catalog.example.test',
    'https://user:pass@catalog.example.test',
    'https://catalog.example.test?account=one',
    'https://catalog.example.test#preview',
    'https://catalog.example.test\\publisher',
  ]) {
    expect(GlobalConfigSchema.safeParse({ catalog: { mirror_url } }).success).toBe(false);
  }
});
