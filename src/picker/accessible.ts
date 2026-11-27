// The rules of accessible seats, as functions over the chart and a set of
// wanted seats. A chart flags a seat `wheelchair` (a space for a wheelchair
// user) or `companion` (a seat for the person who comes with them). The
// picker and the mock both keep those seats for the buyers who need them, and
// both ask the same three things of a chart: which seats are wheelchair
// spaces, which wheelchair spaces a seat stands with, and which companion
// seats a set of wanted seats would leave without one. They are answered
// here, once, with one meaning of "the same row or the same table".
//
// Nothing here reads a clock, a hold or a service. `docs/adapter.md`,
// "Accessible seats", says what a service does with these rules, and
// `docs/picker.md` what the picker does.

import type { ChartIndex, Row, Seat, SeatFlag, Section, Table } from '../format/index';

/** Where a seat stands in a chart: in a row of a section, or at a table, which has no row. */
export interface Standing {
  seat: Seat;
  row: Row | undefined;
  place: Section | Table;
}

/** Whether a seat is a wheelchair space. A seat with both flags is one. */
export const isWheelchair = (seat: { readonly flags: readonly SeatFlag[] }): boolean => seat.flags.includes('wheelchair');

/**
 * Whether a seat is a companion seat: flagged `companion`, and not
 * `wheelchair`. A seat with both flags is a wheelchair space, which a buyer
 * may hold alone like any, and which a companion seat of its row may
 * accompany; it is no companion seat for any rule here. The format asks of
 * a chart that such a seat have another wheelchair seat in its row or at its
 * table, so that it can serve as the companion seat to that one. That is a
 * rule about the chart, and none about who may hold the seat.
 */
export const isCompanion = (seat: { readonly flags: readonly SeatFlag[] }): boolean => seat.flags.includes('companion') && !isWheelchair(seat);

/**
 * Whether a seat has both flags: a wheelchair space that can also serve as
 * the companion seat to another space. For every rule here it is a
 * wheelchair space; whoever chooses seats for a buyer may want to leave it
 * free for the buyers it can serve either way.
 */
export const hasBothFlags = (seat: Seat): boolean => isWheelchair(seat) && seat.flags.includes('companion');

/**
 * The seats of the same row, or at the same table: the row's own list for a
 * seat in a row, and for a seat at a table the table's, in the order of that
 * list. A table counts as the row, as in the format's rule
 * `companion-needs-wheelchair`. Two rows of one section are two rows.
 */
export function sameLine(at: Standing): readonly Seat[] {
  if (at.row !== undefined) return at.row.seats;
  return 'seats' in at.place ? at.place.seats : [];
}

/**
 * The wheelchair spaces a seat stands with: the seats of its row or table
 * that are flagged `wheelchair`, in the order of the row, and never the seat
 * itself. For a companion seat they are the spaces it accompanies, and a
 * seat with both flags is one of them.
 */
export function wheelchairSpacesBeside(at: Standing): string[] {
  return sameLine(at)
    .filter((seat) => seat.id !== at.seat.id && isWheelchair(seat))
    .map((seat) => seat.id);
}

/**
 * The companion seats among `wanted` that are left without a wheelchair
 * space: each seat of it that is a companion seat (`isCompanion`, so never
 * a seat with both flags) while `wanted` has none of the wheelchair spaces
 * it stands with. They are answered in the order of
 * `wanted`. `where` says where a seat stands; a seat it does not know is
 * left out, because nothing can be said of it, and whoever knows the whole
 * chart has the last word.
 */
export function companionsLeftAlone(wanted: ReadonlySet<string>, where: (seatId: string) => Standing | undefined): string[] {
  const alone: string[] = [];
  for (const id of wanted) {
    const at = where(id);
    if (at === undefined || !isCompanion(at.seat)) continue;
    if (!wheelchairSpacesBeside(at).some((space) => wanted.has(space))) alone.push(id);
  }
  return alone;
}

/**
 * The companion seats a change of a hold would newly leave without a
 * wheelchair space: those that are left alone among the seats `after` it
 * and were not among the seats `before` it. A change keeps the companion
 * rule when this is empty. A hold that breaks the rule already is not held
 * against a change that leaves no further companion seat alone, so that
 * every seat of such a hold can still be given up.
 */
export function companionsNewlyAlone(before: ReadonlySet<string>, after: ReadonlySet<string>, where: (seatId: string) => Standing | undefined): string[] {
  const already = new Set(companionsLeftAlone(before, where));
  return companionsLeftAlone(after, where).filter((id) => !already.has(id));
}

/**
 * The wheelchair spaces a companion seat accompanies, found in what a store
 * shows of the chart: hand it the store's state. A host application points a
 * buyer at them when a companion seat was tapped and no space with it. The
 * answer is empty for a seat that is no companion seat, and for a seat of a
 * section that is not loaded.
 */
export function wheelchairSpacesFor(seatId: string, shown: { index: ChartIndex | null; sections: Record<string, Section | undefined> }): string[] {
  const found = (at: Standing): string[] => (isCompanion(at.seat) ? wheelchairSpacesBeside(at) : []);
  for (const section of Object.values(shown.sections)) {
    for (const row of section?.rows ?? []) {
      const seat = row.seats.find((one) => one.id === seatId);
      if (seat !== undefined && section !== undefined) return found({ seat, row, place: section });
    }
  }
  for (const level of shown.index?.levels ?? []) {
    for (const table of level.tables ?? []) {
      const seat = table.seats.find((one) => one.id === seatId);
      if (seat !== undefined) return found({ seat, row: undefined, place: table });
    }
  }
  return [];
}
