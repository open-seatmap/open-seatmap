// The chairs of the view from a seat on the full tier: those outside the
// picture, widened by a margin on each side, are not drawn; of those in it,
// the nearest to the eye take the most detail and the rest less; and they are
// sorted again only when the look leaves the margin or the zoom changes. On
// the lite tier, the chairs within 10 m of the eye go by their distance
// wherever they stand, and the farther ones are drawn only inside that
// widened picture, sorted again on the same turns and zooms. The houses are
// proscenium houses of the format drawn at their seats' own spacing, and the
// arena of 30,000 seats.

import { Frustum, InstancedMesh, Line, MathUtils, Matrix4, Mesh, PerspectiveCamera, Points, Sphere, Vector3, type Object3D } from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import { parseChartBytes, type Chart } from '../format/index';
import { generateArena } from '../samples/arena';
import { chairLod, triangles } from './chair';
import { PITCH, YAW, centreLine, fitOrbit, fitPoints, fovRange, heldLook, lookPose, orbitPose, placeCamera, seatLook, type Look } from './camera';
import { RAISE, easeInOut, flight } from './flight';
import type { GeoSeat } from './geometry';
import { captionAnchors } from './labels';
import { SEAT_VIEW_CULL_MARGIN_DEG, SEAT_VIEW_LOD0_CAP, TRIANGLE_CAP } from './scene';
import { VIEW, built, chairsAt, drawnNow, house, instanceSeats, named, seatOf, show, type Built } from './scene-rig.test';

/** The most triangles the full tier and the lite tier draw in one frame, and the most draw calls of a frame of the arena or a house of thousands of seats, as docs/benchmark.md gives them. */
const FULL_TRIANGLES = 1_500_000;
const LITE_TRIANGLES = 600_000;
const CAPS = { full: FULL_TRIANGLES, lite: LITE_TRIANGLES } as const;
const MOST_CALLS = 80;
/** The reach of a chair from a point 0.5 m over its floor, as the scene measures it. */
const REACH = 0.7;
const INSETS = { top: 0, right: 0, bottom: 0, left: 0 };

/** The houses: 1,440 seats about 30 m deep, 2,520 at 50 × 85 cm, and 3,200 at 48 × 80 cm. */
const HOUSES = {
  deep: (): Chart => house(30, 12, 24, 52, 90),
  middle: (): Chart => house(30, 21, 42, 50, 85),
  dense: (): Chart => house(40, 20, 40, 48, 80),
};

const made: Built[] = [];
afterEach(() => {
  for (const r of made.splice(0)) r.scene.dispose();
});

/** The scene of a chart on a tier, every seat free. */
function scene(chart: Chart, tier: 'full' | 'lite' = 'full'): Built {
  const r = built(chart, { tier });
  made.push(r);
  show(r);
  return r;
}

/** The camera of the view from a seat, as the view places it: its look turned and zoomed, at a picture's size. */
function seatCamera(r: Built, seat: GeoSeat, change: Partial<Pick<Look, 'yaw' | 'pitch' | 'fov'>> = {}, size: { w: number; h: number } = { w: VIEW.width, h: VIEW.height }): PerspectiveCamera {
  const look = { ...seatLook(seat, r.geometry, size.w, size.h, INSETS), ...change };
  const camera = new PerspectiveCamera();
  placeCamera(camera, lookPose(look), size.w, size.h, INSETS, 2000);
  camera.updateProjectionMatrix();
  return camera;
}

/** Shows the view from a seat and settles the camera there. */
function fromSeat(r: Built, id: string, change: Partial<Pick<Look, 'yaw' | 'pitch' | 'fov'>> = {}, size?: { w: number; h: number }): PerspectiveCamera {
  const seat = seatOf(r.geometry, id);
  const camera = seatCamera(r, seat, change, size);
  r.scene.setView('seat', id, new Set(r.geometry.seats.map((one) => one.levelId)));
  r.scene.rebucket(camera);
  return camera;
}

const frustumOf = (camera: PerspectiveCamera): Frustum => new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));

