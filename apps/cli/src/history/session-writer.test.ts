import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import * as database from '@relavium/db';
import { describe, expect, it, vi } from 'vitest';

import {
  holdHostedRun,
  hostedRunHeld,
  reserveHostedRun,
  reserveHistoryWriter,
  claimTitleWriter,
  claimSessionWriter,
  sessionWriterClaims,
  sessionWriterHeld,
} from './session-writer.js';

it.each(['SQLITE_BUSY_RECOVERY', 'SQLITE_BUSY_SNAPSHOT', 'SQLITE_LOCKED'])(
  'treats %s as temporary contention without inferring a title parent',
  (code) => {
    const root = mkdtempSync(join(tmpdir(), 'relavium-transient-claim-'));
    try {
      claimSessionWriter(root, 'chat')();
      const claim = vi.spyOn(database, 'acquireHistoryClaim').mockImplementation(() => {
        throw Object.assign(new Error('private path'), { code });
      });
      expect(() => claimSessionWriter(root, 'chat')).toThrow('Local history is busy');
      expect(() => claimTitleWriter(root, 'chat')).toThrow('Local history is busy');
      expect(claim).toHaveBeenCalledTimes(2);
      for (const reserve of [reserveHistoryWriter, reserveHostedRun]) {
        try {
          reserve(root, 'chat')();
          expect.unreachable('A busy writer cannot be reserved.');
        } catch (error) {
          expect(error).toMatchObject({ code: 'busy' });
        }
      }
    } finally {
      vi.restoreAllMocks();
      rmSync(root, { recursive: true, force: true });
    }
  },
);

describe('conversation writer ownership', () => {
  it('protects retiring and recovered work until the same Home adopts it or exits', () => {
    const root = mkdtempSync(join(tmpdir(), 'relavium-held-work-'));
    let retiring = true;
    let held = true;
    let active = true;
    const claims = sessionWriterClaims(
      () => held,
      () => retiring,
      () => active,
      (release) => release(),
    );
    const peer = () => claimSessionWriter(root, 'chat');
    const open = () => claims.retain('chat', peer)();
    try {
      const release = open();
      release();
      claims.prune();
      expect(peer).toThrow();
      expect(open).toThrow();
      retiring = false;
      claims.prune();
      expect(open).toThrow();
      active = false;
      claims.prune();
      expect(peer).toThrow();
      const adopted = open();
      expect(open).toThrow();
      expect(peer).toThrow();
      adopted();
      held = false;
      claims.prune();
      peer()();
      held = true;
      open()();
      claims.close();
      peer()();
    } finally {
      claims.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('refuses a second writer for the same session while unrelated conversations remain available', () => {
    const root = mkdtempSync(join(tmpdir(), 'relavium-session-writer-'));
    try {
      expect(sessionWriterHeld(root, 'session-a')).toBe(false);
      expect(existsSync(join(root, 'session-writers'))).toBe(false);
      const releaseA = claimSessionWriter(root, 'session-a');
      try {
        expect(sessionWriterHeld(root, 'session-a')).toBe(true);
        expect(sessionWriterHeld(root, 'session-b')).toBe(false);
        expect(() => claimSessionWriter(root, 'session-a')).toThrow(
          'open in another Relavium host',
        );
        const releaseB = claimSessionWriter(root, 'session-b');
        releaseB();
      } finally {
        releaseA();
      }
      expect(sessionWriterHeld(root, 'session-a')).toBe(false);
      const after = claimSessionWriter(root, 'session-a');
      after();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  it('keeps takeover and maintenance fenced if a host exits before its accounting child', () => {
    const root = mkdtempSync(join(tmpdir(), 'relavium-title-writer-'));
    try {
      const parent = claimSessionWriter(root, 'a');
      const child = claimTitleWriter(root, 'a');
      parent();
      try {
        expect(sessionWriterHeld(root, 'a')).toBe(true);
        expect(() => claimSessionWriter(root, 'a')).toThrow();
        expect(() => claimTitleWriter(root, 'a')).toThrow();
        claimSessionWriter(root, 'b')();
      } finally {
        child();
      }
      expect(sessionWriterHeld(root, 'a')).toBe(false);
      claimSessionWriter(root, 'a')();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  it('enforces exclusivity across operating-system processes and releases it on exit', () => {
    const root = mkdtempSync(join(tmpdir(), 'relavium-session-owners-'));
    const entry = new URL('./session-writer.ts', import.meta.url).href;
    const probe = (name: string) =>
      execFileSync(
        process.execPath,
        [
          '--experimental-strip-types',
          '--import',
          new URL('../engine/fixtures/usage-coverage-crash-register.mjs', import.meta.url).href,
          '--input-type=module',
          '-e',
          `const { claimSessionWriter } = await import(process.argv[1]);
          try {
            claimSessionWriter(process.argv[2], process.argv[3]);
            process.stdout.write('acquired');
          } catch (error) {
            if (!(error instanceof Error) || !error.message.includes('another Relavium host')) throw error;
            process.stdout.write('busy');
          }`,
          entry,
          root,
          name,
        ],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 20_000 },
      );
    try {
      const held = claimSessionWriter(root, 'session-a');
      try {
        expect(probe('session-a')).toBe('busy');
        expect(probe('session-b')).toBe('acquired');
      } finally {
        held();
      }
      expect(probe('session-a')).toBe('acquired');
      const retained = claimSessionWriter(root, 'session-a');
      retained();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

it('keeps hosted handoffs and selective publication mutually exclusive', () => {
  const root = mkdtempSync(join(tmpdir(), 'relavium-run-claims-'));
  try {
    expect(hostedRunHeld(root, 'run', 'preview')).toBe(false);
    expect(existsSync(join(root, 'run-holders'))).toBe(false);
    const release = reserveHostedRun(root, 'run');
    try {
      expect(() => holdHostedRun(root, 'run')).toThrow();
      holdHostedRun(root, 'other')();
    } finally {
      release();
    }
    const first = holdHostedRun(root, 'run');
    const second = holdHostedRun(root, 'run');
    first();
    try {
      expect(hostedRunHeld(root, 'run')).toBe(true);
      expect(() => reserveHostedRun(root, 'run')).toThrow();
    } finally {
      second();
    }
    reserveHostedRun(root, 'run')();
    expect(hostedRunHeld(root, 'run')).toBe(false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
