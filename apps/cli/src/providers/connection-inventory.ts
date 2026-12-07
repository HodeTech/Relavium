import {
  createProviderDraftStore,
  type ProviderDraft,
  type ProviderRouteApproval,
} from '@relavium/db/provider-drafts';
import type { Db } from '@relavium/db';

import { sanitizeUntrustedInline } from '../render/sanitize.js';
import { containsCredentialText } from './definition-text-safety.js';

type RouteState = 'draft' | 'review_required' | 'reviewed' | 'approval_expired';

function routeState(
  draft: ProviderDraft,
  approval: ProviderRouteApproval | undefined,
  now: number,
): RouteState {
  if (approval === undefined) return 'draft';
  if (approval.draftRevision !== draft.revision) return 'review_required';
  if (approval.authority.kind === 'policy' && approval.authority.expiresAt <= now)
    return 'approval_expired';
  return 'reviewed';
}

/** View the local registry without resolving any credential. */
export function readConnectionInventory(db: Db, now: number) {
  return createProviderDraftStore(db)
    .list()
    .flatMap(({ draft, approvals }) => {
      const { definition } = draft;
      if (containsCredentialText(definition.id)) return [];
      const counts = new Map<string, number>();
      for (const model of definition.models ?? []) {
        const route = model.route ?? 'default';
        counts.set(route, (counts.get(route) ?? 0) + 1);
      }
      const routes = [
        { id: 'default', protocol: definition.protocol },
        ...(definition.routes ?? []),
      ]
        .filter(({ id }) => !containsCredentialText(id))
        .map(({ id, protocol }) => ({
          id,
          protocol,
          state: routeState(draft, approvals.get(id), now),
          modelCount: counts.get(id) ?? 0,
        }));
      return [
        {
          name: definition.id,
          displayName: sanitizeUntrustedInline(definition.name),
          revision: draft.revision,
          routes,
        },
      ];
    });
}

export type ProviderConnectionInventory = ReturnType<typeof readConnectionInventory>[number];

export function connectionRouteLabel(state: RouteState): string {
  switch (state) {
    case 'draft':
      return 'Needs review';
    case 'review_required':
      return 'Review changes';
    case 'approval_expired':
      return 'Approval expired';
    case 'reviewed':
      return 'Route reviewed';
  }
}
