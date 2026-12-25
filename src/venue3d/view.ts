// The venue's 3D view: a canvas and its layer of labels in an element of its
// own, which the host puts where it shows the view.
//
// - The venue is built from the first state the host hands over with a
//   chart: its geometry, then its scene, in slices of at most 8 ms with a
//   turn of the event loop between them, so that the page never waits long. It is built again,
//   the same way, when the state has a section the built venue does not, as
//   a split chart's does once a section is read; the old scene is drawn until
//   the new one is done, and a flight under way sorts the new one's chairs at
//   its first frame on it. The view from a seat the camera is at or flies to
//   then finds its way back again (`stepBack`), as a section read may stand
//   behind it at a height of its own, which it does not have unread: where
//   that moves the eye, or a zoom flies along the old way, the eye flies to
//   the new way from the frame drawn last. Nothing is thrown at the host: a
//   build that fails is `onFailure('BUILD_FAILED')`.
// - A frame is drawn only when something drawn changed, the camera moved, a
//   flight runs or a held seat's ring pulses, while a drag or a pinch is
//   under way and the frame watch still judges the device (below), or, while
//   the labels are shown, when the host hands over a state in which what
//   their words come from changed (what is free, the map, the chart, the
//   categories), never for the time left alone; none while idle, while the
//   view is inactive, off the screen or in a hidden tab. `onReady()` follows
//   the first frame drawn.
// - It opens, through the store it is handed, each section and table that is
//   in the picture, at its floor or at its chairs' tops, where its seats are
//   drawn `DOTS_FROM_PX` apart or more, and in the view from a seat each one
//   within 5 m of the eye and not behind the way it first looks, whether the
//   chart is whole or split; it keeps one open while it is near the picture,
//   and closes it when it is not, when its level is hidden (at once, when the
//   state shows another level), and when the view is inactive or disposed,
//   in flight too. That is all it does with the store: the state comes
//   through `update`, from the host's own subscription.
// - A drag orbits the whole venue, or turns the view from a seat; two
//   fingers, the right button or the shift key move the point it orbits; a
//   pinch or a wheel dollies (about the floor under the pointer) or zooms the
//   view from a seat (its field of view, and past its widest its eye's step
//   back), a wheel by exp(deltaY × 0.0015); a tap picks a seat
//   while picking is on and the whole venue is shown, or else a standing
//   area, or else is told as a tap on the ground. Every pointer is ignored
//   while the camera flies.
// - Keys, while the element has the focus: the arrows turn by 5° (4° up and
//   down), + and - zoom a step, Home flies to the whole venue, and the
//   Escape key lands a flight, or leaves the view from a seat, and is then
//   taken, so that a host's own handler of the key does nothing more. A key
//   with Ctrl, Cmd or Alt is left to the page, and so is one a handler before
//   the view's took already (its default prevented): a host's that closed a
//   sheet of its own with the Escape key, say. Any other key's move, and
//   `show`, `zoom`, `refit` or `zoomToPitch`, while the camera flies goes
//   where it would go from the flight's end, flying there from the pose the
//   flight drew last (`halt`).
// - Over the whole venue the levels above the one the state shows are
//   hidden; the view from a seat shows them all, with the house lights at
//   35%, fading over the flight in and back over the flight out. The seat's
//   own chair is not drawn while the eye is at the seat; stepped back, from
//   the first frame of the step out until the eye drawn lands at the seat,
//   steps in pressed before the step before lands too, it is, in the seat's
//   state, with its ring where the seat is held, and the pin of each seat
//   held stands over its chair as over the whole venue, at every frame, the
//   only label of the view from a seat.
// - While a band is highlighted, the captions of the places sold in another
//   band are at 40%, and the chairs of the seats sold in another band are
//   dimmed, by the map's rule: a place is sold in the band the map's overlay
//   names for it, else in the chart's; a seat in the band the overlay names
//   for it or its place, else in the chart's own for the seat.
// - A lost context is `onFailure('WEBGL_CONTEXT_LOST')`, once; one given back
//   brings nothing back. The frame watch moves a slow device to the lite tier
//   and a slower one to `onFailure('TOO_SLOW')`, by the time from one frame
//   of a flight, a drag or a pinch (where motion is reduced too) to the next,
//   where the one asked for the next as it was drawn, so that the time is the
//   device's. A flight's frames do so; a drag's and a pinch's do so while the
//   watch still judges, from their first move of the camera until a pointer
//   is lifted, still or not. A frame asked for by an input (a move of the
//   pointer, a key's turn, a wheel's notch) comes at the pace of the hand,
//   and is not timed.

import { Box3, MathUtils, PerspectiveCamera, Plane, Raycaster, Vector2, Vector3, WebGLRenderer, type InstancedMesh, type Material } from './three';
import { DOTS_FROM_PX, createGestures, seatStates, type CameraPreset, type PickerState, type PickerStore, type SeatDrawState, type VenueInsets, type VenueView, type VenueViewOptions } from '../picker/index';
import { CHAIR_TOP } from './chair';
import { NEAREST_M, ZOOM_STEP, centreLine, dollyRange, fitOrbit, fitPoints, fitSteps, heldLook, heldOrbit, lookEye, lookFlight, lookPose, orbitPose, placeCamera, seatFov, seatLook, stepBack, zoomedLook, type Look, type Orbit, type Pose } from './camera';
import { FLIGHT_MS, RAISE, easeInOut, easeOut, flight } from './flight';
import { geometrySteps, type GeoSeat, type VenueGeometry } from './geometry';
import { resolveHeights } from './heights';
import { captionAnchors, createLabels, labelSpots, type Anchor } from './labels';
import { pickSeat, pitchOf, screenOf, seatBoxSteps, seatPoint } from './picking';
import { readyPrograms, type Programs } from './programs';
import { sceneSteps, type VenueScene } from './scene';
import { createFrameWatch } from './tier';

/** Whether the opening dolly has been flown in this page: once, at the first build of the first view, unless a seat is held then; where motion is reduced it is a cut to the fit. */
let introduced = false;

