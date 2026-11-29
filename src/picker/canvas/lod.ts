// How much of a place the drawn map shows, by how far apart its seats are on
// the screen. Below 4 CSS pixels from seat to seat a seat cannot be told from
// its neighbours, so the place is drawn whole; below 10 a seat is a dot; from
// 10 up a seat is a mark with its state and its flags.
//
// A place is drawn with its seats only when its seats and their state are
// known: its section's part was added, and the draw state has an entry of
// its own for it in `taken`. A place whose taken seats are not known is drawn
// whole at every scale, so that a seat that is sold is never shown free, and
// `seatAt` answers none of its seats. A caller opens a section, and has its
// taken seats, before its seats are shown.

import type { ModelSection } from './model';

/** What a place is drawn as: its outline (`sections`), a dot for each seat (`dots`), or each seat with its state (`seats`). */
export type Lod = 'sections' | 'dots' | 'seats';

/** The seat pitch, in CSS pixels, from which seats are drawn as dots. */
export const DOTS_FROM_PX = 4;
/** The seat pitch, in CSS pixels, from which seats are drawn with their state and flags. */
export const SEATS_FROM_PX = 10;

/** The radius of a seat's mark at the `seats` level, as a share of its place's pitch on the screen. */
export const SEAT_RADIUS = 0.38;
/** How far a seat's mark reaches from its middle, as a share of its radius: to the corner of a wheelchair space's square. */
export const MARK_REACH = 1.22;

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

/** The side of a dot at the `dots` level, in CSS pixels, for a pitch on the screen: half of it, from 2 to 5. */
export const dotSide = (pitchPx: number): number => Math.max(2, Math.min(5, pitchPx / 2));

/** How a place is drawn at a scale: its level of detail, its pitch on the screen, and the radius of a seat's mark there, in CSS pixels. */
export interface PlaceDetail {
  lod: Lod;
  pitchPx: number;
  /** Half the side of a dot at the `dots` level, the radius of a mark at the `seats` level, and 0 at the `sections` level. */
  radius: number;
}

/**
 * How a place is drawn at a scale, with the taken seats a draw is handed: at
 * the level of detail of its pitch where its seats were added and its taken
 * seats are known (an entry of its own in `taken`), and else whole. Both the
 * renderer and `seatAt` go by this, so that what is hit is what is drawn.
 */
export function detailOf(place: ModelSection, scale: number, taken: Readonly<Record<string, ReadonlySet<string>>>): PlaceDetail {
  const pitchPx = place.pitch * scale;
  const known = place.seats !== null && place.seats.count > 0 && Object.prototype.hasOwnProperty.call(taken, place.id);
  const lod = known ? lodFor(pitchPx) : 'sections';
  const radius = lod === 'seats' ? SEAT_RADIUS * pitchPx : lod === 'dots' ? dotSide(pitchPx) / 2 : 0;
  return { lod, pitchPx, radius };
}
