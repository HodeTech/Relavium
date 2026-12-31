import { it, expect } from 'vitest';
import type { ReviewExchangePlan } from '@relavium/shared';
import { ReviewExchange, type ExchangeOwner } from './review-exchange.js';

const fact = (report = 1, section = 0) => ({
  member: 'm' + section,
  version: 'v1',
  unit: report === 1 ? 'seconds' : 'minutes',
  value: 5,
  content: report,
  report,
});
function setup(size = 1, width = 2) {
  const positions = new Map<string, object>();
  const operator = {};
  const plan: ReviewExchangePlan = {
    project: 'project',
    operation: 'group',
    chat: 'chat',
    generation: 1,
    expires: 500000,
    peers: [],
    channels: [],
  };
  for (let s = 0; s < size; s++) {
    const publisher = String(s * 10);
    for (let i = 0; i < width + 2; i++) {
      const position = String(s * 10 + i),
        blind = i === width + 1;
      positions.set(position, {});
      plan.peers.push({
        position,
        execution: 'run' + position,
        destination: 'local',
        occurrence: 1,
        assignment: 1,
        attempt: 1,
        role: i ? 'comparison' : 'source',
        method: 'independent',
        after: [],
        blind,
      });
      if (i && !blind)
        plan.channels.push({
          publisher,
          reader: position,
          purpose: 'compare',
          source: 'm' + s,
          version: 'v1',
          evidence: 'e' + s,
          fields: 'member-version-unit-value',
          expires: 400000,
          ask: true,
          reply: true,
        });
    }
  }
  const revoked = new Set<string>();
  const policy = { failure: '', time: 1, proof: true, reply: true, clarify: true, withheld: '' };
  const owner: ExchangeOwner = {
    profile: size === 1 && width === 2 ? 'pilot' : 'control',
    operator,
    receipts: 2000,
    questions: 200,
    bytes: 524288,
    now: () => {
      if (policy.failure === 'clock') throw Error();
      return policy.time;
    },
    qualify: (p) => {
      if (policy.failure === 'qualification') throw Error();
      return p.operation === plan.operation && p.project === 'project' && p.chat === 'chat';
    },
    identity: (p) => positions.get(p.position),
    check: (p, id) => id.startsWith(p.position + '-') && id !== policy.withheld,
    allow: (e, k) =>
      !revoked.has(e.reader) &&
      (k !== 'reply' || policy.reply) &&
      (k !== 'clarify' || policy.clarify || e.reader !== '1'),
    originals: (e, r) => {
      if (policy.failure === 'originals' && e.reader === '1') throw Error();
      const { member, version, unit, value } = r;
      const base = { member, version, unit, value, origin: e.source, conclusive: true };
      return policy.proof ? [base, { ...base, member: 'outside', origin: 'separate' }] : [base];
    },
  };
  const actor = (n: number) => {
    const identity = positions.get(String(n));
    if (!identity) throw Error('missing actor');
    return identity;
  };
  const exchange = new ReviewExchange(plan, owner);
  const take = (n: number) => {
    const [notice] = exchange.pending(actor(n));
    if (!notice) throw Error('missing notice');
    return notice;
  };
  return { exchange, owner, operator, actor, plan, policy, take, revoked, positions };
}
it('addresses one original to two readers without the manager or the blind execution', () => {
  const { exchange, actor, take, operator } = setup();
  expect(exchange.resolve(actor(1), 'm0', 'source', 'compare')).toEqual({ role: 'source' });
  expect(exchange.resolve(actor(3), 'm0', 'source', 'compare')).toHaveProperty('reason');
  expect(exchange.publish(actor(0), { ...fact(), answer: 'private' })).toBeUndefined();
  expect(exchange.publish(actor(0), fact())).toEqual({ admitted: 2, blocked: 0 });
  expect(exchange.pending(actor(3))).toEqual([]);
  expect(exchange.pending(operator)).toEqual([]);
  for (const i of [1, 2]) {
    const notice = take(i);
    expect(exchange.send(actor(3), notice)).toBeUndefined();
    expect(exchange.send(actor(i), { ...notice })).toBeUndefined();
    expect(exchange.send(actor(i), notice)).toEqual({
      kind: 'observation',
      member: 'm0',
      version: 'v1',
      value: 5,
      unit: 'seconds',
    });
    expect(exchange.send(actor(i), notice)).toBeUndefined();
    expect(exchange.use(actor(i), notice, [i + '-own'])).toBe(true);
    expect(exchange.publish(actor(i), fact(2))).toBeUndefined();
  }
  expect(exchange.inspect(actor(1))).toBeUndefined();
  expect(exchange.inspect(operator)).toMatchObject({ exposures: 2, stale: [] });
  expect(exchange.publish(actor(0), fact(2))?.admitted).toBe(2);
  expect(exchange.inspect(operator)?.stale).toEqual(['1-own', '2-own']);
  expect(exchange.publish(actor(0), fact())).toBeUndefined();
  expect(exchange.pending(actor(3))).toEqual([]);
});
it('requires two independent originals and blocks a change of pinned input', () => {
  const { exchange, actor, policy } = setup();
  policy.proof = false;
  expect(exchange.publish(actor(0), fact())).toEqual({ admitted: 0, blocked: 2 });
  policy.proof = true;
  expect(exchange.publish(actor(0), { ...fact(2), version: 'v2' })).toBeUndefined();
  expect(exchange.pending(actor(1))).toEqual([]);
});

