import { createHash, randomUUID } from 'node:crypto';
import { constants, type BigIntStats, type Dirent, type Stats } from 'node:fs';
import { access, lstat, mkdir, open, opendir, realpath, stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

import {
  ToolDispatchError,
  ToolExecutionError,
  ToolPreparationError,
  type FsPrepareWriteRequest,
  type FsPreparedWrite,
  type FsPreparedStructural,
  type FsStructuralRequest,
  type FsStructuralResult,
  type UndoCoverage,
  type ToolHostCallOptions,
  ToolUnavailableError,
  type DirEntry,
  type DirListing,
  type FileRead,
  type FileWritten,
  type FsCapability,
  type FsListOpts,
  type FsReadOpts,
  type FsScopeTier,
} from '@relavium/core';
import { deepestExistingReal, type AbortSignalLike } from '@relavium/shared';

import { isReviewedTextStageName } from '../../process/forced-write.js';
import {
  createNativeProcessController,
  type NativeProcessController,
} from '../../process/native-process-owner.js';
import { compileIgnore, parseIgnoreLines } from '../../render/tui/gitignore.js';
import type { UndoCapture, UndoJournal } from '../../undo/journal.js';
import { UNDO_DIRECTORY_LIMIT, UNDO_FILE_LIMIT, undoDigest } from '../../undo/files.js';
import type { UndoDirectory, UndoIdentity } from '../../undo/index-codec.js';
import {
  UndoApplyRefusal,
  type UndoEffect,
  type UndoObservation,
  type UndoWorkspace,
} from '../../undo/plan.js';
import {
  captureNativeRuntimeWriteFloor,
  diagnosticObject,
  loadNativeMetadataWriteAdapter,
  readNativeUndoMetadataProfile,
  supportsStructuralChanges,
  type NativeMetadataWriteAdapter,
  type MacosManagedOutput,
  type NativeUndoMetadataProfile,
  type NativeStructuralTarget,
} from './fs-native-metadata.js';
import { captureRequiredCreationMask } from './fs-creation-mask.js';
import {
  nativeWriteAttentionFailure,
  nativeWriteFailureFacts,
  readPublishedIdentity,
  runNativeStage,
} from './fs-native-write.js';
import { foldPathComponent } from './fs-path-component.js';
import { recordNativeFileTouch, recordUndoOutcome } from './fs-touch.js';
import { literalFailureTable, scanLiteral } from './literal-search.js';
import {
  captureFsStageInventory,
  FsStageInventoryError,
  FS_PRIVATE_INDEX_PARENT,
  normalizeNodeFsIdentity,
  SKILL_IMPORT_STAGE_PREFIX,
  type FsStageInventory,
} from './fs-stage-inventory.js';

import {
  HostCapabilityError,
  HostDeniedError,
  throwIfAborted as throwIfAbortedShared,
} from './errors.js';
import {
  assertFsPolicyPath,
  composeFsPathPolicyScratch,
  composeFsPolicyOperatorSkills,
  createFsPathPolicy,
  fsPolicyFloorPaths,
  fsPolicyLexicalFloorPaths,
  fsPolicyOperatorSkillPath,
  fsPolicyScopeRoots,
  fsPolicyWorkspace,
  FsPolicyError,
  isWithinFsRoot,
  type FsPathPolicy,
  type HostScratchRoot,
} from './fs-policy.js';

/**
 * The Node host **mechanism** half of the `ToolHost.fs` capability arm (2.5.A, [ADR-0055](../../../../../docs/decisions/0055-cli-host-capability-seam-tool-environment-factory.md);
 * the engine owns the policy, the host owns the side effect — [ADR-0037](../../../../../docs/decisions/0037-engine-tool-execution-boundary.md)).
 * It backs `read_file` / `write_file` / `list_directory` with a `realpath` + `commonpath` **jail** mirroring
 * the `save_to` write port (`@relavium/db` `media-write.ts`, security-review.md §Media byte delivery): every
 * resolved path is verified to sit under an allowed scope root **after** symlinks are resolved, so neither a
 * `..` traversal nor a symlinked component can escape the tier.
 *
 * Scope tiers ([built-in-tools.md](../../../../../docs/reference/shared-core/built-in-tools.md) §Filesystem
 * permission tiers): `sandboxed` ⇒ the workspace dir (+ an optional host-issued scratch root), `project` ⇒ the workspace plus
 * invocation-granted extra roots selected by config, `full` ⇒ unjailed (the power-user opt-in). A relative tool path resolves
 * against the workspace dir.
 *
 * **Read-only by profile (2.5.A).** `relavium chat`'s default profile constructs this with `readOnly: true`,
 * so `write_file` fail-closes with a `ToolUnavailableError` (→ the actionable `tool_unavailable` code, EA1).
 * Interactive chat uses the full-capability profile behind ADR-0057's mode-aware approval floor; the
 * read-only profile remains an independent host restriction. The workflow-run profile wires it read-write (the workflow-author trust
 * model already governs that path). Reads/writes are bounded (`maxReadBytes`, `maxGlobMatches`) so a single
 * tool call can never stream an unbounded amount into engine memory.
 *
 * Errors name a **reason only** — never the resolved path, the scope root, or the bytes (security-review.md
 * rule 6 / the I3 boundary). A raw Node `fs` error (whose `.message`/`.path` carries the absolute path) is
 * caught at the boundary and re-wrapped, so the capability honours its own contract regardless of caller.
 */

type FsReadRange = NonNullable<FsReadOpts['range']>;
type FsFindOpts = Parameters<NonNullable<FsCapability['findFiles']>>[1];
type OfflineInventory = (
  select: (name: string) => boolean,
  signal: AbortSignalLike,
  observeDirectory?: (path: string) => void,
) => Promise<FsFindResult>;
const projectInventories = new WeakMap<FsCapability, OfflineInventory>();
/** Host-only selection before the result cap. Ordinary find_files keeps its own limits. */
export function offlineInventory(
  fs: FsCapability,
  select: (name: string) => boolean,
  signal: AbortSignalLike,
  observeDirectory?: (path: string) => void,
) {
  return projectInventories.get(fs)?.(select, signal, observeDirectory);
}
type FsFindResult = Awaited<ReturnType<NonNullable<FsCapability['findFiles']>>>;
type FsSearchOpts = Parameters<NonNullable<FsCapability['searchFiles']>>[1];
type FsSearchResult = Awaited<ReturnType<NonNullable<FsCapability['searchFiles']>>>;
type FsScanLimit = NonNullable<FsFindResult['stats']['limit']>;

const evidenceAccess = new WeakMap<
  FsCapability,
  (scope: object, path: string, digest: string, start: number, end: number) => boolean
>();
/** Host-only eligibility check; callers supply a freshly verified full-source digest and canonical path. */
export function hasObservedRead(
  capability: FsCapability,
  scope: object,
  path: string,
  digest: string,
  start: number,
  end: number,
): boolean {
  return evidenceAccess.get(capability)?.(scope, path, digest, start, end) ?? false;
}
interface ReadEvidence {
  readonly path: string;
  readonly digest: string;
  readonly start: number;
  readonly end: number;
}

/** Default read ceiling — a single `read_file` never pulls more than this into engine memory (DoS guard). */
const DEFAULT_MAX_READ_BYTES = 8 * 1024 * 1024;
/** Default cap on the files a single glob `read_file` / recursive listing may surface (walk-bound). */
const DEFAULT_MAX_GLOB_MATCHES = 200;
/** Hard cap on entries a single directory listing returns (a huge dir never floods the result). */
const MAX_LIST_ENTRIES = 1000;

export interface NodeFsCapabilityConfig {
  /** Further narrow the ordinary jail for one generated read-only occurrence. */
  readonly projectRead?: (relativePath: string) => boolean;
  /** The active filesystem scope tier — `sandboxed` (default) / `project` / `full` (built-in-tools.md). */
  readonly tier: FsScopeTier;
  /** The session/run working directory (absolute) — the jail anchor and the base for a relative tool path. */
  readonly workspaceDir: string;
  /** Explicit host-owned operator home for the cross-process staging inventory. */
  readonly operatorHomeDir?: string;
  readonly nativeProcesses?: NativeProcessController;
  readonly undo?: UndoJournal;
  readonly onUndoCapture?: (coverage: UndoCoverage) => void | Promise<void>;
  readonly structuralOperations?: boolean;
  /** Host-issued exact private scratch descriptor; a plain tmp path cannot bypass a floor. */
  readonly scratch?: HostScratchRoot;
  /** Pre-admitted invocation policy; absent builds a trusted-host policy once at construction. */
  readonly pathPolicy?: FsPathPolicy;
  /** Trusted-host project roots (absolute); an owned `pathPolicy` takes precedence over these strings. */
  readonly extraRoots?: readonly string[];
  /** `true` ⇒ `write_file` fail-closes as `tool_unavailable` (the 2.5.A chat read-only profile). */
  readonly readOnly: boolean;
  /** Read ceiling in bytes (default {@link DEFAULT_MAX_READ_BYTES}). */
  readonly maxReadBytes?: number;
  /** Max files a single glob read / recursive listing may surface (default {@link DEFAULT_MAX_GLOB_MATCHES}). */
  readonly maxGlobMatches?: number;
}

/**
 * An operational filesystem failure (not-found, a directory read as a file, binary/oversize, an empty glob)
 * naming a **reason only** — never a path / the bytes. Maps to `tool_failed` (the shared {@link HostCapabilityError}).
 */
export class FsCapabilityError extends HostCapabilityError {}

/** Internal discovery ceiling: unlike an I/O failure, return a visibly byte-limited partial scan. */
class FsReadBudgetError extends HostCapabilityError {}

/**
 * A **deterministic scope/security denial** — a path escapes the tier, a UNC path, or a refusal to write through
 * a symlink — mapping to the **fatal**, non-retryable `tool_denied` (the shared {@link HostDeniedError}): a
 * denied path just re-denies, so it must NOT burn the node-retry budget (error-handling.md §tool-dispatch codes).
 *
 * Recoverability (Step 14): fatal by default (`recoverable=false`, inherited). ONE throw opts in — the pure
 * **scope-tier escape** ("the path escapes the allowed filesystem scope") passes `recoverable: true`, so on the
 * `recoverToolFailures` surface (chat / Home / one-shot `agent run`) it is fed back as a correctable tool result
 * and the model can adapt to an in-bounds path (conversational recovery). The **confidentiality** refusal of a read
 * that only resolution reveals (a link into a secret/credential store), the protected-path write decided after
 * resolution, and the symlink/hard-link refusals stay fatal — feeding those back would leak a
 * probe oracle or risk nothing useful.
 * The second throw that opts in (ADR-0117's 2026-11-19 amendment and implementation note) is the **lexical protected-path arm**
 * ({@link PROTECTED_PATH_REFUSAL}): decided from the path text alone, so its text is the same for every target state.
 * The third is the **lexical confidentiality arm of a read** ({@link sensitiveReadRefusal}, ADR-0117's 2026-12-01
 * amendment): the same test, on the read side — the path text names a credential/secret store, whatever the target is.
 * The fourth is the **lexical credential arm of a write** (ADR-0174 §3.6): the write side of the same test, with the text of the
 * lexical protected-path arm ({@link protectedPathRefusal}), for every file tool that writes.
 */
export class FsScopeDeniedError extends HostDeniedError {
  constructor(message: string, opts?: { recoverable?: boolean; protectedWrite?: true }) {
    super(message, opts?.recoverable ?? false);
    if (opts?.protectedWrite === true)
      Object.defineProperty(this, 'protectedWrite', { value: true });
  }
}

export interface NodeFsCapability extends FsCapability {
  prepareManagedWrite(
    output: MacosManagedOutput,
    signal?: AbortSignalLike,
  ): Promise<FsPreparedWrite>;
}

/**
 * Build a node-backed {@link FsCapability} jailed to `config`'s scope tier. The returned object is the value a
 * host wires onto `ToolHost.fs`; it holds no ambient state beyond the immutable config.
 */
export function createNodeFsCapability(input: NodeFsCapabilityConfig): NodeFsCapability {
  return createNodeFsEnvironment(input).capability;
}

/** Provide the same admitted path policy to the filesystem and its sibling tool capabilities. */
export function createNodeFsEnvironment(input: NodeFsCapabilityConfig): {
  readonly capability: NodeFsCapability;
  readonly pathPolicy: FsPathPolicy | undefined;
  readonly undoWorkspace: UndoWorkspace | undefined;
} {
  const snapshot = Object.freeze({
    ...input,
    extraRoots: Object.freeze([...(input.extraRoots ?? [])]),
  });
  let config: NodeFsCapabilityConfig | undefined;
  let admissionError: FsPolicyError | undefined;
  try {
    const requested =
      snapshot.pathPolicy === undefined
        ? createFsPathPolicy(snapshot)
        : composeFsPathPolicyScratch(snapshot.pathPolicy, snapshot.scratch);
    const pathPolicy = composeFsPolicyOperatorSkills(requested, snapshot.operatorHomeDir);
    fsPolicyScopeRoots(pathPolicy, snapshot.workspaceDir, snapshot.tier);
    config = Object.freeze({ ...snapshot, pathPolicy });
  } catch (error) {
    admissionError = error instanceof FsPolicyError ? error : new FsPolicyError();
  }
  // Construction captures identity now. A failed admission stays failed; it is never re-authorized later.
  const owned = (): NodeFsCapabilityConfig => {
    if (config === undefined) throw admissionError ?? new FsPolicyError();
    return config;
  };
  const maxReadBytes = Math.min(
    snapshot.maxReadBytes ?? DEFAULT_MAX_READ_BYTES,
    DEFAULT_MAX_READ_BYTES,
  );
  const maxGlobMatches = snapshot.maxGlobMatches ?? DEFAULT_MAX_GLOB_MATCHES;
  const pending = new WeakMap<object, ReadEvidence>();
  const scopes = new WeakMap<object, ReadEvidence[]>();
  const staged = new WeakMap<object, ReadEvidence[]>();
  const inventory = async (path: string, signal?: AbortSignalLike): Promise<FsStageInventory> => {
    // Reject raw empty/UNC input before any native lookup, including the trusted inventory scan.
    lexicalTarget(owned(), path);
    const home = owned().operatorHomeDir;
    if (home === undefined) throw new FsStageInventoryError();
    return captureFsStageInventory(home, signal);
  };
  const capability: NodeFsCapability = {
    ...(snapshot.structuralOperations === true
      ? {
          prepareStructural: (request: FsStructuralRequest, signal?: AbortSignalLike) =>
            guarded(async () =>
              prepareStructural(
                owned(),
                request,
                signal,
                await inventory(request.kind === 'move' ? request.from : request.path, signal),
              ),
            ),
        }
      : {}),
    readFile: (path, opts, signal) =>
      guarded(async () => {
        const stage = await inventory(path, signal);
        const result = await readOne(
          owned(),
          maxReadBytes,
          maxGlobMatches,
          path,
          opts,
          signal,
          stage,
        );
        if (result.value.range !== undefined) Object.freeze(result.value.range);
        Object.freeze(result.value);
        if (result.evidence !== undefined) pending.set(result.value, result.evidence);
        if (result.touched !== undefined) recordNativeFileTouch(result.value, result.touched);
        return result.value;
      }),
    acknowledgeReadResult: (scope, raw) => {
      if (typeof raw !== 'object' || raw === null) return;
      const evidence = pending.get(raw);
      if (evidence === undefined) return;
      pending.delete(raw);
      const entries = staged.get(scope) ?? [];
      entries.push(evidence);
      if (entries.length > 256) entries.shift();
      staged.set(scope, entries);
    },
    promoteReadScope: (scope) => {
      const entries = [...(scopes.get(scope) ?? []), ...(staged.get(scope) ?? [])].slice(-256);
      scopes.set(scope, entries);
      staged.delete(scope);
    },
    releaseReadScope: (scope) => {
      scopes.delete(scope);
      staged.delete(scope);
    },
    findFiles: (path, opts, signal) =>
      guarded(async () =>
        discover(owned(), path, opts, undefined, signal, await inventory(path, signal)),
      ),
    searchFiles: (path, opts, signal) =>
      guarded(async () =>
        discover(owned(), path, undefined, opts, signal, await inventory(path, signal)),
      ),
    prepareWrite: (request, signal) =>
      guarded(async () =>
        prepareWrite(
          owned(),
          capability,
          maxReadBytes,
          request,
          signal,
          await inventory(request.path, signal),
        ),
      ),
    prepareManagedWrite: (output, signal) =>
      guarded(async () =>
        prepareWrite(
          owned(),
          capability,
          maxReadBytes,
          { kind: 'write', path: output.path, content: output.contents },
          signal,
          await inventory(output.path, signal),
          output,
        ),
      ),
    writeFile: (path, data, opts, signal) =>
      guarded(async () => {
        const prepared = await prepareWrite(
          owned(),
          capability,
          maxReadBytes,
          { kind: 'write', path, content: data, ...opts },
          signal,
          await inventory(path, signal),
        );
        try {
          return await prepared.execute(signal);
        } finally {
          await prepared.release();
        }
      }),
    listDirectory: (path, opts, signal) =>
      guarded(async () =>
        listOne(owned(), maxGlobMatches, path, opts, signal, await inventory(path, signal)),
      ),
  };
  projectInventories.set(capability, (select, signal, observeDirectory) =>
    guarded(async () =>
      discover(owned(), '.', { glob: '**/*' }, undefined, signal, await inventory('.', signal), {
        select,
        observeDirectory,
      }),
    ),
  );
  evidenceAccess.set(capability, (scope, path, digest, start, end) => {
    if (start < 0 || end < start) return false;
    const intervals = (scopes.get(scope) ?? [])
      .filter((e) => e.path === path && e.digest === digest)
      .sort((a, b) => a.start - b.start);
    let covered = start;
    for (const interval of intervals) {
      if (interval.start > covered) break;
      covered = Math.max(covered, interval.end);
      if (covered >= end) return true;
    }
    return false;
  });
  return {
    capability,
    pathPolicy: config?.pathPolicy,
    undoWorkspace: snapshot.undo === undefined ? undefined : undoWorkspace(owned),
  };
}

/**
 * Run a capability operation, re-wrapping a raw Node `fs` error (whose message/path would leak an absolute
 * path) into a reason-only {@link FsCapabilityError}. A `ToolUnavailableError` (the read-only `write_file`
 * fail-close, surfacing as `tool_unavailable`) and an already-reason-only `FsCapabilityError` pass through.
 */
async function guarded<T>(op: () => Promise<T>): Promise<T> {
  try {
    return await op();
  } catch (error) {
    // A typed engine error (ToolUnavailableError = read-only fail-close → tool_unavailable; FsScopeDeniedError
    // = a scope denial → tool_denied) and an already-reason-only FsCapabilityError pass through verbatim. Any
    // RAW Node fs error (whose message/path leaks the absolute path) is replaced with a reason-only one (I3).
    if (
      error instanceof ToolDispatchError ||
      error instanceof HostCapabilityError ||
      error instanceof ToolPreparationError
    ) {
      throw error;
    }
    throw new FsCapabilityError('the filesystem operation failed');
  }
}

/* ------------------------------------------------------------------------------------------------ *
 * read_file
 * ------------------------------------------------------------------------------------------------ */

/**
 * Whether `real` sits inside **pnpm's virtual store** — a `node_modules/.pnpm/…` adjacency. pnpm is the one
 * package manager that hard-links package files from a content-addressable store, and those hard links live ONLY
 * under `node_modules/.pnpm/<pkg>@<ver>/node_modules/<pkg>/…` (a top-level `node_modules/<pkg>` is a symlink INTO
 * `.pnpm`, which the jail's realpath resolves to this same store path before the check). npm/yarn-classic copy
 * files (`nlink == 1`) and never need this; macOS/APFS pnpm clones (`nlink == 1`) so the guard is a no-op there.
 *
 * SECURITY (narrowed after the ADR-0057 review): the hard-link aliasing read guard is disabled ONLY for this
 * specific store layout — NOT for any `node_modules` segment (an earlier, too-broad form let an attacker-named
 * `node_modules/<anything>` hard link exfiltrate). The residual is deliberate and bounded: reaching under
 * `node_modules/.pnpm/` to plant a cross-boundary hard link requires a COMPROMISED DEPENDENCY in the tree (a
 * malicious postinstall, or a hard-link path-traversal in the extractor — the node-tar CVE class), at which point
 * the same actor already has local RCE; a benign git clone / normal tarball cannot carry such a link. We accept
 * this to keep dependency-source reads working (a core coding-agent flow) rather than blocking every pnpm read on
 * Linux; the sensitive-read floor still refuses a NAMED secret store even under the store. Tracked for the
 * ADR-0057 security-review record in docs/roadmap/deferred-tasks.md.
 */
function isPnpmStorePath(absolutePath: string): boolean {
  const folded = absolutePath.split(sep).map((component) => foldPathComponent(component));
  // Match the REAL virtual-store layout ONLY: `…/node_modules/.pnpm/<name>@<version>/node_modules/<name>/…`.
  // Requiring the `<name>@<version>` segment (it always contains `@`) followed by a nested `node_modules`
  // rejects a hard link planted DIRECTLY under `.pnpm/` (e.g. `.pnpm/evil`, or `.pnpm/x/y`), which the looser
  // two-segment adjacency check exempted — the store's package files never live outside that nested shape.
  for (let i = 0; i + 3 < folded.length; i += 1) {
    if (
      folded[i] === 'node_modules' &&
      folded[i + 1] === '.pnpm' &&
      (folded[i + 2]?.includes('@') ?? false) &&
      folded[i + 3] === 'node_modules'
    ) {
      return true;
    }
  }
  return false;
}

/** Whether the hard-link aliasing read guard applies to `real`: ON for the jailed tiers, OFF for the unjailed
 * `full` tier and for pnpm's virtual store ({@link isPnpmStorePath}). */
function rejectAliasedRead(config: NodeFsCapabilityConfig, real: string): boolean {
  return config.tier !== 'full' && !isPnpmStorePath(real);
}

async function readOne(
  config: NodeFsCapabilityConfig,
  maxReadBytes: number,
  maxGlobMatches: number,
  path: string,
  opts: FsReadOpts,
  signal: AbortSignalLike | undefined,
  stage: FsStageInventory,
): Promise<{ value: FileRead; evidence?: ReadEvidence; touched?: string }> {
  throwIfAborted(signal);
  if (opts.glob === true) {
    if (opts.range !== undefined)
      throw new FsCapabilityError('read_file: range cannot be combined with glob');
    return { value: await readGlob(config, maxReadBytes, maxGlobMatches, path, signal, stage) };
  }
  // The lexical arm first (recoverable: returns to the model, ADR-0117 2026-12-01 amendment), then the fatal checks.
  assertLexicalPathNotSensitiveRead(
    resolve(config.workspaceDir, path),
    config.pathPolicy,
    'read_file',
  );
  assertNotSensitiveReadPath(resolve(config.workspaceDir, path), config.pathPolicy);
  const inScope = buildScopeChecker(config);
  const real = await jailExisting(config, inScope, path);
  // The confidentiality floor: refuse to read a secret/credential store (.ssh, .relavium, .git/config, the
  // credential dotfiles) in EVERY mode and tier — checked on the realpath'd target so a symlink/alias into one
  // is caught. Reads flow into the model's context (then to the provider), so this mirrors, on the read side,
  // the protected-paths WRITE floor's mode/tier independence (ADR-0057).
  assertNotSensitiveReadPath(lexicalTarget(config, path), config.pathPolicy);
  assertNotSensitiveReadPath(real, config.pathPolicy);
  const result = await readJailedFile(
    real,
    maxReadBytes,
    rejectAliasedRead(config, real),
    opts.range,
    signal,
    undefined,
    stage,
  );
  if (result.kind === 'directory') {
    throw new FsCapabilityError('read_file: the path is a directory, not a file');
  }
  if (result.kind === 'special') {
    throw new FsCapabilityError('read_file: the path is not a regular file');
  }
  if (result.kind === 'private' || result.kind === 'unverified')
    throw new FsScopeDeniedError(privateReadRefusal(result.kind));
  if (result.kind === 'aliased') {
    throw new FsScopeDeniedError(
      'read_file: refusing to read a hard-linked file — its content may be shared with a file outside the sandbox (only pnpm virtual-store links under node_modules/.pnpm are exempt)',
    );
  }
  if (result.kind === 'binary') {
    // The durable-media-handle path (ADR-0031) needs a wired media store; the 2.5.A fs arm has none, so a
    // binary/media file fail-closes (never inline base64) rather than corrupting the text channel.
    throw new FsCapabilityError(
      'read_file: binary/media files are not supported in this session — read a text file',
    );
  }
  if (result.kind === 'oversize') {
    throw new FsCapabilityError(`read_file: the file exceeds the ${maxReadBytes}-byte read limit`);
  }
  let content: string;
  try {
    content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(result.bytes);
  } catch {
    throw new FsCapabilityError('read_file: invalid UTF-8 or byte range boundary');
  }
  if (result.bytes.includes(0))
    throw new FsCapabilityError('read_file: binary files are not supported');
  const value: FileRead = {
    content,
    mimeType: mimeForPath(real),
    sizeBytes: result.size,
    lastModified: new Date(result.mtimeMs).toISOString(),
    ...(result.range === undefined ? {} : { range: result.range }),
  };
  return {
    value,
    touched: real,
    ...(result.digest === undefined
      ? {}
      : {
          evidence: {
            path: real,
            digest: result.digest,
            start: result.range?.startByte ?? 0,
            end: result.range?.endByte ?? result.size,
          },
        }),
  };
}

/** Unicode FORMAT characters (bidi overrides and isolates, zero-width marks, a BOM, tag characters): invisible text. */
const FORMAT_CHARACTER = /\p{Cf}/u;

/**
 * A file name is untrusted text (POSIX permits a newline in one) and the glob view delimits files by header lines
 * the model reads as structure. Control characters, line separators and every Unicode FORMAT character (which
 * render as nothing, or reorder what is around them) are written as `\uXXXX` (`\u{XXXXX}` above the BMP), so a name
 * can neither start a second line of its own — in particular a forged `===== other-file =====` header — nor hide
 * part of one. Ordinary names pass through byte-for-byte.
 */
function headerSafeName(rel: string): string {
  let safe = '';
  for (const ch of rel) {
    const code = ch.codePointAt(0) ?? 0;
    const unsafe =
      code < 0x20 ||
      (code >= 0x7f && code <= 0x9f) ||
      code === 0x2028 ||
      code === 0x2029 ||
      FORMAT_CHARACTER.test(ch);
    if (!unsafe) safe += ch;
    else if (code > 0xffff) safe += `\\u{${code.toString(16)}}`;
    else safe += `\\u${code.toString(16).padStart(4, '0')}`;
  }
  return safe;
}

/** Expand `pattern` over the jailed tree (bounded), reading each text match into one concatenated view. */
async function readGlob(
  config: NodeFsCapabilityConfig,
  maxReadBytes: number,
  maxGlobMatches: number,
  pattern: string,
  signal: AbortSignalLike | undefined,
  stage: FsStageInventory,
): Promise<FileRead> {
  const matches = await collectGlobFiles(config, maxGlobMatches, pattern, signal, stage);
  if (matches.length === 0) {
    throw new FsCapabilityError('read_file: the glob matched no files');
  }
  const parts: string[] = [];
  let totalBytes = 0;
  let sourceBytes = 0;
  let latest = 0;
  for (const m of matches) {
    throwIfAborted(signal);
    // ONE read fd per match (probe + size + content from the single open) — so a swap after the walk's realpath
    // can neither redirect the read nor make the size charged diverge from the bytes read. The bounded prefix
    // probe may skip a binary match without a full read. Full-source validation reads (including late binary
    // failures) consume the aggregate budget independently of returned text bytes. The fd's own size is
    // admitted BEFORE the full read; prefix-only probes remain bounded by match count × BINARY_PROBE_BYTES.
    const result = await readJailedFile(
      m.real,
      maxReadBytes - sourceBytes,
      rejectAliasedRead(config, m.real),
      undefined,
      signal,
      undefined,
      stage,
    );
    if (result.kind === 'binary') {
      sourceBytes += result.fullReadBytes;
      continue;
    }
    // Skip a match that consumed no full-source read. collectGlobFiles
    // already filters to regular, in-scope, non-sensitive files — but it does NOT check nlink, so the
    // hard-link (`aliased`) skip is enforced HERE by readJailedFile's per-fd guard (the primary aliasing
    // filter for a glob read); `directory`/`special` are the belt-and-suspenders for a post-walk swap.
    if (
      result.kind === 'directory' ||
      result.kind === 'special' ||
      result.kind === 'aliased' ||
      result.kind === 'private' ||
      result.kind === 'unverified'
    )
      continue;
    if (result.kind === 'oversize') {
      throw new FsCapabilityError(
        `read_file: the glob result exceeds the ${maxReadBytes}-byte read limit`,
      );
    }
    sourceBytes += result.size;
    totalBytes += result.size;
    latest = Math.max(latest, result.mtimeMs);
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(result.bytes);
    } catch {
      continue;
    }
    parts.push(`===== ${headerSafeName(m.rel)} =====\n${text}`);
  }
  if (parts.length === 0) {
    throw new FsCapabilityError('read_file: the glob matched only binary/media files');
  }
  return {
    content: parts.join('\n\n'),
    mimeType: 'text/plain; charset=utf-8',
    sizeBytes: totalBytes,
    lastModified: new Date(latest).toISOString(),
  };
}

