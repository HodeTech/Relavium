import type { AbortSignalLike } from '@relavium/shared';
import type { CurrentProjectConfinement } from './macos-current-project.js';
import { inProcessNodeTestCommand } from '../../../chat/command-classifier.js';

/** The host refused the installed runtime before entering a confined child. */
export class ConfinementToolchainUnavailableError extends Error {}
export class LinuxToolchainUnavailableError extends ConfinementToolchainUnavailableError {}
export class LinuxWorkspaceUnavailableError extends LinuxToolchainUnavailableError {}

/** Publication status is already recorded when the checked writer cannot release its resources. */
export class ManagedWriterCleanupUnconfirmed extends Error {}

const UNAVAILABLE = {
  platform: 'this platform has no supported confinement',
  'windows-platform': 'Windows has no supported confinement yet',
  'macos-version': 'macOS 15 or later is required for confinement',
  'macos-version-unknown': 'the macOS version could not be verified',
  'managed-checkout-required':
    'macOS confinement requires a managed checkout. Enroll with relavium init --managed',
  'current-project-qualification-pending':
    'confinement from the current project is still being verified on this macOS profile',
  'current-project-git-directory-required':
    'this route requires a standalone Git checkout with its own .git directory',
  'current-project-unverified':
    'the current project or its confinement settings could not be verified',
  'current-project-grant-required':
    'grant access to this project in /settings → Models & permissions',
  'current-project-grant-changed':
    'the project grant changed. Open /settings to review the current grant',
  'current-project-runtime-required':
    'choose an official signed Node executable in /settings → Models & permissions',
  'qualification-pending': 'confinement verification is pending on this platform',
  'node-launch-unverified':
    'the managed Node launch could not be verified. Check that this chat uses an official signed Node installation',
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

export type ConfinementState =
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
      readonly nodeTestMajor?: '22' | '24' | undefined;
    }
  | { readonly kind: 'off' };

export interface ConfinementAvailability {
  readonly detect: (signal?: AbortSignalLike) => Promise<ConfinementState>;
  readonly peek: () => ConfinementState | undefined;
  readonly commandAvailable?: (executable: string, cwd: string) => Promise<boolean>;
  readonly currentProject?: CurrentProjectConfinement;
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

export function confinementDetail(state: ConfinementState): string {
  const command = qualifiedNodeTestCommand(state);
  switch (state.kind) {
    case 'off':
      return 'off, turned off in your settings';
    case 'unavailable':
      return `unavailable, ${unavailableDetail(state)}${command === undefined ? '' : `. Once enabled, Auto can confine ${command}. Tests share one process`}`;
    case 'active': {
      if (state.currentProject === true)
        return `ready for ${command ?? 'explicit in-process Node tests'}. Tests run on a private snapshot of this project. The selected runtime is verified at launch. If confinement cannot start, the call stops`;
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
