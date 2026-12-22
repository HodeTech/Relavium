import {
  DIAGNOSTIC_SITES,
  diagnosticLine,
  diagnosticFact,
  type DiagnosticFact,
} from '@relavium/shared';
import { CLI_VERSION } from '../version.js';
import { MAX_BATCH, MAX_EVENTS, noLoss, type Losses } from './schema.js';

interface Item {
  row: string;
  bytes: number;
  level: 'warn' | 'error' | 'fatal';
  at: number;
}
const LEVEL_BYTES = 1024;
const platform =
  process.platform === 'darwin' || process.platform === 'linux' || process.platform === 'win32'
    ? process.platform
    : 'other';
// Retain the narrow wire format and never include private build identifiers.
export function diagnosticProduct(version: string) {
  return version.replace(/^((?:\d{1,4}\.){2}\d{1,4})[-+].+$/u, '$1-dev');
}
const runtime = {
  version: 1,
  platform,
  node: Number.parseInt(process.versions.node, 10),
  product: diagnosticProduct(CLI_VERSION),
};

export interface Flight {
  rows: string[];
  lost: Losses;
}
/** Retain one immutable prefix across an ambiguous ACK. Pressure can
 * evict only unpublished warnings outside it. One slot is always reserved
 * for a fatal observation. No application object is ever retained. */
export class IncidentQueue {
  readonly lost = noLoss();
  readonly #items: Item[] = [];
  #order = 0;
  #bytes = 0;
  #flight: Flight | undefined;
  readonly #operations = new WeakMap<symbol, number>();
  readonly #streams = new WeakMap<object, number>();
  #stream = 0;
  #operation = 0;
  operation(key: symbol, recovery: boolean) {
    if (recovery && !this.#operations.has(key)) return;
    const id = this.#operations.get(key) ?? ++this.#operation;
    this.#operations.set(key, id);
    return id;
  }
  stream(key: object) {
    const id = this.#streams.get(key) ?? ++this.#stream;
    this.#streams.set(key, id);
    return id;
  }
  get length() {
    return this.#items.length;
  }
  get oldest() {
    return this.#items[0]?.at;
  }
  get pressure() {
    return this.length >= MAX_EVENTS * 0.75 || this.#bytes >= MAX_BATCH * 0.75;
  }
  add(input: DiagnosticFact, wall: number, at: number) {
    const order = ++this.#order;
    const fact = diagnosticFact(input);
    if (!fact) {
      this.lost.rejected++;
      return;
    }
    const row = diagnosticLine({
      ...runtime,
      order,
      utc: new Date(wall).toISOString().replace(/\.\d{3}Z$/u, 'Z'),
      ...fact,
    });
    if (!row) {
      this.lost.rejected++;
      return;
    }
    const level = DIAGNOSTIC_SITES[fact.site][0];
    const bytes = Buffer.byteLength(row) + 1;
    const reserve = level === 'fatal' ? 0 : 1;
    const fits = () =>
      this.length < MAX_EVENTS - reserve &&
      this.#bytes + bytes <= MAX_BATCH - reserve * LEVEL_BYTES;
    if (!fits() && level !== 'warn') {
      const pinned = this.#flight?.rows.length ?? 0;
      const index = this.#items.findIndex((item, i) => i >= pinned && item.level === 'warn');
      if (index >= 0) {
        const drop = this.#items.splice(index, 1)[0];
        if (drop) {
          this.#bytes -= drop.bytes;
          this.lost.warn++;
        }
      }
    }
    if (!fits()) {
      this.lost[level]++;
      return;
    }
    this.#items.push({ row, bytes, level, at });
    this.#bytes += bytes;
    return level;
  }
  begin() {
    if (!this.length) return;
    this.#flight ??= { rows: this.#items.map((item) => item.row), lost: { ...this.lost } };
    return this.#flight;
  }
  accept(value: Flight) {
    if (this.#flight !== value) return;
    for (const item of this.#items.splice(0, value.rows.length)) this.#bytes -= item.bytes;
    this.#flight = undefined;
  }
}
