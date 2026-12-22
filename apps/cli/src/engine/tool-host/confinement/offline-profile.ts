import { randomUUID } from 'node:crypto';
import type { EgressWorkOptions } from '@relavium/db';
import {
  packagePlan,
  packagePolicy,
  fetchPackages,
  type PreparedPackage,
} from './offline-packages.js';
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

export class OfflineInstallFailed extends Error {}
export class OfflineSetupError extends Error {}
export type OfflineState = 'off' | 'selected' | 'withdrawn' | 'unavailable' | 'uncertain';
export interface OfflineOptions {
  readonly workspace: string;
  readonly home: string;
  readonly fs: () => FsCapability;
  readonly extraInstructions?: () => readonly string[];
  readonly interactive: boolean;
  readonly preparePackages?: boolean;
  /** Shared only by successive hosts for one chat and workspace. */
  readonly observation?: object | undefined;
}
export interface OfflineReceipt {
  readonly exitCode: number;
  readonly review: number;
  readonly omitted: boolean;
  readonly setupMs: number;
  readonly workMs: number;
  readonly cleanupMs: number;
}

function quantity(count: number, unit: string): string {
  return String(count) + ' ' + unit + (count === 1 ? '' : 's');
}

// Refreshing tools or changing models cannot clear an unresolved command.
// Keep the stop and the fact of enrollment, never packages or file proposals.
const uncertain = new WeakSet<object>();
const selected = new WeakSet<object>();
export function offlineProfile(options: OfflineOptions) {
  const root = resolve(options.workspace);
  const home = resolve(options.home);
  const record = projectRecord(home, root);
  const observation = options.observation ?? {};
  let closed = false;
  const owner = new AbortController();
  const queue = new Map<string, OfflineReview>();
  let serial = 0;
  let batch:
    | {
        id: string;
        command: string;
        revision: string;
        inputs: string;
        expires: number;
        policy: string;
        files: PreparedPackage[];
      }
    | undefined;
  let expiration: NodeJS.Timeout | undefined;
  let pendingTransfer: (() => (typeof events)[number]) | undefined;
  const events: { id: number; title: string; details: string[] }[] = [];
  let eventId = 0;
  function recordEvent(title: string, ...details: string[]) {
    events.unshift({ id: ++eventId, title, details: details.filter(Boolean) });
    if (events.length > 32) events.pop();
  }
  function forget(reason?: string) {
    if (reason && batch)
      recordEvent(
        reason + ' - ' + batch.command,
        'No unused packages retained. Earlier registry requests cannot be reversed.',
      );
    clearTimeout(expiration);
    batch = undefined;
  }
  function binding(argv: readonly string[] = []) {
    const value = current().value;
    return value.revision + (batch?.command === argv.join(' ') ? '/' + batch.id : '');
  }
  const project = () => ({
    root,
    fs: options.fs(),
    extras: (options.extraInstructions?.() ?? []).map((name) =>
      isAbsolute(name) ? relative(root, name) : name,
    ),
  });
  function state(): OfflineState {
    if (uncertain.has(observation)) {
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
      if (!value) return selected.has(observation) ? 'unavailable' : 'off';
      selected.add(observation);
      if (!value.enabled) return 'withdrawn';
      return value.version === 2 && value.root === room(root) ? 'selected' : 'unavailable';
    } catch {
      return 'unavailable';
    }
  }
  function current() {
    const value = record.read();
    const engine = localEngine(home, root);
    if (
      closed ||
      uncertain.has(observation) ||
      !value?.enabled ||
      value.version !== 2 ||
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
  async function packages(
    command: string,
    signal: AbortSignal,
    work?: EgressWorkOptions,
  ): Promise<OfflineReview> {
    if (!options.preparePackages || !options.interactive || !offlineCommand(command.split(' ')))
      throw new OfflineSetupError('Enter a supported offline command, for example pnpm test.');
    if (pendingTransfer)
      throw new OfflineSetupError(
        'A transfer is still settling. Check /activity before starting another batch.',
      );
    if (batch) throw new OfflineSetupError('Use or discard the current package batch first.');
    const { value, engine } = current();
    let policy: string;
    try {
      policy = packagePolicy();
    } catch {
      throw new OfflineSetupError(
        'Package preparation is blocked. Check system policy with your administrator.',
      );
    }
    if ((await toolsImage(engine.socketPath, signal)) !== value.image) throw refused();
    const original = await snapshot(project(), signal, true);
    if (original.names !== value.names) throw refused();
    const plan = (() => {
      try {
        return packagePlan(original.files);
      } catch {
        throw new OfflineSetupError(
          'Requires one package.json and a pnpm v9 lockfile with 1 to 32 public, pinned packages. For workspaces or private sources use a prepared image.',
        );
      }
    })();
    const expires = performance.now() + 300000;
    let used = false;
    return {
      transfer: true,
      lines: [
        'Prepare dependencies for ' + command + '?',
        JSON.stringify(root).replaceAll(' ', String.raw`\u0020`),
        'Relavium sends these names and versions to registry.npmjs.org via HTTPS GET on port 443. No credentials or redirects.',
        'Source - pnpm-lock.yaml. One batch within 5 minutes. Up to 2 MiB per package, 6 MiB total, 45 seconds.',
        'Use once in this chat within 5 minutes of download. Private pnpm install with scripts disabled. The requested command still runs project code. Packages may be unsafe.',
        'Only this job can read the downloaded bytes. No external network for the command. No project changes.',
        ...plan.map((p) => p.id),
      ],
      confirm: async (cancel, admit) => {
        if (used || pendingTransfer || batch) throw refused();
        used = true;
        let contacted = 0;
        const stop = AbortSignal.any([cancel, owner.signal]);
        const transferId = ++eventId;
        pendingTransfer = () => ({
          id: transferId,
          title: (stop.aborted ? 'Cancelling download for ' : 'Preparing packages for ') + command,
          details: [
            'Requests attempted to registry.npmjs.org - ' +
              String(contacted) +
              '. No packages ready yet.',
          ],
        });
        const recheck = () => {
          stop.throwIfAborted();
          admit();
          check(value);
          if (performance.now() >= expires || packagePolicy() !== policy) throw refused();
          original.verify();
          stop.throwIfAborted();
          if (performance.now() >= expires) throw refused();
        };
        try {
          recheck();
          await original.revalidate(stop, project());
          const files = await fetchPackages(plan, stop, recheck, () => contacted++, work);
          await original.revalidate(stop, project());
          recheck();
          batch = {
            id: randomUUID(),
            command,
            revision: value.revision,
            inputs: digest(JSON.stringify(original.files)),
            expires: performance.now() + 300000,
            policy,
            files,
          };
          expiration = setTimeout(() => {
            forget();
            recordEvent(
              'Prepared packages expired',
              'Nothing installed. Prepare a fresh batch if needed.',
            );
          }, 300000);
          expiration.unref();
          recordEvent(
            'Packages ready for ' + command,
            'One reviewed batch. Relavium HTTPS GET to registry.npmjs.org on port 443.',
            quantity(files.length, 'verified archive') + '. No command started.',
          );
          return 'Packages ready for one ' + command + ' within 5 minutes. Command not started.';
        } catch {
          recordEvent(
            'Package preparation stopped',
            quantity(contacted, 'registry request') + ' attempted. No packages retained.',
          );
          if (contacted)
            return 'Download incomplete. The registry may have received requests. Nothing installed.';
          if (stop.aborted) return 'Download cancelled. No package requests sent.';
          return 'Download could not start. Check network, project access and review expiry. Nothing installed.';
        } finally {
          pendingTransfer = undefined;
        }
      },
    };
  }
  async function review(withdraw: boolean, signal: AbortSignal): Promise<OfflineReview> {
    const seen = record.read();
    if (closed) throw refused();
    if (uncertain.has(observation) && !withdraw)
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
        confirm: (cancel, admit) =>
          new Promise<string>((resolve) => {
            cancel.throwIfAborted();
            if (closed) throw refused();
            admit();
            record.save(seen, { ...seen, enabled: false });
            queue.clear();
            forget('Project access withdrawn');
            resolve('Access withdrawn. Selected commands stop until you review access again.');
          }),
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
        JSON.stringify(root).replaceAll(' ', String.raw`\u0020`),
        'Local Docker Engine - Linux - ' +
          JSON.stringify(engine.socketPath).replaceAll(' ', String.raw`\u0020`),
        'Image - ' + image,
        'Trust this engine and image only if they contain no credentials. The image supplies tools and dependencies.',
        'Protected and Isolated can run TypeScript, Vitest, pnpm scripts and Turbo here. Auto can run eligible commands without another prompt.',
        'Includes workflows. A step requiring isolation can use this access even in Standard. Workflow permissions still apply.',
        'Private copy - subprocesses allowed - private loopback only. No host mounts. Scripts can read every listed file, including future edits.',
        'Up to 768 MiB and 128 processes. Setup takes extra time. Only the result status goes to the model. Review file changes separately in this chat. Other changes expire.',
        'Withdraw access here at any time. Review the list again if files change.',
        quantity(original.files.length, 'file') + ' - ' + quantity(original.bytes, 'byte'),
        ...original.files.map((file) => file.name),
      ],
      confirm: async (cancel, admit) => {
        if (
          closed ||
          uncertain.has(observation) ||
          image !==
            (await toolsImage(
              engine.socketPath,
              AbortSignal.any([cancel, AbortSignal.timeout(4000)]),
            ))
        )
          throw refused();
        await original.revalidate(cancel, project());
        cancel.throwIfAborted();
        if (
          closed ||
          uncertain.has(observation) ||
          localEngine(home, root)?.identity !== engine.identity
        )
          throw refused();
        admit();
        record.save(seen, {
          enabled: true,
          root: original.identity,
          endpoint,
          image,
          names: original.names,
        });
        selected.add(observation);
        forget('Project access updated');
        return 'Offline access saved for this project. Select Protected or Isolated for new chats. Workflows may also require isolation.';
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
      if (binding(argv) !== revision) throw refused();
      const supplied = batch?.command === argv.join(' ') ? batch : undefined;
      if (supplied) forget('Package batch consumed');
      const verifyBatch = () => {
        if (
          supplied &&
          (supplied.revision !== value.revision ||
            performance.now() >= supplied.expires ||
            packagePolicy() !== supplied.policy)
        )
          throw refused();
      };
      verifyBatch();
      if ((await toolsImage(engine.socketPath, signal)) !== value.image) throw refused();
      const scope = project();
      const original = await snapshot(scope, signal);
      if (original.names !== value.names || original.identity !== value.root) throw refused();
      if (supplied && supplied.inputs !== digest(JSON.stringify(original.files))) throw refused();
      const output = argv.includes('build') ? await buildTargets(root) : undefined;
      const admit = () => {
        verifyBatch();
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
        packages: supplied?.files,
        revalidate: () => original.revalidate(signal, project()),
        signal,
        timeout,
        admit,
      });
      if (result.installFailed) throw new OfflineInstallFailed();
      const queueProposals = () => {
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

        return count;
      };
      const count = queueProposals();
      recordEvent(
        argv.join(' ') + ' - exit ' + String(result.exit),
        'Input ' +
          digest(JSON.stringify(original.files)).slice(0, 12) +
          ' - ' +
          quantity(original.files.length, 'file') +
          '.',
        'Setup ' +
          String(Math.ceil(prepared + result.setupMs)) +
          ' ms, work ' +
          String(Math.ceil(result.workMs)) +
          ' ms, cleanup ' +
          String(Math.ceil(result.cleanupMs)) +
          ' ms.',
        'Private Linux job removed. Project access from Offline tools. Network limited to private loopback.',
        supplied ? 'Reviewed dependencies used once.' : 'Image dependencies only.',
        quantity(count, 'file') + ' offered for review. No automatic writes.',
        result.omitted || count < result.changes.length ? 'Some files were omitted.' : '',
      );
      return {
        exitCode: result.exit,
        review: count,
        omitted: result.omitted || count < result.changes.length,
        setupMs: Math.ceil(prepared + result.setupMs),
        workMs: Math.ceil(result.workMs),
        cleanupMs: Math.ceil(result.cleanupMs),
      };
    } catch (error) {
      const recordFailure = () => {
        if (error instanceof OfflineUncertain) {
          uncertain.add(observation);
          const failureStage = () => {
            if (error.exit === undefined) {
              if (error.stage === 'install-failed')
                return 'Private install failed. Command not started.';
              if (error.stage === 'not-sent') return 'Command not sent.';
              return 'Exit unknown.';
            }
            return 'Exit ' + String(error.exit);
          };
          recordEvent(
            argv.join(' ') + ' - offline job needs attention',
            failureStage(),
            error.stage === 'retired'
              ? 'Environment removed.'
              : 'Check local engine cleanup before retrying.',
          );
        } else if (error instanceof OfflineInstallFailed)
          recordEvent(
            argv.join(' ') + ' - private install failed',
            'Environment removed. Command not started.',
          );
        else
          recordEvent(
            argv.join(' ') + ' - offline command stopped',
            'Check offline access, input changes and dependencies.',
          );
      };
      recordFailure();
      throw error;
    } finally {
      cancel?.removeEventListener('abort', abort);
    }
  }
  return {
    state,
    review,
    run,
    binding,
    activity: () =>
      pendingTransfer ? [pendingTransfer(), ...events.slice(0, 31)] : events.slice(),
    packages: options.preparePackages && options.interactive ? packages : undefined,
    prepared: () => batch?.command,
    dropPackages: () => forget('Prepared packages discarded'),
    discard: () => {
      const keys = [...queue.keys()];
      if (!keys.length) throw refused();
      return {
        lines: [
          'Discard ' + quantity(keys.length, 'pending file') + '?',
          'Only the private proposals will be removed. Project files are unchanged.',
        ],
        confirm: (_signal: AbortSignal, admit: () => void) =>
          new Promise<string>((resolve) => {
            admit();
            for (const key of keys) queue.delete(key);
            resolve('Discarded pending files. No project files changed.');
          }),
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
          try {
            const message = await item.confirm(signal, admit);
            recordEvent('File review', item.lines[0] ?? 'One private result', message);
            return message;
          } catch (error) {
            recordEvent('File review stopped', 'Check for conflicting inputs or changed access.');
            throw error;
          }
        },
      };
    },
    close: () => {
      closed = true;
      forget();
      queue.clear();
      owner.abort();
    },
  };
}
export type OfflineProfile = ReturnType<typeof offlineProfile>;
