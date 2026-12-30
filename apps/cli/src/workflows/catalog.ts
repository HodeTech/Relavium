import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  opendirSync,
  readSync,
  readdirSync,
  realpathSync,
  statSync,
  type BigIntStats,
} from 'node:fs';
import { basename, dirname, join, relative, resolve, win32 } from 'node:path';
import { createHash, type Hash } from 'node:crypto';
import { observePathIdentity } from '../run-core/artifact-identity.js';
import { workflowSourceDigest } from '../run-core/source-digest.js';
import { byCodeUnit } from '@relavium/shared';

import {
  AgentParseError,
  MAX_SOURCE_CHARS,
  MAX_YAML_TOKENS,
  WorkflowParseError,
  countYamlTokens,
  readSessionExportMarker,
  parseAgent,
  parseWorkflow,
  serializeWorkflow,
  type AgentDefinition,
  type WorkflowDefinition,
} from '@relavium/core';

import { findProjectConfigDir } from '../config/paths.js';
import { looksLikeProviderKey } from '../render/provider-key-shape.js';
import { redactSourceExcerpt } from '../render/sanitize.js';
import { CliError } from '../process/errors.js';
import { sourceLabel } from '../process/source-label.js';
import { isWithinFsRoot } from '../engine/tool-host/fs-policy.js';
import { assertProjectArtifactPath, resolveProjectDirectory } from '../config/project-directory.js';
import { resolveWorkRoot } from '../config/work-root.js';
import { isProtectedPath } from '../engine/tool-host/fs.js';

/**
 * Discover the workflow / agent YAML catalog under a project's `.relavium/` for `relavium list` (2.I). It is a
 * **file-discovery** read (disk is the catalog source of truth), distinct from the durable run history in
 * `history.db` — `list` overlays last-run status from the DB onto this disk catalog. Each file is parsed with
 * the same strict core parser a `run`/authoring path uses (`parseWorkflow` / `parseAgent`), so a listed entry
 * is a *valid* catalog entry; a file that fails to parse is surfaced as `valid: false` (never hidden, never
 * fatal to the whole listing) so a broken file is visible rather than silently dropped.
 */

export type CatalogKind = 'workflows' | 'agents';

/** One discovered catalog file. `slug`/`name`/`tags` come from the parsed document; on a parse miss `slug`
 *  falls back to the filename stem and `valid` is false. */
export interface CatalogEntry {
  readonly slug: string;
  readonly name: string | undefined;
  /** Authored `tags` (workflows only — `AgentSchema` has none), used for the `relavium list` tag grouping. */
  readonly tags: readonly string[];
  /**
   * The number of nodes the parsed workflow declares (`workflow.nodes.length`): a count the parse already holds, so
   * reading it costs nothing and it is bounded by the source-size cap. Present only on a VALID WORKFLOW entry: an
   * agent has no nodes, and a file that failed to parse has no document to count, so it keeps its refusal and no count.
   */
  readonly nodeCount?: number;
  /** The cwd-relative file path, for display. */
  readonly path: string;
  /** `false` when the file failed to parse — `list` shows it flagged rather than dropping it. */
  readonly valid: boolean;
  /** A short, secret-free parse-failure reason (present only when `valid` is false). */
  readonly error?: string;
}

// Longest-first, so `foo.relavium.yml` strips the compound suffix to `foo` (not `foo.relavium`).
const YAML_SUFFIXES = [
  '.relavium.yaml',
  '.relavium.yml',
  '.agent.yaml',
  '.agent.yml',
  '.yaml',
  '.yml',
] as const;

/** Strip the longest known YAML suffix to get the catalog id fallback (`code-review.relavium.yaml` → `code-review`). */
export function fileStem(name: string): string {
  for (const suffix of YAML_SUFFIXES) {
    if (name.endsWith(suffix)) {
      return name.slice(0, -suffix.length);
    }
  }
  return name;
}

/**
 * The most `*.yaml`/`*.yml` files one catalog directory may hold. Every file costs a stat, an open, a bounded read and a full parse, and
 * the picker, `relavium list`, `/export` and the authoring commands all walk the whole catalog, so a directory of tens of thousands of
 * files (a runaway generator, a mistaken `cp -r`) would stall each of them. A catalog that large is refused with a message that says so,
 * rather than silently listing a prefix that hides the rest (a file the listing does not show cannot be told apart from one that is not there).
 */
export const MAX_CATALOG_FILES = 500;
export const MAX_CATALOG_DIRECTORY_ENTRIES = MAX_CATALOG_FILES * 8;

/**
 * The most bytes of file text ONE catalog scan reads, 16 MiB. {@link MAX_CATALOG_FILES} bounds how many files a scan opens and the
 * per-file ceiling bounds each of them, but 500 files of up to 8 MiB each is 4 GiB of reads and parses on the UI thread of the Home (and
 * of every command that walks the catalog), so the scan itself is bounded too. The bytes are the files' sizes as they are admitted, in
 * the order the scan reads them (sorted by file name): the first file that would take the total past the budget is refused UNREAD, and so
 * is every file after it, each as a `valid: false` entry that says why. A skipped file is listed, never dropped, for the reason the file
 * cap refuses a directory instead of listing a prefix: what a listing does not show cannot be told apart from what is not there.
 */
export const MAX_CATALOG_SCAN_BYTES = 16 * 1024 * 1024;

/**
 * The most structural YAML tokens ({@link countYamlTokens}) ONE catalog scan hands to the parser, 200,000. The byte budget bounds what a
 * scan READS; what the parser SPENDS follows the nodes of what it reads, not its bytes (a 2 MiB source of `- a` lines costs it 1.5 s, the same
 * bytes of prose 0.3 s), and the decode's own budget ({@link MAX_YAML_TOKENS}, 120,000) bounds one file, so eight files each just under it
 * were eight times the cost of one: 51 s and 2.75 GB measured on the Home's UI thread, for the cost of opening the program in a cloned
 * repository. Each file's tokens are charged in the order the scan reads them, as bytes are: the first file that would take the total past the
 * budget is refused, and so is every file after it, each as a `valid: false` entry that says why. A file over the per-file budget is refused
 * as `too large to read safely` and charged nothing: the parser is never run on it, so it costs the scan only its count. At about 3 to 7
 * microseconds a token, 200,000 tokens are one to two seconds at the most; the repo's own catalog is 66 to 169 tokens a file, so the budget
 * is a catalog of well over a thousand such files, past {@link MAX_CATALOG_FILES} by a wide margin.
 */
export const MAX_CATALOG_SCAN_TOKENS = 200_000;

/**
 * Scan `<projectConfigDir>/<kind>/` (non-recursive) for `*.yaml`/`*.yml` files, parse each, and return the
 * catalog entries sorted by slug. A missing directory yields `[]` (no catalog of that kind); an unreadable
 * directory is a real fault (exit 2); a directory of more than {@link MAX_CATALOG_FILES} files is refused
 * (`invalid_invocation`, "too many workflow files") before any of them is opened. A per-file read/parse failure
 * becomes a `valid: false` entry, not a throw, so one broken file never breaks the whole listing; so does every file past the scan's
 * {@link MAX_CATALOG_SCAN_BYTES} budget.
 */
