import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, realpathSync, renameSync, unlinkSync } from 'node:fs';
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
  | { readonly kind: 'off' | 'granted'; readonly revision?: string; readonly runtime?: string };

export interface CurrentProjectConfinement {
  readonly root: string;
  readonly status: () => CurrentProjectConfinementStatus;
  readonly requiresConfinement: () => boolean;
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

export function createCurrentProjectConfinement(home: string, root: string) {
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
  const folder = (create: boolean) => {
    const check = checkedPermissionStateSync();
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
  const read = (parent: NonNullable<ReturnType<typeof folder>>) => {
    const check = checkedPermissionStateSync();
    return withStateFile(parent, name, 'read', (file) => {
      check?.(file.fd, file.path, false);
      const { bytes } = readStateFile(file, 8192);
      return recordSchema.parse(
        JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)),
      );
    });
  };
  const record = () => {
    const canonicalHome = realpathSync.native(home);
    if (lstatSync(join(canonicalHome, '.relavium'), { throwIfNoEntry: false }) === undefined)
      return undefined;
    const parent = folder(false);
    if (parent === undefined) return undefined;
    const saved = read(parent);
    if (saved !== undefined && saved.identity !== projectIdentity()) throw refused();
    return saved;
  };
  let observedGrant = false;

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
        projectIdentity();
        const saved = record();
        if (saved?.granted === true) observedGrant = true;
        return saved === undefined
          ? { kind: 'off' }
          : {
              kind: saved.granted ? 'granted' : 'off',
              revision: saved.revision,
              ...(saved.runtime === undefined ? {} : { runtime: saved.runtime }),
            };
      } catch {
        return { kind: 'unavailable' };
      }
    },
    requiresConfinement(): boolean {
      try {
        if (record()?.granted === true) observedGrant = true;
        return observedGrant;
      } catch {
        return true;
      }
    },
    enter<T>(revision: string, run: () => T): T {
      const parent = folder(false);
      if (parent === undefined) throw refused();
      const check = checkedPermissionStateSync();
      return withOwnedStateClaim(
        parent,
        `${projectKey}.lock`,
        () => {
          const saved = read(parent);
          if (
            saved?.granted !== true ||
            saved.revision !== revision ||
            saved.identity !== projectIdentity()
          )
            throw refused('The project confinement grant changed.');
          return run();
        },
        undefined,
        check === undefined ? undefined : (fd, path) => check(fd, path, false),
      );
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
      const parent = folder(true);
      if (parent === undefined) throw refused();
      const check = checkedPermissionStateSync();
      if (runtime !== undefined && resolveRuntime(runtime) !== runtime)
        throw refused('The selected Node path changed. Review it again.');
      withOwnedStateClaim(
        parent,
        `${projectKey}.lock`,
        () => {
          const current = read(parent);
          if (
            current?.revision !== observed.revision ||
            (current !== undefined && current.identity !== identity)
          )
            throw refused('This project setting changed. Review it again.');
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
                check === undefined ? true : (fd, path) => check(fd, path, true),
              );
              assertStateFilePath(parent, file.path, file.stat);
              beforeWrite();
              if (projectIdentity() !== identity) throw refused();
              renameSync(file.path, join(parent.path, name));
              owned = false;
              if (granted) observedGrant = true;
              syncStateDirectory(
                parent,
                check === undefined ? undefined : (fd, path) => check(fd, path, true),
              );
            });
          } finally {
            if (owned) {
              assertStateDirectory(parent);
              unlinkSync(join(parent.path, temporary));
            }
          }
        },
        undefined,
        check === undefined ? undefined : (fd, path) => check(fd, path, false),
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
