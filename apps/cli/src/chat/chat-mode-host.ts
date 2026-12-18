import { realpathSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, isAbsolute, relative, resolve } from 'node:path';

import type { AgentSession, ToolApprovalRequest, ToolDef, ToolLiveObserver } from '@relavium/core';

import { isProtectedPolicyPath } from '../engine/tool-host/fs.js';
import { AUTO_NEVER_ACCEPTED, type AutoAcceptance } from './auto-acceptance.js';
import { fsPolicyAuthorisedRoots, type FsPathPolicy } from '../engine/tool-host/fs-policy.js';
import type { CommandProject } from './command-classifier.js';
import type { DisplayPathRoots } from '../render/notation.js';
import {
  bindStartingModePolicy,
  type ChatModeSelection,
  type StartingModeAuthority,
} from './starting-mode.js';
import {
  ApprovalCache,
  buildTurnPolicy,
  governedToolIds,
  type ApprovalPrompt,
  type ChatMode,
  type TurnPolicyDeps,
} from './chat-mode.js';

/**
 * The host glue between the pure {@link buildTurnPolicy} policy (chat-mode.ts) and a live {@link AgentSession}
 * (2.5.E Step 4b, [ADR-0057](../../../../docs/decisions/0057-cli-chat-modes-and-per-tool-approval.md)). It
 * holds the SESSION-SCOPED consent machinery — the once/always {@link ApprovalCache}, the governed hide-set
 * (derived once from the session's tool defs), and the protected-path predicate (bound to the workspace) —
 * and applies a mode by pushing the mapped `SessionTurnPolicy` to `session.setTurnPolicy`. The REPL owns the
 * `mode` UI state (footer + Shift+Tab) + the interactive `prompt`; this module owns the mapping so both the
 * fresh and resumed session paths apply modes identically. Creating it does NOT itself change any policy —
 * the caller applies the resolved starting mode via {@link applyChatMode}, so nothing here has a live effect until
 * the REPL wires it (keeping the pre-wire state safe).
 */

/** The session-scoped environment a mode is applied against — built once per session. */
export interface ChatModeEnv {
  readonly liveEvidence?: TurnPolicyDeps['liveEvidence'];
  readonly interactive: boolean;
  readonly startingModeAuthority?: StartingModeAuthority;
  readonly onToolLiveEvent?: ToolLiveObserver;
  /** The live session the mapped turn policy is pushed to. */
  readonly session: Pick<AgentSession, 'setTurnPolicy'>;
  /** Governed tool ids (the plan advertise hide-set) — derived once from the session's granted defs. */
  readonly governed: ReadonlySet<string>;
  /** The live acceptance of `auto`'s risks (ADR-0174 §3): the invocation's, or never for a host that cannot ask a person. */
  readonly autoAcceptance: AutoAcceptance;
  /** The session once/always memory (shared across mode changes — an "always" persists until the session ends). */
  readonly cache: ApprovalCache;
  /** The REPL's interactive approval card (accept-edits, and auto's protected-path fallback): `Ctrl+Y` allow, `Ctrl+G` allow for
   * the session, `Ctrl+N` deny, `Ctrl+R` deny with a reason (a reject carrying WHY), `Esc`/`Ctrl+C` reject and stop the turn. */
  readonly prompt: ApprovalPrompt;
  /** Whether an approval REQUEST targets a protected path — `auto` then falls back to a prompt (ADR-0057). */
  readonly isProtectedTarget: (request: ToolApprovalRequest) => boolean;
  readonly confinement?: TurnPolicyDeps['confinement'];
  /** Whether a command's card offers "this exact command for the session" (see {@link TurnPolicyDeps.commandSessionGrants}). */
  readonly commandSessionGrants?: boolean;
  readonly verifyScripts?: readonly string[];
  readonly decisionLog?: TurnPolicyDeps['decisionLog'];
  readonly instructionFloor: TurnPolicyDeps['instructionFloor'];
  /** The optional reviewer (ADR-0158), or `undefined` when the host has none. A required key: see {@link TurnPolicyDeps.reviewer}. */
  readonly reviewer: TurnPolicyDeps['reviewer'];
  /** Called when the reviewer's approval let a command run, so its row can say so (see {@link TurnPolicyDeps.onReviewed}). */
  readonly onReviewed?: TurnPolicyDeps['onReviewed'];
  /** The directory a command runs in (the session workspace), shown on its card and the anchor of its protected-path check. */
  readonly commandCwd: string;
  /** What the hard stops measure "outside the project" against (see {@link TurnPolicyDeps.commandProject}). */
  readonly commandProject: CommandProject;
  /** What the card shortens that directory against (the project and the home); `undefined` ⇒ the card draws it as it is. A required key: see {@link TurnPolicyDeps.commandPaths}. */
  readonly commandPaths: DisplayPathRoots | undefined;
  /** Where a note for the person goes (a notice such as a paused verify kind). */
  readonly notify?: (message: string) => void;
  /** Moves the chat out of `auto` when a decision finds the acceptance gone (see {@link TurnPolicyDeps.onAutoLost}). */
  readonly onAutoLost?: () => void;
}

