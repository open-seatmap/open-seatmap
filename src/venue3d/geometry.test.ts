// The venue in three dimensions, as plain data: where each seat stands and
// which way it faces, the treads of the rows, the parapets of raised floors,
// the stage, the room, and the shapes, tables and standing areas of the chart.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { generateRows, originFor, type RowsSpec } from '../build/index';
import { parseChartBytes, splitChart, validateChart, type Chart, type Point, type Row, type Seat } from '../format/index';
import type { PickerState } from '../picker/index';
import { generateArena } from '../samples/arena';
import { buildVenueGeometry, geometrySteps, type GeoSeat, type GeoTread, type VenueGeometry } from './geometry';
import { resolveHeights } from './heights';

const SPEC = new URL('../../spec/v1/', import.meta.url);

/** A sample chart of the format, read from its bytes as a reader reads a chart. */
function sample(name: string): Chart {
  const read = parseChartBytes(readFileSync(new URL(`samples/${name}.chart.json`, SPEC)));
  if (read.chart === null) throw new Error(`${name} is not a valid chart`);
  return read.chart;
}

/** The names of the samples a reader must accept, as the format lists them. */
function validSampleNames(): string[] {
  const listed = JSON.parse(readFileSync(new URL('samples/invalid/index.json', SPEC), 'utf8')) as { valid: string[] };
  return listed.valid.map((path) => path.replace('../', '').replace('.chart.json', ''));
}

/** The state of a store that has read the chart: its index, and the sections open, every one unless `open` names some. */
function stateOf(chart: Chart, open?: readonly string[]): PickerState {
  const { index, sections } = splitChart(chart);
  const shown = sections.filter((document) => open === undefined || open.includes(document.section.id));
  return {
    status: 'ready',
    selectable: true,
    map: null,
    index,
    levels: index.levels.map((level) => ({ id: level.id, name: level.name })),
    level: index.levels[0]?.id ?? null,
    sections: Object.fromEntries(shown.map((document) => [document.section.id, document.section])),
    free: {},
    taken: {},
    hold: null,
    pending: { add: [], remove: [] },
    otherHold: null,
    remainingSeconds: null,
    message: null,
    stranded: [],
    maxSeats: 10,
    busy: false,
    categories: {},
    holdFlags: {},
    holdSections: {},
    accessibleSeats: 'reserved',
    confirmation: null,
    awaitingHost: null,
  };
}

/** A copy of a chart that is still valid, changed by `change`. */
function changed(chart: Chart, change: (copy: Chart) => void): Chart {
  const copy = structuredClone(chart);
  change(copy);
  const problem = validateChart(copy)[0];
  if (problem !== undefined) throw new Error(`the changed chart is not valid: ${problem.rule} at ${problem.path}`);
  return copy;
}

/** The geometry of a state, with the heights of its chart. */
function geometry(state: PickerState): VenueGeometry {
  return buildVenueGeometry(state, resolveHeights(state));
}

/** The seats of a row, in the order of the row. */
function rowSeats(built: VenueGeometry, rowId: string): GeoSeat[] {
  return built.seats.filter((seat) => seat.rowId === rowId);
}

/** The one floor every seat of a row stands on. */
function floorOfRow(built: VenueGeometry, rowId: string): number {
  const floors = new Set(rowSeats(built, rowId).map((seat) => seat.floor));
  expect(floors.size, rowId).toBe(1);
  return [...floors][0] ?? NaN;
}

/** How far a point is from a path given as X and Z pairs. */
function distanceToPath(x: number, z: number, path: readonly number[]): number {
  let least = Infinity;
  for (let k = 0; k + 3 < path.length; k += 2) {
    const ax = path[k] ?? NaN;
    const az = path[k + 1] ?? NaN;
    const ex = (path[k + 2] ?? NaN) - ax;
    const ez = (path[k + 3] ?? NaN) - az;
    const length = ex * ex + ez * ez;
    const t = length === 0 ? 0 : Math.min(1, Math.max(0, ((x - ax) * ex + (z - az) * ez) / length));
    least = Math.min(least, Math.hypot(x - ax - t * ex, z - az - t * ez));
  }
  return least;
}

/** The top of each tread, by its row. */
function treadTops(built: VenueGeometry): Record<string, number> {
  return Object.fromEntries(built.treads.map((tread) => [tread.rowId, tread.top]));
}

/** The length of each segment of a path given as X and Z pairs. */
function segments(path: readonly number[]): number[] {
  const lengths: number[] = [];
  for (let k = 2; k + 1 < path.length; k += 2) lengths.push(Math.hypot((path[k] ?? NaN) - (path[k - 2] ?? NaN), (path[k + 1] ?? NaN) - (path[k - 1] ?? NaN)));
  return lengths;
}

/**
 * The edges of a tread as a view draws it, X and Z pairs: each point of its path moved `front` toward the stage focus
 * and `back` away from it, across the path there.
 */
