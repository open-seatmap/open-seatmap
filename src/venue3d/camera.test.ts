// @vitest-environment jsdom
// The cameras of the venue's view, driven through the view the entry mounts:
// the view from a seat, its field of view and its turns, and the orbit of the
// whole venue, its limits, its dolly and its fit inside each preset's safe
// rectangle.

import { Box3, MathUtils, PerspectiveCamera, Vector3 } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CameraPreset, VenueInsets } from '../picker/index';
import { backReach, centreLine, dollyRange, fitOrbit, fitPoints, fitSteps, fovRange, lookEye, lookPose, orbitPose, placeCamera, seatFov, seatLook, stepBack } from './camera';
import { CHAIR_TOP } from './chair';
import type { VenueGeometry } from './geometry';
import { captionAnchors, stagePoint } from './labels';
import { sample } from '../picker/rig.test';
import { instanceSeats, named, seatOf, stateOf } from './scene-rig.test';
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
  it("the seat view's FOV starts at 2·atan(tan 30° / aspect) inside 40-78° — 46.8° at 400 × 300 — and zooms between max(15°, default / 3) and min(default × 1.5, 90°), the eye put while it narrows and widens", async () => {
    expect(seatFov(400 / 300)).toBeCloseTo(46.83, 2);
    expect([seatFov(2), seatFov(0.25)]).toEqual([40, 78]);
    expect(fovRange(46.83)[0]).toBeCloseTo(15.61, 2);
    expect(fovRange(46.83)[1]).toBeCloseTo(70.245, 3);
    expect(fovRange(40)).toEqual([15, 60]);
    expect(fovRange(78)).toEqual([26, 90]);
    const seat = seatOf(geometryOf(stateOf(THEATRE)), 'S1-C-5');
    // The eye: 1.15 m over the seat's floor, 0.10 m behind it.
    const eye = new Vector3(seat.x - seat.facing[0] * 0.1, seat.floor + 1.15, seat.z - seat.facing[1] * 0.1);
    for (const [size, start, least, most] of [
      [[400, 300], 46.83, 15.61, 70.24],
      [[800, 400], 40, 15, 60],
      [[300, 900], 78, 26, 90],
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
      // Out, a step at a time, it widens to its widest with the eye put.
      const widest = fovRange(seatFov(size[0] / size[1]))[1];
      for (let k = 0; k < 12 && m.camera().fov < widest; k += 1) {
        m.view.zoom(-1);
        await m.advance(400);
        expectAt(m.eye(), eye);
      }
      expect(m.camera().fov).toBeCloseTo(most, 2);
      // A wheel narrows it again, and moves the eye no more.
      wheel(m.canvas, -100, 200, 150);
      await m.advance(50);
      expect(m.camera().fov).toBeLessThan(most - 1);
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

describe('the view from a seat zooms out past its widest field of view by stepping its eye back', () => {
  const g = geometryOf(stateOf(THEATRE));
  const room = g.room;
  const DESKTOP = [758, 662] as const;
  /** A seat's own eye, 1.15 m over its floor and 0.10 m behind it, and the way it steps back: the reverse of its facing. */
  const ownEye = (id: string): Vector3 => {
    const seat = seatOf(g, id);
    return new Vector3(seat.x - seat.facing[0] * 0.1, seat.floor + 1.15, seat.z - seat.facing[1] * 0.1);
  };
  const awayOf = (id: string): Vector3 => new Vector3(-seatOf(g, id).facing[0], 0, -seatOf(g, id).facing[1]);
  /** How far an eye stands back from a seat's own eye, along the ground. */
  const backOf = (eye: Vector3, id: string): number => Math.hypot(eye.x - ownEye(id).x, eye.z - ownEye(id).z);
  /** Whether an eye is inside the room, 0.5 m from its walls and under its ceiling by 0.5 m. */
  const inRoom = (eye: Vector3): boolean => eye.x >= room.minX + 0.5 - 1e-9 && eye.x <= room.maxX - 0.5 + 1e-9 && eye.z >= room.minZ + 0.5 - 1e-9 && eye.z <= room.maxZ - 0.5 + 1e-9 && eye.y <= room.ceiling - 0.5 + 1e-9 && eye.y >= room.floor;
  /** The view from a seat in the desktop frame, landed. */
  async function fromSeat(id: string, size: readonly [number, number] = DESKTOP): Promise<Awaited<ReturnType<typeof mounted>>> {
    const m = await mounted(THEATRE, { preset: 'desktop', size });
    ended.push(() => m.view.dispose());
    m.view.show('seat', id);
    await m.advance(1600);
    expect(m.view.inspect().mode).toBe('seat');
    return m;
  }
  /** `count` steps of a zoom, each landed: the field of view and the eye after each. */
  async function steps(m: Awaited<ReturnType<typeof mounted>>, count: number, step: () => void): Promise<{ fov: number; eye: Vector3 }[]> {
    const path: { fov: number; eye: Vector3 }[] = [];
    for (let k = 0; k < count; k += 1) {
      step();
      await m.advance(400);
      path.push({ fov: m.camera().fov, eye: m.eye().clone() });
    }
    return path;
  }

  it("from Stalls Row A Seat 5 in the desktop frame, zoom-out steps widen the field of view to min(default × 1.5, 90°), then step the eye back along the reverse of the seat's facing, 1.5 m a step, 0.3 m up for each metre or 0.35 m over the tops of the chairs within 0.6 m where that is higher, monotonically, to the back wall's margin, 4.5 m back, inside the room; zoom-in steps bring it back to the seat's own eye exactly, then narrow to max(15°, default / 3)", async () => {
    const m = await fromSeat('S1-A-5');
    const own = ownEye('S1-A-5');
    const away = awayOf('S1-A-5');
    const fov0 = seatFov(DESKTOP[0] / DESKTOP[1]);
    const [least, most] = [Math.max(15, fov0 / 3), Math.min(fov0 * 1.5, 90)];
    expect([fov0, most].map((fov) => Number(fov.toFixed(1)))).toEqual([53.5, 80.3]);
    expect(m.eye().toArray()).toEqual(own.toArray());
    // The back wall stands 1.5 m behind the last row, at z 6.1: its margin comes before 6 m.
    const wall = room.maxZ - 0.5 - own.z;
    expect(wall).toBeCloseTo(4.5, 9);
    const out = await steps(m, 8, () => m.view.zoom(-1));
    // Two steps widen it, the eye at the seat: 53.5° to 72.2°, then the widest.
    expect(out[0]?.fov).toBeCloseTo(fov0 * 1.35, 9);
    expect(out[1]?.fov).toBeCloseTo(most, 9);
    for (const { eye } of out.slice(0, 2)) expect(eye.toArray()).toEqual(own.toArray());
    // Then the eye steps back, 1.5 m a step, at the widest: 1.5, 3 and 4.5 m, and there it stops.
    const backs = out.slice(2).map(({ eye }) => backOf(eye, 'S1-A-5'));
    expect(backs.map((back) => Number(back.toFixed(9)))).toEqual([1.5, 3, 4.5, 4.5, 4.5, 4.5]);
    for (const { fov, eye } of out.slice(2)) {
      expect(fov).toBeCloseTo(most, 9);
      const back = backOf(eye, 'S1-A-5');
      // Along the reverse of the seat's facing, and up at least 0.3 m for each metre.
      expectAt(eye.clone().setY(own.y), own.clone().addScaledVector(away, back), 9);
      expect(eye.y).toBeGreaterThanOrEqual(own.y + 0.3 * back - 1e-9);
      expect(inRoom(eye), eye.toArray().join(', ')).toBe(true);
    }
    // 1.5 m back, the eye stands over Row C's chairs, whose tops are 1.02 m over its floor 0.24 m up: 0.35 m over them,
    // 1.61 m, 0.46 m over the seat's eye, where 0.3 m a metre would be 0.45 m. 3 m back, Row E's chairs, 0.72 m up, lie
    // within 0.6 m: 2.09 m, 0.94 m over the seat's eye, where 0.3 m a metre would be 0.9 m. 4.5 m back, past them, 0.3 m a
    // metre, 1.35 m.
    expect(out.slice(2).map(({ eye }) => Number((eye.y - own.y).toFixed(9)))).toEqual([0.46, 0.94, 1.35, 1.35, 1.35, 1.35]);
    for (let k = 1; k < out.length; k += 1) {
      const [before, after] = [out[k - 1], out[k]];
      if (before === undefined || after === undefined) throw new Error('a step is missing');
      expect(after.fov).toBeGreaterThanOrEqual(before.fov);
      expect(after.eye.z).toBeGreaterThanOrEqual(before.eye.z);
      expect(after.eye.y).toBeGreaterThanOrEqual(before.eye.y);
    }
    expect(out[out.length - 1]?.eye.z).toBeCloseTo(room.maxZ - 0.5, 9);
    // In: the eye comes forward a step at a time, back to the seat's own eye exactly, and then the field of view narrows.
    const back = await steps(m, 3, () => m.view.zoom(1));
    expect(back.map(({ eye }) => Number(backOf(eye, 'S1-A-5').toFixed(9)))).toEqual([3, 1.5, 0]);
    expect(back.map(({ fov }) => fov)).toEqual([most, most, most]);
    expect(back[2]?.eye.toArray()).toEqual(own.toArray());
    const narrow = await steps(m, 8, () => m.view.zoom(1));
    for (const { eye } of narrow) expect(eye.toArray()).toEqual(own.toArray());
    expect(narrow[0]?.fov).toBeCloseTo(most / 1.35, 9);
    expect(narrow[narrow.length - 1]?.fov).toBeCloseTo(least, 9);
  });

  it("fully zoomed out from Stalls Row A Seat 5, the whole of the stage's front edge, at the deck, is drawn inside the rectangle the insets leave, where at the widest field of view from the seat its ends are not", async () => {
    const m = await fromSeat('S1-A-5');
    const stage = g.stage;
    if (stage === null) throw new Error('no stage');
    const [ax, az, bx, bz] = stage.front;
    const edge = [0, 0.25, 0.5, 0.75, 1].map((t) => new Vector3(ax + (bx - ax) * t, stage.top, az + (bz - az) * t));
    const inPicture = (point: Vector3): boolean => {
      const seen = point.clone().project(m.camera());
      const [x, y] = drawnAt(m.camera(), point, DESKTOP[0], DESKTOP[1]);
      return seen.z > -1 && seen.z < 1 && x >= INSETS.desktop.left && x <= DESKTOP[0] - INSETS.desktop.right && y >= INSETS.desktop.top && y <= DESKTOP[1] - INSETS.desktop.bottom;
    };
    await steps(m, 2, () => m.view.zoom(-1));
    expect(m.eye().toArray()).toEqual(ownEye('S1-A-5').toArray());
    expect(edge.map(inPicture)).toEqual([false, true, true, true, false]);
    await steps(m, 6, () => m.view.zoom(-1));
    expect(edge.map(inPicture)).toEqual([true, true, true, true, true]);
    expect(backOf(m.eye(), 'S1-A-5')).toBeCloseTo(4.5, 9);
  });

  it("Circle Row E Seat 5, near the back wall, steps back only as far as the wall's margin: 0.9 m", async () => {
    const m = await fromSeat('S2-E-5');
    const own = ownEye('S2-E-5');
    const out = await steps(m, 6, () => m.view.zoom(-1));
    const backs = out.map(({ eye }) => Number(backOf(eye, 'S2-E-5').toFixed(9)));
    // Two steps widen it; the third steps back as far as the wall leaves, and the rest go no farther.
    expect(backs).toEqual([0, 0, 0.9, 0.9, 0.9, 0.9]);
    const last = out[out.length - 1]?.eye ?? new Vector3();
    expect(last.z).toBeCloseTo(room.maxZ - 0.5, 9);
    expect(last.y).toBeCloseTo(own.y + 0.3 * 0.9, 9);
    expect(inRoom(last)).toBe(true);
    // One step in brings it back to the seat.
    m.view.zoom(1);
    await m.advance(400);
    expect(m.eye().toArray()).toEqual(own.toArray());
  });

  it("a step's flight keeps the eye on the seat's way back, over the rows behind as they rise, at every frame, out and in: on theatre-50 raked 60 cm a row, from Stalls Row A Seat 5, where a straight flight from the seat's eye to 1.5 m back would pass through Row B's chairs", async () => {
    const raked = structuredClone(THEATRE);
    for (const level of raked.levels) Object.assign(level, { ext: { rake: 60 } });
    const steep = geometryOf(stateOf(raked));
    const look = seatLook(seatOf(steep, 'S1-A-5'), steep, DESKTOP[0], DESKTOP[1], INSETS.desktop);
    const m = await mounted(raked, { preset: 'desktop', size: DESKTOP });
    ended.push(() => m.view.dispose());
    m.view.show('seat', 'S1-A-5');
    await m.advance(1600);
    for (let k = 0; k < 2; k += 1) {
      m.view.zoom(-1);
      await m.advance(400);
    }
    expect(m.eye().toArray()).toEqual(look.eye.toArray());
    // The straight line from the seat's eye to where the first step lands meets Row B's chairs, which stand 0.6 m up.
    const landing = lookEye({ ...look, back: 1.5 });
    const rowB = seatOf(steep, 'S1-B-5');
    const chord = look.eye.clone().lerp(landing, 0.25 / 1.5);
    expect(chord.y).toBeLessThan(rowB.floor + CHAIR_TOP);
    let frames = 0;
    for (const direction of [-1, -1, 1, 1] as const) {
      m.view.zoom(direction);
      for (let at = 0; at < 300; at += 16) {
        await m.advance(16);
        const eye = m.eye();
        const back = Math.hypot(eye.x - look.eye.x, eye.z - look.eye.z);
        expect(eye.y, `${direction < 0 ? 'out' : 'in'}, ${back.toFixed(3)} m back`).toBeCloseTo(lookEye({ ...look, back }).y, 6);
        frames += 1;
      }
      await m.advance(400);
    }
    expect(frames).toBeGreaterThan(60);
    expect(m.eye().toArray()).toEqual(look.eye.toArray());
  });

  it('as many turns of the wheel in as out, past the widest field of view, bring the eye back to the seat\'s own exactly: the seat\'s own chair hidden again, the next turn in narrowing the view, and no frame drawn while it is idle, 1, 2, 3 and 5 turns of 100 px and of 48', async () => {
    const own = ownEye('S1-A-5');
    const [x, y] = [DESKTOP[0] / 2, DESKTOP[1] / 2];
    for (const delta of [100, 48]) {
      for (const turns of [1, 2, 3, 5]) {
        const what = `${turns} turns of ${delta} px`;
        const m = await mounted(THEATRE, { preset: 'desktop', size: DESKTOP, held: ['S1-A-5'] });
        ended.push(() => m.view.dispose());
        m.view.show('seat', 'S1-A-5');
        await m.advance(1600);
        await steps(m, 2, () => m.view.zoom(-1));
        const widest = m.camera().fov;
        for (let k = 0; k < turns; k += 1) {
          wheel(m.canvas, delta, x, y);
          await m.advance(400);
        }
        expect(backOf(m.eye(), 'S1-A-5'), what).toBeGreaterThan(0.3);
        for (let k = 0; k < turns; k += 1) {
          wheel(m.canvas, -delta, x, y);
          await m.advance(400);
        }
        await m.advance(1000);
        expect(m.eye().toArray(), what).toEqual(own.toArray());
        // At the seat's own eye, the seat's own chair is left out again, and so is its ring, which pulses.
        expect(named(m.scene(), 'chairs:').flatMap((mesh) => instanceSeats(mesh, g)).map((seat) => seat.id), what).not.toContain('S1-A-5');
        const frames = m.view.inspect().frames;
        await m.advance(2000);
        expect(m.view.inspect().frames - frames, what).toBe(0);
        wheel(m.canvas, -delta, x, y);
        await m.advance(400);
        expect(m.camera().fov, what).toBeLessThan(widest - 1);
        m.view.dispose();
      }
    }
  });

  it("stepped back, it looks at the point the seat's view looks at, as the buyer turned it: the stage point its first look aims at, carried along the way the seat's view looks", async () => {
    const m = await fromSeat('S1-A-5');
    const stage = g.stage;
    if (stage === null) throw new Error('no stage');
    const own = ownEye('S1-A-5');
    // Theatre-50's stage is less than 3 m deep: the seat's view first aims 1.2 m over its middle.
    const ahead = own.distanceTo(new Vector3(stage.focus[0], stage.top + 1.2, stage.focus[1]));
    key(m.view, 'ArrowLeft');
    key(m.view, 'ArrowUp');
    await m.advance(400);
    const turned = m.view.inspect();
    const target = own.clone().addScaledVector(m.camera().getWorldDirection(new Vector3()), ahead);
    await steps(m, 8, () => m.view.zoom(-1));
    expect(backOf(m.eye(), 'S1-A-5')).toBeCloseTo(4.5, 9);
    // The turn and the tilt are the buyer's still, and the camera looks at that point from where it stepped to.
    expect([m.view.inspect().yaw, m.view.inspect().pitch]).toEqual([turned.yaw, turned.pitch]);
    const toward = target.clone().sub(m.eye()).normalize();
    expect(m.camera().getWorldDirection(new Vector3()).angleTo(toward)).toBeLessThan(1e-6);
    // No roll: the camera's right is level.
    expect(new Vector3(1, 0, 0).applyQuaternion(m.camera().quaternion).y).toBeCloseTo(0, 9);
  });

  it('stepped back, a drag turns the camera about its own eye, by as much as the same drag turns it at the seat, up to the same limits; a step in lands at the seat\'s eye, turned as the buyer turned it', async () => {
    const m = await fromSeat('S1-A-5');
    await steps(m, 2, () => m.view.zoom(-1));
    const direction = (): Vector3 => m.camera().getWorldDirection(new Vector3());
    /** The way a direction points about Y, and how far it is tilted up, in radians. */
    const angles = (v: Vector3): [number, number] => [Math.atan2(v.x, v.z), Math.atan2(v.y, Math.hypot(v.x, v.z))];
    /** An angle about Y brought to ±π, so that a turn across the way back of the room counts as a small one. */
    const wrap = (angle: number): number => Math.atan2(Math.sin(angle), Math.cos(angle));
    /** How far a drag turns the camera and tilts it. */
    async function turned(dx: number, dy: number): Promise<[number, number]> {
      const before = angles(direction());
      drag(m.canvas, dx, dy);
      await m.advance(400);
      const after = angles(direction());
      return [wrap(after[0] - before[0]), after[1] - before[1]];
    }
    // At the seat, at its widest field of view: 100 px across, and 60 px down.
    const [seatAcross, seatDown] = [await turned(100, 0), await turned(0, 60)];
    await turned(-100, -60);
    expect(Math.abs(seatAcross[0])).toBeGreaterThan(0.1);
    expect(Math.abs(seatDown[1])).toBeGreaterThan(0.05);
    await steps(m, 3, () => m.view.zoom(-1));
    expect(backOf(m.eye(), 'S1-A-5')).toBeCloseTo(4.5, 9);
    const [backAcross, backDown] = [await turned(100, 0), await turned(0, 60)];
    expect(backAcross[0]).toBeCloseTo(seatAcross[0], 9);
    expect(backAcross[1]).toBeCloseTo(0, 9);
    expect(backDown[1]).toBeCloseTo(seatDown[1], 9);
    expect(backDown[0]).toBeCloseTo(0, 9);
    // Far past the limit one way: the camera has turned 1.25 rad from where the stepped-back eye first looked, as
    // the view from the seat turns at most.
    await turned(-100, -60);
    const first = angles(direction());
    for (let k = 0; k < 10; k += 1) await turned(-400, 0);
    expect(m.view.inspect().yaw).toBeCloseTo(-1.25, 9);
    expect(wrap(angles(direction())[0] - first[0])).toBeCloseTo(-1.25, 9);
    // Turned back 100 px, and in to the seat: its eye, looking the way the buyer turned it.
    await turned(100, 30);
    const { yaw, pitch } = m.view.inspect();
    // Each step's flight in starts where the camera looks, and keeps the turn as it goes, the last one too, to the
    // seat, where the look it goes to keeps no turn from the eye's leaving the seat.
    for (let k = 0; k < 3; k += 1) {
      const before = direction();
      m.view.zoom(1);
      await m.advance(16);
      expect(direction().angleTo(before), `step ${k + 1} in`).toBeLessThan(0.05);
      await m.advance(400);
    }
    expect(m.eye().toArray()).toEqual(ownEye('S1-A-5').toArray());
    expect([m.view.inspect().yaw, m.view.inspect().pitch]).toEqual([yaw, pitch]);
    const look = seatLook(seatOf(g, 'S1-A-5'), g, DESKTOP[0], DESKTOP[1], INSETS.desktop);
    const seen = angles(direction());
    expect(wrap(seen[0] - look.yaw0 - yaw)).toBeCloseTo(0, 9);
    expect(seen[1]).toBeCloseTo(pitch, 9);
  });

  it("a flight to another seat starts that seat's view at its own eye and first field of view, and so does a flight back to a seat from the whole venue; the flight to the whole venue lands at its fit", async () => {
    const m = await fromSeat('S1-A-5');
    const fov0 = seatFov(DESKTOP[0] / DESKTOP[1]);
    await steps(m, 8, () => m.view.zoom(-1));
    expect(backOf(m.eye(), 'S1-A-5')).toBeCloseTo(4.5, 9);
    m.view.show('seat', 'S1-A-6');
    await m.advance(1600);
    expect(m.eye().toArray()).toEqual(ownEye('S1-A-6').toArray());
    expect(m.camera().fov).toBeCloseTo(fov0, 9);
    await steps(m, 8, () => m.view.zoom(-1));
    expect(backOf(m.eye(), 'S1-A-6')).toBeCloseTo(4.5, 9);
    m.view.show('overview');
    await m.advance(1600);
    expect(m.view.inspect().mode).toBe('overview');
    expectAt(m.eye(), orbitPose(fittedOf(stateOf(THEATRE), 'desktop', DESKTOP)).eye);
    m.view.show('seat', 'S1-A-6');
    await m.advance(1600);
    expect(m.eye().toArray()).toEqual(ownEye('S1-A-6').toArray());
    expect(m.camera().fov).toBeCloseTo(fov0, 9);
  });

  it('the keys + and - and the wheel zoom it by the same path as the buttons: out to the widest, then back to the wall\'s margin; in to the seat\'s own eye, then narrower', async () => {
    const m = await fromSeat('S1-A-5');
    const own = ownEye('S1-A-5');
    const most = Math.min(seatFov(DESKTOP[0] / DESKTOP[1]) * 1.5, 90);
    // The keys, as the buttons: two steps widen it, three step it back to the margin.
    const keyed = await steps(m, 6, () => key(m.view, '-'));
    expect(keyed.map(({ eye }) => Number(backOf(eye, 'S1-A-5').toFixed(9)))).toEqual([0, 0, 1.5, 3, 4.5, 4.5]);
    expect(keyed[1]?.fov).toBeCloseTo(most, 9);
    const keyedIn = await steps(m, 4, () => key(m.view, '+'));
    expect(keyedIn.map(({ eye }) => Number(backOf(eye, 'S1-A-5').toFixed(9)))).toEqual([3, 1.5, 0, 0]);
    expect(keyedIn[2]?.eye.toArray()).toEqual(own.toArray());
    expect(keyedIn[3]?.fov).toBeCloseTo(most / 1.35, 9);
    // A wheel's turn of 300 px is exp(0.45) of a zoom, 1.4995 of its steps: out, it widens to the widest, then steps
    // back 1.5 m times that a turn, to the margin; in, it comes forward as far a turn, to the seat, and then narrows.
    const [x, y] = [DESKTOP[0] / 2, DESKTOP[1] / 2];
    const turn = (1.5 * 0.45) / Math.log(1.35);
    expect(turn).toBeCloseTo(2.249216, 6);
    const wheeled = await steps(m, 5, () => wheel(m.canvas, 300, x, y));
    expect(wheeled[0]?.fov).toBeCloseTo(most, 9);
    expect(wheeled.map(({ eye }) => Number(backOf(eye, 'S1-A-5').toFixed(9)))).toEqual([0, turn, 2 * turn, 4.5, 4.5].map((back) => Number(back.toFixed(9))));
    const wheeledIn = await steps(m, 4, () => wheel(m.canvas, -300, x, y));
    expect(wheeledIn.map(({ eye }) => Number(backOf(eye, 'S1-A-5').toFixed(9)))).toEqual([4.5 - turn, 4.5 - 2 * turn, 0, 0].map((back) => Number(back.toFixed(9))));
    expect(wheeledIn[2]?.eye.toArray()).toEqual(own.toArray());
    expect(wheeledIn[2]?.fov).toBeCloseTo(most, 9);
    expect(wheeledIn[3]?.fov).toBeCloseTo(most * Math.exp(-0.45), 9);
  });

  it("a step of the buttons or the keys that crosses the seat's first field of view, either way, stops at it: as many steps in as steps out that moved the view, k = 1 to 6, bring it back to its first field of view and the seat's own eye, on theatre-50 at Stalls Row A Seat 5 and balcony-2-levels at Stalls Left Row A Seat 3, in the desktop frame and the phone frame; a step out past the step back's reach moves nothing, and a wheel's turn does not stop there", async () => {
    const moves: Record<string, number[]> = {};
    for (const [chart, id] of [
      [THEATRE, 'S1-A-5'],
      [BALCONY, 'SL-A-3'],
    ] as const) {
      for (const [preset, size] of [
        ['desktop', DESKTOP],
        ['phone', [356, 494]],
      ] as const) {
        const what = `${id}, ${preset}`;
        const m = await mounted(chart, { preset, size });
        ended.push(() => m.view.dispose());
        const fov0 = seatFov(size[0] / size[1]);
        const [least, most] = [Math.max(15, fov0 / 3), Math.min(fov0 * 1.5, 90)];
        /** The view from the seat at its first field of view and its own eye, flown to from the whole venue. */
        const first = async (): Promise<Vector3> => {
          m.view.show('overview');
          await m.advance(1200);
          m.view.show('seat', id);
          await m.advance(1600);
          expect(m.camera().fov, what).toBe(fov0);
          return m.eye().clone();
        };
        /** Steps of the buttons, or of the keys on the balcony, each landed: the field of view and the eye after each. */
        const press = async (count: number, direction: 1 | -1): Promise<{ fov: number; eye: Vector3 }[]> => {
          const path: { fov: number; eye: Vector3 }[] = [];
          for (let k = 0; k < count; k += 1) {
            if (chart === BALCONY) key(m.view, direction > 0 ? '+' : '-');
            else m.view.zoom(direction);
            await m.advance(400);
            path.push({ fov: m.camera().fov, eye: m.eye().clone() });
          }
          return path;
        };
        moves[what] = [];
        for (let k = 1; k <= 6; k += 1) {
          const own = await first();
          const out = await press(k, -1);
          // The steps out that moved the view: a step past the step back's reach moves nothing.
          const moved = out.filter((now, n) => {
            const before = n === 0 ? { fov: fov0, eye: own } : (out[n - 1] as { fov: number; eye: Vector3 });
            return now.fov !== before.fov || now.eye.distanceTo(before.eye) > 1e-9;
          }).length;
          moves[what]?.push(moved);
          const back = await press(k, 1);
          // As many steps in as steps out that moved it: the first field of view, exactly, where 1.35 times it divided by
          // 1.35 is 7e-15° wider in the desktop frame, and the seat's own eye.
          const home = back[moved - 1];
          expect(home?.fov, `${what}, ${k} out and in`).toBe(fov0);
          expect(home?.eye.toArray(), `${what}, ${k} out and in`).toEqual(own.toArray());
          // A step in from there narrows the view, a step at a time.
          back.slice(moved).forEach((now, n) => expect(now.fov, `${what}, ${k} out and in, ${n + 1} past`).toBeCloseTo(fov0 / 1.35 ** (n + 1), 9));
          // In from narrower, as many steps out as steps in bring it back to its first field of view too.
          if (k <= 3) {
            await first();
            await press(k, 1);
            const wide = await press(k, -1);
            expect(wide[k - 1]?.fov, `${what}, ${k} in and out`).toBe(fov0);
          }
        }
        // From the seat's first field of view, steps in still narrow it to max(15°, a third of it), and steps out widen
        // it to min(1.5 times it, 90°), stopping at the first on the way.
        await first();
        const narrow = await press(12, 1);
        expect(narrow[narrow.length - 1]?.fov, what).toBeCloseTo(least, 9);
        const wide = await press(12, -1);
        expect(wide.map(({ fov }) => fov).filter((fov) => Math.abs(fov - fov0) < 1e-6).length, what).toBeGreaterThan(0);
        expect(wide.some(({ fov }) => Math.abs(fov - most) < 1e-9), what).toBe(true);
        // A wheel's turn, from a step out, goes past the first field of view: exp(0.45) narrower, and not stopped at it.
        await first();
        await press(1, -1);
        const stepped = m.camera().fov;
        wheel(m.canvas, -300, size[0] / 2, size[1] / 2);
        await m.advance(400);
        expect(stepped / Math.exp(0.45), what).toBeLessThan(fov0 - 1);
        expect(m.camera().fov, what).toBeCloseTo(stepped / Math.exp(0.45), 9);
        // A wheel's turn out and the same turn in come back within 1.5e-14° of the first field of view, wider in the
        // phone frame: a step in from there narrows the view a step, as from the first, and does not stop at it.
        await first();
        for (const delta of [100, -100]) {
          wheel(m.canvas, delta, size[0] / 2, size[1] / 2);
          await m.advance(400);
        }
        expect(Math.abs(m.camera().fov - fov0), what).toBeLessThan(1.5e-14);
        await press(1, 1);
        expect(m.camera().fov, what).toBeCloseTo(fov0 / 1.35, 9);
      }
    }
    // The steps out that moved the view, of k = 1 to 6: from Stalls Row A Seat 5, two widen it and three step it back to
    // 4.5 m in the desktop frame, one widens it and three step it back in the phone frame; from Stalls Left Row A Seat 3,
    // under the balcony, the eye steps back 1.5 m, then 0.3 m more to its reach, 1.8 m.
    expect(moves).toEqual({
      'S1-A-5, desktop': [1, 2, 3, 4, 5, 5],
      'S1-A-5, phone': [1, 2, 3, 4, 4, 4],
      'SL-A-3, desktop': [1, 2, 3, 4, 4, 4],
      'SL-A-3, phone': [1, 2, 3, 3, 3, 3],
    });
  });

  it("a step of the buttons or the keys that starts within 7.5% of the seat's first field of view, where a turn of a wheel or a pinch left it, starts from the first, and takes a whole step from there, where it stopped at the first and moved the view about 0.4° in 260 ms; from farther, a step that crosses the first still stops at it, and so does one from a step's landing within 7.5% of it, so that steps alone come back to it as before: on theatre-50 at Stalls Row A Seat 5, in frames of 758 x 662, 358 x 554 and 400 x 433, where a step in from 90° lands 4.2% wider than the first, 64.0°", async () => {
    for (const [preset, size] of [
      ['desktop', DESKTOP],
      ['phone', [358, 554]],
      ['panel', [400, 433]],
    ] as const) {
      const m = await mounted(THEATRE, { preset, size });
      ended.push(() => m.view.dispose());
      const fov0 = seatFov(size[0] / size[1]);
      const most = Math.min(fov0 * 1.5, 90);
      /** The view from the seat at its first field of view, flown to from the whole venue. */
      const first = async (): Promise<void> => {
        m.view.show('overview');
        await m.advance(1200);
        m.view.show('seat', 'S1-A-5');
        await m.advance(1600);
        expect(m.camera().fov, preset).toBe(fov0);
      };
      /** The field of view after a turn of the wheel of `delta` px from the seat's first, then a step, each landed. */
      const after = async (delta: number, step: () => unknown): Promise<[number, number]> => {
        await first();
        wheel(m.canvas, delta, size[0] / 2, size[1] / 2);
        await m.advance(400);
        const wheeled = m.camera().fov;
        step();
        await m.advance(400);
        return [wheeled, m.camera().fov];
      };
      for (const [delta, direction, via] of [
        [5, 1, 'button'],
        [-5, -1, 'button'],
        [5, -1, 'key'],
        [-5, 1, 'key'],
        [45, 1, 'button'],
        [-45, -1, 'key'],
      ] as const) {
        const what = `${preset}: a turn of ${delta} px, then a step ${direction > 0 ? 'in' : 'out'} by the ${via}`;
        const [wheeled, stepped] = await after(delta, () => (via === 'key' ? key(m.view, direction > 0 ? '+' : '-') : m.view.zoom(direction)));
        // The turn moved the view, within 7.5% of its first field of view; the step goes a whole step from the first.
        expect(wheeled, what).toBeCloseTo(fov0 / Math.exp(-delta * 0.0015), 9);
        expect(Math.abs(wheeled / fov0 - 1), what).toBeLessThan(0.075);
        expect(stepped, what).toBeCloseTo(direction > 0 ? fov0 / 1.35 : Math.min(fov0 * 1.35, most), 9);
      }
      // From farther than 7.5%, a step toward the first that crosses it stops at it, as before.
      for (const [delta, direction] of [
        [60, 1],
        [-60, -1],
      ] as const) {
        const what = `${preset}: a turn of ${delta} px, then a step ${direction > 0 ? 'in' : 'out'}`;
        const [wheeled, stepped] = await after(delta, () => m.view.zoom(direction));
        expect(Math.abs(wheeled / fov0 - 1), what).toBeGreaterThan(0.075);
        expect(stepped, what).toBe(fov0);
      }
      // Steps alone, as many in as out, come back to the first exactly, a step in from the widest too, though at
      // 400 x 433 it lands within 7.5% of the first.
      for (const out of [1, 2, 3]) {
        await first();
        const path: number[] = [];
        for (const direction of [...Array<-1>(out).fill(-1), ...Array<1>(out).fill(1)]) {
          m.view.zoom(direction);
          await m.advance(400);
          path.push(m.camera().fov);
        }
        expect(path[path.length - 1], `${preset}: ${out} out and in, ${path.map((fov) => fov.toFixed(2)).join(' ')}`).toBe(fov0);
      }
      m.view.dispose();
    }
  });

  it('a resize keeps the step back: the eye stays where it stepped to, at the widest field of view of the new picture, its first tilt found again until the buyer turns it', async () => {
    const m = await fromSeat('S1-A-5');
    /** The view moved to a picture of a size and placement, as a host moves it between its frame and its panel. */
    const frame = (preset: CameraPreset, [w, h]: readonly [number, number], insets: VenueInsets): void => {
      Object.defineProperty(m.view.element, 'clientWidth', { configurable: true, get: () => w });
      Object.defineProperty(m.view.element, 'clientHeight', { configurable: true, get: () => h });
      m.view.setPlacement({ preset, picking: preset !== 'panel', insets });
    };
    await steps(m, 8, () => m.view.zoom(-1));
    const stepped = m.eye().clone();
    expect(backOf(stepped, 'S1-A-5')).toBeCloseTo(4.5, 9);
    frame('panel', [400, 240], INSETS.panel);
    await m.advance(50);
    expect(m.eye().toArray()).toEqual(stepped.toArray());
    expect(m.camera().fov).toBeCloseTo(60, 9);
    const panel = seatLook(seatOf(g, 'S1-A-5'), g, 400, 240, INSETS.panel);
    expect(m.view.inspect().pitch).toBeCloseTo(panel.pitch, 12);
    // Unturned, it looks at the point the seat's view looks at in the panel, with the panel's first tilt.
    const aimed = new Vector3(Math.sin(panel.yaw0) * Math.cos(panel.pitch), Math.sin(panel.pitch), Math.cos(panel.yaw0) * Math.cos(panel.pitch)).multiplyScalar(panel.ahead).add(panel.eye);
    expect(m.camera().getWorldDirection(new Vector3()).angleTo(aimed.sub(m.eye()))).toBeLessThan(1e-6);
    // The phone frame's widest is 90°, held there from 1.5 times its first 77.4°; back in the desktop frame, the widest
    // there, 80.3°, and not 90° scaled by the two first fields of view, 62.2°.
    frame('phone', [356, 494], INSETS.phone);
    await m.advance(50);
    expect(m.eye().toArray()).toEqual(stepped.toArray());
    expect(m.camera().fov).toBeCloseTo(90, 9);
    frame('desktop', DESKTOP, INSETS.desktop);
    await m.advance(50);
    expect(m.eye().toArray()).toEqual(stepped.toArray());
    expect(m.camera().fov).toBeCloseTo(Math.min(seatFov(DESKTOP[0] / DESKTOP[1]) * 1.5, 90), 9);
    expect(m.view.inspect().pitch).toBeCloseTo(seatLook(seatOf(g, 'S1-A-5'), g, DESKTOP[0], DESKTOP[1], INSETS.desktop).pitch, 12);
    // One step in from there brings the eye 1.5 m forward, in either picture.
    m.view.zoom(1);
    await m.advance(400);
    expect(backOf(m.eye(), 'S1-A-5')).toBeCloseTo(3, 9);
  });
});

it("stepBack steps a seat's eye back along the way it is handed, 0.3 m up for each metre in an empty room, and lookEye finds it between the samples; backReach stops it at 6 m, or 0.5 m inside the room's walls and ceiling where that comes first", () => {
  const eye = new Vector3(1, 1.2, 2);
  const away: readonly [number, number] = [0.6, 0.8];
  const roomy = { minX: -20, maxX: 20, minZ: -20, maxZ: 20, floor: 0, ceiling: 12, pilasters: [] };
  const empty: VenueGeometry = { seats: [], treads: [], parapets: [], stage: null, stageFocus: null, room: roomy, walls: [], decor: [], tables: [], areas: [], bounds: { min: [-20, 0, -20], max: [20, 12, 20] } };
  const { backMost, heights } = stepBack(eye, away, empty);
  // A height every 0.05 m short of 6 m, and one at 6 m: 121 in all, the seat's own eye's first.
  expect([backMost, heights.length, heights[0]]).toEqual([6, 121, 1.2]);
  const at = (back: number): Vector3 => lookEye({ eye, away, back, backMost, heights });
  expect(at(0).toArray()).toEqual(eye.toArray());
  expectAt(at(2.5), new Vector3(1 + 0.6 * 2.5, 1.2 + 0.75, 2 + 0.8 * 2.5), 12);
  expectAt(at(2.512), new Vector3(1 + 0.6 * 2.512, 1.2 + 0.3 * 2.512, 2 + 0.8 * 2.512), 12);
  expectAt(at(6), new Vector3(1 + 0.6 * 6, 1.2 + 1.8, 2 + 0.8 * 6), 12);
  // A row 2 m behind the eye, its tread's top 1.5 m up and 0.45 m deep either way, and its chairs: the eye needs 0.35 m
  // over the tread once it is within 0.6 m of it, 0.95 m back, then over the chairs, which reach 0.25 m ahead of the
  // row, once it is within 0.6 m of them, 1.15 m back, 2.87 m, and is never lower behind them. It climbs to that at most
  // 1 m a metre, from 0.5 m back on, so that it starts earlier: 2.22 m at 0.5 m, 2.62 m at 0.9 m; and nearer the seat
  // along the straight line from the seat's eye to 2.22 m.
  const tread = { levelId: 'main', placeId: 'S', rowId: 'S-B', path: [-10, 4, 10, 4], facing: [0, -1] as const, top: 1.5, bottom: 0, front: 0.45, back: 0.45 };
  const raked = stepBack(eye, [0, 1], { ...empty, treads: [tread] });
  const atRaked = (back: number): number => lookEye({ eye, away: [0, 1], back, ...raked }).y;
  const chairs = 1.5 + CHAIR_TOP + 0.35;
  for (const back of [0.5, 0.9, 1, 1.1, 1.15]) expect(atRaked(back), `${back} m back`).toBeCloseTo(chairs - (1.15 - back), 12);
  expect(atRaked(0.25)).toBeCloseTo(1.2 + (chairs - 0.65 - 1.2) / 2, 12);
  expect(atRaked(5)).toBeCloseTo(chairs, 12);
  expect(raked.backMost).toBe(6);
  // The same row 4.15 m behind the eye, past a soffit 2.9 m up over the first 2.5 m of the way: the eye passes under the
  // soffit 0.3 m a metre up and needs no more until the row, its chairs from 3.3 m back, but climbing to them at most
  // 1 m a metre it would come within 0.5 m of the soffit 2.85 m back, so it stops at the sample before, 2.8 m, and goes
  // there 0.3 m a metre up, as the way that is left needs.
  const low = { levelId: 'balcony', placeId: 'U', path: [-10, -6, 10, -6], base: 3.2, top: 4, thickness: 0.1, under: { kind: 'soffit' as const, outline: [-10, -6, 10, -6, 10, 4.5, -10, 4.5], top: 3.2, bottom: 2.9 } };
  const climb = stepBack(eye, [0, 1], { ...empty, treads: [{ ...tread, path: [-10, 6.15, 10, 6.15] }], parapets: [low] });
  expect(climb.backMost).toBeCloseTo(2.8, 12);
  for (const back of [0.5, 1, 2, 2.8]) expect(lookEye({ eye, away: [0, 1], back, ...climb }).y, `${back} m back`).toBeCloseTo(1.2 + 0.3 * back, 12);
  // The same tread 3.2 m up, with a soffit 0.3 m under it, over the way: the eye stops while it is 0.5 m under the
  // soffit, 2.4 m, the sample before 1.2 + 0.3 × back would pass that: 4 m back.
  const over = { ...tread, top: 3.2, bottom: 3.2, front: 10, back: 10 };
  const soffit = { levelId: 'balcony', placeId: 'S', path: [-10, -6, 10, -6], base: 3.2, top: 4, thickness: 0.1, under: { kind: 'soffit' as const, outline: [-10, -6, 10, -6, 10, 14, -10, 14], top: 3.2, bottom: 2.9 } };
  const under = stepBack(eye, [0, 1], { ...empty, treads: [over], parapets: [soffit] });
  expect(under.backMost).toBeCloseTo(4, 12);
  expect(lookEye({ eye, away: [0, 1], back: under.backMost, ...under }).y).toBeLessThanOrEqual(2.9 - 0.5);
  expect(backReach(eye, away, roomy)).toBe(6);
  // The back wall: z 6.5 less 0.5 is 4 m along z, 5 m along the way.
  expect(backReach(eye, away, { ...roomy, maxZ: 6.5 })).toBeCloseTo(5, 12);
  // A side wall, the way pointing to the least x: x -2 plus 0.5 is 2.5 m along x, 2.5 / 0.6 along the way.
  expect(backReach(eye, [-0.6, 0.8], { ...roomy, minX: -2 })).toBeCloseTo(2.5 / 0.6, 12);
  // The ceiling: 2.7 less 0.5 is 1 m over the eye, 1 / 0.3 m back.
  expect(backReach(eye, away, { ...roomy, ceiling: 2.7 })).toBeCloseTo(1 / 0.3, 12);
  // An eye already at a wall's margin steps back nowhere.
  expect(backReach(eye, away, { ...roomy, maxZ: 2.5 })).toBe(0);
  expect(backReach(eye, away, { ...roomy, maxZ: 2.2 })).toBe(0);
  expect(stepBack(eye, away, { ...empty, room: { ...roomy, maxZ: 2.2 } })).toEqual({ backMost: 0, heights: [1.2] });
});
