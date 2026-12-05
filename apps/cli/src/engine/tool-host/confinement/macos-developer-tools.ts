import { constants, lstatSync, readlinkSync, type BigIntStats } from 'node:fs';
import { lstat, mkdtemp, open, realpath, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

import type { AbortSignalLike } from '@relavium/shared';

import { isWithinFsRoot } from '../fs-policy.js';
import { throwIfAborted } from '../errors.js';
import { ConfinementToolchainUnavailableError } from './state.js';

const gitLauncher = '/usr/bin/git';
const makeLauncher = '/usr/bin/make';
const selectionLink = '/private/var/db/xcode_select_link';
const selectionOverride = /^(?:DEVELOPER_DIR|SDKROOT|TOOLCHAINS|XCRUN_.*|XCODE_.*)$/iu;
const developerDirectory =
  /^(?:\/Applications\/[\w .-]+\.app\/Contents\/Developer|\/Library\/Developer\/CommandLineTools)$/u;
const maxGitImageSize = 16n * 1024n * 1024n;

interface RouteEntry {
  readonly path: string;
  readonly info: BigIntStats;
}

interface DeveloperTool {
  readonly executable: string;
  readonly fileIdentity: string;
  readonly privatePaths: readonly string[];
  readonly recheck: () => void;
}

function refusal(reason = 'unverified-profile'): ConfinementToolchainUnavailableError {
  return new ConfinementToolchainUnavailableError(
    `The macOS developer tool could not be verified (${reason}).`,
  );
}

/** Raw POSIX permissions for the operator-installed application anchor and its sealed child route. */
function trustedEntry(
  path: string,
  info: BigIntStats,
  isFile: boolean,
  selectedApp?: string,
): boolean {
  const installedByOperator =
    selectedApp !== undefined &&
    isWithinFsRoot(selectedApp, path) &&
    info.uid === BigInt(process.getuid?.() ?? -1);
  if (info.uid !== 0n && !installedByOperator) return false;
  if (isFile)
    return info.isFile() && (info.mode & 0o6111n) === 0o111n && (info.mode & 0o022n) === 0n;
  // macOS gives the root-owned /Applications directory to the admin group (80).
  // The actual command uses a signed private snapshot and never execs this mutable route.
  return (
    info.isDirectory() &&
    (info.mode & 0o002n) === 0n &&
    ((info.mode & 0o020n) === 0n || (path === '/Applications' && info.gid === 80n))
  );
}

async function captureRoute(
  executable: string,
  selectedApp: string | undefined,
): Promise<readonly RouteEntry[]> {
  const entries: RouteEntry[] = [];
  for (let path = executable; ; path = dirname(path)) {
    const info = await lstat(path, { bigint: true });
    if (!trustedEntry(path, info, path === executable, selectedApp)) throw refusal('source-route');
    entries.push({ path, info });
    if (path === '/') return entries;
  }
}

function sameIdentity(before: BigIntStats, after: BigIntStats): boolean {
  return (
    before.dev === after.dev &&
    before.ino === after.ino &&
    before.mode === after.mode &&
    before.uid === after.uid &&
    before.gid === after.gid
  );
}

function sameFile(before: BigIntStats, after: BigIntStats): boolean {
  return (
    sameIdentity(before, after) &&
    before.nlink === after.nlink &&
    before.birthtimeNs === after.birthtimeNs &&
    before.size === after.size &&
    before.mtimeNs === after.mtimeNs &&
    before.ctimeNs === after.ctimeNs
  );
}

function recheckRoute(
  route: readonly RouteEntry[],
  executable: string,
  selectedApp: string | undefined,
): void {
  for (const { path, info } of route) {
    const current = lstatSync(path, { bigint: true });
    const isFile = path === executable;
    if (
      !trustedEntry(path, current, isFile, selectedApp) ||
      !(isFile ? sameFile(info, current) : sameIdentity(info, current))
    )
      throw refusal();
  }
}

function applicationRoot(developer: string): string | undefined {
  return developer.startsWith('/Applications/') ? dirname(dirname(developer)) : undefined;
}

function selectionReceipt(expected: string): string {
  for (let path = dirname(selectionLink); ; path = dirname(path)) {
    if (!trustedEntry(path, lstatSync(path, { bigint: true }), false))
      throw refusal('selection-route');
    if (path === '/') break;
  }
  const info = lstatSync(selectionLink, { bigint: true });
  const selectedApp = applicationRoot(expected);
  const target = info.isSymbolicLink() ? readlinkSync(selectionLink) : undefined;
  if (
    !info.isSymbolicLink() ||
    info.uid !== 0n ||
    (target !== expected && target !== selectedApp) ||
    !sameFile(info, lstatSync(selectionLink, { bigint: true }))
  )
    throw refusal('selection-link');
  return `${info.dev}:${info.ino}:${info.ctimeNs}`;
}

async function copyCheckedGit(
  executable: string,
  identity: BigIntStats,
  image: string,
  signal: AbortSignalLike | undefined,
): Promise<void> {
  if (identity.size < 1n || identity.size > maxGitImageSize) throw refusal();
  const source = await open(
    executable,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    if (!sameFile(identity, await source.stat({ bigint: true }))) throw refusal();
    const bytes = Buffer.alloc(Number(identity.size));
    for (let offset = 0; offset < bytes.length; ) {
      throwIfAborted(signal, 'Confinement check cancelled.');
      const { bytesRead } = await source.read(bytes, offset, bytes.length - offset, offset);
      if (bytesRead === 0) throw refusal();
      offset += bytesRead;
    }
    if (!sameFile(identity, await source.stat({ bigint: true }))) throw refusal();
    await writeFile(image, bytes, { mode: 0o500, flag: 'wx' });
  } finally {
    await source.close();
  }
}

interface ToolLookup {
  readonly select: () => Promise<string>;
  readonly verifyGitSignature: (executable: string) => Promise<boolean>;
  readonly hasNoPrivatePathAcl: (paths: readonly string[]) => Promise<boolean>;
}

function privateImageRoute(image: string): readonly RouteEntry[] {
  const uid = BigInt(process.getuid?.() ?? -1);
  const entries: RouteEntry[] = [];
  for (let path = image; ; path = dirname(path)) {
    if (path.includes('\n') || path.includes('\r')) throw refusal('private-route');
    const info = lstatSync(path, { bigint: true });
    const safe =
      path === image
        ? info.isFile() && info.uid === uid && info.nlink === 1n && (info.mode & 0o777n) === 0o500n
        : info.isDirectory() &&
          (info.uid === 0n || info.uid === uid) &&
          ((info.mode & 0o022n) === 0n || (info.mode & 0o1000n) !== 0n);
    if (!safe) throw refusal('private-route');
    entries.push({ path, info });
    if (path === '/') return entries;
  }
}

/** The ordinary release always retains the caller's original executable and environment. */
export function createMacDeveloperToolVerifier() {
  let verified:
    | {
        readonly selected: string;
        readonly tool: Promise<DeveloperTool>;
        readonly signal: AbortSignalLike | undefined;
      }
    | undefined;
  let allocated = 0;

  return async (
    command: {
      readonly executable: string;
      readonly canonicalExecutable: string;
      readonly env: Readonly<Record<string, string>>;
    },
    workspace: string,
    scratchAnchor: string,
    lookup: ToolLookup,
    signal: AbortSignalLike | undefined,
  ): Promise<DeveloperTool | undefined> => {
    if (command.canonicalExecutable === makeLauncher) throw refusal();
    if (command.canonicalExecutable !== gitLauncher) return undefined;
    if (
      basename(command.executable) !== 'git' ||
      Object.keys(command.env).some((name) => selectionOverride.test(name))
    )
      throw refusal();

    const selected = await lookup.select();
    if (
      !developerDirectory.test(selected) ||
      (await realpath(selected)) !== selected ||
      isWithinFsRoot(workspace, selected) ||
      isWithinFsRoot(selected, workspace)
    )
      throw refusal();
    // An explicit selection receipt is mandatory. Absence can choose a different default Xcode.
    const link = selectionReceipt(selected);
    const selectedApp = applicationRoot(selected);
    const stage = async (): Promise<DeveloperTool> => {
      let directory: string | undefined;
      try {
        const executable = join(selected, 'usr', 'bin', 'git');
        // A root-selected Xcode bundle can belong to the operator. Its source version is
        // checked through the descriptor, and only the Apple-signed private image can run.
        const route = await captureRoute(executable, selectedApp);
        const source = route[0]?.info;
        if (source === undefined) throw refusal('source-route');
        throwIfAborted(signal, 'Confinement check cancelled.');
        // The private image is a sibling of command scratch, with a checked physical route.
        directory = await mkdtemp(join(scratchAnchor, 'apple-git-'));
        const image = join(directory, 'git');
        await copyCheckedGit(executable, source, image, signal);
        const privateRoute = privateImageRoute(image);
        const signed = privateRoute[0]?.info;
        if (signed === undefined) throw refusal('private-route');
        const privatePaths = privateRoute.map(({ path }) => path);
        if (!(await lookup.hasNoPrivatePathAcl(privatePaths))) throw refusal('private-route-acl');
        if (!(await lookup.verifyGitSignature(image))) throw refusal('signature');
        const tool = {
          executable: image,
          fileIdentity: `${signed.dev}:${signed.ino}:${signed.birthtimeNs}:${signed.size}:${signed.mtimeNs}:${signed.ctimeNs}`,
          privatePaths,
          recheck: () => {
            try {
              if (selectionReceipt(selected) !== link) throw refusal('selection-changed');
              for (const { path, info } of privateRoute) {
                const current = lstatSync(path, { bigint: true });
                if (!(path === image ? sameFile(info, current) : sameIdentity(info, current)))
                  throw refusal('private-route-changed');
              }
              recheckRoute(route, executable, selectedApp);
            } catch (cause) {
              if (cause instanceof ConfinementToolchainUnavailableError) throw cause;
              throw new ConfinementToolchainUnavailableError('The macOS developer tool changed.', {
                cause,
              });
            }
          },
        };
        tool.recheck();
        return tool;
      } catch (cause) {
        if (directory !== undefined) await rm(directory, { recursive: true, force: true });
        allocated -= 1;
        throw cause;
      }
    };
    for (let retried = false; ; retried = true) {
      throwIfAborted(signal, 'Confinement check cancelled.');
      if (verified?.selected !== selected) {
        // Earlier successful generations can still have in-flight launches.
        if (allocated >= 4) throw refusal('image-capacity');
        allocated += 1;
        verified = { selected, tool: stage(), signal };
      }
      const current = verified;
      let tool: DeveloperTool;
      try {
        tool = await current.tool;
      } catch (cause) {
        if (verified === current) verified = undefined;
        if (retried || current.signal === signal || current.signal?.aborted !== true) throw cause;
        continue;
      }
      if (!(await lookup.hasNoPrivatePathAcl(tool.privatePaths)))
        throw refusal('private-route-acl');
      try {
        tool.recheck();
        return tool;
      } catch (cause) {
        if (verified === current) verified = undefined;
        throw cause;
      }
    }
  };
}
