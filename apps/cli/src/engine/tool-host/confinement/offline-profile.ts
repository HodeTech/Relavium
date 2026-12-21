import { offlineCommand } from './offline-command.js';
import { isAbsolute, relative, resolve } from 'node:path';
import type { FsCapability } from '@relavium/core';
import type { AbortSignalLike } from '@relavium/shared';
import { localEngine, OfflineUncertain, runOfflineEngine, toolsImage } from './offline-engine.js';
import {
  buildTargets,
  digest,
  projectRecord,
  proposal,
  refused,
  room,
  snapshot,
  type OfflineReview,
  type OfflineGrant,
} from './offline-project.js';

export class OfflineSetupError extends Error {}
export type OfflineState = 'off' | 'selected' | 'withdrawn' | 'unavailable' | 'uncertain';
export interface OfflineOptions {
  readonly workspace: string;
  readonly home: string;
  readonly fs: () => FsCapability;
  readonly extraInstructions?: () => readonly string[];
  readonly interactive: boolean;
}
export interface OfflineReceipt {
  readonly exitCode: number;
  readonly review: number;
  readonly omitted: boolean;
  readonly setupMs: number;
  readonly workMs: number;
  readonly cleanupMs: number;
}

export function offlineProfile(options: OfflineOptions) {
  const root = resolve(options.workspace);
  const home = resolve(options.home);
  const record = projectRecord(home, root);
  let uncertain = false;
  let closed = false;
  let selected = false;
  const owner = new AbortController();
  const queue = new Map<string, OfflineReview>();
  let serial = 0;
  const project = () => ({
    root,
    fs: options.fs(),
    extras: (options.extraInstructions?.() ?? []).map((name) =>
      isAbsolute(name) ? relative(root, name) : name,
    ),
  });
  function state(): OfflineState {
    if (uncertain) {
      try {
        if (record.read()?.enabled === false) return 'withdrawn';
      } catch {
        return 'uncertain';
      }
      return 'uncertain';
    }
    if (closed) return 'unavailable';
    try {
      const value = record.read();
      if (!value) return selected ? 'unavailable' : 'off';
      selected = true;
      if (!value.enabled) return 'withdrawn';
      return value.root === room(root) ? 'selected' : 'unavailable';
    } catch {
      return 'unavailable';
    }
  }
  function current() {
    const value = record.read();
    const engine = localEngine(home, root);
    if (
      closed ||
      uncertain ||
      !value?.enabled ||
      !engine ||
      digest(engine.identity) !== value.endpoint ||
      room(root) !== value.root
    )
      throw refused();
    return { value, engine };
  }
  function check(saved: OfflineGrant) {
    if (current().value.revision !== saved.revision) throw refused();
  }
  async function review(withdraw: boolean, signal: AbortSignal): Promise<OfflineReview> {
    const seen = record.read();
    if (closed) throw refused();
    if (uncertain && !withdraw)
      throw new OfflineSetupError(
        'Check your local engine for jobs labeled dev.relavium.temporary-job. Start a new chat after confirming cleanup.',
      );
    if (withdraw) {
      if (!seen?.enabled) throw refused();
      return {
        lines: [
          'Withdraw offline access for this folder?',
          'New launches and pending transfers will stop. Running jobs can finish privately.',
        ],
        confirm: async (_signal, admit) => {
          admit();
          record.save(seen, { ...seen, enabled: false });
          queue.clear();
          return Promise.resolve(
            'Access withdrawn. Selected commands stop until you review access again.',
          );
        },
      };
    }
    const engine = localEngine(home, root);
    if (!engine)
      throw new OfflineSetupError(
        process.platform === 'darwin' || process.platform === 'linux'
          ? 'No compatible local Linux engine. Start Docker and check its local socket.'
          : 'This profile requires a local Linux engine on a macOS or Linux host.',
      );
    const image = await toolsImage(
      engine.socketPath,
      AbortSignal.any([signal, AbortSignal.timeout(4000)]),
    ).catch(() => {
      throw new OfflineSetupError(
        'Prepare a trusted relavium-tools:local Linux image with Node and your offline dependencies. No image was pulled.',
      );
    });
    const original = await snapshot(project(), signal).catch(() => {
      throw new OfflineSetupError(
        'Check project access. Select 1 to 512 readable source or configuration files, up to 1 MiB each and 4 MiB total.',
      );
    });
    const endpoint = digest(engine.identity);
    return {
      lines: [
        'Allow offline tools for this project?',
        JSON.stringify(root).replaceAll(' ', '\\u0020'),
        'Local Docker Engine - Linux - ' +
          JSON.stringify(engine.socketPath).replaceAll(' ', '\\u0020'),
        'Image - ' + image,
        'Trust this engine and image only if they contain no credentials. The image supplies tools and dependencies.',
        'Protected and Isolated can run TypeScript, Vitest, pnpm scripts and Turbo here, including workflows. Auto can run eligible commands without another prompt.',
        'Private copy - subprocesses allowed - private loopback only. No host mounts. Scripts can read every listed file, including future edits.',
        'Up to 768 MiB and 128 processes. Setup takes extra time. Only the result status goes to the model. Review file changes separately in this chat. Other changes expire.',
        'Withdraw access here at any time. Review the list again if files change.',
        String(original.files.length) + ' files - ' + String(original.bytes) + ' bytes',
        ...original.files.map((file) => file.name),
      ],
      confirm: async (cancel, admit) => {
        if (
          closed ||
          uncertain ||
          image !==
            (await toolsImage(
              engine.socketPath,
              AbortSignal.any([cancel, AbortSignal.timeout(4000)]),
            ))
        )
          throw refused();
        await original.revalidate(cancel, project());
        if (localEngine(home, root)?.identity !== engine.identity) throw refused();
        admit();
        record.save(seen, {
          enabled: true,
          root: original.identity,
          endpoint,
          image,
          names: original.names,
        });
        selected = true;
        return 'Offline access saved for this project. Select Protected or Isolated for new chats and workflows.';
      },
    };
  }
  async function run(
    argv: readonly string[],
    revision: string,
    timeout: number,
    cancel?: AbortSignalLike,
    admitting?: () => void,
  ): Promise<OfflineReceipt> {
    if (!offlineCommand(argv) || cancel?.aborted || timeout <= 0) throw refused();
    const deadline = AbortSignal.timeout(timeout);
    const aborter = new AbortController();
    const abort = () => aborter.abort();
    cancel?.addEventListener('abort', abort);
    const signal = AbortSignal.any([owner.signal, deadline, aborter.signal]);
    const start = performance.now();
    try {
      const { value, engine } = current();
      if (
        value.revision !== revision ||
        (await toolsImage(engine.socketPath, signal)) !== value.image
      )
        throw refused();
      const scope = project();
      const original = await snapshot(scope, signal);
      if (original.names !== value.names || original.identity !== value.root) throw refused();
      const output = argv.includes('build') ? await buildTargets(root) : undefined;
      const admit = () => {
        check(value);
        original.verify();
        signal.throwIfAborted();
        admitting?.();
      };
      const prepared = performance.now() - start;
      const result = await runOfflineEngine({
        socket: engine.socketPath,
        image: value.image,
        argv,
        files: original.files,
        revalidate: () => original.revalidate(signal, project()),
        signal,
        timeout,
        admit,
      });
      let count = 0;
      for (const change of result.changes) {
        if (!options.interactive || result.exit !== 0 || signal.aborted || queue.size >= 8) break;
        try {
          const candidate = proposal(
            scope,
            original,
            change,
            argv.includes('format'),
            output,
            () => check(value),
            project,
          );
          queue.set(String(++serial), candidate);
          count++;
        } catch {
          // Stale, oversized and ineligible results stay private. Report every omission.
          continue;
        }
      }
      return {
        exitCode: result.exit,
        review: count,
        omitted: result.omitted || count < result.changes.length,
        setupMs: Math.ceil(prepared + result.setupMs),
        workMs: Math.ceil(result.workMs),
        cleanupMs: Math.ceil(result.cleanupMs),
      };
    } catch (error) {
      if (error instanceof OfflineUncertain) uncertain = true;
      throw error;
    } finally {
      cancel?.removeEventListener('abort', abort);
    }
  }
  return {
    state,
    review,
    run,
    binding: () => current().value.revision,
    discard: () => {
      const keys = [...queue.keys()];
      if (!keys.length) throw refused();
      return {
        lines: [
          'Discard ' + String(keys.length) + ' pending files?',
          'Only the private proposals will be removed. Project files are unchanged.',
        ],
        confirm: async (_signal: AbortSignal, admit: () => void) => {
          admit();
          for (const key of keys) queue.delete(key);
          return Promise.resolve('Discarded pending files. No project files changed.');
        },
      };
    },
    pending: () =>
      Array.from(queue, ([key, item]) => ({ key, title: item.lines[0] ?? 'Review output' })),
    change: (key: string): OfflineReview => {
      const item = queue.get(key);
      if (!item) throw refused();
      return {
        lines: item.lines,
        confirm: async (signal, admit) => {
          if (!queue.delete(key)) throw refused();
          return item.confirm(signal, admit);
        },
      };
    },
    close: () => {
      closed = true;
      queue.clear();
      owner.abort();
    },
  };
}
export type OfflineProfile = ReturnType<typeof offlineProfile>;
