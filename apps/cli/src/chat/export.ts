import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import {
  ADMISSION_CEILINGS,
  MAX_SOURCE_CHARS,
  parseWorkflow,
  readSessionExportMarker,
  serializeWorkflow,
  SessionExportOriginError,
  sessionToWorkflow,
  type WorkflowDefinition,
} from '@relavium/core';
import type { AgentSessionRecord, SessionMessage } from '@relavium/shared';

import type { SessionExportPort } from '../popups/report-port.js';
import {
  assertExportLabel,
  authorizeExport,
  changedSource,
  checkExport,
  loadExportSource,
  type ExportOwner,
  type ExportSource,
} from './export-ownership.js';

import { confineToProjectConfig, isWindowsDeviceName } from '../authoring/authoring.js';
import { CliError } from '../process/errors.js';
import { canonicalProjectPath } from '../config/paths.js';
import { assertProjectArtifactPath, resolveProjectDirectory } from '../config/project-directory.js';
import {
  mkdirForStorage,
  replaceFileForStorage,
  StorageTargetChangedError,
  storageFileIdentity,
  type StorageFileIdentity,
  writeFileForStorage,
  storageBoundaryError,
} from '../process/owned-storage.js';
import { pinnedDirectoryGuard, type DirectoryGuard } from '../process/forced-write.js';
import { sourceLabel } from '../process/source-label.js';
import { legacyExportCatalog } from '../workflows/catalog.js';
import { changedExport, exportCatalog } from './export-catalog.js';

/**
 * Session → workflow export (2.P / [ADR-0026](../../../../docs/decisions/0026-session-export-to-workflow.md)) —
 * the shared core driving both the `relavium chat-export <sessionId>` command and the in-REPL `/export` slash
 * command. It loads a persisted session, maps it to a `.relavium.yaml` **scaffold** (a linear chain of `agent`
 * nodes + the full transcript under `metadata.relaviumExport`) via the engine's `sessionToWorkflow` (1.Z) +
 * deterministic `serializeWorkflow`, and writes the file. It locks a still-undecided export seed before publication (ADR-0243).
 * It does NOT mark the session row (that is a caller policy — the command marks it `exported`; the live
 * `/export` does not, since a subsequent turn's persist would clobber the marker). Provider credentials are
 * not resolved for this export. The persisted transcript and frozen `agentSnapshot` can still contain
 * sensitive user/assistant text, `@`-attached files, `!`-shell output and authored literals; those strings
 * are retained for the author to review before commit. Strict session loading refuses legacy raw model-tool
 * payloads and provider signatures. This scaffold does not reproduce conversational memory: compaction
 * summaries, trimming and omitted context may not transfer into its executable nodes.
 */

/** What every export says the scaffold is and what to review before committing it: written once, for the notice and the popup. */
const SESSION_EXPORT_REVIEW =
  'exported workflow is a scaffold; conversation context is not reproduced. Compaction summaries, trimming and omitted context may not transfer. Direct worker evidence is omitted. Replies or summaries can still quote it. Review retained user/assistant text, @-attached files, !-shell output and authored agent literals before committing. Historical agent snapshots may require edits to pass current validation before running.';

/** Fixed, value-free successful-export notice: interactive transcript or plain/JSON stderr. */
export const SESSION_EXPORT_REVIEW_NOTICE = `note: ${SESSION_EXPORT_REVIEW}\n`;

/** Full review for the session preview. */
export const SESSION_EXPORT_REVIEW_SENTENCE = `${SESSION_EXPORT_REVIEW.charAt(0).toUpperCase()}${SESSION_EXPORT_REVIEW.slice(1)}`;

// Leave room for the longest destination and the access warning at 80 columns.
export const SESSION_EXPORT_REVIEW_CARD =
  'Scaffold. Context and summaries may be lost. Worker evidence is omitted but quotes can remain. Check chat, @ files, ! output, agent text and old snapshots before use.';

