import { incident } from '../diagnostics/source.js';
import { McpAuthorityDatabaseError } from '@relavium/db';
import type { McpDiscovery } from '@relavium/mcp';
import { mcpServerNamespace } from '@relavium/shared';

import {
  closePreparedMcp,
  connectAgentMcp,
  type ConnectAgentMcpOptions,
} from '../engine/mcp-servers.js';
import { resolveHomeDir } from '../config/load.js';
import { withMcpOperatorClaim } from '../config/write.js';
import { inspectMcpNetworkCredential, readMcpNetworkTarget } from './network-custody.js';
import { mcpDiscoveryInvalidation } from './discovery-cache.js';
import { mcpAuthorityExists } from './authority-store.js';
import { readMcpAttachmentDecisions } from './attachment-authority.js';
import {
  mcpAttachmentProjectIdentity,
  currentMcpAttachmentTarget,
  registrationSnapshot,
  type McpAttachmentTarget,
} from './attachment-target.js';
import type { LocalMcpRegistration, McpRegistrationContext } from './registrations.js';
import { mcpToolRetirements, reconcileMcpToolRetirements } from './tool-retirement.js';

export interface McpConnectionTestResult {
  readonly discovery: 'complete' | 'partial' | 'not_supported';
  readonly authentication: 'none' | 'bearer_sent';
  readonly tools: number;
  readonly skipped: number;
  readonly cached: boolean;
}

/** Open exactly one declared server and discover its tools. Never dispatch a tool. */
export async function testMcpConnection(
  selected: LocalMcpRegistration,
  options: Omit<ConnectAgentMcpOptions, 'registrations'>,
  retain?: (
    live: McpDiscovery,
    stillCurrent: () => boolean,
    unsupported: boolean,
  ) => Promise<boolean>,
  program?: McpAttachmentTarget,
  context?: McpRegistrationContext,
  reviewedBinding?: string,
  observation?: {
    key: string | undefined;
    startedAt: number;
    inspect?: ((live: McpDiscovery, stillCurrent: () => boolean) => void) | undefined;
    onCleanupUnconfirmed?: ((warning: string) => void) | undefined;
  },
): Promise<McpConnectionTestResult> {
  const { registration } = selected;
  // Explicit management checks can retire a permission even when activation
  // is gated. A complete observation does not depend on accepting a new grant.
  const observed =
    program?.context ??
    (registration.transport !== 'stdio' &&
    context?.configPath === undefined &&
    process.geteuid?.() !== undefined &&
    (process.platform === 'linux' || process.platform === 'darwin')
      ? context
      : undefined);
  const project = observed && mcpAttachmentProjectIdentity(observed);
  const revision = (() => {
    if (!observed) return undefined;
    try {
      return registrationSnapshot(observed, selected);
    } catch (error) {
      // Readable linked settings and read-only configurations support a
      // keyless explicit check, never attachment, authentication or custody.
      if (program || registration.auth !== undefined) throw error;
      return undefined;
    }
  })();
  const observe =
    observation?.key && context
      ? mcpDiscoveryInvalidation(resolveHomeDir(context), observation.key, observation.startedAt)
      : undefined;
  const client = await connectAgentMcp([{ ref: registration.name }], {
    ...options,
    captureDiscovery: true,
    registrations: [registration],
  });
  if (client === undefined) throw new Error('MCP connection preparation returned no client.');
  try {
    options.assertAdmitting?.();
    const id = mcpServerNamespace(registration.name);
    const read = () => client.readDiscovery?.(id);
    const live = read();
    const unsupported = client.hasToolsCapability?.(id) === false;
    // Retire contradicted evidence even if a later review rejects this listing.
    // Failure of optional local storage cannot block a live check or retirement.
    const recordDiscovery = () => {
      let cleanupUnconfirmed = false;
      if (live && observe) {
        try {
          cleanupUnconfirmed = observe(id, live, unsupported) === false;
        } catch {
          cleanupUnconfirmed = true;
        }
        // Report before custody checks and close, either of which can still fail.
        if (cleanupUnconfirmed) {
          incident('cleanup_failed', { stage: 'cleanup' });
          try {
            observation?.onCleanupUnconfirmed?.(
              'Older MCP check may appear elsewhere. Test again.',
            );
          } catch {
            // A failed notification must not interrupt permission reconciliation.
          }
        }
      }
      return cleanupUnconfirmed;
    };
    const cleanupUnconfirmed = recordDiscovery();
    const reconcileApprovals = () => {
      if (live && observed && project && revision) {
        const home = resolveHomeDir(observed);
        // An empty store cannot contain an older permission. Do not create
        // operator state to run a keyless connection check.
        if (registration.auth || mcpAuthorityExists(home)) {
          withMcpOperatorClaim(home, (verify) => {
            const current = () => {
              verify();
              options.assertAdmitting?.();
              // Identical TOML can point at a different account after a key
              // replacement. A listing made under the old account cannot
              // retire tools approved for the new one.
              if (registration.auth) {
                const target = readMcpNetworkTarget(observed, registration.name, selected);
                const binding = target && inspectMcpNetworkCredential(home, target);
                if (!binding?.ready || binding.bindingVersion !== reviewedBinding)
                  throw new McpAuthorityDatabaseError('conflict');
              }
              if (
                read() !== live ||
                mcpAttachmentProjectIdentity(observed) !== project ||
                registrationSnapshot(observed, selected) !== revision ||
                (program && !currentMcpAttachmentTarget(program))
              )
                throw new McpAuthorityDatabaseError('conflict');
            };
            current();
            // Another terminal may approve, replace or withdraw while discovery
            // runs. Reconcile current decisions only, inside a single claim.
            const approvals = readMcpAttachmentDecisions(observed, [registration.name]).get(
              registration.name,
            );
            for (const scope of ['project', 'operator'] as const) {
              const approval = approvals?.[scope];
              if (
                !approval ||
                approval.state !== 'approved' ||
                !approval.current ||
                approval.payload.registrationRevision !== revision ||
                (scope === 'operator' && selected.source !== 'operator')
              )
                continue;
              if (
                program
                  ? approval.payload.proof !== program.proof
                  : !approval.payload.networkPurpose ||
                    approval.payload.registrationSource !== selected.source
              )
                continue;
              reconcileMcpToolRetirements(
                mcpToolRetirements(observed, approval, verify),
                approval.payload,
                id,
                live,
                current,
              );
            }
          });
        }
      }
    };
    reconcileApprovals();
    // A reviewed attachment uses the live listing independently of display storage.
    const current = () => read() === live;
    if (live) observation?.inspect?.(live, current);
    const cached =
      live === undefined || retain === undefined || cleanupUnconfirmed
        ? false
        : await retain(live, current, unsupported);
    const resolveDiscovery = () => {
      if (unsupported) return 'not_supported';
      if (client.skipped.length === 0 && live?.hasUnadmittedTools !== true && read() !== undefined)
        return 'complete';
      return 'partial';
    };
    const discovery = resolveDiscovery();
    if (discovery === 'partial' && !client.partialDiscovery) incident('mcp_partial');
    return {
      discovery,
      authentication: registration.auth === undefined ? 'none' : 'bearer_sent',
      tools:
        options.networkAdmission?.purpose === 'listing'
          ? (live?.tools.length ?? 0)
          : client.toolDefs.length,
      skipped: Math.max(client.skipped.length, live?.omittedCount ?? 0),
      cached,
    };
  } finally {
    await closePreparedMcp(client, options.onCloseError, options.budget);
  }
}
