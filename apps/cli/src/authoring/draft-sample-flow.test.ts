import '../render/tui/force-color.js';
import { waitForAuthoringPrompt } from './prompt.test-support.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Key } from 'ink';
import { createNativePromptChannel } from '../render/tui/native-prompt-channel.js';
import {
  createAuthoringPort,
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
import type { ArtifactDraft } from './draft.js';
import * as sampleBackend from './draft-sample.js';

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
const draft: ArtifactDraft = {
  kind: 'agent',
  slug: 'text-summary',
  content: JSON.stringify({
    id: 'text-summary',
    provider: 'anthropic',
    model: 'selected-model',
    system_prompt: 'Summarize text.',
    tools: [],
  }),
  generated: true,
  reviewOnly: true,
  tools: [],
  routes: ['anthropic / selected-model'],
  notices: [],
};

function fixture() {
  let now = 0;
  let writable = true;
  const channel = createNativePromptChannel({ now: () => now });
  channel.ui.bindVisibility((snapshot) => snapshot === channel.ui.getSnapshot());
  const port = createAuthoringPort(
    { cwd: '/unused-project', home: '/unused-home', canSave: () => writable },
    channel.flow,
  );
  port.setCurrent(draft);
  const testable = vi
    .spyOn(sampleBackend, 'canTestDraft')
    .mockImplementation(
      (candidate, opts) => candidate.kind === 'agent' && opts.canSave?.() === true,
    );
  const test = vi.spyOn(sampleBackend, 'testDraftOnText').mockResolvedValue({
    kind: 'completed',
    text: 'First line\nSecond line\nThird line\nFourth line\nFifth line',
    usage: { input: 12, output: 9 },
  });
  const acknowledge = () => {
    now += 1500;
    channel.ui.shown(channel.ui.getSnapshot());
    now += 2500;
  };
  const press = (text: string, key: Key) => {
    acknowledge();
    channel.ui.input(text, key);
  };
  return {
    channel,
    port,
    test,
    testable,
    setPlan: () => {
      writable = false;
    },
    press,
    settle: async (kind: string) => {
      await vi.waitFor(() => expect(channel.ui.getSnapshot().kind).toBe(kind));
    },
  };
}

afterEach(() => vi.restoreAllMocks());

describe('private reviewed agent sample confirmation', () => {
  it('binds exact multiline text, waits for chord, and pages display-only output', async () => {
    const f = fixture();
    const sample = '  first line\nsecond line  ';
    const operation = runDraftSampleFlow(f.port, sample);
    try {
      await f.settle('select');
      expect(f.channel.ui.getSnapshot().message).toContain('Review exact guidance and sample');
      const reviewed: string[] = [];
      while (f.channel.ui.getSnapshot().kind === 'select') {
        const frame = f.channel.ui.getSnapshot();
        reviewed.push(...frame.details);
        f.press('', { ...none, return: true });
        await vi.waitFor(() => {
          const current = f.channel.ui.getSnapshot();
          expect(['select', 'chord']).toContain(current.kind);
          expect(current.message).not.toBe(frame.message);
        });
      }
      expect(reviewed.join(' ')).toContain('Summarize text.');
      expect(reviewed.join(' ')).toContain('first line');
      // The second line ends in two significant spaces; the exact-review
      // representation is labelled as code points rather than trimming them.
      expect(reviewed.join(' ')).toContain('U+73 U+65 U+63 U+6F U+6E U+64');
      expect(reviewed.join(' ')).toContain('U+20 U+20');
      await f.settle('chord');
      expect(f.test).not.toHaveBeenCalled();
      expect(f.channel.ui.getSnapshot().details.join(' ')).toContain('tools: none');
      f.press('', { ...none, return: true });
      expect(f.test).not.toHaveBeenCalled();
      f.press('y', { ...none, ctrl: true });
      await f.settle('select');
      expect(f.test).toHaveBeenCalledExactlyOnceWith(
        draft,
        sample,
        f.port.options,
        expect.any(AbortSignal),
      );
      expect(f.channel.ui.getSnapshot().message).toContain('Sample result · 1/2');
      expect(f.channel.ui.getSnapshot().details).toContain('First line');
      f.press('', { ...none, return: true });
      await vi.waitFor(() =>
        expect(f.channel.ui.getSnapshot().message).toContain('Sample result · 2/2'),
      );
      expect(f.channel.ui.getSnapshot().details).toContain('Fifth line');
      f.press('', { ...none, escape: true });
      await operation;
      expect(f.port.current()).toBe(draft);
    } finally {
      f.channel.ui.dispose();
    }
  });

  it.each(['denied', 'changed', 'plan'] as const)(
    'never invokes the sample test when the confirmation is %s',
    async (scenario) => {
      const f = fixture();
      const operation = runDraftSampleFlow(f.port, 'text');
      try {
        await f.settle('chord');
        if (scenario === 'denied') f.press('n', { ...none, ctrl: true });
        else {
          if (scenario === 'changed') f.port.setCurrent({ ...draft, slug: 'replacement' });
          else f.setPlan();
          f.press('y', { ...none, ctrl: true });
          await f.settle('select');
          expect(f.channel.ui.getSnapshot().message).toContain('unavailable');
          f.press('', { ...none, return: true });
        }
        await operation;
        expect(f.test).not.toHaveBeenCalled();
      } finally {
        f.channel.ui.dispose();
      }
    },
  );

  it('offers the review action with a one-line sample field and returns to review on denial', async () => {
    const f = fixture();
    const operation = runAuthoringFlow(f.port, 'chat', true, 'resume');
    try {
      await f.settle('select');
      expect(f.channel.ui.getSnapshot().options.map(({ label }) => label)).toContain(
        'Test reviewed agent on text',
      );
      f.press('', { ...none, downArrow: true });
      f.press('', { ...none, return: true });
      await f.settle('text');
      expect(f.channel.ui.getSnapshot().message).toContain('one line');
      f.channel.ui.paste('a safe sample');
      f.press('', { ...none, return: true });
      await f.settle('chord');
      f.press('n', { ...none, ctrl: true });
      await f.settle('select');
      expect(f.channel.ui.getSnapshot().message).toContain('validated YAML');
      f.press('', { ...none, escape: true });
      await operation;
      expect(f.test).not.toHaveBeenCalled();
      expect(f.port.current()).toBe(draft);
    } finally {
      f.channel.ui.dispose();
    }
  });

  it.each(['composer', 'review'] as const)(
    '%s does not swallow an unexpected backend fault racing cancellation',
    async (entry) => {
      const f = fixture();
      const fault = new Error('unexpected accounting failure');
      let fail: (() => void) | undefined;
      f.test.mockImplementation(
        () =>
          new Promise((_resolve, reject) => {
            fail = () => reject(fault);
          }),
      );
      const operation =
        entry === 'composer'
          ? runDraftSampleFlow(f.port, 'sample')
          : runAuthoringFlow(f.port, 'chat', true, 'resume');
      const rejection = expect(operation).rejects.toBe(fault);
      try {
        if (entry === 'review') {
          await f.settle('select');
          f.press('', { ...none, downArrow: true });
          f.press('', { ...none, return: true });
          await f.settle('text');
          f.channel.ui.paste('sample');
          f.press('', { ...none, return: true });
        }
        await f.settle('chord');
        f.press('y', { ...none, ctrl: true });
        await f.settle('busy');
        await vi.waitFor(() => expect(f.test).toHaveBeenCalledOnce());
        f.press('', { ...none, escape: true });
        fail?.();
        await rejection;
        expect(f.port.current()).toBe(draft);
      } finally {
        fail?.();
        f.channel.ui.dispose();
      }
    },
  );

  it('joins a cancelled in-flight sample and ignores its late result', async () => {
    const f = fixture();
    let finish: (() => void) | undefined;
    let observedSignal: AbortSignal | undefined;
    f.test.mockImplementation((_draft, _sample, _options, signal) => {
      observedSignal = signal;
      return new Promise((resolve) => {
        finish = () =>
          resolve({
            kind: 'completed',
            text: 'Late result must not be displayed',
            usage: { input: 1, output: 1 },
          });
      });
    });
    const operation = runDraftSampleFlow(f.port, 'sample');
    let settled = false;
    void operation.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      },
    );
    try {
      await f.settle('chord');
      f.press('y', { ...none, ctrl: true });
      await f.settle('busy');
      await vi.waitFor(() => expect(f.test).toHaveBeenCalledOnce());
      f.press('', { ...none, escape: true });
      expect(observedSignal?.aborted).toBe(true);
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(settled).toBe(false);
      finish?.();
      await operation;
      expect(f.channel.ui.getSnapshot().active).toBe(false);
      expect(f.port.current()).toBe(draft);
    } finally {
      finish?.();
      f.channel.ui.dispose();
    }
  });
});