export function discoverCatalog(opts: {
  readonly projectConfigDir: string;
  readonly cwd: string;
  readonly kind: CatalogKind;
  readonly homeDir: string;
}): CatalogEntry[] {
  const scan = scanCatalogDirectory(opts);
  if (scan === undefined) return []; // no workflows/ (or agents/) directory — an empty catalog, not an error
  const entries = scan.names.map((name) =>
    readEntry(join(scan.dir, name), opts.cwd, opts.kind, scan.root, scan.budget, opts.homeDir),
  );
  return entries.sort((a, b) => byCodeUnit(a.slug, b.slug));
}

/** Listing can show skipped entries by stem. Publication needs every admitted
 * document's slug, and must leave the next catalog scan within the same limits. */
export function scanExportCatalog(opts: Parameters<typeof discoverCatalog>[0]) {
  const room = exportCapacity();
  const scan = scanCatalogDirectory(opts, { owners: new Map(), countEntries: room.countEntries });
  const entries: CatalogEntry[] = [];
  if (scan) {
    for (const name of scan.names) {
      const entry = readEntry(
        join(scan.dir, name),
        opts.cwd,
        opts.kind,
        scan.root,
        scan.budget,
        opts.homeDir,
      );
      if (scan.budget.spent()) throw catalogFull();
      room.record(name, scan.budget);
      entries.push(entry);
    }
  }
  return { entries, assertFits: room.assertFits };
}

function catalogFull(): CliError {
  return new CliError(
    'invalid_invocation',
    'The project catalog is too large to verify this export. Move some files out of the catalog and try again.',
  );
}

/** Record the charges of the actual bounded reads, including malformed documents.
 * Only the file at the proven replacement path can give back its slot and charges. */
function exportCapacity() {
  const files = new Map<string, { bytes: number; tokens: number }>();
  let used = { bytes: 0, tokens: 0 };
  let entries = 0;
  return {
    countEntries: (total: number) => {
      entries = total;
    },
    record(name: string, budget: ScanBudget) {
      const next = budget.used;
      files.set(name, { bytes: next.bytes - used.bytes, tokens: next.tokens - used.tokens });
      used = next;
    },
    assertFits: (name: string, yaml: string) => {
      const prior = files.get(name);
      if (
        // A create briefly holds both the staging file and its exclusive link.
        entries + (prior ? 1 : 2) > MAX_CATALOG_DIRECTORY_ENTRIES ||
        (!prior && files.size >= MAX_CATALOG_FILES) ||
        used.bytes - (prior?.bytes ?? 0) + Buffer.byteLength(yaml) > MAX_CATALOG_SCAN_BYTES ||
        used.tokens - (prior?.tokens ?? 0) + countYamlTokens(yaml) > MAX_CATALOG_SCAN_TOKENS
      )
        throw catalogFull();
    },
  };
}

interface WorkflowScanProof {
  readonly owners: Map<string, string | undefined>;
  readonly checks?: (() => boolean)[];
  readonly countEntries?: (total: number) => void;
}

export interface WorkflowSelection {
  readonly digest: string;
  readonly expectedSourceDigest: string;
  readonly expectedArtifactIdentity: import('../run-core/artifact-identity.js').AuthoredLaunchIdentity;
  readonly reviewedReferences: string | null;
}

interface WorkflowNameOptions {
  readonly cwd: string;
  readonly projectConfigDir: string | undefined;
  readonly homeDir: string;
}

/**
 * The chat's name selector uses the same declared id as Home. A filename need not match
 * the id, but another file claiming it (even by an invalid file's stem) is ambiguous.
 * Keep the digest local. An incomplete scan cannot establish uniqueness for ANY prefix.
 */
export async function readWorkflowNames(
  opts: WorkflowNameOptions,
): Promise<ReadonlyMap<string, WorkflowSelection> | undefined> {
  try {
    // Preserve the lazy popup boundary for the ordinary CLI catalog consumers.
    const { scrubPopupText, validateAuthoredWorkflow } = await import('./name-review.js');
    const { projectConfigDir, cwd, homeDir } = opts;
    const current = () =>
      findProjectConfigDir(cwd, homeDir, Number.POSITIVE_INFINITY, 'verify-budget');
    if (current() !== projectConfigDir) return undefined;
    if (projectConfigDir === undefined) return new Map();
    const project = referenceDirectoryIdentity(realpathSync.native(dirname(projectConfigDir)));
    const config = referenceDirectoryIdentity(join(project.path, '.relavium'));
    const dir = join(config.path, 'workflows');
    const initial = lstatSync(dir, { bigint: true, throwIfNoEntry: false });
    if (initial === undefined) return new Map();
    const directory = referenceDirectoryIdentity(dir);
    const owners = new Map<string, string | undefined>();
    const checks: (() => boolean)[] = [];
    const scan = scanCatalogDirectory(
      { projectConfigDir, homeDir, kind: 'workflows' },
      { owners, checks },
    );
    if (scan?.root !== config.path || realpathSync.native(scan.dir) !== dir) return undefined;
    const names = collectWorkflowNames({
      workspace: observePathIdentity(cwd, 'directory'),
      project: observePathIdentity(project.path, 'directory'),
      cwd,
      homeDir,
      scan,
      directory,
      owners,
      validateAuthoredWorkflow,
      scrubPopupText,
    });
    if (names === undefined) return undefined;
    const after = lstatSync(dir, { bigint: true });
    if (
      current() !== projectConfigDir ||
      ![project, config, directory].every(referenceDirectoryMatches) ||
      realpathSync.native(projectConfigDir) !== config.path ||
      initial.dev !== after.dev ||
      initial.ino !== after.ino ||
      initial.ctimeNs !== after.ctimeNs ||
      initial.mtimeNs !== after.mtimeNs ||
      !checks.every((check) => check())
    )
      return undefined;
    return names;
  } catch {
    // Never expose a filesystem, validation or loader diagnostic to a catalog consumer.
    return undefined;
  }
}

/**
 * An old ID-based export and a later text-named file can both exist. Check the
 * whole bounded directory, including names outside the current candidate set.
 * Refuse uncertain reads and duplicate owners before returning any target.
 */
