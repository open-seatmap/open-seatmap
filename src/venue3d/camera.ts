// The two cameras of the venue's view.
//
// The whole venue is an orbit about a point of the house. Its centre line runs
// from the stage's focus through the middle of the seats, and the camera
// stands behind the seats, at an azimuth from that line and a polar angle from
// the vertical that each preset gives, at the distance where every seat, the
// stage's front and the captions sit inside the rectangle the host's insets
// leave, found by halving, times 1.01. The rectangle's middle is the middle of
// the picture (a view offset), so the host's controls never cover the house.
// The buyer orbits within ±1.15 rad of the centre line and 0.32 to 1.22 rad
// from the vertical, dollies from where the seats under the point are 64 px
// apart (never nearer than 2.5 m) out to 1.5 times the fitted distance, and
// moves the point within the seats' box, a metre wider each way, from a
// metre under the lowest floor to 3 m over the highest.
//
// The view from a seat stands where the buyer's eyes would be, 1.15 m over
// the seat's floor (1.25 m in a wheelchair space, 1.60 m standing), 0.10 m
// behind it, and looks 1.2 m over the stage's deck: at its middle where the
// stage is less than 3 m deep, else 1.5 m upstage of the middle of its front.
// Where that look draws the middle of the stage's front edge, at the deck,
// lower than 10% of the way up the rectangle the insets leave, or not at all,
// as from the front rows, it first tilts down as far as draws it there, so
// that the stage itself is in the picture and not only the curtain over it.
// Until the buyer turns it, that tilt is found again for each size and
// placement of the picture.
// It turns, within ±1.25 rad of that way and between 0.55 rad down and 0.45
// rad up, with no roll. Its field of view starts at the one that is 60°
// across, held to 40-78°, and a zoom in narrows it to max(15°, a third of
// that); a step of the buttons or the keys that crosses that first field of
// view, either way, stops at it, so that as many steps in as steps out that
// moved the view come back to it, where a wheel's or a pinch's turn goes
// through it, and one that starts within 7.5% of it where such a turn left
// the view starts from it, a whole step. A zoom out widens it to min(1.5
// times it, 90°), and then steps the eye back from the seat, 1.5 m for each
// zoom step: along the reverse of the
// seat's facing, rising 0.3 m for each metre, or higher where that would not
// clear what stands behind: 0.35 m over the top of each chair, tread, raised
// floor, table, wall, standing area's floor or decoration within 0.6 m of it
// along the ground whose underside is lower than the eye, so that it follows the rows behind as they rise, and
// never lower than nearer the seat; that reach and clearance fade in over the
// first 0.5 m, from none at the seat's own eye, and from there on it climbs at
// most 1 m a metre, starting a climb earlier, never later (`stepBack`). It
// goes at most 6 m, never nearer than 0.5 m to the room's walls or its
// ceiling, and stops, on that way, while it is more than 0.5 m under the
// underside of a floor over it, a balcony's soffit or the floor of a standing
// area or a decoration on a level above, which no row may hold up, and 0.5 m
// off it along the ground. Stepped back, it looks at the point the
// seat's view looks at: the stage point its first look aims at, as far ahead
// of the seat's eye along the way the buyer turned it as the eye left the
// seat; a turn there turns it about its own eye, by as much as at the seat
// and within the same limits, which hold the buyer's turn. A zoom in brings the
// eye back to the seat before it narrows, a zoom's flight keeping to the way
// back; a flight to a seat lands at the seat's own eye.

import { Box3, MathUtils, Vector3, type PerspectiveCamera } from './three';
import type { CameraPreset, VenueInsets } from '../picker/index';
import { CHAIR_TOP } from './chair';
import { along, type GeoRoom, type GeoSeat, type VenueGeometry } from './geometry';
import { stagePoint } from './labels';

const { clamp, degToRad } = MathUtils;

