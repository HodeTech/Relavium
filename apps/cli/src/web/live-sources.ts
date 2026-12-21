import { randomUUID } from 'node:crypto';
import { extractChatHttpAuthority } from '@relavium/shared';
import { formatDateTime } from '../render/notation.js';
import type { SearchOutcome } from './keyed-transport.js';
import type { PageEvidence } from './page-evidence.js';

export type KeyedSearchStatus = SearchOutcome | 'not-sent';

export type GuidedSearchStatus =
  | 'Server text'
  | 'No usable response'
  | 'Search service error'
  | 'Empty response'
  | 'Response could not be displayed safely'
  | 'Unsupported response format'
  | 'Rate limited'
  | 'Query may have been sent';

interface Observation {
  readonly guidedSearch?: GuidedSearchStatus;
  readonly keyedSearch?: KeyedSearchStatus;
  readonly id: string;
  readonly kind: 'Search hit' | 'Server text' | 'Page read' | 'Page attempt' | 'Search attempt';
  readonly title: string;
  readonly url?: string;
  readonly text: string;
  readonly retrieved: string;
  readonly excerpt: boolean;
}

interface Entry extends Observation {
  readonly webLimit?: 'page' | 'search';
  readonly call: string;
  readonly turn: number;
  readonly outcome: string;
}

// Translate only the view. Keep recorded outcomes and the live source byte budget intact.
function sourceLabel(item: Entry): string {
  return item.kind === 'Server text' ? 'Search response' : item.kind;
}

function outcomeLabel(item: Entry): string {
  if (item.guidedSearch !== 'Server text') return item.outcome;
  return (
    'Exa MCP returned text. This search did not open any pages.' +
    (item.excerpt ? ' Response shortened.' : '') +
    (item.webLimit === 'search' ? ' Search limit reached.' : '')
  );
}

function destination(source: Observation) {
  // Structured hits have already passed searchDestination. GET removes
  // only the fragment from that canonical value.
  return source.kind === 'Search hit' ? source.url?.split('#', 1)[0] : source.url;
}

function relatedEntries(a: Entry, b: Entry) {
  return a.turn === b.turn || (!!a.url && destination(a) === destination(b));
}

/** Only host observations enter this generation. The store keeps no
 * requests or model citations. No persistent reader or refetch path. */
