import type { NativeProcessController } from '../../process/native-process-owner.js';
import type {
  FsScopeTier,
  ToolDef,
  ToolDelegateName,
  ToolHost,
  ToolHostArm,
  UndoCoverage,
} from '@relavium/core';
import type { ToolPolicy } from '@relavium/shared';
import type { UndoJournal } from '../../undo/journal.js';
import type { UndoWorkspace } from '../../undo/plan.js';

import { createNodeEgressCapability } from './egress.js';
import { createNodeFsEnvironment } from './fs.js';
import type { FsPathPolicy, HostScratchRoot } from './fs-policy.js';
import { createNodeGitReadCapability } from './git-read.js';
import type { SessionConfinement } from './confinement/provider.js';
import { createNodeOsCapability } from './os.js';
import { offlineProfile } from './confinement/offline-profile.js';
import { createNodeProcessCapability } from './process.js';

// Re-export the host-arm error vocabulary from the factory so a consumer narrowing on a denial/transient failure
// has ONE import site — the seam's public entry point — rather than reaching past it into each arm module. The
// shared bases let a caller catch the whole class (`HostDeniedError` = every fatal `tool_denied`) or a specific
// arm (`FsScopeDeniedError`). `export…from` keeps these pure pass-throughs (no local binding).
export {
  EgressCapabilityError,
  EgressDeniedError,
  HostCapabilityError,
  HostDeniedError,
  OsCapabilityError,
} from './errors.js';
export { FsCapabilityError, FsScopeDeniedError } from './fs.js';
export { ProcessCapabilityError, ProcessDeniedError } from './process.js';

/**
 * The shared CLI **tool-environment factory** ([ADR-0055](../../../../../docs/decisions/0055-cli-host-capability-seam-tool-environment-factory.md),
 * 2.5.A) — the single place both the chat path (`chat/session-host.ts`) and the workflow-run path
 * (`engine/build-engine.ts`) assemble their `ToolHost` capability arms + the chat-default `ToolPolicy`, so the
 * two paths can never drift (the prior bug was two divergent inline host expressions, one of which *replaced*
 * rather than *merged* the MCP arm). It keeps the three tool-dispatch concepts in three channels: the
 * {@link ToolHost} capability arms (here), the {@link ToolPolicy} allowlists (here for chat; the run path uses
 * the workflow's resolved policy per node), and the per-dispatch `fsScope` (carried on the dispatch context).
 *
 * **Phased wiring:** three profiles. `chat-read-only` (2.5.A) is `fs` read+list + `process` serving the
 * pre-approved `git_status`. `workflow-read-write` is the author-trusted read+write run host (`fs`-write +
 * `process`, full tier). `chat-read-write` ([ADR-0057](../../../../../docs/decisions/0057-cli-chat-modes-and-per-tool-approval.md),
 * 2.5.E) is the **full-capability** chat host — `fs`-write + `process` + the `egress` and `os` arms (the
 * 2.5.A deferral, closed here) — that the per-tool **approval floor** makes safe: the host is full-capability
 * for the session and the *mode* (advertise-filter + the fail-closed `confirmAction` regime) gates it, never
 * capability absence (ADR-0057 §Decision). The chat tiers (read-only AND read-write) clamp `full` → `project`
 * (an unjailed READ exfiltrates `~/.ssh`); `full` stays only for the author-trusted workflow profile. The
 * caller merges any inbound-MCP arm onto `host` with a conditional spread (a true merge, never a replace).
 */

/** The three host profiles: read-only chat, the full-capability (approval-gated) chat host, and the run host. */
export type ToolEnvProfile = 'chat-read-only' | 'chat-read-write' | 'workflow-read-write';

/**
 * The host arms a profile leaves unwired: only the approval-gated `chat-read-write` host wires `egress` and `os`.
 * {@link assembleToolEnv} wires from this, and `relavium run`'s pre-flight refuses a grant that needs one (2.6.A).
 */
export function unwiredToolArms(profile: ToolEnvProfile): readonly ToolHostArm[] {
  return profile === 'chat-read-write' ? [] : ['egress', 'os'];
}

