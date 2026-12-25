// @vitest-environment jsdom
// The cameras of the venue's view, driven through the view the entry mounts:
// the view from a seat, its field of view and its turns, and the orbit of the
// whole venue, its limits, its dolly and its fit inside each preset's safe
// rectangle.

import { Box3, MathUtils, PerspectiveCamera, Vector3 } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CameraPreset, VenueInsets } from '../picker/index';
import { centreLine, dollyRange, fitOrbit, fitPoints, fitSteps, fovRange, lookPose, orbitPose, placeCamera, seatFov, seatLook } from './camera';
import { CHAIR_TOP } from './chair';
import type { VenueGeometry } from './geometry';
import { captionAnchors, stagePoint } from './labels';
import { sample } from '../picker/rig.test';
import { seatOf, stateOf } from './scene-rig.test';
import { INSETS, SIZES, drag, drawnAt, expectAt, fittedOf, geometryOf, key, labelAt, mounted, pointer, shownLabels, wheel } from './view-rig.test';

vi.mock('three', async (importOriginal) => {
  const three = await importOriginal<typeof import('three')>();
  return { ...three, WebGLRenderer: (await import('./gl-rig.test')).fakeRenderers(three) };
});

const THEATRE = sample('theatre-50');
const BALCONY = sample('balcony-2-levels');
const ended: (() => void)[] = [];

afterEach(() => {
  for (const end of ended.splice(0)) end();
  document.body.replaceChildren();
  vi.useRealTimers();
});

