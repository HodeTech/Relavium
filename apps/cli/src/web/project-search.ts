import { assertSearchScope, readSearchStore } from './search-store.js';
import { z } from 'zod';

import { currentWebRecipients } from './recipient-plan.js';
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
  GUIDED_SEARCH_TOOL,
  mcpAttachmentProjectIdentity,
  mcpAttachmentSubject,
  registrationSnapshot,
  type NetworkAttachmentTarget,
} from '../mcp/attachment-target.js';
import { mcpDigest } from '../mcp/authority-store.js';
import { networkAutoForSubject, permittedNetworkTools } from '../mcp/network-permission.js';
import { inspectMcpAttachment } from '../mcp/attachment-authority.js';
import { mcpToolRetirements } from '../mcp/tool-retirement.js';
import { readMcpRegistrations, type McpRegistrationContext } from '../mcp/registrations.js';

export const EXA_SEARCH_ENDPOINT = 'https://api.exa.ai/search';
const shared = { binding: permissionDigest, recipients: permissionDigest };
const selection = z.discriminatedUnion('route', [
  z.object({ route: z.literal('exa-public') }).strict(),
  z.object({ route: z.literal('disabled') }).strict(),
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

// ADR-0259. The previous journal never lends a decision. A different
// physical store requires a fresh review, even on an otherwise new project.
// Reuse the project marker so a later restoration cannot revive the old route.
function readChoice({ home, subject }: ReturnType<typeof project>) {
  return readSearchStore((searchReviewScope) => {
    if (!searchReviewScope) return { ...readPermission(home, subject), searchReviewScope };
    const fresh = readPermission(home, { ...subject, searchReviewScope });
    if (fresh.value?.route === 'exa-mcp') return permissionConflict();
    return {
      ...fresh,
      state: fresh.state === 'off' ? ('review_required' as const) : fresh.state,
      searchReviewScope,
    };
  });
}

export function projectSearch(context: McpRegistrationContext) {
  return readChoice(project(context));
}

export function usesPublicSearch(choice: ReturnType<typeof projectSearch>) {
  return choice.value?.route === 'exa-public' || (choice.state === 'off' && choice.revision === 0);
}

export interface KeyedSearchBinding {
  readonly route: 'exa-api';
  readonly searchReviewScope?: string;
  readonly version: string;
  readonly current: () => boolean;
}
export interface GuidedSearchBinding {
  readonly route: 'exa-mcp';
  readonly target: NetworkAttachmentTarget;
  readonly attachment: string;
}
export type SearchBinding = GuidedSearchBinding | KeyedSearchBinding;

export function apiSearchProof(version: string) {
  return mcpDigest(['exa-api-v1', 'POST', EXA_SEARCH_ENDPOINT, 'auto', 'highlights', version]);
}

export function searchBindingProof(
  context: McpRegistrationContext,
  source: SearchBinding,
): string | undefined {
  if (source.route === 'exa-api') {
    if (!source.current() || !permissionDigest.safeParse(source.version).success) return undefined;
    return apiSearchProof(source.version);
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
  return guidedBinding(target.subject, attachment, tool, target.proof);
}

function guidedBinding(subject: string, attachment: string, tool: string, proof: string) {
  return mcpDigest(['exa-mcp-v1', subject, attachment, tool, proof]);
}

// A subject survives reattachment. Test the original decision even when
// switching away, where the review has no live target for the old choice.
function savedGuidedAutoMatches(
  context: McpRegistrationContext,
  choice: Extract<ProjectSearch, { route: 'exa-mcp' }>,
  saved: NonNullable<ReturnType<typeof networkAutoForSubject>['value']>,
) {
  if (saved.recipients !== choice.recipients || saved.ids.length !== 1) return false;
  const identity = mcpAttachmentProjectIdentity(context);
  if (!identity) return false;
  const entry = readMcpRegistrations(context).find(
    ({ source, registration }) =>
      source === 'operator' &&
      mcpAttachmentSubject(context, registration.name, 'project', identity) === choice.subject,
  );
  if (!entry) return false;
  const row = inspectMcpAttachment(context, entry.registration.name, 'project', identity);
  if (
    row?.state !== 'approved' ||
    !row.current ||
    row.token !== saved.attachment ||
    row.payload.networkPurpose !== 'guided-search' ||
    row.payload.tools.length !== 1 ||
    registrationSnapshot(context, entry) !== row.payload.registrationRevision
  )
    return false;
  const [tool] = row.payload.tools;
  return (
    tool?.name === GUIDED_SEARCH_TOOL &&
    tool.id === saved.ids[0] &&
    choice.binding === guidedBinding(choice.subject, row.token, tool.id, row.payload.proof) &&
    !mcpToolRetirements(context, row).read().includes(tool.id)
  );
}

function autoRevision(context: McpRegistrationContext, choice: ProjectSearch | null | undefined) {
  if (choice?.route !== 'exa-mcp') return undefined;
  const row = networkAutoForSubject(resolveHomeDir(context), choice.subject);
  let state = row.state;
  if (row.value) {
    try {
      if (!savedGuidedAutoMatches(context, choice, row.value)) state = 'review_required';
    } catch {
      // A missing registration or retirement proof must not prevent turning Search off.
      state = 'review_required';
    }
  }
  return Object.freeze({ version: mcpDigest([row.version, state]), state });
}

/** All search routes occupy one slot. A review references an existing attachment
 * or approved key revision. Changing the slot never grants either of those. */
export function prepareSearchChoice(
  context: McpRegistrationContext,
  expected: string,
  next:
    | { readonly source: SearchBinding; readonly recipients: WebRecipients }
    | null
    | 'exa-public'
    | 'disabled',
) {
  const scope = project(context);
  const { home, subject, identity } = scope;
  const previous = readChoice(scope);
  const recovery = previous.searchReviewScope;
  if (recovery && (!next || (typeof next !== 'string' && next.source.route !== 'exa-api')))
    return permissionConflict();
  if (previous.version !== expected) return permissionConflict();
  const choice = () => {
    if (!next) return null;
    if (typeof next === 'string') return selection.parse({ route: next });
    const { source, recipients } = next;
    if (source.route === 'exa-api' && source.searchReviewScope !== recovery)
      return permissionConflict();
    const binding = searchBindingProof(context, source);
    if (!binding || !currentWebRecipients(recipients)) return permissionConflict();
    return selection.parse({
      route: source.route,
      binding,
      recipients: recipients.proof,
      ...(source.route === 'exa-mcp' ? { subject: source.target.subject } : {}),
    });
  };
  const proposed = choice();
  const auto = autoRevision(context, proposed);
  // Withdrawal changes only the project slot. An unreadable independent
  // approval must not prevent it, or lend authority to a new selection.
  const readPriorAuto = () => {
    try {
      return autoRevision(context, previous.value);
    } catch (error) {
      if (next) throw error;
      return { state: 'unavailable', version: 'unavailable' } as const;
    }
  };
  const priorAuto = readPriorAuto();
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
            autoRevision(context, proposed)?.version !== auto?.version ||
            readPriorAuto()?.version !== priorAuto?.version
          )
            return permissionConflict();
          if (readChoice(fresh).version !== expected) return permissionConflict();
          const target = recovery ? { ...subject, searchReviewScope: recovery } : subject;
          return replacePermission(home, target, expected, proposed, () => {
            verify();
            assertSearchScope(home, recovery);
          });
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
      (source.route !== 'exa-api' || source.searchReviewScope === selected.searchReviewScope) &&
      (selected.value.route === 'exa-api' ||
        (source.route === 'exa-mcp' && source.target.subject === selected.value.subject)) &&
      selected.value.recipients === recipients.proof &&
      currentWebRecipients(recipients) &&
      selected.value.binding === searchBindingProof(context, source)
    );
  } catch {
    return false;
  }
}
