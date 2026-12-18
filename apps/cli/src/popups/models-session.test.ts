/**
 * The `/models` popup's answers ([ADR-0148](../../../../docs/decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) §2, §3,
 * §5, §6; [ADR-0064](../../../../docs/decisions/0064-live-model-catalog.md) §5c; [ADR-0059](../../../../docs/decisions/0059-cli-mid-session-model-reseat.md)):
 * over a real popup host on a manual clock, with a `/models` member of fakes.
 *
 * What it pins: the popup opens on the model in force and reads the catalog when it opens, never while drawn; the refresh of stale providers
 * is the popup's work (after a macrotask, on the owner) and lands only in the popup that started it; the refresh row refreshes, one at a time; a
 * config or a catalog that cannot be read is the error state; `Enter` on a model goes to the form, `Esc` comes back; the form's `Enter` waits
 * out the opening guard, closes the popup and applies through the port: the reseat for another model, the session's tier for another tier,
 * nothing (said so) for nothing changed, the writer of the default for `New chats` and on the bare Home (handed off, its result announced,
 * a refusal included), and on the Home the default in force is never written again. Nothing is announced through the popup's own context.
 */
import { describe, expect, it, vi } from 'vitest';

import type { ModelPickerEntry } from '../engine/model-catalog-view.js';
import { formFits, formLines, formOptionIndex, type PopupForm } from './frame-model.js';
import { ModelViewFilters } from './model-view-filters.js';
import {
  BUDGET,
  DOWN,
  ENTER,
  ESC,
  fakeModels,
  GRADED,
  LEFT,
  model,
  modelsRig,
  NO_TIER,
  OPENAI,
  RIGHT,
  settleWork,
  UP,
} from './models.test-support.js';
import {
  MODELS_READ_FAILED,
  MODELS_REFRESH_ROW,
  MODELS_SETTINGS_FAILED,
  MODELS_VIEW_ROW,
  MODELS_TOOLS_ROW,
  modelRowId,
} from './models-popup.js';

/** Open `/models` over `fake`, let the popup appear and its settle pass. */
function opened(fake: ReturnType<typeof fakeModels>) {
  const rig = modelsRig(fake.member);
  const result = rig.open();
  if (!result.opened) throw new Error(`the popup did not open: ${result.reason}`);
  rig.settle();
  return rig;
}

/** Move the highlight of the list to the row of `id` with the arrows. */
function highlight(rig: ReturnType<typeof modelsRig>, id: string): void {
  for (let guard = 0; guard < 20 && rig.step()?.highlighted !== id; guard += 1) {
    const rows = rig.step()?.rows ?? [];
    const at = rows.indexOf(rig.step()?.highlighted ?? '');
    rig.press('', rows.indexOf(id) > at ? DOWN : UP);
  }
  if (rig.step()?.highlighted !== id) throw new Error(`could not highlight ${id}`);
}

const formOf = (rig: ReturnType<typeof modelsRig>): PopupForm => {
  const content = rig.step()?.content;
  if (content?.kind !== 'form') throw new Error(`a form, not ${String(content?.kind)}`);
  return content;
};