export function legacyExportCatalog(
  dir: string,
  root: string,
  cwd: string,
  homeDir: string,
  sessionId: string,
) {
  const uncertain = () =>
    new CliError(
      'invalid_invocation',
      'Cannot verify this chat’s earlier workflow. Check the project catalog and reconcile any conflicting exports before trying again.',
    );
  const taken = new Set<string>();
  let owner: string | undefined;
  const room = exportCapacity();
  const guards: ((target?: string) => boolean)[] = [];
  function inspect(path: string, kind: CatalogKind) {
    assertProjectArtifactPath(path, homeDir);
    const exists = lstatSync(path, { throwIfNoEntry: false });
    const directory = exists ? referenceDirectoryIdentity(path) : undefined;
    const owners = new Map<string, string | undefined>();
    const entryCounter = kind === 'workflows' ? room.countEntries : undefined;
    const files = directory ? boundedWorkflowFiles(path, owners, true, entryCounter) : [];
    if (files.length > MAX_CATALOG_FILES) throw uncertain();
    const checks: (() => boolean)[] = [];
    const budget = newScanBudget(kind, checks);
    function inspectExport(name: string, yaml: string) {
      room.record(name, budget);
      const definition = parseWorkflow(yaml);
      const slug = definition.workflow.id;
      claimWorkflowName(owners, slug.toLowerCase(), name);
      if (
        definition.workflow.metadata?.['relaviumExport'] === undefined ||
        readSessionExportMarker(yaml) !== sessionId
      )
        return;
      if (owner !== undefined || name !== `${slug}.relavium.yaml`) throw uncertain();
      owner = slug;
    }
    for (const name of files) {
      if (!directory) throw uncertain();
      // Both catalogs require exact regular files. No linked names or external reference resolution.
      const text = readCatalogText(join(path, name), cwd, path, budget, homeDir, {
        kind: 'workflow',
        root: directory,
      });
      if (!text.ok) throw uncertain();
      if (kind === 'agents') {
        const agent = parseAgent(text.yaml);
        claimWorkflowName(owners, agent.id.toLowerCase(), name);
        continue;
      }
      inspectExport(name, text.yaml);
    }
    if (
      owner !== undefined &&
      (kind === 'agents' ? owners.has(owner) : owners.get(owner) !== owner + '.relavium.yaml')
    )
      throw uncertain();
    for (const name of owners.keys()) taken.add(name);
    guards.push((target) => {
      if (directory && !referenceDirectoryMatches(directory)) return false;
      if (!directory && !lstatSync(path, { throwIfNoEntry: false })) return true;
      if (!directory) referenceDirectoryIdentity(path);
      const names = boundedWorkflowFiles(path, new Map(), true);
      // Placement is allowed to change only the reviewed target. Its identity
      // is pinned and checked separately by the exclusive or replacement write.
      const skip = kind === 'workflows' ? target : undefined;
      const present = new Set(names.filter((name) => name !== skip));
      return (
        files.every(
          (name, index) => name === skip || (present.delete(name) && checks[index]?.()),
        ) && present.size === 0
      );
    });
  }
  try {
    inspect(dir, 'workflows');
    inspect(join(root, 'agents'), 'agents');
    const verify = (target?: string) => {
      try {
        if (!guards.every((guard) => guard(target))) throw uncertain();
      } catch {
        throw uncertain();
      }
    };
    verify();
    return { owner, taken, verify, assertFits: room.assertFits };
  } catch {
    throw uncertain();
  }
}

function collectWorkflowNames(context: {
  readonly workspace: ReturnType<typeof observePathIdentity>;
  readonly project: ReturnType<typeof observePathIdentity>;
  readonly cwd: string;
  readonly homeDir: string;
  readonly scan: CatalogScan;
  readonly directory: ReferenceDirectoryIdentity;
  readonly owners: Map<string, string | undefined>;
  readonly validateAuthoredWorkflow: (definition: WorkflowDefinition) => void;
  readonly scrubPopupText: (text: string) => string;
}): ReadonlyMap<string, WorkflowSelection> | undefined {
  const { homeDir, cwd, scan, directory, owners } = context;
  const { budget } = scan;
  const dir = directory.path;
  const eligible = new Map<string, WorkflowSelection>();
  let references = 0;
  const selectionFor = (
    authored: WorkflowDefinition,
    path: string,
    text: Extract<CatalogText, { ok: true }>,
  ): WorkflowSelection | undefined => {
    references += authored.workflow.agents?.filter((agent) => '$ref' in agent).length ?? 0;
    if (references > MAX_CATALOG_FILES) return undefined;
    const resolved = resolveWorkflowAgents(authored, path, homeDir, budget);
    // Repeat the parser's static gates after references are materialised, as preflight does.
    context.validateAuthoredWorkflow(
      resolved.referenceDigest === undefined
        ? authored
        : parseWorkflow(serializeWorkflow(resolved.definition)),
    );
    const digest = createHash('sha256')
      .update('relavium-chat-workflow-v1\0')
      .update(
        JSON.stringify([
          context.workspace,
          context.project,
          String(directory.dev),
          String(directory.ino),
          text.canonical,
          text.identity,
          text.yaml,
          resolved.referenceDigest,
        ]),
      )
      .digest('hex');
    const artifact = observePathIdentity(text.canonical, 'file');
    if (artifact.dev + ':' + artifact.ino !== text.identity) return undefined;
    return {
      digest,
      expectedSourceDigest: workflowSourceDigest(text.yaml),
      expectedArtifactIdentity: {
        artifact,
        workspace: context.workspace,
        project: context.project,
      },
      reviewedReferences: resolved.referenceDigest ?? null,
    };
  };
  for (const name of scan.names) {
    const path = join(dir, name);
    const text = readCatalogText(path, cwd, dir, budget, homeDir, {
      kind: 'workflow',
      root: directory,
    });
    if (!text.ok) return undefined;
    try {
      const authored = parseWorkflow(text.yaml, { source: text.rel });
      const slug = authored.workflow.id;
      claimWorkflowName(owners, slug.toLowerCase(), name);
      if (owners.get(slug) !== name || !shareableSlug(slug, context.scrubPopupText)) continue;
      const selection = selectionFor(authored, path, text);
      if (!selection) return undefined;
      eligible.set(slug, selection);
    } catch (error) {
      // An invalid document never supplies a name. Keep its prior claims to reject shadows.
      if (!(error instanceof WorkflowParseError || error instanceof CliError)) return undefined;
    }
    if (budget.spent()) return undefined;
  }
  return new Map(
    [...eligible]
      .filter(([slug]) => owners.get(slug) !== undefined)
      .sort(([a], [b]) => byCodeUnit(a, b)),
  );
}

function claimWorkflowName(
  owners: Map<string, string | undefined>,
  slug: string,
  name: string,
): void {
  owners.set(slug, owners.has(slug) && owners.get(slug) !== name ? undefined : name);
}

function shareableSlug(slug: string, scrub: (text: string) => string): boolean {
  return (
    slug.length <= 63 &&
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(slug) &&
    !looksLikeProviderKey(slug) &&
    redactSourceExcerpt(slug) === slug &&
    scrub(slug) === slug
  );
}

function eligibleWorkflowFile(
  entry: import('node:fs').Dirent,
  owners: Map<string, string | undefined>,
  strict: boolean,
): boolean {
  if (!/\.ya?ml$/iu.test(entry.name)) return false;
  if (entry.name.includes('\ufffd'))
    throw new CliError('invalid_invocation', 'Could not distinguish workflow filenames.');
  // Reserve possible bare selectors even for case-insensitive or non-file shadows.
  claimWorkflowName(owners, fileStem(entry.name.toLowerCase()), entry.name);
  if (strict && (!entry.isFile() || !/\.ya?ml$/u.test(entry.name)))
    throw new CliError('invalid_invocation', 'A catalog file is ambiguous.');
  if (!/\.ya?ml$/u.test(entry.name)) return false;
  return entry.isFile() || entry.isSymbolicLink();
}
/** Streaming limit for chat discovery, including unrelated entries that readdir would allocate. */
function boundedWorkflowFiles(
  dir: string,
  owners: Map<string, string | undefined>,
  strict = false,
  countEntries?: (total: number) => void,
): string[] {
  const files: string[] = [];
  const stream = opendirSync(dir);
  try {
    for (let count = 0; ; count += 1) {
      const entry = stream.readSync();
      if (entry === null) {
        countEntries?.(count);
        return files;
      }
      if (count >= MAX_CATALOG_DIRECTORY_ENTRIES)
        throw new CliError('invalid_invocation', 'Too many workflow directory entries.');
      if (eligibleWorkflowFile(entry, owners, strict)) files.push(entry.name);
      if (files.length > MAX_CATALOG_FILES) return files;
    }
  } finally {
    stream.closeSync();
  }
}

