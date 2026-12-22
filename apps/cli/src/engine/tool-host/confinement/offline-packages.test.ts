import { createHash } from 'node:crypto';
import { describe, it, expect, vi } from 'vitest';
import type { EgressDeps } from '@relavium/db';
import { checkPackagePolicy, packagePlan, fetchPackages } from './offline-packages.js';

const body = Buffer.from('small fixture');
const integrity = 'sha512-' + createHash('sha512').update(body).digest('base64');
const record = { resolution: { integrity } };
const data = {
  lockfileVersion: '9.0',
  importers: { '.': { dependencies: { '@test/one': { specifier: '^1.0.0', version: '1.0.0' } } } },
  packages: { '@test/one@1.0.0': record, 'two@2.0.0': record },
  snapshots: { '@test/one@1.0.0': { dependencies: { two: '2.0.0' } }, 'two@2.0.0': {} },
};
function plan(lock: unknown = data, other = {}) {
  return packagePlan([
    {
      name: 'package.json',
      text: JSON.stringify({ dependencies: { '@test/one': '^1.0.0' }, ...other }),
    },
    { name: 'pnpm-lock.yaml', text: JSON.stringify(lock) },
  ]);
}
function testNetwork(status = 200, bytes = body, headers = {}) {
  const dispose = vi.fn();
  const deps: EgressDeps = {
    resolveHost: vi.fn(() => Promise.resolve(['93.184.216.34'])),
    openConnection: vi.fn(() =>
      Promise.resolve({
        status,
        headers,
        location: status === 302 ? 'https://example.org' : undefined,
        dispose,
        body: (async function* () {
          yield Promise.resolve(bytes);
        })(),
      }),
    ),
  };
  return { deps, dispose };
}
describe('one reviewed dependency batch', () => {
  it.each([
    ['1.0.0', '1.0.1', false],
    ['^1.2.0', '1.3.0', true],
    ['^1.2.0', '2.0.0', false],
    ['^1.2.0', '1.1.9', false],
    ['~1.2.0', '1.3.0', false],
    ['~1.2.0', '1.2.9', true],
    ['^0.2.1', '0.2.3', true],
    ['^0.2.1', '0.3.0', false],
    ['^0.0.1', '0.0.2', false],
  ] as const)('checks %s against %s before resolution', (specifier, version, valid) => {
    const id = 'one@' + version;
    const check = () =>
      plan(
        {
          lockfileVersion: '9.0',
          importers: { '.': { dependencies: { one: { specifier, version } } } },
          packages: { [id]: record },
          snapshots: { [id]: {} },
        },
        { dependencies: { one: specifier } },
      );
    if (valid) expect(check()[0]?.id).toBe(id);
    else expect(check).toThrow();
  });
  it('requires an unambiguous admin policy and package manifest', () => {
    const allow = '"packageRegistry":"registry.npmjs.org"}';
    expect(() => checkPackagePolicy(Buffer.from('{"version":1,' + allow))).not.toThrow();
    for (const invalid of [
      '{"version":1,"packageRegistry":null,' + allow,
      '{"version":1,"packageRegistry":null}',
      '{"version":2,' + allow,
      '{}',
    ])
      expect(() => checkPackagePolicy(Buffer.from(invalid))).toThrow();
    expect(() =>
      packagePlan([
        { name: 'package.json', text: '{"dependencies":{},"dependencies":{"@test/one":"^1.0.0"}}' },
        { name: 'pnpm-lock.yaml', text: JSON.stringify(data) },
      ]),
    ).toThrow();
  });
  it('rejects ambiguous importer groups and noncanonical lock integrity before transfer', () => {
    const dependencies = data.importers['.'].dependencies;
    expect(() =>
      plan(
        { ...data, importers: { '.': { dependencies, devDependencies: dependencies } } },
        { devDependencies: { '@test/one': '^1.0.0' } },
      ),
    ).toThrow();
    const malformed = integrity.slice(0, -3) + 'B==';
    expect(() =>
      plan({
        ...data,
        packages: { ...data.packages, 'two@2.0.0': { resolution: { integrity: malformed } } },
      }),
    ).toThrow();
  });
  it('selects the exact reachable versions, including scoped packages', () => {
    expect(plan().map((x) => x.path)).toEqual([
      '/@test/one/-/one-1.0.0.tgz',
      '/two/-/two-2.0.0.tgz',
    ]);
    expect(() => plan(data, { pnpm: {} })).toThrow();
    expect(() => plan(data, { dependenciesMeta: { dep: { injected: true } } })).toThrow();
    expect(() => plan(data, { publishConfig: { directory: 'out' } })).toThrow();
    const lock = JSON.stringify(data);
    const first = lock.replace('{"@test/one":', '{12: {}, "12": {}, "@test/one":');
    expect(() =>
      packagePlan([
        { name: 'package.json', text: '{"dependencies":{"@test/one":"^1.0.0"}}' },
        { name: 'pnpm-lock.yaml', text: first },
      ]),
    ).toThrow();
    expect(() => plan(data, { dependencies: { other: '1.0.0' } })).toThrow();
  });
  it.each([
    {
      ...data,
      packages: {
        ...data.packages,
        'two@2.0.0': { resolution: { integrity, tarball: 'https://example.org' } },
      },
    },
    {
      ...data,
      packages: { ...data.packages, 'two@2.0.0': { resolution: { integrity: 'missing' } } },
    },
    { ...data, snapshots: { '@test/one@1.0.0': {}, 'two@2.0.0': {} } },
    { ...data, lockfileVersion: '6.0' },
    {
      ...data,
      importers: {
        '.': { dependencies: { '@test/one': { specifier: '^1.0.0', version: 'file:local' } } },
      },
    },
  ])('refuses unsupported locks before network work', (lock) => expect(() => plan(lock)).toThrow());
  it('fetches approved versions without auth and closes each response', async () => {
    const { deps, dispose } = testNetwork();
    const requests = vi.fn();
    const packages = await fetchPackages(
      plan(),
      new AbortController().signal,
      vi.fn(),
      requests,
      undefined,
      deps,
    );
    expect(requests).toHaveBeenCalledTimes(2);
    expect(packages.map((p) => p.base64)).toEqual(Array(2).fill(body.toString('base64')));
    expect(dispose).toHaveBeenCalledTimes(2);
    const request = vi.mocked(deps.openConnection).mock.calls[0]?.[0];
    expect(request).toMatchObject({
      scheme: 'https',
      method: 'GET',
      port: 443,
      pinnedIp: '93.184.216.34',
    });
    expect(request?.headers).toBeUndefined();
  });
  it('stops before starting a new connection when the caller aborts during DNS', async () => {
    const { deps } = testNetwork();
    const owner = new AbortController();
    vi.mocked(deps.resolveHost).mockImplementation(() => {
      owner.abort();
      return Promise.resolve(['93.184.216.34']);
    });
    await expect(
      fetchPackages(plan(), owner.signal, vi.fn(), vi.fn(), undefined, deps),
    ).rejects.toThrow();
    expect(deps.openConnection).not.toHaveBeenCalled();
  });
  it('applies the aggregate limit across individually valid bodies', async () => {
    const bytes = Buffer.alloc(2 * 1024 * 1024);
    const { deps, dispose } = testNetwork(200, bytes);
    const items = Array.from({ length: 5 }, (_, i) => ({
      path: '/item-' + String(i),
      id: String(i),
      integrity: 'sha512-' + createHash('sha512').update(bytes).digest('base64'),
    }));
    await expect(
      fetchPackages(items, new AbortController().signal, vi.fn(), vi.fn(), undefined, deps),
    ).rejects.toThrow();
    expect(dispose).toHaveBeenCalledTimes(4);
  });
  it('checks policy again after name resolution', async () => {
    const { deps } = testNetwork();
    const check = vi
      .fn()
      .mockImplementationOnce(() => undefined)
      .mockImplementation(() => {
        throw new Error('changed');
      });
    await expect(
      fetchPackages(plan(), new AbortController().signal, check, vi.fn(), undefined, deps),
    ).rejects.toThrow();
    expect(deps.resolveHost).toHaveBeenCalledOnce();
    expect(deps.openConnection).not.toHaveBeenCalled();
  });
  it.each([
    testNetwork(302),
    testNetwork(200, Buffer.from('wrong')),
    testNetwork(200, Buffer.alloc(2 * 1024 * 1024 + 1)),
    testNetwork(200, body, { 'content-encoding': 'gzip' }),
  ])('stops at the first unusable body without retry', async ({ deps, dispose }) => {
    await expect(
      fetchPackages(plan(), new AbortController().signal, vi.fn(), vi.fn(), undefined, deps),
    ).rejects.toThrow();
    expect(deps.openConnection).toHaveBeenCalledOnce();
    expect(dispose).toHaveBeenCalledOnce();
  });
});