export interface ExportSessionOptions extends ExportOwner {
  /** The base dir a relative `outPath` (or the default `<sessionId>.relavium.yaml`) resolves against — the launch cwd. */
  readonly cwd: string;
  /** The operator home the path rules read, handed in by the caller (the command's resolved one): nothing falls back to the process's own. */
  readonly homeDir: string;
  /**
   * `--out <path>` override (absolute, or relative to {@link cwd}); the default is `<sessionId>.relavium.yaml`
   * in cwd — keyed on the UNIQUE session id, not the (possibly shared/absent) title, so two sessions never
   * collide on one path (which `force` would otherwise silently clobber).
   */
  readonly outPath?: string;
  /** Overwrite an existing file at the target path; without it an existing file is a clean exit-2 fault. */
  readonly force: boolean;
}

export interface ExportResult {
  /** The absolute path the scaffold was written to. */
  readonly path: string;
  /** The scaffold workflow id (a deterministic kebab slug of the session title). */
  readonly workflowId: string;
  /** The next session `sequenceNumber` past the transcript — the `session:exported` event's seq. */
  readonly sequenceNumber: number;
  /** The loaded session record, so a caller can mark it `exported` without a second load. */
  readonly record: AgentSessionRecord;
}

/**
 * Load a persisted session and write its `.relavium.yaml` scaffold. An unknown `sessionId` is a clean exit-2
 * invocation fault; an existing target file without `force` is exit 2 (never a silent overwrite). Returns the
 * written path + the loaded record (for an optional row-marking by the caller).
 */
export function exportSession(
  opts: ExportSessionOptions,
): ExportResult & { readonly source: ExportSource } {
  if (
    opts.outPath === undefined &&
    (!/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/u.test(opts.sessionId) ||
      isWindowsDeviceName(opts.sessionId.split('.')[0]?.toLowerCase() ?? ''))
  )
    throw new CliError('invalid_invocation', 'The session ID is not a safe export name.');
  assertExportLabel(opts.sessionId);
  // Default the filename to the UNIQUE session id (collision-free), not `workflow.id` (the title-slug, which
  // two untitled sessions share) — the in-file `workflow.id` stays the human-renameable title-slug.
  const path =
    opts.outPath === undefined
      ? join(opts.cwd, `${opts.sessionId}.relavium.yaml`)
      : resolve(opts.cwd, opts.outPath);
  if (opts.outPath === undefined) {
    assertProjectArtifactPath(opts.cwd, opts.homeDir);
    assertProjectArtifactPath(path, opts.homeDir);
  }
  const loaded = loadExportSource(opts);
  const definition = exportScaffold(loaded);
  const label = sourceLabel(opts.cwd, path);
  const yaml = serializeWorkflow(definition);
  if (!opts.force && occupied(path))
    throw new CliError('invalid_invocation', `${label} already exists — pass --force to overwrite`);
  const source = authorizeExport(opts, loaded.source);
  if (writeScaffold(path, yaml, opts.force, label, () => checkExport(opts, source)) === 'exists') {
    throw new CliError('invalid_invocation', `${label} already exists — pass --force to overwrite`);
  }
  return { ...exportResult(path, definition, loaded), source };
}

export interface ExportToProjectOptions extends ExportOwner {
  /** The launch cwd — the base for display labels, and for `.relavium/` when there is no project. */
  readonly cwd: string;
  /** The operator home the path rules read, handed in by the caller (the session's resolved one): nothing falls back to the process's own. */
  readonly homeDir: string;
  /** The discovered `.relavium/` directory; absent ⇒ `<cwd>/.relavium`, created by the write. */
  readonly projectConfigDir: string | undefined;
}

/** How many `-N` ids are tried before the export refuses rather than search on. */
const MAX_EXPORT_ID_ATTEMPTS = 100;

/**
 * The kebab grammar of `workflow.id`. Restated rather than imported because `@relavium/shared` keeps its schema
 * primitives internal; here it is a file-name guard, so a mismatch can only refuse, never widen.
 */
const WORKFLOW_ID_GRAMMAR = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

