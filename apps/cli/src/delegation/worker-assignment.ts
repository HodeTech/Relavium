import type { DelegatedTaskInput } from '@relavium/shared';
import { looksLikeProviderKey } from '../render/provider-key-shape.js';
import { sanitizeUntrusted } from '../render/sanitize.js';

const MAX_DISPLAY_BYTES = 64 * 1024;
const SESSION_BYTES = 1024 * 1024;
const MAX_FOLLOW_UPS = 32;

interface FollowUp {
  readonly order: number;
  readonly text: string;
  readonly omitted?: true;
  readonly sender?: 'operator' | 'agent';
  readonly status: 'queued' | 'sent' | 'discarded' | 'expired' | 'withdrawn';
}

/** Sent means submitted to the child session, never proof of provider receipt. */
export interface WorkerAssignment {
  readonly task: string;
  readonly role?: string;
  readonly context?: string;
  readonly files: readonly string[];
  readonly sent: boolean;
  readonly truncated: boolean;
  readonly followUps: readonly FollowUp[];
  readonly omittedFollowUps: number;
  readonly omittedFiles: number;
  readonly omittedRoleBytes?: number;
  readonly omittedContextBytes?: number;
  readonly omittedTaskBytes?: number;
}

export function displayText(text: string): string {
  return looksLikeProviderKey(text) ? '[REDACTED]' : sanitizeUntrusted(text);
}

function bytes(value: WorkerAssignment): number {
  return Buffer.byteLength(JSON.stringify(value));
}

/** Charge even JSON quoting and metadata. Drop whole references, keep the task first. */
function bounded(value: WorkerAssignment): WorkerAssignment {
  const files = [...value.files];
  const followUps = [...value.followUps];
  const display = { ...value, files, followUps };
  while (bytes(display) > MAX_DISPLAY_BYTES || followUps.length > MAX_FOLLOW_UPS) {
    display.truncated = true;
    const index = followUps.findLastIndex((item) => !item.omitted);
    const message = followUps[index];
    if (followUps.length > MAX_FOLLOW_UPS) {
      followUps.shift();
      display.omittedFollowUps++;
    } else if (message) {
      // Keep order and disposition even when the body doesn't fit. Dropping a
      // queued item would mark the next one sent when its predecessor ran.
      followUps[index] = Object.freeze({ ...message, text: '', omitted: true });
    } else if (files.length) {
      files.pop();
      display.omittedFiles++;
    } else if (display.context !== undefined) {
      display.omittedContextBytes = Buffer.byteLength(display.context);
      delete display.context;
    } else if (display.role !== undefined) {
      display.omittedRoleBytes = Buffer.byteLength(display.role);
      delete display.role;
    } else {
      const points = Array.from(display.task);
      const removed = points.splice(Math.floor(points.length / 2));
      display.omittedTaskBytes =
        (display.omittedTaskBytes ?? 0) + Buffer.byteLength(removed.join(''));
      display.task = points.join('');
    }
  }
  Object.freeze(files);
  Object.freeze(followUps);
  return Object.freeze(display);
}

/** Inspection copies are disposable. They never own execution input, the queue or a result. */
export class WorkerAssignments {
  readonly #copies = new Map<string, WorkerAssignment>();
  readonly #settled = new Set<string>();
  #bytes = 0;

  get(id: string): WorkerAssignment | undefined {
    return this.#copies.get(id);
  }

  add(id: string, input: DelegatedTaskInput, role?: string): void {
    this.#store(id, {
      task: displayText(input.task.trim()),
      ...(role?.trim() ? { role: displayText(role.trim()) } : {}),
      ...(input.context?.trim() ? { context: displayText(input.context.trim()) } : {}),
      files: (input.files ?? []).map(displayText),
      sent: false,
      truncated: false,
      followUps: [],
      omittedFollowUps: 0,
      omittedFiles: 0,
    });
  }

  queue(id: string, message: string, sender: 'operator' | 'agent' = 'agent'): void {
    const value = this.get(id);
    if (!value) return;
    this.#settled.delete(id);
    const next: FollowUp = Object.freeze({
      order: value.omittedFollowUps + value.followUps.length + 1,
      status: 'queued',
      sender,
      text: displayText(message.trim()),
    });
    this.#store(id, { ...value, followUps: [...value.followUps, next] });
  }

  retireOperator(id: string, status: 'expired' | 'withdrawn') {
    const value = this.get(id);
    if (!value) return;
    const followUps = value.followUps.map((item) =>
      item.status === 'queued' && item.sender === 'operator'
        ? Object.freeze({ ...item, status })
        : item,
    );
    this.#store(id, { ...value, followUps });
  }

  dispatch(id: string): void {
    const value = this.get(id);
    if (!value) return;
    const next = value.followUps.find((item) => item.status === 'queued');
    const followUps = value.followUps.map(
      (item): FollowUp => (item === next ? Object.freeze({ ...item, status: 'sent' }) : item),
    );
    this.#store(id, { ...value, sent: true, followUps });
  }

  settle(id: string): void {
    const value = this.get(id);
    if (!value) return;
    this.#settled.add(id);
    const followUps = value.followUps.map(
      (item): FollowUp =>
        item.status === 'queued' ? Object.freeze({ ...item, status: 'discarded' }) : item,
    );
    this.#store(id, { ...value, followUps });
  }

  remove(id: string): void {
    const current = this.get(id);
    if (current) this.#bytes -= bytes(current);
    this.#copies.delete(id);
    this.#settled.delete(id);
  }

  #store(id: string, value: WorkerAssignment): void {
    const previous = this.get(id);
    if (previous) this.#bytes -= bytes(previous);
    const current = bounded(value);
    this.#copies.set(id, current);
    this.#bytes += bytes(current);
    while (this.#bytes > SESSION_BYTES) {
      const oldest = this.#settled.values().next().value ?? this.#copies.keys().next().value;
      if (oldest === undefined) break;
      this.remove(oldest);
    }
  }
}
