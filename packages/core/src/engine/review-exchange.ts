/** ADR-0289. The transport is a bounded in-process mailbox. A notice
 * is an opaque locator. Having it grants neither a read nor a send. */
import { ReviewAdmissionError } from './review-error.js';
import {
  EXCHANGE_LIMITS as cap,
  REVIEW_LIMITS,
  ReviewChallengeSchema,
  ReviewExchangeSchema,
  ReviewPublicationSchema,
  type ReviewChannel,
  type ReviewPeer,
  type ReviewPublication,
  type ReviewExchangePlan,
} from '@relavium/shared';
import { checkReviewPremise, type PremiseReading } from './review-premise.js';
import { serialisedByteLength } from './size-bounds.js';

type Kind = 'observation' | 'challenge' | 'clarify' | 'hypothesis' | 'reply';
export interface ExchangeOwner {
  readonly operator: object;
  readonly now: () => number;
  /** Only a separately approved control can use the larger topology. */
  readonly profile: 'pilot' | 'control';
  readonly receipts: number;
  readonly bytes: number;
  readonly questions: number;
  readonly check: (peer: ReviewPeer, conclusion: string) => boolean;
  readonly qualify: (plan: ReviewExchangePlan) => boolean;
  readonly identity: (peer: ReviewPeer) => object | undefined;
  readonly allow: (edge: ReviewChannel, kind: Kind) => boolean;
  /** Return original observations only, never a derivative or a received
   * projection. Recheck their versions, scope and all contributing rights. */
  readonly originals: (edge: ReviewChannel, report: ReviewPublication) => readonly PremiseReading[];
}
interface Stream {
  readonly publisher: ReviewPeer;
  readonly source: string;
  readonly version: string;
  readonly edges: Edge[];
  last: number;
  content: number;
  current?: ReviewPublication | undefined;
}
interface Edge {
  readonly channel: ReviewChannel;
  readonly stream: Stream;
  readonly reader: ReviewPeer;
  readonly forward: Lane;
  readonly reverse: Lane;
  closed: boolean;
}
interface Lane {
  issued: number;
  received: number;
  readonly retired: Set<number>;
  gap: boolean;
}
const lane = (): Lane => ({ issued: 0, received: 0, gap: false, retired: new Set() });
interface Notice {
  readonly sequence: number;
  readonly kind: Kind;
}
interface Message {
  readonly edge: Edge;
  readonly lane: Lane;
  readonly target: ReviewPeer;
  readonly report: ReviewPublication;
  readonly notice: Notice;
  readonly bytes: number;
  readonly question: number;
  sent: boolean;
  stale: boolean;
  used: boolean;
}
interface Question {
  readonly message: Message;
  answer?: Message;
}
const valid = (n: number, max = Number.MAX_SAFE_INTEGER) =>
  Number.isSafeInteger(n) && n >= 0 && n <= max;
