import {
  renameSync,
  copyFileSync,
  chmodSync,
  mkdtempSync,
  mkdirSync,
  rmSync,
  readFileSync,
  readdirSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { recordingCase, verifyRecording } from '../diagnostics/recording.test-support.js';
import { offlineWebEgress } from './offline-egress.test-support.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import { withLocalMcpAuthority } from '../mcp/authority-store.js';
import { withMcpOperatorClaim } from '../config/write.js';
import { projectSearch, prepareSearchChoice, selectedSearchCurrent } from './project-search.js';
import {
  searchAccount,
  keyedBinding,
  egressCredentialResolver,
  SearchAccountError,
  type KeyedProfile,
} from './keyed-account.js';

const accept = () => {};
const recipients = { labels: ['Main model'], proof: 'd'.repeat(64), current: () => true };
const first = 'synthetic-example-first';
const second = 'synthetic-example-second';

describe.skipIf(process.platform === 'win32')('isolated search account', () => {
  let home: string;
  let keys: Map<string, string>;
  let profile: KeyedProfile;
  let locked = false,
    cleanup = false,
    incomplete = false;
  const view = () => searchAccount(home, profile);
  const key = () => {
    const binding = keyedBinding(home, profile);
    if (!binding) throw new Error('no key');
    return binding;
  };
  const select = (name: string) => {
    const project = { home, cwd: join(home, name) };
    mkdirSync(project.cwd, { recursive: true });
    const version = prepareSearchChoice(project, projectSearch(project).version, {
      source: key(),
      recipients,
    }).publish(accept);
    return { project, version };
  };
  const resolve = (ref: string) =>
    withMcpOperatorClaim(home, (verify) => egressCredentialResolver(home, profile, ref, verify));
  beforeEach(async () => {
    await preparePermissionState();
    home = mkdtempSync(join(tmpdir(), 'relavium-search-key-'));
    keys = new Map();
    locked = cleanup = incomplete = false;
    profile = {
      egress: offlineWebEgress(),
      current: () => true,
      noninteractive: () => true,
      keychain: vi.fn((service: string) => {
        expect(service).toMatch(/^relavium\.search\.[a-f0-9]{64}$/u);
        return {
          get: (account: string) => {
            if (locked) throw new Error(first);
            return keys.get(account) ?? null;
          },
          set: (account: string, value: string) => {
            if (locked) throw new Error(first);
            keys.set(account, value);
            if (incomplete && account.startsWith('search:')) throw new Error(first);
          },
          delete: (account: string) => {
            if (cleanup) throw new Error(first);
            return keys.delete(account);
          },
        };
      }),
    };
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));
  function replaceStore() {
    const file = join(home, '.relavium', 'mcp-authority.db');
    renameSync(file, file + '.original');
    copyFileSync(file + '.original', file);
    return file;
  }
  it('keeps the original account isolated during a separate review, replacement and withdrawal', () => {
    const services = new Map<string, Map<string, string>>();
    const opens: string[] = [];
    profile = {
      ...profile,
      keychain(service) {
        opens.push(service);
        const entries = services.get(service) ?? new Map<string, string>();
        services.set(service, entries);
        return {
          get: (id) => entries.get(id) ?? null,
          set: (id, value) => {
            entries.set(id, value);
          },
          delete: (id) => entries.delete(id),
        };
      },
    };
    view().change('save', accept, first);
    const previous = key();
    const { project } = select('one');
    const original = opens[0];
    if (!original) throw new Error('Missing original keychain');
    const before = new Map(services.get(original));
    const stale = view();
    const file = replaceStore();
    const oldBytes = readFileSync(file);
    opens.length = 0;
    expect(view()).toMatchObject({ state: 'empty', affected: 0 });
    expect(keyedBinding(home, profile)).toBeUndefined();
    expect(previous.current()).toBe(false);
    expect(() => resolve(previous.version)).toThrow();
    expect(() => stale.change('remove', accept)).toThrow();
    expect(opens).toEqual([]);
    const choice = projectSearch(project);
    expect(choice.state).toBe('review_required');
    expect(() =>
      prepareSearchChoice(project, choice.version, { source: previous, recipients }),
    ).toThrow();
    view().change('save', accept, second);
    const active = key();
    expect(projectSearch(project).state).toBe('review_required');
    expect(resolve(active.version)).toBe(second);
    const selected = select('one');
    expect(selectedSearchCurrent(project, selected.version, active, recipients)).toBe(true);
    select('two');
    expect(view().affected).toBe(2);
    view().change('save', accept, second);
    expect(active.current()).toBe(false);
    expect(view().affected).toBe(0);
    const replacement = key();
    expect(selectedSearchCurrent(project, selected.version, replacement, recipients)).toBe(false);
    searchAccount(home, { ...profile, egress: undefined }).change('remove', accept);
    expect(replacement.current()).toBe(false);
    expect(opens).not.toContain(original);
    expect(services.size).toBe(2);
    expect(services.get(original)).toEqual(before);
    expect(readFileSync(file)).toEqual(oldBytes);
    const fresh = view();
    renameSync(file + '.original', file);
    expect(() => fresh.change('save', accept, second)).toThrow();
    expect(projectSearch(project).state).toBe('review_required');
    expect(resolve(previous.version)).toBe(first);
  });

  it.each(['discard', 'remove', 'cleanup'] as const)(
    'does not %s after restoration during a native marker read',
    (action) => {
      view().change('save', accept, first);
      const file = replaceStore();
      view().change('save', accept, second);
      if (action === 'discard' || action === 'cleanup') {
        cleanup = action === 'cleanup';
        incomplete = action === 'discard';
        expect(() => view().change('save', accept, 'replacement-key')).toThrow();
        cleanup = incomplete = false;
      }
      const pending = view();
      const existing = [...keys.keys()].filter((id) => id.startsWith('search:'));
      const get = keys.get.bind(keys);
      let restored = false;
      vi.spyOn(keys, 'get').mockImplementation((id) => {
        if (id === 'search-control:exa' && !restored) {
          renameSync(file, file + '.changed');
          renameSync(file + '.original', file);
          restored = true;
        }
        return get(id);
      });
      expect(() => pending.change(action, accept)).toThrow();
      expect(restored).toBe(true);
      expect([...keys.keys()].filter((id) => id.startsWith('search:'))).toEqual(existing);
      renameSync(file, file + '.original');
      renameSync(file + '.changed', file);
      view().change(action, accept);
      expect(view().state).toBe(action === 'remove' ? 'empty' : 'ready');
    },
  );

  it('rejects an unsafe file and a re-copied recovery database without another fallback', () => {
    view().change('save', accept, first);
    const file = replaceStore();
    chmodSync(file, 0o644);
    expect(view).toThrow();
    chmodSync(file, 0o600);
    view().change('save', accept, second);
    const list = () =>
      readdirSync(join(home, '.relavium')).filter(
        (name) => name.startsWith('mcp-search-') && name.endsWith('.db'),
      );
    const [journal] = list();
    if (!journal) throw new Error('Missing separate review');
    const path = join(home, '.relavium', journal);
    expect(readFileSync(path).includes(second)).toBe(false);
    renameSync(path, path + '.old');
    copyFileSync(path + '.old', path);
    expect(view).toThrow();
    expect(list()).toEqual([journal]);
  });

  recordingCase(
    'counts a silent search key readback failure and a retired key left for cleanup',
    async () => {
      const lost = {
        ...profile,
        keychain: () => ({ get: () => null, set: () => undefined, delete: () => false }),
      };
      await verifyRecording(['credential_failed'], () => {
        expect(() => searchAccount(home, lost).change('save', accept, first)).toThrowError(
          new SearchAccountError('incomplete'),
        );
      });
      view().change('discard', accept);
      view().change('save', accept, first);
      cleanup = true;
      await verifyRecording(['cleanup_pending'], () => {
        expect(() => view().change('save', accept, second)).toThrowError(
          new SearchAccountError('cleanup'),
        );
      });
    },
  );

  it('requires an explicit transport, including for an otherwise current profile', () => {
    const local = { ...profile, egress: undefined };
    expect(() => searchAccount(home, local).change('save', accept, first)).toThrow();
    expect(keys.size).toBe(0);
    view().change('save', accept, first);
    expect(keyedBinding(home, local)).toBeUndefined();
    searchAccount(home, local).change('remove', accept);
    expect(view().state).toBe('empty');
  });
  it('keeps keys out of settings and the journal and fences old selections on rotation', () => {
    expect(view()).toMatchObject({ state: 'empty', affected: 0 });
    view().change('save', accept, first);
    const old = key();
    const { project, version } = select('a');
    expect(selectedSearchCurrent(project, version, old, recipients)).toBe(true);
    vi.clearAllMocks();
    expect(view().affected).toBe(1);
    expect(key().current()).toBe(true);
    expect(profile.keychain).not.toHaveBeenCalled();
    expect(resolve(old.version)).toBe(first);
    view().change('save', accept, second);
    expect(old.current()).toBe(false);
    expect(() => resolve(old.version)).toThrow();
    expect(resolve(key().version)).toBe(second);
    expect(selectedSearchCurrent(project, version, key(), recipients)).toBe(false);
    expect(view().affected).toBe(0);
    // Inspect the whole isolated home while SQLite still holds any WAL/SHM
    // files, including any config and independent publication markers.
    const inspect = () =>
      withLocalMcpAuthority(home, false, () => {
        const files = readdirSync(home, { recursive: true, withFileTypes: true }).filter((entry) =>
          entry.isFile(),
        );
        expect(files.some((entry) => entry.name === 'mcp-authority.db')).toBe(true);
        expect(files.some((entry) => entry.parentPath.endsWith('mcp-attachment-anchors-v1'))).toBe(
          true,
        );
        for (const file of files) {
          const content = readFileSync(join(file.parentPath, file.name));
          for (const item of [first, second]) {
            expect(file.name.includes(item)).toBe(false);
            expect(content.includes(item)).toBe(false);
          }
        }
      });
    inspect();
    view().change('remove', accept);
    inspect();
    expect(keyedBinding(home, profile)).toBeUndefined();
    expect([...keys.values()]).toEqual(['withdrawn']);
  });
  it('rejects equal counts after the set of affected projects changes', () => {
    view().change('save', accept, first);
    const a = select('a');
    const previous = view();
    prepareSearchChoice(a.project, a.version, null).publish(accept);
    select('b');
    expect(view().affected).toBe(previous.affected);
    expect(() => previous.change('remove', accept)).toThrow();
    expect(() => previous.change('save', accept, second)).toThrow();
    expect(resolve(key().version)).toBe(first);
  });
  it.each(['finish', 'discard'] as const)(
    'can %s an interrupted replacement without losing the earlier choice',
    (action) => {
      view().change('save', accept, first);
      const earlier = key();
      incomplete = true;
      expect(() => view().change('save', accept, second)).toThrowError(
        new SearchAccountError('incomplete'),
      );
      expect(view().state).toBe('staged');
      expect(resolve(earlier.version)).toBe(first);
      incomplete = false;
      view().change(action, accept);
      expect(resolve(key().version)).toBe(action === 'finish' ? second : first);
      expect(earlier.current()).toBe(action === 'discard');
    },
  );
  it.each([false, true])(
    'keeps the previous key identifiable but blocks new tests and selections while staging (recovery %s)',
    async (recovery) => {
      const { readGuidedSetup } = await import('./guided-setup.js');
      view().change('save', accept, first);
      if (recovery) {
        replaceStore();
        view().change('save', accept, 'new-separate-account');
      }
      const { project } = select('one');
      const secondProject = { home, cwd: join(home, 'other') };
      mkdirSync(secondProject.cwd);
      const settings = (target: typeof project) =>
        readGuidedSetup(
          target,
          { assertAdmitting: accept },
          {
            profiles: { current: () => true, enabled: () => false, keyed: profile },
            tty: { isTTY: true },
            recipients: () => recipients,
            chat: () => ({ mode: 'auto', toolModel: true, inRegistry: true, autoAccepted: true }),
          },
        ).keyed;
      const prior = settings(secondProject);
      const use = prior?.actions.find((action) => action.id === 'use');
      const test = prior?.actions.find((action) => action.id === 'test');
      if (!use || !test) throw new Error('Expected setup choices.');
      incomplete = true;
      expect(() => view().change('save', accept, second)).toThrow();
      const signal = new AbortController().signal;
      for (const action of [test, use])
        await expect(Promise.resolve().then(() => action.run('home', signal))).rejects.toThrow();
      expect(profile.egress?.resolveHost).not.toHaveBeenCalled();
      expect(profile.egress?.openConnection).not.toHaveBeenCalled();
      for (const target of [project, secondProject]) {
        const ui = settings(target);
        expect(ui?.actions.map((a) => a.id)).toEqual(['finish', 'discard', 'remove']);
        expect(ui?.status).toContain('Previous key');
        if (recovery) expect(ui?.lines.join(' ')).toContain('from the original store');
        expect(ui?.lines.join(' ')).toContain('can still use credits');
      }
      expect(resolve(key().version)).toBe(recovery ? 'new-separate-account' : first);
    },
  );
  it('never activates a staged value that failed its custody check', () => {
    incomplete = true;
    expect(() => view().change('save', accept, first)).toThrowError(
      new SearchAccountError('incomplete'),
    );
    const item = [...keys.keys()].find((id) => id.startsWith('search:'));
    if (!item) throw new Error('Missing staged entry.');
    keys.set(item, (keys.get(item) ?? '').replace(first, second));
    incomplete = false;
    expect(() => view().change('finish', accept)).toThrowError(
      new SearchAccountError('incomplete'),
    );
    expect(keyedBinding(home, profile)).toBeUndefined();
    view().change('discard', accept);
    expect(keys.size).toBe(0);
  });
  it('uses the last journal record only for withdrawal after an interrupted marker publication', async () => {
    view().change('save', accept, first);
    select('a');
    const anchor = await import('../mcp/attachment-anchor.js');
    const publish = anchor.publishMcpAttachmentAnchor;
    const partial = vi
      .spyOn(anchor, 'publishMcpAttachmentAnchor')
      .mockImplementationOnce((...args) => {
        publish(...args);
        throw new Error('Interrupted before append');
      });
    try {
      expect(() => view().change('save', accept, second)).toThrow();
      expect(keyedBinding(home, profile)).toBeUndefined();
      expect(view()).toMatchObject({ state: 'repair', affected: 1, allowed: ['remove'] });
      view().change('remove', accept);
      expect(view().state).toBe('empty');
      expect([...keys.values()]).toEqual(['withdrawn']);
    } finally {
      partial.mockRestore();
    }
  });
  it('keeps a temporarily locked key distinct from a lost value', () => {
    view().change('save', accept, first);
    const earlier = key();
    locked = true;
    expect(() => resolve(earlier.version)).toThrowError(new SearchAccountError('locked'));
    locked = false;
    expect(resolve(earlier.version)).toBe(first);
    const value = [...keys.keys()].find((item) => item.startsWith('search:'));
    if (!value) throw new Error('no account');
    const saved = keys.get(value) ?? '';
    keys.set(value, saved.replace(first, second));
    expect(() => resolve(earlier.version)).toThrowError(new SearchAccountError('lost'));
    keys.set(value, saved);
    expect(earlier.current()).toBe(false);
    expect(view().state).toBe('lost');
    view().change('remove', accept);
    expect(view().state).toBe('empty');
  });
  it('explains how to finish cleanup without removing the new key', async () => {
    const { accountFailure } = await import('./keyed-setup.js');
    expect(accountFailure(new SearchAccountError('incomplete'), 'save')).not.toContain('discard');
    const error = new SearchAccountError('cleanup');
    for (const action of ['save', 'finish', 'cleanup'] as const) {
      expect(accountFailure(error, action)).toContain('Retry cleanup');
      expect(accountFailure(error, action)).not.toMatch(/remov/iu);
    }
    expect(accountFailure(error, 'remove')).toContain('Remove key');
    expect(accountFailure(error, 'discard')).toContain('Discard pending key');
  });
  it.each(['remove', 'save'] as const)('keeps cleanup recoverable after a failed %s', (action) => {
    view().change('save', accept, first);
    const earlier = key();
    cleanup = true;
    expect(() => view().change(action, accept, second)).toThrowError(
      new SearchAccountError('cleanup'),
    );
    expect(earlier.current()).toBe(false);
    cleanup = false;
    view().change(action === 'save' ? 'cleanup' : 'remove', accept);
    if (action === 'save') expect(resolve(key().version)).toBe(second);
    expect([...keys.values()].join('')).not.toContain(first);
  });
});
