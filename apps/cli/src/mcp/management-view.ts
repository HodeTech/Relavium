import { resolveHomeDir } from '../config/load.js';
import { containsCredentialText } from '../providers/definition-text-safety.js';
import { readMcpAttachmentDecisions } from './attachment-authority.js';
import { networkAutoForSubject } from './network-permission.js';
import type { NetworkReviewAccess } from './network-review.js';
import { prepareNetworkAttachmentTarget, prepareMcpAttachmentTarget } from './attachment-target.js';
import { readMcpDiscoverySummaries } from './discovery-cache.js';
import { mcpToolRetirements } from './tool-retirement.js';
import { readMcpNetworkManagement } from './network-custody.js';
import { reviewableMcpBearerEndpoint } from './endpoint.js';
import { hasUnsafeMcpRegistrationFields } from './registration-field-safety.js';
import {
  describeMcpConnection,
  projectMcpRegistration,
  readMcpRegistrationInventory,
  stdioCredentialNames,
  type McpRegistrationContext,
} from './registrations.js';
import type { McpRegistrationSelection } from './registration-review.js';

export const MCP_MANAGEMENT_PAGE_SIZE = 512;

export interface McpManagementPageRequest {
  readonly offset?: number;
  readonly selection?: McpRegistrationSelection;
}

