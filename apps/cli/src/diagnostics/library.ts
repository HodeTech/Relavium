import { readDiagnosticLine } from '@relavium/shared';
import { batchStamp, digest, nonce, type Transaction } from './disk.js';
import type { Claim, DiagnosticNative } from './native.js';
import {
  check,
  failure,
  inventory,
  MAX_BATCH,
  MAX_EVENTS,
  MAX_PART,
  MAX_PARTS,
  MAX_PREVIEW,
  MAX_REPORTS,
  MAX_STORE,
  noLoss,
  type Grant,
  type Inventory,
  type Losses,
  type Part,
  type Recording,
  type Report,
  type Removal,
} from './schema.js';

const index = 'inventory.json';
function marker(id: string) {
  return 'claim-' + id + '.open';
}
function verified(file: Part, body: Buffer) {
  return file.bytes === body.length && file.hash === digest(body);
}
function prior(record: Recording, name: string) {
  const last = record.parts.at(-1);
  return last?.name === name ? last : undefined;
}
function unique(entries: string[]) {
  check(new Set(entries).size === entries.length);
}
function reportId(report: Report) {
  return report.name.slice(8, -4);
}
function validate(data: Inventory) {
  const files = data.recordings.flatMap((record) => record.parts);
  check(files.length <= MAX_PARTS && !(data.pending && data.removing));
  unique([...data.recordings.map((rec) => rec.id), ...data.reports.map(reportId)]);
  unique([...files, ...data.reports].map((file) => file.name));
  unique([
    ...files.map((p) => p.id),
    ...data.reports.map((p) => p.id),
    ...data.recordings.map((r) => r.claim),
  ]);
  const pending = data.pending;
  if (pending) {
    check(!data.reports.some((file) => file.name === pending.file.name));
    if (pending.kind === 'log') {
      const record = data.recordings.find((r) => r.id === pending.recording);
      check(record && !record.closed && pending.order > record.order);
      const existing = prior(record, pending.file.name);
      check(!files.some((file) => file.name === pending.file.name && file !== existing));
    }
  }
}

export interface WriterClaim {
  readonly recording: string;
  readonly identity: string;
  readonly lease: Claim;
}
export function release(native: DiagnosticNative, current: WriterClaim | undefined) {
  if (current) native.diagnoseRelease(current.lease);
}
export interface Batch {
  readonly rows: readonly string[];
  readonly lost: Losses;
}
function payload(batch: Batch) {
  check(batch.rows.length > 0 && batch.rows.length <= MAX_EVENTS, 'invalid');
  let first = 0;
  let order = 0;
  for (const line of batch.rows) {
    const row = readDiagnosticLine(line);
    check(row && row.order > order, 'invalid');
    if (!first) first = row.order;
    order = row.order;
  }
  const body = Buffer.from(batch.rows.join('\n') + '\n');
  check(body.length <= MAX_BATCH, 'invalid');
  return { body, first, order, hash: digest(body) };
}

/** Private inventory and two-phase publication. Each mutating transaction
 * reconciles the sole previous reservation before making space. Never adopt
 * an unknown entry. A reader can still inspect a damaged recording. */
