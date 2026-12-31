import { ToolExecutionError } from '@relavium/core';

/** ADR-0300. One instance per assignment. An advertised or refused call
 * cannot pay for a result. Nothing can return an attempted read to ready. */
export class SingleRead {
  readonly tool: string;
  #stage: 'ready' | 'proposed' | 'dispatched' | 'complete' | 'failed' = 'ready';

  constructor(tool: string) {
    this.tool = tool;
  }

  check(calls: readonly { readonly name: string }[]): string | undefined {
    if (this.#stage !== 'ready' || calls.length !== 1 || calls[0]?.name !== this.tool) {
      this.#stage = 'failed';
      return 'This assignment permits exactly one read. Stop without retrying.';
    }
    this.#stage = 'proposed';
    return;
  }

  dispatch(tool: string): void {
    if (this.#stage !== 'proposed' || tool !== this.tool) {
      this.#stage = 'failed';
      throw new ToolExecutionError(tool, 'This read was not admitted.');
    }
    this.#stage = 'dispatched';
  }

  result(success: boolean, truncated: boolean): void {
    this.#stage = this.#stage === 'dispatched' && success && !truncated ? 'complete' : 'failed';
  }

  get complete(): boolean {
    return this.#stage === 'complete';
  }
}
