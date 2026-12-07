import { resolveHomeDir } from '../config/load.js';
import { framedFlow } from '../home/framed-flow.js';
import type { PopupOrigin } from '../popups/frame-model.js';
import type { NativePromptFlow } from '../render/tui/native-prompt-channel.js';
import { createOsKeychainStore } from '../secrets/os-keychain.js';
import {
  inspectMcpNetworkCredential,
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
  const stdio =
    target === undefined && stdioCredentialNames(registration).includes(name)
      ? inspectStdioSecret(home, name)
      : undefined;
  if (target === undefined && stdio === undefined)
    throw new Error('MCP credential review unavailable.');
  return {
    lines: [
      `${remove ? 'Withdraw' : 'Store'} credential for ${registration.name} · ${row.source}`,
      'Credential reference: ' + name,
      ...(target === undefined
        ? ['Uses this local stdio credential reference.']
        : [
            'HTTPS destination: ' + target.endpoint,
            ...(binding?.continuationPath === undefined
              ? []
              : ['Approved SSE POST path: ' + binding.continuationPath]),
          ]),
      ...(remove
        ? ['New use of this credential will be refused.']
        : ['Enter the value in masked input after confirming.']),
    ],
    async publish(signal: AbortSignal): Promise<'committed' | 'cleanup_pending' | 'cancelled'> {
      const admit = () => {
        signal.throwIfAborted();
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
        signal.addEventListener('abort', cancel, { once: true });
        try {
          admit();
          const provided = await flow.password({
            message: 'MCP credential',
            validate: (value) => (value.trim().length === 0 ? 'Enter the credential.' : undefined),
          });
          if (typeof provided !== 'string' || input.aborted) return 'cancelled';
          secret = provided.trim();
        } finally {
          signal.removeEventListener('abort', cancel);
          await flow.end();
        }
      }
      admit();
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
                binding.continuationPath === undefined
                  ? {}
                  : { continuationPath: binding.continuationPath },
              );
        if (result?.cleanupPending === true) return 'cleanup_pending';
      } else if (stdio !== undefined) {
        const current = findMcpSelection(context, selection);
        if (current === undefined || !stdioCredentialNames(current.registration).includes(name))
          throw new Error('MCP credential reference changed.');
        writeStdioSecret(home, name, secret, stdio.token, createOsKeychainStore(), admit);
      }
      return 'committed';
    },
  };
}