describe('the cameras', () => {
  it("the seat view's FOV starts at 2·atan(tan 30° / aspect) inside 40-78° — 46.8° at 400 × 300 — and zooms between max(15°, default / 3) and default × 1.1 while the eye stays put", async () => {
    expect(seatFov(400 / 300)).toBeCloseTo(46.83, 2);
    expect([seatFov(2), seatFov(0.25)]).toEqual([40, 78]);
    expect(fovRange(46.83)[0]).toBeCloseTo(15.61, 2);
    expect(fovRange(40)).toEqual([15, 44]);
    const seat = seatOf(geometryOf(stateOf(THEATRE)), 'S1-C-5');
    // The eye: 1.15 m over the seat's floor, 0.10 m behind it.
    const eye = new Vector3(seat.x - seat.facing[0] * 0.1, seat.floor + 1.15, seat.z - seat.facing[1] * 0.1);
    for (const [size, start, least] of [
      [[400, 300], 46.83, 15.61],
      [[800, 400], 40, 15],
      [[300, 900], 78, 26],
    ] as const) {
      const m = await mounted(THEATRE, { preset: 'panel', size });
      ended.push(() => m.view.dispose());
      m.view.show('seat', 'S1-C-5');
      await m.advance(1600);
      expect(m.view.inspect().mode).toBe('seat');
      expect(m.camera().fov).toBeCloseTo(start, 2);
      expectAt(m.eye(), eye);
      for (let k = 0; k < 12; k += 1) m.view.zoom(1);
      await m.advance(400);
      expect(m.camera().fov).toBeCloseTo(least, 2);
      expectAt(m.eye(), eye);
      for (let k = 0; k < 12; k += 1) m.view.zoom(-1);
      await m.advance(400);
      expect(m.camera().fov).toBeCloseTo(start * 1.1, 2);
      expectAt(m.eye(), eye);
      // A wheel narrows it too, and moves the eye no more.
      wheel(m.canvas, -100, 200, 150);
      await m.advance(50);
      expect(m.camera().fov).toBeLessThan(start * 1.1 - 1);
      expectAt(m.eye(), eye);
    }
  });

  it('look-around holds yaw to ±1.25 rad and pitch to −0.55..+0.45 rad with no roll; a drag turns by vFOV / height per px', async () => {
    const m = await mounted(THEATRE, { preset: 'panel' });
    ended.push(() => m.view.dispose());
    m.view.show('seat', 'S1-C-5');
    await m.advance(1600);
    const before = m.view.inspect();
    expect(before.yaw).toBe(0);
    const rate = MathUtils.degToRad(before.fovDeg) / 300;
    drag(m.canvas, 40, 0);
    await m.advance(50);
    expect(m.view.inspect().yaw).toBeCloseTo(40 * rate, 9);
    drag(m.canvas, 0, -30);
    await m.advance(50);
    expect(m.view.inspect().pitch).toBeCloseTo(before.pitch - 30 * rate, 9);
    // Zoomed in, a drag turns less: by the field of view it has now.
    m.view.zoom(1);
    await m.advance(400);
    const narrow = m.view.inspect();
    drag(m.canvas, 40, 0);
    await m.advance(50);
    expect(m.view.inspect().yaw - narrow.yaw).toBeCloseTo((40 * MathUtils.degToRad(narrow.fovDeg)) / 300, 9);
    const limits: [number, number, 'yaw' | 'pitch', number][] = [
      [4000, 0, 'yaw', 1.25],
      [-8000, 0, 'yaw', -1.25],
      [0, 4000, 'pitch', 0.45],
      [0, -8000, 'pitch', -0.55],
    ];
    for (const [dx, dy, field, limit] of limits) {
      drag(m.canvas, dx, dy);
      await m.advance(50);
      expect(m.view.inspect()[field]).toBeCloseTo(limit, 9);
      // No roll: the camera's right is level, and it looks as far up or down as the pitch says.
      const camera = m.camera();
      expect(new Vector3(1, 0, 0).applyQuaternion(camera.quaternion).y).toBeCloseTo(0, 9);
      expect(Math.asin(new Vector3(0, 0, -1).applyQuaternion(camera.quaternion).y)).toBeCloseTo(m.view.inspect().pitch, 6);
    }
  });

  it('the overview holds azimuth to ±1.15 rad and polar to 0.32-1.22 rad; the dolly stops where the target pitch is 64 px (never under 2.5 m) and at 1.5 × the fit', async () => {
    const state = stateOf(THEATRE);
    const m = await mounted(THEATRE, { preset: 'panel', state });
    ended.push(() => m.view.dispose());
    const fitted = fittedOf(state, 'panel');
    expectAt(m.eye(), orbitPose(fitted).eye);
    expect([m.view.inspect().yaw, m.view.inspect().pitch]).toEqual([0.24, 0.72]);
    drag(m.canvas, 40, 0);
    drag(m.canvas, 0, 20);
    await m.advance(50);
    expect(m.view.inspect().yaw).toBeCloseTo(0.24 - 40 * 0.0055, 9);
    expect(m.view.inspect().pitch).toBeCloseTo(0.72 - 20 * 0.0045, 9);
    const limits: [number, number, 'yaw' | 'pitch', number][] = [
      [2000, 0, 'yaw', -1.15],
      [-4000, 0, 'yaw', 1.15],
      [0, 2000, 'pitch', 0.32],
      [0, -4000, 'pitch', 1.22],
    ];
    for (const [dx, dy, field, limit] of limits) {
      drag(m.canvas, dx, dy);
      await m.advance(50);
      expect(m.view.inspect()[field]).toBeCloseTo(limit, 9);
    }
    // Back to the fit, then the dolly about the orbit's point, where the wheel turns over it.
    m.view.refit();
    await m.advance(1200);
    expectAt(m.eye(), orbitPose(fitted).eye);
    const [x, y] = [INSETS.panel.left + (400 - INSETS.panel.left - INSETS.panel.right) / 2, INSETS.panel.top + (300 - INSETS.panel.top - INSETS.panel.bottom) / 2];
    for (let k = 0; k < 30; k += 1) wheel(m.canvas, 500, x, y);
    await m.advance(200);
    expect(m.eye().distanceTo(fitted.at)).toBeCloseTo(1.5 * fitted.dist, 4);
    for (let k = 0; k < 40; k += 1) wheel(m.canvas, -500, x, y);
    await m.advance(200);
    const g = geometryOf(state);
    const nearest = [...g.seats].sort((a, b) => Math.hypot(a.x - fitted.at.x, a.z - fitted.at.z) - Math.hypot(b.x - fitted.at.x, b.z - fitted.at.z))[0];
    if (nearest === undefined) throw new Error('no seat');
    const focal = 150 / Math.tan(MathUtils.degToRad(34) / 2);
    expect(m.eye().distanceTo(fitted.at)).toBeCloseTo(Math.max(2.5, (nearest.spacing * focal) / 64), 4);
    expect(dollyRange(34, 300, nearest.spacing, fitted.dist)).toEqual([Math.max(2.5, (nearest.spacing * focal) / 64), 1.5 * fitted.dist]);
    // Seats close together are never neared past 2.5 m.
    expect(dollyRange(34, 300, 0.1, 40)).toEqual([2.5, 60]);
  });

  it("two fingers, the right button or the shift key move the orbit's point, held inside the seats' box a metre wider each way, from a metre under the lowest floor to 3 m over the highest; near 0.05 m, far at least 3 house diagonals", async () => {
    const state = stateOf(THEATRE);
    const fitted = fittedOf(state, 'panel');
    const m = await mounted(THEATRE, { preset: 'panel', state });
    ended.push(() => m.view.dispose());
    const offset = orbitPose(fitted).eye.sub(fitted.at);
    // A pan leaves the angles and the distance: the point is the eye less the orbit's offset.
    const point = (): Vector3 => m.eye().clone().sub(offset);
    expectAt(point(), fitted.at);
    const box = new Box3();
    const g = geometryOf(state);
    for (const tread of g.treads) for (let k = 0; k + 1 < tread.path.length; k += 2) box.expandByPoint(new Vector3(tread.path[k], tread.top, tread.path[k + 1]));
    const [least, most] = [box.min.clone().subScalar(1), box.max.clone().add(new Vector3(1, 3, 1))];
    const pans: [string, Partial<PointerEventInit>][] = [
      ['right button', { button: 2, buttons: 2 }],
      ['shift key', { shiftKey: true }],
    ];
    for (const [, how] of pans) {
      m.view.refit();
      await m.advance(1000);
      drag(m.canvas, 30, 0, how);
      await m.advance(50);
      expect([m.view.inspect().yaw, m.view.inspect().pitch]).toEqual([fitted.az, fitted.polar]);
      expect(point().distanceTo(fitted.at)).toBeGreaterThan(0.1);
      expect(m.eye().distanceTo(point())).toBeCloseTo(fitted.dist, 6);
    }
    // Two fingers that move together pan, and leave the angles as they were. (Each finger moves 4 px at a time, so
    // that the pinch each move makes and the next undoes never meets the dolly's limits.)
    m.view.refit();
    await m.advance(1000);
    pointer(m.canvas, 'pointerdown', 1, 100, 150);
    pointer(m.canvas, 'pointerdown', 2, 200, 150);
    for (let k = 1; k <= 10; k += 1) {
      pointer(m.canvas, 'pointermove', 1, 100 + k * 4, 150);
      pointer(m.canvas, 'pointermove', 2, 200 + k * 4, 150);
    }
    pointer(m.canvas, 'pointerup', 1, 140, 150);
    pointer(m.canvas, 'pointerup', 2, 240, 150);
    await m.advance(50);
    expect([m.view.inspect().yaw, m.view.inspect().pitch]).toEqual([fitted.az, fitted.polar]);
    expect(point().distanceTo(fitted.at)).toBeGreaterThan(0.1);
    // However far it is dragged, the point stays in the box, at its edge.
    for (const [dx, dy] of [
      [6000, 0],
      [0, 6000],
      [-12000, -12000],
    ] as const) {
      drag(m.canvas, dx, dy, { shiftKey: true });
      await m.advance(50);
      const at = point();
      for (const axis of ['x', 'y', 'z'] as const) {
        expect(at[axis]).toBeGreaterThanOrEqual(least[axis] - 1e-6);
        expect(at[axis]).toBeLessThanOrEqual(most[axis] + 1e-6);
      }
      expect(Math.min(Math.abs(at.x - least.x), Math.abs(at.x - most.x), Math.abs(at.z - least.z), Math.abs(at.z - most.z))).toBeLessThan(1e-6);
    }
    // The planes: 0.05 m near; far, 3 diagonals of the house, or farther where the eye stands farther off.
    const room = new Box3(new Vector3(...g.bounds.min), new Vector3(...g.bounds.max));
    const diagonal = room.getSize(new Vector3()).length();
    expect(m.camera().near).toBe(0.05);
    expect(m.camera().far).toBeCloseTo(Math.max(3 * diagonal, m.eye().distanceTo(room.getCenter(new Vector3())) + diagonal), 6);
  });

  it("the fit keeps every seat, the stage's front and the captions inside each preset's safe rectangle", async () => {
    // And a narrow theatre with no stage, three seats a row, whose captions stand before its front rows with nothing
    // beyond them, so that they reach farther than any seat.
    const bare = structuredClone(THEATRE);
    for (const level of bare.levels) {
      level.shapes = (level.shapes ?? []).filter((shape) => shape.kind !== 'stage');
      for (const section of level.sections ?? []) for (const row of section.rows) row.seats = row.seats.slice(0, 3);
    }
    for (const chart of [THEATRE, BALCONY, bare]) {
      for (const preset of ['desktop', 'panel', 'phone'] as CameraPreset[]) {
        const state = stateOf(chart, {});
        // The highest level, so that every level is drawn and captioned.
        const shown = { ...state, level: state.levels[state.levels.length - 1]?.id ?? null };
        const m = await mounted(chart, { preset, state: shown });
        ended.push(() => m.view.dispose());
        const [w, h] = SIZES[preset];
        const inset = INSETS[preset];
        const g = geometryOf(shown);
        const points: Vector3[] = [];
        for (const seat of g.seats) points.push(new Vector3(seat.x, seat.floor, seat.z), new Vector3(seat.x, seat.floor + CHAIR_TOP, seat.z));
        const stage = g.stage;
        if (stage !== null) points.push(new Vector3(stage.front[0], stage.top, stage.front[1]), new Vector3(stage.front[2], stage.top, stage.front[3]));
        const drawn = points.map((point) => drawnAt(m.camera(), point, w, h));
        // The labels shown in the last frame: each caption's and the stage's, every one in the picture.
        const captions = [...shownLabels(m.view, 'caption'), ...shownLabels(m.view, 'stage')].map(labelAt);
        expect(captions).toHaveLength(captionAnchors(g).length + (g.stage === null ? 0 : 1));
        for (const [x, y] of [...drawn, ...captions]) {
          expect(x).toBeGreaterThanOrEqual(inset.left - 1e-6);
          expect(x).toBeLessThanOrEqual(w - inset.right + 1e-6);
          expect(y).toBeGreaterThanOrEqual(inset.top - 1e-6);
          expect(y).toBeLessThanOrEqual(h - inset.bottom + 1e-6);
        }
        // The orbit's point is drawn in the middle of the rectangle, not of the picture: the host's controls cover none
        // of the house.
        const middle = drawnAt(m.camera(), fittedOf(shown, preset).at, w, h);
        expect(middle[0]).toBeCloseTo(inset.left + (w - inset.left - inset.right) / 2, 6);
        expect(middle[1]).toBeCloseTo(inset.top + (h - inset.top - inset.bottom) / 2, 6);
        // And it is fitted, not merely inside: what the fit holds reaches within 3% of an edge of the rectangle.
        const [hw, hh] = [(w - inset.left - inset.right) / 2, (h - inset.top - inset.bottom) / 2];
        const reach = fitPoints(g, captionAnchors(g)).map((point) => {
          const [x, y] = drawnAt(m.camera(), point, w, h);
          return Math.max(Math.abs(x - inset.left - hw) / hw, Math.abs(y - inset.top - hh) / hh);
        });
        expect(Math.max(...reach)).toBeGreaterThan(0.97);
        expect(Math.max(...reach)).toBeLessThanOrEqual(1 + 1e-9);
      }
    }
  });
});