/** Prefix length for binary detection — a NUL byte in the first 8 KiB marks a non-text file (the git convention). */
const BINARY_PROBE_BYTES = 8192;

/** The outcome of a single jailed read: a directory, a non-regular/aliased/binary/oversize fail-class, or text + stat. */
export type JailedRead =
  | { kind: 'directory' }
  | { kind: 'special' }
  | { kind: 'aliased' }
  | { kind: 'private' }
  | { kind: 'unverified' }
  | { kind: 'binary'; fullReadBytes: number }
  | { kind: 'oversize'; size: number }
  | {
      kind: 'file';
      bytes: Buffer;
      size: number;
      mtimeMs: number;
      range?: {
        unit: 'lines' | 'bytes';
        start: number;
        end: number;
        startByte: number;
        endByte: number;
        omittedBytes: number;
      };
      digest?: string;
    };

/**
 * The byte bounds of a one-based inclusive LINE range. An `end` past the last line is **clipped** to it
 * ([ADR-0131](../../../../../docs/decisions/0131-a-round-that-made-progress-resets-the-correction-budget.md) §2): the
 * caller gets the lines that exist, `endLine` names the last one delivered, and `clipped` says the request ran over.
 * A `start` past the last line is still an error, and says how long the file is.
 */
function lineReadBounds(
  content: Buffer,
  range: FsReadRange,
): { from: number; to: number; endLine: number; clipped: boolean } {
  let from = 0;
  let to = content.length;
  let line = 1;
  let lineStart = 0;
  let foundStart = false;
  let foundEnd = false;
  if (content.length > 0 && range.start === 1) {
    foundStart = true;
  }
  for (let i = 0; i < content.length; i++) {
    if (content[i] !== 10) continue;
    if (line === range.end) {
      to = i + 1;
      foundEnd = true;
      break;
    }
    if (i + 1 < content.length) {
      line++;
      lineStart = i + 1;
      if (line === range.start) {
        from = lineStart;
        foundStart = true;
      }
    }
  }
  if (!foundEnd && line === range.end && content.length > 0) {
    to = content.length;
    foundEnd = true;
  }
  if (!foundStart) {
    // The scan ran to the end of the file, so `line` is its length. Naming it lets the next call be right.
    throw new FsCapabilityError(
      content.length === 0
        ? 'read_file: the file is empty, so it has no lines to read'
        : `read_file: start line ${String(range.start)} is past the end of the file, which has ${String(line)} lines`,
    );
  }
  if (!foundEnd) {
    // `end` ran past the last line: deliver through the end of the file instead of failing.
    return { from, to: content.length, endLine: line, clipped: true };
  }
  return { from, to, endLine: range.end, clipped: false };
}

/**
 * Read an already-jailed canonical path through a **single read fd** — the stat, the bounded binary probe, and
 * the content all come from the one open handle, so a path swapped AFTER the jail's `realpath` can neither make
 * the checked size diverge from the bytes read nor be reached through a probe→read reopen window. `O_NOFOLLOW`
 * fails the open closed if the final component was swapped to a symlink between the resolve and the open: `real`
 * is already canonical, so its final component is NEVER legitimately a symlink (the callers resolved any
 * in-scope symlink to its target first), and `O_NOFOLLOW` therefore rejects ONLY a swap — never a valid target.
 * It is a no-op on Windows (the same residual the append/temp write paths document; Node exposes no `openat` to
 * also pin the PARENT directory). `O_NONBLOCK` opens a FIFO/device WITHOUT blocking — a reader-less FIFO would
 * otherwise hang the open indefinitely (and `fs.open` takes no `AbortSignal`, so the dispatch could not even be
 * cancelled) — and the fstat below then fails any non-regular file closed. `sizeLimit` bounds the read so an
 * over-budget file is never loaded just to be rejected.
 *
 * HARD-LINK ALIASING (`rejectAliased`): `realpath()` resolves symlinks but NOT hard links, so a regular file
 * INSIDE the jail can be a second name for an inode whose OTHER name is OUTSIDE the jail (an SSH key) — the
 * "realpath ∈ scope ⇒ content ∈ scope" invariant the jail relies on does not hold for a hard link, and neither
 * `O_NOFOLLOW` (guards only a symlinked final component) nor the scope check (sees only the in-scope name) catches
 * it. `st.nlink > 1` on the OPENED fd is the race-free signal (same inode the bytes come from); a hard-linked
 * regular file is refused (`kind: 'aliased'`) exactly like a symlink. Gated on `isFile()` (a directory
 * legitimately has `nlink > 1`). `rejectAliased` is `false` only for the unjailed `full` tier — where a benign
 * in-scope hard link (e.g. a pnpm content-store link under `node_modules`) is read normally; the jailed tiers
 * refuse it, trading that read for the aliasing-exfiltration guarantee.
 *
 * Text reads validate UTF-8 without replacement decoding and refuse NUL bytes. A bounded byte seek in a
 * larger file inspects the binary prefix and requested slice/boundaries only; it makes no claim about the
 * unscanned bytes and establishes no full-source edit evidence.
 *
 * Exported for direct security testing of the post-jail fd guard (the no-follow / single-fd / no-hard-link
 * properties), which a black-box `readFile` test cannot reach because the jail already resolves any symlink to
 * its canonical target.
 */
export async function readJailedFile(
  real: string,
  sizeLimit: number,
  rejectAliased = true,
  range?: FsReadRange,
  signal?: AbortSignalLike,
  budget?: { remaining: number },
  stage?: FsStageInventory,
): Promise<JailedRead> {
  throwIfAborted(signal);
  // Windows ignores O_NOFOLLOW. Refuse an already-planted final link explicitly there;
  // this is a stable-path guard, not a promise to close same-user syscall races.
  async function isWindowsDirectory(): Promise<boolean> {
    const entry = await lstat(real);
    if (entry.isSymbolicLink())
      throw new FsScopeDeniedError('read_file: refusing to read through a symlink');
    return entry.isDirectory();
  }
  if (process.platform === 'win32' && (await isWindowsDirectory())) return { kind: 'directory' };
  const handle = await open(
    real,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  ).catch((error: unknown) => {
    const code = errnoCode(error);
    if (code === 'ELOOP' || code === 'ENOTDIR') {
      throw new FsScopeDeniedError('read_file: refusing to read through a symlink');
    }
    if (code === 'EISDIR') {
      // Some platforms reject `open(dir, O_RDONLY)` outright (Linux/macOS allow it; we detect the dir from the
      // fd's fstat below). Normalize to the same directory outcome so the caller sees one behavior everywhere.
      throw new FsCapabilityError('read_file: the path is a directory, not a file');
    }
    throw error;
  });
  try {
    const readChunk = async (
      buffer: Buffer,
      offset: number,
      length: number,
      position: number,
    ): Promise<number> => {
      throwIfAborted(signal);
      const admitted = budget === undefined ? length : Math.min(length, budget.remaining);
      if (admitted <= 0) throw new FsReadBudgetError('search_files: source byte budget reached');
      const { bytesRead } = await handle.read(buffer, offset, admitted, position);
      if (budget !== undefined) budget.remaining -= bytesRead;
      return bytesRead;
    };
    throwIfAborted(signal);
    const st = await handle.stat();
    if (stage !== undefined)
      await stage.assertReadIdentity(real, await handle.stat({ bigint: true }));
    if (st.isDirectory()) return { kind: 'directory' };
    // Only a REGULAR file is readable. A FIFO / socket / device fails closed here — and because the open used
    // O_NONBLOCK, a reader-less FIFO returned the fd immediately rather than blocking the dispatch. The fstat is
    // authoritative on the OPENED inode, so this guard needs no pre-open path-stat (which would reintroduce the
    // read TOCTOU the single-fd design closes).
    if (!st.isFile()) return { kind: 'special' };
    // Hard-link aliasing guard (see the doc block): a regular file with more than one link may share its inode
    // with a name outside the jail, so a jailed tier refuses it here — race-free on the OPENED fd, before any
    // byte is read. `full` (unjailed) passes `rejectAliased: false` so a benign in-scope hard link still reads.
    if (rejectAliased && st.nlink > 1) return { kind: 'aliased' };
    const privacy = await diagnosticObject(handle.fd, st.nlink > 1 || (st.mode & 0o777) === 0o600);
    if (privacy) return { kind: privacy };
    const probe = Buffer.allocUnsafe(Math.min(BINARY_PROBE_BYTES, st.size));
    const probed = probe.length > 0 ? await readChunk(probe, 0, probe.length, 0) : 0;
    if (probe.subarray(0, probed).includes(0)) return { kind: 'binary', fullReadBytes: 0 };
    function validateRange(): void {
      if (
        range !== undefined &&
        (!Number.isSafeInteger(range.start) ||
          !Number.isSafeInteger(range.end) ||
          range.start < (range.unit === 'lines' ? 1 : 0) ||
          range.end < range.start ||
          (range.unit === 'bytes' && range.end > st.size))
      ) {
        throw new FsCapabilityError('read_file: invalid or out-of-file range');
      }
    }
    validateRange();
    const seek = range?.unit === 'bytes' && st.size > sizeLimit;
    if (st.size > sizeLimit && !seek) return { kind: 'oversize', size: st.size };
    const startByte = seek ? range.start : 0;
    const length = seek ? range.end - range.start : st.size;
    if (length > sizeLimit) return { kind: 'oversize', size: length };
    const content = Buffer.alloc(length);
    // Whole-file reads reuse the binary prefix, so every source byte is read and charged once.
    async function readContent(): Promise<void> {
      let offset = seek ? 0 : probe.copy(content, 0, 0, probed);
      while (offset < length) {
        const bytesRead = await readChunk(
          content,
          offset,
          Math.min(length - offset, 64 * 1024),
          startByte + offset,
        );
        if (bytesRead === 0) throw new FsCapabilityError('read_file: file changed during read');
        offset += bytesRead;
      }
    }
    await readContent();
    const after = await handle.stat();
    throwIfAborted(signal);
    if (
      st.size !== after.size ||
      st.mtimeMs !== after.mtimeMs ||
      st.ctimeMs !== after.ctimeMs ||
      st.ino !== after.ino ||
      st.nlink !== after.nlink
    )
      throw new FsCapabilityError('read_file: file changed during read');
    async function finishRead(): Promise<JailedRead> {
      let from = startByte;
      let to = startByte + length;
      if (range?.unit === 'bytes') {
        from = range.start;
        to = range.end;
      }
      let clippedTo: number | undefined;
      if (range?.unit === 'lines') {
        const bounds = lineReadBounds(content, range);
        ({ from, to } = bounds);
        if (bounds.clipped) clippedTo = bounds.endLine;
      }
      async function validateSeekBoundaries(from: number, to: number): Promise<void> {
        for (const boundary of [from, to]) {
          if (boundary < st.size) {
            const boundaryProbe = Buffer.alloc(1);
            const bytesRead = await readChunk(boundaryProbe, 0, 1, boundary);
            if (bytesRead !== 1 || ((boundaryProbe[0] ?? 0) & 0xc0) === 0x80)
              throw new FsCapabilityError('read_file: byte range cuts a UTF-8 sequence');
          }
        }
      }
      async function validateText(from: number, to: number): Promise<boolean> {
        if (!seek && range?.unit === 'bytes') {
          for (const boundary of [from, to])
            if (boundary < content.length && ((content[boundary] ?? 0) & 0xc0) === 0x80)
              throw new FsCapabilityError('read_file: byte range cuts a UTF-8 sequence');
        }
        if (!seek) {
          try {
            new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(content);
          } catch {
            return false;
          }
          if (content.includes(0)) return false;
        } else {
          await validateSeekBoundaries(from, to);
        }
        return true;
      }
      if (!(await validateText(from, to))) return { kind: 'binary', fullReadBytes: st.size };
      const bytes = seek ? content : content.subarray(from, to);
      const digest = seek ? undefined : createHash('sha256').update(content).digest('hex');
      return {
        kind: 'file',
        bytes,
        size: st.size,
        mtimeMs: st.mtimeMs,
        ...(range === undefined
          ? {}
          : {
              range: {
                ...range,
                // A clipped line range reports the lines actually delivered and what was asked for.
                ...(clippedTo === undefined ? {} : { end: clippedTo, requestedEnd: range.end }),
                startByte: from,
                endByte: to,
                omittedBytes: st.size - (to - from),
              },
            }),
        ...(digest === undefined ? {} : { digest }),
      };
    }
    return await finishRead();
  } finally {
    await handle.close();
  }
}

/* ------------------------------------------------------------------------------------------------ *
 * write_file
 * ------------------------------------------------------------------------------------------------ */

/**
 * Protected paths NO mode (auto included) may write — even where the fs jail would allow them
 * ([ADR-0057](../../../../../docs/decisions/0057-cli-chat-modes-and-per-tool-approval.md)). `.git/`,
 * `.relavium/`, and `.ssh/` are matched by a path SEGMENT (so a `.gitignore` / `.relaviumrc` FILE is not
 * protected — only the directories; a whole `.ssh/` is protected because *nothing* good comes of an agent
 * writing into it — `authorized_keys`, `config`'s `ProxyCommand`, `id_*`, `rc` are all persistence/RCE
 * vectors); the auto-sourced startup / config files below — every one of which executes code on the next
 * shell, X login, or `git` invocation (`.gitconfig`'s `core.hooksPath` / `[alias] x = !cmd` ⇒ RCE) — are
 * matched by BASENAME. This is the secure FLOOR, not an exhaustive catalogue: it deliberately does NOT cover
 * directory-pattern sources (fish `conf.d/*.fish`), OS launch agents (`~/Library/LaunchAgents/*.plist`), or
 * editor auto-run config — those are out of the basename model's reach and rely on the fs jail + approval.
 *
 * {@link foldPathComponent} conservatively folds policy labels, including Unicode case aliases: it
 * takes the part before the first `:` (Win32 NTFS `name::$DATA` / `name:stream` addresses the SAME default
 * stream as `name`, so `.gitconfig::$DATA` must fold to `.gitconfig`), closes case equivalence (a case-insensitive FS / a
 * `.GIT` variant must not slip through), AND strips trailing dots/spaces — Win32 silently drops those at open
 * time, so `write_file('.bashrc.')` / `'.git '` would otherwise land on the REAL protected target while the
 * unfolded name missed the set. Folding always (not only on win32) over-denies a genuinely-distinct `.git.` or
 * a POSIX `a:b` on a case-sensitive FS, which is the safe direction. The canonical target re-check in {@link prepareWrite}
 * additionally canonicalizes a Win32 8.3 short-name alias (`GITCON~1` → `.gitconfig`) of an EXISTING target.
 */
