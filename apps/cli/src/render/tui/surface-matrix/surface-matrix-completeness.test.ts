import '../force-color.js';
import { createElement } from 'react';
import { RunApp } from '../RunApp.js';
import { createRunStore } from '../run-store.js';
import { mountInk } from './mount.js';
import { checkProperties } from './properties.js';
import { describe, expect, it } from 'vitest';

import { commandsOf, placementOf } from '../../../commands/repl-commands.js';
import { ALL_SURFACES } from './all-surfaces.js';
import {
  homeEntry,
  chatEntry,
  popupGaps,
  NOT_COVERED_YET,
  PRODUCT_SURFACES,
} from './product-surfaces.js';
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

/**
 * The matrix is only a safety net if nothing slips past it. Every surface of the product (the hand-kept table) is mounted by the matrix or
 * is on the shrinking `NOT_COVERED_YET` list with the seam it lacks; a surface that is neither fails here, and so does one that is both, so
 * the list cannot keep a surface that is now covered. A later step registers its surfaces in the same commit that adds them.
 */
describe('the surface matrix is complete', () => {
  const productIds = PRODUCT_SURFACES.map((surface) => surface.id);
  const registered = [...ALL_SURFACES.map((surface) => surface.id), liveRun];
  const listed = Object.keys(NOT_COVERED_YET);

  it('names every surface of the product once', () => {
    expect(productIds.length, 'no duplicate row').toBe(new Set(productIds).size);
    expect(registered.length, 'no duplicate registration').toBe(new Set(registered).size);
  });

  it('every row of the product is mounted or listed with its reason', () => {
    const neither = productIds.filter((id) => !registered.includes(id) && !listed.includes(id));
    expect(neither, 'surfaces that are neither registered nor in NOT_COVERED_YET').toEqual([]);
  });

  it('a surface that is mounted is not still on the list of those that are not', () => {
    const both = registered.filter((id) => listed.includes(id));
    expect(both, 'registered AND listed as not covered: remove it from NOT_COVERED_YET').toEqual(
      [],
    );
  });

  it('nothing is registered or listed that the product table does not name', () => {
    expect(registered.filter((id) => !productIds.includes(id))).toEqual([]);
    expect(listed.filter((id) => !productIds.includes(id))).toEqual([]);
  });

  it('every reason says which seam is missing', () => {
    for (const [id, { owner, reason }] of Object.entries(NOT_COVERED_YET)) {
      expect(owner.trim().length, id).toBeGreaterThan(0);
      expect(reason.length, id).toBeGreaterThan(30);
    }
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
  'accounts for each / command on %s, including unmounted popups',
  (surface) => {
    const host = surface === 'home-chat' ? 'chat' : surface;
    const witnesses = surface === 'home' ? homeEntry : chatEntry;
    const gaps = Object.keys(popupGaps[surface]);
    for (const [command, gap] of Object.entries(popupGaps[surface])) {
      expect(gap.owner.trim().length, command).toBeGreaterThan(0);
      expect(gap.reason.trim().length, command).toBeGreaterThan(30);
      expect(
        ALL_SURFACES.some(({ id }) => id === host + '.' + command),
        'Remove stale gap for /' + command,
      ).toBe(false);
    }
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
    expect(placed('popup')).toEqual([...Object.keys(witnesses), ...gaps].sort());
    expect(commands.length).toBe(instant.length + gaps.length + Object.keys(witnesses).length);
    const registered = new Set(ALL_SURFACES.map(({ id }) => id));
    for (const [name, witness] of Object.entries(witnesses)) {
      expect(registered.has(`${host}.${witness}`), name + ' → ' + witness).toBe(true);
    }
  },
);