export interface AssembleToolEnvOptions {
  /** Invocation-owned native creation authority, inert until a capability actually spawns. */
  readonly nativeProcesses?: NativeProcessController;
  readonly extraInstructionPaths?: readonly string[] | undefined;
  readonly commandIsolation?: import('./confinement/isolation.js').CommandIsolation | undefined;
  readonly confinement?: SessionConfinement;
  /**
   * How long a command may run, in ms: the capability's default AND its ceiling, so a repository agent's own `timeout_ms` can
   * lower the limit and never raise it (ADR-0174 §3.6). Absent ⇒ the capability's own 30 s default and 120 s ceiling, which
   * `agent run`, workflows and the other surfaces keep.
   */
  readonly commandTimeoutMs?: number;
  readonly projectRead?: (relativePath: string) => boolean;
  readonly profile: ToolEnvProfile;
  /** The active filesystem scope tier (chat: `[chat].fs_scope` ?? sandboxed; run: the workflow's `fs_scope`). */
  readonly fsScopeTier: FsScopeTier;
  /** The session/run working directory (absolute) — the fs jail anchor and the process spawn cwd. */
  readonly workspaceDir: string;
  /** Explicit host-owned operator home for the staging inventory. */
  readonly operatorHomeDir?: string;
  readonly undo?: UndoJournal;
  readonly onUndoCapture?: (coverage: UndoCoverage) => void | Promise<void>;
  /** Immutable host-only invocation policy; never a project-authored grant. */
  readonly fsPolicy?: FsPathPolicy;
  /** Exact host-issued private scratch descriptor; its producer owns the separate lifetime. */
  readonly scratch?: HostScratchRoot;
  /**
   * Resolve a `web_search` / `http_request` `credentialRef` to its secret VALUE host-side (the keychain) for
   * the `egress` arm — never logged, never returned to the engine ([ADR-0006](../../../../../docs/decisions/0006-os-keychain-for-api-keys.md)).
   * Consulted ONLY by the `chat-read-write` profile (the one that wires `egress`); absent ⇒ an egress request
   * proceeds with no credential (a provider that needs one returns 401, surfaced to the model — never a crash).
   */
  readonly egressCredentialResolver?: (ref: string) => Promise<string | undefined>;
}

export interface AssembledToolEnv {
  /**
   * The capability arms: `fs` + `process` always; the `chat-read-write` profile additionally wires `egress` +
   * `os`. The caller merges the MCP arm on top.
   */
  readonly host: ToolHost;
  /** The chat-default policy (empty allowlists). The run path overrides per node with the workflow policy. */
  readonly policy: ToolPolicy;
  readonly undoWorkspace?: UndoWorkspace;
}

/**
 * The EFFECTIVE fs-scope tier for a chat session (read-only OR the approval-gated read-write): `full` clamps to
 * `project` (workspace-only). SECURITY — neither read-only NOR the approval floor neutralizes `full` for the
 * lowest-trust surface: an unjailed READ can exfiltrate `~/.ssh` / `~/.aws/credentials` back to the
 * model/provider regardless of write-gating, so BOTH chat tiers clamp. `full` stays for the author-trusted
 * `workflow-read-write` profile. Exported so the caller can stamp the SAME effective tier on the
 * `SessionContext.fsScope` it persists — keeping the dispatch-context tier and the host jail consistent
 * (ADR-0055's "three channels").
 */
export function clampChatTier(tier: FsScopeTier): FsScopeTier {
  return tier === 'full' ? 'project' : tier;
}

