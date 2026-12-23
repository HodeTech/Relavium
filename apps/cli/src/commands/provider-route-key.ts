import { incident } from '../diagnostics/source.js';
import {
  assertProviderRouteCatalogTrust,
  ProviderRouteAdmissionError,
} from '../providers/approved-route.js';
import { catalogChannelProfile } from '../engine/signed-catalog/catalog-profile.js';
import { join } from 'node:path';
import { setImmediate, setTimeout } from 'node:timers/promises';
import { select } from '@clack/prompts';
import { isOwnedStorageFailure, openExistingRegistryWriter } from '@relavium/db';
import {
  ProviderDraftStorageError,
  type ProviderRouteApproval,
} from '@relavium/db/provider-drafts';
import {
  createProviderKeyStore,
  ProviderKeyStorageUpgradeRequired,
  type ProviderKeyRoute,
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
import { isInteractiveTerminal } from '../process/output-mode.js';
import { approvalRegistryState } from '../providers/approval-registry.js';
import { inspectProviderBindingPolicy } from '../providers/binding-policy.js';
import {
  containsCredentialText,
  containsProviderCredentialText,
} from '../providers/definition-text-safety.js';
import {
  hasSupportedKeyStorage,
  parseDraftVersion,
  providerKeyRegistryScope,
  sameRegistry,
} from '../providers/draft-registry.js';
import { claimProviderKeys } from '../providers/provider-key-claim.js';
import { cleanKeys, persistKey, validKey } from '../providers/provider-key-operations.js';
import { prepareProviderRouteReview } from '../providers/route-preview.js';
import { writeRecordLines } from '../render/records.js';
import { stringifyJsonLine } from '../render/sanitize.js';
import { type KeychainStore } from '../secrets/keychain.js';
import { readSecretFromStdin } from '../secrets/read-secret.js';
import {
  readTerminalSecret,
  TERMINAL_SECRET_CANCELLED,
  TERMINAL_SECRET_UNSUPPORTED,
  isSameSecretTerminal,
} from '../secrets/terminal-secret.js';
import type { CommandInput, DispatchContext } from './input.js';

type KeyStore = ReturnType<typeof createProviderKeyStore>;
type KeyGuards = Parameters<KeyStore['reserve']>[1];
type Action = 'provider set-key' | 'provider remove-key';

const REPAIR = {
  invalid_definition: 'Choose an imported provider ID and a declared route ID.',
  route_withdrawn:
    'The catalog no longer authorizes this route. Check the catalog or choose another connection.',
  draft_not_found: 'Import the provider definition before setting or removing a key.',
  invalid_draft_version: 'Pass the revision and SHA-256 shown by provider explain to --if-draft.',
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
  credential_pipe_required:
    'Provide the API key through a pipe when terminal input or paste framing cannot be verified.',
  custody_unsupported: 'Custom key custody needs a verified local registry storage profile.',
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
  write_in_progress: 'Another provider key change is in progress. Retry after it finishes.',
  commit_failed: 'The local registry could not save the key change. Check the registry and retry.',
} as const;

type KeyFailure = keyof typeof REPAIR;

function keyOutcome(
  ctx: DispatchContext,
  action: Action,
  reason: KeyFailure,
  route?: ProviderKeyRoute,
): ExitCode {
  const recordIncident = () => {
    const failed =
      reason === 'registry_unavailable' ||
      reason === 'invalid_saved_draft' ||
      reason === 'commit_failed';
    if (failed) incident(reason === 'invalid_saved_draft' ? 'validation_failed' : 'storage_failed');
    else if (
      reason === 'invalid_definition' ||
      reason === 'binding_policy_invalid' ||
      reason === 'invalid_draft_version' ||
      reason === 'credential_invalid'
    )
      incident('validation_failed');
    return failed;
  };
  const failed = recordIncident();
  const declined = action === 'provider remove-key' && reason === 'cancelled';
  if (ctx.global.json) {
    const failureStatus = failed ? 'failed' : 'refused';
    writeRecordLines(ctx.io, [
      {
        schemaVersion: 1,
        action,
        status: declined ? 'ok' : failureStatus,
        reason,
        ...route,
        ...(declined ? { state: 'draft', credentialState: 'unchanged' } : {}),
      },
    ]);
  } else {
    if (declined) ctx.io.writeOut(REPAIR[reason] + '\n');
    else ctx.io.writeErr(REPAIR[reason] + '\n');
  }
  if (declined) return EXIT_CODES.success;
  return failed ? EXIT_CODES.workflowFailed : EXIT_CODES.invalidInvocation;
}

function canPrompt(ctx: DispatchContext): boolean {
  return isInteractiveTerminal({
    stdinIsTty: ctx.io.stdinIsTty,
    stdoutIsTty: ctx.io.stdoutIsTty,
    json: ctx.global.json,
    env: ctx.io.env,
  });
}

function interactiveOutput(ctx: DispatchContext) {
  const lifetime = ctx.commandLifetime;
  const io = lifetime?.terminalIo;
  if (
    !canPrompt(ctx) ||
    lifetime === undefined ||
    io?.nativeStdin === undefined ||
    io.nativeStdout === undefined
  )
    return undefined;
  return { lifetime, input: io.nativeStdin, output: io.nativeStdout };
}

async function readKey(
  ctx: DispatchContext,
  label: string,
): Promise<
  string | typeof TERMINAL_SECRET_CANCELLED | typeof TERMINAL_SECRET_UNSUPPORTED | undefined
> {
  if (ctx.io.stdinIsTty) {
    const interactive = interactiveOutput(ctx);
    if (interactive === undefined || !isSameSecretTerminal(interactive.input, interactive.output))
      return TERMINAL_SECRET_UNSUPPORTED;
    const { lifetime, input } = interactive;
    const { work } = lifetime;
    const raw = await runSessionPrompt(
      work.invocation,
      lifetime.terminalIo,
      work.assertAdmitting,
      work.failure,
      (signal) => readTerminalSecret(input, lifetime.terminalIo, label, signal),
      work.signal,
    );
    return typeof raw === 'symbol'
      ? raw
      : raw !== undefined && validKey(raw)
        ? raw.trim()
        : undefined;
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

// Clack only settles on a keypress or abort. Losing the terminal must release
// the built-in key claim without accepting a highlighted destructive action.
async function selectKeyRemoval(
  input: NodeJS.ReadStream,
  output: NodeJS.WriteStream,
  target: string,
  parent: AbortSignal,
) {
  if (input.destroyed || input.readableEnded || parent.aborted) return 'cancel';
  const lost = new AbortController();
  const cancel = () => lost.abort();
  input.once('end', cancel);
  input.once('close', cancel);
  try {
    const signal = AbortSignal.any([parent, lost.signal]);
    const result = await select({
      message: `Remove the stored API key for ${target}?`,
      initialValue: 'cancel',
      options: [
        { value: 'cancel', label: 'Cancel' },
        { value: 'remove', label: 'Remove key' },
      ],
      input,
      output,
      signal,
    });
    return signal.aborted ? 'cancel' : result;
  } finally {
    input.off('end', cancel);
    input.off('close', cancel);
  }
}

export async function confirmKeyRemoval(
  ctx: DispatchContext,
  target: string,
): Promise<'confirmed' | 'cancelled' | 'confirmation_required'> {
  const interactive = interactiveOutput(ctx);
  if (interactive === undefined || !isSameSecretTerminal(interactive.input, interactive.output))
    return 'confirmation_required';
  const { lifetime, input, output } = interactive;
  const { work } = lifetime;
  const answer = await runSessionPrompt(
    work.invocation,
    lifetime.terminalIo,
    work.assertAdmitting,
    work.failure,
    (signal) => selectKeyRemoval(input, output, target, signal),
    work.signal,
  );
  return answer === 'remove' ? 'confirmed' : 'cancelled';
}

async function cleanAfterCommit(
  store: KeyStore,
  route: ProviderKeyRoute,
  keychain: KeychainStore,
  guards: KeyGuards,
  ctx: DispatchContext,
): Promise<boolean> {
  try {
    return await cleanKeys(store, route, keychain, guards);
  } catch (cause) {
    if (
      ctx.commandLifetime?.work.isStoppedFailure(cause) ||
      isOwnedStorageFailure(cause) ||
      cause instanceof ProviderDraftStorageError
    )
      return false;
    throw cause;
  }
}

async function reportKeyChange(
  ctx: DispatchContext,
  action: Action,
  route: ProviderKeyRoute,
  state: 'stored' | 'removed' | 'unchanged',
  cleanupComplete: boolean,
  revision?: number,
): Promise<ExitCode> {
  if (!cleanupComplete) incident('cleanup_pending');
  // This projection has already committed. The captured terminal port
  // can deliver it during finite shutdown without admitting another mutation.
  const lifetime = ctx.commandLifetime;
  const io = lifetime?.terminalIo ?? ctx.io;
  if (lifetime?.invocation.registry.budget.remainingMs() === 0) lifetime.work.assertAdmitting();
  if (ctx.global.json) {
    const record = {
      schemaVersion: 1,
      action,
      status: 'ok',
      state: 'draft',
      ...route,
      credentialState: state,
      ...(revision === undefined ? {} : { bindingRevision: revision }),
      ...(!cleanupComplete ? { cleanupPending: true } : {}),
    };
    await io.writeOutAcknowledged(stringifyJsonLine(record) + '\n');
  } else {
    const label = `${route.provider} / ${route.route}`;
    await io.writeOutAcknowledged(
      state === 'stored'
        ? `Stored the API key for ${label}. Connection activation is pending.\n`
        : state === 'removed'
          ? `Removed the API key binding for ${label}.\n`
          : `No API key is bound to ${label}.\n`,
    );
    if (!cleanupComplete)
      await io.writeErrAcknowledged(
        'Keychain cleanup is pending. Check keychain and local registry access, then retry.\n',
      );
  }
  return EXIT_CODES.success;
}

type PolicyAuthority = Extract<ProviderRouteApproval['authority'], { kind: 'policy' }>;

export async function providerRouteKeyCommand(
  action: Action,
  input: CommandInput,
  ctx: DispatchContext,
): Promise<ExitCode> {
  const provider = CustomProviderIdentitySchema.safeParse(input.positionals[0]);
  const route = ProviderRouteIdSchema.safeParse(input.options['route'] ?? 'default');
  if (
    !provider.success ||
    !route.success ||
    containsCredentialText(provider.data) ||
    containsCredentialText(route.data)
  )
    return keyOutcome(ctx, action, 'invalid_definition');
  const subject = { provider: provider.data, route: route.data };
  const policyPath = input.options['bindingPolicy'];
  const rawDraftVersion = input.options['ifDraft'];
  const expectedDraft = parseDraftVersion(rawDraftVersion);
  if (
    rawDraftVersion !== undefined &&
    (action !== 'provider remove-key' || expectedDraft === undefined)
  )
    return keyOutcome(ctx, action, 'invalid_draft_version', subject);

  if (action === 'provider remove-key' && input.options['force'] !== true && !canPrompt(ctx))
    return keyOutcome(ctx, action, 'confirmation_required', subject);
  if (action === 'provider set-key' && ctx.io.stdinIsTty && !canPrompt(ctx))
    return keyOutcome(ctx, action, 'credential_pipe_required', subject);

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
    if (!hasSupportedKeyStorage(folder)) return refuse('custody_unsupported');
    const registryScope = providerKeyRegistryScope(registry);
    if (registryScope === undefined) return refuse('custody_unsupported');
    const verifyRegistry = () => {
      const current = approvalRegistryState(folder);
      return (
        current.kind === 'regular' &&
        sameRegistry(registry, current) &&
        providerKeyRegistryScope(current) === registryScope
      );
    };
    try {
      const client = acquireCommandResource(owned.commandLifetime, (capture) => {
        const opened = openExistingRegistryWriter(join(folder, 'history.db'), capture);
        return { db: opened.db, close: () => opened.sqlite.close() };
      });
      let claim: Extract<ReturnType<typeof claimProviderKeys>, { kind: 'held' }> | undefined;
      const claimKeyChange = () => {
        const opened = claimProviderKeys(folder, owned.commandLifetime, verifyRegistry);
        if (opened.kind !== 'held')
          return opened.kind === 'busy' ? 'write_in_progress' : 'registry_unavailable';
        claim = opened;
        return undefined;
      };
      try {
        if (!verifyRegistry()) return refuse('conflict');
        const store = createProviderKeyStore(client.db, registryScope);
        const { snapshot, binding, latestRevision } = store.inspect(subject);
        if (snapshot === undefined) return refuse('draft_not_found');
        const { approval, draft } = snapshot;
        if (
          expectedDraft !== undefined &&
          (draft.revision !== expectedDraft.revision ||
            draft.definitionSha256 !== expectedDraft.definitionSha256)
        )
          return refuse('conflict');
        if (containsProviderCredentialText(draft.definition)) return refuse('invalid_saved_draft');
        const preview = prepareProviderRouteReview(draft.definition, subject.route);

        const targetVersion = {
          ...subject,
          expectedBindingRevision: binding?.revision ?? null,
          expectedLatestRevision: latestRevision,
        };
        const baseGuards: KeyGuards = {
          verifyRegistry,
          verifyClaim: () => claim?.verify() === true,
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
          // Former routes remain addressable solely for revocation and cleanup.
          if (preview === undefined && approval === undefined && latestRevision === 0)
            return refuse('route_not_found');
          if (input.options['force'] !== true) {
            const confirmed = await confirmKeyRemoval(
              owned,
              `${subject.provider} / ${subject.route}`,
            );
            if (confirmed !== 'confirmed') return refuse(confirmed);
          }
          await setImmediate();
          work?.assertAdmitting();
          const { createOsKeychainStore } = await import('../secrets/os-keychain.js');
          const blocked = claimKeyChange();
          if (blocked !== undefined) return refuse(blocked);
          const keychain = createOsKeychainStore(`relavium-provider-${registryScope}`);
          await cleanKeys(store, subject, keychain, baseGuards);
          const revoked = await store.revoke(targetVersion, baseGuards, draft);
          if (revoked.kind !== 'revoked' && revoked.kind !== 'unchanged')
            return refuse(revoked.kind);
          const cleanup = await cleanAfterCommit(store, subject, keychain, baseGuards, owned);
          return reportKeyChange(
            owned,
            action,
            subject,
            revoked.kind === 'revoked' ? 'removed' : 'unchanged',
            cleanup,
          );
        }

        if (preview === undefined) return refuse('route_not_found');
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
        const assertRouteCurrent: NonNullable<KeyGuards['assertRouteCurrent']> = (tx) =>
          assertProviderRouteCatalogTrust(
            tx,
            { ...subject, directory: folder },
            catalogChannelProfile('stable'),
            Date.now,
            work?.signal ?? new AbortController().signal,
          );
        assertProviderRouteCatalogTrust(
          client.db,
          { ...subject, directory: folder },
          catalogChannelProfile('stable'),
          Date.now,
          work?.signal ?? new AbortController().signal,
        );
        guards = { ...guards, assertRouteCurrent };
        const key = await readKey(
          owned,
          `${subject.provider} / ${subject.route} (${preview.origin})`,
        );
        if (key === undefined) return refuse('credential_invalid');
        if (key === TERMINAL_SECRET_CANCELLED) return refuse('cancelled');
        if (key === TERMINAL_SECRET_UNSUPPORTED) return refuse('credential_pipe_required');
        await setImmediate();
        work?.assertAdmitting();
        const { createOsKeychainStore } = await import('../secrets/os-keychain.js');
        const blocked = claimKeyChange();
        if (blocked !== undefined) return refuse(blocked);
        const keychain = createOsKeychainStore(`relavium-provider-${registryScope}`);
        const written = await persistKey(store, target, key, keychain, guards);
        if (written.kind !== 'published') return refuse(written.kind);
        const cleanup = await cleanAfterCommit(store, subject, keychain, baseGuards, owned);
        return reportKeyChange(owned, action, subject, 'stored', cleanup, written.revision);
      } finally {
        if (owned.commandLifetime === undefined) {
          claim?.close();
          client.close();
        }
      }
    } catch (cause) {
      if (cause instanceof ProviderRouteAdmissionError)
        return refuse(
          cause.reason === 'registry_unavailable' ? 'registry_unavailable' : 'route_withdrawn',
        );
      if (cause instanceof ProviderDraftStorageError) return refuse('invalid_saved_draft');
      if (cause instanceof ProviderKeyStorageUpgradeRequired)
        return refuse('registry_upgrade_required');
      if (isOwnedStorageFailure(cause)) return refuse('commit_failed');
      throw cause;
    }
  });
}
