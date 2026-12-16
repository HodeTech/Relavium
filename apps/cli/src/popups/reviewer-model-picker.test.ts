import { catalogPricing, type ModelCatalogEntry } from '@relavium/llm';
import { describe, expect, it } from 'vitest';

import { REVIEWER_UNAVAILABLE_TEXT } from '../chat/reviewer-model.js';
import {
  KEEP_REVIEWER_MODEL_ROW,
  REVIEWER_SESSION_ROW,
  reviewerModelOfRow,
  reviewerModelPicker,
  type ReviewerModelPickerInput,
} from './reviewer-model-picker.js';

/**
 * The reviewer's model list ([ADR-0158](../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md)
 * section 9): the models of the provider a chat is using, cheap first, each one that cannot be the reviewer dim with the closed reason `/doctor`
 * gives. Fixtures are real catalog ids, because the verdict on a model is the catalog's (its price, whether its reasoning can be turned off).
 */
const FLASH_LITE = 'gemini-2.5-flash-lite'; // $0.10 per M in, reasoning can be turned off
const FLASH = 'gemini-2.5-flash'; // $0.30
const PRO = 'gemini-2.5-pro'; // reasoning cannot be turned off
const LIVE = 'gemini-3.5-live-translate-preview'; // $3.50: large for this job
const HAIKU = 'claude-haiku-5-5'; // another provider

function entry(modelId: string, over: Partial<ModelCatalogEntry> = {}): ModelCatalogEntry {
  const pricing = catalogPricing(modelId);
  if (pricing === undefined) throw new Error(`Not in the catalog: ${modelId}`);
  return {
    modelId,
    provider: pricing.provider,
    displayName: pricing.displayName,
    pricing,
    pricingSource: 'catalog',
    priceKnown: true,
    available: true,
    deprecated: false,
    ...over,
  };
}

function pick(over: Partial<ReviewerModelPickerInput> = {}) {
  return reviewerModelPicker({
    entries: [entry(PRO), entry(LIVE), entry(FLASH), entry(HAIKU), entry(FLASH_LITE)],
    provider: 'gemini',
    endpointKind: 'official',
    sessionModel: FLASH,
    configured: 'session',
    scope: 'chat',
    providerName: (id) => (id === 'gemini' ? 'Gemini' : id),
    ...over,
  });
}

const ids = (rows: readonly { readonly id: string }[]) => rows.map((row) => row.id);

describe('the models offered', () => {
  it('are the provider’s own and no other’s: the person’s words go only where the chat already goes', () => {
    expect(ids(pick().rows)).not.toContain(HAIKU);
    expect(ids(pick({ provider: 'anthropic', sessionModel: HAIKU }).rows)).toEqual([
      REVIEWER_SESSION_ROW,
      HAIKU,
    ]);
  });

  it('start with the session model and then the cheapest first, because a small model is the better reviewer', () => {
    const usable = ids(pick().rows).slice(0, 4);
    expect(usable).toEqual([REVIEWER_SESSION_ROW, FLASH_LITE, FLASH, LIVE]);
  });

  it('say what each costs, and that a large one costs more and answers slower', () => {
    const rows = pick().rows;
    const detail = (id: string) => rows.find((row) => row.id === id)?.detail ?? '';
    expect(detail(FLASH_LITE)).toContain('$0.1 / $0.4 per M');
    expect(detail(FLASH_LITE)).not.toContain('large');
    expect(detail(LIVE)).toContain('large: costs more and answers slower');
  });

  it('keep a model that cannot be the reviewer, dim, under its own heading, with the reason /doctor gives', () => {
    const rows = pick().rows;
    const dim = rows.find((row) => row.id === PRO);
    expect(dim).toMatchObject({
      enabled: false,
      reason: REVIEWER_UNAVAILABLE_TEXT.reasoning_required,
    });
    const heading = rows.findIndex((row) => row.section === true);
    expect(heading).toBeGreaterThan(rows.findIndex((row) => row.id === LIVE));
    expect(heading).toBeLessThan(rows.findIndex((row) => row.id === PRO));
  });

  it('offers the session on a bound custom route without granting an independent model', () => {
    const { rows } = pick({ endpointKind: 'custom', boundSession: true });
    expect(rows.find((row) => row.id === REVIEWER_SESSION_ROW)?.detail).not.toContain(
      'unavailable',
    );
    expect(rows.find((row) => row.id === FLASH_LITE)?.enabled).toBe(false);
  });

  it('reports an unqualified recipient for both session and explicit models', () => {
    const { rows } = pick({ endpointKind: 'custom' });
    expect(rows.find((row) => row.id === FLASH_LITE)).toMatchObject({
      enabled: false,
      reason: REVIEWER_UNAVAILABLE_TEXT.route_unqualified,
    });
    expect(rows.find((row) => row.id === REVIEWER_SESSION_ROW)?.detail).toContain(
      REVIEWER_UNAVAILABLE_TEXT.route_unqualified,
    );
  });

  it('say that a model is not on the person’s key, and that a provider with no key has none to offer', () => {
    const notOnKey = pick({
      entries: [entry(FLASH_LITE, { available: false, unavailableReason: 'not-on-key' })],
    }).rows.find((row) => row.id === FLASH_LITE);
    expect(notOnKey).toMatchObject({ enabled: false, reason: 'not available on your key' });
    const noKey = pick({
      entries: [entry(FLASH_LITE, { available: false, unavailableReason: 'no-key' })],
    }).rows.find((row) => row.id === FLASH_LITE);
    expect(noKey).toMatchObject({ enabled: false, reason: REVIEWER_UNAVAILABLE_TEXT.no_key });
  });

  it('scrub what a provider wrote: a model id with a bidirectional override is not drawn as it is', () => {
    const hostile = 'gemini-x\u202egpj.exe';
    const rows = pick({
      entries: [entry(FLASH_LITE, { modelId: hostile, displayName: 'evil\u202e' })],
    }).rows.filter((row) => row.id === hostile);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.label).not.toContain('\u202e');
    expect(rows[0]?.match).not.toContain('\u202e');
    // …and being unknown to the catalog it cannot be the reviewer.
    expect(rows[0]?.enabled).toBe(false);
  });
});