describe('operator and project model scopes', () => {
  it('offers only writable scopes after a protected project choice is cleared', () => {
    const fake = fakeModels({ scope: 'home' });
    const rig = modelsRig({
      ...fake.member,
      readDefaults: () => ({
        effective: {
          current: GRADED,
          provider: 'anthropic',
          effort: 'medium',
          deployment: undefined,
        },
        operator: {
          modelId: GRADED,
          provider: 'anthropic',
          reasoningEffort: 'medium',
          deployment: undefined,
        },
        project: undefined,
        notesForNewChats: false,
      }),
      saveProjectDefault: () => true,
      useNext: () => true,
    });
    rig.open();
    rig.settle();
    rig.press('', ENTER);
    const scopes = formOf(rig).radio?.options.map(({ label }) => label);
    expect(scopes).toContain('Next chat only');
    expect(scopes).not.toContain('This project');
  });

  it.each([true, false])(
    'writes a new project override only when not explicitly saved already (inherited %s)',
    async (inherited) => {
      const fake = fakeModels({ scope: 'home' });
      const saveProjectDefault = vi.fn(() => true);
      const readDefaults = () => ({
        effective: {
          current: GRADED,
          provider: 'anthropic',
          effort: 'medium' as const,
          deployment: undefined,
        },
        project: {
          key: 'fixture',
          revision: 0,
          choice: inherited
            ? undefined
            : { provider: 'anthropic', model: GRADED, reasoningEffort: 'medium' as const },
        },
        operator: {
          modelId: GRADED,
          provider: 'anthropic',
          reasoningEffort: 'medium' as const,
          deployment: undefined,
        },
        notesForNewChats: false,
      });
      const rig = modelsRig({ ...fake.member, readDefaults, saveProjectDefault });
      rig.open();
      rig.settle();
      rig.press('', ENTER);
      const scope = formOf(rig).radio?.options.find(({ label }) => label === 'This project');
      expect(scope?.detail).toContain(inherited ? 'inherited' : 'new chats');
      rig.press('', DOWN);
      rig.settle();
      rig.press('', ENTER);
      await settleWork();
      expect(saveProjectDefault).toHaveBeenCalledTimes(inherited ? 1 : 0);
      expect(fake.saved).toEqual([]);
    },
  );

  it('checks even a project default hidden behind a one-shot choice', async () => {
    const fake = fakeModels({ scope: 'home' });
    const saveProjectDefault = vi.fn(() => true);
    let project = OPENAI;
    const readDefaults = vi.fn(() => ({
      effective: {
        current: GRADED,
        provider: 'anthropic',
        effort: 'medium' as const,
        deployment: undefined,
      },
      project: { key: 'fixture', revision: 0, choice: { provider: 'openai', model: project } },
      operator: {
        modelId: GRADED,
        provider: 'anthropic',
        reasoningEffort: 'medium' as const,
        deployment: undefined,
      },
      notesForNewChats: false,
    }));
    const rig = modelsRig({
      ...fake.member,
      readDefaults,
      saveProjectDefault,
      useNext: () => true,
    });
    rig.open();
    rig.settle();
    rig.press('', ENTER);
    const form = formOf(rig);
    expect(form.radio?.options.map((option) => option.warning)).toEqual([
      undefined,
      expect.stringContaining('from OpenAI to Anthropic'),
      undefined,
    ]);
    rig.press('', DOWN);
    rig.settle();
    project = NO_TIER;
    rig.press('', ENTER);
    await settleWork();
    expect(saveProjectDefault).not.toHaveBeenCalled();
    expect(rig.step()?.index).toBe(0);
    expect(readDefaults).toHaveBeenCalledTimes(3);
  });

  it.each(['operator', 'project', 'identity', 'binding', 'once'] as const)(
    'rejects a %s change after Enter and before the deferred save',
    async (race) => {
      const entry = { ...model(GRADED, 'anthropic'), connectionRevision: '1' };
      const fake = fakeModels({ scope: 'home', entries: [entry] });
      let changed = false;
      const saveProjectDefault = vi.fn(() => true);
      const useNext = vi.fn(() => true);
      const changePreference = vi.fn(() => 'saved' as const);
      const rig = modelsRig({
        ...fake.member,
        saveProjectDefault,
        useNext,
        changePreference,
        readDefaults: () => ({
          effective: {
            current: changed && race === 'once' ? NO_TIER : GRADED,
            provider: 'anthropic',
            effort: undefined,
            deployment: undefined,
          },
          project: {
            key: changed && race === 'identity' ? 'new' : 'old',
            revision: 0,
            choice: { provider: 'openai', model: changed && race === 'project' ? NO_TIER : OPENAI },
          },
          operator: {
            modelId: changed && race === 'operator' ? NO_TIER : OPENAI,
            provider: 'openai',
            reasoningEffort: undefined,
            deployment: undefined,
          },
          notesForNewChats: false,
        }),
      });
      rig.open();
      rig.settle();
      rig.press('', ENTER);
      expect(formOf(rig).radio?.initial).toBe('keep');
      rig.press('', DOWN);
      if (race === 'identity' || race === 'project' || race === 'once') rig.press('', DOWN);
      if (race === 'once') rig.press('', DOWN);
      // A no-op on the effective model must not schedule a save. Exercise
      // the deferred operator write by explicitly choosing a different tier.
      if (race === 'operator' || race === 'binding') rig.press('', RIGHT);
      rig.settle();
      rig.press('', ENTER);
      expect(rig.step()).toBeUndefined();
      changed = true;
      if (race === 'binding') {
        const moved = { ...entry, connectionRevision: '2' };
        fake.setEntries([moved]);
      }
      await settleWork();
      expect(fake.saved).toEqual([]);
      expect(saveProjectDefault).not.toHaveBeenCalled();
      expect(useNext).not.toHaveBeenCalled();
      expect(changePreference).not.toHaveBeenCalled();
      expect(rig.announced).toEqual([expect.stringContaining('Review /models')]);
    },
  );

  it.each([GRADED, 'claude-sonnet-4-5-20250929'])(
    'leaves the operator choice and implicit tier untouched on plain Enter for %s',
    async (current) => {
      const entry = current === GRADED ? GRADED : 'claude-sonnet-4-5';
      const fake = fakeModels({ scope: 'home', current, entries: [model(entry, 'anthropic')] });
      const rig = modelsRig({
        ...fake.member,
        readDefaults: () => ({
          effective: { current, provider: 'anthropic', effort: undefined, deployment: undefined },
          project: undefined,
          operator: {
            modelId: OPENAI,
            provider: 'openai',
            reasoningEffort: undefined,
            deployment: undefined,
          },
          notesForNewChats: false,
        }),
      });
      rig.open();
      rig.settle();
      rig.press('', ENTER);
      rig.settle();
      rig.press('', ENTER);
      await settleWork();
      expect(fake.saved).toEqual([]);
    },
  );
  it.each([
    [GRADED, 'anthropic'],
    [NO_TIER, 'openai'],
  ] as const)(
    'can explicitly promote %s over a different operator default',
    async (current, provider) => {
      const fake = fakeModels({
        scope: 'home',
        current,
        entries: [model(current, provider)],
      });
      const rig = modelsRig({
        ...fake.member,
        readDefaults: () => ({
          effective: {
            current,
            provider,
            effort: undefined,
            deployment: undefined,
          },
          project: { key: 'fixture', revision: 1, choice: { provider, model: current } },
          operator: {
            modelId: OPENAI,
            provider: 'openai',
            reasoningEffort: undefined,
            deployment: undefined,
          },
          notesForNewChats: false,
        }),
      });
      rig.open();
      rig.settle();
      rig.press('', ENTER);
      rig.settle();
      expect(formOf(rig).radio?.initial).toBe('keep');
      rig.press('', DOWN);
      rig.settle();
      rig.press('', ENTER);
      await settleWork();
      expect(fake.saved).toMatchObject([{ modelId: current, provider }]);
    },
  );
  it('reviews the latest default and effort even when they changed before opening the form', () => {
    const fake = fakeModels({ scope: 'home' });
    let moved = false;
    const rig = modelsRig({
      ...fake.member,
      current: () => (moved ? OPENAI : GRADED),
      currentProvider: () => (moved ? 'openai' : 'anthropic'),
      currentEffort: () => (moved ? 'high' : 'medium'),
    });
    rig.open();
    rig.settle();
    moved = true;
    rig.press('', ENTER);
    expect(formOf(rig).warning).toContain('from OpenAI to Anthropic');
    expect(formOf(rig).guarded).toBe(true);
    expect(formOf(rig).tabs?.initial).toBe('high');
    rig.press('', ESC);
    const list = rig.step()?.content;
    if (list?.kind !== 'list') throw new Error('Expected the model list.');
    expect(
      list.rows.find((row) => row.id === modelRowId(model(OPENAI, 'openai')))?.detail,
    ).toContain('current');
    expect(rig.step()?.highlighted).toBe(modelRowId(model(GRADED, 'anthropic')));
  });

  it('updates the scope on retry after a change while confirming', () => {
    const fake = fakeModels({ scope: 'home' });
    let moved = false;
    const rig = modelsRig({
      ...fake.member,
      current: () => (moved ? OPENAI : GRADED),
      currentProvider: () => (moved ? 'openai' : 'anthropic'),
    });
    rig.open();
    rig.settle();
    rig.press('', ENTER);
    rig.settle();
    moved = true;
    rig.press('', ENTER);
    expect(rig.step()?.index).toBe(0);
    rig.settle();
    rig.press('', ENTER);
    expect(formOf(rig).warning).toContain('from OpenAI to Anthropic');
    expect(fake.saved).toEqual([]);
  });

  it('invalidates a masked operator default change before writing New chats', async () => {
    const fake = fakeModels({ scope: 'home' });
    let saved = OPENAI;
    const rig = modelsRig({
      ...fake.member,
      operatorDefault: () => ({ provider: 'openai', modelId: saved }),
    });
    rig.open();
    rig.settle();
    rig.press('', ENTER);
    rig.settle();
    saved = NO_TIER;
    rig.press('', ENTER);
    await settleWork();
    expect(fake.saved).toEqual([]);
    expect(rig.step()?.index).toBe(0);
    rig.settle();
    rig.press('', ENTER);
    expect(formOf(rig).radio?.options.find(({ id }) => id === 'new')?.warning).toContain(
      'from OpenAI to Anthropic',
    );
  });

  it('opens the actions menu and model details by keyboard', () => {
    const entry = {
      ...model(OPENAI, 'openai'),
      nativeApi: 'Chat Completions',
      catalogRouteId: 'responses',
      features: ['reasoning'] as const,
    };
    const fake = fakeModels({ scope: 'home', current: OPENAI, entries: [entry] });
    const rig = modelsRig({ ...fake.member, changePreference: () => 'saved' });
    expect(rig.open().opened).toBe(true);
    rig.settle();
    highlight(rig, modelRowId(entry));
    rig.press('', ENTER);
    rig.settle();
    expect(formOf(rig).summary).toContain(OPENAI);
    rig.press('m', {});
    expect(rig.step()?.rows).toEqual(['i', 'f', 'h', 'a']);
    rig.settle();
    rig.press('', ENTER);
    expect(rig.step()?.content).toMatchObject({ kind: 'report' });
    const details = JSON.stringify(rig.step()?.content);
    expect(details).toContain('Native API Chat Completions');
    expect(details).toContain('Catalog route responses');
    expect(details).not.toContain('requires the Responses API');
    rig.press('', ESC);
    expect(rig.step()?.index).toBe(1);
  });

  it.each([true, false])(
    'explains a tool-incompatible chat before selection with a verified alternative %s',
    (hasAlternative) => {
      const entry = {
        ...model('gpt-6.1-terra', 'openai'),
        nativeApi: 'Chat Completions',
        catalogRouteId: 'responses',
        toolRestriction: 'This model requires the Responses API for tool calls.',
      };
      const other = {
        ...model('fixture', 'evren'),
        toolsQualified: hasAlternative,
        connectionCapabilities: { tools: true, streaming: true, reasoning: undefined },
      };
      const fake = fakeModels({ scope: 'home', entries: [entry, other] });
      const rig = modelsRig({ ...fake.member, changePreference: () => 'saved' });
      expect(rig.open().opened).toBe(true);
      rig.settle();
      highlight(rig, modelRowId(entry));
      rig.press('', ENTER);
      const details = JSON.stringify(rig.step()?.content);
      expect(details).toContain('This chat includes tools');
      expect(details).toContain(
        hasAlternative ? 'evren/fixture' : 'No connected model has verified tool support',
      );
      expect(fake.saved).toEqual([]);
    },
  );

  it('offers only This chat on a tool-free authored reseat', () => {
    const entry = {
      ...model('gpt-6.1-terra', 'openai'),
      catalogRouteId: 'responses',
      toolRestriction: 'Tools need Responses',
    };
    const fake = fakeModels({ scope: 'chat', entries: [entry], current: OPENAI });
    const rig = modelsRig({
      ...fake.member,
      toolFreeReseat: true,
      changePreference: () => 'saved',
    });
    expect(rig.open().opened).toBe(true);
    rig.settle();
    highlight(rig, modelRowId(entry));
    rig.press('', ENTER);
    rig.settle();
    expect(formOf(rig).radio).toBeUndefined();
    rig.press('', ENTER);
    expect(fake.saved).toEqual([]);
    expect(fake.switched).toHaveLength(1);
  });

  it('shows the reason an unavailable catalog model cannot be selected and returns to its row', () => {
    const entry = {
      ...model('offline-chat', 'evren', { available: false }),
      metadataSource: 'published-catalog' as const,
      connectionStatus: 'streaming_required' as const,
    };
    const fake = fakeModels({ scope: 'home', entries: [entry] });
    const rig = modelsRig({ ...fake.member, changePreference: () => 'saved' });
    expect(rig.open().opened).toBe(true);
    rig.settle();
    highlight(rig, modelRowId(entry));
    rig.press('', ENTER);
    expect(rig.step()?.content).toMatchObject({ kind: 'report' });
    expect(JSON.stringify(rig.step()?.content)).toContain(
      'Streaming support awaits catalog verification',
    );
    expect(fake.saved).toEqual([]);
    rig.press('', ESC);
    expect(rig.step()).toMatchObject({ index: 0, highlighted: modelRowId(entry) });
  });

  it('saves an effective project model as the operator default when explicitly selected', async () => {
    const fake = fakeModels({ scope: 'home', current: OPENAI });
    const member = {
      ...fake.member,
      operatorDefault: () => ({ modelId: NO_TIER, provider: 'anthropic' as const }),
    };
    const rig = modelsRig(member);
    expect(rig.open().opened).toBe(true);
    rig.settle();
    highlight(rig, modelRowId(model(OPENAI, 'openai')));
    rig.press('', ENTER);
    rig.settle();
    rig.press('', ENTER);
    await settleWork();
    expect(fake.calls).toContain('saveDefault');
  });
});

