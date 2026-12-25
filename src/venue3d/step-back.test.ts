// The way the eye of the view from a seat steps back past its widest field
// of view, swept over every seat of a venue and every centimetre of its way:
// it keeps 0.3 m clear of every chair, tread, raised floor and its soffit,
// parapet, wall, table and the room's walls and ceiling, as the scene draws
// them, that clearance fading in from none at the seat's own eye over the
// first 0.5 m, on charts whose rows rise faster than the eye's own 0.3 m a
// metre (a balcony of eight rows, a level raked 35 or 60 cm a row), under
// a balcony low enough to meet, and under a level above made only of a
// standing area or a decoration, whose floor nothing holds up; and past the
// first 0.5 m it climbs at most 1 m a metre, so that a climb starts early and
// never hops. Those charts are the format's samples, or copies of them with a
// key of the format set, rows added or a level added.

import { describe, expect, it } from 'vitest';
import type { Chart } from '../format/index';
import { generateArena } from '../samples/arena';
import { lookEye, seatLook } from './camera';
import { CHAIR_TOP } from './chair';
import { buildVenueGeometry, type GeoSeat, type GeoTread, type VenueGeometry } from './geometry';
import { resolveHeights } from './heights';
import { frontAndBack, sample, seatOf, stateOf } from './scene-rig.test';

/** How clear of everything the eye keeps, from 0.5 m back on; nearer the seat, that share of it the way back has come of 0.5 m. */
const CLEAR = 0.3;
const FADE = 0.5;
/** How steeply the eye climbs at most past `FADE`, in metres a metre, measured over each centimetre of its way. */
const CLIMB = 1;
/** A chair as the scene makes it, from the floor under the middle of its pan: across, and behind and ahead of its seat. */
const CHAIR = { side: 0.25, behind: 0.45, ahead: 0.25 } as const;
const DESKTOP = [758, 662] as const;
const NO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 };

const geometryOf = (chart: Chart): VenueGeometry => {
  const state = stateOf(chart);
  return buildVenueGeometry(state, resolveHeights(state));
};

/** A copy of a chart with keys of the format set on a level's `ext`. */
function withLevel(chart: Chart, levelId: string, ext: Record<string, number>): Chart {
  const copy = structuredClone(chart);
  for (const level of copy.levels) if (level.id === levelId) Object.assign(level, { ext: { ...(level.ext ?? {}), ...ext } });
  return copy;
}

/** balcony-2-levels with six more rows in each balcony section, C to H, at the balcony's own pitch of 60 cm. */
function deepBalcony(): Chart {
  const copy = structuredClone(sample('balcony-2-levels'));
  const balcony = copy.levels.find((level) => level.id === 'balcony');
  for (const section of balcony?.sections ?? []) {
    const last = section.rows[section.rows.length - 1];
    if (last === undefined) throw new Error('a balcony section has no row');
    for (const [k, letter] of ['C', 'D', 'E', 'F', 'G', 'H'].entries()) {
      const id = `${section.id}-${letter}`;
      section.rows.push({
        ...last,
        id,
        label: letter,
        seats: last.seats.map((seat, n) => ({ ...seat, id: `${id}-${n + 1}`, label: String(n + 1), y: seat.y + 60 * (k + 1), rank: (seat.rank ?? 0) + k + 1, flags: [] })),
      });
    }
  }
  return copy;
}

/**
 * theatre-50 with a level `upper` added, 2 m up, holding only `parts`: a standing area, or a decoration and a table
 * away to the side, over the space between the stalls and the circle, which the stalls' eyes step back under.
 */
function withUpper(parts: Record<string, unknown>): Chart {
  const copy = structuredClone(sample('theatre-50'));
  copy.levels.push({ id: 'upper', name: 'Upper', ext: { elevation: 200 }, ...parts } as unknown as Chart['levels'][number]);
  return copy;
}
const OVER: [number, number][] = [[100, 250], [650, 250], [650, 380], [100, 380]];

/** How far a point is from a polygon of X and Z pairs, along the ground: 0 inside it. */
function reachOf(x: number, z: number, ring: readonly number[]): number {
  let within = false;
  let least = Infinity;
  const n = ring.length >> 1;
  for (let i = 0, j = n - 1; i < n; j = i, i += 1) {
    const [ax, az, bx, bz] = [ring[2 * j] ?? 0, ring[2 * j + 1] ?? 0, ring[2 * i] ?? 0, ring[2 * i + 1] ?? 0];
    if (bz > z !== az > z && x < ((ax - bx) * (z - bz)) / (az - bz) + bx) within = !within;
    const [ex, ez] = [bx - ax, bz - az];
    const length = ex * ex + ez * ez;
    const t = length === 0 ? 0 : Math.min(1, Math.max(0, ((x - ax) * ex + (z - az) * ez) / length));
    least = Math.min(least, Math.hypot(x - ax - t * ex, z - az - t * ez));
  }
  return within ? 0 : least;
}