/** Each preset's pose of the whole venue: azimuth from the centre line and polar angle from the vertical in radians, and the vertical field of view in degrees. */
export const PRESETS: Readonly<Record<CameraPreset, readonly [number, number, number]>> = { desktop: [0.3, 0.8, 30], panel: [0.24, 0.72, 34], phone: [0.06, 0.45, 28] };
/** How far the orbit turns from the centre line, the least and most polar angle, and how far the view from a seat turns and tilts, in radians. */
export const AZIMUTH = 1.15;
export const POLAR: readonly [number, number] = [0.32, 1.22];
export const YAW = 1.25;
export const PITCH: readonly [number, number] = [-0.55, 0.45];
/** How far up or down the stepped-back eye looks at most, in radians: short of straight, where its camera would have no way up. */
const LEVEL_MOST = 1.5;
/** The pitch of the seats under the orbit's point at its nearest, in CSS pixels; the nearest it comes in metres; and the farthest, as a share of the fitted distance. */
export const NEAREST_PX = 64;
export const NEAREST_M = 2.5;
export const FARTHEST = 1.5;
/** How far up the rectangle the insets leave the view from a seat first draws the middle of the stage's front edge, at the deck, at the least: a share of the rectangle's height, from its bottom. */
export const EDGE_UP = 0.1;
/** What a zoom step of a button or a key zooms by. */
export const ZOOM_STEP = 1.35;
/**
 * How far the eye of the view from a seat steps back past its widest field of view, in metres: at most, and for each
 * zoom step; how far it rises for each metre back; and how near it comes to the room's walls and ceiling, in metres.
 */
export const BACK_MOST = 6;
export const BACK_STEP = 1.5;
export const BACK_RISE = 0.3;
export const BACK_MARGIN = 0.5;
/**
 * How near a chair, a floor or a wall below the stepped-back eye lifts it, along the ground, and how far over its top it
 * lifts it, in metres; and how far apart along the step back the eye's height is found.
 */
export const BACK_REACH = 0.6;
export const BACK_CLEAR = 0.35;
export const BACK_SAMPLE = 0.05;
/**
 * How far back from the seat that reach and clearance fade in, from none at the seat's own eye, which may stand within
 * the reach of the chair behind; and how steeply the eye climbs at most past it, in metres a metre.
 */
export const BACK_FADE = 0.5;
export const BACK_CLIMB = 1;
/** The least step back that is one, in metres. */
export const BACK_SNAP = 1e-6;
/** A chair as `chair.ts` makes it, from the middle of its pan: how far it reaches behind its seat, ahead of it and to either side, in metres. */
const CHAIR_BEHIND = 0.45;
const CHAIR_AHEAD = 0.25;
const CHAIR_SIDE = 0.25;

/** Where the camera is, what it looks at, and its vertical field of view in degrees. */
export interface Pose {
  eye: Vector3;
  at: Vector3;
  fov: number;
}

/** The camera of the whole venue: its point, the centre line's angle, its azimuth from that line, its polar angle and its distance. */
export interface Orbit {
  at: Vector3;
  line: number;
  az: number;
  polar: number;
  dist: number;
  fov: number;
}

/**
 * The camera of the view from a seat: the seat's own eye, the way it first looks (`yaw0`), how far it has turned from
 * there, its tilt, its field of view now and at first, and whether the buyer has turned it (a drag or a key): until
 * then its tilt is its first, which a picture of another size or placement finds again. Past its widest field of view
 * its eye steps back from the seat's: `back` metres along `away`, a unit way along X and Z, the reverse of the seat's
 * facing, up to `backMost`, at the heights `heights` gives (`stepBack`); stepped back, it looks at the point `ahead`
 * metres from the seat's eye along its way.
 */
export interface Look {
  eye: Vector3;
  yaw0: number;
  yaw: number;
  pitch: number;
  fov: number;
  fov0: number;
  turned: boolean;
  ahead: number;
  away: readonly [number, number];
  back: number;
  backMost: number;
  /** The eye's height `k × BACK_SAMPLE` back from the seat's, for each `k` short of `backMost`, then at `backMost`: the seat's own eye's first. */
  heights: readonly number[];
  /** Stepped back, the turn and the tilt it had as its eye left the seat's; `null` at the seat. */
  aim: readonly [number, number] | null;
  /** Whether a turn of a wheel or a pinch moved its field of view last, where a step of the buttons or the keys did, or nothing. */
  loose?: boolean;
}

/** The field of view, in degrees, that is 60° across at an aspect, held to 40-78°. */
export const seatFov = (aspect: number): number => clamp(MathUtils.radToDeg(2 * Math.atan(Math.tan(Math.PI / 6) / aspect)), 40, 78);

/** The narrowest and the widest the view from a seat zooms to, from its first field of view. */
export const fovRange = (fov0: number): [number, number] => [Math.max(15, fov0 / 3), Math.min(fov0 * 1.5, 90)];