/**
 * The in-REPL `/export` (MVP-A3): write the scaffold where workflows live,
 * `<project>/.relavium/workflows/<id>.relavium.yaml`, with the session title's slug as the id, so
 * `relavium run <id>` finds it — never a UUID-named file in the working directory.
 *
 * It never overwrites another workflow. The id is the first of `<slug>`, `<slug>-2`, … that no catalog entry or
 * file stem already holds ({@link exportCatalog}). A flushed temporary file is published by exclusive hard link.
 * The chosen id is written into the file as `workflow.id`.
 *
 * The one overwrite is this session's OWN earlier export, recognized from the file itself rather than from
 * memory: a candidate file whose `metadata.relaviumExport` names this session ({@link ownExport}). So a second
 * `/export` updates the scaffold in place across a `/models` reseat, a `chat-resume` or a Home reopen, and a file
 * that merely sits at an old export's path — the scaffold renamed away and another workflow put there — is never
 * mistaken for it. The rewrite is atomic, and it replaces only the file it recognized: one changed or replaced
 * after the check is left alone. The plain path can try other candidates. A reviewed export is bound to
 * the exact target shown in the popup and requires a new preview on change.
 *
 * The write is PINNED to the directory the confinement computed: every file operation names the canonical
 * `workflows` directory (`confineToProjectConfig`), not the project's spelling of it, and a guard refuses the write once that
 * directory stops resolving to itself (a link put in its place after the catalog scan). The pin narrows a swap of the directory's
 * name and, after placement, reports what got through (the file may have gone to another directory); it does not close it, as a true
 * pin needs `openat` and `renameat`, which Node lacks (see `forced-write.ts`). The path the result and the labels name stays the
 * project's own spelling.
 */
export function exportSessionToProject(
  opts: ExportToProjectOptions,
  shown?: ExportView,
): ExportResult {
  const review = shown === undefined ? undefined : reviewedWrites.get(shown);
  if (shown !== undefined) {
    reviewedWrites.delete(shown);
    if (!review) throw changedExport();
  }
  let release = opts.claimSessionWriter?.(opts.sessionId);
  try {
    if (opts.ownsWriter?.() === false) throw changedSource();
    const ownsWriter = release === undefined ? opts.ownsWriter : () => release !== undefined;
    return publishProjectExport({ ...opts, ownsWriter }, review);
  } finally {
    release?.();
    release = undefined;
  }
}

function publishProjectExport(
  opts: ExportToProjectOptions,
  review: ReturnType<typeof reviewWrite> | undefined,
  retry?: { readonly source: ExportSource; readonly realDir: string },
): ExportResult {
  const plan = planProjectExport(opts);
  const { dir, realDir, scaffold, loaded, taken, base } = plan;
  // A legacy export cannot silently move on to a second file, even from a script.
  const ticket =
    review ??
    (loaded.source.seed === 'legacy' || retry ? reviewWrite(plan, opts.sessionId) : undefined);
  if (
    retry &&
    (retry.realDir !== realDir ||
      !isDeepStrictEqual(retry.source, loaded.source) ||
      ticket?.identity)
  )
    throw changedExport();
  if (review && !isDeepStrictEqual(review, reviewWrite(plan, opts.sessionId)))
    throw changedExport();
  const candidates = ticket ? [ticket.workflowId] : plan.candidates;
  let published: ExportSource | undefined;
  const authorize = () => {
    published ??= authorizeExport(opts, loaded.source);
  };
  const pinned = pinnedDirectoryGuard(realDir);
  const guard = (target?: string) => {
    pinned();
    if (ticket) checkDirectories(ticket, plan);
    if (published) checkExport(opts, published);
    plan.legacy?.verify(target);
    plan.fixed?.verify(target);
  };
  guard();
  const ownedId = () => {
    if (!ticket) return findOwnedExport(plan, opts.sessionId)?.workflowId;
    return ticket.identity ? ticket.workflowId : undefined;
  };
  const selected = ownedId();
  if (selected !== undefined) return replaceOwned(selected);
  return createProjectExport();
  function replaceOwned(id: string): ExportResult {
    const path = join(dir, `${id}.relavium.yaml`);
    const real = join(realDir, `${id}.relavium.yaml`);
    const own = ownExport(real, opts.sessionId);
    if (!own || (ticket && !isDeepStrictEqual(ticket.identity, own.identity)))
      throw changedExport();
    assertExportLabel(id);
    const definition = withWorkflowId(scaffold, id);
    assertProjectArtifactPath(path, opts.homeDir);
    const yaml = projectYaml(plan, definition);
    authorize();
    try {
      replaceFileForStorage(real, yaml, own.mode, own.identity, {
        gid: own.gid,
        guard: () => guard(id + '.relavium.yaml'),
      });
    } catch (err) {
      // Only a script may replan once after a replacement conflict.
      // Recheck the new occupant's claims before trying a new file.
      if (!(err instanceof StorageTargetChangedError)) throw storageBoundaryError(err);
      if (ticket || !published) throw changedExport();
      return publishProjectExport(opts, undefined, { source: published, realDir });
    }
    return exportResult(path, definition, loaded);
  }
  function createProjectExport(): ExportResult {
    for (const id of candidates) {
      if (taken.has(id) || isWindowsDeviceName(id)) continue;
      const path = join(dir, `${id}.relavium.yaml`);
      assertExportLabel(id);
      const definition = withWorkflowId(scaffold, id);
      const label = sourceLabel(opts.cwd, path);
      assertProjectArtifactPath(path, opts.homeDir);
      const real = join(realDir, `${id}.relavium.yaml`);
      if (occupied(real)) continue;
      const yaml = projectYaml(plan, definition);
      authorize();
      if (
        writeScaffold(real, yaml, false, label, () => guard(id + '.relavium.yaml')) === 'written'
      ) {
        return exportResult(path, definition, loaded);
      }
    }
    if (ticket) throw changedExport();
    throw noFreeWorkflowId(base);
  }
}