/** The triangles three draws in a frame: of each mesh drawn whose bounding sphere meets the picture, its instances' all. */
function drawnTriangles(root: Object3D, camera: PerspectiveCamera): number {
  const frustum = frustumOf(camera);
  let sum = 0;
  root.updateMatrixWorld(true);
  root.traverse((object) => {
    if (!(object instanceof Mesh) || !drawnNow(object)) return;
    const instanced = object instanceof InstancedMesh;
    if (instanced && object.count === 0) return;
    let sphere: Sphere;
    if (instanced) {
      if (object.boundingSphere === null) object.computeBoundingSphere();
      sphere = (object.boundingSphere as Sphere).clone();
    } else {
      if (object.geometry.boundingSphere === null) object.geometry.computeBoundingSphere();
      sphere = (object.geometry.boundingSphere as Sphere).clone();
    }
    sphere.applyMatrix4(object.matrixWorld);
    if (object.frustumCulled && !frustum.intersectsSphere(sphere)) return;
    const range = object.geometry.drawRange.count;
    const own = Number.isFinite(range) ? Math.min(range / 3, triangles(object.geometry)) : triangles(object.geometry);
    sum += own * (instanced ? object.count : 1);
  });
  return sum;
}

/** The triangles of every mesh the scene draws, wherever the camera looks: what the scene holds to its tier's cap. */
function sceneTriangles(r: Built): number {
  let sum = 0;
  r.scene.scene.traverseVisible((object) => {
    if (object instanceof Mesh) sum += triangles(object.geometry) * object.count;
  });
  return sum;
}

/**
 * The draw calls three makes in a frame, but for the shadow maps': one for each mesh, line or set of points drawn whose
 * bounding sphere meets the picture and that draws something, and one for each group of a mesh of several materials.
 */
function drawCalls(root: Object3D, camera: PerspectiveCamera): number {
  const frustum = frustumOf(camera);
  let calls = 0;
  root.updateMatrixWorld(true);
  root.traverse((object) => {
    if (!(object instanceof Mesh || object instanceof Line || object instanceof Points) || !drawnNow(object)) return;
    if (object instanceof InstancedMesh && object.count === 0) return;
    if (object.geometry.drawRange.count === 0) return;
    let sphere: Sphere;
    if (object instanceof InstancedMesh) {
      if (object.boundingSphere === null) object.computeBoundingSphere();
      sphere = (object.boundingSphere as Sphere).clone();
    } else {
      if (object.geometry.boundingSphere === null) object.geometry.computeBoundingSphere();
      sphere = (object.geometry.boundingSphere as Sphere).clone();
    }
    sphere.applyMatrix4(object.matrixWorld);
    if (object.frustumCulled && !frustum.intersectsSphere(sphere)) return;
    calls += Array.isArray(object.material) ? Math.max(1, object.geometry.groups.length) : 1;
  });
  return calls;
}

/** Each chair drawn, by its seat's id, with its level of detail. */
function chairLods(r: Built): Map<string, number> {
  const lods = new Map<string, number>();
  for (const mesh of named(r.scene.scene, 'chairs:')) {
    if (!drawnNow(mesh)) continue;
    const lod = Number(mesh.name.split(':')[2]);
    for (const seat of instanceSeats(mesh, r.geometry)) lods.set(seat.id, lod);
  }
  return lods;
}

/** The chairs whose reach meets the picture of a camera, but the seat's own and the wheelchair spaces, nearest the eye first. */
function inView(r: Built, camera: PerspectiveCamera, own: string): GeoSeat[] {
  const frustum = frustumOf(camera);
  const eye = camera.getWorldPosition(new Vector3());
  return r.geometry.seats
    .filter((seat) => seat.id !== own && !seat.flags.includes('wheelchair') && frustum.intersectsSphere(new Sphere(new Vector3(seat.x, seat.floor + 0.5, seat.z), REACH)))
    .sort((a, b) => eye.distanceTo(new Vector3(a.x, a.floor, a.z)) - eye.distanceTo(new Vector3(b.x, b.floor, b.z)));
}

