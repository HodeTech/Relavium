import { nodeEgressDeps } from '@relavium/db';
import { composeNetworkProfiles } from '../web/installed-profiles.js';
import { installed } from '../web/network-targets.js';
import { currentWebRecipients } from '../web/recipient-plan.js';
import { projectSearch, selectedSearchCurrent } from '../web/project-search.js';
import { resolveHomeDir } from '../config/load.js';
import { containsCredentialText } from '../providers/definition-text-safety.js';
import { readMcpAttachmentDecisions } from './attachment-authority.js';
import { autoSubject } from './attachment-records.js';
import { inspectPermission } from './anchored-permission.js';
import { compatibleNetworkId, type networkAutoForSubject } from './network-permission.js';
import type { NetworkReviewAccess } from './network-review.js';
import {
  guidedServiceConflict,
  networkAttachmentProfile,
  networkProofReader,
  type NetworkAttachmentTarget,
  prepareNetworkAttachmentTarget,
  prepareMcpAttachmentTarget,
} from './attachment-target.js';
import type { DisplayEntry } from './discovery-display.js';
import { readMcpDiscoverySummaries, readMcpToolDisplay } from './discovery-cache.js';
import { inspectMcpToolRetirements } from './tool-retirement.js';
import { readMcpNetworkManagement } from './network-custody.js';
import { reviewableMcpBearerEndpoint } from './endpoint.js';
import { hasUnsafeMcpRegistrationFields } from './registration-field-safety.js';
import {
  describeMcpConnection,
  projectMcpRegistration,
  readMcpRegistrationInventory,
  stdioCredentialNames,
  type LocalMcpRegistration,
  type McpRegistrationContext,
} from './registrations.js';
import type { McpRegistrationSelection } from './registration-review.js';

export const MCP_MANAGEMENT_PAGE_SIZE = 512;

export interface McpManagementPageRequest {
  readonly offset?: number;
  readonly query?: string;
  readonly browser?: true;
  readonly temporary?: DisplayEntry;
  readonly inspectRetired?: true;
  readonly selection?: McpRegistrationSelection;
}

// Local comparisons need only the installed transport rules. This profile
// never goes to an interactive review, a connection or a chat session.
export function mcpInspectionProfiles() {
  return composeNetworkProfiles(
    {
      connections: installed.connections ?? [],
      ...(installed.guidedSchema ? { guidedSchema: installed.guidedSchema } : {}),
    },
    nodeEgressDeps,
    () => true,
  );
}

function networkAvailable(row: LocalMcpRegistration, access: NetworkReviewAccess): boolean {
  try {
    return networkAttachmentProfile(row, access.profiles) !== undefined;
  } catch {
    // Unavailable host policy must not hide the local withdrawal actions.
    return false;
  }
}

/** Read the withdrawal token independently of eligibility. Only positive
 * evidence can promote a saved decision to an effective permission. */
function autoView(
  saved: ReturnType<typeof networkAutoForSubject> | undefined,
  subject: string,
  attachment: string,
  activeIds: readonly string[],
  target?: NetworkAttachmentTarget,
  access?: NetworkReviewAccess,
) {
  if (!saved) return undefined;
  const ids = saved.value?.ids.filter((id) => !containsCredentialText(id)) ?? [];
  const status = (state: 'off' | 'review_required' | 'approved' | 'paused' | 'unverified') => ({
    version: saved.version,
    state,
    ids,
  });
  if (saved.state === 'off') return status('off');
  if (
    !saved.value ||
    saved.value.attachment !== attachment ||
    !ids.some((id) => activeIds.includes(id))
  )
    return status('review_required');
  try {
    // Shell and authored-chat management have no built-in recipient plan.
    if (!access) return status('unverified');
    const plan = access.recipients();
    if (!currentWebRecipients(plan) || saved.value.recipients !== plan.proof)
      return status('review_required');
    if (target) {
      const choice = projectSearch(target.context);
      if (choice.state === 'review_required') return status('review_required');
      if (choice.value?.route !== 'exa-mcp' || choice.value.subject !== subject)
        return status('paused');
      if (
        !selectedSearchCurrent(
          target.context,
          choice.version,
          { route: 'exa-mcp', target, attachment },
          plan,
        )
      )
        return status('review_required');
    }
    return status('approved');
  } catch {
    return status('review_required');
  }
}

