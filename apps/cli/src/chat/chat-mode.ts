import type {
  ConfirmActionHook,
  ProcessResult,
  SessionTurnPolicy,
  ToolActionPreview,
  ToolApprovalDecision,
  ToolApprovalRequest,
  ToolDef,
  ToolDenialClass,
  ToolApprovalLiveContext,
  ToolLiveObserver,
} from '@relavium/core';
import { receiptLabel, ToolPreparationError } from '@relavium/core';
import {
  CHAT_MODES,
  type AbortSignalLike,
  type ApprovalDecisionRecord,
  type ApprovalDecisionScope,
  type ChatMode,
} from '@relavium/shared';

import type { ConfinementAvailability } from '../engine/tool-host/confinement/state.js';
import type { GrantStanding } from '../permissions/command-grants.js';
import { stripTerminalControls } from '../render/sanitize.js';

import type { DisplayPathRoots } from '../render/notation.js';
import type { InstructionWriteFloor } from '../instructions/write-floor.js';
import {
  commandCardFacts,
  programName,
  type CommandCardFacts,
  type ConfinementEscalation,
} from './command-facts.js';
import {
  classifyCommand,
  DEFAULT_VERIFY_SCRIPTS,
  type CommandClassification,
} from './command-classifier.js';
import { MODE_EFFECT } from './mode-effects.js';
import type { ApprovalWhy } from './approval-why.js';

export { CHAT_MODES } from '@relavium/shared';
export type { ChatMode } from '@relavium/shared';

/**
 * The CLI chat **mode** model (2.5.E Step 4, [ADR-0057](../../../../docs/decisions/0057-cli-chat-modes-and-per-tool-approval.md)).
 * A mode is a POLICY LAYER on the one session instance — never a reseat: it maps to a
 * {@link SessionTurnPolicy} the host pushes via `AgentSession.setTurnPolicy`, controlling only (a) the
 * model-advertised tool subset and (b) the per-dispatch approval decision. The engine stays mode-agnostic;
 * this module maps the shared ask / plan / accept-edits / auto vocabulary to those policies.
 *
 * Two-layer safety (ADR-0057): the advertise-filter is BEST-EFFORT (it keeps a governed tool out of the
 * model's reach), while the `confirm` hook is AUTHORITATIVE — the registry calls it for every governed-class
 * dispatch (fs_write / egress / a model-controlled process), so even if the model names a hidden tool the
 * mode policy still decides. Per [ADR-0130](../../../../docs/decisions/0130-chat-modes-ask-prompts-plan-reads-accept-edits-accepts.md):
 * `ask` prompts (`Ctrl+Y`/`Ctrl+G`/`Ctrl+N`) before every governed action, with a session once/always memory; `plan` is
 * read-only — governed tools are hidden and a call that arrives anyway is refused with a fixed message that
 * RETURNS to the model (ADR-0117), so the turn continues; `accept-edits` applies file edits (inside the
 * workspace or a root the operator authorised) without a card (the write is never silent — its row keeps the target and diff stats) but still
 * prompts for commands, network and ambient OS actions; `auto` approves file edits, network calls and ambient OS actions without a card, but a
 * command still asks unless the operator approved it in this chat or remembered it (ADR-0118, ADR-0138; the repository's allowlist never counts).
 * A protected path is not a prompt in any mode: the fs layer refuses it while the write is being prepared,
 * before any card exists — the floor beneath every mode. The protected-target branches in {@link confirmFor}
 * (a prompt that is never offered "always") are a defensive fallback behind that refusal, not a path a
 * person is expected to see.
 */

/** The default mode: `ask` (secure by default — no governed action without the person's explicit, previewed answer). */
export const DEFAULT_CHAT_MODE: ChatMode = 'ask';

/** Short labels for the footer indicator + `/mode` output. Kept identical to the mode ids (kebab, no spaces)
 *  so the footer's `accept-edits mode` is exactly what `/mode accept-edits` accepts — display + input agree. */
export const MODE_LABEL: Record<ChatMode, string> = {
  ask: 'ask',
  plan: 'plan',
  'accept-edits': 'accept-edits',
  auto: 'auto',
};

/**
 * What each mode does, in one sentence: listed by the bare `/mode` output (the chat command's mode-discovery affordance) and shown beside a mode
 * in the startup-default choice. It IS {@link MODE_EFFECT}'s whole sentence (ADR-0148 §6), not a second copy of it, so the `/mode` popup, the
 * typed list and the choice cannot disagree about what a mode does.
 */
export const MODE_DESCRIPTION: Readonly<Record<ChatMode, string>> = {
  ask: MODE_EFFECT.ask.full,
  plan: MODE_EFFECT.plan.full,
  'accept-edits': MODE_EFFECT['accept-edits'].full,
  auto: MODE_EFFECT.auto.full,
};

/** The fixed label the mode refusal carries to the model (ADR-0117 §2): the mode's name, never a target. */
const PLAN_REFUSAL = 'plan mode is read-only';

/** The next mode in the `Shift+Tab` cycle: ask → plan → accept-edits → auto → ask. */
export function nextMode(mode: ChatMode): ChatMode {
  const index = CHAT_MODES.indexOf(mode);
  return CHAT_MODES[(index + 1) % CHAT_MODES.length] ?? DEFAULT_CHAT_MODE;
}

/**
 * Parse a mode name to a {@link ChatMode}. Case-insensitive; it also normalizes internal whitespace to a
 * hyphen (`accept edits` → `accept-edits`) as a DEFENSIVE convenience for any direct caller — note the `/mode`
 * slash dispatch tokenizes on whitespace, so a spaced value never reaches here as one token (the labels are
 * kebab, so a user types `accept-edits`); the normalization only matters to a programmatic caller.
 */
export function parseMode(input: string): ChatMode | undefined {
  const normalized = input.trim().toLowerCase().replace(/\s+/gu, '-');
  return isChatMode(normalized) ? normalized : undefined;
}

/** A type guard that narrows a string to {@link ChatMode} via the {@link CHAT_MODES} tuple — no `as` cast. */
function isChatMode(value: string): value is ChatMode {
  return CHAT_MODES.some((mode) => mode === value);
}

/**
 * The REPL's interactive answer to an approval prompt — RICHER than the engine's approve/reject because it
 * carries the SCOPE (the engine only needs the final approve/reject). `always` is remembered for the tool id for the rest of the
 * session instance — for a command, for that exact argv; `once` approves just this invocation; `remember` (a command only, ADR-0118
 * §1) records a keyed digest of the exact argv in the project's grants file (the file never holds the command) and also acts as
 * `always` for this session.
 */
export type ApprovalAnswer =
  | { readonly outcome: 'approve'; readonly scope: 'once' | 'always' | 'remember' | 'kind' }
  | {
      readonly outcome: 'reject';
      readonly reason?: string;
      /** Why no one said yes — `user` (the default) or `unavailable` (no one can answer). See ADR-0117. */
      readonly denialClass?: ToolDenialClass;
    };