// Phase 2.7.J. Each copied measurement flipped a previously correct
// decision in the one-shot trial. No such copy can support delivery.
it.each([
  [10, 10, 11],
  [20, 21, 20],
  [30, 29, 31],
  [40, 42, 40],
] as const)('rechecks a contrary copy at the %i ms limit before sending', (limit, value, copy) => {
  expect(copy <= limit).not.toBe(value <= limit);
  const { plan, owner, actor, operator } = setup();
  let evidence: 'meter' | 'conflict' | 'duplicate' = 'meter';
  const exchange = new ReviewExchange(plan, {
    ...owner,
    originals: () => {
      const table = {
        member: 'm0',
        version: 'v1',
        unit: 'ms',
        value,
        origin: 'table',
        conclusive: true,
      };
      const meter = { ...table, member: 'meter', origin: 'meter' };
      const duplicate = { ...table, member: 'copy' };
      if (evidence === 'duplicate') return [table, duplicate];
      // Only the copy's value changes between preview and delivery.
      return [table, meter, evidence === 'conflict' ? { ...duplicate, value: copy } : duplicate];
    },
  });
  const publish = (revision: number) =>
    exchange.publish(actor(0), { ...fact(revision), unit: 'ms', value });
  expect(publish(1)).toEqual({ admitted: 2, blocked: 0 });
  const [applied] = exchange.pending(actor(1));
  const [queued] = exchange.pending(actor(2));
  if (!applied || !queued) throw Error('Missing original reading');
  expect(exchange.send(actor(1), applied)).toMatchObject({ value, unit: 'ms' });
  expect(exchange.use(actor(1), applied, ['1-limit'])).toBe(true);
  expect(exchange.retained(actor(1), applied, '1-limit')).toBe(true);
  expect(exchange.preview(actor(2), queued)).toMatchObject({ value });
  evidence = 'conflict';
  expect(exchange.send(actor(2), queued)).toBeUndefined();
  expect(exchange.inspect(operator)).toMatchObject({
    exposures: 1,
    pending: 0,
    stale: ['1-limit'],
  });
  evidence = 'meter';
  expect(exchange.retained(actor(1), applied, '1-limit')).toBe(false);
  expect(exchange.send(actor(2), queued)).toBeUndefined();
  evidence = 'duplicate';
  expect(publish(2)).toEqual({ admitted: 0, blocked: 2 });
  evidence = 'meter';
  expect(publish(3)).toEqual({ admitted: 2, blocked: 0 });
  const [replacement] = exchange.pending(actor(1));
  if (!replacement) throw Error('Missing independently verified reading');
  expect(exchange.send(actor(1), replacement)).toMatchObject({ value });
  expect(exchange.inspect(operator)?.stale).toEqual(['1-limit']);
  expect(exchange.use(actor(1), replacement, ['1-limit'])).toBe(true);
  expect(exchange.retained(actor(1), replacement, '1-limit')).toBe(true);
  expect(exchange.retained(actor(1), applied, '1-limit')).toBe(false);
  expect(exchange.inspect(operator)).toMatchObject({ exposures: 2, stale: [] });
  expect(exchange.pending(actor(3))).toEqual([]);
  exchange.close();
});

