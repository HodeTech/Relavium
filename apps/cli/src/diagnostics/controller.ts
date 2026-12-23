import { batchStamp } from './disk.js';
import { randomBytes } from 'node:crypto';
import { diagnosticFact, type DiagnosticFact } from '@relavium/shared';
import type { InvocationRegistry, RemainingBudget } from '../process/invocation-registry.js';
import { DiagnosticChannel, type Link, type Lifetime } from './channel.js';
import { IncidentQueue } from './queue.js';
import type { Answer, Binding, Reply, Request } from './protocol.js';
import { type Issue, hasLoss, noLoss } from './schema.js';

export type Transport = (lifetime: Lifetime) => Link;
type End = Extract<Request, { kind: 'finish' }>;
interface Running {
  unverified?: true;
  end?: End;
  resolvingEnd?: Promise<boolean>;
  priorLoss: ReturnType<typeof noLoss>;
  active: Binding;
  recording: string;
  reserved: boolean;
  queue: IncidentQueue;
  until: number;
  lastWall: number;
  lastElapsed: number;
  paused?: Issue;
  connectionPause?: true;
  saving?: Promise<boolean>;
  unconfirmed: number;
  previous: string | null;
  saved: number;
  lastSave?: number;
  sealing: boolean;
  switching?: boolean;
  interruptedSwitch?: true;
  finishing?: boolean;
}
interface Confirmation {
  review: Reply<'review'>;
  previous: Binding | null;
}
export interface Health {
  pending: number;
  saved: number;
  lastSave?: number;
  active: boolean;
  paused?: Issue;
  lost: ReturnType<typeof noLoss>;
  discarded: number;
  uncertain: number;
  endUnconfirmed?: true;
  intakeSuspended?: true;
}
const empty = (): Health => ({
  active: false,
  pending: 0,
  saved: 0,
  lost: noLoss(),
  discarded: 0,
  uncertain: 0,
});
const fail = (reason: Issue): Answer => ({ kind: 'failed', reason });
const now = () => performance.now();
const id = () => randomBytes(16).toString('hex');

