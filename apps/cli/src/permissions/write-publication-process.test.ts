import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';

import { createCommandGrantStore } from './command-grants.js';

beforeAll(preparePermissionState);

const worker = fileURLToPath(new URL('./fixtures/publication-crash-worker.ts', import.meta.url));
const loader = new URL('./fixtures/publication-register.ts', import.meta.url);
const key = Buffer.alloc(32, 23).toString('base64');
const argv = ['node', '--version'];

function fixture() {
  const home = mkdtempSync(join(tmpdir(), 'relavium-publications-process-'));
  const project = join(home, 'project');
  mkdirSync(project, { mode: 0o700 });
  function args(cut: string): string[] {
    return [
      '--experimental-strip-types',
      '--no-warnings',
      '--import',
      loader.href,
      worker,
      home,
      project,
      key,
      cut,
    ];
  }
  function createStore(get = () => key) {
    return createCommandGrantStore({
      homeDir: home,
      projectRoot: project,
      keychain: { get, set: () => undefined, delete: () => false },
    });
  }
  return {
    args,
    createStore,
    project,
    close: () => rmSync(home, { recursive: true, force: true }),
  };
}

describe('cross-process publication state (ADR-0160)', () => {
  it.skipIf(process.platform === 'win32').each(['restore', 'recreate'])(
    'invalidates a remembered grant when a real %s is published before an Undo process stops',
    async (operation) => {
      const f = fixture();
      const target = join(f.project, 'before.txt');
      try {
        expect(await f.createStore().remember(argv)).toMatchObject({ ok: true });
        writeFileSync(target, 'original content');
        const child = spawnSync(process.execPath, f.args(`undo-${operation}`), {
          encoding: 'utf8',
          timeout: 10_000,
        });
        if (
          operation === 'recreate' &&
          child.status === 0 &&
          child.stdout.trim() === 'UNVERIFIABLE_CREATION_PROFILE'
        ) {
          expect(readFileSync(target, 'utf8')).toBe('original content');
          expect(f.createStore().standing(argv)).toBe('fresh');
          return;
        }
        expect(child.signal, child.stderr).toBe('SIGKILL');
        expect(readFileSync(target, 'utf8')).toBe('original content');
        expect(f.createStore().standing(argv), 'FS_CAUSAL_UNDO_STAGED_PUBLICATION').toBe('stale');
      } finally {
        f.close();
      }
    },
  );

  it.skipIf(process.platform === 'win32').each([
    ['before-record', false, 'fresh'],
    ['before-native', false, 'stale'],
    ['after-native', true, 'stale'],
    ['after-mark', true, 'stale'],
  ])('checks remembered standing after real Undo stops at %s', async (cut, restored, standing) => {
    const f = fixture();
    const before = join(f.project, 'before.txt');
    const after = join(f.project, 'after.txt');
    try {
      expect(await f.createStore().remember(argv)).toMatchObject({ ok: true });
      writeFileSync(before, 'fixture');
      const child = spawnSync(process.execPath, f.args(`undo-${cut}`), {
        encoding: 'utf8',
        timeout: 10_000,
      });
      expect(child.signal, child.stderr).toBe('SIGKILL');
      expect(existsSync(before)).toBe(restored);
      expect(existsSync(after)).toBe(!restored);
      if (cut === 'before-native') {
        let returnedOriginal = false;
        const restoredKey = Buffer.alloc(32, 24).toString('base64');
        const crossing = f.createStore(() => {
          if (returnedOriginal) return restoredKey;
          returnedOriginal = true;
          return key;
        });
        expect(crossing.canRemember(argv)).toEqual({ ok: false, reason: 'unreadable' });
      }
      expect(f.createStore().standing(argv), 'FS_CAUSAL_UNDO_PUBLICATION_PERMISSION').toBe(
        standing,
      );
    } finally {
      f.close();
    }
  });

  it('resolves the digest key while the kernel excludes other permission writers', async () => {
    const f = fixture();
    const observer = f.createStore();
    try {
      await observer.remember(argv);
      let claimState: string | undefined;
      const entered = f.createStore(() => {
        const observed = spawnSync(process.execPath, f.args('check-claim'), {
          encoding: 'utf8',
          timeout: 8_000,
        });
        if (observed.status !== 0) throw new Error(observed.stderr);
        claimState = observed.stdout.trim();
        return key;
      });
      const finish = entered.beginFilePublication();
      if (finish === undefined) throw new Error('Missing pending guard.');
      try {
        expect(claimState).toBe('BUSY');
        expect(observer.standing(argv)).toBe('pending');
      } finally {
        finish(false);
      }
    } finally {
      f.close();
    }
  });

  it('preserves a second live process record when the first process retires', async () => {
    const f = fixture();
    const grants = f.createStore();
    try {
      await grants.remember(argv);
      const children = [0, 1].map(() => {
        const child = spawn(process.execPath, f.args('hold-record'), {
          stdio: ['pipe', 'pipe', 'pipe'],
        });
        const closed = once(child, 'close');
        const ready = once(child.stdout, 'data', { signal: AbortSignal.timeout(8_000) });
        return { child, closed, ready };
      });
      const first = children[0];
      const second = children[1];
      if (first === undefined || second === undefined)
        throw new Error('Fixture needs two processes.');
      try {
        for (const item of children) {
          const frame: unknown = (await item.ready)[0];
          if (!Buffer.isBuffer(frame)) throw new Error('Missing process fixture receipt.');
          expect(frame.toString().trim()).toBe('HELD');
        }
        expect(grants.standing(argv)).toBe('pending');
        first.child.stdin.end();
        expect(await first.closed).toEqual([0, null]);
        expect(grants.standing(argv)).toBe('pending');
        second.child.stdin.end();
        expect(await second.closed).toEqual([0, null]);
        expect(grants.standing(argv)).toBe('fresh');
      } finally {
        for (const { child, closed } of children) {
          if (child.exitCode === null && child.signalCode === null) child.kill();
          await closed;
        }
      }
    } finally {
      f.close();
    }
  }, 15_000);
});
