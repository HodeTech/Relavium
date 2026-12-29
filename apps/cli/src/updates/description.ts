import type { NativeSummary } from './preferences.js';

export function describeRelease(release: NativeSummary) {
  const size = (release.bytes / 1_000_000).toFixed(1) + ' MB';
  const action =
    release.compatibility === 'migration'
      ? 'History migration required'
      : release.compatibility === 'launcher'
        ? 'New launcher required'
        : 'Compatible';
  return size + ' · ' + action;
}
