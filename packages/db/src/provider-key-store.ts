import { randomUUID } from 'node:crypto';
import { canonicalJson, RelaviumError } from '@relavium/shared';
import { and, asc, desc, eq, isNotNull, isNull, sql } from 'drizzle-orm';

import type { Db, TxDb } from './client.js';
import {
  inspectProviderDraftSnapshot,
  ProviderDraftStorageError,
  type ProviderDraftVersion,
  type ProviderRouteApproval,
} from './provider-draft-store.js';
import { custodySchemaReady, safeKeyRevision, verifyKeyId } from './provider-key-evidence.js';
import { withBusyRetryAsync, type AsyncBusyRetryOptions } from './retry.js';
import { providerMutations, providerRouteBindings } from './schema.js';
import { hasOwnedClient, withOwnedSqlite } from './storage-failure-facts.js';

export interface ProviderKeyRoute {
  readonly provider: string;
  readonly route: string;
}

interface ProviderKeyVersion extends ProviderKeyRoute {
  readonly expectedBindingRevision: number | null;
  readonly expectedLatestRevision: number;
}

export interface ProviderKeyTarget extends ProviderKeyVersion {
  readonly routeKey: string;
  readonly definitionSha256: string;
  readonly draftRevision: number;
  readonly approvalRevision: number;
  readonly authority: ProviderRouteApproval['authority'];
}

export interface ProviderKeyWrite {
  readonly target: ProviderKeyTarget;
  readonly keyId: string;
}

export type ProviderKeyCleanup = {
  readonly route: ProviderKeyRoute;
  readonly keyId: string;
  readonly source: 'mutation' | 'binding';
};

interface KeyGuards {
  readonly verifyRegistry: () => boolean;
  readonly verifyClaim: () => boolean;
  readonly assertAdmitting?: () => void;
  readonly assertRouteCurrent?: (tx: TxDb) => void;
  readonly verifyPolicy?: (
    authority: Extract<ProviderRouteApproval['authority'], { kind: 'policy' }>,
  ) => boolean;
  readonly sleep?: AsyncBusyRetryOptions['sleep'];
}

type KeyRefusal = 'conflict' | 'write_in_progress' | 'binding_policy_expired';
type KeyChange<T> = T | { readonly kind: KeyRefusal };

export class ProviderKeyStorageUpgradeRequired extends RelaviumError {
  readonly code = 'provider_key_storage_upgrade_required';
  constructor() {
    super('The key custody schema has not been initialized.');
    this.name = 'ProviderKeyStorageUpgradeRequired';
  }
}

const CLEANUP_BATCH_SIZE = 16;

function requireCustodySchema(db: Db | TxDb): void {
  if (!custodySchemaReady(db)) throw new ProviderKeyStorageUpgradeRequired();
}

function bindingRoute({ provider, route }: ProviderKeyRoute) {
  return and(
    eq(providerRouteBindings.providerId, provider),
    eq(providerRouteBindings.routeId, route),
  );
}

function mutationRoute({ provider, route }: ProviderKeyRoute) {
  return and(eq(providerMutations.providerId, provider), eq(providerMutations.routeId, route));
}

function currentBinding(db: Db | TxDb, route: ProviderKeyRoute) {
  return db
    .select()
    .from(providerRouteBindings)
    .where(and(bindingRoute(route), isNull(providerRouteBindings.retiredAt)))
    .get();
}

function latestRevision(db: Db | TxDb, route: ProviderKeyRoute): number {
  const newest = db
    .select({ revision: providerRouteBindings.revision })
    .from(providerRouteBindings)
    .where(bindingRoute(route))
    .orderBy(desc(providerRouteBindings.revision))
    .limit(1)
    .get();
  return newest === undefined ? 0 : safeKeyRevision(newest.revision);
}

function currentWriter(tx: TxDb, route: ProviderKeyRoute) {
  return tx
    .select()
    .from(providerMutations)
    .where(and(mutationRoute(route), eq(providerMutations.state, 'writing')))
    .get();
}

