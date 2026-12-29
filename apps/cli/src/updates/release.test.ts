import { expect, it, vi } from 'vitest';

import { checkRelease, compareReleases, verifiedRelease } from './release.js';

// Public registry signature over relavium@0.2.0 and its tarball integrity.
const published = {
  name: 'relavium',
  version: '0.2.0',
  dist: {
    integrity:
      'sha512-OlcvFImmNATlJpngz03Qdx6594Qkg9Qdfo09KTsFyafdK3zjJ630PmCCCN/n68HEkP5EFXynfh2GZv3uBAijrw==',
    tarball: 'https://registry.npmjs.org/relavium/-/relavium-0.2.0.tgz',
    signatures: [
      {
        sig: 'MEYCIQCzWB6kJwXRUeaH0bQSXDMGf964/DF9+WYb9vCWfBH5kgIhAJsRWwRmfGT1Sm6Mu/YGb6bIjcCvwLTMdlJcAO6zG/bS',
        keyid: 'SHA256:DhQ8wR5APBvFHLF/+Tc+AYvPOdTpcIDqOhxsBHRwC7U',
      },
      {
        sig: 'MEQCIB7D74zFzN33GHPtv/RyPe3TcEC3+bBmExDFT3ocDqWWAiB6Qp2jKKr9GBn8RPCtU1d0zcHQsIVi6T1aDEKA7cxkpQ==',
        keyid: 'SHA256:DhQ8wR5APBvFHLF/+Tc+AYvPOdTpcIDqOhxsBHRwC7U',
      },
    ],
  },
};
it('checks the actual registry signature, exact version and fixed destination', async () => {
  const request = vi.fn(() => Promise.resolve(Response.json(published)));
  const release = await checkRelease('latest', undefined, request);
  expect(request).toHaveBeenCalledWith(
    'https://registry.npmjs.org/relavium/latest',
    expect.objectContaining({ redirect: 'error', credentials: 'omit' }),
  );
  expect(release).toEqual({ version: '0.2.0', integrity: published.dist.integrity });
  expect(verifiedRelease(published, '0.2.0')).toEqual(release);
  expect(() => verifiedRelease(published, '0.2.1')).toThrow('signature');
});
it.each([
  { name: 'other' },
  { deprecated: 'unsupported' },
  {
    version: '0.3.0',
    dist: { ...published.dist, tarball: published.dist.tarball.replace('0.2.0', '0.3.0') },
  },
  { dist: { ...published.dist, integrity: 'sha512-' + 'B'.repeat(86) + '==' } },
  { dist: { ...published.dist, tarball: 'https://example.org/relavium.tgz' } },
  { dist: { ...published.dist, signatures: [] } },
])('rejects invalid, unsigned or deprecated releases %#', (value) => {
  expect(() => verifiedRelease({ ...published, ...value }, 'latest')).toThrow('signature');
});
it('cancels a response that advertises an oversized registry manifest', async () => {
  const response = Response.json(published, { headers: { 'content-length': '262145' } });
  await expect(checkRelease('latest', undefined, () => Promise.resolve(response))).rejects.toThrow(
    'network',
  );
  expect(response.bodyUsed).toBe(true);
});
it('bounds reads and preserves cancellation without exposing registry messages', async () => {
  const request = vi.fn(() => Promise.resolve(new Response('x'.repeat(262145))));
  await expect(checkRelease('beta', undefined, request)).rejects.toThrow('version');
  await expect(checkRelease('latest', AbortSignal.abort(), request)).rejects.toThrow('cancelled');
  expect(request).not.toHaveBeenCalled();
  await expect(checkRelease('latest', undefined, request)).rejects.toThrow('signature');
  await expect(
    checkRelease('0.2.9', undefined, () =>
      Promise.resolve(new Response('private', { status: 404 })),
    ),
  ).rejects.toThrow('not-found');
  await expect(
    checkRelease('latest', undefined, () =>
      Promise.resolve(new Response('private', { status: 503 })),
    ),
  ).rejects.toThrow('network');
  await expect(
    checkRelease('latest', undefined, () => Promise.resolve(new Response('{'))),
  ).rejects.toThrow('signature');
});
it('compares numerically within stable release lines only', () => {
  expect(compareReleases('0.2.10', '0.2.9')).toBe('patch');
  expect(compareReleases('0.3.0', '0.2.9')).toBe('new-line');
  expect(compareReleases('1.0.0', '0.2.9')).toBe('new-line');
  expect(compareReleases('1.0.0', '1.0.0')).toBe('current');
  expect(compareReleases('0.10.9', '1.0.0')).toBe('older');
  for (const value of ['01.2.0', '0.0.0-dev', 'latest', '1.0.0+build', '1.2', '0.2.1\n'])
    expect(() => compareReleases(value, '0.2.0')).toThrow('version');
});