/** The quadrilaterals a tread's top is drawn as, one a step of its path, each point moved along its normal as the scene moves it. */
function treadQuads(tread: GeoTread): number[][] {
  const p = tread.path;
  const count = p.length >> 1;
  const at = (k: number): [number, number] => {
    const i = Math.min(count - 1, Math.max(0, k));
    return [p[2 * i] ?? 0, p[2 * i + 1] ?? 0];
  };
  const normals = Array.from({ length: count }, (_, k) => {
    const [[bx, bz], [ax, az]] = [at(k - 1), at(k + 1)];
    const length = Math.hypot(ax - bx, az - bz) || 1;
    const [nx, nz] = [-(az - bz) / length, (ax - bx) / length];
    return (nx * tread.facing[0] + nz * tread.facing[1] < 0 ? [-nx, -nz] : [nx, nz]) as [number, number];
  });
  const quads: number[][] = [];
  for (let k = 0; k + 1 < count; k += 1) {
    const [[ax, az], [bx, bz]] = [at(k), at(k + 1)];
    const [[anx, anz], [bnx, bnz]] = [normals[k] ?? [0, 0], normals[k + 1] ?? [0, 0]];
    quads.push([ax - anx * tread.back, az - anz * tread.back, bx - bnx * tread.back, bz - bnz * tread.back, bx + bnx * tread.front, bz + bnz * tread.front, ax + anx * tread.front, az + anz * tread.front]);
  }
  return quads;
}

/** How far a point is from a chair's footprint, along the ground: 0 inside it. */
function chairReach(x: number, z: number, seat: GeoSeat): number {
  const [fx, fz] = seat.facing;
  const [dx, dz] = [x - seat.x, z - seat.z];
  const ahead = dx * fx + dz * fz;
  const across = Math.abs(dx * -fz + dz * fx);
  const over = Math.max(0, across - CHAIR.side);
  const along = ahead > CHAIR.ahead ? ahead - CHAIR.ahead : ahead < -CHAIR.behind ? -CHAIR.behind - ahead : 0;
  return Math.hypot(over, along);
}

/** What stands near a stretch of the ground: the room, and the seats, treads (as the scene draws their tops), parapets, walls, tables, standing areas and decorations near it. */
interface Near {
  room: VenueGeometry['room'];
  seats: GeoSeat[];
  treads: { tread: GeoTread; quads: number[][] }[];
  parapets: VenueGeometry['parapets'];
  walls: VenueGeometry['walls'];
  tables: VenueGeometry['tables'];
  /** Each standing area and decoration, from its floor to its top. */
  floors: { name: string; outline: readonly number[]; floor: number; top: number }[];
}

/** What stands within 2 m of the box from (x0, z0) to (x1, z1), along the ground. */
function nearBox(g: VenueGeometry, quads: Map<GeoTread, number[][]>, [x0, z0, x1, z1]: readonly [number, number, number, number]): Near {
  const meets = (ring: readonly number[]): boolean => {
    for (let k = 0; k + 1 < ring.length; k += 2) if ((ring[k] ?? 0) >= x0 - 2 && (ring[k] ?? 0) <= x1 + 2 && (ring[k + 1] ?? 0) >= z0 - 2 && (ring[k + 1] ?? 0) <= z1 + 2) return true;
    // A polygon larger than the box may hold it with no corner near: its box meets the box.
    const xs = ring.filter((_, k) => k % 2 === 0);
    const zs = ring.filter((_, k) => k % 2 === 1);
    return Math.min(...xs) <= x1 + 2 && Math.max(...xs) >= x0 - 2 && Math.min(...zs) <= z1 + 2 && Math.max(...zs) >= z0 - 2;
  };
  return {
    room: g.room,
    seats: g.seats.filter((seat) => seat.x >= x0 - 2 && seat.x <= x1 + 2 && seat.z >= z0 - 2 && seat.z <= z1 + 2),
    treads: g.treads.map((tread) => ({ tread, quads: (quads.get(tread) ?? []).filter(meets) })).filter(({ quads: some }) => some.length > 0),
    parapets: g.parapets.filter((parapet) => meets(parapet.under.outline) || meets(parapet.path)),
    walls: g.walls.filter((wall) => meets(wall.outline)),
    tables: g.tables.filter((table) => meets([...table.box])),
    floors: [...g.areas.map((area) => ({ name: `the standing area ${area.id}`, outline: area.outline, floor: area.floor, top: area.top })), ...g.decor.map((decor) => ({ name: `the decoration of shape ${decor.shapeIndex}`, outline: decor.outline, floor: decor.base, top: decor.top }))].filter((one) => meets(one.outline)),
  };
}