/** Assemble the `ToolHost` + chat-default `ToolPolicy`; fs construction captures native root identities. */
export function assembleToolEnv(opts: AssembleToolEnvOptions): AssembledToolEnv {
  const readOnly = opts.profile === 'chat-read-only';
  const isChat = opts.profile === 'chat-read-only' || opts.profile === 'chat-read-write';
  // Both chat tiers clamp `full`→`project` (see clampChatTier); only the author-trusted workflow keeps `full`.
  const tier: FsScopeTier = isChat ? clampChatTier(opts.fsScopeTier) : opts.fsScopeTier;
  // The full-capability chat host (ADR-0057): `egress` + `os` ride on top of fs-write + process, made safe by
  // the per-tool approval floor (the regime + advertise-filter the session-host activates), NOT by absence.
  // Each arm reads its own entry, so a profile that leaves only one unwired wires the other, and the pre-flight
  // refuses exactly the arm this host lacks.
  const unwired = unwiredToolArms(opts.profile);
  // Strings in committed config cannot grant roots. Capture exactly one shared host policy.
  const {
    capability: fs,
    pathPolicy,
    undoWorkspace,
  } = createNodeFsEnvironment({
    tier,
    workspaceDir: opts.workspaceDir,
    ...(opts.operatorHomeDir === undefined ? {} : { operatorHomeDir: opts.operatorHomeDir }),
    ...(opts.nativeProcesses === undefined ? {} : { nativeProcesses: opts.nativeProcesses }),
    readOnly,
    ...(opts.projectRead ? { projectRead: opts.projectRead } : {}),
    ...(opts.undo === undefined || opts.profile !== 'chat-read-write'
      ? {}
      : { undo: opts.undo, structuralOperations: true }),
    ...(opts.onUndoCapture === undefined ? {} : { onUndoCapture: opts.onUndoCapture }),
    ...(opts.fsPolicy === undefined ? {} : { pathPolicy: opts.fsPolicy }),
    ...(opts.scratch === undefined ? {} : { scratch: opts.scratch }),
  });
  const host: ToolHost = {
    yieldControl: () => new Promise<void>((resolve) => setImmediate(resolve)),
    fs,
    // The process arm itself has no read-only notion — chat-safety rests ENTIRELY on the policy layer above:
    // the allowlist, which a workflow (no approval regime) still enforces alone, and, in a chat,
    // the mode-aware approval hook, where a command outside the allowlist is a card or a refusal (ADR-0118 §1). `git_status` exposes
    // no model-controlled command. Loosening the chat `allowedCommands` in a future profile is a security-review trigger.
    process: createNodeProcessCapability({
      commandIsolation: opts.commandIsolation,
      offline:
        opts.confinement?.offline ??
        (opts.operatorHomeDir && !readOnly
          ? offlineProfile({
              workspace: opts.workspaceDir,
              home: opts.operatorHomeDir,
              extraInstructions: () => opts.extraInstructionPaths ?? [],
              fs: () => fs,
              interactive: false,
            })
          : undefined),
      workspaceDir: opts.workspaceDir,
      ...(opts.commandTimeoutMs === undefined
        ? {}
        : { defaultTimeoutMs: opts.commandTimeoutMs, maxTimeoutMs: opts.commandTimeoutMs }),
      ...(opts.profile !== 'workflow-read-write' && opts.confinement !== undefined
        ? { confinement: opts.confinement }
        : {}),
      ...(pathPolicy === undefined ? {} : { fsPolicy: pathPolicy }),
      ...(opts.nativeProcesses === undefined ? {} : { nativeProcesses: opts.nativeProcesses }),
    }),
    ...(pathPolicy === undefined
      ? {}
      : {
          git: createNodeGitReadCapability({
            workspaceDir: opts.workspaceDir,
            ...(opts.profile !== 'workflow-read-write' && opts.confinement !== undefined
              ? { confinement: opts.confinement }
              : {}),
            fsPolicy: pathPolicy,
            ...(opts.nativeProcesses === undefined
              ? {}
              : { nativeProcesses: opts.nativeProcesses }),
          }),
        }),
    // egress + os: wired ONLY for the full-capability `chat-read-write` profile (ADR-0057 closes the 2.5.A
    // deferral). BOTH are GOVERNED classes that ride the fail-closed approval floor — `egress` (an
    // exfiltration sink) and `os` (`read_clipboard` reads ambient secret-bearing OS state; `notify` paints a
    // native notification), so both are denied in `ask`/`plan` and prompt in `accept-edits`. The read-only chat
    // + workflow profiles wire neither: a read-only chat must not reach the network or the clipboard, and the
    // workflow run path's egress/os is a separate (author-trusted) concern, not part of the chat approval story.
    ...(unwired.includes('egress')
      ? {}
      : {
          egress: createNodeEgressCapability(
            opts.egressCredentialResolver === undefined
              ? {}
              : { resolveCredential: opts.egressCredentialResolver },
          ),
        }),
    ...(unwired.includes('os')
      ? {}
      : {
          os: createNodeOsCapability(
            opts.nativeProcesses === undefined ? {} : { nativeProcesses: opts.nativeProcesses },
          ),
        }),
  };
  // Chat default: empty allowedCommands ⇒ nothing is pre-approved (an unattended dispatch refuses a command, an interactive chat
  // asks, ADR-0118); `git_status` is pre-approved and exposes no
  // model-controlled command, so an empty allowlist never blocks it (ADR-0055). NOTE: this is inert today —
  // the chat path relies on the `AgentSession` default `{}` and the run path uses the workflow's per-node
  // policy; the `{ host, policy }` shape is the ADR-0055 seam that 2.5.E/ADR-0057 populates with per-mode
  // allowlists. Pinned by the factory test so the chat default can't silently drift.
  const policy: ToolPolicy = {};
  return { host, policy, ...(undoWorkspace === undefined ? {} : { undoWorkspace }) };
}