export interface MakeChatModeEnvOptions {
  readonly liveEvidence?: TurnPolicyDeps['liveEvidence'];
  readonly interactive?: boolean;
  readonly startingModeAuthority?: StartingModeAuthority;
  /**
   * The live acceptance of `auto`'s risks when no starting-mode authority carries it (a unit test of the policy alone); the authority's own wins,
   * and absent both nothing is accepted: `auto` then decides as `ask` (ADR-0174 §3).
   */
  readonly autoAcceptance?: AutoAcceptance;
  readonly onToolLiveEvent?: ToolLiveObserver;
  readonly session: Pick<AgentSession, 'setTurnPolicy'>;
  /** The session's granted tool defs (built-ins + discovered MCP) — the governed hide-set is derived from these. */
  readonly tools: readonly ToolDef[];
  /** The session working dir — the anchor a relative preview path is resolved against for the protected check. */
  readonly workspaceDir: string;
  /** What a command's card shortens the workspace directory against (the project and the home); `undefined` when the host has none. A required key: see {@link TurnPolicyDeps.commandPaths}. */
  readonly commandPaths: DisplayPathRoots | undefined;
  readonly fsPolicy?: FsPathPolicy;
  /** The REPL's interactive approval prompt. */
  readonly prompt: ApprovalPrompt;
  readonly confinement?: TurnPolicyDeps['confinement'];
  /** Whether a command's card offers "this exact command for the session". */
  readonly commandSessionGrants?: boolean;
  readonly verifyScripts?: readonly string[];
  readonly decisionLog?: TurnPolicyDeps['decisionLog'];
  readonly instructionFloor: TurnPolicyDeps['instructionFloor'];
  /** The optional reviewer (ADR-0158), or `undefined` when the host has none. A required key: see {@link TurnPolicyDeps.reviewer}. */
  readonly reviewer: TurnPolicyDeps['reviewer'];
  /** Called when the reviewer's approval let a command run, so its row can say so (see {@link TurnPolicyDeps.onReviewed}). */
  readonly onReviewed?: TurnPolicyDeps['onReviewed'];
  /** Where a note for the person goes (a notice such as a paused verify kind). */
  readonly notify?: (message: string) => void;
  /** Moves the chat out of `auto` when a decision finds the acceptance gone (see {@link TurnPolicyDeps.onAutoLost}). */
  readonly onAutoLost?: () => void;
}

/**
 * Whether a directory can stand for "the system temporary directory" in the hard stops, which count everything strictly under it as
 * inside the project: not a filesystem root, and not the home directory or one of its parents (a `TMPDIR` set to `/` or `$HOME` would
 * otherwise turn `stop_outside` off for the whole machine or for every file of the person's home).
 */
export function usableTempDir(path: string, home: string): boolean {
  const dir = resolve(path);
  if (dirname(dir) === dir) return false;
  const fromDir = relative(dir, resolve(home));
  const homeIsUnder = fromDir === '' || (!fromDir.startsWith('..') && !isAbsolute(fromDir));
  return !homeIsUnder;
}

/** The real path of `path`, or `undefined` when it cannot be resolved. */
function realOrUndefined(path: string): string | undefined {
  try {
    return realpathSync(path);
  } catch {
    return undefined;
  }
}

/**
 * The host's system temporary directory in its real spelling, and the lexical one as an alias when it differs (macOS: `$TMPDIR` is
 * `/var/folders/…` and its real path `/private/var/folders/…`). The decision is made on the REAL path: a `TMPDIR` that is a link to the
 * home, or to `/`, is neither of them in its lexical spelling, so dropping only the real spelling would let the link back in. Neither
 * spelling is kept when the real one is not {@link usableTempDir} against the home in either of its spellings; `undefined` when none is
 * left (the stops then treat only `/tmp` as one, on POSIX, unless the home lives under `/tmp` as well: `slashTmp` is then `false`).
 */