/** Inspect authored MCP registration references through the same bounded catalog read. */
export function discoverMcpRegistrationReferences(
  opts: {
    readonly projectConfigDir: string;
    readonly cwd: string;
    readonly homeDir: string;
  },
  name: string,
): readonly string[] {
  const uses = (agent: AgentDefinition) =>
    agent.mcp_servers?.some((server) => 'ref' in server && server.ref === name) === true;
  const agents = discoverAgentDefinitions(opts).flatMap(({ entry, agent }) =>
    agent !== undefined && uses(agent) ? [entry.path] : [],
  );
  const workflows = scanCatalogDirectory({ ...opts, kind: 'workflows' });
  if (workflows === undefined) return agents;
  const referenceBudget = newScanBudget('agents');
  return [
    ...agents,
    ...workflows.names.flatMap((file) => {
      const path = join(workflows.dir, file);
      const text = readCatalogText(path, opts.cwd, workflows.root, workflows.budget, opts.homeDir);
      if (!text.ok) return [];
      try {
        const authored = parseWorkflow(text.yaml, { source: text.rel });
        const { definition } = resolveWorkflowAgents(authored, path, opts.homeDir, referenceBudget);
        return definition.workflow.agents?.some((entry) => !('$ref' in entry) && uses(entry))
          ? [text.rel]
          : [];
      } catch {
        return [];
      }
    }),
  ];
}

/** One agent file of the catalog: its entry, and the parsed definition when (and only when) the file is valid. */
export interface AgentCatalogItem {
  readonly entry: CatalogEntry;
  readonly agent: AgentDefinition | undefined;
}

/**
 * {@link discoverCatalog} for the agents catalog, keeping each valid file's parsed definition beside its entry (a read the Home's
 * agent browser needs: the entry carries only the slug and the name). It is the SAME hardened read, not a second one: the same
 * directory scan (containment, the file cap, the extension filter) and the same per-file read (admitted project artifact, within the
 * catalog root, a regular file, a size ceiling, an exact-identity open, the scan's byte budget) through {@link readCatalogText}, then the
 * strict core {@link parseAgent}. A file that fails any step is a `valid: false` entry with no definition, never a throw, and the
 * entries sort by slug exactly as {@link discoverCatalog} sorts them.
 */
export function discoverAgentDefinitions(opts: {
  readonly projectConfigDir: string;
  readonly cwd: string;
  readonly homeDir: string;
}): AgentCatalogItem[] {
  const scan = scanCatalogDirectory({ ...opts, kind: 'agents' });
  if (scan === undefined) return [];
  const items = scan.names.map((name) =>
    readAgentItem(join(scan.dir, name), opts.cwd, scan.root, scan.budget, opts.homeDir),
  );
  return items.sort((a, b) => byCodeUnit(a.entry.slug, b.entry.slug));
}

/**
 * The catalog directory a scan read: its path, its real root, the candidate file names (not yet opened, sorted by code unit so the
 * scan reads them in one order wherever the filesystem lists them) and the byte budget every file of THIS scan is charged to.
 */
interface CatalogScan {
  readonly dir: string;
  readonly root: string;
  readonly names: readonly string[];
  readonly budget: ScanBudget;
}

/** What one scan may still read and parse, kept per scan (never across scans) and handed to every file read of it. */
interface ScanBudget {
  readonly used: { readonly bytes: number; readonly tokens: number };
  /** When collecting names, recheck all source and reference identities before returning. */
  readonly checks: (() => boolean)[] | undefined;
  /** Charge `bytes` to the scan; `false` (and `false` for every later charge) when they would take it past {@link MAX_CATALOG_SCAN_BYTES}. */
  readonly charge: (bytes: number) => boolean;
  /** Charge `tokens` to the scan; `false` (and `false` for every later charge) when they would take it past {@link MAX_CATALOG_SCAN_TOKENS}. */
  readonly chargeTokens: (tokens: number) => boolean;
  /** `true` once a charge was refused: every later file is skipped without being touched. */
  readonly spent: () => boolean;
  /** The reason a skipped file carries (the budget that was spent first): fixed text, no authored content, naming the directory to thin out. */
  readonly reason: string;
}

function newScanBudget(kind: CatalogKind, checks?: (() => boolean)[]): ScanBudget {
  let bytes = 0;
  let tokens = 0;
  let why: string | undefined;
  const spend = (reason: string): false => {
    why ??= reason; // the first budget to run out names itself; later files carry that reason
    return false;
  };
  return {
    checks,
    get used() {
      return { bytes, tokens };
    },
    charge: (count) => {
      if (why !== undefined) return false;
      if (bytes + count > MAX_CATALOG_SCAN_BYTES) {
        return spend(
          `skipped: the catalog is larger than ${String(MAX_CATALOG_SCAN_BYTES / (1024 * 1024))} MiB; move some files out of .relavium/${kind}/`,
        );
      }
      bytes += count;
      return true;
    },
    chargeTokens: (count) => {
      if (why !== undefined) return false;
      if (tokens + count > MAX_CATALOG_SCAN_TOKENS) {
        return spend(
          `skipped: the catalog is too large to read safely; move some files out of .relavium/${kind}/`,
        );
      }
      tokens += count;
      return true;
    },
    spent: () => why !== undefined,
    get reason() {
      return why ?? '';
    },
  };
}

/**
 * The directory half of a catalog read, shared by {@link discoverCatalog} and {@link discoverAgentDefinitions}: contain the directory,
 * list its YAML files in code-unit order, refuse a directory over {@link MAX_CATALOG_FILES}, and start the scan's byte budget
 * ({@link MAX_CATALOG_SCAN_BYTES}): the one place every kind and both discovery functions pass through. `undefined` when the directory
 * does not exist.
 */
function scanCatalogDirectory(
  opts: {
    readonly projectConfigDir: string;
    readonly kind: CatalogKind;
    readonly homeDir: string;
  },
  proof?: WorkflowScanProof,
): CatalogScan | undefined {
  const dir = join(opts.projectConfigDir, opts.kind);
  assertProjectArtifactPath(dir, opts.homeDir);
  let names: readonly string[];
  let root: string;
  try {
    root = realpathSync.native(opts.projectConfigDir);
    const realDir = realpathSync.native(dir);
    if (!isWithinFsRoot(root, realDir)) throw new Error('outside catalog authority');
    names =
      proof !== undefined
        ? boundedWorkflowFiles(realDir, proof.owners, false, proof.countEntries)
        : readdirSync(realDir, { withFileTypes: true })
            // Include symlinks (a `.yaml` may be symlinked into the catalog) so `list` matches `run`, which
            // resolves a symlinked workflow path; a dangling/dir symlink simply fails the read → a flagged entry.
            .filter((d) => d.isFile() || d.isSymbolicLink())
            .map((d) => d.name)
            .filter((name) => name.endsWith('.yaml') || name.endsWith('.yml'));
  } catch (err) {
    if (errnoCode(err) === 'ENOENT') {
      return undefined; // no workflows/ (or agents/) directory — an empty catalog, not an error
    }
    throw new CliError('invalid_invocation', `could not read the ${opts.kind} catalog directory.`, {
      cause: err,
    });
  }

  if (names.length > MAX_CATALOG_FILES) {
    // Thrown HERE, outside the `try` above: that one files every failure as "could not read the catalog directory".
    throw new CliError(
      'invalid_invocation',
      `too many ${opts.kind === 'workflows' ? 'workflow' : 'agent'} files in the catalog (more than ${String(MAX_CATALOG_FILES)}); move some out of .relavium/${opts.kind}/ to list them.`,
    );
  }
  // The order the budget is spent in: a directory listing is in whatever order the filesystem keeps, which must not decide which files
  // are read and which are skipped. Sorted only after the count is known to be within the ceiling, so a runaway directory is refused, not sorted.
  return {
    dir,
    root,
    names: [...names].sort(byCodeUnit),
    budget: newScanBudget(opts.kind, proof?.checks),
  };
}

