import { describe, expect, it } from 'vitest';
import { buildServerToolDefs } from '@relavium/mcp';
import { guidedEvidence, keyedEvidence, searchDestination } from './search-evidence.js';
import { prepareGuidedQuery, prepareKeyedQuery } from './search-request.js';
import { createWebTurns, searchReadiness, type SearchFacts } from './web-turn.js';

describe('public search request', () => {
  const query = '  İstanbul 🐈  ';
  const parse = (value: unknown) => value;
  it('validates the expanded phrase with the actual compiled parser', () => {
    const { admitted } = buildServerToolDefs('guide', [
      {
        name: 'web_search_exa',
        inputSchema: {
          type: 'object',
          additionalProperties: false,
          required: ['query', 'objective'],
          properties: {
            query: { type: 'string' },
            objective: { type: 'string' },
            numResults: { type: 'integer' },
          },
        },
      },
    ]);
    const [def] = admitted.keys();
    if (!def) throw new Error('missing compiler');
    const accepted = prepareGuidedQuery({ query }, (value) => def.parseArgs(value));
    expect(accepted).toEqual({ query, objective: query, numResults: 5 });
    expect(Object.isFrozen(accepted)).toBe(true);
    expect(
      prepareGuidedQuery({ query }, () => ({ ...accepted, objective: 'different' })),
    ).toBeUndefined();
    expect(
      prepareGuidedQuery({ query }, () => {
        throw new Error('refused');
      }),
    ).toBeUndefined();
    for (const extra of [
      { maxResults: 5 },
      { objective: query },
      { numResults: 5 },
      { anything: null },
    ])
      expect(prepareGuidedQuery({ query, ...extra }, parse)).toBeUndefined();
  });
  it.each([
    '',
    '   ',
    '\n',
    '\u202ehidden',
    '\ud800',
    '\u200b',
    'Bearer private-phrase-01234567890',
    '𐍈'.repeat(601),
    'word '.repeat(76),
  ])('refuses a non-public or oversized phrase %#', (query) => {
    expect(prepareGuidedQuery({ query }, parse)).toBeUndefined();
    expect(prepareKeyedQuery({ query })).toBeUndefined();
  });
  it('uses the fixed query mode and accepts only the bounded count', () => {
    const keyed = prepareKeyedQuery({ query });
    expect(keyed).toEqual({ query, numResults: 5, type: 'auto', contents: { highlights: true } });
    expect(Object.isFrozen(keyed?.contents)).toBe(true);
    expect(prepareKeyedQuery({ query: '𐍈'.repeat(600), maxResults: 10 })).toBeDefined();
    expect(prepareKeyedQuery({ query: 'word '.repeat(75) })).toBeDefined();
    for (const maxResults of [0, 1.5, 11, null, '1'])
      expect(prepareKeyedQuery({ query, maxResults })).toBeUndefined();
    expect(prepareKeyedQuery({ query, endpoint: 'https://example.org/' })).toBeUndefined();
  });
});

