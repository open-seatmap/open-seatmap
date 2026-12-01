// A sample venue of 30,000 seats, the ceiling of the format: an arena with a
// stage in the middle of its floor and two tiers of curved sections around
// an oval. It is made from what `open-seatmap/build` exports and nothing
// else, `originFor` placing each section by the middle of its first row. It
// reads no clock and no randomness, so it is the same chart every time, and
// a test pins the SHA-256 of its text. `npm run gen:arena -- --out <file>`
// writes it to a file, for trying whatever reads a chart at the largest size
// a reader of the format is asked to take.
//
// Coordinates are in centimetres, x to the right and y down, all of them
// from 0 up.

import { generateRows, originFor, rankByDistance, type Numbering, type RowsSpec } from '../build/index';
import type { Area, Category, Chart, Point, Section, Shape } from '../format/model';

/** The middle of the stage and of the oval. Seats are ranked by their distance from it. */
const CENTRE: Point = [14000, 12000];
/** One rank for every 100 cm farther from the stage. */
const BAND = 100;

const CATEGORIES: Category[] = [
  { id: 'LOWER', name: 'Lower tier', color: '#1F6FEB' },
  { id: 'UPPER', name: 'Upper tier', color: '#8250DF' },
  { id: 'FLOOR', name: 'Floor', color: '#D29922' },
];

/** Rows A to Q, leaving out I and O, which read as 1 and 0; seats 1 to 20. */
const ROW_LABELS: Numbering = { kind: 'letter', start: 'A', skip: ['I', 'O'] };
const SEAT_LABELS: Numbering = { kind: 'number', start: 1, step: 1 };

/** Every section is 15 rows of 20 seats, 50 cm from seat to seat and 85 cm from row to row. */
const SECTION = { rows: 15, seatsPerRow: 20, seatPitch: 50, rowPitch: 85 } as const;

interface Tier {
  /** The number of the first section, the name of which it is. */
  first: number;
  count: number;
  category: string;
  /** The half widths of the oval the first rows of the tier stand on, along x and along y. */
  across: number;
  down: number;
  /** Whether the last row of each section has wheelchair seats. */
  wheelchairs: boolean;
}

const TIERS: Tier[] = [
  { first: 101, count: 40, category: 'LOWER', across: 8400, down: 6400, wheelchairs: true },
  { first: 201, count: 60, category: 'UPPER', across: 11600, down: 9600, wheelchairs: false },
];

/** Where a section stands: the middle of its first row, the way it faces, and how much its rows bend. */
interface Place {
  middle: Point;
  /** The direction from the stage out through the section, in degrees clockwise from +x. */
  outward: number;
  /** The radius of the oval where the section stands, which its rows bend by. */
  radius: number;
}

/**
 * `count` places evenly spaced along an oval of half widths `across` and
 * `down`, clockwise from the top. Evenly spaced by length along the oval,
 * which is measured by adding up 4,096 short steps.
 */
function around(across: number, down: number, count: number): Place[] {
  const STEPS = 4096;
  const start = -Math.PI / 2;
  const step = (2 * Math.PI) / STEPS;
  const speed = (t: number): number => {
    const [x, y] = [across * Math.sin(t), down * Math.cos(t)];
    return Math.sqrt(x * x + y * y);
  };
  const length = [0];
  for (let index = 0; index < STEPS; index += 1) length.push((length[index] as number) + speed(start + (index + 0.5) * step) * step);
  const total = length[STEPS] as number;

  const places: Place[] = [];
  let index = 0;
  for (let place = 0; place < count; place += 1) {
    const target = ((place + 0.5) * total) / count;
    while ((length[index + 1] as number) < target) index += 1;
    const [from, to] = [length[index] as number, length[index + 1] as number];
    const t = start + (index + (target - from) / (to - from)) * step;
    const [sin, cos] = [Math.sin(t), Math.cos(t)];
    // The normal of the oval, and its radius of curvature, (a^2 sin^2 t + b^2 cos^2 t)^(3/2) / ab.
    const [x, y] = [across * sin, down * cos];
    const squared = x * x + y * y;
    places.push({
      middle: [CENTRE[0] + across * cos, CENTRE[1] + down * sin],
      outward: (Math.atan2(across * sin, down * cos) * 180) / Math.PI,
      radius: (squared * Math.sqrt(squared)) / (across * down),
    });
  }
  return places;
}