/** What the scene draws that an eye at (x, y, z) is nearer than `clear` to, by name; `null` for nothing. */
function obstacleAt(g: Near, x: number, y: number, z: number, clear: number): string | null {
  const r = g.room;
  // The room's walls and ceiling keep their own margin of 0.5 m.
  if (x < r.minX + 0.5 - 1e-9 || x > r.maxX - 0.5 + 1e-9 || z < r.minZ + 0.5 - 1e-9 || z > r.maxZ - 0.5 + 1e-9 || y > r.ceiling - 0.5 + 1e-9 || y < r.floor + clear) return 'the room';
  for (const seat of g.seats) {
    if (seat.standing) continue;
    if (y > seat.floor - clear && y < seat.floor + CHAIR_TOP + clear && chairReach(x, z, seat) < clear) return `the chair of ${seat.id} (${(y - seat.floor).toFixed(2)} m over its floor)`;
  }
  for (const { tread, quads } of g.treads) {
    if (!(y > tread.bottom - clear && y < tread.top + clear)) continue;
    if (quads.some((quad) => reachOf(x, z, quad) < clear)) return `the tread of ${tread.rowId} (${(y - tread.top).toFixed(2)} m over its top)`;
  }
  for (const parapet of g.parapets) {
    const { under } = parapet;
    if (y > under.bottom - clear && y < under.top + clear && reachOf(x, z, under.outline) < clear) return `the ${under.kind} under ${parapet.placeId} (${(y - under.bottom).toFixed(2)} m over its underside)`;
    if (y > parapet.base - clear && y < parapet.top + clear) {
      const p = parapet.path;
      for (let k = 0; k + 3 < p.length; k += 2) if (reachOf(x, z, [p[k] ?? 0, p[k + 1] ?? 0, p[k + 2] ?? 0, p[k + 3] ?? 0]) < clear + parapet.thickness / 2) return `the parapet of ${parapet.placeId}`;
    }
  }
  for (const wall of g.walls) if (y > wall.base - clear && y < wall.top + clear && reachOf(x, z, wall.outline) < clear) return `the ${wall.kind} of shape ${wall.shapeIndex}`;
  for (const table of g.tables) {
    const [x0, z0, x1, z1] = table.box;
    if (y > table.floor - clear && y < table.top + clear && reachOf(x, z, [x0, z0, x1, z0, x1, z1, x0, z1]) < clear) return `the table ${table.id}`;
  }
  for (const one of g.floors) if (y > one.floor - clear && y < one.top + clear && reachOf(x, z, one.outline) < clear) return `${one.name} (${(y - one.floor).toFixed(2)} m over its floor)`;
  return null;
}

/**
 * Each seat whose stepped-back eye comes too near something, with where: from 0.5 m back, `CLEAR`; nearer, the share
 * of it the way has come of 0.5 m, and never lower than the seat's own eye. Past `climbFrom`, 0.5 m unless a chart's
 * rows behind let its eyes climb gently from the seat itself, each seat whose eye climbs more than `CLIMB` a metre over
 * a centimetre of its way, with where.
 */