/**
 * Every id a NEW workflow file must not take in `<projectConfigDir>/workflows/` (MVP-A3): each workflow entry's
 * slug — a valid file's `workflow.id`, an invalid one's file stem — and each file's stem, and the same for the
 * agents catalog, because an id must be unique across both. The stem counts on its own because `relavium run <id>`
 * resolves a bare id by file name first, so a new `<id>.relavium.yaml` would shadow a file whose name is `<id>.yaml`
 * but whose `workflow.id` differs. Every value is also added lower-cased: ids are lower-case, and on a
 * case-insensitive filesystem `My-Id.yaml` is the same name as `my-id.yaml`. Throws the catalog's own error for an
 * unreadable or out-of-project directory.
 */
export function takenWorkflowIds(
  projectConfigDir: string,
  cwd: string,
  homeDir: string,
): ReadonlySet<string> {
  const taken = new Set<string>();
  for (const kind of ['workflows', 'agents'] as const) {
    for (const entry of discoverCatalog({ projectConfigDir, cwd, kind, homeDir })) {
      for (const id of [entry.slug, fileStem(basename(entry.path))]) {
        taken.add(id);
        taken.add(id.toLowerCase());
      }
    }
  }
  return taken;
}

/** A `valid: false` catalog entry whose slug falls back to the filename stem — the secret-free, path-free shape. */
function invalidEntry(path: string, rel: string, error: string): CatalogEntry {
  return {
    slug: fileStem(basename(path)),
    name: undefined,
    tags: [],
    path: rel,
    valid: false,
    error,
  };
}

/** UTF-8 that refuses malformed input instead of repairing it; `ignoreBOM` keeps a leading U+FEFF in the text, as `Buffer#toString` did. */
const STRICT_UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** The hardened read of one catalog file: its text, or the `valid: false` entry that says why it was not read. */
type CatalogText =
  | {
      readonly ok: true;
      readonly yaml: string;
      readonly rel: string;
      readonly canonical: string;
      readonly identity: string;
    }
  | { readonly ok: false; readonly entry: CatalogEntry };

function refused(path: string, rel: string, reason: string): CatalogText {
  return { ok: false, entry: invalidEntry(path, rel, reason) };
}

interface ReferenceDirectoryIdentity {
  readonly path: string;
  readonly dev: bigint;
  readonly ino: bigint;
}

function referenceDirectoryIdentity(path: string): ReferenceDirectoryIdentity {
  const info = lstatSync(path, { bigint: true });
  if (!info.isDirectory() || realpathSync.native(path) !== path)
    throw new Error('Reference directory changed.');
  return { path, dev: info.dev, ino: info.ino };
}

function sameReferenceDirectory(
  a: ReferenceDirectoryIdentity,
  b: ReferenceDirectoryIdentity,
): boolean {
  return a.path === b.path && a.dev === b.dev && a.ino === b.ino;
}

function referenceDirectoryMatches(expected: ReferenceDirectoryIdentity): boolean {
  try {
    return sameReferenceDirectory(referenceDirectoryIdentity(expected.path), expected);
  } catch {
    return false;
  }
}

/** Capture directory identities within the admitted root, then repeat the check around
 * a descriptor read. A changed directory or link is a refusal, never accepted content. */
function referenceDirectoryGuard(
  root: ReferenceDirectoryIdentity,
  target: string,
  shared?: Map<string, ReferenceDirectoryIdentity>,
): () => boolean {
  const directories: ReferenceDirectoryIdentity[] = [];
  let path = dirname(target);
  for (;;) {
    if (!isWithinFsRoot(root.path, path)) throw new Error('Reference directory is outside root.');
    const observed = referenceDirectoryIdentity(path);
    if (path === root.path) {
      if (!sameReferenceDirectory(observed, root)) throw new Error('Reference root changed.');
      directories.push(root);
      break;
    }
    directories.push(observed);
    const parent = dirname(path);
    if (parent === path) throw new Error('Reference root changed.');
    path = parent;
  }
  if (shared)
    for (const observed of directories) {
      const original = shared.get(observed.path);
      if (original && !sameReferenceDirectory(original, observed))
        throw new Error('Reference directory changed.');
      shared.set(observed.path, observed);
    }
  return () => directories.every(referenceDirectoryMatches);
}

function admittedCatalogArtifact(canonical: string, homeDir: string): boolean {
  try {
    assertProjectArtifactPath(canonical, homeDir);
    return true;
  } catch {
    return false;
  }
}

/**
 * The file half of a catalog read, shared by every kind and by {@link discoverAgentDefinitions}: admit the path (a project
 * artifact, inside the catalog root), require a regular file under the size ceiling, charge its size to the scan's byte budget, open its
 * canonical target by exact identity and read it in bounded chunks. Any fault is a refusal carrying a short, path-free reason, never a
 * throw.
 *
 * **The scan's byte budget is accounted HERE** ({@link ScanBudget}): every kind and both discovery functions read through this function,
 * so none can skip it. Once a file has crossed the budget every later file is refused before it is even resolved; the file that crosses
 * it is refused before it is opened, so it is never partly read. The scan's TOKEN budget is accounted here too, once the text is read:
 * the file that crosses it is refused unparsed.
 */