/**
 * The **advertise-filter** (ADR-0055, 2.5.A): the subset of `grantedIds` whose required `ToolHost` capability
 * arm — or, since `CR-73`, whose required dispatch-context DELEGATE — is actually wired, so an unwired tool is
 * **never offered** to the model and the agent's "say so plainly when a tool is unavailable" path applies. It
 * is the best-effort complement to the fail-closed dispatch backstop (`tool_unavailable`, EA1) — never a
 * substitute for it. A granted id with no matching `ToolDef` (a dynamically-registered tool resolved
 * elsewhere) is kept; the registry still gates it.
 *
 * **`delegates` defaults to NONE, and that default is the fix.** Omitting it means "this caller wires no
 * dispatch delegates", so a delegate-backed tool is dropped rather than falsely advertised. An interactive
 * chat supplies the delegates from its delegation port. A child can supply its own narrower port
 * while depth remains. Neither presence nor nesting grants a workflow or save delegate.
 */
export function wiredToolIds(
  grantedIds: Iterable<string>,
  host: ToolHost,
  defs: readonly ToolDef[],
  opts?: {
    readonly readOnly?: boolean;
    /** The dispatch-context delegates this caller will actually set. Absent ⇒ none. */
    readonly delegates?: readonly ToolDelegateName[];
  },
): string[] {
  const readOnly = opts?.readOnly ?? false;
  const delegates = new Set(opts?.delegates ?? []);
  const byId = new Map(defs.map((d) => [d.id, d]));
  const out: string[] = [];
  for (const id of grantedIds) {
    const def = byId.get(id);
    if (def === undefined || requiredArmPresent(def, host, readOnly, delegates)) out.push(id);
  }
  return out;
}

/**
 * Whether the `ToolHost` arm a tool needs is wired. The arm is the tool's TRANSPORT, which is not always its
 * `policy.egress` *kind*: a discovered MCP tool and the `mcp_call` built-in both route via `host.mcp` (the
 * `mcp` egress kind is a guardrail label, not the arm), while `http`/`search` egress route via `host.egress`.
 * An armless tool (os/delegate) is kept and left to the dispatch `tool_unavailable` backstop (EA1).
 *
 * `readOnly` makes the filter **profile-aware** (Step 14/2.5.I close-out): on a read-only host a WRITE-class tool
 * (`fsWrite`) is not merely armless — its `fs` arm IS wired but always DENIES the write, so it must never be
 * offered to the model (an always-denied advertisement). Dropping it here is the advertise-side complement to the
 * read-only `fs` arm's dispatch refusal (still authoritative). A read/list fs tool is unaffected.
 *
 * **A DELEGATE is checked the same way, and it used not to be (`CR-73`).** The delegate-backed tools dispatch
 * through `ctx.invokeAgent` / `ctx.mediaRead` / the delegation delegates, which are not reachable from `host`
 * at all, so an arm-only filter fell through to `true` and advertised them. An earlier version of this comment
 * defended that as "best-effort", and for an `os` tool it is: `host.os` is absent only on a profile that
 * deliberately did not wire it, and the tool works everywhere it IS wired. A missing DELEGATE is different:
 * it is a caller that did not implement the capability, so the fall-through was a permanently false
 * advertisement. The distinction is whether an absent capability is a profile choice or a missing
 * implementation.
 */
function requiredArmPresent(
  def: ToolDef,
  host: ToolHost,
  readOnly: boolean,
  delegates: ReadonlySet<ToolDelegateName>,
): boolean {
  if (def.source === 'mcp') return host.mcp !== undefined; // discovered MCP tools route via host.mcp
  if (def.requiresFsMethod !== undefined && host.fs?.[def.requiresFsMethod] === undefined)
    return false;
  // Before any policy-class arm: a tool whose DELEGATE is absent cannot succeed regardless of its arms.
  if (def.requiresDelegate !== undefined && !delegates.has(def.requiresDelegate)) return false;
  if (def.policy.fsScoped)
    return host.fs !== undefined && !(readOnly && def.policy.fsWrite === true);
  if (def.requiresGit === true) return host.git !== undefined;
  if (def.policy.spawnsProcess) return host.process !== undefined;
  if (def.policy.egress === 'mcp') return host.mcp !== undefined; // the `mcp_call` built-in also uses host.mcp
  if (def.policy.egress !== undefined) return host.egress !== undefined; // `http` / `search` → host.egress
  // `os` (read_clipboard/notify → host.os) carries no policy-class arm here: keep it and let the dispatch
  // `tool_unavailable` backstop (EA1) handle an absent arm — for `os` the filter really is a best-effort
  // complement, because the arm is wired on the profile that offers those tools.
  return true;
}