/** Safe local projection. No process spawn, connection or keychain read occurs here. */
export async function readMcpManagementView(
  context: McpRegistrationContext,
  request: McpManagementPageRequest = {},
  access?: NetworkReviewAccess,
) {
  const home = resolveHomeDir(context);
  const { entries: all, conflicted } = readMcpRegistrationInventory(context);
  const selected = request.selection;
  const index =
    selected === undefined
      ? -1
      : all.findIndex(
          ({ source, namespace }) => source === selected.source && namespace === selected.namespace,
        );
  const pageSize = MCP_MANAGEMENT_PAGE_SIZE;
  const lastOffset = Math.floor(Math.max(0, all.length - 1) / pageSize) * pageSize;
  const requested = index >= 0 ? index : (request.offset ?? 0);
  const offset = Math.min(Math.floor(Math.max(0, requested) / pageSize) * pageSize, lastOffset);
  const rows = all.slice(offset, offset + pageSize);
  const lastComplete = conflicted ? undefined : readMcpDiscoverySummaries(home);
  const credentials = conflicted ? undefined : readMcpNetworkManagement(context, rows);
  const decisions = (() => {
    if (conflicted) return undefined;
    try {
      return readMcpAttachmentDecisions(
        context,
        rows.map(({ registration }) => registration.name),
      );
    } catch {
      return undefined;
    }
  })();
  const registrations = await Promise.all(
    rows.map(async (row) => {
      const safe = projectMcpRegistration(row);
      const repairOnly = safe.namespace.startsWith('legacy/');
      const needsCredentialRepair = hasUnsafeMcpRegistrationFields(row.registration, {
        allowLiteralEnvironment: true,
      });
      const needsNamedEnvironment =
        !needsCredentialRepair && hasUnsafeMcpRegistrationFields(row.registration);
      const state = credentials?.get(row);
      const check = await lastComplete?.(context, row);
      const attachments = await Promise.all(
        (['operator', 'project'] as const).map(async (scope) => {
          if (scope === 'operator' && row.source !== 'operator') return undefined;
          const decision = decisions?.get(row.registration.name)?.[scope];
          if (decision?.state !== 'approved') return undefined;
          let matchesProof = false;
          const purpose = decision.payload.networkPurpose;
          let auto:
            | {
                readonly version: string;
                readonly state: 'off' | 'review_required' | 'approved';
                readonly ids: readonly string[];
              }
            | undefined;
          if (purpose && !repairOnly) {
            try {
              const saved = networkAutoForSubject(home, decision.subject);
              const same = saved.value?.attachment === decision.token;
              auto = {
                version: saved.version,
                state: same
                  ? saved.state
                  : saved.state === 'review_required'
                    ? 'review_required'
                    : 'off',
                ids: same
                  ? (saved.value?.ids.filter((id) => !containsCredentialText(id)) ?? [])
                  : [],
              };
              const plan = access?.recipients();
              if (same && (!plan?.current() || saved.value?.recipients !== plan.proof))
                auto = { ...auto, state: 'review_required' };
            } catch {
              // Keep the attachment reachable for withdrawal.
            }
          }
          let retired: readonly string[] | undefined;
          try {
            retired = mcpToolRetirements(context, decision).read();
            if (decision.current) {
              const target = purpose
                ? access &&
                  prepareNetworkAttachmentTarget(context, row, scope, access.profiles, purpose)
                : await prepareMcpAttachmentTarget(context, row, scope);
              matchesProof =
                target?.proof === decision.payload.proof &&
                target.registrationRevision === decision.payload.registrationRevision;
            }
          } catch {
            // An unprovable attachment still has a saved decision the operator can withdraw.
          }
          return {
            scope,
            revision: decision.token,
            ...(purpose
              ? {
                  networkPurpose: purpose,
                  activeToolIds:
                    matchesProof && retired && !repairOnly
                      ? decision.payload.tools
                          .map((tool) => tool.id)
                          .filter((id) => !retired.includes(id) && !containsCredentialText(id))
                      : [],
                }
              : {}),
            ...(auto
              ? {
                  auto:
                    matchesProof &&
                    retired &&
                    (auto.ids.length === 0 || auto.ids.some((id) => !retired.includes(id)))
                      ? auto
                      : {
                          ...auto,
                          state:
                            auto.state === 'off' ? ('off' as const) : ('review_required' as const),
                        },
                }
              : {}),
            tools: decision.payload.tools.length,
            toolIds: repairOnly
              ? []
              : decision.payload.tools
                  .map(({ id }) => id)
                  .filter((id) => !containsCredentialText(id)),
            retiredToolIds: repairOnly
              ? []
              : (retired ?? []).filter((id) => !containsCredentialText(id)),
            state: matchesProof && retired?.length === 0 ? 'approved' : 'review_required',
          };
        }),
      );
      const attached = attachments.filter((item) => item !== undefined);
      const scoped = decisions?.get(row.registration.name);
      const effectiveScope = scoped?.project !== undefined ? 'project' : 'operator';
      const effective = attached.find(({ scope }) => scope === effectiveScope);
      return {
        ...safe,
        namespace: row.namespace,
        ...(effective ? { attachmentScope: effectiveScope } : {}),
        // The row summary follows project precedence. A saved decision in
        // another scope remains separately inspectable and revocable.
        unattended:
          decisions === undefined || scoped?.[effectiveScope]?.state === 'repair_required'
            ? 'review_required'
            : !effective?.networkPurpose || effective.auto?.state === 'off'
              ? 'none'
              : (effective.auto?.state ?? 'review_required'),
        ...(access?.profiles.current() &&
        row.registration.transport !== 'stdio' &&
        access.profiles.enabled(
          row.registration.transport,
          row.registration.allow_local_endpoint === true,
          row.registration.auth !== undefined,
        )
          ? { networkAvailable: true as const }
          : {}),
        ...(conflicted
          ? { registrationCollision: row.ambiguous ? ('ambiguous' as const) : ('blocked' as const) }
          : {}),
        connection: row.ambiguous
          ? 'This name appears more than once in the same config.'
          : needsCredentialRepair
            ? 'Review and replace credential values in the registration.'
            : describeMcpConnection(row.registration),
        ...(needsCredentialRepair ? { needsCredentialRepair: true as const } : {}),
        ...(needsNamedEnvironment ? { needsNamedEnvironment: true as const } : {}),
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
        credentialNames:
          repairOnly || conflicted
            ? []
            : (row.registration.auth === undefined
                ? stdioCredentialNames(row.registration)
                : [row.registration.auth.secret]
              ).filter((name) => !containsCredentialText(name)),
        attachments: attached,
        ...(check === undefined ? {} : { checkedAt: check.checkedAt, tools: check.tools }),
        ...(state?.cleanupPending === true ? { cleanupPending: true as const } : {}),
        credential: state?.phase ?? safe.credential,
        ...(state?.revision === undefined ? {} : { credentialRevision: state.revision }),
      };
    }),
  );
  return {
    registrations,
    offset,
    total: all.length,
    ...(conflicted ? { conflicted: true as const } : {}),
    ...(offset === 0 ? {} : { previousOffset: offset - pageSize }),
    ...(offset + rows.length === all.length ? {} : { nextOffset: offset + pageSize }),
  };
}
