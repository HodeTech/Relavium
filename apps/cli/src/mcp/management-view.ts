import { resolveHomeDir } from '../config/load.js';
import { containsCredentialText } from '../providers/definition-text-safety.js';
import { readMcpAttachmentDecisions } from './attachment-authority.js';
import { prepareMcpAttachmentTarget } from './attachment-target.js';
import { readMcpDiscoverySummaries } from './discovery-cache.js';
import { mcpToolRetirements } from './tool-retirement.js';
import { readMcpNetworkManagement } from './network-custody.js';
import { reviewableMcpBearerEndpoint } from './endpoint.js';
import {
  describeMcpConnection,
  projectMcpRegistration,
  readMcpRegistrations,
  stdioCredentialNames,
  type McpRegistrationContext,
} from './registrations.js';

/** Safe local projection. No process spawn, connection or keychain read occurs here. */
export async function readMcpManagementView(context: McpRegistrationContext) {
  const home = resolveHomeDir(context);
  const lastComplete = readMcpDiscoverySummaries(home);
  const rows = readMcpRegistrations(context).slice(0, 512);
  const credentials = readMcpNetworkManagement(context, rows);
  const decisions = (() => {
    try {
      return readMcpAttachmentDecisions(
        context,
        rows.flatMap(({ registration }) =>
          registration.transport === 'stdio' ? [registration.name] : [],
        ),
      );
    } catch {
      return undefined;
    }
  })();
  return Promise.all(
    rows.map(async (row) => {
      const safe = projectMcpRegistration(row);
      const repairOnly = safe.namespace.startsWith('legacy/');
      const state = credentials.get(row);
      const check = await lastComplete(context, row);
      const attachments = await Promise.all(
        (['operator', 'project'] as const).map(async (scope) => {
          try {
            if (scope === 'operator' && row.source !== 'operator') return undefined;
            const decision = decisions?.get(row.registration.name)?.[scope];
            if (decision?.state !== 'approved') return undefined;
            const target = await prepareMcpAttachmentTarget(context, row, scope);
            const retired = mcpToolRetirements(context, decision).read();
            return {
              scope,
              revision: decision.token,
              tools: decision.payload.tools.length,
              toolIds: repairOnly
                ? []
                : decision.payload.tools
                    .map(({ id }) => id)
                    .filter((id) => !containsCredentialText(id)),
              retiredToolIds: repairOnly ? [] : retired.filter((id) => !containsCredentialText(id)),
              state:
                retired.length === 0 &&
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
      const scoped = decisions?.get(row.registration.name);
      const effectiveScope = scoped?.project !== undefined ? 'project' : 'operator';
      const effective = attached.find(({ scope }) => scope === effectiveScope);
      return {
        ...safe,
        connection: describeMcpConnection(row.registration),
        localEndpoint: row.registration.allow_local_endpoint === true,
        bearerEndpointReviewable:
          reviewableMcpBearerEndpoint(
            row.registration.transport,
            row.registration.url,
            row.registration.allow_local_endpoint,
          ) !== undefined,
        connectTimeoutMs: row.registration.connect_timeout_ms,
        lastCheck: check?.status ?? safe.lastCheck,
        attachment:
          decisions === undefined || scoped?.[effectiveScope]?.state === 'repair_required'
            ? 'repair_required'
            : (effective?.state ?? 'detached'),
        credentialNames: repairOnly
          ? []
          : (row.registration.auth === undefined
              ? stdioCredentialNames(row.registration)
              : [row.registration.auth.secret]
            ).filter((name) => !containsCredentialText(name)),
        attachments: attached,
        ...(check === undefined ? {} : { checkedAt: check.checkedAt, tools: check.tools }),
        credential: state?.phase ?? safe.credential,
        ...(state?.revision === undefined ? {} : { credentialRevision: state.revision }),
      };
    }),
  );
}