function readCatalogText(
  path: string,
  cwd: string,
  root: string,
  budget: ScanBudget,
  homeDir: string,
  exact?: {
    readonly kind: 'agent' | 'workflow';
    readonly root: ReferenceDirectoryIdentity;
    readonly directories?: Map<string, ReferenceDirectoryIdentity>;
    readonly bytes?: number;
  },
): CatalogText {
  const rel = sourceLabel(cwd, path);
  if (budget.spent()) return refused(path, rel, budget.reason);
  try {
    const canonical = realpathSync.native(path);
    if (!admittedCatalogArtifact(canonical, homeDir))
      return refused(path, rel, 'not an admitted project artifact; check global catalog links');
    if (!isWithinFsRoot(root, canonical)) return refused(path, rel, 'outside the project catalog');
    if (exact?.kind === 'workflow' && canonical !== path)
      return refused(path, rel, 'not the declared workflow file');
    if (exact?.kind === 'agent' && !allowedReferencePath(exact.root.path, canonical))
      return refused(path, rel, 'outside the admitted project catalog');
    const verifyDirectories =
      exact === undefined
        ? undefined
        : referenceDirectoryGuard(exact.root, canonical, exact.directories);
    const stats = statSync(canonical, { bigint: true });
    // statSync FOLLOWS a symlink, so a `.yaml` symlinked to a directory, FIFO, or character device (e.g.
    // /dev/zero) resolves here — and readFileSync on a FIFO/char-device BLOCKS INDEFINITELY (a local DoS via a
    // crafted symlink in the catalog dir). Reject anything that is not a regular file BEFORE reading; the size
    // check cannot guard it (a device reports stat.size 0, which passes).
    if (!stats.isFile() || (exact !== undefined && stats.nlink !== 1n)) {
      return refused(path, rel, 'not a regular file');
    }
    // The parser's authoritative cap is a CHARACTER count; `stat.size` is BYTES. UTF-8 encodes at most 4
    // bytes/char, so `chars * 4` is a byte ceiling that never false-rejects a within-limit file (a dense
    // multibyte file just under the char cap is not wrongly hidden) while still bailing before we slurp a
    // genuinely huge file into memory. The parser then re-applies the exact char cap.
    if (stats.size > BigInt(Math.min(MAX_SOURCE_CHARS * 4, exact?.bytes ?? Infinity))) {
      return refused(path, rel, 'exceeds the size limit');
    }
    // The file will be read: charge it. A file the checks above refused cost nothing, so only bytes that are really read count.
    if (!budget.charge(Number(stats.size))) return refused(path, rel, budget.reason);
    const read = readCatalogDescriptor(
      canonical,
      stats,
      budget,
      verifyDirectories,
      exact !== undefined,
      exact?.bytes,
    );
    if ('reason' in read) return refused(path, rel, read.reason);
    if (
      exact !== undefined &&
      (!referenceIdentityMatches(path, canonical, stats) || !verifyDirectories?.())
    )
      return refused(path, rel, 'file identity changed');
    // Composition brackets a complete synchronous catalog pass with the
    // same admitted directories. Keep per-file checks around the open and
    // the original file and path identity on every pass.
    budget.checks?.push(
      () =>
        referenceIdentityMatches(path, canonical, stats) &&
        (exact?.directories !== undefined || verifyDirectories?.() === true),
    );
    return { ok: true, yaml: read.yaml, rel, canonical, identity: `${stats.dev}:${stats.ino}` };
  } catch (err) {
    // Generic, path-free reason — never echo a raw fs `err.message` (it carries the absolute path) into the
    // catalog entry / `--json` `error` field (error-handling.md; same discipline as parseReason below).
    return refused(
      path,
      rel,
      errnoCode(err) === 'EACCES' ? 'permission denied' : 'could not read the file',
    );
  }
}

/** Contained aliases are allowed; open the canonical target without following a newly planted link. */
function readCatalogDescriptor(
  canonical: string,
  stats: BigIntStats,
  budget: ScanBudget,
  verifyDirectories: (() => boolean) | undefined,
  exact: boolean,
  bytes?: number,
): OpenedText {
  const fd = openSync(canonical, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (verifyDirectories !== undefined && !verifyDirectories())
      return { reason: 'reference directory changed' };
    const read = readOpenedText(fd, stats, budget, exact, bytes);
    if (verifyDirectories !== undefined && !verifyDirectories())
      return { reason: 'reference directory changed' };
    return read;
  } finally {
    closeSync(fd);
  }
}
function referenceIdentityMatches(path: string, canonical: string, stats: BigIntStats): boolean {
  const final = lstatSync(canonical, { bigint: true });
  return (
    realpathSync.native(path) === canonical &&
    final.isFile() &&
    final.nlink === 1n &&
    final.dev === stats.dev &&
    final.ino === stats.ino &&
    final.mtimeNs === stats.mtimeNs &&
    final.ctimeNs === stats.ctimeNs &&
    final.size === stats.size
  );
}

/** What reading one opened catalog file yields: its text, or the short, path-free reason it was refused. */
type OpenedText = { readonly yaml: string } | { readonly reason: string };

/**
 * The bytes of one open file, read in bounded chunks: its buffers and their total length, or `undefined` when the file is longer than
 * `maxBytes` (it may have grown since its `stat`, so the ceiling is enforced on what is really read, one byte past it at most).
 */
function readBounded(
  fd: number,
  maxBytes: number,
): { readonly chunks: readonly Buffer[]; readonly total: number } | undefined {
  const chunks: Buffer[] = [];
  let total = 0;
  for (;;) {
    const buffer = Buffer.alloc(Math.min(64 * 1024, maxBytes + 1 - total));
    const count = readSync(fd, buffer, 0, buffer.length, null);
    if (count === 0) return { chunks, total };
    total += count;
    if (total > maxBytes) return undefined;
    chunks.push(buffer.subarray(0, count));
  }
}

/**
 * The second half of {@link readCatalogText}: with the file open, check it is still the file that was admitted, read it within the
 * ceiling, charge what it grew by and its tokens to the scan, and decode it strictly. It never throws a refusal: a fault of the
 * system's own (a failed read) propagates to the caller's catch, which says nothing about the file.
 */
function readOpenedText(
  fd: number,
  stats: { readonly dev: bigint; readonly ino: bigint; readonly size: bigint },
  budget: ScanBudget,
  requireSingleLink = false,
  bytes = MAX_SOURCE_CHARS * 4,
): OpenedText {
  // Exact bigint identities: Windows has no O_NOFOLLOW, so this is its only swap guard, and its
  // 64-bit file IDs exceed a Number's precision.
  const opened = fstatSync(fd, { bigint: true });
  if (!opened.isFile() || opened.dev !== stats.dev || opened.ino !== stats.ino) {
    return { reason: 'not the admitted regular file' };
  }
  if (requireSingleLink && opened.nlink !== 1n) {
    return { reason: 'not the admitted regular file' };
  }
  const read = readBounded(fd, Math.min(bytes, MAX_SOURCE_CHARS * 4));
  if (read === undefined) return { reason: 'exceeds the size limit' };
  if (requireSingleLink) {
    const after = fstatSync(fd, { bigint: true });
    if (
      after.nlink !== 1n ||
      after.size !== opened.size ||
      after.mtimeNs !== opened.mtimeNs ||
      after.ctimeNs !== opened.ctimeNs ||
      read.total !== Number(opened.size)
    )
      return { reason: 'file changed while reading' };
  }
  // A file that grew after its `stat` was charged for its old size: the bytes read beyond it are charged now, so the budget follows
  // what was really read. (Past the budget the file is refused, as a file that did not fit is.)
  const grown = read.total - Number(stats.size);
  if (grown > 0 && !budget.charge(grown)) return { reason: budget.reason };
  let yaml: string;
  try {
    yaml = STRICT_UTF8.decode(Buffer.concat(read.chunks, read.total));
  } catch {
    // A lenient decode turns each malformed sequence into U+FFFD: the entry would list as VALID, and the Home would bind and run an
    // agent whose prompt is no longer the one in the file (review P05-2; the authoring read refuses the same bytes).
    return { reason: 'not valid UTF-8' };
  }
  // What the PARSER will spend follows the nodes, not the bytes (see MAX_CATALOG_SCAN_TOKENS): a file over the per-file budget is
  // refused here, unparsed and uncharged; any other is charged to the scan before it is parsed, so a scan of files each just under
  // the per-file budget stops after the few that fit instead of costing eight times one.
  const tokens = countYamlTokens(yaml, MAX_YAML_TOKENS);
  if (tokens > MAX_YAML_TOKENS) return { reason: 'too large to read safely' };
  if (!budget.chargeTokens(tokens)) return { reason: budget.reason };
  return { yaml };
}