export class Library {
  readonly data: Inventory;
  #id: string;
  constructor(
    readonly tx: Transaction,
    names: readonly string[],
    create = false,
  ) {
    const found = tx.document(true, index, inventory);
    check(found || (create && names.length === 0), 'unsafe');
    this.data = found?.data ?? {
      version: 1,
      owner: tx.owner,
      target: tx.target.folder,
      recordings: [],
      reports: [],
      pending: null,
      removing: null,
    };
    check(this.data.owner === tx.owner && this.data.target === tx.target.folder, 'unsafe');
    validate(this.data);
    this.#id = found?.id ?? '';
    if (!found) this.#save();
  }
  get revision() {
    return this.#id;
  }
  #save() {
    validate(this.data);
    this.#id = this.tx.control(index, this.#id, this.data, inventory);
  }
  recording(id: string) {
    const record = this.data.recordings.find((r) => r.id === id);
    check(record, 'changed');
    return record;
  }
  report(id: string) {
    const report = this.data.reports.find((r) => reportId(r) === id);
    check(report, 'changed');
    return report;
  }
  read(file: Part) {
    const actual = this.tx.read(true, file.name);
    check(actual?.id === file.id, 'changed');
    return { body: actual.body, intact: verified(file, actual.body) };
  }
  #checked(file: Part) {
    const current = this.read(file);
    check(current.intact, 'changed');
    return current.body;
  }
  #finish() {
    const pending = this.data.pending;
    check(pending);
    if (pending.kind === 'report') this.data.reports.push(pending.file);
    else {
      const record = this.recording(pending.recording);
      if (prior(record, pending.file.name)) record.parts.pop();
      record.parts.push(pending.file);
      record.last = pending.at;
      record.batch = pending.batch;
      record.order = pending.order;
      record.lost = pending.lost;
    }
    this.data.pending = null;
    this.#save();
  }
  reconcile() {
    if (this.data.removing) this.#completeRemoval(this.data.removing);
    const pending = this.data.pending;
    if (!pending) return;
    const file = pending.file;
    const result = this.tx.read(true, file.name);
    const staged = this.tx.read(true, pending.stage, false);
    if (result?.id === file.id) {
      check(!staged && verified(file, result.body), 'uncertain');
      this.tx.confirm(true, file.name, file.id);
      this.#finish();
      return;
    }
    // An interrupted or partial stage is disposable only when both identities
    // still match the registered pre-publication state. Never replay here.
    const before =
      pending.kind === 'log' ? prior(this.recording(pending.recording), file.name) : undefined;
    check(
      before ? result?.id === before.id && verified(before, result.body) : !result,
      'uncertain',
    );
    if (staged) {
      check(staged.id === file.id, 'uncertain');
      this.tx.remove(pending.stage, file.id);
    }
    this.data.pending = null;
    this.#save();
  }
  #reservation() {
    const names = new Set(this.tx.native.diagnoseInspect(this.tx.lock, true).names);
    check(names.delete(index));
    let logs = 0;
    let bytes = 0;
    for (const r of this.data.recordings) {
      check(names.delete(marker(r.id)), 'unsafe');
      for (const file of r.parts) {
        check(names.delete(file.name), 'unsafe');
        const current = this.tx.read(true, file.name, false);
        check(current?.id === file.id && current.bytes === file.bytes, 'changed');
        bytes += current.bytes;
        logs++;
      }
    }
    for (const file of this.data.reports) check(names.delete(file.name), 'unsafe');
    for (const name of names) {
      // Unrelated items do not become candidates for cleanup. Occupied
      // managed names, even orphaned private stages, cannot evade the bound.
      if (!/^(?:\.stage-|log-|support-|claim-)/iu.test(name)) continue;
      const orphan = this.tx.read(true, name, false);
      check(orphan, 'unsafe');
      logs++;
      bytes += orphan.bytes;
    }
    return { logs, bytes };
  }
  #free(record: Recording) {
    if (record.closed) return true;
    const native = this.tx.native;
    try {
      const lease = native.diagnoseClaim(this.tx.lock, marker(record.id), record.claim);
      native.diagnoseRelease(lease);
      return true;
    } catch (error) {
      if (failure(error) === 'busy') return false;
      throw error;
    }
  }
  isClosed(record: Recording) {
    return this.#free(record);
  }
  #erase(file: Part) {
    if (!this.tx.read(true, file.name, false)) return;
    this.#checked(file);
    this.tx.remove(file.name, file.id);
  }
  #completeRemoval(action: Removal) {
    if (action.kind === 'report') {
      const file = this.report(action.item);
      this.#erase(file);
      this.data.reports = this.data.reports.filter((r) => r !== file);
    } else {
      const record = this.recording(action.item);
      const name = marker(record.id);
      const entry = this.tx.read(true, name, false);
      if (entry) check(entry.id === record.claim && this.#free(record), 'changed');
      else
        check(
          record.parts.every((p) => !this.tx.read(true, p.name, false)),
          'unsafe',
        );
      for (const file of record.parts) this.#erase(file);
      if (entry) this.tx.remove(name, record.claim);
      this.data.recordings = this.data.recordings.filter((r) => r !== record);
    }
    this.data.removing = null;
    this.#save();
  }
  remove(action: Removal) {
    check(!this.data.pending && !this.data.removing, 'uncertain');
    if (action.kind === 'log') {
      const record = this.recording(action.item);
      check(this.#free(record), 'changed');
      for (const part of record.parts) this.#checked(part);
    } else this.#checked(this.report(action.item));
    this.data.removing = action;
    this.#save();
    this.#completeRemoval(action);
  }
  cleanup(days: number, additional = 0, opening = false, newPart = additional > 0) {
    this.reconcile();
    // A short-lived CLI polls before its first batch. Age-based work
    // belongs only to polls, and must yield both locks between slices.
    const sweep = !opening && additional === 0;
    const started = this.tx.clock();
    const cut = started.wall - days * 86_400_000;
    let removed = 0;
    let { bytes, logs } = this.#reservation();
    const full = () =>
      bytes + additional > MAX_STORE ||
      logs + (newPart || opening ? 1 : 0) > MAX_PARTS ||
      (opening && this.data.recordings.length >= MAX_PARTS);
    const oldest = [...this.data.recordings].sort((a, b) => a.last - b.last);
    for (const r of oldest) {
      // Even an empty reservation can already have been acknowledged to
      // a live parent. A replacement child must be able to resume it.
      if (!full() && (!sweep || r.last > cut)) break;
      if (!this.#free(r)) continue;
      // Every removal commits its own recoverable intent and result.
      // Never abandon an intent mid-removal to meet a time target.
      if (
        removed &&
        ((sweep && removed >= 2) || this.tx.clock().elapsed - started.elapsed >= 250)
      ) {
        check(!full(), 'quota');
        return false;
      }
      this.remove({ kind: 'log', item: r.id });
      removed++;
      logs -= r.parts.length;
      bytes -= r.parts.reduce((sum, p) => sum + p.bytes, 0);
    }
    check(!full(), 'quota');
    return true;
  }
  // A new child may resume only the exact recording under this grant.
  // The ordered digest distinguishes a lost acknowledgement from the
  // next batch. Never resurrect a removed or already sealed recording.
  acquire(
    input: {
      recording: string;
      generation: string;
      previous: string | null;
      rows?: readonly string[];
    },
    reserveDays?: number,
  ) {
    this.reconcile();
    const { recording, generation, previous } = input;
    const record = this.data.recordings.find((r) => r.id === recording);
    if (!record) {
      // A reservation is acknowledged before the first delivery. A save,
      // even with a null prefix, can never allocate a new recording.
      check(reserveDays !== undefined && previous === null && !input.rows, 'uncertain');
      this.cleanup(reserveDays, 0, true);
      return this.start(recording, generation);
    }
    check(record.owner === digest(generation + recording) && !record.closed, 'closed');
    this.checkpoint(record, input);
    const lease = this.tx.native.diagnoseClaim(this.tx.lock, marker(recording), record.claim);
    return { recording, identity: record.claim, lease };
  }
  checkpoint(record: Recording, input: { previous: string | null; rows?: readonly string[] }) {
    check(
      record.batch === input.previous || (input.rows && record.batch === batchStamp(input.rows)),
      'uncertain',
    );
    if (record.batch !== null) {
      const part = record.parts.at(-1);
      check(part, 'uncertain');
      const lines = this.#checked(part).toString('utf8').trimEnd().split('\n');
      check(readDiagnosticLine(lines.at(-1) ?? '')?.order === record.order, 'uncertain');
    }
  }
  start(id: string, generation: string): WriterClaim {
    check(this.data.recordings.length < MAX_PARTS, 'quota');
    check(!this.data.recordings.some((r) => r.id === id), 'changed');
    const native = this.tx.native;
    const claim = native.diagnoseReserve(this.tx.lock, true, marker(id));
    let lease: Claim | undefined;
    const priorInventory = this.#id;
    try {
      lease = native.diagnoseClaim(this.tx.lock, marker(id), claim);
      const at = this.tx.clock().wall;
      this.data.recordings.push({
        id,
        claim,
        owner: digest(generation + id),
        started: at,
        last: at,
        order: 0,
        batch: null,
        lost: noLoss(),
        closed: false,
        parts: [],
      });
      this.#save();
      return { recording: id, identity: claim, lease };
    } catch (error) {
      if (lease !== undefined) native.diagnoseRelease(lease);
      // Only the exact inventory read before allocation proves that
      // publication failed. A lost ACK may already have committed it.
      if (this.tx.document(true, index, inventory)?.id === priorInventory)
        this.tx.remove(marker(id), claim);
      throw error;
    }
  }
  close(claim: WriterClaim, lost: Losses) {
    this.reconcile();
    const record = this.recording(claim.recording);
    check(record.claim === claim.identity && !record.closed, 'closed');
    record.closed = true;
    record.lost = lost;
    this.#save();
  }
  /** Only a late gap can increase after closure. Never reopen or append to a closed log. */
  noteLateFatal(record: Recording, previous: number, count: number, grant: Grant) {
    check(record.closed && record.lost.fatal === previous && count > previous, 'uncertain');
    record.lost.fatal = count;
    this.#id = this.tx.control(index, this.#id, this.data, inventory, grant);
  }
  #registerPayload(build: (stage: string, identity: string) => NonNullable<Inventory['pending']>) {
    const before = this.#id;
    const item = this.tx.stage(true);
    try {
      this.data.pending = build(item.stage, item.identity);
      this.#save();
      return item;
    } catch (error) {
      // The pending entry may already be durable. Only an unchanged
      // inventory proves that the exact private stage remains ours.
      if (this.tx.document(true, index, inventory)?.id === before)
        this.tx.remove(item.stage, item.identity);
      throw error;
    }
  }
  append(claim: WriterClaim, batch: Batch, days: number) {
    const next = payload(batch);
    this.reconcile();
    const record = this.recording(claim.recording);
    check(record.claim === claim.identity && !record.closed, 'closed');
    if (record.batch === next.hash) {
      const confirmed = record.parts.at(-1);
      check(confirmed && record.order === next.order, 'uncertain');
      this.#checked(confirmed);
      this.tx.confirm(true, confirmed.name, confirmed.id);
      return;
    }
    check(next.first > record.order, 'changed');
    const last = record.parts.at(-1);
    const replace = last && last.bytes + next.body.length <= MAX_PART ? last : undefined;
    const body = replace ? Buffer.concat([this.#checked(replace), next.body]) : next.body;
    // #reservation already counts the part being extended.
    this.cleanup(days, next.body.length, false, !replace);
    const current = this.tx.read(true, marker(record.id), false);
    check(current?.id === record.claim, 'closed');
    const name = replace?.name ?? 'log-' + nonce() + '.jsonl';
    const item = this.#registerPayload((stage, identity) => ({
      kind: 'log',
      stage,
      file: { name, id: identity, bytes: body.length, hash: digest(body) },
      recording: record.id,
      batch: next.hash,
      lost: batch.lost,
      order: next.order,
      at: this.tx.clock().wall,
    }));
    this.tx.log(name, replace?.id ?? '', item, body);
    this.#finish();
  }
  copy(name: string, body: Buffer) {
    check(!this.data.pending && !this.data.removing, 'uncertain');
    check(this.data.reports.length < MAX_REPORTS && body.length <= MAX_PREVIEW, 'quota');
    check(!this.tx.read(true, name, false), 'changed');
    const item = this.#registerPayload((stage, identity) => ({
      kind: 'report',
      stage,
      file: {
        name,
        id: identity,
        bytes: body.length,
        hash: digest(body),
        at: this.tx.clock().wall,
      },
    }));
    this.tx.publish(true, name, '', item, body);
    this.#finish();
  }
}