/** The refusal when every id near `base` is taken: the write and its preview say it in the same words. */
function noFreeWorkflowId(base: string): CliError {
  return new CliError(
    'invalid_invocation',
    `no free workflow id near '${base}' in the project's workflows/ — rename or move some of those workflow files, then run /export again`,
  );
}

/** What a project export decides before it writes: where, from which scaffold, and which ids are already taken. */
interface ProjectExportPlan {
  /** The `.relavium/` directory the export goes under (absent ⇒ the working directory's, created by the write). */
  readonly root: string;
  /** `<root>/workflows`, as the project spells it: the path the result and the labels name. */
  readonly dir: string;
  /** The canonical `workflows` directory every file operation names. */
  readonly realDir: string;
  readonly scaffold: WorkflowDefinition;
  readonly loaded: ReturnType<typeof loadExportSource>;
  readonly legacy: ReturnType<typeof legacyExportCatalog> | undefined;
  readonly fixed: ReturnType<typeof exportCatalog> | undefined;
  readonly base: string;
  /** `<base>`, `<base>-2`, …, in the order they are tried. */
  readonly candidates: readonly string[];
  /** The ids a catalog entry or a file stem already holds. */
  readonly taken: ReadonlySet<string>;
}

/**
 * Everything {@link exportSessionToProject} works out before it writes, in the same order and with the same refusals: the directories, the
 * session and its scaffold, the ids to try and the ids taken. Shared with {@link prepareSessionExport}, so the preview and the write cannot
 * decide differently from the same disk.
 */
