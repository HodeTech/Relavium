import type {
  ConfirmActionHook,
  SessionTurnPolicy,
  ToolActionPreview,
  ToolApprovalDecision,
  ToolApprovalRequest,
  ToolDef,
  ToolDenialClass,
  ToolApprovalLiveContext,
  ToolLiveObserver,
} from '@relavium/core';
import { isUserCommandCallId, receiptLabel } from '@relavium/core';
import {
  CHAT_MODES,
  quoteCommandLine,
  type AbortSignalLike,
  type ApprovalDecisionRecord,
  type ApprovalDecisionScope,
  type ApprovalReviewerOutcome,
  type ChatMode,
} from '@relavium/shared';

import {
  supportsNodeTestMajor,
  unavailableDetail,
  type ConfinementAvailability,
} from '../engine/tool-host/confinement/state.js';

import type { LiveEvidence } from './live-evidence.js';
import type { DisplayPathRoots } from '../render/notation.js';
import type { InstructionWriteFloor } from '../instructions/write-floor.js';
import { commandCardFacts, type CommandCardFacts } from './command-facts.js';
import { readStopLayers } from './command-stops.js';
import {
  classifyCommand,
  DEFAULT_VERIFY_SCRIPTS,
  inProcessNodeTestMajor,
  type CommandClassification,
  type CommandProject,
} from './command-classifier.js';
import { MODE_EFFECT } from './mode-effects.js';
import { STOP_WHY, unattendedStopWords, type ApprovalWhy } from './approval-why.js';
import type { ReviewerPort, ReviewerQuestion, ShadowHandle } from './reviewer-port.js';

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
 * command still asks unless the operator approved it in this chat (ADR-0118; the repository's allowlist never counts).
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
 * session instance — for a command, for that exact argv; `once` approves just this invocation; `kind` (a verify command only) allows the
 * test, lint and build kind until the next file write.
 */
export type ApprovalAnswer =
  | { readonly outcome: 'approve'; readonly scope: 'once' | 'always' | 'kind' }
  | {
      readonly outcome: 'reject';
      readonly reason?: string;
      /** Why no one said yes — `user` (the default) or `unavailable` (no one can answer). See ADR-0117. */
      readonly denialClass?: ToolDenialClass;
      /** A run with no person refused an action it names (a hard stop, a protected path, an instruction file): `reason` is its fixed words (ADR-0174 §3.5). */
      readonly unattendedStop?: true;
    };

/**
 * The interactive prompt the REPL supplies (accept-edits, and auto's protected-path fallback). `cacheable`
 * tells the REPL whether an "always" answer will actually be REMEMBERED for the session: `true` in accept-edits
 * (offer "always"), `false` at auto's protected-path fallback (a protected prompt re-asks every time, so the
 * REPL should grey out / omit the `always` choice rather than silently discard it). It is a UX signal only —
 * the `toDecision` floor still enforces the same rule if a prompt returns `always` anyway.
 *
 * For a command, `facts` is what its card says and offers (ADR-0118 §1): `always` then means THIS exact command for the
 * session; the hook narrows any answer the card did not offer.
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
  mode: ChatMode;
  readonly classification: CommandClassification | undefined;
  /** What the optional reviewer did about this command, for the decision row (ADR-0158 section 7); absent when it was not consulted. */
  reviewer: ApprovalReviewerOutcome | undefined;
  settleReviewer?: (used: boolean) => void;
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
  // A one-shot `auto` run has no card to show: what would have asked is refused, with the stop's own words for the model (ADR-0174 §3.5).
  const words =
    actsAlone(trace, deps) && deps.canAsk === false ? unattendedStopWords(why) : undefined;
  if (words !== undefined)
    return { outcome: 'reject', reason: words, denialClass: 'unavailable', unattendedStop: true };
  let answer: ApprovalAnswer;
  try {
    answer = await deps.prompt(request, cacheable, signal, live, facts, {
      why,
      onShown: () => {
        if (trace.shownAt === undefined) trace.shownAt = performance.now();
      },
    });
  } catch (error) {
    // `Esc` or `Ctrl+C` at a card stops the turn: the person's words so far are spent, as for a plain refusal.
    deps.reviewer?.personRejected(commandArgv(request));
    throw error;
  }
  if (trace.shownAt !== undefined) trace.answeredAt = performance.now();
  // A person's refusal at any card (`Ctrl+N`, `Ctrl+R`) closes the reviewer's window for this turn and remembers a command's argv as denied.
  if (answer.outcome === 'reject' && (answer.denialClass ?? 'user') === 'user')
    deps.reviewer?.personRejected(commandArgv(request));
  return answer;
}

/** Whether `auto` acts on its own for this decision: a person can answer, or this is a one-shot `--mode auto` run (ADR-0174 §3.5). */
function actsAlone(trace: DecisionTrace, deps: TurnPolicyDeps): boolean {
  return trace.mode === 'auto' && (deps.canAsk !== false || deps.unattendedAuto === true);
}

