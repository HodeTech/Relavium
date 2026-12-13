import { chatHttpPermits } from '@relavium/shared';
import { loadChatConfig, unreadableChatPolicy, type LoadedConfig } from '../config/load.js';

export const IGNORED_DOMAINS =
  'Added HTTP domains take effect next launch. Restart Relavium to use them.';

export interface ChatHttpAccess {
  domains(): readonly string[];
  suspended(): boolean;
  permits(url: string): boolean;
}

export interface ChatBuild {
  readonly loaded: LoadedConfig;
  readonly http: ChatHttpAccess;
  readonly ignoredAddition: boolean;
  current(): boolean;
}

const NONE: readonly string[] = Object.freeze([]);

/** One lexical selection, shared across active and prospective hosts (ADR-0112).
 * Hosts get only a live read port. Only the invocation can start a new build. */
export class ChatHttpInvocation {
  readonly #home: string;
  readonly #file: string;
  #present: boolean;
  #accepted: readonly string[];
  #suspended = false;
  #latest: object | undefined;

  constructor(initial: LoadedConfig) {
    this.#home = initial.homeDir;
    this.#file = initial.globalConfigPath;
    this.#present = initial.globalConfig !== undefined;
    this.#accepted = Object.freeze([...(initial.globalConfig?.chat_http?.allowed_domains ?? [])]);
  }

  readonly #access: ChatHttpAccess = Object.freeze({
    domains: () => (this.#suspended ? NONE : this.#accepted),
    suspended: () => this.#suspended,
    permits: (url: string) => !this.#suspended && chatHttpPermits(this.#accepted, url),
  });

  begin(cwd: string): ChatBuild {
    const generation = {};
    this.#latest = generation;
    let ignoredAddition = false;
    const loaded = loadChatConfig(
      { cwd, home: this.#home, configPath: this.#file },
      {
        accept: (config) => {
          if (this.#present && config === undefined) throw unreadableChatPolicy();
          this.#present = config !== undefined;
          const observed = new Set(config?.chat_http?.allowed_domains);
          this.#accepted = Object.freeze(this.#accepted.filter((domain) => observed.has(domain)));
          ignoredAddition = observed.size > this.#accepted.length;
          this.#suspended = false;
        },
        suspend: () => {
          this.#suspended = true;
        },
      },
    );
    return Object.freeze({
      loaded,
      http: this.#access,
      ignoredAddition,
      current: () => this.#latest === generation,
    });
  }
}