function planProjectExport(opts: ExportToProjectOptions): ProjectExportPlan {
  const root = resolveProjectDirectory(opts.cwd, opts.homeDir, opts.projectConfigDir);
  const dir = join(root, 'workflows');
  assertProjectArtifactPath(dir, opts.homeDir);
  const loaded = loadExportSource(opts, opts.cwd);
  const realRoot = canonicalProjectPath(root);
  // A lexical alias can have a different ancestor project from the
  // saved canonical workspace, despite resolving to the same directory.
  if (
    !realRoot ||
    canonicalProjectPath(resolveProjectDirectory(opts.cwd, opts.homeDir)) !== realRoot ||
    canonicalProjectPath(resolveProjectDirectory(loaded.source.workingDir, opts.homeDir)) !==
      realRoot
  )
    throw changedSource();
  if (loaded.source.seed === 'fixed' && loaded.session.title !== undefined)
    assertExportLabel(loaded.session.title, 'fixed-title');
  const scaffold = exportScaffold(loaded);
  const base = scaffold.workflow.id;
  assertExportLabel(base);
  const candidates = Array.from({ length: MAX_EXPORT_ID_ATTEMPTS }, (_, index) =>
    index === 0 ? base : `${base}-${String(index + 1)}`,
  );
  // The id becomes a file name: refuse anything that is not a kebab id, whatever the scaffold produced.
  if (!WORKFLOW_ID_GRAMMAR.test(base)) {
    throw new CliError('cli_internal', 'the export produced an unusable workflow id');
  }
  // The canonical directory the writes go through.
  const realDir = dirname(
    confineToProjectConfig(root, join(dir, `${base}.relavium.yaml`), relative(opts.cwd, dir))
      .writeTarget,
  );
  if (!opts.projectConfigDir)
    assertProjectArtifactPath(join(dir, base + '.relavium.yaml'), opts.homeDir);
  const legacy =
    loaded.source.seed === 'legacy'
      ? legacyExportCatalog(realDir, realRoot, opts.cwd, opts.homeDir, opts.sessionId)
      : undefined;
  const legacyOwner = legacy?.owner;
  if (legacyOwner !== undefined && !candidates.includes(legacyOwner))
    throw new CliError(
      'invalid_invocation',
      'The earlier workflow conflicts with this chat’s export identity. Reconcile the existing file before exporting.',
    );
  const plan = { root, dir, realDir, scaffold, loaded, base, candidates };
  if (legacy) return { ...plan, taken: legacy.taken, legacy, fixed: undefined };
  // If a file changed during the bounded read, discard that scan entirely.
  let fixed = exportCatalog(realRoot, opts.cwd, opts.homeDir);
  if (!fixed.current()) {
    fixed = exportCatalog(realRoot, opts.cwd, opts.homeDir);
    fixed.verify();
  }
  return { ...plan, taken: fixed.taken, legacy: undefined, fixed };
}

/** What an in-chat `/export` would write, worked out and NOT written ({@link prepareSessionExport}). */
export interface SessionExportPreview {
  /** The file, relative to the project's root (`.relavium/workflows/<id>.relavium.yaml`). */
  readonly target: string;
  /** The workflow id the file would hold. */
  readonly workflowId: string;
  /** Whether the write rewrites this session's own earlier export (the one overwrite `/export` makes), or creates a new file. */
  readonly overwrites: boolean;
}

/** `path` relative to the project's root (the directory that holds `root`, the `.relavium/` directory), with `/` between its parts. */
function projectRelativeOf(root: string, path: string): string {
  return relative(dirname(root), path).split(sep).join('/');
}

/** Whether something already sits at `path` (a file, a link, a directory): exclusive publication would refuse it and move on to the next id. */
function occupied(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    // Nothing there, or nothing that can be looked at: the write is tried there and says itself what is wrong.
    return false;
  }
}

/**
 * What {@link exportSessionToProject} would write NOW, without writing anything: the file it would create, or this session's own earlier
 * export that it would rewrite (MVP-11 OD-10, ADR-0148 §10: the in-chat `/export` asks first and names its target). The same plan and the
 * same order of candidates as the write: the first candidate that holds this session's own export is rewritten; otherwise the first id no
 * catalog entry, file stem or file already holds is created. It throws what the write would throw before writing (no project directory, an
 * unknown session, no free id). A preview is evidence of the disk at the moment it was taken, so a caller that writes later asks again.
 */
export function prepareSessionExport(opts: ExportToProjectOptions): SessionExportPreview {
  const plan = planProjectExport(opts);
  const ticket = reviewWrite(plan, opts.sessionId);
  const { workflowId, identity } = ticket;
  projectYaml(plan, withWorkflowId(plan.scaffold, workflowId));
  const shown = Object.freeze({
    target: projectRelativeOf(plan.root, join(plan.dir, `${workflowId}.relavium.yaml`)),
    workflowId,
    overwrites: identity !== undefined,
  });
  assertExportLabel(shown.target);
  assertProjectArtifactPath(join(plan.dir, workflowId + '.relavium.yaml'), opts.homeDir);
  checkExport(opts, ticket.source);
  reviewedWrites.set(shown, ticket);
  return shown;
}

