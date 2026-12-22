import { createHash, randomBytes } from 'node:crypto';
import type { z } from 'zod';
import type { ClockSample, DiagnosticNative, Guard, ManagedEntry } from './native.js';
import {
  check,
  consent,
  DiagnosticIssue,
  failure,
  type Grant,
  type Consent,
  type Destination,
} from './schema.js';

export function nonce() {
  return randomBytes(16).toString('hex');
}
export function digest(bytes: Buffer | string) {
  return createHash('sha256').update(bytes).digest('hex');
}
export function batchStamp(rows: readonly string[]) {
  return digest(rows.join('\n') + '\n');
}
export function encoded(value: unknown) {
  return Buffer.from(JSON.stringify(value) + '\n');
}
export function decoded<T>(file: ManagedEntry, shape: z.ZodType<T>): T {
  check(file.bytes <= 512 * 1024 && file.bytes === file.body.length);
  try {
    const value = shape.parse(JSON.parse(file.body.toString('utf8')));
    check(encoded(value).equals(file.body));
    return value;
  } catch {
    throw new DiagnosticIssue('corrupt');
  }
}

export interface Fence {
  earliest: number;
  deadline: number;
  elapsedLimit: number;
}
export function fence(clock: ClockSample, grant?: Grant): Fence {
  const deadline = grant?.until ?? Number.MAX_SAFE_INTEGER;
  const available = deadline - clock.wall;
  check(available > 0 && clock.wall > 0 && clock.elapsed >= 0, 'expired');
  if (grant === undefined)
    return { earliest: clock.wall, deadline, elapsedLimit: Number.MAX_SAFE_INTEGER };
  check(
    grant.started <= clock.wall &&
      (grant.until === null || grant.until <= grant.started + 60 * 60_000),
    'expired',
  );
  // Preserve the original absolute limit even over a restart. On the same
  // boot a backwards adjustment cannot add time. A clock ambiguity stops
  // a timed grant. A persistent grant has no rolling deadline.
  const age = clock.elapsed - grant.elapsed;
  const elapsedLimit =
    grant.until === null ? Number.MAX_SAFE_INTEGER : grant.elapsed + grant.until - grant.started;
  check(
    grant.until === null ||
      (age >= 0 && age <= clock.wall - grant.started + 1000 && clock.elapsed < elapsedLimit),
    'expired',
  );
  return {
    earliest: clock.wall,
    deadline,
    elapsedLimit: Math.min(elapsedLimit, clock.elapsed + available),
  };
}

export interface Stage {
  stage: string;
  identity: string;
}
export interface Document<T> {
  data: T;
  id: string;
}
interface ControlRead<T> {
  stored?: Document<T>;
  damaged?: { id: string; hash: string };
}
const AUTHORITY = 'consent.json';

function checkControlOrigin(body: Buffer, owner: string) {
  let header: unknown;
  try {
    header = JSON.parse(body.toString('utf8'));
  } catch {
    // Truncated JSON has no usable fields. The native file checks still apply.
    return;
  }
  if (header && typeof header === 'object') {
    check(!('owner' in header) || header.owner === owner, 'withdrawn');
    check(!('version' in header) || header.version === 1, 'unsupported');
  }
}

/** One synchronous critical section in the isolated writer. The kernel
 * claim survives a parent timeout. No transaction can cross a JS await. */
