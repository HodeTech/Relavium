/** One ledger per open chat, shared by direct, nested and adaptive participants.
 * Active execution and ownership of the answer have their own limits. The
 * admission charge includes the fixed session overhead measured in unit 0. */
export const CONTEXT_OVERHEAD = 192 * 1024;
export const IDLE_CONTEXTS = 16;
export const IDLE_BYTES = 8 * 1024 * 1024;
export const HELD_CONTEXTS = 32;
export const HELD_BYTES = 16 * 1024 * 1024;

interface Entry {
  readonly bytes: number;
  readonly release: () => void;
}

/** Opaque owner identity. Never key a resource by a model-supplied label. */
export class AgentRetention {
  readonly #idle = new Map<object, Entry>();
  readonly #held = new Map<object, Entry>();
  #idleBytes = 0;
  #heldBytes = 0;

  get usage() {
    return {
      idle: this.#idle.size,
      idleBytes: this.#idleBytes,
      held: this.#held.size,
      heldBytes: this.#heldBytes,
    };
  }

  /** Reclaim only for a real start or explicit close. Repeated calls are inert. */
  take(owner: object): boolean {
    const idle = this.#idle.get(owner);
    if (idle) {
      this.#idle.delete(owner);
      this.#idleBytes -= idle.bytes;
      return true;
    }
    const held = this.#held.get(owner);
    if (!held) return false;
    this.#held.delete(owner);
    this.#heldBytes -= held.bytes;
    return true;
  }

  /** Move a selected idle context under a non-evictable admission.
   * Preserve its exact byte charge and original disposal callback. */
  activate(owner: object): (() => void) | undefined {
    const entry = this.#idle.get(owner);
    if (!entry || !this.hold(owner, entry.bytes - CONTEXT_OVERHEAD, entry.release)) return;
    const held = this.#held.get(owner);
    return () => {
      if (held && this.#held.get(owner) === held)
        this.park(owner, entry.bytes - CONTEXT_OVERHEAD, entry.release);
    };
  }

  /** A failed hold never removes an existing pin or an idle session. */
  hold(owner: object, contentBytes: number, release: () => void): boolean {
    const bytes = contentBytes + CONTEXT_OVERHEAD;
    const prior = this.#held.get(owner);
    if (
      !Number.isSafeInteger(bytes) ||
      !Number.isSafeInteger(contentBytes) ||
      contentBytes < 0 ||
      (!prior && this.#held.size >= HELD_CONTEXTS) ||
      this.#heldBytes - (prior?.bytes ?? 0) + bytes > HELD_BYTES
    )
      return false;
    this.take(owner);
    this.#held.set(owner, { bytes, release });
    this.#heldBytes += bytes;
    return true;
  }

  /** Atomically narrow a pinned conversation to its promised frame. */
  narrow(owner: object, frame: object, bytes: number): boolean {
    const prior = this.#held.get(owner);
    if (!prior) return this.hold(frame, bytes, () => {});
    if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes + CONTEXT_OVERHEAD > prior.bytes)
      return false;
    this.take(owner);
    return this.hold(frame, bytes, () => {});
  }

  /** Ownership transfers even on overflow. Remove entries before running
   * cleanup because disposing a parent can release other entries. */
  park(owner: object, contentBytes: number, release: () => void): void {
    const bytes = contentBytes + CONTEXT_OVERHEAD;
    this.take(owner);
    if (!Number.isSafeInteger(contentBytes) || contentBytes < 0 || bytes > IDLE_BYTES) {
      release();
      return;
    }
    const expired: Entry[] = [];
    while (this.#idle.size >= IDLE_CONTEXTS || this.#idleBytes + bytes > IDLE_BYTES) {
      const first = this.#idle.entries().next();
      if (first.done) throw new Error('Invalid idle agent accounting.');
      const [key, item] = first.value;
      this.take(key);
      expired.push(item);
    }
    this.#idle.set(owner, { bytes, release });
    this.#idleBytes += bytes;
    for (const item of expired) item.release();
  }
}
