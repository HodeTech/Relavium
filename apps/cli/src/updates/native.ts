import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';

import { nativePath } from '../native-path.js';
import { nativeSummary } from './preferences.js';
import { nativeFailure, releaseVersion, UpdateError } from './release.js';

const digest = z.string().regex(/^[a-f0-9]{64}$/u);
const reference = z.object({ version: releaseVersion, manifest: digest }).strict();
const selection = z
  .object({
    protocol: z.literal(1),
    current: reference,
    previous: reference.nullish(),
    launcher: digest,
    npmBackup: digest.nullish(),
  })
  .strict();
const intent = z
  .object({
    from: reference,
    to: reference,
    automatic: z.boolean(),
    request: z
      .string()
      .regex(/^[a-f0-9]{32}$/u)
      .nullish(),
    held: nativeFailure.nullish(),
  })
  .strict();
const checked = z
  .object({
    state: z.literal('checked'),
    stable: nativeSummary,
    line: nativeSummary.nullable(),
  })
  .strict();
const failure = z.object({ state: z.literal('error'), reason: nativeFailure }).strict();
const windows = process.platform === 'win32';
const helper = windows ? 'maintain.exe' : 'maintain';
const inventory = z.object({
  protocol: z.literal(1),
  version: releaseVersion,
  files: z.object({ [helper]: digest }),
});

function requireOwned(path: string, limit?: number) {
  const stat = lstatSync(path);
  if (
    (limit === undefined
      ? !stat.isDirectory()
      : !stat.isFile() || stat.nlink !== 1 || stat.size > limit) ||
    (!windows && (stat.uid !== process.getuid?.() || (stat.mode & 0o022) !== 0)) ||
    realpathSync(path) !== path
  )
    throw new UpdateError('ownership');
}

function record(file: string): unknown {
  requireOwned(file, 8192);
  return JSON.parse(readFileSync(file, 'utf8'));
}

function optionalRecord(file: string): unknown {
  if (!lstatSync(file, { throwIfNoEntry: false })) return undefined;
  return record(file);
}

async function verifyDigest(file: string, expected: string, signal?: AbortSignal) {
  const hash = createHash('sha256');
  const input = createReadStream(file, { signal });
  for await (const chunk of input) {
    if (!Buffer.isBuffer(chunk)) throw new UpdateError('ownership');
    hash.update(chunk);
  }
  if (hash.digest('hex') !== expected) throw new UpdateError('ownership');
}

export type TransferProgress = (percent: number) => void;

const transferStep = z
  .object({
    progress: z.number().int().min(10).max(100).multipleOf(10),
  })
  .strict();

/** Only ten strictly increasing, bounded percentages can reach the terminal.
 * A line may be split across reads or share a read with later lines. */
function progressReader(report?: TransferProgress) {
  let buffer = '';
  let previous = 0;
  return (chunk: string) => {
    buffer += chunk;
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    if (buffer.length > 128) throw new UpdateError('trust');
    for (const line of lines) {
      if (line.length > 128) throw new UpdateError('trust');
      const { progress } = transferStep.parse(JSON.parse(line));
      if (progress <= previous) throw new UpdateError('trust');
      previous = progress;
      report?.(progress);
    }
  };
}

function onlineEnvironment(source: NodeJS.ProcessEnv) {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(source)) {
    if (/^(?:https?|all|no)_proxy$/iu.test(key)) env[key] = value;
  }
  // Only account-controlled absolute paths. Never resolve a trust anchor
  // relative to the project in which the operator opened Home.
  for (const key of ['SSL_CERT_FILE', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_DIR']) {
    const value = source[key];
    if (value?.split(delimiter).every(isAbsolute)) env[key] = value;
  }
  return env;
}

export function helperEnvironment(
  home: string,
  online: boolean,
  source = process.env,
  win = windows,
) {
  const env: NodeJS.ProcessEnv = { HOME: home };
  if (online) Object.assign(env, onlineEnvironment(source));
  if (!win && source['TMPDIR'] && isAbsolute(source['TMPDIR'])) env['TMPDIR'] = source['TMPDIR'];
  if (win) {
    env['USERPROFILE'] = home;
    for (const key of ['APPDATA', 'LOCALAPPDATA', 'SystemRoot', 'TEMP', 'TMP'])
      env[key] = source[key];
  }
  return env;
}

/** The trust verifier lives in the installed package. Only its typed, bounded
 * response crosses this boundary. Never run a project command or forward stderr. */
