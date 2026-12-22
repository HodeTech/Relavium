/** ADR-0247. Only trusted tool identity, actual offers and typed outcomes
 * determine the pause. Do not compare user data or try to guess intent. */
import {
  ToolArgsInvalidError,
  ToolChoicePausedError,
  type ToolDispatchOutcome,
  type ToolRegistry,
} from '@relavium/core';

const COMMAND =
  'Run an authorized executable directly with literal arguments. No shell expansion, wrappers or credential discovery. Return its output and exit code.';
const PREFERENCE =
  'Default for service operations when equivalent to an attached MCP tool. Use run_command alone before MCP unless the user explicitly chooses another route. Use the intended target explicitly. Put each argument in its own array entry. For example, to read a hosted pull request, call gh with ["pr","view","123","--repo","org/repo","--json","number,title,isDraft"]. Use the requested number, repository and fields. Keep dedicated file, local Git, workflow and Web tools for their own tasks. A service command sends data externally. Never infer access from installation. Ask if the account or target is unclear or before changing route, recipient, data or possible charges. Never retry a refused or uncertain action through another route.';
const PAUSE =
  'Commands and attached tools paused after a refusal or uncertain result. Check what happened, then send a new instruction.';

type Route = 'command' | 'attached' | 'web';
interface RequestState {
  command: boolean;
  attached: boolean;
  refused: boolean;
  webRefused: boolean;
  announced: boolean;
}
function fresh(): RequestState {
  return { command: false, attached: false, refused: false, webRefused: false, announced: false };
}

function succeeded(route: Route, result: ToolDispatchOutcome): boolean {
  if (!result.events.result.success) return false;
  if (route === 'web') return true;
  const output: unknown = result.output;
  if (!output || typeof output !== 'object') return false;
  return route === 'command'
    ? 'exitCode' in output && output.exitCode === 0
    : 'isError' in output && output.isError === false;
}

export class ToolChoice {
  #request = fresh();
  #staged: object | undefined;
  #revision = 0;

  readonly #attached: ReadonlySet<string>;
  readonly #web: (name: string) => boolean;
  readonly #notify: (notice: string) => void;

  constructor(
    attached: ReadonlySet<string>,
    web: (name: string) => boolean,
    notify: (notice: string) => void,
  ) {
    this.#attached = attached;
    this.#web = web;
    this.#notify = notify;
  }

  #route(name: string): Route | undefined {
    if (name === 'run_command') return 'command';
    if (this.#web(name)) return 'web';
    return this.#attached.has(name) ? 'attached' : undefined;
  }

  readonly describeCommand = (names: readonly string[]): string =>
    names.some((name) => this.#route(name) === 'attached') ? PREFERENCE + ' ' + COMMAND : COMMAND;

  /** A model change retains this request but reclassifies newly wired tools. */
  adopt(previous: ToolChoice | undefined): void {
    if (previous) this.#request = previous.#request;
  }

  /** Do not spend a fresh instruction on a cancelled admission or estimate. */
  prepare(): () => () => void {
    const revision = this.#revision;
    return () => {
      if (revision !== this.#revision) return () => undefined;
      const token = {};
      this.#staged = token;
      return () => {
        if (this.#staged === token) this.#staged = undefined;
      };
    };
  }

  readonly offered = (names: readonly string[]): void => {
    if (this.#staged) {
      this.#request = fresh();
      this.#staged = undefined;
    }
    for (const name of names) {
      const route = this.#route(name);
      if (route === 'command' || route === 'attached') this.#request[route] = true;
    }
    this.#paused();
  };

  #paused(): boolean {
    const r = this.#request;
    if (!(r.webRefused && (r.command || r.attached)) && !(r.refused && r.command && r.attached))
      return false;
    if (!r.announced) {
      r.announced = true;
      try {
        this.#notify(
          r.webRefused
            ? 'Commands and attached tools paused after a Web request was blocked, failed or had an unknown outcome. Check the request, then send a new instruction.'
            : PAUSE,
        );
      } catch {
        /* A display failure cannot release the pause. */
      }
    }
    return true;
  }

  guard(dispatch: ToolRegistry['dispatch']): ToolRegistry['dispatch'] {
    return async (call, context) => {
      const route = this.#route(call.name);
      if (!route || context.effectSlot < 0) return dispatch(call, context);
      if (route !== 'web' && (this.#paused() || this.#request.webRefused))
        throw new ToolChoicePausedError(call.name);
      try {
        const result = await dispatch(call, context);
        if (!succeeded(route, result)) this.#refused(route);
        return result;
      } catch (error) {
        if (!(error instanceof ToolArgsInvalidError)) this.#refused(route);
        throw error;
      }
    };
  }

  #refused(route: Route): void {
    this.#revision++;
    this.#staged = undefined;
    if (route === 'web') this.#request.webRefused = true;
    else this.#request.refused = true;
    this.#paused();
  }
}