describe('root chat Web allowance', () => {
  it('has no Web count ceiling by default and never releases a busy slot early', () => {
    const turn = createWebTurns().begin();
    for (let i = 0; i < 10; i++)
      for (const kind of ['search', 'page'] as const) {
        const reservation = turn.reserve(kind);
        expect(reservation?.admit()).toBe(true);
        expect(reservation?.exhausted()).toBe(false);
        expect(turn.status(kind)).toBe('busy');
        reservation?.release();
        expect(turn.status(kind)).toBe('available');
      }
  });
  it('keeps a one-search cap independent of unlimited pages', () => {
    const turn = createWebTurns({ web_searches_per_turn: 1 }).begin();
    const search = turn.reserve('search');
    expect(search?.admit()).toBe(true);
    expect(search?.exhausted()).toBe(true);
    search?.release();
    expect(turn.status('search')).toBe('limit');
    expect(turn.reserve('search')).toBeUndefined();
    expect(turn.status('page')).toBe('available');
  });
  it('counts admitted attempts once, keeps cancellation free, and separates turns', () => {
    const chat = createWebTurns({ web_searches_per_turn: 3, web_page_reads_per_turn: 5 });
    const turn = chat.begin();
    const cancelled = turn.reserve('search');
    expect(turn.reserve('page')).toBeUndefined();
    cancelled?.release();
    for (let i = 0; i < 3; i++) {
      const reservation = turn.reserve('search');
      cancelled?.release();
      expect(turn.status('page')).toBe('busy');
      expect(reservation?.admit()).toBe(true);
      expect(reservation?.admit()).toBe(false);
      reservation?.release();
    }
    expect(turn.status('search')).toBe('limit');
    for (let i = 0; i < 5; i++) {
      const reservation = turn.reserve('page');
      expect(reservation?.admit()).toBe(true);
      reservation?.release();
    }
    expect(turn.status('page')).toBe('limit');
    const later = chat.begin();
    const stale = later.reserve('search');
    const next = chat.begin();
    expect(next.reserve('search')).toBeUndefined();
    expect(stale?.admit()).toBe(false);
    stale?.release();
    expect(next.status('search')).toBe('available');
    chat.invalidate();
    expect(next.status('search')).toBe('expired');
  });
  const facts: SearchFacts = {
    choice: { route: 'exa-mcp', id: 'mcp_exa_web_search_exa', approvedInAuto: true },
    mode: 'ask',
    authored: false,
    granted: true,
    qualified: true,
    recipientsCurrent: true,
    toolModel: true,
    inRegistry: true,
    autoAccepted: true,
    automaticDelivery: false,
    interactive: true,
    allowance: 'available',
  };
  const cases: readonly [Partial<SearchFacts>, string][] = [
    [{}, 'ready'],
    [{ mode: 'accept-edits' }, 'ready'],
    [{ mode: 'plan' }, 'plan'],
    [{ mode: 'auto' }, 'ready'],
    [{ mode: 'auto', autoAccepted: false }, 'auto-blocked'],
    [{ mode: 'auto', automaticDelivery: true }, 'auto-blocked'],
    [
      { mode: 'auto', choice: { route: 'exa-mcp', id: 'tool', approvedInAuto: false } },
      'auto-blocked',
    ],
    [{ choice: 'off' }, 'off'],
    [{ choice: 'review' }, 'review'],
    [{ authored: true }, 'not-granted'],
    [{ granted: false }, 'not-granted'],
    [{ qualified: false }, 'unavailable'],
    [{ interactive: false }, 'unavailable'],
    [{ toolModel: false }, 'model'],
    [{ recipientsCurrent: false }, 'review'],
    [{ inRegistry: false }, 'refresh'],
    [{ allowance: 'limit' }, 'limit'],
    [{ allowance: 'busy' }, 'busy'],
    [{ allowance: 'expired' }, 'expired'],
  ];
  it.each(cases)('projects exactly one state for %j', (change, expected) => {
    expect(searchReadiness({ ...facts, ...change }).state).toBe(expected);
  });
  it('keeps an authored agent on the keyed definition', () => {
    expect(searchReadiness({ ...facts, authored: true, choice: { route: 'exa-api' } })).toEqual({
      state: 'ready',
      route: 'exa-api',
      id: 'web_search',
    });
  });
});

