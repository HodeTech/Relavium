import { createHash } from 'node:crypto';

export const LINUX_VIEW_LIMITS = Object.freeze({
  entries: 20_000,
  depth: 64,
  fileBytes: 8 * 1024 * 1024,
  treeBytes: 512 * 1024 * 1024,
});

export type LinuxVisibleEntry = readonly [
  kind: 'd' | 'f' | 'l',
  mode: number,
  uid: number,
  gid: number,
  contents: string,
];

export interface LinuxMountReceipt {
  readonly path: string;
  readonly dev: string;
  readonly ino: string;
}

export interface LinuxOutputReceipt extends LinuxMountReceipt {
  readonly size: string;
  readonly mtime: string;
  readonly ctime: string;
}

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

/** Shared by the fixed observer and the package launch verifier within the namespace. */
export const LINUX_MOUNT_CHECKS = String.raw`
const fromMountInfo = (field) => field
  .replaceAll('\\040', ' ')
  .replaceAll('\\011', '\t')
  .replaceAll('\\012', '\n')
  .replaceAll('\\134', '\\');
const matchesReceipt = (stat, expected) =>
  stat.dev.toString() === expected.dev && stat.ino.toString() === expected.ino;
function boundedRead(path, limit) {
  const fd = fs.openSync(path, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const bytes = Buffer.alloc(limit + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const read = fs.readSync(fd, bytes, offset, bytes.length - offset, null);
      if (read === 0) break;
      offset += read;
    }
    if (offset > limit) refuse();
    return bytes.subarray(0, offset).toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}
function checkMount(path, table, directory, expected) {
  const entry = table.get(path);
  const flags = entry?.[5]?.split(',') ?? [];
  if (entry === undefined || !flags.includes('ro') || flags.includes('rw')) refuse();
  const fd = fs.openSync(path, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW |
    fs.constants.O_NONBLOCK | (directory ? fs.constants.O_DIRECTORY : 0));
  try {
    const mountId = /^mnt_id:\s*([0-9]+)$/m.exec(boundedRead('/proc/self/fdinfo/' + fd, 4096))?.[1];
    const info = fs.fstatSync(fd, { bigint: true });
    if (mountId !== entry[0] || directory && !info.isDirectory() ||
        !directory && !info.isFile() || expected !== undefined && !matchesReceipt(info, expected)) refuse();
    return info;
  } finally {
    fs.closeSync(fd);
  }
}
`;

