import { createHash } from 'node:crypto';

export const LINUX_VIEW_LIMITS = Object.freeze({
  entries: 20_000,
  depth: 64,
  fileBytes: 8 * 1024 * 1024,
  treeBytes: 512 * 1024 * 1024,
});

export type LinuxVisibleEntry = readonly [
  kind: 'd' | 'f',
  mode: number,
  uid: number,
  gid: number,
  contents: string,
];

export function visibleLinuxEntry(
  kind: LinuxVisibleEntry[0],
  stat: { readonly mode: bigint; readonly uid: bigint; readonly gid: bigint },
  bytes?: Buffer,
): LinuxVisibleEntry {
  return [
    kind,
    Number(stat.mode & 0o7777n),
    Number(stat.uid),
    Number(stat.gid),
    bytes === undefined ? '' : createHash('sha256').update(bytes).digest('hex'),
  ];
}

export function linuxViewDigest(entries: ReadonlyMap<string, LinuxVisibleEntry>): string {
  const hash = createHash('sha256');
  for (const [path, entry] of [...entries].sort(([left], [right]) =>
    left < right ? -1 : left > right ? 1 : 0,
  ))
    hash.update(JSON.stringify([path, ...entry]) + '\n');
  return hash.digest('hex');
}

/** Fixed observer. It receives one host-owned path, after the original wrapper is fully joined. */
export const LINUX_OBSERVER =
  'const limits = ' +
  JSON.stringify(LINUX_VIEW_LIMITS) +
  String.raw`;
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const root = process.argv[1];
const rows = new Map();
const fromMountInfo = (field) => field.replace(/\\([0-7]{3})/g, (_, octal) =>
  String.fromCharCode(Number.parseInt(octal, 8)));
const refuse = () => { throw new Error('Workspace observation refused.'); };
const same = (a, b) => ['dev','ino','size','mode','uid','gid','nlink','mtimeNs','ctimeNs']
  .every((key) => a[key] === b[key]);
let bytes = 0;
function observe(path, relative, device, depth) {
  if (rows.size >= limits.entries || depth > limits.depth) refuse();
  const stat = fs.lstatSync(path, { bigint: true });
  if (stat.dev !== device) refuse();
  const directory = stat.isDirectory();
  let digest = '';
  if (!directory) {
    if (!stat.isFile() || stat.nlink !== 1n || stat.size > limits.fileBytes) refuse();
    const size = Number(stat.size);
    bytes += size;
    if (bytes > limits.treeBytes) refuse();
    const fd = fs.openSync(path, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    try {
      if (!same(stat, fs.fstatSync(fd, { bigint: true }))) refuse();
      const contents = Buffer.alloc(size + 1);
      let offset = 0;
      while (offset < contents.length) {
        const read = fs.readSync(fd, contents, offset, contents.length - offset, offset);
        if (read === 0) break;
        offset += read;
      }
      if (offset !== size || !same(stat, fs.fstatSync(fd, { bigint: true }))) refuse();
      digest = createHash('sha256').update(contents.subarray(0, size)).digest('hex');
    } finally {
      fs.closeSync(fd);
    }
  }
  rows.set(relative, [directory ? 'd' : 'f', Number(stat.mode & 0o7777n), Number(stat.uid), Number(stat.gid), digest]);
  if (directory) {
    const children = fs.opendirSync(path, { bufferSize: 128 });
    try {
      for (let child = children.readSync(); child !== null; child = children.readSync()) {
        if (child.name.includes('\uFFFD')) refuse();
        observe(path + '/' + child.name, relative === '' ? child.name : relative + '/' + child.name, device, depth + 1);
      }
    } finally {
      children.closeSync();
    }
    if (!same(stat, fs.lstatSync(path, { bigint: true }))) refuse();
  }
}
try {
  // The verifier mounts a single plain workspace without the command's protected submounts.
  const mounts = fs.readFileSync('/proc/self/mountinfo', 'utf8');
  if (mounts.length > 1024 * 1024) refuse();
  let workspace;
  for (const line of mounts.trim().split('\n')) {
    const fields = line.split(' ');
    const target = fromMountInfo(fields[4] ?? '');
    if (target.startsWith(root + '/')) refuse();
    if (target !== root) continue;
    if (workspace !== undefined) refuse();
    workspace = fields;
  }
  if (workspace === undefined || workspace[3] !== '/' || !workspace[5].split(',').includes('ro')) refuse();
  const separator = workspace.indexOf('-');
  const options = workspace[separator + 3]?.split(',') ?? [];
  if (separator < 6 || workspace[separator + 1] !== 'overlay' || !options.includes('userxattr') ||
      options.some((flag) => /^(?:index|metacopy|nfs_export)=on$/.test(flag) ||
        /^redirect_dir=(?:on|follow)$/.test(flag))) refuse();
  const info = fs.lstatSync(root, { bigint: true });
  if (!info.isDirectory()) refuse();
  observe(root, '', info.dev, 0);
  const hash = createHash('sha256');
  for (const path of [...rows.keys()].sort()) hash.update(JSON.stringify([path, ...rows.get(path)]) + '\n');
  process.stdout.write(hash.digest('hex'));
} catch {
  process.exitCode = 1;
}
`;