/** Permanently reserved for host-owned ADR-0125 staging, including before any stage exists. */
export const FS_STAGE_DIRECTORY = '.relavium-fs-stage-v1';
/** A reserved stage component is never model filesystem authority. */
export function isFsStagePath(path: string): boolean {
  return path.split(/[\\/]/).some((part) => {
    const folded = foldPathComponent(part);
    return (
      folded === FS_PRIVATE_INDEX_PARENT ||
      folded === FS_STAGE_DIRECTORY ||
      folded.startsWith(`${FS_STAGE_DIRECTORY}.`) ||
      folded.startsWith(SKILL_IMPORT_STAGE_PREFIX) ||
      isReviewedTextStageName(folded)
    );
  });
}
const PROTECTED_DIR_SEGMENTS: ReadonlySet<string> = new Set([
  '.git',
  '.relavium-diagnostics',
  '.relavium',
  '.ssh',
  FS_STAGE_DIRECTORY,
  FS_PRIVATE_INDEX_PARENT,
]);
/**
 * Directories named by a RUN of consecutive segments (a bare `git` elsewhere must stay writable), refused to WRITE. `~/.config/git/`
 * is the XDG user-global git configuration: git reads its `config` exactly as it reads `~/.gitconfig` (`core.fsmonitor`,
 * `core.sshCommand`, `[alias] x = !cmd`), and `git_status` runs with no card, so a write there is a command that runs on the next git
 * call. The whole directory is refused (`ignore` and `attributes` are read by every git command as well).
 */
const PROTECTED_DIR_RUNS: ReadonlyArray<readonly string[]> = [['.config', 'git']];
const PROTECTED_RC_BASENAMES: ReadonlySet<string> = new Set([
  '.bashrc',
  '.bash_profile',
  '.bash_login',
  '.bash_logout',
  '.bash_aliases', // sourced by the default Debian/Ubuntu .bashrc
  '.profile',
  '.zshrc',
  '.zprofile',
  '.zshenv',
  '.zlogin',
  '.zlogout',
  '.cshrc',
  '.tcshrc',
  '.kshrc',
  '.login',
  '.xprofile', // X11 login scripts — executed at graphical login
  '.xinitrc',
  '.xsession',
  '.gitconfig', // user-global git config — core.hooksPath / `[alias] x = !cmd` ⇒ RCE on the next git command
  'config.fish', // fish — ~/.config/fish/config.fish
  'profile.ps1',
  'microsoft.powershell_profile.ps1', // PowerShell profiles
]);

/**
 * Whether an absolute path is protected — a `.git`/`.relavium`/`.ssh` directory segment, or a startup/config
 * basename. The pure predicate behind {@link assertNotProtectedPath}; exported so a caller (the ADR-0057 chat
 * `auto`-mode approval, which falls back to an explicit prompt on a protected target) can classify a target
 * WITHOUT triggering the throw — the two share exactly one protected-paths definition.
 */
export function isProtectedPath(absoluteTarget: string): boolean {
  return isProtectedLexicalPath(absoluteTarget) || isSensitiveReadPath(absoluteTarget);
}

/**
 * The **lexical** arm of {@link isProtectedPath}: a `.git`/`.relavium`/`.ssh` directory segment, a host-owned stage
 * component, or a startup/config basename. It is decided from the path TEXT alone, so its outcome is the same for every
 * state of the target (it exists or not, a link or a file) and a refusal built on it carries no probe oracle — which
 * is the test [ADR-0117](../../../../../docs/decisions/0117-a-denied-tool-call-returns-to-the-model.md) sets for a
 * refusal that may return to the model. The credential-store arm ({@link isSensitiveReadPath}) is decided from the text
 * as well and returns with the same text (ADR-0174 §3.6); every check made after a path is resolved stays fatal.
 */
export function isProtectedLexicalPath(absoluteTarget: string): boolean {
  const folded = absoluteTarget.split(/[\\/]/).map((component) => foldPathComponent(component));
  if (
    folded.some(
      (segment) =>
        PROTECTED_DIR_SEGMENTS.has(segment) || segment.startsWith(SKILL_IMPORT_STAGE_PREFIX),
    )
  )
    return true;
  if (PROTECTED_DIR_RUNS.some((run) => hasSegmentRun(folded, run))) return true;
  return PROTECTED_RC_BASENAMES.has(folded.at(-1) ?? '');
}

/** Deny a write to a protected path (a `.git`/`.relavium`/`.ssh` directory, or a startup/config file). FATAL. */
export function isProtectedPolicyPath(absoluteTarget: string, policy?: FsPathPolicy): boolean {
  return (
    policy === undefined ? [absoluteTarget] : fsPolicyFloorPaths(policy, absoluteTarget)
  ).some(isProtectedPath);
}

function assertNotProtectedPath(absoluteTarget: string, policy?: FsPathPolicy): void {
  if (isProtectedPolicyPath(absoluteTarget, policy)) {
    throw new FsScopeDeniedError(
      'write_file: refusing to write a protected directory, credential store or shell startup file',
    );
  }
}

/**
 * The model-facing refusal of the lexical protected-path arm: ONE fixed text, naming neither the protected list nor
 * the target, so it is the same for every target state ([ADR-0117](../../../../../docs/decisions/0117-a-denied-tool-call-returns-to-the-model.md) §2).
 */
export function protectedPathRefusal(tool: string): string {
  return `${tool}: this path is protected and cannot be written; ask the user to make the change if it is needed`;
}

/** The refusal of `write_file`, the tool every write was named after before the others had a name of their own. */
export const PROTECTED_PATH_REFUSAL = protectedPathRefusal('write_file');

/**
 * The FIRST protected-path check of a write, made on the lexical target before any filesystem resolution: the
 * lexical arm ({@link isProtectedLexicalPath}) and the credential arm ({@link isSensitiveReadPath}, ADR-0174 §3.6: a model
 * that names `.env` or `.ssh/id_rsa` is told so and goes on, as it is on the read side) are refusals the model can
 * answer, so each is `recoverable` and returns to the model with one fixed text for both. Both are decided on the lexical
 * views alone (no scratch-subtree `lstat`), so the outcome is a function of the path text and carries no probe oracle.
 * Everything the text does not decide (a link into a store, a canonical path that only resolution reveals, the operator
 * skill store) is checked afterwards by {@link assertNotProtectedPath} and {@link assertNotSensitiveReadPath} and stays fatal.
 */
function assertLexicalPathNotProtected(
  lexicalTarget: string,
  policy?: FsPathPolicy,
  tool = 'write_file',
): void {
  const views =
    policy === undefined ? [lexicalTarget] : fsPolicyLexicalFloorPaths(policy, lexicalTarget);
  if (
    views.some(isProtectedLexicalPath) ||
    (tool === 'write_file' && views.some(protectedWriteParent))
  ) {
    throw new FsScopeDeniedError(protectedPathRefusal(tool), {
      recoverable: true,
      protectedWrite: true,
    });
  }
  if (policy !== undefined && fsPolicyOperatorSkillPath(policy, lexicalTarget)) return;
  if (views.some(isSensitiveReadPath)) {
    throw new FsScopeDeniedError(protectedPathRefusal(tool), {
      recoverable: true,
      protectedWrite: true,
    });
  }
}

/**
 * Directory segments whose contents are refused to READ in every mode/tier — a whole `.ssh/` (private keys,
 * `authorized_keys`, `known_hosts`) and `.relavium/` (this CLI's local config/secrets dir). Narrower than the
 * write floor's {@link PROTECTED_DIR_SEGMENTS} (which also blocks whole `.git/` for WRITE-side hook RCE, a
 * concern that does not apply to a read) — reads leak CONFIDENTIALITY, so the read floor targets the
 * secret/credential stores specifically.
 *
 * Only a host-issued, identity-checked scratch descriptor may exempt its exact ancestor `.relavium`.
 * Ordinary invocation roots never override this floor (ADR-0105).
 */
const SENSITIVE_READ_DIR_SEGMENTS: ReadonlySet<string> = new Set([
  '.ssh',
  '.relavium-diagnostics',
  '.relavium',
  FS_STAGE_DIRECTORY,
  FS_PRIVATE_INDEX_PARENT,
  '.aws',
  '.kube',
  '.azure',
  '.terraform.d',
  'gcloud', // Unix XDG and Windows APPDATA stores include token databases and credential-bearing configurations.
  'legacy_credentials',
  '.gnupg', // GnuPG home — private-keys-v1.d, secring, trustdb.
  '.password-store', // `pass` — one GPG-encrypted file per secret.
  // `.env` as a DIRECTORY (some tooling stores per-environment secrets as `.env/production`, etc.) — the basename
  // check below only catches a `.env` FILE, so anything NESTED under a `.env/` dir needs the segment guard too.
  // Over-denying a rare `.env` virtualenv read is the safe direction for a confidentiality floor.
  '.env',
]);
/**
 * Credential stores named by a RUN of consecutive directory segments. The single-segment set above cannot hold
 * them without over-denying a bare `keyrings`, `op` or `Keychains` elsewhere; these only match the real nesting.
 * Segments are folded (lower-case), like every other comparison here.
 */
const SENSITIVE_READ_DIR_RUNS: ReadonlyArray<readonly string[]> = [
  ['library', 'keychains'], // macOS login/system keychain databases
  ['.local', 'share', 'keyrings'], // GNOME Keyring (login.keyring)
  ['.config', 'op'], // 1Password CLI configuration
  ['.config', 'gnupg'], // XDG GnuPG home (`$XDG_CONFIG_HOME/gnupg`) — private-keys-v1.d, trustdb
];
/** Directory names GitHub CLI keeps its `hosts.yml` in: `~/.config/gh` and Windows `%APPDATA%\GitHub CLI` (folded). */
const GITHUB_CLI_DIRECTORIES: ReadonlySet<string> = new Set(['gh', 'github cli']);
function hasSegmentRun(folded: readonly string[], run: readonly string[]): boolean {
  for (let start = 0; start + run.length <= folded.length; start++) {
    if (run.every((part, offset) => folded[start + offset] === part)) return true;
  }
  return false;
}
/** Credential/secret dotfiles refused to READ by basename (git creds, npm/pypi/pg/netrc tokens). */
const SENSITIVE_READ_BASENAMES: ReadonlySet<string> = new Set([
  '.gitconfig', // user-global git config — `[credential]`, insteadOf URLs with embedded tokens
  '.git-credentials', // git `store` helper — verbatim `https://user:TOKEN@host` lines (the plaintext token store)
  '.netrc',
  '.npmrc', // `_authToken`
  '.pypirc',
  '.pgpass',
  '.envrc', // direnv — an in-repo shell file that routinely holds `export AWS_SECRET_ACCESS_KEY=…` (NOT a `.env*`)
  '.dockercfg', // legacy Docker registry auth (pre-`config.json`) — plaintext base64 `auth` credentials
  'application_default_credentials.json',
  'credentials.tfrc.json',
  '.terraformrc', // Unix CLI config supports token-bearing credentials blocks.
  'terraform.rc', // Windows CLI config in APPDATA supports the same credentials blocks.
]);

/**
 * Whether an absolute path is a secret/credential store that must never be read into the model's context (and
 * thence to the provider): under a `.ssh`/`.relavium`/`.aws` segment, a `.env` / `.env.*` dotenv file, a
 * `.docker/config.json` (registry auth), a repo-local `.git/config` or `config.worktree` (remote-URL credentials), or a
 * credential dotfile. The read-side confidentiality analogue of {@link isProtectedPath}; exported for direct
 * testing. Folds each component like the write floor (NTFS ADS / case / trailing dot-space). This floor is the
 * one control the CLI `@`-mention read (2.5.D / [ADR-0061](../../../../../docs/decisions/0061-cli-input-layer-file-injection-and-shell-escape.md))
 * shares with `read_file`; the `.env`/`.aws`/`.docker` members were added there and strengthen `read_file` on
 * every surface.
 */
export function isSensitiveReadPath(absoluteTarget: string): boolean {
  if (isFsStagePath(absoluteTarget)) return true;
  const raw = absoluteTarget.split(/[\\/]/);
  const folded = raw.map((component) => foldPathComponent(component));
  for (const segment of folded) {
    if (SENSITIVE_READ_DIR_SEGMENTS.has(segment)) return true;
  }
  // This predicate is exported, so it may see an unnormalised path: an empty (`Library//Keychains`) or `.`
  // (`Library/./Keychains`) segment must not split a multi-segment credential store. Only the run and parent
  // comparisons look at the cleaned sequence; a `..` segment is left in place (it folds to an empty, never-matching one).
  const significant = folded.filter((_, index) => raw[index] !== '' && raw[index] !== '.');
  if (SENSITIVE_READ_DIR_RUNS.some((run) => hasSegmentRun(significant, run))) return true;
  const base = folded.at(-1) ?? '';
  return sensitiveFileName(base, significant.at(-2), folded);
}

// A proposed directory can itself occupy the name of a credential file.
// Check the lexical components before the first lookup, including the
// absent, regular-file and alias cases. Scratch exemptions apply to views.
function protectedWriteParent(path: string): boolean {
  const parts = path.split(/[\\/]/).map((part) => foldPathComponent(part));
  return parts.some(
    (base, index) =>
      index < parts.length - 1 &&
      (PROTECTED_RC_BASENAMES.has(base) || sensitiveFileName(base, parts[index - 1], parts, index)),
  );
}

function sensitiveFileName(
  base: string,
  parent: string | undefined,
  folded: readonly string[],
  end = folded.length,
): boolean {
  if (base === 'hosts.yml' && GITHUB_CLI_DIRECTORIES.has(parent ?? '')) return true;
  if (base === '.env' || base.startsWith('.env.')) return true;
  if (base === 'config.json' && folded.slice(0, end).includes('.docker')) return true;
  if (
    (base === 'config' || base === 'config.worktree') &&
    folded.some((segment, index) => index < end && (segment === '.git' || segment.endsWith('.git')))
  )
    return true;
  if (base === 'credentials' && folded.slice(0, end).includes('git')) return true;
  return SENSITIVE_READ_BASENAMES.has(base);
}

/** Discovery prunes refused scratch descendants; explicit accesses still throw. Root identity is admitted separately. */
function isSensitivePolicyReadPath(path: string, policy: FsPathPolicy | undefined): boolean {
  try {
    if (policy !== undefined && fsPolicyOperatorSkillPath(policy, path)) return true;
    return (policy === undefined ? [path] : fsPolicyFloorPaths(policy, path)).some(
      isSensitiveReadPath,
    );
  } catch (error) {
    if (error instanceof FsPolicyError) return true;
    throw error;
  }
}

/** The tools whose lexical read refusal names them, spelled as their other refusals spell them. */
type SensitiveReadTool = 'read_file' | 'list_directory' | 'discovery';

/**
 * The model-facing refusal of the lexical confidentiality arm of a read: ONE fixed sentence per tool, naming neither the
 * confidential list nor the target, so it is the same whether or not the target exists
 * ([ADR-0117](../../../../../docs/decisions/0117-a-denied-tool-call-returns-to-the-model.md) §2 and its 2026-12-01
 * amendment). It also says what the model can still do: ask the person to share the content.
 */
export function sensitiveReadRefusal(tool: SensitiveReadTool): string {
  return `${tool}: this path is confidential and cannot be read; ask the user to share any content you need`;
}

/**
 * The FIRST confidentiality check of a read, made on the lexical target before any filesystem resolution: a path whose
 * TEXT names a credential/secret store (the same predicate as {@link isSensitiveReadPath}) is a refusal the model can
 * answer, so it is `recoverable` and returns to the model with {@link sensitiveReadRefusal}. The views are the lexical
 * ones — no scratch-subtree `lstat` — so the outcome is a function of the path text alone and carries no probe oracle.
 * {@link assertNotSensitiveReadPath} still runs afterwards, on the same text with the inspecting views and then on the
 * resolved path, and stays fatal: a link into a store is revealed only by resolution, and saying so would tell the model
 * which names are links. The operator skill store keeps its own fatal refusal, so it is left to that check.
 */
function assertLexicalPathNotSensitiveRead(
  lexicalTarget: string,
  policy: FsPathPolicy | undefined,
  tool: SensitiveReadTool,
): void {
  if (policy !== undefined && fsPolicyOperatorSkillPath(policy, lexicalTarget)) return;
  const views =
    policy === undefined ? [lexicalTarget] : fsPolicyLexicalFloorPaths(policy, lexicalTarget);
  if (views.some(isSensitiveReadPath)) {
    throw new FsScopeDeniedError(sensitiveReadRefusal(tool), { recoverable: true });
  }
}

/** Deny a read of a secret/credential store (`.ssh`/`.relavium`, a git `config`, a credential dotfile). FATAL. */
function assertNotSensitiveReadPath(absoluteTarget: string, policy?: FsPathPolicy): void {
  if (policy !== undefined && fsPolicyOperatorSkillPath(policy, absoluteTarget))
    throw new FsScopeDeniedError(
      'refusing to read the operator skill store through filesystem tools',
    );
  if (
    (policy === undefined ? [absoluteTarget] : fsPolicyFloorPaths(policy, absoluteTarget)).some(
      isSensitiveReadPath,
    )
  ) {
    throw new FsScopeDeniedError(
      'refusing to read a credential/secret store (.ssh / .relavium / .aws / .env or .env.* / .docker config / a git config or credential dotfile) — ask the user to share any needed content instead',
    );
  }
}

interface PreparedSnapshot {
  readonly dev: bigint;
  readonly ino: bigint;
  readonly birthtimeNs: bigint;
  readonly mode: bigint;
  readonly uid: bigint;
  readonly gid: bigint;
  readonly size: bigint;
  readonly mtimeNs: bigint;
  readonly ctimeNs: bigint;
  readonly digest: string;
  readonly text: string;
}

// Discovery does not read file contents. Check a private or multiply linked
// candidate through its own handle before admitting its name or metadata.
async function hiddenDiagnosticEntry(path: string, identity: BigIntStats): Promise<boolean> {
  if (!identity.isFile() || (identity.nlink === 1n && (identity.mode & 0o777n) !== 0o600n))
    return false;
  if (process.platform !== 'darwin' && process.platform !== 'linux') return false;
  try {
    const handle = await open(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const current = await handle.stat({ bigint: true });
      if (!current.isFile() || current.dev !== identity.dev || current.ino !== identity.ino)
        return true;
      return (await diagnosticObject(handle.fd, true)) !== false;
    } finally {
      await handle.close();
    }
  } catch {
    return true;
  }
}

function privateReadRefusal(reason: 'private' | 'unverified') {
  return reason === 'private'
    ? 'Refusing a private diagnostic file.'
    : 'Cannot check file privacy. Verify the native filesystem component in this installation.';
}

async function openFileSnapshot(
  target: string,
  maxBytes: number,
  signal: AbortSignalLike | undefined,
  stage: FsStageInventory,
  allowLarge: boolean,
): Promise<{ info: BigIntStats; bytes: Buffer | undefined } | null> {
  await assertNotSymlink(target);
  const handle = await open(
    target,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  ).catch((error: unknown) => {
    if (errnoCode(error) === 'ENOENT') return undefined;
    if (errnoCode(error) === 'ELOOP' || errnoCode(error) === 'ENOTDIR')
      throw new FsScopeDeniedError('refusing a symlink or unsafe target');
    throw error;
  });
  if (handle === undefined) return null;
  try {
    const info = await handle.stat({ bigint: true });
    await stage.assertReadIdentity(target, info);
    if (info.isDirectory()) throw new FsCapabilityError('the target is a directory');
    if (!info.isFile() || info.nlink !== 1n)
      throw new FsScopeDeniedError('refusing a non-regular or hard-linked file');
    const privacy = await diagnosticObject(handle.fd, (info.mode & 0o777n) === 0o600n);
    if (privacy) throw new FsScopeDeniedError(privateReadRefusal(privacy));
    if (info.size > BigInt(maxBytes)) {
      if (allowLarge) return { info, bytes: undefined };
      throw new ToolPreparationError('diff_limit');
    }
    const bytes = Buffer.alloc(Number(info.size));
    let offset = 0;
    while (offset < bytes.length) {
      throwIfAborted(signal);
      const result = await handle.read(
        bytes,
        offset,
        Math.min(65536, bytes.length - offset),
        offset,
      );
      if (result.bytesRead === 0) throw new ToolPreparationError('stale_file');
      offset += result.bytesRead;
    }
    const after = await handle.stat({ bigint: true });
    if (
      info.dev !== after.dev ||
      info.ino !== after.ino ||
      info.size !== after.size ||
      info.mtimeNs !== after.mtimeNs ||
      info.ctimeNs !== after.ctimeNs ||
      after.nlink !== 1n
    )
      throw new ToolPreparationError('stale_file');
    return { info, bytes };
  } finally {
    await handle.close();
  }
}