// What the fit holds, point by point.
it("the fit holds each row's first, middle and last point and each seat at a table, at its floor and at a chair's top, the stage's front, the stage label's point and every caption's point", () => {
  for (const chart of [THEATRE, sample('mixed-floor')]) {
    const g = geometryOf(stateOf(chart));
    const caption = { point: new Vector3(1, 2, 3) };
    const points = fitPoints(g, [caption]);
    const has = (x: number, y: number, z: number): boolean => points.some((point) => point.distanceTo(new Vector3(x, y, z)) < 1e-9);
    for (const tread of g.treads) {
      const count = tread.path.length / 2;
      for (const k of [0, count >> 1, count - 1]) for (const up of [0, CHAIR_TOP]) expect(has(tread.path[2 * k] ?? 0, tread.top + up, tread.path[2 * k + 1] ?? 0)).toBe(true);
    }
    const tables = g.seats.filter((seat) => seat.rowId === null);
    for (const seat of tables) for (const up of [0, CHAIR_TOP]) expect(has(seat.x, seat.floor + up, seat.z)).toBe(true);
    const stage = g.stage;
    if (stage === null) throw new Error('no stage');
    expect([has(stage.front[0], stage.top, stage.front[1]), has(stage.front[2], stage.top, stage.front[3])]).toEqual([true, true]);
    expect(points).toContain(caption.point);
    const label = stagePoint(stage);
    expect(has(label.x, label.y, label.z)).toBe(true);
    expect(points.length).toBe(g.treads.reduce((sum, tread) => sum + 2 * new Set([0, (tread.path.length / 2) >> 1, tread.path.length / 2 - 1]).size, 0) + 2 * tables.length + 3 + 1);
  }
});

