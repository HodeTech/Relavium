import { resolveHomeDir } from '../config/load.js';
import { inspectMcpAttachment } from './attachment-authority.js';
import { prepareMcpAttachmentTarget } from './attachment-target.js';
import { hasMcpDiscoveryCache, lastCompleteMcpCheck, mcpDiscoveryKey } from './discovery-cache.js';
import {
  inspectMcpNetworkCredential,
  mcpCredentialRevision,
  readMcpNetworkTarget,
  readMcpWithdrawalTarget,
} from './network-custody.js';
import {
  describeMcpConnection,
  projectMcpRegistration,
  readMcpRegistrations,
  type LocalMcpRegistration,
  type McpRegistrationContext,
} from './registrations.js';

function credentialState(context: McpRegistrationContext, row: LocalMcpRegistration) {
  const { registration } = row;
  if (registration.auth === undefined) return undefined;
  try {
    const home = resolveHomeDir(context);
    const target = readMcpNetworkTarget(context, registration.name, row);
    const prior =
      target ??
      (row.source === 'operator-alternate'
        ? undefined
        : readMcpWithdrawalTarget(
            context,
            registration.name,
            registration.auth.secret,
            row.source,
          ));
    if (prior === undefined) return { phase: 'binding_required' };
    const binding = inspectMcpNetworkCredential(home, prior);
    const phase =
      target === undefined || !binding.destinationApproved
        ? 'binding_required'
        : binding.ready
          ? 'provisioned'
          : 'secret_required';
    return {
      phase,
      ...(binding.revision === 0 && !binding.cleanupPending
        ? {}
        : { revision: mcpCredentialRevision(prior.subject, binding.revision) }),
    };
  } catch {
    return { phase: 'custody_unavailable' };
  }
}

/** Safe local projection. No process spawn, connection or keychain read occurs here. */
export async function readMcpManagementView(context: McpRegistrationContext) {
  const home = resolveHomeDir(context);
  const cacheAvailable = hasMcpDiscoveryCache(home);
  const now = Date.now();
  const rows = readMcpRegistrations(context).slice(0, 512);
  return Promise.all(
    rows.map(async (row) => {
      const safe = projectMcpRegistration(row);
      const state = credentialState(context, row);
      const key = cacheAvailable
        ? await mcpDiscoveryKey(context, row).catch(() => undefined)
        : undefined;
      const check = key === undefined ? undefined : lastCompleteMcpCheck(home, key, now);
      const attachments = await Promise.all(
        (['operator', 'project'] as const).map(async (scope) => {
          try {
            const decision = inspectMcpAttachment(context, row.registration.name, scope);
            if (decision?.state !== 'approved') return undefined;
            const target = await prepareMcpAttachmentTarget(context, row, scope);
            return {
              scope,
              revision: decision.token,
              tools: decision.payload.tools.length,
              state:
                decision.current &&
                target?.proof === decision.payload.proof &&
                target.registrationRevision === decision.payload.registrationRevision
                  ? 'approved'
                  : 'review_required',
            };
          } catch {
            return undefined;
          }
        }),
      );
      const attached = attachments.filter((item) => item !== undefined);
      return {
        ...safe,
        connection: describeMcpConnection(row.registration),
        lastCheck: check?.status ?? safe.lastCheck,
        attachment:
          attached.length === 0
            ? 'detached'
            : attached.some(({ state }) => state === 'approved')
              ? 'approved'
              : 'review_required',
        attachments: attached,
        ...(check === undefined ? {} : { checkedAt: check.checkedAt, tools: check.tools }),
        credential: state?.phase ?? safe.credential,
        ...(state?.revision === undefined ? {} : { credentialRevision: state.revision }),
      };
    }),
  );
}
