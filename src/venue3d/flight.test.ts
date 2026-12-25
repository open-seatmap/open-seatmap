// @vitest-environment jsdom
// The camera's flights, the curve they follow and how long each takes, driven
// through the view the entry mounts: cuts where motion is reduced, pointers
// ignored while the camera flies, the Escape key landing a flight, and the opening
// dolly, flown once in a page.

import { QuadraticBezierCurve3, Vector3 } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sample } from '../picker/rig.test';
import { generateArena } from '../samples/arena';
import { lookPose, orbitPose, seatLook, type Pose } from './camera';
import { FLIGHT_MS, RAISE, easeInOut, easeOut, flight } from './flight';
import type { FakeGl } from './gl-rig.test';
import { seatOf, stateOf } from './scene-rig.test';
import { INSETS, drag, expectAt, fittedOf, geometryOf, key, mounted, tap, type Mounted } from './view-rig.test';

vi.mock('three', async (importOriginal) => {
  const three = await importOriginal<typeof import('three')>();
  return { ...three, WebGLRenderer: (await import('./gl-rig.test')).fakeRenderers(three) };
});

const THEATRE = sample('theatre-50');
const ended: (() => void)[] = [];

afterEach(() => {
  for (const end of ended.splice(0)) end();
  document.body.replaceChildren();
  vi.useRealTimers();
});

/** The eye of the view from a seat of the theatre in the panel. */
const seatEye = (id: string): Vector3 => {
  const g = geometryOf(stateOf(THEATRE));
  return lookPose(seatLook(seatOf(g, id), g, 400, 300, INSETS.panel)).eye;
};

/** The frames drawn from a time on. */
const since = (gl: FakeGl, t0: number) => gl.drawn.filter((frame) => frame.at >= t0);

/**
 * Flies the view with `go`, and expects the flight to take `ms` from its first frame: every frame before then on the
 * curve from where the camera was to `to`, raised `raise` m at its middle, and none at its end; the first frame from
 * then on at its end.
 */
async function expectFlight(m: Mounted, go: () => void, to: Vector3, ms: number, raise: number): Promise<void> {
  const from = m.eye();
  const asked = performance.now();
  go();
  await m.advance(ms + 100);
  const middle = from.clone().lerp(to, 0.5);
  middle.y = Math.max(from.y, to.y) + raise;
  const curve = new QuadraticBezierCurve3(from, middle, to);
  const frames = since(m.gl, asked);
  const t0 = frames[0]?.at ?? Infinity;
  expect(t0 - asked).toBeLessThanOrEqual(17);
  const before = frames.filter((frame) => frame.at < t0 + ms);
  expect(before.length).toBeGreaterThan(20);
  for (const frame of before) {
    expectAt(frame.eye, curve.getPoint(easeInOut((frame.at - t0) / ms)), 5);
    if (frame.at < t0 + 0.9 * ms) expect(frame.eye.distanceTo(to)).toBeGreaterThan(1e-3);
  }
  const landed = frames.find((frame) => frame.at >= t0 + ms);
  if (landed === undefined) throw new Error('the flight never landed');
  expectAt(landed.eye, to);
}

