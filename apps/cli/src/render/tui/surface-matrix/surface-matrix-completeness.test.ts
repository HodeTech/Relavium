import '../force-color.js';
import { createElement } from 'react';
import { RunApp } from '../RunApp.js';
import { createRunStore } from '../run-store.js';
import { mountInk } from './mount.js';
import { checkProperties } from './properties.js';
import { describe, expect, it } from 'vitest';

import { commandsOf, placementOf } from '../../../commands/repl-commands.js';
import { ALL_SURFACES } from './all-surfaces.js';
import { homeEntry, chatEntry, DRIVER_ENTRIES, PRODUCT_SURFACES } from './product-surfaces.js';
import { BELOW_FLOOR, cellsOf, variantName } from './variants.js';
import { knownFailuresOf } from './registry.js';

// RunApp subscribes directly to a store and has no keyboard. Exercise its
// standalone lifecycle here, separately from the interactive Home run view.
const liveRun = 'run-app.live';
it.each(
  [...cellsOf(undefined), { renderer: 'inline' as const, color: false, size: BELOW_FLOOR }].map(
    (variant) => ({ variant, name: variantName(variant) }),
  ),
)(liveRun + ' $name', async ({ variant }) => {
  const store = createRunStore(variant.color);
  const mount = mountInk(createElement(RunApp, { store }), variant);
  try {
    await mount.settle();
    const runId = '11111111-0000-4000-8000-000000000001';
    const event = { runId, timestamp: '2026-12-18T00:00:00.000Z' };
    store.apply({
      ...event,
      sequenceNumber: 1,
      type: 'run:started',
      workflowId: '00000000-0000-4000-8000-000000000001',
      inputs: {},
      executionMode: 'local',
    });
    store.apply({
      ...event,
      sequenceNumber: 2,
      type: 'node:started',
      nodeId: 'writer',
      nodeType: 'agent',
    });
    await mount.settle();
    expect(mount.frame().join('\n')).toMatch(/running +writer/u);
    store.apply({
      ...event,
      sequenceNumber: 3,
      type: 'agent:token',
      nodeId: 'writer',
      model: 'local',
      token: 'first live token',
    });
    store.tick();
    await mount.settle();
    const lines = mount.frame();
    expect(lines.join('\n')).toContain('first live token');
    expect(checkProperties({ variant, lines, raw: mount.raw() }, {})).toEqual([]);
  } finally {
    mount.unmount();
  }
});

// Keep these obligations independent of both inventories. Removing a row and its
// fixture together must still leave a failing test for a promised state.
const REQUIRED_NON_COMMAND_SURFACES = [
  'run-app.live',
  ...[
    'agents-detail',
    'agents-empty',
    'agents-unreadable',
    'budget-card',
    'doctor-detail',
    'doctor-done',
    'doctor-empty',
    'doctor-error',
    'doctor-line',
    'doctor-running',
    'empty-keyed',
    'empty-keyless',
    'empty-title',
    'exit-guard',
    'export-card',
    'export-done',
    'export-done-failed',
    'first-run-setup',
    'gate-card',
    'gate-card-list',
    'import-done',
    'import-done-failed',
    'import-path',
    'init-done',
    'init-done-failed',
    'init-refused',
    'loading',
    'mcp-consent-card',
    'mention',
    'mode-confirm',
    'mode-done',
    'native-env-consent',
    'native-failed-check-card',
    'native-key-step',
    'native-keychain-card',
    'native-popup-busy',
    'native-popup-chord',
    'native-popup-done',
    'native-popup-password',
    'native-popup-picker',
    'native-popup-select',
    'native-popup-text',
    'node-detail',
    'notice',
    'palette',
    'populated-parked-run',
    'popup',
    'popup-populated',
    'popup-selected-row',
    'pricing-done',
    'pricing-done-failed',
    'pricing-rates',
    'provider-done',
    'provider-done-failed',
    'provider-first-run',
    'resume-restore',
    'run-detail',
    'run-launch-secret',
    'run-launch-stacked',
    'run-view',
    'settings-models-apply',
    'strip-focus',
    'strip-focus-parked',
    'tab-active',
    'tab-history',
    'tab-history-here',
    'unreadable-run-card',
    'work-mention',
    'work-palette',
    'work-prompt',
    'workflows-detail',
    'workflows-detail-empty',
    'workflows-detail-long',
    'workflows-detail-long-mid',
    'workflows-detail-run',
    'workflows-empty',
    'workflows-overflow',
    'workflows-unreadable',
  ].map((name) => 'home.' + name),
  ...[
    'approval-command',
    'approval-file-edit',
    'attachment',
    'continue-checkpoint',
    'details-view',
    'dock',
    'doctor-done',
    'doctor-line',
    'full-view',
    'idle',
    'instruction-consent',
    'mention',
    'mode-confirm',
    'mode-done',
    'model-review',
    'palette',
    'permissions-armed',
    'permissions-empty',
    'popup',
    'popup-rich',
    'project-review',
    'question-card',
    'queue',
    'reasoning-panel',
    'report-cost-done',
    'report-cost-error',
    'report-cost-held',
    'report-cost-loading',
    'report-cost-release',
    'report-workflows-empty',
    'report-workflows-error',
    'report-workflows-loading',
    'reverse-search',
    'running-turn',
    'settings-effect',
    'settings-form',
    'settings-mode-use',
    'settings-models-apply',
    'web-review',
  ].flatMap((name) => ['chat.' + name, 'standalone-chat.' + name]),
];

