import {
  createProviderDraftStore,
  type ProviderDraft,
  type ProviderRouteApproval,
} from '@relavium/db/provider-drafts';
import type { Db } from '@relavium/db';
import { createProviderKeyStore } from '@relavium/db/provider-keys';

import { sanitizeUntrustedInline } from '../render/sanitize.js';
import { containsCredentialText } from './definition-text-safety.js';

type RouteState =
  | 'draft'
  | 'review_required'
  | 'reviewed'
  | 'approval_expired'
  | 'disabled'
  | 'removed';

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
export function readConnectionInventory(db: Db, now: number, registryScope?: string) {
  const keys =
    registryScope === undefined ? undefined : createProviderKeyStore(db, registryScope).inventory();
  const saved = new Map<string, Map<string, number>>();
  for (const { provider, route, approvalRevision, retiredAt } of keys?.bindings ?? []) {
    if (retiredAt !== null) continue;
    const routes = saved.get(provider) ?? new Map<string, number>();
    routes.set(route, approvalRevision);
    saved.set(provider, routes);
  }
  const cleanup = new Set([
    ...(keys?.pendingProviders ?? []),
    ...(keys?.bindings
      .filter(({ retiredAt }) => retiredAt !== null)
      .map(({ provider }) => provider) ?? []),
  ]);
  return createProviderDraftStore(db)
    .list()
    .flatMap(({ draft, approvals, lifecycle }) => {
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
          state:
            lifecycle.state === 'enabled'
              ? routeState(draft, approvals.get(id), now)
              : lifecycle.state,
          modelCount: counts.get(id) ?? 0,
        }));
      const currentRoutes = new Set(routes.map(({ id }) => id));
      const formerRoutes = [...approvals.keys()].filter(
        (id) => !currentRoutes.has(id) && !containsCredentialText(id),
      );
      return [
        {
          name: definition.id,
          displayName: sanitizeUntrustedInline(definition.name),
          revision: draft.revision,
          state: lifecycle.state,
          hasKey: saved.has(definition.id),
          hasCurrentKey: routes.some(({ id, state }) => {
            const approval = approvals.get(id);
            return (
              state === 'reviewed' &&
              approval !== undefined &&
              saved.get(definition.id)?.get(id) === approval.revision
            );
          }),
          cleanupPending: cleanup.has(definition.id),
          routes,
          formerRoutes,
        },
      ];
    });
}

export type ProviderConnectionInventory = ReturnType<typeof readConnectionInventory>[number];

export function connectionRouteLabel(state: RouteState): string {
  switch (state) {
    case 'disabled':
      return 'Disabled';
    case 'removed':
      return 'Removed';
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
