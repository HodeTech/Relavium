import { byCodeUnit } from '@relavium/shared';
import type { AbortSignalLike } from '@relavium/shared';
import type { SavedDraft } from '../authoring/draft.js';
import type { WorkflowRunRequest } from '../authoring/workflow-tool.js';
import {
  WORKFLOW_NAME_LIMITS as limits,
  type WorkflowNamesPort,
  type WorkflowNamesReview,
} from '../popups/report-port.js';
import { samePathIdentity } from '../run-core/artifact-identity.js';
import type { WorkflowSelection } from '../workflows/catalog.js';

type Catalog = ReadonlyMap<string, WorkflowSelection>;
interface Owner {
  readonly destination: string;
  readonly current: () => boolean | 'pending';
  readonly launch: boolean;
  readonly list: boolean;
  readonly read: () => Promise<Catalog | undefined>;
  readonly changed: (slug: string) => void;
}
type Origin =
  | { readonly source: 'user' }
  | { readonly source: 'saved'; readonly draft: SavedDraft };
type Pin = { readonly digest: string };
type Review = {
  readonly page: WorkflowNamesReview;
  readonly catalog: Catalog | undefined;
  readonly epoch: number;
};
function matches(draft: SavedDraft, item: WorkflowSelection) {
  const a = draft.identity,
    b = item.expectedArtifactIdentity;
  return (
    draft.digest === item.expectedSourceDigest &&
    samePathIdentity(a.artifact, b.artifact) &&
    samePathIdentity(a.workspace, b.workspace) &&
    samePathIdentity(a.project, b.project)
  );
}

/** One interactive root. Review objects, source identities and unshared inventory
 * never enter the model context or the session database. */