describe('opening', () => {
  it('opens on the model in force, the catalog read once as it opens and the refresh of stale providers not yet started', () => {
    const fake = fakeModels();
    const rig = modelsRig(fake.member);
    expect(rig.open().opened).toBe(true);
    expect(rig.step()).toMatchObject({
      index: 0,
      highlighted: modelRowId(model(GRADED, 'anthropic')),
    });
    // The read is the key's handler's; the refresh waits for a macrotask (popup work, never while a frame is drawn).
    expect(fake.calls).toEqual(['load']);
  });

  it('a model in force that cannot be used or is not listed has no row to stand on: it opens on the refresh row, and a bare Enter opens no model’s second step', () => {
    const noKey = model(GRADED, 'anthropic', { available: false, unavailableReason: 'no-key' });
    for (const entries of [
      [noKey, model(OPENAI, 'openai')], // in force, but its provider's key is gone
      [model(OPENAI, 'openai'), model(BUDGET, 'anthropic')], // in force, but not in the catalog at all
    ]) {
      const rig = modelsRig(fakeModels({ entries }).member);
      expect(rig.open().opened).toBe(true);
      rig.settle();
      expect(rig.step()?.highlighted).toBe(MODELS_REFRESH_ROW);
      rig.press('', ENTER);
      expect(rig.step()?.index, 'no model was opened').toBe(0);
    }
  });

  it('opens on connected models and keeps disconnected preferences in the management views', () => {
    const { member } = fakeModels({ scope: 'home', current: OPENAI });
    const scopes: Parameters<typeof member.load>[0][] = [];
    const connected = model(OPENAI, 'openai');
    const favorite = { ...model(GRADED, 'anthropic', { available: false }), favorite: true };
    const hidden = { ...model(BUDGET, 'anthropic', { available: false }), hidden: true };
    const rig = modelsRig({
      ...member,
      load: (scope) => {
        scopes.push(scope);
        return {
          entries: scope === 'all' ? [connected, favorite, hidden] : [connected],
          refreshedAt: undefined,
        };
      },
      changePreference: () => 'saved',
    });
    expect(rig.open().opened).toBe(true);
    rig.settle();
    expect(rig.step()?.rows).toContain(modelRowId(model(OPENAI, 'openai')));
    expect(rig.step()?.rows).not.toContain(modelRowId(model(GRADED, 'anthropic')));
    highlight(rig, MODELS_VIEW_ROW);
    rig.press('', ENTER);
    expect(rig.step()?.rows).toContain(modelRowId(model(GRADED, 'anthropic')));
    expect(rig.step()?.rows).not.toContain(modelRowId(model(OPENAI, 'openai')));
    highlight(rig, MODELS_VIEW_ROW);
    rig.press('', ENTER);
    expect(rig.step()?.rows).toContain(modelRowId(model(BUDGET, 'anthropic')));
    expect(rig.step()?.rows).not.toContain(modelRowId(model(GRADED, 'anthropic')));
    highlight(rig, MODELS_VIEW_ROW);
    rig.press('', ENTER);
    expect(rig.step()?.rows).toContain(modelRowId(model(OPENAI, 'openai')));
    expect(scopes).toEqual(['connected', 'all', 'connected']);
  });

  it('can leave a disconnected default for a connected favorite', async () => {
    const fake = fakeModels({ scope: 'home' });
    const favorite = { ...model(NO_TIER, 'openai'), favorite: true };
    const disconnected = model(GRADED, 'anthropic', { available: false });
    const rig = modelsRig({
      ...fake.member,
      load: (scope) => ({
        entries: scope === 'all' ? [disconnected, favorite] : [favorite],
        refreshedAt: undefined,
      }),
      changePreference: () => 'saved',
    });
    rig.open();
    rig.settle();
    highlight(rig, MODELS_VIEW_ROW);
    rig.press('', ENTER);
    highlight(rig, modelRowId(model(NO_TIER, 'openai')));
    rig.press('', ENTER);
    rig.settle();
    rig.press('', ENTER);
    await settleWork();
    expect(fake.saved).toEqual([{ modelId: NO_TIER, provider: 'openai' }]);
  });

  it('opens on the alias of a dated pin in force', () => {
    const fake = fakeModels({
      entries: [model(OPENAI, 'openai'), model('claude-sonnet-4-5', 'anthropic')],
      current: 'claude-sonnet-4-5-20250929',
    });
    const rig = modelsRig(fake.member);
    rig.open();
    expect(rig.step()?.highlighted).toBe(modelRowId(model('claude-sonnet-4-5', 'anthropic')));
  });

  it.each([false, true])('reapplies the exact model in a recovered chat (%s)', (recovered) => {
    const deployment = {
      provider: 'example-relay',
      model: 'Exact-Model',
      route: 'named',
      routeKey: 'a'.repeat(64),
    };
    const fake = fakeModels({ current: deployment.model, provider: deployment.provider });
    const modelEntry: ModelPickerEntry = {
      ...model(deployment.model, deployment.provider),
      deployment,
      routeId: deployment.route,
      connectionCapabilities: { tools: true, streaming: true, reasoning: undefined },
    };
    fake.setEntries([modelEntry]);
    const rig = modelsRig({
      ...fake.member,
      currentDeployment: () => deployment,
      ...(recovered ? { connectionNeedsReapply: true } : { boundToolSupport: false }),
    });
    rig.open();
    rig.settle();
    rig.press('', ENTER);
    expect(rig.step()?.index).toBe(1);
    rig.settle();
    rig.press('', ENTER);
    expect(fake.switched).toEqual([
      {
        provider: deployment.provider,
        modelId: deployment.model,
        deployment,
        reapplyConnection: true,
      },
    ]);
  });

  it('keeps a collapsed dated pin out of the rolling alias reconnect path', () => {
    const entry = { ...model(BUDGET, 'anthropic'), nativeApi: 'Messages', connectionRevision: '1' };
    const fake = fakeModels({ current: BUDGET + '-20250929', entries: [entry], effort: undefined });
    const rig = opened(fake);
    expect(rig.step()?.highlighted).toBe(modelRowId(model(BUDGET, 'anthropic')));
    rig.press('', ENTER);
    expect(formOf(rig).radio?.options.map(({ id }) => id)).not.toContain('reconnect');
    rig.settle();
    rig.press('', ENTER);
    expect(fake.switched).toEqual([]);
  });

  it('reconnects an exact native model without manufacturing a reasoning tier', () => {
    const entry = { ...model(GRADED, 'anthropic'), nativeApi: 'Messages', connectionRevision: '1' };
    const fake = fakeModels({ entries: [entry], effort: undefined });
    const rig = opened(fake);
    rig.press('', ENTER);
    const index = formOptionIndex(formOf(rig).radio, 'reconnect');
    for (let i = 0; i < index; i++) rig.press('', DOWN);
    rig.settle();
    rig.press('', ENTER);
    expect(fake.switched).toEqual([
      { modelId: GRADED, provider: 'anthropic', reapplyConnection: true },
    ]);
  });

  it('warns about account and Notes and retains the confirmed account on a same-provider switch', () => {
    const entry = { ...model(BUDGET, 'anthropic'), nativeApi: 'Messages', connectionRevision: '2' };
    const fake = fakeModels({ entries: [model(GRADED, 'anthropic'), entry] });
    let account = 'second';
    const rig = modelsRig({
      ...fake.member,
      notesForThisChat: () => true,
      captureConnection: () => {
        const reviewed = account;
        return () => account === reviewed;
      },
    });
    rig.open();
    rig.settle();
    highlight(rig, modelRowId(model(BUDGET, 'anthropic')));
    rig.press('', ENTER);
    expect(formOf(rig).guarded).toBe(true);
    expect(formOf(rig).radio?.options[0]?.warning).toContain('eligible Notes with this account');
    rig.settle();
    rig.press('', ENTER);
    expect(fake.switched[0]?.connectionCurrent?.()).toBe(true);
    account = 'third';
    expect(fake.switched[0]?.connectionCurrent?.()).toBe(false);
  });

  it.each(['keep', 'reconnect', 'limits', 'binding'])(
    'offers a deliberate reconnect for a declared private model (%s)',
    (action) => {
      const deployment = {
        provider: 'private-lab',
        model: 'Lab',
        route: 'named',
        routeKey: 'a'.repeat(64),
      };
      const entry = {
        ...model(deployment.model, deployment.provider),
        routeId: deployment.route,
        deployment,
        connectionRevision: '1',
        connectionCapabilities: { tools: true, streaming: true, reasoning: undefined },
      };
      const fake = fakeModels({
        entries: [entry],
        current: deployment.model,
        provider: deployment.provider,
      });
      const rig = modelsRig({
        ...fake.member,
        currentDeployment: () => deployment,
        boundToolSupport: true,
        changePreference: () => 'saved',
      });
      rig.open();
      rig.settle();
      rig.press('', ENTER);
      rig.settle();
      rig.press('i', {});
      const details = JSON.stringify(rig.step()?.content);
      expect(details).toContain('Streaming declared');
      expect(details).toContain('Tools declared');
      expect(details).not.toContain('Tools verified');
      rig.press('', ESC);
      const index = formOptionIndex(formOf(rig).radio, 'reconnect');
      expect(index).toBeGreaterThan(0);
      if (action !== 'keep') for (let i = 0; i < index; i++) rig.press('', DOWN);
      if (action === 'limits' || action === 'binding') {
        const changed =
          action === 'limits'
            ? { ...entry, maxOutputTokens: 100 }
            : { ...entry, connectionRevision: '2' };
        fake.setEntries([changed]);
      }
      rig.settle();
      rig.press('', ENTER);
      expect(fake.switched).toEqual(
        action === 'reconnect'
          ? [
              {
                provider: deployment.provider,
                modelId: deployment.model,
                deployment,
                reapplyConnection: true,
              },
            ]
          : [],
      );
    },
  );

  it('offers to reapply a recovered native model without a named deployment', () => {
    const fake = fakeModels({ current: NO_TIER, provider: 'openai' });
    const rig = modelsRig({ ...fake.member, connectionNeedsReapply: true });
    rig.open();
    rig.settle();
    rig.press('', ENTER);
    expect(formOf(rig).radio?.options[0]?.detail).toContain('connection update');
    expect(formOf(rig).radio?.options[0]?.detail).toContain('startup mode may be Auto');
    rig.settle();
    rig.press('', ENTER);
    expect(fake.switched).toEqual([
      { provider: 'openai', modelId: NO_TIER, reapplyConnection: true },
    ]);
  });

  it.each(['keep', 'reconnect', 'rotate'])(
    'requires a deliberate native reconnect and the same reviewed account (%s)',
    (action) => {
      const entry = {
        ...model(GRADED, 'anthropic'),
        nativeApi: 'Messages',
        connectionRevision: '1',
      };
      const fake = fakeModels({ entries: [entry] });
      const rig = modelsRig(
        {
          ...fake.member,
          saveProjectDefault: () => true,
          useNext: () => true,
          notesForThisChat: () => true,
          notesForNewChats: () => true,
          defaultProvider: () => 'openai',
        },
        { pageRows: 10 },
      );
      rig.open();
      rig.settle();
      rig.press('', ENTER);
      const form = formOf(rig);
      expect(formFits(form, 10, 66)).toBe(true);
      expect(form.radio?.initial).toBe('chat');
      const chosen = formOptionIndex(form.radio, 'reconnect');
      const rows = formLines(form, { selected: chosen }, 66, 'compact')
        .map((line) => line.text)
        .join('\n');
      expect(rows).toMatch(/Reconnect this chat +may start in Auto, resets approvals/u);
      expect(rows).toContain('eligible Notes');
      if (action !== 'keep') for (let index = 0; index < chosen; index++) rig.press('', DOWN);
      if (action === 'rotate') {
        const rotated = { ...entry, connectionRevision: '2' };
        fake.setEntries([rotated]);
      }
      rig.settle();
      rig.press('', ENTER);
      expect(fake.switched).toEqual(
        action === 'reconnect'
          ? [
              {
                provider: 'anthropic',
                modelId: GRADED,
                reasoningEffort: 'medium',
                reapplyConnection: true,
              },
            ]
          : [],
      );
      expect(rig.step()?.index).toBe(action === 'rotate' ? 0 : undefined);
      expect(fake.saved).toEqual([]);
    },
  );

  it('a config that cannot be read is the error state, with nothing to refresh, and nothing applies', async () => {
    const fake = fakeModels({ currentThrows: true });
    const rig = modelsRig(fake.member);
    rig.open();
    expect(rig.step()?.content).toBe(MODELS_SETTINGS_FAILED);
    await settleWork();
    expect(fake.calls).toEqual([]);
    rig.settle();
    rig.press('', ENTER);
    expect(rig.step()?.index).toBe(0);
  });

  it('a catalog that cannot be read is the error state, never a note', async () => {
    const fake = fakeModels({ loadThrows: true });
    const rig = modelsRig(fake.member);
    rig.open();
    expect(rig.step()?.content).toBe(MODELS_READ_FAILED);
    await settleWork();
    expect(fake.calls).toEqual(['load']);
    expect(rig.announced).toEqual([]);
  });

  it('opens nothing for a chat whose host bound no switch, or whose session has no tier setter (the routing never sends one: a wiring mistake)', () => {
    expect(modelsRig(fakeModels({ noSwitch: true }).member).open()).toEqual({
      opened: false,
      reason: 'closed',
    });
    expect(modelsRig(fakeModels({ noSetter: true }).member).open()).toEqual({
      opened: false,
      reason: 'closed',
    });
    expect(modelsRig(undefined).open()).toEqual({ opened: false, reason: 'closed' });
  });
});

