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
  readonly recheck: () => void;
}

function refusal(): ConfinementToolchainUnavailableError {
  return new ConfinementToolchainUnavailableError(
    'The macOS developer tool could not be verified.',
  );
}

/** Raw POSIX permissions for the operator-installed application anchor and its sealed child route. */
function trustedEntry(path: string, info: BigIntStats, isFile: boolean): boolean {
  if (info.uid !== 0n) return false;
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

async function captureRoute(executable: string): Promise<readonly RouteEntry[]> {
  const entries: RouteEntry[] = [];
  for (let path = executable; ; path = dirname(path)) {
    const info = await lstat(path, { bigint: true });
    if (!trustedEntry(path, info, path === executable)) throw refusal();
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
    before.size === after.size &&
    before.mtimeNs === after.mtimeNs &&
    before.ctimeNs === after.ctimeNs
  );
}

function recheckRoute(route: readonly RouteEntry[], executable: string): void {
  for (const { path, info } of route) {
    const current = lstatSync(path, { bigint: true });
    const isFile = path === executable;
    if (
      !trustedEntry(path, current, isFile) ||
      !(isFile ? sameFile(info, current) : sameIdentity(info, current))
    )
      throw refusal();
  }
}

function selectionReceipt(expected: string): string {
  for (let path = dirname(selectionLink); ; path = dirname(path)) {
    if (!trustedEntry(path, lstatSync(path, { bigint: true }), false)) throw refusal();
    if (path === '/') break;
  }
  const info = lstatSync(selectionLink, { bigint: true });
  if (
    !info.isSymbolicLink() ||
    info.uid !== 0n ||
    readlinkSync(selectionLink) !== expected ||
    !sameFile(info, lstatSync(selectionLink, { bigint: true }))
  )
    throw refusal();
  return `${info.dev}:${info.ino}:${info.ctimeNs}`;
}

async function copyCheckedGit(
  executable: string,
  identity: BigIntStats,
  image: string,
  signal: AbortSignalLike | undefined,
): Promise<void> {
  if (identity.size < 1n || identity.size > maxGitImageSize) throw refusal();
  const source = await open(executable, constants.O_RDONLY | constants.O_NOFOLLOW);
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
  readonly findGit: () => Promise<string>;
  readonly verifyGitSignature: (executable: string) => Promise<boolean>;
}

/** The ordinary release always retains the caller's original executable and environment. */
export function createMacDeveloperToolVerifier() {
  let verified: { readonly selected: string; readonly tool: Promise<DeveloperTool> } | undefined;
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
    const stage = async (): Promise<DeveloperTool> => {
      const executable = join(selected, 'usr', 'bin', 'git');
      const route = await captureRoute(executable);
      const source = route[0]?.info;
      if (source === undefined || (await lookup.findGit()) !== executable) throw refusal();
      throwIfAborted(signal, 'Confinement check cancelled.');
      // Other confined commands can write to scratch content, never to this sibling image.
      const directory = await mkdtemp(join(scratchAnchor, 'apple-git-'));
      const image = join(directory, 'git');
      try {
        const anchorIdentity = await lstat(scratchAnchor, { bigint: true });
        const directoryIdentity = await lstat(directory, { bigint: true });
        await copyCheckedGit(executable, source, image, signal);
        const imageIdentity = await lstat(image, { bigint: true });
        if (!(await lookup.verifyGitSignature(image))) throw refusal();
        const tool = {
          executable: image,
          recheck: () => {
            try {
              if (
                selectionReceipt(selected) !== link ||
                !sameIdentity(anchorIdentity, lstatSync(scratchAnchor, { bigint: true })) ||
                !sameIdentity(directoryIdentity, lstatSync(directory, { bigint: true })) ||
                !sameFile(imageIdentity, lstatSync(image, { bigint: true }))
              )
                throw refusal();
              recheckRoute(route, executable);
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
        await rm(directory, { recursive: true, force: true });
        throw cause;
      }
    };
    if (verified?.selected !== selected) {
      // Earlier generations can still have in-flight launches, and session close owns cleanup.
      if (allocated >= 4) throw refusal();
      allocated += 1;
      verified = { selected, tool: stage() };
    }
    const current = verified;
    try {
      const tool = await current.tool;
      tool.recheck();
      return tool;
    } catch (cause) {
      if (verified === current) verified = undefined;
      throw cause;
    }
  };
}