// The view from each kind of seat stands at its own height.
it('the eye stands 1.25 m over a wheelchair space', () => {
  const g = geometryOf(stateOf(THEATRE));
  const space = seatOf(g, 'S1-A-1');
  expect(seatLook(space, g, 400, 300, INSETS.panel).eye.y).toBeCloseTo(space.floor + 1.25, 9);
});

// The fit, a step at a time.
it('the fit is found in steps of 8 halvings, and is the orbit found at once', () => {
  const g = geometryOf(stateOf(THEATRE));
  const points = fitPoints(g, captionAnchors(g));
  const steps = fitSteps(points, centreLine(g, points), 'panel', 400, 300, INSETS.panel, new PerspectiveCamera());
  let yields = 0;
  let found = steps.next();
  while (found.done !== true) {
    yields += 1;
    found = steps.next();
  }
  expect(yields).toBe(48 / 8);
  expect(found.value).toEqual(fitOrbit(points, centreLine(g, points), 'panel', 400, 300, INSETS.panel, new PerspectiveCamera()));
});

// A resize at rest.
it('a resize or a new placement fits the whole venue again where the buyer has not moved it, and keeps the pose the buyer moved it to', async () => {
  const state = stateOf(THEATRE);
  const m = await mounted(THEATRE, { preset: 'panel', state });
  ended.push(() => m.view.dispose());
  const resized = (width: number, height: number): void => {
    Object.defineProperty(m.view.element, 'clientWidth', { configurable: true, get: () => width });
    Object.defineProperty(m.view.element, 'clientHeight', { configurable: true, get: () => height });
  };
  resized(480, 360);
  m.view.resize();
  await m.advance(50);
  expectAt(m.eye(), orbitPose(fittedOf(state, 'panel', [480, 360])).eye);
  resized(1280, 800);
  m.view.setPlacement({ preset: 'desktop', picking: true, insets: INSETS.desktop });
  await m.advance(50);
  expectAt(m.eye(), orbitPose(fittedOf(state, 'desktop')).eye);
  drag(m.canvas, 40, 0);
  await m.advance(50);
  const moved = m.view.inspect();
  resized(1000, 700);
  m.view.resize();
  await m.advance(50);
  expect([m.view.inspect().yaw, m.view.inspect().pitch]).toEqual([moved.yaw, moved.pitch]);
  expect(m.heard.cameras[m.heard.cameras.length - 1]).toEqual({ mode: 'overview', moved: true });
});