describe('the view from a seat on the full tier', () => {
  it('visible triangles stay at most 1.5 M in the seat view: the dense house at C-20-20, the 2,520-seat 50 × 85 cm house at its middle seat, and an arena seat', () => {
    const cases: [Chart, string][] = [
      [HOUSES.dense(), 'C-20-20'],
      [HOUSES.middle(), 'C-15-21'],
      [generateArena(), 'S215-R15-1'],
    ];
    for (const [chart, id] of cases) {
      const r = scene(chart);
      for (const size of [{ w: 800, h: 600 }, { w: 390, h: 600 }]) {
        const camera = fromSeat(r, id, {}, size);
        const drawn = drawnTriangles(r.scene.scene, camera);
        expect(drawn, `${id} at ${size.w} × ${size.h}`).toBeLessThanOrEqual(FULL_TRIANGLES);
        expect(drawn, `${id} at ${size.w} × ${size.h}`).toBeGreaterThan(50_000);
      }
      r.scene.dispose();
      made.pop();
    }
  });

  it('at the seat and stepped back as far as it goes, at its widest field of view, the view from a seat stays at most 1.5 M triangles on the full tier and 0.6 M on the lite tier, in at most 80 draw calls on either tier: the dense house at C-20-20 and seats of the arena', () => {
    const cases: [() => Chart, string[]][] = [
      [HOUSES.dense, ['C-20-20']],
      [generateArena, ['S101-R8-11', 'S236-R3-11', 'S211-R15-11', 'S215-R15-1']],
    ];
    const measured: string[] = [];
    for (const tier of ['full', 'lite'] as const) {
      for (const [chart, ids] of cases) {
        const r = scene(chart(), tier);
        for (const id of ids) {
          for (const size of [{ w: 800, h: 600 }, { w: 390, h: 600 }]) {
            const first = seatLook(seatOf(r.geometry, id), r.geometry, size.w, size.h, INSETS);
            const back = heldLook({ ...first, back: first.backMost });
            expect(back.back, id).toBeGreaterThan(0.5);
            expect(back.fov, id).toBeGreaterThan(first.fov);
            for (const look of [first, back]) {
              const what = `${id} on ${tier} at ${size.w} × ${size.h}, ${look.back.toFixed(2)} m back`;
              const camera = new PerspectiveCamera();
              placeCamera(camera, lookPose(look), size.w, size.h, INSETS, 2000);
              camera.updateProjectionMatrix();
              r.scene.setView('seat', id, new Set(r.geometry.seats.map((one) => one.levelId)), look.back > 0);
              r.scene.rebucket(camera);
              const [triangles, calls] = [drawnTriangles(r.scene.scene, camera), drawCalls(r.scene.scene, camera)];
              measured.push(`${what}: ${triangles} triangles, ${calls} calls`);
              expect(triangles, what).toBeLessThanOrEqual(tier === 'full' ? FULL_TRIANGLES : LITE_TRIANGLES);
              expect(triangles, what).toBeGreaterThan(10_000);
              expect(calls, what).toBeLessThanOrEqual(MOST_CALLS);
              expect(calls, what).toBeGreaterThan(5);
              // The farthest chairs, LOD2's, keep their contact shadows on the full tier, and have none on the lite tier.
              const farthest = (prefix: string): number => named(r.scene.scene, prefix).filter((mesh) => mesh.name.endsWith(':2')).reduce((sum, mesh) => sum + mesh.count, 0);
              expect(farthest('shadows:'), what).toBe(tier === 'full' ? farthest('chairs:') : 0);
              if (id.startsWith('S')) expect(farthest('chairs:'), what).toBeGreaterThan(1000);
            }
          }
        }
        r.scene.dispose();
        made.pop();
      }
    }
    expect(measured.length).toBe(40);
  });

  it('from the back row of the 1,440-seat 30 m house, every chair in view among the nearest 1,200 is LOD0', () => {
    const r = scene(HOUSES.deep());
    const camera = fromSeat(r, 'C-30-12');
    const seen = inView(r, camera, 'C-30-12');
    // More chairs are in view than the distance rule gives LOD0, and fewer than the cap.
    expect(seen.length).toBeGreaterThan(600);
    expect(seen.length).toBeLessThanOrEqual(SEAT_VIEW_LOD0_CAP);
    const lods = chairLods(r);
    const eye = camera.getWorldPosition(new Vector3());
    expect(seen.filter((seat) => chairLod(eye.distanceTo(new Vector3(seat.x, seat.floor, seat.z)), 'full', seat.spacing) !== 0).length).toBeGreaterThan(300);
    expect(seen.filter((seat) => lods.get(seat.id) !== 0).map((seat) => seat.id)).toEqual([]);
  });

  it('beyond the nearest 1,200 chairs in view, no chair is LOD0', () => {
    const r = scene(generateArena());
    const camera = fromSeat(r, 'S215-R15-1');
    const seen = inView(r, camera, 'S215-R15-1');
    expect(seen.length).toBeGreaterThan(SEAT_VIEW_LOD0_CAP);
    const lods = chairLods(r);
    const finest = [...lods.values()].filter((lod) => lod === 0).length;
    expect(finest).toBeLessThanOrEqual(SEAT_VIEW_LOD0_CAP);
    // The nearest in view take LOD0; the farthest in view do not.
    expect(seen.slice(0, 50).filter((seat) => lods.get(seat.id) !== 0).map((seat) => seat.id)).toEqual([]);
    expect(seen.slice(-50).filter((seat) => lods.get(seat.id) === 0).map((seat) => seat.id)).toEqual([]);
    expect(seen.slice(-50).every((seat) => lods.has(seat.id))).toBe(true);
  });

  it('a chair behind the eye is not drawn, nor one past the margin to either side', () => {
    const r = scene(HOUSES.dense());
    const camera = fromSeat(r, 'C-20-20');
    // The chair right behind the eye, in the row behind, and one three rows behind.
    expect(chairsAt(r, 'C-21-20')).toBe(0);
    expect(chairsAt(r, 'C-23-20')).toBe(0);
    // The chair in front, and the one beside, are.
    expect(chairsAt(r, 'C-19-20')).toBe(1);
    expect(chairsAt(r, 'C-20-21')).toBe(1);
    // No chair drawn is behind the eye by more than its reach, or outside the picture widened by the margin and its reach.
    const eye = camera.getWorldPosition(new Vector3());
    const forward = camera.getWorldDirection(new Vector3());
    const wide = camera.clone();
    wide.clearViewOffset();
    wide.fov = camera.fov + 2 * SEAT_VIEW_CULL_MARGIN_DEG;
    wide.aspect = Math.tan(MathUtils.degToRad(MathUtils.radToDeg(Math.atan(Math.tan(MathUtils.degToRad(camera.fov / 2)) * camera.aspect)) + SEAT_VIEW_CULL_MARGIN_DEG)) / Math.tan(MathUtils.degToRad(wide.fov / 2));
    wide.updateProjectionMatrix();
    wide.updateMatrixWorld(true);
    const widened = frustumOf(wide);
    const drawn = [...chairLods(r).keys()].map((id) => seatOf(r.geometry, id));
    expect(drawn.length).toBeGreaterThan(100);
    expect(drawn.filter((seat) => new Vector3(seat.x, seat.floor + 0.5, seat.z).sub(eye).dot(forward) < -REACH).map((seat) => seat.id)).toEqual([]);
    expect(drawn.filter((seat) => !widened.intersectsSphere(new Sphere(new Vector3(seat.x, seat.floor + 0.5, seat.z), REACH))).map((seat) => seat.id)).toEqual([]);
    // Every chair the picture shows is drawn.
    const missing = inView(r, camera, 'C-20-20').filter((seat) => !drawn.includes(seat));
    expect(missing.map((seat) => seat.id)).toEqual([]);
    // The view from a seat ten rows nearer, looking almost the same way: sorted for its own eye, so that the chair right
    // behind that eye, in front of the first one, is not drawn.
    const nearer = fromSeat(r, 'C-10-20');
    expect(nearer.getWorldDirection(new Vector3()).angleTo(forward)).toBeLessThan(MathUtils.degToRad(SEAT_VIEW_CULL_MARGIN_DEG / 2));
    expect([chairsAt(r, 'C-11-20'), chairsAt(r, 'C-20-20'), chairsAt(r, 'C-9-20')]).toEqual([0, 0, 1]);
  });

  it('the lite tier draws every chair within 10 m of the eye of the view from a seat by its distance, and the farther ones in the picture widened by the margin, sorted again as the full tier sorts; the overview and the orbit keep the distance rule', () => {
    // The lite tier's view from a seat draws the chairs behind the eye within 10 m, each by its distance, and leaves out
    // the farther ones outside the widened picture: rows 21 to 32 behind C-20-20, 80 cm apart, are within 10 m.
    const lite = scene(HOUSES.dense(), 'lite');
    const camera = fromSeat(lite, 'C-20-20');
    const eye = camera.getWorldPosition(new Vector3());
    const away = (seat: GeoSeat): number => eye.distanceTo(new Vector3(seat.x, seat.floor, seat.z));
    expect([chairsAt(lite, 'C-21-20'), chairsAt(lite, 'C-32-20'), chairsAt(lite, 'C-34-20'), chairsAt(lite, 'C-40-20')]).toEqual([1, 1, 0, 0]);
    const near = chairLods(lite);
    for (const [id, lod] of near) {
      const seat = seatOf(lite.geometry, id);
      expect(lod, id).toBe(chairLod(away(seat), 'lite', seat.spacing));
    }
    const chairs = lite.geometry.seats.filter((seat) => seat.id !== 'C-20-20' && !seat.flags.includes('wheelchair'));
    expect(chairs.filter((seat) => away(seat) <= 10 && !near.has(seat.id)).map((seat) => seat.id)).toEqual([]);
    expect(inView(lite, camera, 'C-20-20').filter((seat) => !near.has(seat.id)).map((seat) => seat.id)).toEqual([]);
    expect(chairs.filter((seat) => away(seat) > 10 && !near.has(seat.id)).length).toBeGreaterThan(600);
    // Turned past the margin, they are sorted again while the camera moves, as on the full tier; inside it, kept.
    expect(lite.scene.track(seatCamera(lite, seatOf(lite.geometry, 'C-20-20'), { yaw: MathUtils.degToRad(6) }))).toBe(false);
    const turned = seatCamera(lite, seatOf(lite.geometry, 'C-20-20'), { yaw: 0.6 });
    expect(lite.scene.track(turned)).toBe(true);
    const after = chairLods(lite);
    expect(inView(lite, turned, 'C-20-20').filter((seat) => !after.has(seat.id)).map((seat) => seat.id)).toEqual([]);
    expect([...after.keys()].sort()).not.toEqual([...near.keys()].sort());
    // The full tier moved to lite in the view from a seat, as a slow device is: the chairs within 10 m by distance from then on.
    const moved = scene(HOUSES.dense());
    fromSeat(moved, 'C-20-20');
    expect(chairsAt(moved, 'C-21-20')).toBe(0);
    moved.scene.setTier('lite');
    expect(chairsAt(moved, 'C-21-20')).toBe(1);
    // The full tier's flight out of the view from a seat, the whole venue asked for and the camera not yet settled
    // anywhere: every chair drawn, by its distance from the eye where it was, but that the farthest come down a level
    // of detail, as many as hold the frame to the full tier's cap, every one of them farther than every chair kept.
    const full = scene(HOUSES.dense());
    const at = fromSeat(full, 'C-20-20').getWorldPosition(new Vector3());
    full.scene.setView('overview', null, new Set(['main']));
    expect(chairsAt(full, 'C-21-20')).toBe(1);
    expect(full.scene.track(seatCamera(full, seatOf(full.geometry, 'C-20-20'), { yaw: 0.6 }))).toBe(false);
    const out = chairLods(full);
    expect(out.size).toBe(full.geometry.seats.length);
    const kept: number[] = [];
    const lowered: number[] = [];
    for (const [id, lod] of out) {
      const one = seatOf(full.geometry, id);
      const distance = at.distanceTo(new Vector3(one.x, one.floor, one.z));
      const own = chairLod(distance, 'full', one.spacing);
      expect([own, own + 1], id).toContain(lod);
      if (own < 2) (lod === own ? kept : lowered).push(distance);
    }
    expect(lowered.length).toBeGreaterThan(100);
    expect(Math.min(...lowered)).toBeGreaterThan(Math.max(...kept) - 1e-9);
    expect(sceneTriangles(full)).toBeLessThanOrEqual(FULL_TRIANGLES);
    // The full tier's overview, from close behind a seat: every chair drawn, each by its distance.
    const seat = seatOf(full.geometry, 'C-20-20');
    const orbit = new PerspectiveCamera(30, VIEW.width / VIEW.height, 0.05, 2000);
    orbit.position.set(seat.x, seat.floor + 4, seat.z - 6 * seat.facing[1]);
    orbit.lookAt(new Vector3(seat.x, seat.floor, seat.z));
    orbit.updateMatrixWorld();
    full.scene.rebucket(orbit);
    const lods = chairLods(full);
    expect(lods.size).toBe(full.geometry.seats.length);
    for (const [id, lod] of lods) {
      const one = seatOf(full.geometry, id);
      expect(lod, id).toBe(chairLod(orbit.position.distanceTo(new Vector3(one.x, one.floor, one.z)), 'full', one.spacing));
    }
    // The flight from there to another seat, until the camera settles at it: every chair but that seat's, by its distance
    // from the orbit's eye, and none left out for the first seat's picture.
    full.scene.setView('seat', 'L-40-1', new Set(['main']));
    const flying = chairLods(full);
    expect(flying.size).toBe(full.geometry.seats.length - 1);
    for (const [id, lod] of flying) {
      const one = seatOf(full.geometry, id);
      expect(lod, id).toBe(chairLod(orbit.position.distanceTo(new Vector3(one.x, one.floor, one.z)), 'full', one.spacing));
    }
  });

  it('a flight from one seat to another leaves no chair in its picture undrawn, draws at most 1.5 M triangles on its way, and sorts for the seat it lands at', () => {
    const cases: [Chart, string, string, string][] = [
      // Across the aisle to another block and back, a few rows behind, and across the arena.
      [HOUSES.dense(), 'C-20-20', 'L-20-10', 'L-21-10'],
      [HOUSES.dense(), 'C-20-20', 'C-23-20', 'C-24-20'],
      [generateArena(), 'S101-R5-5', 'S120-R5-5', 'S120-R6-5'],
    ];
    for (const [chart, from, to, behindTo] of cases) {
      const r = scene(chart);
      for (const size of [{ w: 800, h: 600 }, { w: 390, h: 600 }]) {
        const what = `${from} to ${to} at ${size.w} × ${size.h}`;
        const look = (id: string): Look => seatLook(seatOf(r.geometry, id), r.geometry, size.w, size.h, INSETS);
        fromSeat(r, from, {}, size);
        // The flight's first frame asks for the seat it goes to; the camera settles there once it lands.
        r.scene.setView('seat', to, new Set(r.geometry.seats.map((one) => one.levelId)));
        const path = flight(lookPose(look(from)), lookPose(look(to)), easeInOut, RAISE.seat);
        const drawn = new Set(chairLods(r).keys());
        for (let k = 0; k <= 20; k += 1) {
          const camera = new PerspectiveCamera();
          placeCamera(camera, path(k / 20), size.w, size.h, INSETS, 2000);
          camera.updateProjectionMatrix();
          expect(inView(r, camera, to).filter((seat) => !drawn.has(seat.id)).map((seat) => seat.id), `${what}, at ${k / 20} of the way`).toEqual([]);
          expect(drawnTriangles(r.scene.scene, camera), `${what}, at ${k / 20} of the way`).toBeLessThanOrEqual(FULL_TRIANGLES);
        }
        // Landed: sorted for the seat it came to, so that the chair behind its eye is not drawn.
        r.scene.rebucket(seatCamera(r, seatOf(r.geometry, to), {}, size));
        expect(chairsAt(r, behindTo), what).toBe(0);
      }
      r.scene.dispose();
      made.pop();
    }
    // A flight out to the whole venue that turns back to the seat it left, and lands where it was: sorted again there.
    const r = scene(HOUSES.dense());
    const camera = fromSeat(r, 'C-20-20');
    r.scene.setView('overview', null, new Set(['main']));
    expect(chairsAt(r, 'C-21-20')).toBe(1);
    r.scene.setView('seat', 'C-20-20', new Set(['main']));
    r.scene.rebucket(camera);
    expect(chairsAt(r, 'C-21-20')).toBe(0);
  });

  it('a turn inside the margin keeps the chairs where they are; a turn past it, or a zoom, sorts them again', () => {
    const r = scene(HOUSES.dense());
    const at = (yaw: number, fov?: number): PerspectiveCamera => {
      const seat = seatOf(r.geometry, 'C-20-20');
      return seatCamera(r, seat, { yaw: MathUtils.degToRad(yaw), ...(fov === undefined ? {} : { fov }) });
    };
    r.scene.setView('seat', 'C-20-20', new Set(['main']));
    r.scene.rebucket(at(0));
    const first = [...chairLods(r).keys()].sort();
    // A chair that only a turn of 8° to the left brings into the widened picture: not drawn at first.
    const turned = inView(r, at(8 + SEAT_VIEW_CULL_MARGIN_DEG), 'C-20-20').map((seat) => seat.id);
    const fresh = turned.filter((id) => !first.includes(id));
    expect(fresh.length).toBeGreaterThan(0);
    // A turn of 6°, inside the margin: nothing is sorted again.
    r.scene.rebucket(at(6));
    expect([...chairLods(r).keys()].sort()).toEqual(first);
    // A turn of 8° more, 14° in all, past the margin: sorted again, the chairs it brings in drawn.
    r.scene.rebucket(at(14));
    const second = chairLods(r);
    expect(fresh.filter((id) => !second.has(id))).toEqual([]);
    // Back to 6° from where it was sorted last, inside the margin: kept.
    const kept = [...second.keys()].sort();
    r.scene.rebucket(at(8));
    expect([...chairLods(r).keys()].sort()).toEqual(kept);
    // A zoom in, inside the margin as it is: sorted again, to the narrower picture.
    const fov0 = seatLook(seatOf(r.geometry, 'C-20-20'), r.geometry, VIEW.width, VIEW.height, INSETS).fov;
    r.scene.rebucket(at(8, fov0 / 2));
    const zoomed = chairLods(r);
    expect(zoomed.size).toBeLessThan(kept.length);
    // The turns the view makes while the camera moves sort again only once the look leaves the margin.
    expect(r.scene.track(at(10, fov0 / 2))).toBe(false);
    expect([...chairLods(r).keys()].sort()).toEqual([...zoomed.keys()].sort());
    expect(r.scene.track(at(30, fov0 / 2))).toBe(true);
  });
});

