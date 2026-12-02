import { lstatSync, readlinkSync, type BigIntStats } from 'node:fs';
import { lstat, realpath } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { isWithinFsRoot } from '../fs-policy.js';
import { ConfinementToolchainUnavailableError } from './state.js';

const gitLauncher = '/usr/bin/git';
const makeLauncher = '/usr/bin/make';
const selectionLink = '/private/var/db/xcode_select_link';
const selectionOverride = /^(?:DEVELOPER_DIR|SDKROOT|TOOLCHAINS|XCRUN_.*|XCODE_.*)$/iu;
const developerDirectory =
  /^(?:\/Applications\/[\w .-]+\.app\/Contents\/Developer|\/Library\/Developer\/CommandLineTools)$/u;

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
  // macOS gives its existing, root-owned /Applications directory to the admin group (80).
  // No other writable ancestor, link, or mutable tool installation can establish a checked route.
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

function recheckRoute(route: readonly RouteEntry[], executable: string): void {
  for (const { path, info } of route) {
    const current = lstatSync(path, { bigint: true });
    const isFile = path === executable;
    if (
      !trustedEntry(path, current, isFile) ||
      info.dev !== current.dev ||
      info.ino !== current.ino ||
      info.mode !== current.mode ||
      info.gid !== current.gid ||
      (isFile &&
        (info.size !== current.size ||
          info.mtimeNs !== current.mtimeNs ||
          info.ctimeNs !== current.ctimeNs))
    )
      throw refusal();
  }
}

function selectionReceipt(expected: string): string | undefined {
  try {
    const info = lstatSync(selectionLink, { bigint: true });
    if (!info.isSymbolicLink() || info.uid !== 0n || readlinkSync(selectionLink) !== expected)
      throw refusal();
    return `${info.dev}:${info.ino}:${info.ctimeNs}`;
  } catch (cause) {
    if (cause instanceof Error && 'code' in cause && cause.code === 'ENOENT') return undefined;
    throw cause;
  }
}

interface ToolLookup {
  readonly select: () => Promise<string>;
  readonly findGit: () => Promise<string>;
  readonly verifyGitSignature: (executable: string) => Promise<boolean>;
}

/** The ordinary release always retains the caller's original executable and environment. */
export function createMacDeveloperToolVerifier() {
  let verified: { readonly selected: string; readonly tool: DeveloperTool } | undefined;

  return async (
    command: { readonly executable: string; readonly env: Readonly<Record<string, string>> },
    workspace: string,
    lookup: ToolLookup,
  ): Promise<DeveloperTool | undefined> => {
    if (command.executable === makeLauncher) throw refusal();
    if (command.executable !== gitLauncher) return undefined;
    if (Object.keys(command.env).some((name) => selectionOverride.test(name))) throw refusal();

    const selected = await lookup.select();
    if (
      !developerDirectory.test(selected) ||
      (await realpath(selected)) !== selected ||
      isWithinFsRoot(workspace, selected) ||
      isWithinFsRoot(selected, workspace)
    )
      throw refusal();
    if (verified?.selected === selected) {
      const { tool } = verified;
      try {
        tool.recheck();
        return tool;
      } catch (cause) {
        verified = undefined;
        throw cause;
      }
    }
    // The fixed selection and fixed launcher target are both checked. The resolver cannot confer
    // authority to use a different executable elsewhere in its output or lookup path.
    const link = selectionReceipt(selected);
    const executable = join(selected, 'usr', 'bin', 'git');
    const route = await captureRoute(executable);
    if ((await lookup.findGit()) !== executable || !(await lookup.verifyGitSignature(executable)))
      throw refusal();
    const tool = {
      executable,
      recheck: () => {
        try {
          if (selectionReceipt(selected) !== link) throw refusal();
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
    verified = { selected, tool };
    return tool;
  };
}