function checkGraph(plan: ReviewExchangePlan) {
  const peers = new Map(plan.peers.map((peer) => [peer.position, peer]));
  if (
    peers.size !== plan.peers.length ||
    new Set(plan.peers.map((p) => p.execution)).size !== peers.size
  )
    throw new ReviewAdmissionError('invalid_review', 'Ambiguous peer.');
  const deps = new Map(plan.peers.map((p) => [p.position, new Set(p.after)]));
  for (const c of plan.channels) deps.get(c.reader)?.add(c.publisher);
  const height = new Map<string, number>(),
    seen = new Set<string>();
  let edges = 0;
  function level(id: string): number {
    const cached = height.get(id);
    if (cached) return cached;
    const after = deps.get(id);
    if (!after || seen.has(id))
      throw new ReviewAdmissionError('invalid_review', 'Missing or cyclic prerequisite.');
    seen.add(id);
    edges += after.size;
    const depth = 1 + Math.max(0, ...[...after].map(level));
    if (depth > REVIEW_LIMITS.depth || edges > REVIEW_LIMITS.edges)
      throw new ReviewAdmissionError('review_capacity', 'Review graph too large.');
    height.set(id, depth);
    return depth;
  }
  for (const p of plan.peers) {
    if (p.blind && (p.after.length || p.method !== 'independent'))
      throw new ReviewAdmissionError(
        'invalid_review',
        'Blind review requires an isolated original.',
      );
    level(p.position);
    Object.freeze(p.after);
    Object.freeze(p);
  }
  plan.channels.forEach((c) => Object.freeze(c));
  Object.freeze(plan.channels);
  Object.freeze(plan.peers);
  Object.freeze(plan);
  return peers;
}
export class ReviewExchange {
  readonly #owner: ExchangeOwner;
  readonly #plan: ReviewExchangePlan;
  readonly #actors = new Map<ReviewPeer, object>();
  readonly #streams = new Map<string, Stream>();
  readonly #messages = new Map<Notice, Message>();
  readonly #questions = new Map<number, Question>();
  readonly #queues = new Map<ReviewPeer, Set<Message>>();
  readonly #depends = new Map<string, Set<Message>>();
  readonly #retiredChecks = new WeakMap<Message, Set<string>>();
  readonly #end: number;
  #now: number;
  #bytes = 0;
  #closed = false;
  constructor(value: unknown, owner: ExchangeOwner) {
    if ((serialisedByteLength(value) ?? Infinity) > cap.bytes)
      throw new ReviewAdmissionError('review_capacity', 'Review plan too large.');
    const parsed = ReviewExchangeSchema.safeParse(value);
    if (!parsed.success) throw new ReviewAdmissionError('invalid_review', 'Invalid exchange.');
    const plan = parsed.data;
    const peers = checkGraph(plan);
    this.#plan = plan;
    this.#owner = Object.freeze({
      operator: owner.operator,
      profile: owner.profile,
      receipts: owner.receipts,
      bytes: owner.bytes,
      questions: owner.questions,
      now: owner.now.bind(owner),
      check: owner.check.bind(owner),
      qualify: owner.qualify.bind(owner),
      identity: owner.identity.bind(owner),
      allow: owner.allow.bind(owner),
      originals: owner.originals.bind(owner),
    });
    this.#now = owner.now();
    this.#end = Math.min(plan.expires, this.#now + cap.lifetimeMs);
    const control = owner.profile === 'control';
    if (
      !valid(this.#now) ||
      this.#end <= this.#now ||
      !valid(owner.bytes, cap.bytes) ||
      !valid(owner.receipts, cap.receipts) ||
      !valid(owner.questions, cap.questions) ||
      !owner.qualify(plan)
    )
      throw new ReviewAdmissionError('review_authority', 'Unapproved exchange.');
    const actors = new Set<object>([owner.operator]);
    for (const p of peers.values()) {
      const actor = owner.identity(p);
      if (!actor || actors.has(actor))
        throw new ReviewAdmissionError('review_authority', 'Missing independent execution.');
      this.#actors.set(p, actor);
      actors.add(actor);
      this.#queues.set(p, new Set());
    }
    for (const channel of plan.channels) {
      const publisher = peers.get(channel.publisher),
        reader = peers.get(channel.reader);
      if (
        !publisher ||
        !reader ||
        reader.blind ||
        publisher.blind ||
        publisher === reader ||
        channel.expires <= this.#now ||
        (!channel.ask && channel.reply)
      )
        throw new ReviewAdmissionError('review_authority', 'Invalid audience.');
      let stream = this.#streams.get(channel.source);
      if (!stream) {
        stream = {
          publisher,
          source: channel.source,
          version: channel.version,
          edges: [],
          last: 0,
          content: 0,
        };
        this.#streams.set(channel.source, stream);
      }
      if (
        stream.publisher !== publisher ||
        stream.version !== channel.version ||
        stream.edges.some((e) => e.reader === reader) ||
        this.#streams.size > (control ? cap.sections : 1) ||
        stream.edges.length >= (control ? cap.controlReaders : cap.readers)
      )
        throw new ReviewAdmissionError('review_authority', 'Unreviewed fan-out.');
      stream.edges.push({
        channel,
        reader,
        stream,
        forward: lane(),
        reverse: lane(),
        closed: false,
      });
    }
  }
  #open() {
    if (this.#closed) return false;
    try {
      const now = this.#owner.now();
      if (
        valid(now) &&
        now >= this.#now &&
        now < this.#end &&
        this.#owner.qualify(this.#plan) &&
        !this.#closed
      ) {
        this.#now = now;
        return true;
      }
    } catch {
      // The clock and qualification govern every edge.
    }
    this.close();
    return false;
  }
  #is(peer: ReviewPeer, actor: object) {
    return actor === this.#actors.get(peer) && this.#bound(peer);
  }
  #bound(peer: ReviewPeer) {
    const original = this.#actors.get(peer);
    if (!original) return false;
    try {
      if (this.#owner.identity(peer) === original) return true;
    } catch {
      // The execution can no longer be confirmed.
    }
    // A later lookup must never revive the old execution or its uses.
    // A lookup by a different caller does not reach this transition.
    this.#actors.delete(peer);
    for (const stream of this.#streams.values())
      for (const edge of stream.edges)
        if (!edge.closed && (edge.reader === peer || stream.publisher === peer)) {
          edge.closed = true;
          this.#invalidate(edge);
        }
    return false;
  }
  #grant(edge: Edge, kind: Kind) {
    try {
      return this.#owner.allow(edge.channel, kind);
    } catch {
      return false;
    }
  }
  #allowed(edge: Edge, kind: Kind) {
    if (!this.#open() || edge.closed) return false;
    const { reader, stream, channel } = edge;
    if (!this.#bound(reader) || !this.#bound(stream.publisher)) return false;
    if (channel.expires <= this.#now || !this.#grant(edge, 'observation')) {
      edge.closed = true;
      this.#invalidate(edge);
      return false;
    }
    if (kind === 'observation') return true;
    if ((kind === 'reply' ? channel.reply : channel.ask) && this.#grant(edge, kind)) return true;
    // The grant belongs to this direction and kind, not a single
    // callback. An observed loss retires prior uses and pending replies.
    for (const m of this.#messages.values())
      if (m.edge === edge && m.notice.kind === kind) this.#retire(m);
    return false;
  }
  #invalidate(edge: Edge) {
    for (const m of this.#messages.values())
      if (m.edge === edge) {
        m.stale = true;
        this.#queues.get(m.target)?.delete(m);
      }
    for (const l of [edge.forward, edge.reverse]) {
      l.received = l.issued;
      l.retired.clear();
      l.gap = false;
    }
  }
  #supported(edge: Edge, report: ReviewPublication, kind: Kind) {
    if (edge.stream.current !== report || !this.#allowed(edge, kind)) return false;
    try {
      const check = checkReviewPremise(report, this.#owner.originals(edge.channel, report));
      if (check.state === 'verified')
        return this.#allowed(edge, kind) && edge.stream.current === report;
    } catch {
      // Missing originals concern only this reader. Finish the other deliveries.
    }
    if (edge.stream.current === report) this.#invalidate(edge);
    return false;
  }
  #advanceLane(l: Lane) {
    while (l.retired.delete(l.received + 1)) l.received++;
    if (l.received === l.issued) l.gap = false;
  }
  #retire(m: Message) {
    if (m.stale) return;
    m.stale = true;
    this.#queues.get(m.target)?.delete(m);
    if (!m.sent) {
      m.lane.retired.add(m.notice.sequence);
      this.#advanceLane(m.lane);
    }
    const reply = this.#questions.get(m.question)?.answer;
    if (reply && reply !== m) this.#retire(reply);
  }
  #current(m: Message): boolean {
    if (m.stale) return false;
    const q = m.notice.kind === 'reply' ? this.#questions.get(m.question) : undefined;
    if (
      (m.notice.kind === 'reply' && (!q || q.answer !== m || !this.#current(q.message))) ||
      !this.#supported(m.edge, m.report, m.notice.kind)
    ) {
      this.#retire(m);
      return false;
    }
    return !m.stale;
  }
  #enqueue(edge: Edge, kind: Kind, question = 0) {
    const report = edge.stream.current;
    if (!report || !this.#supported(edge, report, kind)) return;
    const reverse = kind !== 'observation' && kind !== 'reply';
    const lane = reverse ? edge.reverse : edge.forward;
    const target = reverse ? edge.stream.publisher : edge.reader;
    const queue = this.#queues.get(target);
    if (queue) for (const prior of queue) this.#current(prior);
    if (
      !queue ||
      queue.size >= cap.entries ||
      this.#messages.size + this.#replayed >= this.#owner.receipts ||
      lane.gap
    )
      return;
    const notice = Object.freeze({ sequence: lane.issued + 1, kind });
    const bytes = serialisedByteLength({
      channel: edge.channel,
      notice,
      report,
      question,
      operation: this.#plan.operation,
      generation: this.#plan.generation,
    });
    if (
      !bytes ||
      this.#bytes + bytes > this.#owner.bytes ||
      [...queue].reduce((n, m) => n + m.bytes, bytes) > cap.queueBytes
    )
      return;
    const message: Message = {
      edge,
      lane,
      target,
      report,
      notice,
      bytes,
      question,
      sent: false,
      stale: false,
      used: false,
    };
    this.#messages.set(notice, message);
    queue.add(message);
    this.#bytes += bytes;
    lane.issued++;
    return message;
  }

  /** Every corrected report first invalidates ALL dependent readers,
   * including the ones without room for another delivery. */
  publish(actor: object, value: unknown) {
    if (!this.#open() || (serialisedByteLength(value) ?? Infinity) > 2048) return;
    const parsed = ReviewPublicationSchema.safeParse(value);
    if (!parsed.success) return;
    const report = Object.freeze(parsed.data);
    const stream = this.#streams.get(report.member);
    if (
      !stream ||
      !this.#is(stream.publisher, actor) ||
      stream.version !== report.version ||
      report.report !== stream.last + 1 ||
      report.content <= stream.content
    )
      return;
    for (const e of stream.edges) this.#invalidate(e);
    stream.last = report.report;
    stream.content = report.content;
    stream.current = report;
    let admitted = 0;
    for (const edge of stream.edges) if (this.#enqueue(edge, 'observation')) admitted++;
    return { admitted, blocked: stream.edges.length - admitted };
  }
  withdraw(actor: object, source: string, revision: number) {
    const stream = this.#streams.get(source);
    if (
      !this.#open() ||
      !stream ||
      !this.#is(stream.publisher, actor) ||
      stream.current?.report !== revision
    )
      return false;
    stream.current = undefined;
    for (const e of stream.edges) this.#invalidate(e);
    return true;
  }
  resolve(actor: object, source: string, capability: string, purpose: string) {
    const stream = this.#streams.get(source);
    if (
      stream &&
      stream.publisher.role === capability &&
      stream.edges.some(
        (e) =>
          e.channel.purpose === purpose && this.#is(e.reader, actor) && this.#allowed(e, 'clarify'),
      )
    )
      return { role: capability };
    return { reason: 'No eligible reader.' };
  }
  ask(actor: object, value: unknown) {
    if (
      !this.#open() ||
      this.#questions.size >= this.#owner.questions ||
      (serialisedByteLength(value) ?? Infinity) > 2048
    )
      return;
    const parsed = ReviewChallengeSchema.safeParse(value);
    if (!parsed.success) return;
    const { source, version, kind, report } = parsed.data;
    const stream = this.#streams.get(source);
    const edge = stream?.edges.find((e) => this.#is(e.reader, actor));
    if (
      !stream ||
      !edge ||
      stream.version !== version ||
      stream.current?.report !== report ||
      ![...this.#messages.values()].some(
        (m) =>
          m.edge === edge &&
          m.notice.kind === 'observation' &&
          m.used &&
          !m.stale &&
          m.report === stream.current,
      )
    )
      return;
    const id = this.#questions.size + 1;
    const message = this.#enqueue(edge, kind, id);
    if (!message) return;
    this.#questions.set(id, { message });
    return id;
  }
  reply(actor: object, question: number) {
    const entry = this.#questions.get(question);
    if (!entry || entry.answer || !entry.message.used || entry.message.stale) return false;
    const { edge } = entry.message;
    if (!this.#is(edge.stream.publisher, actor) || !this.#current(entry.message)) return false;
    const answer = this.#enqueue(edge, 'reply', question);
    if (!answer) return false;
    entry.answer = answer;
    return true;
  }
  /** Snapshot the host's authoritative queue. Sequencing is local, so
   * recovery never uses a reader-supplied high water mark. */
  pending(actor: object, recover = false) {
    const notices: Notice[] = [];
    if (!this.#open()) return notices;
    for (const [peer, queue] of this.#queues) {
      if (!this.#is(peer, actor)) continue;
      for (const m of queue)
        if (this.#current(m)) {
          if (recover && m.lane.gap && m.notice.sequence === m.lane.received + 1) {
            const remaining = [...queue].filter(
              (item) => item.lane === m.lane && this.#current(item),
            );
            let expected = m.lane.received;
            const charge = remaining.reduce((sum, item) => sum + item.bytes, 0);
            if (
              this.#bytes + charge > this.#owner.bytes ||
              this.#messages.size + this.#replayed + remaining.length > this.#owner.receipts ||
              !remaining.every((item) => {
                do {
                  expected++;
                } while (m.lane.retired.has(expected));
                return item.notice.sequence === expected && this.#current(item);
              })
            )
              continue;
            this.#bytes += charge;
            this.#replayed += remaining.length;
            m.lane.gap = false;
          }
          if (!m.lane.gap) notices.push(m.notice);
        }
    }
    return notices;
  }
  #replayed = 0;
  #eligible(actor: object, notice: Notice) {
    const m = this.#messages.get(notice);
    if (!m || !this.#is(m.target, actor) || !this.#current(m)) return;
    return m;
  }
  /** Bind the physical host and its exact reviewed execution.
   * An actor from another operation has no matching identity. */
  connected(actor: object, project: string, chat: string, destination: string, blind: boolean) {
    if (!this.#open() || this.#plan.project !== project || this.#plan.chat !== chat) return false;
    for (const peer of this.#actors.keys())
      if (this.#is(peer, actor)) return peer.destination === destination && peer.blind === blind;
    return false;
  }
  preview(actor: object, notice: Notice) {
    const m = this.#eligible(actor, notice);
    if (!m || m.sent || m.lane.gap || notice.sequence !== m.lane.received + 1) return;
    return this.#body(m);
  }
  #applicable(m: Message, check: string) {
    if (m.stale || this.#retiredChecks.get(m)?.has(check)) return false;
    try {
      if (this.#owner.check(m.target, check)) return !m.stale;
    } catch {
      // An unavailable check cannot support this conclusion again.
    }
    for (const prior of this.#depends.get(check) ?? []) {
      if (prior.target !== m.target) continue;
      const retired = this.#retiredChecks.get(prior) ?? new Set<string>();
      retired.add(check);
      this.#retiredChecks.set(prior, retired);
    }
    return false;
  }
  retained(actor: object, notice: Notice, check?: string) {
    const m = this.#eligible(actor, notice);
    if (!m?.sent) return false;
    if (check === undefined) return true;
    const deps = this.#depends.get(check);
    return !!deps?.has(m) && [...deps].every((d) => this.#current(d) && this.#applicable(d, check));
  }
  /** Called synchronously on the physical send path. A request never
   * receives a role, prior opinion, free text or an execution handle. */
  send(actor: object, notice: Notice) {
    const m = this.#eligible(actor, notice);
    if (!m || m.sent || m.lane.gap) return;
    if (notice.sequence !== m.lane.received + 1) {
      m.lane.gap = true;
      return;
    }
    m.lane.received++;
    this.#advanceLane(m.lane);
    m.sent = true;
    this.#queues.get(m.target)?.delete(m);
    return this.#body(m);
  }
  #body(m: Message) {
    const { notice } = m;
    const { member, version, unit, value } = m.report;
    if (notice.kind === 'observation' || notice.kind === 'reply')
      return Object.freeze({ kind: notice.kind, member, version, unit, value });
    return Object.freeze({ kind: notice.kind, member, version });
  }
  /** Only a verified application of an original observation or a
   * correlated reply can support a consumer's own assigned checks. */
  use(actor: object, notice: Notice, checks: readonly string[]) {
    const m = this.#eligible(actor, notice);
    if (
      !m ||
      !m.sent ||
      m.used ||
      checks.length > REVIEW_LIMITS.observations ||
      new Set(checks).size !== checks.length
    )
      return false;
    const fact = m.notice.kind === 'observation' || m.notice.kind === 'reply';
    if (!fact && checks.length) return false;
    if (
      checks.some((id) => !this.#applicable(m, id)) ||
      new Set([...this.#depends.keys(), ...checks]).size > REVIEW_LIMITS.observations ||
      this.#eligible(actor, notice) !== m
    )
      return false;
    for (const id of checks) {
      const deps = this.#depends.get(id) ?? new Set<Message>();
      for (const prior of deps)
        if (prior.edge === m.edge && (prior.stale || this.#retiredChecks.get(prior)?.has(id)))
          deps.delete(prior);
      deps.add(m);
      this.#depends.set(id, deps);
    }
    m.used = true;
    return true;
  }
  inspect(operator: object) {
    if (operator !== this.#owner.operator) return;
    this.#open();
    for (const m of this.#messages.values()) this.#current(m);
    const stale = [...this.#depends]
      .filter(([id, deps]) => [...deps].some((m) => !this.#applicable(m, id)))
      .map(([id]) => id);
    const unanswered = [...this.#questions]
      .filter(([, q]) => !q.answer?.used || q.answer.stale || q.message.stale)
      .map(([id]) => id);
    return {
      closed: this.#closed,
      receipts: this.#messages.size + this.#replayed,
      bytes: this.#bytes,
      stale,
      unanswered,
      exposures: [...this.#messages.values()].filter((m) => m.sent).length,
      pending: [...this.#queues.values()].reduce((sum, queue) => sum + queue.size, 0),
    };
  }
  close() {
    if (this.#closed) return;
    this.#closed = true;
    for (const stream of this.#streams.values()) {
      stream.current = undefined;
      for (const edge of stream.edges) this.#invalidate(edge);
    }
  }
}
