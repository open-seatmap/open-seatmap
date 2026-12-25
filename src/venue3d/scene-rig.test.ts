// What the tests of the venue's scene share: the samples of the format read
// as a reader reads them, the state of a store that has read them, the
// colours a host hands over, a renderer and a document that stand in for a
// browser's in Node, and a reading of which seat each instance stands at. A
// test file by its name, so that no build carries it; the one test at its end
// runs only when this file is the one being run.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { BasicShadowMap, Color, InstancedMesh, LinearSRGBColorSpace, Matrix4, NoToneMapping, PerspectiveCamera, Vector2, Vector3, type Object3D, type WebGLRenderer } from 'three';
import { expect, it } from 'vitest';
import { parseChartBytes, splitChart, type Chart } from '../format/index';
import { seatStates, type PickerState, type VenueColours } from '../picker/index';
import { buildVenueGeometry, type GeoSeat, type VenueGeometry } from './geometry';
import { resolveHeights } from './heights';
import { createVenueScene, type VenueScene } from './scene';

const SPEC = new URL('../../spec/v1/', import.meta.url);

/** A sample chart of the format, read from its bytes as a reader reads a chart. */
export function sample(name: string): Chart {
  const read = parseChartBytes(readFileSync(new URL(`samples/${name}.chart.json`, SPEC)));
  if (read.chart === null) throw new Error(`${name} is not a valid chart`);
  return read.chart;
}

/**
 * A proscenium house, read as a reader reads a chart: a stage 12 m wide and 6 m deep, then `rows` rows of a block of
 * `side` seats, an aisle, a block of `centre` seats (section `C`, its seats `C-<row>-<seat>`), an aisle and another
 * block of `side` seats, the seats `pitch` cm apart and the rows `rowPitch` cm.
 */
export function house(rows: number, side: number, centre: number, pitch: number, rowPitch: number): Chart {
  const blocks = [
    { id: 'L', x0: -150 - side * pitch - 600, n: side },
    { id: 'C', x0: -((centre - 1) * pitch) / 2, n: centre },
    { id: 'R', x0: 150 + 600 + pitch, n: side },
  ];
  const json = {
    schemaVersion: 1,
    name: 'House',
    units: 'cm',
    categories: [{ id: 'A', name: 'A', color: '#1F6FEB' }],
    levels: [
      {
        id: 'main',
        name: 'Main',
        shapes: [{ kind: 'stage', points: [[-600, -650], [600, -650], [600, -50], [-600, -50]] }],
        sections: blocks.map((block) => ({
          id: block.id,
          name: block.id,
          defaultCategory: 'A',
          rows: Array.from({ length: rows }, (_, r) => ({
            id: `${block.id}-${r + 1}`,
            label: String(r + 1),
            seats: Array.from({ length: block.n }, (_, s) => ({ id: `${block.id}-${r + 1}-${s + 1}`, label: String(s + 1), x: Math.round(block.x0 + s * pitch), y: 150 + r * rowPitch, rank: 1, flags: [] })),
          })),
        })),
      },
    ],
  };
  const read = parseChartBytes(new TextEncoder().encode(JSON.stringify(json)));
  if (read.chart === null) throw new Error('the house is not a valid chart');
  return read.chart;
}

/**
 * Two sections in a row, read as a reader reads a chart: a stage 12 m wide, then section `F` of 4 rows and behind it
 * section `B` of 6, each row of 3 seats 55 cm apart (`F-<row>-<seat>`, `B-<row>-<seat>`), the rows 90 cm apart; `B`
 * raised `elevation` cm on its own, where it is given, so that it stands at its level's floor until it is read.
 */
export function frontAndBack(elevation?: number): Chart {
  const rows = (id: string, from: number, count: number) =>
    Array.from({ length: count }, (_, r) => ({ id: `${id}-${r + 1}`, label: String(r + 1), seats: [-55, 0, 55].map((x, s) => ({ id: `${id}-${r + 1}-${s + 1}`, label: String(s + 1), x, y: from + r * 90, rank: 1, flags: [] })) }));
  const json = {
    schemaVersion: 1,
    name: 'Front and back',
    units: 'cm',
    categories: [{ id: 'A', name: 'A', color: '#1F6FEB' }],
    levels: [
      {
        id: 'main',
        name: 'Main',
        shapes: [{ kind: 'stage', points: [[-600, -650], [600, -650], [600, -50], [-600, -50]] }],
        sections: [
          { id: 'F', name: 'Front', defaultCategory: 'A', rows: rows('F', 200, 4) },
          { id: 'B', name: 'Back', defaultCategory: 'A', ...(elevation === undefined ? {} : { ext: { elevation } }), rows: rows('B', 560, 6) },
        ],
      },
    ],
  };
  const read = parseChartBytes(new TextEncoder().encode(JSON.stringify(json)));
  if (read.chart === null) throw new Error('the two sections are not a valid chart');
  return read.chart;
}