// The wheel's rate.
it("a wheel zooms by exp(deltaY × 0.0015), at most twice a turn: the whole venue dollies by it about the floor under the pointer, and the view from a seat narrows by it; a line of a wheel is 16 px and a page the picture's height; a trackpad's pinch, a wheel with Ctrl, keeps the gestures' rate", async () => {
  const state = stateOf(THEATRE);
  const m = await mounted(THEATRE, { preset: 'panel', state });
  ended.push(() => m.view.dispose());
  const fitted = fittedOf(state, 'panel');
  // Over the orbit's point, drawn in the middle of the panel's rectangle: the dolly about it leaves it where it is.
  const [x, y] = [INSETS.panel.left + (400 - INSETS.panel.left - INSETS.panel.right) / 2, INSETS.panel.top + (300 - INSETS.panel.top - INSETS.panel.bottom) / 2];
  // The orbit's distance: its point stays at the fit's height, on the line the camera looks along.
  const distance = (): number => (m.eye().y - fitted.at.y) / -new Vector3(0, 0, -1).applyQuaternion(m.camera().quaternion).y;
  const turn = async (init: WheelEventInit): Promise<number> => {
    const before = distance();
    m.canvas.dispatchEvent(new WheelEvent('wheel', { clientX: x, clientY: y, bubbles: true, cancelable: true, ...init }));
    await m.advance(50);
    return distance() / before;
  };
  expect(await turn({ deltaY: -100 })).toBeCloseTo(Math.exp(-100 * 0.0015), 6);
  expect(await turn({ deltaY: 100 })).toBeCloseTo(Math.exp(100 * 0.0015), 6);
  expect(await turn({ deltaY: 3, deltaMode: 1 })).toBeCloseTo(Math.exp(48 * 0.0015), 6);
  expect(await turn({ deltaY: -10, ctrlKey: true })).toBeCloseTo(Math.exp(-10 * 0.01), 6);
  // Right after a wheel's turn, two fingers spread from 100 to 150 px apart: the pinch's own ratio.
  await turn({ deltaY: 100 });
  const before = distance();
  pointer(m.canvas, 'pointerdown', 1, 150, 150);
  pointer(m.canvas, 'pointerdown', 2, 250, 150);
  pointer(m.canvas, 'pointermove', 2, 300, 150);
  pointer(m.canvas, 'pointerup', 1, 150, 150);
  pointer(m.canvas, 'pointerup', 2, 300, 150);
  await m.advance(50);
  expect(distance() / before).toBeCloseTo(1 / 1.5, 6);
  // A page of a wheel is the picture's height; one turn zooms at most twice.
  expect(await turn({ deltaY: 1, deltaMode: 2 })).toBeCloseTo(Math.exp(300 * 0.0015), 6);
  expect(await turn({ deltaY: -1000 })).toBeCloseTo(1 / 2, 6);
  m.view.show('seat', 'S1-C-5');
  await m.advance(1600);
  const fov = m.camera().fov;
  wheel(m.canvas, -100, 200, 150);
  await m.advance(50);
  expect(m.camera().fov / fov).toBeCloseTo(Math.exp(-100 * 0.0015), 9);
});