function targetRefusal(
  tx: TxDb,
  target: ProviderKeyTarget,
  now: () => number,
  guards: KeyGuards,
): KeyRefusal | undefined {
  const snapshot = inspectProviderDraftSnapshot(tx, target.provider, target.route);
  const approval = snapshot?.approval;
  if (
    snapshot === undefined ||
    snapshot.lifecycle.state === 'removed' ||
    approval === undefined ||
    snapshot.draft.revision !== target.draftRevision ||
    snapshot.draft.definitionSha256 !== target.definitionSha256 ||
    approval.revision !== target.approvalRevision ||
    approval.draftRevision !== target.draftRevision ||
    approval.routeKey !== target.routeKey ||
    approval.authority.credentialSource !== 'keychain' ||
    canonicalJson(approval.authority) !== canonicalJson(target.authority) ||
    (currentBinding(tx, target)?.revision ?? null) !== target.expectedBindingRevision ||
    latestRevision(tx, target) !== target.expectedLatestRevision
  )
    return 'conflict';
  if (approval.authority.kind === 'policy') {
    if (approval.authority.expiresAt <= now()) return 'binding_policy_expired';
    if (guards.verifyPolicy?.(approval.authority) !== true) return 'conflict';
    if (approval.authority.expiresAt <= now()) return 'binding_policy_expired';
  }
  return undefined;
}

function retireBinding(tx: TxDb, target: ProviderKeyVersion, at: number): void {
  const expected = target.expectedBindingRevision;
  if (expected === null) return;
  tx.update(providerRouteBindings)
    .set({ retiredAt: at })
    .where(and(bindingRoute(target), eq(providerRouteBindings.revision, expected)))
    .run();
}

function isReferenced(tx: TxDb, keyId: string): boolean {
  return (
    tx
      .select({ source: providerRouteBindings.source })
      .from(providerRouteBindings)
      .where(
        and(
          sql`CAST(${providerRouteBindings.keyId} AS TEXT) = ${keyId}`,
          isNull(providerRouteBindings.retiredAt),
        ),
      )
      .get() !== undefined
  );
}

/** Read every outstanding credential, including routes no longer in the definition. */
function outstandingProviderKeys(db: Db | TxDb, registryScope: string, provider?: string) {
  const bindings = db
    .select({
      provider: providerRouteBindings.providerId,
      route: providerRouteBindings.routeId,
      revision: providerRouteBindings.revision,
      approvalRevision: providerRouteBindings.approvalRevision,
      keyId: providerRouteBindings.keyId,
      retiredAt: providerRouteBindings.retiredAt,
    })
    .from(providerRouteBindings)
    .where(
      and(
        provider === undefined ? undefined : eq(providerRouteBindings.providerId, provider),
        eq(providerRouteBindings.registryScope, registryScope),
        eq(providerRouteBindings.source, 'keychain'),
        isNull(providerRouteBindings.cleanedAt),
      ),
    )
    .orderBy(
      asc(providerRouteBindings.providerId),
      asc(providerRouteBindings.routeId),
      asc(providerRouteBindings.revision),
    )
    .all();
  const intents = db
    .select({
      provider: providerMutations.providerId,
      route: providerMutations.routeId,
      id: providerMutations.id,
      state: providerMutations.state,
    })
    .from(providerMutations)
    .where(
      and(
        provider === undefined ? undefined : eq(providerMutations.providerId, provider),
        eq(providerMutations.registryScope, registryScope),
      ),
    )
    .orderBy(
      asc(providerMutations.providerId),
      asc(providerMutations.routeId),
      asc(providerMutations.id),
    )
    .all();
  return { bindings, intents };
}

