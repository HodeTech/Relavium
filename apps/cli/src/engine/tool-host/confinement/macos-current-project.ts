import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, opendirSync, realpathSync, renameSync, unlinkSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { z } from 'zod';

import {
  appendStateFile,
  assertStateDirectory,
  assertStateFilePath,
  instructionStateChild,
  instructionStateDirectory,
  readStateFile,
  syncStateDirectory,
  withStateFile,
  type InstructionStateDirectory,
} from '../../../instructions/owned-state.js';
import { withOwnedStateClaim } from '../../../instructions/owned-state-claim.js';
import type { NativeProcessController } from '../../../process/native-process-owner.js';
import { isWithinFsRoot } from '../fs-policy.js';
import { checkedPermissionStateSync, preparePermissionState } from '../fs-native-metadata.js';
import { isProtectedPath } from '../fs.js';
import { macosAttachmentIdentity, type OwnedMacosAttachment } from './macos-managed-attachment.js';
import {
  prepareMacosManagedEnrollment,
  provisionMacosManagedCheckout,
  withMacosManagedCheckout,
} from './macos-managed-enrollment.js';
import { withMacosManagedProjectOutcome } from './macos-managed-project-record.js';
import { ConfinementToolchainUnavailableError } from './state.js';

const recordSchema = z
  .object({
    revision: z.string().uuid(),
    identity: z.string().regex(/^-?\d+:\d+:-?\d+$/u),
    granted: z.boolean(),
    runtime: z.string().max(4096).optional(),
  })
  .strict();

type ProjectRecord = z.infer<typeof recordSchema>;
export type CurrentProjectConfinementStatus =
  | { readonly kind: 'unavailable' }
  | {
      readonly kind: 'off' | 'granted';
      readonly identity: string;
      readonly replaced?: true;
      readonly revision?: string;
      readonly runtime?: string;
    };

export interface CurrentProjectConfinement {
  readonly root: string;
  readonly status: () => CurrentProjectConfinementStatus;
  readonly requiresConfinement: () => boolean;
  readonly enterUnconfined: <T>(run: () => T) => T;
  readonly resolveRuntime: (candidate: string) => string;
  readonly save: (
    observed: Exclude<CurrentProjectConfinementStatus, { kind: 'unavailable' }>,
    granted: boolean,
    runtime: string | undefined,
    beforeWrite: () => void,
  ) => Promise<void>;
}

function refused(message = 'Current-project confinement could not be verified.') {
  return new ConfinementToolchainUnavailableError(message);
}

function deferred<T>() {
  let resolve: (value: T | PromiseLike<T>) => void = () => {};
  let reject: (reason: unknown) => void = () => {};
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}

export interface ProjectConfinementObservation {
  readonly root: string;
  readonly sessionId: string;
  granted: boolean;
  readonly preferences?: {
    readonly confinement: 'auto' | 'off' | undefined;
    readonly commandIsolation?: import('./isolation.js').CommandIsolation | undefined;
    readonly nodeTestConfinement: boolean | undefined;
  };
}

/** Model and tool changes rebuild the host, but do not start a new conversation. */
export function observeChatProject(
  root: string,
  sessionId: string,
  chat: {
    readonly confinement?: 'auto' | 'off' | undefined;
    readonly commandIsolation?: import('./isolation.js').CommandIsolation | undefined;
    readonly nodeTestConfinement?: boolean | undefined;
  },
  previous?: ProjectConfinementObservation,
) {
  if (previous?.sessionId === sessionId && previous.root === root && previous.preferences)
    return { observation: previous, preferences: previous.preferences };
  const preferences = {
    ...(chat.commandIsolation ? { commandIsolation: chat.commandIsolation } : {}),
    confinement: chat.confinement,
    nodeTestConfinement: chat.nodeTestConfinement,
  };
  const granted = previous?.sessionId === sessionId && previous.root === root && previous.granted;
  return { observation: { root, sessionId, granted, preferences }, preferences };
}

export class RuntimeReferenced extends ConfinementToolchainUnavailableError {}

