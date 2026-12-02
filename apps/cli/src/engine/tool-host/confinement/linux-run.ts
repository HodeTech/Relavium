import { constants, lstatSync, realpathSync } from 'node:fs';
import { lstat, mkdir, mkdtemp, open, rm, type FileHandle } from 'node:fs/promises';
import { join } from 'node:path';

import type { FsCapability } from '@relavium/core';
import type { AbortSignalLike } from '@relavium/shared';

import { throwIfAborted } from '../errors.js';
import type { LinuxOverlayInspection } from '../fs-native-metadata.js';
import type { LinuxOutputReceipt } from './linux-observation.js';
import {
  LINUX_OBSERVER_MOUNTS,
  linuxOverlayArgs,
  type LinuxOverlayLayout,
  type LinuxRuntimeAlias,
  type LinuxRuntimeMount,
} from './linux-overlay.js';
import { publishLinuxChanges } from './linux-publication.js';
import {
  expectedLinuxView,
  inspectLinuxUpperTree,
  linuxOutputReceipts,
  LinuxWorkspaceUnsupportedError,
  matchesLinuxLowerTree,
  prepareLinuxLowerTree,
  type LinuxLowerTree,
} from './linux-worktree.js';

interface Generation {
  readonly location: string;
  readonly tree: LinuxLowerTree;
  readonly policy: string | ((path: string) => boolean);
  leases: number;
}

export async function pinLinuxLayers(
  layout: LinuxOverlayLayout,
  dependencies: readonly string[] = [],
  signal?: AbortSignalLike,
) {
  const bindings: { host: string; path: string; dev: string; ino: string; handle: FileHandle }[] =
    [];
  const close = async (): Promise<void> => {
    const results = await Promise.allSettled(bindings.map(({ handle }) => handle.close()));
    if (results.some(({ status }) => status === 'rejected'))
      throw new LinuxWorkspaceUnsupportedError('The overlay layer handles could not be closed.');
  };
  const verify = (): void => {
    for (const { host, dev, ino } of bindings) {
      const stat = lstatSync(host, { bigint: true });
      if (
        !stat.isDirectory() ||
        realpathSync(host) !== host ||
        stat.dev.toString() !== dev ||
        stat.ino.toString() !== ino
      )
        throw new LinuxWorkspaceUnsupportedError('The private overlay layer changed.');
    }
  };
  try {
    const roots = (['lower', 'upper', 'work'] as const).map((name) => ({
      host: layout[name],
      path: LINUX_OBSERVER_MOUNTS[name],
    }));
    for (const { host, path } of [
      ...roots,
      ...dependencies.map((dependency) => ({
        host: join(layout.lower, dependency),
        path: join(layout.workspace, dependency),
      })),
    ]) {
      throwIfAborted(signal, 'Confinement workspace verification cancelled.');
      const handle = await open(
        host,
        constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
      );
      try {
        const { dev, ino } = await handle.stat({ bigint: true });
        bindings.push({
          host,
          path,
          dev: dev.toString(),
          ino: ino.toString(),
          handle,
        });
      } catch (cause) {
        await handle.close();
        throw cause;
      }
    }
    throwIfAborted(signal, 'Confinement workspace verification cancelled.');
    verify();
    return {
      verify,
      close,
      fds: bindings.map(({ handle }) => handle.fd),
      receipts: bindings.map(({ path, dev, ino }) => ({ path, dev, ino })),
    };
  } catch (cause) {
    await close();
    throw cause;
  }
}