/** Only custody metadata enters this store. The platform keychain owns the credential value. */
export function createProviderKeyStore(
  db: Db,
  registryScope: string,
  now: () => number = Date.now,
) {
  const owned = <T>(action: () => T): T =>
    hasOwnedClient(db) ? withOwnedSqlite(action) : action();
  const mutate = <T>(
    guards: KeyGuards,
    action: (tx: TxDb) => KeyChange<T>,
  ): Promise<KeyChange<T>> =>
    withBusyRetryAsync(
      () => {
        guards.assertAdmitting?.();
        return owned(() =>
          db.transaction(
            (tx): KeyChange<T> => {
              if (!guards.verifyRegistry() || !guards.verifyClaim()) return { kind: 'conflict' };
              requireCustodySchema(tx);
              return action(tx);
            },
            { behavior: 'immediate' },
          ),
        );
      },
      {
        maxAttempts: 8,
        baseDelayMs: 40,
        ...(guards.sleep === undefined ? {} : { sleep: guards.sleep }),
      },
    );

  return {
    inventory() {
      return owned(() =>
        db.transaction((tx) => {
          if (!custodySchemaReady(tx)) return undefined;
          const { bindings, intents } = outstandingProviderKeys(tx, registryScope);
          return {
            bindings: bindings.map(
              ({ provider, route, revision, approvalRevision, retiredAt }) => ({
                revision,
                provider,
                route,
                approvalRevision,
                retiredAt,
              }),
            ),
            pendingRoutes: intents.map(({ provider, route }) => ({ provider, route })),
          };
        }),
      );
    },

    /** Capture before disclosure. Stage retirement only if every captured item is still current. */
    prepareRemoval(provider: string) {
      return owned(() =>
        db.transaction((tx) => {
          requireCustodySchema(tx);
          const snapshot = inspectProviderDraftSnapshot(tx, provider);
          if (snapshot === undefined) return undefined;
          const before = outstandingProviderKeys(tx, registryScope, provider);
          for (const binding of before.bindings) verifyKeyId(binding.keyId);
          for (const intent of before.intents) verifyKeyId(intent.id);
          const witness = canonicalJson(before);
          const routes = [
            ...new Set([...before.bindings, ...before.intents].map(({ route }) => route)),
          ];
          return {
            snapshot,
            routes,
            stageRetirement: (writer: TxDb): boolean => {
              requireCustodySchema(writer);
              if (
                canonicalJson(outstandingProviderKeys(writer, registryScope, provider)) !== witness
              )
                return false;
              writer
                .update(providerRouteBindings)
                .set({ retiredAt: now() })
                .where(
                  and(
                    eq(providerRouteBindings.providerId, provider),
                    eq(providerRouteBindings.registryScope, registryScope),
                    eq(providerRouteBindings.source, 'keychain'),
                    isNull(providerRouteBindings.retiredAt),
                  ),
                )
                .run();
              writer
                .update(providerMutations)
                .set({ state: 'cleanup' })
                .where(
                  and(
                    eq(providerMutations.providerId, provider),
                    eq(providerMutations.registryScope, registryScope),
                    eq(providerMutations.state, 'writing'),
                  ),
                )
                .run();
              return true;
            },
          };
        }),
      );
    },

    inspect(route: ProviderKeyRoute) {
      return owned(() =>
        db.transaction((tx) => {
          requireCustodySchema(tx);
          const snapshot = inspectProviderDraftSnapshot(tx, route.provider, route.route);
          const binding = currentBinding(tx, route);
          if (binding?.registryScope === registryScope && binding.source === 'keychain')
            verifyKeyId(binding.keyId);
          return {
            snapshot,
            latestRevision: latestRevision(tx, route),
            binding:
              binding === undefined
                ? undefined
                : {
                    revision: safeKeyRevision(binding.revision),
                    approvalRevision: safeKeyRevision(binding.approvalRevision),
                    source: binding.source,
                  },
          };
        }),
      );
    },

    reserve(
      target: ProviderKeyTarget,
      guards: KeyGuards,
    ): Promise<KeyChange<{ readonly kind: 'reserved'; readonly write: ProviderKeyWrite }>> {
      const keyId = randomUUID();
      return mutate(guards, (tx) => {
        const reason = targetRefusal(tx, target, now, guards);
        if (reason !== undefined) return { kind: reason };
        guards.assertRouteCurrent?.(tx);
        if (currentWriter(tx, target) !== undefined) return { kind: 'write_in_progress' };
        if (
          tx
            .select({ revision: providerRouteBindings.revision })
            .from(providerRouteBindings)
            .where(eq(providerRouteBindings.keyId, keyId))
            .get() !== undefined
        )
          return { kind: 'conflict' };
        tx.insert(providerMutations)
          .values({
            id: keyId,
            providerId: target.provider,
            routeId: target.route,
            approvalRevision: target.approvalRevision,
            expectedBindingRevision: target.expectedBindingRevision,
            ownerPid: process.pid,
            registryScope,
            state: 'writing',
            createdAt: now(),
          })
          .run();
        return { kind: 'reserved', write: { target, keyId } };
      });
    },

    publish(
      { target, keyId }: ProviderKeyWrite,
      guards: KeyGuards,
    ): Promise<KeyChange<{ readonly kind: 'published'; readonly revision: number }>> {
      return mutate(guards, (tx) => {
        const pending = currentWriter(tx, target);
        if (
          pending === undefined ||
          pending.id !== verifyKeyId(keyId) ||
          pending.ownerPid !== process.pid ||
          pending.registryScope !== registryScope ||
          pending.approvalRevision !== target.approvalRevision ||
          pending.expectedBindingRevision !== target.expectedBindingRevision
        )
          return { kind: 'conflict' };
        const reason = targetRefusal(tx, target, now, guards);
        if (reason !== undefined) return { kind: reason };
        guards.assertRouteCurrent?.(tx);
        const revision = safeKeyRevision(target.expectedLatestRevision + 1);
        const at = now();
        retireBinding(tx, target, at);
        tx.insert(providerRouteBindings)
          .values({
            providerId: target.provider,
            routeId: target.route,
            revision,
            approvalRevision: target.approvalRevision,
            source: 'keychain',
            keyId,
            registryScope,
            createdAt: at,
          })
          .run();
        tx.delete(providerMutations).where(eq(providerMutations.id, keyId)).run();
        return { kind: 'published', revision };
      });
    },

    abandon(write: ProviderKeyWrite, guards: KeyGuards) {
      return mutate(guards, (tx) => {
        tx.update(providerMutations)
          .set({ state: 'cleanup' })
          .where(
            and(
              mutationRoute(write.target),
              eq(providerMutations.id, verifyKeyId(write.keyId)),
              eq(providerMutations.state, 'writing'),
              eq(providerMutations.ownerPid, process.pid),
              eq(providerMutations.registryScope, registryScope),
            ),
          )
          .run();
        return { kind: 'done' as const };
      });
    },

    revoke(
      target: ProviderKeyVersion,
      guards: KeyGuards,
      expectedDraft?: ProviderDraftVersion,
    ): Promise<KeyChange<{ readonly kind: 'revoked' | 'unchanged' }>> {
      return mutate(guards, (tx) => {
        if (expectedDraft !== undefined) {
          const draft = inspectProviderDraftSnapshot(tx, target.provider)?.draft;
          if (
            draft?.revision !== expectedDraft.revision ||
            draft.definitionSha256 !== expectedDraft.definitionSha256
          )
            return { kind: 'conflict' };
        }
        if (currentWriter(tx, target) !== undefined) return { kind: 'write_in_progress' };
        const binding = currentBinding(tx, target);
        if (
          (binding?.revision ?? null) !== target.expectedBindingRevision ||
          latestRevision(tx, target) !== target.expectedLatestRevision
        )
          return { kind: 'conflict' };
        if (binding === undefined) return { kind: 'unchanged' };
        if (binding.source !== 'keychain') return { kind: 'conflict' };
        if (binding.registryScope === registryScope) verifyKeyId(binding.keyId);
        retireBinding(tx, target, now());
        return { kind: 'revoked' };
      });
    },

    collectCleanup(
      route: ProviderKeyRoute,
      guards: KeyGuards,
    ): Promise<
      KeyChange<{
        readonly kind: 'collected';
        readonly items: readonly ProviderKeyCleanup[];
        readonly remaining: boolean;
      }>
    > {
      return mutate(guards, (tx) => {
        const writer = currentWriter(tx, route);
        if (writer?.registryScope === registryScope) {
          // The caller holds the same exclusive file claim the old writer
          // had to hold before entering the keychain. The old writer is gone.
          tx.update(providerMutations)
            .set({ state: 'cleanup' })
            .where(eq(providerMutations.id, verifyKeyId(writer.id)))
            .run();
        } else if (writer !== undefined) {
          // A restored copy may carry another registry's intent. It cannot
          // authorize any keychain operation in this registry.
          tx.delete(providerMutations).where(eq(providerMutations.id, writer.id)).run();
        }
        const mutations = tx
          .select({ id: providerMutations.id })
          .from(providerMutations)
          .where(
            and(
              mutationRoute(route),
              eq(providerMutations.state, 'cleanup'),
              eq(providerMutations.registryScope, registryScope),
            ),
          )
          .orderBy(asc(providerMutations.createdAt), asc(providerMutations.id))
          .limit(CLEANUP_BATCH_SIZE + 1)
          .all();
        const bindings = tx
          .select({ id: providerRouteBindings.keyId })
          .from(providerRouteBindings)
          .where(
            and(
              bindingRoute(route),
              eq(providerRouteBindings.source, 'keychain'),
              eq(providerRouteBindings.registryScope, registryScope),
              isNotNull(providerRouteBindings.retiredAt),
              isNull(providerRouteBindings.cleanedAt),
            ),
          )
          .orderBy(asc(providerRouteBindings.revision))
          .limit(CLEANUP_BATCH_SIZE + 1)
          .all();
        const items: ProviderKeyCleanup[] = [
          ...mutations.slice(0, CLEANUP_BATCH_SIZE).map(({ id }) => ({
            keyId: verifyKeyId(id),
            route,
            source: 'mutation' as const,
          })),
          ...bindings.slice(0, CLEANUP_BATCH_SIZE).map(({ id }) => ({
            keyId: verifyKeyId(id),
            route,
            source: 'binding' as const,
          })),
        ];
        for (const item of items) {
          if (isReferenced(tx, item.keyId)) throw new ProviderDraftStorageError();
        }
        return {
          kind: 'collected',
          items,
          remaining: mutations.length > CLEANUP_BATCH_SIZE || bindings.length > CLEANUP_BATCH_SIZE,
        };
      });
    },

    acknowledgeCleanup(item: ProviderKeyCleanup, guards: KeyGuards) {
      return mutate(guards, (tx) => {
        const keyId = verifyKeyId(item.keyId);
        if (isReferenced(tx, keyId)) throw new ProviderDraftStorageError();
        if (item.source === 'mutation') {
          tx.delete(providerMutations)
            .where(
              and(
                mutationRoute(item.route),
                eq(providerMutations.id, keyId),
                eq(providerMutations.state, 'cleanup'),
                eq(providerMutations.registryScope, registryScope),
              ),
            )
            .run();
        } else {
          tx.update(providerRouteBindings)
            .set({ cleanedAt: now() })
            .where(
              and(
                bindingRoute(item.route),
                eq(providerRouteBindings.keyId, keyId),
                eq(providerRouteBindings.registryScope, registryScope),
                isNotNull(providerRouteBindings.retiredAt),
                isNull(providerRouteBindings.cleanedAt),
              ),
            )
            .run();
        }
        return { kind: 'done' as const };
      });
    },
  };
}