/** The way an angle about Y points, along X and Z. */
const way = (angle: number, length: number): Vector3 => new Vector3(Math.sin(angle) * length, 0, Math.cos(angle) * length);

export function orbitPose(o: Orbit): Pose {
  const eye = way(o.line + o.az, o.dist * Math.sin(o.polar)).add(o.at);
  eye.y += o.dist * Math.cos(o.polar);
  return { eye, at: o.at.clone(), fov: o.fov };
}

/**
 * The eye of the view from a seat: the seat's own, `back` metres along `away`, at the height `heights` gives there,
 * between its samples along a straight line.
 */
export function lookEye(l: Pick<Look, 'eye' | 'away' | 'back' | 'backMost' | 'heights'>): Vector3 {
  const { eye, away, back, backMost, heights } = l;
  let y = eye.y;
  if (back > 0 && heights.length > 1) {
    const k = Math.min(Math.floor(back / BACK_SAMPLE), heights.length - 2);
    const [from, to] = [k * BACK_SAMPLE, k + 2 === heights.length ? backMost : (k + 1) * BACK_SAMPLE];
    const [low, high] = [heights[k] ?? eye.y, heights[k + 1] ?? eye.y];
    y = to > from ? low + (high - low) * clamp((back - from) / (to - from), 0, 1) : high;
  }
  return new Vector3(eye.x + away[0] * back, y, eye.z + away[1] * back);
}

/**
 * How far the eye of the view from a seat may step back along `away`: `BACK_MOST`, or less where it would come nearer
 * than `BACK_MARGIN` to a wall of the room, or, rising `BACK_RISE` a metre, to its ceiling. `stepBack` stops it nearer
 * where what stands behind the seat lifts it more, or a floor above it comes too near.
 */
export function backReach(eye: Vector3, away: readonly [number, number], room: GeoRoom): number {
  let most = BACK_MOST;
  const wall = (from: number, rate: number, least: number, greatest: number): void => {
    if (rate > 0) most = Math.min(most, (greatest - BACK_MARGIN - from) / rate);
    else if (rate < 0) most = Math.min(most, (least + BACK_MARGIN - from) / rate);
  };
  wall(eye.x, away[0], room.minX, room.maxX);
  wall(eye.z, away[1], room.minZ, room.maxZ);
  wall(eye.y, BACK_RISE, room.floor, room.ceiling);
  return Math.max(0, most);
}

/**
 * Something the scene draws that the stepped-back eye keeps clear of: the ground it covers, as polygons of X and Z
 * pairs each with its box (the least X and Z, then the most); the height of its top, or of the top of what stands on
 * it, and of its underside.
 */
interface Solid {
  parts: readonly { ring: readonly number[]; box: readonly [number, number, number, number] }[];
  top: number;
  under: number;
}

/** A polygon of X and Z pairs with its box. */
function partOf(ring: readonly number[]): Solid['parts'][number] {
  let [x0, z0, x1, z1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let k = 0; k + 1 < ring.length; k += 2) {
    const [x, z] = [ring[k] ?? 0, ring[k + 1] ?? 0];
    [x0, z0, x1, z1] = [Math.min(x0, x), Math.min(z0, z), Math.max(x1, x), Math.max(z1, z)];
  }
  return { ring, box: [x0, z0, x1, z1] };
}

/** How far a point is from a polygon of X and Z pairs, along the ground: 0 inside it. */
function reachOf(x: number, z: number, ring: readonly number[]): number {
  let within = false;
  let least = Infinity;
  const count = ring.length >> 1;
  for (let i = 0, j = count - 1; i < count; j = i, i += 1) {
    const [ax, az, bx, bz] = [ring[2 * j] ?? 0, ring[2 * j + 1] ?? 0, ring[2 * i] ?? 0, ring[2 * i + 1] ?? 0];
    if (bz > z !== az > z && x < ((ax - bx) * (z - bz)) / (az - bz) + bx) within = !within;
    const [ex, ez] = [bx - ax, bz - az];
    const length = ex * ex + ez * ez;
    const t = length === 0 ? 0 : clamp(((x - ax) * ex + (z - az) * ez) / length, 0, 1);
    least = Math.min(least, Math.hypot(x - ax - t * ex, z - az - t * ez));
  }
  return within ? 0 : least;
}

