import '../render/tui/force-color.js';
import { waitForAuthoringPrompt } from './prompt.test-support.js';
import { mkdtempSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Key } from 'ink';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProviderResolver } from '../engine/providers.js';
import { createNativePromptChannel } from '../render/tui/native-prompt-channel.js';
import { workflowSourceDigest } from '../run-core/source-digest.js';
import { preparePrivateDraft } from './private-drafts.js';
import { PersonalTemplateChangedError } from './personal-library-store.js';
import * as sampleBackend from './draft-sample.js';
import { bundledTemplates, prepareBundledTemplate } from './bundled-library.js';
import {
  createAuthoringPort,
  libraryChoices,
  runAuthoringFlow,
  runDraftSampleFlow,
  type AuthoringPort,
} from './flow.js';
import {
  mountHostedChat,
  mountStandaloneChat,
  type ChatMount,
} from '../render/tui/surface-matrix/chat-host.js';
import { KEYS } from '../render/tui/surface-matrix/home-host.js';
import type { DraftHostOptions, DraftRoute } from './draft.js';

const none: Key = {
  upArrow: false,
  downArrow: false,
  leftArrow: false,
  rightArrow: false,
  pageDown: false,
  pageUp: false,
  home: false,
  end: false,
  return: false,
  escape: false,
  ctrl: false,
  shift: false,
  tab: false,
  backspace: false,
  delete: false,
  meta: false,
  super: false,
  hyper: false,
  capsLock: false,
  numLock: false,
};

