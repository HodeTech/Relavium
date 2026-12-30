/** C. One supplied collection per operation. An authority can offer a
 * non-transferable sharing identity for equivalent reads only. This pool
 * has no filesystem, live-tool or partial-result fallback. */
import { REVIEW_LIMITS } from '@relavium/shared';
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

export class ReviewReads {
  readonly #source: Source;
  readonly #cache = new Map<object, Map<string, Readonly<SuppliedMember>>>();
  readonly #receipts = new Map<object, Receipt>();
  readonly #byMember = new Map<string, Set<object>>();
  #released = false;
  #physical = 0;
  #rechecked = 0;
  #logical = 0;
  #bytes = 0;

  constructor(source: Source) {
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
    return (
      !this.#released &&
      consumer.current() &&
      this.#source.eligible(id, consumer.reader) &&
      !this.#released
    );
  }

  observe(id: string, consumer: ReviewConsumer) {
    if (this.#logical >= REVIEW_LIMITS.observations || !this.#eligible(id, consumer)) return;
    const group = consumer.equivalence;
    const cache = group
      ? (this.#cache.get(group) ?? new Map<string, Readonly<SuppliedMember>>())
      : undefined;
    let member = cache?.get(id);
    if (!member) {
      const value = this.#source.read(id, consumer.reader);
      this.#physical++;
      if (!value || !this.#eligible(id, consumer)) return;
      const size = Buffer.byteLength(value.text);
      if (this.#bytes + size > REVIEW_LIMITS.evidenceBytes) return;
      this.#bytes += size;
      member = Object.freeze(value);
      if (group && cache) {
        cache.set(id, member);
        this.#cache.set(group, cache);
      }
    }
    const handle = Object.freeze({});
    this.#receipts.set(handle, { id, member, consumer: { ...consumer } });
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