function execute(
  file: string,
  args: string[],
  home: string,
  signal?: AbortSignal,
  report?: TransferProgress,
) {
  const staging = args[0] === 'stage';
  const cooperative = staging || (args[0] === 'check' && args[2] === 'background');
  const env = helperEnvironment(home, args[0] === 'check' || staging);
  return new Promise<unknown>((resolve, reject) => {
    const fail = (reason: UpdateError['reason']) => {
      const error: Error = new UpdateError(reason);
      reject(error);
    };
    const child = spawn(file, args, {
      env,
      cwd: dirname(file),
      windowsHide: true,
      shell: false,
      stdio: 'pipe',
    });
    let stopReason: UpdateError['reason'] | undefined;
    let force: NodeJS.Timeout | undefined;
    const stop = (reason: UpdateError['reason']) => {
      if (stopReason) return;
      stopReason = reason;
      if (cooperative) {
        // EOF lets maintain stop the transfer and clean up while holding its
        // writer lock. Retain the foreground lease through its final close.
        child.stdin.end();
        force = setTimeout(() => child.kill('SIGKILL'), 30_000);
      } else child.kill('SIGKILL');
    };
    const cancel = () => stop('cancelled');
    const deadline = setTimeout(() => stop('connectivity'), staging ? 600_000 : 90_000);
    const onProgress = progressReader(report);
    const output: Buffer[] = [];
    let bytes = 0;
    const receive = (chunk: unknown, progress: boolean) => {
      if (stopReason) return;
      if (!Buffer.isBuffer(chunk) || (bytes += chunk.length) > 8192) return stop('trust');
      if (!progress) output.push(chunk);
      else if (staging) {
        try {
          onProgress(chunk.toString('utf8'));
        } catch {
          stop('trust');
        }
      }
    };
    child.stdout.on('data', (chunk: unknown) => receive(chunk, false));
    child.stderr.on('data', (chunk: unknown) => receive(chunk, true));
    child.on('error', () => {
      if (child.pid !== undefined) return stop('ownership');
      // No process exists to signal or to wait for on a failed spawn.
      clearTimeout(deadline);
      clearTimeout(force);
      signal?.removeEventListener('abort', cancel);
      stopReason = 'ownership';
      fail(stopReason);
    });
    child.stdout.on('error', () => stop('trust'));
    child.stderr.on('error', () => stop('trust'));
    child.stdin.on('error', () => stop('ownership'));
    child.once('close', (code) => {
      clearTimeout(deadline);
      clearTimeout(force);
      signal?.removeEventListener('abort', cancel);
      if (stopReason) return fail(stopReason);
      try {
        const data: unknown = JSON.parse(Buffer.concat(output).toString('utf8'));
        if (code === 0) return resolve(data);
        const parsed = failure.safeParse(data);
        const reason = parsed.success ? parsed.data.reason : 'trust';
        fail(reason === 'changed' ? 'ownership' : reason);
      } catch {
        fail('trust');
      }
    });
    if (!cooperative) child.stdin.end();
    signal?.addEventListener('abort', cancel, { once: true });
    if (signal?.aborted) cancel();
  });
}

// Keep the reviewed identity in memory. It must not enter JSON status or terminal output.
export const pendingRequest = Symbol('pending update request');
export interface NativeState {
  managed: boolean;
  selected?: string;
  pending?: string;
  pendingAutomatic?: boolean;
  [pendingRequest]?: string;
  held?: z.infer<typeof nativeFailure>;
  downloaded?: string;
}