function sweep(g: VenueGeometry, seats: readonly GeoSeat[] = g.seats, climbFrom = FADE): string[] {
  const quads = new Map(g.treads.map((tread) => [tread, treadQuads(tread)]));
  const found: string[] = [];
  for (const seat of seats) {
    const look = seatLook(seat, g, DESKTOP[0], DESKTOP[1], NO_INSETS);
    const [ex, ez] = [look.eye.x + look.away[0] * look.backMost, look.eye.z + look.away[1] * look.backMost];
    const near = nearBox(g, quads, [Math.min(look.eye.x, ex), Math.min(look.eye.z, ez), Math.max(look.eye.x, ex), Math.max(look.eye.z, ez)]);
    const backs = Array.from({ length: Math.floor(look.backMost / 0.01) }, (_, k) => (k + 1) * 0.01);
    let before = { back: 0, y: look.eye.y };
    for (const back of [...backs, look.backMost]) {
      if (back <= 0) continue;
      const eye = lookEye({ ...look, back });
      const fading = back < FADE - 1e-9;
      const climb = (eye.y - before.y) / (back - before.back);
      const hit = fading && eye.y < look.eye.y - 1e-9 ? 'under the seat\'s own eye' : before.back >= climbFrom - 1e-9 && climb > CLIMB + 1e-6 ? `climbing ${climb.toFixed(2)} m a metre` : obstacleAt(near, eye.x, eye.y, eye.z, CLEAR * Math.min(1, back / FADE));
      if (hit !== null) {
        found.push(`${seat.id} ${back.toFixed(2)} m back, at ${eye.y.toFixed(2)} m: ${hit}`);
        break;
      }
      if (back - before.back > 1e-9) before = { back, y: eye.y };
    }
  }
  return found;
}

/** How far each seat steps back at most, in metres, to a centimetre. */
const reaches = (g: VenueGeometry, ids: readonly string[]): number[] => ids.map((id) => Number(seatLook(seatOf(g, id), g, DESKTOP[0], DESKTOP[1], NO_INSETS).backMost.toFixed(2)));