/**
 * The interactive prompt the REPL supplies (accept-edits, and auto's protected-path fallback). `cacheable`
 * tells the REPL whether an "always" answer will actually be REMEMBERED for the session: `true` in accept-edits
 * (offer "always"), `false` at auto's protected-path fallback (a protected prompt re-asks every time, so the
 * REPL should grey out / omit the `always` choice rather than silently discard it). It is a UX signal only —
 * the `toDecision` floor still enforces the same rule if a prompt returns `always` anyway.
 *
 * For a command, `facts` is what its card says and offers (ADR-0118 §1): `always` then means THIS exact command for the
 * session and `remember` means this exact command for this project; the hook narrows any answer the card did not offer.
 */
export type ApprovalPrompt = (
  request: ToolApprovalRequest,
  cacheable: boolean,
  signal?: AbortSignalLike,
  live?: ToolApprovalLiveContext,
  facts?: CommandCardFacts,
  presentation?: ApprovalPresentation,
) => Promise<ApprovalAnswer>;

export interface ApprovalPresentation {
  readonly why: ApprovalWhy;
  readonly onShown: () => void;
}

export interface ApprovalDecisionLog {
  readonly enqueue: (record: ApprovalDecisionRecord) => void;
  readonly turnIndex: () => number;
}

interface DecisionTrace {
  scope: ApprovalDecisionScope;
  shownAt: number | undefined;
  answeredAt: number | undefined;
  readonly mode: ChatMode;
  readonly classification: CommandClassification | undefined;
}

async function promptDecision(
  deps: TurnPolicyDeps,
  trace: DecisionTrace,
  why: ApprovalWhy,
  request: ToolApprovalRequest,
  cacheable: boolean,
  signal: AbortSignalLike | undefined,
  live: ToolApprovalLiveContext | undefined,
  facts?: CommandCardFacts,
): Promise<ApprovalAnswer> {
  const answer = await deps.prompt(request, cacheable, signal, live, facts, {
    why,
    onShown: () => {
      if (trace.shownAt === undefined) trace.shownAt = performance.now();
    },
  });
  if (trace.shownAt !== undefined) trace.answeredAt = performance.now();
  return answer;
}

function modeWhy(mode: ChatMode): ApprovalWhy {
  if (mode === 'auto') return 'auto_command_unknown';
  return mode === 'accept-edits' ? 'mode_accept_edits' : 'mode_ask';
}

function basicWhy(
  trace: DecisionTrace,
  deps: TurnPolicyDeps,
  request: ToolApprovalRequest,
  live: ToolApprovalLiveContext | undefined,
): ApprovalWhy {
  if (deps.isProtectedTarget?.(request) === true) return 'protected_path';
  if (live?.preview.kind === 'saved-result') return 'saved_result';
  return modeWhy(trace.mode);
}

/**
 * The canonical fail-closed {@link ApprovalPrompt} for a NON-INTERACTIVE surface (Step 14 — the one home for the
 * no-TTY policy, previously hand-rolled in `chat.ts` and `agent-run.ts`). When there is no user at a TTY to answer
 * an interactive consent prompt — a plain non-TTY / `--json` chat, or a one-shot `agent run` — a governed dispatch
 * must be DENIED immediately: never a hang (an unanswerable `store.requestApproval` promise), and never an
 * auto-approve (that would be the "bypass all permissions" valve ADR-0057 forbids). So every request resolves to a
 * reject, regardless of the tool / mode; the `context` names the surface in the secret-free denial reason. This is
 * the ADR-0057 fail-closed floor with no interactive answerer — the model-facing outcome is the same `tool_denied`.
 */
export function nonInteractiveApprovalPrompt(context: string): ApprovalPrompt {
  const reason = `interactive approval is unavailable ${context}`;
  return () => Promise.resolve({ outcome: 'reject', reason, denialClass: 'unavailable' });
}

/**
 * The session-scoped, IN-MEMORY once/always cache (ADR-0057 — NOT persisted across resume, so a `chat-resume`
 * re-prompts). `always` = a tool id approved for the remainder of this session instance; `once` caches
 * nothing (it approves a single invocation, then the next identical call re-prompts).
 */
export class ApprovalCache {
  readonly #always = new Set<string>();
  /** Commands approved for the rest of this session, keyed by their exact argv (see {@link isAlwaysCommand}). */
  readonly #commands = new Map<string, string | undefined>();
  readonly #deniedEscalations = new Set<string>();
  #escalationTurn: number | undefined;
  #escalations = 0;
  #confinementIntroduced = false;

