// Undo and redo over charts. An edit gives a new chart and shares what it did
// not change with the one before, so keeping every chart costs only what
// each edit changed.

import type { Chart } from '../format/model';
import { invalid } from './ops';

/** The charts an editor has passed through, and the one it shows. */
export interface History {
  /** The chart shown now. */
  current(): Chart;
  /**
   * Shows `next`, and makes the chart shown before it the one an undo goes
   * back to. Whatever could be redone is dropped. A chart that is the one
   * shown now (the same object) is no step, and changes nothing: an edit
   * that changes no value gives back the chart it was given.
   */
  apply(next: Chart): void;
  /** Goes back to the chart shown before; false, and nothing changes, when there is none. */
  undo(): boolean;
  /** Goes forward again to the chart an undo left; false, and nothing changes, when there is none. */
  redo(): boolean;
  /** Whether `undo()` would go back: what an Undo button is enabled by. It changes nothing. */
  canUndo(): boolean;
  /** Whether `redo()` would go forward: what a Redo button is enabled by. It changes nothing. */
  canRedo(): boolean;
}

export interface HistoryOptions {
  /**
   * The most charts to go back to, a whole number from 1 up: past it the
   * oldest is dropped. Absent, every chart is kept. A step costs what its
   * edit changed, which for a move of every seat is every seat.
   */
  limit?: number;
}

/**
 * A history that starts at `chart`, with nothing to undo and nothing to redo.
 *
 * @throws {EditorError} `invalid` for a limit that is not a whole number from 1 up.
 */
export function createHistory(chart: Chart, options?: HistoryOptions): History {
  let limit = Number.POSITIVE_INFINITY;
  if (options !== undefined) {
    if (options === null || typeof options !== 'object') throw invalid('the options of a history are an object');
    const given: unknown = options.limit;
    if (given !== undefined) {
      if (typeof given !== 'number' || !Number.isInteger(given) || given < 1) throw invalid(`the limit of a history is a whole number from 1 up: ${String(given)}`);
      limit = given;
    }
  }
  const past: Chart[] = [];
  const future: Chart[] = [];
  let present = chart;
  return {
    current: () => present,
    apply(next) {
      if (next === present) return;
      past.push(present);
      if (past.length > limit) past.shift();
      present = next;
      future.length = 0;
    },
    undo() {
      const previous = past.pop();
      if (previous === undefined) return false;
      future.push(present);
      present = previous;
      return true;
    },
    redo() {
      const next = future.pop();
      if (next === undefined) return false;
      past.push(present);
      present = next;
      return true;
    },
    canUndo: () => past.length > 0,
    canRedo: () => future.length > 0,
  };
}