type ExportView = Pick<SessionExportPreview, 'target' | 'overwrites'>;

// Keep paths, inode numbers and the file digest private. The popup hands the
// exact view it displayed back at commit. A copied view carries no authority.
const reviewedWrites = new WeakMap<ExportView, ReturnType<typeof reviewWrite>>();

function directoryStamp(path: string) {
  const real = canonicalProjectPath(path);
  if (real === undefined) throw changedExport();
  try {
    const stat = statSync(real, { bigint: true, throwIfNoEntry: false });
    if (stat && !stat.isDirectory()) throw changedExport();
    return { real, dev: stat?.dev, ino: stat?.ino };
  } catch {
    throw changedExport();
  }
}

function stampDirectories(plan: ProjectExportPlan) {
  const paths = [dirname(plan.root), plan.root, plan.dir].map(directoryStamp);
  if (paths[2]?.real !== plan.realDir) throw changedExport();
  return paths;
}

function checkDirectories(ticket: ReturnType<typeof reviewWrite>, plan: ProjectExportPlan): void {
  const now = stampDirectories(plan);
  // The write itself may create a missing marker or workflows directory.
  if (
    ticket.directories.some(
      (stamp, index) =>
        stamp.real !== now[index]?.real ||
        (stamp.ino !== undefined && !isDeepStrictEqual(stamp, now[index])),
    )
  )
    throw changedExport();
}

function findOwnedExport(plan: ProjectExportPlan, sessionId: string) {
  const { realDir, candidates } = plan;
  let selected: { workflowId: string; identity: StorageFileIdentity } | undefined;
  // The bounded legacy scan already checked all other files. Only reopen the proven owner.
  const legacyOwner = plan.legacy?.owner;
  const owned = legacyOwner ? [legacyOwner] : [];
  const possible = plan.legacy ? owned : candidates;
  for (const workflowId of possible) {
    const own = ownExport(join(realDir, `${workflowId}.relavium.yaml`), sessionId);
    if (!own) continue;
    if (selected || isWindowsDeviceName(workflowId) || plan.fixed?.owns(workflowId) === false)
      throw changedExport();
    assertExportLabel(workflowId);
    selected = { workflowId, identity: own.identity };
  }
  if (plan.legacy && plan.legacy.owner !== selected?.workflowId) throw changedExport();
  plan.fixed?.verify();
  return selected;
}

function reviewWrite(plan: ProjectExportPlan, sessionId: string) {
  const { realDir, candidates, taken, base } = plan;
  const directories = stampDirectories(plan);
  const source = plan.loaded.source;
  plan.legacy?.verify();
  const match = findOwnedExport(plan, sessionId);
  if (match) return { ...match, sessionId, directories, source };
  for (const workflowId of candidates) {
    if (taken.has(workflowId) || isWindowsDeviceName(workflowId)) continue;
    if (!occupied(join(realDir, `${workflowId}.relavium.yaml`)))
      return { workflowId, sessionId, directories, source, identity: undefined };
  }
  throw noFreeWorkflowId(base);
}

/** The file an in-chat `/export` wrote, relative to the project's root: what its popup's Done step names. */
export function exportedTarget(opts: ExportToProjectOptions, result: ExportResult): string {
  return projectRelativeOf(
    resolveProjectDirectory(opts.cwd, opts.homeDir, opts.projectConfigDir),
    result.path,
  );
}

/** This session's own earlier export: its permission bits and group, and its identity for the replace to re-check. */
interface OwnExport {
  readonly mode: number;
  /** The group of the file, which the rewrite carries over (or else keeps only the owner's bits). */
  readonly gid: number;
  readonly identity: StorageFileIdentity;
}

