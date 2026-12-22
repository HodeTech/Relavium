// ADR-0265. Offsets are valid only for the exact signed-release archive digests
// below. Archive paths, flags, modes and scripts are never interpreted.
const version = '22.24.0';
const license = {
  name: 'LICENSE',
  start: 1024,
  bytes: 145_485,
  sha256: 'c738ae413cf561f174e34f6961f8ca458aae2369a73640dda6234c629b98bcc4',
} as const;

// Retain withdrawn executable digests across record updates, even for manual selection.
export const withdrawnNodeDigests: ReadonlySet<string> = new Set<string>();

const releases = {
  arm64: {
    version,
    architecture: 'arm64',
    url: 'https://nodejs.org/dist/v22.24.0/node-v22.24.0-darwin-arm64.tar.gz',
    bytes: 50_034_294,
    archive: '3c50870c74752340f1413be9b5005f1b1d71dbbe8e1a890a9425568614a75b5b',
    expanded: 188_881_920,
    diskBytes: 114_000_000,
    members: [
      license,
      {
        name: 'node',
        start: 75_749_376,
        bytes: 113_129_696,
        sha256: '4f84c06153e97c218e58201e9730761b0b7490aabc7eb176b3c358eca045ea92',
      },
    ],
  },
  x64: {
    version,
    architecture: 'x64',
    url: 'https://nodejs.org/dist/v22.24.0/node-v22.24.0-darwin-x64.tar.gz',
    bytes: 51_311_203,
    archive: 'c31d8e8e0312aa534472f9bbc08745cc00df11ec32038a29a52c34a486478741',
    expanded: 191_687_680,
    diskBytes: 117_000_000,
    members: [
      license,
      {
        name: 'node',
        start: 75_749_376,
        bytes: 115_935_328,
        sha256: '87ba859040228b40d4c9ed4d909a7eab498480c1eb731b4f2eb8f1576221469e',
      },
    ],
  },
} as const;

export function nodeDistribution(platform: string, arch: string) {
  if (platform !== 'darwin' || (arch !== 'arm64' && arch !== 'x64')) return undefined;
  return releases[arch];
}

export function hostNodeRelease() {
  return nodeDistribution(process.platform, process.arch);
}

// The provider verifies macOS 15+, the backend and the project independently.
// Only the earlier local exception still depends on an exact build.
export function currentProjectNodeVersions(
  platform: string,
  arch: string,
  kernel: string,
  build: string,
): readonly string[] {
  const selected = nodeDistribution(platform, arch);
  if (!selected) return [];
  return arch === 'arm64' && kernel === '27.0.0' && build === '26A434'
    ? [selected.version, '22.23.1']
    : [selected.version];
}
