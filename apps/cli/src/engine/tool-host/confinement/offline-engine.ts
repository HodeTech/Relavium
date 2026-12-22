import { randomUUID } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { request } from 'node:http';
import { dirname, join } from 'node:path';
import type { Duplex } from 'node:stream';
import { z } from 'zod';
import { OFFLINE_ENTRY } from './offline-entry.js';

/** No context, environment, registry, named pipe, plugin or executable lookup. */
const VERSION = '/v1.47';
const ID = /^[0-9a-f]{64}$/u;
const IMAGE = /^sha256:[0-9a-f]{64}$/u;
const LABEL = 'dev.relavium.temporary-job';
const MEMORY = 768 * 1024 * 1024;
const SCRATCH = '/tmp';
const TMPFS = {
  '/work': 'rw,nosuid,nodev,exec,size=134217728,mode=1777',
  [SCRATCH]: 'rw,nosuid,nodev,noexec,size=67108864,mode=1777',
};
const IMAGE_TAG = 'relavium-tools:local';
const error = () => new Error('Offline environment could not be verified.');
export class OfflineUncertain extends Error {
  readonly stage: 'not-sent' | 'unconfirmed' | 'retired' | 'install-failed';
  readonly exit: number | undefined;
  constructor(
    stage: 'not-sent' | 'unconfirmed' | 'retired' | 'install-failed' = 'unconfirmed',
    exit?: number,
  ) {
    super('Could not confirm offline execution or cleanup. Check the local container engine.');
    this.stage = stage;
    this.exit = exit;
  }
}

// An installer status belongs to setup. It cannot attest an exit of the requested command.
export function cleanupUncertain(attempted: boolean, result?: ReturnType<typeof outputFrames>) {
  if (result?.installFailed) return new OfflineUncertain('install-failed');
  return new OfflineUncertain(attempted ? 'unconfirmed' : 'not-sent', result?.exit);
}

export function localEngine(home: string, root: string) {
  if (process.platform !== 'linux' && process.platform !== 'darwin') return undefined;
  const uid = process.getuid?.();
  if (uid === undefined) return undefined;
  for (const path of [
    join(home, '.docker/run/docker.sock'),
    join(home, '.orbstack/run/docker.sock'),
    '/run/user/' + String(uid) + '/docker.sock',
    '/run/docker.sock',
    '/var/run/docker.sock',
  ]) {
    try {
      const socketPath = realpathSync.native(path);
      if (socketPath.startsWith(root + '/') || socketPath.length > 103) continue;
      const socket = lstatSync(socketPath, { bigint: true });
      if (
        !socket.isSocket() ||
        (socket.uid !== 0n && socket.uid !== BigInt(uid)) ||
        (socket.mode & 2n) !== 0n
      )
        continue;
      const verifySocketParents = () => {
        let dir = dirname(socketPath);
        while (dir !== '/') {
          const item = lstatSync(dir);
          if (
            !item.isDirectory() ||
            (item.uid !== 0 && item.uid !== uid) ||
            (item.mode & 0o022) !== 0
          )
            throw error();
          dir = dirname(dir);
        }
      };
      verifySocketParents();
      return {
        socketPath,
        identity: [socketPath, socket.dev, socket.ino, socket.ctimeNs].join(':'),
      };
    } catch {
      continue;
    }
  }
  return undefined;
}

function exchange(
  socketPath: string,
  signal: AbortSignal,
  method: string,
  path: string,
  body?: unknown,
  absent = false,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        socketPath,
        agent: false,
        path: VERSION + path,
        method,
        headers: { 'Content-Type': 'application/json' },
        signal,
      },
      (response) => {
        const status = response.statusCode;
        let size = 0;
        const bytes: Buffer[] = [];
        response.on('error', () => reject(error()));
        response.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > 256 * 1024) response.destroy(error());
          else bytes.push(chunk);
        });
        response.on('end', () => {
          if (absent && status === 404) {
            resolve(undefined);
            return;
          }
          if (absent || !status || status < 200 || status >= 300) {
            reject(error());
            return;
          }
          try {
            resolve(size ? JSON.parse(Buffer.concat(bytes).toString('utf8')) : undefined);
          } catch {
            reject(error());
          }
        });
      },
    );
    req.on('error', () => reject(error()));
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

export async function toolsImage(socket: string, signal: AbortSignal) {
  const image = z
    .object({
      Id: z.string().regex(IMAGE),
      Os: z.literal('linux'),
      Architecture: z.enum(['arm64', 'amd64']),
      Config: z.object({
        Volumes: z.null().optional(),
        Healthcheck: z.null().optional(),
        OnBuild: z.array(z.string()).max(0).nullish(),
      }),
    })
    .parse(await exchange(socket, signal, 'GET', '/images/' + IMAGE_TAG + '/json'));
  if (image.Architecture !== (process.arch === 'x64' ? 'amd64' : process.arch)) throw error();
  return image.Id;
}

