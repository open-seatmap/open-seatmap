// What the tests of the venue's view share: a view mounted through the
// entry's own `mountVenueView` in a document, on a store that records what
// it is asked to open and close, at a preset's size and insets, on fake
// timers; the words a host hands over; and the pointer events of a browser.
// Each test file that uses it mocks three's WebGLRenderer with the stand-in of
// `gl-rig.test.ts` (that file says how). A test file by its name, so that no
// build carries it; the one test at its end runs only when this file is the
// one being run.

import { InstancedMesh, PerspectiveCamera, Vector3, type Object3D, type Scene } from 'three';
import { expect, it, vi } from 'vitest';
import type { Chart } from '../format/index';
import type { CameraPreset, PickerState, PickerStore, VenueInsets, VenueView, VenueWords } from '../picker/index';
import { centreLine, fitOrbit, fitPoints, type Orbit } from './camera';
import { buildVenueGeometry, type VenueGeometry } from './geometry';
import { lastRenderer, type FakeGl } from './gl-rig.test';
import { resolveHeights } from './heights';
import { mountVenueView } from './index';
import { captionAnchors } from './labels';
import { COLOURS, stateOf } from './scene-rig.test';

/** When the clock of every test starts, in milliseconds. */
export const T0 = 1_800_000_000_000;
/** The insets a host hands each preset, and the size of the view each preset is tested at. */
export const INSETS: Readonly<Record<CameraPreset, VenueInsets>> = {
  desktop: { top: 128, right: 24, bottom: 64, left: 24 },
  panel: { top: 56, right: 12, bottom: 64, left: 12 },
  phone: { top: 68, right: 8, bottom: 64, left: 8 },
};
export const SIZES: Readonly<Record<CameraPreset, readonly [number, number]>> = { desktop: [1280, 800], panel: [400, 300], phone: [390, 600] };

/** The host's words: each says what it was asked about. */
export const WORDS: VenueWords = {
  caption: (placeId) => ({ title: `Place ${placeId}`, detail: 'Band · $25.00', free: 'Free: 3' }),
  stage: (label) => label ?? 'Stage',
  yours: 'Yours',
  row: (rowId) => `Row ${rowId}`,
  tooltip: (seatId) => `Seat ${seatId}`,
};

/** What the view told the host. */
export interface Heard {
  taps: [string, string, number][];
  hovers: (string | null)[];
  areas: string[];
  /** For each tap on no seat and no standing area, its pointer's type. */
  grounds: string[];
  cameras: { mode: 'overview' | 'seat'; moved: boolean }[];
  failures: string[];
  /** For each `onReady()`, how many frames had been drawn. */
  ready: number[];
}

export interface Mounted {
  view: VenueView;
  host: HTMLElement;
  canvas: HTMLCanvasElement;
  gl: FakeGl;
  heard: Heard;
  /** The sections the view opened and closed through the store, in order. */
  opened: string[];
  closed: string[];
  store: PickerStore;
  state: () => PickerState;
  /** Hands the view a state and the seats held, as a host's subscription does. */
  update: (state?: PickerState, held?: readonly string[]) => void;
  advance: (ms: number) => Promise<void>;
  /** The camera of the last frame drawn, and the scene. */
  camera: () => PerspectiveCamera;
  scene: () => Scene;
  /** The eye of the last frame drawn. */
  eye: () => Vector3;
}

export interface MountOptions {
  tier?: 'full' | 'lite';
  preset?: CameraPreset;
  picking?: boolean;
  held?: readonly string[];
  reduced?: boolean;
  state?: PickerState;
  /** A store of the test's own, in place of the recording one. */
  store?: PickerStore;
  size?: readonly [number, number];
  /** How long to run the timers after mounting, in milliseconds: long enough for the build, the opening dolly and the camera to settle. */
  run?: number;
  /** A `mountVenueView` of modules loaded afresh. */
  mount?: typeof mountVenueView;
  /** Called with the view as soon as it is mounted, before any timer runs. */
  first?: (view: VenueView) => void;
  /** The timers are faked already, by a rig of the store: they are left as they are. */
  keepTimers?: boolean;
}

/** A view of a chart mounted in a document, its placement set and a state handed over, the timers run. */
export async function mounted(chart: Chart, options: MountOptions = {}): Promise<Mounted> {
  if (options.keepTimers !== true) vi.useFakeTimers({ now: T0 });
  let state = options.state ?? stateOf(chart);
  const opened: string[] = [];
  const closed: string[] = [];
  const store =
    options.store ??
    ({
      getState: () => state,
      openSection: (id: string) => opened.push(id),
      closeSection: (id: string) => closed.push(id),
    } as unknown as PickerStore);
  const host = document.createElement('div');
  document.body.append(host);
  const heard: Heard = { taps: [], hovers: [], areas: [], grounds: [], cameras: [], failures: [], ready: [] };
  const made: { gl?: FakeGl } = {};
  const preset = options.preset ?? 'desktop';
  const view = (options.mount ?? mountVenueView)(host, store, {
    tier: options.tier ?? 'lite',
    colours: COLOURS,
    words: WORDS,
    reducedMotion: () => options.reduced === true,
    onSeatTap: (seatId, pointerType, pitchPx) => heard.taps.push([seatId, pointerType, pitchPx]),
    onSeatHover: (seatId) => heard.hovers.push(seatId),
    onAreaTap: (areaId) => heard.areas.push(areaId),
    onGroundTap: (pointerType) => heard.grounds.push(pointerType),
    onCamera: (camera) => heard.cameras.push(camera),
    onFailure: (code) => heard.failures.push(code),
    onReady: () => heard.ready.push(made.gl?.drawn.length ?? -1),
  });
  const gl = lastRenderer();
  made.gl = gl;
  const [width, height] = options.size ?? SIZES[preset];
  Object.defineProperty(view.element, 'clientWidth', { configurable: true, get: () => width });
  Object.defineProperty(view.element, 'clientHeight', { configurable: true, get: () => height });
  options.first?.(view);
  view.setPlacement({ preset, picking: options.picking ?? true, insets: INSETS[preset] });
  const update = (next: PickerState = state, held: readonly string[] = options.held ?? []): void => {
    state = next;
    view.update(next, new Set(held));
  };
  update();
  const advance = async (ms: number): Promise<void> => {
    await vi.advanceTimersByTimeAsync(ms);
  };
  await advance(options.run ?? 1000);
  const lastDrawn = () => {
    const drawn = gl.drawn[gl.drawn.length - 1];
    if (drawn === undefined) throw new Error('no frame was drawn');
    return drawn;
  };
  const canvas = view.element.querySelector('canvas');
  if (canvas === null) throw new Error('the view has no canvas');
  return {
    view,
    host,
    canvas,
    gl,
    heard,
    opened,
    closed,
    store,
    state: () => state,
    update,
    advance,
    camera: () => lastDrawn().camera,
    scene: () => lastDrawn().scene,
    eye: () => lastDrawn().eye,
  };
}