export class WorkflowSharing implements WorkflowNamesPort {
  #owner: Owner | undefined;
  #pending: Review | undefined;
  #selected = new Map<string, Pin>();
  // The same bytes can be selected again by another recipient or via
  // a different permission. Only the original live grant covers a queue entry.
  readonly #issued = new WeakMap<
    WorkflowRunRequest['review'],
    { name: string; source: Origin | Pin }
  >();
  readonly #known = new Map<string, Origin>();
  readonly #saved = new Map<string, Origin>();
  // Lexical history can roll over. The isolation requirement of this
  // chat's published workflows must survive that and a catalog outage.
  readonly #generated = new Set<string>();
  #isolateAll = false;
  readonly #pins = new Map<string, Pin>();
  #epoch = 0;
  bind(owner: Owner) {
    this.close();
    this.#owner = owner;
  }
  close() {
    this.#epoch++;
    this.#owner = undefined;
    this.#pending = undefined;
    this.#known.clear();
    this.#saved.clear();
    this.#generated.clear();
    this.#isolateAll = false;
    this.#selected.clear();
    this.#pins.clear();
  }
  #current() {
    const owner = this.#owner;
    if (!owner) return;
    try {
      const state = owner.current();
      if (state === true) return owner;
      if (state === 'pending') return;
    } catch {
      /* Lost workspace or destination. */
    }
    this.close();
    return undefined;
  }
  offered() {
    return this.#selected.size > 0 && this.#current()?.list === true;
  }
  #remember(name: string, origin: Origin) {
    if (this.#saved.has(name) && origin.source === 'user') return;
    const entries = origin.source === 'saved' ? this.#saved : this.#known;
    const capacity = origin.source === 'saved' ? limits.names : 128;
    this.#known.delete(name);
    entries.delete(name);
    entries.set(name, origin);
    while (entries.size > capacity) {
      const first = entries.keys().next().value;
      if (first === undefined) break;
      entries.delete(first);
      this.#pins.delete(first);
    }
  }
  #origin(name: string) {
    return this.#saved.get(name) ?? this.#known.get(name);
  }
  supplied(text: string) {
    if (!this.#owner?.launch || text.length > 65536) return;
    // Keep only complete literal tokens. Never collect from attached files,
    // earlier model messages, tool output or a synthetic worker delivery.
    for (const [name] of text.matchAll(
      /(?<![\p{L}\p{N}_./\\-])[a-z0-9]+(?:-[a-z0-9]+)*(?![\p{L}\p{N}_/\\-]|\.[\p{L}\p{N}])/gu,
    )) {
      if (name.length <= limits.slug) this.#remember(name, { source: 'user' });
    }
  }
  saved(draft: SavedDraft) {
    if (this.#owner?.launch && draft.kind === 'workflow') {
      if (draft.generated) {
        if (this.#generated.size < limits.names) this.#generated.add(draft.slug);
        else this.#isolateAll = true;
      }
      this.#pins.delete(draft.slug);
      this.#remember(draft.slug, { source: 'saved', draft });
    }
  }
  async #read(owner: Owner) {
    try {
      const catalog = await owner.read();
      if (catalog && catalog.size <= limits.names && this.#current() === owner) return catalog;
    } catch {
      /* No project or loader diagnostics belong in this tool. */
    }
    return undefined;
  }
  #forgetOrigin(name: string) {
    this.#known.delete(name);
    this.#saved.delete(name);
    this.#pins.delete(name);
  }
  #retire(owner: Owner, name: string) {
    this.#forgetOrigin(name);
    this.#selected.delete(name);
    this.#epoch++;
    owner.changed(name);
  }
  #recheck(owner: Owner, catalog: Catalog) {
    for (const [name, { digest }] of this.#selected)
      if (catalog.get(name)?.digest !== digest) this.#retire(owner, name);
  }
  async review() {
    const owner = this.#current();
    if (!owner?.list) return;
    const epoch = ++this.#epoch;
    this.#pending = undefined;
    const catalog = await this.#read(owner);
    if (epoch !== this.#epoch || owner !== this.#current()) return;
    if (catalog) this.#recheck(owner, catalog);
    const page: WorkflowNamesReview = Object.freeze({
      destination: owner.destination,
      names: Object.freeze([...(catalog?.keys() ?? [])]),
      selected: Object.freeze([...this.#selected.keys()]),
      ...(!catalog ? { unavailable: true as const } : {}),
    });
    this.#pending = { page, catalog, epoch: this.#epoch };
    return page;
  }
  async apply(page: WorkflowNamesReview, selected: readonly string[], signal: AbortSignal) {
    const owner = this.#current(),
      pending = this.#pending;
    if (signal.aborted || !owner?.list || pending?.page !== page || pending.epoch !== this.#epoch)
      return false;
    this.#pending = undefined;
    const names = [...selected];
    if (names.length > limits.selected || new Set(names).size !== names.length) return false;
    const next = new Map<string, Pin>();
    const replaced: string[] = [];
    if (names.length) {
      if (!pending.catalog) return false;
      const now = await this.#read(owner);
      if (!now) return false;
      const verify = (catalog: NonNullable<typeof pending.catalog>) => {
        for (const name of names.sort(byCodeUnit)) {
          const digest = catalog.get(name)?.digest;
          const item = now.get(name);
          if (!digest || item?.digest !== digest) return false;
          const pin = this.#pins.get(name);
          const origin = this.#origin(name);
          if (
            (pin && pin.digest !== digest) ||
            (origin?.source === 'saved' && !matches(origin.draft, item))
          )
            replaced.push(name);
          const previous = this.#selected.get(name);
          next.set(name, previous?.digest === digest ? previous : { digest });
        }
        return true;
      };
      if (!verify(pending.catalog)) return false;
    }
    if (signal.aborted || this.#epoch !== pending.epoch || owner !== this.#current()) return false;
    // Commit together. The new selection covers the reviewed version
    // only. Neither a previous launch nor a withdrawn selection grants
    // its replacement. Generated isolation survives a change of identity.
    for (const name of replaced) this.#forgetOrigin(name);
    this.#selected = next;
    this.#epoch++;
    return true;
  }
  async list(signal?: AbortSignalLike) {
    const owner = this.#current(),
      epoch = this.#epoch;
    if (!owner?.list || signal?.aborted || !this.#selected.size) return;
    const catalog = await this.#read(owner);
    if (!catalog || signal?.aborted || epoch !== this.#epoch || owner !== this.#current()) return;
    this.#recheck(owner, catalog);
    return [...this.#selected.keys()];
  }
  async select(name: string): Promise<WorkflowRunRequest['review'] | undefined> {
    const review = await this.#select(name);
    return review === 'changed' ? undefined : review;
  }
  async #select(name: string): Promise<WorkflowRunRequest['review'] | 'changed' | undefined> {
    const owner = this.#current(),
      epoch = this.#epoch;
    if (!owner?.launch) return;
    const origin = this.#origin(name);
    const shared = this.#selected.get(name);
    const source = origin ?? shared;
    if (!source) return;
    const catalog = await this.#read(owner);
    if (!catalog) return;
    const item = catalog.get(name);
    if (owner !== this.#current() || epoch !== this.#epoch || origin !== this.#origin(name)) return;
    const pin = this.#pins.get(name);
    if (
      (shared && item?.digest !== shared.digest) ||
      (pin && item?.digest !== pin.digest) ||
      (origin?.source === 'saved' && (!item || !matches(origin.draft, item)))
    ) {
      this.#retire(owner, name);
      return 'changed';
    }
    if (!item) return;
    const generated = this.#isolateAll || this.#generated.has(name);
    if (origin) this.#pins.set(name, { digest: item.digest });
    const review = { ...item, requireSandboxed: generated };
    this.#issued.set(review, { name, source });
    return review;
  }
  async recheck(request: WorkflowRunRequest): Promise<'current' | 'notified' | 'unavailable'> {
    const issued = this.#issued.get(request.review);
    const live = () =>
      issued?.name === request.workflow &&
      (issued.source === this.#origin(request.workflow) ||
        issued.source === this.#selected.get(request.workflow));
    if (!live()) return 'unavailable';
    const now = await this.#select(request.workflow);
    if (now === 'changed') return 'notified';
    return live() &&
      now?.digest === request.review.digest &&
      now.requireSandboxed === request.review.requireSandboxed
      ? 'current'
      : 'unavailable';
  }
}