export class DiagnosticController {
  #link: Link | undefined;
  #session: Running | undefined;
  #last = empty();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #idle: ReturnType<typeof setTimeout> | undefined;
  #poll: ReturnType<typeof setInterval> | undefined;
  #checking = false;
  #ending = false;
  #budget: RemainingBudget | undefined;
  #resumeGeneration: string | undefined;
  #pending: Confirmation | undefined;
  readonly #warning = () => this.observe({ site: 'runtime_warning' });
  readonly #listeners = new Set<() => void>();
  #changed = false;
  #operator: Binding | null = null;
  #managementTicket: string | undefined;
  #disconnect: Promise<void> | undefined;
  constructor(readonly connect: Transport) {}
  subscribe(change: () => void) {
    this.#listeners.add(change);
    return () => {
      this.#listeners.delete(change);
    };
  }
  #notify() {
    if (this.#changed || !this.#listeners.size) return;
    this.#changed = true;
    queueMicrotask(() => {
      this.#changed = false;
      for (const listener of this.#listeners)
        try {
          listener();
        } catch {
          /* Observer only. */
        }
    });
  }
  health(): Health {
    const s = this.#session;
    if (!s) return { ...this.#last, lost: { ...this.#last.lost } };
    return {
      ...empty(),
      active: true,
      pending: s.queue.length,
      saved: s.saved,
      lost: {
        warn: s.priorLoss.warn + s.queue.lost.warn,
        error: s.priorLoss.error + s.queue.lost.error,
        fatal: s.priorLoss.fatal + s.queue.lost.fatal,
        rejected: s.priorLoss.rejected + s.queue.lost.rejected,
        ...(s.priorLoss.interrupted || s.queue.lost.interrupted ? { interrupted: true } : {}),
      },
      ...(s.unverified ? { intakeSuspended: true } : {}),
      ...(s.end ? { endUnconfirmed: true } : {}),
      ...(s.paused ? { paused: s.paused } : {}),
      ...(s.lastSave === undefined ? {} : { lastSave: s.lastSave }),
    };
  }
  revision() {
    return this.#session?.active.revision;
  }
  previousHealth() {
    return { ...this.#last, lost: { ...this.#last.lost } };
  }
  status() {
    const h = this.health();
    if (!h.active) {
      if (h.endUnconfirmed || h.uncertain || h.discarded || hasLoss(h.lost))
        return 'Diagnostics incomplete';
      if (h.paused && h.paused !== 'expired' && h.paused !== 'withdrawn')
        return 'Diagnostics paused';
      return undefined;
    }
    if (h.paused) return 'Diagnostics paused';
    if (hasLoss(h.lost)) return 'Diagnostics partial';
    return 'Diagnostics on';
  }
  #valid(s: Running) {
    if (s !== this.#session) return false;
    const wall = Date.now(),
      elapsed = now();
    if (
      wall < s.lastWall ||
      elapsed < s.lastElapsed ||
      (s.active.until !== null && wall >= s.active.until) ||
      elapsed >= s.until
    ) {
      void this.#send({ kind: 'retire', generation: s.active.generation }).then((answer) => {
        if (
          answer.kind !== 'stopped' &&
          !(answer.kind === 'failed' && answer.reason === 'withdrawn') &&
          !this.#session &&
          this.#last.paused === 'expired'
        ) {
          this.#last.paused = 'uncertain';
          this.#notify();
        }
      });
      this.#deactivate(s, 'expired');
      return false;
    }
    s.lastWall = wall;
    s.lastElapsed = elapsed;
    return true;
  }
  // A settings edit may fail and leave the old authority live. Track
  // suppressed intake, never its payload. A final Stop has no resume.
  #interrupted(s: Running) {
    if (s.switching) {
      s.interruptedSwitch = true;
      s.queue.lost.interrupted = true;
    }
  }
  get queue() {
    const s = this.#session;
    if (s?.sealing) this.#interrupted(s);
    return s && !s.unverified && !s.sealing && this.#valid(s) ? s.queue : undefined;
  }
  observe(fact: DiagnosticFact) {
    const s = this.#session;
    if (!s || s.unverified || !this.#valid(s)) return;
    if (s.sealing && diagnosticFact(fact)?.site !== 'process_fatal') {
      this.#interrupted(s);
      return;
    }
    if (s.finishing) {
      // The close transaction is already on the wire.
      s.queue.lost.fatal++;
      this.#notify();
      return;
    }
    try {
      const level = s.queue.add(fact, s.lastWall, s.lastElapsed);
      if (level === 'fatal' && !s.sealing) void this.save();
      else this.#schedule(s);
      this.#notify();
    } catch {
      s.queue.lost.rejected++;
    }
  }
  #activate(active: Binding) {
    const current = this.#session;
    if (current?.active.generation === active.generation) {
      current.active = active;
      this.#schedule(current);
      return;
    }
    if (current) this.#deactivate(current, 'withdrawn');
    if (this.#ending) return;
    const wall = Date.now(),
      elapsed = now();
    const s: Running = {
      active,
      recording: id(),
      reserved: false,
      previous: null,
      unconfirmed: 0,
      saved: 0,
      queue: new IncidentQueue(),
      priorLoss: noLoss(),
      lastWall: wall,
      lastElapsed: elapsed,
      until: active.until === null ? Infinity : elapsed + active.until - wall,
      sealing: false,
    };
    this.#session = s;
    if (!this.#valid(s)) return;
    clearTimeout(this.#idle);
    process.on('warning', this.#warning);
    this.#poll = setInterval(() => void this.#check(s), 1000);
    this.#poll.unref();
    this.#schedule(s);
    this.#notify();
    return this.#check(s);
  }
  #deactivate(s: Running, issue?: Issue) {
    if (this.#session !== s) return;
    clearTimeout(this.#timer);
    clearInterval(this.#poll);
    process.off('warning', this.#warning);
    const uncertain = Math.min(s.queue.length, s.unconfirmed);
    this.#last = {
      ...this.health(),
      pending: 0,
      active: false,
      discarded: s.queue.length - uncertain,
      uncertain,
      ...(s.previous ? { endUnconfirmed: true } : {}),
      ...(issue ? { paused: issue } : {}),
    };
    this.#session = undefined;
    this.#notify();
    if (!this.#ending) this.#idleClose();
  }
  #schedule(s: Running) {
    if (this.#session !== s || s.sealing || this.#ending) return;
    clearTimeout(this.#timer);
    const first = s.queue.oldest;
    let due = s.until;
    if (first !== undefined && !s.saving && !s.paused) {
      due = Math.min(due - 500, s.queue.pressure ? now() : first + s.active.interval * 1000);
    }
    if (!Number.isFinite(due)) return;
    if (due <= now() && first !== undefined && !s.saving && !s.paused) {
      void this.#save(s, false);
      return;
    }
    this.#timer = setTimeout(
      () => {
        if (this.#valid(s) && s.queue.length && !s.paused) void this.#save(s, false);
      },
      Math.max(1, due - now()),
    );
    this.#timer.unref();
  }
  async #check(s: Running) {
    if (this.#checking || s.sealing || this.#ending || !this.#valid(s)) return;
    this.#checking = true;
    try {
      const answer = await this.#send({ kind: 'poll', generation: s.active.generation });
      if (!this.#valid(s) || s.sealing) return;
      if (answer.kind === 'active') {
        const changed = s.active.interval !== answer.active.interval;
        if (s.active.revision !== answer.active.revision) this.#notify();
        s.active = answer.active;
        const resumed = s.connectionPause && !s.unconfirmed && !s.end && !s.saving && !s.unverified;
        if (resumed) {
          delete s.paused;
          delete s.connectionPause;
          this.#notify();
        }
        if (changed || resumed) this.#schedule(s);
      } else if (answer.kind === 'failed' && answer.reason !== 'busy')
        this.#failed(s, answer.reason, true);
    } finally {
      this.#checking = false;
    }
  }
  #failed(s: Running, reason: Issue, connection = false) {
    if (reason === 'expired' || reason === 'withdrawn' || reason === 'authority') {
      this.#deactivate(s, reason);
      return;
    }
    // Only a transport interruption can recover on a poll. A failed save
    // or ambiguous publication still needs a reviewed, exact retry.
    if (connection) {
      if (s.paused && !s.connectionPause) return;
      if (
        !s.unconfirmed &&
        !s.end &&
        (reason === 'unavailable' ||
          reason === 'busy' ||
          reason === 'uncertain' ||
          reason === 'timeout')
      )
        s.connectionPause = true;
    } else delete s.connectionPause;
    s.paused = reason;
    this.#schedule(s);
    this.#notify();
  }
  #save(s: Running, explicit: boolean): Promise<boolean> {
    if (s.saving) return s.saving;
    if (!this.#valid(s) || (!explicit && s.paused)) return Promise.resolve(false);
    const flight = s.queue.begin();
    if (!flight) return Promise.resolve(true);
    const before = s.unconfirmed;
    let reserving = false;
    const send = async (): Promise<Answer> => {
      if (s.end && !(await this.#resolveEnd(s))) return fail(s.paused ?? 'uncertain');
      if (!this.#valid(s)) return fail('withdrawn');
      const target = { generation: s.active.generation, recording: s.recording };
      if (!s.reserved) {
        reserving = true;
        const reply = await this.#send({ kind: 'reserve', ...target });
        if (reply.kind !== 'reserved') return reply;
        reserving = false;
        if (!this.#valid(s)) return fail('expired');
        s.reserved = true;
      }
      s.unconfirmed = flight.rows.length;
      return this.#send({ kind: 'save', ...target, previous: s.previous, ...flight });
    };
    const job = send()
      .then((result) => {
        if (s !== this.#session) return false;
        if (result.kind !== 'saved' || result.count !== flight.rows.length) {
          if (
            result.kind === 'failed' &&
            result.reason !== 'uncertain' &&
            result.reason !== 'timeout' &&
            result.reason !== 'unavailable'
          )
            s.unconfirmed = before;
          // A reservation contains no rows. Losing that reply cannot
          // have published a batch, so a verified reconnect may retry.
          this.#failed(s, result.kind === 'failed' ? result.reason : 'uncertain', reserving);
          return false;
        }
        s.unconfirmed = 0;
        s.previous = batchStamp(flight.rows);
        s.queue.accept(flight);
        s.saved += result.count;
        s.lastSave = Date.now();
        s.active = result.active;
        delete s.paused;
        return true;
      })
      .finally(() => {
        delete s.saving;
        this.#schedule(s);
        this.#notify();
      });
    s.saving = job;
    return job;
  }
  #resolveEnd(s: Running): Promise<boolean> {
    if (s.resolvingEnd) return s.resolvingEnd;
    const end = s.end;
    if (!end) return Promise.resolve(true);
    const pending = this.#send(end)
      .then((result) => {
        if (!this.#valid(s)) return false;
        if (result.kind !== 'finished') {
          this.#failed(s, result.kind === 'failed' ? result.reason : 'uncertain');
          return false;
        }
        delete s.end;
        this.#notify();
        return true;
      })
      .finally(() => {
        delete s.resolvingEnd;
      });
    s.resolvingEnd = pending;
    return pending;
  }
  async save() {
    const s = this.#session;
    if (!s) return false;
    if (s.end && !(await this.#resolveEnd(s))) return false;
    if (!s.queue.length && s.paused) {
      const answer = await this.#send({ kind: 'poll', generation: s.active.generation });
      if (!this.#valid(s)) return false;
      if (answer.kind !== 'active' || answer.active.generation !== s.active.generation) {
        this.#failed(s, answer.kind === 'failed' ? answer.reason : 'withdrawn');
        return false;
      }
      s.active = answer.active;
      delete s.paused;
      this.#schedule(s);
      this.#notify();
    }
    const prefix = s.queue.length;
    const expected = s.saved + prefix;
    if (!(await this.#save(s, true))) return false;
    if (s.saved < expected && s.queue.length) return this.#save(s, true);
    return true;
  }
  async #finish(s: Running) {
    s.sealing = true;
    clearTimeout(this.#timer);
    if (s.end && !(await this.#resolveEnd(s))) return false;
    // Only a fatal can arrive while sealing. Join its suffix before
    // issuing finish, even if it arrived during a pending normal save.
    while (s.queue.length) if (!(await this.save())) return false;
    if (!s.previous) return true;
    s.finishing = true;
    let end: End = {
      kind: 'finish',
      generation: s.active.generation,
      recording: s.recording,
      previous: s.previous,
      lost: { ...s.queue.lost },
    };
    const withLateFatal = (sent: End): End => ({
      ...sent,
      lateFatalFrom: sent.lost.fatal,
      lost: { ...sent.lost, fatal: s.queue.lost.fatal },
    });
    let result = await this.#send(end);
    // A fatal during the close transaction cannot enter the sealed batch.
    // Amend only its loss counter, once, inside the original shutdown budget.
    const lateFatal = s === this.#session && s.queue.lost.fatal > end.lost.fatal;
    if (!lateFatal) return this.#recordEnd(s, end, result);
    end = withLateFatal(end);
    if (result.kind === 'finished')
      result = this.#budget?.remainingMs() === 0 ? fail('timeout') : await this.#send(end);
    // A second fatal can land while the amendment is in flight. Keep
    // that delta unconfirmed without extending the shutdown budget.
    if (result.kind === 'finished' && s.queue.lost.fatal > end.lost.fatal) {
      end = withLateFatal(end);
      result = fail('uncertain');
    }
    return this.#recordEnd(s, end, result);
  }
  #recordEnd(s: Running, end: End, result: Answer) {
    delete s.finishing;
    if (s !== this.#session) return false;
    s.previous = null;
    if (result.kind === 'finished') return true;
    // Never reopen a possibly sealed file. If the operator cancels a
    // switch, keep new events apart until this exact end is resolved.
    s.end = end;
    s.priorLoss = this.health().lost;
    s.queue = new IncidentQueue();
    if (s.unverified || s.interruptedSwitch) s.queue.lost.interrupted = true;
    s.recording = id();
    s.reserved = false;
    this.#failed(s, result.kind === 'failed' ? result.reason : 'uncertain');
    return false;
  }
  #idleClose() {
    clearTimeout(this.#idle);
    if (this.#session || this.#ending) return;
    this.#idle = setTimeout(() => void this.#close(), this.#pending ? 125000 : 15000);
    this.#idle.unref();
  }
  async #close() {
    const link = this.#link;
    if (!link) return this.#disconnect;
    this.#link = undefined;
    clearTimeout(this.#idle);
    this.#pending = undefined;
    this.#managementTicket = undefined;
    this.#disconnect = link.close().catch(() => undefined);
    await this.#disconnect;
  }
  #open() {
    if (this.#link) return this.#link;
    if (this.#ending) return;
    const link = this.connect({
      stop: (budget) => {
        if (this.#link !== link) return;
        this.#ending = true;
        this.#budget = budget;
        clearTimeout(this.#timer);
        clearTimeout(this.#idle);
        clearInterval(this.#poll);
        if (
          budget.deadline() !== undefined &&
          budget.remainingMs() !== 0 &&
          this.#session?.queue.length
        )
          void this.#save(this.#session, true);
      },
      drain: async (budget) => {
        if (this.#link !== link) return;
        await this.drain(budget);
      },
      lost: () => {
        if (this.#link !== link) return;
        if (this.#session) {
          this.#session.unverified = true;
          // Record only the break in coverage. Never count observations
          // during the suspension or mutate a batch already in flight.
          this.#session.queue.lost.interrupted = true;
          this.#failed(this.#session, 'uncertain', true);
        }
        void this.#close();
      },
    });
    this.#link = link;
    return link;
  }
  #retryDelays(input: Request) {
    // Nonblocking locks. A short bounded retry is only for contention,
    // never for a business operation or an uncertain write.
    // Simultaneous short commands each take several durable locks.
    // Give their participants room to finish. Polls and interactive
    // reviews must remain responsive. Never extend a termination budget.
    const delivery =
      input.kind === 'join' ||
      input.kind === 'reserve' ||
      input.kind === 'save' ||
      input.kind === 'finish';
    return delivery ? [12, 32, 64, 110, 155, 188, 212, 237] : [12, 32, 64, 110];
  }
  async #send(input: Request): Promise<Answer> {
    try {
      if (!this.#link && this.#disconnect) await this.#disconnect;
      const link = this.#open();
      if (!link) return fail('unavailable');
      clearTimeout(this.#idle);
      const send = async () => {
        const participant = this.#session;
        const reply = await link.send(input);
        // Only a current writer proving the same live generation can
        // reopen intake. A late reply from a disconnected writer cannot.
        if (this.#link !== link) return fail('uncertain');
        if (
          participant?.unverified &&
          participant === this.#session &&
          (reply.kind === 'active' || reply.kind === 'saved') &&
          reply.active.generation === participant.active.generation
        ) {
          delete participant.unverified;
          this.#notify();
        }
        if (reply.kind === 'failed' && reply.reason === 'authority') {
          this.#resumeGeneration = undefined;
          if (participant) this.#deactivate(participant, 'authority');
        }
        return reply;
      };
      const result = await send();
      if (result.kind !== 'failed' || result.reason !== 'busy') return result;
      const delays = this.#retryDelays(input);
      for (const ms of delays) {
        if (this.#link !== link) return fail('uncertain');
        const remaining = this.#budget?.remainingMs();
        if (remaining !== undefined && remaining <= ms) return result;
        await new Promise<void>((resolve) => setTimeout(resolve, ms));
        if (this.#link !== link || this.#budget?.remainingMs() === 0) return result;
        const retried = await send();
        if (retried.kind !== 'failed' || retried.reason !== 'busy') return retried;
      }
      return result;
    } catch {
      return fail('unavailable');
    } finally {
      this.#idleClose();
    }
  }
  async join(candidate: string) {
    const result = await this.#send({ kind: 'join', candidate });
    // Synchronous command loading can keep an otherwise ready IPC reply
    // behind its timeout. Finish the bounded first poll before dispatch.
    if (result.kind === 'active') await this.#activate(result.active);
    else {
      if (result.kind === 'failed' && result.reason !== 'expired' && result.reason !== 'withdrawn')
        this.#last.paused = result.reason;
      await this.#close();
    }
  }
  async drain(budget?: RemainingBudget) {
    this.#ending = true;
    this.#budget ??= budget;
    const s = this.#session;
    try {
      if (s && budget?.remainingMs() !== 0) await this.#finish(s);
    } finally {
      if (s) this.#deactivate(s);
      await this.#close();
    }
  }
  #reviewAccepted(
    answer: Reply<'view'>,
    pending: Confirmation,
    current: Running | undefined,
    switching: boolean | undefined,
  ) {
    const { review, previous } = pending;
    if (switching && current) this.#deactivate(current);
    this.#operator = answer.state.active;
    this.#folder = answer.state.settings.folder;
    if (
      answer.state.active &&
      (review.change === 'start' ||
        (current !== undefined &&
          previous?.generation === current.active.generation &&
          (switching || this.#session === current)))
    )
      void this.#activate(answer.state.active);
  }
  #switchFailed(current: Running, answer: Answer) {
    // A sealed recording cannot be reopened. Only a fresh view of the
    // same authority can permit a new local queue after a rejected edit.
    if (
      this.#session === current &&
      answer.kind === 'failed' &&
      ['changed', 'busy', 'unsafe', 'quota'].includes(answer.reason) &&
      !current.end &&
      !current.queue.length
    )
      this.#resumeGeneration = current.active.generation;
    this.#deactivate(current, 'uncertain');
  }
  #observeAnswer(result: Answer) {
    if (result.kind === 'view') {
      const participant = this.#session;
      if (participant && participant.active.generation !== result.state.active?.generation)
        this.#deactivate(participant, 'withdrawn');
      const resume = this.#resumeGeneration;
      this.#resumeGeneration = undefined;
      if (!participant && result.state.active && resume === result.state.active.generation) {
        void this.#activate(result.state.active);
        // The old recording was already sealed. Coverage between the
        // failed edit and this fresh authority check was not continuous.
        if (this.#session) this.#session.queue.lost.interrupted = true;
      }
      this.#operator = result.state.active;
      this.#folder = result.state.settings.folder;
    }
    if (result.kind === 'review') {
      this.#pending = { review: result, previous: this.#operator };
      this.#idleClose();
    }
    if (result.kind === 'preview' || result.kind === 'removal' || result.kind === 'repair') {
      this.#managementTicket = result.ticket;
      this.#pending = undefined;
      clearTimeout(this.#idle);
      if (!this.#session) {
        this.#idle = setTimeout(() => void this.#close(), 125000);
        this.#idle.unref();
      }
    }
  }
  async #stopRecording(input: Extract<OperatorRequest, { kind: 'stop' }>): Promise<Answer> {
    const current = this.#session;
    if (current && current.active.generation !== input.generation) return fail('changed');
    if (current) {
      try {
        await this.#finish(current);
      } finally {
        this.#deactivate(current);
      }
    }
    const stopped = await this.#send(input);
    if (stopped.kind === 'stopped') {
      this.#resumeGeneration = undefined;
      this.#operator = null;
      delete this.#last.paused;
      this.#notify();
      await this.#close();
    }
    return stopped;
  }
  async #confirmReview(
    input: Extract<OperatorRequest, { kind: 'confirm' }>,
    pending: Confirmation,
  ): Promise<Answer> {
    const { review, previous } = pending;
    this.#pending = undefined;
    const current = this.#session;
    const switching =
      current &&
      previous?.generation === current.active.generation &&
      (previous.until !== review.until || this.#folder !== review.settings.folder);
    if (switching) {
      current.switching = true;
      const saved = await this.#finish(current);
      if (!saved && !input.discard) {
        current.sealing = false;
        delete current.switching;
        delete current.interruptedSwitch;
        this.#notify();
        this.#schedule(current);
        return fail('incomplete');
      }
    }
    const answer = await this.#send({ kind: 'confirm', ticket: input.ticket });
    if (answer.kind === 'view') this.#reviewAccepted(answer, pending, current, switching);
    else if (switching) this.#switchFailed(current, answer);
    return answer;
  }
  async request(input: OperatorRequest): Promise<Answer> {
    if (this.#ending) return fail('closed');
    if (input.kind !== 'confirm') {
      this.#pending = undefined;
      this.#managementTicket = undefined;
    }
    if (input.kind === 'stop') return this.#stopRecording(input);
    if (input.kind === 'confirm' && this.#pending?.review.ticket === input.ticket)
      return this.#confirmReview(input, this.#pending);
    if (input.kind === 'confirm') {
      if (input.ticket !== this.#managementTicket) return fail('changed');
      this.#managementTicket = undefined;
    }
    const result = await this.#send(
      input.kind === 'confirm' ? { kind: 'confirm', ticket: input.ticket } : input,
    );
    this.#observeAnswer(result);
    return result;
  }
  #folder: string | undefined;
}
export type OperatorRequest =
  | Exclude<
      Request,
      { kind: 'join' | 'reserve' | 'retire' | 'save' | 'poll' | 'finish' | 'confirm' }
    >
  | { kind: 'confirm'; ticket: string; discard?: boolean };
export function controller(registry: InvocationRegistry, home: string) {
  return new DiagnosticController((lifetime) => DiagnosticChannel.open(registry, home, lifetime));
}
