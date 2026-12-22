import { createPickEnterLock, type PickEnterLock } from './attachments.js';
import { isExactNameMatch, needsExplicitName } from './palette-entries.js';
import {
  foldPaletteKey,
  type OpenPalette,
  type PaletteKey,
  type PaletteList,
  type PaletteState,
  type PaletteStep,
} from './palette-reducer.js';

// A state belongs to one palette on one host. Each move, query edit or
// inventory refresh replaces that identity. Only the drawn row can claim it.
const visible = new WeakMap<PaletteState, { list: PaletteList; fits: () => boolean }>();
const held = new WeakMap<PaletteState, PickEnterLock>();

export function needsPaletteFrame(state: PaletteState, list: PaletteList): boolean {
  const row = list.rows[state.index];
  return (
    !!row && (!!state.navigated || (needsExplicitName(row) && !isExactNameMatch(row, state.query)))
  );
}

export function showPaletteRow(
  state: PaletteState,
  list: PaletteList,
  fits: () => boolean,
): () => void {
  const frame = { list, fits };
  visible.set(state, frame);
  return () => {
    if (visible.get(state) === frame) visible.delete(state);
  };
}

/** Resolve navigation against a flushed frame. A full typed command does
 * not depend on seeing a selection. A raw Enter that arrived too early
 * must not run later simply because the key remains down. */
export function foldPresentedPaletteKey(
  input: string,
  key: PaletteKey,
  palette: OpenPalette,
): PaletteStep {
  const step = foldPaletteKey(input, key, palette);
  if (step.kind !== 'run' || !step.command) return step;
  const { state, list } = palette;
  if (!needsPaletteFrame(state, list)) return step;
  const frame = visible.get(state);
  if (frame?.list !== list || !frame.fits()) {
    const gate = held.get(state) ?? createPickEnterLock();
    gate.chosen(performance.now());
    held.set(state, gate);
    return { kind: 'state', palette };
  }
  if (key.eventType !== 'press' && held.get(state)?.holds(performance.now()))
    return { kind: 'state', palette };
  return step;
}