// The spec's poses, word for word.
it("each preset's pose of the whole venue is the spec's: desktop 0.30 rad from the centre line, 0.80 rad from the vertical, 30°; panel 0.24 rad, 0.72 rad, 34°; phone 0.06 rad, 0.45 rad, 28°", async () => {
  const state = stateOf(THEATRE);
  for (const [preset, pose] of [
    ['desktop', [0.3, 0.8, 30]],
    ['panel', [0.24, 0.72, 34]],
    ['phone', [0.06, 0.45, 28]],
  ] as const) {
    const m = await mounted(THEATRE, { preset, state });
    ended.push(() => m.view.dispose());
    const shown = m.view.inspect();
    expect([preset, shown.yaw, shown.pitch, shown.fovDeg, m.camera().fov]).toEqual([preset, ...pose, pose[2]]);
    expectAt(m.eye(), orbitPose(fittedOf(state, preset)).eye);
  }
});

it('the view from a seat looks 1.2 m over the deck: at the stage\'s middle where the stage is less than 3 m deep, else 1.5 m upstage of the middle of its front, where that look shows the stage\'s front edge, as from the back row in the desktop frame; with no stage 10 m ahead along its facing, level; a standing place\'s eye is 1.60 m over its floor', () => {
  const g = geometryOf(stateOf(THEATRE));
  const stage = g.stage;
  if (stage === null) throw new Error('no stage');
  const seat = seatOf(g, 'S2-E-5');
  const eye = new Vector3(seat.x - seat.facing[0] * 0.1, seat.floor + 1.15, seat.z - seat.facing[1] * 0.1);
  /** The way and the tilt from the eye to a point, as the look first has them. */
  const toward = (point: Vector3): [number, number] => {
    const d = point.clone().sub(eye);
    return [Math.atan2(d.x, d.z), Math.atan2(d.y, Math.hypot(d.x, d.z))];
  };
  const [ax, az, bx, bz] = stage.front;
  const [ux, uz] = stage.upstage;
  const [mx, mz] = [(ax + bx) / 2, (az + bz) / 2];
  // A deck of the stage's front, reaching `deep` metres upstage of it.
  const deck = (deep: number): number[] => [ax, az, bx, bz, bx + ux * deep, bz + uz * deep, ax + ux * deep, az + uz * deep];
  for (const [deep, at] of [
    [2.9, new Vector3(stage.focus[0], stage.top + 1.2, stage.focus[1])],
    [3.1, new Vector3(mx + ux * 1.5, stage.top + 1.2, mz + uz * 1.5)],
  ] as const) {
    const look = seatLook(seat, { ...g, stage: { ...stage, outline: deck(deep) } }, 758, 662, INSETS.desktop);
    expectAt(look.eye, eye);
    expect([look.yaw0, look.pitch].map((value) => Number(value.toFixed(9)))).toEqual(toward(at).map((value) => Number(value.toFixed(9))));
  }
  const bare = seatLook(seat, { ...g, stage: null }, 758, 662, INSETS.desktop);
  expect([bare.yaw0, bare.pitch].map((value) => Number(value.toFixed(9)))).toEqual(toward(new Vector3(eye.x + seat.facing[0] * 10, eye.y, eye.z + seat.facing[1] * 10)).map((value) => Number(value.toFixed(9))));
  expect(bare.pitch).toBe(0);
  // No seat of the geometry stands; the look of one that would is held to the spec all the same.
  expect(seatLook({ ...seat, standing: true }, g, 758, 662, INSETS.desktop).eye.y).toBeCloseTo(seat.floor + 1.6, 9);
});

