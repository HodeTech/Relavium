import { describe, expect, it } from 'vitest';
import { composeNetworkProfiles, installedNetworkProfiles } from './installed-profiles.js';
import { offlineWebEgress } from './offline-egress.test-support.js';

const schema = 'c'.repeat(64);
const http = { transport: 'http', local: false, bearer: false } as const;

describe('installed chat network profiles', () => {
  it('enables all implemented profiles on an ordinary interactive build only', () => {
    const io = { stdinIsTty: true, stdoutIsTty: true, env: {} };
    const options = { json: false, configPath: undefined };
    const profiles = installedNetworkProfiles(io, options).networkProfiles;
    expect(profiles?.publicWeb).toBe(true);
    expect(profiles?.guidedSchema).toMatch(/^[a-f0-9]{64}$/u);
    expect(profiles?.pages?.current()).toBe(true);
    expect(profiles?.keyed?.noninteractive()).toBe(true);
    expect(profiles?.authoredHttp).toBeDefined();
    for (const transport of ['http', 'sse', 'websocket'] as const) {
      expect(profiles?.enabled(transport, true, false)).toBe(true);
      expect(profiles?.enabled(transport, true, true)).toBe(false);
      for (const bearer of [true, false])
        expect(profiles?.enabled(transport, false, bearer)).toBe(transport !== 'websocket');
    }
    expect(installedNetworkProfiles(io, { ...options, json: true })).toEqual({});
    for (const override of [{ stdinIsTty: false }, { stdoutIsTty: false }, { env: { CI: 'true' } }])
      expect(installedNetworkProfiles({ ...io, ...override }, options)).toEqual({});
    expect(
      installedNetworkProfiles(io, { ...options, configPath: '/custom.toml' }).networkProfiles
        ?.publicWeb,
    ).toBeUndefined();
  });

  it('cannot infer an enabled path from discovery or from another transport', () => {
    const egress = offlineWebEgress();
    expect(composeNetworkProfiles({ guidedSchema: schema }, egress, () => true)).toBeUndefined();
    expect(composeNetworkProfiles({ pages: true }, egress, () => false)).toBeUndefined();
    const profiles = composeNetworkProfiles(
      {
        guidedSchema: schema,
        connections: [{ ...http, bearer: true }],
      },
      egress,
      () => true,
    );
    expect(profiles?.enabled('http', false, true)).toBe(true);
    expect(profiles?.enabled('http', false, false)).toBe(false);
    expect(profiles?.guidedSchema).toBeUndefined();
    expect(profiles?.pages).toBeUndefined();
    expect(profiles?.keyed).toBeUndefined();
    expect(profiles?.authoredHttp).toBeUndefined();
    expect(egress.resolveHost).not.toHaveBeenCalled();
  });

  it('retains only authored HTTP under a selected operator config', () => {
    const egress = offlineWebEgress();
    const project = {
      pages: true,
      connections: [http],
      guidedSchema: schema,
      keyed: 'unattended',
    } as const;
    const config = '/operator.toml';
    expect(composeNetworkProfiles(project, egress, () => true, config)).toBeUndefined();
    const profiles = composeNetworkProfiles(
      { ...project, authoredHttp: true },
      egress,
      () => true,
      config,
    );
    expect(profiles?.authoredHttp).toBe(egress);
    expect(profiles?.pages).toBeUndefined();
    expect(profiles?.keyed).toBeUndefined();
    expect(profiles?.guidedSchema).toBeUndefined();
    expect(profiles?.enabled('http', false, false)).toBe(false);
  });

  it('copies approved tuples and rechecks availability after activation', () => {
    let current = true;
    const connection = { ...http, local: false };
    const connections = [connection];
    const profiles = composeNetworkProfiles(
      {
        guidedSchema: schema,
        connections,
        keyed: 'unattended',
        pages: true,
      },
      offlineWebEgress(),
      () => current,
    );
    connection.local = true;
    expect(profiles?.guidedSchema).toBe(schema);
    expect(profiles?.enabled('http', false, false)).toBe(true);
    expect(profiles?.enabled('http', true, false)).toBe(false);
    expect(profiles?.enabled('sse', false, false)).toBe(false);
    expect(profiles?.enabled('websocket', false, false)).toBe(false);
    expect(profiles?.keyed?.noninteractive()).toBe(true);
    expect(profiles?.authoredHttp).toBeUndefined();
    current = false;
    expect(profiles?.enabled('http', false, false)).toBe(false);
    expect(profiles?.keyed?.noninteractive()).toBe(false);
    expect(profiles?.pages?.current()).toBe(false);
  });

  it('keeps interactive-only credentials out of Auto', () => {
    const egress = offlineWebEgress();
    const profiles = composeNetworkProfiles({ keyed: 'interactive' }, egress, () => true);
    expect(profiles?.keyed?.noninteractive()).toBe(false);
    expect(profiles?.keyed?.egress).toBe(egress);
    expect(profiles?.pages).toBeUndefined();
    expect(profiles?.authoredHttp).toBeUndefined();
    expect(profiles?.enabled('http', false, false)).toBe(false);
  });
});
