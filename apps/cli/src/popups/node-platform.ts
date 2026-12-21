import type { ConfinementState } from '../engine/tool-host/confinement/state.js';

// A different Node installation cannot repair a missing OS backend.
export function nodePlatformLimit(
  reason: Extract<ConfinementState, { kind: 'unavailable' }>['reason'],
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  switch (reason) {
    case 'windows-platform':
      return 'Relavium can’t isolate Node tests on Windows yet.';
    case 'qualification-pending':
      return platform === 'linux'
        ? 'Relavium can’t safely apply isolated test changes on Linux yet.'
        : 'Relavium hasn’t verified test isolation on this system.';
    case 'platform':
      return 'Relavium can’t isolate Node tests on this operating system.';
    case 'macos-version':
      return 'Test isolation requires macOS 15 or later.';
    case 'current-project-qualification-pending':
      return 'Test isolation needs a compatible Apple silicon or Intel Mac.';
    case 'seatbelt-missing':
      return 'The macOS isolation tool is unavailable.';
    default:
      return undefined;
  }
}
