// The key of the marks, which the map draws in its foot and the list at its
// top: each mark as the canvas draws it (`markShapeSvg`), with the words the
// list says of a seat so. Which marks it lists is the view's to say, from
// what it shows (`KeyFacts`).

import type { SeatFlag } from '../../format/index';
import { markShapeSvg, type MarkColours, type MarkState } from '../canvas/marks';
import { COMPANION, RESTRICTED_VIEW, WHEELCHAIR } from '../canvas/seat-index';
import type { StringKey } from '../strings';
import { label, make } from './dom';

/** The side of a swatch of the key, in CSS pixels: drawn as the map draws a seat at this pitch. */
export const KEY_SWATCH_PX = 16;

/** What a key is drawn from: whether a seat shown is taken (`takenByOthers`), whether a seat is on its way, and the bits of the flags of the seats shown (`flagBits`). */
export interface KeyFacts {
  taken: boolean;
  pending: boolean;
  flags: number;
}

/**
 * The marks of the key, in its order, with the texts of the list for them: the mark the canvas draws, and when the key
 * lists it. The buyer's seat always, so that a buyer knows the mark before choosing; a taken seat where one is shown,
 * never one of the buyer's own hold; a seat on its way while one is; each flag where a seat shown has it.
 */
export const KEY_MARKS: readonly { state: MarkState; flags: readonly SeatFlag[]; key: StringKey; when: (has: KeyFacts) => boolean }[] = [
  { state: 'yours', flags: [], key: 'seat.yours', when: () => true },
  { state: 'taken', flags: [], key: 'seat.taken', when: (has) => has.taken },
  { state: 'pending', flags: [], key: 'seat.pending', when: (has) => has.pending },
  { state: 'free', flags: ['wheelchair'], key: 'seat.wheelchair', when: (has) => (has.flags & WHEELCHAIR) !== 0 },
  { state: 'free', flags: ['companion'], key: 'seat.companion', when: (has) => (has.flags & COMPANION) !== 0 },
  { state: 'free', flags: ['restricted_view'], key: 'seat.restrictedView', when: (has) => (has.flags & RESTRICTED_VIEW) !== 0 },
];

/**
 * Whether a place's taken seats, as the store has them, hold one that is neither of the buyer's hold, `held`, active or
 * locked, nor on its way into it, `coming` (`PickerState.pending.add`): a section's document is public and lists the
 * seats of every hold, the buyer's own among them, which are the buyer's and never make a key say Taken, and a document
 * read after a request reached the service and before its answer came lists the seat asked for. A seat the service then
 * refuses, as another buyer's, is taken by others at the next read.
 */
export const takenByOthers = (taken: ReadonlySet<string> | undefined, held: ReadonlySet<string>, coming: readonly string[]): boolean =>
  [...(taken ?? [])].some((seatId) => !held.has(seatId) && !coming.includes(seatId));

/** An item of the key: the mark the canvas draws, of these colours, and its words. */
export function keyItem(doc: Document, mark: MarkState, flags: readonly SeatFlag[], words: string, colours: MarkColours): HTMLElement {
  const item = make(doc, 'li', 'sp-legend-item');
  item.append(markShapeSvg(doc, { state: mark, flags, colours }, KEY_SWATCH_PX), label(doc, 'span', 'sp-legend-text', words));
  return item;
}