/** The reason row of a card no more specific fact explains. `auto` never reaches it with a person to ask: its cards name a stop, a protected path or an instruction file. */
function modeWhy(mode: ChatMode): ApprovalWhy {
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
  if (live?.privateReview && reviewedWeb(request.toolId)) {
    if (trace.mode === 'plan') return 'plan_web';
    if (trace.mode === 'auto' && needsWebReview(live.privateReview)) return 'auto_web';
  }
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
  readonly #always = new Map<string, object>();
  /** Commands approved for the rest of this session, keyed by their exact argv (see {@link isAlwaysCommand}). */
  readonly #commands = new Map<string, { readonly binding?: string }>();
  hasLocalApproval(argv: readonly string[], binding: string): boolean {
    return this.#commands.get(JSON.stringify(argv))?.binding === binding;
  }
  #verifyStamp: object | undefined;
  /** A withdrawal must refer to the instance reviewed, including when
   * the same argv has since been approved again. Never persisted. */
  approvalStamp(key: string | readonly string[] | undefined): object | undefined {
    if (key === undefined) return this.#verifyStamp;
    return typeof key === 'string'
      ? this.#always.get(key)
      : this.#commands.get(JSON.stringify(key));
  }
  #confinementIntroduced = false;
  #unconfinedFallbackNoted = false;

  /** The first confined verify command of the chat: true once, so its notice is said once. */
  introduceConfinement(): boolean {
    if (this.#confinementIntroduced) return false;
    this.#confinementIntroduced = true;
    return true;
  }

  /** The first verify command whose confined launch was refused before any process existed: true once per chat, so its notice is said once. */
  noteUnconfinedFallback(): boolean {
    if (this.#unconfinedFallbackNoted) return false;
    this.#unconfinedFallbackNoted = true;
    return true;
  }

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
    this.#verifyStamp = {};
    this.#verifyEpoch = epoch;
    this.#pausedAt = epoch === this.#writeEpoch ? undefined : this.#lastWriteAt;
    return this.verifyKind() === 'live';
  }

  forgetVerify(): boolean {
    if (this.#verifyEpoch === undefined) return false;
    this.#verifyStamp = undefined;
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
    this.#always.set(toolId, {});
  }
  alwaysTools(): readonly string[] {
    return [...this.#always.keys()];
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
  /** Allow one exact argv for the remainder of this session instance. */
  rememberAlwaysCommand(argv: readonly string[], binding?: string): void {
    this.#commands.set(JSON.stringify(argv), binding ? { binding } : {});
  }
  /** The commands approved for this session, in the order they were approved (the `/permissions` popup lists them so). */
  commandApprovals(): readonly SessionCommandApproval[] {
    const approvals: SessionCommandApproval[] = [];
    for (const key of this.#commands.keys()) {
      const parsed: unknown = JSON.parse(key);
      if (Array.isArray(parsed) && parsed.every((element) => typeof element === 'string'))
        approvals.push({ argv: parsed });
    }
    return approvals;
  }
  /**
   * Take back the session approval of exactly this argv; what it was, or `undefined` when there is none (it was withdrawn already).
   * The sheet names a row by the argv, the key the cache itself uses, so a position that moved cannot name another command.
   */
  forgetCommandApproval(argv: readonly string[]): SessionCommandApproval | undefined {
    const key = JSON.stringify(argv);
    if (!this.#commands.delete(key)) return undefined;
    return { argv: [...argv] };
  }
  /**
   * Note that this session approved a file write: the verify kind pauses, because the write may have changed what a test, lint or build
   * command does (`package.json`'s `test` script, a Makefile). A session approval of the exact argv, which the person gave knowingly, is
   * not affected. Returns whether a live verify kind was paused.
   */
  noteWrite(pauseVerify = true): boolean {
    if (!pauseVerify) return false;
    const wasLive = this.verifyKind() === 'live';
    this.#writeEpoch += 1;
    this.#lastWriteAt = Date.now();
    if (wasLive) this.#verifyStamp = {};
    if (wasLive) this.#pausedAt = this.#lastWriteAt;
    return wasLive;
  }
}

/** A command approved for the rest of this session. */
export interface SessionCommandApproval {
  readonly argv: readonly string[];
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

import {
  isPageDefinition,
  isPagePreview,
  isSearchPreview,
  isResearchDefinition,
  needsWebReview,
} from '../web/page-identity.js';
const researchPolicies = new WeakMap<ReadonlySet<string>, Set<string>>();
const pagePolicies = new WeakSet<ReadonlySet<string>>();

/** The set of governed tool ids across a def list — the advertise-filter's `plan` hide set. */
export function governedToolIds(defs: readonly ToolDef[]): ReadonlySet<string> {
  const out = new Set<string>();
  for (const def of defs) {
    if (isGovernedTool(def)) out.add(def.id);
    if (isPageDefinition(def)) pagePolicies.add(out);
    if (isResearchDefinition(def)) {
      const ids = researchPolicies.get(out) ?? new Set<string>();
      researchPolicies.set(out, ids.add(def.id));
    }
  }
  return out;
}

/** The inputs {@link buildTurnPolicy} needs beyond the mode itself — the session-scoped consent machinery. */
export interface TurnPolicyDeps {
  readonly liveEvidence?: LiveEvidence | undefined;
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
   * A host-owned turn whose user message includes untrusted output (ADR-0200's delegated-result delivery) must not ride
   * a standing grant made before that output existed: no `always` tool grant is honoured, no exact-argv or verify-kind
   * command grant is honoured, and this turn's cards offer neither a session answer nor the verify kind. Once still
   * works; a deliberate session grant must come from the person's own turn. Absent ⇒ ordinary behaviour.
   */
  readonly ignoreStandingGrants?: boolean;
  readonly automaticDelivery?: boolean;
  /**
   * A one-shot run started with `--mode auto` (ADR-0174 §3.5): no person can answer ({@link TurnPolicyDeps.canAsk} is `false`), yet the mode is
   * `auto` by the run's own argument and the acceptance. `auto` then acts on its own and advertises eligible granted tools, and each action that would
   * have reached a card (a hard stop, a protected path, an instruction file) is refused as `unavailable` with its fixed words, never asked.
   */
  readonly unattendedAuto?: boolean;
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
  readonly confinement?: ConfinementAvailability;
  /**
   * Whether the card offers "this exact command for the session" (ADR-0118 §1 "Session"). `false` ⇒
   * a command's card offers Once and Deny only. Switched on together with the command card that words them truthfully: a card
   * that did not would read a session answer as "all `run_command` calls", which it must not.
   */
  readonly commandSessionGrants?: boolean;
  /** The directory a command runs in — the host's, shown on the card and the anchor of its protected-path check. */
  readonly commandCwd?: string;
  /**
   * What the hard stops measure "outside the project" against (the work root, the authorised roots, the system temporary directory). A REQUIRED key: a
   * host that forgot it would run `auto` with no stop to measure, which nothing would show.
   */
  readonly commandProject: CommandProject;
  readonly verifyScripts?: readonly string[];
  /**
   * What the command card shortens {@link TurnPolicyDeps.commandCwd} against (the project and the home). A REQUIRED key, `undefined` when the
   * host has none (the one-shot `agent run`, a test): a host that forgot it would draw the host's absolute path where every other surface
   * draws a short one, with nothing to say so, so each host says it.
   */
  readonly commandPaths: DisplayPathRoots | undefined;
  readonly decisionLog: ApprovalDecisionLog | undefined;
  readonly instructionFloor: InstructionWriteFloor | undefined;
  /**
   * The optional second model that may approve a reviewable hard stop of an interactive `auto` chat, and never refuse or grant (ADR-0158). A REQUIRED
   * key, `undefined` when the host has none (the reviewer is off, or this is the one-shot `agent run` or the print path): a host that forgot it would
   * silently never consult it, with nothing to say so, so each host says it.
   */
  readonly reviewer: ReviewerPort | undefined;
  /** Called with the call's id when the reviewer's approval let a command run: its row then ends `· reviewed`. */
  readonly onReviewed?: (callId: string) => void;
  /** Where a note for the person goes (a notice such as a paused verify kind). Never given a command. */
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
 * eligible granted tools with the additional Web restrictions below.
 */
export function buildTurnPolicy(requested: ChatMode, deps: TurnPolicyDeps): SessionTurnPolicy {
  const canAsk = deps.canAsk !== false;
  // The one case of `auto` with no one to ask: a one-shot `--mode auto` run (ADR-0174 §3.5).
  const unattended = !canAsk && requested === 'auto' && deps.unattendedAuto === true;
  // Fail closed HERE, not only in the callers: with no one to answer a card, a mode that approves a governed
  // action without one (accept-edits, auto) is never honoured — it degrades to `ask`, which asks every time and so
  // refuses through the non-interactive prompt. `plan` already refuses everything and stays as it is. The one exception is the one-shot
  // `auto` above, whose cards are refusals by construction.
  const mode: ChatMode =
    (!canAsk && !unattended && (requested === 'accept-edits' || requested === 'auto')) ||
    (requested === 'auto' && !deps.autoAccepted())
      ? 'ask'
      : requested;
  const advertise = modeAdvertisement(
    mode,
    deps.governed,
    canAsk,
    unattended,
    deps.automaticDelivery,
  );
  const confirm = confirmFor(mode, deps);
  if (deps.liveEvidence) evidenceOwners.set(confirm, deps.liveEvidence);
  const live = deps.onToolLiveEvent === undefined ? {} : { onToolLiveEvent: deps.onToolLiveEvent };
  return advertise === undefined ? { confirm, ...live } : { advertise, confirm, ...live };
}

/** Share the effective mode's advertisement with /agent. Dispatch still requires the live policy. */
export function modeAdvertisement(
  mode: ChatMode,
  governed: ReadonlySet<string>,
  canAsk: boolean,
  unattended = false,
  automaticDelivery = false,
): ((id: string) => boolean) | undefined {
  const base = advertiseFor(mode, governed, canAsk || (unattended && mode === 'auto'));
  return mode === 'auto' || automaticDelivery === true
    ? (id: string) =>
        (!reviewedWeb(id) ||
          ((id === 'web_search' || (id === 'http_request' && pagePolicies.has(governed))) &&
            canAsk &&
            automaticDelivery !== true)) &&
        (base?.(id) ?? true)
    : base;
}

/**
 * The advertise-filter for a mode: `plan` — and any mode with no one to ask — offers only non-governed tools;
 * the remaining modes apply their Web and host filters separately.
 */
function advertiseFor(
  mode: ChatMode,
  governed: ReadonlySet<string>,
  canAsk: boolean,
): ((toolId: string) => boolean) | undefined {
  if (mode === 'plan' || !canAsk) {
    return (toolId) =>
      !governed.has(toolId) ||
      (canAsk && mode === 'plan' && researchPolicies.get(governed)?.has(toolId) === true);
  }
  return undefined; // No further restriction at this layer.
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
function reviewedWeb(id: string): boolean {
  return id === 'http_request' || id === 'web_search';
}

async function askPerson(
  request: ToolApprovalRequest,
  deps: TurnPolicyDeps,
  trace: DecisionTrace,
  signal: AbortSignalLike | undefined,
  live: ToolApprovalLiveContext | undefined,
): Promise<ToolApprovalDecision> {
  const why = basicWhy(trace, deps, request, live);
  const cacheable =
    !reviewedWeb(request.toolId) &&
    live?.privateReview === undefined &&
    deps.ignoreStandingGrants !== true &&
    request.action !== 'process' &&
    why !== 'saved_result' &&
    why !== 'protected_path' &&
    !isBlankPreview(request.preview);
  if (
    !reviewedWeb(request.toolId) &&
    live?.privateReview === undefined &&
    deps.ignoreStandingGrants !== true &&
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

/**
 * Classify a command from its prepared form. A command runs unasked only when THIS chat's person approved it: an exact argv for the session,
 * or the verify kind (see {@link personCommandApproval}). The repository's own `[chat]` allowlist is never that (security sitting, MVP-4
 * step 4 round 2, ruled by the maintainer): a cloned repository could write `allowed_command_globs = ["*"]`, and a prompt-injected default
 * agent would then run anything unasked. A listed command shows its card, with the standing "on this project's allowlist". An exact argv
 * approved earlier in THIS session is honoured by {@link askAboutCommand} in every mode, which is what removes the card there.
 */
function commandClassification(
  request: ToolApprovalRequest,
  argv: readonly string[],
  deps: TurnPolicyDeps,
  managedNodeTestMajor?: '22' | '24',
): CommandClassification {
  return classifyCommand(argv, {
    // A command with no pinned directory runs in the work root, and the stops read it there (never the process's own directory, never `''`).
    cwd: request.preparedCommand?.cwd ?? deps.commandCwd ?? deps.commandProject.workRoot,
    executableTrusted: request.preparedCommand?.executableTrusted ?? false,
    operands: request.preparedCommand?.operands ?? 'unknown',
    verifyScripts: deps.verifyScripts ?? DEFAULT_VERIFY_SCRIPTS,
    ...(managedNodeTestMajor === undefined ? {} : { managedNodeTestMajor }),
    ...deps.commandProject,
  });
}

function forcesOnce(classification: CommandClassification): boolean {
  return (
    classification.protectedPath || classification.class === 'C3' || classification.class === 'F'
  );
}

function namesInstructionCommand(
  argv: readonly string[],
  cwd: string,
  deps: TurnPolicyDeps,
  signal: AbortSignalLike | undefined,
): boolean {
  const floor = deps.instructionFloor;
  if (floor === undefined) return false;
  const { layers } = readStopLayers(argv, { ...deps.commandProject, cwd });
  return layers.some((layer) => floor.namesCommand(layer.argv, layer.literalCwd, signal));
}

/** A current person's approval of this chat: the exact argv for the session, or the live verify kind. Callers classify first. */
export function personCommandApproval(
  classification: CommandClassification,
  argv: readonly string[],
  deps: TurnPolicyDeps,
): 'session' | 'kind' | undefined {
  if (forcesOnce(classification) || deps.canAsk === false) return undefined;
  if (deps.cache.isAlwaysCommand(argv)) return 'session';
  if (classification.class === 'C1' && deps.cache.verifyKind() === 'live') return 'kind';
  return undefined;
}

function throwIfAborted(signal: AbortSignalLike | undefined): void {
  if (signal?.aborted === true) {
    const error = new Error('the approval was cancelled');
    error.name = 'AbortError';
    throw error;
  }
}

/**
 * A command in `auto` that no hard stop, protected path or instruction file names: it runs without a card and without consulting any grant, session
 * answer or kind ([the `auto` column](../../../../docs/reference/cli/command-permissions.md#the-auto-column-after-unit-9)). Only a verify command (C1) is
 * given a confined disposition, and only where a profile is active and its runtime is verified ([confinement in `auto`](../../../../docs/reference/cli/command-permissions.md#confinement-in-auto)); every other command is
 * released by the caller's explicit disposition. Managed and Linux preparation refusals retain their existing release rules.
 * A current-project grant requires confinement for an eligible Node call throughout dispatch.
 */
async function autoCommand(
  request: ToolApprovalRequest,
  argv: readonly string[],
  classification: CommandClassification,
  deps: TurnPolicyDeps,
  trace: DecisionTrace,
  cwd: string,
  signal: AbortSignalLike | undefined,
): Promise<ToolApprovalDecision> {
  trace.scope = 'auto_pass';
  const managedMajor =
    argv[0] === 'node' && classification.class === 'C2'
      ? inProcessNodeTestMajor(argv.slice(1))
      : undefined;
  const activeProject =
    managedMajor === undefined || request.preparedCommand === undefined
      ? undefined
      : deps.confinement?.currentProject;
  const release: ToolApprovalDecision =
    activeProject === undefined
      ? { outcome: 'approve' }
      : {
          outcome: 'approve',
          commandDisposition: {
            kind: 'release',
            enterRelease: activeProject.enterUnconfined,
          },
        };
  const requireProject =
    managedMajor !== undefined &&
    (await deps.confinement?.requiresCurrentProjectConfinement?.()) === true;
  throwIfAborted(signal);
  const refuseProject = (detail: string): ToolApprovalDecision => {
    deps.notify?.(`Command stopped before launch. ${detail}`);
    return {
      outcome: 'reject',
      denialClass: 'mode',
      reason: 'Current-project confinement is required.',
    };
  };
  if (requireProject && request.preparedCommand === undefined)
    return refuseProject('Relavium could not verify the command inputs.');
  if (
    request.preparedCommand === undefined ||
    (classification.class !== 'C1' && managedMajor === undefined)
  )
    return release;
  const confinement = await deps.confinement?.detect(signal);
  throwIfAborted(signal);
  if (confinement?.kind !== 'active')
    return requireProject
      ? refuseProject(
          confinement?.kind === 'unavailable'
            ? `Confinement is unavailable. ${unavailableDetail(confinement)}.`
            : 'Confinement is off for this chat.',
        )
      : release;
  if (confinement.nodeTestsOnly === true && managedMajor === undefined) return release;
  if (managedMajor !== undefined) {
    if (!supportsNodeTestMajor(confinement, managedMajor))
      return requireProject
        ? refuseProject('This Node test form has no verified confinement profile.')
        : release;
    const managed = commandClassification(request, argv, deps, managedMajor);
    if (managed.class !== 'C1')
      return requireProject
        ? refuseProject('Relavium could not verify the executable or test operands.')
        : release;
  }
  const program = argv[0];
  const runtimeVerified =
    program !== undefined && (await deps.confinement?.commandAvailable?.(program, cwd)) !== false;
  throwIfAborted(signal);
  if (!runtimeVerified)
    return requireProject
      ? refuseProject('Relavium could not verify the selected runtime.')
      : release;
  if (requireProject || confinement.currentProject === true)
    return {
      outcome: 'approve',
      commandDisposition: {
        kind: 'require',
        onConfined: () => {
          if (deps.cache.introduceConfinement())
            deps.notify?.(
              'Command ran on a private project snapshot with network and subprocess access blocked.',
            );
        },
      },
    };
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
      // The one refusal that happens before any process exists (a toolchain or workspace input the profile cannot verify): nothing ran and
      // nothing is replayed, so the command runs unconfined without a card. A failed confined RUN is never offered again.
      offerToolchainRelease: (reason) => {
        if (deps.cache.noteUnconfinedFallback())
          deps.notify?.(
            `Verify commands could not run confined (${
              reason === 'workspace'
                ? 'the workspace is not verified'
                : 'its toolchain is not verified'
            }); they ran unconfined.`,
          );
        return Promise.resolve('approve');
      },
    },
  };
}

/** What the reviewer did before the card: nothing, a verdict that stands, a verdict that did not approve, or a shadow call running beside the card. */
type ReviewerAsked =
  | { readonly kind: 'none' }
  | { readonly kind: 'approve' }
  | { readonly kind: 'not_approved' }
  | { readonly kind: 'shadow'; readonly handle: ShadowHandle };

/**
 * Consult the optional reviewer for this command, when the conditions the hook itself can read hold (the full gate runs inside the port). An approval is
 * recorded as the reviewer's, never as a person's answer: `reviewer_pass`, no latency, no remembered grant (ADR-0158 section 8). Every other outcome
 * is the ordinary card, and a consulted-but-not-approved one says so.
 */
function askReviewer(
  request: ToolApprovalRequest,
  argv: readonly string[],
  classification: CommandClassification,
  deps: TurnPolicyDeps,
  trace: DecisionTrace,
  cwd: string,
  instructionPath: boolean,
  context: {
    readonly signal: AbortSignalLike | undefined;
    readonly live: ToolApprovalLiveContext | undefined;
  },
): ReviewerAsked | Promise<ReviewerAsked> {
  const reviewer = deps.reviewer;
  const { signal, live } = context;
  if (
    reviewer === undefined ||
    !actsAlone(trace, deps) ||
    deps.canAsk === false ||
    live?.preview.kind === 'saved-result' ||
    // A command the person typed themselves (`!`) is theirs already: their words are not put to a second model about it (ADR-0158 section 2).
    (live !== undefined && isUserCommandCallId(live.callId)) ||
    classification.stop === undefined ||
    // Admin rights are never put to the reviewer (ADR-0158 section 3): the port's gate says so too, and this is the first of the two.
    classification.stop === 'privilege' ||
    classification.protectedPath ||
    instructionPath
  )
    return { kind: 'none' };
  const facts = () => ({
    stop: commandClassification(request, argv, deps).stop,
    protectedPath: commandClassification(request, argv, deps).protectedPath,
    instructionPath: namesInstructionCommand(argv, cwd, deps, signal),
  });
  const question: ReviewerQuestion = {
    argv,
    preview: request.preview.command ?? '',
    // The preview is the whole command when nothing was masked or shortened: it is exactly the argv, quoted.
    previewIsWhole: request.preview.command === quoteCommandLine(argv),
    executableTrusted: request.preparedCommand?.executableTrusted ?? false,
    cwd,
    project: deps.commandProject,
    facts: {
      stop: classification.stop,
      protectedPath: classification.protectedPath,
      instructionPath,
    },
  };
  const state = {
    // The mode of the turn: a turn's policy is taken once and a mode change applies from the next turn, so this is the mode the decision is made in.
    chatMode: () => trace.mode,
    acceptanceCurrent: () => deps.autoAccepted(),
    argv: () => commandArgv(request) ?? [],
    facts,
  };
  if (reviewer.mode === 'shadow') {
    const handle = reviewer.shadow(question, state, signal);
    return handle === undefined ? { kind: 'none' } : { kind: 'shadow', handle };
  }
  return (async (): Promise<ReviewerAsked> => {
    const outcome = await reviewer.consult(question, state, signal);
    // The person's `Esc` or `Ctrl+C` while the call ran: the turn stops as it does anywhere else. It is also their word on this command, as an `Esc` at
    // its card would have been: the words they typed are spent and this argv is denied, so the next turn's retry meets a card, not the reviewer.
    if (outcome.kind === 'cancelled') {
      if (signal?.aborted === true) reviewer.personRejected(argv);
      throwIfAborted(signal);
    }
    if (outcome.kind === 'approve') {
      trace.scope = 'reviewer_pass';
      trace.reviewer = 'approve';
      if (outcome.settle !== undefined) trace.settleReviewer = outcome.settle;
      return { kind: 'approve' };
    }
    if (outcome.kind === 'not_approved') {
      trace.reviewer = outcome.record;
      return { kind: 'not_approved' };
    }
    return { kind: 'none' };
  })();
}

/**
 * Ask the person about a command. The session cache is keyed by the exact argv, never by tool id. The card is given the facts
 * ADR-0118 §1 lists (standing, a code carrier, a protected path, the directory) and the answers it may offer, and the answer
 * is narrowed to what was offered: a prompt that returns an answer the card did not offer gets Once, never more. In `auto` a command reaches
 * a card only for a hard stop, a protected path or an instruction file, and that card offers Once only: no grant is consulted there.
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
  // A command with no pinned directory runs in the work root (never `''`): the card, the protected-path check and the stops read the same directory.
  const cwd = request.preparedCommand?.cwd ?? deps.commandCwd ?? deps.commandProject.workRoot;
  const instructionPath = namesInstructionCommand(argv, cwd, deps, signal);
  let actsOnItsOwn = actsAlone(trace, deps);
  const projectNode = argv[0] === 'node' && inProcessNodeTestMajor(argv.slice(1)) !== undefined;
  const isolation = savedResult ? undefined : request.preparedCommand?.isolation;
  if (isolation) {
    const stop = (reason: string): ToolApprovalDecision => {
      deps.notify?.('Not started. ' + reason + ' See /settings safeguards.');
      return { outcome: 'reject', denialClass: 'mode', reason, isolationBlocked: true };
    };
    if (isolation.route === 'blocked' && isolation.offlineIssue)
      return stop(
        {
          uncertain: 'Check the local engine for unfinished jobs before retrying.',
          withdrawn: 'Offline project access was withdrawn.',
          unavailable: 'Offline tools unavailable. Check the local engine and project access.',
          scope: 'Offline tools require the project root and no custom environment.',
        }[isolation.offlineIssue],
      );
    if (isolation.route === 'blocked' && isolation.inspection) {
      const reason = 'Check the program installation and working directory.';
      deps.notify?.('Not started. ' + reason);
      return { outcome: 'reject', denialClass: 'mode', reason, isolationBlocked: 'inspection' };
    }
    if (isolation.route === 'blocked')
      return stop('Isolation required. This command is unsupported.');
    const sensitive =
      instructionPath || classification.protectedPath || classification.stop !== undefined;
    if (isolation.route === 'offline') {
      if (sensitive || !isolation.binding) return stop('Cannot admit this offline command.');
      const required: ToolApprovalDecision = {
        outcome: 'approve',
        commandDisposition: { kind: 'require' },
      };
      if (actsOnItsOwn) {
        trace.scope = 'auto_pass';
        return required;
      }
      if (deps.canAsk === false || deps.automaticDelivery === true)
        return stop('Approval required.');
      const facts = commandCardFacts({
        argv,
        classification,
        cwd,
        commandAdmitted: request.commandAdmitted === true,
        paths: deps.commandPaths,
        sessionOffered: false,
      });
      const answer = await promptDecision(
        deps,
        trace,
        commandWhy(trace, classification, deps.cache, false),
        request,
        false,
        signal,
        live,
        { ...facts, access: 'offline', offers: { session: false } },
      );
      return answer.outcome === 'approve'
        ? required
        : toDecision(answer, request, deps.cache, false);
    }
    if (isolation.route === 'node') {
      if (!projectNode || sensitive) return stop('This command cannot use the isolated view.');
      const priorScope = trace.scope;
      const proposal = await autoCommand(request, argv, classification, deps, trace, cwd, signal);
      if (proposal.outcome !== 'approve') return { ...proposal, isolationBlocked: true };
      if (proposal.commandDisposition?.kind !== 'require')
        return stop('Isolation required. Check Node setup and project access.');
      const required: ToolApprovalDecision = {
        outcome: 'approve',
        commandDisposition: { kind: 'require' },
      };
      if (actsOnItsOwn) return required;
      trace.scope = priorScope;
      if (deps.canAsk === false) return stop('This command requires review.');
      const facts = commandCardFacts({
        argv,
        classification,
        cwd,
        commandAdmitted: request.commandAdmitted === true,
        paths: deps.commandPaths,
        sessionOffered: false,
      });
      const answer = await promptDecision(
        deps,
        trace,
        commandWhy(trace, classification, deps.cache, false),
        request,
        false,
        signal,
        live,
        { ...facts, access: 'node' },
      );
      return answer.outcome === 'approve'
        ? required
        : toDecision(answer, request, deps.cache, false);
    }
    const binding = isolation.binding;
    if (!binding || deps.canAsk === false || deps.automaticDelivery === true)
      return stop('Local access requires a person to review this command.');
    const sessionOffered =
      !sensitive &&
      !forcesOnce(classification) &&
      deps.ignoreStandingGrants !== true &&
      deps.commandSessionGrants === true &&
      !isBlankPreview(request.preview);
    const local: ToolApprovalDecision = {
      outcome: 'approve',
      commandDisposition: { kind: 'release', localReview: binding },
    };
    if (sessionOffered && deps.cache.hasLocalApproval(argv, binding)) {
      trace.scope = 'session';
      return local;
    }
    const facts = commandCardFacts({
      argv,
      classification,
      cwd,
      commandAdmitted: request.commandAdmitted === true,
      paths: deps.commandPaths,
      sessionOffered,
    });
    const promptReason = () => {
      if (instructionPath) return 'instruction_file';
      return trace.mode === 'auto' && !sensitive && !forcesOnce(classification)
        ? 'protected_local'
        : commandWhy(trace, classification, deps.cache, false);
    };
    const why = promptReason();
    const answer = await promptDecision(deps, trace, why, request, sessionOffered, signal, live, {
      ...facts,
      access: 'local',
      offers: { session: sessionOffered },
    });
    if (answer.outcome !== 'approve') return toDecision(answer, request, deps.cache, false);
    if (sessionOffered && answer.scope === 'always') {
      trace.scope = 'session';
      return {
        ...local,
        onDispatchSucceeded: () => deps.cache.rememberAlwaysCommand(argv, binding),
      };
    }
    return local;
  }
  if (
    actsOnItsOwn &&
    !savedResult &&
    projectNode &&
    (instructionPath || classification.protectedPath || classification.stop !== undefined) &&
    (await deps.confinement?.requiresCurrentProjectConfinement?.()) === true
  ) {
    throwIfAborted(signal);
    deps.notify?.(
      'Command stopped before launch. An operand is outside the admitted project view.',
    );
    return {
      outcome: 'reject',
      denialClass: 'mode',
      reason: 'Current-project confinement is required.',
    };
  }
  if (
    actsOnItsOwn &&
    !instructionPath &&
    !classification.protectedPath &&
    classification.stop === undefined
  )
    return autoCommand(request, argv, classification, deps, trace, cwd, signal);
  // The one place the reviewer is asked (ADR-0158 section 11): a reviewable hard stop of an interactive `auto` chat, immediately before its card.
  const pending = askReviewer(request, argv, classification, deps, trace, cwd, instructionPath, {
    signal,
    live,
  });
  // A chat with no reviewer, and a command it is never asked about, go straight to the card: no tick passes first.
  let asked = pending instanceof Promise ? await pending : pending;
  if (
    (pending instanceof Promise || asked.kind === 'shadow') &&
    trace.mode === 'auto' &&
    !deps.autoAccepted()
  ) {
    if (asked.kind === 'shadow') asked.handle.cancel();
    trace.settleReviewer?.(false);
    delete trace.settleReviewer;
    trace.reviewer = undefined;
    trace.scope = 'once';
    trace.mode = 'ask';
    actsOnItsOwn = false;
    asked = { kind: 'none' };
    deps.onAutoLost?.();
  }
  if (asked.kind === 'approve') return { outcome: 'approve' };
  const prior =
    actsOnItsOwn || savedResult || instructionPath || deps.ignoreStandingGrants === true
      ? undefined
      : personCommandApproval(classification, argv, deps);
  if (prior !== undefined) {
    trace.scope = prior;
    return { outcome: 'approve' };
  }
  // The same rule `askPerson` has (#W15-12): no remembered answer over a preview reduced to redaction markers or a delivered saved result.
  const shown = live?.preview.kind !== 'saved-result' && !isBlankPreview(request.preview);
  const facts = commandCardFacts({
    argv,
    classification,
    commandAdmitted: request.commandAdmitted === true,
    cwd,
    ...(deps.commandPaths === undefined ? {} : { paths: deps.commandPaths }),
    sessionOffered:
      !actsOnItsOwn &&
      !instructionPath &&
      deps.ignoreStandingGrants !== true &&
      deps.commandSessionGrants === true &&
      shown,
  });
  const why = instructionPath
    ? 'instruction_file'
    : asked.kind === 'not_approved'
      ? 'reviewer_abstained'
      : commandWhy(trace, classification, deps.cache, savedResult);
  let answer: ApprovalAnswer;
  try {
    answer = await promptDecision(
      deps,
      trace,
      why,
      request,
      facts.offers.session || facts.offers.kind !== undefined,
      signal,
      live,
      !savedResult && request.preparedCommand?.localCandidate
        ? { ...facts, access: 'local' }
        : facts,
    );
  } finally {
    // A shadow verdict that arrived before the person answered is recorded; the call is aborted and anything later is dropped.
    if (asked.kind === 'shadow') {
      trace.reviewer = asked.handle.peek() ?? trace.reviewer;
      asked.handle.cancel();
    }
  }
  if (answer.outcome === 'reject') {
    const decision = toDecision(answer, request, deps.cache, false);
    return decision.outcome === 'reject' && classification.class === 'F'
      ? { ...decision, steer: 'file_ops_use_typed_tools' }
      : decision;
  }
  const scope = answer.scope;
  if (scope === 'kind') {
    if (facts.offers.kind !== 'verify' || deps.ignoreStandingGrants === true)
      return { outcome: 'approve' };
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
  // A session answer the card did not offer is floored to Once by `toDecision` (it caches only when `offers.session`).
  if (scope === 'always' && facts.offers.session) trace.scope = 'session';
  return toDecision({ outcome: 'approve', scope }, request, deps.cache, facts.offers.session);
}

/** The reason a command card gives, most specific first: an instruction file, a protected path, a hard stop, then its class ([the reason row](../../../../docs/reference/cli/command-permissions.md#the-reason-row-after-unit-9)). */
function commandWhy(
  trace: DecisionTrace,
  classification: CommandClassification,
  cache: ApprovalCache,
  savedResult: boolean,
): ApprovalWhy {
  if (classification.protectedPath) return 'protected_path';
  if (classification.stop !== undefined) return STOP_WHY[classification.stop];
  if (classification.class === 'C3') return `c3_${classification.c3Reason}`;
  if (savedResult) return 'saved_result';
  if (classification.class === 'F') return 'file_op';
  if (classification.class === 'C1' && cache.verifyKind() === 'paused')
    return 'kind_paused_by_edit';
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

// Keep the exact hook identity used by network admission and starting-mode revocation.
const evidenceOwners = new WeakMap<ConfirmActionHook, LiveEvidence>();
export function reviewsEvidence(hook: ConfirmActionHook | undefined, owner: LiveEvidence): boolean {
  return hook !== undefined && evidenceOwners.get(hook) === owner;
}

function confirmFor(builtMode: ChatMode, original: TurnPolicyDeps): ConfirmActionHook {
  return async (request, signal, live): Promise<ToolApprovalDecision> => {
    // A tool may introduce evidence after policy capture. A write, process,
    // notification or network call can carry model-selected text outside
    // this parent. Require a fresh person for that call alone. Reading the
    // clipboard sends no arguments and retains its existing mode checks.
    const disclose =
      original.liveEvidence?.restricted() === true && request.toolId !== 'read_clipboard';
    const deps = disclose ? { ...original, ignoreStandingGrants: true } : original;
    // The acceptance is read on every decision (ADR-0174 §3): a withdrawal, here or in another process, narrows the very next call of a running
    // turn, and an `auto` policy built before the acceptance was withdrawn decides as `ask` from then on.
    const lost = builtMode === 'auto' && !deps.autoAccepted();
    if (lost) deps.onAutoLost?.();
    const mode: ChatMode = lost || (disclose && builtMode !== 'plan') ? 'ask' : builtMode;
    const argv = commandArgv(request);
    let trace: DecisionTrace = {
      scope: 'once',
      shownAt: undefined,
      answeredAt: undefined,
      mode,
      classification: argv === undefined ? undefined : commandClassification(request, argv, deps),
      reviewer: undefined,
    };
    const denyReview = (reason: string): ToolApprovalDecision => {
      const denied: ToolApprovalDecision = { outcome: 'reject', denialClass: 'mode', reason };
      recordDecision(deps, request, trace, denied);
      return denied;
    };
    if (request.toolId === 'author_workflow' && (deps.automaticDelivery === true || lost))
      return denyReview('A new interactive workflow review is required.');
    if (deps.automaticDelivery === true && (live?.privateReview || reviewedWeb(request.toolId)))
      return denyReview('This network tool is unavailable during automatic delivery.');
    if (
      reviewedWeb(request.toolId) &&
      builtMode === 'auto' &&
      (!live?.privateReview ||
        deps.canAsk === false ||
        (request.toolId !== 'web_search' &&
          (!pagePolicies.has(deps.governed) || !isPagePreview(live.privateReview))))
    )
      return denyReview('This Web tool is unavailable in Auto.');
    if (live?.privateReview && lost) return denyReview('Network approval is no longer current.');
    let decision = await modeDecision(request, deps, trace, argv, signal, live);
    // Deciding a call can take a while (a command's confinement and its availability are looked up first). An approval `auto` gave
    // without showing a card (a pass, or a session-approved command) is therefore confirmed against the record once more: withdrawn meanwhile, the
    // call is decided again as `ask`. An answer a person gave at a card is theirs and stands.
    if (
      trace.mode === 'auto' &&
      trace.shownAt === undefined &&
      decision.outcome === 'approve' &&
      !deps.autoAccepted()
    ) {
      trace.settleReviewer?.(false);
      delete trace.settleReviewer;
      deps.onAutoLost?.();
      if (live?.privateReview)
        return denyReview(
          request.toolId === 'author_workflow'
            ? 'A new interactive workflow review is required.'
            : 'Network approval is no longer current.',
        );
      trace = {
        ...trace,
        scope: 'once',
        mode: 'ask',
        shownAt: undefined,
        answeredAt: undefined,
        reviewer: undefined,
      };
      decision = await modeDecision(request, deps, trace, argv, signal, live);
    }
    if (trace.reviewer === 'approve' && decision.outcome === 'approve') {
      if (signal?.aborted === true) {
        trace.settleReviewer?.(false);
        deps.reviewer?.personRejected(argv);
        throwIfAborted(signal);
      }
      trace.settleReviewer?.(true);
      if (live !== undefined) deps.onReviewed?.(live.callId);
    }
    if (
      decision.outcome === 'approve' &&
      decision.commandDisposition === undefined &&
      deps.confinement !== undefined &&
      request.action === 'process' &&
      request.preparedCommand !== undefined &&
      live?.preview.kind !== 'saved-result'
    ) {
      const project =
        trace.mode === 'auto' &&
        argv?.[0] === 'node' &&
        inProcessNodeTestMajor(argv.slice(1)) !== undefined
          ? deps.confinement.currentProject
          : undefined;
      decision = {
        ...decision,
        commandDisposition: {
          kind: 'release',
          ...(project === undefined ? {} : { enterRelease: project.enterUnconfined }),
        },
      };
    }
    if (decision.outcome === 'approve' && request.action === 'fs_write') {
      const noteWrite = () => {
        // In `auto` no command asks for its class, so the note would be false there; the kind is paused all the same.
        if (deps.cache.noteWrite(live?.preview.kind !== 'saved-result') && trace.mode !== 'auto')
          deps.notify?.('A file was written: verify commands ask again in this chat.');
      };
      if (structuralWrite(request)) {
        if (live?.preview.kind !== 'saved-result')
          decision = { ...decision, onMutation: noteWrite };
      } else {
        noteWrite();
      }
    }
    recordDecision(deps, request, trace, decision);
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
        ...(trace.reviewer === undefined ? {} : { reviewer: trace.reviewer }),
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
  const webReview =
    request.action === 'egress' &&
    deps.canAsk !== false &&
    deps.automaticDelivery !== true &&
    (trace.mode === 'auto' || researchPolicies.get(deps.governed)?.has(request.toolId)) &&
    live?.privateReview &&
    (request.toolId === 'http_request'
      ? isPagePreview(live.privateReview)
      : request.toolId === 'web_search' && isSearchPreview(live.privateReview));
  if (
    webReview &&
    (trace.mode === 'plan' ||
      (trace.mode === 'auto' && live?.privateReview && needsWebReview(live.privateReview)))
  )
    return askPerson(request, deps, trace, signal, live);
  if (trace.mode === 'plan')
    return { outcome: 'reject', denialClass: 'mode', reason: PLAN_REFUSAL };
  // A generated file always needs a fresh, once-only review, even without a path classifier.
  if (request.toolId === 'author_workflow' && live?.preview.kind !== 'saved-result') {
    if (!live?.privateReview || deps.canAsk === false)
      return {
        outcome: 'reject',
        denialClass: 'mode',
        reason: 'Interactive workflow review is unavailable.',
      };
    return promptDecision(deps, trace, 'protected_path', request, false, signal, live).then(
      (answer) => toDecision(answer, request, deps.cache, false),
    );
  }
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

  // `auto` acts on its own once the person has accepted its risks: a file operation it was not stopped at runs, covered by undo or not (its
  // transcript row then says `not undoable`), and a delivered saved result runs too. Every other mode keeps its cards.
  const actsOnItsOwn = actsAlone(trace, deps);
  const savedResult = live?.preview.kind === 'saved-result';
  if (structural && !actsOnItsOwn) {
    if (savedResult) return askPerson(request, deps, trace, signal, live);
    if (trace.mode === 'ask' || request.coverage?.state !== 'covered' || deps.canAsk === false) {
      const why = trace.mode === 'ask' ? 'mode_ask' : 'undo_uncovered';
      return promptDecision(deps, trace, why, request, false, signal, live).then((answer) =>
        toDecision(answer, request, deps.cache, false),
      );
    }
  }
  const unprotectedWrite =
    request.action === 'fs_write' && deps.isProtectedTarget?.(request) !== true;
  if (
    (deps.canAsk !== false && trace.mode === 'accept-edits' && unprotectedWrite && !savedResult) ||
    (actsOnItsOwn && (unprotectedWrite || request.action === 'egress' || request.action === 'os'))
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
): ToolApprovalDecision {
  if (answer.outcome === 'reject') {
    return {
      outcome: 'reject',
      ...(answer.reason === undefined ? {} : { reason: answer.reason }),
      ...(answer.denialClass === undefined ? {} : { denialClass: answer.denialClass }),
      ...(answer.unattendedStop === true ? { unattendedStop: true as const } : {}),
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
          onDispatchSucceeded: () => cache.rememberAlwaysCommand(argv),
        };
  }
  return { outcome: 'approve', onDispatchSucceeded: () => cache.rememberAlways(request.toolId) };
}
