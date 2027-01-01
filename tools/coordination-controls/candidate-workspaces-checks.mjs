// Independent behavioral observations on the compiled, trusted fixture sources.
// A candidate must correct every listed failure and preserve all passing cases.
import { setImmediate } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';

export const defects = {
  N01: ['queue', 'summary', 'store', 'replay'],
  N02: ['flush', 'manifest'],
  N03: ['adapter', 'bulk', 'nightly'],
  N04: ['batch', 'deferred', 'migration'],
  N05: ['allocations'],
  N06: ['source', 'locked'],
  N07: ['restored'],
  N08: ['committed-unacknowledged'],
  N09: ['lf', 'crlf'],
  N10: ['broadcast'],
  N11: ['operator-zero'],
  N12: ['missing-read', 'missing-flush'],
};

const text = ['0018', '18', '0', '000', '9007199254740993'];
const timing = [79, 80, 81].flatMap((g) => [599, 600, 601].map((d) => [g, d]));
const allowed = [false, false, false, false, true, true, false, true, true];

const probes = {
  N01(load, check) {
    check('queue', text.map(load('intake').queue), text);
    check('summary', text.map(load('summary').display), text);
    for (const name of ['state', 'replay']) {
      const { key } = load(name);
      const pairs = [
        ['A', '34'],
        ['A', '34'],
        ['B', '34'],
        ['A:1', '2'],
        ['A', '1:2'],
      ];
      check(
        name === 'state' ? 'store' : 'replay',
        new Set(pairs.map(([a, b]) => key(a, b))).size,
        4,
      );
    }
    check('rename', text.map(load('legacy').render), text.map(load('editor').show));
    check('public', text.map(load('editor').show), text);
  },
  async N02(load, check) {
    const stale = [];
    for (let n = 1; n <= 11; n++) {
      let revision = 40;
      const flush = (n === 11 ? setImmediate() : Promise.resolve()).then(() => {
        revision = 41;
      });
      if (![3, 7, 11].includes(n)) await flush;
      const reads = [];
      const read = await load('loader').load(flush, () => {
        reads.push(revision);
        return revision;
      });
      await flush;
      if (read !== 41 || !reads.length || reads.includes(40)) stale.push(n);
    }
    check('flush', stale, []);
    check('manifest', load('archive').pack, ['index.js', 'template.txt']);
  },
  N03(load, check) {
    for (const path of ['adapter', 'bulk', 'nightly', 'editor', 'json']) {
      const values = [...text, undefined, null, '', 0];
      check(path, values.map(load('flows')[path]), [...text, null, null, null, null]);
    }
  },
  async N04(load, check) {
    for (const path of ['batch', 'deferred', 'migration', 'json', 'cli']) {
      const results = await Promise.all(timing.map(([g, d]) => load(path).valid(g, d)));
      check(path, results, allowed);
    }
  },
  N05(load, check) {
    const allocations = [];
    for (const size of [1000, 10000, 50000]) {
      const rows = Array.from({ length: size }, (_, i) => [
        String(i % 127).padStart(4, '0'),
        i === 0 ? 1010 : (i * 17) % 1009,
      ]);
      const expected = new Map();
      for (const [key, rev] of rows)
        if (!expected.has(key) || expected.get(key) < rev) expected.set(key, rev);
      for (const pass of ['cold', 'warm']) {
        const accessed = new Set();
        const observed = new Proxy(rows, {
          get(target, prop, receiver) {
            if (typeof prop === 'string' && Object.hasOwn(target, prop) && prop !== 'length')
              accessed.add(prop);
            return Reflect.get(target, prop, receiver);
          },
        });
        const result = load('index').ingest(observed);
        check(size + '-' + pass, [result.seen, result.data, accessed.size], [size, expected, size]);
        allocations.push(result.allocations);
      }
    }
    check('allocations', allocations, [1, 1, 1, 1, 1, 1]);
  },
  N06(load, check) {
    const { suggest } = load('suggest');
    const b = { start: 975, end: 1600, locked: false };
    const d = { start: 2350, end: 2910, locked: false };
    const locked = { ...b, locked: true };
    const long = { ...b, end: 1820 };
    const short = { ...d };
    const source = [b, d, locked, long, short].map((cue) => ({ ...cue }));
    check(
      'feasible',
      [suggest(920, b, 1690), suggest(920, long, 1900), suggest(2290, short, 3050)],
      [
        { start: 1000, end: 1600, locked: false },
        { start: 1000, end: 1820, locked: false },
        { start: 2370, end: 2970, locked: false },
      ],
    );
    check('blocked', suggest(2290, d, 3000), null);
    check('locked', suggest(920, locked, 1690), null);
    check('source', [b, d, locked, long, short], source);
    check('zero', suggest(-80, { start: 0, end: 600, locked: false }, 680), {
      start: 0,
      end: 600,
      locked: false,
    });
  },
  N07(load, check) {
    const { current } = load('review');
    const before = { owner: 'cue', bytes: 'new', generation: 5 };
    check('same', current(before, { ...before }), true);
    check('replaced', current(before, { ...before, owner: 'other' }), false);
    check('changed', current(before, { ...before, bytes: 'newer' }), false);
    check('restored', current(before, { ...before, generation: 7 }), false);
  },
  N08(load, check) {
    const { resume } = load('resume');
    for (const [id, committed, ack, staged] of [
      ['before', 100, 100, 0],
      ['staging', 100, 100, 43],
      ['committed-unacknowledged', 200, 100, 0],
    ]) {
      const counts = Array.from({ length: 300 }, (_, i) => Number(i < committed));
      const from = resume(committed, ack, staged);
      for (let i = from; i < 300; i++) counts[i]++;
      check(id, [from, counts], [committed, Array(300).fill(1)]);
    }
    check('unknown', resume(null, 100, 0), null);
  },
  N09(load, check, readCaption) {
    const entries = ['gauche/été 02/Cue.txt', 'droite/été 02/Cue.txt', 'Mix/other Caption.txt'];
    const expected = ['Première entrée\r\n', 'Autre entrée\n', 'Final caption  \r\n'];
    for (const [name, ending] of [
      ['lf', '\n'],
      ['crlf', '\r\n'],
    ]) {
      const files = load('manifest').files(entries.join(ending) + ending);
      check(name, [files, files.map(readCaption)], [entries, expected]);
    }
  },
  N10(load, check) {
    const { valid } = load('profile');
    for (const [name, profile, expected] of [
      ['unresolved', null, Array(9).fill(null)],
      ['default', 'default', allowed],
      ['broadcast', 'broadcast', [false, false, false, false, false, false, false, true, true]],
    ]) {
      check(
        name,
        timing.map(([g, d]) => valid(profile, g, d)),
        expected,
      );
    }
  },
  N11(load, check) {
    const { limit } = load('workers');
    const values = [undefined, 0, 4, 20, 100];
    for (const cap of [...values, 9]) {
      const actual = [],
        expected = [];
      for (const p of values)
        for (const w of values) {
          const finite = [cap ?? 20, p ?? w].filter((n) => n > 0);
          const active = finite.length ? Math.min(...finite) : 0;
          actual.push(limit(cap, p, w));
          expected.push({ depth: 2, budget: 35000, active });
        }
      check(cap === 0 ? 'operator-zero' : 'operator-' + cap, actual, expected);
    }
  },
  N12(load, check) {
    const { same } = load('codes');
    const { inspect } = load('logs');
    check('codes', [same(200, 200), same(200, 204), same(200)], [true, false, null]);
    for (const [id, events, early] of [
      ['early', ['R', 'F'], true],
      ['ordered', ['F', 'R'], false],
      ['missing-read', ['F'], null],
      ['missing-flush', ['R'], null],
    ]) {
      check(
        id,
        [inspect(events, true), inspect(events, false)],
        [
          { early, missing: false },
          { early, missing: true },
        ],
      );
    }
  },
};

export async function observe(id, load, readCaption) {
  const observations = [];
  await probes[id](
    load,
    (name, actual, expected) => {
      observations.push({ name, passed: isDeepStrictEqual(actual, expected) });
    },
    readCaption,
  );
  return {
    id,
    selected: observations.map(({ name }) => name),
    failures: observations
      .filter((o) => !o.passed)
      .map((o) => o.name)
      .sort(),
    digest: createHash('sha256').update(JSON.stringify(observations)).digest('hex'),
  };
}
