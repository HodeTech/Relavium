import type { AbortSignalLike } from '@relavium/shared';
import type { CurrentProjectConfinement } from './macos-current-project.js';
import { inProcessNodeTestCommand } from '../../../chat/command-classifier.js';

/** The host refused the installed runtime before entering a confined child. */
export class ConfinementToolchainUnavailableError extends Error {}
const projectRefusalWords = {
  grant: 'The project grant changed. Review it in /settings.',
  runtime: 'The selected signed Node runtime could not be verified. Review it in /settings.',
  busy: 'The private project view is already in use.',
  storage: 'Relavium could not open the private project volume.',
  inputs: 'Relavium could not verify the project inputs for this command.',
} as const;

export class CurrentProjectConfinementRefusal extends ConfinementToolchainUnavailableError {
  constructor(reason: keyof typeof projectRefusalWords, options?: ErrorOptions) {
    super(projectRefusalWords[reason], options);
  }
}
export class LinuxToolchainUnavailableError extends ConfinementToolchainUnavailableError {}
export class LinuxWorkspaceUnavailableError extends LinuxToolchainUnavailableError {}

/** Publication status is already recorded when the checked writer cannot release its resources. */
export class ManagedWriterCleanupUnconfirmed extends Error {}

const UNAVAILABLE = {
  platform: 'this platform has no supported confinement',
  'windows-platform': 'Windows has no supported confinement yet',
  'macos-version': 'macOS 15 or later is required for confinement',
  'macos-version-unknown': 'the macOS version could not be verified',
  'managed-checkout-required': 'this macOS profile requires a managed checkout',
  'current-project-qualification-pending':
    'confinement from the current project is still being verified on this macOS profile',
  'current-project-git-directory-required':
    'start Relavium at the root of a Git checkout with its own .git directory',
  'current-project-git-unverified':
    'Git inspection for the project snapshot could not be verified. See /doctor',
  'current-project-unverified':
    'the current project or its confinement settings could not be verified',
  'current-project-grant-required': 'grant access to this project in /settings safeguards',
  'current-project-grant-changed':
    'the project grant changed. Open /settings to review the current grant',
  'current-project-runtime-required':
    'choose an official signed Node executable in /settings safeguards',
  'qualification-pending': 'confinement verification is pending on this platform',
  'node-launch-unverified':
    'the selected Node runtime could not be verified. Review the signed runtime in /settings',
  'node-test-opt-in': 'in-process Node tests can use confinement after you enable it in settings',
  'seatbelt-missing': 'sandbox-exec is missing',
  'bubblewrap-missing': 'bubblewrap is not installed',
  'overlay-unavailable': 'bubblewrap does not support the required copy-on-write workspace',
  'linux-publication-pending': 'Linux workspace publication is still being verified',
  'linux-workspace-output': 'Linux could not verify the workspace view or changes',
  'userns-denied': 'this system refuses user namespaces',
  'nested-sandbox': 'this process is already inside a sandbox',
  'probe-failed': 'a test run under confinement failed',
  'start-failed': 'confinement stopped working this session',
  'workspace-too-broad': 'the workspace is your home folder or its ancestor',
  'workspace-protection': 'protected paths could not be isolated from command access',
  'workspace-write-unverified': 'checked workspace writes could not be verified',
  'workspace-extra-roots': 'extra filesystem roots are unavailable inside confinement',
} as const;

/** Local diagnostic evidence only. Dispatch verifies its own runtime and project grant. */
export type NodeCheck =
  | { readonly kind: 'verified'; readonly version: string }
  | {
      readonly kind:
        | 'signature'
        | 'architecture'
        | 'version'
        | 'file'
        | 'unknown'
        | 'selection'
        | 'withdrawn';
      readonly version?: string;
    };

export interface NodeRuntimeProbe {
  /** Only for a proposed download. Recheck the returned guard through publication. */
  readonly prepareDownload?: (
    signal: AbortSignal,
  ) => Promise<
    (() => boolean) | 'git-missing' | 'git-unsupported' | 'git-stopped' | 'git-nested' | undefined
  >;
  readonly profile: () =>
    | { readonly versions: readonly string[]; readonly home: string }
    | undefined;
  readonly check: (path: string, signal: AbortSignal) => Promise<NodeCheck>;
}

export type ConfinementState = (
  | {
      readonly kind: 'active';
      readonly mechanism: 'seatbelt' | 'bubblewrap';
      readonly version: string;
      readonly nodeTestsOnly?: true;
      readonly nodeTestMajor?: '22' | '24' | undefined;
      readonly nodeTestExecution?: '22' | '24';
      readonly currentProject?: true;
      readonly currentProjectNodeMajors?: readonly ('22' | '24')[];
    }
  | {
      readonly kind: 'unavailable';
      readonly reason: keyof typeof UNAVAILABLE;
      readonly nodeIssue?: Exclude<NodeCheck, { kind: 'verified' }>;
      readonly nodeTestMajor?: '22' | '24' | undefined;
    }
  | { readonly kind: 'off' }
) & {
  readonly commandIsolation?: import('./isolation.js').CommandIsolation | undefined;
  readonly nodeRequested?: boolean;
  readonly offlineTools?: import('./offline-profile.js').OfflineState;
  readonly currentProjectRequired?: true;
  readonly homeAccessWithdrawn?: true;
};

