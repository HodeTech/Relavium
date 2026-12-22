import { createReadStream } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { downloadNodeArchive, extractNodeMembers } from './node-artifact.js';
import * as distribution from './node-distribution.js';

// Opt-in release checks run both production readers without installing or
// executing a binary for a different architecture.
const folder = process.env['RELAVIUM_NODE_RELEASE_FIXTURES'];
it.skipIf(!folder).each(['arm64', 'x64'])(
  'authenticates the %s archive and extracts only the reviewed ranges',
  async (cpu) => {
    const release = distribution.nodeDistribution('darwin', cpu);
    if (!folder || !release) throw new Error('Expected release fixtures');
    const host = vi.spyOn(distribution, 'hostNodeRelease').mockReturnValue(release);
    try {
      const signal = AbortSignal.timeout(15_000);
      const data = await downloadNodeArchive(signal, vi.fn(), {
        resolveHost: () => Promise.resolve(['93.184.216.34']),
        openConnection: () => {
          const body = createReadStream(join(folder, 'node-v22.24.0-darwin-' + cpu + '.tar.gz'));
          return Promise.resolve({
            status: 200,
            location: undefined,
            body,
            dispose: () => body.destroy(),
          });
        },
      });
      const bytes = { node: 0, LICENSE: 0 };
      await extractNodeMembers(data, signal, (name, chunk) => {
        bytes[name] += chunk.length;
        return Promise.resolve();
      });
      expect(bytes).toEqual({ node: release.members[1].bytes, LICENSE: release.members[0].bytes });
    } finally {
      host.mockRestore();
    }
  },
  20_000,
);
