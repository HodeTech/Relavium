import { incident } from '../diagnostics/source.js';
import {
  assertProviderRouteCatalogTrust,
  ProviderRouteAdmissionError,
} from '../providers/approved-route.js';
import { catalogChannelProfile } from '../engine/signed-catalog/catalog-profile.js';
import { join } from 'node:path';
import { setImmediate, setTimeout } from 'node:timers/promises';
import { select } from '@clack/prompts';
import { isOwnedStorageFailure, openExistingRegistryWriter, type Db } from '@relavium/db';
import { createProviderDraftStore, ProviderDraftStorageError } from '@relavium/db/provider-drafts';
import {
  CustomProviderIdentitySchema,
  ProviderRouteIdSchema,
  type ProviderRouteApprovalAuthority,
} from '@relavium/shared/provider-definition';

import { runSessionPrompt } from '../chat/session-prompt.js';
import { resolveHomeDir } from '../config/load.js';
import { globalConfigDir } from '../config/paths.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import { acquireCommandResource, withCommandLifetime } from '../process/command-lifetime.js';
import { EXIT_CODES, type ExitCode } from '../process/exit-codes.js';
import { isInteractiveTerminal } from '../process/output-mode.js';
import { approvalRegistryState } from '../providers/approval-registry.js';
import {
  inspectProviderBindingPolicy,
  type ExpectedPolicyBinding,
} from '../providers/binding-policy.js';
import { containsProviderCredentialText } from '../providers/definition-text-safety.js';
import { inspectProviderDraft, sameRegistry } from '../providers/draft-registry.js';
import {
  prepareProviderRouteReview,
  type ProviderRouteReview,
} from '../providers/route-preview.js';
import { routeReviewPages } from '../providers/route-review-pages.js';
import { writeRecordLines } from '../render/records.js';
import type { CommandInput, DispatchContext } from './input.js';

const ACTION = 'provider rebind';
const REPAIR = {
  invalid_definition: 'Choose a valid custom provider ID and route ID.',
  route_withdrawn:
    'The catalog no longer authorizes this route. Check the catalog or choose another connection.',
  draft_not_found: 'Import a provider definition before reviewing its route.',
  route_not_found: 'Choose a route declared in the imported provider draft.',
  unsupported_destination:
    'Use HTTPS for authenticated routes or a keyless loopback address. Intranet routes need a separately admitted host policy.',
  binding_policy_required:
    'Use an interactive terminal or supply an operator-owned TOML file with --binding-policy.',
  binding_policy_invalid:
    'Choose a private, operator-owned TOML policy in your home outside the project.',
  binding_policy_mismatch:
    'Use the current definition digest and route fingerprint from provider explain, and authorize bind.',
  binding_policy_expired: 'Renew the operator policy and review the route again.',
  binding_policy_unsupported:
    'This platform cannot verify policy-file ownership. Review the route in an interactive terminal.',
  credential_source_mismatch: 'Match the credential source to the route authentication mode.',
  conflict: 'The draft, active review or policy changed. Inspect the current draft and retry.',
  cancelled: 'Route review cancelled.',
  terminal_changed:
    'Use a terminal large enough to show the destination. Restart route review after resizing.',
  invalid_saved_draft:
    'The local registry failed its integrity checks. Inspect it or restore a valid backup.',
  registry_unavailable:
    'Could not open the local provider registry safely. Check its directory and file permissions or re-import the definition.',
  registry_upgrade_required:
    'Re-import the provider definition to initialize route approval storage, then review it again.',
  commit_failed: 'Could not save the route approval. Check the local registry and try again.',
} as const;

type RebindReason = keyof typeof REPAIR;

type ReviewEvidence = Partial<ExpectedPolicyBinding> & { readonly valid: boolean };

function rebindOutcome(
  ctx: DispatchContext,
  reason: RebindReason,
  evidence?: ReviewEvidence,
): ExitCode {
  const failed =
    reason === 'registry_unavailable' ||
    reason === 'invalid_saved_draft' ||
    reason === 'commit_failed';
  if (failed) incident(reason === 'invalid_saved_draft' ? 'validation_failed' : 'storage_failed');
  else if (reason === 'invalid_definition' || reason === 'binding_policy_invalid')
    incident('validation_failed');
  if (ctx.global.json) {
    writeRecordLines(ctx.io, [
      {
        schemaVersion: 1,
        action: ACTION,
        status: failed ? 'failed' : 'refused',
        reason,
        ...(evidence === undefined ? {} : { diagnostics: [], ...evidence }),
      },
    ]);
  } else ctx.io.writeErr(REPAIR[reason] + '\n');
  return failed ? EXIT_CODES.workflowFailed : EXIT_CODES.invalidInvocation;
}

function isStopping(ctx: DispatchContext): boolean {
  return ctx.invocation?.registry.termination !== undefined;
}

