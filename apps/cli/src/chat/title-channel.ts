import { fork, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { dirname } from 'node:path';
import { titleEntry, TITLE_CHILD } from '../process/title-entry.js';
import {
  checkedTitleFrame,
  titleCommand,
  titleResponse,
  type TitleResponse,
  type TitleStep,
} from './title-protocol.js';

function failure() {
  return new Error('The title accounting process did not confirm its work.');
}

/** One channel, one attempt, a single in-flight message. No inherited options
 * or streams. Keep joining the actual process if its native write is slow. */
export class TitleChannel {
  readonly #child: ChildProcess;
  readonly #channel = randomUUID();
  readonly #attemptId: string;
  readonly #closed: Promise<boolean>;
  #receive: ((value: unknown) => void) | undefined;
  #next = 0;
  #broken = false;
  #last: Promise<void> = Promise.resolve();
  #done = false;

  constructor(attemptId: string) {
    const entry = titleEntry();
    if (!entry || !process.getuid) throw failure();
    this.#attemptId = attemptId;
    const child = fork(entry, [TITLE_CHILD], {
      execPath: process.execPath,
      execArgv: [],
      cwd: dirname(entry),
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      env: { RELAVIUM_TITLE_CHANNEL: this.#channel, RELAVIUM_TITLE_PARENT: String(process.pid) },
      serialization: 'json',
    });
    this.#child = child;
    this.#closed = new Promise((resolve) => {
      // An explicitly disconnected IPC-only child can exit without a
      // subsequent stdio close. Exit is the OS fence, close covers spawn failure.
      child.once('exit', (code) => {
        this.#receive?.(undefined);
        resolve(code === 0);
      });
      child.once('close', (code) => {
        this.#receive?.(undefined);
        resolve(code === 0);
      });
    });
    child.on('error', () => this.#fail());
    child.once('disconnect', () => this.#receive?.(undefined));
    child.on('message', (value: unknown) => {
      if (!this.#receive) this.#fail();
      else this.#receive(value);
    });
  }

  #fail() {
    this.#broken = true;
    this.#receive?.(undefined);
  }

  send(step: TitleStep): Promise<TitleResponse> {
    if (this.#done) return Promise.reject(failure());
    const flight = this.#last.then(() => this.#send(step));
    this.#last = flight.then(
      () => {},
      () => this.#fail(),
    );
    return flight;
  }

  #send(step: TitleStep): Promise<TitleResponse> {
    if (this.#broken || !this.#child.connected) throw failure();
    const seq = this.#next++;
    const command = titleCommand.parse({
      ...step,
      seq,
      attemptId: this.#attemptId,
      channel: this.#channel,
    });
    checkedTitleFrame(command);
    return new Promise((resolve, reject) => {
      // The child alone may wait to account for a received bill. The
      // publication deadline and foreground admission remain independent.
      const operationWait = step.kind === 'prepare' ? 3000 : 8000;
      const wait = step.kind === 'open' ? 5000 : operationWait;
      const timeout = setTimeout(() => this.#fail(), wait);
      const receive = (value: unknown) => {
        if (this.#receive !== receive) return;
        this.#receive = undefined;
        clearTimeout(timeout);
        const response = titleResponse.safeParse(value);
        if (
          !response.success ||
          response.data.seq !== seq ||
          response.data.attemptId !== this.#attemptId ||
          response.data.channel !== this.#channel ||
          response.data.kind === 'failure'
        )
          return reject(failure());
        resolve(response.data);
      };
      this.#receive = receive;
      try {
        this.#child.send(command, (error) => {
          if (error) receive(undefined);
        });
      } catch {
        receive(undefined);
      }
    });
  }

  /** The child bounds its own lifetime. Only its exit proves that an
   * outstanding writer cannot acknowledge any further receipts. */
  async untilExit(): Promise<void> {
    await this.#closed;
  }

  async join() {
    this.#done = true;
    await this.#last;
    if (this.#child.connected) this.#child.disconnect();
    const ok = await this.#closed;
    if (!ok || this.#broken) throw failure();
  }
}