it('binds replies to the reviewed direction, question and original revisions', () => {
  const { exchange, actor, take, operator, policy } = setup();
  exchange.publish(actor(0), fact());
  const first = take(1);
  exchange.send(actor(1), first);
  exchange.use(actor(1), first, []);
  const request = { kind: 'challenge', source: 'm0', version: 'v1', report: 1 };
  expect(exchange.ask(actor(2), request)).toBeUndefined();
  expect(exchange.ask(actor(1), { ...request, private: 'x' })).toBeUndefined();
  expect(exchange.ask(actor(1), request)).toBe(1);
  const pending = take(0);
  expect(exchange.send(actor(0), pending)).toEqual({
    kind: 'challenge',
    member: 'm0',
    version: 'v1',
  });
  expect(exchange.use(actor(0), pending, ['0-test'])).toBe(false);
  expect(exchange.use(actor(0), pending, [])).toBe(true);
  expect(exchange.reply(actor(2), 1)).toBe(false);
  policy.reply = false;
  expect(exchange.reply(actor(0), 1)).toBe(false);
  policy.reply = true;
  expect(exchange.reply(actor(0), 1)).toBe(true);
  const answer = take(1);
  expect(exchange.send(actor(1), answer)?.kind).toBe('reply');
  expect(exchange.inspect(operator)?.unanswered).toEqual([1]);
  expect(exchange.use(actor(1), answer, ['1-checked'])).toBe(true);
  expect(exchange.inspect(operator)?.unanswered).toEqual([]);
  expect(exchange.ask(actor(1), request)).toBe(2);
  const late = take(0);
  exchange.publish(actor(0), fact(2));
  expect(exchange.send(actor(0), late)).toBeUndefined();
  expect(exchange.reply(actor(0), 2)).toBe(false);
  expect(exchange.inspect(operator)?.stale).toEqual(['1-checked']);
});
it('fences sequence gaps, charges an ordered recovery and preserves eight unanswered questions under pressure', () => {
  const { exchange, actor, take, operator } = setup();
  exchange.publish(actor(0), fact());
  const first = take(1);
  exchange.send(actor(1), first);
  exchange.use(actor(1), first, []);
  const request = { kind: 'clarify', source: 'm0', version: 'v1', report: 1 };
  for (let i = 1; i <= 8; i++) expect(exchange.ask(actor(1), request)).toBe(i);
  expect(exchange.ask(actor(1), request)).toBeUndefined();
  const second = exchange.pending(actor(0))[1];
  if (!second) throw Error('missing question');
  expect(exchange.send(actor(0), second)).toBeUndefined();
  expect(exchange.pending(actor(0))).toHaveLength(0);
  expect(exchange.pending(actor(0), true)).toHaveLength(8);
  expect(exchange.inspect(operator)?.receipts).toBe(18);
  expect(exchange.inspect(operator)?.unanswered).toHaveLength(8);
  expect(exchange.send(actor(2), take(2))).toBeDefined();
  expect(exchange.withdraw(actor(0), 'm0', 1)).toBe(true);
  expect(exchange.pending(actor(0))).toHaveLength(0);
  expect(exchange.inspect(operator)?.unanswered).toHaveLength(8);
});
it('refuses a blind edge, a wait cycle, a foreign chat and an oversized pilot', () => {
  const { plan, owner } = setup();
  const c = plan.channels[0];
  if (!c) throw Error('missing channel');
  expect(() => new ReviewExchange({ ...plan, chat: 'other' }, owner)).toThrow();
  expect(() => new ReviewExchange({ ...plan, channels: [{ ...c, reader: '3' }] }, owner)).toThrow();
  const cyclic = structuredClone(plan);
  cyclic.peers[0]?.after.push('2');
  expect(() => new ReviewExchange(cyclic, owner)).toThrow();
  const wide = setup(1, 8);
  expect(() => new ReviewExchange(wide.plan, { ...wide.owner, profile: 'pilot' })).toThrow();
});
it.each(['expiry', 'revocation', 'close', 'withdrawal', 'proof'])(
  'withdraws further use on %s without recalling prior exposure',
  (cause) => {
    const { exchange, operator, actor, policy, revoked, take } = setup();
    exchange.publish(actor(0), fact());
    const notice = take(1);
    expect(exchange.send(actor(1), notice)).toBeDefined();
    if (cause === 'expiry') policy.time = 300001;
    if (cause === 'revocation') revoked.add('1');
    if (cause === 'close') exchange.close();
    if (cause === 'withdrawal') exchange.withdraw(actor(0), 'm0', 1);
    if (cause === 'proof') policy.proof = false;
    expect(exchange.use(actor(1), notice, ['1-test'])).toBe(false);
    expect(exchange.inspect(operator)?.exposures).toBe(1);
  },
);
it.each([false, true])(
  'routes 21 versions among 200 assignments with withdrawn reader 74 = %s',
  (withdraw) => {
    const { exchange, actor, take, operator, revoked } = setup(20, 8);
    let deliveries = 0;
    for (let s = 0; s < 20; s++) {
      expect(exchange.publish(actor(s * 10), fact(1, s))?.admitted).toBe(8);
      for (let i = 1; i <= 8; i++) {
        const n = s * 10 + i,
          notice = take(n);
        expect(exchange.send(actor(n), notice)).toBeDefined();
        deliveries++;
        expect(
          exchange.use(
            actor(n),
            notice,
            Array.from({ length: s === 7 ? 8 : 1 }, (_, i) => n + '-' + i),
          ),
        ).toBe(true);
      }
      expect(exchange.pending(actor(s * 10 + 9))).toEqual([]);
    }
    if (withdraw) revoked.add('74');
    const publisher = actor(70);
    expect(exchange.publish(publisher, fact(2, 7))?.admitted).toBe(withdraw ? 7 : 8);
    const affected = exchange.inspect(operator)?.stale ?? [];
    expect(affected).toHaveLength(64);
    expect(affected.every((id) => /^7[1-8]-/u.test(id))).toBe(true);
    for (let n = 71; n <= 78; n++) {
      if (withdraw && n === 74) {
        expect(exchange.pending(actor(n))).toEqual([]);
        continue;
      }
      const notice = take(n);
      expect(exchange.send(actor(n), notice)).toBeDefined();
      deliveries++;
      expect(
        exchange.use(
          actor(n),
          notice,
          Array.from({ length: 8 }, (_, i) => n + '-' + i),
        ),
      ).toBe(true);
      expect(exchange.send(actor(n), notice)).toBeUndefined();
      expect(exchange.publish(publisher, fact(1, 7))).toBeUndefined();
    }
    expect(exchange.pending(actor(79))).toEqual([]);
    expect(deliveries).toBe(withdraw ? 167 : 168);
    expect(exchange.inspect(operator)?.stale).toHaveLength(withdraw ? 8 : 0);
  },
);

