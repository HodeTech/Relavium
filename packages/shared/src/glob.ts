import { foldPathComponent } from './fs-path-component.js';

export type GlobError =
  | 'length'
  | 'char'
  | 'negation'
  | 'leading_slash'
  | 'segment'
  | 'double_star'
  | 'brace'
  | 'expansions';

export type CompiledGlob =
  | {
      readonly ok: true;
      readonly alternatives: readonly (readonly string[])[];
      readonly fold: (segment: string) => string;
    }
  | { readonly ok: false; readonly error: GlobError };

function expandBraces(pattern: string): readonly string[] | GlobError {
  let alternatives = [''];
  let cursor = 0;
  for (;;) {
    const start = pattern.indexOf('{', cursor);
    const end = pattern.indexOf('}', cursor);
    if (start < 0) {
      if (end >= 0) return 'brace';
      const tail = pattern.slice(cursor);
      return alternatives.map((prefix) => prefix + tail);
    }
    if (end < start) return 'brace';
    const literal = pattern.slice(cursor, start);
    const choices = pattern.slice(start + 1, end).split(',');
    if (
      choices.length < 2 ||
      choices.length > 8 ||
      choices.some((choice) => choice === '' || /[{}/]|\.\./u.test(choice))
    )
      return 'brace';
    if (alternatives.length * choices.length > 16) return 'expansions';
    alternatives = alternatives.flatMap((prefix) =>
      choices.map((choice) => prefix + literal + choice),
    );
    cursor = end + 1;
  }
}

/** Compile the bounded, slash-separated rule grammar from ADR-0152. */
export function compileGlob(
  raw: string,
  fold: (segment: string) => string = foldPathComponent,
): CompiledGlob {
  if (raw === '' || raw.length > 512 || Array.from(raw).length > 256)
    return { ok: false, error: 'length' };
  const pattern = raw.startsWith('./') ? raw.slice(2) : raw;
  if (pattern.startsWith('!')) return { ok: false, error: 'negation' };
  if (pattern.startsWith('/')) return { ok: false, error: 'leading_slash' };
  if (/[\\:[\]\p{Cc}\p{Cf}]|[?*+@!]\(/u.test(pattern)) return { ok: false, error: 'char' };
  const expanded = expandBraces(pattern.endsWith('/') ? pattern + '**' : pattern);
  if (typeof expanded === 'string') return { ok: false, error: expanded };

  const alternatives: string[][] = [];
  for (const alternative of expanded) {
    const rawSegments = alternative.split('/');
    const segments = rawSegments.map(fold);
    if (
      rawSegments.some((segment) => segment === '.' || segment === '..') ||
      segments.some((segment) => segment === '' || segment === '.' || segment === '..')
    )
      return { ok: false, error: 'segment' };
    if (segments.some((segment) => segment !== '**' && segment.includes('**')))
      return { ok: false, error: 'double_star' };
    if (segments.length === 1 && segments[0] !== '**') segments.unshift('**');
    if (segments.at(-1) === '**') segments.push('*');
    alternatives.push(segments);
  }
  return { ok: true, alternatives, fold };
}

function matchSegment(pattern: string, path: string, meter?: () => void): boolean {
  const tokens = Array.from(pattern);
  const chars = Array.from(path);
  let token = 0;
  let at = 0;
  let star = -1;
  let resume = 0;
  while (at < chars.length) {
    meter?.();
    const next = tokens[token];
    if (next === '*') {
      star = token++;
      resume = at;
    } else if (next === '?' || next === chars[at]) {
      token++;
      at++;
    } else if (star < 0) {
      return false;
    } else {
      token = star + 1;
      at = ++resume;
    }
  }
  return tokens.slice(token).every((rest) => rest === '*');
}

function matchSegments(
  pattern: readonly string[],
  path: readonly string[],
  meter?: () => void,
): boolean {
  let segment = 0;
  let at = 0;
  let star = -1;
  let resume = 0;
  while (at < path.length) {
    meter?.();
    const next = pattern[segment];
    const name = path[at];
    if (next === '**') {
      star = segment++;
      resume = at;
    } else if (next !== undefined && name !== undefined && matchSegment(next, name, meter)) {
      segment++;
      at++;
    } else if (star < 0) {
      return false;
    } else {
      segment = star + 1;
      at = ++resume;
    }
  }
  return pattern.slice(segment).every((rest) => rest === '**');
}

/** Match a checked relative path. The caller can stop aggregate work through the shared touch meter. */
export function matchGlob(
  glob: Extract<CompiledGlob, { readonly ok: true }>,
  relativePath: string,
  meter?: () => void,
): boolean {
  const path = relativePath.split('/').map(glob.fold);
  if (path.some((segment) => segment === '' || segment === '.' || segment === '..')) return false;
  return glob.alternatives.some((alternative) => matchSegments(alternative, path, meter));
}