/**
 * A tread's top as the scene draws it, a quadrilateral a step of its path, each point moved along its normal toward
 * the row's facing by `ahead` and away from it by `behind`.
 */
function treadParts(path: readonly number[], facing: readonly [number, number], behind: number, ahead: number): Solid['parts'] {
  const points = along(path, facing);
  const parts: Solid['parts'][number][] = [];
  for (let k = 0; k + 1 < points.length; k += 1) {
    const [a, b] = [points[k], points[k + 1]];
    if (a !== undefined && b !== undefined) parts.push(partOf([a.x - a.nx * behind, a.z - a.nz * behind, b.x - b.nx * behind, b.z - b.nz * behind, b.x + b.nx * ahead, b.z + b.nz * ahead, a.x + a.nx * ahead, a.z + a.nz * ahead]));
  }
  return parts;
}

/**
 * What the scene draws that the stepped-back eye keeps clear of, near a box of the ground (the least X and Z, then the
 * most): each row's tread, as deep as its own reach or its chairs', and its chairs, the row's length (a row's chairs
 * stand on its tread whether its section is read or not); the floor under each parapet, with the parapet's top; each
 * table, the chairs at it, each wall, each standing area's floor and decoration, from their level's floor up, which
 * no row may hold up on a level above, and the stage's deck. A tread's underside is the ground where a block stands under
 * its floor, the soffit's where one hangs under it, else its own foot, its section's floor. Only the parts whose boxes
 * meet the box are kept, and a tread whose path lies far from it is passed over before its parts are made.
 */
function solidsNear(g: VenueGeometry, [x0, z0, x1, z1]: readonly [number, number, number, number]): { solid: Solid; rings: (readonly number[])[] }[] {
  const solids: Solid[] = [];
  const unders = new Map(g.parapets.map((parapet) => [parapet.placeId, parapet.under]));
  for (const tread of g.treads) {
    const deep = Math.max(tread.front, tread.back, CHAIR_BEHIND);
    // The box of the tread's line, as of a polygon's points.
    const [a, b, c, d] = partOf(tread.path).box;
    if (a - deep > x1 || c + deep < x0 || b - deep > z1 || d + deep < z0) continue;
    const below = unders.get(tread.placeId);
    const under = below === undefined ? tread.bottom : below.kind === 'block' ? below.bottom : Math.min(tread.bottom, below.bottom);
    solids.push({ parts: treadParts(tread.path, tread.facing, Math.max(tread.back, CHAIR_BEHIND), Math.max(tread.front, CHAIR_AHEAD)), top: tread.top, under });
    solids.push({ parts: treadParts(tread.path, tread.facing, CHAIR_BEHIND, CHAIR_AHEAD), top: tread.top + CHAIR_TOP, under });
  }
  for (const parapet of g.parapets) solids.push({ parts: [partOf(parapet.under.outline)], top: parapet.top, under: parapet.under.bottom });
  for (const table of g.tables) {
    const [tx0, tz0, tx1, tz1] = table.box;
    solids.push({ parts: [partOf([tx0, tz0, tx1, tz0, tx1, tz1, tx0, tz1])], top: table.top, under: table.floor });
  }
  for (const seat of g.seats) {
    if (seat.rowId !== null || seat.standing || seat.x < x0 - 1 || seat.x > x1 + 1 || seat.z < z0 - 1 || seat.z > z1 + 1) continue;
    const [fx, fz] = seat.facing;
    const corner = (ahead: number, side: number): [number, number] => [seat.x + fx * ahead - fz * side, seat.z + fz * ahead + fx * side];
    solids.push({ parts: [partOf([...corner(CHAIR_AHEAD, CHAIR_SIDE), ...corner(CHAIR_AHEAD, -CHAIR_SIDE), ...corner(-CHAIR_BEHIND, -CHAIR_SIDE), ...corner(-CHAIR_BEHIND, CHAIR_SIDE)])], top: seat.floor + CHAIR_TOP, under: seat.floor });
  }
  for (const wall of g.walls) solids.push({ parts: [partOf(wall.outline)], top: wall.top, under: wall.base });
  // A standing area's floor and a decoration, which stand on a level's floor whether a row holds it up or not.
  for (const area of g.areas) solids.push({ parts: [partOf(area.outline)], top: area.top, under: area.floor });
  for (const decor of g.decor) solids.push({ parts: [partOf(decor.outline)], top: decor.top, under: decor.base });
  const stage = g.stage;
  if (stage !== null) solids.push({ parts: [stage.outline, ...(stage.extension === null ? [] : [stage.extension])].map(partOf), top: stage.top, under: stage.base });
  const near: { solid: Solid; rings: (readonly number[])[] }[] = [];
  for (const solid of solids) {
    const rings = solid.parts.filter(({ box }) => box[0] <= x1 && box[2] >= x0 && box[1] <= z1 && box[3] >= z0).map(({ ring }) => ring);
    if (rings.length > 0) near.push({ solid, rings });
  }
  return near;
}