describe('the flights', () => {
  it('flights take 1,400, 1,100 and 900 ms along a Bézier raised 1.2 m or 0.6 m; reduced motion cuts in one frame; input during a flight is ignored and Escape lands it', async () => {
    expect(FLIGHT_MS).toMatchObject({ toSeat: 1400, toVenue: 1100, seatToSeat: 900 });
    expect(RAISE).toEqual({ venue: 1.2, seat: 0.6 });
    // The curve itself: at the middle of its time the eye is a quarter of each end and half the raised middle.
    const from: Pose = { eye: new Vector3(0, 10, 20), at: new Vector3(0, 0, 0), fov: 30 };
    const to: Pose = { eye: new Vector3(4, 2, 6), at: new Vector3(2, 2, 2), fov: 50 };
    const half = flight(from, to, easeInOut, 1.2)(0.5);
    expect(half.eye.toArray()).toEqual([2, 0.25 * 10 + 0.5 * 11.2 + 0.25 * 2, 13]);
    expect([half.at.toArray(), half.fov]).toEqual([[1, 1, 1], 40]);
    expect([easeInOut(0.25), easeInOut(0.75), easeOut(0.5)]).toEqual([0.0625, 0.9375, 0.875]);

    const state = stateOf(THEATRE);
    const m = await mounted(THEATRE, { preset: 'panel', state });
    ended.push(() => m.view.dispose());
    await expectFlight(m, () => m.view.show('seat', 'S1-C-5'), seatEye('S1-C-5'), 1400, 1.2);
    await expectFlight(m, () => m.view.show('seat', 'S2-E-5'), seatEye('S2-E-5'), 900, 0.6);
    await expectFlight(m, () => m.view.show('overview'), orbitPose(fittedOf(state, 'panel')).eye, 1100, 1.2);

    // Pointers while the camera flies: a drag turns nothing, a wheel zooms nothing, a tap picks nothing, and the camera
    // is not taken as moved by the buyer.
    m.view.show('seat', 'S1-C-5');
    await m.advance(300);
    drag(m.canvas, 200, 80);
    drag(m.canvas, 0, 60, { shiftKey: true });
    m.canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -300, clientX: 200, clientY: 150, bubbles: true, cancelable: true }));
    tap(m.canvas, 200, 150, 'mouse');
    await m.advance(1200);
    expectAt(m.eye(), seatEye('S1-C-5'));
    expect([m.view.inspect().yaw, m.heard.taps]).toEqual([0, []]);
    expect(m.camera().fov).toBeCloseTo(46.83, 2);
    expect(m.heard.cameras[m.heard.cameras.length - 1]).toEqual({ mode: 'seat', moved: false });

    // The Escape key lands a flight at once, where it was going; then, in the view from a seat, leaves it. Both times
    // the key is taken.
    m.view.show('seat', 'S2-E-5');
    await m.advance(100);
    expect(key(m.view, 'Escape')).toBe(true);
    await m.advance(17);
    expectAt(m.eye(), seatEye('S2-E-5'));
    expect(m.view.inspect().mode).toBe('seat');
    expect(key(m.view, 'Escape')).toBe(true);
    await m.advance(1200);
    expect(m.view.inspect().mode).toBe('overview');
    // Over the whole venue, the Escape key is the host's.
    expect(key(m.view, 'Escape')).toBe(false);

    // Where motion is reduced, a flight is a cut: the first frame after it is at its end.
    const cut = await mounted(THEATRE, { preset: 'panel', reduced: true });
    ended.push(() => cut.view.dispose());
    const t0 = performance.now();
    cut.view.show('seat', 'S1-C-5');
    await cut.advance(17);
    const frames = since(cut.gl, t0);
    expect(frames).toHaveLength(1);
    expectAt(frames[0]?.eye ?? new Vector3(), seatEye('S1-C-5'));
  });

  it("an Escape key a host's own handler took first, its default prevented, neither lands a flight nor leaves the view from a seat; one left to the view still does both", async () => {
    const m = await mounted(THEATRE, { preset: 'panel', state: stateOf(THEATRE) });
    ended.push(() => m.view.dispose());
    // The host's handler, before the view's: it takes the Escape key while `taking` says so, as one that closes a sheet of its own does.
    let taking = true;
    const host = (event: KeyboardEvent): void => {
      if (taking && event.key === 'Escape') event.preventDefault();
    };
    document.addEventListener('keydown', host, { capture: true });
    ended.push(() => document.removeEventListener('keydown', host, { capture: true }));
    // In flight to a seat: the flight goes on, and lands where it was going in its own time.
    m.view.show('seat', 'S1-C-5');
    await m.advance(100);
    key(m.view, 'Escape');
    await m.advance(17);
    expect(m.eye().distanceTo(seatEye('S1-C-5'))).toBeGreaterThan(1e-3);
    expect(m.view.inspect().mode).toBe('overview');
    await m.advance(1400);
    expectAt(m.eye(), seatEye('S1-C-5'));
    expect(m.view.inspect().mode).toBe('seat');
    // In the view from the seat: the view stays.
    const cameras = m.heard.cameras.length;
    key(m.view, 'Escape');
    await m.advance(1200);
    expect(m.view.inspect().mode).toBe('seat');
    expectAt(m.eye(), seatEye('S1-C-5'));
    expect(m.heard.cameras).toHaveLength(cameras);
    // Left to the view: the Escape key lands a flight at once, then leaves the view from a seat, and is taken both times.
    taking = false;
    m.view.show('seat', 'S2-E-5');
    await m.advance(100);
    expect(key(m.view, 'Escape')).toBe(true);
    await m.advance(17);
    expectAt(m.eye(), seatEye('S2-E-5'));
    expect(m.view.inspect().mode).toBe('seat');
    expect(key(m.view, 'Escape')).toBe(true);
    await m.advance(1200);
    expect(m.view.inspect().mode).toBe('overview');
  });

  it("a zoom step flies 260 ms, straight and eased out (seven eighths of the way at half its time); a tap's zoom flies 380 ms the same way; the view from a seat flies back to the pose of the whole venue the buyer left", async () => {
    const state = stateOf(THEATRE);
    const fitted = fittedOf(state, 'panel');
    const m = await mounted(THEATRE, { preset: 'panel', state });
    ended.push(() => m.view.dispose());
    /** Flies the view with `go`, and expects every frame of the flight on the straight line to where it lands, eased out over `ms` from its first frame, and none at its end before then. */
    const expectStraight = async (go: () => void, ms: number): Promise<Vector3> => {
      const from = m.eye();
      const asked = performance.now();
      go();
      await m.advance(ms + 200);
      const to = m.eye();
      expect(from.distanceTo(to)).toBeGreaterThan(0.5);
      const frames = since(m.gl, asked);
      const t0 = frames[0]?.at ?? Infinity;
      const flown = frames.filter((frame) => frame.at < t0 + ms);
      expect(flown.length).toBeGreaterThan(ms / 20);
      for (const frame of flown) {
        expectAt(frame.eye, from.clone().lerp(to, easeOut((frame.at - t0) / ms)), 5);
        if (frame.at < t0 + 0.9 * ms) expect(frame.eye.distanceTo(to)).toBeGreaterThan(1e-4);
      }
      const half = flown.find((frame) => frame.at - t0 === 128);
      if (half === undefined) throw new Error('no frame near half the flight');
      expect(half.eye.distanceTo(from) / to.distanceTo(from)).toBeCloseTo(easeOut(128 / ms), 9);
      return to;
    };
    expectAt(await expectStraight(() => m.view.zoom(1), 260), orbitPose({ ...fitted, dist: fitted.dist / 1.35 }).eye);
    expect(easeOut(0.5)).toBe(0.875);
    await expectStraight(() => m.view.zoomToPitch('S1-C-5', 48), 380);
    // The buyer moved the whole venue (the two zooms); from a seat, the view flies back to that pose, not to the fit.
    const left = m.eye();
    m.view.show('seat', 'S1-C-5');
    await m.advance(1600);
    m.view.show('overview');
    await m.advance(1300);
    expectAt(m.eye(), left);
    expect(m.heard.cameras[m.heard.cameras.length - 1]).toEqual({ mode: 'overview', moved: true });
  });

  it('a flight to the fitted whole venue lands at the fit of the size and placement the view has as it lands, and a flight to a seat at the field of view of that size', async () => {
    const state = stateOf(THEATRE);
    const resized = (m: Mounted, width: number, height: number): void => {
      Object.defineProperty(m.view.element, 'clientWidth', { configurable: true, get: () => width });
      Object.defineProperty(m.view.element, 'clientHeight', { configurable: true, get: () => height });
    };
    // Back from a seat to the fit, the view moved from the panel into the desktop frame 300 ms in.
    const m = await mounted(THEATRE, { preset: 'panel', state });
    ended.push(() => m.view.dispose());
    m.view.show('seat', 'S1-C-5');
    await m.advance(1600);
    m.view.show('overview');
    await m.advance(300);
    resized(m, 1280, 800);
    m.view.setPlacement({ preset: 'desktop', picking: true, insets: INSETS.desktop });
    await m.advance(2000);
    expectAt(m.eye(), orbitPose(fittedOf(state, 'desktop')).eye);
    expect([m.view.inspect().yaw, m.view.inspect().pitch, m.view.inspect().fovDeg]).toEqual([0.3, 0.8, 30]);
    expect(m.heard.cameras[m.heard.cameras.length - 1]).toEqual({ mode: 'overview', moved: false });
    // To a seat, the view made smaller 300 ms in: the field of view of the new size's aspect.
    m.view.show('seat', 'S1-C-5');
    await m.advance(300);
    resized(m, 400, 300);
    m.view.resize();
    await m.advance(2000);
    expect(m.camera().fov).toBeCloseTo(46.83, 2);
    // The opening dolly, the view resized 100 ms in: the fit of the new size.
    vi.resetModules();
    const mount = (await import('./index')).mountVenueView;
    const first = await mounted(THEATRE, { preset: 'panel', state, mount, run: 0, keepTimers: true });
    ended.push(() => first.view.dispose());
    for (let k = 0; first.gl.drawn.length === 0 && k < 1000; k += 1) await vi.advanceTimersToNextTimerAsync();
    await first.advance(100);
    resized(first, 480, 360);
    first.view.resize();
    await first.advance(2000);
    expectAt(first.eye(), orbitPose(fittedOf(state, 'panel', [480, 360])).eye);
  });

  it('a move that starts while the camera flies starts from the pose drawn last, never where that flight was going: a step out, a step in and a flight from seat to seat, each 100 ms in, then a step either way by a key or a button, a turn, another seat, the whole venue and Home', async () => {
    const m = await mounted(THEATRE, { preset: 'desktop', size: [758, 662] });
    ended.push(() => m.view.dispose());
    /** The eye, the way the camera looks and its field of view, of the frame drawn `back` frames before the last. */
    const drawnPose = (back = 0): [Vector3, Vector3, number] => {
      const frame = m.gl.drawn[m.gl.drawn.length - 1 - back];
      if (frame === undefined) throw new Error('no frame');
      return [frame.eye.clone(), frame.camera.getWorldDirection(new Vector3()), frame.fov];
    };
    /** At Stalls Row A Seat 5, its eye at the seat, at its widest field of view, and then `out` steps back, settled. */
    const at = async (out: number): Promise<void> => {
      m.view.show('overview');
      await m.advance(1200);
      m.view.show('seat', 'S1-A-5');
      await m.advance(1600);
      for (let k = 0; k < 2 + out; k += 1) {
        m.view.zoom(-1);
        await m.advance(400);
      }
    };
    const moves: [string, () => unknown][] = [
      ['the key -', () => key(m.view, '-')],
      ['the key +', () => key(m.view, '+')],
      ['a step out by the button', () => m.view.zoom(-1)],
      ['a step in by the button', () => m.view.zoom(1)],
      ['the left arrow', () => key(m.view, 'ArrowLeft')],
      ['another seat', () => m.view.show('seat', 'S2-E-5')],
      ['the whole venue', () => m.view.show('overview')],
      ['Home', () => key(m.view, 'Home')],
    ];
    const flights: [string, number, () => void][] = [
      ['a step out', 0, () => m.view.zoom(-1)],
      ['a step in', 2, () => m.view.zoom(1)],
      ['a flight to another seat', 0, () => m.view.show('seat', 'S1-C-5')],
    ];
    let cases = 0;
    for (const [flown, out, go] of flights) {
      for (const [what, then] of moves) {
        await at(out);
        go();
        await m.advance(100);
        const [eye, way, fov] = drawnPose();
        // The flight drew frames up to here, and moved between the last two.
        expect(drawnPose(1)[0].distanceTo(eye), `${flown}, then ${what}`).toBeGreaterThan(1e-3);
        const before = m.gl.drawn.length;
        then();
        await m.advance(16);
        expect(m.gl.drawn.length, `${flown}, then ${what}`).toBe(before + 1);
        const [next, nextWay, nextFov] = drawnPose();
        expect(next.distanceTo(eye), `${flown}, then ${what}: the eye of the first frame after it`).toBeLessThan(1e-9);
        // A turn turns the camera at once, about its eye; every other move flies from the way it looked.
        if (what !== 'the left arrow') {
          expect(nextWay.angleTo(way), `${flown}, then ${what}: the way the first frame looks`).toBeLessThan(1e-6);
          expect(nextFov, `${flown}, then ${what}: the first frame's field of view`).toBeCloseTo(fov, 9);
        }
        await m.advance(2000);
        cases += 1;
      }
    }
    expect(cases).toBe(24);
  });

  it('a zoom step that stops a flight from the whole venue to a seat flies the rest of the way for as long as that flight had left, and no frame of it moves farther than 1.1 times the farthest of that flight flown alone: the plus key 100 ms in, on theatre-50 to Stalls Row C Seat 5 and on the arena to Section 121 Row 8 Seat 11', async () => {
    for (const [chart, id, preset, size] of [
      [THEATRE, 'S1-C-5', 'desktop', [758, 662]],
      [generateArena(), 'S121-R8-11', 'phone', [390, 600]],
    ] as const) {
      const m = await mounted(chart, { preset, size, run: 6000 });
      ended.push(() => m.view.dispose());
      /** How far each frame's eye is from the one before, from the frame before the flight on, the plus key pressed 100 ms in where `step`. */
      const steps = async (step: boolean): Promise<number[]> => {
        m.view.show('overview');
        await m.advance(1500);
        const from = m.gl.drawn.length - 1;
        m.view.show('seat', id);
        if (step) {
          await m.advance(100);
          key(m.view, '+');
        }
        await m.advance(2000);
        const eyes = m.gl.drawn.slice(from).map((frame) => frame.eye);
        return eyes.slice(1).map((eye, k) => eye.distanceTo(eyes[k] as Vector3));
      };
      const alone = Math.max(...(await steps(false)));
      const stepped = await steps(true);
      expect(Math.max(...stepped), `${id}: the farthest frame, where the flight alone moved at most ${alone.toFixed(2)} m`).toBeLessThan(1.1 * alone);
      // It flew on for the 1,300 ms that flight had left, not a step's 260.
      expect(stepped.filter((one) => one > 0).length, id).toBeGreaterThan(FLIGHT_MS.toSeat / 16 - 4);
      m.view.dispose();
    }
  });

  it('the intro runs once per page session, and never with a seat held or under reduced motion', async () => {
    const session = async () => {
      vi.resetModules();
      return (await import('./index')).mountVenueView;
    };
    const state = stateOf(THEATRE);
    const fitted = fittedOf(state, 'panel');
    let mount = await session();
    const first = await mounted(THEATRE, { preset: 'panel', state, mount, run: 2000 });
    ended.push(() => first.view.dispose());
    // From 1.15 times the fitted distance and 0.15 rad more azimuth, to the fit, over 600 ms eased out.
    const opening = first.gl.drawn[0];
    if (opening === undefined) throw new Error('no frame');
    const start = orbitPose({ ...fitted, dist: fitted.dist * 1.15, az: fitted.az + 0.15 });
    expectAt(opening.eye, start.eye, 4);
    const t0 = opening.at;
    const dolly = flight(start, orbitPose(fitted), easeOut);
    const flown = first.gl.drawn.filter((one) => one.at < t0 + 600);
    expect(flown.length).toBeGreaterThan(30);
    for (const frame of flown) expectAt(frame.eye, dolly((frame.at - t0) / 600).eye, 4);
    expectAt(first.eye(), orbitPose(fitted).eye);
    expect(first.gl.drawn.filter((one) => one.at >= t0 + 600).length).toBeGreaterThan(0);
    // A second view in the same page opens on the fit.
    const second = await mounted(THEATRE, { preset: 'panel', state, mount });
    ended.push(() => second.view.dispose());
    expectAt(second.gl.drawn[0]?.eye ?? new Vector3(), orbitPose(fitted).eye);

    // In a new page: with a seat held, or where motion is reduced, the first view opens with no dolly.
    for (const options of [{ held: ['S1-C-5'] }, { reduced: true }]) {
      mount = await session();
      const view = await mounted(THEATRE, { preset: 'panel', state, mount, ...options });
      ended.push(() => view.view.dispose());
      expectAt(view.gl.drawn[0]?.eye ?? new Vector3(), orbitPose(fitted).eye);
    }
  });
});
