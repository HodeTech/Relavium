import { join } from 'node:path';
import { setImmediate, setTimeout } from 'node:timers/promises';
import { password, select } from '@clack/prompts';
import { isOwnedStorageFailure, openExistingRegistryWriter } from '@relavium/db';
import {
  ProviderDraftStorageError,
  type ProviderRouteApproval,
} from '@relavium/db/provider-drafts';
import {
  createProviderKeyStore,
  ProviderKeyStorageUpgradeRequired,
  type ProviderKeyRoute,
  type ProviderKeyTarget,
} from '@relavium/db/provider-keys';
import {
  CustomProviderIdentitySchema,
  ProviderRouteIdSchema,
} from '@relavium/shared/provider-definition';

import { runSessionPrompt } from '../chat/session-prompt.js';
import { resolveHomeDir } from '../config/load.js';
import { globalConfigDir } from '../config/paths.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import { acquireCommandResource, withCommandLifetime } from '../process/command-lifetime.js';
import { CliError } from '../process/errors.js';
import { EXIT_CODES, type ExitCode } from '../process/exit-codes.js';
import { approvalRegistryState } from '../providers/approval-registry.js';
import { inspectProviderBindingPolicy } from '../providers/binding-policy.js';
import { containsProviderCredentialText } from '../providers/definition-text-safety.js';
import { sameRegistry } from '../providers/draft-registry.js';
import { prepareProviderRouteReview } from '../providers/route-preview.js';
import { writeRecordLines } from '../render/records.js';
import {
  keychainAccount,
  KeychainUnavailableError,
  type KeychainStore,
} from '../secrets/keychain.js';
import { readSecretFromStdin } from '../secrets/read-secret.js';
import type { CommandInput, DispatchContext } from './input.js';

type KeyStore = ReturnType<typeof createProviderKeyStore>;
type KeyGuards = Parameters<KeyStore['reserve']>[1];
type Action = 'provider set-key' | 'provider remove-key';

const MAX_KEY_BYTES = 65_536;
const KEY_PROMPT_CANCELLED = Symbol();
const REPAIR = {
  invalid_definition: 'Choose an imported provider ID and a declared route ID.',
  draft_not_found: 'Import the provider definition before setting a key.',
  route_not_found: 'Choose a route declared in the imported provider draft.',
  route_review_required:
    'Review this destination with relavium provider rebind before setting a key.',
  registry_unavailable:
    'Check the local registry directory and file permissions or re-import the definition.',
  registry_upgrade_required: 'Re-import the provider definition to initialize key custody.',
  invalid_saved_draft:
    'The local registry failed its integrity checks. Inspect it or restore a verified backup.',
  credential_source_mismatch:
    'This route uses a different credential source. Change it with relavium provider rebind.',
  credential_invalid: 'Provide one nonempty API key in a masked prompt or on stdin.',
  credential_unavailable:
    'The OS keychain could not confirm this operation. Unlock it or repair its access and retry.',
  binding_policy_required:
    'Pass the private operator policy used for this route with --binding-policy.',
  binding_policy_invalid: 'Choose the operator-owned TOML policy used during route approval.',
  binding_policy_mismatch:
    'The route approval requires its exact binding policy. Review the current policy again.',
  binding_policy_expired: 'Renew the operator policy and review the route again.',
  binding_policy_unsupported: 'Review the route interactively on this platform.',
  confirmation_required: 'Use an interactive terminal to confirm key removal or pass --force.',
  cancelled: 'Key change cancelled.',
  conflict:
    'The provider approval, credential or registry changed. Inspect the current route and retry.',
  write_in_progress:
    'A key change is already in progress for this route. Retry after it has finished.',
  commit_failed: 'The local registry could not save the key change. Check the registry and retry.',
} as const;

type KeyFailure = keyof typeof REPAIR;

function keyOutcome(
  ctx: DispatchContext,
  action: Action,
  reason: KeyFailure,
  route?: ProviderKeyRoute,
): ExitCode {
  const failed =
    reason === 'registry_unavailable' ||
    reason === 'invalid_saved_draft' ||
    reason === 'commit_failed';
  if (ctx.global.json) {
    writeRecordLines(ctx.io, [
      { schemaVersion: 1, action, status: failed ? 'failed' : 'refused', reason, ...route },
    ]);
  } else {
    ctx.io.writeErr(REPAIR[reason] + '\n');
  }
  return failed ? EXIT_CODES.workflowFailed : EXIT_CODES.invalidInvocation;
}

