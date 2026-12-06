import { useEffect, useState } from 'react';
import type { MouseEvent } from './mouse.js';

type Drag = Extract<MouseEvent, { kind: 'drag' }>;

interface DragScrollPorts {
  /** Recheck live ownership, gesture, and geometry before every timer tick. */
  readonly step: (event: Drag) => boolean;
  /** Remap focus after wheel scrolling, without a second edge-scroll step. */
  readonly wheel: (event: Drag) => void;
}

const FIRST_DELAY_MS = 100;
const FAST_DELAY_MS = 45;
const ACCELERATE_AFTER_STEPS = 6;

/** DECSET 1002 only emits when the pointer moves to a new cell. Continue a held edge drag with a bounded timer. */
export function createDragAutoScroll() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pointer: Drag | undefined;
  let ports: DragScrollPorts | undefined;
  let steps = 0;
  let atEdge = false;

  const stopTimer = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    steps = 0;
  };
  const reset = () => {
    stopTimer();
    pointer = undefined;
    ports = undefined;
    atEdge = false;
  };
  const schedule = () => {
    timer = setTimeout(
      () => {
        timer = undefined;
        if (pointer === undefined || ports === undefined || !atEdge || !ports.step(pointer)) {
          stopTimer();
          return;
        }
        steps += 1;
        schedule();
      },
      steps < ACCELERATE_AFTER_STEPS ? FIRST_DELAY_MS : FAST_DELAY_MS,
    );
  };
  return {
    reset,
    observe(event: MouseEvent, active: boolean, edge: boolean, next: DragScrollPorts): void {
      if (!active || event.kind === 'release') {
        reset();
        return;
      }
      if (event.kind === 'press') {
        reset();
        if (event.button === 'left') {
          pointer = { ...event, kind: 'drag' };
          ports = next;
        }
        return;
      }
      if (event.kind !== 'drag' || event.button !== 'left') return;
      const changedEdge = atEdge !== edge;
      pointer = event;
      ports = next;
      atEdge = edge;
      if (!edge || changedEdge) stopTimer();
      if (edge && timer === undefined) schedule();
    },
    wheel(): void {
      if (pointer !== undefined) {
        ports?.wheel(pointer);
        if (atEdge && timer === undefined) schedule();
      }
    },
  };
}

/** The two chat hosts own the same timer lifetime, not a timer for every mouse report or re-render. */
export function useDragAutoScroll() {
  const [scroller] = useState(createDragAutoScroll);
  useEffect(() => () => scroller.reset(), [scroller]);
  return scroller;
}