export function liveSources() {
  const prefix = 'K' + randomUUID().replaceAll('-', '').slice(0, 16);
  const entries: Entry[] = [];
  const listeners = new Set<(expired: ReadonlySet<string>) => void>();
  const expire = (calls: Set<string>) => {
    if (!calls.size) return;
    for (const listener of listeners) {
      try {
        listener(new Set(calls));
      } catch {
        // A retired view cannot change a completed send or prevent other views from clearing.
      }
    }
  };
  let next = 0,
    turn = 0,
    bytes = 0;
  let closed = false;
  const size = (item: Entry) => Buffer.byteLength(JSON.stringify(item));
  // A search and all its hits share one details row. Remove the
  // complete group whether the source budget or the row limit wins.
  const retire = (call: string, expired: Set<string>) => {
    for (let i = entries.length - 1; i >= 0; i--) {
      const item = entries[i];
      if (!item || item.call !== call) continue;
      entries.splice(i, 1);
      bytes -= size(item);
      expired.add(call);
      for (const other of entries) if (relatedEntries(item, other)) expired.add(other.call);
    }
  };
  const record = (
    call: string | undefined,
    outcome: string,
    item: Observation,
    webLimit?: Entry['webLimit'],
  ) => {
    if (closed || !call || call.length > 1024) return;
    const entry = { ...item, call, turn, outcome, ...(webLimit ? { webLimit } : {}) };
    const length = size(entry);
    if (length > 128 * 1024) return;
    entries.push(entry);
    bytes += length;
    const expired = new Set<string>();
    while (bytes > 128 * 1024 || entries.length > 32) {
      const first = entries[0];
      if (!first) break;
      retire(first.call, expired);
    }
    expire(expired);
  };
  const identifier = () => prefix + '.' + String(++next);
  return {
    identifier,
    begin() {
      turn++;
    },
    onExpiry(listener: (expired: ReadonlySet<string>) => void) {
      if (!closed) listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    discard(call: string) {
      const expired = new Set<string>();
      retire(call, expired);
      expire(expired);
    },
    clear() {
      closed = true;
      const expired = new Set(entries.map((item) => item.call));
      entries.length = 0;
      bytes = 0;
      expire(expired);
      listeners.clear();
    },
    page(
      call: string | undefined,
      outcome: string,
      attempt: { url: string; id: string },
      read?: PageEvidence,
      limitReached = false,
    ) {
      record(
        call,
        outcome,
        read ?? {
          ...attempt,
          kind: 'Page attempt',
          title: '',
          text: '',
          retrieved: new Date().toISOString(),
          excerpt: false,
        },
        limitReached ? 'page' : undefined,
      );
    },
    search(
      call: string | undefined,
      outcome: string,
      hits: readonly { id: string; url: string; title: string; snippet: string | null }[],
      cut: boolean,
      keyedSearch?: KeyedSearchStatus,
      limitReached = false,
    ) {
      const retrieved = new Date().toISOString();
      if (!hits.length)
        record(
          call,
          outcome,
          {
            id: identifier(),
            ...(keyedSearch ? { keyedSearch } : {}),
            kind: 'Search attempt',
            title: 'Exa API',
            text: '',
            retrieved,
            excerpt: false,
          },
          limitReached ? 'search' : undefined,
        );
      for (const hit of hits)
        record(
          call,
          outcome,
          {
            id: hit.id,
            title: hit.title,
            url: hit.url,
            text: hit.snippet ?? '',
            ...(keyedSearch ? { keyedSearch } : {}),
            kind: 'Search hit',
            excerpt: cut,
            retrieved,
          },
          limitReached ? 'search' : undefined,
        );
    },
    guided(
      call: string | undefined,
      outcome: string,
      text: string,
      cut: boolean,
      limitReached = false,
      guidedSearch?: Observation['guidedSearch'],
    ) {
      record(
        call,
        outcome,
        {
          id: identifier(),
          ...(guidedSearch ? { guidedSearch } : {}),
          kind: text ? 'Server text' : 'Search attempt',
          title: 'Exa MCP',
          text,
          retrieved: new Date().toISOString(),
          excerpt: cut,
        },
        limitReached ? 'search' : undefined,
      );
    },
    hosts() {
      const names = new Set<string>();
      for (const row of entries)
        if (row.kind === 'Search hit' && row.url) {
          const name = extractChatHttpAuthority(row.url)?.host;
          if (name) names.add(name);
        }
      return [...names];
    },
    related(call: string, changed: string) {
      const own = entries.filter((entry) => entry.call === call);
      return entries.some(
        (entry) => entry.call === changed && own.some((item) => relatedEntries(item, entry)),
      );
    },
    display(call: string) {
      const item = entries.find((entry) => entry.call === call);
      if (!item) return undefined;
      const target =
        item.kind === 'Page read'
          ? item.excerpt
            ? 'Page excerpt'
            : 'Page read'
          : item.kind === 'Page attempt'
            ? 'Page attempt'
            : undefined;
      // Point to the numeric suffix of a live citation without showing
      // the destination or any text from the page.
      const ordinal = Number(item.id.slice(prefix.length + 1));
      const suffix =
        Number.isSafeInteger(ordinal) &&
        ordinal > 0 &&
        ordinal <= next &&
        item.id === prefix + '.' + String(ordinal)
          ? ' #' + String(ordinal)
          : '';
      return {
        hadSources: true as const,
        ...(item.guidedSearch === 'Server text' ? { expiredSummary: outcomeLabel(item) } : {}),
        ...(item.webLimit ? { webLimit: item.webLimit } : {}),
        ...(item.kind === 'Page read' && item.excerpt ? { pageExcerpt: true as const } : {}),
        ...(item.guidedSearch ? { guidedSearch: item.guidedSearch } : {}),
        ...(item.keyedSearch ? { keyedSearch: item.keyedSearch } : {}),
        ...(target ? { target: target + suffix } : {}),
      };
    },
    details(call: string) {
      const own = entries.filter((entry) => entry.call === call);
      const group = own[0]?.turn;
      if (!group) return [];
      const inTurn = entries.filter((entry) => entry.turn === group);
      const label = (item: Entry) =>
        item.id +
        ' · ' +
        sourceLabel(item) +
        (item.excerpt ? ' · Excerpt' : '') +
        (item.title ? ' · ' + item.title : '');
      const fields = [
        {
          name: 'Sources for this turn',
          value: inTurn
            .map((item) => item.id + ' · ' + sourceLabel(item) + (item.excerpt ? ' · Excerpt' : ''))
            .join('\n'),
        },
      ];
      const first = own[0];
      if (first) {
        fields.push({ name: 'Outcome', value: outcomeLabel(first) });
        if (
          (first.guidedSearch &&
            first.guidedSearch !== 'Server text' &&
            first.guidedSearch !== 'Query may have been sent') ||
          first.keyedSearch === 'throttle' ||
          first.webLimit === 'search'
        ) {
          fields.push({
            name: 'Next steps',
            value:
              'Continue locally, ask to read a known URL if eligible, or change /settings web between turns. No search will repeat.',
          });
        }
      }
      for (const item of own) {
        const matching = entries.filter(
          (other) =>
            item.url &&
            destination(item) === destination(other) &&
            ((item.kind === 'Search hit' && other.kind === 'Page read') ||
              (item.kind === 'Page read' && other.kind === 'Search hit')),
        );
        fields.push({ name: sourceLabel(item), value: label(item) });
        if (item.url)
          fields.push({
            name: item.kind === 'Search hit' ? 'Suggested URL' : 'Requested URL',
            value: item.url,
          });
        if (matching.length)
          fields.push({
            name: 'Same destination',
            value: matching.map((row) => row.id + ' · ' + row.kind).join(', '),
          });
        fields.push({
          name: 'Observed',
          value: formatDateTime(item.retrieved) + ' · Publication date unknown',
        });
        if (item.text)
          fields.push({
            name:
              item.kind === 'Page read'
                ? 'Page text'
                : item.kind === 'Server text'
                  ? 'Unverified search response'
                  : 'Search snippet',
            value: item.text,
          });
      }
      // The reader masks and searches each complete value. Splitting
      // at the tool preview limit would cut a line or identifier in two.
      return fields;
    },
  };
}
export type LiveSources = ReturnType<typeof liveSources>;