it('retires all eight consumers before a rejected correction and blocks unsupported initial use', () => {
  const { plan, owner, actor, policy, operator } = setup(1, 8);
  const exchange = new ReviewExchange(plan, { ...owner, receipts: 8 });
  policy.proof = false;
  expect(exchange.publish(actor(0), fact())).toEqual({ admitted: 0, blocked: 8 });
  expect(exchange.inspect(operator)?.exposures).toBe(0);
  policy.proof = true;
  expect(exchange.publish(actor(0), fact(2))?.admitted).toBe(8);
  for (let i = 1; i <= 8; i++) {
    const [notice] = exchange.pending(actor(i));
    if (!notice) throw Error('missing notice');
    expect(exchange.send(actor(i), notice)).toBeDefined();
    expect(
      exchange.use(
        actor(i),
        notice,
        Array.from({ length: 8 }, (_, n) => i + '-' + n),
      ),
    ).toBe(true);
  }
  expect(exchange.publish(actor(0), { ...fact(3), unit: 'hours' })).toEqual({
    admitted: 0,
    blocked: 8,
  });
  expect(exchange.inspect(operator)?.stale).toHaveLength(64);
  expect(exchange.inspect(operator)?.receipts).toBe(8);
  expect(exchange.inspect(operator)?.exposures).toBe(8);
});