/** Read + parse one catalog file into an entry; any read/parse fault becomes a `valid: false` entry. */
function readEntry(
  path: string,
  cwd: string,
  kind: CatalogKind,
  root: string,
  budget: ScanBudget,
  homeDir: string,
): CatalogEntry {
  if (kind === 'agents') return readAgentItem(path, cwd, root, budget, homeDir).entry;
  const text = readCatalogText(path, cwd, root, budget, homeDir);
  if (!text.ok) return text.entry;
  try {
    const def = parseWorkflow(text.yaml, { source: text.rel });
    return {
      slug: def.workflow.id,
      name: def.workflow.name,
      tags: def.workflow.tags ?? [],
      nodeCount: def.workflow.nodes.length,
      path: text.rel,
      valid: true,
    };
  } catch (err) {
    return invalidEntry(path, text.rel, parseReason(err));
  }
}

/** Read + parse one agent file: the entry `discoverCatalog` lists, and the definition it parsed (absent when the file is refused). */
function readAgentItem(
  path: string,
  cwd: string,
  root: string,
  budget: ScanBudget,
  homeDir: string,
): AgentCatalogItem {
  const text = readCatalogText(path, cwd, root, budget, homeDir);
  if (!text.ok) return { entry: text.entry, agent: undefined };
  try {
    const agent = parseAgent(text.yaml, { source: text.rel });
    return {
      entry: { slug: agent.id, name: agent.name, tags: [], path: text.rel, valid: true },
      agent,
    };
  } catch (err) {
    return { entry: invalidEntry(path, text.rel, parseReason(err)), agent: undefined };
  }
}

/** What {@link readAgentFile} says: the parsed definition, or which of the two ways the file was not taken (never a path, never a message). */
export type AgentFileRead =
  | { readonly kind: 'read'; readonly agent: AgentDefinition }
  /** The hardened read did not admit the file: gone, outside the catalog (a link out of the project), not a regular file, too large, unreadable. */
  | { readonly kind: 'refused' }
  /** The file was read, and it does not parse as an agent. */
  | { readonly kind: 'invalid' };

/**
 * The hardened read of ONE agent file the catalog listed, for a caller that binds what it reads (the Home's `c` on an agent's page). It is
 * {@link discoverAgentDefinitions}' own per-file read, not another: the same {@link readCatalogText} (admitted project artifact, inside
 * the `agents/` directory's real path, a regular file, a size ceiling, an open by canonical path with no final-link following and no blocking, an exact
 * device and inode identity) and then the same strict {@link parseAgent}, so a file swapped for a link out of the project, or for a FIFO,
 * is refused here as it is in a listing. `path` is the file's ABSOLUTE path, and the text it reads is the only read: the caller binds the
 * definition this returns and never reads the file again.
 */
export function readAgentFile(opts: {
  readonly path: string;
  readonly cwd: string;
  readonly projectConfigDir: string;
  readonly homeDir: string;
}): AgentFileRead {
  // The root is the AGENTS directory's real path, not the project configuration directory's: a file elsewhere under `.relavium/` (the
  // workflows, a note, a copy) is not an agent the catalog listed, and a directory `agents` that is itself a link out of the project must
  // not move the root with it, so it has to be within the configuration directory too (the scan's own rule, `scanCatalogDirectory`).
  let root: string;
  try {
    const configRoot = realpathSync.native(opts.projectConfigDir);
    root = realpathSync.native(join(opts.projectConfigDir, 'agents'));
    if (!isWithinFsRoot(configRoot, root)) return { kind: 'refused' };
  } catch {
    return { kind: 'refused' };
  }
  const text = readCatalogText(opts.path, opts.cwd, root, newScanBudget('agents'), opts.homeDir);
  if (!text.ok) return { kind: 'refused' };
  try {
    return { kind: 'read', agent: parseAgent(text.yaml, { source: text.rel }) };
  } catch {
    return { kind: 'invalid' };
  }
}

/**
 * A short, secret-free reason from a typed parse error. Only the contract-guaranteed parse errors surface
 * their `.message` ({@link AgentParseError} + every {@link WorkflowParseError} subclass are field-named and
 * secret-free by construction — including `WorkflowSecretLeakError`, whose message names a *taint path* like
 * `inputs.api_key`, never a resolved value). Any OTHER thrown value (a future wrapper, an unexpected fault)
 * gets a generic reason — its `.message` is never echoed into the catalog entry / `--json` `error` field.
 */
function parseReason(err: unknown): string {
  if (err instanceof AgentParseError || err instanceof WorkflowParseError) {
    return err.message;
  }
  return 'could not parse the file';
}

/** The `errno` code of a Node fs error (`ENOENT`, `EACCES`, …), or `undefined` if it is not one. */
function errnoCode(err: unknown): string | undefined {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const code: unknown = err.code;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}

/** Only the project's actual agent catalog is an exception to the host-owned .relavium floor. */
function allowedReferencePath(root: string, target: string): boolean {
  if (!isWithinFsRoot(root, target) || !/\.agent\.ya?ml$/u.test(target)) return false;
  if (!isProtectedPath(target)) return true;
  const agents = join(root, '.relavium', 'agents');
  return isWithinFsRoot(agents, target) && !isProtectedPath(join(root, relative(agents, target)));
}

export interface ResolvedWorkflowAgents {
  readonly definition: WorkflowDefinition;
  /** A digest of ordered reference identities and exactly the source text each parse consumed. */
  readonly referenceDigest?: string | undefined;
}

function refuseReference(message: string): never {
  throw new CliError('invalid_invocation', `workflow.agents: ${message}`);
}
function canonicalReferencePath(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return refuseReference('a referenced agent or its directory could not be resolved.');
  }
}
function referenceRoot(
  sourcePath: string,
  homeDir: string,
): { sourceDirectory: string; root: ReferenceDirectoryIdentity } {
  const sourceDirectory = canonicalReferencePath(dirname(sourcePath));
  const canonical = canonicalReferencePath(sourcePath);
  const expected = join(sourceDirectory, basename(sourcePath));
  if (!isOwnWorkflowFile(expected, canonical))
    refuseReference('a workflow with references must be read from its own file, not a file alias.');
  const work = resolveWorkRoot(sourceDirectory, homeDir);
  if (work.via === 'none') refuseReference('external agent references require a project root.');
  const root = canonicalReferencePath(work.root);
  assertProjectArtifactPath(root, homeDir);
  try {
    return { sourceDirectory, root: referenceDirectoryIdentity(root) };
  } catch {
    return refuseReference('the project root changed or is unavailable.');
  }
}

/** Windows may return the on-disk spelling for a case-only path difference. Admit that
 * spelling only for the same regular file, not a link or a different alias. */
function isOwnWorkflowFile(expected: string, canonical: string): boolean {
  if (
    expected !== canonical &&
    (process.platform !== 'win32' || expected.toLowerCase() !== canonical.toLowerCase())
  )
    return false;
  try {
    const lexical = lstatSync(expected, { bigint: true });
    const physical = lstatSync(canonical, { bigint: true });
    return (
      lexical.isFile() &&
      physical.isFile() &&
      lexical.dev === physical.dev &&
      lexical.ino === physical.ino
    );
  } catch {
    return false;
  }
}

