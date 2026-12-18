import { describe, it, expect, vi } from 'vitest';
import type { ModelPickerEntry } from '../engine/model-catalog-view.js';
import { withGlyphForm } from '../render/tui/glyphs.js';
import { popupBody } from './frame-model.js';
import { popupGeometry } from './geometry.js';
import { modelRowId } from './models-popup.js';
import {
  DOWN,
  ENTER,
  ESC,
  model,
  fakeModels,
  modelsRig,
  settleWork,
} from './models.test-support.js';

describe('connection identity in /models', () => {
  const a: ModelPickerEntry = {
    ...model('same', 'anthropic'),
    alias: 'mine',
    effortTiers: ['off', 'high'],
    connectionCapabilities: { streaming: true, tools: false, reasoning: true },
  };
  const b: ModelPickerEntry = { ...a, provider: 'openai', alias: 'mine' };
  const start = () => {
    const fake = fakeModels({
      current: 'same',
      provider: 'anthropic',
      effort: 'off',
      entries: [a, b],
    });
    const changePreference = vi.fn(() => 'saved' as const);
    const rig = modelsRig({ ...fake.member, changePreference });
    rig.open();
    rig.settle();
    return { fake, rig, changePreference };
  };
  it('does not collapse two default routes with the same upstream id', () => {
    const { fake, rig, changePreference } = start();
    expect(modelRowId(a)).not.toBe(modelRowId(b));
    expect(rig.step()?.highlighted).toBe(modelRowId(a));
    rig.press('', ENTER);
    const form = rig.step()?.content;
    if (form?.kind !== 'form') throw new Error('scope required');
    expect(form.summary).toContain('Anthropic');
    expect(form.tabs?.initial).toBe('off');
    rig.settle();
    rig.press('', ENTER);
    expect(fake.tiers).toEqual([]);
    expect(fake.saved).toEqual([]);
    expect(fake.switched).toEqual([]);
    expect(changePreference).not.toHaveBeenCalled();
  });
  it('shows the receiving provider on the filtered row and defaults a change to new chats', () => {
    const { rig } = start();
    rig.press('mine');
    rig.press('', DOWN);
    expect(rig.step()?.highlighted).toBe(modelRowId(b));
    const content = rig.step()?.content;
    if (content?.kind !== 'list') throw new Error('list required');
    const row = content.rows.find((r) => r.id === modelRowId(b));
    expect(row?.label).toContain('openai');
    expect(row?.enterVerb).toBe('review');
    rig.settle();
    rig.press('', ENTER);
    const form = rig.step()?.content;
    if (form?.kind !== 'form') throw new Error('scope required');
    expect(form.radio?.initial).toBe('new');
    expect(form.radio?.options[0]?.warning).toContain('OpenAI');
    expect(form.tabs?.initial).toBe('off');
    rig.settle();
    rig.press('i');
    rig.settle();
    rig.press('', ESC);
    rig.settle();
    rig.press('', ESC);
    expect(rig.step()?.highlighted).toBe(modelRowId(b));
    expect(rig.step()?.state.filter).toBe('mine');
  });
  for (const placement of ['overlay', 'replace'] as const) {
    it.each([true, false])(
      'discloses the recipient and switch effects at 80×24 in ' + placement + ' (plain %s)',
      (plain) => {
        const { rig } = start();
        rig.press('', DOWN);
        const content = rig.step()?.content;
        if (content?.kind !== 'list') throw new Error('list required');
        const layout = popupGeometry({
          columns: 80,
          rows: 24,
          kind: 'standard',
          placement,
          rail: true,
        });
        if (!layout.fits) throw new Error('does not fit');
        const screen = withGlyphForm(plain, () =>
          popupBody(content, { selected: 1, offset: 0, filter: '' }, layout),
        )
          .lines.map((line) => line.text)
          .join('\n');
        for (const fact of [
          'openai / mine',
          'same',
          'Tools unsupported',
          'Streaming declared',
          'Price catalog',
          'startup mode',
          'may be Auto',
          'partial history',
          'Queue stays paused',
          'Session approvals reset',
          'Web, MCP',
          'short tool receipts',
        ])
          expect(screen).toContain(fact);
      },
    );
  }
  it('keeps an explicit off when saving a different default', async () => {
    const { fake, rig } = start();
    rig.press('', DOWN);
    rig.press('', ENTER);
    rig.settle();
    rig.press('', ENTER);
    await settleWork();
    expect(fake.saved[0]).toMatchObject({ provider: 'openai', reasoningEffort: 'off' });
    expect(fake.switched).toEqual([]);
  });
  it('leaves provider default untouched on a no-op even when the tier bar projects an explicit choice', async () => {
    const fake = fakeModels({
      current: 'same',
      provider: 'anthropic',
      effort: undefined,
      entries: [a, b],
    });
    const rig = modelsRig(fake.member);
    rig.open();
    rig.settle();
    rig.press('', ENTER);
    const form = rig.step()?.content;
    if (form?.kind !== 'form') throw new Error('scope required');
    expect(form.tabs?.label).toContain('Provider default');
    rig.settle();
    rig.press('', ENTER);
    await settleWork();
    expect(fake.tiers).toEqual([]);
    expect(fake.saved).toEqual([]);
    expect(fake.switched).toEqual([]);
  });
  it('holds the selected route and query when a refresh cannot reread the cache', async () => {
    const fake = fakeModels({ current: 'same', provider: 'anthropic', entries: [a, b] });
    let locked = false;
    const rig = modelsRig({
      ...fake.member,
      changePreference: () => 'saved',
      load: () => {
        if (locked) throw new Error('busy');
        return { entries: [a, b], refreshedAt: undefined };
      },
    });
    rig.open();
    rig.settle();
    rig.press('mine');
    rig.press('', DOWN);
    const before = rig.step()?.highlighted;
    await settleWork();
    locked = true;
    fake.stale[0]?.resolve({ providers: [] });
    await settleWork();
    expect(rig.step()?.state.filter).toBe('mine');
    expect(rig.step()?.highlighted).toBe(before);
    expect(rig.step()?.content.kind).toBe('list');
    rig.settle();
    rig.press('', ENTER);
    rig.settle();
    rig.press('', ENTER);
    await settleWork();
    expect(fake.switched).toEqual([]);
    expect(fake.saved).toEqual([]);
  });
});