async function snapshotPrepared(
  target: string,
  maxBytes: number,
  signal: AbortSignalLike | undefined,
  stage: FsStageInventory,
): Promise<PreparedSnapshot | null> {
  const snapshot = await openFileSnapshot(target, maxBytes, signal, stage, false);
  if (snapshot === null) return null;
  const { info, bytes } = snapshot;
  if (bytes === undefined) throw new ToolPreparationError('diff_limit');
  if (bytes.includes(0)) throw new ToolPreparationError('unsupported_text');
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new ToolPreparationError('unsupported_text');
  }
  return {
    dev: info.dev,
    ino: info.ino,
    birthtimeNs: info.birthtimeNs,
    mode: info.mode,
    uid: info.uid,
    gid: info.gid,
    size: info.size,
    mtimeNs: info.mtimeNs,
    ctimeNs: info.ctimeNs,
    digest: createHash('sha256').update(bytes).digest('hex'),
    text,
  };
}
function equalSnapshot(a: PreparedSnapshot | null, b: PreparedSnapshot | null): boolean {
  return a === null
    ? b === null
    : b !== null &&
        a.dev === b.dev &&
        a.ino === b.ino &&
        a.birthtimeNs === b.birthtimeNs &&
        a.mode === b.mode &&
        a.uid === b.uid &&
        a.gid === b.gid &&
        a.size === b.size &&
        a.mtimeNs === b.mtimeNs &&
        a.ctimeNs === b.ctimeNs &&
        a.digest === b.digest;
}

/**
 * The lexical directories above `start` that do not exist yet (deepest first) and the first one that does. Climbs
 * only past a proven-missing entry (`lstat` ENOENT), so a dangling link is never mistaken for absence.
 */
async function missingParentChain(start: string): Promise<{ existing: string; missing: string[] }> {
  const missing: string[] = [];
  let cursor = start;
  while (true) {
    try {
      await lstat(cursor);
      return { existing: cursor, missing };
    } catch (error) {
      if (errnoCode(error) !== 'ENOENT') throw error;
      missing.push(cursor);
      const next = dirname(cursor);
      if (next === cursor) throw nativeWriteAttentionFailure();
      cursor = next;
    }
  }
}

/**
 * Where a not-yet-existing parent directory will really be once created: the deepest existing REAL ancestor
 * (`deepest`, already realpath'd and floor-checked) followed by the remaining lexical names. `existing` is the
 * lexical ancestor that `deepest` is the real path of, so a later directory maps to `join(deepest, relative(existing, dir))`.
 */
async function predictCreatedParent(
  parent: string,
  deepest: string,
): Promise<{ existing: string; canonical: string; count: number; missing: readonly string[] }> {
  const { existing, missing } = await missingParentChain(parent);
  // `deepest` came from the same lexical climb; if the two disagree the tree changed under us.
  if ((await realpath(existing).catch(() => undefined)) !== deepest)
    throw new ToolPreparationError('stale_file');
  return {
    existing,
    canonical: join(deepest, relative(existing, parent)),
    count: missing.length,
    missing,
  };
}

async function admitWriteTarget(
  config: NodeFsCapabilityConfig,
  path: string,
  signal: AbortSignalLike | undefined,
  stage: FsStageInventory,
  tool = 'write_file',
) {
  throwIfAborted(signal);
  if (path.includes('\0') || path.length > 4096 || Buffer.byteLength(path, 'utf8') > 4096)
    throw new FsCapabilityError('write_file: the target path is too long');
  if (Buffer.from(path, 'utf8').toString('utf8') !== path)
    throw new ToolPreparationError('unsupported_text');
  const lexical = lexicalTarget(config, path);
  // The first check of every write, before the native floor and any resolution: recoverable, returns to the model (ADR-0117, ADR-0174 §3.6).
  assertLexicalPathNotProtected(lexical, config.pathPolicy, tool);
  const nativeFloor = await captureNativeRuntimeWriteFloor();
  nativeFloor.assertPath(lexical);
  assertNotProtectedPath(lexical, config.pathPolicy); // a credential store (the other arm): fatal
  assertNotSensitiveReadPath(lexical, config.pathPolicy);
  const inScope = buildScopeChecker(config);
  const parent = dirname(lexical);
  const deepest = await deepestExistingReal(parent, {
    realpath,
    lstat,
    dirname,
    isMissing: (error) => errnoCode(error) === 'ENOENT',
  });
  nativeFloor.assertPath(deepest);
  assertInScope(inScope, deepest);
  assertFsPolicyPath(config.pathPolicy, lexical, deepest);
  assertNotProtectedPath(deepest, config.pathPolicy);
  const ancestor = await stat(deepest, { bigint: true });
  const parentReal = await realpath(parent).catch((error: unknown) => {
    if (errnoCode(error) === 'ENOENT') return undefined;
    throw error;
  });
  const target = parentReal === undefined ? undefined : join(parentReal, basename(lexical));
  // The canonical path the bytes will land at. An existing parent is already canonical; a MISSING one is predicted as
  // the deepest existing real ancestor plus the remaining lexical names, because an ancestor that is a link would
  // otherwise make the card name a path the write never touches (the card is the person's consent).
  const predicted =
    parentReal === undefined
      ? await predictCreatedParent(parent, deepest)
      : { existing: parent, canonical: parentReal, count: 0, missing: [] };
  const intendedParent = predicted.canonical;
  const intendedTarget = join(intendedParent, basename(lexical));
  function admitResolvedParents(path: string): void {
    if (tool !== 'write_file') return;
    const views =
      config.pathPolicy === undefined ? [path] : fsPolicyFloorPaths(config.pathPolicy, path);
    // Resolving an alias can expose a protected component above even the
    // deepest existing directory. A refusal based on resolution stays fatal.
    if (views.some(protectedWriteParent)) throw new FsScopeDeniedError(PROTECTED_PATH_REFUSAL);
  }
  function admitTarget(targetPath: string): void {
    admitResolvedParents(targetPath);
    nativeFloor.assertPath(targetPath);
    assertInScope(inScope, intendedParent);
    assertFsPolicyPath(config.pathPolicy, lexical, targetPath);
    assertNotProtectedPath(targetPath, config.pathPolicy);
    assertNotSensitiveReadPath(targetPath, config.pathPolicy);
  }
  async function resolveTarget(targetPath: string): Promise<string | undefined> {
    admitTarget(targetPath);
    const canonicalTarget = await realpath(targetPath).catch((error: unknown) => {
      if (errnoCode(error) === 'ENOENT') return undefined;
      throw error;
    });
    if (canonicalTarget !== undefined) {
      nativeFloor.assertPath(canonicalTarget);
      admitResolvedParents(canonicalTarget);
      assertNotProtectedPath(canonicalTarget, config.pathPolicy);
      assertNotSensitiveReadPath(canonicalTarget, config.pathPolicy);
      stage.assertIdentity(await stat(canonicalTarget, { bigint: true }));
    }
    return canonicalTarget;
  }
  const canonicalTarget = target === undefined ? undefined : await resolveTarget(target);
  // Same floors on the predicted canonical path as an existing parent gets: a credential store or protected location
  // that only the canonical spelling reveals is refused here, before the card exists.
  if (target === undefined) admitTarget(intendedTarget);
  if (tool === 'write_file') {
    // Resolve the *entire* plan before disclosing absence or offering to
    // create anything. An alias can expose a protected compound name.
    for (const directory of predicted.missing) {
      const resolved = join(deepest, relative(predicted.existing, directory));
      nativeFloor.assertPath(directory);
      nativeFloor.assertPath(resolved);
      assertInScope(inScope, resolved);
      assertFsPolicyPath(config.pathPolicy, directory, resolved);
      for (const path of [directory, resolved]) {
        assertNotProtectedPath(path, config.pathPolicy);
        assertNotSensitiveReadPath(path, config.pathPolicy);
      }
    }
  }
  return {
    lexical,
    inScope,
    parent,
    parentReal,
    deepest,
    ancestor,
    target,
    predicted,
    intendedTarget,
    canonicalTarget,
  };
}

function undoIdentity(stat: Pick<BigIntStats, 'dev' | 'ino' | 'birthtimeNs'>): UndoIdentity {
  const { dev, ino } = normalizeNodeFsIdentity(stat);
  if (stat.birthtimeNs <= 0n || ino === 0n) throw new ToolPreparationError('stale_file');
  return {
    dev: dev.toString(),
    ino: ino.toString(),
    birthNs: stat.birthtimeNs.toString(),
  };
}

function observeWriteCreationMask(
  config: NodeFsCapabilityConfig,
  native: NativeMetadataWriteAdapter,
  signal?: AbortSignalLike,
): Promise<number | undefined> {
  const required = native.requiresCreationMaskProbe();
  if (typeof required !== 'boolean' || (required && process.platform !== 'darwin'))
    throw new HostDeniedError('filesystem creation policy unavailable');
  return captureRequiredCreationMask(
    config.nativeProcesses ?? createNativeProcessController(),
    required,
    signal,
  );
}

function sameUndoIdentity(left: UndoIdentity, right: UndoIdentity): boolean {
  return left.dev === right.dev && left.ino === right.ino && left.birthNs === right.birthNs;
}

export function undoCoverageText(coverage: UndoCoverage): string {
  if (coverage.state === 'covered') return 'covered';
  const reason = {
    file_over_8_mib: 'file over 8 MiB',
    undo_off: 'undo is off',
    store_full: 'undo store full',
    store_unavailable: 'undo store unavailable',
    metadata_unverified: 'security metadata cannot be verified',
  }[coverage.reason];
  return `not covered (${reason})`;
}

async function statIfPresent(path: string): Promise<BigIntStats | undefined> {
  try {
    return await lstat(path, { bigint: true });
  } catch (error) {
    if (errnoCode(error) === 'ENOENT') return undefined;
    throw error;
  }
}

async function checkDirectoryRoute(config: NodeFsCapabilityConfig, path: string): Promise<void> {
  const roots = fsPolicyScopeRoots(config.pathPolicy, config.workspaceDir, config.tier);
  for (let current = path; ; current = dirname(current)) {
    await assertNotSymlink(current);
    if (roots.includes(current) || dirname(current) === current) return;
  }
}

function assertStructuralPath(path: string): void {
  if (process.platform !== 'win32') return;
  const afterDrive = path.replace(/^[A-Za-z]:/u, '');
  if (
    afterDrive.includes(':') ||
    afterDrive
      .split(/[\\/]/u)
      .some((piece) =>
        /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu.test(piece.trimEnd()),
      )
  )
    throw new FsScopeDeniedError('the path names an unsupported Windows device or stream');
}

async function makeNativeDirectory(
  config: NodeFsCapabilityConfig,
  native: NativeMetadataWriteAdapter,
  path: string,
  parent: UndoIdentity,
  signal: AbortSignalLike | undefined,
  beforeInvoke?: () => void,
): Promise<UndoIdentity> {
  if (!supportsStructuralChanges(native) || native.makeCheckedDirectory === undefined)
    throw new ToolUnavailableError('make_directory', 'checked native directory operation');
  const mask = await observeWriteCreationMask(config, native, signal);
  const cancellation = native.createWriteCancellation();
  const cancel = () => native.cancelWrite(cancellation);
  beforeInvoke?.();
  signal?.addEventListener('abort', cancel);
  try {
    if (signal?.aborted === true) cancel();
    const result = readPublishedIdentity(
      await native.makeCheckedDirectory(
        { path: dirname(path), ...parent },
        basename(path),
        mask,
        cancellation,
      ),
    );
    if (result === undefined) throw nativeWriteAttentionFailure();
    return result;
  } catch (error) {
    throw nativeWriteAttentionFailure(error);
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
}

function nativeProvedNoEffect(error: unknown): boolean {
  const facts = nativeWriteFailureFacts(error);
  return (
    (facts?.cleanup === 'not_needed' || facts?.cleanup === 'proven') &&
    (facts.primary === 'changed' ||
      facts.primary === 'unsupported' ||
      facts.primary === 'access_denied' ||
      facts.primary === 'cancelled')
  );
}

async function prepareStructural(
  config: NodeFsCapabilityConfig,
  request: FsStructuralRequest,
  signal: AbortSignalLike | undefined,
  stage: FsStageInventory,
): Promise<FsPreparedStructural> {
  const toolId =
    request.kind === 'mkdir'
      ? 'make_directory'
      : request.kind === 'move'
        ? 'move_file'
        : 'delete_file';
  if (config.readOnly || config.operatorHomeDir === undefined)
    throw new ToolUnavailableError(toolId, 'fs.prepareStructural');
  const home = config.operatorHomeDir;
  const input = request.kind === 'move' ? request.from : request.path;
  assertStructuralPath(input);
  if (request.kind === 'move') assertStructuralPath(request.to);
  const admitted = await admitWriteTarget(config, input, signal, stage, toolId);
  const path =
    request.kind === 'mkdir'
      ? admitted.intendedTarget
      : (admitted.canonicalTarget ?? admitted.intendedTarget);
  if (request.kind !== 'mkdir') await assertNotSymlink(admitted.intendedTarget);
  const destination =
    request.kind === 'move'
      ? await admitWriteTarget(config, request.to, signal, stage, toolId)
      : undefined;
  const to = destination?.target;
  const native = await loadNativeMetadataWriteAdapter();
  const undo = config.undo;
  let coverage: UndoCoverage = { state: 'uncovered', reason: 'undo_off' };
  let mutated = false;
  let notifyMutation: (() => void) | undefined;
  const markMutation = () => {
    if (mutated) return;
    mutated = true;
    notifyMutation?.();
  };
  const fields: { name: string; value: string }[] = [];
  let removedText: string | undefined;
  let execute: (current?: AbortSignalLike) => Promise<FsStructuralResult>;

  async function recheck(executeSignal: AbortSignalLike | undefined): Promise<FsStageInventory> {
    throwIfAborted(executeSignal);
    const currentStage = await captureFsStageInventory(home, executeSignal);
    const current = await admitWriteTarget(config, input, executeSignal, currentStage, toolId);
    if (
      current.intendedTarget !== admitted.intendedTarget ||
      (request.kind !== 'mkdir' && current.canonicalTarget !== path) ||
      current.deepest !== admitted.deepest ||
      !sameUndoIdentity(undoIdentity(current.ancestor), undoIdentity(admitted.ancestor))
    )
      throw new ToolPreparationError('stale_file');
    if (request.kind !== 'mkdir') await assertNotSymlink(current.intendedTarget);
    else await checkDirectoryRoute(config, current.lexical);
    if (request.kind === 'move' && destination !== undefined) {
      const currentTo = await admitWriteTarget(
        config,
        request.to,
        executeSignal,
        currentStage,
        toolId,
      );
      if (
        currentTo.target !== to ||
        !sameUndoIdentity(undoIdentity(currentTo.ancestor), undoIdentity(destination.ancestor))
      )
        throw new ToolPreparationError('stale_file');
    }
    return currentStage;
  }

  const report = async (outcome: UndoCoverage) => {
    try {
      await config.onUndoCapture?.(outcome);
    } catch {
      // No output failure changes the checked filesystem outcome.
    }
  };

  async function captureEntry(
    entry: Parameters<UndoJournal['begin']>[0],
    before?: Buffer,
  ): Promise<UndoCapture | undefined> {
    if (undo === undefined || coverage.state !== 'covered') return undefined;
    const capture = await undo.begin(entry, before);
    if ('state' in capture) {
      throw new ToolPreparationError('undo_capture_failed');
    }
    return capture;
  }

  if (request.kind === 'mkdir') {
    await checkDirectoryRoute(config, admitted.lexical);
    const previously = await statIfPresent(path);
    if (previously !== undefined && (!previously.isDirectory() || previously.isSymbolicLink()))
      throw new FsScopeDeniedError('refusing a symlink or unsafe target');
    const chain = await missingParentChain(path);
    const planned = chain.missing.reverse();
    if (planned.length > 0 && planned.at(-1) !== path) throw new ToolPreparationError('stale_file');
    const folders = planned.length === 0 ? 1 : planned.length;
    fields.push({
      name: 'Folders',
      value: previously === undefined ? String(folders) : 'Already exists',
    });
    const entry = { op: 'mkdir', path, plannedDirs: planned } as const;
    coverage = (await undo?.coverageForEntry(entry)) ?? coverage;
    if (!supportsStructuralChanges(native) || native.makeCheckedDirectory === undefined)
      coverage = { state: 'uncovered', reason: 'metadata_unverified' };
    else if (planned.length > UNDO_DIRECTORY_LIMIT)
      coverage = { state: 'uncovered', reason: 'store_full' };
    execute = async (current) => {
      await recheck(current);
      const observed = await statIfPresent(path);
      if (previously !== undefined) {
        if (
          observed === undefined ||
          !observed.isDirectory() ||
          !sameUndoIdentity(undoIdentity(observed), undoIdentity(previously))
        )
          throw new ToolPreparationError('stale_file');
        return { path: relWorkspace(config, path), created: false };
      }
      const fresh = await missingParentChain(path);
      const now = fresh.missing.reverse();
      if (now.length !== planned.length || now.some((directory, i) => directory !== planned[i]))
        throw new ToolPreparationError('stale_file');
      const held = await captureEntry(entry);
      const created: UndoDirectory[] = [];
      let parentIdentity = undoIdentity(admitted.ancestor);
      let nativeInvoked = false;
      try {
        for (const directory of planned) {
          nativeInvoked = false;
          throwIfAborted(current);
          const parent = dirname(directory);
          if ((await realpath(parent)) !== parent) throw new ToolPreparationError('stale_file');
          const floor = await captureNativeRuntimeWriteFloor();
          floor.assertPath(directory);
          assertInScope(admitted.inScope, directory);
          assertNotProtectedPath(directory, config.pathPolicy);
          assertNotSensitiveReadPath(directory, config.pathPolicy);
          assertFsPolicyPath(config.pathPolicy, admitted.lexical, directory);
          parentIdentity = await makeNativeDirectory(
            config,
            native,
            directory,
            parentIdentity,
            current,
            () => {
              nativeInvoked = true;
            },
          );
          markMutation();
          if (held !== undefined) {
            const proof = { path: directory, identity: parentIdentity };
            created.push(proof);
            await held.createdDirectory(proof);
          }
        }
      } catch (error) {
        const uncertain = nativeInvoked && !nativeProvedNoEffect(error);
        if (uncertain) markMutation();
        if (mutated) {
          if (uncertain || created.length === 0) held?.leaveUnsettled();
          else if (held !== undefined) await held.settle({ dirs: created }).catch(() => undefined);
          throw nativeWriteAttentionFailure(error);
        }
        await held?.voidBeforeEffect();
        if (nativeInvoked && nativeProvedNoEffect(error)) {
          throwIfAborted(current);
          const facts = nativeWriteFailureFacts(error);
          if (facts?.primary === 'unsupported')
            throw new ToolPreparationError('structural_unavailable');
          if (facts?.primary === 'access_denied')
            throw new ToolPreparationError('structural_in_use');
          throw new ToolPreparationError('stale_file');
        }
        throw error;
      }
      await held?.settle({ dirs: created });
      if (mutated) await report(coverage);
      const result = { path: relWorkspace(config, path), created: mutated };
      if (mutated) recordUndoOutcome(result, coverage);
      return result;
    };
  } else {
    if (!supportsStructuralChanges(native))
      throw new ToolUnavailableError(toolId, 'checked native file operation');
    if (admitted.target === undefined)
      throw new FsCapabilityError('the source file does not exist');
    const before = await openFileSnapshot(path, UNDO_FILE_LIMIT, signal, stage, true);
    if (before === null) throw new FsCapabilityError('the source file does not exist');
    const identity = undoIdentity(before.info);
    const expected = {
      ...identity,
      size: before.info.size.toString(),
      mtimeNs: before.info.mtimeNs.toString(),
      ctimeNs: before.info.ctimeNs.toString(),
    };
    const bytes = Number(before.info.size);
    if (!Number.isSafeInteger(bytes)) throw new FsCapabilityError('the source file is too large');
    const sha256 = before.bytes === undefined ? undefined : undoDigest(before.bytes);
    const fromParent = { path: dirname(path), ...undoIdentity(admitted.ancestor) };
    let target: NativeStructuralTarget | undefined;
    if (request.kind === 'move') {
      if (to === undefined || destination === undefined)
        throw new FsCapabilityError('the destination directory does not exist');
      if (to === path) throw new FsCapabilityError('the source and destination are the same path');
      if (destination.ancestor.dev !== admitted.ancestor.dev)
        throw new FsCapabilityError('the destination is on another filesystem');
      const existing = await statIfPresent(to);
      const caseOnly =
        existing !== undefined &&
        destination.canonicalTarget === admitted.canonicalTarget &&
        dirname(to) === dirname(path) &&
        /^[\x20-\x7e]+$/u.test(basename(path)) &&
        /^[\x20-\x7e]+$/u.test(basename(to)) &&
        basename(path).toLowerCase() === basename(to).toLowerCase() &&
        (process.platform === 'darwin' || process.platform === 'win32');
      if (existing !== undefined && !caseOnly)
        throw new FsCapabilityError('the destination already exists');
      target = {
        parent: { path: dirname(to), ...undoIdentity(destination.ancestor) },
        name: basename(to),
        caseOnly,
      };
      fields.push({ name: 'From', value: relWorkspace(config, path) });
      fields.push({ name: 'To', value: relWorkspace(config, to) });
    }
    fields.push({ name: 'Bytes', value: String(bytes) });
    if (request.kind === 'delete') {
      if (before.bytes !== undefined && !before.bytes.includes(0)) {
        try {
          removedText = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
            before.bytes,
          );
        } catch {
          fields.push({ name: 'Preview', value: 'Binary file; byte count only.' });
        }
      } else {
        fields.push({
          name: 'Preview',
          value:
            before.bytes === undefined
              ? 'File exceeds the preview limit.'
              : 'Binary file; byte count only.',
        });
      }
    }
    coverage = undo?.coverageFor(bytes) ?? coverage;
    let deletionProfile: NativeUndoMetadataProfile | undefined;
    if (request.kind === 'delete' && coverage.state === 'covered') {
      if (
        native.undoDeleteProfile !== undefined &&
        native.verifyUndoRestoreProfile !== undefined &&
        before.bytes !== undefined
      ) {
        try {
          const mask = await observeWriteCreationMask(config, native, signal);
          deletionProfile = readNativeUndoMetadataProfile(
            await native.undoDeleteProfile(fromParent, basename(path), expected, mask),
          );
        } catch {
          throwIfAborted(signal);
        }
      }
      if (deletionProfile === undefined)
        coverage = { state: 'uncovered', reason: 'metadata_unverified' };
    }
    const entry: Parameters<UndoJournal['begin']>[0] | undefined =
      sha256 === undefined
        ? undefined
        : to !== undefined
          ? { op: 'move', path: to, from: path, sourceIdentity: identity, post: { bytes, sha256 } }
          : deletionProfile === undefined
            ? undefined
            : {
                op: 'delete',
                path,
                pre: { bytes, sha256, identity },
                creationProfile: deletionProfile,
              };
    if (entry !== undefined && coverage.state === 'covered')
      coverage = (await undo?.coverageForEntry(entry, bytes)) ?? coverage;
    execute = async (current) => {
      await recheck(current);
      const cancellation = native.createWriteCancellation();
      const cancel = () => native.cancelWrite(cancellation);
      const mask =
        deletionProfile === undefined
          ? undefined
          : await observeWriteCreationMask(config, native, current);
      const held =
        entry === undefined || coverage.state !== 'covered'
          ? undefined
          : await captureEntry(entry, entry.op === 'delete' ? before.bytes : undefined);
      try {
        throwIfAborted(current);
      } catch (error) {
        await held?.voidBeforeEffect();
        throw error;
      }
      current?.addEventListener('abort', cancel);
      try {
        if (current?.aborted === true) cancel();
        await native.applyStructuralChange(
          fromParent,
          basename(path),
          expected,
          before.bytes,
          target,
          false,
          cancellation,
          deletionProfile,
          mask,
        );
        markMutation();
      } catch (error) {
        const failure = nativeWriteAttentionFailure(error);
        const facts = nativeWriteFailureFacts(failure);
        if (facts !== undefined && nativeProvedNoEffect(failure)) {
          await held?.voidBeforeEffect();
          throwIfAborted(current);
          if (facts.primary === 'unsupported')
            throw new ToolPreparationError('structural_unavailable');
          if (facts.primary === 'access_denied')
            throw new ToolPreparationError('structural_in_use');
          throw new ToolPreparationError('stale_file');
        }
        markMutation();
        held?.leaveUnsettled();
        throw failure;
      } finally {
        current?.removeEventListener('abort', cancel);
      }
      await held?.settle({ ...(to === undefined ? {} : { identity }), dirs: [] });
      await report(coverage);
      if (to === undefined) {
        const result = { path: relWorkspace(config, path), bytes };
        recordUndoOutcome(result, coverage);
        return result;
      }
      const result = { from: relWorkspace(config, path), to: relWorkspace(config, to), bytes };
      recordNativeFileTouch(result, to);
      recordUndoOutcome(result, coverage);
      return result;
    };
  }
  fields.push({ name: 'Undo', value: undoCoverageText(coverage) });
  let started = false;
  let released = false;
  let pending: Promise<FsStructuralResult> | undefined;
  return {
    coverage,
    didMutate: () => mutated,
    preview: { kind: 'operation', target: relWorkspace(config, path), fields },
    ...(removedText === undefined ? {} : { removedText }),
    targets: destination === undefined ? [path] : [path, destination.intendedTarget],
    execute(current, options) {
      if (started || released)
        return Promise.reject(new ToolUnavailableError(toolId, 'prepared operation'));
      started = true;
      notifyMutation = options?.onCheckedMutation;
      const run = () => {
        const work = guarded(() => execute(current));
        pending = work;
        return work;
      };
      return options?.retainWork === undefined ? run() : options.retainWork(run);
    },
    async release() {
      released = true;
      await pending?.catch(() => undefined);
    },
  };
}