export function createLinuxWorkspace(
  source: string,
  parent: string,
  excludes: (absolutePath: string) => boolean,
) {
  let current: Generation | undefined;
  let preparing: Promise<unknown> = Promise.resolve();
  let publishing: Promise<unknown> = Promise.resolve();

  async function acquire(
    signal: AbortSignalLike | undefined,
    protects: (path: string) => boolean,
    policy: Generation['policy'],
  ): Promise<Generation> {
    const operation = preparing.then(async () => {
      const previous = current;
      if (previous?.policy === policy && (await matchesLinuxLowerTree(previous.tree, signal))) {
        previous.leases++;
        return previous;
      }
      const location = await mkdtemp(join(parent, 'linux-lower-'));
      try {
        const tree = await prepareLinuxLowerTree(
          source,
          join(location, 'root'),
          signal,
          excludes,
          undefined,
          { protects },
        );
        if (!(await matchesLinuxLowerTree(tree, signal)))
          throw new Error('The workspace changed while its private view was prepared.');
        if (previous !== undefined && previous.leases === 0)
          await rm(previous.location, { recursive: true, force: true });
        const next = { location, tree, policy, leases: 1 };
        current = next;
        return next;
      } catch (cause) {
        await rm(location, { recursive: true, force: true });
        throw cause;
      }
    });
    preparing = operation.catch(() => undefined);
    return operation;
  }

  const release = async (generation: Generation): Promise<void> => {
    generation.leases--;
    if (generation !== current && generation.leases === 0)
      await rm(generation.location, { recursive: true, force: true });
  };

  return {
    async prepare(input: {
      readonly command: {
        readonly executable: string;
        readonly args: readonly string[];
        readonly cwd: string;
      };
      readonly scratch: string;
      readonly runtimeFiles: readonly LinuxRuntimeMount[];
      readonly runtimeAlias?: LinuxRuntimeAlias;
      readonly protects: (path: string) => boolean;
      readonly protectionStamp?: string;
      readonly inspect: LinuxOverlayInspection;
      readonly observe: (
        layout: LinuxOverlayLayout,
        layers: Awaited<ReturnType<typeof pinLinuxLayers>>,
        expected: string | undefined,
        effects: readonly LinuxOutputReceipt[],
        signal: AbortSignalLike | undefined,
      ) => Promise<boolean>;
      readonly fs: Pick<FsCapability, 'prepareWrite'>;
      readonly signal: AbortSignalLike | undefined;
      readonly onUnsupportedOutput: () => void;
    }) {
      const generation = await acquire(
        input.signal,
        input.protects,
        input.protectionStamp ?? input.protects,
      );
      let directory: string | undefined;
      let custody: Awaited<ReturnType<typeof pinLinuxLayers>> | undefined;
      try {
        const attempt = await mkdtemp(join(parent, 'linux-attempt-'));
        directory = attempt;
        const upper = join(attempt, 'upper');
        const work = join(attempt, 'work');
        await Promise.all([mkdir(upper, { mode: 0o700 }), mkdir(work, { mode: 0o700 })]);
        const upperRoot = await lstat(upper, { bigint: true });
        const protectedPaths: string[] = [];
        for (const path of generation.tree.entries.keys()) {
          if (
            path !== '' &&
            input.protects(path) &&
            !generation.tree.dependencyRoots.some(
              (root) => path === root || path.startsWith(`${root}/`),
            ) &&
            !protectedPaths.some((prior) => path.startsWith(`${prior}/`))
          )
            protectedPaths.push(path);
          if (protectedPaths.length > 128)
            throw new Error('The Linux confinement protected path set is too large.');
        }
        const layout = {
          workspace: source,
          lower: generation.tree.directory,
          upper,
          work,
          scratch: input.scratch,
          runtimeFiles: input.runtimeFiles,
          protectedPaths,
        };
        const layers = await pinLinuxLayers(layout, generation.tree.dependencyRoots, input.signal);
        custody = layers;
        const dependencyReceipts = layers.receipts.slice(3);
        const launchArgs = (
          command: typeof input.command,
          runtimeFiles: readonly LinuxRuntimeMount[],
          runtimeAlias?: LinuxRuntimeAlias,
        ) => {
          const firstDependencyFd = Math.max(3, ...runtimeFiles.map(({ fd }) => fd)) + 1;
          const dependencies = dependencyReceipts.map(({ path }, index) => ({
            path,
            fd: firstDependencyFd + index,
          }));
          return linuxOverlayArgs(
            { ...layout, runtimeFiles },
            command,
            undefined,
            runtimeAlias,
            dependencies,
          );
        };

        let cleaned = false;
        return {
          args: launchArgs(input.command, input.runtimeFiles, input.runtimeAlias),
          launchArgs,
          dependencyReceipts,
          dependencyFds: layers.fds.slice(3),
          recheck: layers.verify,
          publish: async (
            signal: AbortSignalLike | undefined,
            output: 'publish' | 'require-empty',
          ): Promise<void> => {
            const operation = publishing.then(async () => {
              try {
                layers.verify();
                const changes = await inspectLinuxUpperTree(
                  generation.tree,
                  upper,
                  upperRoot,
                  input.protects,
                  input.inspect,
                  signal,
                );
                const expected =
                  changes.length === 0 && dependencyReceipts.length === 0
                    ? undefined
                    : expectedLinuxView(generation.tree, changes);
                const observed = await input
                  .observe(layout, layers, expected, linuxOutputReceipts(changes), signal)
                  .catch(() => false);
                throwIfAborted(signal, 'Confinement workspace verification cancelled.');
                if (!observed)
                  throw new LinuxWorkspaceUnsupportedError(
                    'The merged workspace could not be verified.',
                  );
                if (output === 'require-empty') {
                  if (changes.length !== 0)
                    throw new LinuxWorkspaceUnsupportedError(
                      'A read-only confined command changed the private workspace.',
                    );
                  return;
                }
                await publishLinuxChanges(input.fs, generation.tree, changes, signal);
              } catch (cause) {
                if (cause instanceof LinuxWorkspaceUnsupportedError) input.onUnsupportedOutput();
                throw cause;
              }
            });
            publishing = operation.catch(() => undefined);
            await operation;
          },
          cleanup: async (): Promise<void> => {
            if (cleaned) return;
            cleaned = true;
            try {
              try {
                await layers.close();
              } finally {
                await rm(attempt, { recursive: true, force: true });
              }
            } finally {
              await release(generation);
            }
          },
        };
      } catch (cause) {
        try {
          try {
            await custody?.close();
          } finally {
            if (directory !== undefined) await rm(directory, { recursive: true, force: true });
          }
        } finally {
          await release(generation);
        }
        throw cause;
      }
    },
  };
}
