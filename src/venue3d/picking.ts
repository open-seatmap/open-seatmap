// Which seat a tap or a click means. A mouse's click is cast against an
// invisible box of 0.5 × 0.9 × 0.5 m at each seat, a mesh of its own and never
// a chair's; with none hit, the seat whose point 0.62 m over its floor is
// drawn nearest the click, within 20 px. A finger or a pen takes the box it
// hits, else the nearest seat within max(22 px, half the pitch there). Each is
// told with its pitch: how far the seat is drawn from the nearest seat drawn
// beside it, in CSS pixels; for a seat with none near, from where a seat at
// its own spacing beside it in its row would be.

import { Box3, BoxGeometry, InstancedMesh, Matrix4, MeshBasicMaterial, Raycaster, Sphere, Vector2, Vector3, type PerspectiveCamera } from './three';
import type { GeoSeat } from './geometry';

/** How far from a seat's point a mouse's click still means it, and the least a finger's does, in CSS pixels. */
export const FINE_PX = 20;
export const COARSE_PX = 22;
/** How high over its floor a seat's point is, in metres: where a tap aims and where the view says a seat is drawn. */
export const SEAT_POINT = 0.62;

/** How many boxes are placed between two steps. */
const BOX_STEP = 2000;

/**
 * The invisible boxes the clicks are cast against, one for each seat, turned to its facing, a step at a time: the
 * generator yields after every 2,000 boxes placed. What they all lie in, the sphere a ray is tried against first, is
 * measured from the seats' points as they are placed.
 */
export function* seatBoxSteps(seats: readonly GeoSeat[]): Generator<void, InstancedMesh> {
  const boxes = new InstancedMesh(new BoxGeometry(0.5, 0.9, 0.5).translate(0, 0.45, 0), new MeshBasicMaterial(), seats.length);
  const matrix = new Matrix4();
  const around = new Box3();
  const at = new Vector3();
  for (let i = 0; i < seats.length; i += 1) {
    const seat = seats[i] as GeoSeat;
    boxes.setMatrixAt(i, matrix.makeRotationY(Math.atan2(seat.facing[0], seat.facing[1])).setPosition(seat.x, seat.floor, seat.z));
    around.expandByPoint(at.set(seat.x, seat.floor, seat.z));
    if ((i + 1) % BOX_STEP === 0) yield;
  }
  boxes.visible = false;
  // A box reaches 0.36 m from its seat's point across the floor, whichever way it is turned, and 0.9 m up.
  if (!around.isEmpty()) around.expandByVector(at.set(0.36, 0, 0.36)).max.y += 0.9;
  boxes.boundingSphere = around.getBoundingSphere(new Sphere());
  return boxes;
}

/** The boxes of `seatBoxSteps`, made at once. */
export function seatBoxes(seats: readonly GeoSeat[]): InstancedMesh {
  const steps = seatBoxSteps(seats);
  for (;;) {
    const step = steps.next();
    if (step.done === true) return step.value;
  }
}

/** Where a point is drawn, in CSS pixels from the picture's top left corner; `null` behind the camera or past its far plane. */
export function screenOf(point: Vector3, camera: PerspectiveCamera, w: number, h: number): Vector2 | null {
  const seen = point.clone().project(camera);
  return seen.z > -1 && seen.z < 1 ? new Vector2(((seen.x + 1) / 2) * w, ((1 - seen.y) / 2) * h) : null;
}

/** A seat's point, 0.62 m over its floor. */
export const seatPoint = (seat: GeoSeat): Vector3 => new Vector3(seat.x, seat.floor + SEAT_POINT, seat.z);

/** How far apart seats are drawn at a seat, of `seats`, in CSS pixels; 0 where it is not drawn. */
export function pitchOf(seat: GeoSeat, camera: PerspectiveCamera, w: number, h: number, seats: readonly GeoSeat[]): number {
  const at = seatPoint(seat);
  const here = screenOf(at, camera, w, h);
  const beside = screenOf(at.clone().add(new Vector3(seat.facing[1] * seat.spacing, 0, -seat.facing[0] * seat.spacing)), camera, w, h);
  if (here === null || beside === null) return 0;
  let pitch = here.distanceTo(beside);
  const reach = 2 * Math.max(seat.spacing, seat.rowSpacing);
  for (const other of seats) {
    if (other === seat || Math.abs(other.x - seat.x) > reach || Math.abs(other.z - seat.z) > reach || Math.abs(other.floor - seat.floor) > reach) continue;
    const there = screenOf(seatPoint(other), camera, w, h);
    if (there !== null) pitch = Math.min(pitch, here.distanceTo(there));
  }
  return pitch;
}

/** The seat a tap at (x, y) means, of those `shown` lets it mean, with its pitch (0 where `pitched` is false, as for a mouse that only hovers); `null` for none. */
export function pickSeat(x: number, y: number, coarse: boolean, camera: PerspectiveCamera, w: number, h: number, seats: readonly GeoSeat[], boxes: InstancedMesh, shown: (seat: GeoSeat) => boolean, pitched = true): { seat: GeoSeat; pitch: number } | null {
  const ray = new Raycaster();
  ray.setFromCamera(new Vector2((x / w) * 2 - 1, 1 - (y / h) * 2), camera);
  boxes.updateMatrixWorld();
  const hit = ray.intersectObject(boxes).find((one) => one.instanceId !== undefined && seats[one.instanceId] !== undefined && shown(seats[one.instanceId] as GeoSeat));
  let seat = hit === undefined ? undefined : seats[hit.instanceId as number];
  let best = 0;
  if (seat === undefined) {
    best = Infinity;
    for (const one of seats) {
      const at = shown(one) ? screenOf(seatPoint(one), camera, w, h) : null;
      const away = at === null ? Infinity : Math.hypot(at.x - x, at.y - y);
      if (away < best) [best, seat] = [away, one];
    }
  }
  if (seat === undefined) return null;
  const pitch = coarse || pitched ? pitchOf(seat, camera, w, h, seats) : 0;
  return best > (coarse ? Math.max(COARSE_PX, pitch / 2) : FINE_PX) ? null : { seat, pitch };
}