describe('the triangle cap of each tier', () => {
  it('is 1.5 M triangles on the full tier and 0.6 M on the lite tier', () => {
    expect(TRIANGLE_CAP).toEqual(CAPS);
  });

  /**
   * Every look of the sweep from each seat: at 800 × 600 and 390 × 600, its first look, its widest field of view and its
   * full step back, each also turned and tilted to the limits, left and down and right and up.
   */
  function* sweep(r: Built, every: number): Generator<[string, PerspectiveCamera]> {
    const levels = new Set(r.geometry.seats.map((seat) => seat.levelId));
    for (const seat of r.geometry.seats.filter((_, k) => k % every === 0)) {
      for (const [w, h] of [[800, 600], [390, 600]] as const) {
        const first = seatLook(seat, r.geometry, w, h, INSETS);
        for (const base of [first, heldLook({ ...first, fov: fovRange(first.fov0)[1] }), heldLook({ ...first, back: first.backMost })]) {
          r.scene.setView('seat', seat.id, levels, base.back > 0);
          for (const [yaw, pitch] of [[base.yaw, base.pitch], [-YAW, PITCH[0]], [YAW, PITCH[1]]] as const) {
            const look = heldLook({ ...base, yaw, pitch, turned: true });
            const camera = new PerspectiveCamera();
            placeCamera(camera, lookPose(look), w, h, INSETS, 2000);
            camera.updateProjectionMatrix();
            r.scene.rebucket(camera);
            yield [`${seat.id} at ${w} × ${h}, ${look.back.toFixed(2)} m back, ${look.fov.toFixed(1)}°, turned ${yaw.toFixed(2)}, tilted ${pitch.toFixed(2)}`, camera];
          }
        }
      }
    }
  }

  for (const tier of ['lite', 'full'] as const) {
    it(`holds the view from a seat on the ${tier} tier, by three's own count: every 211th seat of the arena and every 97th of the house of 3,200, at 800 × 600 and 390 × 600, at its first look, its widest field of view and its full step back, turned and tilted to the limits`, () => {
      let [looks, most] = [0, 0];
      for (const [chart, every] of [[generateArena(), 211], [HOUSES.dense(), 97]] as const) {
        const r = scene(chart, tier);
        for (const [what, camera] of sweep(r, every)) {
          const drawn = drawnTriangles(r.scene.scene, camera);
          expect(drawn, what).toBeLessThanOrEqual(CAPS[tier]);
          most = Math.max(most, drawn);
          looks += 1;
        }
        r.scene.dispose();
        made.pop();
      }
      expect(looks).toBe((143 + 33) * 2 * 9);
      // The cap is met: the arena's seats came to more than it on the lite tier.
      if (tier === 'lite') expect(most).toBeGreaterThan(0.99 * LITE_TRIANGLES);
    });
  }

  it("over the whole venue, counts only the chairs of the levels shown: a level of 3,200 seats 4 m up, hidden above the level shown, takes no detail from the 3,200 chairs of that level, which are drawn as they are with no level above, on either tier", () => {
    /** A level of 40 rows of 80 seats 48 cm apart, 80 cm from row to row, before a stage. */
    const rows = (prefix: string): unknown[] =>
      Array.from({ length: 40 }, (_, r) => ({ id: `${prefix}-${r + 1}`, label: String(r + 1), seats: Array.from({ length: 80 }, (_, s) => ({ id: `${prefix}-${r + 1}-${s + 1}`, label: String(s + 1), x: Math.round(-1896 + s * 48), y: 150 + r * 80, rank: 1, flags: [] })) }));
    const chartOf = (two: boolean): Chart => {
      const levels: unknown[] = [{ id: 'A', name: 'A', shapes: [{ kind: 'stage', points: [[-600, -650], [600, -650], [600, -50], [-600, -50]] }], sections: [{ id: 'SA', name: 'SA', defaultCategory: 'A', rows: rows('SA') }] }];
      if (two) levels.push({ id: 'B', name: 'B', ext: { elevation: 400 }, sections: [{ id: 'SB', name: 'SB', defaultCategory: 'A', rows: rows('SB') }] });
      const read = parseChartBytes(new TextEncoder().encode(JSON.stringify({ schemaVersion: 1, name: 'Two levels', units: 'cm', categories: [{ id: 'A', name: 'A', color: '#1F6FEB' }], levels })));
      if (read.chart === null) throw new Error('not a chart');
      return read.chart;
    };
    for (const tier of ['lite', 'full'] as const) {
      const [one, two] = [scene(chartOf(false), tier), scene(chartOf(true), tier)];
      const points = fitPoints(one.geometry, captionAnchors(one.geometry));
      const fitted = fitOrbit(points, centreLine(one.geometry, points), 'desktop', 800, 600, INSETS, new PerspectiveCamera());
      for (const [dist, polar, z] of [[2.5, 0.4, 4], [2.5, 1, 15], [5, 0.4, 4]] as const) {
        const camera = new PerspectiveCamera();
        placeCamera(camera, orbitPose({ ...fitted, at: new Vector3(0, 0, z), dist, polar }), 800, 600, INSETS, 3000);
        camera.updateProjectionMatrix();
        for (const r of [one, two]) {
          r.scene.setView('overview', null, new Set(['A']));
          r.scene.rebucket(camera);
        }
        const [alone, under] = [chairLods(one), chairLods(two)];
        expect(alone.size, `${tier}, ${dist} m at ${polar} over ${z} m`).toBe(3200);
        expect(under.size).toBe(3200);
        expect([...alone].filter(([id, lod]) => under.get(id) !== lod).length, `${tier}, ${dist} m at ${polar} over ${z} m: chairs drawn otherwise under the hidden level`).toBe(0);
      }
    }
  });

  it('holds each frame of a flight from seat to seat on the lite tier, where every chair is drawn until it lands: across the arena and across the house of 3,200', () => {
    for (const [chart, from, to] of [[generateArena(), 'S102-R7-3', 'S259-R8-1'], [HOUSES.dense(), 'C-14-39', 'C-24-27']] as const) {
      const r = scene(chart, 'lite');
      const look = (id: string): Look => seatLook(seatOf(r.geometry, id), r.geometry, 800, 600, INSETS);
      fromSeat(r, from, {}, { w: 800, h: 600 });
      r.scene.setView('seat', to, new Set(r.geometry.seats.map((one) => one.levelId)));
      expect(chairLods(r).size).toBe(r.geometry.seats.filter((one) => !one.flags.includes('wheelchair')).length - 1);
      const path = flight(lookPose(look(from)), lookPose(look(to)), easeInOut, RAISE.seat);
      for (let k = 0; k <= 20; k += 1) {
        const camera = new PerspectiveCamera();
        placeCamera(camera, path(k / 20), 800, 600, INSETS, 2000);
        camera.updateProjectionMatrix();
        expect(drawnTriangles(r.scene.scene, camera), `${from} to ${to} at ${k / 20} of the way`).toBeLessThanOrEqual(LITE_TRIANGLES);
      }
      r.scene.dispose();
      made.pop();
    }
  });

  it('keeps every chair in the picture at the detail its distance gives it where those outside it, near the eye, can give way: Section 245 Row 7 Seat 1 of the arena on the lite tier, at its widest field of view, which drew 643,960 triangles', () => {
    const r = scene(generateArena(), 'lite');
    const seat = seatOf(r.geometry, 'S245-R7-1');
    const look = heldLook({ ...seatLook(seat, r.geometry, 800, 600, INSETS), fov: 90 });
    const camera = new PerspectiveCamera();
    placeCamera(camera, lookPose(look), 800, 600, INSETS, 2000);
    camera.updateProjectionMatrix();
    r.scene.setView('seat', seat.id, new Set(r.geometry.seats.map((one) => one.levelId)));
    r.scene.rebucket(camera);
    expect(sceneTriangles(r)).toBeLessThanOrEqual(LITE_TRIANGLES);
    const eye = camera.getWorldPosition(new Vector3());
    const lods = chairLods(r);
    const seen = inView(r, camera, seat.id);
    const own = (one: GeoSeat): number => chairLod(eye.distanceTo(new Vector3(one.x, one.floor, one.z)), 'lite', one.spacing);
    // Every chair in the picture is drawn at the detail of its distance, the nearest rows' in the most.
    expect(seen.length).toBeGreaterThan(5000);
    expect(seen.filter((one) => lods.get(one.id) !== own(one)).map((one) => one.id)).toEqual([]);
    expect(seen.slice(0, 30).map((one) => lods.get(one.id))).toEqual(Array.from({ length: 30 }, () => 0));
    // Those outside it, within 10 m of the eye, gave way: a level of detail less, or left out.
    const outside = r.geometry.seats.filter((one) => one.id !== seat.id && !one.flags.includes('wheelchair') && !seen.includes(one) && eye.distanceTo(new Vector3(one.x, one.floor, one.z)) <= 10);
    expect(outside.filter((one) => (lods.get(one.id) ?? 3) > own(one)).length).toBeGreaterThan(50);
  });
});
