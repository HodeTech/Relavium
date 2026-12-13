import { chatHttpPermits } from '@relavium/shared';
import { loadChatConfig, unreadableChatPolicy, type LoadedConfig } from '../config/load.js';

export const IGNORED_DOMAINS = 'Added HTTP domains need a restart to take effect.';

export interface ChatHttpAccess {
  domains(): readonly string[];
  suspended(): boolean;
  permits(url: string): boolean;
  observe(listener: () => void): () => void;
}

/** Registered at global acceptance, before a later project read or mode choice can fail. */
export type PendingDomainNotice = (current: () => boolean) => void;

export interface ChatBuild {
  readonly loaded: LoadedConfig;
  readonly http: ChatHttpAccess;
  readonly ignoredAddition: boolean;
  readonly current: () => boolean;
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
  readonly #listeners = new Set<() => void>();
  #refreshPending(): void {
    for (const listener of [...this.#listeners]) listener();
  }

  constructor(initial: LoadedConfig) {
    this.#home = initial.homeDir;
    this.#file = initial.globalConfigPath;
    this.#present = initial.globalConfig !== undefined;
    this.#accepted = Object.freeze([...(initial.globalConfig?.chat_http?.allowed_domains ?? [])]);
  }

  readonly #access: ChatHttpAccess = Object.freeze({
    domains: () => (this.#suspended ? NONE : this.#accepted),
    suspended: () => this.#suspended,
    observe: (listener: () => void) => {
      this.#listeners.add(listener);
      return () => {
        this.#listeners.delete(listener);
      };
    },
    permits: (url: string) => !this.#suspended && chatHttpPermits(this.#accepted, url),
  });

  observe(listener: () => void): () => void {
    return this.#access.observe(listener);
  }

  suspended(): boolean {
    return this.#suspended;
  }

  /** A successful write is itself an observed removal, even if the next read fails. */
  withdraw(domains: readonly string[]): void {
    this.#accepted = Object.freeze(this.#accepted.filter((host) => !domains.includes(host)));
    this.#refreshPending();
  }

  begin(cwd: string, onIgnored?: PendingDomainNotice): ChatBuild {
    const generation = {};
    this.#latest = generation;
    const current = () => this.#latest === generation;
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
          if (ignoredAddition) onIgnored?.(current);
          this.#refreshPending();
        },
        suspend: () => {
          this.#suspended = true;
          this.#refreshPending();
        },
      },
    );
    return Object.freeze({
      loaded,
      http: this.#access,
      ignoredAddition,
      current,
    });
  }
}