describe('the stepped-back eye of the view from a seat keeps clear of what the scene draws', () => {
  it('on theatre-50, every seat, its eye climbing at most 1 m a metre from the seat on; Stalls Row A Seat 5 steps back to the back wall\'s margin, 4.5 m, and Circle Row E Seat 5 0.9 m', () => {
    const g = geometryOf(sample('theatre-50'));
    expect(sweep(g, g.seats, 0)).toEqual([]);
    expect(reaches(g, ['S1-A-5', 'S2-E-5'])).toEqual([4.5, 0.9]);
    expect(seatLook(seatOf(g, 'S1-A-5'), g, DESKTOP[0], DESKTOP[1], NO_INSETS).backMost).toBeCloseTo(g.room.maxZ - 0.5 - (seatOf(g, 'S1-A-5').z + 0.1), 9);
  });

  it('on theatre-50 raked 35 cm a row, the default rake of a level above the first, and 60 cm, the most the format registers: every seat, its eye over the rows behind as they rise', () => {
    for (const rake of [35, 60]) {
      const g = geometryOf(withLevel(sample('theatre-50'), 'main', { rake }));
      expect(sweep(g), `${rake} cm a row`).toEqual([]);
    }
  });

  it('on balcony-2-levels and balcony-heights, every seat, the balcony\'s over its rows and the stalls\' under the balcony', () => {
    for (const name of ['balcony-2-levels', 'balcony-heights']) expect(sweep(geometryOf(sample(name))), name).toEqual([]);
  });

  it('on balcony-2-levels with eight balcony rows at its own pitch, every seat: the balcony\'s eyes over the rows behind as they rise 0.58 m a metre, and at 2.8 m up, the stalls\' front row stops short of the soffit over it', () => {
    const deep = geometryOf(deepBalcony());
    expect(deep.seats.length).toBe(120);
    expect(sweep(deep)).toEqual([]);
    const low = geometryOf(withLevel(deepBalcony(), 'balcony', { elevation: 280 }));
    expect(low.parapets.map((parapet) => [parapet.placeId, parapet.under.kind, Number(parapet.under.bottom.toFixed(2))])).toEqual([
      ['BL', 'soffit', 2.5],
      ['BR', 'soffit', 2.5],
    ]);
    expect(sweep(low)).toEqual([]);
    // Under the soffit at 2.5 m, the stalls' front row stops while the eye is lower than 0.5 m under it.
    for (const id of ['SL-A-3', 'SR-A-3']) {
      const seat = seatOf(low, id);
      const look = seatLook(seat, low, DESKTOP[0], DESKTOP[1], NO_INSETS);
      expect(look.backMost, id).toBeGreaterThan(1.5);
      expect(lookEye({ ...look, back: look.backMost }).y, id).toBeLessThanOrEqual(2.5 - 0.5 + 1e-9);
    }
  });

  it('under a level 2 m up made only of a standing area, or only of a decoration, every seat: the stalls\' eyes stop 0.5 m under its floor, where all 30 rose up through it: Stalls Row A Seat 5 steps back 0.85 m, where it went 4.5 m, to 2.5 m up', () => {
    for (const [what, parts] of [
      ['a standing area', { areas: [{ id: 'UA', name: 'Upper standing', capacity: 50, defaultCategory: 'B', shape: OVER }] }],
      // A level holds a section, an area or a table: this one a table of one seat, away to the side.
      ['a decoration', { shapes: [{ kind: 'decor', points: OVER }], tables: [{ id: 'UT', name: 'Upper table', defaultCategory: 'B', seats: [{ id: 'UT-1', label: '1', x: 1000, y: 300, rank: 1, flags: [] }] }] }],
    ] as const) {
      const g = geometryOf(withUpper(parts));
      const floor = [...g.areas, ...g.decor.map((decor) => ({ ...decor, floor: decor.base }))].find((one) => one.levelId === 'upper');
      if (floor === undefined) throw new Error(`no ${what} on the upper level`);
      expect(floor.floor, what).toBeCloseTo(2, 9);
      expect(sweep(g), what).toEqual([]);
      // No eye rises from under its floor to over it, and the stalls' front rows step back under it.
      const through = g.seats.filter((seat) => {
        const look = seatLook(seat, g, DESKTOP[0], DESKTOP[1], NO_INSETS);
        let under = false;
        for (let back = 0; back <= look.backMost + 1e-9; back += 0.01) {
          const eye = lookEye({ ...look, back: Math.min(back, look.backMost) });
          if (reachOf(eye.x, eye.z, floor.outline) > 0) continue;
          if (eye.y < floor.floor) under = true;
          else if (under) return true;
        }
        return false;
      });
      expect(through.map((seat) => seat.id), what).toEqual([]);
      expect(reaches(g, ['S1-A-5', 'S1-B-5']), what).toEqual([0.85, 0.3]);
      for (const id of ['S1-A-5', 'S1-B-5']) {
        const look = seatLook(seatOf(g, id), g, DESKTOP[0], DESKTOP[1], NO_INSETS);
        expect(lookEye({ ...look, back: look.backMost }).y, `${what}, ${id}`).toBeLessThan(floor.floor - 0.35);
      }
    }
  });

  it("on two sections in a row, the one behind raised 1.5 m on its own, every seat, the front section's eyes over its parapet and rows; read before that section is, its way went through that parapet, and the view finds it again once the section is read (view.test.ts); where it stands at its level's floor, as every section of the arena does, a section read changes no seat's way", () => {
    const whole = stateOf(frontAndBack(150));
    const g = buildVenueGeometry(whole, resolveHeights(whole));
    expect(sweep(g)).toEqual([]);
    const ways = (state: typeof whole, ids: (id: string) => boolean): string[] => {
      const built = buildVenueGeometry(state, resolveHeights(state));
      return built.seats.filter((seat) => ids(seat.id)).map((seat) => {
        const look = seatLook(seat, built, DESKTOP[0], DESKTOP[1], NO_INSETS);
        return `${seat.id} ${look.backMost} ${look.heights.join(' ')}`;
      });
    };
    const front = (state: typeof whole): typeof whole => ({ ...state, sections: { F: state.sections.F } });
    expect(ways(front(whole), (id) => id.startsWith('F-'))).not.toEqual(ways(whole, (id) => id.startsWith('F-')));
    const flat = stateOf(frontAndBack());
    expect(ways(front(flat), (id) => id.startsWith('F-'))).toEqual(ways(flat, (id) => id.startsWith('F-')));
    const arena = stateOf(generateArena());
    const read = Object.keys(arena.sections).filter((_, k) => k % 2 === 0);
    const some = (id: string): boolean => read.some((section) => id.startsWith(`${section}-`)) && Number(id.replace(/\D/g, '')) % 53 === 0;
    const half = { ...arena, sections: Object.fromEntries(read.map((id) => [id, arena.sections[id]])) };
    const unread = ways(half, some);
    expect(unread.length).toBeGreaterThan(100);
    expect(unread).toEqual(ways(arena, some));
  });

  it('on the other samples, every seat, and on the arena, a seat in every 97, each eye climbing at most 1 m a metre from the seat on', () => {
    for (const name of ['hall-50', 'club-12', 'mixed-floor', 'edges']) {
      const g = geometryOf(sample(name));
      expect(sweep(g, g.seats, 0), name).toEqual([]);
    }
    const arena = geometryOf(generateArena());
    expect(sweep(arena, arena.seats.filter((_, k) => k % 97 === 0), 0)).toEqual([]);
  });
});

