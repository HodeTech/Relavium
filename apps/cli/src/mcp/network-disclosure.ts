import { ToolDeniedByUserError, type ToolPreview } from '@relavium/core';
import type { AbortSignalLike } from '@relavium/shared';
import { z } from 'zod';
import type { NetworkAttachmentTarget } from './attachment-target.js';
import { unsafeNetworkText } from '../web/network-text.js';
import type { WebRecipients } from '../web/project-search.js';
import { guidedEvidence } from '../web/search-evidence.js';

export function networkDisclosure(
  id: string,
  target: NetworkAttachmentTarget,
  name: string,
  args: unknown,
  recipients: WebRecipients,
): ToolPreview {
  const { network, entry } = target;
  const guided = network.purpose === 'guided-search';
  const route = new URL(network.endpoint);
  const port =
    route.port || (route.protocol === 'https:' || route.protocol === 'wss:' ? '443' : '80');
  // The full view repeats the target on every page. Keep the reviewed
  // origin, effect and any additional recipients there as arguments scroll.
  const action =
    (recipients.labels.length > 1 ? String(recipients.labels.length) + ' models - ' : '') +
    route.protocol +
    '//' +
    route.hostname +
    ':' +
    port +
    (guided ? ' - Search without an account - Exa MCP' : ' - May change remote data');
  // Legacy SSE carries notifications on the registered stream. Tool
  // messages use a distinct POST destination. Never inspect or display
  // server-issued session parameters in the private review.
  const destination =
    entry.registration.transport === 'sse'
      ? [
          { name: 'Stream', value: network.endpoint },
          {
            name: 'Send',
            value: network.continuationPath
              ? 'POST ' + route.origin + network.continuationPath + ' (approved path)'
              : network.bindingVersion
                ? 'POST ' + network.endpoint + ' (exact URL only)'
                : 'POST to a server-selected path on ' + route.origin,
          },
        ]
      : [{ name: 'Send', value: network.endpoint }];
  const fields = [
    { name: 'Server', value: target.name },
    { name: 'Tool', value: name },
    ...destination,
    { name: 'Transport', value: entry.registration.transport },
    { name: 'Access', value: network.bindingVersion ? 'Saved credential (Bearer)' : 'No key' },
    { name: 'Arguments', value: JSON.stringify(args) },
    ...(guided
      ? [
          {
            name: 'Terms',
            value: 'Exa receives the phrase twice. Five results requested. Limited free access.',
          },
        ]
      : [{ name: 'Cost', value: 'Server charges may apply outside model budgets.' }]),
    { name: 'Models', value: recipients.labels.join(', ') },
  ];
  return checkedNetworkPreview(id, action, fields);
}

export function checkedNetworkPreview(
  id: string,
  action: string,
  fields: readonly { name: string; value: string }[],
): ToolPreview {
  const text = [action, ...fields.map(({ name, value }) => name + ' ' + value)].join(' ');
  if (text.length > 4096 || Buffer.byteLength(text) > 12 * 1024 || unsafeNetworkText(text))
    throw new ToolDeniedByUserError(
      id,
      'user_rejected',
      'Cannot safely display this network request. Remove secrets or shorten it.',
      { fatal: true },
    );
  return Object.freeze({
    kind: 'operation',
    target: action,
    fields: Object.freeze(fields.map((field) => Object.freeze(field))),
  });
}

const reply = z.object({
  content: z
    .array(
      z
        .object({
          type: z.literal('text'),
          text: z.string(),
          annotations: z.unknown().optional(),
          _meta: z.unknown().optional(),
        })
        .strict(),
    )
    .max(256),
  isError: z.literal(false),
});

export function readGuidedReply(result: unknown, signal?: AbortSignalLike) {
  if (signal?.aborted) throw new DOMException('Search cancelled', 'AbortError');
  const wire = reply.safeParse(result);
  const text = wire.success ? wire.data.content.map((part) => part.text).join('\n') : undefined;
  const evidence = text === undefined ? undefined : guidedEvidence(text);
  if (evidence) return evidence;
  // Never display or infer a service diagnosis from free-form server text.
  const resolveReason = () => {
    if (result && typeof result === 'object' && 'isError' in result && result.isError === true)
      return 'Search service error';
    if (text !== undefined) {
      if (text.trim()) return 'Response could not be displayed safely';
      return 'Empty response';
    }
    return 'Unsupported response format';
  };
  const reason = resolveReason();
  return {
    source: 'Exa MCP · web_search_exa',
    kind: 'No usable response',
    reason,
    notice: 'Answer with available evidence and state gaps. Do not retry or use another service.',
  } as const;
}