/** Fixed observer. It receives one host-owned path, after the original wrapper is fully joined. */
export const LINUX_OBSERVER =
  'const limits = ' +
  JSON.stringify(LINUX_VIEW_LIMITS) +
  String.raw`;
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const rows = new Map();
const refuse = () => { throw new Error('Workspace observation refused.'); };
const same = (a, b) => ['dev','ino','size','mode','uid','gid','nlink','mtimeNs','ctimeNs']
  .every((key) => a[key] === b[key]);
` +
  LINUX_MOUNT_CHECKS +
  String.raw`
let bytes = 0;
function observe(path, relative, device, depth, root, dependencies) {
  if (rows.size > limits.entries || depth > limits.depth + 1) refuse();
  const stat = fs.lstatSync(path, { bigint: true });
  const dependency = dependencies.get(path);
  if (dependency !== undefined) device = BigInt(dependency.dev);
  if (stat.dev !== device) refuse();
  const directory = stat.isDirectory();
  if (directory && depth > limits.depth) refuse();
  if (stat.isSymbolicLink()) {
    if (stat.nlink !== 1n || stat.size <= 0n || stat.size > 4096n ||
        !relative.split('/').includes('node_modules')) refuse();
    const spelling = fs.readlinkSync(path);
    const resolved = fs.realpathSync(path);
    if (spelling.startsWith('/') || spelling.includes('\uFFFD') ||
        !resolved.startsWith(root + '/') || !same(stat, fs.lstatSync(path, { bigint: true }))) refuse();
    rows.set(relative, ['l', Number(stat.mode & 0o7777n), Number(stat.uid), Number(stat.gid),
      createHash('sha256').update(JSON.stringify([spelling, resolved.slice(root.length + 1)])).digest('hex')]);
    return;
  }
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
        observe(path + '/' + child.name, relative === '' ? child.name : relative + '/' + child.name,
          device, depth + 1, root, dependencies);
      }
    } finally {
      children.closeSync();
    }
    if (!same(stat, fs.lstatSync(path, { bigint: true }))) refuse();
  }
}
function names(path) {
  const found = [];
  const dir = fs.opendirSync(path, { bufferSize: 128 });
  try {
    for (let child = dir.readSync(); child !== null; child = dir.readSync()) {
      if (found.length >= limits.entries || child.name.includes('\uFFFD') ||
          !child.isFile() && !child.isDirectory()) refuse();
      found.push(JSON.stringify([child.name, child.isDirectory()]));
    }
  } finally {
    dir.closeSync();
  }
  return JSON.stringify(found.sort());
}
try {
  const proof = JSON.parse(process.argv[1]);
  const root = proof.workspace;
  const dependencies = new Map((proof.dependencies ?? []).map(receipt => [receipt.path, receipt]));
  const mounts = boundedRead('/proc/self/mountinfo', 1024 * 1024);
  const table = new Map();
  for (const line of mounts.trim().split('\n')) {
    const fields = line.split(' ');
    const target = fromMountInfo(fields[4] ?? '');
    if ((target.startsWith(root + '/') && !dependencies.has(target)) || table.has(target) ||
        proof.layers.some(({ path }) => target.startsWith(path + '/'))) refuse();
    table.set(target, fields);
  }
  const workspace = table.get(root);
  if (workspace === undefined || workspace[3] !== '/') refuse();
  const separator = workspace.indexOf('-');
  const options = new Map();
  const known = ['rw','ro','lowerdir','upperdir','workdir','userxattr','redirect_dir','index','metacopy','nfs_export'];
  for (const flag of workspace[separator + 3]?.split(',') ?? []) {
    const [key, value, ...rest] = flag.split('=');
    if (!known.includes(key) || options.has(key) || rest.length !== 0) refuse();
    options.set(key, value ?? '');
  }
  if (separator < 6 || workspace[separator + 1] !== 'overlay' || options.get('userxattr') !== '' ||
      !workspace[5].split(',').includes('nodev') || !workspace[5].split(',').includes('nosuid') ||
      options.get('redirect_dir') !== 'nofollow') refuse();
  for (const name of ['lowerdir','upperdir','workdir'])
    if (!/^\/proc\/self\/fd\/[1-9][0-9]*$/.test(options.get(name) ?? '')) refuse();
  for (const name of ['index','metacopy','nfs_export'])
    if (options.has(name) && options.get(name) !== 'off') refuse();
  const info = checkMount(root, table, true);
  for (const receipt of dependencies.values()) checkMount(receipt.path, table, true, receipt);
  for (const expected of proof.runtime) checkMount(expected.path, table, false, expected);
  const program = proof.runtime.find(({ path }) => path === proof.node);
  if (program === undefined || !matchesReceipt(fs.statSync('/proc/self/exe', { bigint: true }), program)) refuse();
  const [lower, upper] = proof.layers;
  const parents = proof.layers.map((expected) => checkMount(expected.path, table, true, expected));
  for (const effect of proof.effects) {
    const path = upper.path + '/' + effect.path;
    const fd = fs.openSync(path, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    try {
      const file = fs.fstatSync(fd, { bigint: true });
      if (!file.isFile() || file.nlink !== 1n || !matchesReceipt(file, effect) ||
          file.size.toString() !== effect.size || file.mtimeNs.toString() !== effect.mtime ||
          file.ctimeNs.toString() !== effect.ctime) refuse();
    } finally {
      fs.closeSync(fd);
    }
  }
  if (proof.empty) {
    const lowerInfo = parents[0];
    if (names(upper.path) !== '[]' || info.mode !== lowerInfo.mode ||
        info.uid !== lowerInfo.uid || info.gid !== lowerInfo.gid ||
        names(root) !== names(lower.path)) refuse();
    process.stdout.write('empty');
  } else {
    observe(root, '', info.dev, 0, root, dependencies);
    const hash = createHash('sha256');
    for (const path of [...rows.keys()].sort())
      hash.update(JSON.stringify([path, ...rows.get(path)]) + '\n');
    process.stdout.write(hash.digest('hex'));
  }
} catch {
  process.exitCode = 1;
}
`;
