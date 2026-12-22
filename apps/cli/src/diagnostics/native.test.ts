import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  chmodSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createNodeFsCapability } from '../engine/tool-host/fs.js';
import { createMentionReader } from '../render/tui/mention.js';
import { diagnosticNative, type DiagnosticNative, type Guard } from './native.js';

describe.runIf(process.platform === 'darwin' || process.platform === 'linux')(
  'pinned diagnostic folders',
  () => {
    let root: string;
    let api: DiagnosticNative;
    let home: string;
    let path: string;
    let held: Guard;
    const stage = '.stage-' + 'a'.repeat(32) + '.tmp';
    const claim = 'claim-' + 'b'.repeat(32) + '.open';
    const name = 'support-' + 'c'.repeat(32) + '.txt';
    beforeEach(async () => {
      api = await diagnosticNative();
      root = mkdtempSync(join(realpathSync(tmpdir()), 'private-diag-'));
      home = join(root, '.relavium', 'diagnose-control');
      path = join(root, '.relavium-diagnostics');
      held = api.diagnoseBegin(home, true);
      api.diagnoseAttach(held, path, api.diagnoseParent(path), true);
    });
    afterEach(() => {
      if (held) api.diagnoseEnd(held);
      if (root) rmSync(root, { recursive: true, force: true });
    });
    function reserve() {
      const identity = api.diagnoseReserve(held, true, stage);
      const { wall, elapsed } = api.diagnoseClock();
      return {
        name,
        stage,
        identity,
        target: true,
        body: Buffer.from('PRIVATE_DIAGNOSTIC_FIXTURE'),
        prior: '',
        grant: '',
        earliest: wall,
        deadline: wall + 5000,
        elapsedLimit: elapsed + 5000,
      };
    }
    it('pins the reviewed target, private stage, deadline and receipt under both locks', () => {
      expect(() => api.diagnoseBegin(home, false)).toThrow('busy');
      expect(() => api.diagnoseDestination(path)).toThrow('busy');
      const op = reserve();
      expect(statSync(path).mode & 0o777).toBe(0o700);
      expect(statSync(join(path, stage)).mode & 0o777).toBe(0o600);
      expect(() => api.diagnoseCommit(held, { ...op, deadline: op.earliest })).toThrow();
      expect(() => api.diagnoseCommit(held, { ...op, elapsedLimit: 0 })).toThrow();
      expect(() => api.diagnoseCommit(held, { ...op, grant: 'missing' })).toThrow();
      expect(() => api.diagnoseCommit(held, { ...op, identity: 'missing' })).toThrow();
      expect(() =>
        api.diagnoseCommit(held, { ...op, name: 'log-' + 'd'.repeat(32) + '.jsonl' }),
      ).toThrow();
      expect(api.diagnoseRead(held, true, stage, false)?.bytes).toBe(0);
      api.diagnoseCommit(held, op);
      api.diagnoseConfirm(held, true, name, op.identity);
      expect(api.diagnoseRead(held, true, name, true)?.body.equals(op.body)).toBe(true);
      expect(() => api.diagnoseRemove(held, true, name, 'different')).toThrow();
      const next = reserve();
      expect(() => api.diagnoseCommit(held, next)).toThrow();
      expect(() => api.diagnoseCommit(held, { ...next, prior: op.identity })).toThrow();
      api.diagnoseRemove(held, true, name, op.identity);
      expect(api.diagnoseRead(held, true, name, true)).toBeNull();
    });
    it('refuses a moved directory, untrusted names, loose files and a missing lock', () => {
      const op = reserve();
      for (const invalid of [
        '../inventory.json',
        '.diagnose.lock',
        'settings.json',
        'A'.repeat(33),
      ])
        expect(() => api.diagnoseRead(held, true, invalid, true)).toThrow();
      renameSync(path, path + '.moved');
      mkdirSync(path, { mode: 0o700 });
      expect(() => api.diagnoseCommit(held, op)).toThrow();
      rmSync(path, { recursive: true });
      renameSync(path + '.moved', path);
      chmodSync(join(path, stage), 0o644);
      expect(() => api.diagnoseCommit(held, op)).toThrow();
      rmSync(join(path, '.diagnose.lock'));
      expect(() => api.diagnoseInspect(held, true)).toThrow();
      expect(() => api.diagnoseDestination(path)).toThrow();
    });
    it('binds the lifetime claim across batch transactions', () => {
      const id = api.diagnoseReserve(held, true, claim);
      const lease = api.diagnoseClaim(held, claim, id);
      try {
        api.diagnoseEnd(held);
        held = api.diagnoseBegin(home, false);
        api.diagnoseAttach(held, path, api.diagnoseParent(path), false);
        expect(() => api.diagnoseClaim(held, claim, id)).toThrow('busy');
      } finally {
        api.diagnoseRelease(lease);
      }
      api.diagnoseRelease(api.diagnoseClaim(held, claim, id));
    });
    it('refuses links and version-controlled ancestors', () => {
      const parent = join(root, 'parent');
      const alias = join(root, 'alias');
      mkdirSync(parent, { mode: 0o700 });
      symlinkSync(parent, alias);
      expect(() => api.diagnoseParent(join(alias, '.relavium-diagnostics'))).toThrow();
      mkdirSync(join(parent, '.git'));
      expect(() => api.diagnoseParent(join(parent, '.relavium-diagnostics'))).toThrow();
    });
    it('excludes names, linked objects and aliases from reads and attachment discovery while Off', async () => {
      api.diagnoseCommit(held, reserve());
      api.diagnoseEnd(held);
      const source = join(path, name);
      linkSync(source, join(root, 'alias.txt'));
      symlinkSync(path, join(root, 'other'));
      writeFileSync(join(root, 'ordinary.txt'), 'PUBLIC');
      writeFileSync(join(root, 'private.txt'), 'LOCAL', { mode: 0o600 });
      linkSync(join(root, 'ordinary.txt'), join(root, 'linked.txt'));
      const fs = createNodeFsCapability({
        operatorHomeDir: root,
        tier: 'full',
        workspaceDir: root,
        readOnly: false,
      });
      const mentions = createMentionReader(fs);
      for (const relative of [
        join('.relavium-diagnostics', name),
        join('other', name),
        'alias.txt',
      ]) {
        await expect(fs.readFile(relative, {})).rejects.toThrow();
        await expect(mentions.read(relative)).rejects.toThrow();
      }
      const files = (await mentions.list('')).map((e) => e.path);
      expect(files).toContain('ordinary.txt');
      expect(files).toContain('private.txt');
      expect(files).toContain('linked.txt');
      expect((await fs.readFile('private.txt', {})).content).toBe('LOCAL');
      expect((await fs.readFile('linked.txt', {})).content).toBe('PUBLIC');
      expect(files).not.toContain('.relavium-diagnostics');
      expect(files).not.toContain('alias.txt');
      await expect(mentions.list('.relavium-diagnostics')).rejects.toThrow();
      rmSync(source);
      await expect(fs.readFile('alias.txt', {})).rejects.toThrow('private diagnostic file');
    });
  },
);
