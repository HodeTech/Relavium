import { expect, it } from 'vitest';
import { effectivePalette, foreground, PROFILES } from './display-colours.js';

it('needs positive evidence of depth and an explicit choice', () => {
  const display = { cursor: true, unicode: true, trueColor: true };
  for (const request of ['dark', 'pastel-unknown', '', undefined])
    expect(effectivePalette(request, true, display)).toBe('terminal');
  for (const request of ['pastel-light', 'pastel-dark']) {
    expect(effectivePalette(request, true, display)).toBe(request);
    expect(effectivePalette(request, true, { ...display, trueColor: false })).toBe('terminal');
    expect(effectivePalette(request, false, display)).toBe('off');
    expect(effectivePalette(request, true, { ...display, cursor: false })).toBe('off');
  }
  expect(foreground('off', 'cyan')).toBeUndefined();
  expect(foreground('pastel-dark', 'cyan')).toBe('#99D8E4');
  expect(foreground('pastel-light', 'cyan')).toBe('#216579');
  expect(foreground('pastel-dark', undefined)).toBeUndefined();
});
function luminance(hex: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((offset) => {
    const c = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
it('keeps every sample above 4.5:1 against both intended surroundings', () => {
  for (const [profile, base, selection] of [
    ['pastel-dark', '#171B24', '#293747'],
    ['pastel-light', '#FCFBF8', '#E0EEF2'],
  ] as const) {
    for (const hex of Object.values(PROFILES[profile])) {
      for (const surface of [base, selection]) {
        const a = luminance(hex),
          b = luminance(surface);
        expect((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toBeGreaterThanOrEqual(4.5);
      }
    }
  }
});