function undoWorkspace(configuration: () => NodeFsCapabilityConfig): UndoWorkspace {
  async function admitted(path: string, signal?: AbortSignalLike) {
    const config = configuration();
    const home = config.operatorHomeDir;
    if (home === undefined) throw new UndoApplyRefusal('outside scope now');
    const stage = await captureFsStageInventory(home, signal);
    const target = await admitWriteTarget(config, path, signal, stage);
    if (target.intendedTarget !== path) throw new UndoApplyRefusal('outside scope now');
    return { config, home, stage, target };
  }

  async function observe(path: string, signal?: AbortSignalLike): Promise<UndoObservation> {
    try {
      const { stage, target } = await admitted(path, signal);
      const stat = await statIfPresent(path);
      if (stat === undefined) return { kind: 'absent' };
      if (stat.isDirectory() && !stat.isSymbolicLink()) {
        stage.assertIdentity(stat);
        const folder = await opendir(path);
        try {
          const children: string[] = [];
          while (children.length <= UNDO_DIRECTORY_LIMIT) {
            throwIfAborted(signal);
            const child = await folder.read();
            if (child === null)
              return { kind: 'directory', identity: undoIdentity(stat), children };
            children.push(child.name);
          }
          return { kind: 'directory', identity: undoIdentity(stat), children: undefined };
        } finally {
          await folder.close();
        }
      }
      const snapshot = await openFileSnapshot(path, UNDO_FILE_LIMIT, signal, stage, false);
      if (snapshot?.bytes === undefined) return { kind: 'blocked', why: 'unreadable now' };
      return {
        kind: 'file',
        identity: undoIdentity(snapshot.info),
        canonical: target.canonicalTarget ?? path,
        bytes: snapshot.bytes.length,
        sha256: undoDigest(snapshot.bytes),
      };
    } catch (error) {
      throwIfAborted(signal);
      return {
        kind: 'blocked',
        why:
          error instanceof FsPolicyError || error instanceof HostDeniedError
            ? 'outside scope now'
            : error instanceof UndoApplyRefusal
              ? error.reason
              : 'unreadable now',
      };
    }
  }

  async function apply(
    effect: UndoEffect,
    image: Buffer | undefined,
    beforePublish: () => Promise<void>,
  ): Promise<UndoIdentity | undefined> {
    const { config, home, stage, target } = await admitted(effect.path).catch(() => {
      throw new UndoApplyRefusal('outside scope now');
    });
    const native = await loadNativeMetadataWriteAdapter().catch(() => {
      throw new UndoApplyRefusal('unreadable now');
    });
    const current =
      effect.kind === 'recreate' || effect.kind === 'remove_dir'
        ? undefined
        : await openFileSnapshot(effect.path, UNDO_FILE_LIMIT, undefined, stage, false).catch(
            () => {
              throw new UndoApplyRefusal('unreadable now');
            },
          );
    if (
      'expected' in effect &&
      (current?.bytes === undefined ||
        !sameUndoIdentity(undoIdentity(current.info), effect.expected.identity) ||
        current.bytes.length !== effect.expected.bytes ||
        undoDigest(current.bytes) !== effect.expected.sha256)
    )
      throw new UndoApplyRefusal('changed since');

    if (effect.kind === 'restore' || effect.kind === 'recreate') {
      if (image === undefined || effect.entry.pre?.sha256 !== undoDigest(image))
        throw new UndoApplyRefusal('copy damaged');
      const restore = effect.kind === 'restore';
      if (!restore && (await observeUndoStat(effect.path)) !== undefined)
        throw new UndoApplyRefusal('exists now');
      const profile = effect.entry.creationProfile;
      if (!restore && (profile === undefined || native.verifyUndoRestoreProfile === undefined))
        throw new UndoApplyRefusal('unreadable now');
      const mask = await observeWriteCreationMask(config, native).catch(() => {
        throw new UndoApplyRefusal('unreadable now');
      });
      const prepared = await (
        restore
          ? native.prepareExistingMetadata(effect.path, false, mask)
          : native.prepareNewMetadata(effect.path, mask)
      ).catch(() => {
        throw new UndoApplyRefusal('unreadable now');
      });
      try {
        if (restore) {
          const identity: unknown = await native.existingMetadataIdentity(prepared).catch(() => {
            throw new UndoApplyRefusal('unreadable now');
          });
          const afterPrepare = await observeUndoStat(effect.path);
          if (
            typeof identity !== 'object' ||
            identity === null ||
            !('dev' in identity) ||
            identity.dev !== effect.expected.identity.dev ||
            !('ino' in identity) ||
            identity.ino !== effect.expected.identity.ino ||
            afterPrepare === undefined ||
            !sameUndoIdentity(undoIdentity(afterPrepare), effect.expected.identity)
          )
            throw new UndoApplyRefusal('changed since');
        }
        const result = await runNativeStage({
          adapter: native,
          prepared,
          before: current?.bytes ?? null,
          after: image,
          home,
          nonce: randomUUID().replaceAll('-', ''),
          stageMask: mask,
          creationMask: () => observeWriteCreationMask(config, native),
          beforePublish,
          ...(profile === undefined ? {} : { undoProfile: profile }),
        });
        if (result === undefined) throw new UndoApplyRefusal('needs inspection');
        return result;
      } catch (error) {
        const facts = nativeWriteFailureFacts(error);
        if (nativeProvedNoEffect(error))
          throw new UndoApplyRefusal(
            facts?.primary === 'changed' ? 'changed since' : 'unreadable now',
          );
        throw error;
      } finally {
        if (restore) await native.releaseExistingMetadata(prepared);
        else await native.releaseNewMetadata(prepared);
      }
    }

    if (!supportsStructuralChanges(native)) throw new UndoApplyRefusal('unreadable now');
    const file = effect.kind === 'remove_dir' ? await observeUndoStat(effect.path) : current?.info;
    if (file === undefined) throw new UndoApplyRefusal('gone now');
    const identity = undoIdentity(file);
    if (
      effect.kind === 'remove_dir' &&
      (!file.isDirectory() || file.isSymbolicLink() || !sameUndoIdentity(identity, effect.identity))
    )
      throw new UndoApplyRefusal('changed since');
    let destination: NativeStructuralTarget | undefined;
    if (effect.kind === 'move_back') {
      const allowed = await admitted(effect.to).catch(() => {
        throw new UndoApplyRefusal('outside scope now');
      });
      const alias =
        allowed.target.canonicalTarget === effect.path &&
        (process.platform === 'darwin' || process.platform === 'win32');
      if (!alias && (await observeUndoStat(effect.to)) !== undefined)
        throw new UndoApplyRefusal('exists now');
      if (allowed.target.parentReal === undefined) throw new UndoApplyRefusal('gone now');
      destination = {
        parent: { path: dirname(effect.to), ...undoIdentity(allowed.target.ancestor) },
        name: basename(effect.to),
        caseOnly: alias,
      };
    }
    const cancellation = native.createWriteCancellation();
    await beforePublish();
    try {
      await native.applyStructuralChange(
        { path: dirname(effect.path), ...undoIdentity(target.ancestor) },
        basename(effect.path),
        {
          ...identity,
          size: file.size.toString(),
          mtimeNs: file.mtimeNs.toString(),
          ctimeNs: file.ctimeNs.toString(),
        },
        current?.bytes,
        destination,
        effect.kind === 'remove_dir',
        cancellation,
      );
    } catch (error) {
      const failure = nativeWriteAttentionFailure(error);
      const facts = nativeWriteFailureFacts(failure);
      if (facts?.primary === 'changed' && facts.cleanup === 'not_needed')
        throw new UndoApplyRefusal(effect.kind === 'remove_dir' ? 'not empty' : 'changed since');
      if (
        process.platform === 'win32' &&
        facts?.primary === 'access_denied' &&
        facts.cleanup === 'not_needed'
      )
        throw new UndoApplyRefusal('in use');
      if (
        facts?.cleanup === 'not_needed' &&
        (facts.primary === 'access_denied' || facts.primary === 'unsupported')
      )
        throw new UndoApplyRefusal('unreadable now');
      throw failure;
    }
    return effect.kind === 'move_back' ? identity : undefined;
  }

  return { observe, apply };
}

async function observeUndoStat(path: string): Promise<BigIntStats | undefined> {
  return statIfPresent(path).catch(() => {
    throw new UndoApplyRefusal('unreadable now');
  });
}

