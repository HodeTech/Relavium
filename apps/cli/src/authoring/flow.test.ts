import { PRIVATE_WORKFLOW_GUIDE } from './private-workflow-guide.js';
import { DbOpenError } from '@relavium/db';
import { randomUUID } from 'node:crypto';
import { workflowSourceDigest } from '../run-core/source-digest.js';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Key } from 'ink';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNativePromptChannel } from '../render/tui/native-prompt-channel.js';
import {
  createAuthoringPort,
  prepareForegroundDraft,
  previewRows,
  runAuthoringFlow,
} from './flow.js';
import * as draftModule from './draft.js';
import * as preflight from './preflight.js';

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
const enter = { ...none, return: true };
const down = { ...none, downArrow: true };
const ctrl = { ...none, ctrl: true };

describe('authoring native review', () => {
  let root: string;
  let cwd: string;
  let home: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'relavium-authoring-flow-'));
    cwd = join(root, 'project');
    home = join(root, 'operator');
    mkdirSync(cwd);
    mkdirSync(home);
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('uses reversible code points when terminal safety would change a YAML line', () => {
    expect(previewRows('value: Ａ')).toEqual(
      expect.arrayContaining([expect.stringContaining('U+FF21')]),
    );
    expect(previewRows('value: A')).toEqual(['L1 value: A']);
    expect(previewRows('Ａ')).toEqual(['L1~ U+FF21']);
    expect(previewRows('escaped U+FF21')).toEqual(['L1 escaped U+FF21']);
  });

  it('redacts recognized sensitive text before encoding a preview', () => {
    const fixture = ['sk-', 'ant-', 'api03-', 'AbCdEf0123456789xyz'].join('');
    const actual = previewRows(`Ａ ${fixture}`);
    expect(actual).toEqual(previewRows('Ａ [REDACTED]'));
    expect(actual.join(' ')).not.toContain(fixture);
  });

  const graph = {
    id: 'workflow',
    nodes: [
      { id: 'i', type: 'input' },
      { id: 'o', type: 'output' },
    ],
    edges: [{ from: 'i', to: 'o' }],
  };
  const workflowSource = (fields: Record<string, unknown>) =>
    JSON.stringify({ schema_version: '1.0', workflow: { ...graph, ...fields } });
  it.each([
    ['workflow', '{', 'syntax'],
    ['workflow', workflowSource({ inputs: [{ name: 'private-marker', type: 'bad' }] }), 'input'],
    ['workflow', workflowSource({ description: 12 }), 'description'],
    ['workflow', workflowSource({ 'private-marker': true }), 'unsupported'],
    [
      'workflow',
      workflowSource({
        inputs: [{ name: 'password', type: 'secret' }],
        nodes: [
          graph.nodes[0],
          {
            id: 'review',
            type: 'human_gate',
            gate_type: 'approval',
            message_template: '{{inputs.password}}',
          },
          graph.nodes[1],
        ],
        edges: [
          { from: 'i', to: 'review' },
          { from: 'review', to: 'o' },
        ],
      }),
      'secret',
    ],
    [
      'workflow',
      '{"schema_version":"1.0","workflow":{"id":"check","nodes":[{"id":"i","type":"input"},{"id":"o","type":"output","save_to":"private-marker"}],"edges":[{"from":"i","to":"o"}]}}',
      'save_to',
    ],
    ['workflow', 'metadata-unavailable', 'catalog access'],
    ['workflow', '{"schema_version":"1.0","workflow":{"id":"private-marker"}}', 'nodes'],
    ['workflow', '{"schema_version":"2.0","workflow":{}}', '1.0'],
    ['workflow', '{"id":"private-marker","system_prompt":"sample"}', 'workflow'],
    [
      'agent',
      '{"id":"private-marker","provider":"openai","model":"gpt-5.4-mini"}',
      'system_prompt',
    ],
    [
      'agent',
      '{"id":"private-marker","provider":"openai","model":"gpt-5.4-mini","system_prompt":"test","tools":["read_file"]}',
      'tools',
    ],
  ] as const)(
    'preserves invalid pasted %s for local correction (%#)',
    async (kind, source, hint) => {
      let now = 0;
      const channel = createNativePromptChannel({ now: () => now });
      channel.ui.bindVisibility((snapshot) => snapshot === channel.ui.getSnapshot());
      const generate = vi.fn<NonNullable<draftModule.DraftHostOptions['generate']>>();
      const port = createAuthoringPort({ cwd, home, generate }, channel.flow);
      const press = (key: Key) => {
        now += 1000;
        channel.ui.shown(channel.ui.getSnapshot());
        now += 1500;
        channel.ui.input('', key);
      };
      const metadata =
        source === 'metadata-unavailable'
          ? vi.spyOn(preflight, 'withAuthoringFacts').mockImplementation(() => {
              throw new DbOpenError('open_failed', 'private-marker', '/private-marker');
            })
          : undefined;
      const operation = runAuthoringFlow(port, 'home', true, 'validate-yaml');
      try {
        await vi.waitFor(() => expect(channel.ui.getSnapshot().kind).toBe('select'));
        if (kind === 'agent') press(down);
        press(enter);
        await vi.waitFor(() => expect(channel.ui.getSnapshot().kind).toBe('text'));
        channel.ui.shown(channel.ui.getSnapshot());
        now += 2000;
        channel.ui.paste(source);
        press(enter);
        await vi.waitFor(() => {
          const snapshot = channel.ui.getSnapshot();
          expect(snapshot.kind).toBe('text');
          expect(snapshot.error).toContain(hint);
          expect(snapshot.error).not.toMatch(/private-marker|unexpected CLI|paid operations/u);
        });
        press({ ...none, escape: true });
        expect(await operation).toEqual({ kind: 'closed' });
        expect(port.current()).toBeUndefined();
        expect(generate).not.toHaveBeenCalled();
        expect(existsSync(join(cwd, '.relavium'))).toBe(false);
      } finally {
        metadata?.mockRestore();
        channel.ui.dispose();
      }
    },
  );

  it('opens a local YAML validation review with no save or launch, and preserves it on replacement denial', async () => {
    let now = 0;
    const channel = createNativePromptChannel({ now: () => now });
    channel.ui.bindVisibility((snapshot) => snapshot === channel.ui.getSnapshot());
    const generate = vi.fn<NonNullable<draftModule.DraftHostOptions['generate']>>();
    const port = createAuthoringPort(
      { cwd, home, generate, ownerSessionId: 'session-preview' },
      channel.flow,
    );
    const acknowledge = () => {
      now += 1000;
      channel.ui.shown(channel.ui.getSnapshot());
      now += 1500;
    };
    const enterAtVisible = () => {
      acknowledge();
      channel.ui.input('', enter);
    };
    const operation = runAuthoringFlow(port, 'home', true, 'validate-yaml');
    try {
      await vi.waitFor(() => expect(channel.ui.getSnapshot().kind).toBe('select'));
      enterAtVisible();
      await vi.waitFor(() => expect(channel.ui.getSnapshot().kind).toBe('text'));
      const yaml = JSON.stringify({
        schema_version: '1.0',
        workflow: {
          id: 'local-preview',
          nodes: [
            { id: 'start', type: 'input' },
            { id: 'out', type: 'output' },
          ],
          edges: [{ from: 'start', to: 'out' }],
        },
      });
      acknowledge();
      channel.ui.paste(yaml.slice(0, 1));
      enterAtVisible();
      await vi.waitFor(() => expect(channel.ui.getSnapshot().error).toContain('syntax'));
      acknowledge();
      channel.ui.paste(yaml.slice(1).padEnd(4095));
      enterAtVisible();
      await vi.waitFor(() => {
        const snapshot = channel.ui.getSnapshot();
        expect(snapshot.kind).toBe('select');
        expect(snapshot.message).toContain('validated YAML');
        expect(snapshot.options.map((option) => option.label)).not.toContain('Save to project');
        expect(snapshot.options.map((option) => option.label)).toContain('Keep privately');
        expect(snapshot.options.map((option) => option.label)).toContain(
          'Keep in memory and close',
        );
      });
      expect(generate).not.toHaveBeenCalled();
      expect(existsSync(join(cwd, '.relavium'))).toBe(false);
      expect(existsSync(join(home, '.relavium'))).toBe(false);
      acknowledge();
      channel.ui.input('', { ...none, escape: true });
      expect(await operation).toEqual({ kind: 'closed' });
      const reviewed = port.current();
      expect(reviewed?.reviewOnly).toBe(true);
      const replacement = runAuthoringFlow(port, 'home', false, 'starter');
      await vi.waitFor(() => {
        expect(channel.ui.getSnapshot().message).toContain('Replace it?');
      });
      enterAtVisible();
      expect(await replacement).toEqual({ kind: 'closed' });
      expect(port.current()).toBe(reviewed);
    } finally {
      channel.ui.dispose();
    }
  });

  it.each(['project', 'private'] as const)(
    'prepares a direct %s workflow request without a popup and never saves or runs implicitly',
    async (destination) => {
      let now = 0;
      const channel = createNativePromptChannel({ now: () => now });
      channel.ui.bindVisibility((snapshot) => snapshot === channel.ui.getSnapshot());
      const model = 'claude-sonnet-4-6';
      const provider = 'anthropic';
      const facts = vi.spyOn(preflight, 'withAuthoringFacts').mockImplementation((_home, action) =>
        action({
          unwired: [],
          verifiedTextChatRoute: () => true,
          catalog: (candidate, route) =>
            candidate === model && route === provider
              ? {
                  tools: true,
                  streaming: true,
                  parallelToolCalls: true,
                  vision: false,
                  promptCache: false,
                  reasoning: false,
                  media: {
                    input: { image: false, audio: false, video: false, document: false },
                    outputCombinations: [],
                  },
                }
              : undefined,
        }),
      );
      const generate = vi
        .fn<NonNullable<draftModule.DraftHostOptions['generate']>>()
        .mockResolvedValue({
          kind: 'completed',
          stopReason: 'stop',
          text: `schema_version: '1.0'
workflow:
  id: review-pr
  inputs:
    - { name: description, type: string, required: true }
  agents:
    - id: reviewer
      provider: anthropic
      model: claude-sonnet-4-6
      system_prompt: Review supplied PR description.
      tools: []
  nodes:
    - { id: start, type: input }
    - { id: review, type: agent, agent_ref: reviewer }
    - { id: result, type: output }
  edges:
    - { from: start, to: review }
    - { from: review, to: result }
`,
          content: [],
          usage: { input: 1, output: 1 },
        });
      const launch = vi.fn<NonNullable<draftModule.DraftHostOptions['launch']>>();
      const port = createAuthoringPort(
        {
          cwd,
          home,
          generate,
          launch,
          route: () => ({ provider, model }),
          ownerSessionId: 'direct-preview',
        },
        channel.flow,
      );
      const description =
        destination === 'project'
          ? '  Projeye bir workflow oluştur. PR açıklamasını incele.  '
          : '  Bir workflow oluştur. PR açıklamasını incele.  ';
      const direct = { kind: 'workflow' as const, description };
      const acknowledge = () => {
        now += 1000;
        channel.ui.shown(channel.ui.getSnapshot());
        now += 1500;
      };
      const choose = async (label: string) => {
        await vi.waitFor(() => {
          expect(channel.ui.getSnapshot().kind).toBe('select');
          expect(channel.ui.getSnapshot().options.map((option) => option.label)).toContain(label);
        });
        const snapshot = channel.ui.getSnapshot();
        const index = snapshot.options.findIndex((option) => option.label === label);
        for (let step = snapshot.selected; step < index; step++) {
          acknowledge();
          channel.ui.input('', down);
        }
        for (let step = snapshot.selected; step > index; step--) {
          acknowledge();
          channel.ui.input('', { ...none, upArrow: true });
        }
        acknowledge();
        channel.ui.input('', enter);
      };
      try {
        const prior = draftModule.makeStarterDraft({ home, cwd });
        port.setCurrent(prior);
        const cancelled = new AbortController();
        cancelled.abort();
        const replacement = {
          ...direct,
          description: `Taslağı değiştir: ${description}`,
        };
        expect(await prepareForegroundDraft(port, replacement, cancelled.signal)).toEqual({
          kind: 'cancelled',
        });
        expect(generate).not.toHaveBeenCalled();
        expect(port.current()).toBe(prior);

        const signal = new AbortController().signal;
        expect(await prepareForegroundDraft(port, direct, signal)).toEqual({ kind: 'existing' });
        expect(generate).not.toHaveBeenCalled();
        expect(port.current()).toBe(prior);
        expect(channel.ui.getSnapshot().kind).toBe('idle');

        const inFlight = new AbortController();
        generate.mockImplementationOnce(() => {
          inFlight.abort(new Error('Stopped by user'));
          return Promise.resolve({
            kind: 'completed',
            stopReason: 'stop',
            text: '',
            content: [],
            usage: { input: 1, output: 1 },
          });
        });
        await expect(prepareForegroundDraft(port, replacement, inFlight.signal)).rejects.toThrow(
          'Stopped by user',
        );
        expect(port.current()).toBe(prior);
        expect(channel.ui.getSnapshot().kind).toBe('idle');
        expect(existsSync(join(cwd, '.relavium'))).toBe(false);
        expect(existsSync(join(home, '.relavium'))).toBe(false);
        expect(launch).not.toHaveBeenCalled();
        generate.mockClear();

        const accepted = await prepareForegroundDraft(port, replacement, signal);
        expect(accepted.kind).toBe('prepared');
        expect(generate).toHaveBeenCalledTimes(1);
        expect(generate.mock.calls[0]?.[0]).toMatchObject({ prompt: 'authoring', model });
        expect(JSON.parse(generate.mock.calls[0]?.[0].user ?? '{}')).toEqual({
          kind: 'workflow',
          request: replacement.description,
          provider,
          model,
          allowedTools: [],
          ...(destination === 'project'
            ? { routePolicy: 'Use only explicitly requested verified project routes.' }
            : { workflowGuide: PRIVATE_WORKFLOW_GUIDE }),
          correction: '',
        });
        expect(channel.ui.getSnapshot().kind).toBe('idle');
        expect(port.current()).not.toBe(prior);
        expect(existsSync(join(cwd, '.relavium'))).toBe(false);
        expect(existsSync(join(home, '.relavium'))).toBe(false);
        expect(launch).not.toHaveBeenCalled();
        const review = runAuthoringFlow(port, 'home', true, 'resume');
        await vi.waitFor(() =>
          expect(channel.ui.getSnapshot().message).toContain('validated YAML'),
        );
        expect(port.current()?.routes).toEqual([`${provider} / ${model}`]);
        expect(port.current()?.reviewOnly === true).toBe(destination === 'private');
        const labels = channel.ui.getSnapshot().options.map((option) => option.label);
        if (destination === 'private') {
          expect(labels).not.toContain('Save to project');
          expect(labels).toContain('Keep privately');
        } else {
          expect(labels).toContain('Save to project');
          expect(labels).not.toContain('Keep privately');
        }
        expect(existsSync(join(cwd, '.relavium'))).toBe(false);
        expect(existsSync(join(home, '.relavium'))).toBe(false);
        expect(launch).not.toHaveBeenCalled();
        await choose(
          destination === 'private' ? 'Keep in memory and close' : 'Keep draft and close',
        );
        expect(await review).toEqual({ kind: 'closed' });
      } finally {
        facts.mockRestore();
        channel.ui.dispose();
      }
    },
  );

  it('manages obsolete kept definitions without revalidation, refuses Plan and cancelled discard, preserves unrelated current draft', async () => {
    let now = 0;
    let canSave = true;
    const channel = createNativePromptChannel({ now: () => now });
    channel.ui.bindVisibility((snapshot) => snapshot === channel.ui.getSnapshot());
    const port = createAuthoringPort(
      { cwd, home, ownerSessionId: 'session-preview', canSave: () => canSave },
      channel.flow,
    );
    const store = port.privateStore;
    if (store === undefined) throw new Error('Missing fixture store');
    const content =
      'id: obsolete\nprovider: anthropic\nmodel: no-longer-known\nsystem_prompt: Summarize text.\ntools: []\n';
    const draft: draftModule.ArtifactDraft = {
      kind: 'agent',
      content,
      slug: 'obsolete',
      reviewOnly: true,
      generated: true,
      routes: [],
      tools: [],
      notices: [],
    };
    const id = randomUUID();
    const digest = workflowSourceDigest(content);
    store.keep({ id, draft, digest });
    const unrelated = draftModule.makeStarterDraft({ home, cwd });
    port.setCurrent(unrelated);
    const acknowledge = () => {
      now += 1000;
      channel.ui.shown(channel.ui.getSnapshot());
      now += 1500;
    };
    const choose = async (label: string) => {
      await vi.waitFor(() =>
        expect(channel.ui.getSnapshot().options.map((item) => item.label)).toContain(label),
      );
      const snapshot = channel.ui.getSnapshot();
      const index = snapshot.options.findIndex((item) => item.label === label);
      for (let step = snapshot.selected; step < index; step++) {
        acknowledge();
        channel.ui.input('', down);
      }
      for (let step = snapshot.selected; step > index; step--) {
        acknowledge();
        channel.ui.input('', { ...none, upArrow: true });
      }
      acknowledge();
      channel.ui.input('', enter);
    };
    const selection = `agent · obsolete · ${id.slice(0, 8)}`;
    try {
      canSave = false;
      const planned = runAuthoringFlow(port, 'home', true, 'reopen-private');
      await choose(selection);
      await vi.waitFor(() =>
        expect(channel.ui.getSnapshot().options.map((item) => item.label)).toContain(
          'Revalidate and review',
        ),
      );
      expect(channel.ui.getSnapshot().options.map((item) => item.label)).not.toContain(
        'Discard kept draft',
      );
      await choose('Close');
      await planned;
      expect(store.list()).toHaveLength(1);

      canSave = true;
      const denied = runAuthoringFlow(port, 'home', true, 'reopen-private');
      await choose(selection);
      await choose('Discard kept draft');
      await vi.waitFor(() => expect(channel.ui.getSnapshot().kind).toBe('chord'));
      acknowledge();
      channel.ui.input('n', ctrl);
      expect(await denied).toEqual({ kind: 'closed' });
      expect(store.list()).toHaveLength(1);

      const discarded = runAuthoringFlow(port, 'home', true, 'reopen-private');
      await choose(selection);
      await choose('Discard kept draft');
      await vi.waitFor(() => expect(channel.ui.getSnapshot().kind).toBe('chord'));
      acknowledge();
      channel.ui.input('y', ctrl);
      await vi.waitFor(() => expect(store.list()).toHaveLength(0));
      await vi.waitFor(() =>
        expect(channel.ui.getSnapshot().message).toContain('Private draft discarded'),
      );
      acknowledge();
      channel.ui.input('', enter);
      await discarded;
      expect(port.current()).toBe(unrelated);

      store.keep({ id, draft, digest });
      port.setCurrent(draft, id);
      const matching = runAuthoringFlow(port, 'home', true, 'resume');
      await choose('Discard kept draft');
      await vi.waitFor(() => expect(channel.ui.getSnapshot().kind).toBe('chord'));
      acknowledge();
      channel.ui.input('y', ctrl);
      await vi.waitFor(() => expect(port.current()).toBeUndefined());
      await vi.waitFor(() =>
        expect(channel.ui.getSnapshot().message).toContain('Private draft discarded'),
      );
      acknowledge();
      channel.ui.input('', enter);
      await matching;
      expect(store.list()).toEqual([]);
    } finally {
      channel.ui.dispose();
    }
  });

  it('refuses stale kept selections before revalidation, and a reopened receipt cannot be kept after external discard', async () => {
    let now = 0;
    const channel = createNativePromptChannel({ now: () => now });
    channel.ui.bindVisibility((snapshot) => snapshot === channel.ui.getSnapshot());
    const port = createAuthoringPort({ cwd, home, ownerSessionId: 'session-stale' }, channel.flow);
    const store = port.privateStore;
    if (store === undefined) throw new Error('Missing fixture store');
    const draft: draftModule.ArtifactDraft = {
      ...draftModule.makeStarterDraft({ cwd, home }),
      generated: true,
      reviewOnly: true,
    };
    const id = randomUUID();
    const digest = workflowSourceDigest(draft.content);
    const receipt = { id, draft, digest };
    store.keep(receipt);
    const acknowledge = () => {
      now += 1000;
      channel.ui.shown(channel.ui.getSnapshot());
      now += 1500;
    };
    const enter = () => {
      acknowledge();
      channel.ui.input('', { ...none, return: true });
    };
    try {
      const stale = runAuthoringFlow(port, 'home', true, 'reopen-private');
      await vi.waitFor(() =>
        expect(channel.ui.getSnapshot().message).toContain('Choose a privately kept definition'),
      );
      enter();
      await vi.waitFor(() =>
        expect(channel.ui.getSnapshot().options.map((item) => item.label)).toContain(
          'Revalidate and review',
        ),
      );
      store.discard(id, digest);
      enter();
      await vi.waitFor(() =>
        expect(channel.ui.getSnapshot().message).toContain('Kept draft changed'),
      );
      expect(port.current()).toBeUndefined();
      enter();
      await stale;

      store.keep(receipt);
      const reopened = runAuthoringFlow(port, 'home', true, 'reopen-private');
      await vi.waitFor(() =>
        expect(channel.ui.getSnapshot().message).toContain('Choose a privately kept definition'),
      );
      enter();
      await vi.waitFor(() =>
        expect(channel.ui.getSnapshot().options.map((item) => item.label)).toContain(
          'Revalidate and review',
        ),
      );
      enter();
      await vi.waitFor(() =>
        expect(channel.ui.getSnapshot().options.map((item) => item.label)).toContain(
          'Discard kept draft',
        ),
      );
      expect(port.currentReceipt()).toBe(id);
      expect(port.currentIsKept()).toBe(true);
      expect(channel.ui.getSnapshot().options.map((item) => item.label)).toContain('Close');
      expect(channel.ui.getSnapshot().options.map((item) => item.label)).not.toContain(
        'Keep in memory and close',
      );
      store.discard(id, digest);
      expect(channel.ui.getSnapshot().options.map((item) => item.label)).not.toContain(
        'Keep privately',
      );
      acknowledge();
      channel.ui.input('', { ...none, escape: true });
      await reopened;
      expect(store.list()).toEqual([]);
    } finally {
      channel.ui.dispose();
    }
  });

  it('leaves older long session IDs usable without enabling private custody', () => {
    const channel = createNativePromptChannel();
    try {
      const port = createAuthoringPort(
        { cwd, home, ownerSessionId: 'x'.repeat(129) },
        channel.flow,
      );
      expect(port.privateStore).toBeUndefined();
      expect(port.current()).toBeUndefined();
    } finally {
      channel.ui.dispose();
    }
  });

  it('labels an unkept Plan draft as memory only', async () => {
    let now = 0;
    const channel = createNativePromptChannel({ now: () => now });
    channel.ui.bindVisibility((snapshot) => snapshot === channel.ui.getSnapshot());
    const port = createAuthoringPort(
      { cwd, home, ownerSessionId: 'plan-session', canSave: () => false },
      channel.flow,
    );
    const operation = runAuthoringFlow(port, 'home', false, 'starter');
    try {
      await vi.waitFor(() => {
        const labels = channel.ui.getSnapshot().options.map((item) => item.label);
        expect(labels).toContain('Keep in memory and close');
        expect(labels).not.toContain('Save to project');
        expect(labels).not.toContain('Keep privately');
      });
      now += 1000;
      channel.ui.shown(channel.ui.getSnapshot());
      now += 1500;
      channel.ui.input('', { ...none, escape: true });
      expect(await operation).toEqual({ kind: 'closed' });
      expect(port.current()).toBeDefined();
      expect(existsSync(join(home, '.relavium'))).toBe(false);
    } finally {
      channel.ui.dispose();
    }
  });

  it('requires Details again when a destination observation has a new identity', async () => {
    let now = 0;
    const channel = createNativePromptChannel({ now: () => now });
    channel.ui.bindVisibility((snapshot) => snapshot === channel.ui.getSnapshot());
    const port = createAuthoringPort({ cwd, home }, channel.flow);
    const parentIdentity = { path: '/fixture/catalog', dev: '1', ino: '2' };
    const reviewed: draftModule.DraftDestination = {
      path: `/fixture/catalog/${'a'.repeat(40)}.yaml`,
      display: `catalog/${'a'.repeat(40)}.yaml`,
      projectDirectory: '/fixture',
      rootIdentity: { path: '/fixture', dev: '1', ino: '3' },
      workspaceIdentity: { path: '/fixture', dev: '1', ino: '3' },
      parentIdentity,
    };
    const observe = vi.spyOn(draftModule, 'draftDestination').mockReturnValue(reviewed);
    const acknowledge = () => {
      now += 1000;
      channel.ui.shown(channel.ui.getSnapshot());
      now += 1500;
    };
    const select = async (label: string) => {
      await vi.waitFor(() => {
        const snapshot = channel.ui.getSnapshot();
        expect(snapshot.kind).toBe('select');
        expect(snapshot.options.map((option) => option.label)).toContain(label);
      });
      const snapshot = channel.ui.getSnapshot();
      const index = snapshot.options.findIndex((option) => option.label === label);
      for (let current = snapshot.selected; current < index; current++) {
        acknowledge();
        channel.ui.input('', down);
      }
      acknowledge();
      channel.ui.input('', enter);
    };
    const operation = runAuthoringFlow(port, 'home', false, 'starter');
    try {
      await select('Review destination to save');
      observe.mockReturnValue({ ...reviewed, parentIdentity: { ...parentIdentity, ino: '4' } });
      await select('Back to review');
      await vi.waitFor(() => {
        const labels = channel.ui.getSnapshot().options.map((option) => option.label);
        expect(labels).toContain('Review destination to save');
        expect(labels).not.toContain('Save to project');
      });
      await select('Review destination to save');
      await select('Back to review');
      await vi.waitFor(() => {
        expect(channel.ui.getSnapshot().options.map((option) => option.label)).toContain(
          'Save to project',
        );
      });
      await select('Keep draft and close');
      expect(await operation).toEqual({ kind: 'closed' });
    } finally {
      observe.mockRestore();
      channel.ui.dispose();
    }
  });

  it.each([
    ['starter', 'workflows', 'first-workflow.relavium.yaml'],
    ['agent-starter', 'agents', 'text-reviewer.agent.yaml'],
  ] as const)(
    'returns to review with the %s draft intact when the name becomes unavailable',
    async (choice, directory, filename) => {
      let now = 0;
      const channel = createNativePromptChannel({ now: () => now });
      channel.ui.bindVisibility((snapshot) => snapshot === channel.ui.getSnapshot());
      const port = createAuthoringPort(
        { cwd, home, route: () => ({ provider: 'openai', model: 'gpt-5.4-mini' }) },
        channel.flow,
      );
      const acknowledge = () => {
        now += 1000;
        channel.ui.shown(channel.ui.getSnapshot());
        now += 1500;
      };
      const operation = runAuthoringFlow(port, 'home', false, choice);
      try {
        await vi.waitFor(() => expect(channel.ui.getSnapshot().kind).toBe('select'));
        acknowledge();
        channel.ui.input('', down);
        acknowledge();
        channel.ui.input('', enter);
        await vi.waitFor(() => expect(channel.ui.getSnapshot().kind).toBe('chord'));
        const content = port.current()?.content;
        const catalog = join(cwd, '.relavium', directory);
        mkdirSync(catalog, { recursive: true });
        const target = join(catalog, filename);
        const other = '# written by a second process\n' + (content ?? '');
        writeFileSync(target, other);
        acknowledge();
        channel.ui.input('y', ctrl);
        await vi.waitFor(() => {
          const current = channel.ui.getSnapshot();
          expect(current.kind).toBe('select');
          expect(current.options.map((option) => option.label)).toContain('Rename draft');
          expect(current.note).toBe('Draft kept. No file was written.');
          expect(current.details.join(' ')).toContain('Rename draft');
          expect(JSON.stringify(current)).not.toContain('--force');
          expect(current.options.map((option) => option.label)).not.toContain('Save to project');
        });
        expect(port.current()?.content).toBe(content);
        expect(readFileSync(target, 'utf8')).toBe(other);
        channel.ui.input('', { ...none, escape: true });
        expect(await operation).toEqual({ kind: 'closed' });
      } finally {
        channel.ui.dispose();
      }
    },
  );

  it('keeps the draft on denial; a later visible save writes once and run stays separate', async () => {
    let now = 0;
    const channel = createNativePromptChannel({ now: () => now });
    channel.ui.bindVisibility((snapshot) => snapshot === channel.ui.getSnapshot());
    const launch = vi.fn(() => Promise.resolve('Started'));
    const port = createAuthoringPort({ cwd, home, launch }, channel.flow);
    const target = join(cwd, '.relavium', 'workflows', 'first-workflow.relavium.yaml');
    const acknowledge = () => {
      now += 1000;
      channel.ui.shown(channel.ui.getSnapshot());
      now += 1500;
    };
    const chooseSave = async () => {
      await vi.waitFor(() => expect(channel.ui.getSnapshot().kind).toBe('select'));
      acknowledge();
      channel.ui.input('', down);
      acknowledge();
      channel.ui.input('', enter);
      await vi.waitFor(() => expect(channel.ui.getSnapshot().kind).toBe('chord'));
      acknowledge();
    };
    const first = runAuthoringFlow(port, 'home', false, 'starter');
    await chooseSave();
    channel.ui.input('n', ctrl);
    expect(await first).toEqual({ kind: 'closed' });
    expect(existsSync(target)).toBe(false);
    const content = port.current()?.content;
    expect(content).toContain('first-workflow');
    const second = runAuthoringFlow(port, 'home', false, 'resume');
    await chooseSave();
    channel.ui.input('y', ctrl);
    await vi.waitFor(() => expect(existsSync(target)).toBe(true));
    await vi.waitFor(() => expect(channel.ui.getSnapshot().kind).toBe('select'));
    expect(launch).not.toHaveBeenCalled();
    expect(readFileSync(target, 'utf8')).toBe(content);
    acknowledge();
    channel.ui.input('', down);
    acknowledge();
    channel.ui.input('', enter);
    expect((await second).kind).toBe('saved');
    expect(launch).toHaveBeenCalledTimes(1);
    expect(port.current()).toBeUndefined();
    channel.ui.dispose();
  });
});
