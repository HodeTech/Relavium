import type { ResolvedConfig } from '../config/resolve.js';
import type { CliIo } from '../process/io.js';
import type { GlobalOptions } from '../process/options.js';
import { terminalDisplay, type Palette } from '../process/terminal-display.js';
import { resolveCopyOnSelect, resolveMouseMode, resolveRenderMode } from './render-mode.js';
import { effectivePalette } from './tui/display-colours.js';

type Preferences = Pick<
  ResolvedConfig,
  'terminalPalette' | 'reduceMotion' | 'altScreen' | 'mouse' | 'copyOnSelect'
>;
type Flags = Pick<GlobalOptions, 'color' | 'noMouse' | 'noAltScreen' | 'terminal'>;

/** One interactive invocation. Buffer and pointer decisions remain pinned
 * across writer replacement. Only paint and motion can change in place. */
export function createSurfaceDisplay(io: CliIo, flags: Flags) {
  const terminal = flags.terminal ?? terminalDisplay(io);
  const select = (preferences: Preferences) => {
    const mode = resolveRenderMode({
      outputMode: terminal.cursor ? 'tui' : 'plain',
      noAltScreenFlag: flags.noAltScreen === true,
      configAltScreen: preferences.altScreen,
    });
    const mouse = resolveMouseMode({
      renderMode: mode,
      noMouseFlag: flags.noMouse === true,
      configMouse: preferences.mouse,
    });
    return {
      mode,
      mouse,
      copyOnSelect: resolveCopyOnSelect({
        mouseEnabled: mouse,
        configCopyOnSelect: preferences.copyOnSelect,
      }),
      palette: effectivePalette(preferences.terminalPalette, flags.color, terminal),
      plainGlyphs: !terminal.unicode || !flags.color,
      reduceMotion: preferences.reduceMotion === true,
    };
  };
  const listeners = new Set<() => void>();
  let current: ReturnType<typeof select> | undefined;
  const snapshot = () => {
    if (current === undefined) throw new Error('Display requested before configuration.');
    return current;
  };
  return {
    terminal,
    start: (prefs: Preferences) => (current ??= select(prefs)),
    preview: (choice: Palette) => effectivePalette(choice, flags.color, terminal),
    snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    update: (change: { choice?: Palette; reduceMotion?: boolean }) => {
      const before = snapshot();
      const palette =
        change.choice === undefined
          ? before.palette
          : effectivePalette(change.choice, flags.color, terminal);
      const reduceMotion = change.reduceMotion ?? before.reduceMotion;
      if (palette === before.palette && reduceMotion === before.reduceMotion) return;
      current = { ...before, palette, reduceMotion };
      for (const listener of listeners) listener();
    },
  };
}
export type SurfaceDisplay = ReturnType<typeof createSurfaceDisplay>;

export function startDisplay(io: CliIo, global: GlobalOptions, config: Preferences) {
  const display = global.display ?? createSurfaceDisplay(io, global);
  display.start(config);
  return Object.freeze({ ...global, display });
}
