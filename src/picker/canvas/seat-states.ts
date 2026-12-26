// The state of each seat as a view draws it, from the store's state and the
// seats of the hold: one derivation for the map and for the venue's 3D view,
// so that both say the same of every seat.
//
// In order: a seat on its way in is `pending`, one on its way out
// `releasing`, a seat of the hold `yours`; those are known whatever else is.
// Any other seat is told only from its place's own entry in `taken`, which
// the store keeps while the place is open and drops when it closes it: where
// the place has none, or the seat is in no place the store has read, the seat
// is `unknown`, and a view never draws it free (`lod.ts`, `detailOf`, draws
// such a place whole). Else it is `taken` or `free`.

import type { PickerState } from '../api';

/** A seat as a view draws it. `unknown`: its place has no entry in `taken`, so whether it is free is not known. */
export type SeatDrawState = 'free' | 'yours' | 'pending' | 'releasing' | 'taken' | 'unknown';

/**
 * The state of each seat by its id, with the sets it is told from, which
 * the map's draw is handed as they are.
 */
export interface SeatStates {
  (seatId: string): SeatDrawState;
  readonly pending: ReadonlySet<string>;
  readonly releasing: ReadonlySet<string>;
  readonly yours: ReadonlySet<string>;
  readonly taken: PickerState['taken'];
}

/** The seats on their way, as sets, kept for as long as the store keeps the same `pending`. */
const moving = new WeakMap<PickerState['pending'], { pending: ReadonlySet<string>; releasing: ReadonlySet<string> }>();
/** The place of each seat of the sections read and of the tables, made once for the same sections and index. */
const places = new WeakMap<PickerState['sections'], { index: PickerState['index']; of: Map<string, string> }>();

function placesOf(state: PickerState): Map<string, string> {
  const known = places.get(state.sections);
  if (known !== undefined && known.index === state.index) return known.of;
  const of = new Map<string, string>();
  for (const id of Object.keys(state.sections)) for (const row of state.sections[id]?.rows ?? []) for (const seat of row.seats) of.set(seat.id, id);
  for (const level of state.index?.levels ?? []) for (const table of level.tables ?? []) for (const seat of table.seats) of.set(seat.id, table.id);
  places.set(state.sections, { index: state.index, of });
  return of;
}

/**
 * The state of each seat, as the map and the venue's 3D view draw it, from
 * the store's `state` and the seats of the hold, `held`.
 */
export function seatStates(state: PickerState, held: ReadonlySet<string>): SeatStates {
  let sets = moving.get(state.pending);
  if (sets === undefined) {
    sets = { pending: new Set(state.pending.add), releasing: new Set(state.pending.remove) };
    moving.set(state.pending, sets);
  }
  const { pending, releasing } = sets;
  let of: Map<string, string> | undefined;
  const states = (seatId: string): SeatDrawState => {
    if (pending.has(seatId)) return 'pending';
    if (releasing.has(seatId)) return 'releasing';
    if (held.has(seatId)) return 'yours';
    of ??= placesOf(state);
    const place = of.get(seatId);
    if (place === undefined || !Object.prototype.hasOwnProperty.call(state.taken, place)) return 'unknown';
    return state.taken[place]?.has(seatId) === true ? 'taken' : 'free';
  };
  return Object.assign(states, { pending, releasing, yours: held, taken: state.taken });
}