/**
 * The way the eye of the view from a seat steps back from `eye` along `away`: how far, and its height every
 * `BACK_SAMPLE` metres and at the end. First the height each sample needs: the most of the height the sample before
 * needs, of `eye`'s height and `BACK_RISE` for each metre back, and of `BACK_CLEAR` over the top of each chair, tread,
 * raised floor, table, wall or deck within `BACK_REACH` of it along the ground whose underside is lower than that
 * height before (a row of its own level, a block under a raised floor), the reach and the clearance a share of
 * themselves nearer the seat than `BACK_FADE`, as far back as it has come of that; so it follows the rows behind as
 * they rise, and is never lower than nearer the seat. Then each height is raised to no less than each later one less
 * `BACK_CLIMB` for each metre between them, from `BACK_FADE` on, so that it climbs at most that steeply, a climb
 * starting earlier and never later; and nearer the seat to the steepest straight line from `eye` to a height after it,
 * up to the first at `BACK_FADE`, so that the climb starts at the seat and only eases.
 * It stops at the sample before the first whose height so found would come within `BACK_MARGIN` of the underside of
 * anything within `BACK_MARGIN` along the ground whose underside is not lower than the height needed before (a
 * balcony's soffit, its rows, its wall), or of the ceiling, and the heights are found again for the way that is left;
 * and at `backReach`, the room's walls and `BACK_MOST`, at most.
 */
export function stepBack(eye: Vector3, away: readonly [number, number], g: VenueGeometry): { backMost: number; heights: number[] } {
  const reach = backReach(eye, away, g.room);
  if (!(reach > 0)) return { backMost: 0, heights: [eye.y] };
  // What lies near the way back: the parts whose boxes come within `BACK_REACH` of its box.
  const [ex, ez] = [eye.x + away[0] * reach, eye.z + away[1] * reach];
  const near = solidsNear(g, [Math.min(eye.x, ex) - BACK_REACH, Math.min(eye.z, ez) - BACK_REACH, Math.max(eye.x, ex) + BACK_REACH, Math.max(eye.z, ez) + BACK_REACH]);
  const within = (rings: (readonly number[])[], x: number, z: number, most: number): boolean => rings.some((ring) => reachOf(x, z, ring) <= most);
  /** Whether a height `back` metres back comes too near the underside of what is over it, as the height `below` needed before sees it, or the ceiling. */
  const stops = (height: number, back: number, below: number): boolean => {
    const [x, z] = [eye.x + away[0] * back, eye.z + away[1] * back];
    return height > g.room.ceiling - BACK_MARGIN || near.some(({ solid, rings }) => solid.under >= below && height > solid.under - BACK_MARGIN && within(rings, x, z, BACK_MARGIN));
  };
  const backs = [0];
  const needs = [eye.y];
  for (let k = 1; ; k += 1) {
    const back = k * BACK_SAMPLE >= reach - 1e-9 ? reach : k * BACK_SAMPLE;
    const [x, z] = [eye.x + away[0] * back, eye.z + away[1] * back];
    const y = needs[k - 1] as number;
    const fade = Math.min(1, back / BACK_FADE);
    let height = Math.max(y, eye.y + BACK_RISE * back);
    for (const { solid, rings } of near) if (solid.under < y && solid.top + BACK_CLEAR * fade > height && within(rings, x, z, BACK_REACH * fade)) height = solid.top + BACK_CLEAR * fade;
    if (stops(height, back, y)) break;
    backs.push(back);
    needs.push(height);
    if (back === reach) break;
  }
  for (let end = needs.length; ; ) {
    const heights = needs.slice(0, end);
    // From the end in: the climb at most `BACK_CLIMB` a metre from `BACK_FADE` on, and nearer the seat the steepest
    // straight line from its eye to a height after, up to the first at `BACK_FADE`, so that it climbs from the seat on.
    let rise = 0;
    for (let k = end - 2; k > 0; k -= 1) {
      const back = backs[k] as number;
      const [next, after] = [heights[k + 1] as number, backs[k + 1] as number];
      if (back < BACK_FADE - 1e-9) rise = Math.max(rise, (next - eye.y) / after);
      heights[k] = Math.max(heights[k] as number, back < BACK_FADE - 1e-9 ? eye.y + rise * back : next - BACK_CLIMB * (after - back));
    }
    let k = 1;
    while (k < end && !stops(heights[k] as number, backs[k] as number, needs[k - 1] as number)) k += 1;
    if (k === end) return { backMost: backs[end - 1] as number, heights };
    end = k;
  }
}

