import { classified, incident } from '../diagnostics/source.js';
import { startMcpClient, type McpDiscovery } from '@relavium/mcp';
import type { EgressWorkOptions } from '@relavium/db';
import { canonicalJson, mcpServerNamespace } from '@relavium/shared';

import { resolveHomeDir } from '../config/load.js';
import { McpRegistrationCredentialFieldsError, withMcpOperatorClaim } from '../config/write.js';
import { mcpConsentPath } from '../engine/mcp-consent-gate.js';
import { fingerprint, readGrants, StdioResolutionError } from '../engine/mcp-consent.js';
import type { ConnectAgentMcpOptions } from '../engine/mcp-servers.js';
import { CliError } from '../process/cli-error.js';
import type { NativeProcessController } from '../process/native-process-owner.js';
import { createMcpSecretResolver } from '../secrets/mcp-secret.js';
import { createOsKeychainStore } from '../secrets/os-keychain.js';
import { currentMcpAttachmentTarget, prepareMcpStdioTestTarget } from './attachment-target.js';
import { mcpDiscoveryKey, retainMcpDiscovery } from './discovery-cache.js';
import type { DisplayEntry } from './discovery-display.js';
import { assertSafeNetworkEndpoint } from './endpoint.js';
import {
  inspectMcpNetworkCredential,
  mcpNetworkAuthorization,
  readMcpNetworkTarget,
} from './network-custody.js';
import { hasUnsafeMcpRegistrationFields } from './registration-field-safety.js';
import {
  exactMcpRegistrationReview,
  exactMcpReviewValue,
  findMcpSelection,
  type McpRegistrationSelection,
} from './registration-review.js';
import type { McpRegistrationContext } from './registrations.js';
import { testMcpConnection } from './test-connection.js';

