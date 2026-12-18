import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createConsentGate, mcpConsentPath } from '../engine/mcp-consent-gate.js';
import * as consent from '../engine/mcp-consent.js';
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
