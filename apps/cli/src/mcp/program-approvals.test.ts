import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createConsentGate, mcpConsentPath } from '../engine/mcp-consent-gate.js';
import * as consent from '../engine/mcp-consent.js';
import { recordingCase, verifyRecording } from '../diagnostics/recording.test-support.js';
import { captureIo } from '../test-support.js';
import { readProgramApprovals } from './program-approvals.js';

describe('Device-level program approvals', () => {
  let home: string;
  const prompt = vi.fn(() => Promise.resolve(true));
  const check = (args: string[], artifact = 'a', interactive = true) =>
    createConsentGate({
      homeDir: home,
      io: captureIo().io,
      nativeCard: true,
      ...(interactive ? { prompt } : {}),
      global: { json: false, color: false, cwd: home, configPath: undefined, verbosity: 'normal' },
    })([{ id: 'a', transport: 'stdio', command: process.execPath, args }], home, artifact);
  const approval = () => {
    const row = readProgramApprovals(home)?.[0];
    if (!row) throw new Error('missing grant');
    return row;
  };
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'mcp-program-'));
    prompt.mockClear();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(home, { recursive: true, force: true });
  });
  recordingCase(
    'separates unreadable approval state and uncertain writes from ordinary decisions',
    async () => {
      await verifyRecording(
        [
          'mcp_consent_unconfirmed',
          'mcp_consent_unconfirmed',
          'mcp_consent_unreadable',
          'mcp_consent_unreadable',
          'mcp_consent_unreadable',
        ],
        async () => {
          await expect(check([], 'a', false)).rejects.toThrow('not approved');
          prompt.mockResolvedValueOnce(false);
          await expect(check([])).rejects.toThrow('not approved');
          vi.spyOn(consent, 'appendGrant').mockImplementationOnce(() => {
            throw new Error('PRIVATE_APPEND');
          });
          await expect(check([])).rejects.toThrow('could not be recorded');
          await check([]);
          const row = approval();
          vi.spyOn(consent, 'appendRevocation').mockImplementationOnce((path) => {
            appendFileSync(path, '\n{PRIVATE_INCOMPLETE');
            throw new Error('PRIVATE_REVOKE');
          });
          expect(row.forget(() => undefined)).toBe('uncertain');
          expect(row.forget(() => undefined)).toBe('unreadable');
          expect(readProgramApprovals(home)).toBeUndefined();
          await expect(check([], 'a', false)).rejects.toThrow('not approved');
        },
      );
    },
  );
  it('withdraws the exact declaration across artifacts, once, retaining another argument', async () => {
    await check(['sensitive-argument']);
    await check(['sensitive-argument'], 'b');
    await check(['other']);
    expect(prompt).toHaveBeenCalledTimes(2);
    const row = approval();
    expect(JSON.stringify(row)).not.toContain('sensitive-argument');
    expect(row.forget(() => undefined)).toBe('forgotten');
    expect(row.forget(() => undefined)).toBe('absent');
    expect(readFileSync(mcpConsentPath(home), 'utf8').match(/"revoked":/gu)).toHaveLength(1);
    await check(['other'], 'a', false);
    await expect(check(['sensitive-argument'], 'b', false)).rejects.toThrow();
    await check(['sensitive-argument'], 'a');
    expect(prompt).toHaveBeenCalledTimes(3);
  });
  it('rejects a changed review and reports reapproval after the append', async () => {
    await check([]);
    const path = mcpConsentPath(home);
    const grant = consent.readGrants(path)?.values().next().value;
    if (!grant) throw new Error('missing grant');
    const old = approval();
    consent.appendGrant(path, grant);
    expect(old.forget(() => undefined)).toBe('changed');
    const append = consent.appendRevocation;
    vi.spyOn(consent, 'appendRevocation').mockImplementation((...args) => {
      append(...args);
      consent.appendGrant(path, grant);
    });
    expect(approval().forget(() => undefined)).toBe('approved');
  });
  it('refuses unreadable logs after an interrupted append without retry', async () => {
    await check([]);
    const row = approval();
    const append = vi.spyOn(consent, 'appendRevocation').mockImplementation((path) => {
      appendFileSync(path, '\n{');
      throw new Error('interrupted');
    });
    expect(row.forget(() => undefined)).toBe('uncertain');
    expect(row.forget(() => undefined)).toBe('unreadable');
    expect(append).toHaveBeenCalledOnce();
    expect(readProgramApprovals(home)).toBeUndefined();
  });
});