describe('the refresh (popup work; the list keeps its rows meanwhile)', () => {
  it('starts the refresh of stale providers after a macrotask, on the owner, and draws the list again from a second read', async () => {
    const fake = fakeModels();
    const rig = opened(fake);
    const before = rig.step()?.content;
    if (before?.kind !== 'list') throw new Error('a list');
    expect(before.heading?.text).toContain('refreshing…');
    await settleWork();
    expect(fake.calls).toEqual(['load', 'refreshIfStale']);
    fake.setEntries([...fake.member.load().entries, model('o3', 'openai')]);
    fake.stale[0]?.resolve({ providers: [{ provider: 'openai', status: 'failed', error: 'x' }] });
    await settleWork();
    const after = rig.step()?.content;
    if (after?.kind !== 'list') throw new Error('a list');
    expect(after.heading).toMatchObject({ status: 'warning' });
    expect(after.lead).toContain("couldn't refresh OpenAI");
    expect(after.rows.map((row) => row.id)).toContain(modelRowId(model('o3', 'openai')));
  });

  it('settles a skipped background refresh without re-reading the catalog or losing the filter', async () => {
    const fake = fakeModels();
    const rig = opened(fake);
    await settleWork();
    rig.press('c', {});
    const before = rig.step();
    expect(before?.state.filter).toBe('c');
    fake.stale[0]?.resolve(undefined);
    await settleWork();
    expect(fake.calls).toEqual(['load', 'refreshIfStale']);
    expect(rig.step()).toMatchObject({
      state: { filter: 'c' },
      rows: before?.rows,
      highlighted: before?.highlighted,
    });
    const content = rig.step()?.content;
    if (content?.kind !== 'list') throw new Error('a list');
    expect(content.heading?.text).not.toContain('refreshing');
  });

  it('keeps rows and offers a local recovery when the registered connection changed', async () => {
    const fake = fakeModels();
    const rig = opened(fake);
    await settleWork();
    fake.stale[0]?.resolve({
      providers: [
        {
          provider: 'openai',
          status: 'failed',
          reason: 'connection-changed',
          error: 'Foreign response detail',
        },
        { provider: 'anthropic', status: 'failed', error: 'Foreign response detail' },
      ],
    });
    await settleWork();

    const content = rig.step()?.content;
    if (content?.kind !== 'list') throw new Error('a list');
    expect(content.lead).toContain('Restart Relavium');
    expect(content.lead).not.toContain('Foreign response detail');
    expect(content.lead).toContain('OpenAI');
    expect(content.lead).toContain("couldn't refresh Anthropic");
    expect(content.rows.length).toBeGreaterThan(0);
  });

  it('the highlight stays on the model in force when the refreshed rows land (a new model sorts before it): a bare `Enter` chain still changes nothing', async () => {
    const fake = fakeModels();
    const rig = opened(fake);
    expect(rig.step()?.highlighted).toBe(modelRowId(model(GRADED, 'anthropic')));
    await settleWork();
    fake.setEntries([model('aaa-new-model', 'anthropic'), ...fake.member.load().entries]);
    fake.stale[0]?.resolve({ providers: [{ provider: 'anthropic', status: 'refreshed' }] });
    await settleWork();
    expect(rig.step()?.rows).toContain(modelRowId(model('aaa-new-model', 'anthropic')));
    expect(rig.step()?.highlighted).toBe(modelRowId(model(GRADED, 'anthropic')));
  });

  it('a refresh that lands on step 1 while the person reads step 2 is not a new frame of the form: its settle is not restarted', async () => {
    const fake = fakeModels();
    const rig = opened(fake);
    await settleWork();
    rig.press('', ENTER); // the model in force, on to its form
    rig.settle(); // the form is seen and has settled
    fake.setEntries([model('aaa-new-model', 'anthropic'), ...fake.member.load().entries]);
    fake.stale[0]?.resolve({ providers: [{ provider: 'anthropic', status: 'refreshed' }] });
    await settleWork();
    rig.host.shown(rig.host.getSnapshot()); // the slot draws the frame the result made: the form in it is as it was
    rig.press('', ENTER); // a deliberate `Enter` the moment after, on a form that has been read
    expect(rig.host.getSnapshot().open).toBe(false);
    expect(rig.announced).toHaveLength(1); // the apply ran: the tier in force, said as `/effort` says it
  });

  it('a result for a popup that has closed lands nowhere: the catalog is not read again', async () => {
    const fake = fakeModels();
    const rig = opened(fake);
    await settleWork();
    rig.press('', ESC);
    expect(rig.host.getSnapshot().open).toBe(false);
    fake.stale[0]?.resolve(undefined);
    await settleWork();
    // The popup's signal was aborted as it closed: the result is dropped before the catalog would be read again for it.
    expect(fake.calls).toEqual(['load', 'refreshIfStale']);
  });

  it('a refresh that fails is the owner’s fault, the list stays as it was and nothing is read again for it', async () => {
    const fake = fakeModels();
    const rig = opened(fake);
    await settleWork();
    fake.stale[0]?.reject(new Error('owner stopped'));
    await settleWork();
    expect(rig.failures).toHaveLength(1);
    expect(fake.calls).toEqual(['load', 'refreshIfStale']);
    const content = rig.step()?.content;
    expect(content?.kind).toBe('list');
    if (content?.kind === 'list') expect(content.heading?.text).not.toContain('refreshing');
  });

  it('closing a pending account check cancels only the picker work', async () => {
    const fake = fakeModels();
    const rig = modelsRig({
      ...fake.member,
      refreshIfStale: () => Promise.resolve(undefined),
      refresh: (signal) =>
        new Promise((_done, fail) => {
          const abort = () => {
            const reason: unknown = signal?.reason;
            fail(reason instanceof Error ? reason : new Error('Expected an abort error.'));
          };
          if (signal?.aborted === true) abort();
          else signal?.addEventListener('abort', abort, { once: true });
        }),
    });
    expect(rig.open().opened).toBe(true);
    rig.settle();
    await settleWork();
    highlight(rig, MODELS_REFRESH_ROW);
    rig.press('', ENTER);
    await settleWork();
    rig.press('', ESC);
    await settleWork();
    expect(rig.step()).toBeUndefined();
    expect(rig.failures).toEqual([]);
  });

  it('`Enter` on the refresh row refreshes every provider (the list stays on its first step, saying so), one refresh at a time', async () => {
    const fake = fakeModels();
    const rig = opened(fake);
    await settleWork();
    fake.stale[0]?.resolve(undefined);
    await settleWork();
    highlight(rig, MODELS_REFRESH_ROW);
    rig.press('', ENTER);
    rig.press('', ENTER);
    await settleWork();
    expect(fake.calls.filter((call) => call === 'refresh')).toHaveLength(1);
    expect(rig.step()?.index).toBe(0);
    const refreshing = rig.step()?.content;
    if (refreshing?.kind !== 'list') throw new Error('a list');
    expect(refreshing.heading?.text).toContain('refreshing…');
    fake.forced[0]?.resolve({ providers: [] });
    await settleWork();
    const after = rig.step()?.content;
    if (after?.kind !== 'list') throw new Error('a list');
    expect(after.heading?.text).not.toContain('refreshing');
    // Once it has settled, the row refreshes again; nothing was switched, set or saved.
    rig.press('', ENTER);
    await settleWork();
    expect(fake.calls.filter((call) => call === 'refresh')).toHaveLength(2);
    expect(fake.switched).toEqual([]);
    expect(fake.saved).toEqual([]);
    // A letter is typing: `r` goes into the filter and refreshes nothing.
    rig.press('r', {});
    await settleWork();
    expect(fake.calls.filter((call) => call === 'refresh')).toHaveLength(2);
    expect(rig.step()?.state.filter).toBe('r');
  });
});