export const HOME_ACCESS_WITHDRAWN =
  'New chats may run Auto commands without isolation in Standard. Protected and Isolated still require isolation for direct tests. Chats that saw the grant still stop eligible commands.';

export interface ConfinementAvailability {
  readonly offline?: import('./offline-profile.js').OfflineProfile | undefined;
  readonly detect: (signal?: AbortSignalLike) => Promise<ConfinementState>;
  readonly peek: () => ConfinementState | undefined;
  readonly commandAvailable?: (executable: string, cwd: string) => Promise<boolean>;
  readonly currentProject?: CurrentProjectConfinement;
  readonly nodeSetup?: NodeRuntimeProbe;
  readonly requiresCurrentProjectConfinement?: () => boolean | Promise<boolean>;
  readonly refresh?: () => Promise<ConfinementState>;
}

export function canEnableNodeTestConfinement(state: ConfinementState | undefined): boolean {
  return state?.kind === 'active'
    ? state.currentProject === true || state.nodeTestMajor !== undefined
    : state?.kind === 'unavailable' &&
        (state.reason === 'node-test-opt-in' || state.reason === 'current-project-grant-required');
}

export function supportsNodeTestMajor(
  state: Extract<ConfinementState, { kind: 'active' }>,
  major: '22' | '24',
): boolean {
  return (
    state.nodeTestExecution === major || state.currentProjectNodeMajors?.includes(major) === true
  );
}

export function qualifiedNodeTestCommand(state: ConfinementState | undefined): string | undefined {
  return state === undefined || state.kind === 'off' || state.nodeTestMajor === undefined
    ? undefined
    : inProcessNodeTestCommand(state.nodeTestMajor);
}

export function unavailableDetail(
  state: Extract<ConfinementState, { kind: 'unavailable' }>,
): string {
  return UNAVAILABLE[state.reason];
}

/** Doctor can explain recovery. The mode chooser embeds the short state in its own sentence. */
export function confinementDoctorDetail(state: ConfinementState): string {
  if (state.kind !== 'unavailable' || state.reason !== 'current-project-grant-required')
    return confinementDetail(state);
  const command = qualifiedNodeTestCommand(state);
  const projectRestriction = () => {
    if (state.homeAccessWithdrawn) return ' ' + HOME_ACCESS_WITHDRAWN;
    if (state.currentProjectRequired)
      return ' Eligible Auto commands stop until confinement is available.';
    return '';
  };
  return (
    'Project access is off. Auto needs permission to run eligible Node tests on a private copy of this project.' +
    projectRestriction() +
    ' Open /settings safeguards and choose Confinement. Review Current project confinement. If you enable Confinement for Node tests, start a new chat.' +
    (command ? ' Supported command ' + command + '. Tests share one process.' : '')
  );
}

export function confinementDetail(state: ConfinementState): string {
  const command = qualifiedNodeTestCommand(state);
  const resolveRestriction = () => {
    if (state.homeAccessWithdrawn) return '. ' + HOME_ACCESS_WITHDRAWN;
    if (state.currentProjectRequired === true)
      return '. Eligible Auto commands stop until confinement is available';
    return '';
  };
  const restriction = resolveRestriction();
  switch (state.kind) {
    case 'off':
      return `off, turned off in your settings${restriction}`;
    case 'unavailable':
      return `unavailable, ${unavailableDetail(state)}${restriction}${command === undefined ? '' : `. Once enabled, Auto can confine ${command}. Tests share one process`}`;
    case 'active': {
      if (state.currentProject === true)
        return command === undefined
          ? `ready for explicit in-process tests. Candidate commands include ${state.currentProjectNodeMajors?.map(inProcessNodeTestCommand).join(' or ') ?? 'node --test with in-process isolation'}. The selected runtime is verified at launch. If confinement cannot start, the call stops`
          : `ready for ${command}. Tests run on a private snapshot of this project. The selected runtime is verified at launch. If confinement cannot start, the call stops`;
      if (state.nodeTestsOnly === true)
        return command === undefined
          ? 'active in Auto for explicit in-process Node tests'
          : `active in Auto for ${command}. Tests share one process`;
      const mechanism =
        state.mechanism === 'seatbelt' ? 'active, Seatbelt' : `active, bubblewrap ${state.version}`;
      if (command === undefined) return mechanism;
      const enabled = state.nodeTestExecution !== undefined;
      return `${mechanism}. ${enabled ? 'In Auto use' : 'Enable Node test confinement in Settings to use'} ${command}. Tests share one process`;
    }
  }
}
