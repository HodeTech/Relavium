import type { Palette, TerminalDisplay } from '../../process/terminal-display.js';
import { NORMAL_INTENSITY } from './emphasis.js';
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

const ANSI = {
  cyan: 36,
  green: 32,
  red: 31,
  yellow: 33,
  magenta: 35,
  gray: 90,
} as const satisfies Record<GlyphTone, number>;
const END = '\u001b[39m';

// Ink normally asks Chalk to infer colour depth again from process globals.
// Render only the closed role table at the depth chosen for this invocation.
// A nested colour restores its parent's foreground without resetting emphasis.
function brush(code: string, end = END) {
  const open = '\u001b[' + code + 'm';
  return (text: string): string => {
    if (!text) return text;
    const body = text.includes(end) ? text.replaceAll(end, end + open) : text;
    return open + body.replace(/\r?\n/gu, (newline) => end + newline + open) + end;
  };
}

/** The foreground and dim both follow the resolved invocation, including an explicit --color. */
export const dimBrush = brush('2', NORMAL_INTENSITY);

const brushes = new Map<string, (text: string) => string>();
for (const [tone, code] of Object.entries(ANSI)) brushes.set(tone, brush(String(code)));
for (const profile of Object.values(PROFILES)) {
  for (const hex of Object.values(profile)) {
    const components = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
    brushes.set(hex, brush('38;2;' + components.join(';')));
  }
}
export function foregroundBrush(palette: EffectivePalette, color: string | undefined) {
  if (!color || !isTone(color)) return undefined;
  const tone = foreground(palette, color);
  return tone ? brushes.get(tone) : undefined;
}
