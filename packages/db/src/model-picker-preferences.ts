import { isDeepStrictEqual } from 'node:util';
import { REASONING_EFFORTS, type ReasoningEffort } from '@relavium/shared';
import {
  CustomProviderIdentitySchema,
  ProviderDigestSchema,
  ProviderIdentitySchema,
  ProviderRouteIdSchema,
  UpstreamModelIdSchema,
  type ReviewedModelDeployment,
} from '@relavium/shared/provider-definition';
import { eq, getTableColumns, sql } from 'drizzle-orm';

import { createModelSelectionStore, ModelSelectionError } from './model-selection-store.js';
import type { Db } from './client.js';
import { modelPickerPreferences, projectChatModelDefaults } from './schema.js';

export interface ModelPickerPreferenceKey {
  readonly provider: string;
  readonly route: string;
  readonly model: string;
}

export interface ModelPickerPreferencePatch {
  readonly alias?: string | null;
  readonly favorite?: boolean;
  readonly hidden?: boolean;
  readonly lastSelectedAt?: number;
}

export interface ProjectChatModelDefault {
  readonly provider: string;
  readonly model: string;
  readonly reasoningEffort?: ReasoningEffort;
  readonly deployment?: ReviewedModelDeployment;
}

function validProviderModel(provider: string, model: string): boolean {
  return (
    ProviderIdentitySchema.safeParse(provider).success &&
    UpstreamModelIdSchema.safeParse(model).success
  );
}

export function modelPickerPreferenceIdentity(key: ModelPickerPreferenceKey): string {
  return JSON.stringify([key.provider, key.route, key.model]);
}

// Shell startup can read a predecessor database without running migrations.
// A table or column lost *after* migration must never change the recipient.
function projectLayout(db: Db) {
  if (
    db.get(sql`SELECT 1 FROM pragma_table_info('project_chat_model_defaults')
      WHERE name = 'reasoning_effort'`) !== undefined
  )
    return 'current';
  const exists =
    db.get(sql`SELECT 1 FROM sqlite_master WHERE type = 'table'
      AND name = 'project_chat_model_defaults'`) !== undefined;
  const journal = db.get(sql`SELECT 1 FROM sqlite_master WHERE type='table'
      AND name='__drizzle_migrations'`);
  if (
    !exists &&
    db.get(sql`SELECT 1 FROM sqlite_master WHERE type='table'
    AND name IN ('model_picker_preferences','local_model_selections')`) !== undefined
  )
    throw new ModelSelectionError('unavailable');
  if (journal === undefined && !exists) return 'absent';
  const latest =
    journal === undefined
      ? undefined
      : db.get<{ stamp: number | null }>(
          sql`SELECT MAX(created_at) AS stamp FROM __drizzle_migrations`,
        )?.stamp;
  // Drizzle creates the journal before the first migration transaction.
  if (
    !exists &&
    latest === null &&
    db.get(
      sql`SELECT 1 FROM sqlite_master WHERE type='table' AND name NOT IN ('__drizzle_migrations','sqlite_sequence')`,
    ) === undefined &&
    db.get(sql`SELECT 1 FROM __drizzle_migrations LIMIT 1`) === undefined
  )
    return 'absent';
  // 0047 introduced project choices. Only 0047 and 0048 lack the effort field.
  if (typeof latest === 'number' && Number.isSafeInteger(latest)) {
    if (!exists && latest < 1796628934022) return 'absent';
    if (exists && latest >= 1796628934022 && latest < 1796631142536) return 'legacy';
  }
  throw new ModelSelectionError('unavailable');
}

