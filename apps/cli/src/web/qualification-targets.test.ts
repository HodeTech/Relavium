import { describe, expect, it } from 'vitest';
import { composeNetworkProfiles } from './installed-profiles.js';
import { installed } from './network-targets.js';
import { offlineWebEgress } from './offline-egress.test-support.js';
import { installed as trial } from './qualification-targets.js';

describe('private MVP-7 qualification build', () => {
  it('keeps the trial separate from the ordinary CLI and names exactly one host', () => {
    expect(installed).toEqual([]);
    expect(trial).toHaveLength(1);
    expect(trial[0]).toMatchObject({ platform: 'darwin', arch: 'arm64' });
  });

  it('only offers the reviewed routes and never infers unattended credential access', () => {
    const host = trial[0];
    if (!host) throw new Error('Missing trial host');
    const egress = offlineWebEgress();
    let interactive = true;
    const current = () => interactive;
    const normal = composeNetworkProfiles(host.profiles, egress, current);
    expect(normal?.guidedSchema).toMatch(/^[0-9a-f]{64}$/u);
    expect(normal?.pages?.egress).toBe(egress);
    expect(normal?.keyed?.egress).toBe(egress);
    expect(normal?.keyed?.noninteractive()).toBe(false);
    for (const local of [true, false]) {
      for (const transport of ['http', 'sse', 'websocket'] as const) {
        expect(normal?.enabled(transport, local, false)).toBe(transport !== 'websocket' || local);
        expect(normal?.enabled(transport, local, true)).toBe(false);
      }
    }
    const alternate = composeNetworkProfiles(host.profiles, egress, current, '/alternate.toml');
    expect(alternate?.authoredHttp).toBe(egress);
    expect(alternate?.pages).toBeUndefined();
    expect(alternate?.guidedSchema).toBeUndefined();
    expect(alternate?.keyed).toBeUndefined();
    expect(alternate?.enabled('http', false, false)).toBe(false);
    interactive = false;
    expect(composeNetworkProfiles(host.profiles, egress, current)).toBeUndefined();
    expect(normal?.enabled('http', false, false)).toBe(false);
    expect(normal?.pages?.current()).toBe(false);
    expect(normal?.keyed?.current()).toBe(false);
    expect(egress.resolveHost).not.toHaveBeenCalled();
  });
});
