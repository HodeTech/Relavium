import { assignmentSupport, assignmentWords } from './assignment-support.js';
import type { ReviewedModelDeployment } from '@relavium/shared/provider-definition';
import type { ManagerSkippedTool } from '@relavium/mcp';
import { globalArtifactsNotice } from '../authoring/global-artifacts.js';
import { NOTE_DEFAULTS, type McpServerRef } from '@relavium/shared';

import { faultForTranscript } from '../config/config-error-text.js';
import { loadResolvedConfig } from '../config/load.js';
import type { ProviderResolver } from '../engine/providers.js';
import type { NoticeSurface } from '../render/notice-surface.js';
import { assembleToolEnv } from '../engine/tool-host/assemble.js';
import type { ConfinementAvailability } from '../engine/tool-host/confinement/state.js';
import { displayPresence } from '../secrets/display-presence.js';
import { createOsKeychainStore } from '../secrets/os-keychain.js';
import type { KeychainStore } from '../secrets/keychain.js';
import type { McpAttachmentObservation } from '../mcp/attached-client.js';
import { buildProviderProbe, mcpSessionChecks } from './doctor-deep.js';
import { confinementCheck, okCheck, warnCheck, type DoctorProbes } from './doctor.js';
import { reviewerDoctorChecks, type ReviewerFacts } from './reviewer-surfaces.js';
import type { ResolvedInstructionsConfig } from '../config/resolve.js';
import type { InstructionSession } from './instruction-session.js';
import type { ProviderProbeDeps } from './doctor-deep.js';

/**
 * Assemble the production {@link DoctorProbes} from the host's real ports (2.5.C S5). Pure CONSTRUCTION — every
 * probe is a closure, so building the set touches no keychain / network / config (a read happens only when
 * `/doctor` actually runs). Surfaces inject this once and hand it to the chat replCtx + the Home; a test injects
 * a fake `DoctorProbes` instead, so neither path needs a real keychain or a live provider.
 *
 * The MCP tier is read-only and reports the session's declarations and attachment observations.
 */

/** A never-set keychain account — reading it tests REACHABILITY (returns `null` if reachable, throws if not). */
const DOCTOR_KEYCHAIN_PROBE = 'doctor:reachability-probe';

export interface DoctorHostInputs {
  /**
   * Where the report is read (ADR-0145 §7.4, MVP-11 OD-20): the Home and an interactive chat say `/import`, a plain or `--json` chat is scripted
   * output that names the shell command. REQUIRED, so a host that forgets it fails the typecheck instead of printing the wrong wording.
   */
  readonly noticeSurface: NoticeSurface;
  /** Trusted invocation home for private filesystem-artifact guards; never a model/config argument. */
  readonly operatorHomeDir?: string;
  readonly workOwner?: ProviderProbeDeps['workOwner'];
  readonly cwd: string;
  readonly display?:
    | Pick<import('../render/surface-display.js').SurfaceDisplay, 'snapshot'>
    | undefined;
  readonly confinement?: ConfinementAvailability | undefined;
  readonly configPath?: string;
  /** A live chat supplies its pinned invocation reader so every observation can revoke startup auto. */
  readonly readConfig?: () => void;
  readonly instructions?: {
    readonly cwd: string;
    readonly home: string;
    readonly config: () => ResolvedInstructionsConfig;
    readonly skillsEnabled?: () => boolean;
    readonly session?: InstructionSession | undefined;
  };
  /** The provider seam — the `--deep` probe validates each provider whose key resolves (keychain ∪ env). */
  readonly resolver: ProviderResolver;
  /** The bound agent's declared `mcp_servers` — the `--deep` MCP tier REPORTS these (all connected in a live
   *  session), never connects them. Empty (default) ⇒ "none configured". */
  readonly wiredTools?: () => readonly string[];
  readonly agentMcpServers?: readonly McpServerRef[];
  /** The tools the MCP manager dropped at discovery (`built.mcpSkipped`) — surfaced as warnings. */
  readonly mcpSkipped?: readonly ManagerSkippedTool[];
  readonly mcpAttachmentObservations?: (() => readonly McpAttachmentObservation[]) | undefined;
  /** The chat's reviewer facts, read when `/doctor` runs; `undefined` while it is `off` and on a surface with no chat. */
  readonly modelDeployment?: ReviewedModelDeployment | undefined;
  readonly boundToolSupport?: boolean | undefined;
  readonly connectionNeedsReapply?: boolean | undefined;
  readonly reviewer?: () => ReviewerFacts | undefined;
  /** The keychain to probe — defaults to the real OS keychain; a test injects an in-memory / faulting store. */
  readonly keychain?: KeychainStore;
}

