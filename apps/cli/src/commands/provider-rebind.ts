import { select } from '@clack/prompts';
import { isOwnedStorageFailure } from '@relavium/db';
import { createProviderDraftStore, ProviderDraftStorageError } from '@relavium/db/provider-drafts';
import {
  CustomProviderIdentitySchema,
  ProviderRouteIdSchema,
  type ProviderRouteApprovalAuthority,
} from '@relavium/shared/provider-definition';

import { runSessionPrompt } from '../chat/session-prompt.js';
import { resolveHomeDir } from '../config/load.js';
import { globalConfigDir } from '../config/paths.js';
import { openLocalDb, type OpenedDb } from '../db/open.js';
import { projectCliError } from '../process/cli-error.js';
import { acquireCommandResource, withCommandLifetime } from '../process/command-lifetime.js';
import { EXIT_CODES, type ExitCode } from '../process/exit-codes.js';
import { inspectProviderBindingPolicy } from '../providers/binding-policy.js';
import { containsProviderCredentialText } from '../providers/definition-text-safety.js';
import {
  draftRegistryState,
  inspectProviderDraft,
  sameRegistry,
} from '../providers/draft-registry.js';
import {
  prepareProviderRouteReview,
  type ProviderRouteReview,
} from '../providers/route-preview.js';
import { writeRecordLines } from '../render/records.js';
import type { CommandInput, DispatchContext } from './input.js';

const ACTION = 'provider rebind';
const REPAIR = {
  invalid_definition: 'Choose a valid custom provider ID and route ID.',
  draft_not_found: 'Import a provider definition before reviewing its route.',
  route_not_found: 'Choose a route declared in the imported provider draft.',
  unsupported_destination:
    'Use public HTTPS or an exact loopback address. Intranet routes need a separately admitted host policy.',
  binding_policy_required:
    'Use an interactive terminal or supply an operator-owned TOML file with --binding-policy.',
  binding_policy_invalid:
    'Choose a private, operator-owned TOML policy in your home outside the project.',
  binding_policy_mismatch:
    'Use the current definition digest and route fingerprint from provider explain, and authorize bind.',
  binding_policy_expired: 'Renew the operator policy and review the route again.',
  conflict: 'The draft, active review or policy changed. Inspect the current draft and retry.',
  cancelled: 'Route review cancelled.',
  invalid_saved_draft: 'The saved provider draft or approval failed its integrity checks.',
  registry_unavailable: 'Could not open the local provider registry safely.',
  commit_failed: 'Could not save the route approval. Check the local registry and try again.',
} as const;

type RebindReason = keyof typeof REPAIR;

function rebindOutcome(ctx: DispatchContext, reason: RebindReason): ExitCode {
  const failed =
    reason === 'registry_unavailable' ||
    reason === 'invalid_saved_draft' ||
    reason === 'commit_failed';
  if (ctx.global.json) {
    writeRecordLines(ctx.io, [
      { schemaVersion: 1, action: ACTION, status: failed ? 'failed' : 'refused', reason },
    ]);
  } else ctx.io.writeErr(REPAIR[reason] + '\n');
  return failed ? EXIT_CODES.workflowFailed : EXIT_CODES.invalidInvocation;
}

function isStopping(ctx: DispatchContext): boolean {
  return ctx.invocation?.registry.termination !== undefined;
}

function canReviewInteractively(ctx: DispatchContext): boolean {
  return (
    !ctx.global.json &&
    ctx.invocation !== undefined &&
    ctx.io.stdinIsTty &&
    ctx.io.stdoutIsTty &&
    ctx.io.nativeStdin !== undefined &&
    ctx.io.nativeStdout !== undefined
  );
}

async function reviewInteractively(
  ctx: DispatchContext,
  provider: string,
  review: ProviderRouteReview,
): Promise<ProviderRouteApprovalAuthority | undefined> {
  const lifetime = ctx.commandLifetime;
  if (lifetime === undefined) return undefined;
  const { terminalIo, work } = lifetime;
  const { nativeStdin: input, nativeStdout: output } = terminalIo;
  if (input === undefined || output === undefined) return undefined;
  const options: { label: string; value: 'cancel' | 'none' | 'keychain' | 'environment' }[] = [
    { label: 'Cancel', value: 'cancel' },
  ];
  if (review.authMode === 'none')
    options.push({ label: 'Approve local route without a key', value: 'none' });
  else
    options.push(
      { label: 'Approve with OS keychain', value: 'keychain' },
      { label: 'Approve with operator environment', value: 'environment' },
    );
  await ctx.io.writeOutAcknowledged(
    `Route review for ${provider} / ${review.route}\n` +
      `Target ${review.target}\n` +
      `Protocol ${review.protocol} · Authentication ${review.authMode}\n` +
      'Approval records your choice. Connection activation is pending.\n',
  );
  const answer = await runSessionPrompt(
    work.invocation,
    terminalIo,
    work.assertAdmitting,
    work.failure,
    (signal) =>
      select({
        message: 'Approve this destination?',
        initialValue: 'cancel',
        options,
        input,
        output,
        signal,
      }),
    work.signal,
  );
  work.assertAdmitting();
  return answer === 'none' || answer === 'keychain' || answer === 'environment'
    ? { kind: 'interactive', credentialSource: answer }
    : undefined;
}