interface ReferencePreparation {
  readonly sourceDirectory: string;
  readonly root: ReferenceDirectoryIdentity;
  readonly budget: ScanBudget;
  readonly homeDir: string;
  readonly seenFiles: Set<string>;
  readonly digest: Hash;
}
function parseReferencedAgent(yaml: string, field: string): AgentDefinition {
  try {
    return parseAgent(yaml, { source: field });
  } catch (error) {
    if (error instanceof AgentParseError)
      throw new CliError('invalid_invocation', error.message, { cause: error });
    throw error;
  }
}
function resolveExternalAgent(
  reference: string,
  index: number,
  context: ReferencePreparation,
): AgentDefinition {
  const { sourceDirectory, root, budget, homeDir, seenFiles, digest } = context;
  const field = `reference ${index + 1}`;
  if (reference.length > 4096 || win32.isAbsolute(reference) || /[\\:\p{Cc}]/u.test(reference))
    refuseReference(`${field} must be a relative agent YAML path.`);
  const path = resolve(sourceDirectory, reference);
  if (!allowedReferencePath(root.path, path))
    refuseReference(`${field} is outside the admitted agent paths.`);
  const canonical = canonicalReferencePath(path);
  if (seenFiles.has(canonical)) refuseReference(`${field} names an agent already referenced.`);
  const text = readCatalogText(path, root.path, root.path, budget, homeDir, {
    kind: 'agent',
    root,
  });
  if (!text.ok)
    refuseReference(`${field} could not be admitted within the project and reference budgets.`);
  if (seenFiles.has(text.canonical)) refuseReference(`${field} names an agent already referenced.`);
  seenFiles.add(text.canonical);
  const resolved = parseReferencedAgent(text.yaml, field);
  digest.update(JSON.stringify([index, text.canonical, text.identity, text.yaml]));
  return resolved;
}

/**
 * Host-owned admission of explicitly referenced files. Reads share the catalog's checked
 * descriptor and its cumulative byte/token budgets. The effective graph owns the resolved
 * values, so a run or relocated artifact has no dependency on later file reads.
 */
export function resolveWorkflowAgents(
  definition: WorkflowDefinition,
  sourcePath: string,
  homeDir: string,
  budget = newScanBudget('agents'),
): ResolvedWorkflowAgents {
  if (definition.workflow.nodes.some((node) => node.type === 'subworkflow'))
    throw new CliError(
      'invalid_invocation',
      'Review the entire project workflow tree before resolving any references.',
    );
  const entries = definition.workflow.agents ?? [];
  const refs = entries.filter((agent) => '$ref' in agent);
  if (refs.length === 0) return { definition };
  if (refs.length > 64) refuseReference('too many external agent references (maximum 64).');
  const { sourceDirectory, root } = referenceRoot(sourcePath, homeDir);
  const ids = new Set<string>();
  const seenFiles = new Set<string>();
  const digest = createHash('sha256').update('relavium-workflow-references-v1\0');
  const agents: AgentDefinition[] = [];
  for (const [index, agent] of entries.entries()) {
    const resolvedAgent =
      '$ref' in agent
        ? resolveExternalAgent(agent.$ref, index, {
            sourceDirectory,
            root,
            budget,
            homeDir,
            seenFiles,
            digest,
          })
        : agent;
    if (ids.has(resolvedAgent.id)) refuseReference('duplicate resolved agent id.');
    ids.add(resolvedAgent.id);
    agents.push(resolvedAgent);
  }
  if (!referenceDirectoryMatches(root))
    refuseReference('the project root changed or is unavailable.');
  return {
    definition: { ...definition, workflow: { ...definition.workflow, agents } },
    referenceDigest: digest.digest('hex'),
  };
}

/** A single project and read budget for an authored invocation tree.
 * Exact reads use the same descriptor, identity and directory guards as
 * catalog publication. A graph never expands a reference outside this root. */
export function openCompositionCatalog(
  cwd: string,
  homeDir: string,
  scope: 'composition' | 'procedure' = 'composition',
) {
  const refuse = (): never => {
    throw new CliError(
      'invalid_invocation',
      'Check the project workflow files, references and unique catalog IDs.',
    );
  };
  // A procedure is published to the nearest project inside the work
  // root. Its examples must follow that project even inside a Git tree.
  const resolveRoot = () => {
    const work = resolveWorkRoot(cwd, homeDir);
    if (work.via === 'none') return refuse();
    if (scope === 'composition') return work.root;
    const project = realpathSync.native(dirname(resolveProjectDirectory(cwd, homeDir)));
    if (!isWithinFsRoot(work.root, project) || !isWithinFsRoot(project, work.cwd)) return refuse();
    return project;
  };
  const root = referenceDirectoryIdentity(resolveRoot());
  assertProjectArtifactPath(root.path, homeDir);
  const checks: (() => boolean)[] = [];
  const budget = newScanBudget('workflows', checks);
  const directories = new Map<string, ReferenceDirectoryIdentity>();
  const currentDirectories = () => {
    for (const directory of directories.values())
      if (!referenceDirectoryMatches(directory)) return false;
    return true;
  };
  const directory = join(root.path, '.relavium', 'workflows');
  let ids: Map<string, string> | undefined;
  function read(path: string, kind: 'agent' | 'workflow', bytes: number, limit = budget) {
    if (!Number.isSafeInteger(bytes) || bytes <= 0 || !isWithinFsRoot(root.path, path))
      return refuse();
    if (
      kind === 'agent'
        ? !allowedReferencePath(root.path, path)
        : isProtectedPath(path) &&
          !(
            isWithinFsRoot(directory, path) &&
            !isProtectedPath(join(root.path, relative(directory, path)))
          )
    )
      return refuse();
    const text = readCatalogText(path, root.path, root.path, limit, homeDir, {
      kind,
      root,
      bytes,
      directories,
    });
    if (!text.ok || path !== text.canonical) return refuse();
    return {
      identity: text.identity,
      location: text.canonical,
      text: text.yaml,
      origin: 'operator-project' as const,
    };
  }
  function workflowIndex() {
    if (!ids) {
      const catalog = referenceDirectoryIdentity(directory);
      const before = lstatSync(directory, { bigint: true });
      checks.push(
        () =>
          referenceDirectoryMatches(catalog) &&
          lstatSync(directory, { bigint: true }).ctimeNs === before.ctimeNs,
      );
      const owners = new Map<string, string | undefined>();
      const names = boundedWorkflowFiles(directory, owners, true);
      if (names.length > MAX_CATALOG_FILES) return refuse();
      const index = new Map<string, string>();
      const scan = newScanBudget('workflows', checks);
      for (const name of names) {
        const path = join(directory, name);
        const file = read(path, 'workflow', MAX_SOURCE_CHARS * 4, scan);
        const slug = parseWorkflow(file.text).workflow.id;
        if (index.has(slug)) return refuse();
        claimWorkflowName(owners, slug, name);
        index.set(slug, path);
      }
      for (const [slug, path] of index) if (owners.get(slug) !== basename(path)) return refuse();
      ids = index;
    }
    return ids;
  }
  function lookup(id: string) {
    return workflowIndex().get(id) ?? refuse();
  }
  return {
    read,
    lookup,
    hasWorkflow: (id: string) => workflowIndex().has(id),
    root: root.path,
    current: () => {
      try {
        return (
          resolveRoot() === root.path &&
          referenceDirectoryMatches(root) &&
          currentDirectories() &&
          checks.every((check) => check()) &&
          currentDirectories()
        );
      } catch {
        return false;
      }
    },
  };
}
