import { describe, expect, it } from 'vitest';

import { commandsOf, placementOf } from '../../../commands/repl-commands.js';
import { ALL_SURFACES } from './all-surfaces.js';
import { NOT_COVERED_YET, PRODUCT_SURFACES } from './product-surfaces.js';
import { knownFailuresOf } from './registry.js';

/**
 * The matrix is only a safety net if nothing slips past it. Every surface of the product (the hand-kept table) is mounted by the matrix or
 * is on the shrinking `NOT_COVERED_YET` list with the seam it lacks; a surface that is neither fails here, and so does one that is both, so
 * the list cannot keep a surface that is now covered. A later step registers its surfaces in the same commit that adds them.
 */
describe('the surface matrix is complete', () => {
  const productIds = PRODUCT_SURFACES.map((surface) => surface.id);
  const registered = ALL_SURFACES.map((surface) => surface.id);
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
    for (const [id, reason] of Object.entries(NOT_COVERED_YET)) {
      expect(reason.length, id).toBeGreaterThan(30);
    }
  });

  it('every entry names its exit key and a landmark, and its id begins with its host', () => {
    for (const entry of ALL_SURFACES) {
      expect(entry.id.startsWith(`${entry.host}.`), entry.id).toBe(true);
      expect(entry.exitKey, entry.id).not.toBe('');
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

// A popup placement is an entry point. A mounted state under it is a witness,
// not a claim that the matrix exercises the whole flow or its dispatcher.
const homeEntry = {
  resume: 'resume-picker',
  run: 'run-launch',
  workflows: 'workflows-list',
  agents: 'agents-list',
  providers: 'native-provider-list',
  models: 'settings-models',
  mode: 'mode-flow',
  permissions: 'permissions-popup',
  pricing: 'pricing-card',
  settings: 'settings-operator',
  init: 'init-card',
  import: 'import-card',
  doctor: 'doctor-checks',
  help: 'help',
};
const chatEntry = {
  models: 'settings-models',
  mode: 'settings-mode',
  effort: 'settings-effort',
  permissions: 'permissions-list',
  settings: 'settings-operator',
  context: 'report-context',
  cost: 'report-cost',
  details: 'details-list',
  agent: 'report-agent',
  workflows: 'report-workflows',
  doctor: 'doctor-checks',
  help: 'report-help',
  export: 'export-confirm',
};
// MVP-12 unit 1e tracks these missing entry witnesses separately from the
// non-command exceptions in PRODUCT_SURFACES. Shrink this list on registration.
const sharedGaps = ['create', 'author', 'library', 'skills', 'notes', 'mcp'];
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
    const gaps = [...sharedGaps];
    const instant = ['clear', 'exit'];
    if (surface !== 'home') {
      instant.push(...chatInstant);
      gaps.push('undo', 'activity');
      if (surface === 'home-chat') gaps.push('resume');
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