function treadEdges(tread: GeoTread, focus: readonly [number, number] | null): number[] {
  const { path } = tread;
  const count = path.length / 2;
  const edges: number[] = [];
  for (let k = 0; k < count; k += 1) {
    const before = Math.max(0, k - 1);
    const after = Math.min(count - 1, k + 1);
    const tx = (path[2 * after] ?? NaN) - (path[2 * before] ?? NaN);
    const tz = (path[2 * after + 1] ?? NaN) - (path[2 * before + 1] ?? NaN);
    const length = Math.hypot(tx, tz);
    const x = path[2 * k] ?? NaN;
    const z = path[2 * k + 1] ?? NaN;
    let [nx, nz] = [-tz / length, tx / length];
    const [toX, toZ] = focus === null ? [0, -1] : [focus[0] - x, focus[1] - z];
    if (nx * toX + nz * toZ < 0) [nx, nz] = [-nx, -nz];
    edges.push(x + nx * tread.front, z + nz * tread.front, x - nx * tread.back, z - nz * tread.back);
  }
  return edges;
}

/** A row of seats 0.5 m apart on an arc of `radius`, in cm, about the chart's origin, from `span` degrees one side of +y to `span` the other. */
function arcRow(id: string, radius: number, span: number): Row {
  const count = Math.round((radius * 2 * span * Math.PI) / 180 / 50) + 1;
  const seats: Seat[] = [];
  for (let k = 0; k < count; k += 1) {
    const angle = ((-span + (2 * span * k) / (count - 1)) * Math.PI) / 180;
    seats.push({ id: `${id}-${k + 1}`, label: String(k + 1), x: Math.round(radius * Math.sin(angle) * 100) / 100, y: Math.round(radius * Math.cos(angle) * 100) / 100, rank: 1, flags: [] });
  }
  return { id, label: id.slice(-1), seats };
}

const THEATRE = sample('theatre-50');
const BALCONY = sample('balcony-2-levels');
const CLUB = sample('club-12');

// Four rows of twenty seats on arcs of 4 m and more about one point, with the stage around that point: the front row
// bends through more than a third of a turn, so a line through a row's end and middle seats leaves most seats.
const CURVE_SHAPE: Omit<RowsSpec, 'origin'> = { idPrefix: 'C', rows: 4, seatsPerRow: 20, seatPitch: 50, rowPitch: 90, angle: 0, curvature: 400, rowLabels: { kind: 'letter', start: 'A' }, seatLabels: { kind: 'number', start: 1, step: 1 }, rank: 1 };
const CURVE_ROWS = generateRows({ ...CURVE_SHAPE, origin: originFor(CURVE_SHAPE, [0, 400]) });
const CURVE_STAGE: Point[] = [[-300, -100], [300, -100], [300, 100], [-300, 100]];