export async function providerRebindCommand(
  input: CommandInput,
  ctx: DispatchContext,
): Promise<ExitCode> {
  const provider = CustomProviderIdentitySchema.safeParse(input.positionals[0]);
  const route = ProviderRouteIdSchema.safeParse(input.options['route'] ?? 'default');
  if (!provider.success || !route.success) return rebindOutcome(ctx, 'invalid_definition');
  const policyFile = input.options['bindingPolicy'];
  if (policyFile !== undefined && (typeof policyFile !== 'string' || policyFile === ''))
    return rebindOutcome(ctx, 'binding_policy_invalid');
  if (policyFile === undefined && !canReviewInteractively(ctx))
    return rebindOutcome(ctx, 'binding_policy_required');
  if (isStopping(ctx)) return EXIT_CODES.success;

  return withCommandLifetime(ctx, async (owned) => {
    const home = resolveHomeDir({});
    const directory = globalConfigDir(home);
    const inspected = await inspectProviderDraft(directory, provider.data, route.data, () =>
      isStopping(owned),
    );
    if (inspected.kind === 'stopped') return EXIT_CODES.success;
    if (inspected.kind !== 'found') return rebindOutcome(owned, inspected.kind);
    const { draft, approval, registry } = inspected;
    if (containsProviderCredentialText(draft.definition))
      return rebindOutcome(owned, 'invalid_saved_draft');
    const review = prepareProviderRouteReview(draft.definition, route.data);
    if (review === undefined) return rebindOutcome(owned, 'route_not_found');
    if (review.destination === 'private') return rebindOutcome(owned, 'unsupported_destination');
    const identity = {
      provider: provider.data,
      route: route.data,
      routeKey: review.routeKey,
      definitionSha256: draft.definitionSha256,
    };
    const inspectPolicy = (file: string) =>
      inspectProviderBindingPolicy(home, owned.global.cwd, file, identity, Date.now());

    let authority: ProviderRouteApprovalAuthority;
    if (policyFile === undefined) {
      const confirmed = await reviewInteractively(owned, provider.data, review);
      if (confirmed === undefined) return rebindOutcome(owned, 'cancelled');
      authority = confirmed;
    } else {
      const selected = inspectPolicy(policyFile);
      if (selected.kind !== 'accepted') return rebindOutcome(owned, selected.kind);
      authority = selected.authority;
      if ((review.authMode === 'none') !== (authority.credentialSource === 'none'))
        return rebindOutcome(owned, 'binding_policy_mismatch');
    }

    owned.commandLifetime?.work.assertAdmitting();
    if (!sameRegistry(registry, draftRegistryState(directory)))
      return rebindOutcome(owned, 'conflict');
    let opened: OpenedDb;
    try {
      opened = acquireCommandResource(owned.commandLifetime, (capture) =>
        openLocalDb(home, undefined, capture, { io: owned.io, invocation: owned.invocation }),
      );
    } catch (cause) {
      if (projectCliError(cause)?.code !== 'storage_unavailable') throw cause;
      return rebindOutcome(owned, 'commit_failed');
    }
    try {
      owned.commandLifetime?.work.assertAdmitting();
      if (!sameRegistry(registry, draftRegistryState(directory)))
        return rebindOutcome(owned, 'conflict');
      if (policyFile !== undefined && authority.kind === 'policy') {
        const verified = inspectPolicy(policyFile);
        if (verified.kind !== 'accepted') return rebindOutcome(owned, verified.kind);
        if (verified.authority.policySha256 !== authority.policySha256)
          return rebindOutcome(owned, 'conflict');
      }
      const staged = createProviderDraftStore(opened.db).approveRoute({
        ...identity,
        draftRevision: draft.revision,
        expectedApprovalRevision: approval?.revision ?? null,
        authority,
      });
      if (staged.kind === 'stale') return rebindOutcome(owned, 'conflict');
      if (staged.kind === 'policy_expired') return rebindOutcome(owned, 'binding_policy_expired');
      if (staged.kind === 'invalid_approval') return rebindOutcome(owned, 'invalid_definition');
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
      if (cause instanceof ProviderDraftStorageError)
        return rebindOutcome(owned, 'invalid_saved_draft');
      if (isOwnedStorageFailure(cause)) return rebindOutcome(owned, 'commit_failed');
      throw cause;
    } finally {
      if (owned.commandLifetime === undefined) opened.close();
    }
  });
}
