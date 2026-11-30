const MAX_LINES = 5_000;
const MAX_DISTANCE = 2_000;
const MAX_WORK = 1_000_000;

export type InstructionLineDiff =
  | { readonly kind: 'unknown' }
  | {
      readonly kind: 'known';
      readonly lines: readonly string[];
      readonly added: readonly number[];
      readonly removed: number;
      readonly removedLines: readonly { readonly index: number; readonly text: string }[];
      readonly changed: number;
    };

function lines(text: string): string[] {
  if (text === '') return [];
  const parts = text.split('\n', MAX_LINES + 2);
  if (parts.at(-1) === '') parts.pop();
  return parts;
}

function stripLayout(line: string): string {
  let end = line.length;
  while (end > 0 && (line[end - 1] === '\t' || line[end - 1] === ' ')) end -= 1;
  return line.slice(0, end);
}

function previousDiagonal(distance: number, diagonal: number, previous: Int32Array): number {
  const offset = distance - 1;
  if (diagonal === -distance) return diagonal + 1;
  if (diagonal === distance) return diagonal - 1;
  return (previous[diagonal - 1 + offset] ?? -1) < (previous[diagonal + 1 + offset] ?? -1)
    ? diagonal + 1
    : diagonal - 1;
}

/** Bounded Myers frontier. The default drift limit stops a large unrelated rewrite early. */
function traceDifference(
  before: readonly string[],
  after: readonly string[],
  limit: number,
): readonly Int32Array[] | undefined {
  const trace: Int32Array[] = [];
  let previous = new Int32Array(1);
  let work = 0;
  for (let distance = 0; distance <= limit; distance += 1) {
    const reach = new Int32Array(distance * 2 + 1);
    trace.push(reach);
    for (let diagonal = -distance; diagonal <= distance; diagonal += 2) {
      if (++work > MAX_WORK) return undefined;
      const prior = previousDiagonal(distance, diagonal, previous);
      let x = distance === 0 ? 0 : (previous[prior + distance - 1] ?? 0);
      if (distance !== 0 && prior < diagonal) x += 1;
      let y = x - diagonal;
      while (x < before.length && y < after.length && before[x] === after[y]) {
        if (++work > MAX_WORK) return undefined;
        x += 1;
        y += 1;
      }
      reach[diagonal + distance] = x;
      if (x >= before.length && y >= after.length) return trace;
    }
    previous = reach;
  }
  return undefined;
}

function changes(
  trace: readonly Int32Array[],
  before: number,
  after: number,
): { readonly added: number[]; readonly removed: number[] } {
  let x = before;
  let y = after;
  const removed: number[] = [];
  const added: number[] = [];
  for (let distance = trace.length - 1; distance > 0; distance -= 1) {
    const previous = trace[distance - 1];
    if (previous === undefined) throw new Error('Incomplete instruction diff');
    const prior = previousDiagonal(distance, x - y, previous);
    const previousX = previous[prior + distance - 1] ?? 0;
    const previousY = previousX - prior;
    const unchanged = Math.min(x - previousX, y - previousY);
    x -= unchanged;
    y -= unchanged;
    if (x === previousX) added.push(y - 1);
    else removed.push(x - 1);
    x = previousX;
    y = previousY;
  }
  return { added: added.reverse(), removed: removed.reverse() };
}

/** Input is normalized LF text. Match layout whitespace but retain the raw added lines for risk signals. */
export function diffInstructionLines(
  before: string,
  current: string,
  driftLimit: number,
): InstructionLineDiff {
  const original = lines(before);
  const old = original.map(stripLayout);
  const raw = lines(current);
  if (old.length > MAX_LINES || raw.length > MAX_LINES) return { kind: 'unknown' };
  const next = raw.map(stripLayout);
  let start = 0;
  while (start < old.length && start < next.length && old[start] === next[start]) start += 1;
  let oldEnd = old.length;
  let nextEnd = next.length;
  while (oldEnd > start && nextEnd > start && old[oldEnd - 1] === next[nextEnd - 1]) {
    oldEnd -= 1;
    nextEnd -= 1;
  }
  const deleted = oldEnd - start;
  const inserted = nextEnd - start;
  const limit = Math.min(MAX_DISTANCE, driftLimit * 2);
  if (Math.abs(deleted - inserted) > limit) return { kind: 'unknown' };
  const trace = traceDifference(old.slice(start, oldEnd), next.slice(start, nextEnd), limit);
  if (trace === undefined) return { kind: 'unknown' };
  const { added, removed } = changes(trace, deleted, inserted);
  return {
    kind: 'known',
    lines: raw,
    added: added.map((index) => index + start),
    removed: removed.length,
    removedLines: removed.map((index) => ({
      index: index + start,
      text: original[index + start] ?? '',
    })),
    changed: Math.max(added.length, removed.length),
  };
}
