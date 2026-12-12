import { expect, vi } from 'vitest';
import { catalogPricing, LlmProviderError, type LlmProvider } from '@relavium/llm';
import { createModelDiagnosticStore } from '@relavium/db';
import { nativeCheckTarget, runNativeCheck } from '../providers/model-diagnostic.js';
import { CHAT_TEXT_CAPABILITY_FLAGS } from '../test-support.js';
import {
  entryModelCandidates,
  entryProvider,
  resolveEntryModel,
} from '../commands/chat-entry-model.js';
import { modelRowId } from '../popups/models-popup.js';
import {
  fakeModels,
  modelsRig,
  DOWN,
  UP,
  ENTER,
  settleWork,
} from '../popups/models.test-support.js';
import { effortTiersFor } from '../chat/effort-notice.js';
import type { ModelPickerEntry } from './model-catalog-view.js';
import type { ProviderResolver } from './providers.js';
import { responsesPilotChoice } from './official-responses-pilot.js';
import { agentFor, now, save, type setup } from './official-responses-pilot.test-support.js';

type Home = ReturnType<typeof setup>;

function candidate(modelId: string, binding: string): ModelPickerEntry {
  const agent = agentFor(modelId);
  const selection = responsesPilotChoice(agent, 'authored', now(), binding);
  const pricing = catalogPricing(modelId);
  if (!selection || pricing?.provider !== 'openai') throw new Error('Unqualified fixture row');
  const { route, routeKey, protocol } = selection.entries[0].deployment;
  return {
    modelId,
    provider: 'openai',
    displayName: modelId,
    pricing,
    pricingSource: 'catalog',
    priceKnown: true,
    deprecated: false,
    available: true,
    contextWindowTokens: pricing.contextWindowTokens,
    maxOutputTokens: pricing.maxOutputTokens,
    effortTiers: effortTiersFor(modelId, 'openai'),
    routeId: route,
    protocol,
    connectionRevision: binding,
    destination: 'https://api.openai.com/v1',
    toolsQualified: true,
    deployment: { model: modelId, provider: 'openai', route, routeKey },
  };
}

function highlight(rig: ReturnType<typeof modelsRig>, row: ModelPickerEntry) {
  const id = modelRowId(row);
  const ids = rig.step()?.rows ?? [];
  const index = ids.indexOf(id);
  const distance = index - ids.indexOf(rig.step()?.highlighted ?? '');
  for (let i = 0; i < Math.abs(distance); i++) rig.press('', distance > 0 ? DOWN : UP);
  expect(rig.step()?.highlighted).toBe(id);
}

/** Only this isolated fixture offers an official named entry. The live shell
 * still rejects a built-in --route. Carry the selected pair into the fixture's
 * explicit route, never infer a route from a model ID in a shipping host. */
export function choose(
  home: Home,
  model: string,
  surface: 'picker' | 'shell',
  access: 'authored' | 'text-only',
) {
  const row = candidate(model, home.binding);
  let choice;
  if (surface === 'shell') {
    const candidates = entryModelCandidates(
      { provider: entryProvider('openai'), model },
      home.homeDir,
      undefined,
    );
    const { resolver } = home;
    expect(() => resolveEntryModel(candidates, resolver, 'responses')).toThrow();
    const selected = resolveEntryModel(candidates, resolver);
    if (!selected) throw new Error('No shell choice');
    choice = { ...selected, deployment: row.deployment, reasoningEffort: 'max' as const };
  } else {
    const fake = fakeModels({
      entries: [row],
      current: 'gpt-4o',
      provider: 'openai',
      effort: 'max',
      noWriter: true,
    });
    const rig = modelsRig(fake.member);
    expect(rig.open().opened).toBe(true);
    rig.settle();
    highlight(rig, row);
    rig.press('', ENTER);
    rig.settle();
    rig.press('', ENTER);
    expect(fake.switched).toHaveLength(1);
    choice = fake.switched[0];
  }
  if (!choice) throw new Error('No model choice');
  expect(choice).toMatchObject({
    provider: 'openai',
    modelId: model,
    deployment: row.deployment,
    reasoningEffort: 'max',
  });
  const agent = {
    ...agentFor(choice.modelId),
    provider: choice.provider,
    reasoning_effort: choice.reasoningEffort,
  };
  const selection = save(home.db, agent, access, home.binding);
  expect(selection.entries[0].deployment).toEqual({
    provider: choice.provider,
    route: choice.deployment?.route,
    routeKey: choice.deployment?.routeKey,
    protocol: 'openai-responses',
    kind: 'official',
  });
  return selection;
}

export async function refreshBeforeEnter(home: Home, model: string) {
  const row = candidate(model, home.binding);
  const fake = fakeModels({ entries: [row], current: 'gpt-4o', provider: 'openai', effort: 'max' });
  const rig = modelsRig(fake.member);
  expect(rig.open().opened).toBe(true);
  rig.settle();
  highlight(rig, row);
  rig.press('', ENTER);
  expect(rig.step()?.index).toBe(1);
  await settleWork();
  const changed = { ...row, connectionRevision: 'changed' };
  fake.setEntries([changed]);
  fake.stale[0]?.resolve({ providers: [{ provider: 'openai', status: 'refreshed' }] });
  await settleWork();
  expect(rig.step()?.index).toBe(0);
  rig.press('', { ...ENTER, eventType: 'repeat' });
  expect(fake.switched).toEqual([]);
  expect(fake.saved).toEqual([]);
}

/** A rejected optional Chat Completions check must leave the saved connection usable. */
export async function checkStarter(home: Home) {
  const host = { db: home.db, requiresVerifiedPrice: () => false };
  const generate = vi.fn<LlmProvider['generate']>(() =>
    Promise.reject(
      new LlmProviderError({
        provider: 'openai',
        status: 403,
        kind: 'auth',
        retryable: false,
        message: 'Model refused',
      }),
    ),
  );
  const resolver: ProviderResolver = {
    ...home.resolver,
    resolveProvider: () => ({
      id: 'openai',
      officialProtocol: 'openai-chat',
      supports: CHAT_TEXT_CAPABILITY_FLAGS,
      generate,
      stream: () => {
        throw new Error('Expected only a bounded check');
      },
    }),
  };
  const target = nativeCheckTarget(host, resolver, 'openai');
  if (!target) throw new Error('No diagnostic target');
  expect(target).toMatchObject({
    model: 'gpt-5.4-mini',
    protocol: 'Chat Completions',
    maxTokens: 16,
  });
  expect(generate).not.toHaveBeenCalled();
  const result = await runNativeCheck(host, resolver, target, 'test');
  expect(result.ok).toBe(false);
  expect(result.detail).toContain('Access denied');
  expect(generate).toHaveBeenCalledTimes(1);
  expect(generate.mock.calls[0]?.[0]).toMatchObject({ model: target.model, maxTokens: 16 });
  expect(createModelDiagnosticStore(home.db).recent()).toMatchObject([
    {
      status: 'refused',
      operation: 'test',
      model: target.model,
      bindingRevision: target.bindingRevision,
    },
  ]);
  expect(home.providers.list()).toHaveLength(1);
}