function requireStateMounts(mounts: readonly string[]) {
  const ids = new Set(mounts);
  for (const id of REQUIRED_NON_COMMAND_SURFACES) {
    if (!ids.has(id)) throw new Error('Missing state ' + id);
  }
}

// Witness names follow the command, with these host-specific exceptions.
// This reverse lookup is deliberately separate from the command registry.
const aliases: Readonly<Record<string, string>> = {
  'native-provider-list': 'providers',
  'settings-operator': 'settings',
  'resume-picker': 'resume',
  'run-launch': 'run',
  'mode-flow': 'mode',
  'permissions-popup': 'permissions',
  'doctor-checks': 'doctor',
  'export-confirm': 'export',
};

function requireWitnesses(
  host: string,
  witnesses: Readonly<Record<string, string>>,
  mounts: readonly string[],
) {
  const seen = new Set<string>();
  for (const [name, witness] of Object.entries(witnesses)) {
    const id = host + '.' + witness;
    if (seen.has(id) || mounts.filter((entry) => entry === id).length !== 1)
      throw new Error('Expected one witness and mount for ' + id);
    seen.add(id);
    const command =
      aliases[witness] ??
      witness.replace(/^(?:report|settings)-/u, '').replace(/-(?:card|list)$/u, '');
    if (name !== command) throw new Error('Incorrect witness for /' + name + ': ' + id);
  }
}

describe('the surface matrix is complete', () => {
  const productIds = PRODUCT_SURFACES.map((surface) => surface.id);
  const registered = [
    ...ALL_SURFACES.map((surface) => surface.id),
    ...DRIVER_ENTRIES.map(({ id }) => id),
    liveRun,
  ];

  it('names every surface of the product once', () => {
    expect(productIds.length, 'no duplicate row').toBe(new Set(productIds).size);
    expect(registered.length, 'no duplicate registration').toBe(new Set(registered).size);
  });

  it('mounts exactly the product inventory', () => {
    expect([...registered].sort()).toEqual([...productIds].sort());
    requireStateMounts(registered);
  });

  it('rejects lost states, swapped commands and duplicate witnesses or mounts', () => {
    expect(() => requireStateMounts(registered.filter((id) => id !== 'chat.model-review'))).toThrow(
      'Missing state chat.model-review',
    );
    expect(() =>
      requireWitnesses('chat', { cost: 'report-agent', agent: 'report-cost' }, registered),
    ).toThrow('Incorrect witness for /cost');
    expect(() =>
      requireWitnesses('chat', { cost: 'report-cost', agent: 'report-cost' }, registered),
    ).toThrow('Expected one witness');
    expect(() =>
      requireWitnesses('chat', { cost: 'report-cost' }, [...registered, 'chat.report-cost']),
    ).toThrow('Expected one witness');
  });

  it('every entry names its exit key and a landmark, and its id begins with its host', () => {
    for (const entry of ALL_SURFACES) {
      expect(entry.id.startsWith(`${entry.host}.`), entry.id).toBe(true);
      expect(entry.exitKey, entry.id).not.toBe('');
      expect(cellsOf(entry.variants).length, entry.id).toBeGreaterThan(0);
      expect(String(entry.landmark), entry.id).not.toBe('');
    }
  });

  it('every known failure says what is wrong and who owns it', () => {
    for (const entry of ALL_SURFACES) {
      for (const failure of knownFailuresOf(entry)) {
        expect(failure.reason.length, `${entry.id}: ${failure.property}`).toBeGreaterThan(30);
      }
    }
  });
});

const chatInstant = [
  'thinking',
  'remember',
  'trim',
  'compact',
  'copy',
  'copy-last',
  'edit',
  'scrollback',
  'cancel',
];

it.each(['home', 'home-chat', 'standalone-chat'] as const)(
  'has a mounted witness for every popup placement on %s',
  (surface) => {
    const host = surface === 'home-chat' ? 'chat' : surface;
    const witnesses =
      surface === 'home'
        ? homeEntry
        : surface === 'home-chat'
          ? { ...chatEntry, resume: 'resume' }
          : chatEntry;
    const instant = ['clear', 'exit'];
    if (surface !== 'home') {
      instant.push(...chatInstant);
    }
    const commands = commandsOf(surface);
    const placed = (kind: string) =>
      commands
        .filter(({ name }) => placementOf(name, surface)?.surface === kind)
        .map(({ name }) => name)
        .sort();
    expect(placed('instant')).toEqual(instant.sort());
    expect(placed('popup')).toEqual(Object.keys(witnesses).sort());
    expect(commands).toHaveLength(instant.length + Object.keys(witnesses).length);
    requireWitnesses(
      host,
      witnesses,
      [...ALL_SURFACES, ...DRIVER_ENTRIES].map(({ id }) => id),
    );
  },
);
