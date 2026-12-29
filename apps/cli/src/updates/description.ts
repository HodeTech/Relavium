import type { NativeSummary } from './preferences.js';

const compatibilityLabels: Record<NativeSummary['compatibility'], string> = {
  migration: 'History migration required',
  launcher: 'New launcher required',
  compatible: 'Compatible',
};

export function describeRelease(release: NativeSummary) {
  const size = (release.bytes / 1_000_000).toFixed(1) + ' MB';
  return size + ' · ' + compatibilityLabels[release.compatibility];
}
