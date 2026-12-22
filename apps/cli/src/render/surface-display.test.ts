import { it, expect, vi } from 'vitest';
import { captureIo } from '../test-support.js';
import { createSurfaceDisplay } from './surface-display.js';
const operator = { altScreen: true, mouse: true, copyOnSelect: true };
it('keeps the mounted buffer on a writer change and publishes paint changes once', () => {
  const display = createSurfaceDisplay(
    captureIo({ TERM: 'xterm-256color', COLORTERM: 'truecolor' }).io,
    { color: true },
  );
  const first = display.start(operator);
  expect(first).toMatchObject({
    mode: 'alt',
    palette: 'terminal',
    mouse: true,
    copyOnSelect: true,
    reduceMotion: false,
  });
  const render = vi.fn();
  const stop = display.subscribe(render);
  expect(display.start({ ...operator, altScreen: false })).toBe(first);
  expect(display.preview('pastel-light')).toBe('pastel-light');
  expect(display.snapshot()).toBe(first);
  display.update({ choice: 'pastel-dark', reduceMotion: true });
  display.update({ choice: 'pastel-dark' });
  expect(display.snapshot()).toMatchObject({
    ...first,
    palette: 'pastel-dark',
    reduceMotion: true,
  });
  expect(render).toHaveBeenCalledTimes(1);
  stop();
  display.update({ choice: 'terminal', reduceMotion: false });
  expect(display.snapshot()).toEqual(first);
  expect(render).toHaveBeenCalledTimes(1);
});
it('keeps cursor, shape, colour and motion distinct', () => {
  const display = createSurfaceDisplay(captureIo({ TERM: 'xterm', LC_ALL: 'C' }).io, {
    color: true,
    noAltScreen: true,
  });
  expect(
    display.start({
      ...operator,
      terminalPalette: 'pastel-dark',
      reduceMotion: true,
    }),
  ).toEqual({
    mode: 'inline',
    mouse: false,
    copyOnSelect: false,
    palette: 'terminal',
    plainGlyphs: true,
    reduceMotion: true,
  });
});

it('uses the admitted capabilities when the host changes during startup', () => {
  const display = createSurfaceDisplay(captureIo({ TERM: 'dumb' }).io, {
    terminal: { cursor: true, unicode: false, trueColor: true },
    color: true,
  });
  expect(display.start({ ...operator, terminalPalette: 'pastel-light' })).toMatchObject({
    mode: 'alt',
    mouse: true,
    copyOnSelect: true,
    plainGlyphs: true,
    palette: 'pastel-light',
  });
});