function interactiveOutput(ctx: DispatchContext) {
  const lifetime = ctx.commandLifetime;
  const io = lifetime?.terminalIo;
  if (
    ctx.global.json ||
    lifetime === undefined ||
    !io?.stdinIsTty ||
    !io.stdoutIsTty ||
    io.nativeStdin === undefined ||
    io.nativeStdout === undefined
  )
    return undefined;
  return { lifetime, input: io.nativeStdin, output: io.nativeStdout };
}

function validKey(raw: string): boolean {
  const trimmed = raw.trim();
  return (
    trimmed !== '' &&
    Buffer.byteLength(trimmed, 'utf8') <= MAX_KEY_BYTES &&
    !/\p{Cc}/u.test(trimmed)
  );
}

async function readKey(
  ctx: DispatchContext,
  label: string,
): Promise<string | typeof KEY_PROMPT_CANCELLED | undefined> {
  if (ctx.io.stdinIsTty) {
    const interactive = interactiveOutput(ctx);
    if (interactive === undefined) return undefined;
    const { lifetime, input, output } = interactive;
    const { work } = lifetime;
    const raw = await runSessionPrompt(
      work.invocation,
      lifetime.terminalIo,
      work.assertAdmitting,
      work.failure,
      (signal) =>
        password({
          message: `API key for ${label}`,
          input,
          output,
          signal,
          validate: (value) =>
            typeof value === 'string' && validKey(value) ? undefined : REPAIR.credential_invalid,
        }),
      work.signal,
    );
    return typeof raw === 'symbol' ? KEY_PROMPT_CANCELLED : validKey(raw) ? raw.trim() : undefined;
  }
  const work = ctx.commandLifetime?.work;
  try {
    const raw = await readSecretFromStdin(
      undefined,
      ctx.io.nativeStdin,
      work === undefined ? undefined : { signal: work.signal, onFailure: work.failure },
    );
    return validKey(raw) ? raw.trim() : undefined;
  } catch (cause) {
    if (cause instanceof CliError && !work?.signal.aborted) return undefined;
    throw cause;
  }
}

async function confirmRemoval(ctx: DispatchContext, route: ProviderKeyRoute) {
  const interactive = interactiveOutput(ctx);
  if (interactive === undefined) return 'confirmation_required';
  const { lifetime, input, output } = interactive;
  const { work } = lifetime;
  const answer = await runSessionPrompt(
    work.invocation,
    lifetime.terminalIo,
    work.assertAdmitting,
    work.failure,
    (signal) =>
      select({
        message: `Remove the stored API key for ${route.provider} / ${route.route}?`,
        initialValue: 'cancel',
        options: [
          { value: 'cancel', label: 'Cancel' },
          { value: 'remove', label: 'Remove key' },
        ],
        input,
        output,
        signal,
      }),
    work.signal,
  );
  return answer === 'remove' ? 'confirmed' : 'cancelled';
}

function previousWriterEnded(pid: number): boolean {
  if (pid === process.pid) return false;
  try {
    process.kill(pid, 0);
  } catch (cause) {
    return typeof cause === 'object' && cause !== null && 'code' in cause && cause.code === 'ESRCH';
  }
  return false;
}

async function cleanKeys(
  store: KeyStore,
  route: ProviderKeyRoute,
  keychain: KeychainStore,
  guards: KeyGuards,
): Promise<boolean> {
  const ready = await store.collectCleanup(route, previousWriterEnded, guards);
  if (ready.kind !== 'collected') return false;
  let completed = !ready.remaining;
  for (const item of ready.items) {
    guards.assertAdmitting?.();
    if (!guards.verifyRegistry()) return false;
    try {
      keychain.delete(keychainAccount(route.provider, item.keyId));
      const result = await store.acknowledgeCleanup(item, guards);
      completed &&= result.kind === 'done';
    } catch (cause) {
      if (!(cause instanceof KeychainUnavailableError)) throw cause;
      return false;
    }
  }
  return completed;
}

