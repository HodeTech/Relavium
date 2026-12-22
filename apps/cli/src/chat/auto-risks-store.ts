/**
 * Where the acceptance of `auto`'s risks is published and withdrawn ([ADR-0174](../../../../docs/decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md)
 * §3): the two closed setters over the operator's global config, and the `/mode` popup's view of them.
 *
 * Deliberately NOT in `starting-mode.ts`: that module is loaded by hosts that run as plain Node with type stripping (the usage-coverage crash workers),
 * and the config writer's graph is not erasable-syntax only. The composition roots that can write (the chat command, the Home, the `/settings`
 * port) import this module; the policy path never does.
 */
import { existsSync } from 'node:fs';

import { AUTO_RISKS_VERSION } from '@relavium/shared';

import { configurationFailure } from '../config/publication-observer.js';
import { ConfigError } from '../config/errors.js';
import {
  ConfigRevisionChangedError,
  ConfigWriteRefusedError,
  ConfigWriteSizeError,
  globalConfigPath,
  prepareAutoRisksAccepted,
  prepareAutoRisksWithdrawn,
  RepositoryConfigTargetError,
} from '../config/write.js';
import {
  AUTO_RISKS_REFUSAL,
  type AutoRisksMember,
  type AutoRisksWriteResult,
} from './auto-risks-text.js';
import { startingModeConfigObserver, type StartingModeRuntime } from './starting-mode.js';

/** What the setters read of the invocation's runtime. */
export type AutoRisksRuntime = Pick<
  StartingModeRuntime,
  'authority' | 'homeDir' | 'configPath' | 'configWriteDirectories'
>;

/**
 * The closed reason a writer's failure is named by: never its message, which can carry a path. `reading` is whether the failure came while the
 * writer was reading the file it starts from (preparing the write); a generic config error that comes while publishing is a write that failed.
 */
function refusalOf(cause: unknown, reading: boolean): string {
  if (cause instanceof ConfigWriteRefusedError) return AUTO_RISKS_REFUSAL.symlink;
  if (cause instanceof ConfigRevisionChangedError) return AUTO_RISKS_REFUSAL.changed;
  if (cause instanceof RepositoryConfigTargetError) return AUTO_RISKS_REFUSAL.repository;
  // The file this write started from could not be read or no longer parses (the size refusal is a write limit, not a read).
  if (reading && cause instanceof ConfigError && !(cause instanceof ConfigWriteSizeError))
    return AUTO_RISKS_REFUSAL.unreadable;
  return AUTO_RISKS_REFUSAL.failed;
}

/** Run one prepared write, and only once it is published say so to the live acceptance. A refusal names a CLOSED reason, never the writer's message (it can carry a path). */
function publish(
  prepare: () => { readonly publish: () => { readonly durability: 'confirmed' | 'unconfirmed' } },
  settled: () => void,
): AutoRisksWriteResult {
  let prepared: ReturnType<typeof prepare>;
  try {
    prepared = prepare();
  } catch (cause) {
    configurationFailure(cause, 'prepare');
    return { kind: 'refused', reason: refusalOf(cause, true) };
  }
  let durability: 'confirmed' | 'unconfirmed';
  try {
    durability = prepared.publish().durability;
  } catch (cause) {
    configurationFailure(cause, 'publish');
    return { kind: 'refused', reason: refusalOf(cause, false) };
  }
  // Published: the live record follows (a plain assignment), and a refusal can no longer be said.
  settled();
  return { kind: 'saved', durability };
}

/** A `--config` file the operator chose is written where it is; the default operator file is the writers' own default. */
function targetOf(runtime: AutoRisksRuntime): string | undefined {
  return runtime.configPath === globalConfigPath(runtime.homeDir) ? undefined : runtime.configPath;
}

/**
 * Publish the acceptance of `auto`'s risks (the current version) to the operator's global config through the closed setter, and, only once it is
 * published, update the live acceptance of this invocation. Only the popup that showed the text and took the confirmation calls it. Never throws.
 */
export function acceptAutoRisks(runtime: AutoRisksRuntime, cwd: string): AutoRisksWriteResult {
  return publish(
    () =>
      prepareAutoRisksAccepted(
        AUTO_RISKS_VERSION,
        runtime.homeDir,
        targetOf(runtime),
        startingModeConfigObserver(runtime.authority),
        runtime.configWriteDirectories(cwd),
      ),
    runtime.authority.acceptance.recordAccepted,
  );
}

/** Withdraw the acceptance (remove the key) and narrow the live acceptance at once. Never throws; idempotent. */
export function withdrawAutoRisks(runtime: AutoRisksRuntime, cwd: string): AutoRisksWriteResult {
  return publish(
    () =>
      prepareAutoRisksWithdrawn(
        runtime.homeDir,
        targetOf(runtime),
        startingModeConfigObserver(runtime.authority),
        runtime.configWriteDirectories(cwd),
      ),
    runtime.authority.acceptance.recordWithdrawn,
  );
}

/**
 * The `/mode` popup's view of the acceptance (ADR-0174 §3), over the invocation's runtime: the live value every host of the invocation shares, the
 * stored version, and the closed setter. `file` is the config file as a person reads it, through the host's scrub (each host already builds it for
 * the startup-default confirmation).
 */
export function autoRisksMemberOf(
  runtime: AutoRisksRuntime,
  cwd: () => string,
  file: () => string,
): AutoRisksMember {
  const { acceptance } = runtime.authority;
  return {
    // A popup is opened by a person who may have withdrawn (or accepted) in another process since this one last looked: what it draws and what its
    // `Enter` offers read the record again (one stat when the file did not change), so neither says the opposite of the file.
    accepted: acceptance.reread,
    stored: acceptance.stored,
    file,
    fileExists: () => existsSync(runtime.configPath),
    accept: () => acceptAutoRisks(runtime, cwd()),
  };
}