export class Transaction {
  readonly owner: string;
  #consent: Document<Consent> | undefined;
  #damagedConsent: ControlRead<Consent>['damaged'];
  get damagedConsent() {
    return this.#damagedConsent;
  }
  get consent() {
    return this.#consent;
  }
  #grant: string;
  #limit: Fence | undefined;
  #target: Destination | undefined;
  constructor(
    readonly native: DiagnosticNative,
    readonly lock: Guard,
    private readonly reviewDamage = false,
  ) {
    this.owner = native.diagnoseInspect(lock, false).id;
    const result = this.readControl(AUTHORITY, consent);
    this.#consent = result.stored;
    this.#damagedConsent = result.damaged;
    this.#grant = result.stored?.id ?? result.damaged?.id ?? '';
  }
  readControl<T extends { owner: string }>(
    name: 'settings.json' | 'consent.json',
    shape: z.ZodType<T>,
  ): ControlRead<T> {
    const file = this.read(false, name);
    if (!file) return {};
    // Only malformed bytes of a bounded, verified file can be reviewed.
    // Missing metadata, native read failures and foreign owners stay fatal.
    check(file.bytes <= 512 * 1024 && file.bytes === file.body.length);
    let data: T;
    try {
      data = decoded(file, shape);
    } catch (error) {
      if (!this.reviewDamage || failure(error) !== 'corrupt') throw error;
      checkControlOrigin(file.body, this.owner);
      return { damaged: { id: file.id, hash: digest(file.body) } };
    }
    check(data.owner === this.owner, 'withdrawn');
    return { stored: { id: file.id, data } };
  }
  grant(generation: string): Grant {
    const current = this.consent?.data;
    check(current?.active && current.generation === generation, 'withdrawn');
    check(current.destination.path === current.settings.folder);
    try {
      this.#limit = fence(this.clock(), current);
    } catch (error) {
      if (failure(error) !== 'expired') throw error;
      // Clock correction or a fresh process must never revive an authority
      // that this home has already treated as expired.
      this.retire(generation);
      throw error;
    }
    return current;
  }
  retire(generation: string) {
    const current = this.consent;
    check(current?.data.active && current.data.generation === generation, 'withdrawn');
    const off = { version: 1, owner: this.owner, active: false, revision: nonce() } as const;
    this.control(AUTHORITY, current.id, off, consent);
    this.#limit = undefined;
  }
  clock() {
    return this.native.diagnoseClock();
  }
  read(target: boolean, name: string, contents = true) {
    return this.native.diagnoseRead(this.lock, target, name, contents);
  }
  document<T>(target: boolean, name: string, shape: z.ZodType<T>): Document<T> | undefined {
    const file = this.read(target, name);
    return file === null ? undefined : { id: file.id, data: decoded(file, shape) };
  }
  get target() {
    check(this.#target, 'unsafe');
    return this.#target;
  }
  attach(where: Destination, init = false) {
    this.native.diagnoseAttach(this.lock, where.path, where.parent, init);
    const view = this.native.diagnoseInspect(this.lock, true);
    check(where.folder === view.id || (init && !where.folder && !view.names.length), 'changed');
    this.#target = { ...where, folder: view.id };
    return view.names;
  }
  stage(target: boolean): Stage {
    const stage = '.stage-' + nonce() + '.tmp';
    return { stage, identity: this.native.diagnoseReserve(this.lock, target, stage) };
  }
  probe() {
    const item = this.stage(true);
    try {
      this.native.diagnoseProbe(this.lock, item.stage, item.identity);
    } finally {
      this.remove(item.stage, item.identity);
    }
  }
  remove(name: string, id: string) {
    this.native.diagnoseRemove(this.lock, true, name, id);
  }
  confirm(target: boolean, name: string, id: string) {
    this.native.diagnoseConfirm(this.lock, target, name, id);
  }
  publish(target: boolean, name: string, prior: string, item: Stage, body: Buffer, limit?: Fence) {
    const operation = {
      target,
      name,
      prior,
      ...item,
      body,
      grant: this.#grant,
      ...(limit ?? fence(this.clock())),
    };
    try {
      this.native.diagnoseCommit(this.lock, operation);
    } catch (error) {
      // Accept an ambiguous reply only with proof of this exact durable object.
      try {
        const actual = this.read(target, name);
        check(actual?.id === item.identity && actual.body.equals(body), 'uncertain');
        this.confirm(target, name, item.identity);
      } catch {
        if (failure(error) === 'busy') throw error;
        throw new DiagnosticIssue('uncertain');
      }
    }
    if (!target && name === AUTHORITY) {
      this.#grant = item.identity;
      this.#damagedConsent = undefined;
      this.#consent = {
        id: item.identity,
        data: decoded({ id: item.identity, body, bytes: body.length }, consent),
      };
    }
    return item.identity;
  }
  control<T>(
    name: 'settings.json' | 'consent.json' | 'inventory.json',
    prior: string,
    value: T,
    shape: z.ZodType<T>,
    grant?: Grant,
  ) {
    check(!this.#damagedConsent || (name === AUTHORITY && !grant), 'withdrawn');
    const target = name === 'inventory.json';
    const body = encoded(shape.parse(value));
    if (name === AUTHORITY && grant === undefined) check(!consent.parse(value).active);
    check(body.length <= 512 * 1024, 'quota');
    const item = this.stage(target);
    try {
      const writeFence = () => {
        if (grant !== undefined) return fence(this.clock(), grant);
        if (name === AUTHORITY) {
          // Revocation writes only the inactive marker, even on a clock
          // step. It cannot extend or create a grant.
          return {
            earliest: 1,
            deadline: Number.MAX_SAFE_INTEGER,
            elapsedLimit: Number.MAX_SAFE_INTEGER,
          };
        }
        return undefined;
      };
      return this.publish(target, name, prior, item, body, writeFence());
    } catch (error) {
      try {
        if (this.read(target, item.stage, false)?.id === item.identity)
          this.native.diagnoseRemove(this.lock, target, item.stage, item.identity);
      } catch {
        /* Left in private custody. A later inventory accounts for it. */
      }
      throw error;
    }
  }
  log(name: string, prior: string, item: Stage, body: Buffer) {
    check(this.#limit, 'withdrawn');
    this.publish(true, name, prior, item, body, this.#limit);
  }
}

export function locked<T>(
  native: DiagnosticNative,
  path: string,
  create: boolean,
  action: (tx: Transaction) => T,
  reviewDamage = false,
): T {
  const token = native.diagnoseBegin(path, create);
  try {
    return action(new Transaction(native, token, reviewDamage));
  } finally {
    native.diagnoseEnd(token);
  }
}
