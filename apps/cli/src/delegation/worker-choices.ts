import { randomBytes } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { type ProviderId, effortTiersFor } from '@relavium/llm';
import {
  type WorkerChoice,
  type ModelInquiry,
  type ReasoningEffort,
  isBuiltInLlmProviderId,
} from '@relavium/shared';
import type { ReviewedModelDeployment } from '@relavium/shared/provider-definition';
import type { ModelCatalogPort } from '../engine/model-catalog-port.js';
import type { ModelPickerEntry } from '../engine/model-catalog-view.js';
import { containsCredentialText } from '../providers/definition-text-safety.js';
import { displayText } from './worker-assignment.js';

export type ModelPermission = 'discover' | 'task' | 'chat';
export type ModelPurpose = ModelInquiry['purpose'];
export interface LocalChoice {
  readonly title: string;
  readonly connection: string;
  readonly facts: string;
  readonly efforts?: readonly ReasoningEffort[];
  readonly reason?: string;
}
export interface ChoiceReview {
  readonly purpose: ModelPurpose;
  readonly options: readonly LocalChoice[];
  readonly decision: (
    indices: readonly number[],
    permission: ModelPermission,
    effort?: ReasoningEffort,
  ) => void;
}
export interface ChoiceActions {
  readonly inspect: () => readonly { title: string; details: string; withdraw: () => boolean }[];
  readonly review: (purpose: ModelPurpose) => Promise<void>;
}
export type ReviewModels = (review: ChoiceReview, signal: AbortSignal) => Promise<boolean>;

interface Inventory {
  readonly catalog: Pick<ModelCatalogPort, 'load' | 'captureConnection'>;
  readonly parent: {
    readonly model: string;
    readonly provider: ProviderId;
    readonly deployment?: ReviewedModelDeployment;
  };
  readonly review: ReviewModels;
  readonly capped: () => boolean;
  readonly current: () => boolean;
  readonly mode: () => string;
  readonly parentCurrent: () => boolean;
}
interface Grant {
  readonly key: string;
  readonly scope: ModelPermission;
  readonly effort?: ReasoningEffort;
  readonly purpose: ModelPurpose;
  readonly entry: ModelPickerEntry;
  readonly current: (entries?: readonly ModelPickerEntry[]) => boolean;
  owner?: object;
  closed?: boolean;
}
export interface WorkerRoute {
  readonly model: string;
  readonly provider: ProviderId;
  readonly deployment?: ReviewedModelDeployment;
  readonly effort?: ReasoningEffort;
  readonly scope: 'inherited' | 'task' | 'chat';
  readonly valid: () => boolean;
  readonly returns: () => boolean;
  readonly finish: () => void;
  readonly revoke: (stop: () => void) => () => void;
}

const refuse = (reason: string) => ({ status: 'refused' as const, reason });
const opaque = () => randomBytes(16).toString('hex');
const pageSize = 6;
function safeLabel(text: string) {
  return (
    text.length <= 160 &&
    /^[a-z0-9][a-z0-9_ .+():/-]*$/iu.test(text) &&
    !text.includes('://') &&
    !text.includes('..') &&
    !containsCredentialText(text) &&
    displayText(text) === text
  );
}
function efforts(entry: ModelPickerEntry) {
  if (entry.connectionCapabilities?.reasoning === false) return [];
  return entry.effortTiers ?? (entry.deployment ? [] : [...effortTiersFor(entry.modelId)]);
}