describe('the steps', () => {
  it('`Enter` on a model goes to its form; `Esc` comes back to the list with its highlight; `Esc` there closes and changes nothing', () => {
    const fake = fakeModels();
    const rig = opened(fake);
    highlight(rig, modelRowId(model(OPENAI, 'openai')));
    rig.press('', ENTER);
    expect(rig.step()?.index).toBe(1);
    expect(formOf(rig).summary).toContain('gpt-5');
    rig.press('', ESC);
    expect(rig.step()).toMatchObject({
      index: 0,
      highlighted: modelRowId(model(OPENAI, 'openai')),
    });
    rig.press('', ESC);
    expect(rig.host.getSnapshot().open).toBe(false);
    expect(fake.switched).toEqual([]);
    expect(fake.saved).toEqual([]);
    expect(rig.announced).toEqual([]);
  });

  it('opens a newly available model from an already open catalog-update report', () => {
    const ready = { ...model('catalog-model', 'evren'), routeId: 'default' };
    const blocked = { ...ready, available: false, connectionStatus: 'catalog_update' as const };
    const fake = fakeModels({ scope: 'home', current: undefined, entries: [blocked] });
    const repairConnection = vi.fn();
    const rig = modelsRig({ ...fake.member, changePreference: () => 'saved', repairConnection });
    expect(rig.open().opened).toBe(true);
    rig.settle();
    highlight(rig, modelRowId(blocked));
    rig.press('', ENTER);
    expect(rig.step()?.content?.kind).toBe('report');
    fake.setEntries([ready]);
    rig.settle();
    rig.press('', ENTER);
    expect(formOf(rig).summary).toContain(ready.modelId);
    expect(repairConnection).not.toHaveBeenCalled();
    expect(fake.saved).toEqual([]);
  });

  it('opens catalog review directly and resumes the original model selection after repair', () => {
    const ready = { ...model('catalog-model', 'evren'), routeId: 'account-route' };
    const blocked = { ...ready, available: false, connectionStatus: 'catalog_update' as const };
    const fake = fakeModels({ scope: 'home', current: undefined, entries: [blocked] });
    let resume: (() => void) | undefined;
    const repairConnection = vi.fn((_provider: string, after?: () => void) => {
      resume = after;
    });
    const rig = modelsRig({ ...fake.member, changePreference: () => 'saved', repairConnection });
    expect(rig.open().opened).toBe(true);
    rig.settle();
    highlight(rig, modelRowId(blocked));
    rig.press('', ENTER);
    rig.settle();
    rig.press('', ENTER);
    expect(repairConnection).toHaveBeenCalledWith('evren', expect.any(Function), 'account-route');
    expect(rig.host.getSnapshot().open).toBe(false);
    fake.setEntries([ready]);
    resume?.();
    expect(formOf(rig).summary).toContain(ready.modelId);
    expect(fake.saved).toEqual([]);
  });

  it('explains pending approval when a stale report is still open', () => {
    const blocked = {
      ...model('catalog-model', 'evren'),
      routeId: 'account-route',
      available: false,
      connectionStatus: 'catalog_update' as const,
    };
    const fake = fakeModels({ scope: 'home', current: undefined, entries: [blocked] });
    let awaitingApproval = false;
    const repairConnection = vi.fn();
    const rig = modelsRig({
      ...fake.member,
      load: (scope) =>
        awaitingApproval
          ? {
              entries: scope === 'all' ? [{ ...blocked, connectionStatus: 'review' }] : [],
              refreshedAt: undefined,
            }
          : fake.member.load(scope),
      changePreference: () => 'saved',
      repairConnection,
    });
    expect(rig.open().opened).toBe(true);
    rig.settle();
    highlight(rig, modelRowId(blocked));
    rig.press('', ENTER);
    awaitingApproval = true;
    rig.settle();
    rig.press('', ENTER);
    const report = rig.step()?.content;
    if (report?.kind !== 'report') throw new Error('Expected an availability report.');
    expect(report.lines.join(' ')).toContain('review the route');
    expect(repairConnection).not.toHaveBeenCalled();
  });

  it('keeps the exact model available for repair after approval is left unfinished', () => {
    const blocked = {
      ...model('catalog-model', 'evren'),
      routeId: 'account-route',
      available: false,
      connectionStatus: 'catalog_update' as const,
    };
    const fake = fakeModels({ scope: 'home', current: undefined, entries: [blocked] });
    let resume: (() => void) | undefined;
    let awaitingApproval = false;
    const rig = modelsRig({
      ...fake.member,
      load: (scope) =>
        awaitingApproval
          ? {
              entries: scope === 'all' ? [{ ...blocked, connectionStatus: 'review' }] : [],
              refreshedAt: undefined,
            }
          : fake.member.load(scope),
      changePreference: () => 'saved',
      repairConnection: (_provider, after) => {
        resume = after;
      },
    });
    expect(rig.open().opened).toBe(true);
    rig.settle();
    highlight(rig, modelRowId(blocked));
    rig.press('', ENTER);
    rig.settle();
    rig.press('', ENTER);
    awaitingApproval = true;
    resume?.();
    expect(rig.step()?.highlighted).toBe(modelRowId(blocked));
    expect(rig.step()?.content?.kind).toBe('list');
    expect(fake.saved).toEqual([]);
  });

  it('focuses the first available model when no model is set', () => {
    const unavailable = { ...model('early', 'evren'), available: false, routeId: 'default' };
    const available = { ...model('ready', 'evren'), routeId: 'default' };
    const rig = opened(
      fakeModels({ scope: 'home', current: undefined, entries: [unavailable, available] }),
    );
    expect(rig.step()?.highlighted).toBe(modelRowId(available));
    rig.press('', ENTER);
    expect(rig.step()?.content?.kind).toBe('form');
  });

  it('returns to the list when a route loses access while its selection is open', () => {
    const fake = fakeModels();
    const rig = opened(fake);
    highlight(rig, modelRowId(model(OPENAI, 'openai')));
    rig.press('', ENTER);
    rig.settle();
    fake.setEntries([
      model(OPENAI, 'openai', { available: false, unavailableReason: 'not-on-key' }),
    ]);
    rig.press('', ENTER);
    expect(rig.step()?.index).toBe(0);
    expect(fake.switched).toEqual([]);
    expect(fake.saved).toEqual([]);
  });

  it('a form entered again opens on its initial options: a scope or tier left on it for another model is not carried over', () => {
    const fake = fakeModels();
    const rig = opened(fake);
    highlight(rig, modelRowId(model(OPENAI, 'openai')));
    rig.press('', ENTER);
    const before = rig.host.getSnapshot().frame?.steps[1];
    rig.press('', RIGHT); // a tier
    rig.press('', DOWN); // "New chats"
    const moved = rig.host.getSnapshot().frame?.steps[1];
    expect(moved?.selected).toBe(1);
    expect(moved?.tab).not.toBe(before?.tab);
    rig.press('', ESC);
    highlight(rig, modelRowId(model(GRADED, 'anthropic')));
    rig.press('', ENTER);
    const again = rig.host.getSnapshot().frame?.steps[1];
    expect(again?.selected).toBe(0); // "This chat"
    expect(again?.tab).toBe(formOptionIndex(formOf(rig).tabs, undefined)); // the tier in force
  });

  it('a model this person cannot use cannot be highlighted, so it is never chosen', () => {
    const rig = opened(fakeModels());
    for (let i = 0; i < 10; i += 1) rig.press('', DOWN);
    expect(rig.step()?.highlighted).not.toBe(modelRowId(model('gemini-2.5-pro', 'gemini')));
    expect(rig.step()?.highlighted).not.toBe('unavailable-section');
  });

  it('the filter finds a model by its provider', () => {
    const rig = opened(fakeModels());
    for (const letter of 'openai') rig.press(letter);
    // The row that refreshes the list stays under any filter (it was `Ctrl+R` on the picker this replaced).
    expect(rig.step()?.rows).toEqual([
      modelRowId(model(OPENAI, 'openai')),
      modelRowId(model(NO_TIER, 'openai')),
      MODELS_REFRESH_ROW,
    ]);
  });

  it('the filter finds a model by the name its provider gives it, which the row does not draw', () => {
    const fake = fakeModels({
      entries: [
        model(GRADED, 'anthropic', { displayName: 'Claude Sonnet 4.6' }),
        model(OPENAI, 'openai', { displayName: 'GPT-5' }),
      ],
    });
    const rig = opened(fake);
    for (const letter of 'sonnet 4.6') rig.press(letter);
    expect(rig.step()?.rows).toEqual([modelRowId(model(GRADED, 'anthropic')), MODELS_REFRESH_ROW]);
  });

  it('a filter that matches no model leaves the refresh row, which still asks the providers again', async () => {
    const fake = fakeModels();
    const rig = opened(fake);
    await settleWork();
    fake.stale[0]?.resolve(undefined); // the refresh the popup started on opening has landed: one refresh at a time
    await settleWork();
    for (const letter of 'zzzz') rig.press(letter);
    expect(rig.step()?.rows).toEqual([MODELS_REFRESH_ROW]);
    expect(rig.step()?.highlighted).toBe(MODELS_REFRESH_ROW);
    rig.settle();
    rig.press('', ENTER);
    await settleWork();
    expect(fake.calls).toContain('refresh');
  });

  it('an answer before the popup was seen and settled is dropped (the opening guard)', () => {
    const fake = fakeModels();
    const rig = modelsRig(fake.member);
    rig.open();
    rig.press('', ENTER);
    expect(rig.step()?.index).toBe(0);
  });
});