describe('native source-qualified library review', () => {
  let root: string;
  let cwd: string;
  let home: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'relavium-library-flow-'));
    cwd = join(root, 'project');
    home = join(root, 'operator');
    mkdirSync(cwd);
    mkdirSync(home);
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  function fixture(owner = 'library-session') {
    let now = 0;
    let writable = true;
    let route: DraftRoute = { provider: 'anthropic', model: 'claude-haiku-5-5' };
    const channel = createNativePromptChannel({ now: () => now });
    channel.ui.bindVisibility((snapshot) => snapshot === channel.ui.getSnapshot());
    const generate = vi.fn<NonNullable<DraftHostOptions['generate']>>();
    const launch = vi.fn<NonNullable<DraftHostOptions['launch']>>();
    const options: DraftHostOptions = {
      cwd,
      home,
      ownerSessionId: owner,
      route: () => route,
      providers: createProviderResolver({}),
      generate,
      launch,
      canSave: () => writable,
    };
    const port = createAuthoringPort(options, channel.flow);
    const acknowledge = () => {
      now += 1500;
      channel.ui.shown(channel.ui.getSnapshot());
      now += 2500;
    };
    const press = (text: string, key: Key) => {
      acknowledge();
      channel.ui.input(text, key);
    };
    const choose = async (value: string) => {
      await vi.waitFor(() =>
        expect(channel.ui.getSnapshot().options.some((entry) => entry.value === value)).toBe(true),
      );
      const get = () => channel.ui.getSnapshot();
      const wanted = get().options.findIndex((entry) => entry.value === value);
      for (
        let attempt = 0;
        get().selected !== wanted && attempt < get().options.length + 1;
        attempt++
      )
        press('', {
          ...none,
          downArrow: get().selected < wanted,
          upArrow: get().selected > wanted,
        });
      expect(get().selected, `Could not select ${value}; current selection ${get().selected}`).toBe(
        wanted,
      );
      press('', { ...none, return: true });
    };
    return {
      channel,
      port,
      generate,
      launch,
      setPlan: () => {
        writable = false;
      },
      setRoute: (value: DraftRoute) => {
        route = value;
      },
      press,
      choose,
      settle: async (message: string) => {
        await vi.waitFor(() => expect(channel.ui.getSnapshot().message).toContain(message));
      },
    };
  }

  it('lists sources, pages bundled templates, and loads only a private Plan preview', async () => {
    const f = fixture();
    f.setPlan();
    const operation = runAuthoringFlow(f.port, 'chat', true, 'browse-library');
    try {
      expect(libraryChoices(f.port).map(({ label }) => label)).toEqual([
        'Bundled',
        'Personal',
        'Project',
        'Temporary',
      ]);
      await f.choose('browse-bundled-library');
      await f.settle('Bundled library · 1/2');
      await f.choose('next');
      await f.settle('Bundled library · 2/2');
      await f.choose(`item:${bundledTemplates().at(-1)?.id}`);
      await f.choose('review');
      await f.settle('validated YAML');
      expect(f.port.current()).toMatchObject({ kind: 'workflow', reviewOnly: true, tools: [] });
      const choices = f.channel.ui.getSnapshot().options.map(({ value }) => value);
      expect(choices).not.toContain('keep-library');
      expect(choices).not.toContain('keep-privately');
      expect(choices).not.toContain('save');
      await f.choose('close');
      await operation;
      expect(readdirSync(cwd)).toEqual([]);
      expect(readdirSync(home)).toEqual([]);
      expect(f.generate).not.toHaveBeenCalled();
      expect(f.launch).not.toHaveBeenCalled();
    } finally {
      f.channel.ui.dispose();
    }
  });

  it('requires a separate keep chord, leaves the current receipt alone, and opens a new copy in another session', async () => {
    const f = fixture();
    const other = fixture('another-session');
    const prior = prepareBundledTemplate('pr-description-reviewer', f.port.options);
    f.port.setCurrent(prior);
    const originReceipt = f.port.currentReceipt();
    const operation = runAuthoringFlow(f.port, 'chat', true, 'resume');
    try {
      await f.choose('keep-library');
      await f.settle('Keep a personal copy');
      f.press('n', { ...none, ctrl: true });
      expect(f.port.personalLibrary.list()).toEqual([]);
      await f.choose('keep-library');
      await f.settle('Keep a personal copy');
      f.press('y', { ...none, ctrl: true });
      await vi.waitFor(() => expect(f.port.personalLibrary.list()).toHaveLength(1));
      expect(f.port.current()).toBe(prior);
      expect(f.port.currentReceipt()).toBe(originReceipt);
      expect(f.port.privateStore?.list()).toEqual([]);
      await f.choose('close');
      await operation;

      const record = other.port.personalLibrary.list()[0];
      if (record === undefined) throw new Error('missing personal library copy');
      expect(record.content).toBe(prior.content);
      expect(record.id).not.toBe(originReceipt);
      const reopen = runAuthoringFlow(other.port, 'chat', true, 'browse-personal-library');
      await other.choose(`item:${record.id}`);
      await other.choose('review');
      await other.settle('validated YAML');
      expect(other.port.current()?.content).toBe(prior.content);
      expect(other.port.current()?.reviewOnly).toBe(true);
      expect(other.port.currentReceipt()).not.toBe(record.id);
      expect(other.port.currentReceipt()).not.toBe(originReceipt);
      await other.choose('close');
      await reopen;

      const discard = runAuthoringFlow(other.port, 'chat', true, 'browse-personal-library');
      const reopened = other.port.current();
      await other.choose(`item:${record.id}`);
      await other.choose('discard');
      await other.settle('Discard this exact personal');
      other.press('n', { ...none, ctrl: true });
      await discard;
      expect(other.port.personalLibrary.list()).toHaveLength(1);
      const discardRace = runAuthoringFlow(other.port, 'chat', true, 'browse-personal-library');
      await other.choose(`item:${record.id}`);
      await other.choose('discard');
      await other.settle('Discard this exact personal');
      vi.spyOn(other.port.personalLibrary, 'discard').mockImplementationOnce(() => {
        throw new PersonalTemplateChangedError();
      });
      other.press('y', { ...none, ctrl: true });
      await other.settle('Personal copy changed');
      other.press('', { ...none, return: true });
      await discardRace;
      expect(other.port.personalLibrary.list()).toHaveLength(1);
      const confirmed = runAuthoringFlow(other.port, 'chat', true, 'browse-personal-library');
      await other.choose(`item:${record.id}`);
      await other.choose('discard');
      await other.settle('Discard this exact personal');
      other.press('y', { ...none, ctrl: true });
      await other.settle('Personal library copy discarded');
      other.press('', { ...none, return: true });
      await confirmed;
      expect(other.port.personalLibrary.list()).toEqual([]);
      expect(other.port.current()).toBe(reopened);
      expect(other.generate).not.toHaveBeenCalled();
      expect(other.launch).not.toHaveBeenCalled();
      expect(readdirSync(cwd)).toEqual([]);
    } finally {
      f.channel.ui.dispose();
      other.channel.ui.dispose();
    }
  });

  it('keeps the previous draft when replacement is denied or the personal copy changes', async () => {
    const f = fixture();
    const previous = prepareBundledTemplate('technical-documentation-reviewer', f.port.options);
    const source = prepareBundledTemplate('pr-description-reviewer', f.port.options);
    f.port.setCurrent(source);
    const sourceId = f.port.currentReceipt();
    if (sourceId === undefined) throw new Error('missing receipt');
    const record = f.port.personalLibrary.keep('library-session', {
      id: sourceId,
      draft: source,
      digest: workflowSourceDigest(source.content),
    });
    f.port.setCurrent(previous);
    const previousReceipt = f.port.currentReceipt();
    try {
      const denied = runAuthoringFlow(f.port, 'chat', true, 'browse-personal-library');
      await f.choose(`item:${record.id}`);
      await f.choose('review');
      await f.choose('keep');
      await denied;
      expect(f.port.current()).toBe(previous);
      expect(f.port.currentReceipt()).toBe(previousReceipt);

      const stale = runAuthoringFlow(f.port, 'chat', true, 'browse-personal-library');
      await f.choose(`item:${record.id}`);
      await f.choose('review');
      await f.settle('Replace it?');
      f.port.personalLibrary.discard(record.id, record.digest);
      await f.choose('replace');
      await f.settle('Personal copy changed');
      f.press('', { ...none, return: true });
      await stale;
      expect(f.port.current()).toBe(previous);
      expect(f.port.currentReceipt()).toBe(previousReceipt);
      expect(f.generate).not.toHaveBeenCalled();
      expect(f.launch).not.toHaveBeenCalled();
    } finally {
      f.channel.ui.dispose();
    }
  });
  it('does not ask to replace a prior draft when a selected personal copy disappeared before preflight', async () => {
    const f = fixture();
    const prior = prepareBundledTemplate('technical-documentation-reviewer', f.port.options);
    f.port.setCurrent(prior);
    const id = f.port.currentReceipt();
    if (id === undefined) throw new Error('missing receipt');
    const record = f.port.personalLibrary.keep('library-session', {
      id,
      draft: prior,
      digest: workflowSourceDigest(prior.content),
    });
    try {
      const operation = runAuthoringFlow(f.port, 'chat', true, 'browse-personal-library');
      await f.choose(`item:${record.id}`);
      await f.settle('Personal ·');
      f.port.personalLibrary.discard(record.id, record.digest);
      await f.choose('review');
      await f.settle('Personal copy changed');
      expect(f.channel.ui.getSnapshot().options.map(({ value }) => value)).not.toContain('replace');
      f.press('', { ...none, return: true });
      await operation;
      expect(f.port.current()).toBe(prior);
      expect(f.port.currentReceipt()).toBe(id);
    } finally {
      f.channel.ui.dispose();
    }
  });

  it('hides unusable bundled loads and checks the selected route again after replacement consent', async () => {
    const f = fixture();
    const prior = prepareBundledTemplate('technical-documentation-reviewer', f.port.options);
    f.port.setCurrent(prior);
    const receipt = f.port.currentReceipt();
    try {
      f.setRoute({ provider: 'anthropic', model: 'not-an-installed-model' });
      const unavailable = runAuthoringFlow(f.port, 'chat', true, 'browse-bundled-library');
      await f.choose('item:pr-description-reviewer');
      await f.settle('PR description reviewer');
      expect(f.channel.ui.getSnapshot().options.map(({ value }) => value)).not.toContain('review');
      expect(f.channel.ui.getSnapshot().details.join(' ')).toContain('verified text model');
      await f.choose('close');
      await unavailable;
      f.setRoute({ provider: 'anthropic', model: 'claude-haiku-5-5' });
      const stale = runAuthoringFlow(f.port, 'chat', true, 'browse-bundled-library');
      await f.choose('item:pr-description-reviewer');
      await f.choose('review');
      await f.settle('Replace it?');
      f.setRoute({ provider: 'openai', model: 'gpt-5.4' });
      await f.choose('replace');
      await f.settle('Selected model changed');
      f.press('', { ...none, return: true });
      await stale;
      expect(f.port.current()).toBe(prior);
      expect(f.port.currentReceipt()).toBe(receipt);
      expect(f.generate).not.toHaveBeenCalled();
    } finally {
      f.channel.ui.dispose();
    }
  });

  it('keeps the original personal model unless an explicit current-model variant is selected', async () => {
    const f = fixture();
    const original = prepareBundledTemplate('pr-description-reviewer', f.port.options);
    f.port.setCurrent(original);
    const id = f.port.currentReceipt();
    if (id === undefined) throw new Error('missing current receipt');
    const record = f.port.personalLibrary.keep('library-session', {
      id,
      draft: original,
      digest: workflowSourceDigest(original.content),
    });
    f.setRoute({ provider: 'openai', model: 'gpt-5.4' });
    try {
      const exact = runAuthoringFlow(f.port, 'chat', true, 'browse-personal-library');
      await f.choose(`item:${record.id}`);
      await f.settle('Personal ·');
      expect(f.channel.ui.getSnapshot().details.join(' ')).toContain(
        'anthropic / claude-haiku-5-5',
      );
      await f.choose('review');
      await f.choose('replace');
      await f.settle('validated YAML');
      expect(f.port.current()?.routes).toEqual(original.routes);
      await f.choose('close');
      await exact;

      const copy = runAuthoringFlow(f.port, 'chat', true, 'browse-personal-library');
      await f.choose(`item:${record.id}`);
      await f.choose('copy-model');
      await f.settle('Prepare a new copy');
      expect(f.channel.ui.getSnapshot().details.join(' ')).toContain('openai / gpt-5.4');
      await f.choose('copy');
      await f.choose('replace');
      await f.settle('validated YAML');
      expect(f.port.current()?.routes).toEqual(['openai / gpt-5.4']);
      expect(f.port.current()?.reviewOnly).toBe(true);
      expect(f.port.personalLibrary.list()).toEqual([record]);
      expect(f.port.currentReceipt()).not.toBe(record.id);
      await f.choose('close');
      await copy;
      expect(f.generate).not.toHaveBeenCalled();
      expect(f.launch).not.toHaveBeenCalled();
    } finally {
      f.channel.ui.dispose();
    }
  });

  it('refuses a stale selected-model variant and leaves a personal Plan copy untouched', async () => {
    const f = fixture();
    const prior = prepareBundledTemplate('pr-description-reviewer', f.port.options);
    f.port.setCurrent(prior);
    const id = f.port.currentReceipt();
    if (id === undefined) throw new Error('missing receipt');
    const record = f.port.personalLibrary.keep('library-session', {
      id,
      draft: prior,
      digest: workflowSourceDigest(prior.content),
    });
    try {
      const stale = runAuthoringFlow(f.port, 'chat', true, 'browse-personal-library');
      await f.choose(`item:${record.id}`);
      await f.choose('copy-model');
      await f.settle('Prepare a new copy');
      f.setRoute({ provider: 'openai', model: 'gpt-5.4' });
      await f.choose('copy');
      await f.settle('Selected model changed');
      expect(f.channel.ui.getSnapshot().options.map(({ value }) => value)).not.toContain('replace');
      f.press('', { ...none, return: true });
      await stale;
      expect(f.port.current()).toBe(prior);
      expect(f.port.currentReceipt()).toBe(id);

      f.setPlan();
      const plan = runAuthoringFlow(f.port, 'chat', true, 'browse-personal-library');
      await f.choose(`item:${record.id}`);
      await f.settle('Personal ·');
      expect(f.channel.ui.getSnapshot().options.map(({ value }) => value)).not.toContain('discard');
      await f.choose('review');
      await f.choose('keep');
      await plan;
      expect(f.port.personalLibrary.list()).toEqual([record]);
      expect(f.port.current()).toBe(prior);
      expect(readdirSync(cwd)).toEqual([]);
    } finally {
      f.channel.ui.dispose();
    }
  });

  it.each(['review', 'copy-model', 'discard'] as const)(
    '%s refuses changed personal metadata even when id and digest still match',
    async (action) => {
      const f = fixture();
      const prior = prepareBundledTemplate('pr-description-reviewer', f.port.options);
      f.port.setCurrent(prior);
      const id = f.port.currentReceipt();
      if (id === undefined) throw new Error('missing receipt');
      const record = f.port.personalLibrary.keep('library-session', {
        id,
        draft: prior,
        digest: workflowSourceDigest(prior.content),
      });
      const list = vi.spyOn(f.port.personalLibrary, 'list');
      const discard = vi.spyOn(f.port.personalLibrary, 'discard');
      const operation = runAuthoringFlow(f.port, 'chat', true, 'browse-personal-library');
      try {
        await f.choose(`item:${record.id}`);
        await f.choose(action);
        if (action === 'copy-model') {
          await f.choose('copy');
        }
        if (action === 'discard') await f.settle('Discard this exact personal');
        else await f.settle('Replace it?');
        list.mockReturnValue([
          {
            ...record,
            origin: { ...record.origin, ownerSessionId: 'changed-owner' },
          },
        ]);
        if (action === 'discard') f.press('y', { ...none, ctrl: true });
        else await f.choose('replace');
        await f.settle('Personal copy changed');
        f.press('', { ...none, return: true });
        await operation;
        expect(f.port.current()).toBe(prior);
        expect(f.port.currentReceipt()).toBe(id);
        expect(discard).not.toHaveBeenCalled();
        expect(f.generate).not.toHaveBeenCalled();
        expect(f.launch).not.toHaveBeenCalled();
      } finally {
        list.mockRestore();
        discard.mockRestore();
        f.channel.ui.dispose();
      }
    },
  );

  it('filters captured personal inventory without extra store reads or definition parsing', async () => {
    const f = fixture();
    const keep = (template: string) => {
      const draft = prepareBundledTemplate(template, f.port.options);
      f.port.setCurrent(draft);
      const id = f.port.currentReceipt();
      if (id === undefined) throw new Error('missing receipt');
      return f.port.personalLibrary.keep('library-session', {
        id,
        draft,
        digest: workflowSourceDigest(draft.content),
      });
    };
    const first = keep('pr-description-reviewer');
    const second = keep('technical-documentation-reviewer');
    const list = vi.spyOn(f.port.personalLibrary, 'list');
    const operation = runAuthoringFlow(f.port, 'chat', true, 'browse-personal-library');
    try {
      const search = async (query: string) => {
        await f.choose('search');
        await f.settle('Search by definition name');
        f.channel.ui.paste(query);
        f.press('', { ...none, return: true });
      };
      await search('technical documentation');
      await f.settle('1 match');
      const ids = () => f.channel.ui.getSnapshot().options.map(({ value }) => value);
      expect(ids()).toContain(`item:${second.id}`);
      expect(ids()).not.toContain(`item:${first.id}`);
      await search('no such template');
      await f.settle('0 matches');
      expect(f.channel.ui.getSnapshot().details).toContain('No matching personal definitions.');
      await f.choose('clear-filter');
      await f.settle('Personal library · 1/1');
      expect(ids()).toContain(`item:${first.id}`);
      expect(ids()).toContain(`item:${second.id}`);
      expect(list).toHaveBeenCalledOnce();
      await f.choose('close');
      await operation;
      expect(f.generate).not.toHaveBeenCalled();
    } finally {
      list.mockRestore();
      f.channel.ui.dispose();
    }
  });

  it('does not offer current-model copy for a nonminimal agent', async () => {
    const f = fixture();
    const draft = preparePrivateDraft(
      'agent',
      JSON.stringify({
        id: 'nonminimal-reviewer',
        provider: 'anthropic',
        model: 'claude-haiku-5-5',
        system_prompt: 'Summarize the supplied text.',
        tools: [],
        temperature: 0.7,
      }),
      { ...f.port.options, parentGrants: () => new Set<string>(), assertAdmitting: () => {} },
    ).draft;
    f.port.setCurrent(draft);
    const id = f.port.currentReceipt();
    if (id === undefined) throw new Error('missing receipt');
    const record = f.port.personalLibrary.keep('library-session', {
      id,
      draft,
      digest: workflowSourceDigest(draft.content),
    });
    const operation = runAuthoringFlow(f.port, 'chat', true, 'browse-personal-library');
    try {
      await f.choose(`item:${record.id}`);
      await f.settle('Personal ·');
      expect(f.channel.ui.getSnapshot().options.map(({ value }) => value)).not.toContain(
        'copy-model',
      );
      expect(f.channel.ui.getSnapshot().details).toContain(
        'Current-model copy unavailable for this definition.',
      );
      await f.choose('close');
      await operation;
      expect(f.port.current()).toBe(draft);
      expect(f.generate).not.toHaveBeenCalled();
    } finally {
      f.channel.ui.dispose();
    }
  });

  it('offers definition-only retention after a sample result and preserves the result on denial or keep', async () => {
    const f = fixture();
    const draft = prepareBundledTemplate('pr-description-reviewer', f.port.options);
    f.port.setCurrent(draft);
    const receipt = f.port.currentReceipt();
    const sampleTest = vi.spyOn(sampleBackend, 'testDraftOnText').mockResolvedValue({
      kind: 'completed',
      text: 'Sample result sentinel',
      usage: { input: 3, output: 2 },
    });
    const operation = runDraftSampleFlow(f.port, 'A short sample');
    try {
      await f.settle('Review exact');
      while (f.channel.ui.getSnapshot().options.some(({ value }) => value === 'next')) {
        await f.choose('next');
        await vi.waitFor(() => expect(f.channel.ui.getSnapshot().kind).toBe('select'));
      }
      await f.choose('confirm');
      await f.settle('Test this reviewed agent');
      f.press('y', { ...none, ctrl: true });
      await f.settle('Sample result');
      expect(f.channel.ui.getSnapshot().details).toContain('Sample result sentinel');
      expect(f.port.personalLibrary.list()).toEqual([]);
      await f.choose('keep-library');
      await f.settle('Keep a personal copy');
      expect(f.channel.ui.getSnapshot().details.join(' ')).toContain('sample output is not stored');
      f.press('n', { ...none, ctrl: true });
      await f.settle('Sample result');
      expect(f.channel.ui.getSnapshot().details).toContain('Sample result sentinel');
      expect(f.port.personalLibrary.list()).toEqual([]);
      await f.choose('keep-library');
      await f.settle('Keep a personal copy');
      f.press('y', { ...none, ctrl: true });
      await f.settle('Sample result');
      expect(f.channel.ui.getSnapshot().details).toContain('Sample result sentinel');
      const copies = f.port.personalLibrary.list();
      expect(copies).toHaveLength(1);
      expect(copies[0]?.content).toBe(draft.content);
      expect(JSON.stringify(copies)).not.toContain('Sample result sentinel');
      expect(f.port.current()).toBe(draft);
      expect(f.port.currentReceipt()).toBe(receipt);
      await f.choose('close');
      await operation;
      expect(sampleTest).toHaveBeenCalledOnce();
    } finally {
      sampleTest.mockRestore();
      f.channel.ui.dispose();
    }
  });

  it.each(['home-chat', 'standalone'] as const)(
    '%s renders library source, template review and independent keep chord at 80×24',
    async (host) => {
      const f = fixture();
      let mount: ChatMount | undefined;
      const port: AuthoringPort = {
        ...f.port,
        get flow() {
          return mount?.channel?.flow ?? f.channel.flow;
        },
      };
      try {
        const setup = {
          nativePrompt: true,
          afterSubmit: (message: string) =>
            message === 'browse templates'
              ? runAuthoringFlow(port, 'chat', true, 'browse-library').then(() => undefined)
              : Promise.resolve(),
        };
        const variant = { renderer: 'alt', color: false, size: { cols: 80, rows: 24 } } as const;
        mount =
          host === 'home-chat'
            ? await mountHostedChat(variant, setup)
            : mountStandaloneChat(variant, setup);
        const m = mount;
        const wait = (message: string) =>
          vi.waitFor(() => expect(m.text()).toContain(message), { timeout: 5000 });
        await m.typeLine('browse templates');
        await wait('Choose a library source');
        expect(m.text()).toContain('Bundled');
        expect(m.text()).toContain('Personal');
        expect(m.text()).toContain('Project');
        expect(m.text()).toContain('Temporary');
        const choose = async (value: string) => {
          const get = () => {
            const snap = m.channel?.ui.getSnapshot();
            if (snap === undefined) throw new Error('missing channel');
            return snap;
          };
          await vi.waitFor(() =>
            expect(get().options.some((entry) => entry.value === value)).toBe(true),
          );
          await waitForAuthoringPrompt(m);
          const wanted = get().options.findIndex((entry) => entry.value === value);
          for (
            let attempt = 0;
            get().selected !== wanted && attempt < get().options.length;
            attempt += 1
          ) {
            m.key(get().selected < wanted ? KEYS.down : KEYS.up);
            await m.settle();
          }
          expect(get().selected).toBe(wanted);
          m.key(KEYS.enter);
          await m.settle();
        };
        await choose('browse-bundled-library');
        await wait('Bundled library');
        await choose('item:pr-description-reviewer');
        await wait('Bundled · PR description reviewer');
        await choose('review');
        await wait('validated YAML');
        expect(m.text()).not.toContain('Save to project');
        await choose('keep-library');
        await wait('Keep a personal copy');
        expect(m.text()).toContain('No project publication');
        expect(f.port.personalLibrary.list()).toEqual([]);
        m.key(KEYS.ctrlN);
        await wait('validated YAML');
        expect(f.port.personalLibrary.list()).toEqual([]);
        await choose('close');
        await vi.waitFor(() => expect(m.channel?.ui.getSnapshot().active).toBe(false));
        expect(f.port.current()?.reviewOnly).toBe(true);
        expect(f.generate).not.toHaveBeenCalled();
        expect(f.launch).not.toHaveBeenCalled();
      } finally {
        mount?.unmount();
        f.channel.ui.dispose();
      }
    },
    20_000,
  );
});