async function cleanAfterCommit(
  store: KeyStore,
  route: ProviderKeyRoute,
  keychain: KeychainStore,
  guards: KeyGuards,
): Promise<boolean> {
  try {
    return await cleanKeys(store, route, keychain, guards);
  } catch (cause) {
    if (isOwnedStorageFailure(cause) || cause instanceof ProviderDraftStorageError) return false;
    throw cause;
  }
}

function reportKeyChange(
  ctx: DispatchContext,
  action: Action,
  route: ProviderKeyRoute,
  state: 'stored' | 'removed' | 'unchanged',
  cleanupComplete: boolean,
  revision?: number,
): ExitCode {
  if (ctx.global.json) {
    writeRecordLines(ctx.io, [
      {
        schemaVersion: 1,
        action,
        status: 'ok',
        state: 'draft',
        ...route,
        credentialState: state,
        ...(revision === undefined ? {} : { bindingRevision: revision }),
        ...(!cleanupComplete ? { cleanupPending: true } : {}),
      },
    ]);
  } else {
    const label = `${route.provider} / ${route.route}`;
    ctx.io.writeOut(
      state === 'stored'
        ? `Stored the API key for ${label}. Connection activation is pending.\n`
        : state === 'removed'
          ? `Removed the API key binding for ${label}.\n`
          : `No API key is bound to ${label}.\n`,
    );
    if (!cleanupComplete)
      ctx.io.writeErr('Keychain cleanup is pending. Retry after restoring keychain access.\n');
  }
  return EXIT_CODES.success;
}

async function persistKey(
  store: KeyStore,
  target: ProviderKeyTarget,
  raw: string,
  keychain: KeychainStore,
  guards: KeyGuards,
) {
  guards.assertAdmitting?.();
  await cleanKeys(store, target, keychain, guards);
  const reserved = await store.reserve(target, guards);
  if (reserved.kind !== 'reserved') return reserved;
  const { write } = reserved;
  let published = false;
  try {
    guards.assertAdmitting?.();
    if (!guards.verifyRegistry()) return { kind: 'conflict' as const };
    const ref = keychainAccount(target.provider, write.keyId);
    keychain.set(ref, raw);
    if (keychain.get(ref) !== raw) return { kind: 'credential_unavailable' as const };
    // Deliver queued stop signals before a native keychain call can lead to a commit.
    await setImmediate();
    const result = await store.publish(write, guards);
    published = result.kind === 'published';
    return result;
  } catch (cause) {
    if (!(cause instanceof KeychainUnavailableError)) throw cause;
    return { kind: 'credential_unavailable' as const };
  } finally {
    // A missing intent may mean commit succeeded. Only the surviving, owned
    // intent can enter cleanup. A stop keeps it for process-death recovery.
    if (!published) await store.abandon(write, guards);
  }
}

type PolicyAuthority = Extract<ProviderRouteApproval['authority'], { kind: 'policy' }>;