const permissionCheck = (required: boolean) => {
  try {
    return checkedPermissionStateSync();
  } catch (error) {
    if (required) throw error;
    return undefined;
  }
};
const grantFolder = (home: string, create: boolean, nativeRequired = true) => {
  const check = permissionCheck(nativeRequired);
  const state = instructionStateDirectory(
    home,
    create,
    undefined,
    true,
    check === undefined ? undefined : (fd, path) => check(fd, path, false),
  );
  const parent =
    state === undefined ? undefined : instructionStateChild(state, 'confinement-grants', create);
  if (parent !== undefined && check !== undefined)
    syncStateDirectory(parent, (fd, path) => check(fd, path, false));
  if (state !== undefined && create)
    syncStateDirectory(
      state,
      check === undefined ? undefined : (fd, path) => check(fd, path, true),
    );
  return parent;
};
const readGrant = (parent: InstructionStateDirectory, name: string) => {
  return withStateFile(parent, name, 'read', (file) => {
    checkedPermissionStateSync()?.(file.fd, file.path, false);
    const { bytes } = readStateFile(file, 8192);
    return recordSchema.parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
  });
};

// Lock order is runtime, then project. No asynchronous work or launch inside this barrier.
function runtimeBarrier<T>(parent: InstructionStateDirectory, run: () => T): T {
  const check = checkedPermissionStateSync();
  return withOwnedStateClaim(
    parent,
    'runtime.lock',
    run,
    undefined,
    check === undefined ? undefined : (fd, path) => check(fd, path, false),
  );
}

function ensureNotSelected(parent: InstructionStateDirectory, name: string, path: string) {
  const saved = readGrant(parent, name);
  if (saved === undefined) throw refused();
  if (
    saved.runtime !== undefined &&
    saved.runtime.normalize('NFD').toLowerCase() === path.normalize('NFD').toLowerCase()
  )
    throw new RuntimeReferenced('A project still selects this runtime.');
}
function ensureUnused(parent: InstructionStateDirectory, path: string) {
  const dir = opendirSync(parent.path);
  try {
    for (let count = 0; count < 4096; count++) {
      const entry = dir.readSync();
      if (!entry) return;
      // The writer holding this barrier can have a rollback journal. A concurrent
      // per-project claim can also own its SQLite sidecar. Neither is a selection.
      if (/^(?:runtime|[a-f0-9]{64})[.]lock(?:-journal)?$/u.test(entry.name)) continue;
      // Under the runtime barrier no writer can still publish a UUID staging
      // file. Verify its custody, leave its bytes alone and count it in the cap.
      if (/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}[.]tmp$/u.test(entry.name)) {
        if (
          !withStateFile(parent, entry.name, 'read', (file) => {
            checkedPermissionStateSync()?.(file.fd, file.path, false);
            assertStateFilePath(parent, file.path, file.stat);
            return true;
          })
        )
          throw refused();
        continue;
      }
      if (!/^[a-f0-9]{64}[.]json$/u.test(entry.name)) throw refused();
      ensureNotSelected(parent, entry.name, path);
    }
    throw refused();
  } finally {
    dir.closeSync();
    assertStateDirectory(parent);
  }
}

export function withRuntimeBarrier<T>(
  home: string,
  run: (verifyUnused: (path: string) => void) => T,
): T {
  const parent = grantFolder(home, true);
  if (parent === undefined) throw refused();
  return runtimeBarrier(parent, () => run((path) => ensureUnused(parent, path)));
}

