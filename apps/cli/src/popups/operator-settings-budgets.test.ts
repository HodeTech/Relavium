import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { driverSources } from '../delegation/driver-limits.js';
import { createStartingModeRuntime } from '../chat/starting-mode.js';
import { loadResolvedConfig } from '../config/load.js';
import { mountHostedChat, mountStandaloneChat } from '../render/tui/surface-matrix/chat-host.js';
import { createOperatorSettingsPort } from './operator-settings-port.js';

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'relavium-budget-settings-'));
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

for (const renderer of ['alt', 'inline'] as const) {
  it.each(['home-chat', 'standalone-chat'] as const)(
    'distinguishes active and saved budgets in ' + renderer + ' at 80×24 on %s',
    async (surface) => {
      const cwd = join(home, 'project');
      mkdirSync(join(cwd, '.relavium'), { recursive: true });
      mkdirSync(join(home, '.relavium'));
      writeFileSync(
        join(home, '.relavium', 'config.toml'),
        '[preferences]\nchat_max_total_tokens = 20000\ndelegation_child_max_total_tokens = 8000\n',
      );
      writeFileSync(join(cwd, '.relavium', 'project.toml'), '[chat]\nmax_total_tokens = 10000\n');
      writeFileSync(
        join(cwd, '.relavium', 'workspace.toml'),
        '[chat]\ndelegation_child_max_total_tokens = 4000\nmax_cost_microcents = 1\n',
      );
      const runtime = createStartingModeRuntime(loadResolvedConfig({ cwd, home }), true);
      const operator = {
        ...createOperatorSettingsPort(runtime, cwd, { configPath: undefined }, () => {}),
        activeBudgets: {
          chat_max_cost_microcents: 100000000,
          delegation_child_max_total_tokens: 5000,
          delegation_child_max_cost_microcents: undefined,
        },
        activeCostWarn: true,
      };
      const settings = { surface, operator, announce: () => {} };
      const variant = { renderer, color: false, size: { cols: 80, rows: 24 } };
      const view =
        surface === 'home-chat'
          ? await mountHostedChat(variant, { settings })
          : mountStandaloneChat(variant, { settings });
      try {
        await view.settle();
        await view.typeLine('/settings delegation');
        // The popup is dynamically imported on a cold first opening. Wait for its actual frame.
        await vi.waitFor(() => expect(view.text()).toContain('Chat token budget'), {
          timeout: 5000,
        });
        await view.settle();
        expect(view.text()).toContain('20,000');
        expect(view.text()).toContain('Next user turn: 10,000 (Project)');
        expect(view.text()).toContain('queued messages');
        view.skip(1000);
        view.key('\x1b[B');
        await view.until(() => view.text().includes('This chat: 5,000'), 5000);
        await view.settle();
        expect(view.text()).toContain('This chat: 5,000');
        expect(view.text()).toContain('On reload: 4,000 (Workspace)');
        expect(view.text()).toContain('Reset: 4,000 (Workspace)');
        view.key('\x1b[B');
        await view.until(() => view.text().includes('This chat: $1.0000'), 5000);
        await view.settle();
        expect(view.text()).toContain('warn only');
        expect(view.text()).toContain('On reload: $0.00000001 (Workspace)');
        view.skip(1000);
        view.key('\r');
        await view.until(() => view.text().includes('0 = Off'), 5000);
        await view.settle();
        expect(view.text()).toContain('On reload: $0.00000001 (Workspace)');
        view.skip(1000);
        view.key('2');
        await view.settle();
        view.skip(1000);
        view.key('\r');
        await view.until(() => view.text().includes('Effective here'), 5000);
        await view.settle();
        expect(view.text()).toContain('Effective here: $0.00000001 (Workspace)');
        expect(view.text()).toContain('model switch or Refresh tools');
        expect(view.text()).toContain('Ctrl+Y');
        expect(operator.load().globalConfig?.preferences?.chat_max_cost_microcents).toBeUndefined();
        expect(view.submitted).toEqual([]);
      } finally {
        view.unmount();
      }
    },
  );

  it.each(['home-chat', 'standalone-chat'] as const)(
    'shows the applied worker ceiling in ' + renderer + ' at 80×24 on %s',
    async (surface) => {
      const cwd = join(home, 'project');
      mkdirSync(join(cwd, '.relavium'), { recursive: true });
      writeFileSync(
        join(cwd, '.relavium', 'project.toml'),
        '[chat]\ndelegation_max_active = 100\n',
      );
      const runtime = createStartingModeRuntime(loadResolvedConfig({ cwd, home }), true);
      const operator = {
        ...createOperatorSettingsPort(runtime, cwd, { configPath: undefined }, () => {}),
        activeSources: driverSources({
          globalConfig: { preferences: { delegation_max_active: 8 } },
        }),
        activeMaxWorkers: 8,
      };
      const settings = { surface, operator, announce: () => {} };
      const variant = { renderer, color: false, size: { cols: 80, rows: 24 } };
      const view =
        surface === 'home-chat'
          ? await mountHostedChat(variant, { settings })
          : mountStandaloneChat(variant, { settings });
      try {
        await view.settle();
        await view.typeLine('/settings delegation');
        await vi.waitFor(() => expect(view.text()).toContain('Chat token budget'), {
          timeout: 5000,
        });
        await view.settle();
        for (let n = 0; n < 4; n++) {
          view.skip(1000);
          view.key('\x1b[B');
          await view.settle();
        }
        expect(view.text()).toContain('This chat: 8 (Operator)');
        expect(view.text()).toContain('On reload: 20 (Project 100 · Default 20)');
        view.skip(1000);
        view.key('\r');
        await view.settle();
        expect(view.text()).toContain('On reload: 20 (Project 100 · Default 20)');
        expect(view.submitted).toEqual([]);
      } finally {
        view.unmount();
      }
    },
  );
}
