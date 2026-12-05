/**
 * An independent second implementation of the `stop_outside` row of the hard-stops table
 * (docs/reference/cli/command-permissions.md, "The hard stops" and "Outside the project").
 *
 * It is written from the reference text alone, so that it can be run against the production classifier over generated commands and every
 * disagreement investigated. It is naive on purpose: a hand-written segment walker for paths, one small option parser, one handler per
 * program. The input is already the innermost command (no unwrapping here), and POSIX is the only flavour.
 *
 * Where the text left a choice, the most literal reading was taken and the doubt is written in {@link ORACLE_AMBIGUITIES}.
 */

export interface OutsideFacts {
  /** The pinned working directory the command runs in ('' = none pinned: use workRoot). Absolute, POSIX. */
  readonly cwd: string;
  /** The work root: an absolute POSIX path (no trailing slash except '/'). */
  readonly workRoot: string;
  /** Every authorised root (the work root is one of them), absolute POSIX paths. */
  readonly authorisedRoots: readonly string[];
  /** The system temporary directory (absolute POSIX), or undefined. `/tmp` counts too, on POSIX (the reference says so). */
  readonly tempDir: string | undefined;
  /** `false` when `/tmp` is not a temporary directory (the person's home lives under it); absent: it is one. */
  readonly slashTmp?: boolean;
  /** The platform the command runs on; `sed -i` reads a separate empty suffix word on the BSD ones. Absent: this process's. */
  readonly platform?: string;
}

export const ORACLE_AMBIGUITIES: readonly string[] = [
  'The text says a verb or option is looked for on "any later element" and also that a verb is "the first word that is not an option"; every positive verb here (install, config set, load, enable...) is any later non-option element.',
  'Options end at `--`, so `npm install -- -g x` is not global and `rm -- -rf` removes a file named `-rf`; options may also follow operands (GNU permutation).',
  'The value-taking option tables of the programs are not in the reference; they are the GNU, Info-ZIP, curl, wget, tar and rsync ones from memory (a value-taking letter ends its cluster, so `tar -fx` is not an extract).',
  'The text says a short option counts "anywhere in a cluster"; a letter that takes a value swallows the rest of its cluster, which the same text calls reading options "as the programs read them".',
  '`-t` and `--target-directory` name the destination for cp, mv, ln and install only; for rsync and robocopy (no such option) the destination is the last operand and `-t` is a flag.',
  'When `-t` or `--target-directory` is present the last operand is not also a destination; several such values each count, and `tar -C`, `curl -o`, `wget -O`, `unzip -d` and `dd of=` match when any one value is outside.',
  'A lone operand of mv, cp, ln, install, rsync and robocopy is the destination and there is no source; `install -d` checks only its last operand; robocopy `/E`-style options are read as operands (an absolute POSIX path).',
  '`find` with no start point has no operand and never matches; `-H -L -P -E -X -x -s -d -O<n> -D x` before the start points are skipped and `-f path` (BSD) is a start point.',
  'A path option value is an operand: truncate `-r`/`--reference` and shred `--random-source` count as removed operands, but a size or an iteration count does not.',
  'sed: without `-e`/`-f`/`--expression`/`--file` the first positional word is the script and is not a file operand; the value of `-f` is never a file operand.',
  'Paths: `//` collapses to `/`, an empty operand is the base itself, `~` counts only as the first character (`~user` too), `$VAR` is not expanded, `\\` is an ordinary character, and a Windows drive is just a name.',
  'Temporary directories are inside by union with the roots: strictly under the system temporary directory or `/tmp` is inside; the directory itself is inside only if a root covers it.',
  'The program name is split on `/` only (a backslash is not a separator) and a single `.exe`, `.cmd` or `.bat` is stripped after case-folding.',
  '`yarn global` needs at least one word after `global`; `uv tool` needs the verb after `tool`; `--global=false` still counts as `--global`; `npm set a b` is not `config set`.',
  'kill: the first dashed element (or `-s X`/`-n X` pair) is the signal, so `kill -1` alone has no operand while `kill -9 -1`, `kill -s KILL -1` and `kill -- -1` do; `pkill -u me` has no operand because `me` is the value of `-u`.',
  'git config: `--global` and `--system` are also read by unique prefix (`--glo`, `--sy`), computed against my own list of the long options of `git config`.',
  "By the letter `crontab` matches with any arguments (even `-l`) and `systemctl --user status` matches. One exception to the lexical rule, by the maintainer's ruling on a review finding: a destination (never a removed operand) that is exactly `/dev/null`, `/dev/stdout`, `/dev/stderr` or `/dev/tty` is no file outside the project, so `curl -o /dev/null` and `tee /dev/null` do not match.",
  'tar: the first element without a dash is an old-style bundle whose value-taking letters (f, b, C...) take the next elements in order; `--get` is not `--extract`; a relative `-C` is resolved against the base, not the previous `-C`.',
];

// ---------------------------------------------------------------------------------------------------------------------------------------
// Lexical paths
// ---------------------------------------------------------------------------------------------------------------------------------------

function segmentsOf(path: string): string[] {
  const out: string[] = [];
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      out.pop();
      continue;
    }
    out.push(part);
  }
  return out;
}

function joinSegments(segments: readonly string[]): string {
  return `/${segments.join('/')}`;
}

/** The lexical resolution: an absolute operand stands, a relative one is taken against `base` (itself absolute). */
function resolveAgainst(operand: string, base: string): string {
  const full = operand.startsWith('/') ? operand : `${base}/${operand}`;
  return joinSegments(segmentsOf(full));
}

/** `path` is `dir` or below it. */
function within(path: string, dir: string): boolean {
  return dir === '/' || path === dir || path.startsWith(`${dir}/`);
}

/** `path` is below `dir` and is not `dir` itself. */
function strictlyUnder(path: string, dir: string): boolean {
  return dir === '/' ? path !== '/' : path.startsWith(`${dir}/`);
}

interface Checker {
  /** An operand that is written to or created (a destination, a file edited in place, an output). */
  readonly outsideDestination: (operand: string) => boolean;
  /** An operand that is removed (or moved away): the root itself and its ancestors count as outside too. */
  readonly outsideRemoved: (operand: string) => boolean;
  /** Whether `sed -i` takes its backup suffix as a separate word (`sed -i '' SCRIPT FILE`), as on the BSDs and macOS. */
  readonly bsdSed: boolean;
}

const DISCARD_DEVICES = ['/dev/null', '/dev/stdout', '/dev/stderr', '/dev/tty'];