/**
 * The pictures the view from a seat is shown in, each with its preset, its size and its insets: the host's panel, the
 * desktop frame with the spec's bands and with the bands a host's bar and foot measured, and the phone frame.
 */
const FRAMES: [string, CameraPreset, readonly [number, number], VenueInsets][] = [
  ['the panel', 'panel', [400, 240], INSETS.panel],
  ['the desktop frame', 'desktop', [758, 662], INSETS.desktop],
  ["the desktop frame, with a host's bands", 'desktop', [758, 662], { top: 112, right: 0, bottom: 41, left: 0 }],
  ['the phone frame', 'phone', [356, 494], INSETS.phone],
];

/** The middle of the stage's front edge, at its deck. */
function lipOf(g: VenueGeometry): Vector3 {
  const stage = g.stage;
  if (stage === null) throw new Error('no stage');
  return new Vector3((stage.front[0] + stage.front[2]) / 2, stage.top, (stage.front[1] + stage.front[3]) / 2);
}

/** How far up the rectangle the insets leave a camera draws a point, as a share of its height (0 at its bottom, 1 at its top), the point expected inside it side to side. */
function shareUp(camera: PerspectiveCamera, point: Vector3, [w, h]: readonly [number, number], insets: VenueInsets, what: string): number {
  const [x, y] = drawnAt(camera, point, w, h);
  expect(x, what).toBeGreaterThanOrEqual(insets.left);
  expect(x, what).toBeLessThanOrEqual(w - insets.right);
  return (h - insets.bottom - y) / (h - insets.top - insets.bottom);
}