function systemTempDirs(): Pick<CommandProject, 'tempDir' | 'tempAliases' | 'slashTmp'> {
  const lexical = tmpdir();
  const real = realOrUndefined(lexical);
  const home = homedir();
  const homes = [...new Set([home, realOrUndefined(home)])].filter(
    (path): path is string => path !== undefined,
  );
  const usable = (path: string): boolean => homes.every((place) => usableTempDir(path, place));
  // `/tmp` is a temporary directory for the stops unless the person's home lives under it (`HOME=/tmp/home`).
  const slashTmp = usable('/tmp') ? {} : { slashTmp: false };
  if (real !== undefined && !usable(real)) return { tempDir: undefined, ...slashTmp };
  const spellings = [...new Set([real, lexical])].filter(
    (path): path is string => path !== undefined && usable(path),
  );
  const [tempDir, ...aliases] = spellings;
  return { tempDir, ...(aliases.length === 0 ? {} : { tempAliases: aliases }), ...slashTmp };
}

/** The project the hard stops measure against: the policy's roots, or the workspace alone when the host has no policy. */
function commandProjectOf(
  workspaceDir: string,
  fsPolicy: FsPathPolicy | undefined,
): CommandProject {
  const workRoot = resolve(workspaceDir);
  return {
    workRoot,
    authorisedRoots: fsPolicy === undefined ? [workRoot] : fsPolicyAuthorisedRoots(fsPolicy),
    ...systemTempDirs(),
  };
}

/** Build the session-scoped {@link ChatModeEnv} (pure — no policy is applied until {@link applyChatMode}). */
export function makeChatModeEnv(opts: MakeChatModeEnvOptions): ChatModeEnv {
  return {
    interactive: opts.interactive ?? true,
    ...(opts.startingModeAuthority === undefined
      ? {}
      : { startingModeAuthority: opts.startingModeAuthority }),
    session: opts.session,
    ...(opts.onToolLiveEvent === undefined ? {} : { onToolLiveEvent: opts.onToolLiveEvent }),
    governed: governedToolIds(opts.tools),
    autoAcceptance:
      opts.startingModeAuthority?.acceptance ?? opts.autoAcceptance ?? AUTO_NEVER_ACCEPTED,
    cache: new ApprovalCache(),
    prompt: opts.prompt,
    ...(opts.commandSessionGrants === undefined
      ? {}
      : { commandSessionGrants: opts.commandSessionGrants }),
    ...(opts.verifyScripts === undefined ? {} : { verifyScripts: [...opts.verifyScripts] }),
    decisionLog: opts.decisionLog,
    instructionFloor: opts.instructionFloor,
    reviewer: opts.reviewer,
    liveEvidence: opts.liveEvidence,
    ...(opts.onReviewed === undefined ? {} : { onReviewed: opts.onReviewed }),
    ...(opts.confinement === undefined ? {} : { confinement: opts.confinement }),
    commandCwd: opts.workspaceDir,
    commandProject: commandProjectOf(opts.workspaceDir, opts.fsPolicy),
    commandPaths: opts.commandPaths,
    ...(opts.notify === undefined ? {} : { notify: opts.notify }),
    ...(opts.onAutoLost === undefined ? {} : { onAutoLost: opts.onAutoLost }),
    // fs_write is the only action class with a path; egress/process have none, so they are never "protected"
    // (auto approves them directly). A relative path resolves against the session workspace — the SAME anchor
    // the fs jail uses — so the classification matches what the fs layer would enforce.
    //
    // Reads `request.unredactedPreview`, NOT `request.preview` (#91): the preview is redacted for display,
    // and a scrub
    // that collapses `./x/.ssh/authorized_keys` would silently reclassify a protected path as unprotected.
    // Precedence: the REAL target first, the display preview only as a fallback for a hand-built request
    // that carries none (a test fixture / surface stub — the engine always sets `target`). Falling back is
    // safe-by-default here because `previewFor` only ever LOSES information: a scrub can turn a protected
    // path into an unprotected-looking one, never the reverse, so the fallback can under-classify but the
    // fs floor still hard-denies the write — while the primary path cannot under-classify at all.
    isProtectedTarget: (request) => {
      const path = request.unredactedPreview?.path ?? request.preview.path;
      const targets = request.targets ?? [];
      return [path, ...targets].some(
        (target) =>
          target !== undefined &&
          isProtectedPolicyPath(resolve(opts.workspaceDir, target), opts.fsPolicy),
      );
    },
  };
}