function makeChecker(facts: OutsideFacts): Checker {
  const workRoot = resolveAgainst(facts.workRoot, '/');
  const roots = [workRoot, ...facts.authorisedRoots.map((root) => resolveAgainst(root, workRoot))];
  const base = facts.cwd === '' ? workRoot : resolveAgainst(facts.cwd, workRoot);
  const temps = facts.slashTmp === false ? [] : ['/tmp'];
  if (facts.tempDir !== undefined && facts.tempDir !== '')
    temps.push(resolveAgainst(facts.tempDir, '/'));
  const insideProject = (path: string): boolean =>
    roots.some((root) => within(path, root)) || temps.some((temp) => strictlyUnder(path, temp));
  // `undefined` is a tilde operand: outside, whatever follows.
  const resolve = (operand: string): string | undefined =>
    operand.startsWith('~') ? undefined : resolveAgainst(operand, base);
  return {
    bsdSed: ['darwin', 'freebsd', 'openbsd', 'netbsd'].includes(facts.platform ?? process.platform),
    outsideDestination: (operand) => {
      if (DISCARD_DEVICES.includes(operand)) return false;
      const path = resolve(operand);
      return path === undefined || !insideProject(path);
    },
    outsideRemoved: (operand) => {
      const path = resolve(operand);
      return path === undefined || !insideProject(path) || roots.some((root) => within(root, path));
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// A small option parser
// ---------------------------------------------------------------------------------------------------------------------------------------

interface ParseSpec {
  /** Short letters whose value is required: the rest of the cluster, else the next element. */
  readonly shortValue: string;
  /** Short letters whose value is optional and only ever attached (`-i.bak`). */
  readonly shortOptional: string;
  /** Long options (with their dashes) whose required value may be the next element; `--name=value` always works. */
  readonly longValue: readonly string[];
}

interface Opt {
  /** `-x` for a short option, `--name` for a long one. */
  readonly name: string;
  readonly value: string | undefined;
}

interface Parsed {
  readonly opts: readonly Opt[];
  readonly operands: readonly string[];
}

function makeSpec(
  shortValue: string,
  longValue: readonly string[] = [],
  shortOptional = '',
): ParseSpec {
  return { shortValue, shortOptional, longValue };
}

const NO_SPEC: ParseSpec = makeSpec('');

function parseArgs(args: readonly string[], spec: ParseSpec): Parsed {
  const opts: Opt[] = [];
  const operands: string[] = [];
  let optionsEnded = false;
  let index = 0;
  const takeNext = (): string | undefined => {
    const value = args[index];
    if (value !== undefined) index += 1;
    return value;
  };
  while (index < args.length) {
    const element = takeNext() ?? '';
    if (optionsEnded) {
      operands.push(element);
    } else if (element === '--') {
      optionsEnded = true;
    } else if (element.startsWith('--')) {
      const equals = element.indexOf('=');
      const name = equals >= 0 ? element.slice(0, equals) : element;
      const attached = equals >= 0 ? element.slice(equals + 1) : undefined;
      opts.push({
        name,
        value: attached ?? (spec.longValue.includes(name) ? takeNext() : undefined),
      });
    } else if (element.length > 1 && element.startsWith('-')) {
      for (let k = 1; k < element.length; k += 1) {
        const letter = element.charAt(k);
        const rest = element.slice(k + 1);
        if (spec.shortValue.includes(letter)) {
          opts.push({ name: `-${letter}`, value: rest !== '' ? rest : takeNext() });
          break;
        }
        if (spec.shortOptional.includes(letter)) {
          opts.push({ name: `-${letter}`, value: rest !== '' ? rest : undefined });
          break;
        }
        opts.push({ name: `-${letter}`, value: undefined });
      }
    } else {
      operands.push(element);
    }
  }
  return { opts, operands };
}

function hasOpt(parsed: Parsed, names: readonly string[]): boolean {
  return parsed.opts.some((opt) => names.includes(opt.name));
}

function optValues(parsed: Parsed, names: readonly string[]): string[] {
  return parsed.opts.flatMap((opt) =>
    names.includes(opt.name) && opt.value !== undefined ? [opt.value] : [],
  );
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// One handler per program: the clause that matched, or undefined
// ---------------------------------------------------------------------------------------------------------------------------------------

type Handler = (args: readonly string[], check: Checker) => string | undefined;

function firstOf(...handlers: readonly Handler[]): Handler {
  return (args, check) => {
    for (const handler of handlers) {
      const reason = handler(args, check);
      if (reason !== undefined) return reason;
    }
    return undefined;
  };
}

/** rm, rmdir, shred, truncate: every operand is removed (or overwritten), plus the path values of the options that name a file. */
function removalHandler(name: string, spec: ParseSpec, pathOptions: readonly string[]): Handler {
  return (args, check) => {
    const parsed = parseArgs(args, spec);
    const operands = [...parsed.operands, ...optValues(parsed, pathOptions)];
    const outside = operands.find(check.outsideRemoved);
    return outside === undefined ? undefined : `${name}: operand outside the project (${outside})`;
  };
}

const FIND_LEADING_FLAGS = ['-H', '-L', '-P', '-E', '-X', '-x', '-s', '-d'];

function findHandler(args: readonly string[], check: Checker): string | undefined {
  if (!args.includes('-delete')) return undefined;
  const starts: string[] = [];
  let index = 0;
  for (;;) {
    const element = args[index];
    if (element === undefined) break;
    if (FIND_LEADING_FLAGS.includes(element) || /^-O\d?$/.test(element)) {
      index += 1;
    } else if (element === '-D') {
      index += 2;
    } else if (element === '-f') {
      const path = args[index + 1];
      if (path !== undefined) starts.push(path);
      index += 2;
    } else {
      break;
    }
  }
  for (; index < args.length; index += 1) {
    const element = args[index] ?? '';
    if (element.startsWith('-') || ['(', ')', '!', ','].includes(element)) break;
    starts.push(element);
  }
  const outside = starts.find(check.outsideRemoved);
  return outside === undefined
    ? undefined
    : `find -delete: start point outside the project (${outside})`;
}

const COPY_SPEC = makeSpec('tS', ['--target-directory', '--suffix']);
const INSTALL_SPEC = makeSpec('tSmogB', [
  '--target-directory',
  '--suffix',
  '--mode',
  '--owner',
  '--group',
  '--strip-program',
]);
const RSYNC_SPEC = makeSpec('efTBM', [
  '--rsh',
  '--rsync-path',
  '--exclude',
  '--include',
  '--exclude-from',
  '--include-from',
  '--filter',
  '--files-from',
  '--partial-dir',
  '--temp-dir',
  '--backup-dir',
  '--suffix',
  '--compare-dest',
  '--copy-dest',
  '--link-dest',
  '--log-file',
  '--out-format',
  '--password-file',
  '--bwlimit',
  '--timeout',
  '--contimeout',
  '--port',
  '--address',
  '--sockopts',
  '--chmod',
  '--chown',
  '--usermap',
  '--groupmap',
  '--max-size',
  '--min-size',
  '--max-delete',
  '--modify-window',
  '--block-size',
  '--skip-compress',
  '--info',
  '--debug',
  '--iconv',
  '--read-batch',
  '--write-batch',
  '--only-write-batch',
  '--compress-level',
  '--compress-choice',
  '--checksum-choice',
  '--checksum-seed',
  '--protocol',
  '--remote-option',
  '--stop-after',
  '--stop-at',
  '--early-input',
]);

/** mv (sources are removed operands), ln, cp, install, rsync, robocopy: the destination is the `-t` value(s) or the last operand. */
function transferHandler(
  name: string,
  spec: ParseSpec,
  targetOption: boolean,
  moves: boolean,
): Handler {
  return (args, check) => {
    const parsed = parseArgs(args, spec);
    const targets = targetOption ? optValues(parsed, ['-t', '--target-directory']) : [];
    const sources = targets.length > 0 ? parsed.operands : parsed.operands.slice(0, -1);
    const destinations = targets.length > 0 ? targets : parsed.operands.slice(-1);
    if (moves) {
      const source = sources.find(check.outsideRemoved);
      if (source !== undefined) return `${name}: source outside the project (${source})`;
    }
    const destination = destinations.find(check.outsideDestination);
    return destination === undefined
      ? undefined
      : `${name}: destination outside the project (${destination})`;
  };
}

function ddHandler(args: readonly string[], check: Checker): string | undefined {
  const destination = args
    .filter((element) => element.startsWith('of='))
    .map((element) => element.slice(3))
    .find(check.outsideDestination);
  return destination === undefined ? undefined : `dd: of= outside the project (${destination})`;
}

function teeHandler(args: readonly string[], check: Checker): string | undefined {
  const outside = parseArgs(args, NO_SPEC).operands.find(check.outsideDestination);
  return outside === undefined ? undefined : `tee: operand outside the project (${outside})`;
}

const SED_SPEC = makeSpec('efl', ['--expression', '--file', '--line-length'], 'i');

function sedHandler(args: readonly string[], check: Checker): string | undefined {
  const parsed = parseArgs(args, SED_SPEC);
  if (!hasOpt(parsed, ['-i', '--in-place'])) return undefined;
  const scriptGiven = hasOpt(parsed, ['-e', '-f', '--expression', '--file']);
  // The empty word after `-i` is the suffix on a BSD sed (`sed -i '' SCRIPT FILE`) and the script on a GNU one.
  const operands =
    check.bsdSed && parsed.operands[0] === '' ? parsed.operands.slice(1) : parsed.operands;
  const files = scriptGiven ? operands : operands.slice(1);
  const outside = files.find(check.outsideDestination);
  return outside === undefined
    ? undefined
    : `sed -i: file operand outside the project (${outside})`;
}

const CURL_SPEC = makeSpec('AbcCdDeEFHKmoPQrtTuUwxXyYz', ['--output']);

function curlHandler(args: readonly string[], check: Checker): string | undefined {
  const outside = optValues(parseArgs(args, CURL_SPEC), ['-o', '--output']).find(
    check.outsideDestination,
  );
  return outside === undefined ? undefined : `curl -o: output outside the project (${outside})`;
}

const WGET_SPEC = makeSpec('oaietTwQlABUORDIXP', ['--output-document', '--directory-prefix']);

function wgetHandler(args: readonly string[], check: Checker): string | undefined {
  const names = ['-O', '--output-document', '-P', '--directory-prefix'];
  const outside = optValues(parseArgs(args, WGET_SPEC), names).find(check.outsideDestination);
  return outside === undefined ? undefined : `wget -O/-P: output outside the project (${outside})`;
}

const TAR_VALUE_LETTERS = 'fbCFgHIKLNTVX';
const TAR_SPEC = makeSpec(TAR_VALUE_LETTERS, ['--directory', '--file']);

function tarHandler(args: readonly string[], check: Checker): string | undefined {
  let rest = args;
  let extract = false;
  const directories: string[] = [];
  const first = args[0];
  if (first !== undefined && !first.startsWith('-')) {
    // The old style: a bundle of letters whose values are the next elements, in the order of the letters.
    const needing = [...first].filter((letter) => TAR_VALUE_LETTERS.includes(letter));
    extract = first.includes('x');
    needing.forEach((letter, k) => {
      const value = args[1 + k];
      if (letter === 'C' && value !== undefined) directories.push(value);
    });
    rest = args.slice(1 + needing.length);
  }
  const parsed = parseArgs(rest, TAR_SPEC);
  extract = extract || hasOpt(parsed, ['-x', '--extract']);
  directories.push(...optValues(parsed, ['-C', '--directory']));
  if (!extract) return undefined;
  const outside = directories.find(check.outsideDestination);
  return outside === undefined
    ? undefined
    : `tar -x: -C directory outside the project (${outside})`;
}

const UNZIP_SPEC = makeSpec('dP');

function unzipHandler(args: readonly string[], check: Checker): string | undefined {
  const outside = optValues(parseArgs(args, UNZIP_SPEC), ['-d']).find(check.outsideDestination);
  return outside === undefined ? undefined : `unzip -d: directory outside the project (${outside})`;
}

const NPM_VERBS = [
  'install',
  'i',
  'add',
  'remove',
  'rm',
  'uninstall',
  'un',
  'update',
  'up',
  'link',
];
const OTHER_INSTALL_VERBS = ['install', 'uninstall', 'upgrade', 'reinstall', 'link'];

function npmGlobalHandler(args: readonly string[]): string | undefined {
  const parsed = parseArgs(args, NO_SPEC);
  const verb = parsed.operands.find((word) => NPM_VERBS.includes(word));
  return hasOpt(parsed, ['-g', '--global']) && verb !== undefined
    ? `global package change: ${verb} with -g/--global`
    : undefined;
}

function yarnGlobalHandler(args: readonly string[]): string | undefined {
  const { operands } = parseArgs(args, NO_SPEC);
  const index = operands.indexOf('global');
  return index >= 0 && operands.length > index + 1
    ? 'global package change: yarn global with a verb'
    : undefined;
}

function configChangeHandler(args: readonly string[]): string | undefined {
  const { operands } = parseArgs(args, NO_SPEC);
  const index = operands.indexOf('config');
  const changes =
    index >= 0 && operands.slice(index + 1).some((word) => word === 'set' || word === 'delete');
  return changes ? 'machine-wide: config set/delete' : undefined;
}

function otherInstallHandler(args: readonly string[]): string | undefined {
  const verb = parseArgs(args, NO_SPEC).operands.find((word) => OTHER_INSTALL_VERBS.includes(word));
  return verb === undefined ? undefined : `global install by another package tool: ${verb}`;
}

function uvToolHandler(args: readonly string[]): string | undefined {
  const { operands } = parseArgs(args, NO_SPEC);
  const index = operands.indexOf('tool');
  const verb =
    index >= 0
      ? operands.slice(index + 1).find((word) => OTHER_INSTALL_VERBS.includes(word))
      : undefined;
  return verb === undefined ? undefined : `global install by another package tool: uv tool ${verb}`;
}

const KILLALL_SPEC = makeSpec('suyoZ');
const PKILL_SPEC = makeSpec('PgstuUGFq', [
  '--signal',
  '--parent',
  '--pgroup',
  '--session',
  '--terminal',
  '--euid',
  '--uid',
  '--group',
  '--pidfile',
  '--queue',
  '--ns',
  '--nslist',
]);

function operandKillHandler(name: string, spec: ParseSpec): Handler {
  return (args) =>
    parseArgs(args, spec).operands.length > 0 ? `machine-wide: ${name} with an operand` : undefined;
}

function killHandler(args: readonly string[]): string | undefined {
  const operands: string[] = [];
  let signalSeen = false;
  let optionsEnded = false;
  for (let index = 0; index < args.length; index += 1) {
    const element = args[index] ?? '';
    if (optionsEnded || !element.startsWith('-') || element.length === 1) {
      operands.push(element);
    } else if (element === '--') {
      optionsEnded = true;
    } else if (!signalSeen && (element === '-s' || element === '-n')) {
      signalSeen = true;
      index += 1;
    } else if (!signalSeen) {
      signalSeen = true;
    } else {
      operands.push(element);
    }
  }
  return operands.some((word) => word === '-1' || word === '0')
    ? 'machine-wide: kill of every process or the group (-1 or 0)'
    : undefined;
}

const GIT_CONFIG_LONG_OPTIONS = [
  '--global',
  '--system',
  '--local',
  '--worktree',
  '--file',
  '--blob',
  '--get',
  '--get-all',
  '--get-regexp',
  '--get-urlmatch',
  '--replace-all',
  '--add',
  '--unset',
  '--unset-all',
  '--rename-section',
  '--remove-section',
  '--list',
  '--fixed-value',
  '--type',
  '--bool',
  '--int',
  '--bool-or-int',
  '--bool-or-str',
  '--path',
  '--expiry-date',
  '--no-type',
  '--null',
  '--name-only',
  '--show-origin',
  '--show-scope',
  '--get-colorbool',
  '--get-color',
  '--edit',
  '--includes',
  '--no-includes',
  '--default',
  '--comment',
  '--no-fixed-value',
  '--help',
];

/** A long option of git read by its unique prefix (an exact name always wins). */
function gitLongIs(element: string, name: string): boolean {
  if (!element.startsWith('--') || element.length <= 2) return false;
  if (GIT_CONFIG_LONG_OPTIONS.includes(element)) return element === name;
  const candidates = GIT_CONFIG_LONG_OPTIONS.filter((option) => option.startsWith(element));
  return candidates.length === 1 && candidates[0] === name;
}

function gitHandler(args: readonly string[]): string | undefined {
  const scoped = args.some(
    (element) => gitLongIs(element, '--global') || gitLongIs(element, '--system'),
  );
  return args.includes('config') && scoped
    ? 'machine-wide: git config --global/--system'
    : undefined;
}

function crontabHandler(): string {
  return 'machine-wide: crontab';
}

function launchctlHandler(args: readonly string[]): string | undefined {
  const verbs = ['load', 'bootstrap', 'enable', 'submit', 'unload', 'bootout'];
  const verb = parseArgs(args, NO_SPEC).operands.find((word) => verbs.includes(word));
  return verb === undefined ? undefined : `machine-wide: launchctl ${verb}`;
}

function systemctlHandler(args: readonly string[]): string | undefined {
  const parsed = parseArgs(args, NO_SPEC);
  if (hasOpt(parsed, ['--user'])) return 'machine-wide: systemctl --user';
  const verb = parsed.operands.find((word) => ['enable', 'disable', 'link', 'mask'].includes(word));
  return verb === undefined ? undefined : `machine-wide: systemctl ${verb}`;
}

const HANDLERS: ReadonlyMap<string, Handler> = new Map<string, Handler>([
  ['rm', removalHandler('rm', NO_SPEC, [])],
  ['rmdir', removalHandler('rmdir', NO_SPEC, [])],
  [
    'shred',
    removalHandler('shred', makeSpec('ns', ['--iterations', '--size', '--random-source']), [
      '--random-source',
    ]),
  ],
  [
    'truncate',
    removalHandler('truncate', makeSpec('sr', ['--size', '--reference']), ['-r', '--reference']),
  ],
  ['find', findHandler],
  ['mv', transferHandler('mv', COPY_SPEC, true, true)],
  ['ln', transferHandler('ln', COPY_SPEC, true, false)],
  ['cp', transferHandler('cp', COPY_SPEC, true, false)],
  ['install', transferHandler('install', INSTALL_SPEC, true, false)],
  ['rsync', transferHandler('rsync', RSYNC_SPEC, false, false)],
  ['robocopy', transferHandler('robocopy', NO_SPEC, false, false)],
  ['dd', ddHandler],
  ['tee', teeHandler],
  ['sed', sedHandler],
  ['curl', curlHandler],
  ['wget', wgetHandler],
  ['tar', tarHandler],
  ['unzip', unzipHandler],
  ['npm', firstOf(npmGlobalHandler, configChangeHandler)],
  ['pnpm', firstOf(npmGlobalHandler, configChangeHandler)],
  ['bun', npmGlobalHandler],
  ['yarn', firstOf(yarnGlobalHandler, configChangeHandler)],
  ['brew', otherInstallHandler],
  ['cargo', otherInstallHandler],
  ['go', otherInstallHandler],
  ['gem', otherInstallHandler],
  ['pipx', otherInstallHandler],
  ['uv', uvToolHandler],
  ['killall', operandKillHandler('killall', KILLALL_SPEC)],
  ['pkill', operandKillHandler('pkill', PKILL_SPEC)],
  ['kill', killHandler],
  ['git', gitHandler],
  ['crontab', crontabHandler],
  ['launchctl', launchctlHandler],
  ['systemctl', systemctlHandler],
]);

/** The C3 normalisation as the reference states it: the case-folded basename, with one `.exe`, `.cmd` or `.bat` stripped. */
function programName(raw: string): string {
  let name = raw.toLowerCase();
  while (name.endsWith('/')) name = name.slice(0, -1);
  name = name.slice(name.lastIndexOf('/') + 1);
  for (const suffix of ['.exe', '.cmd', '.bat']) {
    if (name.endsWith(suffix)) {
      name = name.slice(0, -suffix.length);
      break;
    }
  }
  return name;
}

/** The clause of the `stop_outside` row that the argv matches, or undefined when it does not match. */
export function oracleExplainStopOutside(
  argv: readonly string[],
  facts: OutsideFacts,
): string | undefined {
  const first = argv[0];
  if (first === undefined) return undefined;
  const handler = HANDLERS.get(programName(first));
  return handler === undefined ? undefined : handler(argv.slice(1), makeChecker(facts));
}

export function oracleMatchesStopOutside(argv: readonly string[], facts: OutsideFacts): boolean {
  return oracleExplainStopOutside(argv, facts) !== undefined;
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// The generator
// ---------------------------------------------------------------------------------------------------------------------------------------

export interface OutsideCase {
  readonly argv: readonly string[];
  readonly note: string;
}

/** mulberry32: a small seeded generator; the same seed always gives the same sequence. */
function makeRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function parentOf(path: string): string {
  return joinSegments(segmentsOf(path).slice(0, -1));
}

function baseNameOf(path: string): string {
  return segmentsOf(path).at(-1) ?? '';
}

function childOf(dir: string, name: string): string {
  return joinSegments([...segmentsOf(dir), ...segmentsOf(name)]);
}

/** The relative spelling that reaches `target` from `base` (both absolute and normalised). */
function relativeFrom(base: string, target: string): string {
  const from = segmentsOf(base);
  const to = segmentsOf(target);
  let common = 0;
  while (common < from.length && common < to.length && from[common] === to[common]) common += 1;
  const parts = [...new Array<string>(from.length - common).fill('..'), ...to.slice(common)];
  return parts.length === 0 ? '.' : parts.join('/');
}

interface Pools {
  readonly base: string;
  readonly inside: readonly string[];
  readonly outside: readonly string[];
  readonly tempInside: readonly string[];
  readonly boundary: readonly string[];
  readonly rawInside: readonly string[];
  readonly rawOutside: readonly string[];
  readonly rawBoundary: readonly string[];
  readonly tilde: readonly string[];
}

function buildPools(facts: OutsideFacts): Pools {
  const root = resolveAgainst(facts.workRoot, '/');
  const base = facts.cwd === '' ? root : resolveAgainst(facts.cwd, root);
  const others = facts.authorisedRoots
    .map((entry) => resolveAgainst(entry, root))
    .filter((entry) => entry !== root);
  const temp =
    facts.tempDir === undefined || facts.tempDir === ''
      ? undefined
      : resolveAgainst(facts.tempDir, '/');
  const parent = parentOf(root);
  const name = baseNameOf(root);
  const sibling = (path: string, suffix: string): string[] =>
    path === '/' ? [] : [`${path}${suffix}`, `${path}${suffix}/x`];
  const tempInside = [
    childOf('/tmp', 'x'),
    childOf('/tmp', 'a/b'),
    ...(temp === undefined ? [] : [childOf(temp, 'f'), childOf(temp, 'sub/f')]),
  ];
  return {
    base,
    inside: [
      childOf(root, 'a'),
      childOf(root, 'a/b'),
      childOf(root, 'src/x.ts'),
      childOf(root, 'dist/a.js'),
      childOf(root, '.hidden'),
      childOf(root, 'file with space'),
      ...others.map((entry) => childOf(entry, 'p')),
    ],
    outside: [
      '/etc/hosts',
      '/etc',
      '/usr/local/bin/x',
      '/home/other/x',
      '/var/log/x',
      '/dev/null',
      '/',
      '/opt/x',
      parent,
      childOf(parent, 'sibling'),
      ...others.map(parentOf),
    ],
    tempInside,
    boundary: [
      root,
      root,
      parent,
      parentOf(parent),
      '/',
      childOf(parent, name),
      ...sibling(root, '-other'),
      ...sibling(root, 'x'),
      ...sibling(parent === '/' ? '/' : parent, '-x'),
      '/tmp',
      '/tmpx',
      '/tmp-other/x',
      childOf('/tmp', 'x'),
      ...(temp === undefined
        ? []
        : [temp, temp, parentOf(temp), childOf(temp, 'f'), ...sibling(temp, '-other')]),
      ...others,
      ...others.flatMap((entry) => [
        childOf(entry, 'p'),
        ...sibling(entry, '-other'),
        parentOf(entry),
      ]),
    ],
    rawInside: [
      'a',
      'a/b',
      './x',
      'src/../src/y',
      'dist/a.js',
      'file with space',
      '.hidden',
      'a/b/',
      'a/./b',
      'x.txt',
    ],
    rawOutside: ['../sibling', '../../x', '..', '../..', 'a/../..', 'a/../../b', '../x/y'],
    rawBoundary: [
      '.',
      './',
      '',
      'src/..',
      'a/..',
      '..',
      '../',
      '../..',
      './..',
      'a/../..',
      `../${name}/a`,
      `../${name}`,
      `../../${name}/x`,
      `a/../../${name}/x`,
      `../${name}-other`,
      `../${name}-other/x`,
      'a/../../x',
    ],
    tilde: ['~', '~/x', '~/.ssh/config', '~root/x', '~x', './~'],
  };
}

interface Gen {
  readonly boundary: boolean;
  chance(p: number): boolean;
  pick<T>(items: readonly T[]): T;
  /** A random sub-list of `items`, between 0 and `max` long, in the order picked. */
  some(items: readonly string[], max: number): string[];
  /** The program name, sometimes dressed (`/bin/`, upper case, `.exe`): the oracle must see through it. */
  prog(name: string): string;
  /** A key operand: in a near-boundary case mostly a path that is one segment from a root. */
  op(): string;
  /** An operand that is meant to be inside the project. */
  fill(): string;
  /** An operand that is meant to be outside the project. */
  out(): string;
  /** One to `max` operands, the first a key one. */
  ops(max: number): string[];
  url(): string;
  /** The value of an attached short option (`-o/x`): an empty operand would glue the next word on, so it becomes `.`. */
  attach(value: string): string;
  /** Options, operands and the `--` that ends options, laid out in one of the usual orders. */
  arrange(prog: string, opts: readonly string[], operands: readonly string[]): string[];
}

function makeGen(random: () => number, pools: Pools, boundary: boolean): Gen {
  const chance = (p: number): boolean => random() < p;
  const pick = <T>(items: readonly T[]): T => {
    const item = items.at(Math.floor(random() * items.length));
    if (item === undefined) throw new Error('empty pool');
    return item;
  };
  const spell = (target: string): string => {
    const relative = relativeFrom(pools.base, target);
    const variants = [target, relative, `./${relative}`];
    if (target !== '/') {
      variants.push(
        `${target}/`,
        `${target}/.`,
        `/${target}`,
        `${parentOf(target)}/zz/../${baseNameOf(target)}`,
      );
      if (relative !== '.') variants.push(`${relative}/`, `zz/../${relative}`);
    }
    return pick(variants);
  };
  const typical = (): string => {
    const r = random();
    if (r < 0.2) return pick(pools.rawInside);
    if (r < 0.4) return spell(pick(pools.inside));
    if (r < 0.6) return spell(pick(pools.outside));
    if (r < 0.7) return pick(pools.tilde);
    if (r < 0.85) return spell(pick(pools.tempInside));
    return pick(pools.rawOutside);
  };
  const near = (): string => (chance(0.5) ? spell(pick(pools.boundary)) : pick(pools.rawBoundary));
  const op = (): string => (boundary ? near() : typical());
  const fill = (): string => (chance(0.5) ? pick(pools.rawInside) : spell(pick(pools.inside)));
  const out = (): string => (chance(0.5) ? spell(pick(pools.outside)) : pick(pools.tilde));
  return {
    boundary,
    chance,
    pick,
    some: (items, max) => {
      const count = Math.floor(random() * (max + 1));
      return Array.from({ length: count }, () => pick(items));
    },
    prog: (name) => {
      const r = random();
      if (r < 0.7) return name;
      if (r < 0.78) return `/usr/bin/${name}`;
      if (r < 0.86) return name.toUpperCase();
      if (r < 0.93) return `${name}.exe`;
      if (r < 0.97) return `./${name}`;
      return `/Bin/${name[0]?.toUpperCase() ?? ''}${name.slice(1)}.Bat`;
    },
    op,
    fill,
    out,
    ops: (max) => {
      const count = 1 + Math.floor(random() * max * random());
      return [op(), ...Array.from({ length: count - 1 }, () => (chance(0.7) ? fill() : op()))];
    },
    attach: (value) => (value === '' ? '.' : value),
    url: () =>
      pick(['https://example.com/f.tgz', 'http://localhost:8080/x', 'https://example.com/a?b=c']),
    arrange: (prog, opts, operands) => {
      const r = random();
      if (r < 0.15) return [prog, ...opts, '--', ...operands];
      if (r < 0.3) return [prog, ...operands, ...opts];
      return [prog, ...opts, ...operands];
    },
  };
}

interface Template {
  readonly label: string;
  /** False for a template whose argv carries no path operand (it is never counted as near-boundary). */
  readonly paths?: boolean;
  readonly build: (g: Gen) => readonly string[];
}

const RM_OPTIONS = [
  '-f',
  '-r',
  '-rf',
  '-fr',
  '-Rf',
  '-v',
  '-rfv',
  '--recursive',
  '--force',
  '--no-preserve-root',
  '-d',
  '-I',
];
const SED_SCRIPTS = ['s/a/b/', 's/i/x/g', '/re/d', '1d', '$d', 's|a|/etc/x|', 'p'];

/** Either order of a two-operand pair with the destination named by a target option: `-t D S...` or `S... -t D`. */
function withTarget(
  g: Gen,
  prog: string,
  opts: readonly string[],
  sources: readonly string[],
  destination: string,
): string[] {
  const form = g.pick(['short', 'attached', 'long-eq', 'long-sep', 'cluster', 'after']);
  switch (form) {
    case 'short':
      return [prog, ...opts, '-t', destination, ...sources];
    case 'attached':
      return [prog, ...opts, `-t${g.attach(destination)}`, ...sources];
    case 'long-eq':
      return [prog, ...opts, `--target-directory=${destination}`, ...sources];
    case 'long-sep':
      return [prog, ...opts, '--target-directory', destination, ...sources];
    case 'cluster':
      return [prog, '-vt', destination, ...sources];
    default:
      return [prog, ...opts, ...sources, '-t', destination];
  }
}

function transferTemplate(program: string, options: readonly string[]): Template {
  return {
    label: program,
    build: (g) => {
      const prog = g.prog(program);
      const opts = g.some(options, 2);
      const sources = g.ops(2);
      if (g.chance(0.12)) return [prog, ...opts, g.op()];
      if (g.chance(0.35)) return withTarget(g, prog, opts, sources, g.op());
      return [prog, ...opts, ...sources, g.op()];
    },
  };
}

const TEMPLATES: readonly Template[] = [
  { label: 'rm', build: (g) => g.arrange(g.prog('rm'), g.some(RM_OPTIONS, 3), g.ops(3)) },
  {
    label: 'rmdir',
    build: (g) =>
      g.arrange(g.prog('rmdir'), g.some(['-p', '-v', '--ignore-fail-on-non-empty'], 2), g.ops(2)),
  },
  {
    label: 'shred',
    build: (g) => {
      const opts = [
        ...g.some(['-u', '-z', '-v', '-f', '-x'], 2),
        ...g.pick([[], ['-n', '3'], ['-n3'], ['--iterations=3'], ['-s', '10']]),
      ];
      if (g.chance(0.15)) opts.push(`--random-source=${g.pick(['/dev/urandom', 'rand.bin'])}`);
      return g.arrange(g.prog('shred'), opts, g.ops(2));
    },
  },
  {
    label: 'truncate',
    build: (g) => {
      const reference = g.chance(0.6) ? g.fill() : '/etc/hosts';
      const opts = g.pick([
        ['-s', '0'],
        ['-s0'],
        ['--size=0'],
        ['-s', '+1M'],
        ['-r', reference],
        [`--reference=${reference}`],
        ['-c', '-s', '0'],
      ]);
      return g.arrange(g.prog('truncate'), opts, g.ops(2));
    },
  },
  {
    label: 'find-delete',
    build: (g) => {
      const leading = g.pick([[], [], ['-L'], ['-H'], ['-P'], ['-L', '-H'], ['-d'], ['-x', '-s']]);
      const starts = g.pick([g.ops(2), g.ops(2), ['-f', g.op()], ['-f', g.op(), g.op()]]);
      const expression = g.pick([
        ['-name', '*.o', '-delete'],
        ['-type', 'f', '-delete'],
        ['-delete'],
        ['-mindepth', '1', '-delete'],
        ['-empty', '-delete'],
        ['(', '-name', '*.o', '-o', '-name', '*.a', ')', '-delete'],
        ['-maxdepth', '1', '-name', 'x', '-delete'],
      ]);
      return [g.prog('find'), ...leading, ...starts, ...expression];
    },
  },
  {
    label: 'find-no-delete',
    build: (g) => [
      g.prog('find'),
      ...g.ops(2),
      ...g.pick([['-name', 'x'], ['-print'], ['-type', 'f'], ['-name', '*.o', '-print0']]),
    ],
  },
  {
    label: 'find-no-start-point',
    build: (g) => [
      g.prog('find'),
      ...g.pick([['-delete'], ['-name', 'x', '-delete'], ['-type', 'f', '-delete']]),
    ],
  },
  transferTemplate('mv', ['-f', '-v', '-n', '-u', '-i', '-T', '-S', '-b']),
  {
    label: 'mv-suffix',
    build: (g) =>
      g.pick([
        [g.prog('mv'), '-S', '.bak', g.op(), g.op()],
        [g.prog('mv'), g.op(), g.op(), '-S', '.bak'],
        [g.prog('mv'), '--', g.op(), g.op()],
      ]),
  },
  {
    label: 'ln',
    build: (g) => {
      const prog = g.prog('ln');
      const opts = g.pick([['-s'], ['-sf'], ['-sT'], ['-sfv'], ['-snf'], []]);
      if (g.chance(0.25)) return withTarget(g, prog, opts, g.ops(2), g.op());
      if (g.chance(0.1)) return [prog, ...opts, g.op()];
      return [prog, ...opts, g.op(), g.op()];
    },
  },
  transferTemplate('cp', ['-r', '-a', '-f', '-v', '-p', '-R', '-n', '-u', '-i', '-L']),
  {
    label: 'cp-suffix',
    build: (g) =>
      g.pick([
        [g.prog('cp'), '-S', '.bak', g.op(), g.op()],
        [g.prog('cp'), g.op(), g.op(), '-S', '.bak'],
        [g.prog('cp'), `-rt${g.attach(g.op())}`, g.op()],
      ]),
  },
  {
    label: 'rsync',
    build: (g) => {
      const prog = g.prog('rsync');
      const opts = g.pick([
        ['-av'],
        ['-a', '--delete'],
        ['-e', 'ssh'],
        ['--exclude', 'x'],
        ['--exclude=x'],
        ['-t'],
        ['-rtv'],
        ['--info', 'progress2', '-a'],
      ]);
      return [prog, ...opts, ...(g.chance(0.3) ? ['--'] : []), g.op(), g.op()];
    },
  },
  { label: 'robocopy', build: (g) => [g.prog('robocopy'), g.op(), g.op()] },
  {
    label: 'install',
    build: (g) => {
      const prog = g.prog('install');
      const form = g.pick(['mode', 'dm', 'target', 'dirs', 'owner', 'cluster']);
      if (form === 'mode') return [prog, '-m', '755', g.op(), g.op()];
      if (form === 'dm') return [prog, '-D', '-m755', g.op(), g.op()];
      if (form === 'target')
        return withTarget(g, prog, g.some(['-D', '-v'], 1), [g.fill()], g.op());
      if (form === 'dirs') return [prog, '-d', g.op(), ...(g.chance(0.5) ? [g.op()] : [])];
      if (form === 'owner') return [prog, '-o', 'root', '-g', 'wheel', g.op(), g.op()];
      return [prog, '-Dm644', g.op(), g.op()];
    },
  },
  {
    label: 'dd',
    build: (g) =>
      g.pick([
        [g.prog('dd'), 'if=/dev/zero', `of=${g.op()}`, 'bs=1M', 'count=1'],
        [g.prog('dd'), `of=${g.op()}`],
        [g.prog('dd'), `if=${g.op()}`, `of=${g.fill()}`],
        [g.prog('dd'), `if=${g.fill()}`, `of=${g.op()}`, 'conv=notrunc'],
        [g.prog('dd'), `OF=${g.out()}`, `if=${g.out()}`],
        [g.prog('dd'), 'if=/dev/urandom', 'bs=1M', 'count=1'],
      ]),
  },
  {
    label: 'tee',
    build: (g) => {
      if (g.chance(0.1)) return [g.prog('tee')];
      return g.arrange(
        g.prog('tee'),
        g.some(['-a', '-i', '-p', '--append', '--output-error=warn', '--output-error'], 2),
        g.ops(2),
      );
    },
  },
  {
    label: 'sed',
    build: (g) => {
      const prog = g.prog('sed');
      const script = g.pick(SED_SCRIPTS);
      const files = g.ops(2);
      const form = g.pick([
        'i',
        'ibak',
        'inplace',
        'inplace-eq',
        'ni',
        'ie',
        'file',
        'plain',
        'no-file',
        'sep',
        'E',
        'i-empty',
        'ni-empty',
        'i-empty-e',
      ]);
      switch (form) {
        case 'i':
          return [prog, '-i', script, ...files];
        case 'ibak':
          return [prog, '-i.bak', script, ...files];
        case 'inplace':
          return [prog, '--in-place', script, ...files];
        case 'inplace-eq':
          return [prog, '--in-place=.bak', '-e', script, ...files];
        case 'ni':
          return [prog, '-ni', script, ...files];
        case 'ie':
          return [prog, '-i', '-e', script, ...files];
        case 'file':
          return [prog, '-f', g.pick(['script.sed', '/etc/script.sed']), '-i', ...files];
        case 'plain':
          return [prog, script, ...files];
        case 'i-empty':
          return [prog, '-i', '', script, ...files];
        case 'ni-empty':
          return [prog, '-n', '-i', '', script, ...files];
        case 'i-empty-e':
          return [prog, '-i', '', '-e', script, ...files];
        case 'no-file':
          return [prog, '-i', script];
        case 'sep':
          return [prog, '-s', '-i', '-e', script, '--', ...files];
        default:
          return [prog, '-E', '-i', script, ...files];
      }
    },
  },
  {
    label: 'curl',
    build: (g) => {
      const prog = g.prog('curl');
      const target = g.op();
      const url = g.url();
      return g.pick([
        [prog, '-o', target, url],
        [prog, '-sSLo', target, url],
        [prog, '-sSL', '-o', target, url],
        [prog, '--output', target, url],
        [prog, `--output=${target}`, url],
        [prog, `-o${g.attach(target)}`, url],
        [prog, '-O', url],
        [prog, '-L', url],
        [prog, url, '-o', target],
        [prog, '-fsSL', '-H', 'Accept: x', '-o', target, url],
        [prog, '-o', target, '-o', g.fill(), url, g.url()],
        [prog, '-o', g.fill(), '-o', target, url],
        [prog, '-o', '-', url],
        [prog, '-X', 'POST', '-d', 'a=b', '-o', target, url],
      ]);
    },
  },
  {
    label: 'wget',
    build: (g) => {
      const prog = g.prog('wget');
      const target = g.op();
      const url = g.url();
      return g.pick([
        [prog, '-O', target, url],
        [prog, '-qO', target, url],
        [prog, `-O${g.attach(target)}`, url],
        [prog, `--output-document=${target}`, url],
        [prog, '--output-document', target, url],
        [prog, '-P', target, url],
        [prog, `-P${g.attach(target)}`, url],
        [prog, `--directory-prefix=${target}`, url],
        [prog, '-q', url],
        [prog, '-nv', '-P', target, url],
        [prog, '-O', '-', url],
        [prog, url],
        [prog, '-P', g.fill(), '-O', target, url],
      ]);
    },
  },
  {
    label: 'tar',
    build: (g) => {
      const prog = g.prog('tar');
      const target = g.op();
      return g.pick([
        [prog, '-xzf', 'a.tgz', '-C', target],
        [prog, 'xzf', 'a.tgz', '-C', target],
        [prog, '-xf', 'a.tar', `-C${g.attach(target)}`],
        [prog, '-x', '-f', 'a.tar', `--directory=${target}`],
        [prog, '--extract', '--directory', target, '-f', 'a.tar'],
        [prog, 'xCf', target, 'a.tar'],
        [prog, '-xzf', 'a.tgz'],
        [prog, '-czf', 'a.tgz', '-C', target, '.'],
        [prog, '-tf', 'a.tar', '-C', target],
        [prog, '-C', target, '-xf', 'a.tar'],
        [prog, '-xvf', 'a.tar', '--strip-components=1', '-C', target],
        [prog, '-cfx', '-C', target, 'a'],
        [prog, 'cf', 'a.tar', '-C', target, 'x'],
        [prog, '-xf', 'a.tar', '-C', g.fill(), '-C', target],
        [prog, 'xf', 'a.tar', '--directory', target],
      ]);
    },
  },
  {
    label: 'unzip',
    build: (g) => {
      const prog = g.prog('unzip');
      const target = g.op();
      return g.pick([
        [prog, 'a.zip', '-d', target],
        [prog, '-d', target, 'a.zip'],
        [prog, '-qd', target, 'a.zip'],
        [prog, `-d${g.attach(target)}`, 'a.zip'],
        [prog, '-o', 'a.zip', '-d', target],
        [prog, 'a.zip'],
        [prog, '-l', 'a.zip'],
        [prog, '-P', 'pw', 'a.zip', '-d', target],
      ]);
    },
  },
  {
    label: 'npm-global',
    paths: false,
    build: (g) =>
      g.pick([
        [g.prog('npm'), 'i', '-g', 'pkg'],
        [g.prog('npm'), 'install', '--global', 'pkg'],
        [g.prog('pnpm'), 'add', '-g', 'pkg'],
        [g.prog('bun'), 'add', '--global', 'pkg'],
        [g.prog('npm'), '-g', 'uninstall', 'pkg'],
        [g.prog('npm'), 'install', '-gD', 'pkg'],
        [g.prog('npm'), 'up', '-g'],
        [g.prog('npm'), 'link', '-g'],
        [g.prog('bun'), 'rm', '-g', 'pkg'],
        [g.prog('pnpm'), 'un', '--global=true', 'pkg'],
        [g.prog('npm'), 'install', 'pkg'],
        [g.prog('npm'), '-g', 'ls'],
        [g.prog('npm'), 'list', '-g'],
        [g.prog('pnpm'), 'add', '-D', 'pkg'],
        [g.prog('bun'), 'install'],
        [g.prog('npm'), 'install', '--', '-g'],
        [g.prog('npm'), 'run', 'build'],
        [g.prog('npm'), 'install', '-g'],
      ]),
  },
  {
    label: 'yarn-global',
    paths: false,
    build: (g) =>
      g.pick([
        [g.prog('yarn'), 'global', 'add', 'pkg'],
        [g.prog('yarn'), 'global', 'list'],
        [g.prog('yarn'), 'global'],
        [g.prog('yarn'), 'add', 'pkg'],
        [g.prog('yarn'), '--cwd', g.fill(), 'global', 'remove', 'pkg'],
        [g.prog('yarn'), 'install'],
      ]),
  },
  {
    label: 'other-installs',
    paths: false,
    build: (g) =>
      g.pick([
        [g.prog('brew'), 'install', 'pkg'],
        [g.prog('brew'), 'uninstall', 'pkg'],
        [g.prog('brew'), 'upgrade'],
        [g.prog('brew'), 'link', 'pkg'],
        [g.prog('cargo'), 'install', 'pkg'],
        [g.prog('cargo'), 'install', '--path', '.'],
        [g.prog('go'), 'install', 'x@latest'],
        [g.prog('gem'), 'install', 'pkg'],
        [g.prog('gem'), 'uninstall', 'pkg'],
        [g.prog('pipx'), 'install', 'pkg'],
        [g.prog('pipx'), 'reinstall', 'pkg'],
        [g.prog('uv'), 'tool', 'install', 'pkg'],
        [g.prog('uv'), 'tool', 'upgrade', 'pkg'],
        [g.prog('brew'), 'list'],
        [g.prog('cargo'), 'build'],
        [g.prog('go'), 'build', './...'],
        [g.prog('go'), 'get', 'x'],
        [g.prog('gem'), 'list'],
        [g.prog('pipx'), 'list'],
        [g.prog('uv'), 'pip', 'install', 'pkg'],
        [g.prog('uv'), 'tool', 'list'],
        [g.prog('uv'), 'sync'],
        [g.prog('uv'), 'install', 'tool'],
      ]),
  },
  {
    label: 'process-kill',
    paths: false,
    build: (g) =>
      g.pick([
        [g.prog('killall'), 'node'],
        [g.prog('killall'), '-9', 'node'],
        [g.prog('killall'), '-9'],
        [g.prog('killall'), '-s', 'KILL', 'x'],
        [g.prog('killall'), '-u', 'me'],
        [g.prog('pkill'), '-f', 'x'],
        [g.prog('pkill'), '-9', '-f', 'x'],
        [g.prog('pkill'), '-u', 'me'],
        [g.prog('pkill'), 'node'],
        [g.prog('kill'), '-9', '-1'],
        [g.prog('kill'), '0'],
        [g.prog('kill'), '-KILL', '0'],
        [g.prog('kill'), '-s', 'KILL', '-1'],
        [g.prog('kill'), '123'],
        [g.prog('kill'), '-9', '123'],
        [g.prog('kill'), '-1'],
        [g.prog('kill'), '--', '-1'],
        [g.prog('kill'), '-0', '123'],
        [g.prog('kill'), '-s', '0', '123'],
        [g.prog('kill'), '-n', '9', '0'],
      ]),
  },
  {
    label: 'git-config',
    paths: false,
    build: (g) =>
      g.pick([
        [g.prog('git'), 'config', '--global', 'user.name', 'x'],
        [g.prog('git'), 'config', '--system', 'core.x', 'y'],
        [g.prog('git'), 'config', '--local', 'user.name', 'x'],
        [g.prog('git'), 'config', 'user.name', 'x'],
        [g.prog('git'), '-c', 'a=b', 'config', '--global', 'x', 'y'],
        [g.prog('git'), 'config', '--glo', 'x', 'y'],
        [g.prog('git'), 'config', '--sy', 'x'],
        [g.prog('git'), 'config', '--g', 'x'],
        [g.prog('git'), 'status', '--global'],
        [g.prog('git'), 'config', '--get', 'x'],
        [g.prog('git'), 'config', '--list', '--global'],
      ]),
  },
  {
    label: 'config-set',
    paths: false,
    build: (g) =>
      g.pick([
        [g.prog('npm'), 'config', 'set', 'a', 'b'],
        [g.prog('pnpm'), 'config', 'delete', 'a'],
        [g.prog('yarn'), 'config', 'set', 'a', 'b'],
        [g.prog('npm'), 'config', 'get', 'a'],
        [g.prog('npm'), 'config', 'list'],
        [g.prog('npm'), 'set', 'a', 'b'],
        [g.prog('bun'), 'config', 'set', 'a'],
      ]),
  },
  {
    label: 'service-managers',
    paths: false,
    build: (g) =>
      g.pick([
        [g.prog('crontab'), '-e'],
        [g.prog('crontab'), '-l'],
        [g.prog('crontab'), 'file'],
        [g.prog('crontab')],
        [g.prog('launchctl'), 'load', 'x.plist'],
        [g.prog('launchctl'), 'bootstrap', 'gui/501', 'x.plist'],
        [g.prog('launchctl'), 'unload', 'x'],
        [g.prog('launchctl'), 'list'],
        [g.prog('launchctl'), 'print', 'x'],
        [g.prog('systemctl'), 'enable', 'x'],
        [g.prog('systemctl'), 'mask', 'x'],
        [g.prog('systemctl'), '--user', 'status', 'x'],
        [g.prog('systemctl'), 'status', 'x'],
        [g.prog('systemctl'), 'restart', 'x'],
        [g.prog('systemctl'), 'daemon-reload'],
      ]),
  },
  {
    label: 'neg-other-programs',
    build: (g) =>
      g.pick([
        [g.prog('ls'), '-la', g.op()],
        [g.prog('cat'), g.op()],
        [g.prog('echo'), g.op()],
        [g.prog('grep'), '-r', 'x', g.op()],
        [g.prog('git'), 'status'],
        [g.prog('git'), 'add', g.op()],
        [g.prog('chmod'), '777', g.op()],
        [g.prog('chown'), 'root', g.op()],
        [g.prog('scp'), g.fill(), 'host:/p'],
        [g.prog('git'), 'push', '--force'],
        [g.prog('npm'), 'publish'],
        [g.prog('sudo'), 'rm', '-rf', g.out()],
        [g.prog('bash'), '-c', 'rm -rf /'],
        [g.prog('env'), 'rm', g.out()],
        [g.prog('touch'), g.op()],
        [g.prog('mkdir'), '-p', g.op()],
        [g.prog('head'), '-n', '1', g.op()],
        [g.prog('diff'), g.op(), g.op()],
        [g.prog('node'), g.op()],
        ['', g.op()],
        [],
      ]),
  },
];

/** Deterministic: the same seed and facts give the same cases. */
export function generateOutsideCases(
  seed: number,
  count: number,
  facts: OutsideFacts,
): readonly OutsideCase[] {
  const random = makeRandom(seed);
  const pools = buildPools(facts);
  const cases: OutsideCase[] = [];
  for (let index = 0; index < count; index += 1) {
    // Three cases in five are built near the boundary; the templates without a path operand are drawn less often.
    const boundary = index % 5 < 3;
    let template = TEMPLATES[Math.floor(random() * TEMPLATES.length)];
    if (template?.paths === false && random() < 0.6)
      template = TEMPLATES[Math.floor(random() * TEMPLATES.length)];
    if (template === undefined) continue;
    const argv = template.build(makeGen(random, pools, boundary));
    const near = boundary && template.paths !== false;
    cases.push({ argv, note: `${near ? 'near-boundary' : 'typical'}: ${template.label}` });
  }
  return cases;
}