describe('applying in a chat (the popup closes first)', () => {
  it('`This chat` with another model is the host’s reseat, with the tier chosen; nothing is announced (the reseat writes its marker)', () => {
    const fake = fakeModels();
    const rig = opened(fake);
    highlight(rig, modelRowId(model(OPENAI, 'openai')));
    rig.press('', ENTER);
    rig.press('', RIGHT);
    rig.press('', UP); // another provider: "This chat" is chosen, not pre-selected (ADR-0148 §3)
    rig.settle(); // the form as it is now is seen and settles (its own frame)
    rig.press('', ENTER);
    expect(rig.host.getSnapshot().open).toBe(false);
    expect(fake.switched).toEqual([
      { modelId: OPENAI, provider: 'openai', reasoningEffort: 'high' },
    ]);
    expect(fake.calls.filter((call) => call !== 'load' && call !== 'refreshIfStale')).toEqual([
      'switch',
    ]);
    expect(rig.announced).toEqual([]);
  });

  it('a model with no tier is switched to with none (the reseat drops the old tier)', () => {
    const fake = fakeModels();
    const rig = opened(fake);
    highlight(rig, modelRowId(model(NO_TIER, 'openai')));
    rig.press('', ENTER);
    rig.press('', UP); // another provider: "This chat" is chosen, not pre-selected (ADR-0148 §3)
    rig.settle();
    rig.press('', ENTER);
    expect(fake.switched).toEqual([{ modelId: NO_TIER, provider: 'openai' }]);
  });

  it('with no tier in force the form opens on a stand-in: left alone, a bare chain sets nothing and says only that this is the model', async () => {
    const fake = fakeModels({ effort: undefined });
    const rig = opened(fake);
    await settleWork();
    rig.press('', ENTER);
    rig.settle();
    rig.press('', ENTER);
    expect(rig.host.getSnapshot().open).toBe(false);
    expect(fake.tiers).toEqual([]);
    expect(rig.announced).toEqual([`Already on ${GRADED}.`]);
  });

  it('with no tier in force, another model is switched to with the tier the form showed (ADR-0066 §6), and with the one it was moved to', () => {
    const left = fakeModels({ effort: undefined });
    const a = opened(left);
    highlight(a, modelRowId(model(OPENAI, 'openai')));
    a.press('', ENTER);
    a.press('', UP); // another provider: "This chat" is chosen (ADR-0148 §3)
    a.settle();
    a.press('', ENTER);
    expect(left.switched).toEqual([
      { modelId: OPENAI, provider: 'openai', reasoningEffort: 'medium' },
    ]);
    const moved = fakeModels({ effort: undefined });
    const b = opened(moved);
    highlight(b, modelRowId(model(OPENAI, 'openai')));
    b.press('', ENTER);
    b.press('', RIGHT);
    b.press('', UP);
    b.settle();
    b.press('', ENTER);
    expect(moved.switched).toEqual([
      { modelId: OPENAI, provider: 'openai', reasoningEffort: 'high' },
    ]);
  });

  it('"New chats" is judged against the provider NEW CHATS use, not the chat’s own: a chat bound to another agent sees the truth', () => {
    // A chat on `gpt-5` (OpenAI, bound to an agent) while the default model of new chats is `claude-sonnet-4-6` (Anthropic).
    const bound = (modelId: string) => {
      const fake = fakeModels({ current: OPENAI, provider: 'openai', defaultModel: GRADED });
      const rig = opened(fake);
      highlight(rig, modelRowId(model(modelId, modelId === GRADED ? 'anthropic' : 'openai')));
      rig.press('', ENTER);
      return { rig, form: formOf(rig) };
    };
    const toAnthropic = bound(GRADED);
    // This chat would move from OpenAI to Anthropic; new chats are already on Anthropic: no false "move", no line at all.
    expect(toAnthropic.form.radio?.options[0]?.warning).toContain('from OpenAI to Anthropic');
    expect(toAnthropic.form.radio?.options[1]?.warning).toBeUndefined();
    const toOpenAi = bound(NO_TIER);
    // Same provider as the chat, but NOT the default's: new chats would start sending to OpenAI, and the line says from where.
    expect(toOpenAi.form.radio?.options[0]?.warning).toBeUndefined();
    expect(toOpenAi.form.radio?.options[1]?.warning).toBe(
      'New chats move from Anthropic to OpenAI. Your messages in them are sent to OpenAI.',
    );
  });

  it('with no default configured, new chats are taken to start where this chat is: a pick of its own provider is neither guarded nor warned', () => {
    // The zero-config chat: the key-aware fallback gives new chats the provider the person already uses; nothing is read to say otherwise.
    const fake = fakeModels({ current: OPENAI, provider: 'openai', defaultModel: undefined });
    const rig = opened(fake);
    highlight(rig, modelRowId(model(NO_TIER, 'openai')));
    rig.press('', ENTER);
    const form = formOf(rig);
    expect(form.guarded).toBeUndefined();
    expect(form.radio?.options[1]?.warning).toBeUndefined();
    // ... and another provider's model still is, with where new chats would go.
    const other = opened(fakeModels({ current: OPENAI, provider: 'openai' }));
    highlight(other, modelRowId(model(GRADED, 'anthropic')));
    other.press('', ENTER);
    expect(formOf(other).guarded).toBe(true);
  });

  it('a persisted default provider is the one new chats use, whatever the catalog says of the default model (ADR-0059)', () => {
    // The default model is Anthropic's in the catalog, but the config persists `default_provider = "openai"` for it: new chats go to OpenAI.
    const fake = fakeModels({ defaultModel: GRADED, defaultProvider: 'openai' });
    const rig = opened(fake);
    highlight(rig, modelRowId(model(BUDGET, 'anthropic'))); // an Anthropic model, the chat's own provider and the catalog's reading of the default
    rig.press('', ENTER);
    const form = formOf(rig);
    expect(form.guarded).toBe(true); // the chats to come DO change provider
    expect(form.radio?.options[1]?.warning).toBe(
      'New chats move from OpenAI to Anthropic. Your messages in them are sent to Anthropic.',
    );
  });

  it('with no tier in force, "New chats" saves the tier the form shows, the stand-in included (ADR-0066 §6: what is shown is what is saved)', async () => {
    const fake = fakeModels({ effort: undefined });
    const rig = opened(fake);
    rig.press('', ENTER); // the model in force: the form for the same model
    rig.press('', DOWN); // "New chats"
    rig.settle();
    rig.press('', ENTER);
    await settleWork();
    expect(fake.saved).toEqual([
      { modelId: GRADED, provider: 'anthropic', reasoningEffort: 'medium' },
    ]);
  });

  it('`This chat` with the model in force and another tier is the session’s tier, said as `/effort` says it', () => {
    const fake = fakeModels();
    const rig = opened(fake);
    rig.press('', ENTER);
    rig.press('', LEFT);
    rig.settle(); // the form as it is now is seen and settles (its own frame)
    rig.press('', ENTER);
    expect(fake.tiers).toEqual(['low']);
    expect(fake.switched).toEqual([]);
    expect(rig.announced).toEqual(['Reasoning effort: low · applies to the next message']);
  });

  it('a bare `Enter` chain changes nothing and says so: the model in force with its tier', () => {
    const fake = fakeModels();
    const rig = opened(fake);
    rig.press('', ENTER);
    rig.settle();
    rig.press('', ENTER);
    expect(fake.tiers).toEqual([]);
    expect(fake.switched).toEqual([]);
    expect(fake.saved).toEqual([]);
    expect(rig.announced).toEqual(['Already at reasoning effort medium.']);
  });

  it('the model in force with no tier: nothing changes, and says so', () => {
    const fake = fakeModels({ current: NO_TIER, provider: 'openai' });
    const rig = opened(fake);
    rig.press('', ENTER);
    rig.settle();
    rig.press('', ENTER);
    expect(fake.calls.filter((call) => call !== 'load' && call !== 'refreshIfStale')).toEqual([]);
    expect(rig.announced).toEqual(['Already on gpt-4o.']);
  });

  it('`New chats` hands off to the writer once the key was handled, and announces its result; this chat is untouched', async () => {
    const fake = fakeModels();
    const rig = opened(fake);
    highlight(rig, modelRowId(model(BUDGET, 'anthropic')));
    rig.press('', ENTER);
    rig.press('', DOWN);
    rig.settle(); // the form as it is now is seen and settles (its own frame)
    rig.press('', ENTER);
    expect(rig.host.getSnapshot().open).toBe(false);
    // Handed off: the writer runs after a macrotask, never inside the key's handler.
    expect(fake.saved).toEqual([]);
    await settleWork();
    expect(fake.saved).toEqual([
      { modelId: BUDGET, provider: 'anthropic', reasoningEffort: 'medium' },
    ]);
    await settleWork();
    // `Default model: claude-sonnet-4-5 · applies to new chats` is 55 columns: the shorter sentence is said whole.
    expect(rig.announced).toEqual(['Default for new chats: claude-sonnet-4-5']);
    expect(fake.switched).toEqual([]);
    expect(fake.tiers).toEqual([]);
  });

  it('a refused default is said, and a writer that throws anyway is said as a failed save and is the owner’s fault (nobody is left without word)', async () => {
    const refused = fakeModels({
      save: () => Promise.resolve({ kind: 'refused', reason: 'symlink' }),
    });
    const rig = opened(refused);
    rig.press('', ENTER);
    rig.press('', DOWN);
    rig.settle(); // the form as it is now is seen and settles (its own frame)
    rig.press('', ENTER);
    await settleWork();
    await settleWork();
    expect(rig.announced).toEqual(['Default not saved: the config is a symbolic link']);

    const thrown = fakeModels({ save: () => Promise.reject(new Error('a defect')) });
    const other = opened(thrown);
    other.press('', ENTER);
    other.press('', DOWN);
    other.settle(); // the form as it is now is seen and settles (its own frame)
    other.press('', ENTER);
    await settleWork();
    await settleWork();
    expect(other.announced).toEqual(['The default model could not be saved']);
    expect(other.failures).toHaveLength(1);
  });

  it('the hand-off is entered on the port’s owner, so the host’s teardown joins the write; an owner that refuses starts no write, and says so', async () => {
    const fake = fakeModels();
    const rig = opened(fake);
    await settleWork();
    const before = rig.entered.length;
    rig.press('', ENTER);
    rig.press('', DOWN);
    rig.settle(); // the form as it is now is seen and settles (its own frame)
    rig.press('', ENTER);
    expect(rig.entered.length).toBe(before + 1);
    await settleWork();
    expect(fake.saved).toHaveLength(1);

    const refusing = fakeModels();
    const closing = modelsRig(refusing.member, { refuseEntry: true });
    closing.open();
    closing.settle();
    closing.press('', ENTER);
    closing.press('', DOWN);
    closing.settle(); // the form as it is now is seen and settles (its own frame)
    closing.press('', ENTER);
    await settleWork();
    expect(refusing.saved).toEqual([]);
    expect(closing.announced).toEqual(['The default model could not be saved']);
    expect(closing.failures.length).toBeGreaterThan(0);
  });

  it('a chat that cannot save a default offers no `New chats`: its `Enter` is this chat', () => {
    const fake = fakeModels({ noWriter: true });
    const rig = opened(fake);
    highlight(rig, modelRowId(model(OPENAI, 'openai')));
    rig.press('', ENTER);
    expect(formOf(rig).radio).toBeUndefined();
    rig.settle();
    rig.press('', ENTER);
    expect(fake.switched).toHaveLength(1);
  });
});