  introduceConfinement(): boolean {
    if (this.#confinementIntroduced) return false;
    this.#confinementIntroduced = true;
    return true;
  }

  takeConfinementOffer(turn: number, argv: readonly string[]): boolean {
    if (this.#escalationTurn !== turn) {
      this.#escalationTurn = turn;
      this.#escalations = 0;
    }
    if (
      this.#escalations >= 3 ||
      this.#deniedEscalations.size >= 256 ||
      this.#deniedEscalations.has(JSON.stringify(argv))
    )
      return false;
    this.#escalations++;
    return true;
  }

  declineConfinementOffer(argv: readonly string[]): void {
    if (this.#deniedEscalations.size < 256) this.#deniedEscalations.add(JSON.stringify(argv));
  }

  #wrote = false;
  #writeEpoch = 0;
  #verifyEpoch: number | undefined;
  #pausedAt: number | undefined;
  #lastWriteAt: number | undefined;

  get writeEpoch(): number {
    return this.#writeEpoch;
  }

  verifyKind(): 'live' | 'paused' | 'none' {
    if (this.#verifyEpoch === undefined) return 'none';
    return this.#verifyEpoch === this.#writeEpoch ? 'live' : 'paused';
  }

  allowVerify(epoch: number): boolean {
    if (this.#verifyEpoch !== undefined && this.#verifyEpoch > epoch) return false;
    this.#verifyEpoch = epoch;
    this.#pausedAt = epoch === this.#writeEpoch ? undefined : this.#lastWriteAt;
    return this.verifyKind() === 'live';
  }

  forgetVerify(): boolean {
    if (this.#verifyEpoch === undefined) return false;
    this.#verifyEpoch = undefined;
    this.#pausedAt = undefined;
    return true;
  }

  get verifyPausedAt(): number | undefined {
    return this.#pausedAt;
  }
  /** Whether this tool id was previously "always"-approved this session. */
  isAlways(toolId: string): boolean {
    return this.#always.has(toolId);
  }
  /** Remember an "always" approval for a tool id (the remainder of this session instance). */
  rememberAlways(toolId: string): void {
    this.#always.add(toolId);
  }
  alwaysTools(): readonly string[] {
    return [...this.#always];
  }
  forgetAlways(toolId: string): boolean {
    return this.#always.delete(toolId);
  }
  /**
   * Whether this EXACT argv was approved for the rest of this session ([ADR-0118](../../../../docs/decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md)
   * §2). A command is never approved by tool id: "allow `run_command` this session" would approve every later command, so the
   * cache for a command is keyed by the argv, element by element (`["cat","a b"]` and `["cat","a","b"]` are different). Held in
   * memory only; never persisted, so a resumed session asks again.
   */
  isAlwaysCommand(argv: readonly string[]): boolean {
    return this.#commands.has(JSON.stringify(argv));
  }
  /** Remember one exact argv for the remainder of this session instance. */
  rememberAlwaysCommand(argv: readonly string[], grantId?: string): void {
    this.#commands.set(JSON.stringify(argv), grantId);
  }
  /**
   * Take back the session approvals that a *Remember* created for the remembered grant `grantId`, so withdrawing that grant makes the
   * command ask again in THIS chat too (the session approval a Remember adds would otherwise keep it running). The number withdrawn.
   */
  forgetCommandsByGrant(grantId: string): number {
    let removed = 0;
    for (const [key, id] of this.#commands) {
      if (id !== grantId) continue;
      this.#commands.delete(key);
      removed += 1;
    }
    return removed;
  }
  /** The commands approved for this session, in the order they were approved (the `/permissions` popup lists them so). */
  commandApprovals(): readonly SessionCommandApproval[] {
    const approvals: SessionCommandApproval[] = [];
    for (const [key, grantId] of this.#commands) {
      const parsed: unknown = JSON.parse(key);
      if (Array.isArray(parsed) && parsed.every((element) => typeof element === 'string'))
        approvals.push({ argv: parsed, remembered: grantId !== undefined });
    }
    return approvals;
  }
  /**
   * Take back the session approval of exactly this argv; what it was, or `undefined` when there is none (it was withdrawn already).
   * The sheet names a row by the argv, the key the cache itself uses, so a position that moved cannot name another command.
   */
  forgetCommandApproval(argv: readonly string[]): SessionCommandApproval | undefined {
    const key = JSON.stringify(argv);
    if (!this.#commands.has(key)) return undefined;
    const grantId = this.#commands.get(key);
    this.#commands.delete(key);
    return { argv: [...argv], remembered: grantId !== undefined };
  }
  /**
   * Note that this session approved a file write (ADR-0118 §2, the security sitting's ruling): from then on a REMEMBERED command no
   * longer runs unasked in `auto`, because the write may have changed what the command does (`package.json`'s `test` script, a
   * Makefile). A session approval of the exact argv, which the person gave knowingly, is not affected.
   */
  noteWrite(pauseVerify = true): boolean {
    this.#wrote = true;
    if (!pauseVerify) return false;
    const wasLive = this.verifyKind() === 'live';
    this.#writeEpoch += 1;
    this.#lastWriteAt = Date.now();
    if (wasLive) this.#pausedAt = this.#lastWriteAt;
    return wasLive;
  }
  /** Whether {@link noteWrite} has been called in this session. */
  get wrote(): boolean {
    return this.#wrote;
  }
}

/** A command approved for the rest of this session; `remembered` when a *Remember* made it (the project's grant also covers it). */
export interface SessionCommandApproval {
  readonly argv: readonly string[];
  readonly remembered: boolean;
}

/**
 * Whether a tool is a mutating/side-effecting action the `plan` advertise-filter HIDES. It is a superset
 * of the registry's runtime `confirmAction` `governedAction`: it also hides a `requiresGateApproval` tool
 * (`git_commit`), which `confirmAction` does NOT gate (its `enforcePolicy` human-gate floor denies it on the
 * chat path instead) but which is plainly not read-only. Covered: `write_file` (`fsWrite`), any `egress`
 * (`http_request` / `web_search` / `mcp_call` / a discovered MCP tool), an `os` action (`read_clipboard` /
 * `notify`), a process tool that resolves a MODEL-CONTROLLED command (a `policyTarget` — `run_command`), and a
 * gate-approval tool. `git_status` has NO `policyTarget` and no gate flag ⇒ read-only, advertised in every
 * mode; `read_file` / `list_directory` are likewise read-only. (The `confirm` floor stays authoritative for
 * the confirmAction classes regardless of what the filter offers.)
 */
export function isGovernedTool(def: ToolDef): boolean {
  if (def.policy.fsWrite === true) return true;
  if (def.policy.egress !== undefined) return true;
  if (def.policy.os === true) return true; // read_clipboard / notify — a governed os action (ADR-0057)
  if (def.policy.requiresGateApproval === true) return true;
  return def.policy.spawnsProcess === true && def.policyTarget !== undefined;
}

/** The set of governed tool ids across a def list — the advertise-filter's `plan` hide set. */
export function governedToolIds(defs: readonly ToolDef[]): ReadonlySet<string> {
  const out = new Set<string>();
  for (const def of defs) {
    if (isGovernedTool(def)) out.add(def.id);
  }
  return out;
}

/** What the command rows need of the remembered-grants store: matching always, and writing when the card may offer Remember. */
export interface CommandGrantsPort {
  readonly prepare?: () => Promise<void> | undefined;
  readonly matches: (argv: readonly string[]) => boolean;
  /**
   * Where a remembered grant stands against the file writes recorded for this project (ADR-0138). A port without it treats a
   * grant it matches as standing, which is the rule before the writes were recorded.
   */
  readonly standing?: (argv: readonly string[]) => GrantStanding;
  /** Record that a file write was applied, so a grant made before it asks again in `auto` (ADR-0138). */
  readonly noteFileWrite?: () => boolean;
  readonly beginFilePublication?: () => ((changed: boolean) => void) | undefined;
  /** Whether Remember can be offered for this command (the argv matters: renewing a grant needs no new slot). */
  readonly canRemember?: (argv?: readonly string[]) => { readonly ok: boolean };
  readonly remember?: (
    argv: readonly string[],
  ) => Promise<{ readonly ok: boolean; readonly reason?: string; readonly id?: string }>;
}

/** The inputs {@link buildTurnPolicy} needs beyond the mode itself — the session-scoped consent machinery. */
export interface TurnPolicyDeps {
  readonly onToolLiveEvent?: ToolLiveObserver;
  /** Governed tool ids (from {@link governedToolIds}) — hidden by the `plan` advertise-filter. */
  readonly governed: ReadonlySet<string>;
  /** The REPL interactive prompt (ask, accept-edits for non-edits and protected paths, and auto's protected-path fallback). */
  readonly prompt: ApprovalPrompt;
  /**
   * Whether a person can answer a card. `false` (a plain / `--json` chat, a one-shot run) means no `Ctrl+Y` can ever
   * come, so the governed tools are hidden from the model exactly as in `plan` rather than offered and then
   * refused: it never sees a tool it cannot use, and no approval request is published that nothing could answer.
   * The confirm floor still refuses if the model names a hidden tool. Absent ⇒ `true`.
   */
  readonly canAsk?: boolean;
  /**
   * Whether the operator has accepted the current text of `auto`'s risks (ADR-0174 §3), read LIVE: the policy is built once per mode change and
   * the engine takes it once per turn, so the `auto` arm asks this on every confirm call (the host answers it from the record, which one `stat`
   * confirms unchanged, so a withdrawal in another process reaches a running turn at its next governed call). `auto` without it is `ask`, whatever
   * route asked for it (the backstop). A REQUIRED key, so that a host that forgot it does not silently run `auto` unaccepted or silently never run it.
   */
  readonly autoAccepted: () => boolean;
  /**
   * Called when a decision found `auto` built into this policy but no longer accepted (the record went while a turn ran): the host moves the chat
   * out of `auto` at once (footer, policy, Notes, the notice), so what a card says and what the footer shows agree. Idempotent for the host; absent
   * for a host with nothing to move.
   */
  readonly onAutoLost?: () => void;
  /** The session once/always memory. */
  readonly cache: ApprovalCache;
  /**
   * The remembered command grants for this project root (ADR-0118 §2): a command that matches one is PRE-APPROVED, which is what
   * lets `auto` run it without a card. Absent ⇒ nothing is remembered. A store that cannot answer says `false`.
   */
  readonly commandGrants?: CommandGrantsPort;
  readonly confinement?: ConfinementAvailability;
  /**
   * Whether the card offers "this exact command for the session" and "remember it" (ADR-0118 §1 "Session", "Remember"). `false` ⇒
   * a command's card offers Once and Deny only. Switched on together with the command card that words them truthfully: a card
   * that did not would read a session answer as "all `run_command` calls", which it must not.
   */
  readonly commandSessionGrants?: boolean;
  /** The directory a command runs in — the host's, shown on the card and the anchor of its protected-path check. */
  readonly commandCwd?: string;
  readonly verifyScripts?: readonly string[];
  /**
   * What the command card shortens {@link TurnPolicyDeps.commandCwd} against (the project and the home). A REQUIRED key, `undefined` when the
   * host has none (the one-shot `agent run`, a test): a host that forgot it would draw the host's absolute path where every other surface
   * draws a short one, with nothing to say so, so each host says it.
   */
  readonly commandPaths: DisplayPathRoots | undefined;
  readonly decisionLog: ApprovalDecisionLog | undefined;
  readonly instructionFloor: InstructionWriteFloor | undefined;
  /** Where a note for the person goes (a Remember that could not be written). Never given a command. */
  readonly notify?: (message: string) => void;
  /**
   * Whether the approval REQUEST targets a protected path, so `auto` falls back to a prompt rather than
   * auto-approving (ADR-0057). Absent ⇒ `auto` auto-approves every governed action (the fs-layer
   * protected-paths refusal is still the hard floor either way).
   *
   * Takes the whole request, not the preview: `request.preview` is a redacted DISPLAY projection (#91) whose
   * scrub can turn a protected path into an unprotected-looking one, so a security classifier must read
   * `request.unredactedPreview` — see {@link ToolApprovalRequest.unredactedPreview}.
   */
  readonly isProtectedTarget?: (request: ToolApprovalRequest) => boolean;
}

/**
 * Map a {@link ChatMode} to the {@link SessionTurnPolicy} the host pushes to `AgentSession.setTurnPolicy`.
 * Setting ANY policy activates the fail-closed approval regime (the dispatch context's `approval` is present),
 * so a governed dispatch always requires a `confirm` decision — the reason a wiring bug can never let `plan`
 * write. `plan` also hides governed tools from the model (best-effort); `ask`/`accept-edits`/`auto` advertise
 * every granted tool and rely on `confirm`.
 */
export function buildTurnPolicy(requested: ChatMode, deps: TurnPolicyDeps): SessionTurnPolicy {
  const canAsk = deps.canAsk !== false;
  // Fail closed HERE, not only in the callers: with no one to answer a card, a mode that approves a governed
  // action without one (accept-edits, auto) is never honoured — it degrades to `ask`, which asks every time and so
  // refuses through the non-interactive prompt. `plan` already refuses everything and stays as it is.
  const mode: ChatMode =
    (!canAsk && (requested === 'accept-edits' || requested === 'auto')) ||
    (requested === 'auto' && !deps.autoAccepted())
      ? 'ask'
      : requested;
  const advertise = advertiseFor(mode, deps.governed, canAsk);
  const confirm = confirmFor(mode, deps);
  const live = deps.onToolLiveEvent === undefined ? {} : { onToolLiveEvent: deps.onToolLiveEvent };
  return advertise === undefined ? { confirm, ...live } : { advertise, confirm, ...live };
}

/**
 * The advertise-filter for a mode: `plan` — and any mode with no one to ask — offers only non-governed tools;
 * the others offer all.
 */
function advertiseFor(
  mode: ChatMode,
  governed: ReadonlySet<string>,
  canAsk: boolean,
): ((toolId: string) => boolean) | undefined {
  if (mode === 'plan' || !canAsk) {
    return (toolId) => !governed.has(toolId);
  }
  return undefined; // ask / accept-edits / auto advertise every granted tool — the confirm floor gates them
}

/**
 * Whether an approval preview carries NO concrete target to review — no INFORMATIVE `path` (fs_write),
 * `command` (process), or `host` (egress http).
 *
 * "Informative", not merely "present" (#W15-12): a field reduced entirely to redaction markers and separators
 * shows the user nothing, and treating it as concrete let a blank check be cached. True for `mcp_call` /
 * `web_search` (`previewFor` returns `{}`), whose action class is "enough" to gate but names no specific
 * server/tool/args, AND for a fully-scrubbed target. Such a grant must be once-only (never an `always`-cached
 * blank check). See {@link isInformative} for where the line falls.
 */
function isBlankPreview(preview: ToolActionPreview): boolean {
  // Keyed by `keyof ToolActionPreview` so a NEW reviewable field breaks the build HERE (it must be added below)
  // rather than silently making a preview that carries it look "blank" — which would re-open the `always` blank
  // check this closes. Every field must be absent for the preview to count as blank.
  const fields: Record<keyof ToolActionPreview, string | undefined> = {
    path: preview.path,
    command: preview.command,
    host: preview.host,
  };
  return Object.values(fields).every((value) => !isInformative(value));
}

/**
 * The redaction marker `redactSecretShapedText` substitutes. A preview field reduced ENTIRELY to these carries
 * no information, even though it is present.
 */
const REDACTION_MARKER = /\[redacted\]/gi;

/**
 * Does this preview field actually tell the approver anything?
 *
 * PRESENT is not the same as INFORMATIVE, and #91's fix is what made the difference reachable: `previewFor` now
 * scrubs secret-shaped text, so a path or command can arrive as literally `[redacted]`. Treating that as
 * informative meant a user could be shown `Approve write to [redacted]?`, press "always", and silently
 * authorise EVERY later `write_file` / `run_command` / `http_request` for the session — having seen nothing.
 * A blanket grant must be paid for with real information.
 */
function isInformative(value: string | undefined): boolean {
  if (value === undefined) return false;
  // Strip the markers and any punctuation/whitespace that framed them; what remains is the real content.
  return value.replace(REDACTION_MARKER, '').replace(/[\s/\\.:,;'"`|=-]+/g, '').length > 0;
}

/**
 * Ask the person, remembering an "always" answer only when the preview showed a concrete target. A BLANK
 * preview (mcp_call / web_search — `previewFor` returns no path/command/host) gives the user nothing to review,
 * so "always" there would be an unreviewed, session-long blank check over any future server/tool/args (a
 * prompt-injection-after-one-grant hazard, ADR-0057 review). For those the grant is once-only (cacheable=false
 * ⇒ the REPL greys out `Ctrl+G` and toDecision never caches).
 */
async function askPerson(
  request: ToolApprovalRequest,
  deps: TurnPolicyDeps,
  trace: DecisionTrace,
  signal: AbortSignalLike | undefined,
  live: ToolApprovalLiveContext | undefined,
): Promise<ToolApprovalDecision> {
  const why = basicWhy(trace, deps, request, live);
  const cacheable =
    request.action !== 'process' &&
    why !== 'saved_result' &&
    why !== 'protected_path' &&
    !isBlankPreview(request.preview);
  if (
    request.action !== 'process' &&
    why !== 'saved_result' &&
    why !== 'protected_path' &&
    deps.canAsk !== false &&
    deps.cache.isAlways(request.toolId)
  ) {
    trace.scope = 'tool_always';
    return { outcome: 'approve' };
  }
  const answer = await promptDecision(deps, trace, why, request, cacheable, signal, live);
  if (answer.outcome === 'approve' && answer.scope === 'always' && cacheable)
    trace.scope = 'tool_always';
  return toDecision(answer, request, deps.cache, cacheable);
}

/** The argv of a command request, or `undefined` for any other action class (or a hand-built request without one). */
function commandArgv(request: ToolApprovalRequest): readonly string[] | undefined {
  return request.action === 'process' ? request.argv : undefined;
}

/** Where the person's grant for this argv stands: the port's own answer, or `fresh` when it only matches. */
function grantStanding(
  grants: CommandGrantsPort | undefined,
  argv: readonly string[],
): GrantStanding {
  if (grants === undefined) return 'none';
  return grants.standing?.(argv) ?? (grants.matches(argv) ? 'fresh' : 'none');
}

/**
 * A command runs unasked in `auto` only when the OPERATOR pre-approved it: a FRESH remembered grant covers its exact argv (no file
 * write was recorded for the project after the grant was made, ADR-0138) and this chat has applied no file write either (see
 * {@link ApprovalCache.noteWrite}). The repository's own `[chat]` allowlist is not that (security sitting, MVP-4 step 4 round 2, ruled
 * by the maintainer): a cloned repository could write `allowed_command_globs = ["*"]`, and a prompt-injected default agent would then
 * run anything unasked. A listed command shows its card, with the standing "on this project's allowlist". `ask` and `accept-edits` ask
 * for every command either way. An exact argv approved earlier in THIS session is honoured by {@link askAboutCommand} in every mode,
 * which is what removes the card there.
 */
function commandClassification(
  request: ToolApprovalRequest,
  argv: readonly string[],
  deps: TurnPolicyDeps,
): CommandClassification {
  return classifyCommand(argv, {
    cwd: request.preparedCommand?.cwd ?? deps.commandCwd ?? '',
    executableTrusted: request.preparedCommand?.executableTrusted ?? false,
    operands: request.preparedCommand?.operands ?? 'unknown',
    verifyScripts: deps.verifyScripts ?? DEFAULT_VERIFY_SCRIPTS,
  });
}

function forcesOnce(classification: CommandClassification): boolean {
  return (
    classification.protectedPath || classification.class === 'C3' || classification.class === 'F'
  );
}

/** A current person's approval. Callers classify first, including before any store lookup. */
export function personCommandApproval(
  classification: CommandClassification,
  argv: readonly string[],
  deps: TurnPolicyDeps,
  inAuto: boolean,
  standingForCommand = (): GrantStanding => grantStanding(deps.commandGrants, argv),
): 'session' | 'kind' | 'remember' | undefined {
  if (forcesOnce(classification) || deps.canAsk === false) return undefined;
  if (deps.cache.isAlwaysCommand(argv)) return 'session';
  if (classification.class === 'C1' && deps.cache.verifyKind() === 'live') return 'kind';
  if (inAuto && !deps.cache.wrote && standingForCommand() === 'fresh') return 'remember';
  return undefined;
}

function throwIfAborted(signal: AbortSignalLike | undefined): void {
  if (signal?.aborted === true) {
    const error = new Error('the approval was cancelled');
    error.name = 'AbortError';
    throw error;
  }
}

/** What a person is told when a Remember could not be written; fixed text, never a command, a path or a keychain message. */
const REMEMBER_FAILURES: Readonly<Record<string, string>> = {
  'no-key': 'the OS keychain is not available',
  unreadable: 'the remembered-commands file could not be read',
  unwritable: 'the remembered-commands file could not be written',
  full: 'the remembered-commands file is full',
  pending: 'a file change may still be pending',
  'recent-write': 'the latest file change still makes that approval stale',
};

export function filePublicationFor(
  grants: CommandGrantsPort | undefined,
): (() => (changed: boolean) => void) | undefined {
  if (grants?.beginFilePublication === undefined) return undefined;
  return () => {
    const finish = grants.beginFilePublication?.();
    if (finish === undefined) throw new ToolPreparationError('permission_state_unavailable');
    return finish;
  };
}

/**
 * What a *Remember* answer comes to: the grant written for this exact argv and the scope `Session` too (`always`), or `once` when the card did
 * not offer it or the grant could not be written (said once, in fixed words). A call cancelled while the person was answering (Esc, Ctrl+C)
 * leaves no standing grant behind: the registry reads a throw under an aborted signal as the cancellation it is.
 */
async function rememberCommand(
  argv: readonly string[],
  offered: boolean,
  deps: TurnPolicyDeps,
  signal: AbortSignalLike | undefined,
): Promise<{ readonly scope: 'once' | 'always'; readonly grantId: string | undefined }> {
  const grants = deps.commandGrants;
  if (!offered || grants?.remember === undefined) return { scope: 'once', grantId: undefined };
  throwIfAborted(signal);
  const written = await grants.remember(argv);
  if (written.ok && signal?.aborted === true) {
    // The write finished as the call was cancelled: the grant stands, so say so instead of the success notice.
    deps.notify?.(
      'Remembered for this project, but the call was cancelled. /permissions lists it and takes it back.',
    );
    return { scope: 'always', grantId: written.id };
  }
  if (written.ok) {
    deps.notify?.(
      'Allowed now and remembered for this project. This chat will not ask about it again; later chats ask in ask mode and run it unasked in auto mode until a file write changes the project. /permissions lists it and takes it back.',
    );
    // remembered for the project, and for the rest of this session too
    return { scope: 'always', grantId: written.id };
  }
  const why = REMEMBER_FAILURES[written.reason ?? ''] ?? 'it could not be written';
  deps.notify?.(`Allowed once, but not remembered: ${why}.`);
  return { scope: 'once', grantId: undefined };
}

/**
 * Ask the person about a command. The session cache is keyed by the exact argv, never by tool id. The card is given the facts
 * ADR-0118 §1 lists (standing, a code carrier, a protected path, the directory) and the answers it may offer, and the answer
 * is narrowed to what was offered: a prompt that returns an answer the card did not offer gets Once, never more.
 *
 * *Remember* writes the grant at the moment of the answer (it is the person's consent to this exact command, not to its
 * outcome) and then behaves as *Session* too, so the same command does not ask again in this session. A grant that cannot be
 * written approves this call only and says why.
 */
async function askAboutCommand(
  request: ToolApprovalRequest,
  argv: readonly string[],
  deps: TurnPolicyDeps,
  trace: DecisionTrace,
  signal: AbortSignalLike | undefined,
  live: ToolApprovalLiveContext | undefined,
): Promise<ToolApprovalDecision> {
  const classification = trace.classification ?? commandClassification(request, argv, deps);
  const savedResult = live?.preview.kind === 'saved-result';
  const inAuto = trace.mode === 'auto';
  const filesChanged = inAuto && deps.cache.wrote;
  const cwd = request.preparedCommand?.cwd ?? deps.commandCwd ?? '';
  const instructionPath = deps.instructionFloor?.namesCommand(argv, cwd, signal) === true;
  const grants = deps.commandGrants;
  const onceOnly = instructionPath || forcesOnce(classification);
  const preparation = onceOnly ? undefined : grants?.prepare?.();
  if (preparation !== undefined) {
    await preparation;
    throwIfAborted(signal);
  }
  let observedStanding: GrantStanding | undefined;
  const standingForCommand = () =>
    (observedStanding ??= onceOnly ? 'none' : grantStanding(grants, argv));
  const prior =
    savedResult || instructionPath
      ? undefined
      : personCommandApproval(classification, argv, deps, inAuto, standingForCommand);
  if (prior !== undefined) {
    trace.scope = prior;
    return { outcome: 'approve' };
  }
  const confinement =
    inAuto &&
    deps.canAsk !== false &&
    !onceOnly &&
    !savedResult &&
    request.preparedCommand !== undefined &&
    (classification.class === 'C1' || classification.class === 'C2')
      ? await deps.confinement?.detect(signal)
      : undefined;
  throwIfAborted(signal);
  const unsupportedRuntime =
    confinement?.kind === 'active' &&
    argv[0] !== undefined &&
    (await deps.confinement?.commandAvailable?.(argv[0], cwd)) === false;
  throwIfAborted(signal);
  if (confinement?.kind === 'active' && !unsupportedRuntime) {
    trace.scope = 'auto_pass';
    const oneTimeReleaseFacts = () =>
      commandCardFacts({
        classification,
        argv,
        cwd,
        paths: deps.commandPaths,
        commandAdmitted: request.commandAdmitted === true,
        remembered: false,
        sessionOffered: false,
        rememberAvailable: false,
      });
    return {
      outcome: 'approve',
      commandDisposition: {
        kind: 'require',
        onConfined: () => {
          if (deps.cache.introduceConfinement())
            deps.notify?.(
              'Command ran confined: no network, writes inside the workspace and scratch.',
            );
        },
        offerToolchainRelease: async (reason) => {
          const turn = deps.decisionLog?.turnIndex();
          if (
            turn === undefined ||
            signal?.aborted === true ||
            !deps.cache.takeConfinementOffer(turn, argv)
          )
            return 'unavailable';
          const fallback: DecisionTrace = {
            ...trace,
            scope: 'once',
            shownAt: undefined,
            answeredAt: undefined,
          };
          const answer = await promptDecision(
            deps,
            fallback,
            reason === 'workspace' ? 'auto_no_confinement' : 'auto_unverified_toolchain',
            request,
            false,
            signal,
            live,
            {
              ...oneTimeReleaseFacts(),
              confinementEscalation: {
                phase: 'before',
                reason: reason === 'workspace' ? 'unverified workspace' : 'unverified toolchain',
              },
            },
          );
          recordDecision(deps, request, fallback, toDecision(answer, request, deps.cache, false));
          if (answer.outcome === 'approve') return 'approve';
          deps.cache.declineConfinementOffer(argv);
          return 'reject';
        },
        offerRelease: async (result) => {
          const reason = confinementFailure(result, argv, confinement.mechanism);
          const turn = deps.decisionLog?.turnIndex();
          if (
            reason === undefined ||
            turn === undefined ||
            signal?.aborted === true ||
            !deps.cache.takeConfinementOffer(turn, argv)
          )
            return false;
          const escalation: DecisionTrace = {
            ...trace,
            scope: 'once',
            shownAt: undefined,
            answeredAt: undefined,
          };
          const answer = await promptDecision(
            deps,
            escalation,
            'escalation',
            request,
            false,
            signal,
            live,
            {
              ...oneTimeReleaseFacts(),
              confinementEscalation: { phase: 'after', reason, exitCode: result.exitCode },
            },
          );
          recordDecision(deps, request, escalation, toDecision(answer, request, deps.cache, false));
          if (answer.outcome === 'approve') return true;
          deps.cache.declineConfinementOffer(argv);
          throwIfAborted(signal);
          deps.notify?.('Kept confined: the command did not run again.');
          return false;
        },
      },
    };
  }
  const standingNow = standingForCommand();
  // The same rule `askPerson` has (#W15-12): no remembered answer over a preview reduced to redaction markers or a delivered saved result.
  const shown = live?.preview.kind !== 'saved-result' && !isBlankPreview(request.preview);
  const facts = commandCardFacts({
    argv,
    classification,
    commandAdmitted: request.commandAdmitted === true,
    remembered: standingNow !== 'none',
    grantOutdated: standingNow === 'stale',
    grantPending: standingNow === 'pending',
    grantUnavailable: standingNow === 'unavailable',
    // Only `auto` consults a grant, so only there does an outdated one say why it asks; `ask` and `accept-edits` ask about everything.
    autoAsks: inAuto,
    filesChanged,
    cwd,
    ...(deps.commandPaths === undefined ? {} : { paths: deps.commandPaths }),
    sessionOffered: !instructionPath && deps.commandSessionGrants === true && shown,
    rememberAvailable:
      !onceOnly &&
      standingNow !== 'pending' &&
      standingNow !== 'unavailable' &&
      deps.commandSessionGrants === true &&
      shown &&
      grants?.remember !== undefined &&
      grants.canRemember?.(argv).ok === true,
  });
  const baseWhy = commandWhy(trace, classification, deps.cache, facts, savedResult);
  let why = baseWhy;
  if (instructionPath) why = 'instruction_file';
  else if (baseWhy === 'auto_command_unknown') {
    if (unsupportedRuntime) why = 'auto_unverified_toolchain';
    else if (confinement?.kind === 'unavailable') why = 'auto_no_confinement';
  }
  const currentConfinement = deps.confinement?.peek();
  const discloseConfinement =
    inAuto &&
    deps.confinement !== undefined &&
    (currentConfinement === undefined || currentConfinement.kind === 'active');
  const answer = await promptDecision(
    deps,
    trace,
    why,
    request,
    facts.offers.session || facts.offers.kind !== undefined,
    signal,
    live,
    discloseConfinement ? proactiveConfinementFacts(facts, classification) : facts,
  );
  if (answer.outcome === 'reject') {
    const decision = toDecision(answer, request, deps.cache, false);
    return decision.outcome === 'reject' && classification.class === 'F'
      ? { ...decision, steer: 'file_ops_use_typed_tools' }
      : decision;
  }
  let scope = answer.scope;
  if (scope === 'kind') {
    if (facts.offers.kind !== 'verify') return { outcome: 'approve' };
    const epoch = deps.cache.writeEpoch;
    trace.scope = 'kind';
    return {
      outcome: 'approve',
      onDispatchSucceeded: () => {
        if (deps.cache.allowVerify(epoch))
          deps.notify?.('Verify commands allowed for this chat until a file is written.');
      },
    };
  }
  let grantId: string | undefined;
  // A session answer the card did not offer is floored to Once by `toDecision` (it caches only when `offers.session`).
  if (scope === 'remember') {
    const remembered = await rememberCommand(argv, facts.offers.remember, deps, signal);
    scope = remembered.scope;
    grantId = remembered.grantId;
    if (scope === 'always') trace.scope = 'remember';
  }
  if (trace.scope !== 'remember' && scope === 'always' && facts.offers.session)
    trace.scope = 'session';
  return toDecision(
    { outcome: 'approve', scope },
    request,
    deps.cache,
    facts.offers.session || trace.scope === 'remember',
    grantId,
  );
}

function confinementFailure(
  result: ProcessResult,
  argv: readonly string[],
  mechanism: 'seatbelt' | 'bubblewrap',
): Extract<ConfinementEscalation, { phase: 'after' }>['reason'] | undefined {
  if (result.exitCode === 0) return undefined;
  const tail = [
    stripTerminalControls(result.stderr.slice(-4096)),
    stripTerminalControls(result.stdout.slice(-4096)),
  ].join('\n');
  if (
    /\b(?:network is unreachable|network access disabled by the environment|temporary failure in name resolution|could not resolve host|ENETUNREACH|ENOTFOUND|getaddrinfo)\b|\b(?:socket|connect)\b[^\r\n]{0,32}\boperation not permitted\b/iu.test(
      tail,
    )
  )
    return 'network';
  if (
    /\bread-only file system\b|\b(?:write|create|mkdir|open)[^\r\n]{0,160}operation not permitted\b|\boperation not permitted,[^\r\n]{0,16}(?:write|create|mkdir|open)\b/iu.test(
      tail,
    )
  )
    return 'write access';
  if (
    mechanism === 'seatbelt' &&
    programName(argv[0] ?? '') === 'cp' &&
    hasCopyLinkFlag(argv.slice(1)) &&
    /^cp: [^\r\n]+: Operation not permitted$/mu.test(tail)
  )
    return 'write access';
  return undefined;
}

function hasCopyLinkFlag(args: readonly string[]): boolean {
  for (const arg of args) {
    if (arg === '--' || !arg.startsWith('-')) return false;
    if (/^-[A-Za-z]*l[A-Za-z]*$/u.test(arg)) return true;
  }
  return false;
}

function proactiveConfinementFacts(
  facts: CommandCardFacts,
  classification: CommandClassification,
): CommandCardFacts {
  if (classification.class !== 'C3') return facts;
  const reason = classification.c3Reason;
  if (reason !== 'network' && reason !== 'install' && reason !== 'privilege') return facts;
  return {
    ...facts,
    confinementEscalation: {
      phase: 'before',
      reason: reason === 'privilege' ? 'elevated rights' : 'network',
    },
  };
}

function commandWhy(
  trace: DecisionTrace,
  classification: CommandClassification,
  cache: ApprovalCache,
  facts: CommandCardFacts,
  savedResult: boolean,
): ApprovalWhy {
  if (classification.protectedPath) return 'protected_path';
  if (classification.class === 'C3') return `c3_${classification.c3Reason}`;
  if (savedResult) return 'saved_result';
  if (classification.class === 'F') return 'file_op';
  if (facts.grantPending === true) return 'auto_remembered_pending';
  if (facts.grantUnavailable === true) return 'auto_remembered_unavailable';
  if (classification.class === 'C1' && cache.verifyKind() === 'paused')
    return 'kind_paused_by_edit';
  if (trace.mode === 'auto') {
    if (facts.filesChanged === true || facts.grantOutdated === true) return 'auto_remembered_stale';
    if (facts.standing === 'allowlisted') return 'auto_repo_allowlist';
    if (classification.class === 'C1') return 'auto_first_verify';
  }
  return modeWhy(trace.mode);
}

/** Every governed dispatch comes through this hook. The approval and its measurement settle independently. */
const STRUCTURAL_TOOLS: ReadonlySet<string> = new Set([
  'make_directory',
  'move_file',
  'delete_file',
]);

function structuralWrite(request: ToolApprovalRequest): boolean {
  return request.action === 'fs_write' && STRUCTURAL_TOOLS.has(request.toolId);
}

function confirmFor(builtMode: ChatMode, deps: TurnPolicyDeps): ConfirmActionHook {
  return async (request, signal, live): Promise<ToolApprovalDecision> => {
    // The acceptance is read on every decision (ADR-0174 §3): a withdrawal, here or in another process, narrows the very next call of a running
    // turn, and an `auto` policy built before the acceptance was withdrawn decides as `ask` from then on.
    const lost = builtMode === 'auto' && !deps.autoAccepted();
    if (lost) deps.onAutoLost?.();
    const mode: ChatMode = lost ? 'ask' : builtMode;
    const argv = commandArgv(request);
    let trace: DecisionTrace = {
      scope: 'once',
      shownAt: undefined,
      answeredAt: undefined,
      mode,
      classification: argv === undefined ? undefined : commandClassification(request, argv, deps),
    };
    let decision = await modeDecision(request, deps, trace, argv, signal, live);
    // Deciding a call can take a while (a command's grants, its confinement and its availability are looked up first). An approval `auto` gave
    // without showing a card (a pass, or a remembered command) is therefore confirmed against the record once more: withdrawn meanwhile, the
    // call is decided again as `ask`. An answer a person gave at a card is theirs and stands.
    if (
      trace.mode === 'auto' &&
      trace.shownAt === undefined &&
      decision.outcome === 'approve' &&
      !deps.autoAccepted()
    ) {
      deps.onAutoLost?.();
      trace = { ...trace, scope: 'once', mode: 'ask', shownAt: undefined, answeredAt: undefined };
      decision = await modeDecision(request, deps, trace, argv, signal, live);
    }
    if (
      decision.outcome === 'approve' &&
      decision.commandDisposition === undefined &&
      deps.confinement !== undefined &&
      request.action === 'process' &&
      request.preparedCommand !== undefined &&
      live?.preview.kind !== 'saved-result'
    ) {
      decision = { ...decision, commandDisposition: { kind: 'release' } };
    }
    if (decision.outcome === 'approve' && request.action === 'fs_write') {
      const beginMutation = structuralWrite(request)
        ? filePublicationFor(deps.commandGrants)
        : undefined;
      const noteWrite = () => {
        if (deps.cache.noteWrite(live?.preview.kind !== 'saved-result'))
          deps.notify?.('A file was written: verify commands ask again in this chat.');
        if (beginMutation === undefined) deps.commandGrants?.noteFileWrite?.();
      };
      if (structuralWrite(request)) {
        if (live?.preview.kind !== 'saved-result')
          decision = {
            ...decision,
            onMutation: noteWrite,
            ...(beginMutation === undefined ? {} : { beginMutation }),
          };
      } else {
        noteWrite();
      }
    }
    recordDecision(deps, request, trace, decision);
    // A committed Remember remains a settled decision even when the call is cancelled.
    if (trace.scope === 'remember') throwIfAborted(signal);
    return decision;
  };
}

function recordDecision(
  deps: TurnPolicyDeps,
  request: ToolApprovalRequest,
  trace: DecisionTrace,
  decision: ToolApprovalDecision,
): void {
  const log = deps.decisionLog;
  if (log !== undefined) {
    try {
      log.enqueue({
        turnIndex: log.turnIndex(),
        createdAt: Date.now(),
        mode: trace.mode,
        actionClass: request.action,
        toolLabel: receiptLabel(request.toolId),
        commandClass: request.action === 'process' ? (trace.classification?.class ?? 'C2') : null,
        answer: decision.outcome,
        scope: decision.outcome === 'reject' ? 'once' : trace.scope,
        denialClass: decision.outcome === 'reject' ? (decision.denialClass ?? 'user') : null,
        latencyMs:
          trace.shownAt === undefined || trace.answeredAt === undefined
            ? null
            : Math.floor(Math.max(0, trace.answeredAt - trace.shownAt)),
      });
    } catch {
      // A measurement port is advisory. Its failure cannot alter a settled approval.
    }
  }
}

function modeDecision(
  request: ToolApprovalRequest,
  deps: TurnPolicyDeps,
  trace: DecisionTrace,
  argv: readonly string[] | undefined,
  signal: AbortSignalLike | undefined,
  live: ToolApprovalLiveContext | undefined,
): Promise<ToolApprovalDecision> | ToolApprovalDecision {
  if (trace.mode === 'plan')
    return { outcome: 'reject', denialClass: 'mode', reason: PLAN_REFUSAL };
  if (argv !== undefined) return askAboutCommand(request, argv, deps, trace, signal, live);
  const structural = structuralWrite(request);
  if (structural && deps.isProtectedTarget?.(request) === true) {
    return promptDecision(deps, trace, 'protected_path', request, false, signal, live).then(
      (answer) => toDecision(answer, request, deps.cache, false),
    );
  }
  if (
    request.action === 'fs_write' &&
    deps.instructionFloor?.namesWrite(request, live, signal) === true
  )
    return promptDecision(deps, trace, 'instruction_file', request, false, signal, live).then(
      (answer) => toDecision(answer, request, deps.cache, false),
    );

  if (structural) {
    if (live?.preview.kind === 'saved-result') return askPerson(request, deps, trace, signal, live);
    if (trace.mode === 'ask' || request.coverage?.state !== 'covered' || deps.canAsk === false) {
      const why = trace.mode === 'ask' ? 'mode_ask' : 'undo_uncovered';
      return promptDecision(deps, trace, why, request, false, signal, live).then((answer) =>
        toDecision(answer, request, deps.cache, false),
      );
    }
  }
  const ordinaryWrite =
    request.action === 'fs_write' &&
    deps.isProtectedTarget?.(request) !== true &&
    live?.preview.kind !== 'saved-result';
  if (
    deps.canAsk !== false &&
    ((trace.mode === 'accept-edits' && ordinaryWrite) ||
      (trace.mode === 'auto' &&
        (ordinaryWrite || request.action === 'egress' || request.action === 'os')))
  ) {
    trace.scope = 'auto_pass';
    return { outcome: 'approve' };
  }
  return askPerson(request, deps, trace, signal, live);
}

/**
 * Lower a REPL {@link ApprovalAnswer} to the engine's approve/reject. An `always` answer is remembered ONLY
 * when `allowAlwaysCache` is set (accept-edits) — auto's protected-path fallback passes `false` so a narrow
 * protected-context grant can never leak into a later mode's blanket approval via the shared session cache.
 */
function toDecision(
  answer: ApprovalAnswer,
  request: ToolApprovalRequest,
  cache: ApprovalCache,
  allowAlwaysCache: boolean,
  grantId?: string,
): ToolApprovalDecision {
  if (answer.outcome === 'reject') {
    return {
      outcome: 'reject',
      ...(answer.reason === undefined ? {} : { reason: answer.reason }),
      ...(answer.denialClass === undefined ? {} : { denialClass: answer.denialClass }),
    };
  }
  if (!allowAlwaysCache || answer.scope !== 'always') return { outcome: 'approve' };
  // A command is remembered by its exact argv; it is never remembered by tool id, which would approve every later command. A
  // command request without an argv (a hand-built one) is not remembered at all.
  if (request.action === 'process') {
    const argv = request.argv;
    return argv === undefined
      ? { outcome: 'approve' }
      : {
          outcome: 'approve',
          onDispatchSucceeded: () => cache.rememberAlwaysCommand(argv, grantId),
        };
  }
  return { outcome: 'approve', onDispatchSucceeded: () => cache.rememberAlways(request.toolId) };
}
