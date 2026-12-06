import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDragAutoScroll } from './selection-autoscroll.js';
import type { MouseEvent } from './mouse.js';

const drag: Extract<MouseEvent, { kind: 'drag' }> = {
  kind: 'drag',
  button: 'left',
  row: 20,
  column: 10,
  modifiers: { shift: false, alt: false, ctrl: false },
};

describe('held selection auto-scroll', () => {
  afterEach(() => vi.useRealTimers());
  it('continues without more reports, accelerates, and stops on release', () => {
    vi.useFakeTimers();
    const mover = createDragAutoScroll();
    const ports = { step: vi.fn(() => true), wheel: vi.fn() };
    mover.observe(drag, true, true, ports);
    vi.advanceTimersByTime(600);
    expect(ports.step).toHaveBeenCalledTimes(6);
    vi.advanceTimersByTime(90);
    expect(ports.step).toHaveBeenCalledTimes(8);
    mover.observe({ ...drag, kind: 'release' }, false, false, ports);
    vi.advanceTimersByTime(1000);
    expect(ports.step).toHaveBeenCalledTimes(8);
  });
  it('stops when the edge cannot scroll or ownership is lost; wheel remaps the last drag', () => {
    vi.useFakeTimers();
    const mover = createDragAutoScroll();
    const ports = { step: vi.fn(() => false), wheel: vi.fn() };
    mover.observe(drag, true, true, ports);
    vi.advanceTimersByTime(1000);
    expect(ports.step).toHaveBeenCalledOnce();
    mover.wheel();
    expect(ports.wheel).toHaveBeenCalledWith(drag);
    mover.reset();
    mover.wheel();
    expect(ports.wheel).toHaveBeenCalledOnce();
  });
  it('moving back inside the viewport stops auto-scroll without forgetting the pointer', () => {
    vi.useFakeTimers();
    const mover = createDragAutoScroll();
    const ports = { step: vi.fn(() => true), wheel: vi.fn() };
    mover.observe(drag, true, true, ports);
    mover.observe({ ...drag, row: 10 }, true, false, ports);
    vi.advanceTimersByTime(500);
    expect(ports.step).not.toHaveBeenCalled();
    mover.wheel();
    expect(ports.wheel).toHaveBeenCalledWith({ ...drag, row: 10 });
    mover.reset();
  });
  it('wheel extends from a held press before motion and resumes an edge after a wheel', () => {
    vi.useFakeTimers();
    const mover = createDragAutoScroll();
    const ports = { step: vi.fn(() => false), wheel: vi.fn() };
    mover.observe({ ...drag, kind: 'press' }, true, false, ports);
    mover.wheel();
    expect(ports.wheel).toHaveBeenCalledWith(drag);
    mover.observe(drag, true, true, ports);
    vi.advanceTimersByTime(100);
    expect(ports.step).toHaveBeenCalledOnce();
    mover.wheel();
    vi.advanceTimersByTime(100);
    expect(ports.step).toHaveBeenCalledTimes(2);
    mover.reset();
  });
});