describe('where the highlight starts and what is marked current', () => {
  it('on the session row when nothing is saved, so a bare Enter changes nothing', () => {
    const picker = pick();
    expect(picker.initialRow).toBe(REVIEWER_SESSION_ROW);
    expect(picker.rows.find((row) => row.id === REVIEWER_SESSION_ROW)?.detail).toContain('current');
  });

  it('on the saved model, marked current, and the session row is no longer', () => {
    const picker = pick({ configured: FLASH_LITE });
    expect(picker.initialRow).toBe(FLASH_LITE);
    expect(picker.rows.find((row) => row.id === FLASH_LITE)?.detail).toContain('current');
    expect(picker.rows.find((row) => row.id === REVIEWER_SESSION_ROW)?.detail).not.toContain(
      'current',
    );
  });

  it('offers to keep the saved model when it is another provider’s or cannot serve', () => {
    for (const configured of [HAIKU, PRO]) {
      const picker = pick({ configured });
      expect(picker.initialRow).toBe(KEEP_REVIEWER_MODEL_ROW);
      expect(picker.rows.find((row) => row.id === KEEP_REVIEWER_MODEL_ROW)?.detail).toContain(
        configured,
      );
    }
  });
});

describe('the session row', () => {
  it('names whose model it is: this chat’s, or the one new chats start on', () => {
    expect(pick({ scope: 'chat' }).rows[0]?.detail).toContain(
      'this chat’s model · gemini-2.5-flash',
    );
    expect(pick({ scope: 'home' }).rows[0]?.detail).toContain('the model new chats start on');
  });

  it('permits the selected session model even when it requires reasoning', () => {
    const row = pick({ sessionModel: PRO }).rows[0];
    expect(row?.detail).not.toContain('unavailable');
    expect(row?.enabled).not.toBe(false);
  });

  it('says there is no model to follow when none is set', () => {
    expect(pick({ sessionModel: undefined, scope: 'home' }).rows[0]?.detail).toContain(
      'no default model is set',
    );
  });
});

describe('what a row stands for in the file', () => {
  it('is the model id, and for the session row nothing at all: the key is removed, which is the default', () => {
    expect(reviewerModelOfRow(FLASH_LITE)).toBe(FLASH_LITE);
    expect(reviewerModelOfRow(REVIEWER_SESSION_ROW)).toBeUndefined();
  });

  it('is never a model id: the session row’s id holds a NUL', () => {
    expect(REVIEWER_SESSION_ROW).toContain('\u0000');
  });
});
