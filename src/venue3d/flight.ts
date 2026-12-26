// The camera's flights. A flight follows a quadratic Bézier from where the
// camera is to where it goes, its middle raised over the higher end by 1.2 m
// between the whole venue and a seat, or 0.6 m from seat to seat; what it
// looks at and its field of view move along the same eased share. From the
// whole venue to a seat takes 1,400 ms, back 1,100 ms and from seat to seat
// 900 ms, eased in and out by a cube; the opening dolly takes 600 ms, a zoom
// button's step 260 ms and a zoom about a tapped seat 380 ms, eased out.
// Where motion is reduced, a flight is a cut: it lands at its first frame.

import { MathUtils, QuadraticBezierCurve3 } from './three';
import type { Pose } from './camera';

/** How long each flight takes, in milliseconds. */
export const FLIGHT_MS = { toSeat: 1400, toVenue: 1100, seatToSeat: 900, intro: 600, step: 260, tapZoom: 380 } as const;
/** How far the middle of a flight is raised over its higher end, in metres: between the whole venue and a seat, and from seat to seat. */
export const RAISE = { venue: 1.2, seat: 0.6 } as const;

export const easeInOut = (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - (2 - 2 * t) ** 3 / 2);
export const easeOut = (t: number): number => 1 - (1 - t) ** 3;

/** A flight from one pose to another: the pose at a share of its time, from 0 to 1. With no `raise` it runs straight. */
export function flight(from: Pose, to: Pose, ease: (t: number) => number, raise?: number): (share: number) => Pose {
  const middle = from.eye.clone().lerp(to.eye, 0.5);
  if (raise !== undefined) middle.y = Math.max(from.eye.y, to.eye.y) + raise;
  const curve = new QuadraticBezierCurve3(from.eye.clone(), middle, to.eye.clone());
  return (share) => {
    const s = ease(MathUtils.clamp(share, 0, 1));
    return { eye: curve.getPoint(s), at: from.at.clone().lerp(to.at, s), fov: from.fov + (to.fov - from.fov) * s };
  };
}