// Only the selected browser reads chat facts. General MCP and guided Search
// are different grants even when a tool has the same namespaced ID.
function browserChat(access: NetworkReviewAccess, ids: readonly string[]) {
  try {
    if (access.keyedOnly || !ids.length) return undefined;
    const read = access.chatSnapshot ? access.chatSnapshot() : access.chat;
    if (!read) return undefined;
    return ids.map((id) => {
      const facts = read(id);
      return {
        id,
        mode: facts.mode,
        toolModel: facts.toolModel,
        autoAccepted: facts.autoAccepted,
        inRegistry:
          facts.inRegistry &&
          (!access.networkTool || access.networkTool(id)) &&
          access.guidedVersion?.(id) === undefined,
      };
    });
  } catch {
    // An unavailable chat cannot invalidate a separately verified saved choice.
    return undefined;
  }
}

/** Safe local projection. No process spawn, connection or keychain read occurs here. */
export async function readMcpManagementView(
  context: McpRegistrationContext,
  request: McpManagementPageRequest = {},
  access?: NetworkReviewAccess,
) {
  const home = resolveHomeDir(context);
  const { entries: all, conflicted } = readMcpRegistrationInventory(context);
  const query = request.query?.trim().toLowerCase();
  const matches = !query
    ? all
    : all.filter((row) => {
        const safe = projectMcpRegistration(row);
        const transportLabel = () => {
          if (safe.transport === 'http') return 'https';
          if (safe.transport === 'stdio') return 'local program';
          return '';
        };
        return [safe.serverId, safe.source, safe.transport, transportLabel()].some((field) =>
          field.toLowerCase().includes(query),
        );
      });
  const selected = request.selection;
  const index =
    selected === undefined
      ? -1
      : matches.findIndex(
          ({ source, namespace }) => source === selected.source && namespace === selected.namespace,
        );
  const pageSize = MCP_MANAGEMENT_PAGE_SIZE;
  const lastOffset = Math.floor(Math.max(0, matches.length - 1) / pageSize) * pageSize;
  const requested = index >= 0 ? index : (request.offset ?? 0);
  const offset = Math.min(Math.floor(Math.max(0, requested) / pageSize) * pageSize, lastOffset);
  const rows =
    request.browser && index >= 0
      ? matches.slice(index, index + 1)
      : matches.slice(offset, offset + pageSize);
  const lastComplete = conflicted ? undefined : readMcpDiscoverySummaries(home);
  const credentials = conflicted ? undefined : readMcpNetworkManagement(context, rows);
  const retirements = new Map<string, readonly string[]>();
  const permissions = new Map<string, ReturnType<typeof networkAutoForSubject>>();
  const decisions = (() => {
    if (conflicted) return undefined;
    try {
      return readMcpAttachmentDecisions(
        context,
        rows.map(({ registration }) => registration.name),
        (decision, store, readMarker, project) => {
          try {
            retirements.set(
              decision.subject,
              inspectMcpToolRetirements(home, decision, project, store, readMarker),
            );
          } catch {
            // An unverified retirement set cannot establish active tools.
          }
          if (!decision.payload.networkPurpose) return;
          try {
            permissions.set(
              decision.subject,
              inspectPermission(home, autoSubject(decision.subject), store, readMarker),
            );
          } catch {
            // The attachment remains independently withdrawable.
          }
        },
      );
    } catch {
      return undefined;
    }
  })();
  const profiles =
    access?.profiles ?? (context.configPath === undefined ? mcpInspectionProfiles() : undefined);
  const readProof = decisions && profiles ? networkProofReader(context, profiles) : undefined;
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
      const display =
        request.browser &&
        selected?.source === row.source &&
        selected.namespace === row.namespace &&
        check?.status === 'complete' &&
        !repairOnly
          ? await readMcpToolDisplay(context, row, request.temporary)
          : undefined;
      const attachments = await Promise.all(
        (['operator', 'project'] as const).map(async (scope) => {
          if (scope === 'operator' && row.source !== 'operator') return undefined;
          const decision = decisions?.get(row.registration.name)?.[scope];
          if (decision?.state !== 'approved') return undefined;
          let matchesProof = false;
          const purpose = decision.payload.networkPurpose;
          let network: NetworkAttachmentTarget | undefined;
          const retired = retirements.get(decision.subject);
          try {
            if (decision.current && retired) {
              if (
                purpose === 'guided-search' &&
                profiles &&
                !guidedServiceConflict(all, row.registration.name)
              )
                network = prepareNetworkAttachmentTarget(context, row, scope, profiles, purpose);
              const target =
                purpose === 'tools'
                  ? readProof?.(row, scope, state?.credential)
                  : purpose === 'guided-search'
                    ? network
                    : await prepareMcpAttachmentTarget(context, row, scope);
              matchesProof =
                target?.proof === decision.payload.proof &&
                target.registrationRevision === decision.payload.registrationRevision;
            }
          } catch {
            // An unprovable attachment still has a saved decision the operator can withdraw.
          }
          const activeToolIds =
            (purpose || request.browser) && matchesProof && retired && !repairOnly
              ? decision.payload.tools
                  .map((tool) => tool.id)
                  .filter(
                    (id) =>
                      (!purpose || compatibleNetworkId(id)) &&
                      !retired.includes(id) &&
                      !containsCredentialText(id),
                  )
              : [];
          const auto =
            purpose && !repairOnly
              ? autoView(
                  permissions.get(decision.subject),
                  decision.subject,
                  decision.token,
                  activeToolIds,
                  network,
                  access,
                )
              : undefined;
          return {
            scope,
            revision: decision.token,
            ...(purpose ? { networkPurpose: purpose } : {}),
            ...(purpose || request.browser ? { activeToolIds } : {}),
            ...(auto ? { auto } : {}),
            tools: decision.payload.tools.length,
            toolIds: repairOnly
              ? []
              : decision.payload.tools
                  .map(({ id }) => id)
                  .filter((id) => !containsCredentialText(id)),
            retiredToolIds: repairOnly
              ? []
              : (retired ?? []).filter((id) => !containsCredentialText(id)),
            state:
              matchesProof &&
              retired?.length === 0 &&
              (!purpose || activeToolIds.length === decision.payload.tools.length)
                ? 'approved'
                : 'review_required',
          };
        }),
      );
      const attached = attachments.filter((item) => item !== undefined);
      const old = attached.flatMap((a) => a.retiredToolIds);
      const recent =
        request.inspectRetired && old.length && check?.status === 'complete' && !repairOnly
          ? await readMcpToolDisplay(context, row)
          : undefined;
      const missing =
        recent && recent.checkedAt === check?.checkedAt && recent.rows.every((tool) => 'id' in tool)
          ? old.filter((id) => !recent.rows.some((tool) => 'id' in tool && tool.id === id))
          : [];
      const scoped = decisions?.get(row.registration.name);
      const effectiveScope: 'project' | 'operator' =
        scoped?.project !== undefined ? 'project' : 'operator';
      const effective = attached.find(({ scope }) => scope === effectiveScope);
      const validDisplay =
        display && display.checkedAt === check?.checkedAt && display.rows.length === check.tools
          ? display
          : undefined;
      const chat =
        validDisplay &&
        access &&
        safe.state !== 'disabled' &&
        effective?.networkPurpose === 'tools' &&
        effective.activeToolIds?.length
          ? browserChat(
              access,
              validDisplay.rows.flatMap((tool) =>
                'id' in tool && effective.activeToolIds?.includes(tool.id) ? [tool.id] : [],
              ),
            )
          : undefined;
      return {
        ...safe,
        ...(missing.length ? { missing } : {}),
        ...(validDisplay ? { display: validDisplay } : {}),
        ...(chat ? { chat } : {}),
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
        ...(access &&
        context.configPath === undefined &&
        !conflicted &&
        (!row.registration.auth || state?.phase === 'provisioned') &&
        networkAvailable(row, access)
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
    total: matches.length,
    ...(conflicted ? { conflicted: true as const } : {}),
    ...(offset === 0 ? {} : { previousOffset: offset - pageSize }),
    ...(offset + rows.length === matches.length ? {} : { nextOffset: offset + pageSize }),
  };
}
