/** C. One supplied collection per operation. An authority can offer a
 * non-transferable sharing identity for equivalent reads only. This pool
 * has no filesystem, live-tool or partial-result fallback. */
import { type AbortSignalLike, REVIEW_LIMITS } from '@relavium/shared';
import type { captureSuppliedReview, SuppliedMember } from './review-source.js';

type Source = NonNullable<ReturnType<typeof captureSuppliedReview>>;
export interface ReviewConsumer {
  readonly reader: object;
  readonly current: () => boolean;
  /** Omit for independence. Host binds the grant, purpose and method. */
  readonly equivalence?: object;
}
interface Receipt {
  readonly id: string;
  readonly consumer: ReviewConsumer;
  readonly member: Readonly<SuppliedMember>;
}

const readDefaults = Object.freeze({
  receiptCapacity: REVIEW_LIMITS.observations,
  readBytes: REVIEW_LIMITS.evidenceBytes,
});

export class ReviewReads {
  readonly #source: Source;
  readonly #cache = new Map<object, Map<string, Readonly<SuppliedMember>>>();
  readonly #receipts = new Map<object, Receipt>();
  readonly #byMember = new Map<string, Set<object>>();
  readonly #capacity: number;
  readonly #maxBytes: number;
  #released = false;
  #physical = 0;
  #rechecked = 0;
  #logical = 0;
  #bytes = 0;

  // Capacity includes the receipts of all admitted replacements.
  // A reservation is never a grant. Every consumer still needs current().
  constructor(
    source: Source,
    {
      receiptCapacity,
      readBytes,
    }: { readonly receiptCapacity: number; readonly readBytes: number } = readDefaults,
  ) {
    this.#maxBytes =
      Number.isSafeInteger(readBytes) && readBytes >= 0 && readBytes <= REVIEW_LIMITS.evidenceBytes
        ? readBytes
        : 0;
    this.#capacity =
      Number.isSafeInteger(receiptCapacity) &&
      receiptCapacity >= 0 &&
      receiptCapacity <= REVIEW_LIMITS.observations + REVIEW_LIMITS.membersPerPosition
        ? receiptCapacity
        : 0;
    this.#source = source;
  }

  get counts() {
    return {
      physical: this.#physical,
      logical: this.#logical,
      rechecked: this.#rechecked,
      bytes: this.#bytes,
    };
  }

  #eligible(id: string, consumer: ReviewConsumer) {
    try {
      return (
        !this.#released &&
        consumer.current() &&
        this.#source.eligible(id, consumer.reader) &&
        !this.#released
      );
    } catch {
      // An unavailable consumer cannot keep this read alive.
      return false;
    }
  }

  observe(id: string, owner: ReviewConsumer, signal?: AbortSignalLike) {
    const reader = owner.reader;
    const group = owner.equivalence;
    const consumer = {
      reader,
      current: () => owner.reader === reader && group === owner.equivalence && owner.current(),
    };
    if (
      signal?.aborted ||
      this.#logical >= this.#capacity ||
      !this.#eligible(id, consumer) ||
      signal?.aborted
    )
      return;
    const cache = group
      ? (this.#cache.get(group) ?? new Map<string, Readonly<SuppliedMember>>())
      : undefined;
    let member = cache?.get(id);
    if (!member) {
      const value = this.#source.read(id, consumer.reader);
      this.#physical++;
      if (!value || signal?.aborted || !this.#eligible(id, consumer) || signal?.aborted) return;
      const size = Buffer.byteLength(value.text);
      if (this.#bytes + size > this.#maxBytes) return;
      this.#bytes += size;
      member = Object.freeze(value);
      if (group && cache) {
        cache.set(id, member);
        this.#cache.set(group, cache);
      }
    }
    const handle = Object.freeze({});
    this.#receipts.set(handle, { id, member, consumer });
    const dependants = this.#byMember.get(id) ?? new Set<object>();
    dependants.add(handle);
    this.#byMember.set(id, dependants);
    this.#logical++;
    return handle;
  }

  view(handle: object, reader: object) {
    const record = this.#receipts.get(handle);
    if (!record || record.consumer.reader !== reader) return;
    this.#rechecked++;
    if (!this.#eligible(record.id, record.consumer)) {
      this.#receipts.delete(handle);
      return;
    }
    return record.member;
  }

  recheck(id: string) {
    let held = 0;
    for (const handle of this.#byMember.get(id) ?? []) {
      const receipt = this.#receipts.get(handle);
      if (!receipt || !this.view(handle, receipt.consumer.reader)) held++;
    }
    return held;
  }

  close() {
    this.#released = true;
    this.#receipts.clear();
    this.#byMember.clear();
    this.#cache.clear();
    this.#bytes = 0;
    this.#source.release();
  }
}