/** The way a turn about Y and a tilt point, a unit vector. */
function pointing(yaw: number, pitch: number): Vector3 {
  const to = way(yaw, Math.cos(pitch));
  to.y = Math.sin(pitch);
  return to;
}

export function lookPose(l: Look): Pose {
  const eye = lookEye(l);
  if (l.back <= 0) return { eye, at: pointing(l.yaw0 + l.yaw, l.pitch).add(eye), fov: l.fov };
  // Stepped back, the eye looks at the point the seat's view looked at as it left the seat, `ahead` metres from the
  // seat's eye along the way it was turned then (`aim`), turned at its own eye as far as the buyer has turned since.
  const [yaw, pitch] = l.aim ?? [l.yaw, l.pitch];
  const to = pointing(l.yaw0 + yaw, pitch).multiplyScalar(l.ahead).add(l.eye).sub(eye);
  const tilt = clamp(Math.atan2(to.y, Math.hypot(to.x, to.z)) + l.pitch - pitch, -LEVEL_MOST, LEVEL_MOST);
  return { eye, at: pointing(Math.atan2(to.x, to.z) + l.yaw - yaw, tilt).add(eye), fov: l.fov };
}

/**
 * A zoom's flight in the view from a seat, from one look to another of the same seat and the same way back: the look at
 * a share of its time, whose step back, field of view, turn and tilt each move along the eased share, so that the eye
 * keeps to the way back `stepBack` found, over the rows behind, and never cuts across it.
 */
export function lookFlight(from: Look, to: Look, ease: (t: number) => number): (share: number) => Look {
  return (share) => {
    const s = ease(clamp(share, 0, 1));
    if (s >= 1) return to;
    const along = (a: number, b: number): number => a + (b - a) * s;
    // On the way in to the seat, the turn it had as it left the seat, which the look it goes to no longer has.
    return { ...to, aim: to.aim ?? from.aim, back: along(from.back, to.back), fov: along(from.fov, to.fov), yaw: along(from.yaw, to.yaw), pitch: along(from.pitch, to.pitch) };
  };
}

/** Puts a camera at a pose, its picture `w` × `h` CSS pixels with the middle of what the insets leave as its middle. */
export function placeCamera(camera: PerspectiveCamera, pose: Pose, w: number, h: number, insets: VenueInsets, far: number): void {
  camera.fov = pose.fov;
  camera.aspect = w / h;
  camera.near = 0.05;
  camera.far = far;
  camera.setViewOffset(w, h, (insets.right - insets.left) / 2, (insets.bottom - insets.top) / 2, w, h);
  camera.position.copy(pose.eye);
  camera.lookAt(pose.at);
  camera.updateMatrixWorld();
}

/** How near and how far the orbit dollies: where seats `spacing` metres apart are 64 px apart at its point, never nearer than 2.5 m, and 1.5 times the fitted distance. */
export function dollyRange(fov: number, h: number, spacing: number, fitted: number): [number, number] {
  const far = FARTHEST * fitted;
  return [Math.min(far, Math.max(NEAREST_M, (spacing * h) / 2 / Math.tan(degToRad(fov) / 2) / NEAREST_PX)), far];
}

/** An orbit with its angles held to their limits and its distance to `range`. */
export const heldOrbit = (o: Orbit, range: readonly [number, number]): Orbit => ({ ...o, az: clamp(o.az, -AZIMUTH, AZIMUTH), polar: clamp(o.polar, POLAR[0], POLAR[1]), dist: clamp(o.dist, range[0], range[1]) });