/**
 * Apply a chat mode to the session — map it to a `SessionTurnPolicy` (advertise-filter + the fail-closed
 * confirm hook) and push it via `setTurnPolicy`. Setting ANY policy activates the interactive-approval regime,
 * so a governed dispatch always requires a `confirm` decision (fail-closed). Idempotent; call it on session
 * start (the initial mode) and on every mode change.
 */
export interface ChatModePolicyOptions {
  /** See {@link TurnPolicyDeps.ignoreStandingGrants}: one host-owned delivery turn ignores standing grants. */
  readonly ignoreStandingGrants?: boolean;
  readonly automaticDelivery?: boolean;
}

export function applyChatMode(
  env: ChatModeEnv,
  requested: ChatMode,
  initial?: ChatModeSelection,
  /** What the caller has just read of the acceptance: it is not read a second time (the footer and the policy then cannot disagree on it). */
  acceptedNow?: boolean,
  options?: ChatModePolicyOptions,
): void {
  const interactive = env.interactive && (env.startingModeAuthority?.interactive ?? true);
  // The one `auto` with no person: a one-shot `--mode auto` run, which the invocation's authority admitted (ADR-0174 §3.5). Every other
  // non-interactive host takes the `ask` clamp below.
  const unattended =
    !interactive && requested === 'auto' && env.startingModeAuthority?.unattendedAuto === true;
  // The backstop of ADR-0174 §3: whatever route asked for `auto`, without the operator's current acceptance the mode in force is `ask`. The
  // policy then built also decides as `ask`, so a route that forgot the check can never run `auto` unaccepted.
  const accepted = requested !== 'auto' || (acceptedNow ?? env.autoAcceptance.reread());
  const mode = (interactive || unattended) && accepted ? requested : 'ask';
  const selection =
    (interactive || unattended) && accepted && initial !== undefined
      ? initial
      : env.startingModeAuthority?.explicit(mode);
  if (
    selection !== undefined &&
    (selection.authority !== env.startingModeAuthority || selection.mode !== mode)
  )
    throw new Error('Chat mode selection does not belong to this host.');
  // The backstop above has just read the record, and the policy's build-time check of `auto` takes that answer instead of reading it again (a
  // withdrawal between the two reads would build `ask` under an `auto` footer). Every decision after that reads the record itself.
  let buildCheck = mode === 'auto';
  const autoAccepted = (): boolean => {
    if (!buildCheck) return env.autoAcceptance.reread();
    buildCheck = false;
    return true;
  };
  const policy = buildTurnPolicy(mode, {
    governed: env.governed,
    autoAccepted,
    ...(env.onToolLiveEvent === undefined ? {} : { onToolLiveEvent: env.onToolLiveEvent }),
    prompt: env.prompt,
    cache: env.cache,
    isProtectedTarget: env.isProtectedTarget,
    ...(env.commandSessionGrants === undefined
      ? {}
      : { commandSessionGrants: env.commandSessionGrants }),
    ...(env.verifyScripts === undefined ? {} : { verifyScripts: env.verifyScripts }),
    decisionLog: env.decisionLog,
    ...(env.confinement === undefined ? {} : { confinement: env.confinement }),
    commandCwd: env.commandCwd,
    commandProject: env.commandProject,
    commandPaths: env.commandPaths,
    instructionFloor: env.instructionFloor,
    reviewer: env.reviewer,
    liveEvidence: env.liveEvidence,
    ...(env.onReviewed === undefined ? {} : { onReviewed: env.onReviewed }),
    ...(env.notify === undefined ? {} : { notify: env.notify }),
    ...(env.onAutoLost === undefined ? {} : { onAutoLost: env.onAutoLost }),
    canAsk: interactive, // no TTY / no approver ⇒ the governed tools are hidden, as in plan
    ...(unattended ? { unattendedAuto: true } : {}),
    ...(options?.automaticDelivery === true ? { automaticDelivery: true } : {}),
    ...(options?.ignoreStandingGrants === true ? { ignoreStandingGrants: true } : {}),
  });
  if (selection !== undefined && policy.confirm !== undefined)
    bindStartingModePolicy(policy.confirm, selection, options?.automaticDelivery);
  env.session.setTurnPolicy({ ...policy, hostLabel: mode, canAnswer: interactive });
}