function attach(socketPath: string, prefix: string, signal: AbortSignal): Promise<Duplex> {
  return new Promise((resolve, reject) => {
    const req = request({
      socketPath,
      agent: false,
      path: VERSION + prefix + '/attach' + '?stream=1&stdout=1&stderr=1&stdin=1',
      method: 'POST',
      headers: { Connection: 'Upgrade', Upgrade: 'tcp' },
      signal,
    });
    req.on('error', () => reject(error()));
    req.on('response', (res) => {
      res.destroy();
      reject(error());
    });
    req.on('upgrade', (res, stream, head) => {
      if (res.statusCode !== 101 || head.length) {
        stream.destroy();
        reject(error());
        return;
      }
      resolve(stream);
    });
    req.end();
  });
}

/** Bounded Engine multiplex frames. Never treat command text as a host status. */
export function outputFrames(bytes: Buffer) {
  const data: Buffer[] = [];
  for (let offset = 0; offset < bytes.length; ) {
    if (offset + 8 > bytes.length || bytes.readUInt32BE(offset) !== 0x01000000) throw error();
    const length = bytes.readUInt32BE(offset + 4);
    offset += 8;
    if (!length || offset + length > bytes.length) throw error();
    data.push(bytes.subarray(offset, offset + length));
    offset += length;
  }
  const result: unknown = JSON.parse(Buffer.concat(data).toString('utf8'));
  return z
    .object({
      exit: z.number().int().min(0).max(255),
      changes: z
        .array(z.object({ name: z.string().max(240), text: z.string().max(16384) }).strict())
        .max(8),
      omitted: z.boolean(),
      installFailed: z.literal(true).optional(),
    })
    .strict()
    .parse(result);
}

function receive(stream: Duplex, signal: AbortSignal) {
  return new Promise<Buffer>((resolve, reject) => {
    const stop = () => {
      stream.destroy();
      reject(error());
    };
    const data: Buffer[] = [];
    let size = 0;
    signal.addEventListener('abort', stop, { once: true });
    stream.on('error', stop);
    stream.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > 256 * 1024) stop();
      else data.push(chunk);
    });
    stream.once('end', () => resolve(Buffer.concat(data)));
    stream.once('close', () => {
      signal.removeEventListener('abort', stop);
      reject(error());
    });
    if (signal.aborted) stop();
  });
}

const hostConfig = {
  NetworkMode: 'none',
  ReadonlyRootfs: true,
  Privileged: false,
  CapDrop: ['ALL'],
  SecurityOpt: ['no-new-privileges'],
  Memory: MEMORY,
  MemorySwap: MEMORY,
  NanoCpus: 1_000_000_000,
  PidsLimit: 128,
  LogConfig: { Type: 'none' },
  Tmpfs: TMPFS,
  RestartPolicy: { Name: 'no' },
  IpcMode: 'private',
};

function assertOwner(details: unknown, id: string, label: string) {
  z.object({
    Id: z.literal(id),
    Config: z.object({ Labels: z.object({ [LABEL]: z.literal(label) }) }),
  }).parse(details);
}

function verify(value: unknown, id: string, image: string, label: string) {
  const empty = z.array(z.unknown()).max(0).nullish();
  const checked = z
    .object({
      Id: z.literal(id),
      Image: z.literal(image),
      Mounts: empty,
      Config: z.object({
        User: z.literal('65534:65534'),
        WorkingDir: z.literal('/work'),
        Labels: z.object({ [LABEL]: z.literal(label) }),
        Tty: z.literal(false),
        OpenStdin: z.literal(true),
        StdinOnce: z.literal(true),
        Entrypoint: z.tuple([z.literal('/usr/local/bin/node')]),
        Cmd: z.tuple([z.literal('-e'), z.literal(OFFLINE_ENTRY)]),
      }),
      HostConfig: z.object({
        NetworkMode: z.literal('none'),
        ReadonlyRootfs: z.literal(true),
        Privileged: z.literal(false),
        Binds: empty,
        Devices: empty,
        DeviceRequests: empty,
        CapAdd: empty,
        CapDrop: z.tuple([z.literal('ALL')]),
        SecurityOpt: z.tuple([z.literal('no-new-privileges')]),
        Memory: z.literal(MEMORY),
        MemorySwap: z.literal(MEMORY),
        PidsLimit: z.literal(128),
        NanoCpus: z.literal(1_000_000_000),
        LogConfig: z.object({ Type: z.literal('none') }),
        Tmpfs: z
          .object({ '/work': z.literal(TMPFS['/work']), [SCRATCH]: z.literal(TMPFS[SCRATCH]) })
          .strict(),
        PidMode: z.literal(''),
        IpcMode: z.literal('private'),
        RestartPolicy: z.object({ Name: z.literal('no') }),
      }),
      State: z.object({
        Status: z.string(),
        Running: z.boolean(),
        OOMKilled: z.boolean(),
        Pid: z.number(),
        ExitCode: z.number(),
        Error: z.literal(''),
      }),
    })
    .parse(value);
  return checked.State;
}

