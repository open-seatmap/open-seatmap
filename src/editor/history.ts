// Undo and redo over charts. An edit gives a new chart and shares what it did
// not change with the one before, so keeping every chart costs only what
// each edit changed.
//
// What that is, measured on the sample arena of 30,000 seats in Node 24: a
// step that changes one seat holds about 2.4 KB; a step that makes every seat
// anew, such as `rankByDistance` or a move of every section, about 3 to
// 4.4 MB. Without a limit a history keeps every step, so 100 such steps hold
// 300 to 440 MB. A screen therefore passes a `limit` (50 holds at most
// about 220 MB, and only if every step changed the whole chart), and applies
// a tool that changes the whole chart, and a drag, once, when it is done:
// not one step for each move of the pointer.

import type { Chart } from '../format/model';
import { at, checkKeys, invalid } from './ops';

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
   * edit changed: about 2.4 KB for one seat, and 3 to 4.4 MB for every seat
   * of a chart of 30,000 (measured in Node 24; a browser's engine differs).
   * A screen passes one.
   */
  limit?: number;
}

/**
 * A history that starts at `chart`, with nothing to undo and nothing to redo.
 *
 * @throws {EditorError} `invalid` for options that are not an object, a key
 * other than `limit` (a misspelt one would leave the history without a
 * bound), and a limit that is not a whole number from 1 up.
 */
export function createHistory(chart: Chart, options?: HistoryOptions): History {
  let limit = Number.POSITIVE_INFINITY;
  if (options !== undefined) {
    at('options', () => checkKeys(options, ['limit'], 'the options of a history'));
    const given: unknown = options.limit;
    if (given !== undefined) {
      if (typeof given !== 'number' || !Number.isInteger(given) || given < 1) throw invalid(`the limit of a history is a whole number from 1 up: ${String(given)}`, 'options.limit');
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
