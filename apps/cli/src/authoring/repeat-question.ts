import type { ComparisonHost } from '../chat/comparison-host.js';
import type { ReleaseHost } from '../chat/release-host.js';

export interface RepeatQuestion {
  readonly source: 'release' | 'comparison';
  readonly current: () => boolean;
}

/** An invitation to ask the same kind of question on fresh inputs.
 * There is no route for a reader's data, decisions or authority. */
export function repeatQuestions(
  release: ReleaseHost | undefined,
  comparison: ComparisonHost | undefined,
): readonly RepeatQuestion[] {
  const choices: RepeatQuestion[] = [];
  const group = release?.current;
  if (group) {
    const usable = () => {
      if (release?.current !== group) return;
      const state = group.inspect();
      if (
        !state.busy &&
        state.complete &&
        !state.reason &&
        !state.unknownExposure &&
        !state.storageFailed
      )
        return state.revision;
      return undefined;
    };
    const revision = usable();
    if (revision !== undefined)
      choices.push({ source: 'release', current: () => usable() === revision });
  }
  const run = comparison?.current;
  if (run) {
    const current = () => {
      if (comparison?.current !== run) return false;
      const state = run.inspect();
      return (
        state.complete &&
        state.finished &&
        !state.stopped &&
        !state.uncertain &&
        !state.held &&
        !state.paused
      );
    };
    if (current()) choices.push({ source: 'comparison', current });
  }
  return choices;
}
