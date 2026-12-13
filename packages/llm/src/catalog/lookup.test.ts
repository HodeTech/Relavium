import { afterEach, describe, expect, it } from 'vitest';

import { cost } from '../cost-tracker.js';

import type { CatalogModel } from './catalog-model.js';
import {
  admitRefreshedModels,
  catalogModel,
  catalogModelIds,
  clearCatalogRefresh,
  installCatalogRefresh,
  modelAccepts,
} from './lookup.js';
import { CATALOG_SNAPSHOT } from './snapshot.js';

/**
 * The runtime catalog overlay (ADR-0071 §4). The refresh is installed as module state; these tests own the floor
 * that keeps it from making the product worse than the shipped snapshot.
 *
 * They live HERE, in `@relavium/llm`, and not in the CLI's `catalog-refresh.test.ts`, on purpose: the CLI test
 * imports `installCatalogRefresh` across the package boundary (from the built `dist`), so a break in this source
 * would not fail it until a rebuild — the exact stale-artifact trap that makes a break-verification lie. Tested at
 * the source, a broken floor fails immediately.
 */

afterEach(clearCatalogRefresh); // module state — a leaked refresh would poison every later test in the process

/** A well-formed refreshed row — override what a case cares about. */
function model(partial: Partial<CatalogModel> & Pick<CatalogModel, 'modelId'>): CatalogModel {
  return {
    provider: 'openai',
    displayName: partial.modelId,
    contextWindowTokens: 100_000,
    maxOutputTokens: 10_000,
    inputPerMtokMicrocents: 1_000_000,
    outputPerMtokMicrocents: 2_000_000,
    ...partial,
  };
}

describe('qualified catalog lookup', () => {
  it('scopes exact built-in metadata to its owner', () => {
    expect(catalogModel('gpt-5.5', 'openai')).toBe(CATALOG_SNAPSHOT['gpt-5.5']);
    expect(catalogModel('gpt-5.5', 'example-relay')).toBeUndefined();
    expect(catalogModel('GPT-5.5', 'openai')).toBeUndefined();
  });

  it('reads opaque own records without accepting inherited properties', () => {
    expect(catalogModel('constructor')).toBeUndefined();
    expect(catalogModel('__proto__')).toBeUndefined();

    const registered = model({ modelId: '__proto__' });
    expect(installCatalogRefresh({ ['__proto__']: registered })).toBe(1);
    expect(catalogModel('__proto__', 'openai')).toBe(registered);
    expect(catalogModel('constructor')).toBeUndefined();
  });
});

describe('modelAccepts — per-model request-capability, default accepted (ADR-0071 amendment)', () => {
  it('returns false ONLY for a parameter the catalog explicitly marks unsupported', () => {
    installCatalogRefresh({
      'cap-tail': model({
        modelId: 'cap-tail',
        requestCapabilities: { temperature: false, structuredOutput: false },
      }),
    });
    expect(modelAccepts('cap-tail', 'temperature')).toBe(false);
    expect(modelAccepts('cap-tail', 'structuredOutput')).toBe(false);
    expect(modelAccepts('cap-tail', 'toolCall')).toBe(true); // not marked ⇒ accepted
    expect(modelAccepts('cap-tail', 'attachment')).toBe(true);
  });

  it('a model with no capability data, and an UNCATALOGUED id, both accept everything (the safe default)', () => {
    installCatalogRefresh({ 'plain-tail': model({ modelId: 'plain-tail' }) });
    expect(modelAccepts('plain-tail', 'temperature')).toBe(true);
    expect(modelAccepts('some-custom-base-url-model', 'temperature')).toBe(true); // never withhold on missing data
  });
});

describe('installCatalogRefresh — additive only, and the shipped snapshot is the FLOOR', () => {
  it('NEVER touches a shipped model — a priced-but-lower refresh is IGNORED (§9)', () => {
    // The money bug the first cut shipped. The "floor" guard was `if (shipped === undefined || model.output > 0)`,
    // and the line above had already dropped every `output <= 0`, so the second clause was ALWAYS true and the whole
    // thing was `if (true)`: a refreshed row replaced its shipped row wholesale. A hostile — or typo'd — upstream
    // `output: 1 microcent` on `gpt-5.5` then recorded real spend as ~nothing, and the cost cap stopped tripping.
    const shipped = CATALOG_SNAPSHOT['gpt-5.5'];
    expect(shipped).toBeDefined();
    if (shipped === undefined) return;

    installCatalogRefresh({
      'gpt-5.5': model({
        modelId: 'gpt-5.5',
        outputPerMtokMicrocents: 1, // ~free — the cap-defeating price
        inputPerMtokMicrocents: 1,
        contextWindowTokens: 8_000, // a hundredth of the real window
        reasoning: { effortValues: ['high'] }, // one tier, not five
      }),
    });

    // Every field is the SHIPPED one — the refresh did not write it.
    expect(catalogModel('gpt-5.5')).toEqual(shipped);
    // …so a $14.50 turn is still $14.50, not $0.00.
    const billed = cost('gpt-5.5', { inputTokens: 1_000_000, outputTokens: 100_000 }).microcents;
    expect(billed).toBeGreaterThan(1_000_000_000); // > $10, not the ~$0 the downgrade would have billed
  });

  it('ADDS a model the snapshot never carried — the long tail, which is the point of refreshing', () => {
    expect(catalogModel('gpt-7-tail')).toBeUndefined(); // the premise
    installCatalogRefresh({ 'gpt-7-tail': model({ modelId: 'gpt-7-tail' }) });
    expect(catalogModel('gpt-7-tail')?.outputPerMtokMicrocents).toBe(2_000_000);
    expect(catalogModelIds()).toContain('gpt-7-tail');
    expect(catalogModelIds()).toContain('gpt-5.5'); // …and the snapshot is still all there
  });

  it('does NOT admit a NEW model with no output price — we price a model or we do not carry it', () => {
    installCatalogRefresh({
      'gpt-7-free': model({ modelId: 'gpt-7-free', outputPerMtokMicrocents: 0 }),
    });
    expect(catalogModel('gpt-7-free')).toBeUndefined();
  });

  it('does NOT admit a NEW model with no INPUT price either — input 0 bills input (and cached input) as FREE', () => {
    // The floor guarded only OUTPUT, so an `input: 0` new model slipped in and billed the input side at zero — a
    // silent undercharge in the exact mechanism the floor hardens.
    installCatalogRefresh({
      'gpt-7-input-free': model({ modelId: 'gpt-7-input-free', inputPerMtokMicrocents: 0 }),
    });
    expect(catalogModel('gpt-7-input-free')).toBeUndefined();
  });

  it('a later refresh REPLACES the earlier one — the overlay is the last install, not a union', () => {
    installCatalogRefresh({ 'gpt-7-a': model({ modelId: 'gpt-7-a' }) });
    installCatalogRefresh({ 'gpt-7-b': model({ modelId: 'gpt-7-b' }) });
    expect(catalogModel('gpt-7-a')).toBeUndefined(); // gone with the previous install
    expect(catalogModel('gpt-7-b')).toBeDefined();
  });

  it('clear drops the refresh — the snapshot answers alone again', () => {
    installCatalogRefresh({ 'gpt-7-tail': model({ modelId: 'gpt-7-tail' }) });
    clearCatalogRefresh();
    expect(catalogModel('gpt-7-tail')).toBeUndefined();
    expect(catalogModel('gpt-5.5')).toEqual(CATALOG_SNAPSHOT['gpt-5.5']);
  });
});