export function nativeDelivery(running: string, folder = nativePath(), home = homedir()) {
  function local() {
    if (!folder || process.env['SUDO_USER'] || basename(folder) !== running)
      throw new UpdateError('ownership');
    const root = dirname(dirname(folder));
    const bin = windows ? join(root, 'bin') : join(dirname(dirname(root)), 'bin');
    const launcher = join(bin, windows ? 'relavium.exe' : 'relavium');
    const file = join(folder, helper);
    const index = join(folder, 'files.json');
    const ancestors = windows ? [dirname(root)] : [dirname(dirname(root)), dirname(root)];
    for (const dir of [...ancestors, root, dirname(folder), folder, bin]) requireOwned(dir);
    requireOwned(launcher, 32 << 20);
    requireOwned(file, 32 << 20);
    requireOwned(index, 8 << 20);
    const state = selection.parse(record(join(root, 'selection.json')));
    return { root, file, index, launcher, state };
  }

  function inspect(available?: string, patch?: string): NativeState {
    try {
      const { root, state } = local();
      const selected = state.current.version;
      const task = intent.optional().parse(optionalRecord(join(root, 'pending.json')));
      if (task && (task.from.version !== selected || task.from.manifest !== state.current.manifest))
        throw new UpdateError('ownership');
      const candidates = task ? [task.to.version] : [available, patch];
      const downloaded = candidates.find((version) => {
        if (!version || !releaseVersion.safeParse(version).success) return false;
        const receipt = reference
          .optional()
          .parse(optionalRecord(join(root, 'installed', version)));
        return receipt?.version === version && (!task || task.to.manifest === receipt.manifest);
      });
      return {
        selected,
        managed: selected === running,
        ...(task ? { pending: task.to.version, pendingAutomatic: task.automatic } : {}),
        ...(task?.request ? { [pendingRequest]: task.request } : {}),
        ...(task?.held ? { held: task.held } : {}),
        ...(downloaded ? { downloaded } : {}),
      };
    } catch {
      return { managed: false };
    }
  }

  async function verify(signal?: AbortSignal) {
    try {
      signal?.throwIfAborted();
      const { file, launcher, index, state } = local();
      if (state.current.version !== running) throw new UpdateError('ownership');
      const bytes = await readFile(index, { signal });
      if (createHash('sha256').update(bytes).digest('hex') !== state.current.manifest)
        throw new UpdateError('ownership');
      const doc = inventory.parse(JSON.parse(bytes.toString('utf8')));
      const expected = doc.files[helper];
      if (doc.version !== running || !expected) throw new UpdateError('ownership');
      await verifyDigest(launcher, state.launcher, signal);
      await verifyDigest(file, expected, signal);
      const after = local().state;
      if (after.current.manifest !== state.current.manifest || after.launcher !== state.launcher)
        throw new UpdateError('ownership');
      return file;
    } catch {
      throw new UpdateError(signal?.aborted ? 'cancelled' : 'ownership');
    }
  }

  async function invoke(args: string[], signal?: AbortSignal, authorized?: () => boolean) {
    const file = await verify(signal);
    if (signal?.aborted || (authorized && !authorized())) throw new UpdateError('cancelled');
    return execute(file, args, home, signal);
  }
  async function check(signal?: AbortSignal, backgroundAllowed?: () => boolean) {
    const args = ['check', running, ...(backgroundAllowed ? ['background'] : [])];
    const result = checked.safeParse(await invoke(args, signal, backgroundAllowed));
    if (!result.success) throw new UpdateError('trust');
    return result.data;
  }
  async function stage(
    version: string,
    automatic: boolean,
    signal?: AbortSignal,
    authorized?: () => boolean,
    report?: TransferProgress,
  ) {
    const request = randomUUID().replaceAll('-', '');
    const file = await verify(signal);
    if (signal?.aborted || (authorized && !authorized())) throw new UpdateError('cancelled');
    try {
      const result = await execute(
        file,
        ['stage', running, version, automatic ? 'automatic' : 'manual', request],
        home,
        signal,
        report,
      );
      if (signal?.aborted) throw new UpdateError('cancelled');
      // The launcher still holds a shared lease. Never claim activation in this session.
      const expected = z
        .object({
          state: z.literal(version === running ? 'current' : 'pending'),
          version: z.literal(version),
        })
        .strict();
      if (!expected.safeParse(result).success) throw new UpdateError('ownership');
    } catch (error) {
      // Aborting after the atomic publication must never withdraw a later
      // request for the same patch. Recheck the nonce under the helper lock.
      if (
        signal?.aborted ||
        (error instanceof UpdateError && ['connectivity', 'trust'].includes(error.reason))
      ) {
        try {
          await retract(version, automatic, request);
        } catch {
          throw new UpdateError('cancel-unconfirmed');
        }
      }
      throw error;
    }
  }
  async function retract(version: string, automatic: boolean, request: string) {
    const stillPending = () => {
      const { root } = local();
      const task = intent.optional().parse(optionalRecord(join(root, 'pending.json')));
      return (
        task?.request === request &&
        task.from.version === running &&
        task.to.version === version &&
        task.automatic === automatic
      );
    };
    // A check in another terminal can take the writer lock between stage and
    // cancellation. Retry only that contention, and only for this request.
    for (const wait of [0, 100, 250, 500, 1000, 2000]) {
      if (wait) await delay(wait);
      if (!stillPending()) return;
      try {
        await cancel(version, automatic, undefined, request);
        return;
      } catch (error) {
        if (!stillPending()) return;
        if (!(error instanceof UpdateError && error.reason === 'busy')) throw error;
      }
    }
    throw new UpdateError('busy');
  }
  async function cancel(
    version: string,
    automatic: boolean,
    signal?: AbortSignal,
    request?: string,
  ) {
    const result = await invoke(
      ['cancel', running, version, automatic ? 'automatic' : 'manual', request ?? 'none'],
      signal,
    );
    if (
      !z
        .object({ state: z.literal('cancelled') })
        .strict()
        .safeParse(result).success
    )
      throw new UpdateError('ownership');
  }
  return { inspect, verify, check, stage, cancel };
}
