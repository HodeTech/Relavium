import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createStartingModeRuntime } from '../chat/starting-mode.js';
import { loadChatConfig } from '../config/load.js';
import {
  ConfigRevisionChangedError,
  ConfigWriteRefusedError,
  prepareChatHttpDomains,
} from '../config/write.js';
import { createOperatorSettingsPort, type WebPermissionsPort } from './operator-settings-port.js';
import { currentStep } from './popup-reducer.js';
import type { SettingsSurface } from './settings-port.js';
import { ENTER, ESC, settingsRig } from './settings.test-support.js';

describe('Web access in /permissions', () => {
  let home: string;
  let cwd: string;
  let file: string;
  const original =
    '# keep until reviewed\n[preferences]\ndefault_mode="ask"\n[chat_http]\nallowed_domains=["old.example"]\n';
  beforeEach(() => {
    home = realpathSync.native(mkdtempSync(join(tmpdir(), 'web-access-')));
    cwd = join(home, 'work');
    mkdirSync(cwd);
    mkdirSync(join(home, '.relavium'), { mode: 0o700 });
    file = join(home, '.relavium', 'config.toml');
    writeFileSync(file, original, { mode: 0o600 });
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));
  const saved = () => readFileSync(file, 'utf8');
  const create = (configPath?: string) => {
    const runtime = createStartingModeRuntime(loadChatConfig({ cwd, home, configPath }), true);
    const http = runtime.forBuild(cwd).http;
    const operator = createOperatorSettingsPort(runtime, cwd, { configPath }, () => {});
    if (!operator.web) throw new Error('no Web permissions');
    return { operator, web: operator.web, http };
  };

  const open = async (
    surface: SettingsSurface = 'home',
    override?: Partial<WebPermissionsPort>,
  ) => {
    const { operator, web, http } = create();
    const rig = settingsRig();
    const frames: string[] = [];
    rig.host.subscribe(() => frames.push(JSON.stringify(rig.host.getSnapshot().frame)));
    const result = rig.open(
      {
        operator: { ...operator, web: { ...web, ...override } },
        permissions: {
          port: {
            surface: surface === 'home' ? 'project' : 'chat',
            load: () => ({ session: [] }),
            withdraw: () => {
              throw new Error('unexpected withdrawal');
            },
          },
        },
      },
      'permissions',
      surface,
    );
    expect(result.opened).toBe(true);
    const step = () => rig.host.getSnapshot().frame?.stepIndex;
    const content = () => {
      const frame = rig.host.getSnapshot().frame;
      return frame && currentStep(frame).state.content;
    };
    const key = (input: string, keyOptions: Parameters<typeof rig.press>[1] = {}) => {
      rig.settle();
      rig.press(input, keyOptions);
    };
    key('w');
    await vi.waitFor(() => expect(rig.rows().all).toContain('old.example in scope'));
    const enter = () => key('', ENTER);
    const save = () => key('y', { ctrl: true });
    const paste = (text: string) => {
      rig.settle();
      rig.host.paste(text);
    };
    return { ...rig, content, key, enter, save, paste, http, frames, step };
  };
  it.each(['home', 'home-chat', 'standalone-chat'] as const)(
    'extracts a host locally, reviews, saves and withdraws on %s',
    async (surface) => {
      const f = await open(surface);
      f.key('l');
      f.paste('https://Docs.Example.:8443/private-path?marker=hidden');
      expect(f.frames.join('')).not.toContain('private-path');
      f.enter();
      expect(f.step()).toBe(3);
      const shown = JSON.stringify(f.content());
      for (const value of [
        'docs.example',
        'all HTTPS ports',
        'Subdomains',
        'next launch',
        'comments',
      ])
        expect(shown).toContain(value);
      expect(shown).toContain('[chat_http]');
      expect(saved()).toBe(original);
      f.enter();
      expect(saved()).toBe(original);
      f.save();
      expect(f.step()).toBe(0);
      expect(saved()).toContain('docs.example');
      expect(saved()).toContain('default_mode');
      expect(saved()).not.toMatch(/private|8443|marker/);
      expect(f.rows().highlighted).toBe('docs.example');
      expect(f.rows().all).toContain('docs.example next launch');
      expect(f.http.domains()).toEqual(['old.example']);
      f.key('', { upArrow: true });
      f.key('d');
      f.enter();
      f.save();
      expect(saved()).not.toContain('old.example');
      expect(f.http.domains()).toEqual([]);
      f.key('a');
      f.paste('OLD.EXAMPLE');
      f.enter();
      f.enter();
      f.save();
      expect(f.rows().all).toContain('old.example next launch');
      expect(f.http.domains()).toEqual([]);
      f.key('', ESC);
      expect(f.host.getSnapshot().frame?.spec.id).toBe('permissions');
      expect(f.frames.join('')).not.toContain('private-path');
    },
  );
  it.each([
    ['a', '*.private.example'],
    ['a', 'private.example:443'],
    ['a', 'https://private.example'],
    ['l', 'https://private:pass@docs.example/'],
    ['l', 'http://private.example'],
    ['l', 'https://private.example/%xy'],
    ['l', 'https://private.example/\nnext'],
    ['l', 'https://private.example:0'],
  ])('rejects invalid %s input without disclosing it (%#)', async (key, value) => {
    const f = await open();
    f.key(key);
    f.paste(value);
    f.enter();
    expect(f.step()).toBe(key === 'a' ? 1 : 2);
    expect(f.frames.join('')).not.toContain('private');
    expect(saved()).toBe(original);
  });
  it('discards an invalidated draft and does not arm an unseen page or a repeated chord', async () => {
    const f = await open();
    f.key('a');
    f.paste('erase.example');
    f.paste('x'.repeat(4097));
    f.enter();
    expect(f.step()).toBe(1);
    f.paste('new.example');
    f.host.bindPageRows(() => 3);
    f.enter();
    f.enter();
    f.save();
    expect(saved()).toBe(original);
    expect(f.step()).toBe(3);
    f.host.bindPageRows(() => 25);
    f.enter();
    f.host.shown(f.host.getSnapshot());
    f.press('y', { ctrl: true });
    expect(saved()).toBe(original);
    f.key('', ESC);
    expect(saved()).toBe(original);
  });
  it('rechecks a competing edit and applies its removal without overwriting the file', async () => {
    const f = await open();
    f.key('a');
    f.paste('new.example');
    f.enter();
    f.enter();
    const other = original.replace('old.example', 'other.example');
    writeFileSync(file, other);
    f.save();
    expect(saved()).toBe(other);
    expect(f.rows().all).toContain('other.example next launch');
    expect(f.http.domains()).toEqual([]);
  });
  it('reads the entire multi-page review before showing an answer and preserves files on cancel', async () => {
    const f = await open();
    f.host.bindPageRows(() => 5);
    f.key('a');
    const label = 'a'.repeat(62);
    const name = [label, label, label, label].join('.');
    f.paste(name);
    f.enter();
    f.enter();
    expect(f.step()).toBe(3);
    const partial = f.host.getSnapshot().frame;
    expect(partial && currentStep(partial).state.chordArmed).not.toBe(true);
    for (let i = 0; i < 10; i++) f.key('', { pageDown: true });
    f.enter();
    const frame = f.host.getSnapshot().frame;
    expect(frame && currentStep(frame).state.chordArmed).toBe(true);
    f.key('n', { ctrl: true });
    expect(f.step()).toBe(0);
    expect(saved()).toBe(original);
  });
  it('targets only the chosen global file and keeps a successful removal sticky across restoration', async () => {
    const selected = join(home, 'selected.toml');
    writeFileSync(selected, original, { mode: 0o600 });
    const { web, http } = create(selected);
    await web.ready();
    const edit = web.prepare('remove', ['old.example']);
    expect(edit.rewrite).toBe(true);
    expect(edit.publish()).toBe('confirmed');
    expect(saved()).toBe(original);
    expect(readFileSync(selected, 'utf8')).not.toContain('old.example');
    writeFileSync(selected, original);
    expect(http.domains()).toEqual([]);
    expect(web.refresh()).toEqual({ saved: ['old.example'], effective: [] });
    expect(create(selected).http.domains()).toEqual(['old.example']);
  });
  it('keeps a sync warning distinct from a confirmed save', async () => {
    const publish = vi.fn(() => 'unconfirmed' as const);
    const f = await open('home', { prepare: () => ({ rewrite: true, publish }) });
    f.key('d');
    f.enter();
    f.save();
    expect(publish).toHaveBeenCalledOnce();
    expect(JSON.stringify(f.host.getSnapshot().notice)).toContain('sync unconfirmed');
  });
  it('refuses an intentional config link and preserves its referent', () => {
    const selected = join(home, 'operator-link.toml');
    symlinkSync(file, selected);
    const f = create(selected);
    expect(f.web.refresh().effective).toEqual(['old.example']);
    expect(() => f.web.prepare('remove', ['old.example'])).toThrow(ConfigWriteRefusedError);
    expect(realpathSync(selected)).toBe(file);
    expect(saved()).toBe(original);
  });
  it('binds a batch to one current review, including a concurrent refresh', async () => {
    const { web } = create();
    await web.ready();
    const hosts = ['a.example', 'b.example'];
    const prepared = web.prepare('add', hosts);
    hosts.push('late.example');
    web.refresh();
    expect(() => prepared.publish()).toThrow(ConfigRevisionChangedError);
    expect(saved()).toBe(original);
    const next = web.prepare('add', hosts);
    hosts.push('later.example');
    expect(next.publish()).toBe('confirmed');
    expect(web.refresh().saved).toEqual(['old.example', 'a.example', 'b.example', 'late.example']);
    expect(() => web.prepare('remove', ['a.example', 'other.example'])).toThrow(
      ConfigRevisionChangedError,
    );
    expect(() => web.prepare('add', ['A.example.'])).toThrow('Already allowed');
    expect(() => prepareChatHttpDomains('add', ['a.example', 'A.Example.'], { cwd, home })).toThrow(
      'distinct',
    );
    expect(web.refresh().saved).toContain('a.example');
  });
});
