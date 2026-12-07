import { expect, it } from 'vitest';

import { createClient, runMigrations } from './client.js';
import { createModelPickerPreferenceStore } from './model-picker-preferences.js';

it('keeps presentation data route-scoped and project defaults isolated', () => {
  const client = createClient(':memory:');
  try {
    runMigrations(client.db);
    const store = createModelPickerPreferenceStore(client.db);
    const first = { provider: 'local-lab', model: 'Lab/Model', route: 'first' };
    const second = { ...first, route: 'second' };
    expect(store.change(first, { favorite: true, alias: 'Studio' })).toBe('saved');
    expect(store.change(first, { hidden: true })).toBe('saved');
    expect(store.change(second, { alias: 'STUDIO' })).toBe('alias_in_use');
    expect(store.change(second, { favorite: true })).toBe('saved');
    expect(store.list()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ ...first, alias: 'Studio', favorite: true, hidden: true }),
        expect.objectContaining({ ...second, alias: null, favorite: true, hidden: false }),
      ]),
    );
    expect(store.change(first, { alias: null, hidden: false })).toBe('saved');
    expect(store.change(second, { alias: 'Studio' })).toBe('saved');
    const projectKey = 'a'.repeat(64);
    const choice = {
      provider: first.provider,
      model: first.model,
      reasoningEffort: 'high' as const,
      deployment: { ...second, routeKey: 'b'.repeat(64) },
    };
    expect(store.setProject(projectKey, choice)).toBe(true);
    expect(store.readProject(projectKey)).toEqual(choice);
    expect(store.readProject('c'.repeat(64))).toBeUndefined();
    expect(store.setProject(projectKey, { ...choice, model: 'Lab/Other' })).toBe(false);
  } finally {
    client.sqlite.close();
  }
});