async function prepareWrite(
  config: NodeFsCapabilityConfig,
  capability: FsCapability,
  maxBytes: number,
  request: FsPrepareWriteRequest,
  signal: AbortSignalLike | undefined,
  stage: FsStageInventory,
  managed?: MacosManagedOutput,
): Promise<FsPreparedWrite> {
  if (config.readOnly)
    throw new ToolUnavailableError('write_file', 'fs (read-only in this session)');
  const {
    lexical,
    inScope,
    parent,
    parentReal,
    deepest,
    ancestor,
    target,
    predicted,
    intendedTarget,
    canonicalTarget,
  } = await admitWriteTarget(
    config,
    request.path,
    signal,
    stage,
    request.kind === 'edit' ? 'edit_file' : 'write_file',
  );
  if (parentReal === undefined) {
    const verifyStructuralRequest = () => {
      if (
        managed !== undefined ||
        request.kind !== 'write' ||
        !ancestor.isDirectory() ||
        predicted.count === 0
      )
        throw new FsCapabilityError('The target directory is unavailable.');
      // Native preparation uses a temporary name in the ancestor. Check
      // the actual destination before offering or creating a missing parent.
      assertStructuralPath(lexical);
      assertStructuralPath(intendedTarget);
    };
    verifyStructuralRequest();
    // This is only an early refusal. The native operation rechecks at use.
    // Only check proposed names. Existing paths have already been resolved
    // by the host. Reject impossible leaves before creating any parent.
    // POSIX pathname limits include the final NUL. Check the canonical
    // destination too, as resolving a short alias can lengthen the path.
    const verifyProposedPaths = () => {
      const pathLimit = process.platform === 'darwin' ? 1024 : 4096;
      if (
        process.platform !== 'win32' &&
        [lexical, intendedTarget].some((value) => Buffer.byteLength(value, 'utf8') >= pathLimit)
      )
        throw new HostDeniedError('The target path is too long.');
      for (const component of [...predicted.missing, intendedTarget]) {
        const name = basename(component);
        const length = process.platform === 'linux' ? Buffer.byteLength(name, 'utf8') : name.length;
        if (
          process.platform === 'win32' &&
          (/(?:[<>"|?*]|[. ]$)/u.test(name) ||
            Array.from(name).some((character) => (character.codePointAt(0) ?? 0) < 32))
        )
          throw new HostDeniedError('The target name is unsupported.');
        if (length > 255) throw new HostDeniedError('The target name is too long.');
      }
    };
    verifyProposedPaths();
    try {
      await access(deepest, constants.W_OK | constants.X_OK);
    } catch {
      throw new HostDeniedError('The target directory is unavailable.');
    }
  }
  const proposedText = request.kind === 'write' ? request.content : request.newString;
  if (Buffer.byteLength(proposedText, 'utf8') > maxBytes)
    throw new ToolPreparationError('diff_limit');
  if (Buffer.from(proposedText, 'utf8').toString('utf8') !== proposedText)
    throw new ToolPreparationError('unsupported_text');
  if (config.operatorHomeDir === undefined)
    throw new HostDeniedError('filesystem metadata protection is unavailable');
  const native = await loadNativeMetadataWriteAdapter();
  const before =
    target === undefined ? null : await snapshotPrepared(target, maxBytes, signal, stage);
  if (
    managed !== undefined &&
    (process.platform !== 'darwin' ||
      parentReal === undefined ||
      (before === null) !== (managed.target === undefined))
  )
    throw new ToolPreparationError('stale_file');
  async function prepareAfter(): Promise<string> {
    let after: string;
    if (request.kind === 'edit') {
      if (before === null || target === undefined || request.readScope === undefined)
        throw new ToolPreparationError('read_required');
      async function prepareEdit(
        edit: Extract<FsPrepareWriteRequest, { kind: 'edit' }>,
        snapshot: PreparedSnapshot,
        targetPath: string,
        scope: NonNullable<Extract<FsPrepareWriteRequest, { kind: 'edit' }>['readScope']>,
      ): Promise<string> {
        if (edit.oldString.length === 0) throw new ToolPreparationError('match_not_found');
        if (
          Buffer.from(edit.oldString, 'utf8').toString('utf8') !== edit.oldString ||
          Buffer.from(edit.newString, 'utf8').toString('utf8') !== edit.newString
        )
          throw new ToolPreparationError('unsupported_text');
        async function findPositions(): Promise<number[]> {
          const positions: number[] = [];
          let from = 0;
          while (true) {
            const found = snapshot.text.indexOf(edit.oldString, from);
            if (found < 0) break;
            positions.push(found);
            if (positions.length > 100_000) throw new ToolPreparationError('diff_limit');
            if (positions.length % 1024 === 0) {
              throwIfAborted(signal);
              await new Promise<void>((resolveYield) => setImmediate(resolveYield));
              throwIfAborted(signal);
            }
            from = found + edit.oldString.length;
          }
          return positions;
        }
        const positions = await findPositions();
        if (positions.length === 0) throw new ToolPreparationError('match_not_found');
        if (positions.length > 1 && edit.replaceAll !== true)
          throw new ToolPreparationError('match_not_unique');
        let previousEnd = 0;
        let byteCursor = 0;
        let checked = 0;
        for (const position of positions) {
          if (++checked % 1024 === 0) {
            throwIfAborted(signal);
            await new Promise<void>((resolveYield) => setImmediate(resolveYield));
            throwIfAborted(signal);
          }
          byteCursor += Buffer.byteLength(snapshot.text.slice(previousEnd, position), 'utf8');
          const start = byteCursor;
          const end = start + Buffer.byteLength(edit.oldString, 'utf8');
          if (
            !hasObservedRead(
              capability,
              scope,
              canonicalTarget ?? targetPath,
              snapshot.digest,
              start,
              end,
            )
          )
            throw new ToolPreparationError('unobserved_match');
          byteCursor = end;
          previousEnd = position + edit.oldString.length;
        }
        const finalBytes =
          Number(snapshot.size) +
          positions.length *
            (Buffer.byteLength(edit.newString, 'utf8') - Buffer.byteLength(edit.oldString, 'utf8'));
        if (finalBytes > maxBytes) throw new ToolPreparationError('diff_limit');
        return snapshot.text.split(edit.oldString).join(edit.newString);
      }
      after = await prepareEdit(request, before, target, request.readScope);
    } else
      after = request.append === true ? (before?.text ?? '') + request.content : request.content;
    if (Buffer.byteLength(after, 'utf8') > maxBytes) throw new ToolPreparationError('diff_limit');
    if (after.includes('\0') || Buffer.from(after, 'utf8').toString('utf8') !== after)
      throw new ToolPreparationError('unsupported_text');
    return after;
  }
  const after = await prepareAfter();
  const creationMask = (maskSignal?: AbortSignalLike) =>
    observeWriteCreationMask(config, native, maskSignal);
  const initialMask = await creationMask(signal);
  async function assertPreparedSnapshot(path: string): Promise<void> {
    if (!equalSnapshot(before, await snapshotPrepared(path, maxBytes, signal, stage)))
      throw new ToolPreparationError('stale_file');
  }
  async function releaseFailedPreparation(prepared: unknown): Promise<void> {
    try {
      if (before === null) await native.releaseNewMetadata(prepared);
      else await native.releaseExistingMetadata(prepared);
    } catch {
      throw new HostDeniedError('filesystem metadata cleanup failed');
    }
  }
  async function prepareNative(): Promise<unknown> {
    if (target !== undefined) await assertPreparedSnapshot(target);
    let nativePrepared: unknown;
    let preparationOwned = false;
    try {
      const nativeTarget =
        (before === null ? target : (canonicalTarget ?? target)) ??
        (parentReal === undefined
          ? join(deepest, `.relavium-fs-stage-v1.prepare.${randomUUID()}`)
          : intendedTarget);
      nativePrepared =
        before === null
          ? await native.prepareNewMetadata(nativeTarget, initialMask)
          : await native.prepareExistingMetadata(
              nativeTarget,
              request.kind === 'write' && request.append === true,
              initialMask,
            );
      preparationOwned = true;
      if (managed !== undefined) {
        const verified =
          managed.target === undefined
            ? await native.checkMacosManagedNewWrite?.(
                nativePrepared,
                managed.parent,
                managed.mode,
                initialMask,
              )
            : await native.checkMacosManagedExistingWrite?.(
                nativePrepared,
                managed.parent,
                managed.target,
              );
        if (verified !== true) throw new ToolPreparationError('stale_file');
      }
      async function verifyPreparedIdentity(): Promise<void> {
        if (before !== null) {
          const identity = await native.existingMetadataIdentity(nativePrepared);
          const observedIdentity = normalizeNodeFsIdentity(before);
          if (
            typeof identity !== 'object' ||
            identity === null ||
            !('dev' in identity) ||
            !('ino' in identity) ||
            identity.dev !== observedIdentity.dev.toString() ||
            identity.ino !== observedIdentity.ino.toString()
          ) {
            throw new ToolPreparationError('stale_file');
          }
        }
      }
      await verifyPreparedIdentity();
      if (target !== undefined) await assertPreparedSnapshot(target);
    } catch (error) {
      if (preparationOwned) await releaseFailedPreparation(nativePrepared);
      if (error instanceof ToolPreparationError) throw error;
      throw new HostDeniedError(
        'filesystem metadata preparation refused; permissions or unsupported filesystem metadata may prevent this write',
      );
    }
    return nativePrepared;
  }
  const requireParentCreation = () => {
    if (parentReal !== undefined) return;
    if (
      !supportsStructuralChanges(native) ||
      typeof native.makeCheckedDirectory !== 'function' ||
      typeof native.prepareSkillNewMetadata !== 'function'
    )
      throw new HostDeniedError('checked parent creation is unavailable');
    undoIdentity(ancestor);
  };
  requireParentCreation();
  let nativePrepared = await prepareNative();
  const needsParentReview = () =>
    parentReal === undefined && request.kind === 'write' && request.createDirs !== true;
  if (needsParentReview()) {
    // Native preparation captured the ancestor without creating anything.
    // Release it first, then confirm that the same admitted plan is missing.
    await releaseFailedPreparation(nativePrepared);
    const chain = await missingParentChain(parent);
    const current = await stat(chain.existing, { bigint: true });
    throwIfAborted(signal);
    if (
      chain.existing !== predicted.existing ||
      chain.missing.length !== predicted.count ||
      !current.isDirectory() ||
      !sameUndoIdentity(undoIdentity(current), undoIdentity(ancestor)) ||
      (await realpath(chain.existing)) !== deepest
    )
      throw new FsCapabilityError('The target directory is unavailable.');
    throwIfAborted(signal);
    throw new ToolPreparationError('missing_parent');
  }
  let claimed = false;
  let used = false;
  let pending: Promise<FileWritten> | undefined;
  // The producer's own promise, recorded when it starts. `pending` is only assigned if `retainWork` RETURNS, so a
  // retainer that invokes the factory and then throws would otherwise leave native work no release() can join.
  let produced: Promise<FileWritten> | undefined;
  let released = false;
  const run = async (executeSignal?: AbortSignalLike): Promise<FileWritten> => {
    throwIfAborted(executeSignal);
    const executionCreationMask = async (): Promise<number | undefined> => {
      try {
        return await creationMask(executeSignal);
      } catch (error) {
        throw nativeWriteAttentionFailure(error);
      }
    };
    if (config.operatorHomeDir === undefined) throw new FsStageInventoryError();
    const executionStage = await captureFsStageInventory(config.operatorHomeDir, executeSignal);
    const executionNativeFloor = await captureNativeRuntimeWriteFloor();
    executionNativeFloor.assertPath(lexical);
    const freshDeepest = await deepestExistingReal(parent, {
      realpath,
      lstat,
      dirname,
      isMissing: (error) => errnoCode(error) === 'ENOENT',
    });
    executionNativeFloor.assertPath(freshDeepest);
    const freshAncestor = await stat(freshDeepest, { bigint: true });
    if (
      freshDeepest !== deepest ||
      ancestor.dev !== freshAncestor.dev ||
      ancestor.ino !== freshAncestor.ino
    )
      throw new ToolPreparationError('stale_file');
    const freshParent = await realpath(parent).catch((error: unknown) => {
      if (errnoCode(error) === 'ENOENT') return undefined;
      throw error;
    });
    if (freshParent !== parentReal) throw new ToolPreparationError('stale_file');
    if (
      target !== undefined &&
      !equalSnapshot(
        before,
        await snapshotPrepared(target, maxBytes, executeSignal, executionStage),
      )
    )
      throw new ToolPreparationError('stale_file');
    const undo = config.undo;
    const image = before === null ? undefined : Buffer.from(before.text, 'utf8');
    const output = Buffer.from(after, 'utf8');
    if (before !== null && target !== undefined && image?.equals(output) === true) {
      // Recheck the normal native policy without replacing the same file's identity.
      await executionCreationMask();
      await assertPreparedSnapshot(target);
      throwIfAborted(executeSignal);
      const written = { path: relWorkspace(config, intendedTarget), bytesWritten: output.length };
      recordNativeFileTouch(written, intendedTarget);
      return written;
    }
    let capture: UndoCapture | undefined;
    let createdParent = false;
    let publicationStarted = false;
    const createdDirs: UndoDirectory[] = [];
    async function reviewedDirectories(): Promise<string[]> {
      const chain = await missingParentChain(parent);
      if (chain.existing !== predicted.existing || chain.missing.length !== predicted.count)
        throw new ToolPreparationError('stale_file');
      return chain.missing;
    }
    const plannedDirs =
      undo === undefined || target !== undefined
        ? []
        : (await reviewedDirectories())
            .reverse()
            .map((directory) => join(deepest, relative(predicted.existing, directory)));
    const afterDigest = undo === undefined ? undefined : undoDigest(output);
    let undoOutcome: UndoCoverage | undefined;
    const report = async (coverage: UndoCoverage) => {
      undoOutcome = coverage;
      try {
        await config.onUndoCapture?.(coverage);
      } catch {
        // Presentation has no authority over a native file effect.
      }
    };
    if (undo !== undefined && afterDigest !== undefined) {
      if (before !== null && (before.ino === 0n || before.birthtimeNs <= 0n)) {
        await report({ state: 'uncovered', reason: 'metadata_unverified' });
      } else if (plannedDirs.length > 32) {
        await report({ state: 'uncovered', reason: 'store_full' });
      } else if (
        plannedDirs.length > 0 &&
        (!supportsStructuralChanges(native) || native.makeCheckedDirectory === undefined)
      ) {
        await report({ state: 'uncovered', reason: 'metadata_unverified' });
      } else {
        const captured = await undo.begin(
          {
            op: before === null ? 'create' : 'write',
            path: canonicalTarget ?? intendedTarget,
            ...(before === null
              ? {}
              : {
                  pre: {
                    bytes: Number(before.size),
                    sha256: before.digest,
                    identity: undoIdentity(before),
                  },
                }),
            post: { bytes: output.length, sha256: afterDigest },
            ...(plannedDirs.length > 0 ? { plannedDirs } : {}),
          },
          image,
        );
        if ('state' in captured) await report(captured);
        else capture = captured;
      }
    }
    async function createParents(): Promise<UndoIdentity> {
      const missing = await reviewedDirectories();
      let parentIdentity = undoIdentity(ancestor);
      for (const directory of missing.reverse()) {
        throwIfAborted(executeSignal);
        const mask = await executionCreationMask();
        try {
          await native.recheckNewMetadata(nativePrepared, mask);
        } catch (error) {
          throw nativeWriteAttentionFailure(error);
        }
        executionNativeFloor.assertPath(directory);
        assertNotProtectedPath(directory, config.pathPolicy);
        assertFsPolicyPath(config.pathPolicy, lexical, directory);
        // The card named the predicted canonical directory. A link retargeted since then must not make this mkdir
        // create a directory somewhere the person never saw named, so the parent is re-resolved right before it.
        const expectedParent = dirname(join(deepest, relative(predicted.existing, directory)));
        if ((await realpath(dirname(directory)).catch(() => undefined)) !== expectedParent)
          throw new ToolPreparationError('stale_file');
        let witnessed: UndoIdentity;
        let nativeInvoked = false;
        try {
          witnessed = await makeNativeDirectory(
            config,
            native,
            join(expectedParent, basename(directory)),
            parentIdentity,
            executeSignal,
            () => {
              nativeInvoked = true;
            },
          );
          createdParent = true;
        } catch (error) {
          // As for make_directory, an unverified result after invocation
          // cannot retire the undo record as if nothing had been created.
          if (nativeInvoked && !nativeProvedNoEffect(error)) createdParent = true;
          throw error;
        }
        const actual = await realpath(directory);
        executionNativeFloor.assertPath(actual);
        assertInScope(inScope, actual);
        assertNotProtectedPath(actual, config.pathPolicy);
        assertFsPolicyPath(config.pathPolicy, lexical, actual);
        const info = await lstat(directory, { bigint: true });
        const verifyDirectoryIdentity = () => {
          if (!info.isDirectory() || info.isSymbolicLink())
            throw new ToolPreparationError('stale_file');
          parentIdentity = undoIdentity(info);
          if (!sameUndoIdentity(witnessed, parentIdentity)) throw nativeWriteAttentionFailure();
          if (capture !== undefined && !plannedDirs.includes(actual))
            throw nativeWriteAttentionFailure();
        };
        verifyDirectoryIdentity();
        if (capture !== undefined) {
          createdDirs.push({ path: actual, identity: witnessed });
          await capture.createdDirectory({ path: actual, identity: witnessed });
        }
        try {
          await native.recheckNewMetadata(nativePrepared, mask);
        } catch (error) {
          throw nativeWriteAttentionFailure(error);
        }
      }
      return parentIdentity;
    }
    try {
      const createdIdentity = target === undefined ? await createParents() : undefined;
      const jailed = await jailWriteTarget(config, inScope, request.path, false);
      const finalTarget = jailed.finalTarget;
      executionNativeFloor.assertPath(finalTarget);
      assertNotProtectedPath(finalTarget, config.pathPolicy);
      assertNotSensitiveReadPath(finalTarget, config.pathPolicy);
      await assertNotSymlink(finalTarget);
      // What is about to be written must be what the card named: the existing target, or the predicted canonical one
      // when the parents were created just now.
      if (finalTarget !== intendedTarget) throw new ToolPreparationError('stale_file');
      const stageMask = await executionCreationMask();
      if (target === undefined) {
        try {
          await native.recheckNewMetadata(nativePrepared, stageMask);
          // A new parent can only be pinned after it has been created. Retain the original
          // native handle when the destination already had a parent at preparation.
          if (parentReal === undefined) {
            if (
              !createdIdentity ||
              !supportsStructuralChanges(native) ||
              !native.prepareSkillNewMetadata
            )
              throw nativeWriteAttentionFailure();
            await native.releaseNewMetadata(nativePrepared);
            // This native entry point verifies dev, inode and birth time on
            // the opened parent handle. Use ordinary non-executable output.
            nativePrepared = await native.prepareSkillNewMetadata(
              finalTarget,
              stageMask,
              createdIdentity,
              false,
            );
          }
        } catch (error) {
          throw nativeWriteAttentionFailure(error);
        }
      }
      if (
        !equalSnapshot(
          before,
          await snapshotPrepared(finalTarget, maxBytes, executeSignal, executionStage),
        )
      )
        throw new ToolPreparationError('stale_file');
      throwIfAborted(executeSignal);
      publicationStarted = true;
      const identity = await runNativeStage({
        stageMask,
        adapter: native,
        prepared: nativePrepared,
        before: image ?? null,
        after: output,
        home: config.operatorHomeDir,
        nonce: randomUUID().replaceAll('-', ''),
        creationMask: executionCreationMask,
        ...(executeSignal === undefined ? {} : { signal: executeSignal }),
      });
      const captured = capture;
      capture = undefined;
      if (captured !== undefined) {
        if (identity === undefined) {
          captured.leaveUnsettled();
          await report({ state: 'uncovered', reason: 'metadata_unverified' });
        } else {
          try {
            await captured.settle({ identity, dirs: createdDirs });
            await report({ state: 'covered' });
          } catch {
            await report({ state: 'uncovered', reason: 'store_unavailable' });
          }
        }
      }
      const written = {
        path: relWorkspace(config, finalTarget),
        bytesWritten:
          request.kind === 'write'
            ? Buffer.byteLength(request.content, 'utf8')
            : Buffer.byteLength(after, 'utf8'),
      };
      recordNativeFileTouch(written, finalTarget);
      if (undoOutcome !== undefined) recordUndoOutcome(written, undoOutcome);
      return written;
    } catch (error) {
      if (capture !== undefined) {
        const facts = nativeWriteFailureFacts(error);
        const provenBeforePublication =
          facts !== undefined &&
          facts.cleanup !== 'uncertain' &&
          (facts.primary === 'changed' ||
            facts.primary === 'unsupported' ||
            facts.primary === 'access_denied' ||
            facts.primary === 'cancelled');
        if (createdParent || (publicationStarted && !provenBeforePublication))
          capture.leaveUnsettled();
        else await capture.voidBeforeEffect().catch(() => undefined);
      }
      // A folder is a published effect, even without an undo capture.
      if (createdParent) throw nativeWriteAttentionFailure(error);
      throw error;
    }
  };
  return Object.freeze({
    path: relWorkspace(config, intendedTarget),
    before: before?.text ?? null,
    foldersToCreate: predicted.count,
    after,
    execute: (executeSignal?: AbortSignalLike, options?: ToolHostCallOptions) => {
      // `claimed` is the single-use guard and is taken synchronously, before anything can re-enter; `used` means
      // native work MAY have begun, which is what turns a failed cleanup into "needs attention". They differ when
      // `retainWork` refuses (a sealed work scope throws before invoking the producer): the handle is spent, but
      // no write ever started, so its cleanup failure is plain cleanup, not an unconfirmed write.
      if (claimed || released)
        return Promise.reject(new FsCapabilityError('prepared write is no longer available'));
      claimed = true;
      const producer = (): Promise<FileWritten> => {
        used = true;
        const started = guarded(() => run(executeSignal));
        produced = started;
        // Observed from the moment it exists, so its rejection can never surface as an unhandled one nobody holds.
        started.catch(() => undefined);
        return started;
      };
      pending = options?.retainWork === undefined ? producer() : options.retainWork(producer);
      return pending;
    },
    release: async () => {
      released = true;
      await (pending ?? produced)?.catch(() => undefined);
      try {
        if (before === null) await native.releaseNewMetadata(nativePrepared);
        else await native.releaseExistingMetadata(nativePrepared);
      } catch {
        if (used) throw nativeWriteAttentionFailure();
        throw new HostDeniedError('filesystem metadata cleanup failed');
      }
    },
  });
}

/* ------------------------------------------------------------------------------------------------ *
 * list_directory
 * ------------------------------------------------------------------------------------------------ */

async function listOne(
  config: NodeFsCapabilityConfig,
  maxEntries: number,
  path: string,
  opts: FsListOpts,
  signal: AbortSignalLike | undefined,
  stage: FsStageInventory,
): Promise<DirListing> {
  throwIfAborted(signal);
  assertLexicalPathNotSensitiveRead(
    resolve(config.workspaceDir, path),
    config.pathPolicy,
    'list_directory',
  );
  assertNotSensitiveReadPath(resolve(config.workspaceDir, path), config.pathPolicy);
  const inScope = buildScopeChecker(config);
  const realRoot = await jailExisting(config, inScope, path);
  // Refuse to enumerate a credential/secret store (recon of key/secret filenames) — the read-side confidentiality
  // floor, applied to the requested root and to each nested entry the recursive walk reaches below.
  assertNotSensitiveReadPath(lexicalTarget(config, path), config.pathPolicy);
  assertNotSensitiveReadPath(realRoot, config.pathPolicy);
  const rootInfo = await stat(realRoot);
  stage.assertIdentity(await stat(realRoot, { bigint: true }));
  if (!rootInfo.isDirectory()) {
    throw new FsCapabilityError('list_directory: the path is not a directory');
  }
  const matcher =
    opts.glob === undefined ? undefined : compileTraversalGlob('list_directory', opts.glob, signal);
  const cap = Math.min(maxEntries, MAX_LIST_ENTRIES);
  const entries: DirEntry[] = [];
  let truncated = false;
  const complete = await walk(
    realRoot,
    opts.recursive === true,
    signal,
    inScope,
    config.pathPolicy,
    async (real, rel, dirent) => {
      // The sensitive-read floor applies to the entry's OWN path and name. A symlink is listed from its own directory
      // entry and its own `lstat` and its target is never resolved for any decision here: resolving it to hide or show
      // the entry would tell the model, through a link it can plant, whether a credential store exists elsewhere. A
      // read through the link still takes the read path's jail and floor, and a recursive walk never enters a link.
      // A hidden name must not consume observable glob budget, even for a miss.
      if (isSensitivePolicyReadPath(real, config.pathPolicy)) return true;
      if (matcher !== undefined && !matcher(rel)) return true;
      const info = await lstat(real).catch(() => undefined);
      if (info === undefined) return true; // a vanished/inaccessible entry is skipped, never fatal
      // The identity pin sits a step after the probe above: an entry unlinked in that window is skipped too (only
      // ENOENT is tolerated), never fatal.
      const linkIdentity = await identityIfPresent(lstat(real, { bigint: true }));
      if (linkIdentity === undefined) return true;
      stage.assertIdentity(linkIdentity);
      if (await hiddenDiagnosticEntry(real, linkIdentity)) return true;
      if (entries.length >= cap) {
        truncated = true;
        return false;
      }
      entries.push({
        name: rel,
        type: dirent.isDirectory() ? 'directory' : dirent.isSymbolicLink() ? 'symlink' : 'file',
        sizeBytes: info.size,
        lastModified: info.mtime.toISOString(),
      });
      return true;
    },
  );
  return {
    entries,
    ...scopeHint(opts.glob, entries.length, truncated || !complete, opts.recursive !== true),
    ...(truncated || !complete ? { truncated: true, omittedEntries: null } : {}),
    ...(truncated ? { entryLimit: cap } : {}),
    ...(!complete ? { incomplete: true } : {}),
  };
}

// A standalone ** consumes whole path segments. Other single segments match only this level.
// Keep the advice independent of the caller's text and of any entries outside the filter.
function scopeHint(
  glob: string | undefined,
  returned: number,
  partial: boolean,
  oneLevelList = false,
): { scopeHint?: string } {
  if (returned || !glob) return {};
  if (!oneLevelList && (glob === '**' || glob.includes('/'))) return {};
  const observation = partial
    ? 'Partial results. No match returned at this level.'
    : 'No match at this level.';
  const guidance = oneLevelList
    ? 'Set recursive to true and use a matching glob such as **/name to include subdirectories.'
    : 'Use **/name to include subdirectories.';
  return { scopeHint: observation + ' ' + guidance };
}

// Independent traversal and result ceilings. No directory is materialized in full.
const SCAN_ENTRIES = 10000;
const SCAN_DIRS = 1000;
const SCAN_DEPTH = 32;
const SCAN_IGNORE_ANCESTORS = 32;
// Files and bytes are hard ceilings for a whole call. The entry cap (10,000, which counts directories too) binds before
// the file cap, so the file cap is a backstop for search. find_files keeps its own 1,000-file ceiling (FIND_FILES): the
// wider search ceiling must not widen find, which opens every candidate (ADR-0142).
const SCAN_FILES = 10000;
const FIND_FILES = 1000;
const SCAN_BYTES = 64 * 1024 * 1024;
const SCAN_FILE_BYTES = 1024 * 1024;
const SCAN_MATCHES = 200;
// Units of linear work for the ignore and glob matchers. Kept apart from the literal search, so a hostile ignore file
// cannot buy more work by raising the search ceiling (ADR-0142).
const SCAN_WORK = 16 * 1024 * 1024;
// One counter per invocation, including failed matches and every visited directory.
function matcherBudget(
  limit: Error,
  signal: AbortSignalLike | undefined,
): (units?: number) => void {
  let remaining = SCAN_WORK;
  let untilCheck = 1024;
  return (units = 1) => {
    untilCheck -= units;
    if (untilCheck <= 0) {
      throwIfAborted(signal);
      untilCheck = 1024;
    }
    remaining -= units;
    if (remaining < 0) throw limit;
  };
}

// Units of linear work for the literal search: UTF-16 units read by its case fold and its matcher, plus one unit per
// line and one pattern read per file. A hard ceiling for the whole call (ADR-0142).
const SCAN_SEARCH_WORK = 64 * 1024 * 1024;
const IGNORE_BYTES = 64 * 1024;
const IGNORE_RULES = 256;
const LINE_BYTES = 2048;
// A fixed sentence, naming no path or pattern: the pattern is the model's own, and the cause is the same for every refusal.
const SEARCH_PATTERN_LINE_BREAK =
  'search_files: the pattern must not contain a line break, because the search matches one line at a time';
const IGNORE_FILES = ['.gitignore', '.relaviumignore'] as const;

/** Presence is enough: nested rules are unsupported, so never read their contents or follow a link. */
async function hasIgnoreFile(dir: string, signal: AbortSignalLike | undefined): Promise<boolean> {
  for (const name of IGNORE_FILES) {
    throwIfAborted(signal);
    try {
      await lstat(join(dir, name));
      return true;
    } catch (error) {
      if (errnoCode(error) !== 'ENOENT') throw error;
    }
  }
  return false;
}

/**
 * The refusals of a discovery call's own arguments, before anything is resolved: a path, a glob or a pattern that is empty or over its
 * byte and length ceiling, and a pattern with a line break. Each sentence is fixed and names neither the path nor the pattern.
 */
function assertDiscoveryArguments(
  path: string,
  glob: string | undefined,
  search: FsSearchOpts | undefined,
): void {
  const fits = (value: string, limit: number): boolean =>
    value.length > 0 && value.length <= limit && Buffer.byteLength(value, 'utf8') <= limit;
  if (!fits(path, 4096)) throw new FsCapabilityError('discovery: invalid path');
  if (glob !== undefined && !fits(glob, 4096))
    throw new FsCapabilityError('discovery: invalid glob');
  if (search !== undefined && !fits(search.pattern, 1024))
    throw new FsCapabilityError('search_files: invalid pattern');
  // The scan reads one line at a time, so a pattern with a line break could never match and a complete-looking result would call a
  // literal absent that was never looked for. The tool schema refuses it first; a host called without it refuses it here (P1-8).
  if (search !== undefined && /[\r\n]/.test(search.pattern))
    throw new FsCapabilityError(SEARCH_PATTERN_LINE_BREAK);
}

interface DiscoveryFilters {
  readonly select: (name: string) => boolean;
  readonly observeDirectory: ((path: string) => void) | undefined;
}
async function discover(
  config: NodeFsCapabilityConfig,
  path: string,
  find: FsFindOpts,
  search: undefined,
  signal: AbortSignalLike | undefined,
  stage: FsStageInventory,
  filters?: DiscoveryFilters,
): Promise<FsFindResult>;
async function discover(
  config: NodeFsCapabilityConfig,
  path: string,
  find: undefined,
  search: FsSearchOpts,
  signal: AbortSignalLike | undefined,
  stage: FsStageInventory,
): Promise<FsSearchResult>;
async function discover(
  config: NodeFsCapabilityConfig,
  path: string,
  find: FsFindOpts | undefined,
  search: FsSearchOpts | undefined,
  signal: AbortSignalLike | undefined,
  stage: FsStageInventory,
  filters?: DiscoveryFilters,
): Promise<FsFindResult | FsSearchResult> {
  throwIfAborted(signal);
  const { select, observeDirectory } = filters ?? {};
  const glob = find?.glob ?? search?.glob;
  assertDiscoveryArguments(path, glob, search);
  const inScope = buildScopeChecker(config);
  const lexicalRoot = lexicalTarget(config, path);
  assertLexicalPathNotSensitiveRead(lexicalRoot, config.pathPolicy, 'discovery');
  assertNotSensitiveReadPath(lexicalRoot, config.pathPolicy);
  const root = await jailExisting(config, inScope, path);
  assertNotSensitiveReadPath(root, config.pathPolicy);
  stage.assertIdentity(await stat(root, { bigint: true }));
  if (!(await stat(root)).isDirectory())
    throw new FsCapabilityError(
      'discovery: the path is not a directory; use its containing directory with a file glob, or read_file for a known file',
    );
  const stats: {
    entriesVisited: number;
    filesScanned: number;
    bytesScanned: number;
    skippedBinary: number;
    skippedOversize: number;
    skippedHardLink: number;
    skippedVanished: number;
    skippedSymlink: number;
    unreadable: number;
    incomplete: boolean;
    limit?: FsScanLimit;
  } = {
    entriesVisited: 0,
    filesScanned: 0,
    bytesScanned: 0,
    skippedBinary: 0,
    skippedOversize: 0,
    skippedHardLink: 0,
    skippedVanished: 0,
    skippedSymlink: 0,
    unreadable: 0,
    incomplete: false,
  };
  // Two different things end up in `stats.incomplete`. A ceiling or an ignore input the walk cannot apply ends the walk (`halted`,
  // with `limit` naming it). A skip (a file or directory it could not read, a link it did not follow, a file it never opened) only
  // makes the result partial: the walk goes on to the rest, so one locked entry never ends the search (built-in-tools.md; PR #102).
  let halted = false;
  const stop = (limit: FsScanLimit): void => {
    halted = true;
    stats.incomplete = true;
    stats.limit ??= limit;
  };
  const overWorkLimit = (work: number) => {
    if (work <= SCAN_SEARCH_WORK) return false;
    stop('work');
    return true;
  };

  function stopOnMatchLimit(lastLine: boolean) {
    if (matches.length < SCAN_MATCHES) return false;
    if (lastLine) textFilesSearched++;
    stop('matches');
    return true;
  }
  /**
   * An entry the walk reached and could not read is one counted skip: a vanished entry (`ENOENT`) by that name, anything else (a
   * permission or I/O failure) as unreadable. The caller goes on to the next entry; the verdict is set once, after the walk.
   */
  const skipUnread = (error: unknown): void => {
    if (errnoCode(error) === 'ENOENT') stats.skippedVanished++;
    else stats.unreadable++;
  };
  /**
   * Counts a candidate the jail refused to open as the file that was listed, and says whether it was one. A hard-linked file is refused
   * by the alias guard; a file that is a directory or a special file by the time it is opened was replaced after it was listed, so it
   * counts with the ones that vanished (MISC-2). Each is a file inside the searched scope that was never read, and `incomplete` says so.
   */
  const skippedFileKind = (read: JailedRead): boolean => {
    if (read.kind === 'private' || read.kind === 'unverified') {
      stats.unreadable++;
      return true;
    }
    if (read.kind === 'aliased') {
      stats.skippedHardLink++;
      return true;
    }
    if (read.kind === 'special' || read.kind === 'directory') {
      stats.skippedVanished++;
      return true;
    }
    return false;
  };
  let textFilesSearched = 0;
  const sourceBudget = { remaining: SCAN_BYTES };
  const bodies: string[] = [];
  const workspaceRoot = fsPolicyWorkspace(config.pathPolicy ?? createFsPathPolicy(config));
  // A narrowed job still inherits the workspace's mandatory ignore
  // policy. These host-only checks never authorize a visible read.
  const policyScope: ScopeChecker = config.projectRead
    ? (path) => isWithinFsRoot(workspaceRoot, path)
    : inScope;
  async function loadIgnore(name: string): Promise<boolean> {
    const target = join(workspaceRoot, name);
    let present = false;
    try {
      await lstat(target);
      present = true;
      const real = await realpath(target);
      if (!policyScope(real) || isSensitivePolicyReadPath(real, config.pathPolicy)) {
        stop('ignore');
        return false;
      }
      const read = await readJailedFile(
        real,
        IGNORE_BYTES,
        rejectAliasedRead(config, real),
        undefined,
        signal,
        undefined,
        stage,
      );
      if (read.kind !== 'file') {
        stop('ignore');
        return false;
      }
      const text = new TextDecoder('utf-8', { fatal: true }).decode(read.bytes);
      const lines = parseIgnoreLines(text);
      if (
        lines.length > IGNORE_RULES ||
        text
          .split('\n')
          .some(
            (line) =>
              /[ \t]\r?$/.test(line) && line.trim().length > 0 && !line.trimStart().startsWith('#'),
          ) ||
        lines.some((line) => line.includes('[') || line.includes(']') || line.includes('\\'))
      ) {
        stop('ignore');
        return false;
      }
      bodies.push(text);
    } catch (error) {
      throwIfAborted(signal);
      if (error instanceof FsStageInventoryError) throw error;
      if (present || errnoCode(error) !== 'ENOENT') {
        stats.unreadable++;
        stop('ignore');
        return false;
      }
    }

    return true;
  }
  // The workspace ignore files govern the workspace: a scan of a granted root outside it applies none of their rules (matchCandidate),
  // so a workspace ignore file that is unreadable or unsupported says nothing about that scan and must not end it.
  if (isWithinFsRoot(workspaceRoot, root)) {
    for (const name of IGNORE_FILES) {
      if (!(await loadIgnore(name))) break;
    }
  }
  /** Whether `dir` holds a nested ignore file; `undefined` when the probe itself failed, so the directory cannot be entered. */
  const probeNestedIgnore = async (dir: string): Promise<boolean | undefined> => {
    if (relative(workspaceRoot, dir) === '') return false;
    try {
      const present = await hasIgnoreFile(dir, signal);
      throwIfAborted(signal);
      return present;
    } catch {
      throwIfAborted(signal);
      return undefined;
    }
  };
  // An ancestor that cannot be probed leaves the scan unable to say what rules it inherits, so it ends the scan; a nested ignore file
  // always does (its rules are unsupported).
  const checkNestedIgnore = async (dir: string): Promise<boolean> => {
    const present = await probeNestedIgnore(dir);
    if (present === false) return false;
    if (present === undefined) stats.unreadable++;
    stop('ignore');
    return true;
  };
  // A scoped walk never visits its parents. Inspect only admitted ancestors, with a separate finite
  // ceiling, so unsupported inherited rules cannot be mistaken for a complete scan. The workspace
  // root is the supported ignore boundary; a selected extra root never grants its own parents.
  async function inspectAncestors(): Promise<void> {
    if (relative(workspaceRoot, root) === '') return;
    let ancestor = dirname(root);
    let inspected = 0;
    while (
      !halted &&
      relative(workspaceRoot, ancestor) !== '' &&
      policyScope(ancestor) &&
      !isSensitivePolicyReadPath(ancestor, config.pathPolicy)
    ) {
      throwIfAborted(signal);
      if (++inspected > SCAN_IGNORE_ANCESTORS) {
        stop('depth');
        break;
      }
      const admitted = await resolveInScope(ancestor, policyScope);
      if (admitted === undefined) {
        stats.unreadable++;
        stop('ignore');
        break;
      }
      if (isSensitivePolicyReadPath(admitted, config.pathPolicy)) break;
      if (await checkNestedIgnore(admitted)) break;
      const parent = dirname(ancestor);
      if (parent === ancestor) break;
      ancestor = parent;
    }
  }
  await inspectAncestors();
  const ignored = compileIgnore(...bodies);
  let searchWork = 0;
  const matcherLimit = new Error('filesystem matcher work limit reached');
  const consumeMatcherWork = matcherBudget(matcherLimit, signal);
  const matchesGlob = glob === undefined ? () => true : compileGlob(glob, consumeMatcherWork);
  const files: { path: string; sizeBytes: number; lastModified: string; mtimeMs: number }[] = [];
  const matches: { path: string; line: number; content: string; omittedBytes: number }[] = [];
  const stack = [{ dir: root, depth: 0 }];
  let directories = 0;
  function admitDirectory(): boolean {
    if (++directories <= SCAN_DIRS) return true;
    stop('directories');
    return false;
  }
  /** Whether a link leads to a regular file inside the scope, the one kind of link the walk reads (as that file). Never opens it. */
  async function linkLeadsToScopedFile(link: string): Promise<boolean> {
    try {
      const target = await realpath(link);
      if (!inScope(target) || isSensitivePolicyReadPath(target, config.pathPolicy)) return false;
      return (await stat(target)).isFile();
    } catch {
      return false;
    }
  }
  async function walkDirectory(next: { dir: string; depth: number }): Promise<boolean> {
    if (!admitDirectory()) return false;
    // A directory the walk cannot enter is one counted skip and its siblings are still walked: `true` means the walk goes on, `false`
    // that it ended (a ceiling, or ignore rules it cannot apply).
    async function resolveDirectory(path: string): Promise<string | undefined> {
      let resolved: string;
      try {
        resolved = await realpath(path);
      } catch (error) {
        // Queued and gone before it was entered: a vanished entry, by its errno; any other failure is one it could not read.
        skipUnread(error);
        return undefined;
      }
      if (!inScope(resolved) || isSensitivePolicyReadPath(resolved, config.pathPolicy)) {
        stats.unreadable++;
        return undefined;
      }
      return resolved;
    }
    const resolved = await resolveDirectory(next.dir);
    if (resolved === undefined) return true;
    observeDirectory?.(resolved);
    const nestedIgnore = await probeNestedIgnore(resolved);
    if (nestedIgnore === undefined) {
      // The probe is a `lstat` inside the directory: it fails where the directory cannot be searched, so nothing in it can be read.
      stats.unreadable++;
      return true;
    }
    if (nestedIgnore) {
      stop('ignore');
      return false;
    }
    const atWorkspaceRoot = relative(workspaceRoot, resolved) === '';
    async function openDirectory(path: string) {
      try {
        return await opendir(path);
      } catch (error) {
        throwIfAborted(signal);
        skipUnread(error);
        return undefined;
      }
    }
    const dir = await openDirectory(resolved);
    if (dir === undefined) return true;
    try {
      function matchCandidate(
        entry: import('node:fs').Dirent,
        candidate: string,
        rel: string,
        workspaceRel: string,
      ): 'stop' | 'ignored' | 'matched' | 'unmatched' {
        try {
          // Meter actual comparisons and retries; workspace rules do not own granted sibling roots.
          if (isSensitivePolicyReadPath(candidate, config.pathPolicy)) return 'ignored';
          consumeMatcherWork(rel.length + workspaceRel.length + 3);
          const ignoredCandidate =
            isWithinFsRoot(workspaceRoot, candidate) &&
            ignored.ignores(workspaceRel, entry.isDirectory(), consumeMatcherWork);
          const matchesCandidate = !ignoredCandidate && (entry.isDirectory() || matchesGlob(rel));
          if (ignoredCandidate) return 'ignored';
          return matchesCandidate ? 'matched' : 'unmatched';
        } catch (cause) {
          if (cause !== matcherLimit) throw cause;
          stop('work');
          return 'stop';
        }
      }
      async function processEntry(
        entry: import('node:fs').Dirent,
        currentDir: string,
        depth: number,
      ): Promise<'next' | 'stop'> {
        throwIfAborted(signal);
        if (++stats.entriesVisited > SCAN_ENTRIES) {
          stop('entries');
          return 'stop';
        }
        if (!atWorkspaceRoot && (entry.name === '.gitignore' || entry.name === '.relaviumignore')) {
          stop('ignore');
          return 'stop';
        }
        const candidate = join(currentDir, entry.name);
        const rel = posixRel(root, candidate);
        const workspaceRel = posixRel(workspaceRoot, candidate);
        const match = matchCandidate(entry, candidate, rel, workspaceRel);
        if (match === 'stop') return 'stop';
        if (match === 'ignored') return 'next';
        // An entry that vanished between the directory read and this lstat is skipped (as `listOne` does), never
        // fatal: a concurrent unlink must not fail the whole discovery call. Only ENOENT is tolerated.
        const identity = await identityIfPresent(lstat(candidate, { bigint: true }));
        if (identity === undefined) {
          // Counted only when the walk would have visited it: a directory, or a file the glob matched (MISC-2).
          if (entry.isDirectory() || match === 'matched') stats.skippedVanished++;
          return 'next';
        }
        stage.assertIdentity(identity);
        if (await hiddenDiagnosticEntry(candidate, identity)) return 'next';
        function queueDirectory(): 'next' | 'stop' {
          if (depth >= SCAN_DEPTH) {
            stop('depth');
            return 'stop';
          }
          stack.push({ dir: candidate, depth: depth + 1 });
          return 'next';
        }
        if (entry.isDirectory()) return queueDirectory();
        // A link is never descended, so what is behind it is not read: it is counted, whatever its target (a directory, a file outside
        // the scope, a protected path, nothing), and the count does not say which. The glob is matched against the link's own name,
        // which says nothing about the files behind a directory link, so an unmatched link is still counted unless it leads to a file
        // in the scope (the one case the walk reads as a file); its target is never opened or pinned (P1-2, PR #102).
        const isLink = entry.isSymbolicLink();
        if (match === 'unmatched') {
          if (isLink && !(await linkLeadsToScopedFile(candidate))) stats.skippedSymlink++;
          return 'next';
        }
        let real: string;
        try {
          real = await realpath(candidate);
        } catch (error) {
          if (isLink) stats.skippedSymlink++;
          else skipUnread(error);
          return 'next';
        }
        if (!inScope(real) || isSensitivePolicyReadPath(real, config.pathPolicy)) {
          if (isLink) stats.skippedSymlink++;
          return 'next';
        }
        assertFsPolicyPath(config.pathPolicy, candidate, real);
        // The same vanish window, between the realpath above and the identity pin: skipped, never fatal.
        const realIdentity = await identityIfPresent(stat(real, { bigint: true }));
        if (realIdentity === undefined) {
          stats.skippedVanished++;
          return 'next';
        }
        stage.assertIdentity(realIdentity);
        let info: Stats;
        try {
          info = await stat(real);
        } catch (error) {
          skipUnread(error);
          return 'next';
        }
        if (!info.isFile()) {
          if (isLink) stats.skippedSymlink++;
          return 'next';
        }
        if (select && !select(relWorkspace(config, candidate))) return 'next';
        if (stats.filesScanned >= (find !== undefined ? FIND_FILES : SCAN_FILES)) {
          stop('files');
          return 'stop';
        }
        stats.filesScanned++;
        const display = relWorkspace(config, candidate);
        const fileReal = real;
        const fileInfo = info;
        async function collectFile(): Promise<'next' | 'stop'> {
          // Open even find results so hard links cannot disclose aliases across the jail.
          let checked: JailedRead;
          try {
            checked = await readJailedFile(
              fileReal,
              0,
              rejectAliasedRead(config, fileReal),
              undefined,
              signal,
              undefined,
              stage,
            );
          } catch (error) {
            throwIfAborted(signal);
            if (error instanceof FsStageInventoryError) throw error;
            skipUnread(error);
            return 'next';
          }
          if (skippedFileKind(checked)) return 'next';
          files.push({
            path: display,
            sizeBytes: fileInfo.size,
            lastModified: fileInfo.mtime.toISOString(),
            mtimeMs: fileInfo.mtimeMs,
          });
          if (files.length >= (select ? 513 : SCAN_MATCHES)) {
            stop('matches');
            return 'stop';
          }
          return 'next';
        }
        if (find !== undefined) return collectFile();
        if (search === undefined) return 'next';
        async function searchFile(searchOptions: FsSearchOpts): Promise<'next' | 'stop'> {
          if (fileInfo.size > SCAN_FILE_BYTES) {
            stats.skippedOversize++;
            return 'next';
          }
          if (stats.bytesScanned + fileInfo.size > SCAN_BYTES) {
            stop('bytes');
            return 'stop';
          }
          let result: JailedRead;
          try {
            result = await readJailedFile(
              fileReal,
              SCAN_FILE_BYTES,
              rejectAliasedRead(config, fileReal),
              undefined,
              signal,
              sourceBudget,
              stage,
            );
          } catch (error) {
            throwIfAborted(signal);
            if (error instanceof FsStageInventoryError) throw error;
            if (error instanceof FsReadBudgetError) {
              stop('bytes');
              return 'stop';
            }
            skipUnread(error);
            return 'next';
          } finally {
            // Failed decoding and skipped binary candidates have already consumed real I/O too.
            stats.bytesScanned = SCAN_BYTES - sourceBudget.remaining;
          }
          if (result.kind === 'binary') {
            stats.skippedBinary++;
            return 'next';
          }
          if (result.kind === 'oversize') stats.skippedOversize++;
          if (skippedFileKind(result)) return 'next';
          if (result.kind !== 'file') return 'next';
          let text: string;
          try {
            text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(result.bytes);
          } catch {
            stats.skippedBinary++;
            return 'next';
          }
          if (result.bytes.includes(0)) {
            stats.skippedBinary++;
            return 'next';
          }
          async function searchLines(text: string): Promise<'next' | 'stop'> {
            const insensitive = searchOptions.caseSensitive === false;
            const needle = insensitive ? foldPattern(searchOptions.pattern) : searchOptions.pattern;
            const failure = literalFailureTable(needle);
            // The pattern is read once per file, to build its failure table; the lines never re-read it.
            searchWork += needle.length;
            // Avoid an array entry and a resolved promise per empty line.
            // Preserve the trailing empty line and its work charge (ADR-0142).
            let start = 0;
            for (let i = 0; start <= text.length; i++) {
              if (i > 0 && i % 16384 === 0)
                await new Promise<void>((resolve) => setImmediate(resolve));
              throwIfAborted(signal);
              const end = text.indexOf('\n', start);
              const line = end < 0 ? text.slice(start) : text.slice(start, end);
              start = (end < 0 ? text.length : end) + 1;
              if (line.length === 0) {
                searchWork += 1;
                if (overWorkLimit(searchWork)) break;
                continue;
              }
              // The cheapest a line can cost is its own length and the loop's unit. A line that cannot fit even at that
              // price is not folded: the ceiling is a hard limit, so the work it names is not done first (ADR-0142).
              if (overWorkLimit(searchWork + line.length + 1)) break;
              let folded: FoldedLine | undefined;
              if (insensitive)
                folded = isAsciiText(line)
                  ? { text: line.toLowerCase() }
                  : await foldWithSpans(line, signal);
              const haystack = folded?.text ?? line;
              // Charge the units each line is read in: the fold reads the line once, the matcher reads the haystack once,
              // and one unit covers the loop. Linear in the text, so the budget bounds real work (ADR-0142). The charge is
              // a lower bound of the reads: the ASCII test and the whole-word test read a little more, a constant factor.
              searchWork += (folded === undefined ? 0 : line.length) + haystack.length + 1;
              if (overWorkLimit(searchWork)) break;
              const at = firstLiteralStart(
                line,
                haystack,
                needle,
                failure,
                folded,
                searchOptions.wholeWord === true,
              );
              if (at < 0) continue;
              matches.push({
                path: display,
                line: i + 1,
                ...searchExcerpt(line, at),
              });
              if (stopOnMatchLimit(end < 0)) break;
            }
            if (halted) return 'stop';
            textFilesSearched++;
            return 'next';
          }
          return searchLines(text);
        }
        return searchFile(search);
      }
      for await (const entry of dir) {
        if ((await processEntry(entry, resolved, next.depth)) === 'stop') break;
      }
    } finally {
      await dir.close().catch(() => undefined);
    }

    return true;
  }
  async function walkDirectories(): Promise<void> {
    while (stack.length > 0 && !halted) {
      throwIfAborted(signal);
      const next = stack.pop();
      if (next === undefined) break;
      if (!(await walkDirectory(next))) break;
    }
  }
  await walkDirectories();
  throwIfAborted(signal);
  // A file inside the scope that the walk reached and did not read is not an absence, whatever the walk's own ceilings said. Only a
  // ceiling or unsupported ignore input ends the walk (`halted`), so the skips are summed here, after it: one oversized, hard-linked or
  // unreadable entry, or one link it did not follow, must not end the search of the rest. Binary and invalid UTF-8 files stay out of
  // this: the tool searches UTF-8 text (its description, built-in-tools.md), and counts the others.
  if (
    stats.skippedOversize +
      stats.skippedHardLink +
      stats.skippedVanished +
      stats.skippedSymlink +
      stats.unreadable >
    0
  )
    stats.incomplete = true;
  if (find !== undefined) {
    files.sort((a, b) => b.mtimeMs - a.mtimeMs || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    return {
      files: files.map((file) => ({
        path: file.path,
        sizeBytes: file.sizeBytes,
        lastModified: file.lastModified,
      })),
      stats: { ...stats, filesReturned: files.length },
      ...scopeHint(glob, files.length, stats.incomplete),
    };
  }
  return {
    matches,
    stats: {
      ...stats,
      textFilesSearched,
      matchingLines: matches.length,
      matchingFiles: new Set(matches.map((match) => match.path)).size,
    },
    ...scopeHint(glob, matches.length, stats.incomplete),
  };
}
function searchExcerpt(line: string, at: number): { content: string; omittedBytes: number } {
  const bytes = Buffer.from(line);
  let excerptStart = Math.max(0, Buffer.byteLength(line.slice(0, at)) - Math.floor(LINE_BYTES / 2));
  while (excerptStart < bytes.length && ((bytes[excerptStart] ?? 0) & 0xc0) === 0x80)
    excerptStart++;
  let excerpt = bytes.subarray(excerptStart, excerptStart + LINE_BYTES);
  while (excerpt.length > 0 && (excerpt[excerpt.length - 1] ?? 0) >= 128) {
    try {
      new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(excerpt);
      break;
    } catch {
      excerpt = excerpt.subarray(0, -1);
    }
  }
  return { content: excerpt.toString('utf8'), omittedBytes: bytes.length - excerpt.length };
}

// Fold one original code point at a time so expansion positions retain an exact source span.
// The pattern uses the same folding rule; neither offset nor word classification uses folded text.
function foldPattern(text: string): string {
  return Array.from(text, (part) => part.toLowerCase()).join('');
}
/**
 * The folded line and, per folded unit, the source span it came from, so a match maps back to the original text.
 * An absent map is the identity: ASCII folds one unit to one unit, so it needs no arrays (ADR-0142).
 */
interface FoldedLine {
  readonly text: string;
  readonly starts?: readonly number[];
  readonly ends?: readonly number[];
}
function isAsciiText(text: string): boolean {
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) > 0x7f) return false;
  return true;
}
async function foldWithSpans(
  line: string,
  signal: AbortSignalLike | undefined,
): Promise<FoldedLine> {
  const chunks: string[] = [];
  const starts: number[] = [];
  const ends: number[] = [];
  let source = 0;
  let foldedCount = 0;
  for (const part of line) {
    if (++foldedCount % 16384 === 0) {
      await new Promise<void>((resolve) => setImmediate(resolve));
      throwIfAborted(signal);
    }
    const folded = part.toLowerCase();
    chunks.push(folded);
    for (let i = 0; i < folded.length; i++) {
      starts.push(source);
      ends.push(source + part.length);
    }
    source += part.length;
  }
  return { text: chunks.join(''), starts, ends };
}
/** The source offset of the first occurrence that satisfies the word rule, or -1. Linear in the haystack (ADR-0142). */
function firstLiteralStart(
  line: string,
  haystack: string,
  needle: string,
  failure: Int32Array,
  folded: FoldedLine | undefined,
  wholeWord: boolean,
): number {
  let found = -1;
  scanLiteral(haystack, needle, failure, (at) => {
    const start = folded?.starts === undefined ? at : folded.starts[at];
    const end =
      folded?.ends === undefined ? at + needle.length : folded.ends[at + needle.length - 1];
    if (start === undefined || end === undefined) return false;
    if (wholeWord && (wordBefore(line, start) || wordAfter(line, end))) return false;
    found = start;
    return true;
  });
  return found;
}
function wordBefore(value: string, at: number): boolean {
  if (at <= 0) return false;
  const last = value.charCodeAt(at - 1);
  const start = last >= 0xdc00 && last <= 0xdfff && at >= 2 ? at - 2 : at - 1;
  const code = value.codePointAt(start);
  return code !== undefined && /[\p{L}\p{N}_]/u.test(String.fromCodePoint(code));
}
function wordAfter(value: string, at: number): boolean {
  const next = value.codePointAt(at);
  return next !== undefined && /[\p{L}\p{N}_]/u.test(String.fromCodePoint(next));
}

/* ------------------------------------------------------------------------------------------------ *
 * The scope jail (mirrors @relavium/db media-write.ts, generalized to multiple roots + read targets).
 * ------------------------------------------------------------------------------------------------ */

/** A precomputed in-scope predicate over a real (symlink-resolved) absolute path. `full` ⇒ always true. */
type ScopeChecker = (real: string) => boolean;

/** Precompute the tier's realpath'd scope roots ONCE, returning a sync membership predicate. */
function buildScopeChecker(config: NodeFsCapabilityConfig): ScopeChecker {
  const roots = fsPolicyScopeRoots(config.pathPolicy, config.workspaceDir, config.tier);
  if (config.projectRead) {
    const root = roots[0];
    const allowed = config.projectRead;
    return (real) =>
      config.readOnly &&
      root !== undefined &&
      isWithinFsRoot(root, real) &&
      allowed(relative(root, real).split(sep).join('/') || '.');
  }
  if (config.tier === 'full') return () => true;
  // Native relative membership handles Windows drive/directory case returned differently
  // by synchronous policy admission and asynchronous realpath, without admitting siblings.
  return (real) => roots.some((root) => isWithinFsRoot(root, real));
}

/** Resolve a tool path to its real (symlink-resolved) absolute path and verify it is in-jail. Must exist. */
async function jailExisting(
  config: NodeFsCapabilityConfig,
  inScope: ScopeChecker,
  path: string,
): Promise<string> {
  const lexical = lexicalTarget(config, path);
  const real = await realpath(lexical).catch(() => {
    throw new FsCapabilityError('the path does not exist or is not accessible');
  });
  assertInScope(inScope, real);
  if (config.projectRead) {
    const root = fsPolicyScopeRoots(config.pathPolicy, config.workspaceDir, config.tier)[0];
    if (!root || relative(config.workspaceDir, lexical) !== relative(root, real))
      throw new FsCapabilityError('Use the reviewed project path.');
  }
  assertFsPolicyPath(config.pathPolicy, lexical, real);
  return real;
}

/** Resolve a write target: jail the deepest existing ancestor BEFORE any mkdir, then re-check post-mkdir. */
async function jailWriteTarget(
  config: NodeFsCapabilityConfig,
  inScope: ScopeChecker,
  path: string,
  createDirs: boolean,
): Promise<{ realDir: string; finalTarget: string }> {
  const lexical = lexicalTarget(config, path);
  const targetDir = dirname(lexical);
  // Verify the deepest EXISTING ancestor is in-scope AND not protected before creating anything, so a
  // symlinked/aliased ancestor pointing outside the scope — OR resolving INTO a protected dir (a Win32 8.3
  // short name like `GIT~1` → `.git`, which the lexical pre-check misses) — is caught before `mkdir` creates
  // even an empty subdir there. This closes the createDirs side-effect the realpath'd finalTarget check alone
  // would only catch AFTER the mkdir.
  const deepestReal = await deepestExistingReal(targetDir, {
    realpath,
    lstat,
    dirname,
    isMissing: (error) => errnoCode(error) === 'ENOENT',
  });
  assertInScope(inScope, deepestReal);
  assertFsPolicyPath(config.pathPolicy, lexical, deepestReal);
  assertNotProtectedPath(deepestReal, config.pathPolicy);
  if (createDirs) await mkdir(targetDir, { recursive: true, mode: 0o700 });
  // The parent must now exist (created above, or pre-existing) — re-resolve + re-check (tightens the window).
  const realDir = await realpath(targetDir).catch(() => {
    throw new FsCapabilityError(
      'write_file: the target directory does not exist (set createDirs to create it)',
    );
  });
  assertInScope(inScope, realDir);
  assertFsPolicyPath(config.pathPolicy, lexical, join(realDir, basename(lexical)));
  return { realDir, finalTarget: join(realDir, basename(lexical)) };
}

/** Throw a scope denial if `real` is not in scope (the authoritative post-realpath jail). RECOVERABLE on the chat
 *  surface (Step 14) — the pure scope-tier escape is refused before any side effect, so the model may adapt to an
 *  in-bounds path; the floor still denies every attempt. (The confidentiality / symlink / protected-path denials
 *  keep the default fatal, so this is the ONLY fs denial fed back.) */
function assertInScope(inScope: ScopeChecker, real: string): void {
  if (!inScope(real)) {
    throw new FsScopeDeniedError('the path escapes the allowed filesystem scope', {
      recoverable: true,
    });
  }
}

/** Resolve a tool path lexically against the workspace, rejecting an empty/UNC path up front. */
function lexicalTarget(config: NodeFsCapabilityConfig, path: string): string {
  if (path === '') {
    throw new FsCapabilityError('the path is empty');
  }
  if (path.startsWith('\\\\') || (process.platform === 'win32' && /^[\\/]{2}/.test(path))) {
    throw new FsScopeDeniedError('a UNC path is not allowed'); // `\\server\share`
  }
  // An absolute tool path is allowed (it is jail-checked after realpath); a relative one anchors at the
  // workspace. `resolve` normalizes any `..`; the post-realpath `assertInScope` is the authoritative jail.
  return isAbsolute(path) ? resolve(path) : resolve(config.workspaceDir, path);
}

/** Refuse to write through an existing symlink at the final path; a missing path (ENOENT) is fine. */
async function assertNotSymlink(target: string): Promise<void> {
  const info = await lstat(target).catch((error: unknown) => {
    if (errnoCode(error) === 'ENOENT') return undefined; // not present yet — the common case
    // Self-defending: re-wrap any other raw fs error (its message/path would leak) rather than rethrow it.
    throw new FsCapabilityError('write_file: the final path could not be inspected');
  });
  if (info?.isSymbolicLink() === true) {
    throw new FsScopeDeniedError('write_file: refusing to write through a symlink');
  }
}

/** A permitted file's workspace-relative path, or its canonical absolute path across Windows drives. */
function relWorkspace(config: NodeFsCapabilityConfig, real: string): string {
  const rel = relative(fsPolicyWorkspace(config.pathPolicy), real);
  return isAbsolute(rel) ? real : rel || '.';
}

/* ------------------------------------------------------------------------------------------------ *
 * Bounded directory walk + glob collection. Never follows a symlinked directory (no escape, no loop).
 * ------------------------------------------------------------------------------------------------ */

/**
 * Walk `root` (optionally recursive), invoking `visit(real, rel, dirent)`; `visit` returns false to stop. Each
 * queued directory is re-resolved (`realpath`) + scope-checked **immediately before** its `readdir` — reducing the
 * queue-to-read replacement window under owner-controlled storage: a directory atomically swapped for an out-of-jail
 * symlink in that window is dropped, and the read targets the freshly-resolved canonical path, not the stale one.
 * `root` is already a canonical in-scope path (the caller realpath'd it). A symlinked subdir is never followed
 * (`dirent.isDirectory()` is false for one), so the recursion stays inside the jail with no symlink loop.
 */
async function walk(
  root: string,
  recursive: boolean,
  signal: AbortSignalLike | undefined,
  inScope: ScopeChecker,
  policy: FsPathPolicy | undefined,
  visit: (real: string, rel: string, dirent: Dirent) => Promise<boolean>,
): Promise<boolean> {
  const stack = [{ path: root, depth: 0 }];
  let visited = 0;
  let directories = 0;
  async function visitDirectory(
    handle: Awaited<ReturnType<typeof opendir>>,
    dir: string,
    depth: number,
  ): Promise<boolean> {
    try {
      for await (const dirent of handle) {
        throwIfAborted(signal);
        if (++visited > SCAN_ENTRIES) return false;
        const real = join(dir, dirent.name);
        if (!(await visit(real, posixRel(root, real), dirent))) return false;
        if (recursive && dirent.isDirectory() && !isSensitivePolicyReadPath(real, policy)) {
          if (depth >= SCAN_DEPTH) return false;
          stack.push({ path: real, depth: depth + 1 });
        }
      }
    } finally {
      await handle.close().catch(() => undefined);
    }
    return true;
  }
  while (stack.length > 0) {
    throwIfAborted(signal);
    const queued = stack.pop();
    if (queued === undefined) break;
    if (++directories > SCAN_DIRS) return false;
    const dir = await resolveInScope(queued.path, inScope);
    if (dir === undefined) return false;
    if (isSensitivePolicyReadPath(queued.path, policy) || isSensitivePolicyReadPath(dir, policy))
      continue;
    const handle = await opendir(dir).catch(() => undefined);
    if (handle === undefined) return false;
    if (!(await visitDirectory(handle, dir, queued.depth))) return false;
  }
  return true;
}

/** Resolve `dir` through `realpath` and return it only if still in scope (else `undefined`) — the walk's jail guard. */
async function resolveInScope(dir: string, inScope: ScopeChecker): Promise<string | undefined> {
  const real = await realpath(dir).catch(() => undefined);
  return real !== undefined && inScope(real) ? real : undefined;
}

/** Collect the files under the workspace matching `pattern` (bounded), each jail-checked, for a glob read. */
async function collectGlobFiles(
  config: NodeFsCapabilityConfig,
  maxMatches: number,
  pattern: string,
  signal: AbortSignalLike | undefined,
  stage: FsStageInventory,
): Promise<{ real: string; rel: string; size: number; mtimeMs: number }[]> {
  // Refuse the original UNC spelling before portable glob separators erase its provenance.
  lexicalTarget(config, pattern);
  const inScope = buildScopeChecker(config);
  const portablePattern = process.platform === 'win32' ? pattern.replaceAll('\\', '/') : pattern;
  const meta = portablePattern.search(/[*?]/);
  const slash = portablePattern.lastIndexOf('/', meta < 0 ? portablePattern.length : meta);
  // Keep the trailing separator: C:/ must not become the drive-relative C: spelling.
  const prefix = slash < 0 ? '.' : portablePattern.slice(0, slash + 1);
  const lexicalBase = lexicalTarget(config, prefix);
  assertLexicalPathNotSensitiveRead(lexicalBase, config.pathPolicy, 'read_file');
  assertNotSensitiveReadPath(lexicalBase, config.pathPolicy);
  const base = await jailExisting(config, inScope, prefix);
  assertNotSensitiveReadPath(base, config.pathPolicy);
  stage.assertIdentity(await stat(base, { bigint: true }));
  const matcher = compileTraversalGlob(
    'read_file',
    slash < 0 ? portablePattern : portablePattern.slice(slash + 1),
    signal,
  );
  const out: { real: string; rel: string; size: number; mtimeMs: number }[] = [];
  let matchCap = false;
  const complete = await walk(
    base,
    true,
    signal,
    inScope,
    config.pathPolicy,
    async (real, rel, dirent) => {
      if (
        dirent.isDirectory() ||
        isSensitivePolicyReadPath(real, config.pathPolicy) ||
        !matcher(rel)
      )
        return true;
      // Defense in depth: a matched FILE is realpath-jailed (a symlinked file could still point outside scope).
      const realResolved = await realpath(real).catch(() => undefined);
      if (realResolved === undefined || !inScope(realResolved)) return true; // skip, never read out of scope
      // Never surface a credential/secret store through a glob (the sensitive-read floor); the per-fd hard-link
      // guard in readJailedFile then still refuses an aliased match the readGlob loop reaches.
      if (isSensitivePolicyReadPath(realResolved, config.pathPolicy)) return true;
      assertFsPolicyPath(config.pathPolicy, real, realResolved);
      // stat the RESOLVED target (not the walk path) so an in-scope symlink TO a regular file still reads — a
      // bare `lstat(real)` on a symlink reports `isFile() === false` and would wrongly drop a legitimate match.
      const info = await stat(realResolved).catch(() => undefined);
      if (info === undefined || !info.isFile()) return true;
      const matchIdentity = await identityIfPresent(stat(realResolved, { bigint: true }));
      if (matchIdentity === undefined) return true; // vanished after the stat above: skipped, never fatal
      stage.assertIdentity(matchIdentity);
      if (await hiddenDiagnosticEntry(realResolved, matchIdentity)) return true;
      if (out.length >= maxMatches) {
        matchCap = true;
        return false;
      }
      out.push({
        real: realResolved,
        rel: relWorkspace(config, realResolved),
        size: info.size,
        mtimeMs: info.mtimeMs,
      });
      return true;
    },
  );
  if (matchCap)
    throw new FsCapabilityError(
      `read_file: glob exceeds the ${maxMatches}-file limit; narrow the glob`,
    );
  if (!complete) throw new FsCapabilityError('read_file: glob traversal was incomplete');
  return out;
}

/* ------------------------------------------------------------------------------------------------ *
 * A work-bounded glob matcher (segment-aware: `*`/`?` within a segment, `**` across segments).
 * Mirrors the engine's no-RegExp posture (registry.ts `globMatch`) — never compiles a backtracking RegExp.
 * ------------------------------------------------------------------------------------------------ */

// Search already charges both path spellings before applying ignore rules and globs.
function compileTraversalGlob(
  tool: 'read_file' | 'list_directory',
  pattern: string,
  signal: AbortSignalLike | undefined,
): (path: string) => boolean {
  // A narrower call can succeed. Repeating the same expensive walk cannot help.
  const consume = matcherBudget(
    new ToolExecutionError(
      tool,
      `${tool}: matcher work limit reached. Narrow the directory or simplify the glob.`,
      undefined,
      { recoverable: true, retryable: false },
    ),
    signal,
  );
  const matches = compileGlob(pattern, consume);
  return (path) => {
    consume(path.length);
    return matches(path);
  };
}

/** Compile a glob pattern to a predicate over a POSIX-separated relative path. */
function compileGlob(pattern: string, consumeWork: () => void): (path: string) => boolean {
  const pat = pattern.split('/');
  return (path: string) => matchSegments(pat, path.split('/'), consumeWork);
}

/** Match a pattern segment-list against a path segment-list; `**` matches zero or more whole segments. */
function matchSegments(
  pat: readonly string[],
  str: readonly string[],
  consumeWork: () => void,
): boolean {
  let p = 0;
  let s = 0;
  let starP = -1; // pattern index just past the last `**`
  let starS = 0; // str index to resume from when extending the last `**`
  while (s < str.length) {
    consumeWork();
    const seg = pat[p];
    if (seg === '**') {
      starP = ++p; // `**` matches zero segments first; remember where to extend it
      starS = s;
    } else if (seg !== undefined && matchSegment(seg, str[s] ?? '', consumeWork)) {
      p++;
      s++;
    } else if (starP >= 0) {
      p = starP; // mismatch — let the last `**` swallow one more segment
      s = ++starS;
    } else {
      return false;
    }
  }
  while (pat[p] === '**') {
    consumeWork();
    p++;
  } // trailing `**` segments match the empty remainder
  return p === pat.length;
}

/** Match a single glob segment (`*` = any run sans `/`, `?` = one char sans `/`) against a path segment. */
function matchSegment(glob: string, value: string, consumeWork: () => void): boolean {
  let g = 0;
  let v = 0;
  let star = -1;
  let mark = 0;
  while (v < value.length) {
    consumeWork();
    const gc = glob[g];
    if (gc === '?' || (gc !== undefined && gc !== '*' && gc === value[v])) {
      g++;
      v++;
    } else if (gc === '*') {
      star = ++g;
      mark = v;
    } else if (star >= 0) {
      g = star;
      v = ++mark;
    } else {
      return false;
    }
  }
  while (glob[g] === '*') {
    consumeWork();
    g++;
  }
  return g === glob.length;
}

/* ------------------------------------------------------------------------------------------------ *
 * Small helpers.
 * ------------------------------------------------------------------------------------------------ */

/** The forward-slash relative path of `real` under `root` (the model-facing, OS-agnostic entry name). */
function posixRel(root: string, real: string): string {
  return relative(root, real).split(sep).join('/');
}

const MIME_BY_EXT: Readonly<Record<string, string>> = {
  '.json': 'application/json',
  '.md': 'text/markdown',
  '.markdown': 'text/markdown',
  '.txt': 'text/plain; charset=utf-8',
  '.ts': 'text/x-typescript',
  '.tsx': 'text/x-typescript',
  '.js': 'text/javascript',
  '.jsx': 'text/javascript',
  '.yaml': 'application/yaml',
  '.yml': 'application/yaml',
  '.toml': 'application/toml',
  '.html': 'text/html',
  '.css': 'text/css',
  '.csv': 'text/csv',
  '.xml': 'application/xml',
  '.sh': 'application/x-sh',
};

/** Infer a text mime type from the file extension; the default is plain UTF-8 text. */
function mimeForPath(path: string): string {
  const dot = path.lastIndexOf('.');
  const ext = dot < 0 ? '' : path.slice(dot).toLowerCase();
  return MIME_BY_EXT[ext] ?? 'text/plain; charset=utf-8';
}

/** A Node `errno` code (`ENOENT`, …) off an unknown thrown value, or `undefined`. */
function errnoCode(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const { code } = error;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}

/**
 * Await an identity-pinning `stat`/`lstat` (`{ bigint: true }`). An entry that vanished since the directory read
 * resolves to `undefined` so the caller can skip it, as it already does for the plain probe beside the pin; ONLY
 * `ENOENT` is tolerated, every other error still propagates.
 */
async function identityIfPresent(probe: Promise<BigIntStats>): Promise<BigIntStats | undefined> {
  try {
    return await probe;
  } catch (error) {
    if (errnoCode(error) === 'ENOENT') return undefined;
    throw error;
  }
}

/** Cooperative cancellation — throw a reason-only error before a (potentially slow) filesystem step. */
function throwIfAborted(signal: AbortSignalLike | undefined): void {
  throwIfAbortedShared(signal, 'the filesystem operation was aborted');
}