it('retires the answer and frees unsent entries after a clarification loses its grant', () => {
  const { exchange, actor, operator, take, policy } = setup();
  exchange.publish(actor(0), fact());
  for (const reader of [1, 2]) {
    const observation = take(reader);
    exchange.send(actor(reader), observation);
    expect(exchange.use(actor(reader), observation, [])).toBe(true);
  }
  const challenge = { kind: 'clarify', source: 'm0', version: 'v1', report: 1 };
  expect(exchange.ask(actor(1), challenge)).toBe(1);
  const question = take(0);
  exchange.send(actor(0), question);
  expect(exchange.use(actor(0), question, [])).toBe(true);
  expect(exchange.reply(actor(0), 1)).toBe(true);
  const reply = take(1);
  exchange.send(actor(1), reply);
  expect(exchange.use(actor(1), reply, ['1-verified'])).toBe(true);
  for (let n = 2; n <= 9; n++) expect(exchange.ask(actor(1), challenge)).toBe(n);
  policy.clarify = false;
  expect(exchange.ask(actor(2), challenge)).toBe(10);
  expect(exchange.inspect(operator)).toMatchObject({ pending: 1, stale: ['1-verified'] });
  expect(exchange.retained(actor(1), reply)).toBe(false);
  expect(exchange.send(actor(0), take(0))?.kind).toBe('clarify');
  policy.clarify = true;
  expect(exchange.retained(actor(1), reply)).toBe(false);
  expect(exchange.ask(actor(1), challenge)).toBe(11);
  expect(exchange.send(actor(0), take(0))?.kind).toBe('clarify');
});

it('retires an applied check independently of other uses of the same original', () => {
  const { exchange, actor, take, operator, policy } = setup();
  exchange.publish(actor(0), fact());
  const message = take(1);
  expect(exchange.send(actor(1), message)).toBeDefined();
  expect(exchange.use(actor(1), message, ['1-rank', '1-sum'])).toBe(true);
  policy.withheld = '1-rank';
  expect(exchange.inspect(operator)).toMatchObject({ stale: ['1-rank'], exposures: 1 });
  policy.withheld = '';
  expect(exchange.inspect(operator)).toMatchObject({ stale: ['1-rank'], exposures: 1 });
});

it.each(['retained', 'pending', 'connected', 'publisher', 'replacement'] as const)(
  'retires evidence on the first observed loss of a bound execution via %s',
  (route) => {
    const { exchange, actor, operator, take, positions } = setup();
    exchange.publish(actor(0), fact());
    const reader = actor(1),
      other = actor(2),
      publisher = actor(0);
    const notice = take(1),
      sibling = take(2);
    for (const [who, message, id] of [
      [reader, notice, '1-own'],
      [other, sibling, '2-own'],
    ] as const) {
      expect(exchange.send(who, message)).toBeDefined();
      expect(exchange.use(who, message, [id])).toBe(true);
    }
    // A different caller has no claim to the execution or its retirement.
    expect(exchange.retained({}, notice, '1-own')).toBe(false);
    expect(exchange.retained(reader, notice, '1-own')).toBe(true);
    if (route === 'publisher') {
      positions.delete('0');
      expect(exchange.connected(publisher, 'project', 'chat', 'local', false)).toBe(false);
      positions.set('0', publisher);
    } else {
      if (route === 'replacement') positions.set('1', {});
      else positions.delete('1');
      if (route === 'connected')
        expect(exchange.connected(reader, 'project', 'chat', 'local', false)).toBe(false);
      else if (route === 'pending') expect(exchange.pending(reader)).toEqual([]);
      else expect(exchange.retained(reader, notice, '1-own')).toBe(false);
      positions.set('1', reader);
    }
    expect(exchange.retained(reader, notice, '1-own')).toBe(false);
    expect(exchange.retained(other, sibling, '2-own')).toBe(route !== 'publisher');
    expect(exchange.inspect(operator)?.stale).toEqual(
      route === 'publisher' ? ['1-own', '2-own'] : ['1-own'],
    );
  },
);

