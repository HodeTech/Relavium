/**
 * The loading echo of a chat that starts with no typed message ([ADR-0140](../../../../../docs/decisions/0140-management-browsers-the-run-drill-down-and-the-durable-run-detail.md)
 * §3, MVP-8 step 5; the agent's detail is the `/agents` popup since MVP-11 unit 8): `[c] chat` on an agent's detail builds a chat bound to that agent, and while it builds the Home says so without echoing a
 * message nobody typed (no bare `>`). A typed first message is still echoed as before. The controller is real, its build never settles, and
 * the view is the mounted `RootApp`.
 */
import { cleanup, render } from 'ink-testing-library';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildAgentsModel, type AgentsModelItem } from '../../history/agents-model.js';
import type { HomeSnapshot } from '../../home/home-store.js';
import type { HomePopupKind, HomePopupsPort } from '../../popups/home-port.js';
import { RootApp } from './home-app.js';
import { createHomeController, type HomeChatSession } from './home-controller.js';
import { settleFrames, waitFor } from './harness-util.js';

afterEach(cleanup);

const EMPTY: HomeSnapshot = {
  failedRuns: [],
  recentSessions: [],
  recentRuns: [],
  recentAgents: [],
  unreadableRuns: [],
  totals: { attention: 0, sessions: 0, runs: 0 },
  isEmpty: true,
};

const ITEMS: readonly AgentsModelItem[] = [
  {
    entry: {
      slug: 'reviewer',
      name: 'Code Reviewer',
      path: '.relavium/agents/reviewer.agent.yaml',
      valid: true,
    },
    agent: {
      model: 'claude-opus-4-8',
      provider: 'anthropic',
      system_prompt: 'You review code.',
      tools: ['read_file'],
    },
  },
];

function mount() {
  /** What the Home asked its popup host to open: the popup is the host's, and its `[c] chat` is a request the Home carries out. */
  const opened: { readonly kind: HomePopupKind; readonly port: HomePopupsPort }[] = [];
  const controller = createHomeController({
    openHomePopup: (request) => {
      opened.push(request);
    },
    startChat: () => new Promise<HomeChatSession>(() => {}),
    homeStore: { read: () => EMPTY },
    agents: {
      read: () => ({
        model: buildAgentsModel(ITEMS),
        slugOf: (index) => ITEMS[index]?.entry.slug,
        pathOf: (index) => ITEMS[index]?.entry.path,
        definitionOf: (index) => {
          const item = ITEMS[index];
          return item?.agent === undefined ? undefined : { id: item.entry.slug, ...item.agent };
        },
      }),
    },
    schedule: () => () => {},
    onExit: vi.fn(),
    onError: vi.fn(),
  });
  const harness = render(
    <RootApp
      controller={controller}
      nowMs={() => 0}
      color={false}
      getSize={() => ({ cols: 100, rows: 30 })}
      subscribeResize={() => () => {}}
    />,
  );
  return { controller, harness, opened };
}

describe('the loading echo', () => {
  it('draws no bare `>` for a chat that starts with no typed message, and says it is starting', async () => {
    const { controller, harness, opened } = mount();
    await settleFrames();
    for (const ch of '/agents') controller.handleKey(ch, {});
    controller.handleKey('', { return: true });
    expect(opened.map((request) => request.kind)).toEqual(['agents']);
    // `[c] chat` on the detail of the only agent: the popup hands the Home the catalog's path and the definition it drew, through the port the
    // Home built for it (the popup session's own `agents.chat({ path, listed })`).
    const agents = opened[0]?.port.agents;
    const read = agents?.read();
    const path = read?.pathOf(0);
    const listed = read?.definitionOf(0);
    if (agents === undefined || path === undefined || listed === undefined)
      throw new Error('the Home gave the agents popup no agent to chat with');
    agents.chat({ path, listed });
    await waitFor(() => controller.getSnapshot().mode === 'loading');
    await waitFor(() => (harness.lastFrame() ?? '').includes('Starting chat...'));
    const lines = (harness.lastFrame() ?? '').split('\n').map((line) => line.trim());
    expect(lines, 'the loading echo is on screen').toContain(
      'Starting chat... | [Ctrl+C] exits Relavium',
    );
    expect(lines, 'and nothing was typed, so nothing is echoed').not.toContain('>');
  });

  it('still echoes the message that starts a chat when one was typed', async () => {
    const { controller, harness } = mount();
    await settleFrames();
    for (const ch of 'hello') controller.handleKey(ch, {});
    controller.handleKey('', { return: true });
    await waitFor(() => controller.getSnapshot().mode === 'loading');
    await waitFor(() => (harness.lastFrame() ?? '').includes('Starting chat...'));
    expect((harness.lastFrame() ?? '').split('\n').map((line) => line.trim())).toContain('> hello');
  });
});