describe("the view from a seat shows the stage's front edge", () => {
  it("from the front row, the middle of the stage's front edge, at its deck, is drawn 10% of the way up the rectangle the insets leave, in the panel, the desktop frame and the phone frame", async () => {
    const lip = lipOf(geometryOf(stateOf(THEATRE)));
    for (const [what, preset, size, insets] of FRAMES) {
      const m = await mounted(THEATRE, { preset, size });
      ended.push(() => m.view.dispose());
      m.view.setPlacement({ preset, picking: preset !== 'panel', insets });
      m.view.show('seat', 'S1-A-5');
      await m.advance(1600);
      expect(m.view.inspect().mode, what).toBe('seat');
      const share = shareUp(m.camera(), lip, size, insets, what);
      expect(share, what).toBeGreaterThanOrEqual(0.1 - 1e-9);
      expect(share, what).toBeCloseTo(0.1, 6);
    }
  });

  it("every seat first tilts as it looks at the stage, or down as far as draws that middle 10% of the way up the rectangle; the back row, whose look at the stage shows it in the desktop and phone frames, keeps its tilt there", () => {
    const g = geometryOf(stateOf(THEATRE));
    const stage = g.stage;
    if (stage === null) throw new Error('no stage');
    const lip = lipOf(g);
    // The look at the stage: theatre-50's stage is less than 3 m deep, so at its middle, 1.2 m over its deck.
    const at = new Vector3(stage.focus[0], stage.top + 1.2, stage.focus[1]);
    const ahead = (eye: Vector3): number => Math.atan2(at.y - eye.y, Math.hypot(at.x - eye.x, at.z - eye.z));
    for (const [what, , size, insets] of FRAMES) {
      for (const seat of g.seats) {
        const look = seatLook(seat, g, size[0], size[1], insets);
        const camera = new PerspectiveCamera();
        placeCamera(camera, lookPose(look), size[0], size[1], insets, 1000);
        const share = shareUp(camera, lip, size, insets, `${seat.id} in ${what}`);
        expect(look.pitch, `${seat.id} in ${what}`).toBeLessThanOrEqual(ahead(look.eye) + 1e-12);
        if (look.pitch < ahead(look.eye) - 1e-12) expect(share, `${seat.id} in ${what}`).toBeCloseTo(0.1, 6);
        else expect(share, `${seat.id} in ${what}`).toBeGreaterThanOrEqual(0.1 - 1e-9);
      }
      if (what === 'the panel') continue;
      const back = seatLook(seatOf(g, 'S2-E-5'), g, size[0], size[1], insets);
      expect(Math.abs(back.pitch - ahead(back.eye)), what).toBeLessThan(MathUtils.degToRad(0.1));
    }
  });

  it("the first tilt is found again for each size and placement of the picture until the buyer turns the view: moved from the desktop frame to the panel, the edge stays in the picture; once turned, the tilt is the buyer's; another seat's view is found again", async () => {
    const lip = lipOf(geometryOf(stateOf(THEATRE)));
    const m = await mounted(THEATRE, { preset: 'desktop', size: [758, 662] });
    ended.push(() => m.view.dispose());
    /** The view moved to a picture of a size and placement, as a host moves it between its frame and its panel. */
    const frame = (preset: CameraPreset, [w, h]: readonly [number, number], insets: VenueInsets): void => {
      Object.defineProperty(m.view.element, 'clientWidth', { configurable: true, get: () => w });
      Object.defineProperty(m.view.element, 'clientHeight', { configurable: true, get: () => h });
      m.view.setPlacement({ preset, picking: preset !== 'panel', insets });
    };
    m.view.show('seat', 'S1-A-5');
    await m.advance(1600);
    expect(shareUp(m.camera(), lip, [758, 662], INSETS.desktop, 'the desktop frame')).toBeCloseTo(0.1, 6);
    // Into the panel with no drag between: its field of view, and the edge in its picture.
    frame('panel', [400, 240], INSETS.panel);
    await m.advance(50);
    expect(m.camera().fov).toBeCloseTo(40, 6);
    const share = shareUp(m.camera(), lip, [400, 240], INSETS.panel, 'the panel');
    expect(share).toBeGreaterThanOrEqual(0.1 - 1e-9);
    expect(share).toBeCloseTo(0.1, 6);
    // Zoomed, not turned: back in the desktop frame the tilt is found again, at the zoom the buyer chose.
    m.view.zoom(1);
    await m.advance(400);
    frame('desktop', [758, 662], INSETS.desktop);
    await m.advance(50);
    expect(m.camera().fov).toBeCloseTo(seatFov(758 / 662) / 1.35, 6);
    m.view.zoom(-1);
    await m.advance(400);
    expect(shareUp(m.camera(), lip, [758, 662], INSETS.desktop, 'the desktop frame, zoomed back')).toBeCloseTo(0.1, 6);
    // Turned by a drag: the turn and the tilt are the buyer's, in the panel too.
    const first = m.view.inspect().pitch;
    drag(m.canvas, 30, -40);
    await m.advance(50);
    const turned = m.view.inspect();
    expect(turned.pitch).not.toBeCloseTo(first, 6);
    frame('panel', [400, 240], INSETS.panel);
    await m.advance(50);
    expect([m.view.inspect().yaw, m.view.inspect().pitch]).toEqual([turned.yaw, turned.pitch]);
    // By a key too.
    expect(key(m.view, 'ArrowDown')).toBe(true);
    await m.advance(50);
    const keyed = m.view.inspect();
    frame('desktop', [758, 662], INSETS.desktop);
    await m.advance(50);
    expect([m.view.inspect().yaw, m.view.inspect().pitch]).toEqual([keyed.yaw, keyed.pitch]);
    // Another seat's view is its own, not turned: found again in the panel.
    m.view.show('seat', 'S1-A-6');
    await m.advance(1600);
    frame('panel', [400, 240], INSETS.panel);
    await m.advance(50);
    expect(m.view.inspect().yaw).toBe(0);
    expect(shareUp(m.camera(), lip, [400, 240], INSETS.panel, 'S1-A-6 in the panel')).toBeCloseTo(0.1, 6);
  });
});
