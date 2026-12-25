// The venue's lit scene, built from its geometry: the room, the stage, the
// treads and parapets of each level, and a chair at every seat whose state is
// known, coloured as the map colours it.
//
// Chairs. Each level's chairs are drawn in three buckets, one for each level
// of detail, each an instanced mesh of the upholstery (an instance's colour
// each) and one of the frame, with the right armrests of the rows' ends and a
// contact shadow under every chair beside them: a quad of 0.62 m, black at
// 35% through a soft round spot, on every tier. Each mesh has a bounding
// sphere of its own, so that what is off the screen is not drawn. A chair goes
// to its bucket by its distance from the camera (`chairLod`), when the camera
// settles (`rebucket`), not at each frame.
//
// But in the view from a seat on the full tier, where three would draw every
// chair of a bucket whose sphere meets the picture: a chair outside the
// picture widened by `SEAT_VIEW_CULL_MARGIN_DEG` on each side (behind the eye
// among them) is not drawn; of the chairs in it, the `SEAT_VIEW_LOD0_CAP`
// nearest to the eye take LOD0 and the rest LOD1, or LOD2 where the distance
// rule gives them LOD2. They are sorted so when the camera settles there
// and the eye, the zoom or the picture's size changed, or the look left the
// margin; and while it turns (`track`), only once the look leaves the margin.
// Before a zoom's flight, once, they are sorted for what the camera sees at
// either end of it (`rebucket` with the other end's camera), by the nearer
// eye, so that no frame between leaves out a chair in its picture, however
// the buyer turned, and so before a turn's flight that stops one, before
// the flight to the seat's way back found again on a venue built since, and
// before a turn's or a step's flight that stops that one, and again, for
// the pose drawn last and its end, on a venue built while such a flight
// flies; a step that stops a flight from another seat or from the whole
// venue sorts nothing, and leaves no chair out until it lands.
// On a flight from one seat to another, until it lands, no chair is left out:
// each goes by its distance from the eye it left, the 1,200 nearest at most
// in full detail; and on a venue built while the camera flies to a seat,
// from another or from the whole venue, by the nearer of the eye drawn last
// and the eye it goes to (`rebucket` with `all`).
//
// In the view from a seat on the lite tier, a chair within `LITE_NEAR` of the
// eye goes by its distance, wherever it stands, behind the eye too; a farther
// one is drawn, by its distance, only where its reach meets the picture
// widened by the same margin, sorted again on the same changes and turns; on
// a flight from one seat to another, every chair by its distance. The
// farthest, at LOD2, have no contact shadow there.
//
// Every choice of the chairs' levels, over the whole venue, in the view from a
// seat and at the start of every flight, holds what the scene draws to its
// tier's cap (`TRIANGLE_CAP`): 1.5 M triangles on the full tier and 0.6 M on
// the lite tier, the chairs' and all the rest's, counted whether in the
// picture or not; a chair of a level hidden is neither drawn nor counted. While the chairs chosen come to more, one at a time goes
// down a level of detail, those outside the picture (the lite tier's nearest,
// behind the eye) before those in it and the farthest first, twice over; then
// the farthest outside the picture are left out, which brings the near radius
// in, and only then the farthest of those in it.
//
// States, as the map draws them (`seatStates`):
//
//   free         the category's colour (its twin, `VenueColours.chairs`);
//                under a mouse 30% toward white, glowing 0.10; with the
//                focus as it is, glowing 0.10, with the focused ring's plaque
//                and a white ring on the floor
//   yours        `VenueColours.yours`, glowing 0.25, the yours plaque, a
//                ring on the floor that pulses every 1.8 s, still where
//                motion is reduced, and the follow spot on the seat held last
//   pending      #fafafa and its plaque;  releasing   the twin and its plaque
//   taken        #45454c and the taken plaque
//   unknown      no chair: a flat plate of the seat's footprint, since a
//                seat of a place with no entry in `taken` is never drawn
//                as a chair coloured free
//
// While a band is highlighted, the twin of every chair sold in another band
// is 70% toward #2a2a2e: a seat is sold in the band its host says (`bandOf`,
// the map's overlay for the seat or its place), else in its own category. A wheelchair space has no chair: a rounded tile of its cell in its
// colour at 85% over the carpet, with a white figure and its plaque.
//
// Drawing on demand: `update` answers whether a frame is owed, which is so
// only when something drawn changed, or while a held seat's ring pulses
// (never where motion is reduced). In the view from a seat the seat's own
// chair and ring are not drawn while its eye is at the seat, where the camera
// sits; stepped back from it, they are, in the seat's state, as every other
// seat's: held, the yours colour, glowing 0.25, and the ring; releasing, free
// or taken, as such. No plaque is: the view's pin, a label of the page, stands
// over the chair of a seat held (`labels.ts`).

import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  LineBasicMaterial,
  LineLoop,
  Matrix4,
  mergeGeometries,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  Quaternion,
  RingGeometry,
  RoundedBoxGeometry,
  Scene,
  Shape,
  ShapeGeometry,
  Sphere,
  Vector2,
  Vector3,
  type Material,
  type Object3D,
  type PerspectiveCamera,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from './three';
import type { SeatDrawState, VenueColours } from '../picker/index';
import { CHAIR_TOP, CHAIR_WIDTH, chairFit, chairLod, chairParts, joined, triangles, type Lod, type Tier } from './chair';
import { along, type GeoSeat, type VenueGeometry } from './geometry';
import { createLights } from './lights';
import { VENUE, roomEnvironment, roomEnvironmentSteps, toneRenderer, upholstery, venueMaterials } from './materials';
import { PLAQUE, cellUv, createPlaques, plaqueAtlas, plaqueSize } from './plaques';

export interface VenueScene {
  readonly scene: Scene;
  /**
   * Draws the seats in these states: `held` the hold's seats in their order, a band highlighted, the focused seat and the
   * one under a mouse; `bandOf`, the band a seat of a place is sold in where it is not its own, which the highlight goes
   * by. Answers whether a frame is owed.
   */
  update(states: (seatId: string) => SeatDrawState, held: ReadonlySet<string>, highlight: string | null, focused: string | null, hover: string | null, bandOf?: (placeId: string, seatId: string) => string | undefined): boolean;
  /**
   * The whole venue, or the view from `viewedSeat`; the levels drawn; and, from a seat, whether its eye is away from the
   * seat's own, stepped back, where the seat's own chair and ring are drawn, in the seat's state.
   */
  setView(mode: 'overview' | 'seat', viewedSeat: string | null, shownLevels: ReadonlySet<string>, steppedBack?: boolean): void;
  /**
   * Puts each chair in the bucket of its distance from the camera, and the plaques at its pitch: when the camera settles,
   * not at each frame. In the view from a seat, by what the eye sees, and only where that changed; with `from`, the
   * camera at the other end of a flight within that view, by what either sees, for each frame of the flight between;
   * and with `all`, on the way to another seat, by the nearer of their eyes, with no chair left out.
   */
  rebucket(camera: PerspectiveCamera, from?: PerspectiveCamera, all?: boolean): void;
  /** In the view from a seat, while the camera turns: sorts the chairs again where the look left the margin they were sorted for; answers whether it did. */
  track(camera: PerspectiveCamera): boolean;
  /** The house lights' share: 1 normally, 0.35 in the view from a seat. */
  setHouseLights(share: number): void;
  setTier(tier: Tier): void;
  /** Frees every geometry, material, texture and render target it made. */
  dispose(): void;
}