function rates(entry: ModelPickerEntry) {
  const price = entry.pricing;
  if (entry.priceKind === 'no-charge') return { kind: 'no-charge' as const };
  if (!price || !entry.priceKnown || entry.priceKind === 'unpriced')
    return { kind: 'unknown' as const };
  return {
    kind: 'metered' as const,
    unit: 'USD microcents per million tokens',
    input: price.inputPerMtokMicrocents,
    output: price.outputPerMtokMicrocents,
    cacheRead: price.cachedInputPerMtokMicrocents,
    cacheWrite: price.cacheWritePerMtokMicrocents,
    tiered: !!price.contextTiers?.length,
  };
}
function reason(entry: ModelPickerEntry, query: ModelInquiry, capped: boolean) {
  if (!safeLabel(entry.modelId)) return 'No shareable model label. Review Models.';
  if (entry.lifecycle === 'retired' || entry.connectionStatus === 'retired')
    return 'Retired. Select another model.';
  if (!entry.available || entry.connectionStatus || entry.creditVerificationRequired)
    return 'Unavailable. Review this connection in Models.';
  if (
    !isBuiltInLlmProviderId(entry.provider) &&
    (!entry.deployment ||
      entry.provider !== entry.deployment.provider ||
      entry.modelId !== entry.deployment.model)
  )
    return 'No exact deployment. Review Models.';
  if (entry.connectionCapabilities?.streaming === false) return 'Streaming unavailable.';
  if (
    query.tools &&
    (entry.connectionCapabilities?.tools === false ||
      entry.toolRestriction ||
      entry.toolsQualified === false)
  )
    return 'Tools unavailable. Choose a tool-free task or another model.';
  if (query.effort && !efforts(entry).includes(query.effort))
    return 'Requested effort unavailable.';
  if (capped && rates(entry).kind === 'unknown') return 'No verified rate for this spending cap.';
  if (
    query.inputTokens &&
    entry.contextWindowTokens &&
    query.inputTokens >= entry.contextWindowTokens
  )
    return 'Input estimate leaves no room for a reply.';
  return;
}
function describe(entry: ModelPickerEntry) {
  return {
    provider: isBuiltInLlmProviderId(entry.provider) ? entry.provider : 'Connected model',
    model: entry.modelId,
    efforts: efforts(entry),
    tools:
      entry.toolRestriction ||
      entry.connectionCapabilities?.tools === false ||
      entry.toolsQualified === false
        ? 'unavailable'
        : entry.toolsQualified || entry.connectionCapabilities?.tools
          ? 'qualified'
          : 'check at use',
    contextTokens: entry.contextWindowTokens ?? 'unknown',
    outputTokens: entry.maxOutputTokens ?? 'unknown',
    cache: entry.promptCacheSupported ?? 'unknown',
    pricing: rates(entry),
    health: 'not probed',
  };
}
function local(entry: ModelPickerEntry, issue: string | undefined): LocalChoice {
  const facts = describe(entry);
  const rate = rates(entry);
  const cost =
    rate.kind === 'metered'
      ? String(rate.input) +
        ' in / ' +
        String(rate.output) +
        ' out USD microcents per million' +
        (rate.tiered ? ' · tiered' : '')
      : rate.kind === 'unknown'
        ? 'Price unknown'
        : 'No charge';
  return {
    title: safeLabel(entry.modelId) ? entry.modelId : 'Model withheld',
    connection: displayText(
      [entry.provider, entry.routeId ?? entry.deployment?.route, entry.alias]
        .filter(Boolean)
        .join(' · '),
    ),
    efforts: facts.efforts,
    facts: [
      facts.tools + ' tools',
      facts.efforts.join(', ') || 'Default effort',
      cost,
      'Context ' + String(facts.contextTokens),
      'Output ' + String(facts.outputTokens),
    ].join(' · '),
    ...(issue ? { reason: issue } : {}),
  };
}

/** One owner per interactive root. Loading is strictly local, with no refresh
 * or generation. Connection witnesses remain in this object. Each grant
 * binds a concrete entry even for two accounts showing the same label. */
