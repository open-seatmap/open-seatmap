// The chair of a seat, made in code from boxes: no file to fetch or to
// license, and the same chair on every machine. In metres, the chair facing
// +Z, its origin on the floor under the middle of its seat pan:
//
//   seat pan      0.48 wide, 0.46 deep, 0.09 thick, its top at 0.46, its
//                 edges rounded by 0.03                          upholstery
//   back cushion  0.48 wide, 0.50 tall, 0.07 deep, tilted back 12° from 0.50
//                 to about 0.98                                  upholstery
//   back shell    0.50 wide, 0.56 tall, 0.02 deep, behind the cushion  frame
//   armrest       0.05 wide, 0.04 tall, 0.44 deep, its top at 0.64, on the
//                 chair's left; the chair at the right end of a row has one
//                 on its right too (`arm`), so that two chairs side by side
//                 share one and none overlap                           frame
//   standard      a plate 0.04 wide, 0.64 tall, 0.46 deep under each armrest
//
// In three levels of detail: LOD0 of rounded boxes (at most 1,200 triangles),
// LOD1 of plain boxes (at most 120), LOD2 the seat and the back as two quads
// (4 triangles) with no frame. A chair narrows to `min(0.50, spacing − 0.02)`
// where seats stand closer than 0.52 m, is as deep as `min(1, (row spacing −
// 0.25) / 0.55)` of itself, and seats closer than 0.35 m, which a chart drawn
// too tight has, take LOD1 where they would take LOD0.

import { BoxGeometry, BufferAttribute, BufferGeometry, Euler, Matrix4, PlaneGeometry, Quaternion, Vector3 } from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export type Lod = 0 | 1 | 2;
export type Tier = 'full' | 'lite';

/** A chair's parts at one level of detail: what takes the upholstery, what takes the frame, and the right armrest a row's end has. */
export interface ChairParts {
  upholstery: BufferGeometry;
  frame: BufferGeometry | null;
  arm: BufferGeometry | null;
}

/** The width a chair is made at, and the height of the top of its back. */
export const CHAIR_WIDTH = 0.5;
export const CHAIR_TOP = 1.02;
/** How far from the camera a chair takes LOD0, and LOD1, on each tier; LOD2 beyond. */
export const LOD_DISTANCES: Readonly<Record<Tier, readonly [number, number]>> = { full: [14, 40], lite: [8, 25] };

const TILT = (-12 * Math.PI) / 180;
/** A box of a part: its size, its middle, and whether it leans back with the back. */
type Part = readonly [width: number, height: number, depth: number, x: number, y: number, z: number, leans: boolean];
// The back leans about its foot, 0.20 m behind the middle of the pan, 0.50 m up.
const lean = (up: number, behind: number): readonly [number, number] => [0.5 + up * Math.cos(TILT) + behind * Math.sin(TILT), -0.2 + up * Math.sin(TILT) - behind * Math.cos(TILT)];
const [cushionY, cushionZ] = lean(0.25, 0.035);
const [shellY, shellZ] = lean(0.25, 0.08);
const PAN: Part = [0.48, 0.09, 0.46, 0, 0.415, 0, false];
const CUSHION: Part = [0.48, 0.5, 0.07, 0, cushionY, cushionZ, true];
const SHELL: Part = [0.5, 0.56, 0.02, 0, shellY, shellZ, true];
const armAt = (x: number): Part => [0.05, 0.04, 0.44, x, 0.62, -0.01, false];
const standardAt = (x: number): Part => [0.04, 0.64, 0.46, x, 0.32, -0.02, false];

/** Where a part's box goes. */
function placed(geometry: BufferGeometry, [, , , x, y, z, leans]: Part): BufferGeometry {
  return geometry.applyMatrix4(new Matrix4().compose(new Vector3(x, y, z), new Quaternion().setFromEuler(new Euler(leans ? TILT : 0, 0, 0)), new Vector3(1, 1, 1)));
}

/** Parts made one by one, merged into one geometry; the parts are freed. */
export function merged(parts: BufferGeometry[]): BufferGeometry {
  const flat = parts.map((part) => {
    if (part.index === null) return part;
    const plain = part.toNonIndexed();
    part.dispose();
    return plain;
  });
  const whole = mergeGeometries(flat);
  for (const part of flat) part.dispose();
  return whole;
}