describe('applying on the bare Home (the default of new chats)', () => {
  it('another model is handed off to the writer, its tier with it', async () => {
    const fake = fakeModels({ scope: 'home' });
    const rig = opened(fake);
    highlight(rig, modelRowId(model(OPENAI, 'openai')));
    rig.press('', ENTER);
    expect(formOf(rig).radio).toBeUndefined();
    rig.settle();
    rig.press('', ENTER);
    await settleWork();
    await settleWork();
    expect(fake.saved).toEqual([
      { modelId: OPENAI, provider: 'openai', reasoningEffort: 'medium' },
    ]);
    expect(rig.announced).toEqual(['Default model: gpt-5 · applies to new chats']);
  });

  it('the default in force with its tier is not written again (a bare `Enter` chain changes nothing)', async () => {
    const fake = fakeModels({ scope: 'home' });
    const rig = opened(fake);
    rig.press('', ENTER);
    rig.settle();
    rig.press('', ENTER);
    await settleWork();
    expect(fake.saved).toEqual([]);
    expect(rig.announced).toEqual(['Already the default: claude-sonnet-4-6']);
  });

  it('the default in force with another tier is written (the tier is part of the default)', async () => {
    const fake = fakeModels({ scope: 'home' });
    const rig = opened(fake);
    rig.press('', ENTER);
    rig.press('', RIGHT);
    rig.settle(); // the form as it is now is seen and settles (its own frame)
    rig.press('', ENTER);
    await settleWork();
    expect(fake.saved).toEqual([
      { modelId: GRADED, provider: 'anthropic', reasoningEffort: 'high' },
    ]);
  });
});

