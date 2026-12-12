import { RelaviumError } from '@relavium/shared/relavium-error';

export class CatalogWireError extends RelaviumError {
  override readonly name = 'CatalogWireError';
}

export function wireCheck(condition: unknown, message: string): asserts condition {
  if (!condition) throw new CatalogWireError(message);
}

interface WireItemBudget {
  readonly maxItems: number;
}

export interface WireValueRules {
  readonly maxBytes?: number;
  readonly maxItems?: number;
  readonly itemBudget?: WireItemBudget;
  readonly kind?: '{' | '[' | '"';
  readonly integer?: true;
  readonly closed?: true;
  readonly members?: Readonly<Record<string, WireValueRules>>;
  readonly items?: WireValueRules;
}

export function integerMembers(
  ...fields: readonly string[]
): Readonly<Record<string, WireValueRules>> {
  const integer: WireValueRules = { integer: true };
  return Object.fromEntries(fields.map((field) => [field, integer]));
}

/** Check depth and decoded member identity before native parsing materializes the value. */
export function parseWireJson(
  bytes: Uint8Array,
  maxBytes: number,
  rules?: WireValueRules,
  signal?: AbortSignal,
): unknown {
  wireCheck(bytes.length <= maxBytes, 'JSON too large');
  let source: string;
  try {
    source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch (cause) {
    throw new CatalogWireError('Invalid JSON encoding', { cause });
  }
  const whitespace = /[ \t\r\n]*/y;
  const literal = /(?:true|false|null|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)/y;
  // JSON strings must escape U+0000 through U+001F.
  // eslint-disable-next-line no-control-regex
  const textRun = /[^"\\\x00-\x1f]+/y;
  const escape = /\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4})/y;
  signal?.throwIfAborted();
  let lastAbortCheck = 0;
  let offset = 0;
  let charLimit = source.length;
  const counts = new Map<WireItemBudget, number>();

  function advance(next: number): void {
    wireCheck(next <= charLimit, 'Embedded JSON value too large');
    offset = next;
    if (offset - lastAbortCheck >= 16_384) {
      signal?.throwIfAborted();
      lastAbortCheck = offset;
    }
  }

  function consume(pattern: RegExp): string | undefined {
    pattern.lastIndex = offset;
    const match = pattern.exec(source);
    if (match === null) return undefined;
    advance(pattern.lastIndex);
    return match[0];
  }

  function consumeChar(expected: string): boolean {
    consume(whitespace);
    if (source[offset] !== expected) return false;
    advance(offset + 1);
    return true;
  }

  function consumeString(): string | undefined {
    if (source[offset] !== '"') return undefined;
    const start = offset;
    advance(offset + 1);
    while (!consumeCharInString()) {
      if (consume(textRun) !== undefined) continue;
      wireCheck(consume(escape) !== undefined, 'Invalid JSON string');
    }
    return source.slice(start, offset);
  }

  function consumeCharInString(): boolean {
    if (source[offset] !== '"') return false;
    advance(offset + 1);
    return true;
  }

  function value(depth: number, shape?: WireValueRules): void {
    consume(whitespace);
    const start = offset;
    const enclosingLimit = charLimit;
    if (shape?.maxBytes !== undefined) charLimit = Math.min(charLimit, start + shape.maxBytes);
    if (shape?.kind !== undefined) {
      wireCheck(source[offset] === shape.kind, 'Unexpected JSON value type');
    }
    if (shape?.integer === true) {
      const atom = consume(literal);
      wireCheck(
        atom !== undefined && /^[1-9][0-9]*$/u.test(atom) && Number.isSafeInteger(Number(atom)),
        'Invalid wire integer',
      );
    } else {
      scanValue(depth, shape);
    }
    if (shape?.maxBytes !== undefined) {
      wireCheck(
        Buffer.byteLength(source.slice(start, offset)) <= shape.maxBytes,
        'Embedded JSON value too large',
      );
      charLimit = enclosingLimit;
    }
  }

  function scanValue(depth: number, shape?: WireValueRules): void {
    if (consumeChar('{')) {
      wireCheck(depth < 32, 'JSON nested too deeply');
      const keys = new Set<string>();
      if (consumeChar('}')) return;
      do {
        consume(whitespace);
        const token = consumeString();
        wireCheck(token !== undefined, 'Invalid JSON object key');
        const key: unknown = JSON.parse(token);
        wireCheck(typeof key === 'string' && !keys.has(key), 'Duplicate JSON key');
        keys.add(key);
        wireCheck(consumeChar(':'), 'Invalid JSON object value');
        const members = shape?.members;
        const member =
          members !== undefined && Object.hasOwn(members, key) ? members[key] : undefined;
        wireCheck(shape?.closed !== true || member !== undefined, 'Unexpected JSON object fields');
        value(depth + 1, member);
      } while (consumeChar(','));
      wireCheck(consumeChar('}'), 'Invalid JSON object');
      return;
    }
    if (consumeChar('[')) {
      wireCheck(depth < 32, 'JSON nested too deeply');
      if (consumeChar(']')) return;
      let items = 0;
      const budget = shape?.itemBudget;
      do {
        items += 1;
        wireCheck(
          shape?.maxItems === undefined || items <= shape.maxItems,
          'Invalid JSON record list length',
        );
        if (budget !== undefined) {
          const count = (counts.get(budget) ?? 0) + 1;
          wireCheck(count <= budget.maxItems, 'Combined JSON record list limit exceeded');
          counts.set(budget, count);
        }
        value(depth + 1, shape?.items);
      } while (consumeChar(','));
      wireCheck(consumeChar(']'), 'Invalid JSON array');
      return;
    }
    const text = consumeString();
    if (text !== undefined) return;
    const atom = consume(literal);
    wireCheck(atom !== undefined, 'Invalid JSON value');
    if (atom !== 'true' && atom !== 'false' && atom !== 'null') {
      wireCheck(Number.isFinite(Number(atom)), 'Invalid JSON number');
    }
  }

  value(0, rules);
  consume(whitespace);
  wireCheck(offset === source.length, 'Trailing JSON data');
  const parsed: unknown = JSON.parse(source);
  return parsed;
}

export function decodeBase64(value: unknown, maxBytes: number): Buffer {
  wireCheck(
    typeof value === 'string' &&
      value.length <= 4 * Math.ceil(maxBytes / 3) &&
      /^(?:[A-Za-z0-9+/]*|[A-Za-z0-9_-]*)(?:={1,2})?$/u.test(value),
    'Invalid base64 encoding',
  );
  const bytes = Buffer.from(value, 'base64');
  const standard = bytes.toString('base64');
  const normalized = value.replaceAll('-', '+').replaceAll('_', '/');
  wireCheck(
    bytes.length <= maxBytes &&
      (normalized === standard || normalized === standard.replace(/=+$/u, '')),
    'Invalid base64 length or padding',
  );
  return bytes;
}
