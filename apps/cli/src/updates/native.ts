import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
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
  })
  .strict();
const intent = z.object({ from: reference, to: reference, automatic: z.boolean() }).strict();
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

/** The trust verifier lives in the installed package. Only its typed, bounded
 * response crosses this boundary. Never run a project command or forward stderr. */
function execute(file: string, args: string[], home: string, signal?: AbortSignal) {
  const env: NodeJS.ProcessEnv = { HOME: home };
  if (args[0] === 'check' || args[0] === 'stage') {
    for (const [key, value] of Object.entries(process.env)) {
      if (/^(?:https?|all|no)_proxy$/iu.test(key)) env[key] = value;
    }
  }
  if (windows) {
    env['USERPROFILE'] = home;
    for (const key of ['LOCALAPPDATA', 'SystemRoot', 'TEMP', 'TMP']) env[key] = process.env[key];
  }
  return new Promise<unknown>((resolve, reject) => {
    const child = execFile(
      file,
      args,
      {
        env,
        cwd: dirname(file),
        windowsHide: true,
        shell: false,
        encoding: 'utf8',
        timeout: args[0] === 'stage' ? 600_000 : 90_000,
        maxBuffer: 8192,
        killSignal: 'SIGKILL',
        signal,
      },
      (error, stdout) => {
        if (signal?.aborted) return reject(new UpdateError('cancelled'));
        if (error?.killed) return reject(new UpdateError('connectivity'));
        try {
          const data: unknown = JSON.parse(stdout);
          if (!error) return resolve(data);
          const parsed = failure.safeParse(data);
          const reason = parsed.success ? parsed.data.reason : 'trust';
          reject(new UpdateError(reason === 'changed' ? 'ownership' : reason));
        } catch {
          reject(new UpdateError('trust'));
        }
      },
    );
    child.stdin?.end();
  });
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

  function inspect(available?: string, patch?: string) {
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
  async function check(signal?: AbortSignal, authorized?: () => boolean) {
    const result = checked.safeParse(await invoke(['check', running], signal, authorized));
    if (!result.success) throw new UpdateError('trust');
    return result.data;
  }
  async function stage(
    version: string,
    automatic: boolean,
    signal?: AbortSignal,
    authorized?: () => boolean,
  ) {
    const result = await invoke(
      ['stage', running, version, automatic ? 'automatic' : 'manual'],
      signal,
      authorized,
    );
    // The launcher still holds a shared lease. Never claim activation in this session.
    const expected = z
      .object({
        state: z.literal(version === running ? 'current' : 'pending'),
        version: z.literal(version),
      })
      .strict();
    if (!expected.safeParse(result).success) throw new UpdateError('ownership');
  }
  async function cancel(version: string, automatic: boolean, signal?: AbortSignal) {
    const result = await invoke(
      ['cancel', running, version, automatic ? 'automatic' : 'manual'],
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