export function assembleDoctorProbes(inputs: DoctorHostInputs): DoctorProbes {
  const instructions = inputs.instructions;
  const home = inputs.operatorHomeDir;
  const confinement = inputs.confinement;
  const reviewer = inputs.reviewer;
  const deployment = inputs.modelDeployment;
  const display = inputs.display;
  const wiredTools = inputs.wiredTools;
  let reachability: ReturnType<typeof displayPresence> | undefined;
  return {
    ...(wiredTools && inputs.noticeSurface === 'tui'
      ? {
          assignments: () =>
            okCheck(
              'assignments',
              'assignment wiring',
              assignmentWords(assignmentSupport(wiredTools())) +
                ' Check /agent for the current mode.',
            ),
        }
      : {}),
    ...(display && inputs.noticeSurface === 'tui'
      ? {
          renderer: () => {
            const current = display.snapshot();
            const screen = current.mode === 'inline' ? 'Inline' : 'Full screen';
            const motion =
              current.mode === 'inline' || current.reduceMotion
                ? 'still progress'
                : 'animated progress';
            return okCheck(
              'renderer',
              'terminal',
              screen +
                ', ' +
                current.palette +
                ', ' +
                motion +
                '. Use --no-alt-screen for native scrollback and screen readers.',
            );
          },
        }
      : {}),
    ...(deployment === undefined
      ? {}
      : {
          modelConnection: () => {
            const adapter = inputs.resolver.resolveProvider(
              deployment.provider,
              deployment.model,
              deployment,
            );
            if (adapter?.supports.streaming !== true)
              return [
                warnCheck('model-connection', 'model connection', 'Review streaming in /models'),
              ];
            const tools = inputs.resolver.inspectModelTools?.(deployment);
            const enabled = adapter.supports.tools;
            const changed =
              inputs.boundToolSupport !== undefined && inputs.boundToolSupport !== enabled;
            const tiers = inputs.resolver.inspectModelEffort?.(deployment) ?? [];
            const toolStatus = enabled
              ? 'verified'
              : tools === false
                ? 'unsupported'
                : 'unverified';
            const effort = tiers.length > 0 ? tiers.join(', ') : 'provider default';
            return [
              inputs.connectionNeedsReapply === true
                ? warnCheck(
                    'model-connection',
                    'model connection',
                    'Ready · apply the model again in /models',
                  )
                : okCheck('model-connection', 'model connection', 'Streaming qualified'),
              changed
                ? warnCheck('model-tools', 'tools', `Catalog ${toolStatus} · apply in /models`)
                : okCheck('model-tools', 'tools', toolStatus),
              okCheck('model-effort', 'reasoning effort', effort),
            ];
          },
        }),
    ...(reviewer === undefined
      ? {}
      : { reviewer: (deep: boolean) => reviewerDoctorChecks(reviewer(), deep) }),
    ...(confinement === undefined
      ? {}
      : {
          ...(inputs.noticeSurface === 'tui' ? { interactiveConfinement: confinement } : {}),
          confinement: async (deep: boolean) => {
            const started = performance.now();
            const state =
              deep && confinement.refresh !== undefined
                ? await confinement.refresh()
                : (confinement.peek() ?? (await confinement.detect()));
            const elapsed =
              deep && confinement.refresh !== undefined && state.kind === 'active'
                ? ` · probe ${Math.round(performance.now() - started)} ms`
                : '';
            return confinementCheck(state, elapsed);
          },
        }),
    // The invocation's own operator home when it was handed one (a test, an embedding), never `os.homedir()` behind its back.
    globalArtifacts: () => globalArtifactsNotice(inputs.operatorHomeDir, inputs.noticeSurface),
    ...(inputs.noticeSurface === 'tui' && (!inputs.keychain || inputs.keychain.display)
      ? {
          quickKeychain: async (signal: AbortSignal) => {
            if (!reachability) {
              const display = (inputs.keychain ?? createOsKeychainStore()).display;
              if (!display) return false;
              reachability = displayPresence(display);
            }
            const status = await reachability(
              DOCTOR_KEYCHAIN_PROBE,
              'reachability',
              signal,
              () => true,
            );
            return !signal.aborted && (status === 'present' || status === 'absent');
          },
        }
      : {}),
    keychain: () => {
      // Reachability only: read a never-set account. `null` ⇒ reachable; a `KeychainUnavailableError` ⇒ down.
      const store = inputs.keychain ?? createOsKeychainStore();
      store.get(DOCTOR_KEYCHAIN_PROBE);
    },
    config: () => {
      try {
        if (inputs.readConfig !== undefined) {
          inputs.readConfig();
          return;
        }
        loadResolvedConfig({
          cwd: inputs.cwd,
          ...(inputs.configPath === undefined ? {} : { configPath: inputs.configPath }),
          ...(inputs.operatorHomeDir === undefined ? {} : { home: inputs.operatorHomeDir }),
        });
      } catch (err) {
        // The report is drawn into the transcript: a broken config file is named from the project or `~`, never by its absolute path
        // (RUNCORE-3).
        throw faultForTranscript(err, { cwd: inputs.cwd, homeDir: inputs.operatorHomeDir });
      }
    },
    // The wired host capability arms (2.5.A: fs + process). Arm PRESENCE is independent of the fs-scope tier, so
    // the report is faithful with the safe `sandboxed` default — no dependency on the live session's tier.
    toolHost: assembleToolEnv({
      profile: 'chat-read-only',
      ...(inputs.operatorHomeDir === undefined ? {} : { operatorHomeDir: inputs.operatorHomeDir }),
      fsScopeTier: 'sandboxed',
      workspaceDir: inputs.cwd,
    }).host,
    deepProviders: buildProviderProbe({
      resolver: inputs.resolver,
      ...(inputs.workOwner === undefined ? {} : { workOwner: inputs.workOwner }),
    }),
    deepMcp: () =>
      Promise.resolve(
        mcpSessionChecks(
          inputs.agentMcpServers ?? [],
          inputs.mcpSkipped ?? [],
          inputs.mcpAttachmentObservations?.(),
        ),
      ),
    ...(instructions === undefined
      ? {}
      : {
          instructions: async () => {
            const { checkInstructions } = await import('../instructions/doctor.js');
            return checkInstructions({
              ...instructions,
              config: instructions.config(),
              skillsEnabled: instructions.skillsEnabled?.(),
            });
          },
        }),
    ...(home === undefined
      ? {}
      : {
          notes: async () => {
            const { NotesStore } = await import('../notes/store.js');
            const snapshot = new NotesStore(home, inputs.cwd, NOTE_DEFAULTS).read();
            if (snapshot.kind === 'recovering')
              return warnCheck('notes', 'Notes', 'a change is awaiting recovery');
            if (snapshot.kind === 'unavailable')
              return warnCheck('notes', 'Notes', 'the private Notes store could not be read');
            const project = snapshot.project?.notes.length ?? 0;
            const global = snapshot.global?.notes.length ?? 0;
            const skipped = [
              ...(snapshot.project?.skipped ?? []),
              ...(snapshot.global?.skipped ?? []),
            ];
            const reasons = [
              ['format', 'invalid format'],
              ['oversized', 'oversized'],
              ['unreadable', 'unreadable'],
              ['unsafe', 'unsafe file'],
            ] as const;
            const breakdown = reasons.flatMap(([reason, label]) => {
              const count = skipped.filter((entry) => entry.reason === reason).length;
              return count === 0 ? [] : [`${count} ${label}`];
            });
            const counts = `${project} project · ${global} global`;
            const issues = [
              ...(snapshot.global === undefined ? ['global scope could not be read safely'] : []),
              ...(snapshot.projectKey !== undefined && snapshot.project === undefined
                ? ['project scope could not be read safely']
                : []),
              ...(snapshot.indexFaults ?? []).map(
                (scope) => `${scope} index could not be rebuilt safely`,
              ),
              ...(skipped.length > 0
                ? [`${skipped.length} skipped (${breakdown.join(', ')})`]
                : []),
            ];
            return issues.length > 0
              ? warnCheck('notes', 'Notes', [counts, ...issues].join(' · '))
              : okCheck('notes', 'Notes', counts);
          },
        }),
    // A reference, never a call: the popup reads presence and the pinned destinations through it, in the work it starts.
    providers: inputs.resolver,
  };
}
