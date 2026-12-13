import { z } from 'zod';

import { resolveHomeDir } from '../config/load.js';
import { withMcpOperatorClaim } from '../config/write.js';
import {
  permissionConflict,
  permissionDigest,
  permissionSubject,
  readPermission,
  replacePermission,
} from '../mcp/anchored-permission.js';
import {
  mcpAttachmentProjectIdentity,
  type NetworkAttachmentTarget,
} from '../mcp/attachment-target.js';
import { mcpDigest } from '../mcp/authority-store.js';
import { networkAutoForSubject, permittedNetworkTools } from '../mcp/network-permission.js';
import type { McpRegistrationContext } from '../mcp/registrations.js';

export const EXA_SEARCH_ENDPOINT = 'https://api.exa.ai/search';
const shared = { binding: permissionDigest, recipients: permissionDigest };
const selection = z.discriminatedUnion('route', [
  z.object({ ...shared, route: z.literal('exa-mcp'), subject: permissionDigest }).strict(),
  z.object({ ...shared, route: z.literal('exa-api') }).strict(),
]);
export type ProjectSearch = z.infer<typeof selection>;

export interface WebRecipients {
  readonly proof: string;
  readonly labels: readonly string[];
  readonly current: () => boolean;
}

/** No path, credential reference, URL, query or model output enters the project record. */
function project(context: McpRegistrationContext) {
  const identity = mcpAttachmentProjectIdentity(context);
  if (!identity) return permissionConflict();
  return {
    home: resolveHomeDir(context),
    subject: permissionSubject('destination', ['project-search', identity], selection),
    identity,
  };
}

export function projectSearch(context: McpRegistrationContext) {
  const { home, subject } = project(context);
  return readPermission(home, subject);
}

export interface KeyedSearchBinding {
  readonly route: 'exa-api';
  readonly version: string;
  readonly current: () => boolean;
}
export interface GuidedSearchBinding {
  readonly route: 'exa-mcp';
  readonly target: NetworkAttachmentTarget;
  readonly attachment: string;
}
export type SearchBinding = GuidedSearchBinding | KeyedSearchBinding;

export function searchBindingProof(
  context: McpRegistrationContext,
  source: SearchBinding,
): string | undefined {
  if (source.route === 'exa-api') {
    if (!source.current() || !permissionDigest.safeParse(source.version).success) return undefined;
    return mcpDigest([
      'exa-api-v1',
      'POST',
      EXA_SEARCH_ENDPOINT,
      'auto',
      'highlights',
      source.version,
    ]);
  }
  const { target, attachment } = source;
  if (
    target.network.purpose !== 'guided-search' ||
    target.scope !== 'project' ||
    mcpAttachmentProjectIdentity(context) !== mcpAttachmentProjectIdentity(target.context) ||
    resolveHomeDir(context) !== resolveHomeDir(target.context)
  )
    return undefined;
  const [tool] = permittedNetworkTools(target, attachment);
  if (!tool) return undefined;
  return mcpDigest(['exa-mcp-v1', target.subject, attachment, tool, target.proof]);
}

function autoRevision(
  home: string,
  choice: ProjectSearch | null | undefined,
  source?: SearchBinding,
) {
  if (choice?.route !== 'exa-mcp') return undefined;
  const row = networkAutoForSubject(home, choice.subject);
  const mismatch =
    row.value &&
    (row.value.recipients !== choice.recipients ||
      (source?.route === 'exa-mcp' && source.attachment !== row.value.attachment));
  return Object.freeze({
    version: row.version,
    state: mismatch ? ('review_required' as const) : row.state,
  });
}

/** The two routes occupy one slot. A review references an existing attachment
 * or approved key revision. Changing the slot never grants either of those. */
export function prepareSearchChoice(
  context: McpRegistrationContext,
  expected: string,
  next: { readonly source: SearchBinding; readonly recipients: WebRecipients } | null,
) {
  const { home, subject, identity } = project(context);
  const previous = readPermission(home, subject);
  if (previous.version !== expected) return permissionConflict();
  const choice = () => {
    if (!next) return null;
    const { source, recipients } = next;
    const binding = searchBindingProof(context, source);
    if (!binding || !recipients.current() || !recipients.labels.length) return permissionConflict();
    return selection.parse({
      route: source.route,
      binding,
      recipients: recipients.proof,
      ...(source.route === 'exa-mcp' ? { subject: source.target.subject } : {}),
    });
  };
  const proposed = choice();
  const auto = autoRevision(home, proposed, next?.source);
  const priorAuto = autoRevision(home, previous.value);
  return Object.freeze({
    route: proposed?.route,
    previous: previous.value?.route,
    previousAuto: priorAuto?.state,
    nextAuto: auto?.state,
    publish(assertCurrent: () => void) {
      return withMcpOperatorClaim(
        home,
        (verify) => {
          assertCurrent();
          const fresh = project(context);
          if (
            fresh.identity !== identity ||
            fresh.home !== home ||
            JSON.stringify(choice()) !== JSON.stringify(proposed) ||
            autoRevision(home, proposed)?.version !== auto?.version ||
            autoRevision(home, previous.value)?.version !== priorAuto?.version
          )
            return permissionConflict();
          return replacePermission(home, subject, expected, proposed, verify);
        },
        true,
      );
    },
  });
}

/** Capture one revision before preparing a request and use it through native
 * admission. The caller already holds the operator claim at that last check. */
export function selectedSearchCurrent(
  context: McpRegistrationContext,
  revision: string,
  source: SearchBinding,
  recipients: WebRecipients,
): boolean {
  try {
    const selected = projectSearch(context);
    return (
      selected.version === revision &&
      selected.value?.route === source.route &&
      (selected.value.route === 'exa-api' ||
        (source.route === 'exa-mcp' && source.target.subject === selected.value.subject)) &&
      selected.value.recipients === recipients.proof &&
      recipients.current() &&
      selected.value.binding === searchBindingProof(context, source)
    );
  } catch {
    return false;
  }
}