/** Read an admitted descriptor within the existing byte ceiling, even if it grows after fstat. */
function readOwnExportBytes(fd: number): Buffer | undefined {
  const maxBytes = MAX_SOURCE_CHARS * 4;
  const buffer = Buffer.alloc(64 * 1024);
  const chunks: Buffer[] = [];
  let total = 0;
  for (;;) {
    // One extra byte detects overflow without following a growing file to EOF.
    const count = readSync(fd, buffer, 0, Math.min(buffer.length, maxBytes + 1 - total), null);
    if (count === 0) return Buffer.concat(chunks, total);
    total += count;
    if (total > maxBytes) return undefined;
    chunks.push(Buffer.from(buffer.subarray(0, count)));
  }
}

/**
 * `path` when it holds this session's own earlier export: a regular file — never a link, so a link planted at an
 * export's name is not followed or replaced as if it were ours — within the workflow parser's size bound, whose
 * `metadata.relaviumExport` names `sessionId`. Any doubt (missing, unreadable, swapped between checks, larger than
 * the parser accepts, undecodable) is `undefined`, which only ever means "do not overwrite". The workflow itself is
 * not validated: an export whose stored agent no longer validates is still this session's own.
 */
function ownExport(path: string, sessionId: string): OwnExport | undefined {
  let fd: number | undefined;
  try {
    const linked = lstatSync(path, { bigint: true });
    if (!linked.isFile() || linked.size > BigInt(MAX_SOURCE_CHARS * 4)) return undefined;
    // `O_NOFOLLOW` is absent on Windows; the identity check below is its swap guard there.
    fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | constants.O_NONBLOCK);
    const opened = fstatSync(fd, { bigint: true });
    if (!opened.isFile() || opened.dev !== linked.dev || opened.ino !== linked.ino)
      return undefined;
    if (opened.size > BigInt(MAX_SOURCE_CHARS * 4)) return undefined;
    const bytes = readOwnExportBytes(fd);
    if (bytes === undefined) return undefined;
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    // The parser's own bound, in characters, before any YAML is decoded.
    if (text.length > MAX_SOURCE_CHARS) return undefined;
    return readSessionExportMarker(text) === sessionId
      ? {
          mode: Number(opened.mode & 0o777n),
          gid: Number(opened.gid),
          identity: storageFileIdentity(opened, bytes),
        }
      : undefined;
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // a close fault changes nothing about the answer
      }
    }
  }
}

function exportScaffold(loaded: ReturnType<typeof loadExportSource>): WorkflowDefinition {
  let definition: WorkflowDefinition;
  try {
    definition = sessionToWorkflow(loaded.session, loaded.messages);
  } catch (error) {
    if (error instanceof SessionExportOriginError)
      throw new CliError('invalid_invocation', error.message);
    throw error;
  }
  if (definition.workflow.nodes.length > ADMISSION_CEILINGS.nodes) {
    throw new CliError(
      'invalid_invocation',
      `This conversation needs ${definition.workflow.nodes.length} workflow nodes. A workflow supports up to ${ADMISSION_CEILINGS.nodes}. The conversation is kept.`,
    );
  }
  return definition;
}

/** Match the next ownership scan before showing a path or publishing.
 * Fixed seeds need the marker only. The legacy scan parses the whole catalog.
 * Shell export can preserve historical agents for repair outside that catalog. */
function projectYaml(plan: ProjectExportPlan, definition: WorkflowDefinition): string {
  const yaml = serializeWorkflow(definition);
  if (yaml.length > MAX_SOURCE_CHARS || readSessionExportMarker(yaml) !== plan.loaded.session.id)
    throw new CliError(
      'invalid_invocation',
      'This scaffold cannot be read back safely as a project workflow. The conversation is kept.',
    );
  if (plan.legacy) {
    try {
      parseWorkflow(yaml);
    } catch {
      throw new CliError(
        'invalid_invocation',
        'The project catalog cannot read this historical workflow. Your chat is kept. Export a separate file outside the catalog for repair.',
      );
    }
  }
  const catalog = plan.legacy ?? plan.fixed;
  if (!catalog) throw changedExport();
  catalog.assertFits(definition.workflow.id + '.relavium.yaml', yaml);
  return yaml;
}