describe('buildVenueGeometry', () => {
  it("theatre-50: the Circle's front row stands higher than the Stalls' back row: the rake runs on across the level's sections", () => {
    const built = geometry(stateOf(THEATRE));
    expect(floorOfRow(built, 'S2-D')).toBeGreaterThan(floorOfRow(built, 'S1-C'));
    // The rows stand 1.5, 2.1, 2.7, 4.5 and 5.1 m from the stage's front edge. The Stalls' front row is the level's
    // nearest, the median gap between rows is 0.6 m, and the floor rises 0.12 m for each 0.6 m.
    expect(floorOfRow(built, 'S1-A')).toBeCloseTo(0, 9);
    expect(floorOfRow(built, 'S1-B')).toBeCloseTo(0.12, 9);
    expect(floorOfRow(built, 'S1-C')).toBeCloseTo(0.24, 9);
    expect(floorOfRow(built, 'S2-D')).toBeCloseTo(0.6, 9);
    expect(floorOfRow(built, 'S2-E')).toBeCloseTo(0.72, 9);
    // So the Circle needs no parapet: its front row is not a metre above the Stalls' back row in front of it.
    expect(built.parapets).toEqual([]);

    // Every seat of hall-50 is in front of its stage's front edge (y -50 cm), so a row's distance is taken from that
    // edge's line: Section 2, beside the stage rather than in front of it (x 8.5 to 13 m, the stage 0 to 5 m), rises
    // as Section 1 does.
    const hall = geometry(stateOf(sample('hall-50')));
    for (const [rowId, floor] of [['S1-A', 0], ['S1-B', 0.12], ['S2-A', 0], ['S2-B', 0.12]] as const) expect(floorOfRow(hall, rowId), rowId).toBeCloseTo(floor, 9);

    // The step is the gap between consecutive rows of one section: two sections 0.9 m from row to row, standing 0.4 m
    // out of line with each other, rise 0.12 m for each 0.9 m, not for each 0.4 or 0.5 m between their rows together.
    const staggered = geometry(stateOf(changed(THEATRE, (copy) => {
      const [stalls, circle] = copy.levels[0]?.sections ?? [];
      stalls?.rows.forEach((row, k) => row.seats.forEach((seat) => (seat.y = 100 + 90 * k)));
      circle?.rows.forEach((row, k) => row.seats.forEach((seat) => {
        seat.x += 600;
        seat.y = 140 + 90 * k;
      }));
    })));
    expect(floorOfRow(staggered, 'S1-B')).toBeCloseTo(0.12, 9);
    expect(floorOfRow(staggered, 'S1-C')).toBeCloseTo(0.24, 9);
    expect(floorOfRow(staggered, 'S2-D')).toBeCloseTo((0.12 * 40) / 90, 9);
    expect(floorOfRow(staggered, 'S2-E')).toBeCloseTo((0.12 * 130) / 90, 9);
  });

  it('opening the sections of a level one at a time moves no floor but those of a section with keys of its own', () => {
    // theatre-50 with its Stalls 0.5 m up by a key of their own, and its Circle with none.
    const chart = changed(THEATRE, (copy) => {
      const stalls = copy.levels[0]?.sections?.find((section) => section.id === 'S1');
      if (stalls !== undefined) stalls.ext = { elevation: 50 };
    });
    for (const open of [[], ['S2'], ['S1'], ['S1', 'S2']]) {
      const tops = treadTops(geometry(stateOf(chart, open)));
      // The Circle rises from the level's nearest row, the Stalls' front row, whichever sections are open.
      expect(tops['S2-D'], `S2-D with ${open.join(' and ') || 'none'} open`).toBeCloseTo(0.6, 9);
      expect(tops['S2-E'], `S2-E with ${open.join(' and ') || 'none'} open`).toBeCloseTo(0.72, 9);
      // The Stalls stand as their level does until their own key is read with them, then 0.5 m up.
      const up = open.includes('S1') ? 0.5 : 0;
      for (const [rowId, rise] of [['S1-A', 0], ['S1-B', 0.12], ['S1-C', 0.24]] as const) {
        expect(tops[rowId], `${rowId} with ${open.join(' and ') || 'none'} open`).toBeCloseTo(up + rise, 9);
      }
    }
  });

  it('each row is one flat tread, and every seat faces the stage focus along its row normal', () => {
    for (const [name, chart] of [
      ['theatre-50', THEATRE],
      ['balcony-2-levels', BALCONY],
      ['the arena of curved rows', generateArena()],
    ] as const) {
      const built = geometry(stateOf(chart));
      const focus = built.stageFocus;
      if (focus === null) throw new Error(`${name} has no stage focus`);
      const rows = chart.levels.flatMap((level) => (level.sections ?? []).flatMap((section) => section.rows));
      expect(built.treads.map((tread) => tread.rowId), name).toEqual(rows.map((row) => row.id));
      for (const tread of built.treads) {
        const seats = rowSeats(built, tread.rowId);
        expect(seats.length, tread.rowId).toBeGreaterThan(0);
        for (const [index, seat] of seats.entries()) {
          expect(seat.floor, seat.id).toBe(tread.top);
          // The tangent from the seat's neighbours in its row, one of them at either end.
          const before = seats[Math.max(0, index - 1)] ?? seat;
          const after = seats[Math.min(seats.length - 1, index + 1)] ?? seat;
          const length = Math.hypot(after.x - before.x, after.z - before.z);
          const tangent = [(after.x - before.x) / length, (after.z - before.z) / length] as const;
          expect(Math.hypot(seat.facing[0], seat.facing[1]), seat.id).toBeCloseTo(1, 12);
          expect(Math.abs(seat.facing[0] * tangent[0] + seat.facing[1] * tangent[1]), seat.id).toBeLessThan(1e-9);
          expect(seat.facing[0] * (focus[0] - seat.x) + seat.facing[1] * (focus[1] - seat.z), seat.id).toBeGreaterThan(0);
        }
      }
    }

    // A row's tread runs 0.6 m past its end seats and halfway to the rows beside it; theatre-50's are 0.6 m apart, its
    // seats 0.5 m.
    const built = geometry(stateOf(THEATRE));
    const middle = built.treads.find((tread) => tread.rowId === 'S1-B');
    expect(middle?.path[0]).toBeCloseTo(-2.85, 9);
    expect(middle?.path[(middle?.path.length ?? 0) - 2]).toBeCloseTo(2.85, 9);
    expect(middle?.front).toBeCloseTo(0.3, 9);
    expect(middle?.back).toBeCloseTo(0.3, 9);
    expect(middle?.bottom).toBe(0);
    for (const seat of built.seats) {
      expect(seat.spacing, seat.id).toBeCloseTo(0.5, 9);
      expect(seat.rowSpacing, seat.id).toBeCloseTo(0.6, 9);
    }

    // The treads and the rake come from the index, so a section not open yet has its treads, no seats, and changes no
    // floor of another.
    const partly = geometry(stateOf(THEATRE, ['S1']));
    expect(partly.treads.map((tread) => [tread.rowId, tread.top])).toEqual(built.treads.map((tread) => [tread.rowId, tread.top]));
    expect(partly.seats.map((seat) => seat.id)).toEqual(built.seats.filter((seat) => seat.placeId === 'S1').map((seat) => seat.id));
  });

  it("a tightly curved row's tread runs under every seat, and the parapet before it stands 0.6 m before every seat of its front row", () => {
    const curved = (ext?: { elevation: number }): Chart =>
      changed(THEATRE, (copy) => {
        const level = copy.levels[0];
        if (level === undefined) return;
        level.shapes = [{ kind: 'stage', points: CURVE_STAGE }];
        level.sections = [{ id: 'C', name: 'Curve', defaultCategory: 'A', rows: CURVE_ROWS, ...(ext === undefined ? {} : { ext }) }];
      });

    const built = geometry(stateOf(curved()));
    expect(built.seats).toHaveLength(80);
    for (const tread of built.treads) {
      const seats = rowSeats(built, tread.rowId);
      expect(seats, tread.rowId).toHaveLength(20);
      for (const seat of seats) {
        const off = distanceToPath(seat.x, seat.z, tread.path);
        // On the tread, never past its front or back edge: the tread follows the row through every seat.
        expect(off, seat.id).toBeLessThan(Math.min(tread.front, tread.back));
        expect(off, seat.id).toBeLessThan(1e-9);
      }
    }
    // The floors still come from the chart's index, so opening the section moves none of them.
    expect(treadTops(built)).toEqual(treadTops(geometry(stateOf(curved(), []))));

    // Raised 2 m, the section gets a parapet that follows its front row 0.6 m before each seat. (An end seat faces
    // across the line to its one neighbour, so the parapet beside it runs a few micrometres nearer.)
    const raised = geometry(stateOf(curved({ elevation: 200 })));
    expect(raised.parapets.map((parapet) => [parapet.placeId, parapet.under.kind])).toEqual([['C', 'block']]);
    const path = raised.parapets[0]?.path ?? [];
    const front = rowSeats(raised, 'C-R1');
    expect(front).toHaveLength(20);
    for (const seat of front) {
      expect(distanceToPath(seat.x, seat.z, path), seat.id).toBeCloseTo(0.6, 4);
      expect(distanceToPath(seat.x + 0.6 * seat.facing[0], seat.z + 0.6 * seat.facing[1], path), seat.id).toBeLessThan(1e-9);
    }
  });

  it("a row's tread leaves out a seat at the same point as the one before it, so it reaches 0.6 m past its ends whether its section is read or not", () => {
    // theatre-50 with S1-A's second seat on its first, and with S1-A cut to three seats, all at its first seat's point.
    const doubled = changed(THEATRE, (copy) => {
      const [first, second] = copy.levels[0]?.sections?.[0]?.rows[0]?.seats ?? [];
      if (first === undefined || second === undefined) return;
      second.x = first.x;
      second.y = first.y;
    });
    const piled = changed(THEATRE, (copy) => {
      const row = copy.levels[0]?.sections?.[0]?.rows[0];
      const first = row?.seats[0];
      if (row === undefined || first === undefined) return;
      row.seats = row.seats.slice(0, 3).map((seat) => ({ ...seat, x: first.x, y: first.y }));
    });
    for (const open of [[], undefined]) {
      const read = open === undefined ? 'read' : 'not read';
      const tread = geometry(stateOf(doubled, open)).treads.find((candidate) => candidate.rowId === 'S1-A');
      const steps = segments(tread?.path ?? []);
      expect(steps[0], read).toBeCloseTo(0.6, 9);
      expect(steps[steps.length - 1], read).toBeCloseTo(0.6, 9);
      expect(Math.min(...steps), read).toBeGreaterThan(0);
      // A row at one point: its tread runs 0.6 m either way across the way it faces.
      const lone = geometry(stateOf(piled, open)).treads.find((candidate) => candidate.rowId === 'S1-A');
      expect(lone?.path, read).toHaveLength(6);
      expect(segments(lone?.path ?? []), read).toEqual([expect.closeTo(0.6, 9), expect.closeTo(0.6, 9)]);
    }
  });

  it('balcony-2-levels: the upper level gets a parapet 0.6 m before its front row and a soffit where the stalls lie beneath', () => {
    const built = geometry(stateOf(BALCONY));
    expect(built.parapets.map((parapet) => [parapet.levelId, parapet.placeId])).toEqual([
      ['balcony', 'BL'],
      ['balcony', 'BR'],
    ]);
    for (const parapet of built.parapets) {
      // The front rows are at y 100 cm, z 1.0 m, and face the stage at z below 0.
      expect(rowSeats(built, `${parapet.placeId}-A`).every((seat) => Math.abs(seat.z - 1) < 1e-9)).toBe(true);
      for (let index = 1; index < parapet.path.length; index += 2) expect(parapet.path[index]).toBeCloseTo(0.4, 9);
      expect(parapet.base).toBeCloseTo(3.2, 9);
      expect(parapet.top - parapet.base).toBeCloseTo(0.8, 9);
      expect(parapet.thickness).toBe(0.1);
      expect(parapet.under.kind).toBe('soffit');
      expect(parapet.under.top).toBeCloseTo(3.2, 9);
      expect(parapet.under.bottom).toBeCloseTo(2.9, 9);
    }

    // Where no level lies beneath, a raised floor stands on a solid block down to the floor: theatre-50's Circle at 2 m.
    const raised = geometry(stateOf(changed(THEATRE, (copy) => {
      const circle = copy.levels[0]?.sections?.find((section) => section.id === 'S2');
      if (circle !== undefined) circle.ext = { elevation: 200 };
    })));
    expect(raised.parapets.map((parapet) => [parapet.placeId, parapet.under.kind, parapet.under.bottom])).toEqual([['S2', 'block', 0]]);
    expect(raised.parapets[0]?.base).toBeCloseTo(2, 9);
    expect(floorOfRow(raised, 'S2-D')).toBeCloseTo(2, 9);

    // A metre is measured from the floor directly in front: the Circle at 1.2 m stands 0.96 m above the Stalls' back row
    // (0.24 m, 1.8 m in front of it), and a balcony at 0.5 m stands half a metre above the floor. Neither gets a parapet.
    const withExt = (chart: Chart, ext: { level?: Record<string, { elevation: number }>; section?: Record<string, { elevation: number }> }): VenueGeometry =>
      geometry(stateOf(changed(chart, (copy) => {
        for (const level of copy.levels) {
          if (ext.level?.[level.id] !== undefined) level.ext = { ...ext.level[level.id] };
          for (const section of level.sections ?? []) if (ext.section?.[section.id] !== undefined) section.ext = { ...ext.section[section.id] };
        }
      })));
    const low = withExt(THEATRE, { section: { S2: { elevation: 120 } } });
    expect(floorOfRow(low, 'S2-D')).toBeCloseTo(1.2, 9);
    expect(low.parapets).toEqual([]);
    expect(withExt(BALCONY, { level: { balcony: { elevation: 50 } } }).parapets).toEqual([]);
  });

  it('balcony-heights: the level with elevation 4.5 m has its front row at 4.5 m', () => {
    const built = geometry(stateOf(sample('balcony-heights')));
    for (const rowId of ['BL-A', 'BR-A']) expect(floorOfRow(built, rowId)).toBeCloseTo(4.5, 9);
    // Its sections rise 0.3 m a row, and the stage's deck is 1 m high and reaches 3 m past its drawn back edge (y -200 cm).
    for (const rowId of ['BL-B', 'BR-B']) expect(floorOfRow(built, rowId)).toBeCloseTo(4.8, 9);
    expect(built.stage?.top).toBeCloseTo(1, 9);
    expect(Math.min(...(built.stage?.extension ?? []).filter((_, index) => index % 2 === 1))).toBeCloseTo(-5, 9);
  });

  it('a convex quadrilateral stage 4 m wide or more gets a proscenium clamp(0.55 × width, 3.5, 9) m tall; a stage of another shape is the deck alone', () => {
    // theatre-50's seats are all in front of its stage's front edge, y -50 cm.
    const staged = (points: Point[]): VenueGeometry =>
      geometry(stateOf(changed(THEATRE, (copy) => {
        const level = copy.levels[0];
        if (level !== undefined) level.shapes = [{ kind: 'stage', points }];
      })));
    const box = (left: number, right: number): Point[] => [[left, -200], [right, -200], [right, -50], [left, -50]];

    const theatre = geometry(stateOf(THEATRE)).stage;
    // 5.5 m wide: 0.55 × 5.5 = 3.025, raised to 3.5.
    expect(theatre?.width).toBeCloseTo(5.5, 9);
    expect(theatre?.proscenium?.height).toBe(3.5);
    // The proscenium 0.6 m behind the front edge (z -0.5 m), 0.25 m deep, its opening 0.4 m wider than the stage; the
    // back curtain at the deck's back edge (z -2 m) moved 1.5 m upstage; the lighting bar 1.5 m in front of the stage's
    // edge, 0.3 m below the proscenium's top.
    expect(theatre?.top).toBeCloseTo(0.9, 9);
    expect(theatre?.proscenium?.opening).toBeCloseTo(5.9, 9);
    expect(theatre?.proscenium?.depth).toBe(0.25);
    expect(theatre?.proscenium?.top).toBeCloseTo(4.4, 9);
    expect(theatre?.proscenium?.line[1]).toBeCloseTo(-1.1, 9);
    expect(theatre?.proscenium?.line[3]).toBeCloseTo(-1.1, 9);
    expect(Math.abs((theatre?.proscenium?.line[2] ?? 0) - (theatre?.proscenium?.line[0] ?? 0))).toBeCloseTo(5.9, 9);
    expect(theatre?.proscenium?.curtain[1]).toBeCloseTo(-3.5, 9);
    expect(theatre?.proscenium?.bar[1]).toBeCloseTo(1, 9);
    expect(theatre?.proscenium?.barHeight).toBeCloseTo(4.1, 9);

    expect(staged(box(-125, 875)).stage?.proscenium?.height).toBeCloseTo(5.5, 9); // 10 m
    expect(staged(box(-625, 1375)).stage?.proscenium?.height).toBe(9); // 20 m: 11, lowered to 9
    const narrow = staged(box(180, 570)).stage; // 3.9 m
    expect(narrow?.proscenium).toBeNull();
    expect(narrow?.extension).toBeNull();

    // A triangle, a pentagon and a quadrilateral that is not convex: each is its deck, extruded, and nothing more.
    for (const points of [
      [[100, -200], [650, -200], [375, -50]],
      [[100, -200], [650, -200], [650, -100], [375, -50], [100, -100]],
      [[100, -200], [650, -200], [650, -50], [375, -150]],
    ] as Point[][]) {
      const stage = staged(points).stage;
      expect(stage?.proscenium).toBeNull();
      expect(stage?.extension).toBeNull();
      expect(stage?.outline).toHaveLength(points.length * 2);
      expect(stage?.top).toBeCloseTo(0.9, 9);
    }

    // mixed-floor's stage, 7 m wide and 2 m deep, faces its rows though its tables lie off to one side: its front edge is
    // the one with the most seats in front of it.
    const mixed = geometry(stateOf(sample('mixed-floor'))).stage;
    expect(mixed?.width).toBeCloseTo(7, 9);
    expect(mixed?.proscenium?.height).toBeCloseTo(3.85, 9);

    // A stage with seats on every side is a stage in the round, not one behind a proscenium: the arena's, 16 m square.
    const arena = geometry(stateOf(generateArena())).stage;
    expect(arena?.width).toBeCloseTo(16, 9);
    expect(arena?.proscenium).toBeNull();
  });

  it('the room stands 1.2 m beyond the outermost seat or shape and 1.5 m behind the last row, its ceiling at the highest of the proscenium top plus 1 m, the highest floor plus 3.2 m and 6 m, with pilasters about 1.6 m apart', () => {
    // theatre-50: across the room its outermost thing is the proscenium, 5.9 m wide about x 0; at the front, the deck's
    // back edge, z -2 m, moved 1.5 m upstage; at the back, its last row, z 4.6 m.
    const room = geometry(stateOf(THEATRE)).room;
    expect(room.minX).toBeCloseTo(-2.95 - 1.2, 9);
    expect(room.maxX).toBeCloseTo(2.95 + 1.2, 9);
    expect(room.minZ).toBeCloseTo(-3.5 - 1.2, 9);
    expect(room.maxZ).toBeCloseTo(4.6 + 1.5, 9);
    expect(room.floor).toBe(0);
    // The proscenium's top is 4.4 m and the highest floor 0.72 m: 5.4 m and 3.92 m, both under 6 m.
    expect(room.ceiling).toBe(6);
    // 10.8 m from front to back: seven pilasters 1.54 m apart, the end ones half that from the walls.
    expect(room.pilasters).toHaveLength(7);
    const gap = 10.8 / 7;
    expect(Math.abs(gap - 1.6)).toBeLessThan(0.1);
    room.pilasters.forEach((z, k) => expect(z, `pilaster ${k}`).toBeCloseTo(room.minZ + gap * (k + 0.5), 9));

    // A stage 20 m wide has a proscenium 9 m tall, its top 9.9 m: the ceiling is 1 m above it.
    const wide = geometry(stateOf(changed(THEATRE, (copy) => {
      const level = copy.levels[0];
      if (level !== undefined) level.shapes = [{ kind: 'stage', points: [[-625, -200], [1375, -200], [1375, -50], [-625, -50]] }];
    })));
    expect(wide.stage?.proscenium?.top).toBeCloseTo(9.9, 9);
    expect(wide.room.ceiling).toBeCloseTo(10.9, 9);

    // balcony-heights' highest floor is its balcony's back row at 4.8 m, so the ceiling is 3.2 m above that, over its
    // proscenium's top plus 1 m (5.575 m) and 6 m.
    expect(geometry(stateOf(sample('balcony-heights'))).room.ceiling).toBeCloseTo(8, 9);
  });

  it("the room and the bounds come from the chart's index alone, so reading a section moves neither, and the room holds every tread and parapet as drawn, rows far apart included", () => {
    // The curved rows on the first level; the same rows on a level above it, raised by their level rather than by a key
    // of their own, behind a parapet (the first level keeps one seat 30 m back); and the arena of curved rows.
    const curved = changed(THEATRE, (copy) => {
      const level = copy.levels[0];
      if (level === undefined) return;
      level.shapes = [{ kind: 'stage', points: CURVE_STAGE }];
      level.sections = [{ id: 'C', name: 'Curve', defaultCategory: 'A', rows: CURVE_ROWS }];
    });
    const upstairs = changed(THEATRE, (copy) => {
      const level = copy.levels[0];
      if (level === undefined) return;
      level.shapes = [{ kind: 'stage', points: CURVE_STAGE }];
      level.sections = [{ id: 'F', name: 'Far', defaultCategory: 'A', rows: [{ id: 'F-A', label: 'A', seats: [{ id: 'F-A-1', label: '1', x: 0, y: 3000, rank: 1, flags: [] }] }] }];
      copy.levels.push({ id: 'upper', name: 'Upper', sections: [{ id: 'C', name: 'Curve', defaultCategory: 'A', rows: CURVE_ROWS }] });
    });
    expect(geometry(stateOf(upstairs)).parapets.map((parapet) => [parapet.placeId, parapet.under.kind])).toEqual([['C', 'block']]);
    // Two rows that wrap around a small stage, from 150° one side of the way to it to 150° the other, so that a row's
    // outermost seat stands in its middle and faces across the room: 3 m apart, the floor behind the back row and the
    // tread behind it reach 1.5 m past that seat, farther than the room's margin of 1.2 m. On a level above the first,
    // behind a parapet (the first level keeps one seat 40 m back), and on the first level; and 0.9 m apart, a margin's
    // reach or less, where the room stays 1.2 m beyond the outermost seat.
    const wrapped = (gap: number, upper: boolean): Chart =>
      changed(THEATRE, (copy) => {
        const level = copy.levels[0];
        if (level === undefined) return;
        level.shapes = [{ kind: 'stage', points: [[-100, -100], [100, -100], [100, 100], [-100, 100]] }];
        const section = { id: 'W', name: 'Wrapped', defaultCategory: 'A', rows: [arcRow('W-A', 600, 150), arcRow('W-B', 600 + gap, 150)] };
        if (!upper) level.sections = [section];
        else {
          level.sections = [{ id: 'F', name: 'Far', defaultCategory: 'A', rows: [{ id: 'F-A', label: 'A', seats: [{ id: 'F-A-1', label: '1', x: 0, y: 4000, rank: 1, flags: [] }] }] }];
          copy.levels.push({ id: 'upper', name: 'Upper', sections: [section] });
        }
      });
    const wrappedUpstairs = wrapped(300, true);
    expect(geometry(stateOf(wrappedUpstairs)).parapets.map((parapet) => [parapet.placeId, parapet.under.kind])).toEqual([['W', 'block']]);
    const close = geometry(stateOf(wrapped(90, false)));
    expect(close.treads.map((tread) => tread.back)).toEqual([expect.closeTo(0.45, 2), expect.closeTo(0.45, 2)]);
    expect(close.room.minX).toBeCloseTo(Math.min(...close.seats.map((seat) => seat.x)) - 1.2, 9);
    expect(close.room.maxX).toBeCloseTo(Math.max(...close.seats.map((seat) => seat.x)) + 1.2, 9);

    for (const [name, chart, unreadOpen] of [
      ['the curved rows', curved, []],
      ['the curved rows upstairs', upstairs, ['F']],
      ['the arena of curved rows', generateArena(), []],
      ['the wrapped rows 3 m apart upstairs', wrappedUpstairs, ['F']],
      ['the wrapped rows 3 m apart', wrapped(300, false), []],
      ['the wrapped rows 0.9 m apart', wrapped(90, false), []],
    ] as const) {
      const unread = geometry(stateOf(chart, unreadOpen));
      const read = geometry(stateOf(chart));
      expect(read.seats.length, name).toBeGreaterThan(unread.seats.length);
      expect(read.room, name).toEqual(unread.room);
      expect(read.bounds, name).toEqual(unread.bounds);
      for (const [state, built] of [['unread', unread], ['read', read]] as const) {
        const { room } = built;
        const within = (outline: readonly number[], what: string): void => {
          for (let k = 0; k + 1 < outline.length; k += 2) {
            const [x, z] = [outline[k] ?? NaN, outline[k + 1] ?? NaN];
            expect(x >= room.minX && x <= room.maxX && z >= room.minZ && z <= room.maxZ, `${name}, ${state}: ${what} at ${x}, ${z}`).toBe(true);
          }
        };
        for (const tread of built.treads) {
          within(tread.path, `the tread of ${tread.rowId}`);
          within(treadEdges(tread, built.stageFocus), `the edges of the tread of ${tread.rowId}`);
        }
        for (const parapet of built.parapets) {
          within(parapet.path, `the parapet of ${parapet.placeId}`);
          within(parapet.under.outline, `the floor under ${parapet.placeId}`);
        }
      }
    }
  });

  it("a wall rises from its level's floor to its height, 2.4 m unless its own ext says otherwise, and a decor shape is a floor inlay 5 mm high", () => {
    // balcony-2-levels' rail is the balcony's one shape, standing on the balcony's floor at 3.2 m.
    const walls = geometry(stateOf(BALCONY)).walls;
    expect(walls.map((wall) => [wall.levelId, wall.shapeIndex, wall.kind])).toEqual([['balcony', 0, 'wall']]);
    expect(walls[0]?.base).toBeCloseTo(3.2, 9);
    expect(walls[0]?.top).toBeCloseTo(3.2 + 2.4, 9);
    const lower = geometry(stateOf(changed(BALCONY, (copy) => {
      const rail = copy.levels[1]?.shapes?.[0];
      if (rail !== undefined) rail.ext = { height: 110 };
    }))).walls;
    expect(lower[0]?.top).toBeCloseTo(3.2 + 1.1, 9);

    const decorated = geometry(stateOf(changed(THEATRE, (copy) => {
      copy.levels[0]?.shapes?.push({ kind: 'decor', label: 'Rug', points: [[275, 300], [475, 300], [475, 350], [275, 350]] });
    })));
    expect(decorated.decor.map((decor) => [decor.levelId, decor.shapeIndex, decor.outline])).toEqual([['main', 1, [-1, 3, 1, 3, 1, 3.5, -1, 3.5]]]);
    expect(decorated.decor[0]?.base).toBe(0);
    expect(decorated.decor[0]?.top).toBeCloseTo(0.005, 12);
  });

  it('with no stage anywhere every seat faces −y', () => {
    const bare = changed(CLUB, (copy) => {
      for (const level of copy.levels) delete level.shapes;
    });
    const built = geometry(stateOf(bare));
    expect(built.stage).toBeNull();
    expect(built.stageFocus).toBeNull();
    const seated = built.seats.filter((seat) => seat.rowId !== null);
    expect(seated).toHaveLength(8);
    for (const seat of seated) {
      expect(seat.facing[0], seat.id).toBeCloseTo(0, 12);
      expect(seat.facing[1], seat.id).toBeCloseTo(-1, 12);
    }
    // A table's seats face its centre, stage or none (the table rule); level 0 with no stage has no rake.
    expect(built.seats.filter((seat) => seat.placeId === 'T1').map((seat) => seat.facing.map((value) => Math.round(value)))).toEqual([
      [1, 0],
      [-1, 0],
    ]);
    expect(new Set(built.seats.map((seat) => seat.floor))).toEqual(new Set([0]));
  });

  it("club-12: the table's seats face its centre, its top is round, and the standing area is a floor zone", () => {
    const built = geometry(stateOf(CLUB));
    // club-12 is in metres; its seats run from x 1 to 10, so x is the chart's less 5.5.
    const table = built.tables.find((candidate) => candidate.id === 'T1');
    if (table === undefined) throw new Error('club-12 has no table T1');
    expect(table.centre[0]).toBeCloseTo(4, 9);
    expect(table.centre[1]).toBeCloseTo(4, 9);
    const seats = built.seats.filter((seat) => seat.placeId === 'T1');
    expect(seats.map((seat) => seat.id)).toEqual(['T1-1', 'T1-2']);
    for (const seat of seats) {
      expect(seat.rowId).toBeNull();
      const distance = Math.hypot(table.centre[0] - seat.x, table.centre[1] - seat.z);
      expect(seat.facing[0]).toBeCloseTo((table.centre[0] - seat.x) / distance, 12);
      expect(seat.facing[1]).toBeCloseTo((table.centre[1] - seat.z) / distance, 12);
    }
    // Both seats 0.5 m from the centre: a round top of 0.5 less 0.45 m, 0.74 m high.
    expect(table.round).toBe(true);
    expect(table.radius).toBeCloseTo(0.05, 9);
    expect(table.top - table.floor).toBeCloseTo(0.74, 9);

    const area = built.areas.find((candidate) => candidate.id === 'GA1');
    if (area === undefined) throw new Error('club-12 has no area GA1');
    expect(area.outline).toEqual([-5.5, 6, 2.5, 6, 2.5, 9, -5.5, 9]);
    expect(area.floor).toBe(0);
    expect(area.top - area.floor).toBeCloseTo(0.01, 9);
    expect(area.category).toBe(CLUB.levels[0]?.areas?.[0]?.defaultCategory);
    expect(area.centroid[0]).toBeCloseTo(-1.5, 9);
    expect(area.centroid[1]).toBeCloseTo(7.5, 9);

    // Seats that are not on a circle make a rounded rectangle: their box, 0.45 m in from each side. These run to x 11,
    // so x is the chart's less 6.
    const long = geometry(stateOf(changed(CLUB, (copy) => {
      const at = (id: string, label: string, x: number, y: number) => ({ id, label, x, y, rank: 1, flags: [] });
      const level = copy.levels[0];
      if (level !== undefined) level.tables = [{ id: 'T1', name: 'Table 1', defaultCategory: 'A', seats: [at('T1-1', '1', 9, 4), at('T1-2', '2', 10, 4), at('T1-3', '3', 11, 4), at('T1-4', '4', 9, 5.2), at('T1-5', '5', 10, 5.2), at('T1-6', '6', 11, 5.2)] }];
    }))).tables[0];
    expect(long?.round).toBe(false);
    expect(long?.box.map((value) => Math.round(value * 100) / 100)).toEqual([3.45, 4.45, 4.55, 4.75]);

    // Round means the seats' distances from the middle spread by less than 15% of their mean: two seats 1 m from it and
    // two 0.862 m spread by 14.8%, and sit at a round top 0.931 less 0.45 m across; at 0.859 m they spread by 15.2%.
    const spread = (near: number) =>
      geometry(stateOf(changed(CLUB, (copy) => {
        const at = (id: string, label: string, x: number, y: number) => ({ id, label, x, y, rank: 1, flags: [] });
        const level = copy.levels[0];
        if (level !== undefined) level.tables = [{ id: 'T1', name: 'Table 1', defaultCategory: 'A', seats: [at('T1-1', '1', 9, 4), at('T1-2', '2', 11, 4), at('T1-3', '3', 10, 4 - near), at('T1-4', '4', 10, 4 + near)] }];
      }))).tables[0];
    const under = spread(0.862);
    expect(under?.round).toBe(true);
    expect(under?.radius).toBeCloseTo(0.931 - 0.45, 9);
    const over = spread(0.859);
    expect(over?.round).toBe(false);
    expect(over?.radius).toBe(0);
  });

  it('every sample, edges.chart.json included, builds without throwing and inside finite bounds', () => {
    const names = validSampleNames();
    expect(names).toEqual(expect.arrayContaining(['edges', 'balcony-heights']));
    for (const name of names) {
      const chart = sample(name);
      const built = geometry(stateOf(chart));
      const { min, max } = built.bounds;
      for (const value of [...min, ...max]) expect(Number.isFinite(value), name).toBe(true);
      const count = chart.levels.reduce((sum, level) => sum + (level.sections ?? []).reduce((inSection, section) => inSection + section.rows.reduce((inRow, row) => inRow + row.seats.length, 0), 0) + (level.tables ?? []).reduce((atTable, table) => atTable + table.seats.length, 0), 0);
      expect(built.seats, name).toHaveLength(count);
      for (const seat of built.seats) {
        for (const [axis, value] of [seat.x, seat.floor, seat.z].entries()) {
          expect(value >= (min[axis] ?? NaN) && value <= (max[axis] ?? NaN), `${name} ${seat.id}`).toBe(true);
        }
        expect(Math.hypot(seat.facing[0], seat.facing[1]), `${name} ${seat.id}`).toBeCloseTo(1, 9);
        for (const value of [seat.spacing, seat.rowSpacing]) expect(Number.isFinite(value), `${name} ${seat.id}`).toBe(true);
      }
      for (const value of [built.room.minX, built.room.maxX, built.room.minZ, built.room.maxZ, built.room.floor, built.room.ceiling]) expect(Number.isFinite(value), name).toBe(true);
    }
  });

  it('is built in steps, one after each section, and the steps end with what buildVenueGeometry gives', () => {
    const state = stateOf(THEATRE);
    const heights = resolveHeights(state);
    const steps = geometrySteps(state, heights);
    let yielded = 0;
    let step = steps.next();
    while (step.done !== true) {
      yielded += 1;
      step = steps.next();
    }
    expect(yielded).toBe(2);
    expect(step.value).toEqual(buildVenueGeometry(state, heights));
  });
});
