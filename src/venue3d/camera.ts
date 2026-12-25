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
// that). A zoom out widens it to min(1.5 times it, 90°), and then steps the
// eye back from the seat, 1.5 m for each zoom step: along the reverse of the
// seat's facing, rising 0.3 m for each metre so that it clears the rows
// behind, at most 6 m, and never nearer than 0.5 m to the room's walls or its
// ceiling. Stepped back, it looks at the point the seat's view looks at: the
// stage point its first look aims at, as far ahead of the seat's eye along
// the way the buyer turned it. A zoom in brings the eye back to the seat
// before it narrows; a flight to a seat lands at the seat's own eye.

import { Box3, MathUtils, Vector3, type PerspectiveCamera } from 'three';
import type { CameraPreset, VenueInsets } from '../picker/index';
import { CHAIR_TOP } from './chair';
import type { GeoRoom, GeoSeat, VenueGeometry } from './geometry';
import { stagePoint } from './labels';

const { clamp, degToRad } = MathUtils;

/** Each preset's pose of the whole venue: azimuth from the centre line and polar angle from the vertical in radians, and the vertical field of view in degrees. */
export const PRESETS: Readonly<Record<CameraPreset, readonly [number, number, number]>> = { desktop: [0.3, 0.8, 30], panel: [0.24, 0.72, 34], phone: [0.06, 0.45, 28] };
/** How far the orbit turns from the centre line, the least and most polar angle, and how far the view from a seat turns and tilts, in radians. */
export const AZIMUTH = 1.15;
export const POLAR: readonly [number, number] = [0.32, 1.22];
export const YAW = 1.25;
export const PITCH: readonly [number, number] = [-0.55, 0.45];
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
 * facing, up to `backMost`; stepped back, it looks at the point `ahead` metres from the seat's eye along its way.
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

/** The eye of the view from a seat: the seat's own, `back` metres along `away` and `BACK_RISE` higher for each. */
export const lookEye = (l: Pick<Look, 'eye' | 'away' | 'back'>): Vector3 => new Vector3(l.eye.x + l.away[0] * l.back, l.eye.y + BACK_RISE * l.back, l.eye.z + l.away[1] * l.back);

/**
 * How far the eye of the view from a seat may step back along `away`: `BACK_MOST`, or less where it would come nearer
 * than `BACK_MARGIN` to a wall of the room or to its ceiling.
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

export function lookPose(l: Look): Pose {
  const to = way(l.yaw0 + l.yaw, Math.cos(l.pitch));
  to.y = Math.sin(l.pitch);
  const eye = lookEye(l);
  // Stepped back, the eye looks at the point the seat's view looks at, `ahead` metres from the seat's eye along its way.
  if (l.back > 0) to.multiplyScalar(l.ahead).add(l.eye).sub(eye).normalize();
  return { eye, at: to.add(eye), fov: l.fov };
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

/** A look with its turn and tilt held to their limits, its step back to its reach, and its field of view to its range: its widest while it is stepped back. */
export function heldLook(l: Look): Look {
  const [least, most] = fovRange(l.fov0);
  const back = clamp(l.back, 0, l.backMost);
  return { ...l, yaw: clamp(l.yaw, -YAW, YAW), pitch: clamp(l.pitch, PITCH[0], PITCH[1]), back, fov: back > 0 ? most : clamp(l.fov, least, most) };
}

/**
 * A look zoomed by `factor`, in where it is more than 1 and out where it is less: out, its field of view widens to its
 * widest, and then its eye steps back, `BACK_STEP` for each zoom step; in, its eye comes back to the seat's, and then
 * its field of view narrows.
 */
export function zoomedLook(l: Look, factor: number): Look {
  const widest = fovRange(l.fov0)[1];
  if (l.back > 0 || (factor < 1 && l.fov >= widest - 1e-9)) return heldLook({ ...l, back: l.back - (BACK_STEP * Math.log(factor)) / Math.log(ZOOM_STEP) });
  return heldLook({ ...l, fov: l.fov / factor });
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
 * Its eye is the seat's own, not stepped back, and steps back at most as far as `backReach` leaves inside the room.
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
  return { eye, yaw0: Math.atan2(d.x, d.z), yaw: 0, pitch: clamp(Math.min(Math.atan2(d.y, Math.hypot(d.x, d.z)), edge), PITCH[0], PITCH[1]), fov, fov0: fov, turned: false, ahead: d.length(), away, back: 0, backMost: backReach(eye, away, g.room) };
}
