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
//
// A caller that draws frame after frame hands over the level of detail each
// place was drawn at before (`lodAfter`): a place goes to the next level only
// once its pitch is `LOD_HYSTERESIS` past the threshold, so that a pinch that
// rests on a threshold does not flip the place at every frame.

import type { ModelSection } from './model';

/** What a place is drawn as: its outline (`sections`), a dot for each seat (`dots`), or each seat with its state (`seats`). */
export type Lod = 'sections' | 'dots' | 'seats';

/** The seat pitch, in CSS pixels, from which seats are drawn as dots. */
export const DOTS_FROM_PX = 4;
/** The seat pitch, in CSS pixels, from which seats are drawn with their state and flags. */
export const SEATS_FROM_PX = 10;

/** The radius of a seat's mark at the `seats` level, as a share of its place's pitch on the screen, where nothing gives another: the theme's default `seatRadius`. */
export const SEAT_RADIUS = 0.38;
/** How much larger than another seat's the mark of the seat with the focus is drawn: 6%. */
export const FOCUSED_GROWTH = 1.06;
/**
 * How far a seat's mark reaches from its middle, as a share of its radius:
 * past the rounded corner of a wheelchair space's square, at 1.2 of it. The
 * mark of the seat with the focus, drawn `FOCUSED_GROWTH` larger, reaches as
 * much farther, and `seatAt` reaches it there.
 */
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

/** How far past a threshold, as a share of it, a place's pitch goes before the place is drawn at the next level of detail: a tenth. */
export const LOD_HYSTERESIS = 0.1;

/**
 * The level of detail for a pitch, for a place drawn at `before` in the
 * frame before: as `lodFor`, but a step to the next level, up or down, is
 * taken only once the pitch is a tenth past its threshold (up from
 * `sections` at 4.4, back below 3.6; up from `dots` at 11, back below 9). A
 * jump past both thresholds is taken at once, and with no `before` this is
 * `lodFor`.
 */
export function lodAfter(seatPitchPx: number, before: Lod | undefined): Lod {
  const plain = lodFor(seatPitchPx);
  if (before === undefined || plain === before) return plain;
  const up = 1 + LOD_HYSTERESIS;
  const down = 1 - LOD_HYSTERESIS;
  if (before === 'sections' && plain === 'dots' && seatPitchPx < DOTS_FROM_PX * up) return 'sections';
  if (before === 'dots' && plain === 'seats' && seatPitchPx < SEATS_FROM_PX * up) return 'dots';
  if (before === 'dots' && plain === 'sections' && seatPitchPx >= DOTS_FROM_PX * down) return 'dots';
  if (before === 'seats' && plain === 'dots' && seatPitchPx >= SEATS_FROM_PX * down) return 'seats';
  return plain;
}

/** The seat pitch, in CSS pixels, from which the mark of a seat at the `seats` level carries the seat's number. */
export const NUMBERS_FROM_PX = 44;

/**
 * Whether the marks of a place drawn at the `seats` level carry their seats'
 * numbers at a pitch on the screen: from 44 CSS pixels; for a place whose
 * marks carried them in the frame before (`before`), down to a tenth below
 * (`LOD_HYSTERESIS`), 39.6, so that a pinch that rests on 44 does not flip
 * them at every frame. A pitch that is no number carries none.
 */
export function numbersAt(pitchPx: number, before?: boolean): boolean {
  return pitchPx >= NUMBERS_FROM_PX * (before === true ? 1 - LOD_HYSTERESIS : 1);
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
 * seats are known (an entry of its own in `taken`), and else whole. `before`
 * is the level each place was drawn at in the frame before, by id, where the
 * caller keeps one (`lodAfter`). `radiusShare` is a mark's radius at the
 * `seats` level as a share of the pitch (the theme's `seatRadius`), 0.38
 * where it is no number above zero. Both the renderer and `seatAt` go by
 * this, with the same share, so that what is hit is what is drawn.
 */
export function detailOf(place: ModelSection, scale: number, taken: Readonly<Record<string, ReadonlySet<string>>>, before?: Readonly<Record<string, Lod>>, radiusShare: number = SEAT_RADIUS): PlaceDetail {
  const pitchPx = place.pitch * scale;
  const known = place.seats !== null && place.seats.count > 0 && Object.prototype.hasOwnProperty.call(taken, place.id);
  const drawn = before !== undefined && Object.prototype.hasOwnProperty.call(before, place.id) ? before[place.id] : undefined;
  const lod = known ? lodAfter(pitchPx, drawn) : 'sections';
  const share = typeof radiusShare === 'number' && radiusShare > 0 && Number.isFinite(radiusShare) ? radiusShare : SEAT_RADIUS;
  const radius = lod === 'seats' ? share * pitchPx : lod === 'dots' ? dotSide(pitchPx) / 2 : 0;
  return { lod, pitchPx, radius };
}
