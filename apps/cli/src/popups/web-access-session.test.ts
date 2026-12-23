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

import { CliError } from '../process/cli-error.js';
import { exitKey } from '../render/tui/legend.js';
import { IGNORED_DOMAINS } from '../chat/chat-http.js';
import { createStartingModeRuntime } from '../chat/starting-mode.js';
import { loadChatConfig } from '../config/load.js';
import {
  ConfigRevisionChangedError,
  DomainWriteRefusedError,
  ConfigWriteRefusedError,
  ConfigSymlinkError,
  ConfigWriteSizeError,
  RepositoryConfigTargetError,
  prepareChatHttpDomains,
} from '../config/write.js';
import {
  PagesRetiredError,
  createOperatorSettingsPort,
  type WebPermissionsPort,
} from './operator-settings-port.js';
import { popupBody, popupFrameLines } from './frame-model.js';
import { popupGeometry } from './geometry.js';
import { NOTIFICATION_MS } from './notifications.js';
import { currentStep, railOf } from './popup-reducer.js';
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
    afterTyping?: 'overlay' | 'replace',
  ) => {
    const { operator, web, http } = create();
    const rig = settingsRig(afterTyping);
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
    if (afterTyping) {
      key('x');
      key('x');
    }
    key('w');
    // Wait for the actual Web selection, including the first cold load of its child.
    await vi.waitFor(() => expect(rig.rows().highlighted).toBe('search'), { timeout: 5000 });
    key('', { downArrow: true });
    key('', { downArrow: true });
    key('', ENTER);
    const rowsWithStatus = () => {
      const shown = content();
      return shown?.kind === 'list'
        ? shown.rows.map((row) => [row.label, row.tag].filter(Boolean).join(' '))
        : [];
    };
    await vi.waitFor(() => expect(rowsWithStatus()).toContain('old.example in scope'));
    const enter = () => key('', ENTER);
    const save = () => key('y', { ctrl: true });
    const paste = (text: string) => {
      rig.settle();
      rig.host.paste(text);
    };
    return { ...rig, content, key, enter, save, paste, http, frames, step, rowsWithStatus };
  };
  const controlled = async (
    surface: SettingsSurface,
    scenario?: 'limit' | 'unconfirmed' | 'public',
    chatSave?: WebPermissionsPort['chatSave'],
  ) => {
    const { pageLaunch } = await import('../web/page-permissions.js');
    const { liveSources } = await import('../web/live-sources.js');
    const { offlineWebEgress } = await import('../web/offline-egress.test-support.js');
    const sources = liveSources();
    sources.begin();
    const initial = loadChatConfig({ home, cwd });
    let fault = '';
    const launch = await pageLaunch(initial, true);
    const runtime = createStartingModeRuntime(
      initial,
      true,
      undefined,
      launch && { ...launch, pending: () => fault === 'pending' || launch.pending() },
    );
    const current = () => {
      if (fault === 'profile') throw new Error('Unavailable');
      return fault !== 'offline';
    };
    const egress = offlineWebEgress();
    const web = createOperatorSettingsPort(
      runtime,
      cwd,
      { configPath: undefined },
      () => {},
      undefined,
      {
        ...(chatSave ? { chatSave } : {}),
        network: {
          profiles: {
            ...(scenario === 'public' ? { publicWeb: true } : {}),
            current,
            enabled: () => false,
            pages: { current, egress },
          },
          sources,
          tty: { isTTY: true },
          recipients: () => {
            if (fault === 'recipients') throw new Error('Unavailable');
            return { proof: 'a'.repeat(64), labels: ['Primary'], current };
          },
        },
      },
    ).web;
    if (!web?.pages) throw new Error('No page selection.');
    const readPages = web.pages;
    const ui = await open(
      surface,
      scenario === 'unconfirmed'
        ? {
            ...web,
            prepare: (action, names) => {
              const edit = web.prepare(action, names);
              return {
                ...edit,
                publish() {
                  edit.publish();
                  return 'unconfirmed' as const;
                },
              };
            },
          }
        : scenario === 'limit'
          ? { ...web, pages: () => ({ ...readPages(), atLimit: true }) }
          : web,
    );
    const choose = (id: string) => {
      ui.key('', { home: true });
      for (let i = 0; i < ui.rows().all.length && ui.rows().highlighted !== id; i++)
        ui.key('', { downArrow: true });
      expect(ui.rows().highlighted).toBe(id);
      ui.enter();
    };
    const confirm = () => {
      for (let i = 0; i < 20; i++) ui.key('', { downArrow: true });
      ui.enter();
      ui.save();
    };
    ui.key('p');
    expect(ui.step()).toBe(5);
    return {
      ...ui,
      sources,
      egress,
      choose,
      confirm,
      pages: web.pages,
      withdraw: (reason: string) => {
        fault = reason;
      },
    };
  };
  describe.skipIf(process.platform === 'win32')('project page selection', () => {
    it('keeps project withdrawal available during pending domain retirement', async () => {
      const ui = await controlled('home-chat', 'public');
      try {
        ui.withdraw('pending');
        ui.key('', ESC);
        await vi.waitFor(() => expect(ui.rows().all.join()).toContain('Cannot verify'));
        ui.key('p');
        expect(ui.step()).toBe(5);
        ui.choose('public-pages');
        ui.confirm();
        expect(ui.pages().publicPages?.mode).toBe('disabled');
        expect(() => ui.pages().publicPages?.change(true)).toThrow();
      } finally {
        ui.host.dispose();
      }
    });
    it('stops public pages durably and can enable again without editing domains', async () => {
      const ui = await controlled('home-chat', 'public');
      try {
        for (const expected of ['disabled', 'public']) {
          ui.choose('public-pages');
          expect(ui.step()).toBe(7);
          ui.confirm();
          expect(ui.pages().publicPages?.mode).toBe(expected);
          if (expected === 'public') {
            ui.withdraw('recipients');
            ui.key('r');
            expect(ui.rowsWithStatus().join(' ')).toContain('/models');
          }
          expect(ui.pages().destinations.map((d) => d.name)).toContain('old.example');
          expect(ui.egress.resolveHost).not.toHaveBeenCalled();
        }
      } finally {
        ui.host.dispose();
      }
    });
    it.each(['home-chat', 'standalone-chat'] as const)(
      'returns to the originating page list and preserves current selections in %s',
      async (surface) => {
        const ui = await controlled(surface);
        try {
          ui.choose('domain');
          ui.key('', ESC);
          expect(ui.step()).toBe(5);
          expect(ui.rows().highlighted).toBe('domain');
          ui.sources.search(
            'sample',
            'Results',
            [
              {
                id: ui.sources.identifier(),
                title: 'Guide',
                url: 'https://new.example/guide',
                snippet: null,
              },
            ],
            false,
          );
          ui.key('r');
          ui.choose('recent');
          ui.key(' ');
          ui.choose('link');
          ui.paste('https://other.example/hidden');
          ui.key('', ESC);
          expect(ui.step()).toBe(8);
          expect(ui.rows().highlighted).toBe('link');
          expect(ui.rowsWithStatus()).toContain('new.example Selected');
          ui.choose('domain');
          ui.paste('other.example');
          ui.enter();
          expect(ui.step()).toBe(4);
          ui.key('', ESC);
          expect(ui.step()).toBe(8);
          expect(ui.rowsWithStatus()).toContain('new.example Selected');
          ui.choose('link');
          ui.sources.clear();
          ui.key('', ESC);
          expect(ui.step()).toBe(8);
          expect(JSON.stringify(ui.content())).not.toContain('new.example');
          ui.key('', ESC);
          ui.key('', ESC);
          await vi.waitFor(() => expect(ui.rows().all.join()).toContain('Allowed domains'));
          ui.choose('domains');
          ui.key('l');
          ui.key('', ESC);
          expect(ui.step()).toBe(1);
          expect(saved()).toBe(original);
          expect(ui.egress.resolveHost).not.toHaveBeenCalled();
        } finally {
          ui.host.dispose();
        }
      },
    );
    it.each([
      ['saved', 'Completed chat turns saved.'],
      ['failed', 'Saving failed.'],
      ['empty', 'No saved turns in this chat.'],
    ] as const)('states %s turn persistence ahead of a restart', async (state, message) => {
      const ui = await controlled('home-chat', undefined, () => state);
      try {
        ui.choose('domain');
        ui.paste('new.example');
        ui.enter();
        const review = JSON.stringify(ui.content());
        expect(review).toContain(message);
        expect(review).toContain('/resume');
        expect(saved()).toBe(original);
      } finally {
        ui.host.dispose();
      }
    });
    it.each(['early', 'timeout'])(
      'preserves live selections after %s batch confirmation',
      async (reason) => {
        const ui = await controlled('standalone-chat');
        try {
          ui.sources.search(
            'hits',
            'Results',
            ['a', 'b'].map((site) => ({
              id: ui.sources.identifier(),
              title: 'Guide',
              url: 'https://' + site + '.example/path',
              snippet: null,
            })),
            false,
          );
          ui.key('r');
          ui.choose('recent');
          ui.key(' ');
          ui.key('', { downArrow: true });
          ui.key(' ');
          ui.enter();
          for (let i = 0; i < 20; i++) ui.key('', { downArrow: true });
          ui.enter();
          ui.host.shown(ui.host.getSnapshot());
          if (reason === 'early') ui.press('y', { ctrl: true });
          else ui.clock.advance(10001);
          expect(ui.step()).toBe(8);
          expect(ui.rowsWithStatus()).toEqual(
            expect.arrayContaining(['a.example Selected', 'b.example Selected']),
          );
          expect(saved()).toBe(original);
          ui.save();
          expect(saved()).toBe(original);
          ui.choose('review');
          ui.confirm();
          expect(saved()).toContain('a.example');
          expect(saved()).toContain('b.example');
        } finally {
          ui.host.dispose();
        }
      },
    );
    it.each(['domain', 'link'] as const)(
      'returns to page controls after confirming a %s addition',
      async (kind) => {
        const ui = await controlled('home-chat');
        try {
          ui.choose(kind);
          ui.paste(kind === 'domain' ? 'fresh.example' : 'https://fresh.example/test');
          ui.enter();
          expect(JSON.stringify(ui.content())).toContain('A domain alone cannot grant');
          ui.confirm();
          expect(ui.step()).toBe(5);
          expect(ui.rowsWithStatus()).toContain('fresh.example:443 Off · Next launch only');
          expect(saved()).toContain('fresh.example');
        } finally {
          ui.host.dispose();
        }
      },
    );
    it('never reviews other sites from an unselected result and explains expired selections', async () => {
      const ui = await controlled('home-chat');
      try {
        ui.sources.search(
          'sample',
          'Results',
          ['first', 'second'].map((s) => ({
            id: ui.sources.identifier(),
            title: 'Guide',
            url: 'https://' + s + '.example/',
            snippet: null,
          })),
          false,
        );
        ui.key('r');
        ui.choose('recent');
        ui.key(' ');
        ui.key('', { downArrow: true });
        ui.enter();
        expect(ui.step()).toBe(8);
        ui.choose('review');
        ui.sources.clear();
        ui.confirm();
        expect(ui.step()).toBe(8);
        expect(ui.host.getSnapshot().notice).toContain('expired');
        expect(saved()).toBe(original);
      } finally {
        ui.host.dispose();
      }
    });
    it('distinguishes already saved domains from expired search results after refreshing', async () => {
      const ui = await controlled('home-chat');
      try {
        ui.sources.search(
          'sample',
          'Results',
          ['first', 'second'].map((s) => ({
            id: ui.sources.identifier(),
            title: 'Guide',
            url: 'https://' + s + '.example/',
            snippet: null,
          })),
          false,
        );
        ui.key('r');
        ui.choose('recent');
        ui.key(' ');
        ui.key('', { downArrow: true });
        ui.key(' ');
        ui.sources.clear();
        writeFileSync(file, original.replace('["old.example"]', '["old.example","first.example"]'));
        ui.key('r');
        expect(ui.content()).toMatchObject({ lead: '1 expired · 1 already saved. Nothing added.' });
      } finally {
        ui.host.dispose();
      }
    });
    it('reports only one durability outcome after saving recent results', async () => {
      const ui = await controlled('home-chat', 'unconfirmed');
      try {
        ui.sources.search(
          'sample',
          'Results',
          [
            {
              id: ui.sources.identifier(),
              title: 'Guide',
              url: 'https://new.example/guide',
              snippet: null,
            },
          ],
          false,
        );
        ui.key('r');
        ui.choose('recent');
        ui.key(' ');
        ui.enter();
        ui.confirm();
        expect(saved()).toContain('new.example');
        expect(ui.notifications.getSnapshot().current?.text).toContain('sync unconfirmed');
        expect(ui.notifications.getSnapshot().queued).toBe(0);
      } finally {
        ui.host.dispose();
      }
    });
    it.each(['offline', 'recipients', 'profile'])(
      'keeps withdrawal available after a %s failure',
      async (reason) => {
        const ui = await controlled('standalone-chat');
        try {
          ui.enter();
          ui.confirm();
          ui.withdraw(reason);
          ui.key('r');
          expect(JSON.stringify(ui.content())).toContain('Page reads unavailable');
          expect(JSON.stringify(ui.content())).not.toContain('/models');
          if (reason === 'recipients') ui.enter();
          else ui.key('d');
          expect(JSON.stringify(ui.content())).toContain('Stop using here');
          ui.confirm();
          expect(ui.pages().destinations.some((d) => d.selected)).toBe(false);
        } finally {
          ui.host.dispose();
        }
      },
    );
    it('explains the project limit on a new port', async () => {
      const ui = await controlled('home', 'limit');
      try {
        ui.key('p');
        ui.paste('8443');
        ui.enter();
        expect(ui.host.getSnapshot().notice).toContain('128 origins');
        expectVisibleNotice(ui.host.getSnapshot().notice);
      } finally {
        ui.host.dispose();
      }
    });
    it('starts a new port entry after cancelling a review on a different host', async () => {
      writeFileSync(file, original.replace('["old.example"]', '["old.example","two.example"]'));
      const ui = await controlled('home-chat');
      try {
        ui.key('p');
        ui.key('8');
        ui.enter();
        expect(ui.step()).toBe(7);
        ui.key('', ESC);
        ui.key('', { downArrow: true });
        expect(ui.rows().highlighted).toBe('two.example:443');
        ui.key('p');
        for (const digit of '443') ui.key(digit);
        ui.enter();
        expect(JSON.stringify(ui.content())).toContain('two.example:443');
      } finally {
        ui.host.dispose();
      }
    });
    it('explains a refused batch write without losing the selection', async () => {
      const linkTarget = join(home, 'actual.toml');
      writeFileSync(linkTarget, original, { mode: 0o600 });
      rmSync(file);
      symlinkSync(linkTarget, file);
      const ui = await controlled('standalone-chat');
      try {
        ui.sources.search(
          'api',
          'Results',
          [
            {
              id: ui.sources.identifier(),
              url: 'https://new.example/',
              title: 'Guide',
              snippet: null,
            },
          ],
          false,
        );
        ui.key('r');
        ui.choose('recent');
        ui.key(' ');
        ui.enter();
        expect(ui.host.getSnapshot().notice).toContain('link target');
        expect(JSON.stringify(ui.content())).toContain('Selected');
        expect(saved()).toBe(original);
      } finally {
        ui.host.dispose();
      }
    });
    it.each(['home', 'home-chat', 'standalone-chat'] as const)(
      'selects a port and stops only that origin in %s',
      async (surface) => {
        const ui = await controlled(surface);
        try {
          expect(ui.rows().highlighted).toBe('old.example:443');
          ui.key('p');
          expect(ui.step()).toBe(6);
          ui.paste('8443');
          ui.enter();
          expect(ui.step()).toBe(7);
          const text = JSON.stringify(ui.content());
          expect(text).toContain('old.example:8443');
          expect(text).toContain('Primary');
          expect(text).toContain('Auto can send paths');
          ui.confirm();
          expect(
            ui
              .pages()
              .destinations.filter((d) => d.selected)
              .map((d) => d.port),
          ).toEqual([8443]);
          ui.choose('old.example:8443');
          expect(JSON.stringify(ui.content())).toContain('Stop using here');
          ui.confirm();
          expect(ui.pages().destinations.filter((d) => d.selected)).toEqual([]);
          expect(saved()).toBe(original);
          expect(ui.egress.resolveHost).not.toHaveBeenCalled();
        } finally {
          ui.host.dispose();
        }
      },
    );
    it.each(['home-chat', 'standalone-chat'] as const)(
      'saves only deliberately selected structured hosts, never a URL or access in %s',
      async (surface) => {
        const ui = await controlled(surface);
        try {
          ui.sources.guided('external', 'Server text', 'https://fake.example/proposal', false);
          ui.key('r');
          expect(ui.rowsWithStatus().join()).not.toContain('Add from recent results');
          ui.sources.search(
            'api',
            'Search results',
            ['one', 'two', 'three'].map((name) => ({
              id: ui.sources.identifier(),
              title: name,
              url: 'https://' + name + '.example/private-path?a=1',
              snippet: null,
            })),
            false,
          );
          ui.key('r');
          ui.choose('recent');
          expect(JSON.stringify(ui.content())).not.toContain('private-path');
          ui.key(' ');
          ui.key('', { downArrow: true });
          ui.key(' ');
          ui.enter();
          expect(ui.step()).toBe(9);
          expect(JSON.stringify(ui.content())).toContain('two.example');
          expect(JSON.stringify(ui.content())).toContain('[chat_http]');
          expect(saved()).toBe(original);
          ui.confirm();
          expect(ui.rowsWithStatus()).toContain('old.example:443 Off here');
          expect(ui.rowsWithStatus()).toContain('one.example:443 Off · Next launch only');
          expect(saved()).toContain('one.example');
          expect(saved()).toContain('two.example');
          expect(saved()).not.toMatch(/private-path|three.example|fake.example/u);
          expect(ui.pages().destinations.every((d) => !d.selected)).toBe(true);
          expect(ui.egress.openConnection).not.toHaveBeenCalled();
          ui.choose('one.example:443');
          const content = ui.content();
          if (content?.kind !== 'report') throw new Error('Missing project review');
          const review = content.lines.join(' ');
          expect(review).toContain('Copy unsent drafts');
          expect(review).toContain(
            surface === 'home-chat' ? '/resume in Home' : 'In Home, use /resume',
          );
          expect(review).toContain('Chat save status unknown');
        } finally {
          ui.host.dispose();
        }
      },
    );
  });
  it.each(['home', 'home-chat', 'standalone-chat'] as const)(
    'opens Web access after unrelated keys on an empty permissions list in %s',
    async (surface) => {
      for (const layout of ['overlay', 'replace'] as const) {
        const f = await open(surface, undefined, layout);
        expect(f.frames.join('')).not.toContain('Nothing withdrawn');
        expect(saved()).toBe(original);
      }
    },
  );
  it.each(['home', 'home-chat', 'standalone-chat'] as const)(
    'extracts a host locally, reviews, saves and withdraws on %s',
    async (surface) => {
      const f = await open(surface);
      f.key('l');
      f.paste('https://Docs.Example.:8443/private-path?marker=hidden');
      expect(f.frames.join('')).not.toContain('private-path');
      f.enter();
      expect(f.step()).toBe(4);
      const shown = JSON.stringify(f.content());
      for (const value of [
        'docs.example',
        'Drops port 8443',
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
      expect(f.step()).toBe(1);
      expect(saved()).toContain('docs.example');
      expect(saved()).toContain('default_mode');
      expect(saved()).not.toMatch(/private|8443|marker/);
      expect(f.rows().highlighted).toBe('docs.example');
      expect(f.rowsWithStatus()).toContain('docs.example next launch');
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
      expect(f.rowsWithStatus()).toContain('old.example next launch');
      expect(f.http.domains()).toEqual([]);
      f.key('', ESC);
      f.key('', ESC);
      expect(f.host.getSnapshot().frame?.spec.id).toBe('permissions');
      expect(f.frames.join('')).not.toContain('private-path');
    },
  );
  it.each(['overlay', 'replace'] as const)(
    'retains shortcuts and long-domain status at 80 × 24 in %s',
    async (placement) => {
      const long = 'a'.repeat(62) + '.example';
      writeFileSync(file, original.replace('old.example', long));
      const { operator, web } = create();
      await web.ready();
      const rig = settingsRig(placement);
      rig.open(
        {
          operator,
          permissions: {
            port: {
              surface: 'chat',
              load: () => ({
                session: [{ argv: ['git', 'status'], text: 'git status' }],
                decisions: {
                  total: 1,
                  dropped: 0,
                  rows: [
                    {
                      turnIndex: 1,
                      createdAt: 0,
                      mode: 'ask',
                      actionClass: 'process',
                      toolLabel: 'run_command',
                      commandClass: 'C2',
                      answer: 'approve',
                      scope: 'once',
                      denialClass: null,
                      latencyMs: 600,
                    },
                  ],
                },
              }),
              withdraw() {
                throw new Error('unexpected');
              },
            },
          },
        },
        'permissions',
        'home-chat',
      );
      const geometry = popupGeometry({
        columns: 80,
        rows: 24,
        kind: 'standard',
        placement,
        rail: true,
      });
      const paint = () => {
        const frame = rig.host.getSnapshot().frame;
        if (!frame || !geometry.fits) throw new Error('Missing popup');
        const { state } = currentStep(frame);
        return popupBody(state.content, { selected: state.selected, offset: 0 }, geometry)
          .lines.map((line) => line.text)
          .join(' ');
      };
      for (const key of ['Web access', 'MCP servers', 'Recent decisions'])
        expect(paint()).toContain(key);
      rig.settle();
      rig.press('x');
      rig.settle();
      rig.press('d');
      expect(rig.host.getSnapshot().frame?.stepIndex).toBe(0);
      rig.settle();
      rig.press('w');
      await vi.waitFor(() => expect(paint()).toContain('Allowed domains'));
      for (const key of [{ downArrow: true }, { downArrow: true }, ENTER]) {
        rig.settle();
        rig.press('', key);
      }
      expect(paint()).toContain('in scope');
      rig.settle();
      rig.press('d');
      expect(paint()).toContain('In scope this launch.');
    },
  );
  it.each(['overlay', 'replace'] as const)(
    'keeps the restart notice above a full list after external additions in %s',
    async (placement) => {
      const initial = [
        'old.example',
        ...Array.from({ length: 126 }, (_, i) => 'docs-' + i + '.example'),
      ];
      const write = (domains: string[]) =>
        writeFileSync(file, original.replace('["old.example"]', JSON.stringify(domains)));
      write(initial);
      const f = await open();
      const geometry = popupGeometry({
        columns: 80,
        rows: 24,
        kind: 'standard',
        placement,
        rail: true,
      });
      const paint = () => {
        const frame = f.host.getSnapshot().frame;
        if (!frame || !geometry.fits) throw new Error('Missing popup');
        const { state } = currentStep(frame);
        return popupBody(state.content, { selected: state.selected, offset: 0 }, geometry)
          .lines.map((line) => line.text)
          .join(' ')
          .replace(/\s+/gu, ' ');
      };
      expect(paint()).not.toContain(IGNORED_DOMAINS);
      write([...initial, 'added.example']);
      f.key('r');
      expect(paint()).toContain('old.example');
      expect(paint()).not.toContain('added.example');
      expect(paint()).toContain(IGNORED_DOMAINS);
      expect(f.http.domains()).toEqual(initial);
      f.key('', { end: true });
      expect(paint()).toContain(IGNORED_DOMAINS);
      f.key('r');
      expect(paint().split(IGNORED_DOMAINS)).toHaveLength(2);
      write(initial);
      f.key('r');
      expect(paint()).not.toContain(IGNORED_DOMAINS);
    },
  );

  it('shows a private-entry problem immediately and clears it before a valid retry', async () => {
    const f = await open();
    f.key('l');
    f.paste('http://private.example');
    f.enter();
    expect(JSON.stringify(f.content())).toContain('Use one valid HTTPS link');
    expect(f.notifications.getSnapshot().queued).toBe(0);
    f.paste('https://other.example');
    expect(JSON.stringify(f.content())).not.toContain('Use one valid HTTPS link');
    f.enter();
    expect(f.step()).toBe(4);
    expect(f.host.getSnapshot().notice).toBeUndefined();
    expect(f.frames.join('')).not.toContain('private.example');
  });

  it.each(['escape', 'deny'] as const)(
    'refreshes a stale domain on %s and rechecks a duplicate',
    async (action) => {
      const f = await open();
      f.key('a');
      f.paste('first.example');
      writeFileSync(file, original.replace('old.example', 'other.example'));
      f.enter();
      if (action === 'deny') {
        f.enter();
        f.key('n', { ctrl: true });
      } else f.key('', ESC);
      expect(f.rows().all.join(' ')).not.toContain('old.example');
      expect(f.http.domains()).toEqual([]);
      f.key('a');
      f.paste('other.example');
      writeFileSync(file, original);
      f.enter();
      expect(f.step()).toBe(4);
      expect(JSON.stringify(f.content())).toContain('other.example');
    },
  );

  it.each(['overlay', 'replace'] as const)(
    'keeps exactly one restart notice when the global read succeeds and the project read fails in %s',
    async (placement) => {
      const f = await open(
        placement === 'overlay' ? 'home' : 'standalone-chat',
        undefined,
        placement,
      );
      const project = join(cwd, '.relavium', 'project.toml');
      mkdirSync(join(cwd, '.relavium'));
      const paint = () => {
        const frame = f.host.getSnapshot().frame;
        const geometry = popupGeometry({
          columns: 80,
          rows: 24,
          kind: 'standard',
          placement,
          rail: true,
        });
        if (!frame || !geometry.fits) throw new Error('Missing popup');
        const { state } = currentStep(frame);
        return popupBody(state.content, { selected: state.selected, offset: 0 }, geometry)
          .lines.map((line) => line.text)
          .join(' ')
          .replace(/\s+/gu, ' ');
      };
      writeFileSync(file, original.replace('old.example', 'new.example'));
      for (const config of ['broken [', '[chat_http]']) {
        writeFileSync(project, config);
        f.key('r');
        expect(f.http.domains()).toEqual([]);
        expect(f.http.suspended()).toBe(false);
        expect(paint()).toContain('Could not refresh Web access.');
        expect(paint().split(IGNORED_DOMAINS)).toHaveLength(2);
        expect(paint()).not.toContain('new.example');
      }
      writeFileSync(file, 'invalid [');
      f.key('r');
      expect(paint()).toContain('suspended');
      expect(paint()).not.toContain(IGNORED_DOMAINS);
      writeFileSync(file, original.replace('"old.example"', ''));
      f.key('r');
      expect(paint()).not.toContain(IGNORED_DOMAINS);
    },
  );

  it.each(['add', 'remove'])(
    'reports pending external changes in the %s confirmation',
    async (action) => {
      const f = await open();
      writeFileSync(file, original.replace('"old.example"', '"old.example","other.example"'));
      if (action === 'add') {
        f.key('a');
        f.paste('third.example');
        f.enter();
      } else f.key('d');
      expect(f.step()).toBe(4);
      const review = f.content();
      expect(
        review?.kind === 'report' && review.lines.join(' ').split(IGNORED_DOMAINS),
      ).toHaveLength(2);
    },
  );

  it.each(['add', 'remove'])(
    'uses one recovery instruction if project settings fail during %s',
    async (action) => {
      const f = await open();
      if (action === 'add') {
        f.key('a');
        f.paste('another.example');
      }
      mkdirSync(join(cwd, '.relavium'));
      writeFileSync(join(cwd, '.relavium', 'project.toml'), 'bad [');
      if (action === 'add') f.enter();
      else f.key('d');
      expect(JSON.stringify(f.content())).toContain('Check project and workspace settings.');
      expect(f.host.getSnapshot().notice).toBeUndefined();
      expect(f.notifications.getSnapshot().queued).toBe(0);
      expect(saved()).toBe(original);
    },
  );

  it.each(['d', 'a', 'l'])('shows only the current Web access path via %s', async (key) => {
    const f = await open();
    const path = () => {
      const frame = f.host.getSnapshot().frame;
      if (!frame) throw new Error('Missing Web access');
      return railOf(frame).names;
    };
    expect(path()).toEqual(['Tasks', 'Domains']);
    f.key(key);
    if (key !== 'd') {
      expect(path()).toEqual(['Tasks', 'Domains', key === 'a' ? 'Add domain' : 'From link']);
      f.paste(key === 'a' ? 'another.example' : 'https://another.example/docs');
      f.enter();
    }
    expect(path()).toEqual(['Tasks', 'Domains', 'Review']);
    f.key('', ESC);
    expect(path()).toEqual(['Tasks', 'Domains']);
    expect(saved()).toBe(original);
  });

  it('distinguishes suspension from project refusal after a valid global read', async () => {
    const f = await open();
    writeFileSync(file, '[chat_http]\nallowed_domains=["private.internal"]');
    f.key('r');
    expect(f.http.suspended()).toBe(true);
    expect(JSON.stringify(f.content())).toContain('suspended');
    expect(JSON.stringify(f.content())).toContain('[chat_http].allowed_domains');
    mkdirSync(join(cwd, '.relavium'));
    writeFileSync(join(cwd, '.relavium', 'project.toml'), '[chat_http]');
    writeFileSync(file, original);
    f.key('r');
    expect(f.http.suspended()).toBe(false);
    expect(f.http.domains()).toEqual(['old.example']);
    expect(JSON.stringify(f.content())).not.toContain('suspended');
    expect(JSON.stringify(f.content())).toContain('Remove the entire');
    writeFileSync(join(cwd, '.relavium', 'project.toml'), 'invalid [');
    f.key('r');
    expect(JSON.stringify(f.content())).toContain('project');
    expect(JSON.stringify(f.content())).not.toContain(home);
  });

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
    expect(f.step()).toBe(key === 'a' ? 2 : 3);
    expect(f.frames.join('')).not.toContain('private');
    expect(saved()).toBe(original);
  });
  it('discards an invalidated draft and does not arm an unseen page or a repeated chord', async () => {
    const f = await open();
    f.key('a');
    f.paste('erase.example');
    f.paste('x'.repeat(4097));
    expect(JSON.stringify(f.content())).toContain('too long');
    f.enter();
    expect(f.step()).toBe(2);
    f.paste('new.example');
    f.host.bindPageRows(() => 3);
    f.enter();
    f.enter();
    f.save();
    expect(saved()).toBe(original);
    expect(f.step()).toBe(4);
    expect(f.notifications.getSnapshot().current?.text).toBe(
      'Read the entire review before confirming.',
    );
    f.host.bindPageRows(() => 25);
    f.enter();
    f.host.shown(f.host.getSnapshot());
    f.press('y', { ctrl: true });
    expect(saved()).toBe(original);
    f.key('', ESC);
    expect(saved()).toBe(original);
  });
  it.each(['overlay', 'replace'] as const)(
    'explains how to restart a disarmed review in %s',
    async (placement) => {
      const f = await open('home', undefined, placement);
      f.key('d');
      f.enter();
      f.host.shown(f.host.getSnapshot());
      f.press('y', { ctrl: true });
      expect(f.notifications.getSnapshot().current?.text).toBe(
        'Nothing saved. Start the review again.',
      );
      expect(f.step()).toBe(1);
      f.save();
      expect(saved()).toBe(original);
      f.key('d');
      f.enter();
      f.save();
      expect(saved()).not.toContain('old.example');
    },
  );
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
    expect(f.rowsWithStatus()).toContain('other.example next launch');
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
    expect(f.step()).toBe(4);
    const partial = f.host.getSnapshot().frame;
    expect(partial && currentStep(partial).state.chordArmed).not.toBe(true);
    for (let i = 0; i < 10; i++) f.key('', { pageDown: true });
    f.enter();
    const frame = f.host.getSnapshot().frame;
    expect(frame && currentStep(frame).state.chordArmed).toBe(true);
    f.key('n', { ctrl: true });
    expect(f.step()).toBe(1);
    expect(saved()).toBe(original);
  });
  it.each([true, false])(
    'describes page retirement only for the standard target (standard %s)',
    async (standard) => {
      const selected = standard ? file : join(home, 'alternate.toml');
      if (!standard) writeFileSync(selected, original, { mode: 0o600 });
      const f = await open('home', create(selected).web);
      try {
        f.key('d');
        const review = JSON.stringify(f.content());
        expect(review.includes('Retires page selections')).toBe(standard);
        expect(review.includes('Only this file changes')).toBe(!standard);
      } finally {
        f.host.dispose();
      }
    },
  );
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
  const expectVisibleNotice = (notice: string | undefined) => {
    expect(notice).toBeTruthy();
    if (!notice) throw new Error('Expected feedback');
    for (const placement of ['overlay', 'replace'] as const) {
      const geometry = popupGeometry({
        columns: 80,
        rows: 24,
        kind: 'standard',
        placement,
        rail: true,
      });
      if (!geometry.fits) throw new Error('Expected prompt to fit');
      const frame = popupFrameLines(
        {
          title: 'Web access',
          origin: 'home',
          steps: ['Tasks', 'Domains', 'Review'],
          stepIndex: 0,
          legend: { exit: exitKey.close(), items: [] },
          notice,
        },
        popupBody(
          { kind: 'loading', what: 'Reading permissions' },
          { selected: 0, offset: 0 },
          geometry,
        ),
        geometry,
      );
      expect(frame.find((row) => row.kind === 'notice')?.text).toContain(notice);
    }
  };
  it.each([
    new ConfigWriteRefusedError(),
    new ConfigWriteSizeError('/private'),
    new RepositoryConfigTargetError('/private'),
    new CliError('invalid_invocation', 'private'),
    new Error('private'),
  ])('shows a complete safe repair after a failed domain review (%#)', async (error) => {
    const f = await open('home', {
      prepare: () => {
        throw error;
      },
    });
    f.enter();
    const notice = f.host.getSnapshot().notice;
    expectVisibleNotice(notice);
    expect(notice).not.toContain('private');
    expect(saved()).toBe(original);
  });

  it.each([
    [new ConfigSymlinkError(), 'Edit the link target manually or use a regular file.'],
    [new ConfigWriteRefusedError(), 'Check the settings file and refresh.'],
    [new DomainWriteRefusedError('count'), 'Choose between 1 and 128 domains.'],
    [new DomainWriteRefusedError('invalid'), 'Choose distinct exact DNS names.'],
    [new DomainWriteRefusedError('limit'), '128 domains saved. Remove one before adding more.'],
    [new DomainWriteRefusedError('duplicate'), 'Already allowed. Review the saved domains.'],
    [
      new CliError('invalid_invocation', 'Already allowed. Review the saved domains.'),
      'Check the global domain list and retry.',
    ],
  ] as const)('shows specific advice only for typed refusals (%#)', async (error, expected) => {
    const f = await open('home', {
      prepare: () => {
        throw error;
      },
    });
    f.enter();
    expect(f.host.getSnapshot().notice).toBe(expected);
  });
  it('checks the already-saved status on the keyboard path through Add', async () => {
    const f = await open();
    f.key('', { downArrow: true });
    f.enter();
    expect(f.step()).toBe(2);
    f.paste('OLD.EXAMPLE.');
    f.enter();
    expect(f.step()).toBe(1);
    expect(f.host.getSnapshot().notice).toBe('This domain is already saved.');
    f.key('', { end: true });
    f.enter();
    expect(f.step()).toBe(3);
    expect(saved()).toBe(original);
  });

  it.each(['overlay', 'replace'] as const)(
    'limits edit results and keys to the current Web choice in %s',
    async (placement) => {
      const f = await open('home', undefined, placement);
      const step = () => {
        const frame = f.host.getSnapshot().frame;
        if (!frame) throw new Error('Missing Web access');
        return currentStep(frame).spec;
      };
      expect(step().controls?.map(({ key }) => key)).toContain('d');
      for (const key of [{ downArrow: true }, { end: true }]) {
        f.key('', key);
        expect(step().enter).toBe('open');
        expect(step().controls?.map(({ key }) => key)).toEqual(['a', 'l', 'r', 's']);
        f.key('d');
        expect(f.step()).toBe(1);
      }
      f.key('a');
      f.paste('old.example');
      f.enter();
      expect(f.host.getSnapshot().notice).toBe('This domain is already saved.');
      writeFileSync(file, original.replace('"old.example"', ''));
      f.key('r');
      expect(f.host.getSnapshot().notice).toBeUndefined();
      expect(f.rowsWithStatus()).not.toContain('old.example in scope');
    },
  );

  it.each(['overlay', 'replace'] as const)(
    'starts a second removal without the first confirmation in %s',
    async (placement) => {
      writeFileSync(file, original.replace('"old.example"', '"old.example","second.example"'));
      const f = await open('home', undefined, placement);
      f.key('d');
      f.enter();
      f.save();
      expect(f.host.getSnapshot().notice).toBe('Global allowance removed.');
      expect(f.http.domains()).toEqual(['second.example']);
      f.key('d');
      expect(f.step()).toBe(4);
      expect(JSON.stringify(f.content())).toContain('second.example');
      expect(f.host.getSnapshot().notice).toBeUndefined();
      expect(f.notifications.getSnapshot().queued).toBe(0);
      expect(saved()).toContain('second.example');
      f.enter();
      f.save();
      expect(f.http.domains()).toEqual([]);
      expect(saved()).not.toContain('second.example');
    },
  );

  it.each([true, false])(
    'shows the partial edit outcome on both narrow layouts (interrupted %s)',
    async (interrupted) => {
      const f = await open('home', {
        prepare: () => ({
          rewrite: true,
          ignoredAddition: false,
          publish: () => {
            throw new PagesRetiredError(interrupted);
          },
        }),
      });
      f.key('d');
      f.enter();
      f.save();
      expect(f.host.getSnapshot().notice).toContain(
        interrupted ? 'Review page choices in all projects' : 'Check global domain save',
      );
      expectVisibleNotice(f.host.getSnapshot().notice);
    },
  );
  it('keeps a sync warning distinct from a confirmed save', async () => {
    const publish = vi.fn(() => 'unconfirmed' as const);
    const f = await open('home', {
      prepare: () => ({ rewrite: true, ignoredAddition: false, publish }),
    });
    f.key('d');
    f.enter();
    f.save();
    expect(publish).toHaveBeenCalledOnce();
    expect(JSON.stringify(f.host.getSnapshot().notice)).toContain('sync unconfirmed');
    expectVisibleNotice(f.host.getSnapshot().notice);
  });
  it.each(['overlay', 'replace'] as const)(
    'preserves a post-write warning behind another notice through refresh and close in %s',
    async (placement) => {
      const publish = vi.fn(() => 'unconfirmed' as const);
      const f = await open(
        placement === 'overlay' ? 'home' : 'standalone-chat',
        {
          prepare: () => ({ rewrite: true, ignoredAddition: false, publish }),
        },
        placement,
      );
      f.key('d');
      f.enter();
      f.notifications.notify('Earlier message.');
      f.save();
      expect(publish).toHaveBeenCalledOnce();
      expect(f.notifications.getSnapshot().current?.text).toBe('Earlier message.');
      expect(f.notifications.getSnapshot().queued).toBe(1);
      if (placement === 'overlay') f.key('r');
      f.press('', ESC);
      f.press('', ESC);
      f.press('', ESC);
      expect(f.host.getSnapshot().open).toBe(false);
      expect(f.notifications.getSnapshot().queued).toBe(1);
      f.clock.advance(NOTIFICATION_MS);
      expect(f.notifications.getSnapshot().current?.text).toContain('sync unconfirmed');
      expect(f.notifications.getSnapshot().queued).toBe(0);
      expect(publish).toHaveBeenCalledOnce();
    },
  );

  it('refuses an intentional config link and preserves its referent', () => {
    const selected = join(home, 'operator-link.toml');
    symlinkSync(file, selected);
    const f = create(selected);
    expect(f.web.refresh().effective).toEqual(['old.example']);
    expect(() => f.web.prepare('remove', ['old.example'])).toThrow(ConfigWriteRefusedError);
    expect(realpathSync(selected)).toBe(file);
    expect(saved()).toBe(original);
  });
  it('withdraws every canonical host before a file can be restored between refreshes', async () => {
    const initial = original.replace('"old.example"', '"old.example","second.example"');
    writeFileSync(file, initial);
    const { web, http } = create();
    await web.ready();
    expect(http.domains()).toEqual(['old.example', 'second.example']);
    const input = ['OLD.Example.', 'second.example'];
    const edit = web.prepare('remove', input);
    input.length = 0;
    expect(edit.publish()).toBe('confirmed');
    expect(saved()).not.toMatch(/old\.example|second\.example/);
    expect(http.domains()).toEqual([]);
    writeFileSync(file, initial);
    expect(web.refresh()).toEqual({ saved: ['old.example', 'second.example'], effective: [] });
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
