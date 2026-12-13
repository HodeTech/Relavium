import { chatHttpPermits } from '@relavium/shared';
import { resolve } from 'node:path';
import { ConfigError } from '../config/errors.js';
import { globalConfigDir } from '../config/paths.js';
import {
  loadChatConfig,
  resolveHomeDir,
  unreadableChatPolicy,
  type LoadConfigOptions,
  type LoadedConfig,
} from '../config/load.js';

export const IGNORED_DOMAINS = 'Added HTTP domains need a restart to take effect.';

import { observePageRemovals, pageLaunch, type PageLaunch } from '../web/page-permissions.js';
import { mcpAuthorityExists } from '../mcp/authority-store.js';

/** A valid operator layer can retire a generation even when a repository
 * layer subsequently fails. Await that retirement before reporting the
 * original error. Return the configuration together with its completed launch pin. */
interface ChatStart {
  readonly loaded: LoadedConfig;
  readonly pages: PageLaunch | undefined;
}
export function loadInitialChatConfig(
  options: LoadConfigOptions,
  enabled = false,
): ChatStart | Promise<ChatStart> {
  const homeDir = resolveHomeDir(options);
  const standard = resolve(globalConfigDir(homeDir), 'config.toml');
  if (resolve(options.configPath ?? standard) !== standard)
    return { loaded: loadChatConfig(options), pages: undefined };
  let observed: Pick<LoadedConfig, 'globalConfigPath' | 'globalConfig' | 'homeDir'> | undefined;
  try {
    const loaded = loadChatConfig(options, {
      accept(globalConfig) {
        observed = { homeDir, globalConfigPath: standard, globalConfig };
      },
      suspend() {
        observed = undefined;
      },
    });
    // Complete reconciliation before any model, workspace or session check
    // can abort this launch. An empty home retains synchronous startup.
    const pending = pendingPageLaunch(loaded, enabled && options.configPath === undefined);
    return pending
      ? pending.then((pages) => ({ loaded, pages }))
      : { loaded, pages: observePageRemovals(homeDir) };
  } catch (error) {
    const pending = observed && pendingPageLaunch(observed, false);
    if (pending)
      return pending.then((launch) => {
        if (launch?.pending())
          throw new ConfigError(
            '',
            'Page permissions could not be reconciled. Keep removed domains off and restart after checking project settings.',
            { pathFree: true },
          );
        throw error;
      });
    throw error;
  }
}

/** No added asynchronous boundary before loading Home or taking ownership
 * of one-shot stdin on a fresh installation. */
function pendingPageLaunch(
  initial: Pick<LoadedConfig, 'globalConfigPath' | 'globalConfig' | 'homeDir'>,
  enabled: boolean,
) {
  try {
    if (!enabled && !mcpAuthorityExists(initial.homeDir)) return undefined;
  } catch {
    // Unreadable private state is not proof of an empty operator home.
  }
  return pageLaunch(initial, enabled);
}

export interface ChatHttpAccess {
  readonly pages?: PageLaunch;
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

  constructor(initial: LoadedConfig, pages?: PageLaunch) {
    if (pages) this.#access = Object.freeze({ ...this.#access, pages });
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
          this.#access.pages?.refresh([...observed]);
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
