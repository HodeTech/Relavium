import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SafeEgressError, type HopResponse } from '@relavium/db';
import { it, expect, describe, beforeEach, afterEach, vi } from 'vitest';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import { offlineWebEgress } from './offline-egress.test-support.js';
import { readPage } from './page-transport.js';

describe.skipIf(process.platform === 'win32')('one approved public GET', () => {
  let home: string;
  const url = 'https://docs.example:8443/atlas?region=%2F&v=3&v=4';
  const egress = offlineWebEgress();
  const sent = vi.fn();
  const dispose = vi.fn();
  const profile = { egress, current: () => true };
  function response(type: string, content: string | Buffer, status = 200): HopResponse {
    return {
      status,
      headers: { 'content-type': type },
      location: status === 302 ? 'https://other.example/' : undefined,
      dispose,
      body: {
        async *[Symbol.asyncIterator]() {
          await Promise.resolve();
          yield Buffer.from(content);
        },
      },
    };
  }
  const read = (signal?: AbortSignal) =>
    readPage({
      home,
      url,
      id: 'K7.1',
      profile,
      signal,
      work: undefined,
      admit: sent,
      current: () => {},
    });
  it.each([true, false])(
    'honors native pre-connect evidence on a page request (%s)',
    async (proven) => {
      const error = new SafeEgressError('network', 'offline');
      vi.spyOn(error, 'failedBeforeConnect', 'get').mockReturnValue(proven);
      egress.openConnection.mockRejectedValueOnce(error);
      const result = await read();
      expect(result.sent).toBe(!proven);
      expect(result.summary).toContain(proven ? 'Page not requested' : 'Page requested');
    },
  );
  beforeEach(async () => {
    await preparePermissionState();
    home = mkdtempSync(join(tmpdir(), 'page-fixture-'));
    mkdirSync(join(home, '.relavium'), { mode: 0o700 });
    dispose.mockClear();
    sent.mockClear();
    egress.resolveHost.mockReset().mockResolvedValue(['93.184.216.34']);
    egress.openConnection.mockReset().mockRejectedValue(new Error('unexpected'));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(home, { recursive: true, force: true });
  });
  it.each(['45', 'Thu, 01 Jan 2026 00:00:45 GMT', 'invalid retry text', '9000000', '45, 20'])(
    'reports throttling without a retry or raw header (%s)',
    async (value) => {
      vi.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 0, 1));
      egress.openConnection.mockResolvedValueOnce({
        ...response('text/plain', 'Busy', 429),
        headers: { 'retry-after': value },
      });
      const result = await read();
      expect(result.sent).toBe(true);
      expect(result.evidence).toBeUndefined();
      expect(result.summary).toContain('Rate limited');
      expect(result.summary).not.toContain(value);
      expect(result.retryAt).toBe(
        value === '45' || value.startsWith('Thu') ? '2026-01-01T00:00:45.000Z' : undefined,
      );
      expect(egress.openConnection).toHaveBeenCalledOnce();
      expect(dispose).toHaveBeenCalledOnce();
    },
  );
  it('uses the selected port and exact encoded query once without following links', async () => {
    egress.openConnection.mockResolvedValueOnce(
      response('text/html; charset="UTF-8"', '<main>Use 30 seconds.<img src="/asset"></main>'),
    );
    expect(await read()).toMatchObject({
      sent: true,
      evidence: { kind: 'Page read', id: 'K7.1', url, text: 'Use 30 seconds.' },
    });
    expect(sent).toHaveBeenCalledOnce();
    expect(egress.resolveHost).toHaveBeenCalledOnce();
    expect(egress.openConnection).toHaveBeenCalledOnce();
    expect(egress.openConnection.mock.calls[0]?.[0]).toEqual({
      method: 'GET',
      hostname: 'docs.example',
      scheme: 'https',
      port: 8443,
      url,
      body: undefined,
      pinnedIp: '93.184.216.34',
      headers: { 'accept-encoding': 'identity' },
    });
    expect(dispose).toHaveBeenCalledOnce();
  });
  it.each([
    [response('text/html', 'redirect', 302), 'Redirect refused'],
    [response('text/plain', 'error', 403), 'Access refused'],
    [response('application/json', '{"status":404,"message":"Page not found"}'), 'No usable text'],
    [
      response('application/json', '{"status":"503","detail":"Service unavailable"}'),
      'No usable text',
    ],
    [
      response('application/json', '{"statusCode":429,"message":"Try again later"}'),
      'No usable text',
    ],
    [
      response('application/json', '{"status":"ERROR","message":"Service unavailable"}'),
      'No usable text',
    ],
    [response('application/json', '{"Status":"  FaIlEd  ","message":"No page"}'), 'No usable text'],
    [response('application/pdf', 'private'), 'Unsupported format'],
    [response('text/plain; charset=latin1', 'secret'), 'UTF-8'],
    [response('text/html', '<script>fake</script>'), 'No usable text'],
    [response('text/plain', Buffer.from([0xc0, 0xaf])), 'No usable text'],
    [response('text/plain', 'fake'.repeat(262145)), '1 MiB'],
    [{ ...response('text/plain', 'fake'), headers: { 'content-encoding': 'gzip' } }, 'UTF-8'],
    [
      { ...response('text/plain', 'fake'), headers: { 'content-disposition': 'attachment' } },
      'Download',
    ],
    [
      { ...response('text/plain', 'fake'), contentTypeValues: ['text/plain', 'text/html'] },
      'Unsupported format',
    ],
  ] as const)('disposes unsupported reply %# without a read', async (reply, reason) => {
    egress.openConnection.mockResolvedValueOnce(reply);
    const result = await read();
    expect(result.summary).toContain(reason);
    expect(result.sent).toBe(true);
    expect(result.evidence).toBeUndefined();
    expect(egress.openConnection).toHaveBeenCalledOnce();
    expect(dispose).toHaveBeenCalledOnce();
  });
  it.each(['cancel', 'withdraw'] as const)('rechecks after lookup on %s', async (action) => {
    const ctrl = new AbortController();
    egress.resolveHost.mockImplementationOnce(() => {
      if (action === 'cancel') ctrl.abort();
      else vi.spyOn(profile, 'current').mockReturnValue(false);
      return Promise.resolve(['93.184.216.34']);
    });
    const reply = await read(ctrl.signal);
    expect(reply.sent).toBe(false);
    expect(reply.summary).toContain(action === 'cancel' ? 'Cancelled' : 'Access changed');
    expect(sent).not.toHaveBeenCalled();
    expect(egress.openConnection).not.toHaveBeenCalled();
  });
});
