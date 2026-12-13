import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProviderDraftStore } from '@relavium/db/provider-drafts';
import { expect, it, vi } from 'vitest';

import { globalConfigDir } from '../config/paths.js';
import { createProviderResolver } from '../engine/providers.js';
import { bundledProviderSetup } from '../engine/signed-catalog/setup-proposals.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import { openSessionStore } from '../history/session-open.js';
import { changePortableProviderKey } from '../home/portable-provider-key.js';
import * as discovery from '../providers/route-discovery.js';
import { prepareProviderRouteReview } from '../providers/route-preview.js';
import type { NativePromptFlow } from '../render/tui/native-prompt-channel.js';
import * as keychainPort from '../secrets/os-keychain.js';
import { assertCatalogDraftBindings, catalogDraftBinding } from './catalog-draft-route.js';
import type { DraftHostOptions } from './draft.js';
import { generatePrivateDraft, preparePrivateDraft } from './private-drafts.js';

const agent = `id: summary
provider: evren
model: deepseek-v4.1-flash
system_prompt: Summarize text only.
tools: []
`;

it
  .skipIf(process.platform === 'win32')
  .each(['prepare', 'rotate', 'toggle', 'omitted', 'project', 'limit', 'quota', 'screen'] as const)(
  'uses exact catalog auth and separate draft grants in %s',
  async (mode) => {
    await preparePermissionState();
    const home = mkdtempSync(join(tmpdir(), 'relavium-catalog-drafting-'));
    const directory = globalConfigDir(home);
    const opened = openSessionStore(home);
    const signal = new AbortController().signal;
    const keys = new Map<string, string>();
    const keychain = vi.spyOn(keychainPort, 'createOsKeychainStore').mockReturnValue({
      get: (account) => keys.get(account) ?? null,
      set: (account, key) => void keys.set(account, key),
      delete: (account) => keys.delete(account),
    });
    const account = vi.spyOn(discovery, 'discoverApprovedProviderModels').mockResolvedValue({
      kind: 'complete',
      models:
        mode === 'limit'
          ? [{ id: 'deepseek-v4.1-flash', capabilities: {}, maxOutputTokens: 128 }]
          : [{ id: 'gemma-4-31b', capabilities: {} }],
    });
    try {
      const evren = bundledProviderSetup('evren');
      if (evren === undefined) throw new Error('Missing EVREN fixture');
      const drafts = createProviderDraftStore(opened.db);
      const staged = drafts.stage(evren, { catalogManaged: true });
      if (staged.kind !== 'created') throw new Error('Expected an imported EVREN definition');
      const route = prepareProviderRouteReview(staged.draft.definition, 'default');
      if (route === undefined) throw new Error('Missing EVREN fixture route');
      expect(
        await drafts.approveRoute({
          provider: 'evren',
          route: 'default',
          routeKey: route.routeKey,
          definitionSha256: staged.draft.definitionSha256,
          draftRevision: 1,
          expectedApprovalRevision: null,
          authority: { kind: 'interactive', credentialSource: 'keychain' },
        }),
      ).toMatchObject({ kind: 'approved' });
      const changeLifecycle = (state: 'disabled' | 'enabled') => {
        const saved = drafts.inspect('evren', 'default');
        if (saved === undefined) throw new Error('Expected an approved connection');
        expect(
          drafts.changeLifecycle(
            {
              provider: 'evren',
              expectedVersion: saved.draft,
              expectedLifecycle: saved.lifecycle,
              state,
            },
            () => true,
          ),
        ).toMatchObject({ kind: 'saved', lifecycle: { state } });
      };
      let fixtureKey = 'fixture-authoring-key';
      const unexpected = () => Promise.reject(new Error('Unexpected setup prompt'));
      const flow: NativePromptFlow = {
        begin: () => signal,
        end: () => Promise.resolve(),
        cancel: () => undefined,
        note: () => undefined,
        busy: () => undefined,
        confirm: unexpected,
        text: unexpected,
        pick: unexpected,
        select: unexpected,
        password: () => Promise.resolve(fixtureKey),
      };
      const assertAdmitting = () => signal.throwIfAborted();
      const saveKey = () =>
        changePortableProviderKey(directory, 'evren', 'default', 'key', {
          flow,
          prompt: flow,
          signal,
          assertAdmitting,
        });
      expect(await saveKey()).toEqual({ kind: 'saved', revision: 1 });
      const providers = createProviderResolver({}, undefined, {
        reviewedRoutes: { home, cwd: home },
      });
      const selected = providers.inspectModelDeployment?.('evren', 'deepseek-v4.1-flash');
      if (selected === undefined) throw new Error('Missing bound EVREN fixture');
      const project = `schema_version: '1.0'
workflow:
  id: cross-model
  agents:
    - id: review
      provider: evren
      model: gemma-4-31b
      system_prompt: Summarize the input text.
      tools: []
  nodes:
    - { id: start, type: input }
    - { id: main, type: agent, agent_ref: review }
    - { id: out, type: output }
  edges:
    - { from: start, to: main }
    - { from: main, to: out }
`;
      const generate = vi
        .fn<NonNullable<DraftHostOptions['generate']>>()
        .mockImplementation(async (request) => {
          if (request.prompt !== 'authoring') throw new Error('Expected an authoring request');
          expect(request.catalogDraft).toBeDefined();
          expect(request.maxOutputTokens).toBe(mode === 'limit' ? 128 : 4096);
          expect(JSON.parse(request.user)).toMatchObject({
            request: 'Summarize approved text',
            provider: 'evren',
            model: 'deepseek-v4.1-flash',
            allowedTools: [],
          });
          request.catalogDraft?.assertCurrent();
          if (mode === 'rotate') {
            fixtureKey = 'fixture-authoring-new-key';
            expect(await saveKey()).toEqual({ kind: 'saved', revision: 2 });
          }
          if (mode === 'toggle') {
            changeLifecycle('disabled');
            changeLifecycle('enabled');
          }
          if (mode === 'quota')
            return {
              kind: 'failed',
              reason: 'quota',
              message: 'Synthetic provider refusal',
              chargeUnconfirmed: true,
            };
          return {
            kind: 'completed',
            stopReason: 'stop',
            text: mode === 'project' ? project : agent,
            content: [],
            usage: { input: 4, output: 5 },
          };
        });
      const options = {
        home,
        providers,
        generate,
        assertAdmitting,
        parentGrants: () => new Set<string>(),
        route: () => ({ provider: selected.provider, model: selected.model, deployment: selected }),
      };
      if (mode === 'omitted' || mode === 'limit') {
        await providers.refreshReviewedModels?.(opened.db, Date.now, signal);
      }
      const drafting = generatePrivateDraft(
        mode === 'project' ? 'workflow' : 'agent',
        mode === 'screen'
          ? 'Summarize https://example.invalid/?client_secret=synthetic-example'
          : 'Summarize approved text',
        options,
        signal,
        mode === 'project',
      );
      if (mode === 'rotate' || mode === 'toggle') {
        await expect(drafting).rejects.toThrow(/selected connection changed/i);
        expect(generate).toHaveBeenCalledOnce();
      } else if (mode === 'omitted') {
        await expect(drafting).rejects.toThrow(/last complete account check/i);
        expect(generate).not.toHaveBeenCalled();
      } else if (mode === 'screen') {
        await expect(drafting).rejects.toThrow(/recognized credential/i);
        expect(generate).not.toHaveBeenCalled();
      } else if (mode === 'quota') {
        await expect(drafting).rejects.toThrow(
          /Account usage in \/providers.*The charge is unconfirmed/i,
        );
        expect(generate).toHaveBeenCalledOnce();
      } else {
        const { draft } = await drafting;
        expect(generate).toHaveBeenCalledOnce();
        if (mode === 'limit') expect(account).toHaveBeenCalledOnce();
        else expect(account).not.toHaveBeenCalled();
        expect(draft.reviewOnly).toBe(true);
        expect(draft.tools).toEqual([]);
        const models = draft.catalogBindings?.map(({ deployment }) => deployment.model);
        expect(models).toEqual(
          mode === 'project' ? ['deepseek-v4.1-flash', 'gemma-4-31b'] : ['deepseek-v4.1-flash'],
        );
        expect(draft.catalogBindings?.[0]?.accountListing).toBe(
          mode === 'limit' ? 'listed' : 'unchecked',
        );
        expect(() =>
          assertCatalogDraftBindings(draft.catalogBindings, options, mode === 'project'),
        ).not.toThrow();
        expect(() => preparePrivateDraft(draft.kind, draft.content, options)).toThrow(/verified/i);
        if (mode === 'project') {
          changeLifecycle('disabled');
          const reference = draft.catalogBindings?.find(({ reference }) => reference === true);
          if (reference === undefined) throw new Error('Expected a separate project reference');
          expect(() => assertCatalogDraftBindings([reference], options, true)).toThrow(
            /Enable this provider/,
          );
        }
      }
    } finally {
      keychain.mockRestore();
      account.mockRestore();
      opened.close();
      rmSync(home, { recursive: true, force: true });
    }
  },
);

it('reports unreadable catalog metadata as a local recovery action', () => {
  const home = mkdtempSync(join(tmpdir(), 'relavium-unreadable-draft-'));
  try {
    const directory = globalConfigDir(home);
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, 'history.db'), 'synthetic damaged database');
    const deployment = {
      provider: 'evren',
      model: 'deepseek-v4.1-flash',
      route: 'default',
      routeKey: 'fixture-route-key',
    };
    expect(() => catalogDraftBinding({ ...deployment, deployment }, { home })).toThrow(
      'Local authoring could not read model metadata. Check local catalog access and retry.',
    );
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
