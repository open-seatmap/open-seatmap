// Undo and redo over charts. An edit gives a new chart and shares what it did
// not change with the one before, so keeping every chart costs only what
// each edit changed.

import type { Chart } from '../format/model';

/** The charts an editor has passed through, and the one it shows. */
export interface History {
  /** The chart shown now. */
  current(): Chart;
  /**
   * Shows `next`, and makes the chart shown before it the one an undo goes
   * back to. Whatever could be redone is dropped. A chart that is the one
   * shown now (the same object) is no step, and changes nothing.
   */
  apply(next: Chart): void;
  /** Goes back to the chart shown before; false, and nothing changes, when there is none. */
  undo(): boolean;
  /** Goes forward again to the chart an undo left; false, and nothing changes, when there is none. */
  redo(): boolean;
}

/** A history that starts at `chart`, with nothing to undo and nothing to redo. It keeps every chart it is given. */
export function createHistory(chart: Chart): History {
  const past: Chart[] = [];
  const future: Chart[] = [];
  let present = chart;
  return {
    current: () => present,
    apply(next) {
      if (next === present) return;
      past.push(present);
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
  };
}