export function createCurrentProjectConfinement(
  home: string,
  root: string,
  observation: Pick<ProjectConfinementObservation, 'granted'> = { granted: false },
) {
  const projectKey = createHash('sha256').update(root).digest('hex');
  const name = `${projectKey}.json`;
  const projectIdentity = () => {
    const canonicalHome = realpathSync.native(home);
    const info = lstatSync(root, { bigint: true });
    if (
      realpathSync.native(root) !== root ||
      !info.isDirectory() ||
      info.uid !== BigInt(process.geteuid?.() ?? -1) ||
      (info.mode & 0o7022n) !== 0n ||
      isWithinFsRoot(root, canonicalHome) ||
      isProtectedPath(root) ||
      !lstatSync(join(root, '.git'), { throwIfNoEntry: false })?.isDirectory()
    )
      throw refused();
    return macosAttachmentIdentity(info);
  };
  const folder = (create: boolean, nativeRequired = true) =>
    grantFolder(home, create, nativeRequired);
  const read = (parent: InstructionStateDirectory) => readGrant(parent, name);
  const claim = <T>(
    parent: NonNullable<ReturnType<typeof folder>>,
    run: () => T,
    nativeRequired = true,
  ): T => {
    const check = permissionCheck(nativeRequired);
    let entered: { readonly result: T } | undefined;
    try {
      return withOwnedStateClaim(
        parent,
        `${projectKey}.lock`,
        () => {
          entered = { result: run() };
          return entered.result;
        },
        undefined,
        check === undefined ? undefined : (fd, path) => check(fd, path, false),
      );
    } catch (error) {
      // If closing the claim throws after admission, retain the entered child,
      // write or completed setting so its caller can still join it.
      if (entered !== undefined) return entered.result;
      throw error;
    }
  };
  const record = (verifyIdentity = true) => {
    const canonicalHome = realpathSync.native(home);
    const state = join(canonicalHome, '.relavium');
    const entry = lstatSync(state, { throwIfNoEntry: false });
    if (
      entry === undefined ||
      (entry.isDirectory() &&
        lstatSync(join(state, 'confinement-grants'), { throwIfNoEntry: false }) === undefined)
    )
      return undefined;
    const parent = folder(false, false);
    if (parent === undefined) return undefined;
    const saved = read(parent);
    if (verifyIdentity && saved !== undefined && saved.identity !== projectIdentity())
      throw refused();
    return saved;
  };

  const resolveRuntime = (candidate: string): string => {
    const runtime = isAbsolute(candidate) ? realpathSync.native(candidate) : '';
    if (
      !runtime.endsWith('/node') ||
      isWithinFsRoot(root, candidate) ||
      isWithinFsRoot(root, runtime) ||
      isProtectedPath(runtime) ||
      !lstatSync(runtime).isFile()
    )
      throw refused(
        'Choose an absolute path to an official signed Node executable outside the project.',
      );
    return runtime;
  };

  return {
    root,
    resolveRuntime,
    status(): CurrentProjectConfinementStatus {
      try {
        const identity = projectIdentity();
        const saved = record(false);
        if (saved !== undefined && saved.identity !== identity)
          return { kind: 'off', identity, revision: saved.revision, replaced: true };
        if (saved?.granted === true) observation.granted = true;
        return saved === undefined
          ? { kind: 'off', identity }
          : {
              kind: saved.granted ? 'granted' : 'off',
              identity,
              revision: saved.revision,
              ...(saved.runtime === undefined ? {} : { runtime: saved.runtime }),
            };
      } catch {
        return { kind: 'unavailable' };
      }
    },
    requiresConfinement(): boolean {
      try {
        if (record()?.granted === true) observation.granted = true;
        return observation.granted;
      } catch {
        return true;
      }
    },
    enterUnconfined<T>(run: () => T): T {
      const parent = folder(true, false);
      if (parent === undefined) throw refused();
      return claim(
        parent,
        () => {
          if (read(parent)?.granted === true) observation.granted = true;
          if (observation.granted) throw refused('A project grant requires confinement.');
          return run();
        },
        false,
      );
    },
    enter<T>(revision: string, run: () => T): T {
      const parent = folder(false);
      if (parent === undefined) throw refused();
      return claim(parent, () => {
        const saved = read(parent);
        if (
          saved?.granted !== true ||
          saved.revision !== revision ||
          saved.identity !== projectIdentity()
        )
          throw refused('The project confinement grant changed.');
        return run();
      });
    },
    grant(): ProjectRecord & { readonly granted: true } {
      const saved = record();
      if (saved?.granted !== true)
        throw refused('The project confinement grant is missing or was withdrawn.');
      return { ...saved, granted: true };
    },
    async save(
      observed: Exclude<CurrentProjectConfinementStatus, { kind: 'unavailable' }>,
      granted: boolean,
      runtime: string | undefined,
      beforeWrite: () => void,
    ): Promise<void> {
      await preparePermissionState();
      const identity = projectIdentity();
      if (observed.identity !== identity) throw refused('The project changed. Review it again.');
      const parent = folder(true);
      if (parent === undefined) throw refused();
      const check = checkedPermissionStateSync();
      const verifyWrite =
        check === undefined ? undefined : (fd: number, path: string) => check(fd, path, true);
      runtimeBarrier(parent, () =>
        claim(parent, () => {
          const current = read(parent);
          if (
            current?.revision !== observed.revision ||
            (current !== undefined && current.identity !== identity && observed.replaced !== true)
          )
            throw refused('This project setting changed. Review it again.');
          if (
            runtime !== undefined &&
            (granted || runtime !== current?.runtime) &&
            resolveRuntime(runtime) !== runtime
          )
            throw refused('The selected Node path changed. Review it again.');
          if (
            current?.identity === identity &&
            current.granted === granted &&
            current.runtime === runtime
          ) {
            beforeWrite();
            if (projectIdentity() !== identity) throw refused();
            if (granted) observation.granted = true;
            return;
          }
          const revision = randomUUID();
          const next = recordSchema.parse({ revision, identity, granted, runtime });
          const temporary = `${revision}.tmp`;
          let owned = false;
          try {
            withStateFile(parent, temporary, 'new', (file) => {
              owned = true;
              appendStateFile(
                file,
                file.stat,
                [Buffer.from(JSON.stringify(next))],
                verifyWrite ?? true,
              );
              assertStateFilePath(parent, file.path, file.stat);
              beforeWrite();
              if (projectIdentity() !== identity) throw refused();
              renameSync(file.path, join(parent.path, name));
              owned = false;
              if (granted) observation.granted = true;
              syncStateDirectory(parent, verifyWrite);
            });
          } finally {
            if (owned) {
              assertStateDirectory(parent);
              unlinkSync(join(parent.path, temporary));
            }
          }
        }),
      );
    },
    async attach(native: NativeProcessController, signal: AbortSignal) {
      const identity = projectIdentity();
      const canonicalHome = realpathSync.native(home);
      const name = `view-${createHash('sha256').update(projectKey).update(identity).digest('hex').slice(0, 40)}`;
      const existing = await withMacosManagedProjectOutcome(
        home,
        name,
        false,
        (project) => project.read(),
        'current-project',
      );
      if (existing?.value === undefined) {
        const homeRoute = {
          path: canonicalHome,
          stat: lstatSync(canonicalHome, { bigint: true }),
          allowReadable: true,
        } as const;
        const mounts = instructionStateChild(homeRoute, '.relavium-command-views', true);
        const slot = mounts === undefined ? undefined : instructionStateChild(mounts, name, true);
        if (slot === undefined || isWithinFsRoot(root, slot.path)) throw refused();
        const approval = await prepareMacosManagedEnrollment({
          source: root,
          revision: '0'.repeat(40),
          mount: slot.path,
          imageSizeMiB: 512,
          privateVolumeOnly: true,
        });
        if (approval.sourceIdentity !== identity) throw refused();
        await provisionMacosManagedCheckout({ home, name, approval, native, signal });
      }
      signal.throwIfAborted();
      const lifetime = new AbortController();
      const ready = deferred<OwnedMacosAttachment>();
      const release = deferred<void>();
      const stop = () => lifetime.abort();
      signal.addEventListener('abort', stop, { once: true });
      if (signal.aborted) stop();
      const closed = withMacosManagedCheckout(
        {
          home,
          name,
          native,
          signal: lifetime.signal,
          purpose: 'current-project',
        },
        async (_cwd, attachment) => {
          signal.removeEventListener('abort', stop);
          ready.resolve(attachment);
          await release.promise;
        },
      ).then((outcome) => {
        if ('error' in outcome) throw outcome.error;
        if (!outcome.released) throw refused('The private project volume could not be released.');
      });
      void closed.catch(ready.reject);
      try {
        const attachment = await ready.promise;
        return {
          attachment,
          close: () => {
            release.resolve();
            return closed;
          },
        };
      } finally {
        signal.removeEventListener('abort', stop);
      }
    },
  };
}