/** The venue's geometry, as the view builds it from a state. */
export const geometryOf = (state: PickerState): VenueGeometry => buildVenueGeometry(state, resolveHeights(state));

/** The fitted orbit of a state's venue at a preset, its size and its insets, as the camera's own functions find it. */
export function fittedOf(state: PickerState, preset: CameraPreset, size: readonly [number, number] = SIZES[preset]): Orbit {
  const g = geometryOf(state);
  const points = fitPoints(g, captionAnchors(g));
  return fitOrbit(points, centreLine(g, points), preset, size[0], size[1], INSETS[preset], new PerspectiveCamera());
}

/** The drawn instances of the instanced meshes whose names start with `prefix`. */
export function instancesOf(root: Object3D, prefix: string): number {
  let count = 0;
  root.traverse((object) => {
    if (object instanceof InstancedMesh && object.name.startsWith(prefix) && object.visible) count += object.count;
  });
  return count;
}

/** Expects two points to be the same, to `digits` decimals. */
export function expectAt(actual: Vector3, expected: Vector3, digits = 6): void {
  expect(actual.toArray().map((value) => Number(value.toFixed(digits)))).toEqual(expected.toArray().map((value) => Number(value.toFixed(digits))));
}

/** A pointer event of a browser on an element, a finger's unless `more` says otherwise. */
export function pointer(target: Element, type: string, id: number, clientX: number, clientY: number, more: Partial<PointerEventInit> = {}): PointerEvent {
  const event = new PointerEvent(type, { pointerId: id, pointerType: 'touch', isPrimary: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX, clientY, bubbles: true, cancelable: true, ...more });
  target.dispatchEvent(event);
  return event;
}

/** A tap at (x, y) by a pointer of a type. */
export function tap(target: Element, x: number, y: number, pointerType: string): void {
  pointer(target, 'pointerdown', 1, x, y, { pointerType });
  pointer(target, 'pointerup', 1, x, y, { pointerType });
}

/** A drag of one pointer by (dx, dy), in steps of at most 20 px. */
export function drag(target: Element, dx: number, dy: number, more: Partial<PointerEventInit> = {}): void {
  const [x, y] = [200, 150];
  pointer(target, 'pointerdown', 9, x, y, { pointerType: 'mouse', ...more });
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / 20));
  for (let k = 1; k <= steps; k += 1) pointer(target, 'pointermove', 9, x + (dx * k) / steps, y + (dy * k) / steps, { pointerType: 'mouse', ...more });
  pointer(target, 'pointerup', 9, x + dx, y + dy, { pointerType: 'mouse', ...more });
}

/** A turn of a wheel at (x, y). */
export function wheel(target: Element, deltaY: number, x: number, y: number): void {
  target.dispatchEvent(new WheelEvent('wheel', { deltaY, clientX: x, clientY: y, bubbles: true, cancelable: true }));
}

/** A key pressed on the view's element; answers whether its default was prevented. */
export function key(view: VenueView, name: string): boolean {
  const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true });
  view.element.dispatchEvent(event);
  return event.defaultPrevented;
}

/** Where a point of the venue is drawn by a camera, in CSS pixels. */
export function drawnAt(camera: PerspectiveCamera, point: Vector3, width: number, height: number): [number, number] {
  const seen = point.clone().project(camera);
  return [((seen.x + 1) / 2) * width, ((1 - seen.y) / 2) * height];
}

/** The point a label stands at, read from its transform: the middle of its box, which has no size in this document. */
export function labelAt(label: HTMLElement): [number, number] {
  const found = /translate\((-?[\d.e+-]+)px, (-?[\d.e+-]+)px\)/.exec(label.style.getPropertyValue('transform'));
  if (found === null) throw new Error(`a label with no place: ${label.textContent ?? ''}`);
  return [Number(found[1]), Number(found[2])];
}

/** The labels shown, of a kind or all. */
export const shownLabels = (view: VenueView, kind = ''): HTMLElement[] =>
  [...view.element.querySelectorAll<HTMLElement>(`.sp-venue-label${kind === '' ? '' : `.sp-venue-label-${kind}`}`)].filter((label) => label.style.getPropertyValue('visibility') === 'visible');

// Only when this file is the one being run: a file that imports the rig does not get this test with it.
if (expect.getState().testPath?.endsWith('view-rig.test.ts') === true) {
  it('the view rig has no test of its own to run without a mock of three', () => {
    expect(new Vector3(1, 2, 3).length()).toBeCloseTo(Math.sqrt(14), 9);
  });
}