it.each(['retained', 'resolve', 'ask', 'reply', 'check'] as const)(
  'retires all uses of a shared grant on first denial via %s',
  (route) => {
    const { exchange, actor, operator, take, policy } = setup();
    const reader = actor(1),
      publisher = actor(0);
    exchange.publish(publisher, fact());
    const observation = take(1),
      sibling = take(2);
    for (const [who, notice, check] of [
      [reader, observation, '1-original'],
      [actor(2), sibling, '2-other'],
    ] as const) {
      exchange.send(who, notice);
      expect(exchange.use(who, notice, [check])).toBe(true);
    }
    const request = { kind: 'clarify', source: 'm0', version: 'v1', report: 1 };
    function response() {
      const id = exchange.ask(reader, request);
      if (!id) throw Error('No question');
      const question = take(0);
      exchange.send(publisher, question);
      expect(exchange.use(publisher, question, [])).toBe(true);
      expect(exchange.reply(publisher, id)).toBe(true);
      const answer = take(1);
      expect(exchange.send(reader, answer)?.kind).toBe('reply');
      return answer;
    }
    const a = response(),
      b = response();
    expect(exchange.use(reader, a, ['1-a'])).toBe(true);
    expect(exchange.use(reader, b, ['1-b', '1-a'])).toBe(true);
    if (route === 'check') {
      const fresh = response();
      policy.withheld = '1-a';
      expect(exchange.use(reader, fresh, ['1-a'])).toBe(false);
      policy.withheld = '';
    } else {
      if (route === 'reply') policy.reply = false;
      else policy.clarify = false;
      if (route === 'resolve')
        expect(exchange.resolve(reader, 'm0', 'source', 'compare')).toHaveProperty('reason');
      else if (route === 'ask') expect(exchange.ask(reader, request)).toBeUndefined();
      else expect(exchange.retained(reader, a, '1-a')).toBe(false);
      policy.reply = true;
      policy.clarify = true;
    }
    expect(exchange.retained(reader, b, '1-b')).toBe(route === 'check');
    expect(exchange.retained(reader, a, '1-a')).toBe(false);
    expect(exchange.retained(reader, b, '1-a')).toBe(false);
    expect(exchange.retained(reader, observation, '1-original')).toBe(true);
    expect(exchange.retained(actor(2), sibling, '2-other')).toBe(true);
    expect(exchange.inspect(operator)?.stale).toEqual(route === 'check' ? ['1-a'] : ['1-a', '1-b']);
    const next = response();
    expect(exchange.use(reader, next, ['1-a', '1-b'])).toBe(true);
    expect(exchange.inspect(operator)?.stale).toEqual([]);
  },
);
it.each(['clock', 'qualification', 'originals'])(
  'retires prior uses when the %s check throws',
  (failure) => {
    const { exchange, policy, actor, operator, take } = setup();
    exchange.publish(actor(0), fact());
    const notice = take(1);
    expect(exchange.send(actor(1), notice)).toBeDefined();
    expect(exchange.use(actor(1), notice, ['1-check'])).toBe(true);
    policy.failure = failure;
    expect(exchange.retained(actor(1), notice, '1-check')).toBe(false);
    policy.failure = '';
    expect(exchange.retained(actor(1), notice)).toBe(false);
    expect(exchange.inspect(operator)).toMatchObject({
      exposures: 1,
      stale: ['1-check'],
      closed: failure !== 'originals',
      pending: failure === 'originals' ? 1 : 0,
    });
  },
);
it('delivers the same revision to an independent reader if one original lookup throws', () => {
  const { exchange, policy, actor, take } = setup();
  policy.failure = 'originals';
  expect(exchange.publish(actor(0), fact())).toEqual({ admitted: 1, blocked: 1 });
  policy.failure = '';
  expect(exchange.pending(actor(1))).toEqual([]);
  expect(exchange.send(actor(2), take(2))).toMatchObject({ member: 'm0' });
});
