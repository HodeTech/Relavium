import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProviderDraftStore } from '@relavium/db/provider-drafts';
import { expect, vi } from 'vitest';
import { globalConfigDir } from '../config/paths.js';
import { bundledProviderSetup } from '../engine/signed-catalog/setup-proposals.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import { openSessionStore, type OpenedSessionStore } from '../history/session-open.js';
import * as registry from '../providers/draft-registry.js';
import * as custody from '../providers/provider-key-claim.js';
import { prepareProviderRouteReview } from '../providers/route-preview.js';
import type { NativePromptFlow } from '../render/tui/native-prompt-channel.js';
import * as osKeychain from '../secrets/os-keychain.js';
import { changePortableProviderKey } from './portable-provider-key.js';

/** Enrol an offline personal account through the same approval and key binding as Home. */
export async function withPackagedChat(
  provider: string,
  run: (fixture: {
    home: string;
    directory: string;
    opened: OpenedSessionStore;
    providerUuid: string;
    routeKey: string;
    approvalRevision: number;
    rotateKey: () => Promise<void>;
    addAccount: (provider: string) => Promise<void>;
    replaceKeyExternally: () => void;
  }) => void | Promise<void>,
  simulateCustody = process.platform === 'win32',
): Promise<void> {
  await preparePermissionState();
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'relavium-packaged-controls-')));
  const directory = globalConfigDir(home);
  const opened = openSessionStore(home);
  const signal = new AbortController().signal;
  const keys = new Map<string, string>();
  // Windows lacks a qualified portable key lock. Emulate only that OS
  // boundary for the fixture directory. Keep the real DB approval, binding,
  // rotation, route checks and transport. This does not qualify Windows custody.
  const storage = simulateCustody
    ? vi.spyOn(registry, 'hasSupportedKeyStorage').mockImplementation((dir) => dir === directory)
    : undefined;
  const claim = simulateCustody
    ? vi.spyOn(custody, 'claimProviderKeys').mockImplementation((dir, _, current) => {
        if (dir !== directory || !current()) return { kind: 'unavailable' };
        let held = true;
        return {
          kind: 'held',
          verify: () => held && current(),
          close: () => {
            held = false;
          },
        };
      })
    : undefined;
  const keychain = vi.spyOn(osKeychain, 'createOsKeychainStore').mockReturnValue({
    get: (account) => keys.get(account) ?? null,
    set: (account, value) => void keys.set(account, value),
    delete: (account) => keys.delete(account),
  });
  const enrol = async (id: string) => {
    const definition = bundledProviderSetup(id);
    if (!definition) throw new Error('Missing packaged setup');
    const drafts = createProviderDraftStore(opened.db);
    const saved = drafts.stage(definition, { catalogManaged: true });
    const route = prepareProviderRouteReview(definition, 'default');
    if (!route || saved.kind !== 'created') throw new Error('Missing fixture draft');
    const approved = await drafts.approveRoute({
      provider: id,
      route: 'default',
      routeKey: route.routeKey,
      definitionSha256: saved.draft.definitionSha256,
      draftRevision: saved.draft.revision,
      expectedApprovalRevision: null,
      authority: { kind: 'interactive', credentialSource: 'keychain' },
    });
    const providerUuid = drafts.inspect(id)?.providerUuid;
    if (!providerUuid || approved.kind !== 'approved') throw new Error('Missing fixture approval');
    const flow: NativePromptFlow = {
      begin: () => signal,
      end: () => Promise.resolve(),
      cancel: () => undefined,
      note: () => undefined,
      busy: () => undefined,
      confirm: () => Promise.reject(new Error('Unexpected confirmation')),
      text: () => Promise.reject(new Error('No custom address')),
      pick: () => Promise.reject(new Error('No provider choice')),
      password: () => Promise.resolve('fixture-account'),
      select: ({ options }) =>
        Promise.resolve(options.some(({ value }) => value === 'continue') ? 'continue' : 'replace'),
    };
    const bind = async (revision: number) => {
      const prompt = {
        ...flow,
        password: () => Promise.resolve(`fixture-${id}-${String(revision)}`),
      };
      expect(
        await changePortableProviderKey(directory, id, 'default', 'key', {
          flow,
          prompt,
          signal,
          assertAdmitting: () => signal.throwIfAborted(),
        }),
      ).toMatchObject({ kind: 'saved', revision });
    };
    await bind(1);
    return {
      providerUuid,
      routeKey: route.routeKey,
      approvalRevision: approved.approval.revision,
      rotateKey: () => bind(2),
    };
  };
  try {
    await run({
      home,
      directory,
      opened,
      ...(await enrol(provider)),
      addAccount: async (id) => {
        await enrol(id);
      },
      replaceKeyExternally: () => {
        if (keys.size !== 1) throw new Error('Expected one test credential');
        for (const account of keys.keys()) keys.set(account, 'fixture-external-replacement');
      },
    });
  } finally {
    keychain.mockRestore();
    claim?.mockRestore();
    storage?.mockRestore();
    opened.close();
    rmSync(home, { recursive: true, force: true });
  }
}