export async function prepareMcpConnectionReview(
  context: McpRegistrationContext,
  selection: McpRegistrationSelection,
  owner: {
    readonly assertAdmitting: () => void;
    readonly work?: EgressWorkOptions;
    readonly native?: NativeProcessController;
    readonly attachmentListing?: true;
    readonly onCleanupUnconfirmed?: ((warning: string) => void) | undefined;
  },
) {
  owner.assertAdmitting();
  const entry = findMcpSelection(context, selection);
  if (entry === undefined || entry.registration.disabled === true)
    throw new CliError('invalid_invocation', 'Choose an enabled MCP registration.');
  const { registration } = entry;
  const checkEndpoint = () => {
    if (
      selection.namespace.startsWith('legacy/') ||
      hasUnsafeMcpRegistrationFields(registration, { allowLiteralEnvironment: true })
    )
      throw new McpRegistrationCredentialFieldsError();
    if (registration.transport !== 'stdio' && registration.url !== undefined)
      assertSafeNetworkEndpoint(
        mcpServerNamespace(registration.name),
        registration.url,
        registration.transport,
        registration.allow_local_endpoint === true,
      );
  };
  checkEndpoint();
  const home = resolveHomeDir(context);
  const program =
    registration.transport === 'stdio'
      ? await prepareMcpStdioTestTarget(context, entry).catch((error: unknown) => {
          if (error instanceof StdioResolutionError)
            throw classified(
              'mcp_failed',
              new CliError(
                'invalid_invocation',
                'Review the local MCP executable and working directory.',
              ),
            );
          throw error;
        })
      : undefined;
  if (registration.transport === 'stdio' && (program === undefined || owner.native === undefined))
    throw new CliError(
      'invalid_invocation',
      'This local program could not be prepared for managed consent.',
    );
  const target =
    registration.auth === undefined
      ? undefined
      : readMcpNetworkTarget(context, registration.name, entry);
  const status = target === undefined ? undefined : inspectMcpNetworkCredential(home, target);
  if (registration.auth !== undefined && status?.ready !== true)
    throw new CliError(
      'invalid_invocation',
      'Review the HTTPS credential before testing this server.',
    );
  const grants = program && readGrants(mcpConsentPath(home));
  if (program && !grants) incident('mcp_consent_unreadable');
  const remembered = program && grants?.has(fingerprint(program.spawn));
  const destinationLines = [
    'Source: ' + entry.source + ' · transport: ' + registration.transport,
    ...(program === undefined
      ? exactMcpRegistrationReview(registration, false)
      : [
          ...exactMcpRegistrationReview(
            {
              ...registration,
              command: program.spawn.resolvedCommand,
              args: [...program.spawn.args],
            },
            false,
            { allowLiteralEnvironment: true },
          ),
          'Working directory: ' + exactMcpReviewValue(program.spawn.cwd),
          'Consent digest: ' + fingerprint(program.spawn),
        ]),
    ...(status?.continuationPath === undefined
      ? []
      : ['Approved SSE POST path: ' + exactMcpReviewValue(status.continuationPath)]),
  ];
  const connectionDetails = () => {
    if (program)
      return [
        ...(remembered ? ['A separate device approval matches this program.'] : []),
        'Start this local program once. Its own actions may have effects.',
      ];
    if (status) return ['Connect and send the bound credential to this destination.'];
    return ['Connect to this destination.'];
  };
  return {
    destinationLines,
    lines: [
      ...destinationLines,
      ...connectionDetails(),
      'List tools without running them. This action grants no tool access.',
    ],
    async run(
      signal: AbortSignal,
      inspect?: (live: McpDiscovery, stillCurrent: () => boolean) => void,
      reading?: () => void,
      onPublished?: (generation: string, temporary?: DisplayEntry) => void,
      onCleanupUnconfirmed = owner.onCleanupUnconfirmed,
    ) {
      const assertAdmitting = () => {
        signal.throwIfAborted();
        owner.assertAdmitting();
        signal.throwIfAborted();
      };
      assertAdmitting();
      const current = findMcpSelection(context, selection);
      if (
        current === undefined ||
        canonicalJson(current.registration) !== canonicalJson(registration)
      )
        throw new CliError('invalid_invocation', 'This registration changed after review.');
      const start = Date.now();
      const key = await mcpDiscoveryKey(context, entry).catch(() => undefined);
      const options: Omit<ConnectAgentMcpOptions, 'registrations'> = {
        cwd: context.cwd,
        ...(reading
          ? {
              startMcpClient: (servers, abort, work, lifecycle) =>
                startMcpClient(
                  servers.map((server) => ({
                    ...server,
                    async open(signal, options) {
                      const connection = await server.open(signal, options);
                      if (!signal?.aborted) {
                        try {
                          reading();
                        } catch {
                          // A display callback cannot take ownership of an opened connection.
                          // Return it to the manager so cancellation and close stay joined.
                        }
                      }
                      return connection;
                    },
                  })),
                  abort,
                  work,
                  lifecycle,
                ),
            }
          : {}),
        ...(owner.attachmentListing && registration.transport !== 'stdio' && registration.url
          ? {
              networkAdmission: {
                home,
                server: mcpServerNamespace(registration.name),
                registrationName: registration.name,
                transport: registration.transport,
                allowLocal: registration.allow_local_endpoint === true,
                ...(status ? { bindingVersion: status.bindingVersion } : {}),
                endpoint: new URL(registration.url).href,
                purpose: 'listing' as const,
                assertCurrent: assertAdmitting,
              },
            }
          : {}),
        connectSignal: signal,
        assertAdmitting,
        ...(owner.work === undefined ? {} : { work: owner.work }),
        ...(owner.native === undefined ? {} : { nativeProcesses: owner.native }),
        ...(program === undefined
          ? {}
          : {
              consentGate: () => {
                if (!currentMcpAttachmentTarget(program))
                  throw new CliError('invalid_invocation', 'The reviewed local program changed.');
                return Promise.resolve(new Map([[program.id, program.spawn]]));
              },
              guardStdioStart: (_serverId: string, start: () => void) =>
                withMcpOperatorClaim(
                  home,
                  (verify) => {
                    assertAdmitting();
                    verify();
                    if (!currentMcpAttachmentTarget(program))
                      throw new CliError(
                        'invalid_invocation',
                        'The reviewed local program changed.',
                      );
                    start();
                  },
                  true,
                ),
              resolveSecret: (name) =>
                createMcpSecretResolver(process.env, createOsKeychainStore())(name),
            }),
        ...(target === undefined || status === undefined
          ? {}
          : {
              authorizeBearer: () =>
                mcpNetworkAuthorization(context, target, status.bindingVersion),
            }),
      };
      return testMcpConnection(
        entry,
        options,
        key === undefined
          ? undefined
          : (live, current, unsupported) =>
              retainMcpDiscovery(
                context,
                entry,
                key,
                live,
                start,
                assertAdmitting,
                current,
                unsupported,
                onPublished,
              ),
        program,
        context,
        status?.bindingVersion,
        { key, startedAt: start, inspect, onCleanupUnconfirmed },
      );
    },
  };
}