/** The most work of one slice of the build, in milliseconds; how long the camera is still before it settles. */
const SLICE_MS = 8;
const SETTLE_MS = 150;
/** The longest a build waits for the GPU to finish what it was handed before the build, in milliseconds. */
const GPU_WAIT_MS = 1000;
/** How many points of the places' rows are laid, and how many seats taken by their ids, between two steps of the view's own part of the build. */
const POINT_STEP = 5000;
const SEAT_STEP = 5000;
/** The house lights' share in the view from a seat; a key's turn and tilt; the orbit's turn and tilt for each pixel dragged. */
const HOUSE_DOWN = 0.35;
const KEY_TURN = MathUtils.degToRad(5);
const KEY_TILT = MathUtils.degToRad(4);
const ORBIT_TURN = 0.0055;
const ORBIT_TILT = 0.0045;
/** How much a wheel zooms for each pixel it turns, `exp(-deltaY × rate)`, at most twice either way in one turn; a line of it is 16 px and a page the picture's height. */
const WHEEL_RATE = 0.0015;
/** How far past the picture's edge a place stays open, as a share of the picture's half. */
const KEEP = 1.5;
/** Where a place is seen from: its floor, and its chairs' tops. How near the eye of the view from a seat a place is open, in metres: a turn of the head shows it. */
const HEIGHTS = [0, CHAIR_TOP] as const;
const NEAR_M = 5;
/** What each arrow key turns by: a turn left and a tilt up. */
const ARROWS: Readonly<Record<string, readonly [number, number]>> = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
/**
 * The fields of the state the labels' words and places come from, which may change no chair: the chart's index (the
 * places, the stage's name), the map (its overlay's bands), what is free, the categories' names and prices, the
 * sections read (their rows' letters), the level shown, the band highlighted (the captions of the others are faint,
 * where every chair may be taken) and a question of the host's (the tooltip leaves out its seat's state while it is
 * open). The store keeps each the same while it does not change; no label says the time left.
 */
const LABELLED_FROM = ['index', 'map', 'free', 'categories', 'sections', 'level', 'highlight', 'awaitingHost'] as const satisfies readonly (keyof PickerState)[];

type Cam = { mode: 'overview'; orbit: Orbit } | { mode: 'seat'; look: Look; id: string };
type Shown = PickerState & { highlight?: string | null; focused?: string | null };
type Placement = { preset: CameraPreset; picking: boolean; insets: VenueInsets };
/** Where a place's seats are, read or not: points of its rows' treads and its seats at tables, and how far apart its seats are. */
type Sample = { levelId: string; xyz: number[]; spacing: number };

/** What a build makes: the scene, and the view's own parts of the venue, with the fit at the size and placement it was made for. */
interface Built {
  geometry: VenueGeometry;
  made: VenueScene;
  seats: Map<string, GeoSeat>;
  boxes: InstancedMesh;
  anchors: Anchor[];
  categories: Map<string, string>;
  samples: Map<string, Sample>;
  floors: Box3;
  points: Vector3[];
  fit: { w: number; h: number; placement: Placement; orbit: Orbit };
}

/**
 * Where the seats of each place are, a step at a time (the generator yields after every 5,000 points of the rows'
 * treads and every 5,000 seats): each point of each row's tread and each seat at a table, with how far apart its
 * seats are, a section's rows' length over their gaps; the box of them all; and the seats by their ids.
 */
export function* sampleSteps(from: PickerState, geometry: VenueGeometry, metres: number): Generator<void, { samples: Map<string, Sample>; floors: Box3; seats: Map<string, GeoSeat> }> {
  const spacing = new Map<string, number>();
  for (const level of from.index?.levels ?? []) {
    for (const section of level.sections ?? []) {
      let [length, gaps] = [0, 0];
      for (const row of section.rows) {
        length += Math.hypot(row.span[4] - row.span[0], row.span[5] - row.span[1]);
        gaps += Math.max(0, row.seatCount - 1);
      }
      spacing.set(section.id, gaps > 0 && length > 0 ? (length / gaps) * metres : 0.5);
    }
  }
  const samples = new Map<string, Sample>();
  const floors = new Box3();
  const at = new Vector3();
  const add = (id: string, levelId: string, x: number, y: number, z: number, apart: number): void => {
    const sample = samples.get(id) ?? { levelId, xyz: [], spacing: apart };
    sample.xyz.push(x, y, z);
    samples.set(id, sample);
    floors.expandByPoint(at.set(x, y, z));
  };
  let laid = 0;
  for (const tread of geometry.treads) {
    for (let k = 0; k + 1 < tread.path.length; k += 2) add(tread.placeId, tread.levelId, tread.path[k] ?? 0, tread.top, tread.path[k + 1] ?? 0, spacing.get(tread.placeId) ?? 0.5);
    laid += tread.path.length >> 1;
    if (laid >= POINT_STEP) {
      laid = 0;
      yield;
    }
  }
  const seats = new Map<string, GeoSeat>();
  for (const seat of geometry.seats) {
    seats.set(seat.id, seat);
    if (seat.rowId === null) add(seat.placeId, seat.levelId, seat.x, seat.floor, seat.z, seat.spacing);
    if (seats.size % SEAT_STEP === 0) yield;
  }
  return { samples, floors, seats };
}

/**
 * Whether the GPU has done all it was handed before the build's first turn, or `GPU_WAIT_MS` have gone by since it was
 * first asked: asked on the first turn, it puts a fence after all that and answers no; asked once on each later turn,
 * it reads the fence and never waits, as a fence's state changes only between turns.
 */
function gpuDone(gl: WebGL2RenderingContext, now: () => number): () => boolean {
  let fence: WebGLSync | null | undefined;
  let from: number | undefined;
  let done = false;
  return () => {
    if (done) return true;
    if (fence === undefined) {
      fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      done = fence === null;
      return done;
    }
    // A fence of null made the first answer yes, and every later one. A lost context answers null, not unsignalled: the
    // build goes on, and fails as the context is lost.
    if (gl.getSyncParameter(fence as WebGLSync, gl.SYNC_STATUS) !== gl.UNSIGNALED) done = true;
    else {
      const at = now();
      if (from === undefined) from = at;
      done = at - from >= GPU_WAIT_MS;
    }
    if (done) gl.deleteSync(fence as WebGLSync);
    return done;
  };
}