function canReviewInteractively(ctx: DispatchContext): boolean {
  return (
    ctx.invocation !== undefined &&
    isInteractiveTerminal({
      stdoutIsTty: ctx.io.stdoutIsTty,
      stdinIsTty: ctx.io.stdinIsTty,
      env: ctx.io.env,
      json: ctx.global.json,
    }) &&
    ctx.io.nativeStdin !== undefined &&
    ctx.io.nativeStdout !== undefined
  );
}

async function reviewInteractively(
  ctx: DispatchContext,
  provider: string,
  review: ProviderRouteReview,
): Promise<ProviderRouteApprovalAuthority | 'cancelled' | 'terminal_changed'> {
  const lifetime = ctx.commandLifetime;
  if (lifetime === undefined) return 'cancelled';
  const { terminalIo, work } = lifetime;
  const { nativeStdin: input, nativeStdout: output } = terminalIo;
  if (input === undefined || output === undefined) return 'cancelled';
  const { columns, rows } = output;
  const pages = routeReviewPages(provider, review, columns, rows);
  if (pages === undefined) return 'terminal_changed';
  const cancel = { label: 'Cancel', value: 'cancel' };
  const options = [cancel];
  if (review.authMode === 'none')
    options.push({ label: 'Approve local route without a key', value: 'none' });
  else
    options.push(
      { label: 'Approve with OS keychain', value: 'keychain' },
      { label: 'Approve with operator environment', value: 'environment' },
    );
  let resized = false;
  const markResized = (): void => {
    resized = true;
  };
  const terminalChanged = () => resized || output.columns !== columns || output.rows !== rows;
  output.on('resize', markResized);
  try {
    for (const [index, page] of pages.entries()) {
      if (terminalChanged()) return 'terminal_changed';
      await ctx.io.writeOutAcknowledged(page);
      if (terminalChanged()) return 'terminal_changed';
      const last = index === pages.length - 1;
      const answer = await runSessionPrompt(
        work.invocation,
        terminalIo,
        work.assertAdmitting,
        work.failure,
        (signal) =>
          select({
            message: last ? 'Approve this destination?' : 'Continue reviewing the API path?',
            initialValue: 'cancel',
            options: last ? options : [cancel, { label: 'Continue review', value: 'continue' }],
            input,
            output,
            signal,
          }),
        work.signal,
      );
      await setImmediate();
      work.assertAdmitting();
      if (terminalChanged()) return 'terminal_changed';
      if (answer === 'continue' && !last) continue;
      if (answer === 'none' || answer === 'keychain' || answer === 'environment')
        return { kind: 'interactive', credentialSource: answer };
      return 'cancelled';
    }
    return 'cancelled';
  } finally {
    output.off('resize', markResized);
  }
}