export interface SceneOptions {
  tier: Tier;
  colours: VenueColours;
  reducedMotion(): boolean;
  doc: Document;
  /** The renderer the scene is drawn with: its tone mapping, its shadow maps and the room's environment are the scene's to set. */
  renderer: WebGLRenderer;
}

/** How many chairs are placed between two steps of the build. */
const STEP = 500;
/** How many points are laid between two steps: of the rows' treads, and of a level's parapets, areas, walls and decorations. */
const POINT_STEP = 500;
/** How many tables are made between two steps, and how many of their tops or pedestals are joined into one geometry. */
const TABLE_STEP = 20;
/** How many of the room's pilasters are made between two steps. */
const PILASTER_STEP = 100;
/**
 * How much of its own colour the carpet glows by on the lite tier, for the light the full tier's environment gives the
 * floor; and the stage's dressing, for the light it gives the stage: the deck, which the stage key lights already, a
 * little, so that it keeps about 3 times the luminance of the stalls' floor, and the back curtain, the deck's fascia,
 * the proscenium and the masking as much as the carpet. On theatre-50, in the phone's frame, the view from Stalls Row
 * A Seat 5 on the lite tier then has 100% of the full tier's mean luma, where it had 61%.
 */
const LITE_FLOOR_GLOW = 0.8;
const LITE_DECK_GLOW = 0.1;
const LITE_DRESSING_GLOW = 0.8;
const PLATE = 0;
const CHAIR = 1;
const TILE = 2;
const HOVER_GLOW = 0.1;
const YOURS_GLOW = 0.25;
const PULSE_MS = 1800;
/** The most held seats that get a ring on the floor. */
const RINGS = 64;
const NOSING = 0.02;
/** How far past each edge of the picture the view from a seat on the full tier draws chairs, in degrees; how many of those, the nearest to the eye, take LOD0. */
export const SEAT_VIEW_CULL_MARGIN_DEG = 10;
export const SEAT_VIEW_LOD0_CAP = 1200;
/** How near the eye of the view from a seat on the lite tier a chair is drawn by its distance alone, in metres: the nearest rows, wherever the buyer looks. */
export const LITE_NEAR = 10;
/** The most triangles a frame of each tier draws, the chairs and all the rest of the scene. */
export const TRIANGLE_CAP: Readonly<Record<Tier, number>> = { full: 1_500_000, lite: 600_000 };
/** How far a chair reaches from the point 0.5 m over its floor, its contact shadow too, in metres. */
const REACH = 0.7;

type V3 = readonly [number, number, number];
/** The tangents of a picture's edges, left, right, bottom and top, as a camera sees: x / depth and y / depth. */
type Edges = readonly [number, number, number, number];

/** Where a camera's picture ends, as the tangents of its edges; a view offset moves them. */
function edgesOf(camera: PerspectiveCamera): Edges {
  const e = camera.projectionMatrix.elements;
  const [sx, ox, sy, oy] = [e[0] as number, e[8] as number, e[5] as number, e[9] as number];
  return [(ox - 1) / sx, (ox + 1) / sx, (oy - 1) / sy, (oy + 1) / sy];
}

/** Edges widened by an angle each way, short of a right angle. */
function widened(edges: Edges, degrees: number): Edges {
  const turn = (tangent: number, by: number): number => Math.tan(Math.max(-1.55, Math.min(1.55, Math.atan(tangent) + (by * Math.PI) / 180)));
  return [turn(edges[0], -degrees), turn(edges[1], degrees), turn(edges[2], -degrees), turn(edges[3], degrees)];
}

/**
 * Flat triangles, each with its normal, gathered into one geometry, a quad at a time: `quad` takes a quad a, b, c, d,
 * wound to face `normal`, its UV where it is, in metres. (A comment on a method would be kept in the built file, which
 * the size budget counts.)
 */
class Surfaces {
  private readonly points: number[] = [];
  private readonly normals: number[] = [];
  private readonly uvs: number[] = [];

  quad(a: V3, b: V3, c: V3, d: V3, normal: V3): void {
    const u: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v: V3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const facing = u[1] * v[2] - u[2] * v[1];
    const facingY = u[2] * v[0] - u[0] * v[2];
    const facingZ = u[0] * v[1] - u[1] * v[0];
    const corners = facing * normal[0] + facingY * normal[1] + facingZ * normal[2] < 0 ? [a, d, c, a, c, b] : [a, b, c, a, c, d];
    const flat = Math.abs(normal[1]) > 0.5;
    for (const [x, y, z] of corners) {
      this.points.push(x, y, z);
      this.normals.push(...normal);
      this.uvs.push(flat ? x : x + z, flat ? z : y);
    }
  }

  geometry(): BufferGeometry | null {
    if (this.points.length === 0) return null;
    const made = new BufferGeometry();
    made.setAttribute('position', new BufferAttribute(floats(this.points), 3));
    made.setAttribute('normal', new BufferAttribute(floats(this.normals), 3));
    made.setAttribute('uv', new BufferAttribute(floats(this.uvs), 2));
    return made;
  }
}

/** The numbers of a list in a typed array, copied one by one: the typed array's own copy of a long list takes many times as long. */
function floats(values: readonly number[]): Float32Array {
  const copy = new Float32Array(values.length);
  for (let k = 0; k < values.length; k += 1) copy[k] = values[k] as number;
  return copy;
}

/** An outline of X and Z pairs raised from `base` to `top`; `null` where there is nothing to raise. */
function prism(outline: readonly number[], base: number, top: number): BufferGeometry | null {
  if (outline.length < 6 || !(top > base)) return null;
  const points: Vector2[] = [];
  for (let k = 0; k + 1 < outline.length; k += 2) points.push(new Vector2(outline[k] ?? 0, -(outline[k + 1] ?? 0)));
  return new ExtrudeGeometry(new Shape(points), { depth: top - base, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(0, base, 0);
}

/** A box of a size, its foot's middle at (x, y, z), turned `angle` about Y. */
function boxAt(width: number, height: number, depth: number, x: number, y: number, z: number, angle: number): BufferGeometry {
  return new BoxGeometry(width, height, depth).translate(0, height / 2, 0).rotateY(angle).translate(x, y, z);
}

/** The turn about Y that faces +Z the way (x, z) points. */
const turnOf = (x: number, z: number): number => Math.atan2(x, z);

/** A transform, as the sixteen numbers of an instance. */
function compose(x: number, y: number, z: number, angle: number, sx: number, sz: number): Matrix4 {
  return new Matrix4().compose(new Vector3(x, y, z), new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), angle), new Vector3(sx, 1, sz));
}

/** An instanced mesh with room for `capacity`, none drawn yet, a colour each where `coloured`. */
function instanced(name: string, geometry: BufferGeometry, material: Material, capacity: number, coloured = false): InstancedMesh {
  const mesh = new InstancedMesh(geometry, material, 0);
  mesh.instanceMatrix = new InstancedBufferAttribute(new Float32Array(capacity * 16), 16);
  if (coloured) mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
  mesh.name = name;
  return mesh;
}