export function createVenueView(element: HTMLElement, store: Pick<PickerStore, 'openSection' | 'closeSection'>, options: VenueViewOptions): VenueView {
  const doc = element.ownerDocument;
  const win = doc.defaultView ?? window;
  const root = doc.createElement('div');
  const canvas = doc.createElement('canvas');
  const layer = doc.createElement('div');
  root.className = 'sp-venue-view';
  layer.className = 'sp-venue-labels';
  root.tabIndex = 0;
  canvas.setAttribute('aria-hidden', 'true');
  layer.setAttribute('aria-hidden', 'true');
  for (const [node, name, value] of [
    [root, 'position', 'relative'],
    [canvas, 'display', 'block'],
    [layer, 'position', 'absolute'],
    [layer, 'inset', '0'],
    [layer, 'overflow', 'hidden'],
    [layer, 'pointer-events', 'none'],
  ] as const)
    node.style.setProperty(name, value);
  root.append(canvas, layer);
  element.append(root);

  let tier = options.tier;
  const renderer = new WebGLRenderer({ canvas, antialias: tier === 'full' });
  const pixels = (): void => renderer.setPixelRatio(Math.min(win.devicePixelRatio || 1, tier === 'full' ? 2 : 1.5));
  pixels();
  // Each frame draws its shadow maps inside the same render, before its picture: what they draw is counted apart, so
  // that `inspect` says what the picture draws, the triangles the eye sees.
  const shadowsDrew = { calls: 0, triangles: 0 };
  const shadowMap = renderer.shadowMap;
  const drawShadows = shadowMap.render;
  shadowMap.render = (...args: Parameters<typeof drawShadows>): void => {
    const { calls, triangles } = renderer.info.render;
    drawShadows.apply(shadowMap, args);
    shadowsDrew.calls = renderer.info.render.calls - calls;
    shadowsDrew.triangles = renderer.info.render.triangles - triangles;
  };
  const camera = new PerspectiveCamera();
  const labels = createLabels(layer);
  const listen = new AbortController();
  const now = (): number => performance.now();

  // Until the host hands over a state, one with no chart: nothing is built, and the store is never read.
  let state = { index: null, levels: [], level: null, sections: {} } as unknown as PickerState;
  let held: ReadonlySet<string> = new Set();
  let states: (seatId: string) => SeatDrawState = () => 'unknown';
  let g: VenueGeometry | null = null;
  let scene: VenueScene | null = null;
  /** The programs of the scene drawn, readied before its first frame; what of them is the view's own is freed with the scene. */
  let programs: Programs | null = null;
  let boxes: InstancedMesh | null = null;
  let seats = new Map<string, GeoSeat>();
  let anchors: Anchor[] = [];
  let categories = new Map<string, string>();
  let points: Vector3[] = [];
  const room = new Box3();
  const floors = new Box3();
  let samples = new Map<string, Sample>();
  let builtIndex: unknown = null;
  let built = new Set<string>();
  let building = false;
  let placement: Placement = { preset: 'desktop', picking: false, insets: { top: 0, right: 0, bottom: 0, left: 0 } };
  let w = 300;
  let h = 150;
  let fitted: Orbit | null = null;
  let cam: Cam | null = null;
  let left: Orbit | null = null;
  let moved = false;
  /**
   * The flight under way: its pose at a share of its time, and for a zoom of the view from a seat its look (`look`);
   * the share of its last frame drawn (`at`), when its first was drawn, how long it takes, where it goes, the house
   * lights' shares it goes between, for a flight within one seat's view that seat's eye (`within`), and the venue its
   * chairs were sorted on for it (`sorted`).
   */
  let trip: { path: (share: number) => Pose; look: ((share: number) => Look) | null; at: number; t0: number; ms: number; to: Cam; lights: readonly [number, number] | null; within: Vector3 | false; sorted: VenueScene | false | null } | null = null;
  /**
   * A flight `halt` stopped: the pose it drew last, and the look where it was a zoom of the view from a seat, which the
   * move that stopped it flies on from; how long it had left, the house lights' share it went to, the eye of the seat
   * whose view it flew within, and the venue its chairs were sorted on for it.
   */
  let resume: { pose: Pose; look: Look | null; ms: number; lights: number | undefined; within: Vector3 | false; sorted: VenueScene | false | null } | null = null;
  let wanted: { mode: 'overview' | 'seat'; id: string | undefined } | null = null;
  let house = 1;
  let hover: string | null = null;
  /** Where the mouse is in the page while it is over the canvas, and whether a button of it is held; `null` while it is not over it. */
  let mouse: { x: number; y: number; pressed: boolean } | null = null;
  let active = true;
  let seen = true;
  let gone = false;
  let failed = false;
  let ready = false;
  let frame = 0;
  let hoverFrame = 0;
  let frames = 0;
  let lastAt = 0;
  /** Whether a draw runs now, and whether the frame asked for was asked for by one: then the time between the two is the device's. */
  let drawing = false;
  let chained = false;
  /** Whether a drag or a pinch is under way: from a move of the camera it makes until a pointer is lifted. */
  let gesturing = false;
  /** The wheel's turn the gestures zoom by now: `undefined` for none, `null` for one with Ctrl (a trackpad's pinch), else its zoom at the venue's rate. */
  let wheelTurn: number | null | undefined;
  let viewKey = '';
  let told = '';
  let buildTimer: ReturnType<typeof setTimeout> | undefined;
  let settleTimer: ReturnType<typeof setTimeout> | undefined;
  const opened = new Set<string>();
  const watch = createFrameWatch((to) => {
    if (to === 'off') return fail('TOO_SLOW');
    tier = to;
    scene?.setTier(to);
    pixels();
    request();
  }, tier);

  const dest = (): Cam | null => trip?.to ?? cam;
  const poseOf = (c: Cam): Pose => (c.mode === 'overview' ? orbitPose(c.orbit) : lookPose(c.look));
  const drawable = (): boolean => !gone && !failed && active && seen && !doc.hidden && scene !== null && cam !== null;
  const focal = (fov: number): number => h / 2 / Math.tan(MathUtils.degToRad(fov) / 2);
  /** Whether the labels are shown: over the whole venue, and on a flight to it. */
  const labelled = (): boolean => cam?.mode === 'overview' && (trip === null || trip.to.mode === 'overview');
  const shownLevels = (): Set<string> => {
    const ids = state.levels.map((level) => level.id);
    const at = ids.indexOf(state.level ?? '');
    return new Set(dest()?.mode === 'seat' || at < 0 ? ids : ids.slice(0, at + 1));
  };
  /** The band the map's overlay sells a seat or a place in, as the map reads it: the seat's own, else its place's; none where it names neither. */
  const soldAs = (placeId: string, seatId?: string): string | undefined => {
    const overlay: unknown = state.map?.overlay;
    const named = (group: 'seats' | 'sections', id: string | undefined): string | undefined => {
      const ids: unknown = typeof overlay === 'object' && overlay !== null ? (overlay as Record<string, unknown>)[group] : undefined;
      const value: unknown = id !== undefined && typeof ids === 'object' && ids !== null && Object.prototype.hasOwnProperty.call(ids, id) ? (ids as Record<string, unknown>)[id] : undefined;
      return typeof value === 'string' ? value : undefined;
    };
    return named('seats', seatId) ?? named('sections', placeId);
  };
  /** The band a section or standing area is sold in: the one the map's overlay names for it, else the chart's. */
  const categoryOf = (id: string): string | undefined => soldAs(id) ?? categories.get(id);

  function place(pose: Pose): void {
    const size = room.getSize(new Vector3()).length();
    placeCamera(camera, pose, w, h, placement.insets, Math.max(3 * size, pose.eye.distanceTo(room.getCenter(new Vector3())) + size));
  }

  function fail(code: 'WEBGL_CONTEXT_LOST' | 'TOO_SLOW' | 'BUILD_FAILED'): void {
    if (failed) return;
    failed = true;
    options.onFailure(code);
  }

  function tell(): void {
    const mode = dest()?.mode ?? 'overview';
    if (told === `${mode}${moved}`) return;
    told = `${mode}${moved}`;
    options.onCamera({ mode, moved });
  }

  /**
   * Whether the eye of the view from a seat is away from the seat's own: stepped back, flying to a step back, or, in a
   * flight within the seat's view, drawn last away from it, until it lands there, though the steps pressed since go
   * from the seat's own eye on. The scene draws the seat's own chair then, in the seat's state.
   */
  function steppedBack(): boolean {
    const to = dest();
    if (to?.mode !== 'seat') return false;
    return to.look.back > 0 || (!!trip?.within && trip.path(trip.at).eye.distanceTo(trip.within) > 1e-6);
  }

  /** Hands the scene what it draws; answers whether a frame is owed. */
  function paint(): boolean {
    const to = dest();
    if (scene === null || to === null) return false;
    const levels = shownLevels();
    const back = steppedBack();
    const key = `${to.mode} ${to.mode === 'seat' ? to.id : ''} ${back ? 'back' : ''} ${[...levels].join(' ')}`;
    const changed = key !== viewKey;
    if (changed) scene.setView(to.mode, to.mode === 'seat' ? to.id : null, levels, back);
    viewKey = key;
    const shown = state as Shown;
    return scene.update(states, held, shown.highlight ?? null, shown.focused ?? null, hover, soldAs) || changed;
  }

  function request(): void {
    if (frame !== 0 || !drawable()) return;
    frame = win.requestAnimationFrame(draw);
    chained = drawing;
  }

  function draw(): void {
    frame = 0;
    const asked = chained;
    if (!drawable() || scene === null || cam === null) return;
    const t = now();
    const flying = trip;
    drawing = true;
    try {
      if (flying !== null) {
        // A flight's time runs from its first frame.
        if (flying.t0 < 0) flying.t0 = t;
        // A flight within one seat's view, a zoom step, a turn that stops one, a flight to a way back found again on a
        // venue built since or a turn or a step that stops that one, sorts the chairs, once, before its first frame, for
        // what the eye sees at either end of it, from the pose drawn last: the picture at each frame between holds no chair
        // that both leave out, where the picture at one end alone, turned, left out those beside and behind the eye at the
        // other end, and a turn kept the sort of the step it stopped. Every other flight leaves no chair out until it
        // lands. Every flight sorts them again, once, at its first frame on a venue built while it flies, which was never
        // sorted and drew every chair at the least detail until the flight landed: a flight within one seat's view as at
        // its start; one to another seat, from the whole venue too, by the nearer of the eye drawn last and the eye it
        // goes to, as one from seat to seat goes by the eye it left, leaving none out; one to the whole venue by the
        // distance from the eye drawn last, as the whole venue goes by its own.
        if (flying.sorted !== scene) {
          flying.sorted = scene;
          paint();
          place(flying.path(flying.at));
          const at = camera.clone();
          place(poseOf(flying.to));
          scene.rebucket(at, camera, !flying.within);
        }
        const share = flying.ms > 0 ? (t - flying.t0) / flying.ms : 1;
        flying.at = Math.min(1, share);
        place(flying.path(share));
        if (flying.lights !== null) scene.setHouseLights((house = flying.lights[0] + (flying.lights[1] - flying.lights[0]) * easeInOut(flying.at)));
        if (share >= 1) land();
        else request();
      } else {
        place(poseOf(cam));
        // A turn of the view from a seat that leaves the margin its chairs were sorted for sorts them now, so that none is
        // missing at the picture's edge while the buyer turns; inside the margin, nothing is sorted.
        if (cam.mode === 'seat') scene.track(camera);
      }
      if (paint()) request();
      renderer.render(scene.scene, camera);
      frames += 1;
      // A frame time is the time from a frame of a flight, a drag or a pinch to the next, where that one asked for it:
      // the frames come back to back, at the device's pace. A frame asked for by an input (a move of the pointer, a
      // key's turn, a wheel's notch) comes at the pace of the hand, and is not timed.
      if ((flying !== null || gesturing) && asked) watch.frame(t - lastAt, true);
      lastAt = t;
      // While a drag or a pinch is under way and the watch still judges the device, each frame asks for the next, as a
      // flight's does; once a tier is kept, a gesture draws only the frames its moves ask for.
      if (gesturing && watch.judging()) request();
    } finally {
      drawing = false;
    }
    const stage = g?.stage;
    const stageLabel = stage ? state.index?.levels.find((level) => level.id === stage.levelId)?.shapes?.[stage.shapeIndex]?.label : undefined;
    const levels = shownLevels();
    const highlight = (state as Shown).highlight ?? null;
    // Stepped back from a seat, the pins of the seats held, the seat's own among them, as the whole venue shows them.
    const back = steppedBack();
    labels.draw(g !== null && (back || labelled()) ? labelSpots({ g, anchors, seats, words: options.words, camera, w, h, shown: (id) => levels.has(id), held, hover, stageLabel, highlight, categoryOf, back }) : []);
    if (!ready) {
      ready = true;
      options.onReady();
    }
  }

  /**
   * Flies the camera to `to`; with `lights`, the house lights go to that share over the flight, from the share drawn
   * last, and where it flies on from a flight `halt` stopped, to the share that one went to. A cut where motion is
   * reduced.
   */
  function fly(to: Cam, ms: number, ease: (t: number) => number, raise?: number, lights?: number): void {
    if (cam === null) return;
    const from = resume;
    resume = null;
    // A zoom of the view from a seat flies along the seat's way back, over the rows behind, from the look drawn last where
    // it flies on from a flight stopped; every other flight, from pose to pose, from the pose drawn last where it flies on
    // from a flight stopped, and so does a flight from a way back found again on a venue built since.
    const start = from === null ? (cam.mode === 'seat' ? cam.look : null) : from.look;
    // Within one seat's view: from that seat's eye, at rest, or flying on from a flight within its view that was stopped,
    // which may have flown straight, with no look (the flight to a way back found again on a venue built since).
    const seat = to.mode === 'seat' && (from === null ? start?.eye : from.within) === to.look.eye;
    const look = seat && start?.heights === to.look.heights ? lookFlight(start, to.look, ease) : null;
    const end = lights ?? from?.lights;
    const begin = from?.pose ?? poseOf(cam);
    // A flight within one seat's view sorts the chairs at its first frame; any other sorts none as it sets out, but one
    // that flies on from a flight stopped before its first frame on a venue built while it flew, by the build's own
    // flight to the way back found again or by a move made before that frame, sorts them at its first frame, as the
    // flight it stopped would have.
    trip = { path: look === null ? flight(begin, poseOf(to), ease, raise) : (share) => lookPose(look(share)), look, at: 0, t0: -1, ms: options.reducedMotion() ? 0 : ms, to, lights: end === undefined ? null : [house, end], within: seat && to.look.eye, sorted: !seat && (from?.sorted || scene) };
    tell();
    request();
  }

  /**
   * A camera at the size and placement of now: the whole venue at the fit where the buyer has not moved it, and the
   * view from a seat at the field of view of the picture's aspect, zoomed as the buyer zoomed it (its eye stepped back
   * as far, at the widest field of view), with its first tilt for this picture where the buyer has not turned it.
   */
  function current(c: Cam): Cam {
    if (c.mode === 'overview') return !moved && fitted !== null ? { mode: 'overview', orbit: fitted } : c;
    const seat = seats.get(c.id);
    const first = !c.look.turned && seat !== undefined && g !== null ? seatLook(seat, g, w, h, placement.insets) : null;
    const fov0 = seatFov(w / h);
    // Unturned, stepped back, it looks at the point the seat's view looks at with that tilt.
    const aim = first === null || c.look.aim === null ? c.look.aim : ([c.look.aim[0], first.pitch] as const);
    return { ...c, look: heldLook({ ...c.look, pitch: first?.pitch ?? c.look.pitch, aim, fov: (c.look.fov * fov0) / c.look.fov0, fov0 }) };
  }

  /** Ends a flight where it goes, at once, at the size and placement of now: a resize or a placement in flight is not lost. */
  function land(): void {
    const flying = trip;
    if (flying === null) return;
    trip = null;
    cam = current(flying.to);
    if (flying.lights !== null) scene?.setHouseLights((house = flying.lights[1]));
    tell();
    settle();
  }

  /**
   * Stops a flight for a move that starts while it flies: the camera where it was going, as `land` leaves it, which the
   * move starts from, and the pose and the look it drew last kept for the move to fly on from (`resume`), so that no
   * frame jumps to where it was going.
   */
  function halt(): void {
    const flying = trip;
    if (flying === null) return;
    trip = null;
    cam = current(flying.to);
    resume = { pose: flying.path(flying.at), look: flying.look?.(flying.at) ?? null, ms: flying.ms * (1 - flying.at), lights: flying.lights?.[1], within: flying.within, sorted: flying.sorted };
  }

  /** The camera, still: each chair in the bucket of its distance, and the sections in the picture opened. */
  function settle(): void {
    clearTimeout(settleTimer);
    if (scene === null || cam === null || trip !== null) return;
    place(poseOf(cam));
    // Under a still mouse, a resize, a placement, a landing or a build moves what is under it: the seat a click there
    // takes is hovered now, not at the mouse's next move.
    rehover();
    // The scene is handed the camera's view before its chairs are sorted for it: the view from a seat sorts them by
    // what the eye sees, and a flight that is a cut, where motion is reduced, lands before a frame has handed it over.
    paint();
    scene.rebucket(camera);
    sync();
    request();
  }

  /**
   * A move of the buyer's: drawn at once, and settled once the camera is still. One that stopped a flight flies on from
   * the pose that one drew last: a turn for as long as it had left, and a step for its own time where it stopped a zoom
   * of the view from a seat, so that steps made quickly add up, and else for as long as that flight had left where that
   * is longer, so that the rest of a long flight is not flown in a step's time.
   */
  function move(to: Cam, ms = 0): void {
    if (to.mode === 'overview') moved = true;
    if (ms > 0 || resume !== null) return fly(to, resume?.look && ms ? ms : Math.max(ms, resume?.ms ?? 0), easeOut);
    cam = to;
    tell();
    request();
    clearTimeout(settleTimer);
    settleTimer = setTimeout(settle, SETTLE_MS);
  }

  /**
   * How a place is seen by the camera as it is placed: 2 where a point of it, at its floor or at its chairs' tops, is
   * in the picture with its seats drawn `DOTS_FROM_PX` apart or more, or, from a seat, within `NEAR_M` of the eye and
   * not behind the way the view first looks; 1 where one is near the picture, its seats drawn 0.9 of that apart; else 0.
   */
  function sight(sample: { xyz: number[]; spacing: number }, look: Look | null, lens: number): number {
    const at = new Vector3();
    const [ahead, across] = look === null ? [0, 0] : [Math.cos(look.yaw0), Math.sin(look.yaw0)];
    let seen = 0;
    for (let k = 0; k + 2 < sample.xyz.length; k += 3) {
      for (const up of HEIGHTS) {
        at.fromArray(sample.xyz, k).y += up;
        if (look !== null && at.distanceTo(look.eye) <= NEAR_M && (at.x - look.eye.x) * across + (at.z - look.eye.z) * ahead >= 0) return 2;
        at.applyMatrix4(camera.matrixWorldInverse);
        const pitch = (sample.spacing * lens) / -at.z;
        if (!(pitch >= DOTS_FROM_PX * 0.9)) continue;
        at.applyMatrix4(camera.projectionMatrix);
        const off = Math.max(Math.abs(at.x), Math.abs(at.y));
        if (off <= 1 && pitch >= DOTS_FROM_PX) return 2;
        if (off <= KEEP) seen = 1;
      }
    }
    return seen;
  }

  /** Opens the places in the picture, keeps those near it, and closes the rest; all of them while the view is inactive or gone, in flight too. */
  function sync(): void {
    if (trip !== null && active && !gone) return;
    const want = new Set<string>();
    const keep = new Set<string>();
    if (active && !gone && cam !== null) {
      const levels = shownLevels();
      const lens = focal(camera.fov);
      const look = cam.mode === 'seat' ? cam.look : null;
      for (const [id, sample] of samples) {
        const seen = levels.has(sample.levelId) ? sight(sample, look, lens) : 0;
        if (seen === 2) want.add(id);
        else if (seen === 1) keep.add(id);
      }
    }
    for (const id of want) {
      if (opened.has(id)) continue;
      opened.add(id);
      store.openSection(id);
    }
    for (const id of [...opened]) {
      if (want.has(id) || keep.has(id)) continue;
      opened.delete(id);
      store.closeSection(id);
    }
  }

  /** The floor under a point of the picture, at a height; `null` where the ray never meets it. */
  function floorAt(x: number, y: number, height: number): Vector3 | null {
    const ray = new Raycaster();
    ray.setFromCamera(new Vector2((x / w) * 2 - 1, 1 - (y / h) * 2), camera);
    return ray.ray.intersectPlane(new Plane(new Vector3(0, 1, 0), -height), new Vector3());
  }

  /** The orbit's point, held inside the seats' box, a metre wider each way, from a metre under the lowest floor to 3 m over the highest. */
  const heldPoint = (at: Vector3): Vector3 => (floors.isEmpty() ? at : at.clamp(floors.min.clone().subScalar(1), floors.max.clone().add(new Vector3(1, 3, 1))));

  /** How near and how far the orbit dollies, from the seats nearest its point. */
  function dolly(o: Orbit): [number, number] {
    let spacing = 0.5;
    let best = Infinity;
    for (const sample of samples.values()) {
      for (let k = 0; k + 2 < sample.xyz.length; k += 3) {
        const away = Math.hypot((sample.xyz[k] ?? 0) - o.at.x, (sample.xyz[k + 2] ?? 0) - o.at.z);
        if (away < best) [best, spacing] = [away, sample.spacing];
      }
    }
    return dollyRange(o.fov, h, spacing, fitted?.dist ?? o.dist);
  }

  /**
   * Zooms by `factor`: the view from a seat narrows or widens, and past its widest steps its eye back, or comes back to
   * the seat before it narrows; the orbit dollies about the floor under (x, y), or about its point.
   */
  function zoomBy(factor: number, ms: number, x?: number, y?: number): void {
    if (cam === null) return;
    if (cam.mode === 'seat') return move({ ...cam, look: zoomedLook(cam.look, factor, ms > 0) }, ms);
    const o = cam.orbit;
    const dist = heldOrbit({ ...o, dist: o.dist / factor }, dolly(o)).dist;
    place(orbitPose(o));
    const about = (x === undefined || y === undefined ? null : floorAt(x, y, o.at.y)) ?? o.at;
    move({ mode: 'overview', orbit: { ...o, dist, at: heldPoint(o.at.clone().sub(about).multiplyScalar(dist / o.dist).add(about)) } }, ms);
  }

  /** Turns the view from a seat, or orbits the whole venue, by angles in radians. */
  function turn(yaw: number, tilt: number): void {
    if (cam === null) return;
    if (cam.mode === 'seat') move({ ...cam, look: heldLook({ ...cam.look, yaw: cam.look.yaw + yaw, pitch: cam.look.pitch + tilt, turned: true }) });
    else move({ mode: 'overview', orbit: heldOrbit({ ...cam.orbit, az: cam.orbit.az - yaw, polar: cam.orbit.polar - tilt }, dolly(cam.orbit)) });
  }

  /** The fitted orbit of the venue at the placement and the size now. */
  function fit(): Orbit | null {
    return g === null ? null : fitOrbit(points, centreLine(g, points), placement.preset, w, h, placement.insets, camera);
  }

  function show(mode: 'overview' | 'seat', id?: string): void {
    // The latest ask wins: a seat asked for before it was built is not flown to once the host has asked for another
    // view. Where the camera is, or is going, already, nothing more is done.
    wanted = null;
    const to = dest();
    if (to !== null && to.mode === mode && (to.mode === 'overview' || to.id === id)) return;
    const seat = id === undefined ? undefined : seats.get(id);
    if (g === null || cam === null || (mode === 'seat' && seat === undefined)) {
      wanted = { mode, id };
      return;
    }
    halt();
    if (seat !== undefined && mode === 'seat') {
      const from = cam.mode;
      if (cam.mode === 'overview') left = cam.orbit;
      fly({ mode: 'seat', look: seatLook(seat, g, w, h, placement.insets), id: seat.id }, from === 'seat' ? FLIGHT_MS.seatToSeat : FLIGHT_MS.toSeat, easeInOut, from === 'seat' ? RAISE.seat : RAISE.venue, HOUSE_DOWN);
    } else if (cam.mode === 'seat' && fitted !== null) fly({ mode: 'overview', orbit: moved && left !== null ? left : fitted }, FLIGHT_MS.toVenue, easeInOut, RAISE.venue, 1);
  }

  function refit(): void {
    halt();
    if (cam === null || fitted === null) return;
    const from = cam.mode;
    moved = false;
    fly({ mode: 'overview', orbit: fitted }, from === 'seat' ? FLIGHT_MS.toVenue : FLIGHT_MS.seatToSeat, easeInOut, from === 'seat' ? RAISE.venue : undefined, 1);
  }

  function resize(): void {
    w = root.clientWidth || 300;
    h = root.clientHeight || 150;
    renderer.setSize(w, h);
    fitted = fit();
    if (cam !== null && (cam.mode === 'seat' || trip === null)) cam = current(cam);
    settle();
  }

  /** A turn of the build, of at most `SLICE_MS` of work, then the next on a later turn of the event loop. */
  function build(): void {
    if (building || state.index === null) return;
    building = true;
    const from = state;
    const steps = (function* (): Generator<void, Built> {
      const heights = resolveHeights(from);
      const geometry = yield* geometrySteps(from, heights);
      const at = tier;
      const made = yield* sceneSteps(geometry, { tier: at, colours: options.colours, reducedMotion: options.reducedMotion, doc, renderer });
      if (at !== tier) made.setTier(tier);
      yield;
      // The view's own parts of the venue, in short steps too: the boxes clicks are cast against, where each place is
      // seen from and the seats by their ids, what the fit holds, and the fit at the size and placement of now.
      const madeBoxes = yield* seatBoxSteps(geometry.seats);
      const madeAnchors = captionAnchors(geometry);
      const madeCategories = new Map((from.index?.levels ?? []).flatMap((level) => [...(level.sections ?? []), ...(level.areas ?? [])].map((place) => [place.id, place.defaultCategory] as const)));
      yield;
      const seen = yield* sampleSteps(from, geometry, heights.metresPerUnit);
      const madePoints = fitPoints(geometry, madeAnchors);
      yield;
      const asked = { w, h, placement };
      const orbit = yield* fitSteps(madePoints, centreLine(geometry, madePoints), asked.placement.preset, asked.w, asked.h, asked.placement.insets, new PerspectiveCamera());
      return { geometry, made, boxes: madeBoxes, anchors: madeAnchors, categories: madeCategories, ...seen, points: madePoints, fit: { ...asked, orbit } };
    })();
    let made: Built | null = null;
    let ready: Programs | null = null;
    let used = false;
    // What the GPU was handed before the build (on a first build the context's own making and the drawing buffer's
    // size, on a later one the frames drawn) the first step that asks the GPU something would wait for, and hold the
    // page: the build begins once the GPU has done it.
    const caughtUp = gpuDone(renderer.getContext() as WebGL2RenderingContext, now);
    const slice = (): void => {
      if (gone) return;
      if (!caughtUp()) {
        buildTimer = setTimeout(slice, 0);
        return;
      }
      const end = now() + SLICE_MS;
      try {
        if (made !== null) {
          // The programs the venue draws with, readied before it is handed over, so that no frame waits for one: compiled,
          // then each used once, in short turns of their own.
          if (ready === null) {
            ready = readyPrograms(renderer, made.made.scene, camera);
            void ready.compiled.then(() => {
              if (!gone) buildTimer = setTimeout(slice, 0);
            });
            return;
          }
          if (!used) {
            do used = !ready.use();
            while (!used && now() < end);
            buildTimer = setTimeout(slice, 0);
            return;
          }
          // The build's end, which hands the venue to the view, has a turn of its own.
          return done(from, made, ready);
        }
        for (;;) {
          const step = steps.next();
          if (step.done === true) {
            made = step.value;
            break;
          }
          if (now() >= end) break;
        }
      } catch {
        building = false;
        return fail('BUILD_FAILED');
      }
      buildTimer = setTimeout(slice, 0);
    };
    buildTimer = setTimeout(slice, 0);
  }

  /** Whether the state has what the built venue does not: another chart, or a section read since. */
  const fresh = (): boolean => state.index !== null && (state.index !== builtIndex || Object.keys(state.sections).some((id) => state.sections[id] !== undefined && !built.has(id)));

  function done(from: PickerState, b: Built, ready: Programs): void {
    building = false;
    scene?.dispose();
    programs?.dispose();
    programs = ready;
    boxes?.geometry.dispose();
    (boxes?.material as Material | undefined)?.dispose();
    g = b.geometry;
    scene = b.made;
    builtIndex = from.index;
    built = new Set(Object.keys(from.sections).filter((id) => from.sections[id] !== undefined));
    b.made.setHouseLights(house);
    ({ seats, boxes, anchors, categories, samples, points } = b);
    floors.copy(b.floors);
    room.set(new Vector3(...b.geometry.bounds.min), new Vector3(...b.geometry.bounds.max));
    viewKey = '';
    // The fit the build made, unless the view's size or placement changed since.
    fitted = b.fit.w === w && b.fit.h === h && b.fit.placement === placement ? b.fit.orbit : fit();
    // The view from a seat the camera is at or flies to finds its way back again on the venue built now, where a section
    // read since stands behind it at a height of its own, which it did not have unread: where that moves the eye, or a
    // zoom flies along the way found before, the eye flies to the new way from the frame drawn last, its step back held
    // to the new reach; else the new way is kept for its next step.
    const to = dest();
    if (to?.mode === 'seat') {
      const next: Cam = { ...to, look: heldLook({ ...to.look, ...stepBack(to.look.eye, to.look.away, b.geometry) }) };
      if (`${next.look.backMost}${next.look.heights}` !== `${to.look.backMost}${to.look.heights}`) {
        if (trip?.look || !lookEye(next.look).equals(lookEye(to.look))) {
          halt();
          fly(next, FLIGHT_MS.step, easeOut);
        } else if (trip !== null) trip.to = next;
        else cam = next;
      }
    }
    if (cam === null && fitted !== null) {
      cam = { mode: 'overview', orbit: fitted };
      const first = !introduced;
      introduced = true;
      const seat = wanted?.mode === 'seat' && wanted.id !== undefined ? seats.get(wanted.id) : undefined;
      if (seat !== undefined) {
        cam = { mode: 'seat', look: seatLook(seat, b.geometry, w, h, placement.insets), id: seat.id };
        house = HOUSE_DOWN;
        b.made.setHouseLights(house);
        wanted = null;
      } else if (first && held.size === 0) {
        // Where motion is reduced it is a cut, as every flight is: the first frame is the fit.
        cam = { mode: 'overview', orbit: { ...fitted, dist: fitted.dist * 1.15, az: fitted.az + 0.15 } };
        fly({ mode: 'overview', orbit: fitted }, FLIGHT_MS.intro, easeOut);
        // No camera has settled on the venue, so its chairs were never sorted: the dolly sorts them at its first frame,
        // by their distance from its eye, where else every chair is drawn at the least detail until it lands.
        if (trip) trip.sorted = null;
      }
    } else if (cam?.mode === 'overview' && trip === null) cam = current(cam);
    tell();
    if (wanted !== null) show(wanted.mode, wanted.id);
    settle();
    request();
    if (fresh()) build();
  }

  /** The standing area under a point of the picture, of the levels shown. */
  function areaAt(x: number, y: number, levels: ReadonlySet<string>): string | null {
    for (const area of g?.areas ?? []) {
      const at = levels.has(area.levelId) ? floorAt(x, y, area.top) : null;
      if (at === null) continue;
      let inside = false;
      const o = area.outline;
      for (let i = 0, j = o.length - 2; i < o.length; j = i, i += 2) {
        const [xi, zi, xj, zj] = [o[i] ?? 0, o[i + 1] ?? 0, o[j] ?? 0, o[j + 1] ?? 0];
        if (zi > at.z !== zj > at.z && at.x < ((xj - xi) * (at.z - zi)) / (zj - zi) + xi) inside = !inside;
      }
      if (inside) return area.id;
    }
    return null;
  }

  /** The seat a mouse is over, or a tap means, while picking is on over the whole venue. */
  function picked(x: number, y: number, coarse: boolean, pitched = true): ReturnType<typeof pickSeat> {
    if (trip !== null || g === null || boxes === null || cam?.mode !== 'overview' || !placement.picking) return null;
    place(poseOf(cam));
    const levels = shownLevels();
    return pickSeat(x, y, coarse, camera, w, h, g.seats, boxes, (seat) => levels.has(seat.levelId), pitched);
  }

  const on = { signal: listen.signal };
  // Around the gestures' own listener of the wheel: whether the zoom it makes is a wheel's, and, for a wheel without
  // Ctrl (with it, a trackpad's pinch), the zoom of the venue's own rate in its place.
  canvas.addEventListener(
    'wheel',
    (event) => {
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? h : 1;
      wheelTurn = event.ctrlKey ? null : MathUtils.clamp(Math.exp(-event.deltaY * unit * WHEEL_RATE), 0.5, 2);
    },
    on,
  );
  const stopGestures = createGestures(canvas, {
    onPan(dx, dy, info) {
      if (trip !== null || cam === null) return;
      // A pinch's every move pans too, by its midpoint's move.
      gesturing = true;
      if (cam.mode === 'seat') {
        const rate = MathUtils.degToRad(cam.look.fov) / h;
        return turn(dx * rate, dy * rate);
      }
      const o = cam.orbit;
      if (info.pointers > 1 || info.button === 2 || info.shiftKey) {
        const [s, c, k] = [Math.sin(o.line + o.az), Math.cos(o.line + o.az), o.dist / focal(o.fov)];
        return move({ mode: 'overview', orbit: { ...o, at: heldPoint(new Vector3(-c * dx - s * dy, 0, s * dx - c * dy).multiplyScalar(k).add(o.at)) } });
      }
      move({ mode: 'overview', orbit: heldOrbit({ ...o, az: o.az - dx * ORBIT_TURN, polar: o.polar - dy * ORBIT_TILT }, dolly(o)) });
    },
    onZoom(factor, x, y) {
      if (trip !== null) return;
      zoomBy(wheelTurn ?? factor, 0, x, y);
    },
    onTap(x, y, pointerType) {
      const found = picked(x, y, pointerType === 'touch' || pointerType === 'pen');
      if (found !== null) return options.onSeatTap(found.seat.id, pointerType, found.pitch);
      if (cam?.mode !== 'overview' || !placement.picking || trip !== null) return;
      // A standing area, else the ground: off every seat and area, which a host takes as a tap away from them.
      const area = areaAt(x, y, shownLevels());
      if (area !== null) options.onAreaTap(area);
      else options.onGroundTap(pointerType);
    },
  }, { buttons: 'any' });
  canvas.addEventListener('wheel', () => (wheelTurn = undefined), on);
  for (const lifted of ['pointerup', 'pointercancel'] as const) canvas.addEventListener(lifted, () => (gesturing = false), on);
  /** Where a mouse over the canvas is in the page, and whether a button of it is held. */
  const tracked = (event: PointerEvent): void => {
    if (event.pointerType === 'mouse') mouse = { x: event.clientX, y: event.clientY, pressed: event.buttons !== 0 };
  };
  for (const type of ['pointerenter', 'pointerdown', 'pointerup'] as const) canvas.addEventListener(type, tracked, on);
  canvas.addEventListener(
    'pointermove',
    (event) => {
      tracked(event);
      if (event.pointerType !== 'mouse' || event.buttons !== 0) return;
      if (hoverFrame === 0) hoverFrame = win.requestAnimationFrame(rehover);
    },
    on,
  );
  canvas.addEventListener(
    'pointerleave',
    () => {
      mouse = null;
      win.cancelAnimationFrame(hoverFrame);
      hovered(null);
    },
    on,
  );
  /**
   * The seat under a mouse over the canvas with no button held, hovered: the point is read against where the canvas
   * is in the page now, which a resize may have moved under a still mouse, as a click's is, so that the seat hovered
   * is the seat a click there takes. A point that a canvas shrinking under the mouse left outside its `w` × `h` hovers
   * nothing: a ray cast there, or the nearest seat drawn, would name a seat off the canvas.
   */
  function rehover(): void {
    win.cancelAnimationFrame(hoverFrame);
    hoverFrame = 0;
    if (mouse === null || mouse.pressed) return;
    const box = canvas.getBoundingClientRect();
    const [x, y] = [mouse.x - box.left, mouse.y - box.top];
    hovered(x < 0 || y < 0 || x > w || y > h ? null : (picked(x, y, false, false)?.seat.id ?? null));
  }
  function hovered(id: string | null): void {
    hoverFrame = 0;
    if (id === hover) return;
    hover = id;
    canvas.style.setProperty('cursor', id === null ? '' : 'pointer');
    options.onSeatHover(id);
    paint();
    request();
  }
  canvas.addEventListener('webglcontextlost', () => fail('WEBGL_CONTEXT_LOST'), on);
  root.addEventListener(
    'keydown',
    (event) => {
      // A key with Ctrl, Cmd or Alt is the browser's or the page's (a zoom of the page, a step in its history); one a
      // handler before this one took is the host's, which did with it what it does (one key, one step back).
      if (cam === null || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      const key = event.key;
      const arrow = ARROWS[key];
      const act =
        arrow !== undefined
          ? () => turn(arrow[0] * KEY_TURN, arrow[1] * KEY_TILT)
          : key === '+' || key === '='
            ? () => zoomBy(ZOOM_STEP, FLIGHT_MS.step)
            : key === '-'
              ? () => zoomBy(1 / ZOOM_STEP, FLIGHT_MS.step)
              : key === 'Home'
                ? refit
                : key !== 'Escape'
                  ? undefined
                  : trip !== null
                    ? land
                    : cam.mode === 'seat'
                      ? () => show('overview')
                      : undefined;
      if (act === undefined) return;
      // Taken, so that a host's own handler of the Escape key (a step back) does nothing more. The Escape key lands a
      // flight; every other key's move starts from the pose the flight drew last.
      event.preventDefault();
      if (act !== land) halt();
      act();
    },
    on,
  );
  doc.addEventListener('visibilitychange', request, on);
  const observer = typeof IntersectionObserver === 'function' ? new IntersectionObserver((entries) => {
    seen = entries.some((entry) => entry.isIntersecting);
    request();
  }) : null;
  observer?.observe(root);


  return {
    element: root,
    update(next, nextHeld) {
      const before = [...shownLevels()].join(' ');
      const was = state;
      state = next;
      held = nextHeld;
      states = seatStates(next, nextHeld);
      if (fresh()) build();
      // A level shown or hidden: the places on it are opened or closed now, not at the camera's next move.
      if (cam !== null && trip === null && [...shownLevels()].join(' ') !== before) {
        place(poseOf(cam));
        sync();
      }
      // While the labels are shown, a frame is owed too for a change of what their words and places come from, which
      // changes no chair: a caption's words (what is free, a price) and its place's band. None for the hold's clock,
      // whose state a second changes only the time left, which no label says.
      const said = labelled() && LABELLED_FROM.some((field) => next[field] !== was[field]);
      if (paint() || said) request();
    },
    setPlacement(next) {
      placement = next;
      resize();
    },
    show,
    zoom(direction) {
      halt();
      zoomBy(direction > 0 ? ZOOM_STEP : 1 / ZOOM_STEP, FLIGHT_MS.step);
    },
    refit,
    zoomToPitch(seatId, pitchPx) {
      const seat = seats.get(seatId);
      // From where the camera goes; a flight under way is stopped only for a zoom that starts.
      const end = dest();
      if (seat === undefined || end?.mode !== 'overview' || !(pitchPx > 0)) return;
      const o = end.orbit;
      const about = seatPoint(seat);
      // Nearer than the buyer may dolly where it must be (never nearer than 2.5 m): where rows overlap on the screen,
      // the seats are drawn 48 px apart only nearer than where those under the point are 64 px apart.
      const range: [number, number] = [NEAREST_M, dolly(o)[1]];
      // The dolly about the seat, by the pitch it makes: three turns, since seats nearer and farther than it do not
      // come nearer in step with it.
      let to = o;
      for (let k = 0; k < 3; k += 1) {
        place(orbitPose(to));
        const pitch = pitchOf(seat, camera, w, h, g?.seats ?? []);
        if (!(pitch > 0)) return;
        const dist = heldOrbit({ ...to, dist: (to.dist * pitch) / pitchPx }, range).dist;
        to = { ...o, dist, at: heldPoint(o.at.clone().sub(about).multiplyScalar(dist / o.dist).add(about)) };
      }
      halt();
      move({ mode: 'overview', orbit: to }, FLIGHT_MS.tapZoom);
    },
    project(seatId) {
      const seat = seats.get(seatId);
      if (seat === undefined || cam === null) return null;
      if (trip === null) place(poseOf(cam));
      const at = screenOf(seatPoint(seat), camera, w, h);
      return at !== null && at.x >= 0 && at.x <= w && at.y >= 0 && at.y <= h ? { x: at.x, y: at.y } : null;
    },
    inspect() {
      const look = cam?.mode === 'seat' ? cam.look : null;
      const orbit = cam?.mode === 'overview' ? cam.orbit : null;
      const info = renderer.info.render;
      return { mode: cam?.mode ?? 'overview', fovDeg: look?.fov ?? orbit?.fov ?? camera.fov, yaw: look?.yaw ?? orbit?.az ?? 0, pitch: look?.pitch ?? orbit?.polar ?? 0, frames, drawCalls: info.calls - shadowsDrew.calls, triangles: info.triangles - shadowsDrew.triangles, tier };
    },
    setActive(next) {
      active = next;
      sync();
      request();
    },
    resize,
    dispose() {
      if (gone) return;
      gone = true;
      sync();
      clearTimeout(buildTimer);
      clearTimeout(settleTimer);
      win.cancelAnimationFrame(frame);
      win.cancelAnimationFrame(hoverFrame);
      listen.abort();
      stopGestures();
      observer?.disconnect();
      scene?.dispose();
      programs?.dispose();
      boxes?.geometry.dispose();
      (boxes?.material as Material | undefined)?.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      root.remove();
    },
  };
}