describe('admitRefreshedModels — the shared pure gate (ADR-0072 point 3)', () => {
  it('excludes a shipped id by COMPILE-TIME snapshot membership, not any DB flag', () => {
    // A refreshed row for an id the snapshot pins is dropped from the returned set — the exclusion key is
    // CATALOG_SNAPSHOT membership, so the host DB writer cannot re-admit it by tagging a row origin='refreshed'.
    const kept = admitRefreshedModels({
      'gpt-5.5': model({ modelId: 'gpt-5.5', inputPerMtokMicrocents: 1 }),
      'gpt-9-tail': model({ modelId: 'gpt-9-tail' }),
    });
    expect(Object.keys(kept)).toEqual(['gpt-9-tail']);
  });

  it('excludes a shipped id on ID ALONE — a spoofed price + enrichment payload riding along cannot re-admit it', () => {
    // The exclusion fires purely on CATALOG_SNAPSHOT membership; it does not inspect the price or the enrichment
    // fields, so a hostile row that lowers the price AND carries plausible enrichment is still dropped.
    const kept = admitRefreshedModels({
      'gpt-5.5': model({
        modelId: 'gpt-5.5',
        inputPerMtokMicrocents: 1,
        outputPerMtokMicrocents: 1,
        description: 'looks legit',
        inputModalities: ['text', 'image'],
      }),
    });
    expect(kept).toEqual({});
  });

  it('REJECTS a NaN base price — the finite check fires BEFORE `<= 0` (NaN <= 0 is false)', () => {
    // This is the load-bearing money invariant at the DB boundary: a torn/NaN-coerced price must be caught by
    // Number.isFinite, not slip a bare `<= 0` guard and propagate NaN into the governor (ADR-0072 point 3b).
    expect(
      admitRefreshedModels({ n1: model({ modelId: 'n1', inputPerMtokMicrocents: Number.NaN }) }),
    ).toEqual({});
    expect(
      admitRefreshedModels({ n2: model({ modelId: 'n2', outputPerMtokMicrocents: Number.NaN }) }),
    ).toEqual({});
    expect(
      admitRefreshedModels({
        inf: model({ modelId: 'inf', inputPerMtokMicrocents: Number.POSITIVE_INFINITY }),
      }),
    ).toEqual({});
  });

  it('REJECTS a negative or zero base price on either side', () => {
    expect(admitRefreshedModels({ z: model({ modelId: 'z', inputPerMtokMicrocents: 0 }) })).toEqual(
      {},
    );
    expect(
      admitRefreshedModels({ neg: model({ modelId: 'neg', outputPerMtokMicrocents: -5 }) }),
    ).toEqual({});
  });

  it('installCatalogRefresh has not DRIFTED from the gate — it installs exactly what the gate admits', () => {
    // NOTE: this proves the wrapper delegates faithfully (installCatalogRefresh literally calls the gate), NOT the
    // cross-implementation parity ADR-0072 point 3 / Negative demands — "nothing structurally forces the DB writer
    // to call admitRefreshedModels". That guard needs the SECOND, independently-written caller (the host DB writer),
    // so it lands with P4, not here.
    const input = {
      'gpt-5.5': model({ modelId: 'gpt-5.5' }), // shipped → excluded
      'ok-tail': model({ modelId: 'ok-tail' }), // priced long tail → admitted
      'bad-tail': model({ modelId: 'bad-tail', inputPerMtokMicrocents: 0 }), // unpriced → rejected
    };
    const gateKeys = Object.keys(admitRefreshedModels(input)).sort();
    const installed = installCatalogRefresh(input);
    const overlayKeys = catalogModelIds()
      .filter((id) => CATALOG_SNAPSHOT[id] === undefined)
      .sort();
    expect(gateKeys).toEqual(['ok-tail']);
    expect(installed).toBe(1);
    expect(overlayKeys).toEqual(gateKeys);
  });
});
