import { describe, expect, it } from 'vitest';
import { catalogSettingsSummary } from './catalog-settings-session.js';

describe('signed setup status', () => {
  it('identifies the active installation separately from a different pinned selection', () => {
    const active = '1'.repeat(64);
    const pin = '2'.repeat(64);
    const status = catalogSettingsSummary({
      record: { activeManifestSha256: active, pinnedManifestSha256: pin, verified: true },
      message: 'Generation 4/5\nManual updates',
    });
    expect(status.lead).toBe('Active 111111111111 · Pin 222222222222');
    expect(status.detail).toBe(
      'Active generation ' +
        active +
        '\nPinned selection ' +
        pin +
        '\nGeneration 4/5\nManual updates',
    );
  });
  it('preserves a pending installation even before the first usable generation', () => {
    expect(
      catalogSettingsSummary({
        record: { reason: 'empty', downloadPending: true },
        message: 'Retry local import',
      }).lead,
    ).toBe('Bundled models · manual signed updates · Installation pending');
  });
  it('explains why a retained generation is held and keeps the recovery steps', () => {
    const status = catalogSettingsSummary({
      record: { activeManifestSha256: 'a'.repeat(64), clockRewound: true, verified: false },
      message: 'Review the local installation',
    });
    expect(status.detail).toContain(
      'Check the system clock\nSelection withdrawn\nReview the local installation',
    );
  });
});
