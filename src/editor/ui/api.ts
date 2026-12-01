// What the editor's screen hands each of its parts: the chart shown and what
// it has selected, a way to make an edit of it as one step, and a way to say
// something in its status region.

import type { Category, Chart, Point } from '../../format/index';
import type { ShapeRef } from '../index';
import type { ItemIndex, Selection } from './selection';

/** What an edit gave: the chart it made, or the reason it was refused, with the model's code and the path of the argument it refused (`EditorError.field`), where it has them. */
export type EditResult = { chart: Chart } | { error: string; code?: string; field?: string };

export interface EditOptions {
  /** The selection after the edit, or what makes it of the new chart; without it, the selection is kept by the rules of `reselect`. */
  select?: Selection | ((chart: Chart) => Selection);
  /** The shape reference the edit moved, which is then selected at its place. */
  moved?: ShapeRef;
  /** The level to show after the edit. */
  level?: string;
  /** What to say once the edit is made. */
  said?: (chart: Chart) => string;
}

export interface EditorApi {
  chart: Chart;
  items: ItemIndex;
  categories: readonly Category[];
  /** The level shown, if the chart has one. */
  levelId: string | undefined;
  selection: Selection;
  /** The decimals coordinates are rounded to, by the chart's units. */
  decimals: number;
  /**
   * Makes `make` of the chart shown and shows its answer, as one step of the
   * history. An edit that throws changes nothing, and its reason is said and
   * answered; `what` names the edit in what is said.
   */
  edit(what: string, make: (chart: Chart) => Chart, options?: EditOptions): EditResult;
  select(selection: Selection, levelId?: string): void;
  say(text: string): void;
}

/** What a form shows on the canvas of what it would add, in chart units. */
export interface Preview {
  /** Points, such as the seats a form would make: flat x, y pairs. */
  dots: number[];
  /** An outline, such as the corners of an area: flat x, y pairs. */
  outline?: number[];
  /** A point a form names, such as the focus of the ranks. */
  cross?: Point;
}

/** A point of the chart a person tapped, for the tool that takes one; `serial` tells one tap from the next. */
export interface Tapped {
  at: Point;
  serial: number;
}

/** A refusal: the message of what was thrown, and its code and field where it is the model's `EditorError`. */
export function reasonOf(error: unknown): { message: string; code?: string; field?: string } {
  if (!(error instanceof Error)) return { message: 'it could not be done' };
  const { code, field } = error as { code?: unknown; field?: unknown };
  return { message: error.message, ...(typeof code === 'string' ? { code } : {}), ...(typeof field === 'string' ? { field } : {}) };
}
