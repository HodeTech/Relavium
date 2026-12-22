import { fork, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { dirname } from 'node:path';
import { titleEntry, DIAGNOSTIC_CHILD } from '../process/title-entry.js';
import type {
  InvocationRegistry,
  NativeOwner,
  OwnerRetirement,
  RemainingBudget,
} from '../process/invocation-registry.js';
import {
  frame,
  incoming,
  outgoing,
  readFrame,
  type Answer,
  type Incoming,
  type Outgoing,
  type Request,
} from './protocol.js';
import { type Issue } from './schema.js';

export interface Link {
  send(input: Request, wait?: number): Promise<Answer>;
  close(): Promise<void>;
}
export interface Lifetime {
  stop: (budget: RemainingBudget) => void;
  drain: (budget: RemainingBudget) => Promise<void>;
  lost: () => void;
}
const fail = (reason: Issue): Answer => ({ kind: 'failed', reason });

/** Register before fork. A timeout can end a request but cannot acknowledge
 * that a dispatched write failed or retire a live native process. */
export class DiagnosticChannel implements Link {
  readonly #token = randomBytes(16).toString('hex');
  readonly #child: ChildProcess;
  readonly #exit: Promise<OwnerRetirement>;
  #reply: ((value: unknown) => void) | undefined;
  #seq = 0;
  #lost = false;
  #closed = false;
  #closing = false;
  #ready?: Promise<Outgoing>;
  #queue = Promise.resolve();
  #depth = 0;
  static open(registry: InvocationRegistry, home: string, lifetime: Lifetime) {
    const channel = new DiagnosticChannel(registry, lifetime);
    channel.#ready = channel.#request({ kind: 'open', home }, 2500);
    return channel;
  }
  private constructor(
    readonly registry: InvocationRegistry,
    readonly lifetime: Lifetime,
  ) {
    const entry = titleEntry();
    if (!entry || !process.getuid) throw new Error('Unsupported diagnostic process');
    let retired: (value: OwnerRetirement) => void = () => undefined;
    this.#exit = new Promise((resolve) => {
      retired = resolve;
    });
    const owner: NativeOwner = {
      kind: 'native-pid',
      diagnosticWriter: true,
      retired: this.#exit,
      classifyFailure: () => 'cli_internal',
      stop: (budget) => {
        try {
          lifetime.stop(budget);
        } catch {
          this.#kill();
        }
        if (budget.remainingMs() === 0) this.#kill();
      },
      join: async (budget) => {
        try {
          await registry.beforeDiagnosticDrain();
          // A final write can return before Node reports EPIPE. Let already
          // queued stream callbacks run before sealing an ordinary session.
          // A finite shutdown keeps its original deadline and immediate flush.
          if (budget.deadline() === undefined)
            await new Promise<void>((resolve) => setImmediate(resolve));
          if (budget.remainingMs() !== 0) await lifetime.drain(budget);
        } catch {
          /* Drain is strictly subordinate to the command. */
        } finally {
          await this.close();
        }
      },
      mayReap: () => !this.#closed,
      reap: (budget) => {
        if (budget.remainingMs() === 0) this.#kill();
      },
      budgetChanged: (budget) => {
        if (budget.remainingMs() === 0) this.#kill();
      },
      exitReap: () => this.#kill(),
    };
    const lease = registry.register(owner);
    try {
      lease.assertAdmitting();
      this.#child = fork(entry, [DIAGNOSTIC_CHILD], {
        execPath: process.execPath,
        execArgv: [],
        cwd: dirname(entry),
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
        serialization: 'json',
        env: {
          RELAVIUM_DIAGNOSTIC_CHANNEL: this.#token,
          RELAVIUM_DIAGNOSTIC_PARENT: String(process.pid),
        },
      });
    } catch (error) {
      this.#closed = true;
      retired({ kind: 'settled' });
      throw error;
    }
    const exited = () => {
      if (this.#closed) return;
      this.#closed = true;
      if (!this.#closing) this.#break();
      this.#reply?.(undefined);
      retired({ kind: 'settled' });
    };
    this.#child.once('exit', exited);
    this.#child.once('close', exited);
    this.#child.on('error', () => this.#break());
    this.#child.once('disconnect', () => {
      if (!this.#closing) this.#break();
    });
    this.#child.on('message', (message: unknown) => {
      if (!this.#reply) this.#break();
      else this.#reply(message);
    });
  }
  #kill() {
    if (this.#closed) return;
    try {
      if (this.#child.pid !== undefined) this.#child.kill('SIGKILL');
    } catch {
      /* No acknowledgement until actual exit. */
    }
  }
  #break() {
    if (this.#lost) return;
    this.#lost = true;
    this.#reply?.(undefined);
    this.#kill();
    if (!this.#closing)
      try {
        this.lifetime.lost();
      } catch {
        /* No recursive failures. */
      }
  }
  #request(input: Incoming, wait: number): Promise<Outgoing> {
    const child = this.#child;
    const ms = Math.min(wait, this.registry.budget.remainingMs() ?? wait);
    if (this.#lost || this.#closed || this.#closing || !child.connected || ms <= 0)
      return Promise.resolve(fail('uncertain'));
    return new Promise((resolve) => {
      const n = ++this.#seq;
      const timer = setTimeout(() => this.#break(), ms);
      this.#reply = (raw) => {
        this.#reply = undefined;
        clearTimeout(timer);
        const result = readFrame(outgoing, this.#token, n, raw);
        if (!result) this.#break();
        resolve(result ?? fail('uncertain'));
      };
      try {
        child.send(frame(incoming, this.#token, n, input), (err) => {
          if (err) this.#break();
        });
      } catch {
        this.#break();
      }
    });
  }
  send(input: Request, wait = 2500): Promise<Answer> {
    if (this.#depth >= 8) return Promise.resolve(fail('busy'));
    this.#depth++;
    const value = this.#queue
      .then(async () => {
        const ready = await this.#ready;
        if (!ready) return fail('unavailable');
        if (ready.kind !== 'ready') return ready.kind === 'failed' ? ready : fail('unavailable');
        const reply = await this.#request(input, wait);
        if (reply.kind === 'ready') {
          this.#break();
          return fail('uncertain');
        }
        return reply;
      })
      .catch(() => fail('uncertain'))
      .finally(() => {
        this.#depth--;
      });
    this.#queue = value.then(() => undefined);
    return value;
  }
  async close() {
    if (this.#closed) return;
    this.#closing = true;
    this.#reply?.(undefined);
    try {
      if (this.#child.connected) this.#child.disconnect();
    } catch {
      this.#kill();
    }
    const timeout = setTimeout(
      () => this.#kill(),
      Math.min(200, this.registry.budget.remainingMs() ?? 200),
    );
    try {
      await this.#exit;
    } finally {
      clearTimeout(timeout);
    }
  }
}