describe('rendered model identity during refresh (ADR-0212)', () => {
  it('rechecks an inferred current provider if a second deployment appears', () => {
    const east = { ...model('shared-model', 'north'), routeId: 'east' };
    const west = { ...east, routeId: 'west' };
    const fake = fakeModels({ entries: [east], current: east.modelId, provider: undefined });
    const rig = opened(fake);
    rig.press('', ENTER);
    rig.settle();
    fake.setEntries([east, west]);
    rig.press('', ENTER);
    expect(rig.step()?.index).toBe(0);
    expect(fake.switched).toEqual([]);
    expect(fake.saved).toEqual([]);
    rig.settle();
    rig.press('', ENTER);
    expect(formOf(rig).radio?.options[0]?.warning).toContain('This chat moves to north');
  });

  it.each(['type', 'paste'])(
    'releases a renamed selection on a new search edit (%s)',
    async (edit) => {
      const first = { ...model('A', 'north'), routeId: 'east', alias: 'Best' };
      const next = { ...model('B', 'north'), routeId: 'west', alias: 'BestX' };
      const fake = fakeModels({ entries: [first, next], current: undefined });
      const rig = opened(fake);
      rig.host.paste('Best');
      expect(rig.step()?.highlighted).toBe(modelRowId(first));
      await settleWork();
      const renamed = { ...first, alias: 'New' };
      fake.setEntries([renamed, next]);
      fake.stale[0]?.resolve({ providers: [{ provider: 'north', status: 'refreshed' }] });
      await settleWork();
      rig.settle();
      expect(rig.step()?.highlighted).toBe(modelRowId(first));
      if (edit === 'type') rig.press('X');
      else rig.host.paste('X');
      expect(rig.step()?.rows).not.toContain(modelRowId(first));
      expect(rig.step()?.highlighted).toBe(modelRowId(next));
      rig.press('', ENTER);
      expect(formOf(rig).summary).toContain('west');
    },
  );
  it('keeps a disappearing exact result inert through repeated Enter, then allows deliberate movement', async () => {
    const first = { ...model('Same', 'north'), routeId: 'east' };
    const next = { ...first, routeId: 'west' };
    const fake = fakeModels({ entries: [first, next], current: undefined });
    const rig = opened(fake);
    rig.host.paste('north/Same');
    expect(rig.step()?.highlighted).toBe(modelRowId(first));
    await settleWork();
    fake.setEntries([next]);
    fake.stale[0]?.resolve({ providers: [{ provider: 'north', status: 'refreshed' }] });
    await settleWork();
    rig.settle();
    expect(rig.step()?.highlighted).toBe(modelRowId(first));
    expect(JSON.stringify(rig.step()?.content)).toContain('No longer available');
    rig.press('', ENTER);
    rig.press('', { ...ENTER, eventType: 'repeat' });
    rig.settle();
    rig.press('', ENTER);
    expect(rig.step()?.index).toBe(0);
    expect(fake.switched).toEqual([]);
    expect(fake.saved).toEqual([]);
    rig.press('', DOWN);
    expect(rig.step()?.highlighted).toBe(modelRowId(next));
  });

  it.each([
    { effectiveRateLabel: 'New usage rate' },
    { connectionRevision: 'new account' },
    { maxOutputTokens: 128 },
    { protocol: 'openai-responses' },
    { toolsQualified: true },
  ])('cancels a pending form after a material change %o', async (change) => {
    const row = { ...model('Model', 'north'), routeId: 'east' };
    const fake = fakeModels({ entries: [row], current: undefined });
    const rig = opened(fake);
    rig.press('', ENTER);
    expect(rig.step()?.index).toBe(1);
    await settleWork();
    fake.setEntries([{ ...row, ...change }]);
    fake.stale[0]?.resolve({ providers: [{ provider: 'north', status: 'refreshed' }] });
    await settleWork();
    expect(rig.step()?.index).toBe(0);
    expect(fake.saved).toEqual([]);
    expect(fake.switched).toEqual([]);
  });

  it('revalidates the selected price at apply even without a refresh notification', () => {
    const row = {
      ...model('Model', 'north'),
      routeId: 'east',
      deployment: { provider: 'north', model: 'Model', route: 'east', routeKey: 'a'.repeat(64) },
    };
    const fake = fakeModels({ entries: [row], current: undefined });
    let label = 'Earlier price';
    const rig = modelsRig({
      ...fake.member,
      inspectPrice: () => ({ kind: 'metered', selectable: true, label }),
    });
    rig.open();
    rig.settle();
    rig.press('', ENTER);
    rig.settle();
    label = 'Changed price';
    rig.press('', ENTER);
    expect(rig.step()?.index).toBe(0);
    expect(fake.switched).toEqual([]);
    expect(fake.saved).toEqual([]);
  });
});

it('relaxes search only for a tool-qualified child and restores the exact search on Escape', () => {
  const ready = {
    ...model('Tool', 'east'),
    routeId: 'approved',
    toolsQualified: true,
    connectionCapabilities: { tools: true, streaming: true, reasoning: undefined },
  };
  const blocked = { ...model('Text', 'west'), toolRestriction: 'Text only' };
  const hidden = { ...ready, hidden: true, routeId: 'hidden' };
  const native = {
    ...model(GRADED, 'anthropic'),
    nativeApi: 'Messages',
    features: ['tools'] as const,
  };
  const filters = new ModelViewFilters();
  const options = filters.options([native], (id) => id);
  expect(options.rows.find((row) => row.id === 'features:tools')?.label).toBe('Tools (declared)');
  filters.choose('features:tools', options.byId);
  expect(filters.matches(native)).toBe(true);
  const fake = fakeModels({ entries: [ready, blocked, hidden, native], current: undefined });
  const rig = modelsRig({ ...fake.member, changePreference: () => 'saved' });
  rig.open();
  rig.settle();
  rig.host.paste('Text');
  highlight(rig, MODELS_TOOLS_ROW);
  expect(JSON.stringify(rig.step()?.content)).toContain('Show models with verified tools');
  const original = rig.step()?.state;
  rig.press('', ENTER);
  rig.settle();
  expect(rig.step()?.rows).toEqual([modelRowId(ready)]);
  expect(rig.step()?.content).toMatchObject({ lead: 'Temporarily cleared search' });
  rig.press('', ESC);
  expect(rig.step()?.state).toEqual(original);
  expect(fake.switched).toEqual([]);
  expect(fake.saved).toEqual([]);
});