/**
 * A look with its turn and tilt held to their limits, its step back to its reach, and its field of view to its range:
 * its widest while it is stepped back. A step back of less than `BACK_SNAP` is none: as many turns of a wheel in as
 * out leave a remainder of the order of 1e-16 m, which would keep the eye off the seat's own.
 */
export function heldLook(l: Look): Look {
  const [least, most] = fovRange(l.fov0);
  const held = clamp(l.back, 0, l.backMost);
  const back = held < BACK_SNAP ? 0 : held;
  const [yaw, pitch] = [clamp(l.yaw, -YAW, YAW), clamp(l.pitch, PITCH[0], PITCH[1])];
  // The turn and tilt it had as it left the seat, which a step back keeps; none at the seat.
  const aim = back > 0 ? (l.aim ?? [yaw, pitch]) : null;
  return { ...l, yaw, pitch, back, aim, fov: back > 0 ? most : clamp(l.fov, least, most) };
}

/**
 * A look zoomed by `factor`, in where it is more than 1 and out where it is less: out, its field of view widens to its
 * widest, and then its eye steps back, `BACK_STEP` for each zoom step; in, its eye comes back to the seat's, and then
 * its field of view narrows. A step of the buttons or the keys (`step`) starts from the first field of view where it
 * starts at it, or within 7.5% of it (about a quarter of a step either way) where a wheel's or a pinch's turn moved the
 * view last (`loose`); else, where it reaches or crosses the first, either way, it stops at it, so that as many steps
 * in as steps out that moved the view bring it back to its first, though a step in from 90° may land within 7.5% of it;
 * a wheel's or a pinch's turn goes through it.
 */
export function zoomedLook(l: Look, factor: number, step?: boolean): Look {
  const widest = fovRange(l.fov0)[1];
  if (l.back > 0 || (factor < 1 && l.fov >= widest - 1e-9)) return heldLook({ ...l, back: l.back - (BACK_STEP * Math.log(factor)) / Math.log(ZOOM_STEP) });
  const off = l.fov - l.fov0;
  const near = step && Math.abs(off) < (l.loose ? 0.075 * l.fov0 : 1e-9);
  const fov = (near ? l.fov0 : l.fov) / factor;
  return heldLook({ ...l, loose: !step, fov: step && !near && (fov - l.fov0) * off < 1e-9 ? l.fov0 : fov });
}

/** The angle about Y of the centre line, from the stage's focus through the middle of the points; straight down the chart's y with no stage. */
export function centreLine(g: VenueGeometry, points: Vector3[]): number {
  const middle = new Box3().setFromPoints(points).getCenter(new Vector3());
  return g.stageFocus === null ? 0 : Math.atan2(middle.x - g.stageFocus[0], middle.z - g.stageFocus[1]);
}

/**
 * What the fit holds inside the picture: each row's first, middle and last
 * point (its tread's ends reach 0.6 m past its end seats) and each seat at a
 * table, at its floor and at a chair's top; the ends of the stage's front
 * and the point its label stands at; and the points the captions stand at.
 */
export function fitPoints(g: VenueGeometry, captions: readonly { point: Vector3 }[]): Vector3[] {
  const points: Vector3[] = [];
  const seat = (x: number, y: number, z: number): void => {
    points.push(new Vector3(x, y, z), new Vector3(x, y + CHAIR_TOP, z));
  };
  for (const tread of g.treads) {
    const count = tread.path.length >> 1;
    for (const k of new Set([0, count >> 1, count - 1])) seat(tread.path[2 * k] ?? 0, tread.top, tread.path[2 * k + 1] ?? 0);
  }
  for (const one of g.seats) if (one.rowId === null) seat(one.x, one.floor, one.z);
  const stage = g.stage;
  if (stage !== null) points.push(new Vector3(stage.front[0], stage.top, stage.front[1]), new Vector3(stage.front[2], stage.top, stage.front[3]), stagePoint(stage));
  for (const caption of captions) points.push(caption.point);
  return points;
}

