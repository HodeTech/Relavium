import type { Palette, TerminalDisplay } from '../../process/terminal-display.js';
import type { GlyphTone } from './glyphs.js';

export type SurfaceRole = 'accent' | 'success' | 'failure' | 'attention' | 'code' | 'secondary';
export const ROLE_COLOUR = {
  accent: 'cyan',
  success: 'green',
  failure: 'red',
  attention: 'yellow',
  code: 'magenta',
  secondary: 'gray',
} as const satisfies Readonly<Record<SurfaceRole, GlyphTone>>;

type Soft = Exclude<Palette, 'terminal'>;

export const PROFILES = {
  'pastel-dark': {
    cyan: '#99D8E4',
    green: '#A8DEBC',
    red: '#FFB2B7',
    yellow: '#F2D299',
    magenta: '#C7B9ED',
    gray: '#ADB9CA',
  },
  'pastel-light': {
    cyan: '#216579',
    green: '#32664D',
    red: '#963F50',
    yellow: '#77541B',
    magenta: '#65528F',
    gray: '#51637A',
  },
} as const satisfies Readonly<Record<Soft, Readonly<Record<GlyphTone, string>>>>;

export type EffectivePalette = Palette | 'off';

export function effectivePalette(
  requested: string | undefined,
  color: boolean,
  display: TerminalDisplay,
): EffectivePalette {
  if (!display.cursor || !color) return 'off';
  if (!display.trueColor) return 'terminal';
  return requested === 'pastel-light' || requested === 'pastel-dark' ? requested : 'terminal';
}

function isTone(tone: string): tone is GlyphTone {
  return Object.hasOwn(PROFILES['pastel-dark'], tone);
}

/** Resolve a recognised host attribute only. No parsing of preference or content strings. */
export function foreground(
  palette: EffectivePalette,
  tone: string | undefined,
): string | undefined {
  if (palette === 'off') return undefined;
  if (!tone || palette === 'terminal' || !isTone(tone)) return tone;
  return PROFILES[palette][tone];
}