export function createModelPickerPreferenceStore(db: Db) {
  function readProject(projectKey: string): ProjectChatModelDefault | undefined {
    const layout = projectLayout(db);
    if (layout === 'absent') return undefined;
    const row = db
      .select({
        ...getTableColumns(projectChatModelDefaults),
        reasoningEffort:
          layout === 'legacy' ? sql<null>`NULL` : projectChatModelDefaults.reasoningEffort,
      })
      .from(projectChatModelDefaults)
      .where(eq(projectChatModelDefaults.projectKey, projectKey))
      .get();
    if (row === undefined) return undefined;
    const { provider, model, route, routeKey, reasoningEffort } = row;
    if (
      !validProviderModel(provider, model) ||
      (reasoningEffort !== null && !REASONING_EFFORTS.includes(reasoningEffort))
    )
      throw new ModelSelectionError('invalid');
    const selection = {
      provider,
      model,
      ...(reasoningEffort === null ? {} : { reasoningEffort }),
    };
    if (route === null && routeKey === null) return selection;
    const checkedRoute = ProviderRouteIdSchema.safeParse(route);
    const checkedKey = ProviderDigestSchema.safeParse(routeKey);
    if (
      !checkedRoute.success ||
      !checkedKey.success ||
      !CustomProviderIdentitySchema.safeParse(provider).success
    )
      throw new ModelSelectionError('invalid');
    return {
      ...selection,
      deployment: { provider, model, route: checkedRoute.data, routeKey: checkedKey.data },
    };
  }

  return {
    list() {
      return db.select().from(modelPickerPreferences).all();
    },
    change(key: ModelPickerPreferenceKey, patch: ModelPickerPreferencePatch) {
      if (
        !validProviderModel(key.provider, key.model) ||
        !ProviderRouteIdSchema.safeParse(key.route).success ||
        (patch.lastSelectedAt !== undefined &&
          (!Number.isSafeInteger(patch.lastSelectedAt) || patch.lastSelectedAt < 0))
      )
        return 'invalid' as const;
      const alias = patch.alias?.normalize('NFC');
      if (
        alias !== undefined &&
        (alias.trim() !== alias ||
          alias.length === 0 ||
          Buffer.byteLength(alias) > 128 ||
          /[\p{Cc}\p{Cf}\p{Cs}]/u.test(alias))
      )
        return 'invalid' as const;
      const changes = {
        ...(patch.alias === undefined
          ? {}
          : {
              alias: alias ?? null,
              aliasKey: alias?.normalize('NFKC').toLowerCase() ?? null,
            }),
        ...(patch.favorite === undefined ? {} : { favorite: patch.favorite }),
        ...(patch.hidden === undefined ? {} : { hidden: patch.hidden }),
        ...(patch.lastSelectedAt === undefined ? {} : { lastSelectedAt: patch.lastSelectedAt }),
      };
      if (Object.keys(changes).length === 0) return 'invalid' as const;
      try {
        db.insert(modelPickerPreferences)
          .values({ ...key, ...changes })
          .onConflictDoUpdate({
            target: [
              modelPickerPreferences.provider,
              modelPickerPreferences.route,
              modelPickerPreferences.model,
            ],
            set: changes,
          })
          .run();
      } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'SQLITE_CONSTRAINT_UNIQUE')
          return 'alias_in_use' as const;
        throw error;
      }
      return 'saved' as const;
    },
    readProject,
    clearProject(projectKey: string): boolean {
      if (!ProviderDigestSchema.safeParse(projectKey).success) return false;
      return db.transaction(
        (tx) => {
          const owner = { scope: 'project' as const, ownerId: projectKey };
          if (createModelSelectionStore(db).read(owner).revision !== 0) return false;
          const result = tx
            .delete(projectChatModelDefaults)
            .where(eq(projectChatModelDefaults.projectKey, projectKey))
            .run();
          return result.changes === 1 || readProject(projectKey) === undefined;
        },
        { behavior: 'immediate' },
      );
    },
    setProject(
      projectKey: string,
      choice: ProjectChatModelDefault,
      expected?: {
        readonly key: string;
        readonly revision: number;
        readonly choice: ProjectChatModelDefault | undefined;
      },
    ): boolean {
      const { provider, model, deployment, reasoningEffort } = choice;
      if (
        !ProviderDigestSchema.safeParse(projectKey).success ||
        !validProviderModel(provider, model) ||
        (reasoningEffort !== undefined && !REASONING_EFFORTS.includes(reasoningEffort))
      )
        return false;
      if (
        deployment !== undefined &&
        (deployment.provider !== provider ||
          deployment.model !== model ||
          !CustomProviderIdentitySchema.safeParse(provider).success ||
          !ProviderRouteIdSchema.safeParse(deployment.route).success ||
          !ProviderDigestSchema.safeParse(deployment.routeKey).success)
      )
        return false;
      const fields = {
        provider,
        model,
        route: deployment?.route ?? null,
        routeKey: deployment?.routeKey ?? null,
        reasoningEffort: reasoningEffort ?? null,
      };
      // The legacy table has no generation. Compare every saved field and
      // the protected store's revision, including a cleared selection. Take
      // the lock only for SQLite work, after the host checks the directory.
      return db.transaction(
        (tx) => {
          const current = createModelSelectionStore(db).read({
            scope: 'project',
            ownerId: projectKey,
          });
          // A cleared protected choice still owns its revision. The SQLite
          // writer barrier deliberately covers that tombstone as well.
          if (current.revision !== 0) return false;
          if (expected !== undefined) {
            if (expected.key !== projectKey) return false;
            if (
              current.revision !== expected.revision ||
              !isDeepStrictEqual(readProject(projectKey), expected.choice)
            )
              return false;
          }
          const result = tx
            .insert(projectChatModelDefaults)
            .values({ projectKey, ...fields })
            .onConflictDoUpdate({
              target: projectChatModelDefaults.projectKey,
              set: fields,
            })
            .run();
          return result.changes === 1;
        },
        { behavior: 'immediate' },
      );
    },
  };
}