/**
 * At least one part joined into one geometry as `merged` joins them, `step` parts between two steps: the corners of
 * each part in the order of its index, one part after another. Each part is freed once it is in.
 */
export function* joined(parts: readonly BufferGeometry[], step: number): Generator<void, BufferGeometry> {
  const whole = new BufferGeometry();
  const corners = parts.reduce((sum, part) => sum + (part.index ?? part.getAttribute('position')).count, 0);
  const first = parts[0] as BufferGeometry;
  for (const name of Object.keys(first.attributes)) {
    const { itemSize } = first.getAttribute(name);
    whole.setAttribute(name, new BufferAttribute(new Float32Array(corners * itemSize), itemSize));
  }
  let at = 0;
  for (let k = 0; k < parts.length; k += 1) {
    const part = parts[k] as BufferGeometry;
    const plain = part.index === null ? part : part.toNonIndexed();
    for (const name of Object.keys(whole.attributes)) {
      const into = whole.getAttribute(name);
      (into.array as Float32Array).set(plain.getAttribute(name).array, at * into.itemSize);
    }
    at += plain.getAttribute('position').count;
    part.dispose();
    if (plain !== part) plain.dispose();
    if ((k + 1) % step === 0) yield;
  }
  return whole;
}

/** A part as a box: rounded at LOD0 (`segments` to each rounded edge), plain at LOD1. */
function box(part: Part, lod: Lod, segments: number, radius: number): BufferGeometry {
  const [width, height, depth] = part;
  return placed(lod === 0 ? new RoundedBoxGeometry(width, height, depth, segments, radius) : new BoxGeometry(width, height, depth), part);
}

/** A flat quad, for LOD2: the top of the pan, or the face of the back. */
function quad(part: Part, flat: boolean): BufferGeometry {
  const [width, height, depth] = part;
  const plane = flat ? new PlaneGeometry(width, depth).rotateX(-Math.PI / 2).translate(0, height / 2, 0) : new PlaneGeometry(width, height).translate(0, 0, depth / 2);
  return placed(plane, part);
}

/** The parts of a chair at a level of detail, each a new geometry. */
export function chairParts(lod: Lod): ChairParts {
  if (lod === 2) return { upholstery: merged([quad(PAN, true), quad(CUSHION, false)]), frame: null, arm: null };
  return {
    upholstery: merged([box(PAN, lod, 2, 0.03), box(CUSHION, lod, 2, 0.03)]),
    frame: merged([box(SHELL, lod, 1, 0.008), box(armAt(0.25), lod, 1, 0.015), box(standardAt(0.25), 1, 1, 0)]),
    arm: merged([box(armAt(-0.25), lod, 1, 0.015), box(standardAt(-0.25), 1, 1, 0)]),
  };
}

/** How many triangles a geometry draws; 0 for none. */
export function triangles(geometry: BufferGeometry | null): number {
  if (geometry === null) return 0;
  return (geometry.index?.count ?? geometry.getAttribute('position').count) / 3;
}

/**
 * How a chair fits the chart: its width in metres, `min(0.50, spacing −
 * 0.02)` where seats stand closer than 0.52 m, else 0.50; and its depth as a
 * share of its own, `min(1, (rowSpacing − 0.25) / 0.55)`. Neither falls below
 * a tenth, where a chart has seats nearly on one another.
 */
export function chairFit(spacing: number, rowSpacing: number): { width: number; depth: number } {
  const width = spacing < 0.52 ? Math.min(CHAIR_WIDTH, spacing - 0.02) : CHAIR_WIDTH;
  return { width: Math.max(0.05, width), depth: Math.max(0.1, Math.min(1, (rowSpacing - 0.25) / 0.55)) };
}

/** The level of detail of a chair `distance` metres from the camera on a tier; a seat closer than 0.35 m to the next takes LOD1 for LOD0. */
export function chairLod(distance: number, tier: Tier, spacing: number): Lod {
  const [near, far] = LOD_DISTANCES[tier];
  if (distance > far) return 2;
  return distance > near || spacing < 0.35 ? 1 : 0;
}