/** Sets how many instances a mesh draws, says that they changed, and measures its bounding sphere again. */
function drawCount(mesh: InstancedMesh, count: number): void {
  mesh.count = count;
  mesh.visible = count > 0;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor !== null) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingSphere();
}

/**
 * The scene of a venue, a step at a time, so that no step is long: the
 * generator yields after each band of a texture it paints, after every 100
 * pilasters, after the room and after the stage, after every 500 points laid
 * (of the rows' treads, of a parapet's path and the outline of the floor it
 * stands on, of the outlines of standing areas, walls and decorations), after
 * each of a level's floors, after every 20 tables made and every 20 of their
 * tops or pedestals joined, after every 500 chairs, after each level's chairs
 * are bucketed, on the full tier after each step of the room's environment
 * (`roomEnvironmentSteps`), and before the seats are laid out, and returns the
 * scene when it is done.
 */
export function* sceneSteps(geometry: VenueGeometry, options: SceneOptions): Generator<void, VenueScene> {
  const { colours, renderer } = options;
  const scene = new Scene();
  scene.background = new Color(VENUE.background);
  scene.environmentIntensity = 0.25;
  toneRenderer(renderer);
  /** Everything made that is freed with the scene. */
  const owned = new Set<{ dispose(): void }>();
  const own = <T extends { dispose(): void }>(made: T): T => {
    owned.add(made);
    return made;
  };
  const materials = yield* venueMaterials();
  const house = { value: 1 };
  let seatMaterial = upholstery(options.tier, house);
  // Everything takes the shadows of the full tier; only what stands in the house casts one: the chairs, the parapets and
  // the tables. The room's shell never does, or the ceiling would put the whole house in its shadow.
  const add = (parent: Object3D, name: string, made: BufferGeometry | null, material: Material | Material[], casts = false): void => {
    if (made === null) return;
    const mesh = new Mesh(own(made), material);
    mesh.name = name;
    mesh.receiveShadow = true;
    mesh.castShadow = casts;
    parent.add(mesh);
  };

  const TAKEN = new Color(VENUE.taken);
  const PENDING = new Color(VENUE.pending);
  const DIM = new Color(VENUE.dim);
  const WHITE = new Color(VENUE.white);
  const CARPET = new Color(VENUE.carpet);
  const YOURS = new Color(colours.yours);
  const twins = new Map<string, Color>();
  const twinOf = (category: string): Color => {
    let twin = twins.get(category);
    if (twin === undefined) {
      twin = new Color(Object.prototype.hasOwnProperty.call(colours.chairs, category) ? colours.chairs[category] : colours.chairDefault);
      twins.set(category, twin);
    }
    return twin;
  };

  // The levels, in the order the geometry meets them, each a group that is drawn or not.
  const levels = new Map<string, Group>();
  const levelOf = (id: string): Group => {
    let group = levels.get(id);
    if (group === undefined) {
      group = new Group();
      group.name = `level:${id}`;
      levels.set(id, group);
      scene.add(group);
    }
    return group;
  };
  for (const part of [...geometry.seats, ...geometry.treads, ...geometry.parapets, ...geometry.tables, ...geometry.areas, ...geometry.walls, ...geometry.decor]) levelOf(part.levelId);

  // The room: a carpeted floor, and walls and a ceiling seen from inside only, so that a camera outside sees in.
  const { room } = geometry;
  const width = room.maxX - room.minX;
  const length = room.maxZ - room.minZ;
  const floor = new PlaneGeometry(width, length).rotateX(-Math.PI / 2).translate((room.minX + room.maxX) / 2, room.floor, (room.minZ + room.maxZ) / 2);
  const uv = floor.getAttribute('uv');
  for (let k = 0; k < uv.count; k += 1) uv.setXY(k, uv.getX(k) * width, uv.getY(k) * length);
  add(scene, 'floor', floor, materials.carpet);
  const shell = new Surfaces();
  const [x0, x1, z0, z1, y0, y1] = [room.minX, room.maxX, room.minZ, room.maxZ, room.floor, room.ceiling];
  shell.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [1, 0, 0]);
  shell.quad([x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0], [-1, 0, 0]);
  shell.quad([x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [0, 0, 1]);
  shell.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, -1]);
  shell.quad([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], [0, -1, 0]);
  add(scene, 'walls', shell.geometry(), materials.wall);
  const pilasters: BufferGeometry[] = [];
  for (const z of room.pilasters) {
    pilasters.push(boxAt(0.16, y1 - y0, 0.3, x0 + 0.08, y0, z, 0), boxAt(0.16, y1 - y0, 0.3, x1 - 0.08, y0, z, 0));
    if (pilasters.length % PILASTER_STEP === 0) yield;
  }
  if (pilasters.length > 0) add(scene, 'pilasters', mergeGeometries(pilasters), materials.pilaster);
  for (const box of pilasters) box.dispose();
  yield;

  // The stage: its deck, and for a stage at the end of the room its extension, proscenium, masking, curtain and lighting bar.
  const { stage } = geometry;
  let backCurtain: MeshStandardMaterial | null = null;
  if (stage !== null) {
    const at = levelOf(stage.levelId);
    add(at, 'stage', prism(stage.outline, stage.base, stage.top), [materials.deck, materials.dark]);
    if (stage.extension !== null) add(at, 'stage-extension', prism(stage.extension, stage.base, stage.top), [materials.deck, materials.dark]);
    const arch = stage.proscenium;
    if (arch !== null) {
      const [ax, az, bx, bz] = arch.line;
      const angle = turnOf(-stage.upstage[0], -stage.upstage[1]);
      const [mx, mz] = [(ax + bx) / 2, (az + bz) / 2];
      const [ux, uz] = [(bx - ax) / arch.opening, (bz - az) / arch.opening];
      const header = arch.top + 1;
      const parts = [boxAt(arch.opening + 1.6, header - arch.top, arch.depth, mx, arch.top, mz, angle)];
      for (const side of [-1, 1]) {
        const edge = (arch.opening / 2 + 0.4) * side;
        parts.push(boxAt(0.8, header - stage.base, arch.depth, mx + ux * edge, stage.base, mz + uz * edge, angle));
        // A masking leg 1.5 m upstage of each side of the opening.
        const leg = (arch.opening / 2 - 0.3) * side;
        parts.push(boxAt(1.2, arch.height, 0.05, mx + ux * leg + stage.upstage[0] * 1.5, stage.top, mz + uz * leg + stage.upstage[1] * 1.5, angle));
      }
      const [cx, cz, dx, dz] = arch.bar;
      const barLength = Math.hypot(dx - cx, dz - cz);
      parts.push(boxAt(barLength, 0.06, 0.06, (cx + dx) / 2, arch.barHeight, (cz + dz) / 2, angle));
      for (const share of [0.25, 0.5, 0.75]) {
        parts.push(new CylinderGeometry(0.09, 0.12, 0.3, 10).translate(cx + (dx - cx) * share, arch.barHeight - 0.18, cz + (dz - cz) * share));
      }
      add(at, 'proscenium', mergeGeometries(parts), materials.dark);
      for (const part of parts) part.dispose();
      backCurtain = yield* materials.curtain();
      const [ex, ez, fx, fz] = arch.curtain;
      const span = Math.hypot(fx - ex, fz - ez);
      const curtain = new PlaneGeometry(span, arch.height).translate(0, arch.height / 2, 0).rotateY(angle).translate((ex + fx) / 2, stage.top, (ez + fz) / 2);
      add(at, 'curtain', curtain, backCurtain);
    }
  }

  yield;
  // Each level's treads, risers and nosings, its aisle step lights, its parapets, tables, standing areas and shapes.
  const stepsOf = new Map<string, Matrix4[]>();
  let laid = 0;
  /** Counts points laid, and steps once `POINT_STEP` have been laid since the last step. */
  function* lay(points: number): Generator<void, void> {
    laid += points;
    if (laid >= POINT_STEP) {
      laid = 0;
      yield;
    }
  }
  for (const [id, group] of levels) {
    const tops = new Surfaces();
    const faces = new Surfaces();
    const noses = new Surfaces();
    const lamps: Matrix4[] = [];
    for (const tread of geometry.treads) {
      if (tread.levelId !== id) continue;
      const points = along(tread.path, tread.facing);
      const rise = tread.top - tread.bottom > 0.005;
      const edge = (k: number, by: number, y: number): V3 => {
        const point = points[k];
        return point === undefined ? [0, y, 0] : [point.x + point.nx * by, y, point.z + point.nz * by];
      };
      for (let k = 0; k + 1 < points.length; k += 1) {
        const [front, back, top, bottom] = [tread.front, -tread.back, tread.top, tread.bottom];
        tops.quad(edge(k, back, top), edge(k + 1, back, top), edge(k + 1, front, top), edge(k, front, top), [0, 1, 0]);
        noses.quad(edge(k, front, top + 0.002), edge(k + 1, front, top + 0.002), edge(k + 1, front - NOSING, top + 0.002), edge(k, front - NOSING, top + 0.002), [0, 1, 0]);
        if (rise) faces.quad(edge(k, front, bottom), edge(k + 1, front, bottom), edge(k + 1, front, top), edge(k, front, top), [tread.facing[0], 0, tread.facing[1]]);
      }
      const ends = [0, points.length - 1];
      for (const k of ends) {
        const point = points[k];
        const other = points[k === 0 ? 1 : k - 1];
        if (point === undefined) continue;
        const [ox, oz] = other === undefined ? [point.x - point.nz, point.z + point.nx] : [other.x, other.z];
        if (rise) faces.quad(edge(k, tread.front, tread.bottom), edge(k, -tread.back, tread.bottom), edge(k, -tread.back, tread.top), edge(k, tread.front, tread.top), [point.x - ox, 0, point.z - oz]);
        lamps.push(compose(point.x, tread.top + 0.05, point.z, turnOf(tread.facing[0], tread.facing[1]), 1, 1));
      }
      yield* lay(points.length);
    }
    add(group, 'treads', tops.geometry(), materials.carpet);
    yield;
    add(group, 'risers', faces.geometry(), materials.riser);
    yield;
    add(group, 'nosings', noses.geometry(), materials.nosing);
    yield;
    stepsOf.set(id, lamps);

    for (const parapet of geometry.parapets) {
      if (parapet.levelId !== id) continue;
      const wall = new Surfaces();
      const rail = new Surfaces();
      const points = along(parapet.path, [0, 0]);
      const half = parapet.thickness / 2;
      for (let k = 0; k + 1 < points.length; k += 1) {
        const [a, b] = [points[k], points[k + 1]];
        if (a === undefined || b === undefined) continue;
        for (const side of [-1, 1]) {
          const [an, bn] = [half * side, half * side];
          const normal: V3 = [a.nx * side, 0, a.nz * side];
          wall.quad([a.x + a.nx * an, parapet.base, a.z + a.nz * an], [b.x + b.nx * bn, parapet.base, b.z + b.nz * bn], [b.x + b.nx * bn, parapet.top, b.z + b.nz * bn], [a.x + a.nx * an, parapet.top, a.z + a.nz * an], normal);
        }
        rail.quad([a.x - a.nx * half, parapet.top, a.z - a.nz * half], [b.x - b.nx * half, parapet.top, b.z - b.nz * half], [b.x + b.nx * half, parapet.top, b.z + b.nz * half], [a.x + a.nx * half, parapet.top, a.z + a.nz * half], [0, 1, 0]);
      }
      add(group, 'parapet', wall.geometry(), materials.parapet, true);
      add(group, 'rail', rail.geometry(), materials.rail);
      add(group, parapet.under.kind, prism(parapet.under.outline, parapet.under.bottom, parapet.under.top), materials.parapet, true);
      yield* lay((parapet.path.length + parapet.under.outline.length) / 2);
    }

    const tops2: BufferGeometry[] = [];
    const feet: BufferGeometry[] = [];
    for (const table of geometry.tables) {
      if (table.levelId !== id) continue;
      const [cx, cz] = table.centre;
      const [left, near, right, far] = table.box;
      tops2.push(
        table.round
          ? new CylinderGeometry(table.radius, table.radius, 0.04, 28).translate(cx, table.top - 0.02, cz)
          : new RoundedBoxGeometry(right - left, 0.04, far - near, 2, 0.02).translate((left + right) / 2, table.top - 0.02, (near + far) / 2),
      );
      feet.push(new CylinderGeometry(0.05, 0.08, table.top - table.floor - 0.04, 12).translate(cx, (table.floor + table.top - 0.04) / 2, cz));
      if (tops2.length % TABLE_STEP === 0) yield;
    }
    if (tops2.length > 0) {
      const top = yield* joined(tops2, TABLE_STEP);
      const pedestal = yield* joined(feet, TABLE_STEP);
      add(group, 'tables', top, materials.deck, true);
      add(group, 'pedestals', pedestal, materials.frame, true);
    }

    for (const area of geometry.areas) {
      if (area.levelId !== id) continue;
      const twin = twinOf(area.category);
      const points: Vector2[] = [];
      const ring: number[] = [];
      for (let k = 0; k + 1 < area.outline.length; k += 2) {
        points.push(new Vector2(area.outline[k] ?? 0, -(area.outline[k + 1] ?? 0)));
        ring.push(area.outline[k] ?? 0, area.top + 0.002, area.outline[k + 1] ?? 0);
      }
      add(group, `area:${area.id}`, new ShapeGeometry(new Shape(points)).rotateX(-Math.PI / 2).translate(0, area.top, 0), own(new MeshStandardMaterial({ color: new Color(VENUE.carpet).lerp(twin, 0.18), roughness: 0.95 })));
      const line = new BufferGeometry();
      line.setAttribute('position', new BufferAttribute(new Float32Array(ring), 3));
      group.add(new LineLoop(own(line), own(new LineBasicMaterial({ color: twin }))));
      yield* lay(area.outline.length / 2);
    }

    for (const wall of geometry.walls) {
      if (wall.levelId !== id) continue;
      add(group, wall.kind, prism(wall.outline, wall.base, wall.top), wall.kind === 'wall' ? materials.wall : [materials.deck, materials.dark]);
      yield* lay(wall.outline.length / 2);
    }
    for (const decor of geometry.decor) {
      if (decor.levelId !== id) continue;
      add(group, 'decor', prism(decor.outline, decor.base, decor.top), materials.decor);
      yield* lay(decor.outline.length / 2);
    }
    yield;
  }

  // The seats: where each chair stands and how it is turned and fitted, and what each is.
  const seats = geometry.seats;
  const count = seats.length;
  const indexOf = new Map<string, number>();
  const levelIds = [...levels.keys()];
  const levelAt = new Uint16Array(count);
  const matrices = new Float32Array(count * 16);
  const wheelchair = new Uint8Array(count);
  const rightEnd = new Uint8Array(count);
  const flagCell = new Int8Array(count).fill(-1);
  const kinds = new Uint8Array(count);
  const colour = new Float32Array(count * 3);
  const glow = new Float32Array(count);
  const stateCell = new Int8Array(count).fill(-1);
  for (let i = 0; i < count; i += 1) {
    const seat = seats[i] as GeoSeat;
    indexOf.set(seat.id, i);
    levelAt[i] = levelIds.indexOf(seat.levelId);
    const fit = chairFit(seat.spacing, seat.rowSpacing);
    compose(seat.x, seat.floor, seat.z, turnOf(seat.facing[0], seat.facing[1]), fit.width / CHAIR_WIDTH, fit.depth).toArray(matrices, i * 16);
    wheelchair[i] = seat.flags.includes('wheelchair') ? 1 : 0;
    flagCell[i] = wheelchair[i] === 1 ? PLAQUE.wheelchair : seat.flags.includes('companion') ? PLAQUE.companion : seat.flags.includes('restricted_view') ? PLAQUE.restricted : -1;
    // A row's end on its right, where no seat of the row stands beside it: a seat at a table is alone, and has one too.
    const before = seats[i - 1];
    const after = seats[i + 1];
    const right = (other: GeoSeat | undefined): boolean => other !== undefined && other.rowId === seat.rowId && seat.rowId !== null && (other.x - seat.x) * -seat.facing[1] + (other.z - seat.z) * seat.facing[0] > 0;
    rightEnd[i] = right(before) || right(after) ? 0 : 1;
    if ((i + 1) % STEP === 0) yield;
  }

  // Each level's buckets, plates and tiles; what a chair draws at each level of detail, its upholstery and frame, and a
  // row's right end's armrest.
  const parts = [chairParts(0), chairParts(1), chairParts(2)];
  const sizes = parts.map((part) => [triangles(part.upholstery) + triangles(part.frame), triangles(part.arm)] as const);
  interface Bucket {
    chairs: InstancedMesh;
    frame: InstancedMesh | null;
    arms: InstancedMesh | null;
    shadows: InstancedMesh;
    glow: InstancedBufferAttribute;
    count: number;
    armCount: number;
  }
  const buckets: Bucket[] = [];
  const plates: InstancedMesh[] = [];
  const tiles: InstancedMesh[] = [];
  const figures: InstancedMesh[] = [];
  // A wheelchair space's tile: a square of its cell with corners rounded by 0.15 of it.
  const tileShape = new Shape();
  const [edge, corner] = [0.5, 0.35];
  tileShape.moveTo(-edge, -corner).absarc(-corner, -corner, edge - corner, Math.PI, 1.5 * Math.PI).lineTo(corner, -edge).absarc(corner, -corner, edge - corner, 1.5 * Math.PI, 2 * Math.PI);
  tileShape.lineTo(edge, corner).absarc(corner, corner, edge - corner, 0, 0.5 * Math.PI).lineTo(-corner, edge).absarc(-corner, corner, edge - corner, 0.5 * Math.PI, Math.PI);
  const atlas = own(plaqueAtlas(options.doc, colours.marks));
  const figureMaterial = own(new MeshBasicMaterial({ map: atlas, transparent: true, depthWrite: false, toneMapped: false }));
  for (let at = 0; at < levelIds.length; at += 1) {
    const id = levelIds[at] as string;
    const group = levels.get(id) as Group;
    let chairs = 0;
    let ends = 0;
    let spaces = 0;
    let all = 0;
    for (let i = 0; i < count; i += 1) {
      if (levelAt[i] !== at) continue;
      all += 1;
      if (wheelchair[i] === 1) spaces += 1;
      else {
        chairs += 1;
        ends += rightEnd[i] as number;
      }
    }
    ([0, 1, 2] as const).forEach((lod: Lod) => {
      const made = lod === 0 ? parts[0] : lod === 1 ? parts[1] : parts[2];
      if (made === undefined) return;
      const shape = own(at === 0 ? made.upholstery : made.upholstery.clone());
      const glowing = new InstancedBufferAttribute(new Float32Array(chairs), 1);
      shape.setAttribute('glow', glowing);
      const seatsMesh = own(instanced(`chairs:${id}:${lod}`, shape, seatMaterial, chairs, true));
      const shared = seatsMesh.instanceMatrix;
      const shadow = own(instanced(`shadows:${id}:${lod}`, own(new PlaneGeometry(0.62, 0.62).rotateX(-Math.PI / 2).translate(0, 0.003, 0)), materials.shadow, 0));
      shadow.instanceMatrix = shared;
      seatsMesh.castShadow = seatsMesh.receiveShadow = true;
      let frame: InstancedMesh | null = null;
      let arms: InstancedMesh | null = null;
      if (made.frame !== null && made.arm !== null) {
        frame = own(instanced(`frames:${id}:${lod}`, own(at === 0 ? made.frame : made.frame.clone()), materials.frame, 0));
        frame.instanceMatrix = shared;
        frame.castShadow = frame.receiveShadow = true;
        arms = own(instanced(`arms:${id}:${lod}`, own(at === 0 ? made.arm : made.arm.clone()), materials.frame, ends));
        arms.castShadow = true;
      }
      for (const mesh of [seatsMesh, frame, arms, shadow]) if (mesh !== null) group.add(mesh);
      buckets.push({ chairs: seatsMesh, frame, arms, shadows: shadow, glow: glowing, count: 0, armCount: 0 });
    });
    const plate = own(instanced(`plates:${id}`, own(new BoxGeometry(0.48, 0.02, 0.46).translate(0, 0.01, 0)), materials.plate, all));
    const tile = own(instanced(`tiles:${id}`, own(new ShapeGeometry(tileShape).rotateX(-Math.PI / 2).translate(0, 0.012, 0)), materials.tile, spaces, true));
    const figure = new PlaneGeometry(0.8, 0.8).rotateX(-Math.PI / 2).translate(0, 0.016, 0);
    const corners = figure.getAttribute('uv');
    for (let k = 0; k < corners.count; k += 1) corners.setXY(k, ...cellUv(PLAQUE.figure, corners.getX(k), corners.getY(k)));
    const figured = own(instanced(`figures:${id}`, own(figure), figureMaterial, spaces));
    const lamps = stepsOf.get(id) ?? [];
    const step = own(instanced(`steps:${id}`, own(new BoxGeometry(0.08, 0.025, 0.02)), materials.step, lamps.length));
    lamps.forEach((matrix, k) => step.setMatrixAt(k, matrix));
    drawCount(step, lamps.length);
    plate.receiveShadow = tile.receiveShadow = true;
    group.add(plate, tile, figured, step);
    plates.push(plate);
    tiles.push(tile);
    figures.push(figured);
    yield;
  }

  // The plaques, the rings on the floor, and the lights.
  const bounds = new Sphere();
  bounds.setFromPoints([new Vector3(...geometry.bounds.min), new Vector3(...geometry.bounds.max)]);
  const plaques = createPlaques(atlas, count * 2, bounds);
  own(plaques.geometry);
  own(plaques.material as Material);
  const yoursRing = own(new MeshBasicMaterial({ color: colours.yours, transparent: true, opacity: 0.9, depthWrite: false, toneMapped: false }));
  const rings = own(instanced('rings', own(new RingGeometry(0.36, 0.42, 40).rotateX(-Math.PI / 2).translate(0, 0.004, 0)), yoursRing, RINGS));
  rings.onBeforeRender = () => {
    yoursRing.opacity = options.reducedMotion() ? 0.9 : 0.6 + 0.3 * Math.cos((2 * Math.PI * performance.now()) / PULSE_MS);
  };
  const focusRing = new Mesh(own(new RingGeometry(0.4, 0.43, 40).rotateX(-Math.PI / 2).translate(0, 0.005, 0)), own(new MeshBasicMaterial({ color: VENUE.white, toneMapped: false })));
  focusRing.name = 'focus-ring';
  focusRing.visible = false;
  const lights = createLights(geometry, materials.radial);
  scene.add(plaques, rings, focusRing, lights.group);

  // ——— What the seats are now, and where the camera stood when it last settled.
  let tier = options.tier;
  let environment: WebGLRenderTarget | null = null;
  let mode: 'overview' | 'seat' = 'overview';
  let viewed = -1;
  /** Whether the eye of the view from a seat is away from the seat's own: its chair and ring are drawn then, in the seat's state. */
  let stepped = false;
  let shown: ReadonlySet<string> = new Set(levelIds);
  let eye: Vector3 | null = null;
  const forward = new Vector3();
  let focal = 1;
  let last: { states: unknown; held: unknown; highlight: unknown; focused: unknown; hover: unknown } | null = null;
  let held: ReadonlySet<string> = new Set();
  let focused = -1;
  let aimed = -1;
  let ringCount = 0;
  /**
   * What the chairs of the view from a seat were sorted for: the eye, the edges of its picture and those
   * edges widened by the margin, and the camera's inverse. `null` where the chairs go by their distance. On the way to
   * another seat, until the camera settles there, `wide` is `null`: no chair is left out, as the picture on the way is
   * not the one they were sorted for. On a zoom's flight, `from` is what the camera at its other end sees.
   */
  let sight: Sight | null = null;
  interface Sight {
    eye: Vector3;
    edges: Edges;
    wide: Edges | null;
    inverse: Matrix4;
    from?: Sight;
  }

  const sightOf = (camera: PerspectiveCamera): Sight => {
    const edges = edgesOf(camera);
    return { eye: camera.getWorldPosition(new Vector3()), edges, wide: widened(edges, SEAT_VIEW_CULL_MARGIN_DEG), inverse: camera.matrixWorld.clone().invert() };
  };

  /** Whether a camera at a sight's eye sees only what lies inside its margin: each corner of its picture inside the widened edges. */
  function within(at: Sight, camera: PerspectiveCamera): boolean {
    if (at.wide === null || camera.getWorldPosition(new Vector3()).distanceTo(at.eye) > 1e-3) return false;
    const [l, r, b, t] = edgesOf(camera);
    const [wl, wr, wb, wt] = at.wide;
    const corner = new Vector3();
    for (const [x, y] of [[l, b], [l, t], [r, b], [r, t]] as const) {
      corner.set(x, y, -1).transformDirection(camera.matrixWorld).transformDirection(at.inverse);
      const depth = -corner.z;
      if (!(depth > 0) || corner.x < wl * depth || corner.x > wr * depth || corner.y < wb * depth || corner.y > wt * depth) return false;
    }
    return true;
  }

  /**
   * The level of detail of each chair, or -1 for one not drawn. Over the whole venue and on the way to it, each by its
   * distance from the camera. In the view from a seat (`sight`), not a chair whose reach lies wholly outside the widened
   * picture, or behind the eye; of the chairs in it, the `SEAT_VIEW_LOD0_CAP` nearest to the eye take LOD0 (LOD1 where
   * seats stand too close for it, as `chairLod` says), and the rest LOD1, or LOD2 where the distance rule gives them
   * LOD2: an arena's far side, thousands of chairs a few pixels wide, would take the full tier past its triangles at
   * LOD1. On the way to another seat (`wide` `null`), every chair is drawn by the distance rule, of which the nearest
   * 1,200 at most take LOD0. On the lite tier, each chair drawn goes by the lite distance rule, and one within
   * `LITE_NEAR` of the eye is drawn wherever it stands. Then, while the chairs and everything else the scene draws come
   * to more triangles than the tier's cap, a chair at a time goes down a level of detail, those outside the picture
   * before those in it and the farthest first, twice over; then the farthest outside the picture are left out, which
   * brings the near radius in, and only then the farthest in it.
   */
  function chosen(): Int8Array {
    const lods = new Int8Array(count).fill(-1);
    const away = new Float64Array(count);
    const out = new Uint8Array(count);
    const order: number[] = [];
    const at = mode === 'seat' ? sight : null;
    const point = new Vector3();
    const lite = tier === 'lite';
    /** Whether a chair's reach lies wholly outside a sight's widened picture, or behind its eye. */
    const outside = (one: Sight, seat: GeoSeat): boolean => {
      const [l, r, b, t] = one.wide as Edges;
      const reach = (tangent: number): number => REACH * Math.hypot(1, tangent);
      point.set(seat.x, seat.floor + 0.5, seat.z).applyMatrix4(one.inverse);
      const depth = -point.z;
      return depth < -REACH || r * depth - point.x < -reach(r) || point.x - l * depth < -reach(l) || t * depth - point.y < -reach(t) || point.y - b * depth < -reach(b);
    };
    for (let i = 0; i < count; i += 1) {
      const seat = seats[i] as GeoSeat;
      // A chair of a level hidden is not drawn, and takes nothing of the cap.
      if (kinds[i] !== CHAIR || (i === viewed && !stepped) || !shown.has(seat.levelId)) continue;
      // On a zoom's flight, by the nearer of its two eyes, and in either's picture.
      let distance = Infinity;
      for (const from of at === null ? [eye] : [at.eye, at.from?.eye]) if (from) distance = Math.min(distance, Math.hypot(seat.x - from.x, seat.floor - from.y, seat.z - from.z));
      if (at?.wide) {
        out[i] = +(outside(at, seat) && (at.from === undefined || outside(at.from, seat)));
        if (out[i] && !(lite && distance <= LITE_NEAR)) continue;
      }
      away[i] = distance;
      lods[i] = at === null || lite ? chairLod(distance, tier, seat.spacing) : 1;
      order.push(i);
    }
    if (at !== null && !lite) {
      // The distance of the last of the nearest in view, and how many at that distance still take LOD0.
      let last = Infinity;
      let ties = 0;
      if (order.length > SEAT_VIEW_LOD0_CAP) {
        const sorted = Float64Array.from(order, (i) => away[i] as number).sort();
        last = sorted[SEAT_VIEW_LOD0_CAP - 1] as number;
        let below = 0;
        while ((sorted[below] as number) < last) below += 1;
        ties = SEAT_VIEW_LOD0_CAP - below;
      }
      for (let i = 0; i < count; i += 1) {
        if (lods[i] !== 1) continue;
        const distance = away[i] as number;
        const finest = distance < last || (distance === last && ties-- > 0);
        const spacing = (seats[i] as GeoSeat).spacing;
        lods[i] = finest ? chairLod(at.wide === null ? distance : 0, 'full', spacing) : Math.max(1, chairLod(distance, 'full', spacing));
      }
    }
    // What a chair draws: its upholstery and frame, its right armrest at a row's right end, and its contact shadow, which
    // the farthest have not in the view from a seat on the lite tier.
    const cost = (i: number, lod: number): number => {
      const [own, arm] = sizes[lod] ?? [0, 0];
      return lod < 0 ? 0 : own + (rightEnd[i] as number) * arm + (at !== null && lite && lod > 1 ? 0 : 2);
    };
    const most = TRIANGLE_CAP[tier];
    let total = 0;
    scene.traverseVisible((object) => {
      if (object instanceof Mesh && !/^(chairs|frames|arms|shadows):/.test(object.name)) total += triangles(object.geometry) * object.count;
    });
    for (let i = 0; i < count; i += 1) total += cost(i, lods[i] as number);
    if (total <= most) return lods;
    order.sort((i, k) => (out[k] as number) - (out[i] as number) || (away[k] as number) - (away[i] as number));
    for (let pass = 0; pass < 4; pass += 1) {
      for (const i of order) {
        const lod = lods[i] as number;
        if (total <= most) return lods;
        if (lod < 0 || (pass === 2 && !out[i])) continue;
        const next = pass < 2 ? Math.min(2, lod + 1) : -1;
        total += cost(i, next) - cost(i, lod);
        lods[i] = next;
      }
    }
    return lods;
  }

  /**
   * Puts each seat where its state and the camera say: a chair in a bucket, a plate or a tile; then the rings and the
   * plaques. In the view from a seat, the seat's own chair is drawn only where its eye is stepped back, in its state.
   */
  function assign(): void {
    for (const bucket of buckets) bucket.count = bucket.armCount = 0;
    const counts = { plates: new Uint32Array(levelIds.length), tiles: new Uint32Array(levelIds.length) };
    for (let i = 0; i < count; i += 1) {
      const seat = seats[i] as GeoSeat;
      const at = levelAt[i] as number;
      const kind = kinds[i];
      if (kind === PLATE) {
        const plate = plates[at] as InstancedMesh;
        plate.instanceMatrix.array.set(matrices.subarray(i * 16, i * 16 + 16), (counts.plates[at] as number) * 16);
        counts.plates[at] = (counts.plates[at] as number) + 1;
      } else if (kind === TILE) {
        const slot = counts.tiles[at] as number;
        const turn = turnOf(seat.facing[0], seat.facing[1]);
        (tiles[at] as InstancedMesh).setMatrixAt(slot, compose(seat.x, seat.floor, seat.z, turn, seat.spacing * 0.92, seat.rowSpacing * 0.92));
        (tiles[at] as InstancedMesh).instanceColor?.array.set(colour.subarray(i * 3, i * 3 + 3), slot * 3);
        const side = Math.min(seat.spacing, seat.rowSpacing) * 0.92;
        (figures[at] as InstancedMesh).setMatrixAt(slot, compose(seat.x, seat.floor, seat.z, turn, side, side));
        counts.tiles[at] = slot + 1;
      }
    }
    levelIds.forEach((_, at) => {
      drawCount(plates[at] as InstancedMesh, counts.plates[at] as number);
      drawCount(tiles[at] as InstancedMesh, counts.tiles[at] as number);
      drawCount(figures[at] as InstancedMesh, counts.tiles[at] as number);
    });
    placeRings();
    // The chairs, once all else is placed, which their levels are held under the tier's cap with.
    const lods = chosen();
    for (let i = 0; i < count; i += 1) {
      const lod = lods[i] as number;
      if (lod < 0) continue;
      const bucket = buckets[(levelAt[i] as number) * 3 + lod] as Bucket;
      const slot = bucket.count;
      bucket.chairs.instanceMatrix.array.set(matrices.subarray(i * 16, i * 16 + 16), slot * 16);
      bucket.chairs.instanceColor?.array.set(colour.subarray(i * 3, i * 3 + 3), slot * 3);
      bucket.glow.array[slot] = glow[i] as number;
      bucket.count = slot + 1;
      if (bucket.arms !== null && rightEnd[i] === 1) {
        bucket.arms.instanceMatrix.array.set(matrices.subarray(i * 16, i * 16 + 16), bucket.armCount * 16);
        bucket.armCount += 1;
      }
    }
    // In the view from a seat on the lite tier, the farthest chairs, LOD2's, which have no frame, cast no contact shadow.
    const bare = sight !== null && mode === 'seat' && tier === 'lite';
    for (const bucket of buckets) {
      for (const mesh of [bucket.chairs, bucket.frame, bucket.shadows]) if (mesh !== null) drawCount(mesh, bare && mesh === bucket.shadows && bucket.frame === null ? 0 : bucket.count);
      if (bucket.arms !== null) drawCount(bucket.arms, bucket.armCount);
      bucket.glow.needsUpdate = true;
    }
    placePlaques();
  }

  /**
   * The rings on the floor: one under each held seat that is drawn, at most `RINGS`, but in the view from a seat the
   * seat's own, which would lie under the camera, until its eye steps back; and the focused seat's. Only a ring drawn
   * makes `update` owe frames.
   */
  function placeRings(): void {
    ringCount = 0;
    for (const id of held) {
      const i = indexOf.get(id);
      const seat = i === undefined ? undefined : seats[i];
      if (seat === undefined || i === undefined || kinds[i] === PLATE || !shown.has(seat.levelId) || (mode === 'seat' && i === viewed && !stepped) || ringCount >= RINGS) continue;
      const scale = Math.min(1, seat.spacing / CHAIR_WIDTH);
      rings.setMatrixAt(ringCount, compose(seat.x, seat.floor, seat.z, 0, scale, scale));
      ringCount += 1;
    }
    drawCount(rings, ringCount);
    const seat = seats[focused];
    focusRing.visible = seat !== undefined && kinds[focused] !== PLATE && shown.has(seat.levelId) && stateCell[focused] === PLAQUE.focused;
    if (seat !== undefined) focusRing.position.set(seat.x, seat.floor, seat.z);
  }

  /** The plaques at the pitch the camera sees each seat at, in the overview only. */
  function placePlaques(): void {
    const position = plaques.geometry.getAttribute('position') as BufferAttribute;
    const size = plaques.geometry.getAttribute('size') as BufferAttribute;
    const cell = plaques.geometry.getAttribute('cell') as BufferAttribute;
    let used = 0;
    if (eye !== null && mode === 'overview') {
      const ratio = renderer.getPixelRatio();
      const right = new Vector3(-forward.z, 0, forward.x).normalize();
      for (let i = 0; i < count; i += 1) {
        const seat = seats[i] as GeoSeat;
        const mark = stateCell[i] as number;
        const flag = flagCell[i] as number;
        if ((mark < 0 && flag < 0) || kinds[i] === PLATE || !shown.has(seat.levelId)) continue;
        const depth = (seat.x - eye.x) * forward.x + (seat.floor - eye.y) * forward.y + (seat.z - eye.z) * forward.z;
        if (depth <= 0.05) continue;
        const pitch = (seat.spacing * focal) / depth;
        const px = plaqueSize(pitch);
        if (px === 0) continue;
        const perPx = depth / focal;
        const y = seat.floor + (kinds[i] === TILE ? 0.02 : CHAIR_TOP) + 0.06 + (px / 2) * perPx;
        const both = mark >= 0 && flag >= 0 && pitch >= 24;
        const cells = both ? [mark, flag] : [mark >= 0 ? mark : flag];
        cells.forEach((one, k) => {
          const shift = both ? (k === 0 ? -1 : 1) * (px / 2 + 1) * perPx : 0;
          position.setXYZ(used, seat.x + right.x * shift, y, seat.z + right.z * shift);
          size.setX(used, px * ratio);
          cell.setX(used, one);
          used += 1;
        });
      }
    }
    plaques.geometry.setDrawRange(0, used);
    plaques.visible = used > 0;
    for (const attribute of [position, size, cell]) attribute.needsUpdate = true;
  }

  /** What a tier changes but where the seats are: the shadow maps, the upholstery, the room's environment and the floor's glow. */
  function applyTier(next: Tier): void {
    tier = next;
    lights.setShadows(next === 'full', renderer);
    // The lite tier has no environment, whose light lifts the floor and the stage on the full tier: the carpet and the
    // stage's dressing glow instead.
    materials.carpet.emissiveIntensity = next === 'lite' ? LITE_FLOOR_GLOW : 0;
    materials.deck.emissiveIntensity = next === 'lite' ? LITE_DECK_GLOW : 0;
    for (const dressing of [materials.dark, backCurtain]) if (dressing !== null) dressing.emissiveIntensity = next === 'lite' ? LITE_DRESSING_GLOW : 0;
    const before = seatMaterial;
    seatMaterial = upholstery(next, house);
    for (const bucket of buckets) bucket.chairs.material = seatMaterial;
    before.dispose();
    if (next === 'full' && environment === null) environment = roomEnvironment(renderer);
    if (next === 'lite' && environment !== null) {
      environment.dispose();
      environment = null;
    }
    scene.environment = environment === null ? null : environment.texture;
  }

  function setTier(next: Tier): void {
    applyTier(next);
    assign();
  }

  // The full tier's room environment, in steps of its own, which `applyTier` then takes.
  if (options.tier === 'full') environment = yield* roomEnvironmentSteps(renderer);
  applyTier(options.tier);
  yield;
  assign();

  return {
    scene,
    update(states, heldNow, highlight, focusedNow, hover, bandOf) {
      if (last !== null && last.states === states && last.held === heldNow && last.highlight === highlight && last.focused === focusedNow && last.hover === hover) return ringCount > 0 && !options.reducedMotion();
      last = { states, held: heldNow, highlight, focused: focusedNow, hover };
      let changed = false;
      let regroup = false;
      const paint = new Color();
      for (let i = 0; i < count; i += 1) {
        const seat = seats[i] as GeoSeat;
        const state = states(seat.id);
        const kind = state === 'unknown' ? PLATE : wheelchair[i] === 1 ? TILE : CHAIR;
        if (kind !== kinds[i]) {
          kinds[i] = kind;
          regroup = true;
        }
        let shine = 0;
        let mark = -1;
        if (state === 'taken') {
          paint.copy(TAKEN);
          mark = PLAQUE.taken;
        } else if (state === 'pending') {
          paint.copy(PENDING);
          mark = PLAQUE.pending;
        } else if (state === 'yours') {
          paint.copy(YOURS);
          shine = YOURS_GLOW;
          mark = PLAQUE.yours;
        } else {
          paint.copy(twinOf(seat.category));
          if (highlight !== null && (bandOf?.(seat.placeId, seat.id) ?? seat.category) !== highlight) paint.lerp(DIM, 0.7);
          if (state === 'releasing') mark = PLAQUE.releasing;
          else if (state === 'free' && focusedNow === seat.id) {
            shine = HOVER_GLOW;
            mark = PLAQUE.focused;
          } else if (state === 'free' && hover === seat.id) {
            paint.lerp(WHITE, 0.3);
            shine = HOVER_GLOW;
          }
        }
        if (kind === TILE) paint.lerpColors(CARPET, paint, 0.85);
        const at = i * 3;
        if (colour[at] !== Math.fround(paint.r) || colour[at + 1] !== Math.fround(paint.g) || colour[at + 2] !== Math.fround(paint.b) || glow[i] !== Math.fround(shine) || stateCell[i] !== mark) {
          paint.toArray(colour, at);
          glow[i] = shine;
          stateCell[i] = mark;
          changed = true;
        }
      }
      // The follow spot, on the seat held last that the venue has.
      let aim = -1;
      for (const id of heldNow) aim = indexOf.get(id) ?? aim;
      if (aim !== aimed) {
        aimed = aim;
        lights.follow(aim < 0 ? null : (seats[aim] ?? null));
        changed = true;
      }
      // What the rings stand under: a change of either changes a seat's colour or the spot's aim, so it is placed below.
      held = heldNow;
      focused = focusedNow === null ? -1 : (indexOf.get(focusedNow) ?? -1);
      if (changed || regroup) assign();
      return changed || regroup || (ringCount > 0 && !options.reducedMotion());
    },
    setView(next, viewedSeat, shownLevels, steppedBack = false) {
      const seat = viewedSeat === null ? -1 : (indexOf.get(viewedSeat) ?? -1);
      // Away from the picture the chairs were sorted for: none left out until the camera settles again.
      if (sight !== null && (next !== mode || seat !== viewed)) sight = { ...sight, wide: null };
      mode = next;
      viewed = seat;
      stepped = next === 'seat' && steppedBack;
      shown = shownLevels;
      for (const [id, group] of levels) group.visible = shown.has(id);
      assign();
    },
    rebucket(camera, from, all) {
      eye = camera.getWorldPosition(new Vector3());
      camera.getWorldDirection(forward);
      focal = renderer.getSize(new Vector2()).y / 2 / Math.tan((camera.getEffectiveFOV() * Math.PI) / 360);
      if (mode === 'seat') {
        // Sorted for this eye, this zoom and this picture already, and still inside the margin: kept as they are.
        const edges = edgesOf(camera);
        const kept = sight;
        if (!from && kept && !kept.from && edges.every((tangent, k) => Math.abs(tangent - (kept.edges[k] as number)) < 1e-9) && within(kept, camera)) return;
        sight = { ...sightOf(camera), from: from && sightOf(from) };
        if (all) sight.wide = null;
      } else sight = null;
      assign();
    },
    track(camera) {
      if (sight === null || mode !== 'seat' || within(sight, camera)) return false;
      sight = sightOf(camera);
      eye = sight.eye.clone();
      camera.getWorldDirection(forward);
      assign();
      return true;
    },
    setHouseLights(share) {
      house.value = share;
      lights.setHouse(share);
    },
    setTier,
    dispose() {
      lights.dispose();
      environment?.dispose();
      seatMaterial.dispose();
      for (const material of materials.all) material.dispose();
      for (const texture of materials.textures) texture.dispose();
      for (const made of owned) made.dispose();
      for (const part of parts) for (const one of [part.upholstery, part.frame, part.arm]) one?.dispose();
    },
  };
}

/** The scene of a venue, whole: `sceneSteps` run to its end. */
export function createVenueScene(geometry: VenueGeometry, options: SceneOptions): VenueScene {
  const steps = sceneSteps(geometry, options);
  for (;;) {
    const step = steps.next();
    if (step.done === true) return step.value;
  }
}