export async function providerRouteKeyCommand(
  action: Action,
  input: CommandInput,
  ctx: DispatchContext,
): Promise<ExitCode> {
  const provider = CustomProviderIdentitySchema.safeParse(input.positionals[0]);
  const route = ProviderRouteIdSchema.safeParse(input.options['route'] ?? 'default');
  if (!provider.success || !route.success) return keyOutcome(ctx, action, 'invalid_definition');
  const subject = { provider: provider.data, route: route.data };
  const policyPath = input.options['bindingPolicy'];

  return withCommandLifetime(ctx, async (owned) => {
    const refuse = (reason: KeyFailure) => keyOutcome(owned, action, reason, subject);
    const home = resolveHomeDir({});
    const folder = globalConfigDir(home);
    const work = owned.commandLifetime?.work;
    await preparePermissionState();
    work?.assertAdmitting();
    const registry = approvalRegistryState(folder);
    if (registry.kind === 'missing') return refuse('draft_not_found');
    if (registry.kind !== 'regular') return refuse('registry_unavailable');
    const verifyRegistry = () => sameRegistry(registry, approvalRegistryState(folder));
    try {
      const client = acquireCommandResource(owned.commandLifetime, (capture) => {
        const opened = openExistingRegistryWriter(join(folder, 'history.db'), capture);
        return { db: opened.db, close: () => opened.sqlite.close() };
      });
      try {
        if (!verifyRegistry()) return refuse('conflict');
        const store = createProviderKeyStore(client.db);
        const { snapshot, binding } = store.inspect(subject);
        if (snapshot === undefined) return refuse('draft_not_found');
        const { approval, draft } = snapshot;
        if (containsProviderCredentialText(draft.definition)) return refuse('invalid_saved_draft');
        const preview = prepareProviderRouteReview(draft.definition, subject.route);
        if (preview === undefined) return refuse('route_not_found');
        const targetVersion = { ...subject, expectedBindingRevision: binding?.revision ?? null };
        const baseGuards: KeyGuards = {
          verifyRegistry,
          ...(work === undefined
            ? {}
            : {
                assertAdmitting: work.assertAdmitting,
                sleep: async (milliseconds: number) => {
                  try {
                    await setTimeout(milliseconds, undefined, { signal: work.signal });
                  } catch (cause) {
                    work.signal.throwIfAborted();
                    throw cause;
                  }
                },
              }),
        };
        if (action === 'provider remove-key') {
          if (input.options['force'] !== true) {
            const confirmed = await confirmRemoval(owned, subject);
            if (confirmed !== 'confirmed') return refuse(confirmed);
          }
          await setImmediate();
          work?.assertAdmitting();
          const { createOsKeychainStore } = await import('../secrets/os-keychain.js');
          const keychain = createOsKeychainStore();
          await cleanKeys(store, subject, keychain, baseGuards);
          const revoked = await store.revoke(targetVersion, baseGuards);
          if (revoked.kind !== 'revoked' && revoked.kind !== 'unchanged')
            return refuse(revoked.kind);
          const cleanup = await cleanAfterCommit(store, subject, keychain, baseGuards);
          return reportKeyChange(
            owned,
            action,
            subject,
            revoked.kind === 'revoked' ? 'removed' : 'unchanged',
            cleanup,
          );
        }

        if (
          approval === undefined ||
          approval.draftRevision !== draft.revision ||
          approval.routeKey !== preview.routeKey
        )
          return refuse('route_review_required');
        if (approval.authority.credentialSource !== 'keychain')
          return refuse('credential_source_mismatch');
        const target = {
          ...targetVersion,
          routeKey: preview.routeKey,
          approvalRevision: approval.revision,
          draftRevision: draft.revision,
          definitionSha256: draft.definitionSha256,
          authority: approval.authority,
        };
        let guards = baseGuards;
        if (approval.authority.kind === 'policy') {
          if (process.platform === 'win32') return refuse('binding_policy_unsupported');
          if (typeof policyPath !== 'string') return refuse('binding_policy_required');
          const inspect = () =>
            inspectProviderBindingPolicy(home, owned.global.cwd, policyPath, target, Date.now());
          const candidate = inspect();
          if (candidate.kind !== 'accepted') return refuse(candidate.kind);
          if (candidate.authority.policySha256 !== approval.authority.policySha256)
            return refuse('binding_policy_mismatch');
          guards = {
            ...baseGuards,
            verifyPolicy: (expected: PolicyAuthority) => {
              const repeated = inspect();
              return (
                repeated.kind === 'accepted' &&
                repeated.authority.policySha256 === expected.policySha256
              );
            },
          };
        } else if (policyPath !== undefined) return refuse('binding_policy_mismatch');
        const key = await readKey(
          owned,
          `${subject.provider} / ${subject.route} (${preview.origin})`,
        );
        if (key === undefined) return refuse('credential_invalid');
        if (key === KEY_PROMPT_CANCELLED) return refuse('cancelled');
        await setImmediate();
        work?.assertAdmitting();
        const { createOsKeychainStore } = await import('../secrets/os-keychain.js');
        const keychain = createOsKeychainStore();
        const written = await persistKey(store, target, key, keychain, guards);
        if (written.kind !== 'published') return refuse(written.kind);
        const cleanup = await cleanAfterCommit(store, subject, keychain, baseGuards);
        return reportKeyChange(owned, action, subject, 'stored', cleanup, written.revision);
      } finally {
        if (owned.commandLifetime === undefined) client.close();
      }
    } catch (cause) {
      if (cause instanceof ProviderDraftStorageError) return refuse('invalid_saved_draft');
      if (cause instanceof ProviderKeyStorageUpgradeRequired)
        return refuse('registry_upgrade_required');
      if (isOwnedStorageFailure(cause)) return refuse('commit_failed');
      throw cause;
    }
  });
}
