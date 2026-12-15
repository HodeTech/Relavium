import { nodeEgressDeps, type EgressDeps } from '@relavium/db';
import type { NetworkMcpProfiles } from '../mcp/attachment-target.js';
import type { CliIo } from '../process/io.js';
import type { GlobalOptions } from '../process/options.js';
import { isInteractiveTerminal } from '../process/output-mode.js';
import { installed, type NetworkProfileSet } from './network-targets.js';

export function composeNetworkProfiles(
  qualified: NetworkProfileSet,
  egress: EgressDeps,
  current: () => boolean,
  configPath?: string,
): NetworkMcpProfiles | undefined {
  if (!current()) return undefined;
  // G30 follows the operator's pinned global file. The built-in Web
  // and MCP choices are available only with the standard configuration.
  if (configPath !== undefined) {
    return qualified.authoredHttp
      ? Object.freeze({ current, authoredHttp: egress, enabled: () => false })
      : undefined;
  }
  const { authoredHttp, pages, keyed, guidedSchema } = qualified;
  const connections = (qualified.connections ?? []).map((entry) => ({ ...entry }));
  if (!authoredHttp && !pages && !keyed && !connections.length) return undefined;
  const enabled: NetworkMcpProfiles['enabled'] = (transport, local, bearer) =>
    current() &&
    connections.some(
      (row) => row.transport === transport && row.local === local && row.bearer === bearer,
    );
  return Object.freeze({
    current,
    enabled,
    ...(qualified.publicWeb ? { publicWeb: true as const } : {}),
    ...(authoredHttp ? { authoredHttp: egress } : {}),
    ...(pages ? { pages: Object.freeze({ current, egress }) } : {}),
    ...(keyed
      ? {
          keyed: Object.freeze({
            current,
            egress,
            noninteractive: () => current() && keyed === 'unattended',
          }),
        }
      : {}),
    ...(guidedSchema && /^[a-f0-9]{64}$/u.test(guidedSchema) && enabled('http', false, false)
      ? { guidedSchema }
      : {}),
  });
}

/** Shared by the two interactive hosts. No work at startup beyond the
 * composing local capabilities. Connections are owned by the session. */
export function installedNetworkProfiles(
  io: Pick<CliIo, 'stdinIsTty' | 'stdoutIsTty' | 'env' | 'nativeStdin'>,
  global: Pick<GlobalOptions, 'json' | 'configPath'>,
): { networkProfiles?: NetworkMcpProfiles } {
  const networkProfiles = composeNetworkProfiles(
    installed,
    nodeEgressDeps,
    () =>
      isInteractiveTerminal({
        stdinIsTty: io.stdinIsTty,
        stdoutIsTty: io.stdoutIsTty,
        env: io.env,
        json: global.json,
      }),
    global.configPath,
  );
  if (!networkProfiles) return {};
  // A synthetic or line-only host must never borrow process.stdin for consent.
  const input = io.nativeStdin;
  const tty = Object.freeze({
    get isTTY() {
      return networkProfiles.current() && input?.isTTY === true;
    },
  });
  return { networkProfiles: Object.freeze({ ...networkProfiles, tty }) };
}