function withWorkflowId(definition: WorkflowDefinition, id: string): WorkflowDefinition {
  return { ...definition, workflow: { ...definition.workflow, id } };
}

function exportResult(
  path: string,
  definition: WorkflowDefinition,
  loaded: { readonly session: AgentSessionRecord; readonly messages: readonly SessionMessage[] },
): ExportResult {
  // The session is append-only; the next event/seq is one past the durable MAX (a fold, not a spread).
  const sequenceNumber =
    loaded.messages.reduce((max, m) => Math.max(max, m.sequenceNumber), -1) + 1;
  return { path, workflowId: definition.workflow.id, sequenceNumber, record: loaded.session };
}

/**
 * Create the parent directory and write the scaffold. Returns `'exists'` when the target is already there and
 * `force` is off — the caller decides whether that is a refusal or a reason to try the next id. The two steps keep
 * separate catches: a parent that is a file makes `mkdir` fail with `EEXIST` too, and reading that as "the target
 * exists" would send the project export through every candidate id to a misleading refusal.
 */
function writeScaffold(
  path: string,
  yaml: string,
  force: boolean,
  label: string,
  guard?: DirectoryGuard,
): 'written' | 'exists' {
  try {
    guard?.();
    // Create the parent directory (so `--out exports/wf.yaml` just works) before writing the scaffold.
    mkdirForStorage(dirname(path));
    guard?.();
  } catch (err) {
    const code = exportTargetCode(err);
    // ENOENT/ELOOP here mean a dangling or looping link where a directory belongs; `recursive` creates the rest.
    if (code === 'EEXIST' || code === 'ENOTDIR' || code === 'ENOENT' || code === 'ELOOP') {
      throw new CliError(
        'invalid_invocation',
        `cannot write ${label}: a parent of the target path is not a directory`,
        { cause: err },
      );
    }
    throw storageBoundaryError(err);
  }
  try {
    // Avoid staging private content for a known conflict. The hard link
    // still refuses a target that appears after this early check.
    if (!force && occupied(path)) return 'exists';
    // Under `force` the target is looked at without being followed and a plain file is replaced
    // through a temporary and a rename (never opened by path with `w`, which follows a link, waits on a FIFO and truncates first); a
    // link, a FIFO or a device is refused in fixed words (review P0-1; the security sitting's M1).
    writeFileForStorage(path, yaml, force, guard);
    return 'written';
  } catch (err) {
    const code = exportTargetCode(err);
    if (code === 'EEXIST') return 'exists';
    // A structurally-invalid target (a directory → EISDIR; a file used as a dir → ENOTDIR) is an INVOCATION
    // fault (exit 2). Other native write faults retain their cause behind a fixed safe diagnostic.
    if (code === 'EISDIR' || code === 'ENOTDIR') {
      throw new CliError(
        'invalid_invocation',
        `cannot write ${label}: the target path is not a file`,
        { cause: err },
      );
    }
    throw storageBoundaryError(err);
  }
}

/** Target-shape refusals are admitted only from the export's actual mkdir/write catch. */
function exportTargetCode(error: unknown): unknown {
  try {
    if (typeof error === 'object' && error !== null) {
      const descriptor = Object.getOwnPropertyDescriptor(error, 'code');
      if (descriptor !== undefined && 'value' in descriptor) return descriptor.value;
    }
  } catch {
    // An accessor/proxy is not evidence of a native target refusal.
  }
  return undefined;
}

/** Reuse the ordinary confirmation without starting a provider or resuming the saved chat. */
export function savedChatExportPort(
  options: () => ExportToProjectOptions,
  failure: SessionExportPort['failure'],
): SessionExportPort {
  return {
    prepare: () => prepareSessionExport(options()),
    commit: (shown) => {
      try {
        const opts = options();
        const result = exportSessionToProject(opts, shown);
        return { target: exportedTarget(opts, result) };
      } finally {
        // A failed config reload consumes the confirmation, too.
        reviewedWrites.delete(shown);
      }
    },
    review: SESSION_EXPORT_REVIEW_SENTENCE,
    failure,
  };
}
