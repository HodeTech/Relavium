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
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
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
  const eligible = enabled && options.configPath === undefined;
  const read = (): ChatStart | Promise<ChatStart> => {
    const state: { pending?: Promise<PageLaunch | undefined> } = {};
    try {
      const loaded = loadChatConfig(options, {
        phase: 'initial',
        accept(globalConfig) {
          // Bind the selection at global acceptance, before repository
          // reads can delay or abort startup.
          if (eligible || hasAuthority(homeDir))
            state.pending = pageLaunch(
              { homeDir, globalConfigPath: standard, globalConfig },
              eligible,
            );
        },
      });
      return state.pending
        ? state.pending.then((pages) => ({ loaded, pages }))
        : { loaded, pages: observePageRemovals(homeDir) };
    } catch (error) {
      if (!state.pending) throw error;
      return state.pending.then((launch) => {
        if (launch?.pending())
          throw new ConfigError(
            '',
            'Page permissions could not be reconciled. Keep removed domains off and restart after checking project settings.',
            { pathFree: true },
          );
        throw error;
      });
    }
  };
  // Keep fresh, unqualified homes synchronous. Prepare the native adapter
  // before reading a list that could otherwise go stale while it loads.
  const preparation = eligible || hasAuthority(homeDir) ? preparePermissionState() : undefined;
  return preparation ? preparation.then(read) : read();
}

function hasAuthority(home: string) {
  try {
    return mcpAuthorityExists(home);
  } catch {
    // Unreadable private state is not proof of an empty operator home.
    return true;
  }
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

  /** Display only. A passive menu read must not create a page generation,
   * invalidate a pending edit, or admit requests with a new hostname. */
  inspect(cwd: string): Pick<ChatBuild, 'loaded' | 'http'> {
    const loaded = loadChatConfig({ cwd, home: this.#home, configPath: this.#file });
    if (this.#present && !loaded.globalConfig) throw unreadableChatPolicy();
    return { loaded, http: this.#access };
  }

  begin(cwd: string, onIgnored?: PendingDomainNotice): ChatBuild {
    const generation = {};
    this.#latest = generation;
    const current = () => this.#latest === generation;
    let ignoredAddition = false;
    const loaded = loadChatConfig(
      { cwd, home: this.#home, configPath: this.#file },
      {
        phase: 'live',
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