/** The fitted orbit of a preset, a step at a time: the generator yields after every 8 halvings. */
export function* fitSteps(points: Vector3[], line: number, preset: CameraPreset, w: number, h: number, insets: VenueInsets, camera: PerspectiveCamera): Generator<void, Orbit> {
  const [az, polar, fov] = PRESETS[preset];
  const at = new Box3().setFromPoints(points).getCenter(new Vector3());
  const seen = new Vector3();
  const fits = (dist: number): boolean => {
    placeCamera(camera, orbitPose({ at, line, az, polar, dist, fov }), w, h, insets, 1e7);
    return points.every((point) => {
      seen.copy(point).project(camera);
      const x = ((seen.x + 1) / 2) * w;
      const y = ((1 - seen.y) / 2) * h;
      return seen.z > -1 && seen.z < 1 && x >= insets.left && x <= w - insets.right && y >= insets.top && y <= h - insets.bottom;
    });
  };
  let [near, far] = [0, 1e5];
  for (let k = 0; k < 48; k += 1) {
    const mid = (near + far) / 2;
    if (fits(mid)) far = mid;
    else near = mid;
    if ((k + 1) % 8 === 0) yield;
  }
  return { at, line, az, polar, dist: far * 1.01, fov };
}

/** The fitted orbit of a preset: the distance at which every point sits inside what the insets leave, found by halving, times 1.01. */
export function fitOrbit(points: Vector3[], line: number, preset: CameraPreset, w: number, h: number, insets: VenueInsets, camera: PerspectiveCamera): Orbit {
  const steps = fitSteps(points, line, preset, w, h, insets, camera);
  for (;;) {
    const step = steps.next();
    if (step.done === true) return step.value;
  }
}

/**
 * The view from a seat, looking at the stage, in a picture `w` × `h` CSS pixels with the host's insets; where that look
 * draws the middle of the stage's front edge, at the deck, lower than `EDGE_UP` of the way up the rectangle the insets
 * leave, tilted down as far as draws it there, the picture's middle being that rectangle's as `placeCamera` places it.
 * Its eye is the seat's own, not stepped back, and steps back as `stepBack` finds.
 */
export function seatLook(seat: GeoSeat, g: VenueGeometry, w: number, h: number, insets: VenueInsets): Look {
  const [fx, fz] = seat.facing;
  const eye = new Vector3(seat.x - fx * 0.1, seat.floor + (seat.standing ? 1.6 : seat.flags.includes('wheelchair') ? 1.25 : 1.15), seat.z - fz * 0.1);
  const stage = g.stage;
  const fov = seatFov(w / h);
  let to = new Vector3(eye.x + fx * 10, eye.y, eye.z + fz * 10);
  let edge = Infinity;
  if (stage !== null) {
    const [ax, az, bx, bz] = stage.front;
    const [ux, uz] = stage.upstage;
    const [mx, mz] = [(ax + bx) / 2, (az + bz) / 2];
    let deep = 0;
    for (let k = 0; k + 1 < stage.outline.length; k += 2) deep = Math.max(deep, ((stage.outline[k] ?? 0) - mx) * ux + ((stage.outline[k + 1] ?? 0) - mz) * uz);
    to = deep < 3 ? new Vector3(stage.focus[0], stage.top + 1.2, stage.focus[1]) : new Vector3(mx + ux * 1.5, stage.top + 1.2, mz + uz * 1.5);
    // The edge's middle, ahead of the eye along the way the view first looks, and how far under the picture's middle
    // it is drawn: the picture's middle is `(insets.top - insets.bottom) / 2` below its centre, and a point at an
    // angle `a` under the camera's axis is drawn `tan(a) / tan(fov / 2)` of the picture's half below that middle.
    const yaw = Math.atan2(to.x - eye.x, to.z - eye.z);
    const ahead = (mx - eye.x) * Math.sin(yaw) + (mz - eye.z) * Math.cos(yaw);
    const under = h - insets.bottom - EDGE_UP * (h - insets.top - insets.bottom) - (h + insets.top - insets.bottom) / 2;
    if (ahead > 0) edge = Math.atan2(stage.top - eye.y, ahead) + Math.atan((under / (h / 2)) * Math.tan(degToRad(fov) / 2));
  }
  const d = to.sub(eye);
  // A seat's facing is a unit way: its eye steps back along its reverse.
  const away: readonly [number, number] = [-fx, -fz];
  const { backMost, heights } = stepBack(eye, away, g);
  return { eye, yaw0: Math.atan2(d.x, d.z), yaw: 0, pitch: clamp(Math.min(Math.atan2(d.y, Math.hypot(d.x, d.z)), edge), PITCH[0], PITCH[1]), fov, fov0: fov, turned: false, ahead: d.length(), away, back: 0, backMost, heights, aim: null };
}