export async function providerRebindCommand(
  input: CommandInput,
  ctx: DispatchContext,
): Promise<ExitCode> {
  const provider = CustomProviderIdentitySchema.safeParse(input.positionals[0]);
  const route = ProviderRouteIdSchema.safeParse(input.options['route'] ?? 'default');
  if (!provider.success || !route.success)
    return rebindOutcome(ctx, 'invalid_definition', { valid: false });
  const policyFile = input.options['bindingPolicy'];
  if (policyFile !== undefined && (typeof policyFile !== 'string' || policyFile === ''))
    return rebindOutcome(ctx, 'binding_policy_invalid');
  if (policyFile === undefined && !canReviewInteractively(ctx))
    return rebindOutcome(ctx, 'binding_policy_required');
  if (isStopping(ctx)) return EXIT_CODES.success;

  return withCommandLifetime(ctx, async (owned) => {
    const home = resolveHomeDir({});
    const directory = globalConfigDir(home);
    await preparePermissionState();
    if (isStopping(owned)) return EXIT_CODES.success;
    const registryState = () => approvalRegistryState(directory);
    const inspected = await inspectProviderDraft(
      directory,
      provider.data,
      route.data,
      () => isStopping(owned),
      registryState,
    );
    if (inspected.kind === 'stopped') return EXIT_CODES.success;
    if (inspected.kind !== 'found') return rebindOutcome(owned, inspected.kind);
    const { draft, approval, registry } = inspected;
    if (containsProviderCredentialText(draft.definition))
      return rebindOutcome(owned, 'invalid_saved_draft');
    const review = prepareProviderRouteReview(draft.definition, route.data, true);
    if (review === undefined)
      return rebindOutcome(owned, 'route_not_found', {
        valid: true,
        provider: provider.data,
        definitionSha256: draft.definitionSha256,
      });
    const identity = {
      provider: provider.data,
      route: route.data,
      routeKey: review.routeKey,
      definitionSha256: draft.definitionSha256,
    };
    const refuse = (reason: RebindReason) =>
      rebindOutcome(owned, reason, { ...identity, valid: true });
    if (inspected.catalogBlock !== undefined)
      return refuse(
        inspected.catalogBlock === 'review_required' ? 'registry_unavailable' : 'route_withdrawn',
      );
    if (review.origin.startsWith('http://') && review.authMode !== 'none')
      return refuse('unsupported_destination');
    const inspectPolicy = (file: string) =>
      inspectProviderBindingPolicy(home, owned.global.cwd, file, identity, Date.now());

    let authority: ProviderRouteApprovalAuthority;
    if (policyFile === undefined) {
      if (review.destination === 'private') return refuse('unsupported_destination');
      const confirmed = await reviewInteractively(owned, provider.data, review);
      if (typeof confirmed === 'string') return refuse(confirmed);
      authority = confirmed;
    } else {
      if (process.platform === 'win32') return refuse('binding_policy_unsupported');
      const selected = inspectPolicy(policyFile);
      if (selected.kind !== 'accepted') return refuse(selected.kind);
      authority = selected.authority;
      if (
        (review.destination === 'private' && selected.authority.intranetAddresses === undefined) ||
        (selected.authority.intranetAddresses !== undefined &&
          (review.destination === 'loopback' || !review.origin.startsWith('https://')))
      )
        return refuse('unsupported_destination');
      if ((review.authMode === 'none') !== (authority.credentialSource === 'none'))
        return refuse('credential_source_mismatch');
    }

    // A terminal answer and a signal can arrive in the same event-loop window.
    await setImmediate();
    owned.commandLifetime?.work.assertAdmitting();
    if (!sameRegistry(registry, registryState())) return refuse('conflict');
    let opened: { db: Db; close: () => void };
    try {
      opened = acquireCommandResource(owned.commandLifetime, (capture) => {
        const client = openExistingRegistryWriter(join(directory, 'history.db'), capture);
        return { db: client.db, close: () => client.sqlite.close() };
      });
    } catch (cause) {
      if (!isOwnedStorageFailure(cause)) throw cause;
      return refuse('commit_failed');
    }
    try {
      owned.commandLifetime?.work.assertAdmitting();
      if (!sameRegistry(registry, registryState())) return refuse('conflict');
      const work = owned.commandLifetime?.work;
      const staged = await createProviderDraftStore(opened.db).approveRoute(
        {
          ...identity,
          draftRevision: draft.revision,
          expectedApprovalRevision: approval?.revision ?? null,
          authority,
        },
        {
          assertRouteCurrent: (tx) =>
            assertProviderRouteCatalogTrust(
              tx,
              { ...identity, directory },
              catalogChannelProfile('stable'),
              Date.now,
              work?.signal ?? new AbortController().signal,
            ),
          ...(work === undefined
            ? {}
            : {
                assertAdmitting: work.assertAdmitting,
                sleep: async (ms: number) => {
                  try {
                    await setTimeout(ms, undefined, { signal: work.signal });
                  } catch (cause) {
                    work.signal.throwIfAborted();
                    throw cause;
                  }
                },
              }),
          verifyRegistry: () => sameRegistry(registry, registryState()),
          ...(policyFile === undefined
            ? {}
            : {
                verifyPolicy: (
                  expected: Extract<ProviderRouteApprovalAuthority, { kind: 'policy' }>,
                ) => {
                  const verified = inspectPolicy(policyFile);
                  return (
                    verified.kind === 'accepted' &&
                    verified.authority.policySha256 === expected.policySha256
                  );
                },
              }),
        },
      );
      if (staged.kind === 'stale') return refuse('conflict');
      if (staged.kind === 'policy_expired') return refuse('binding_policy_expired');
      if (staged.kind === 'invalid_approval') return refuse('invalid_definition');
      if (staged.kind === 'registry_upgrade_required') return refuse('registry_upgrade_required');
      if (owned.global.json) {
        writeRecordLines(owned.io, [
          {
            schemaVersion: 1,
            action: ACTION,
            status: 'ok',
            state: 'draft',
            valid: true,
            diagnostics: [],
            ...identity,
            approvalRevision: staged.approval.revision,
            credentialSource: staged.approval.authority.credentialSource,
          },
        ]);
      } else {
        owned.io.writeOut(
          `Approved ${identity.provider} / ${identity.route}. Connection activation is pending.\n`,
        );
      }
      return EXIT_CODES.success;
    } catch (cause) {
      if (cause instanceof ProviderRouteAdmissionError)
        return refuse(
          cause.reason === 'registry_unavailable' ? 'registry_unavailable' : 'route_withdrawn',
        );
      if (cause instanceof ProviderDraftStorageError) return refuse('invalid_saved_draft');
      if (isOwnedStorageFailure(cause)) return refuse('commit_failed');
      throw cause;
    } finally {
      if (owned.commandLifetime === undefined) opened.close();
    }
  });
}
