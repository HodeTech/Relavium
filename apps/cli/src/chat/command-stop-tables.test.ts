/**
 * The hard-stop tables and the closed list of what `auto` runs unasked are PINNED by hash, beside the version of the acceptance text
 * ([ADR-0174](../../../../docs/decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md) §2 and §3). A row removed or narrowed, or an
 * action added to the list, WIDENS what `auto` does without asking: it needs a new `AUTO_RISKS_VERSION` (everyone is asked again) and a new pin. A row
 * added or widened only NARROWS it: the pin is updated under the same version, recorded with the change.
 */
import { createHash } from 'node:crypto';

import { AUTO_RISKS_VERSION } from '@relavium/shared';
import { describe, expect, it } from 'vitest';

import { AUTO_UNASKED_ACTIONS, STOP_TABLES } from './command-stop-tables.js';

/** Canonical JSON: object keys sorted at every depth, arrays in order, so a re-ordered key is not a change but a re-ordered row is. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, inner]) => `${JSON.stringify(key)}:${canonical(inner)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

/** The version the pins below belong to: bump both together with the rule above. */
const PINNED_VERSION = 1;

const STOP_TABLES_SHA256 = '513f73a46088698a1eff4bfcd98d5d818d746d3e1039a82ffa42727d99d5c570';
const AUTO_UNASKED_ACTIONS_SHA256 =
  '4fd29bd1bba0bb5872cfc282406047b4a931ef3397a8d6e793b29fd2f8c19f53';

describe('the pins of the hard stops and of what auto runs unasked', () => {
  it('belong to the version of the acceptance text', () => {
    expect(AUTO_RISKS_VERSION).toBe(PINNED_VERSION);
  });

  it('pin the hard-stop tables', () => {
    expect(sha256(canonical(STOP_TABLES))).toBe(STOP_TABLES_SHA256);
  });

  it('pin the closed list of what auto runs unasked', () => {
    expect(sha256(canonical(AUTO_UNASKED_ACTIONS))).toBe(AUTO_UNASKED_ACTIONS_SHA256);
  });

  it('are frozen, so no caller can change a table at run time', () => {
    expect(Object.isFrozen(STOP_TABLES)).toBe(true);
    expect(Object.isFrozen(AUTO_UNASKED_ACTIONS)).toBe(true);
  });

  it('carry no empty or duplicated word in a list of words', () => {
    for (const [name, value] of Object.entries(STOP_TABLES)) {
      if (!Array.isArray(value)) continue;
      const words = value.filter((entry): entry is string => typeof entry === 'string');
      if (words.length !== value.length) continue;
      expect(new Set(words).size, `${name} has a duplicate`).toBe(words.length);
      for (const word of words) expect(word.length, `${name} has an empty word`).toBeGreaterThan(0);
    }
  });
});
