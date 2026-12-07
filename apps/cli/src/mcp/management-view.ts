import { resolveHomeDir } from '../config/load.js';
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
      target ?? readMcpWithdrawalTarget(context, registration.name, registration.auth.secret);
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
      ...(binding.revision === 0
        ? {}
        : { revision: mcpCredentialRevision(prior.subject, binding.revision) }),
    };
  } catch {
    return { phase: 'custody_unavailable' };
  }
}

/** Safe local projection. No process spawn, connection or keychain read occurs here. */
export function readMcpManagementView(context: McpRegistrationContext) {
  return readMcpRegistrations(context)
    .slice(0, 512)
    .map((row) => {
      const safe = projectMcpRegistration(row);
      const state = credentialState(context, row);
      return {
        ...safe,
        connection: describeMcpConnection(row.registration),
        credential: state?.phase ?? safe.credential,
        ...(state?.revision === undefined ? {} : { credentialRevision: state.revision }),
      };
    });
}
