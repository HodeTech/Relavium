import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import { createProviderObservationStore, openReadOnlyClient } from '@relavium/db';
import { createProviderDraftStore } from '@relavium/db/provider-drafts';
import type { ReviewedModelDeployment } from '@relavium/shared/provider-definition';

import { globalConfigDir } from '../config/paths.js';
import {
  permitsPublishedRouteModel,
  readPublishedModelRoster,
} from '../engine/published-model-roster.js';
import { catalogChannelProfile } from '../engine/signed-catalog/catalog-profile.js';
import { CliError } from '../process/errors.js';
import { readProviderRouteWithdrawals } from '../providers/approved-route.js';
import type { ReviewedRouteInspection } from '../providers/reviewed-model-resolver.js';
import type { DraftHostOptions, DraftRoute } from './draft.js';
import { withReadableAuthoringMetadata } from './local-metadata.js';

export interface CatalogDraftBinding {
  readonly deployment: ReviewedModelDeployment;
  readonly connection: ReviewedRouteInspection;
  readonly lifecycleRevision: number;
  readonly accountListing: 'listed' | 'unchecked';
  readonly maxOutputTokens: number;
  readonly reference?: true;
}

type DraftHost = Pick<DraftHostOptions, 'home' | 'providers'>;

const REMEDY = {
  disconnected: 'Reconnect this provider in /providers or choose another model in /models.',
  ambiguous:
    'This definition needs one available route for its provider and model. Choose an unambiguous model in /models.',
  disabled: 'Enable this provider in /providers or choose another model in /models.',
  withdrawn: 'The catalog withdrew this connection or model. Choose another model in /models.',
  catalog: 'Review the current catalog definition or choose a qualified text model in /models.',
  draft:
    'This model lacks verified streaming or numeric token limits for isolated drafts. Choose another model in /models. Chat and workflow runs have separate requirements.',
  account:
    'This model is missing from the last complete account check. Refresh account models in /providers or choose another model.',
  changed: 'The selected connection changed. Review it in /providers and prepare the draft again.',
} as const;

function refusal(reason: keyof typeof REMEDY): never {
  throw new CliError('invalid_invocation', REMEDY[reason]);
}

/** Verify one selected deployment using the same local admission evidence as a chat request. */
export function catalogDraftBinding(route: DraftRoute, host: DraftHost): CatalogDraftBinding {
  return withReadableAuthoringMetadata(() => readCatalogDraftBinding(route, host));
}

function readCatalogDraftBinding(route: DraftRoute, host: DraftHost): CatalogDraftBinding {
  const deployment = route.deployment;
  if (deployment === undefined) return refusal('ambiguous');
  if (deployment.provider !== route.provider || deployment.model !== route.model)
    return refusal('changed');
  const directory = globalConfigDir(host.home);
  const databasePath = join(directory, 'history.db');
  if (lstatSync(databasePath, { throwIfNoEntry: false })?.isFile() !== true)
    return refusal('disconnected');
  const opened = openReadOnlyClient(databasePath);
  try {
    const { db, sqlite } = opened;
    return sqlite.transaction((): CatalogDraftBinding => {
      const now = Date.now();
      const { provider, model, route: routeId, routeKey } = deployment;
      const saved = createProviderDraftStore(db).inspect(provider, routeId);
      if (saved?.lifecycle.state === 'disabled') return refusal('disabled');
      if (saved?.lifecycle.state !== 'enabled') return refusal('disconnected');
      const roster = readPublishedModelRoster(db, directory, now);
      if (!roster.catalogProviderIds.has(provider)) return refusal('catalog');
      if (!permitsPublishedRouteModel(roster, saved.draft.definition, routeId, model, now)) {
        const profile = catalogChannelProfile('stable');
        if (profile !== undefined) {
          const withdrawn = readProviderRouteWithdrawals(
            db,
            directory,
            profile,
            () => now,
            new AbortController().signal,
          ).some(({ kind, id }) =>
            kind === 'provider'
              ? id === provider
              : kind === 'route'
                ? id === `${provider}/${routeId}`
                : id === `${provider}/${routeId}/${model}`,
          );
          if (withdrawn) return refusal('withdrawn');
        }
        // A bounded chat attempt does not qualify an isolated draft (ADR-0209).
        if (permitsPublishedRouteModel(roster, saved.draft.definition, routeId, model, now, true))
          return refusal('draft');
        return refusal('catalog');
      }
      const connection = host.providers?.inspectReviewedRoute?.(provider, routeId);
      if (connection === undefined || saved.approval === undefined) return refusal('disconnected');
      if (
        connection.routeKey !== routeKey ||
        connection.routeKey !== saved.approval.routeKey ||
        connection.approvalRevision !== saved.approval.revision ||
        saved.approval.draftRevision !== saved.draft.revision ||
        connection.definitionSha256 !== saved.draft.definitionSha256 ||
        connection.draftRevision !== saved.draft.revision
      )
        return refusal('changed');
      const declared = saved.draft.definition.models?.find(
        ({ id, route = 'default' }) => id === model && route === routeId,
      );
      const limit = declared?.limits?.max_output_tokens;
      if (limit === undefined) return refusal('catalog');
      const observed = createProviderObservationStore(db).load(connection);
      const accountModel = observed?.models.find(({ id }) => id === model);
      if (observed?.refresh.lastCompleteAt != null && accountModel === undefined)
        return refusal('account');
      const identity: ReviewedRouteInspection = {
        providerUuid: connection.providerUuid,
        routeId,
        routeKey,
        draftRevision: connection.draftRevision,
        definitionSha256: connection.definitionSha256,
        approvalRevision: connection.approvalRevision,
        bindingRevision: connection.bindingRevision,
      };
      return {
        deployment: { ...deployment },
        connection: identity,
        lifecycleRevision: saved.lifecycle.revision,
        accountListing: observed?.refresh.lastCompleteAt == null ? 'unchecked' : 'listed',
        maxOutputTokens: Math.min(accountModel?.maxOutputTokens ?? limit, limit),
      };
    })();
  } finally {
    opened.sqlite.close();
  }
}

/** The binding record describes review, and grants nothing when reopened or passed to a writer. */
export function assertCatalogDraftBindings(
  bindings: readonly CatalogDraftBinding[] | undefined,
  host: DraftHost,
  project = false,
): void {
  for (const expected of bindings ?? []) {
    const { provider, model } = expected.deployment;
    const current = catalogDraftBinding({ provider, model, deployment: expected.deployment }, host);
    if (
      current.lifecycleRevision !== expected.lifecycleRevision ||
      !isDeepStrictEqual(current.connection, expected.connection) ||
      current.maxOutputTokens < expected.maxOutputTokens
    )
      return refusal('changed');
    if (project && expected.reference === true) {
      const unique = host.providers?.inspectModelDeployment?.(provider, model);
      if (!isDeepStrictEqual(unique, expected.deployment)) return refusal('ambiguous');
    }
  }
}