function sectionsOf(tier: Tier): Section[] {
  return around(tier.across, tier.down, tier.count).map((place, index) => {
    const name = String(tier.first + index);
    const id = `S${name}`;
    // The rows face the stage: before the turn they face -y, so they are turned a quarter less than the way out.
    const shape: Omit<RowsSpec, 'origin'> = { idPrefix: id, ...SECTION, angle: place.outward - 90, curvature: place.radius, rowLabels: ROW_LABELS, seatLabels: SEAT_LABELS, rank: 1 };
    const rows = generateRows({ ...shape, origin: originFor(shape, place.middle) });
    if (tier.wheelchairs) {
      // At the end of the last row, by the aisle: seats 1 and 2 for wheelchairs, 3 and 4 for whoever comes with them.
      const seats = rows[rows.length - 1]?.seats ?? [];
      seats.slice(0, 2).forEach((seat) => (seat.flags = ['wheelchair']));
      seats.slice(2, 4).forEach((seat) => (seat.flags = ['companion']));
    }
    return { id, name, defaultCategory: tier.category, rows };
  });
}

/** A rectangle about the centre, its corners clockwise from the top left. */
const box = (halfWidth: number, halfHeight: number): Point[] => [
  [CENTRE[0] - halfWidth, CENTRE[1] - halfHeight],
  [CENTRE[0] + halfWidth, CENTRE[1] - halfHeight],
  [CENTRE[0] + halfWidth, CENTRE[1] + halfHeight],
  [CENTRE[0] - halfWidth, CENTRE[1] + halfHeight],
];

/**
 * The sample arena: one level; 40 sections named 101 to 140 in the lower
 * tier and 60 named 201 to 260 in the upper, priced `LOWER` and `UPPER`,
 * each 15 rows of 20 curved seats, so 100 sections, 1,500 rows and 30,000
 * seats; a standing area, the Floor, of 2,000 places, priced `FLOOR`; and a
 * stage in the middle of the floor. In the last row of each lower section
 * seats 1 and 2 are wheelchair seats and seats 3 and 4 companion seats. Each
 * seat is ranked by its distance from the centre of the stage, one rank to
 * every 100 cm. The stage is in the middle of the floor and no seat is within
 * 63 m of it, so the ranks run from 64 to 128: a rank is a comparison, 1 is
 * the best there can be, and no chart need have a seat of rank 1.
 */
export function generateArena(): Chart {
  const floor: Area = { id: 'floor', name: 'Floor', capacity: 2000, defaultCategory: 'FLOOR', shape: box(4000, 2600) };
  const stage: Shape = { kind: 'stage', label: 'Stage', points: box(800, 800) };
  const chart: Chart = {
    schemaVersion: 1,
    name: 'Sample Arena',
    units: 'cm',
    categories: CATEGORIES.map((category) => ({ ...category })),
    levels: [{ id: 'arena', name: 'Arena', sections: TIERS.flatMap(sectionsOf), areas: [floor], shapes: [stage] }],
  };
  return rankByDistance(chart, CENTRE, BAND);
}

/**
 * The text of the sample's file, which is what its pinned SHA-256 is of: the
 * chart as `JSON.stringify(chart, null, 2)` writes it, its keys in the order
 * the chart was built in and an indent of two spaces, then one line end
 * (U+000A), in UTF-8. `npm run gen:arena -- --out <file>` writes these bytes, and
 * `arena.test.ts` holds their hash to `arena.pin.json`. It is the form of
 * the other samples of the format, not the bytes of a split document.
 */
export function arenaText(chart: Chart): string {
  return `${JSON.stringify(chart, null, 2)}\n`;
}
