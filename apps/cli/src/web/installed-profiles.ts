import { nodeEgressDeps, type EgressDeps } from '@relavium/db';
import type { NetworkMcpProfiles } from '../mcp/attachment-target.js';
import type { CliIo } from '../process/io.js';
import type { GlobalOptions } from '../process/options.js';
import { isInteractiveTerminal } from '../process/output-mode.js';

type Connection = {
  readonly transport: 'http' | 'sse' | 'websocket';
  readonly local: boolean;
  readonly bearer: boolean;
};

/** Each entry requires installed-package and native evidence for this build.
 * A page or MCP entry includes the unattended trials. A keyed route can
 * separately require per-request review on an interactive-only store. */
interface QualifiedNetwork {
  readonly authoredHttp?: true;
  readonly pages?: true;
  readonly keyed?: 'interactive' | 'unattended';
  readonly connections?: readonly Connection[];
  readonly guidedSchema?: string;
}

// ADR-0217. Only change this list together with the corresponding evidence.
// Do not populate it from a config file, an environment variable or discovery.
const installed: readonly {
  readonly platform: NodeJS.Platform;
  readonly arch: string;
  readonly profiles: QualifiedNetwork;
}[] = [];

export function composeNetworkProfiles(
  qualified: QualifiedNetwork,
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
 * installed target lookup. A supported build still needs operator grants. */
export function installedNetworkProfiles(
  io: Pick<CliIo, 'stdinIsTty' | 'stdoutIsTty' | 'env'>,
  global: Pick<GlobalOptions, 'json' | 'configPath'>,
) {
  const target = installed.find(
    ({ platform, arch }) => platform === process.platform && arch === process.arch,
  );
  if (!target) return {};
  const networkProfiles = composeNetworkProfiles(
    target.profiles,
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
  return networkProfiles ? { networkProfiles } : {};
}
