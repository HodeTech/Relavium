import type { BuiltInProviderId } from '@relavium/llm';
import type { ManagerSkippedTool } from '@relavium/mcp';
import type { McpServerRef } from '@relavium/shared';

import {
  providerHasKey,
  KNOWN_PROVIDER_IDS,
  providerDisplayName,
  providerEndpointOrigin,
  type ProviderResolver,
} from '../engine/providers.js';
import type { McpAttachmentObservation } from '../mcp/attached-client.js';
import {
  runNativeCheck,
  type DiagnosticHost,
  type NativeCheckTarget,
} from '../providers/model-diagnostic.js';
import { okCheck, warnCheck, failCheck, type DoctorCheck } from './doctor.js';
import type { SessionWorkOwner } from './session-work-owner.js';

/**
 * The `/doctor --deep` probes (2.5.C S5).
 *
 * SECURITY:
 *  - Only the guarded interactive confirmation can authorize a paid model test.
 *  - MCP reporting is **read-only**: it reports the session's connected declarations, discovery skips and
 *    built-in attachment observations. It does NOT connect/spawn anything. This is deliberate (a security-review
 *    finding): re-connecting from `/doctor` would (a) connect/spawn the authorized set REDUNDANTLY and risk an
 *    orphaned child on a timeout+exit window, and (b) — if it connected the config `[[mcp_servers]]` registrations
 *    — spawn servers NO agent referenced, an arbitrary-spawn primitive from an imported project config. The
 *    session already proves connectivity within the documented on-demand model; the probe only reports it.
 */

// ── provider-key validation ──────────────────────────────────────────────────

export interface ProviderProbeDeps {
  /** A report timeout does not settle the actual provider operation or release its host. */
  readonly workOwner?: Pick<SessionWorkOwner, 'signal' | 'work' | 'assertAdmitting'>;
  readonly resolver: ProviderResolver;
  readonly candidateIds?: readonly BuiltInProviderId[];
}

/** Plain /doctor has no confirmation frame. Inventory never implies consent to paid generation. */
export function buildProviderProbe(deps: ProviderProbeDeps): () => Promise<readonly DoctorCheck[]> {
  return () =>
    Promise.resolve().then(() => {
      deps.workOwner?.assertAdmitting();
      const rows: DoctorCheck[] = [];
      for (const id of deps.candidateIds ?? KNOWN_PROVIDER_IDS) {
        deps.workOwner?.assertAdmitting();
        if (providerHasKey(deps.resolver, id))
          rows.push(
            warnCheck(
              `provider:${id}`,
              providerDisplayName(id),
              'Generation skipped. Use provider test for one potentially paid check.',
            ),
          );
      }
      return rows.length > 0 ? rows : [warnCheck('provider', 'providers', 'no keys configured')];
    });
}

export type ConsentTarget = Pick<NativeCheckTarget, 'origin' | 'providerId'> & {
  readonly check?: NativeCheckTarget;
};

export interface ConsentedProbeDeps {
  readonly resolver: ProviderResolver;
  readonly diagnostics?: DiagnosticHost;
  readonly lifecycle: NonNullable<ProviderProbeDeps['workOwner']>;
  readonly timeoutMs?: number;
}

/** What a target says when it was not contacted, as its row's detail: the line named another destination, or the key is gone. */
export const ENDPOINT_CHANGED_DETAIL =
  'not contacted: its endpoint changed after the confirmation was shown, so nothing was sent';
export const KEY_GONE_DETAIL =
  'not contacted: its key could not be read after the confirmation, so nothing was sent';

/** Every answered target is the exact immutable connection disclosed in the popup. */
export async function runConsentedProviderChecks(
  targets: readonly ConsentTarget[],
  deps: ConsentedProbeDeps,
): Promise<readonly DoctorCheck[]> {
  deps.lifecycle.assertAdmitting();
  return Promise.all(
    targets.map(async (target) => {
      const { providerId: id, check } = target;
      const label = providerDisplayName(id);
      if (providerEndpointOrigin(deps.resolver, id) !== target.origin)
        return failCheck(`provider:${id}`, label, ENDPOINT_CHANGED_DETAIL);
      if (
        check === undefined ||
        deps.diagnostics === undefined ||
        check.providerId !== id ||
        check.origin !== target.origin
      )
        return warnCheck(`provider:${id}`, label, 'Skipped · local accounting unavailable.');
      const result = await runNativeCheck(
        deps.diagnostics,
        deps.resolver,
        check,
        'doctor',
        deps.lifecycle,
        deps.timeoutMs,
      );
      return result.ok
        ? okCheck(`provider:${id}`, label, result.detail)
        : failCheck(
            `provider:${id}`,
            label,
            result.keyUnavailable ? KEY_GONE_DETAIL : result.detail,
          );
    }),
  );
}

// ── MCP status (read-only — reports the live session, never connects) ────────────

/** The display id of an `mcp_servers` entry — the inline `id` or the by-name `ref` (sanitized at render). */
function refId(entry: McpServerRef): string {
  return entry.id ?? entry.ref ?? '?';
}

/** Report the session's existing MCP observations without acquiring or rechecking a registration. */
export function mcpSessionChecks(
  agentMcpServers: readonly McpServerRef[],
  skipped: readonly ManagerSkippedTool[],
  attachments?: readonly McpAttachmentObservation[],
): readonly DoctorCheck[] {
  if (agentMcpServers.length === 0 && (attachments?.length ?? 0) === 0) {
    return [
      okCheck(
        'mcp',
        'MCP servers',
        attachments === undefined ? 'none configured' : 'no attachments in this session',
      ),
    ];
  }
  const checks: DoctorCheck[] = agentMcpServers.map((entry) => {
    const id = refId(entry);
    return okCheck(`mcp:${id}`, id, 'connected');
  });
  for (const { server, tools, incompatible } of attachments ?? []) {
    if (incompatible) {
      checks.push(
        warnCheck(
          `mcp:attached:${server}`,
          server,
          `${incompatible} ${incompatible === 1 ? 'tool ID exceeds' : 'tool IDs exceed'} 64 characters. Review /mcp.`,
        ),
      );
      continue;
    }
    checks.push(
      tools === undefined || tools === 0
        ? warnCheck(`mcp:attached:${server}`, server, 'attachment needs review in /mcp')
        : okCheck(
            `mcp:attached:${server}`,
            server,
            `attached · ${tools} ${tools === 1 ? 'tool' : 'tools'} last observed`,
          ),
    );
  }
  for (const skip of skipped) {
    checks.push(
      warnCheck(
        `mcp:skip:${skip.server}:${skip.name}`,
        `${skip.server}/${skip.name}`,
        `tool skipped — ${skip.reason}`,
      ),
    );
  }
  return checks;
}