export interface OfflineInput {
  readonly name: string;
  readonly text: string;
}
export async function runOfflineEngine(opts: {
  socket: string;
  image: string;
  argv: readonly string[];
  files: readonly OfflineInput[];
  packages?: readonly import('./offline-packages.js').PreparedPackage[] | undefined;
  signal: AbortSignal;
  timeout: number;
  admit: () => void;
  revalidate: () => Promise<void>;
}) {
  const { signal, socket, image } = opts;
  const label = randomUUID();
  const call = (method: string, path: string, body?: unknown) =>
    exchange(socket, signal, method, path, body);
  const startedAt = performance.now();
  let containerId: string | undefined;
  let owned = false;
  let stream: Duplex | undefined;
  let created = false;
  let attempted = false;
  let start = 0;
  let finish = 0;
  let result: ReturnType<typeof outputFrames> | undefined;
  let failure: Error | undefined;
  try {
    opts.admit();
    signal.throwIfAborted();
    created = true;
    const creation = await call('POST', '/containers/create', {
      Image: image,
      OpenStdin: true,
      StdinOnce: true,
      AttachStdin: true,
      AttachStdout: true,
      AttachStderr: true,
      Entrypoint: ['/usr/local/bin/node'],
      Cmd: ['-e', OFFLINE_ENTRY],
      WorkingDir: '/work',
      User: '65534:65534',
      HostConfig: hostConfig,
      Labels: { [LABEL]: label },
      Env: [
        'NODE_OPTIONS=',
        'NODE_PATH=',
        'LD_PRELOAD=',
        'LD_LIBRARY_PATH=',
        'HOME=' + SCRATCH,
        'PATH=/node_modules/.bin:/usr/local/bin:/usr/bin:/bin',
      ],
    });
    const { Id } = z.object({ Id: z.string().regex(ID) }).parse(creation);
    containerId = Id;
    z.object({ Warnings: z.array(z.unknown()).max(0).nullish() }).parse(creation);
    const prefix = '/containers/' + Id;
    const details = await call('GET', prefix + '/json');
    // A failed inspection cannot give us permission to remove an unrelated job.
    assertOwner(details, Id, label);
    owned = true;
    const state = verify(details, Id, image, label);
    if (state.Status !== 'created' || state.Running || state.Pid) throw error();
    stream = await attach(socket, prefix, signal);
    const received = receive(stream, signal).catch(() => undefined);
    await opts.revalidate();
    if (stream.destroyed || stream.readableEnded || !stream.writable) throw error();
    opts.admit();
    await call('POST', prefix + '/start');
    const payload =
      JSON.stringify({
        argv: opts.argv,
        files: opts.files,
        timeout: opts.timeout,
        packages: opts.packages,
      }) + '\n';
    opts.admit();
    signal.throwIfAborted();
    if (stream.destroyed || stream.readableEnded || !stream.writable) throw error();
    start = performance.now();
    attempted = true;
    stream.write(payload);
    const [bytes, exited] = await Promise.all([received, call('POST', prefix + '/wait')]);
    finish = performance.now();
    if (!bytes) throw error();
    const exit = verify(await call('GET', prefix + '/json'), Id, image, label);
    if (
      exit.Status !== 'exited' ||
      exit.Running ||
      exit.Pid !== 0 ||
      exit.OOMKilled ||
      z.object({ StatusCode: z.number(), Error: z.null().optional() }).parse(exited).StatusCode !==
        exit.ExitCode
    )
      throw error();
    const parsed = outputFrames(bytes);
    if (exit.ExitCode !== parsed.exit) throw error();
    result = parsed;
  } catch {
    const retirementFailure = () => {
      if (attempted) return new OfflineUncertain('retired');
      if (created && !containerId) return new OfflineUncertain('not-sent');
      return error();
    };
    failure = retirementFailure();
  } finally {
    stream?.destroy();
    if (containerId) {
      const cleanup = AbortSignal.timeout(5000);
      const prefix = '/containers/' + containerId;
      try {
        if (!owned)
          assertOwner(await exchange(socket, cleanup, 'GET', prefix + '/json'), containerId, label);
        await exchange(socket, cleanup, 'DELETE', prefix + '?force=1&v=1');
        await exchange(socket, cleanup, 'GET', prefix + '/json', undefined, true);
      } catch {
        failure = cleanupUncertain(attempted, result);
      }
    }
  }
  if (failure || !result) throw failure ?? error();
  return {
    ...result,
    setupMs: start - startedAt,
    workMs: finish - start,
    cleanupMs: performance.now() - finish,
  };
}