/**
 * The state of a store that has read every section of a chart: every section and table has its own entry in
 * `taken`, the seats `taken` names for it or none, but for the places `unknown` names, which have none.
 */
export function stateOf(chart: Chart, known: { taken?: Record<string, string[]>; unknown?: readonly string[] } = {}): PickerState {
  const { index, sections } = splitChart(chart);
  const places = [...sections.map((document) => document.section.id), ...index.levels.flatMap((level) => (level.tables ?? []).map((table) => table.id))];
  const taken: Record<string, ReadonlySet<string>> = {};
  for (const place of places) if (!(known.unknown ?? []).includes(place)) taken[place] = new Set(known.taken?.[place] ?? []);
  return {
    status: 'ready',
    selectable: true,
    map: null,
    index,
    levels: index.levels.map((level) => ({ id: level.id, name: level.name })),
    level: index.levels[0]?.id ?? null,
    sections: Object.fromEntries(sections.map((document) => [document.section.id, document.section])),
    free: {},
    taken,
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

/** The colours a host resolves and hands over: a twin for each of the samples' categories, the buyer's blue, and the marks'. */
export const COLOURS: VenueColours = {
  chairs: { A: 'rgb(63, 111, 216)', B: 'rgb(201, 154, 46)' },
  chairDefault: 'rgb(212, 212, 216)',
  yours: 'rgb(37, 99, 235)',
  marks: {
    fill: 'rgb(212, 212, 216)',
    text: 'rgb(24, 24, 27)',
    background: 'rgb(250, 250, 250)',
    seatYours: 'rgb(37, 99, 235)',
    seatPending: 'rgb(37, 99, 235)',
    seatTaken: 'rgb(113, 113, 122)',
    seatTakenFill: 'rgb(228, 228, 231)',
  },
};

/** The drawing buffer the stand-in renderer says it has, in CSS pixels. */
export const VIEW = { width: 800, height: 600 } as const;

/** A renderer of three as far as the scene and three's PMREMGenerator use one, which draws nothing, at a pixel ratio. */
export function fakeRenderer(pixelRatio = 1): WebGLRenderer {
  const fake = {
    toneMapping: NoToneMapping,
    toneMappingExposure: 0,
    outputColorSpace: LinearSRGBColorSpace,
    autoClear: true,
    shadowMap: { enabled: false, type: BasicShadowMap },
    xr: { enabled: false },
    state: { buffers: { depth: { getReversed: () => false } } },
    getSize: (target: Vector2) => target.set(VIEW.width, VIEW.height),
    getPixelRatio: () => pixelRatio,
    getRenderTarget: () => null,
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    getClearColor: (target: Color) => target,
    setRenderTarget: () => undefined,
    clearDepth: () => undefined,
    compile: () => undefined,
    render: () => undefined,
    // No program is made: there is none to use.
    properties: { get: () => ({}) },
  };
  return fake as unknown as WebGLRenderer;
}

/** A document whose canvases draw nowhere and count what is drawn on them. */
export function fakeDocument(): { doc: Document; painted: () => number } {
  let painted = 0;
  const context = new Proxy({} as Record<string | symbol, unknown>, {
    get: (target, key) => {
      if (key in target) return target[key];
      return () => {
        if (key === 'fill' || key === 'stroke' || key === 'fillText') painted += 1;
      };
    },
    set: (target, key, value) => {
      target[key] = value;
      return true;
    },
  });
  const doc = { createElement: () => ({ width: 0, height: 0, getContext: () => context }) };
  return { doc: doc as unknown as Document, painted: () => painted };
}

export interface Built {
  state: PickerState;
  geometry: VenueGeometry;
  scene: VenueScene;
  renderer: WebGLRenderer;
  painted: () => number;
}

/** The scene of a chart, every section read, on a tier and at a pixel ratio; nothing updated yet. */
export function built(chart: Chart, options: { tier?: 'full' | 'lite'; pixelRatio?: number; reducedMotion?: () => boolean; taken?: Record<string, string[]>; unknown?: readonly string[] } = {}): Built {
  const state = stateOf(chart, options);
  const geometry = buildVenueGeometry(state, resolveHeights(state));
  const renderer = fakeRenderer(options.pixelRatio);
  const { doc, painted } = fakeDocument();
  const scene = createVenueScene(geometry, { tier: options.tier ?? 'lite', colours: COLOURS, reducedMotion: options.reducedMotion ?? (() => false), doc, renderer });
  return { state, geometry, scene, renderer, painted };
}

/** Hands the scene the states of the store's state with these seats held, and answers whether a frame is owed. */
export function show(r: Built, held: readonly string[] = [], state: PickerState = r.state, extra: { highlight?: string; focused?: string; hover?: string } = {}): boolean {
  const seats = new Set(held);
  return r.scene.update(seatStates(state, seats), seats, extra.highlight ?? null, extra.focused ?? null, extra.hover ?? null);
}

/** A camera of the view's shape at `from`, looking at `to`. */
export function camera(from: readonly [number, number, number], to: readonly [number, number, number]): PerspectiveCamera {
  const made = new PerspectiveCamera(30, VIEW.width / VIEW.height, 0.05, 2000);
  made.position.set(...from);
  made.lookAt(new Vector3(...to));
  made.updateMatrixWorld();
  return made;
}

/** A camera `distance` metres behind a seat, up and away from the stage, looking at it. */
export function behind(seat: GeoSeat, distance: number): PerspectiveCamera {
  return camera([seat.x - seat.facing[0] * distance * 0.8, seat.floor + distance * 0.6, seat.z - seat.facing[1] * distance * 0.8], [seat.x, seat.floor, seat.z]);
}

export function seatOf(geometry: VenueGeometry, id: string): GeoSeat {
  const found = geometry.seats.find((seat) => seat.id === id);
  if (found === undefined) throw new Error(`no seat ${id}`);
  return found;
}

/** Every instanced mesh of the scene whose name starts with `prefix`. */
export function named(root: Object3D, prefix: string): InstancedMesh[] {
  const found: InstancedMesh[] = [];
  root.traverse((object) => {
    if (object instanceof InstancedMesh && object.name.startsWith(prefix)) found.push(object);
  });
  return found;
}

/** Whether an object is drawn: it and every parent of it visible. */
export function drawnNow(object: Object3D): boolean {
  for (let at: Object3D | null = object; at !== null; at = at.parent) if (!at.visible) return false;
  return true;
}

const key = (x: number, y: number, z: number): string => `${x.toFixed(3)} ${y.toFixed(3)} ${z.toFixed(3)}`;

/** The seat each drawn instance of a mesh stands at, by its place: the seat at the instance's translation. */
export function instanceSeats(mesh: InstancedMesh, geometry: VenueGeometry): GeoSeat[] {
  const at = new Map(geometry.seats.map((seat) => [key(seat.x, seat.floor, seat.z), seat]));
  const matrix = new Matrix4();
  const point = new Vector3();
  const seats: GeoSeat[] = [];
  for (let index = 0; index < mesh.count; index += 1) {
    mesh.getMatrixAt(index, matrix);
    point.setFromMatrixPosition(matrix);
    const seat = at.get(key(point.x, point.y, point.z));
    if (seat === undefined) throw new Error(`${mesh.name} has an instance at no seat, ${key(point.x, point.y, point.z)}`);
    seats.push(seat);
  }
  return seats;
}

/** Where the seat `id` is among the instances of the meshes named so: the mesh and the index. */
export function instanceOf(r: Built, prefix: string, id: string): { mesh: InstancedMesh; index: number }[] {
  const found: { mesh: InstancedMesh; index: number }[] = [];
  for (const mesh of named(r.scene.scene, prefix)) {
    instanceSeats(mesh, r.geometry).forEach((seat, index) => {
      if (seat.id === id) found.push({ mesh, index });
    });
  }
  return found;
}

/** How many chairs stand at the seat `id`. */
export const chairsAt = (r: Built, id: string): number => instanceOf(r, 'chairs:', id).length;

/** The sum of the drawn instances of the meshes named so. */
export const instances = (r: Built, prefix: string): number => named(r.scene.scene, prefix).reduce((sum, mesh) => sum + mesh.count, 0);

/** Expects two colours to be equal, channel by channel, to the precision an instance's colour keeps. */
export function expectColour(actual: Color, expected: Color, what = ''): void {
  expect([actual.r, actual.g, actual.b].map((channel) => Math.round(channel * 1e5)), what).toEqual([expected.r, expected.g, expected.b].map((channel) => Math.round(channel * 1e5)));
}

// Only when this file is the one being run: a file that imports the rig does not get this test with it.
if (expect.getState().testPath === fileURLToPath(import.meta.url)) {
  it('the scene rig builds theatre-50 and reads each chair back at its seat', () => {
    const r = built(sample('theatre-50'));
    show(r);
    r.scene.rebucket(behind(seatOf(r.geometry, 'S1-C-5'), 10));
    expect(instances(r, 'chairs:')).toBe(49);
    expect(chairsAt(r, 'S1-B-3')).toBe(1);
    r.scene.dispose();
  });
}