describe('bounded search evidence', () => {
  const id = (i: number) => 'K7.' + (i + 1);
  const size = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
  const long = 'Atlas "\t🌊\\'.repeat(3000);
  it('distributes space across complete links, even with escapes and a long first passage', () => {
    const text = Array.from(
      { length: 5 },
      (_, i) =>
        'Title: Guide ' +
        i +
        '\nURL: https://docs.example/' +
        i +
        '\nText: excerpt-' +
        i +
        ' ' +
        (i === 0 ? long : long.slice(0, 360)),
    ).join('\n');
    const result = guidedEvidence(text);
    expect(result?.kind).toBe('Unverified server text');
    expect(result?.truncated).toBe(true);
    expect(size(result)).toBeLessThanOrEqual(8192);
    expect(result?.text).not.toMatch(/\p{Cs}/u);
    for (let i = 0; i < 5; i++)
      expect(result?.text).toContain('https://docs.example/' + i + '\nText: excerpt-' + i);
    expect(result).not.toHaveProperty('results');
  });
  it.each(['Text:  ', 'Highlights:\n '])(
    'retains an indented passage without word spaces and the next link (%#)',
    (label) => {
      const result = guidedEvidence(
        'Title: Guide\nURL: https://docs.example/a\n' +
          label +
          '公開情報の検索'.repeat(2500) +
          '\nTitle: Next\nURL: https://docs.example/b\nText: next',
      );
      expect(result?.kind).toBe('Unverified server text');
      expect(result?.truncated).toBe(true);
      expect(result?.text).toContain('https://docs.example/a');
      expect(result?.text).toContain('公開情報の検索');
      expect(result?.text).toContain('https://docs.example/b\nText: next');
      expect(size(result)).toBeLessThanOrEqual(8192);
    },
  );
  it.each(['Text:' + ' '.repeat(1700), 'Highlights:\n' + ' '.repeat(1700), 'Highlights:\n- '])(
    'reserves room for the actual passages after leading whitespace or a bullet (%#)',
    (prefix) => {
      const text = Array.from(
        { length: 5 },
        (_, i) =>
          'Title: Guide\nURL: https://docs.example/' +
          i +
          '\n' +
          prefix +
          '公開情報の検索'.repeat(2500),
      ).join('\n');
      const result = guidedEvidence(text);
      expect(result?.kind).toBe('Unverified server text');
      expect(result?.truncated).toBe(true);
      expect(size(result)).toBeLessThanOrEqual(8192);
      for (let i = 0; i < 5; i++) {
        const block = result?.text.split('Title: Guide')[i + 1];
        expect(block).toContain('https://docs.example/' + i);
        expect(block).toContain('公開情報の検索');
      }
    },
  );
  it('preserves later destinations with published dates, authors and highlights', () => {
    const text = Array.from(
      { length: 5 },
      (_, i) =>
        'Title: Guide ' +
        i +
        '\nURL: https://docs.example/' +
        i +
        '\nPublished: 2026-12-01\nAuthor: Team\nHighlights:\npassage-' +
        i +
        ' ' +
        (i === 0 ? long : 'end'),
    ).join('\n\n');
    const result = guidedEvidence(text);
    expect(result?.kind).toBe('Unverified server text');
    expect(result?.truncated).toBe(true);
    expect(size(result)).toBeLessThanOrEqual(8192);
    for (let i = 0; i < 5; i++) {
      expect(result?.text).toContain(
        'URL: https://docs.example/' + i + '\nPublished: 2026-12-01\nAuthor: Team\nHighlights:',
      );
      expect(result?.text).toContain('passage-' + i);
    }
  });
  it.each([
    'Published: 2020\nPublished: 2024',
    'Author: Team\nPublished: 2024',
    'Author: ' + 'a'.repeat(301),
    'Other: not a field',
  ])('leaves unknown or ambiguous headers in one excerpt (%#)', (fields) => {
    const result = guidedEvidence(
      'Title: Guide\nURL: https://docs.example/a\n' +
        fields +
        '\nHighlights:\n' +
        long +
        '\nTitle: Last\nURL: https://docs.example/b\nHighlights:\nlast',
    );
    expect(result?.kind).toBe('Unverified server text');
    expect(result?.truncated).toBe(true);
    expect(result?.text).not.toContain('docs.example/b');
    expect(size(result)).toBeLessThanOrEqual(8192);
  });
  it('keeps ambiguous text a single observation with no partial link or inferred count', () => {
    const result = guidedEvidence(
      'Title: A\nURL: https://docs.example/a\nText: A\nURL: https://docs.example/' +
        'abc/'.repeat(3000),
    );
    expect(result?.truncated).toBe(true);
    expect(result?.text).not.toContain('abc/');
    expect(result?.text).toContain('https://docs.example/a');
    expect(guidedEvidence('no results')).toEqual(
      expect.objectContaining({ text: 'no results', truncated: false }),
    );
    expect(guidedEvidence('')).toBeUndefined();
    expect(guidedEvidence(long.repeat(90))).toBeUndefined();
  });
  it.each([
    'http://docs.example/',
    'https://127.0.0.1/',
    'https://docs.example/?token=private',
    'https://docs.example/%0A',
    'https://me@docs.example/',
    'https://docs.example/%ZZ',
  ])('drops an unusable destination %#', (url) => expect(searchDestination(url)).toBeUndefined());
  it.each([
    'https://docs.example#guide',
    'https://docs.example?q=Atlas',
    'https://docs.example:443/guide',
    'https://Docs.example/guide',
    'https://docs.example/İstanbul',
  ])('keeps a fitting destination after URL serialization %s', (url) => {
    expect(searchDestination(url)).toBe(new URL(url).href);
    const text =
      'Title: One\nURL: https://docs.example/a\nText: ' +
      long +
      '\nTitle: Two\nURL: ' +
      url +
      '\nText: İkinci';
    expect(guidedEvidence(text)?.text).toContain('URL: ' + url + '\nText: İkinci');
    expect(keyedEvidence({ results: [{ url }] }, 1, id).state).toBe('results');
  });
  it('checks the normalized size without allowing a changed path', () => {
    expect(searchDestination('https://docs.example/' + 'ş'.repeat(800))).toBeUndefined();
    expect(searchDestination('https://docs.example/%2e./file')).toBeUndefined();
  });
  it('separates the omission mark from an adjacent complete link', () => {
    const url = 'https://docs.example/guide';
    const text = url + ' https://docs.example/' + 'abc/'.repeat(3000);
    expect(guidedEvidence(text)?.text.split(/\s/u)[0]).toBe(url);
    const keyed = keyedEvidence({ results: [{ url, highlights: [text] }] }, 1, id);
    if (keyed.state !== 'results') throw new Error('expected result');
    expect(keyed.evidence.results[0]?.snippet?.split(/\s/u)[0]).toBe(url);
  });
  it('spends space on complete destinations before even short titles', () => {
    const results = [0, 1].map((i) => ({
      url: 'https://docs.example/' + i + '/'.repeat(3800),
      title: 'a'.repeat(256),
      highlights: ['abcde'],
    }));
    const out = keyedEvidence({ results }, 2, id);
    if (out.state !== 'results') throw new Error('no hits');
    expect(out.evidence.results.map((hit) => hit.url)).toEqual(results.map((hit) => hit.url));
    expect(out.evidence.omitted).toBe(0);
    expect(out.evidence.truncated).toBe(true);
    expect(size(out.evidence)).toBeLessThanOrEqual(8192);
  });
  it('keeps joiners and avoids cutting network-path references', () => {
    const prefix = '👩‍💻 ' + 'x '.repeat(3994);
    const text = prefix + '[guide](//docs.example/' + 'a/'.repeat(100) + ')';
    const out = keyedEvidence(
      { results: [{ url: 'https://docs.example/', highlights: [text] }] },
      1,
      id,
    );
    if (out.state !== 'results') throw new Error('no hits');
    for (const value of [guidedEvidence(text)?.text, out.evidence.results[0]?.snippet]) {
      expect(value).toContain('👩‍💻');
      expect(value).not.toContain('//docs.example');
    }
  });
  it('distinguishes empty, filtered, malformed and complete provider results', () => {
    expect(keyedEvidence({ results: [] }, 5, id).state).toBe('empty');
    expect(keyedEvidence({ results: [{}] }, 5, id).state).toBe('unusable');
    for (const raw of [
      null,
      { results: 0 },
      { results: [], error: 'refused' },
      { results: [{}, {}] },
    ])
      expect(keyedEvidence(raw, 1, id).state).toBe('invalid');
    const url = 'https://docs.example/guide';
    const result = keyedEvidence({ results: [{ url }, { url }, {}] }, 5, id);
    if (result.state !== 'results') throw new Error('expected results');
    expect(result.evidence.results).toEqual([{ url, id: 'K7.1', title: '', snippet: null }]);
    expect(result.evidence.omitted).toBe(2);
  });
  it('screens bounded complete candidates even near one MiB without losing later suggestions', () => {
    const passage = 'migration guidance '.repeat(52000);
    const url = 'https://docs.example/';
    const server = guidedEvidence(
      'Title: First\nURL: ' +
        url +
        'one\nText: ' +
        passage +
        '\nTitle: Last\nURL: ' +
        url +
        'two\nText: useful ending',
    );
    expect(server?.truncated).toBe(true);
    expect(server?.text).toContain(url + 'two\nText: useful ending');
    expect(size(server)).toBeLessThanOrEqual(8192);
    const raw = 'HTTPS://docs.example/' + 'path/'.repeat(4200);
    expect(guidedEvidence('summary ' + raw)?.text).toBe('summary …');
    const keyed = keyedEvidence({ results: [{ url, highlights: ['summary ' + raw] }] }, 1, id);
    if (keyed.state !== 'results') throw new Error('missing hit');
    expect(keyed.evidence.truncated).toBe(true);
    expect(keyed.evidence.results[0]?.snippet).toBe('summary …');
  });
  it('preserves bounded text without spaces and never slices through a URL', () => {
    const phrase = '公開情報の検索'.repeat(2500);
    const value = guidedEvidence(phrase);
    expect(value?.truncated).toBe(true);
    expect(value?.text).toContain('公開情報');
    expect(size(value)).toBeLessThanOrEqual(8192);
    expect(guidedEvidence('https://docs.example/' + phrase)).toBeUndefined();
  });
  it.each(['[Guide](https://docs.example/a)\n- ', ' '.repeat(10000)])(
    'keeps a long passage after a complete link or indentation on both routes (%#)',
    (start) => {
      const url = 'https://docs.example/source';
      const phrase = '公開情報の検索'.repeat(2500);
      const input = start + phrase;
      const server = guidedEvidence('Title: Guide\nURL: ' + url + '\nHighlights:\n' + input);
      const keyed = keyedEvidence({ results: [{ url, highlights: [input] }] }, 1, id);
      if (keyed.state !== 'results') throw new Error('missing hit');
      for (const excerpt of [server?.text, keyed.evidence.results[0]?.snippet]) {
        expect(excerpt).toContain('公開情報の検索');
        if (start.trim()) expect(excerpt).toContain(start.trim());
      }
      expect(size(server)).toBeLessThanOrEqual(8192);
      expect(size(keyed.evidence)).toBeLessThanOrEqual(8192);
    },
  );
  it('omits a partial link even when its path contains ideographs', () => {
    const url = 'https://docs.example/source';
    const input = 'See https://docs.example/' + '公開情報の検索'.repeat(2500);
    expect(guidedEvidence(input)?.text).toBe('See …');
    const keyed = keyedEvidence({ results: [{ url, highlights: [input] }] }, 1, id);
    if (keyed.state !== 'results') throw new Error('missing hit');
    expect(keyed.evidence.results[0]?.snippet).toBe('See …');
  });
  it('keeps whole destinations ahead of excerpts in provider order', () => {
    const results = Array.from({ length: 10 }, (_, i) => ({
      title: 'Guide ' + i,
      url: 'https://docs.example/' + i,
      highlights: [long],
    }));
    const result = keyedEvidence({ results }, 10, id);
    if (result.state !== 'results') throw new Error('expected hits');
    expect(result.evidence.results.map((row) => row.url)).toEqual(results.map((row) => row.url));
    expect(result.evidence.results.every((row) => row.snippet?.includes('Atlas'))).toBe(true);
    expect(result.evidence.truncated).toBe(true);
    expect(size(result.evidence)).toBeLessThanOrEqual(8192);
  });
});
