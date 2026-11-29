// How much of a place the drawn map shows, by how far apart its seats are on
// the screen. Below 4 CSS pixels from seat to seat a seat cannot be told from
// its neighbours, so the place is drawn whole; below 10 a seat is a dot; from
// 10 up a seat is a mark with its state and its flags.

/** What a place is drawn as: its outline (`sections`), a dot for each seat (`dots`), or each seat with its state (`seats`). */
export type Lod = 'sections' | 'dots' | 'seats';

/** The seat pitch, in CSS pixels, from which seats are drawn as dots. */
export const DOTS_FROM_PX = 4;
/** The seat pitch, in CSS pixels, from which seats are drawn with their state and flags. */
export const SEATS_FROM_PX = 10;

/**
 * The level of detail for a seat pitch in CSS pixels: below 4, `sections`;
 * below 10, `dots`; else `seats`. A pitch that is no number is `sections`.
 */
export function lodFor(seatPitchPx: number): Lod {
  // Written so that NaN, which compares false with everything, falls to the first answer.
  if (!(seatPitchPx >= DOTS_FROM_PX)) return 'sections';
  if (seatPitchPx < SEATS_FROM_PX) return 'dots';
  return 'seats';
}