export class WorkerChoices {
  readonly #host: Inventory;
  readonly #grants = new Map<string, Grant>();
  readonly #stops = new Map<() => void, Grant | undefined>();
  #epoch = 0;
  #closed = false;
  #review: AbortController | undefined;
  #declined = new WeakSet<object>();
  constructor(host: Inventory) {
    this.#host = host;
  }
  #load() {
    return this.#host.catalog
      .load('connected')
      .entries.filter((entry) => !entry.hidden)
      .slice()
      .sort(
        (a, b) =>
          a.modelId.localeCompare(b.modelId) ||
          a.provider.localeCompare(b.provider) ||
          (a.routeId ?? '').localeCompare(b.routeId ?? ''),
      );
  }
  #parent(entry: ModelPickerEntry) {
    const parent = this.#host.parent;
    return (
      entry.provider === parent.provider &&
      entry.modelId === parent.model &&
      isDeepStrictEqual(entry.deployment, parent.deployment)
    );
  }
  #witness(entry: ModelPickerEntry) {
    const mode = this.#host.mode();
    const epoch = this.#epoch;
    const capture = this.#host.catalog.captureConnection?.(entry.provider, entry.deployment);
    if (!capture) return;
    const snapshot = structuredClone(entry);
    return (entries?: readonly ModelPickerEntry[]) => {
      try {
        if (
          this.#closed ||
          epoch !== this.#epoch ||
          !this.#host.current() ||
          mode !== this.#host.mode() ||
          !this.#host.parentCurrent() ||
          !capture()
        )
          return false;
        const matches = (entries ?? this.#load()).filter((item) =>
          isDeepStrictEqual(snapshot, item),
        );
        return matches.length === 1;
      } catch {
        return false;
      }
    };
  }

  async browse(
    query: ModelInquiry,
    page: number,
    turn: object,
    signal?: import('@relavium/shared').AbortSignalLike,
  ) {
    if (this.#closed || !this.#host.current() || !this.#host.parentCurrent())
      return refuse('Model choices unavailable. Check the active connection.');
    const epoch = this.#epoch;
    try {
      const entries = this.#load();
      const term = query.query?.trim().toLowerCase() ?? '';
      const visible = entries.filter(
        (entry) => !term || entry.modelId.toLowerCase().includes(term),
      );
      if (query.review && !this.#declined.has(turn)) {
        if (this.#review || signal?.aborted) return refuse('Review unavailable.');
        // Capture before the operator reads, never after an asynchronous wait.
        const choices = visible.map((entry) => {
          const issue = reason(entry, query, this.#host.capped());
          const witness = issue ? undefined : this.#witness(entry);
          return {
            entry,
            witness,
            local: local(
              entry,
              issue ?? (!witness ? 'Connection could not be verified.' : undefined),
            ),
          };
        });
        if (choices.length) {
          const controller = new AbortController();
          this.#review = controller;
          const abort = () => controller.abort();
          signal?.addEventListener('abort', abort);
          let decision:
            | { indices: readonly number[]; permission: ModelPermission; effort?: ReasoningEffort }
            | undefined;
          let approved = false;
          try {
            approved = await this.#host.review(
              {
                purpose: query.purpose,
                options: choices.map((item) => item.local),
                decision: (indices, permission, effort) => {
                  decision = {
                    indices: [...new Set(indices)],
                    permission,
                    ...(effort ? { effort } : {}),
                  };
                },
              },
              controller.signal,
            );
          } finally {
            signal?.removeEventListener('abort', abort);
            if (this.#review === controller) this.#review = undefined;
          }
          if (controller.signal.aborted || epoch !== this.#epoch) return refuse('Review expired.');
          if (!approved || !decision?.indices.length) this.#declined.add(turn);
          else {
            const selected = decision.indices.map((i) => choices[i]);
            const pinned = decision.effort;
            if (pinned && selected.some((item) => !item?.local.efforts?.includes(pinned)))
              return refuse('Effort unavailable. Review again.');
            const reviewed = this.#load();
            if (selected.some((item) => !item?.witness?.(reviewed)))
              return refuse('The connection changed. Review the choices again.');
            for (const item of selected) {
              if (!item?.witness) continue;
              for (const grant of this.#grants.values()) {
                if (grant.purpose === query.purpose && isDeepStrictEqual(grant.entry, item.entry))
                  this.#withdraw(grant);
              }
              const key = opaque();
              this.#grants.set(key, {
                key,
                purpose: query.purpose,
                scope: decision.permission,
                ...(pinned ? { effort: pinned } : {}),
                entry: structuredClone(item.entry),
                current: item.witness,
              });
            }
          }
        }
      }
      const parent = visible.find((entry) => this.#parent(entry));
      const choices = [];
      if (parent && !reason(parent, query, this.#host.capped()))
        choices.push({ ...describe(parent), choice: 'inherit', scope: 'current chat' });
      for (const grant of this.#grants.values()) {
        if (
          grant.purpose !== query.purpose ||
          grant.closed ||
          (query.effort && grant.effort && query.effort !== grant.effort) ||
          grant.owner ||
          !grant.current(entries) ||
          reason(grant.entry, query, this.#host.capped()) ||
          !visible.some((item) => isDeepStrictEqual(item, grant.entry))
        )
          continue;
        choices.push({
          ...describe(grant.entry),
          ...(grant.effort ? { efforts: [grant.effort] } : {}),
          choice: grant.key,
          scope: grant.scope,
        });
      }
      const offset = (page - 1) * pageSize;
      return {
        page,
        models: choices.slice(offset, offset + pageSize),
        ...(offset + pageSize < choices.length ? { nextPage: page + 1 } : {}),
        review: 'Request review to share more choices. Discovery alone does not permit a send.',
      };
    } catch {
      return refuse('Model choices unavailable. Check Models.');
    }
  }

  admit(
    choice: WorkerChoice,
    purpose: ModelPurpose,
    tools: boolean,
    owner: object,
  ): WorkerRoute | { reason: string } {
    try {
      const inherited = choice.key === 'inherit';
      const grant = this.#grants.get(choice.key);
      const entry = inherited ? this.#load().find((item) => this.#parent(item)) : grant?.entry;
      const current = inherited && entry ? this.#witness(entry) : grant?.current;
      const scope = inherited ? 'inherited' : grant?.scope;
      const issue = {
        reason: 'Choice unavailable. Review the exact model and account before sending.',
      };
      if (
        !entry ||
        !current ||
        !scope ||
        scope === 'discover' ||
        (!inherited &&
          (!grant ||
            grant.closed ||
            grant.purpose !== purpose ||
            (grant.owner && grant.owner !== owner)))
      )
        return issue;
      if (choice.effort && grant?.effort && choice.effort !== grant.effort)
        return { reason: 'Effort outside the reviewed range.' };
      const effort = choice.effort ?? grant?.effort;
      const inquiry = { purpose, tools, ...(effort ? { effort } : {}) };
      const why = reason(entry, inquiry, this.#host.capped());
      if (why) return { reason: why };
      const epoch = this.#epoch;
      const returns = () =>
        !this.#closed &&
        epoch === this.#epoch &&
        this.#host.current() &&
        current() &&
        (!grant || this.#grants.get(grant.key) === grant);
      if (!returns()) return issue;
      if (grant && scope === 'task') grant.owner = owner;
      return {
        model: entry.modelId,
        provider: entry.provider,
        ...(entry.deployment ? { deployment: entry.deployment } : {}),
        ...(effort ? { effort } : {}),
        scope,
        returns,
        valid: () => returns() && !grant?.closed && !reason(entry, inquiry, this.#host.capped()),
        finish: () => {
          if (grant?.scope === 'task') grant.closed = true;
        },
        revoke: (stop) => {
          this.#stops.set(stop, grant);
          return () => {
            this.#stops.delete(stop);
          };
        },
      };
    } catch {
      return { reason: 'Choice unavailable. Review Models.' };
    }
  }
  #withdraw(grant: Grant) {
    if (!this.#grants.delete(grant.key)) return false;
    for (const [stop, item] of [...this.#stops]) {
      if (item !== grant) continue;
      this.#stops.delete(stop);
      stop();
    }
    return true;
  }
  readonly actions: ChoiceActions = {
    inspect: () =>
      [...this.#grants.values()].map((grant) => {
        const entry = local(grant.entry, undefined);
        return {
          title: entry.title,
          details: [
            entry.connection,
            grant.purpose,
            grant.closed ? 'Task ended' : grant.scope,
            grant.effort ? 'Only ' + grant.effort : 'Any supported effort',
            entry.facts,
          ].join(' · '),
          withdraw: () => this.#withdraw(grant),
        };
      }),
    review: async (purpose) => {
      await this.browse({ purpose, tools: false, review: true }, 1, {});
    },
  };
  get active() {
    return this.#grants.size > 0;
  }
  withdraw() {
    this.#epoch++;
    this.#grants.clear();
    this.#review?.abort();
    for (const stop of [...this.#stops.keys()]) stop();
    this.#stops.clear();
  }
  close() {
    this.#closed = true;
    this.withdraw();
  }
}
