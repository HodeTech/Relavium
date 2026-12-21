import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import * as distribution from './node-distribution.js';
import { releaseOffer, withdrawnNodeDigests } from './node-artifact.js';

describe('current-project support (ADR-0265)', () => {
  it.each([
    ['darwin', 'ia32'],
    ['darwin', 'arm'],
    ['darwin', '__proto__'],
    ['linux', 'x64'],
    ['linux', 'arm64'],
    ['win32', 'arm64'],
    ['win32', 'x64'],
    ['freebsd', 'x64'],
  ])('never offers Mac binaries on %s %s', (os, cpu) => {
    expect(distribution.currentProjectNodeVersions(os, cpu, '27.0.0', '26A434')).toEqual([]);
    const host = vi
      .spyOn(distribution, 'hostNodeRelease')
      .mockReturnValue(distribution.nodeDistribution(os, cpu));
    try {
      expect(releaseOffer('/home', ['22.24.0'])).toBeUndefined();
    } finally {
      host.mockRestore();
    }
  });

  it('preserves the existing local exception without extending it to new hosts', () => {
    const versions = distribution.currentProjectNodeVersions;
    expect(versions('darwin', 'arm64', '27.0.0', '26A434')).toEqual(['22.24.0', '22.23.1']);
    expect(versions('darwin', 'x64', '27.0.0', '26A434')).toEqual(['22.24.0']);
    expect(versions('darwin', 'arm64', '27.0.1', '26A434')).toEqual(['22.24.0']);
    expect(versions('darwin', 'arm64', '27.0.0', '26B100')).toEqual(['22.24.0']);
  });

  it.each([
    ['arm64', 50_034_294],
    ['x64', 51_311_203],
  ] as const)('selects the %s package independently of build and calendar date', (cpu, bytes) => {
    const release = distribution.nodeDistribution('darwin', cpu);
    if (!release) throw new Error('Missing distribution');
    const host = vi.spyOn(distribution, 'hostNodeRelease').mockReturnValue(release);
    const clock = vi.spyOn(Date, 'now');
    const withdrawn = vi.spyOn(withdrawnNodeDigests, 'has');
    try {
      const versions = distribution.currentProjectNodeVersions('darwin', cpu, '24.1.0', '24B88');
      expect(versions).toEqual(['22.24.0']);
      expect(releaseOffer('/home', ['22.23.1'])).toBeUndefined();
      for (const date of ['2026-12-20', '2027-01-20', '2035-09-01']) {
        clock.mockReturnValue(Date.parse(date));
        const offer = releaseOffer('/home', versions);
        expect(offer).toMatchObject({
          version: '22.24.0',
          architecture: cpu,
          bytes,
          url: 'https://nodejs.org/dist/v22.24.0/node-v22.24.0-darwin-' + cpu + '.tar.gz',
        });
        expect(offer?.path).toBe(
          join(
            '/home',
            'Library',
            'Application Support',
            'Relavium',
            'Test Runtimes',
            '22.24.0',
            cpu,
            'node',
          ),
        );
        expect(offer?.diskBytes).toBeGreaterThan(
          release.members[0].bytes + release.members[1].bytes,
        );
        expect(Object.isFrozen(offer)).toBe(true);
      }
      withdrawn.mockImplementation((digest) => digest === release.members[1].sha256);
      expect(releaseOffer('/home', versions)).toBeUndefined();
    } finally {
      withdrawn.mockRestore();
      host.mockRestore();
      clock.mockRestore();
    }
  });
});