it.each(['home-chat', 'standalone'] as const)(
  '%s displays the sample confirmation and isolated result at 80×24',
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
          message === 'test draft: a sample'
            ? runDraftSampleFlow(port, 'a sample')
            : Promise.resolve(),
      };
      const variant = { renderer: 'alt', color: false, size: { cols: 80, rows: 24 } } as const;
      mount =
        host === 'home-chat'
          ? await mountHostedChat(variant, setup)
          : mountStandaloneChat(variant, setup);
      const m = mount;
      await m.typeLine('test draft: a sample');
      await vi.waitFor(() => expect(m.text()).toContain('Test this reviewed agent'), {
        timeout: 5000,
      });
      expect(m.text()).toContain('tools: none');
      expect(m.text()).toContain('a sample');
      expect(m.text()).toContain('No agent/workflow run or save');
      expect(f.test).not.toHaveBeenCalled();
      // Wait for the native chord's real dwell guard.
      await waitForAuthoringPrompt(m);
      m.key(KEYS.ctrlY);
      await vi.waitFor(() => expect(m.text()).toContain('First line'), { timeout: 5000 });
      expect(m.text()).toContain('Tokens: 12 in');
      expect(
        m.store.getSnapshot().state.transcript.every((row) => !row.text.includes('First line')),
      ).toBe(true);
      await waitForAuthoringPrompt(m, true);
      m.key(KEYS.escape);
      await vi.waitFor(() => expect(m.channel?.ui.getSnapshot().active).toBe(false));
      expect(port.current()).toBe(draft);
    } finally {
      mount?.unmount();
      f.channel.ui.dispose();
    }
  },
  15_000,
);
