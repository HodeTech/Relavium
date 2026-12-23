import { stdioSecretTooLong, MAX_STDIO_SECRET_BYTES } from '../secrets/mcp-secret.js';
import { incident } from '../diagnostics/source.js';
import { isOwnedStorageFailure, McpAuthorityDatabaseError } from '@relavium/db';
import { ConfigWriteRefusedError } from '../config/write.js';
import { KeychainUnavailableError } from '../secrets/keychain.js';
import { resolveHomeDir } from '../config/load.js';
import { framedFlow } from '../home/framed-flow.js';
import type { PopupOrigin } from '../popups/frame-model.js';
import type { NativePromptFlow } from '../render/tui/native-prompt-channel.js';
import { createOsKeychainStore } from '../secrets/os-keychain.js';
import {
  approvedMcpSsePath,
  inspectMcpNetworkCredential,
  McpNetworkCustodyError,
  provisionMcpNetworkCredential,
  readMcpNetworkTarget,
  readMcpWithdrawalTarget,
  withdrawMcpNetworkCredential,
} from './network-custody.js';
import { findMcpSelection, type McpRegistrationSelection } from './registration-review.js';
import { stdioCredentialNames, type McpRegistrationContext } from './registrations.js';
import { inspectStdioSecret, writeStdioSecret } from './stdio-custody.js';

export function prepareMcpCredentialReview(
  context: McpRegistrationContext,
  selection: McpRegistrationSelection,
  name: string,
  remove: boolean,
  prompts: NativePromptFlow,
  origin: PopupOrigin,
  assertAdmitting: () => void,
  requestedPath?: string,
) {
  const row = findMcpSelection(context, selection);
  if (row === undefined || row.source === 'operator-alternate')
    throw new Error('MCP registration changed.');
  const home = resolveHomeDir(context);
  const { registration } = row;
  const target =
    registration.auth?.secret !== name
      ? undefined
      : remove
        ? readMcpWithdrawalTarget(context, registration.name, name, row.source)
        : readMcpNetworkTarget(context, registration.name, row);
  const binding = target === undefined ? undefined : inspectMcpNetworkCredential(home, target);
  const continuationPath =
    requestedPath === undefined
      ? binding?.continuationPath
      : target?.transport === 'sse'
        ? approvedMcpSsePath(requestedPath, target.endpoint)
        : undefined;
  if (requestedPath !== undefined && continuationPath === undefined)
    throw new Error('Choose the exact relative SSE POST path.');
  const stdio =
    target === undefined && stdioCredentialNames(registration).includes(name)
      ? inspectStdioSecret(home, name)
      : undefined;
  if (target === undefined && stdio === undefined)
    throw new Error('MCP credential review unavailable.');
  return {
    maskedInput: !remove,
    lines: [
      `${remove ? 'Withdraw' : 'Store'} credential for ${registration.name} · ${row.source}`,
      'Credential reference: ' + name,
      ...(target === undefined
        ? ['Uses this local stdio credential reference.']
        : [
            'HTTPS destination: ' + target.endpoint,
            ...(continuationPath === undefined
              ? target.transport === 'sse'
                ? ['SSE POST · Exact stream URL only.']
                : []
              : ['Approved SSE POST path: ' + continuationPath]),
          ]),
      ...(remove
        ? ['New use of this credential will be refused.']
        : ['Enter the value in masked input after confirming.']),
    ],
    async publish(
      signal?: AbortSignal,
    ): Promise<'committed' | 'cleanup_pending' | 'cancelled' | 'unconfirmed' | 'disarmed'> {
      const admit = () => {
        signal?.throwIfAborted();
        assertAdmitting();
      };
      admit();
      let secret: string | undefined;
      if (!remove) {
        const flow = framedFlow(prompts, {
          title: 'MCP credential',
          origin,
          stepNames: ['Credential'],
          progress: 'manual',
        });
        const input = flow.begin();
        const cancel = () => flow.cancel();
        signal?.addEventListener('abort', cancel, { once: true });
        try {
          admit();
          const provided = await flow.password({
            message: 'MCP credential',
            ...(target === undefined
              ? {
                  rejected: `Enter a nonempty credential of at most ${MAX_STDIO_SECRET_BYTES} bytes.`,
                }
              : {}),
            validate: (value) => {
              if (value.trim().length === 0) return 'Enter the credential.';
              if (target === undefined && stdioSecretTooLong(value.trim()))
                return `Use a credential of at most ${MAX_STDIO_SECRET_BYTES} bytes.`;
              return undefined;
            },
          });
          if (typeof provided !== 'string' || input.aborted) return 'cancelled';
          secret = provided.trim();
        } finally {
          signal?.removeEventListener('abort', cancel);
          await flow.end();
        }
      }
      admit();
      try {
        if (target !== undefined && binding !== undefined) {
          const result = remove
            ? withdrawMcpNetworkCredential(context, target, binding.mutationVersion, admit)
            : secret === undefined
              ? undefined
              : provisionMcpNetworkCredential(
                  context,
                  target,
                  secret,
                  binding.mutationVersion,
                  admit,
                  undefined,
                  continuationPath === undefined ? {} : { continuationPath },
                );
          if (result?.cleanupPending === true) {
            incident('cleanup_pending');
            return 'cleanup_pending';
          }
        } else if (stdio !== undefined) {
          const current = findMcpSelection(context, selection);
          if (current === undefined || !stdioCredentialNames(current.registration).includes(name))
            throw new McpAuthorityDatabaseError('conflict');
          writeStdioSecret(home, name, secret, stdio.token, createOsKeychainStore(), admit);
        }
        return 'committed';
      } catch (error) {
        if (
          !remove ||
          !(
            error instanceof KeychainUnavailableError ||
            error instanceof McpAuthorityDatabaseError ||
            error instanceof McpNetworkCustodyError ||
            error instanceof ConfigWriteRefusedError ||
            isOwnedStorageFailure(error)
          )
        )
          throw error;
        // The durable marker may have disarmed dispatch before a native update failed.
        // Inspect local proof without reopening the keychain or claiming a completed delete.
        try {
          if (target !== undefined && binding !== undefined) {
            const after = inspectMcpNetworkCredential(home, target);
            if (
              !after.ready &&
              after.cleanupPending &&
              after.bindingVersion !== binding.bindingVersion
            )
              return 'disarmed';
          } else if (stdio !== undefined) {
            const after = inspectStdioSecret(home, name);
            if (after.token !== stdio.token && (after.state === 'pending' || !after.current))
              return 'disarmed';
          }
        } catch {
          return 'unconfirmed';
        }
        return 'unconfirmed';
      }
    },
  };
}
