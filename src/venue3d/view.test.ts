// @vitest-environment jsdom
// The venue's 3D view as the entry mounts it: its keys, its house lights, the
// sections it opens and closes through the store on split and whole charts,
// its disposal, its build in slices, its renderer and its failures.

import { Color, Frustum, MathUtils, Matrix4, PerspectiveCamera, Sphere, Vector3, type HemisphereLight, type Material, type Mesh, type Object3D, type Texture } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseChartBytes, type Chart } from '../format/index';
import type { PickerState } from '../picker/index';
import { rig, sample } from '../picker/rig.test';
import { generateArena } from '../samples/arena';
import { lookEye, orbitPose, seatLook } from './camera';
import { chairLod, triangles } from './chair';
import { FLIGHT_MS } from './flight';
import type { VenueGeometry } from './geometry';
import { PICTURE_DRAWS, gpu, lastRenderer } from './gl-rig.test';
import { mountVenueView } from './index';
import { COLOURS, expectColour, frontAndBack, house, instanceSeats, named, seatOf, stateOf } from './scene-rig.test';
import { resolveHeights } from './heights';
import { TRIANGLE_CAP } from './scene';
import { INSETS, T0, WORDS, drag, expectAt, fittedOf, geometryOf, instancesOf, key, mounted, pointer, shownLabels, type Mounted } from './view-rig.test';
import { sampleSteps } from './view';

vi.mock('three', async (importOriginal) => {
  const three = await importOriginal<typeof import('three')>();
  return { ...three, WebGLRenderer: (await import('./gl-rig.test')).fakeRenderers(three) };
});

const THEATRE = sample('theatre-50');
const BALCONY = sample('balcony-2-levels');
const ARENA = generateArena();
const ended: (() => void)[] = [];

afterEach(() => {
  for (const end of ended.splice(0)) end();
  Object.assign(gpu, { polls: 0, never: false });
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** A state of a split chart of which no section is read, or only those named. */
function split(chart: Parameters<typeof stateOf>[0], read: readonly string[] = [], level?: string): PickerState {
  const whole = stateOf(chart);
  const sections: PickerState['sections'] = {};
  const taken: PickerState['taken'] = {};
  for (const id of read) {
    sections[id] = whole.sections[id];
    taken[id] = new Set();
  }
  return { ...whole, sections, taken, level: level ?? whole.level };
}

const sorted = (ids: readonly string[]): string[] => [...ids].sort();

/**
 * One level of sections of straight rows before a stage `stage` cm wide each way from the middle, each `[id, its first
 * row's y in cm, rows, seats in a row, its own elevation in cm]`: the seats 55 cm apart about the middle, the rows 90 cm
 * apart (`<id>-<row>-<seat>`).
 */
function rowsChart(sections: readonly (readonly [string, number, number, number, number?])[], stage = 1200): Chart {
  const json = {
    schemaVersion: 1,
    name: 'Rows',
    units: 'cm',
    categories: [{ id: 'A', name: 'A', color: '#1F6FEB' }],
    levels: [
      {
        id: 'main',
        name: 'Main',
        shapes: [{ kind: 'stage', points: [[-stage, -650], [stage, -650], [stage, -50], [-stage, -50]] }],
        sections: sections.map(([id, y, rows, seats, elevation]) => ({
          id,
          name: id,
          defaultCategory: 'A',
          ...(elevation === undefined ? {} : { ext: { elevation } }),
          rows: Array.from({ length: rows }, (_, r) => ({
            id: `${id}-${r + 1}`,
            label: String(r + 1),
            seats: Array.from({ length: seats }, (_, s) => ({ id: `${id}-${r + 1}-${s + 1}`, label: String(s + 1), x: Math.round((s - (seats - 1) / 2) * 55), y: y + r * 90, rank: 1, flags: [] })),
          })),
        })),
      },
    ],
  };
  const read = parseChartBytes(new TextEncoder().encode(JSON.stringify(json)));
  if (read.chart === null) throw new Error('the rows are not a valid chart');
  return read.chart;
}

/**
 * The chairs with a point in the picture of the last frame drawn that it does not draw (their mesh or a parent of it
 * hidden, or not among its instances), but `own`'s and the wheelchair spaces': the middle and the corners of a chair's
 * pan and the top of its back, as the scene makes it.
 */
function undrawn(m: Mounted, g: VenueGeometry, own: string | null): string[] {
  const camera = m.camera();
  const frustum = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  const shown = (mesh: Object3D): boolean => mesh.visible && (mesh.parent === null || shown(mesh.parent));
  const drawn = new Set(named(m.scene(), 'chairs:').filter(shown).flatMap((mesh) => instanceSeats(mesh, g).map((seat) => seat.id)));
  return g.seats
    .filter((seat) => {
      if (seat.id === own || seat.flags.includes('wheelchair') || drawn.has(seat.id)) return false;
      const [fx, fz] = seat.facing;
      const at = (ahead: number, side: number, up: number): Vector3 => new Vector3(seat.x + fx * ahead - fz * side, seat.floor + up, seat.z + fz * ahead + fx * side);
      return [at(0, 0, 0.45), at(0.2, 0.22, 0.45), at(0.2, -0.22, 0.45), at(-0.2, 0.22, 0.45), at(-0.2, -0.22, 0.45), at(-0.3, 0.22, 1), at(-0.3, -0.22, 1), at(-0.3, 0, 0.8)].some((point) => frustum.containsPoint(point));
    })
    .map((seat) => seat.id);
}

/**
 * The clock the view reads, as a device's: the fake timers bring a frame every 16 ms, and each takes `speed` times
 * that by this clock (at 3, frames of 48 ms: a device too slow for either tier). A new speed goes on from the time of
 * now. Installed on the fake timers, after the first view of a test has set them.
 */
function deviceClock(): { speed(next: number): void; restore(): void } {
  const fake = performance.now.bind(performance);
  let [base, from, times] = [fake(), fake(), 1];
  const spy = vi.spyOn(performance, 'now').mockImplementation(() => base + times * (fake() - from));
  return {
    speed(next) {
      base += times * (fake() - from);
      from = fake();
      times = next;
    },
    restore: () => spy.mockRestore(),
  };
}

/** A drag on a view's canvas with a move every frame, 16 ms apart, until `until` says so or `most` moves; answers how many moves it made. */
async function dragEachFrame(m: Mounted, until: () => boolean, most = 400, pointerType = 'mouse'): Promise<number> {
  let x = 200;
  pointer(m.canvas, 'pointerdown', 9, x, 150, { pointerType });
  let moves = 0;
  for (; !until() && moves < most; moves += 1) {
    x += moves === 0 ? 10 : Math.floor(moves / 50) % 2 === 0 ? 2 : -2;
    pointer(m.canvas, 'pointermove', 9, x, 150, { pointerType });
    await m.advance(16);
  }
  pointer(m.canvas, 'pointerup', 9, x, 150, { pointerType });
  return moves;
}

/** The places a view has open now: opened more often than closed. */
const openNow = (m: Mounted): string[] => [...new Set(m.opened)].filter((id) => m.opened.filter((one) => one === id).length > m.closed.filter((one) => one === id).length);

/**
 * For each section of a state, how far into a camera's picture its rows come, as the largest of a point's distances
 * across and up from the middle, a half of the picture being 1, counting only the points (each point of a row's
 * tread, at the tread and 1.02 m over it, at a chair's top) where its seats are drawn `least` px apart or more. Its
 * seats' distance apart is its rows' length over their gaps, from the chart's index.
 */
function reach(state: PickerState, camera: PerspectiveCamera, height: number, least: number): Map<string, number> {
  const g = geometryOf(state);
  const metres = resolveHeights(state).metresPerUnit;
  const apart = new Map<string, number>();
  for (const level of state.index?.levels ?? []) {
    for (const section of level.sections ?? []) {
      const length = section.rows.reduce((sum, row) => sum + Math.hypot(row.span[4] - row.span[0], row.span[5] - row.span[1]), 0);
      const gaps = section.rows.reduce((sum, row) => sum + Math.max(0, row.seatCount - 1), 0);
      apart.set(section.id, (length / gaps) * metres);
    }
  }
  const lens = height / 2 / Math.tan(MathUtils.degToRad(camera.fov) / 2);
  const found = new Map<string, number>();
  for (const tread of g.treads) {
    for (let k = 0; k + 1 < tread.path.length; k += 2) {
      for (const up of [0, 1.02]) {
        const at = new Vector3(tread.path[k], tread.top + up, tread.path[k + 1]).applyMatrix4(camera.matrixWorldInverse);
        if (((apart.get(tread.placeId) ?? 0) * lens) / -at.z < least) continue;
        at.applyMatrix4(camera.projectionMatrix);
        found.set(tread.placeId, Math.min(found.get(tread.placeId) ?? Infinity, Math.max(Math.abs(at.x), Math.abs(at.y))));
      }
    }
  }
  return found;
}

describe('the view', () => {
  it('keyboard: arrows turn 5° (pitch 4°), + and − zoom one step, Home flies to the whole venue, Escape leaves the seat view and prevents the default', async () => {
    const state = stateOf(THEATRE);
    const fitted = fittedOf(state, 'panel');
    const m = await mounted(THEATRE, { preset: 'panel', state });
    ended.push(() => m.view.dispose());
    expect(m.view.element.tabIndex).toBe(0);
    const [turn, tilt] = [MathUtils.degToRad(5), MathUtils.degToRad(4)];
    expect(key(m.view, 'ArrowLeft')).toBe(true);
    expect(key(m.view, 'ArrowUp')).toBe(true);
    await m.advance(50);
    expect(m.view.inspect().yaw).toBeCloseTo(fitted.az - turn, 9);
    expect(m.view.inspect().pitch).toBeCloseTo(fitted.polar - tilt, 9);
    expect(key(m.view, 'ArrowRight')).toBe(true);
    expect(key(m.view, 'ArrowDown')).toBe(true);
    await m.advance(50);
    expect([m.view.inspect().yaw, m.view.inspect().pitch].map((value) => Number(value.toFixed(9)))).toEqual([fitted.az, fitted.polar]);
    expect(key(m.view, '+')).toBe(true);
    await m.advance(300);
    expect(m.eye().distanceTo(fitted.at)).toBeCloseTo(fitted.dist / 1.35, 6);
    expect(key(m.view, '-')).toBe(true);
    await m.advance(300);
    expect(m.eye().distanceTo(fitted.at)).toBeCloseTo(fitted.dist, 6);
    // A key the view has no use for is left to the page.
    expect(key(m.view, 'a')).toBe(false);
    // The buyer moved the camera; Home flies back to the fitted whole venue.
    key(m.view, 'ArrowLeft');
    await m.advance(50);
    expect(m.heard.cameras[m.heard.cameras.length - 1]).toEqual({ mode: 'overview', moved: true });
    expect(key(m.view, 'Home')).toBe(true);
    await m.advance(1000);
    expectAt(m.eye(), orbitPose(fitted).eye);
    expect(m.heard.cameras[m.heard.cameras.length - 1]).toEqual({ mode: 'overview', moved: false });
    // In the view from a seat: the arrows turn and tilt it, + and − narrow and widen it a step.
    m.view.show('seat', 'S1-C-5');
    await m.advance(1600);
    const look = m.view.inspect();
    key(m.view, 'ArrowLeft');
    key(m.view, 'ArrowUp');
    await m.advance(50);
    expect(m.view.inspect().yaw).toBeCloseTo(look.yaw + turn, 9);
    expect(m.view.inspect().pitch).toBeCloseTo(look.pitch + tilt, 9);
    key(m.view, '+');
    await m.advance(300);
    expect(m.camera().fov).toBeCloseTo(look.fovDeg / 1.35, 9);
    key(m.view, '-');
    await m.advance(300);
    expect(m.camera().fov).toBeCloseTo(look.fovDeg, 9);
    // The Escape key leaves it, and is taken, so that the host's own handler of the key stays where it is.
    expect(key(m.view, 'Escape')).toBe(true);
    await m.advance(1200);
    expect(m.view.inspect().mode).toBe('overview');
    expect(key(m.view, 'Escape')).toBe(false);
    // Home from the view from a seat flies to the whole venue too.
    m.view.show('seat', 'S1-C-5');
    await m.advance(1600);
    expect(key(m.view, 'Home')).toBe(true);
    await m.advance(1200);
    expect(m.view.inspect().mode).toBe('overview');
    expectAt(m.eye(), orbitPose(fitted).eye);
  });

  it("a key pressed with Ctrl, Cmd or Alt is the page's: it is not taken and moves nothing, over the whole venue and from a seat; Shift's + still zooms", async () => {
    const m = await mounted(THEATRE, { preset: 'panel' });
    ended.push(() => m.view.dispose());
    const press = (init: KeyboardEventInit): boolean => {
      const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
      m.view.element.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const chords: KeyboardEventInit[] = [
      { key: '=', ctrlKey: true },
      { key: '-', ctrlKey: true },
      { key: '+', ctrlKey: true, shiftKey: true },
      { key: '=', metaKey: true },
      { key: '-', metaKey: true },
      { key: 'ArrowLeft', altKey: true },
      { key: 'ArrowRight', metaKey: true },
      { key: 'ArrowUp', ctrlKey: true },
      { key: 'Home', metaKey: true },
      { key: 'Escape', altKey: true },
    ];
    for (const place of ['overview', 'seat'] as const) {
      if (place === 'seat') {
        m.view.show('seat', 'S1-C-5');
        await m.advance(1600);
      }
      const [eye, fov, looked] = [m.eye().clone(), m.camera().fov, m.view.inspect()];
      for (const chord of chords) expect([chord, press(chord)]).toEqual([chord, false]);
      await m.advance(1300);
      expectAt(m.eye(), eye);
      expect([m.camera().fov, m.view.inspect().mode, m.view.inspect().yaw, m.view.inspect().pitch]).toEqual([fov, place, looked.yaw, looked.pitch]);
    }
    expect(press({ key: '+', shiftKey: true })).toBe(true);
    await m.advance(300);
    expect(m.camera().fov).toBeLessThan(m.view.inspect().fovDeg * 1.35 - 1);
  });

  it('onReady comes once, after the first frame, however many follow; a hidden tab draws nothing, and the view draws again once the tab is shown', async () => {
    const m = await mounted(THEATRE, { preset: 'panel' });
    ended.push(() => m.view.dispose());
    expect(m.heard.ready).toEqual([1]);
    m.view.show('seat', 'S1-C-5');
    await m.advance(1600);
    drag(m.canvas, 40, 0);
    await m.advance(200);
    expect(m.gl.drawn.length).toBeGreaterThan(20);
    expect(m.heard.ready).toEqual([1]);
    const hidden = vi.spyOn(Document.prototype, 'hidden', 'get').mockReturnValue(true);
    const drawn = m.gl.drawn.length;
    drag(m.canvas, 40, 0);
    m.view.show('overview');
    await m.advance(2000);
    expect(m.gl.drawn.length).toBe(drawn);
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    await m.advance(50);
    expect(m.gl.drawn.length).toBeGreaterThan(drawn);
  });

  it("over the whole venue, a state handed over draws a frame only where something a label says comes from changed: none for the hold's clock (the time left, busy), one for what is free, the map or a question of the host's; none in the view from a seat", async () => {
    const held = ['S1-C-5'];
    const m = await mounted(THEATRE, { preset: 'panel', reduced: true, held });
    ended.push(() => m.view.dispose());
    const frames = (): number => m.view.inspect().frames;
    // Where motion is reduced the held seat's ring does not pulse: idle, the view draws nothing.
    await m.advance(1000);
    const idle = frames();
    await m.advance(2000);
    expect(frames()).toBe(idle);
    // The hold's clock: a state a second, each with only the time left and busy changed.
    const base: PickerState = { ...m.state(), remainingSeconds: 300, busy: false };
    for (const [remainingSeconds, busy] of [
      [300, false],
      [299, true],
      [298, false],
      [297, false],
    ] as const) {
      m.update({ ...base, remainingSeconds, busy }, held);
      await m.advance(1000);
    }
    expect(frames()).toBe(idle);
    // What a caption says is free: one frame.
    m.update({ ...base, remainingSeconds: 296, free: { S1: { standard: 4 } } }, held);
    await m.advance(1000);
    expect(frames()).toBe(idle + 1);
    const free = m.state().free;
    // The map, whose overlay sells S2 in another band (no band is highlighted, so no chair changes), and a question of
    // the host's about a seat (the tooltip leaves out the seat's state while it is open): one frame each.
    const map = { state: 'on_sale', chartHash: '', chartPath: '/chart.json', categories: {}, rules: { holdSeconds: 600, maxSeatsPerOrder: 10 }, overlay: { sections: { S2: 'C' } } } as unknown as PickerState['map'];
    m.update({ ...base, free, map }, held);
    await m.advance(1000);
    expect(frames()).toBe(idle + 2);
    m.update({ ...base, free, map, awaitingHost: { kind: 'seat', seatId: 'S1-C-6', flags: [], rule: 'reserved' } }, held);
    await m.advance(1000);
    expect(frames()).toBe(idle + 3);
    // From a seat no label is shown: what is free draws nothing there.
    m.view.show('seat', 'S1-C-5');
    await m.advance(1000);
    expect(m.view.inspect().mode).toBe('seat');
    const seated = frames();
    m.update({ ...m.state(), free: { S1: { standard: 3 } } }, held);
    await m.advance(1000);
    expect(frames()).toBe(seated);
  });

  it('the house lights fall to 35% in the seat view and come back on the way out, and a move that stops either flight takes them on from where they are, to where it went', async () => {
    const m = await mounted(THEATRE, { preset: 'panel' });
    ended.push(() => m.view.dispose());
    const ambient = (): number => (m.scene().getObjectByProperty('type', 'HemisphereLight') as HemisphereLight).intensity;
    const full = ambient();
    expect(full).toBeGreaterThan(0);
    m.view.show('seat', 'S1-C-5');
    await m.advance(700);
    expect(ambient()).toBeLessThan(full);
    expect(ambient()).toBeGreaterThan(full * 0.35);
    await m.advance(900);
    expect(ambient()).toBeCloseTo(full * 0.35, 9);
    m.view.show('overview');
    await m.advance(550);
    expect(ambient()).toBeGreaterThan(full * 0.35);
    expect(ambient()).toBeLessThan(full);
    await m.advance(700);
    expect(ambient()).toBeCloseTo(full, 9);
    // A step out 700 ms into the flight to the seat, and the whole venue asked for 550 ms into the flight back: from the
    // share drawn last, with no jump, to the flight's own.
    for (const [go, stop, share] of [
      [() => m.view.show('seat', 'S1-C-5'), () => m.view.zoom(-1), 0.35],
      [() => m.view.show('overview'), () => m.view.show('seat', 'S2-E-5'), 0.35],
    ] as const) {
      go();
      await m.advance(550);
      const drawn = ambient();
      expect(drawn).toBeGreaterThan(full * 0.35 + 1e-3);
      expect(drawn).toBeLessThan(full - 1e-3);
      stop();
      await m.advance(16);
      expect(ambient()).toBeCloseTo(drawn, 9);
      await m.advance(1600);
      expect(ambient()).toBeCloseTo(full * share, 9);
    }
    // Where motion is reduced, they fall at once.
    const cut = await mounted(THEATRE, { preset: 'panel', reduced: true, keepTimers: true });
    ended.push(() => cut.view.dispose());
    cut.view.show('seat', 'S1-C-5');
    await cut.advance(17);
    expect((cut.scene().getObjectByProperty('type', 'HemisphereLight') as HemisphereLight).intensity).toBeCloseTo(full * 0.35, 9);
  });

  it("a split chart's section opens once its projected pitch reaches DOTS_FROM_PX in the frustum and closes when hidden", async () => {
    // The theatre, split, nothing read: both sections are in the picture over the whole venue, and open.
    const m = await mounted(THEATRE, { preset: 'desktop', state: split(THEATRE) });
    ended.push(() => m.view.dispose());
    expect(sorted(m.opened)).toEqual(['S1', 'S2']);
    expect(m.closed).toEqual([]);
    // The store reads the Stalls: the venue is built again with its seats, and its chairs drawn.
    m.update(split(THEATRE, ['S1']));
    await m.advance(500);
    expect(instancesOf(m.scene(), 'chairs:') + instancesOf(m.scene(), 'tiles:')).toBe(30);
    // From the front row, the Circle is behind the eye: closed.
    m.view.show('seat', 'S1-A-5');
    await m.advance(1600);
    expect(m.closed).toContain('S2');
    // Back over the whole venue it opens again; an inactive view closes all it has open.
    m.view.show('overview');
    await m.advance(1300);
    expect(m.opened.filter((id) => id === 'S2')).toHaveLength(2);
    const open = ['S1', 'S2'].filter((id) => m.opened.filter((one) => one === id).length > m.closed.filter((one) => one === id).length);
    expect(open).toContain('S2');
    const closedBefore = m.closed.length;
    m.view.setActive(false);
    expect(sorted(m.closed.slice(closedBefore))).toEqual(open);

    // Two levels, split: the balcony's sections open only while its level is shown, and close when it is hidden, at
    // once, with the chart as it was (the store keeps its index when the level changes) and the camera still.
    const stalls = split(BALCONY, [], 'stalls');
    const b = await mounted(BALCONY, { preset: 'desktop', state: stalls });
    ended.push(() => b.view.dispose());
    expect(sorted(b.opened)).toEqual(['SL', 'SR']);
    b.update({ ...stalls, level: 'balcony' });
    expect(sorted(b.opened)).toEqual(['BL', 'BR', 'SL', 'SR']);
    b.update({ ...stalls, level: 'stalls' });
    expect(sorted(b.closed)).toEqual(['BL', 'BR']);
    await b.advance(400);
    expect(sorted(openNow(b))).toEqual(['SL', 'SR']);

    // The arena from afar: a section opens only where its seats are drawn 4 px apart or more, in the picture; one
    // that was open stays open while some row of it is near the picture, within half its size again, and drawn
    // 3.6 px apart or more.
    const arena = await mounted(ARENA, { preset: 'panel', state: split(ARENA), run: 3000 });
    ended.push(() => arena.view.dispose());
    expect(arena.opened).toEqual([]);
    for (let k = 0; k < 4; k += 1) arena.canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -400, clientX: 200, clientY: 230, bubbles: true, cancelable: true }));
    await arena.advance(400);
    const inPicture = (least: number, within: number): string[] => [...reach(arena.state(), arena.camera(), 300, least)].filter(([, off]) => off <= within).map(([id]) => id);
    expect(inPicture(4, 1).length).toBeGreaterThan(0);
    expect(sorted(openNow(arena))).toEqual(sorted(inPicture(4, 1)));
    // Moved a little aside and back: those still in the picture 4 px apart are open, and of those that were, those near
    // it 3.6 px apart are kept; among them some just past its edge and some just under 4 px apart.
    let before = openNow(arena);
    drag(arena.canvas, 120, 0, { shiftKey: true });
    arena.canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: Math.log(1.05) / 0.0015, clientX: 200, clientY: 150, bubbles: true, cancelable: true }));
    await arena.advance(400);
    const kept = before.filter((id) => inPicture(3.6, 1.5).includes(id) && !inPicture(4, 1).includes(id));
    expect(kept.filter((id) => !inPicture(3.6, 1).includes(id)).length).toBeGreaterThan(0);
    expect(kept.filter((id) => inPicture(3.6, 1).includes(id)).length).toBeGreaterThan(0);
    expect(sorted(openNow(arena))).toEqual(sorted([...new Set([...inPicture(4, 1), ...kept])]));
    // Farther out: those near the picture but drawn closer than 3.6 px are closed.
    before = openNow(arena);
    arena.canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: Math.log(1.25) / 0.0015, clientX: 200, clientY: 150, bubbles: true, cancelable: true }));
    await arena.advance(400);
    expect(before.filter((id) => inPicture(0, 1.5).includes(id) && !inPicture(3.6, 1.5).includes(id)).length).toBeGreaterThan(0);
    const still = before.filter((id) => inPicture(3.6, 1.5).includes(id) && !inPicture(4, 1).includes(id));
    expect(sorted(openNow(arena))).toEqual(sorted([...new Set([...inPicture(4, 1), ...still])]));
  });

  it('on a whole chart with the 3D view shown alone, the sections it sees get taken entries and are drawn as chairs, not plates', async () => {
    const r = await rig({ chart: THEATRE });
    expect(Object.keys(r.state().taken)).toEqual([]);
    const m = await mounted(THEATRE, {
      store: r.store,
      state: r.state(),
      keepTimers: true,
      first: (view) => {
        ended.push(r.store.subscribe(() => view.update(r.state(), new Set())));
      },
    });
    ended.push(() => m.view.dispose());
    ended.push(() => r.store.stop());
    expect(sorted(Object.keys(r.state().taken))).toEqual(['S1', 'S2']);
    // Every seat of both is a chair, or the wheelchair space's tile; none is a plate.
    expect(instancesOf(m.scene(), 'chairs:')).toBe(49);
    expect(instancesOf(m.scene(), 'tiles:')).toBe(1);
    expect(instancesOf(m.scene(), 'plates:')).toBe(0);

    // The view from a seat of the Stalls: the camera looks level at the stage, over every floor of the house, and the
    // Stalls, the buyer's own place, keep their taken entry, looking ahead, down at the rows before the seat, up (where
    // none of their chairs is in the picture) and to either side; their seats are chairs (the seat itself, under the
    // camera, is not drawn). A seat of a place with no entry is a plate, and only such a seat.
    const seatsOf = (placeId: string): number => (THEATRE.levels[0]?.sections ?? []).filter((section) => section.id === placeId).reduce((sum, section) => sum + section.rows.reduce((one, row) => one + row.seats.length, 0), 0);
    const drawnAsRead = (): void => {
      const read = Object.keys(r.state().taken);
      expect(read).toContain('S1');
      const unread = ['S1', 'S2'].filter((id) => !read.includes(id)).reduce((sum, id) => sum + seatsOf(id), 0);
      expect(instancesOf(m.scene(), 'plates:')).toBe(unread);
      expect(instancesOf(m.scene(), 'chairs:') + instancesOf(m.scene(), 'tiles:')).toBe(50 - unread - 1);
    };
    m.view.show('seat', 'S1-C-5');
    await m.advance(2000);
    expect(m.view.inspect().mode).toBe('seat');
    drawnAsRead();
    for (const [dx, dy] of [
      [0, -800],
      [0, 4000],
      [4000, 0],
      [-8000, 0],
    ] as const) {
      drag(m.canvas, dx, dy);
      await m.advance(1000);
      drawnAsRead();
      // Looking straight up, no point of the Stalls, at its floor or its chairs' tops, is in the picture or near it,
      // where its seats are drawn 3.6 px apart or more: they are open for being near the eye.
      if (dy > 0) expect(reach(r.state(), m.camera(), 800, 3.6).get('S1') ?? Infinity).toBeGreaterThan(1.5);
    }
    m.view.show('overview');
    await m.advance(2000);
    expect(sorted(Object.keys(r.state().taken))).toEqual(['S1', 'S2']);
    expect(instancesOf(m.scene(), 'plates:')).toBe(0);
  });

  it('on a whole chart of two levels with the 3D view shown alone, the level the store shows is opened and drawn as chairs as soon as it is shown, and closed when it is hidden', async () => {
    const r = await rig({ chart: BALCONY });
    const m = await mounted(BALCONY, {
      store: r.store,
      state: r.state(),
      keepTimers: true,
      first: (view) => {
        ended.push(r.store.subscribe(() => view.update(r.state(), new Set())));
      },
    });
    ended.push(() => m.view.dispose());
    ended.push(() => r.store.stop());
    expect(r.state().level).toBe('stalls');
    expect(sorted(Object.keys(r.state().taken))).toEqual(['SL', 'SR']);
    r.store.setLevel('balcony');
    await m.advance(1000);
    expect(sorted(Object.keys(r.state().taken))).toEqual(['BL', 'BR', 'SL', 'SR']);
    expect(instancesOf(m.scene(), 'plates:')).toBe(0);
    expect(instancesOf(m.scene(), 'chairs:') + instancesOf(m.scene(), 'tiles:')).toBe(48);
    r.store.setLevel('stalls');
    await m.advance(1000);
    expect(sorted(Object.keys(r.state().taken))).toEqual(['SL', 'SR']);
  });

  it('an inactive view, and a view disposed, close every place they have open, in the middle of a flight too', async () => {
    const m = await mounted(THEATRE, { preset: 'desktop', state: split(THEATRE) });
    ended.push(() => m.view.dispose());
    expect(sorted(openNow(m))).toEqual(['S1', 'S2']);
    // A zoom step flies for 260 ms: made inactive 100 ms into it, the view closes both at once, and keeps them closed.
    m.view.zoom(1);
    await m.advance(100);
    m.view.setActive(false);
    expect(openNow(m)).toEqual([]);
    await m.advance(3000);
    expect(openNow(m)).toEqual([]);
    // Active again, the step lands and the places in the picture open again.
    m.view.setActive(true);
    await m.advance(500);
    expect(sorted(openNow(m))).toEqual(['S1', 'S2']);
    // Disposed 100 ms into another step.
    m.view.zoom(-1);
    await m.advance(100);
    m.view.dispose();
    expect(openNow(m)).toEqual([]);
    await m.advance(3000);
    expect(openNow(m)).toEqual([]);
  });

  it('a seat asked for before its section is read is flown to once it is built, unless the whole venue was asked for since; a seat asked for again in flight does not start the flight again', async () => {
    const m = await mounted(THEATRE, { preset: 'panel', state: split(THEATRE) });
    ended.push(() => m.view.dispose());
    m.view.show('seat', 'S1-C-5');
    m.view.show('overview');
    m.update(split(THEATRE, ['S1']));
    await m.advance(2000);
    expect(m.view.inspect().mode).toBe('overview');
    m.view.show('seat', 'S1-C-4');
    m.update(split(THEATRE, ['S1', 'S2']));
    await m.advance(2000);
    expect(m.view.inspect().mode).toBe('seat');
    // Asked again halfway: the flight goes on, and is not landed and begun again.
    m.view.show('overview');
    await m.advance(500);
    m.view.show('overview');
    await m.advance(17);
    expect(m.view.inspect().mode).toBe('seat');
    await m.advance(1000);
    expect(m.view.inspect().mode).toBe('overview');
  });

  it("the view from a seat finds its way back again on the venue built once a section behind it is read: section B, raised 1.5 m on its own, read after Seat 2 of section F's first row stepped back 6 m, the eye flies up to the new way from the frame drawn last, with no jump, and keeps to it on the way in, where it kept the way found before, which went through B's parapet 2.55 m back; with B at its level's floor, the read moves the eye not at all", async () => {
    for (const elevation of [150, undefined]) {
      const chart = frontAndBack(elevation);
      const whole = stateOf(chart);
      const g = geometryOf(whole);
      const look = seatLook(seatOf(g, 'F-1-2'), g, 758, 662, INSETS.desktop);
      const before = seatLook(seatOf(geometryOf(split(chart, ['F'])), 'F-1-2'), geometryOf(split(chart, ['F'])), 758, 662, INSETS.desktop);
      expect(look.backMost).toBe(6);
      const m = await mounted(chart, { preset: 'desktop', size: [758, 662], state: split(chart, ['F']) });
      ended.push(() => m.view.dispose());
      m.view.show('seat', 'F-1-2');
      await m.advance(1600);
      for (let k = 0; k < 6; k += 1) {
        m.view.zoom(-1);
        await m.advance(400);
      }
      // 6 m back on the way found with B unread.
      expectAt(m.eye(), lookEye({ ...before, back: 6 }));
      const from = m.gl.drawn.length;
      m.update(whole);
      await m.advance(3000);
      // On the way found again: 0.28 m higher with B raised, where it is through B's rows; each frame on the way to it
      // no farther than 2 cm from the one before, the first from the last before the build.
      expectAt(m.eye(), lookEye({ ...look, back: 6 }));
      const eyes = m.gl.drawn.slice(from - 1).map((frame) => frame.eye);
      const steps = eyes.slice(1).map((eye, k) => eye.distanceTo(eyes[k] as Vector3));
      expect(Math.max(...steps), `B raised ${elevation ?? 0} cm`).toBeLessThan(elevation === undefined ? 1e-12 : 0.05);
      expect(lookEye({ ...look, back: 6 }).y - lookEye({ ...before, back: 6 }).y).toBeCloseTo(elevation === undefined ? 0 : 0.28, 2);
      // Back in to the seat, a step at a time: every frame on that way.
      for (let k = 0; k < 4; k += 1) {
        m.view.zoom(1);
        for (let at = 0; at < 400; at += 16) {
          await m.advance(16);
          const eye = m.eye();
          const back = (eye.x - look.eye.x) * look.away[0] + (eye.z - look.eye.z) * look.away[1];
          expect(Math.abs(eye.y - lookEye({ ...look, back }).y), `${back.toFixed(2)} m back, B raised ${elevation ?? 0} cm`).toBeLessThan(1e-9);
        }
      }
      expectAt(m.eye(), look.eye);
      m.view.dispose();
    }
    // Built again while a step flies in along the way found before, to Seat 2 of F's second row from 1.5 m back, where
    // the two ways part from the seat on: from the frame drawn last before the build, on a straight line to the seat's
    // eye, never on along the way found before.
    const chart = frontAndBack(150);
    const g = geometryOf(stateOf(chart));
    const m = await mounted(chart, { preset: 'desktop', size: [758, 662], state: split(chart, ['F']) });
    ended.push(() => m.view.dispose());
    m.view.show('seat', 'F-2-2');
    await m.advance(1600);
    for (let k = 0; k < 3; k += 1) {
      m.view.zoom(-1);
      await m.advance(400);
    }
    const old = m.scene();
    m.view.zoom(1);
    await m.advance(64);
    m.update(stateOf(chart));
    await m.advance(600);
    const frames = m.gl.drawn;
    const last = frames.map((frame) => frame.scene).lastIndexOf(old);
    const [from, to] = [frames[last]?.eye ?? new Vector3(), seatLook(seatOf(g, 'F-2-2'), g, 758, 662, INSETS.desktop).eye];
    const after = frames.slice(last + 1).map((frame) => frame.eye);
    expect(after.length).toBeGreaterThan(5);
    expect(from.distanceTo(to)).toBeGreaterThan(0.5);
    for (const eye of after) expect(eye.clone().sub(from).cross(to.clone().sub(from)).length() / to.distanceTo(from), eye.toArray().join(' ')).toBeLessThan(1e-9);
    expectAt(m.eye(), to);
  });

  it("the flight that brings the eye of the view from a seat to its way found again on the venue built once a section is read draws the new venue's chairs by what the eye sees from its first frame, on either tier: on the two sections in a row, the one behind raised 1.5 m, Seat 2 of the front section's first row stepped back 6 m, every chair of the front section is drawn in full detail at each frame of that flight, as it was before the read", async () => {
    const chart = frontAndBack(150);
    const whole = stateOf(chart);
    const g = geometryOf(whole);
    /** The level of detail each chair of the front section is drawn at, by its seat's id. */
    const lods = (): Map<string, number> => {
      const found = new Map<string, number>();
      for (const mesh of named(m.scene(), 'chairs:')) if (mesh.visible) for (const seat of instanceSeats(mesh, g)) if (seat.placeId === 'F') found.set(seat.id, Number(mesh.name.split(':')[2]));
      return found;
    };
    const front = g.seats.filter((seat) => seat.placeId === 'F' && seat.id !== 'F-1-2').map((seat) => seat.id).sort();
    let m: Mounted;
    for (const tier of ['full', 'lite'] as const) {
      m = await mounted(chart, { preset: 'desktop', size: [758, 662], state: split(chart, ['F']), tier });
      ended.push(() => m.view.dispose());
      m.view.show('seat', 'F-1-2');
      await m.advance(1600);
      for (let k = 0; k < 6; k += 1) {
        m.view.zoom(-1);
        await m.advance(400);
      }
      await m.advance(1000);
      expect([...lods()].filter(([, lod]) => lod === 0).map(([id]) => id).sort(), tier).toEqual([...front, 'F-1-2'].sort());
      const old = m.scene();
      const eye = m.eye().clone();
      m.update(whole);
      let frames = 0;
      for (let at = 0; at < 1500; at += 16) {
        await m.advance(16);
        if (m.scene() === old) continue;
        frames += 1;
        expect([...lods()].filter(([, lod]) => lod === 0).map(([id]) => id).sort(), `${tier}, frame ${frames} of the new venue`).toEqual([...front, 'F-1-2'].sort());
      }
      // The flight was one: the eye rose to the new way.
      expect(frames).toBeGreaterThan(15);
      expect(m.eye().y - eye.y).toBeCloseTo(0.28, 2);
      m.view.dispose();
    }
  });

  it("a key pressed while the eye of the view from a seat flies to its way found again on a venue built since leaves no chair in the picture undrawn at any frame, on either tier, and so does a flight to another seat that stops it: on a front section of 41 seats a row and a section behind it raised 1.5 m, read once Seat 21 of the front row stepped back, the left or the right arrow every 16 ms, eight times, after six steps out, and the minus key once, or twice 32 ms apart, after three, four or five", async () => {
    const chart = rowsChart([['F', 200, 4, 41], ['B', 560, 6, 41, 150]]);
    const whole = stateOf(chart);
    const g = geometryOf(whole);
    const cases: [number, string[], number][] = [[6, ['ArrowRight'], 8], [6, ['ArrowLeft'], 8], [6, ['seat'], 1]];
    for (const out of [3, 4, 5]) cases.push([out, ['-'], 1], [out, ['-', '-'], 2]);
    for (const tier of ['full', 'lite'] as const) {
      for (const [out, keys, presses] of cases) {
        const what = `${tier}, ${out} steps out, ${keys.join(' ')} ${presses} times`;
        const m = await mounted(chart, { preset: 'desktop', size: [758, 662], state: split(chart, ['F']), tier });
        ended.push(() => m.view.dispose());
        m.view.show('seat', 'F-1-21');
        await m.advance(1600);
        for (let k = 0; k < out; k += 1) {
          m.view.zoom(-1);
          await m.advance(400);
        }
        await m.advance(1000);
        const old = m.scene();
        m.update(whole);
        for (let k = 0; m.scene() === old && k < 100; k += 1) await m.advance(16);
        // The first key comes at the first frame of the new venue, while the eye flies to the new way, 0.28 m up.
        const eye = m.eye().clone();
        let [pressed, frames] = [0, 0];
        for (let at = 0; at < 900; at += 16) {
          if (pressed < presses && at % (keys[0] === '-' ? 32 : 16) === 0) {
            const name = keys[pressed % keys.length] as string;
            if (name === 'seat') m.view.show('seat', 'F-2-5');
            else key(m.view, name);
            pressed += 1;
          }
          const drawn = m.gl.drawn.length;
          await m.advance(16);
          if (m.gl.drawn.length > drawn) frames += 1;
          expect(undrawn(m, g, keys[0] === 'seat' ? 'F-2-5' : 'F-1-21'), `${what}, ${at + 16} ms after the first`).toEqual([]);
        }
        expect(frames, what).toBeGreaterThan(14);
        if (keys[0] !== 'seat') expect(m.eye().y - eye.y, what).toBeGreaterThan(0.2);
        m.view.dispose();
      }
    }
  });

  it("a second section read while the eye of the view from a seat flies to its way found again after a first draws the new venue's chairs by what the eye sees at each frame, on either tier: on a front section and two behind it, raised 1.5 m and 3.2 m, the nearer read 100 ms before the farther or the farther 30 ms before the nearer, once Seat 2 of the front row or Seat 1 of the third row stepped back 6 m, every chair of the front section is drawn at each frame in full detail or the next, three or more in full detail, where the new venue drew every chair at the least detail until the flight landed", async () => {
    const chart = rowsChart([['F', 200, 3, 3], ['B1', 470, 2, 3, 150], ['B2', 700, 3, 3, 320]], 600);
    const whole = stateOf(chart);
    const g = geometryOf(whole);
    const front = g.seats.filter((seat) => seat.placeId === 'F').map((seat) => seat.id).sort();
    for (const tier of ['full', 'lite'] as const) {
      for (const id of ['F-1-2', 'F-3-1']) {
        for (const [first, wait] of [['B1', 100], ['B2', 30]] as const) {
          const what = `${tier}, ${id}, ${first} read ${wait} ms before the other`;
          const m = await mounted(chart, { preset: 'desktop', size: [758, 662], state: split(chart, ['F']), tier, run: 2000 });
          ended.push(() => m.view.dispose());
          m.view.show('seat', id);
          await m.advance(1800);
          for (let k = 0; k < 6; k += 1) {
            m.view.zoom(-1);
            await m.advance(400);
          }
          const scenes = new Set([m.scene()]);
          m.update(split(chart, ['F', first]));
          for (let at = 0; at < wait + 2000; at += 16) {
            if (at < wait && at + 16 >= wait) m.update(whole);
            await m.advance(16);
            // A frame of the venue, not the room's environment the full tier draws as it builds.
            if (named(m.scene(), 'chairs:').length === 0) continue;
            scenes.add(m.scene());
            const drawnIn = (lod: number): string[] => named(m.scene(), 'chairs:').filter((mesh) => mesh.visible && mesh.name.endsWith(`:${lod}`)).flatMap((mesh) => instanceSeats(mesh, g).map((seat) => seat.id));
            const [fine, plain] = [drawnIn(0), drawnIn(1)];
            expect(front.filter((one) => !fine.includes(one) && !plain.includes(one)), `${what}, ${at + 16} ms after the first read`).toEqual([]);
            expect(front.filter((one) => fine.includes(one)).length, `${what}, ${at + 16} ms after the first read`).toBeGreaterThanOrEqual(3);
          }
          // Both reads built a venue of their own, and the eye flew to the way of the last, stepped back as far.
          expect(scenes.size, what).toBe(3);
          const look = seatLook(seatOf(g, id), g, 758, 662, INSETS.desktop);
          const back = (m.eye().x - look.eye.x) * look.away[0] + (m.eye().z - look.eye.z) * look.away[1];
          expect(back, what).toBeGreaterThan(5.8);
          expect(m.eye().y, what).toBeCloseTo(lookEye({ ...look, back }).y, 6);
          m.view.dispose();
        }
      }
    }
  });

  it("a section read while the camera flies from the whole venue to a seat, from seat to seat, out to the whole venue or in the opening dolly draws the venue built then, from its first frame, by its distance from the frame drawn last and from the eye of the seat the flight goes to, leaving no chair out, and under the tier's cap, on either tier: on two sections of 15 seats behind a stage 6 m wide, the one behind raised 1.5 m and read 100 ms into each flight, no frame of the new venue draws every chair at the least detail or leaves out a chair in its picture; on the house of 3,200, its side blocks read 100 ms into a flight from Seat 20 to Seat 30 of the middle block's 20th row, none either, and each frame draws at most the tier's cap", async () => {
    /** What the scene of the last frame draws, in the picture or not: each mesh shown, by its instances. */
    const drawnTriangles = (m: Mounted): number => {
      let sum = 0;
      m.scene().traverseVisible((object) => {
        if ((object as Mesh).isMesh) sum += triangles((object as Mesh).geometry) * ((object as Partial<{ count: number }>).count ?? 1);
      });
      return sum;
    };
    /** The level of detail each chair of the last frame is drawn at, by its seat's id, but `own`'s. */
    const lodsNow = (m: Mounted, g: VenueGeometry, own: string | null): Map<string, string> =>
      new Map(named(m.scene(), 'chairs:').filter((mesh) => mesh.visible).flatMap((mesh) => instanceSeats(mesh, g).filter((seat) => seat.id !== own).map((seat) => [seat.id, mesh.name.split(':')[2] as string] as const)));
    /**
     * Flies, has `chart` read whole 100 ms into the flight, and holds each frame of the venue built then until the flight
     * lands; with `kept`, each frame of the venue before the read to the sort it had at rest, as no flight that leaves no
     * chair out sorts them as it sets out.
     */
    const read = async (m: Mounted, chart: Chart, g: VenueGeometry, fly: () => void, ms: number, own: string | null, what: string, kept = false): Promise<number> => {
      const old = m.scene();
      const rest = lodsNow(m, g, own);
      fly();
      let [after, frames, most] = [0, 0, 0];
      for (; after < ms + 32; after += 16) {
        if (after === 80) m.update(stateOf(chart));
        const drawn = m.gl.drawn.length;
        await m.advance(16);
        if (m.scene() === old && kept) expect(lodsNow(m, g, own), `${what}, ${after + 16} ms into the flight, before the read`).toEqual(rest);
        if (m.scene() === old || m.gl.drawn.length === drawn || named(m.scene(), 'chairs:').length === 0) continue;
        if (frames === 0) expect(after + 16, `${what}: the new venue's first frame`).toBeLessThanOrEqual(128);
        frames += 1;
        const lods = new Set(named(m.scene(), 'chairs:').filter((mesh) => mesh.visible && mesh.count > 0).map((mesh) => mesh.name.split(':')[2]));
        expect([...lods].sort(), `${what}, ${after + 16} ms into the flight`).not.toEqual(['2']);
        expect(undrawn(m, g, own), `${what}, ${after + 16} ms into the flight`).toEqual([]);
        most = Math.max(most, drawnTriangles(m));
      }
      expect(frames, what).toBeGreaterThan(ms / 16 - 12);
      return most;
    };
    const small = rowsChart([['F', 200, 3, 5], ['B', 470, 3, 5, 150]], 300);
    const g = geometryOf(stateOf(small));
    for (const tier of ['full', 'lite'] as const) {
      const at = async (seat: string | null): Promise<Mounted> => {
        const m = await mounted(small, { preset: 'desktop', size: [758, 662], state: split(small, ['F']), tier, run: 2000 });
        ended.push(() => m.view.dispose());
        if (seat !== null) {
          m.view.show('seat', seat);
          await m.advance(2000);
        }
        return m;
      };
      let m = await at(null);
      await read(m, small, g, () => m.view.show('seat', 'F-2-3'), FLIGHT_MS.toSeat, 'F-2-3', `${tier}, from the whole venue to a seat`, true);
      m = await at('F-2-1');
      await read(m, small, g, () => m.view.show('seat', 'F-3-5'), FLIGHT_MS.seatToSeat, 'F-3-5', `${tier}, from seat to seat`);
      m = await at('F-2-3');
      await read(m, small, g, () => m.view.show('overview'), FLIGHT_MS.toVenue, null, `${tier}, out to the whole venue`);
      // The opening dolly of a new page, the read landing 100 ms into it.
      vi.resetModules();
      const mount = (await import('./index')).mountVenueView;
      m = await mounted(small, { preset: 'desktop', size: [758, 662], state: split(small, ['F']), tier, mount, run: 0, keepTimers: true });
      ended.push(() => m.view.dispose());
      // From its first frame of the venue, not of the room's environment the full tier draws as it builds.
      for (let k = 0; (m.gl.drawn.length === 0 || named(m.scene(), 'chairs:').length === 0) && k < 1000; k += 1) await m.advance(1);
      await read(m, small, g, () => undefined, FLIGHT_MS.intro, null, `${tier}, the opening dolly`);
    }
    const big = house(40, 20, 40, 48, 80);
    const bigG = geometryOf(stateOf(big));
    for (const tier of ['full', 'lite'] as const) {
      const m = await mounted(big, { preset: 'desktop', size: [800, 600], tier, state: split(big, ['C']), run: 4000 });
      ended.push(() => m.view.dispose());
      m.view.show('seat', 'C-20-20');
      await m.advance(2500);
      const most = await read(m, big, bigG, () => m.view.show('seat', 'C-20-30'), FLIGHT_MS.seatToSeat, 'C-20-30', `${tier}, the house of 3,200 from seat to seat`);
      expect(most, tier).toBeLessThanOrEqual(TRIANGLE_CAP[tier]);
      expect(most, tier).toBeGreaterThan(TRIANGLE_CAP[tier] / 2);
    }
  });

  it("a flight that takes over from a flight to a seat stopped on a venue built while it flew sorts the new venue's chairs at its next frame, as the flight it stopped would have, on either tier: on a front section of 41 seats a row and a section behind it raised 1.5 m, only the front read, the flight to Seat 21 of the front row from Seat 10 or from the whole venue, stepped back by the minus key eight times 16 ms apart and the chart read whole 160 ms into it, which flies on to the way back found again, or the right arrow or the minus key pressed once the venue is built again and before the flight's next frame, draws no frame of the new venue with every chair of the front section at the least detail, and leaves no chair in its picture out", async () => {
    const chart = rowsChart([['F', 200, 4, 41], ['B', 560, 6, 41, 150]]);
    const whole = stateOf(chart);
    const g = geometryOf(whole);
    /** Whether the last frame draws every chair of the front section at the least detail. */
    const least = (m: Mounted): boolean => {
      const front = named(m.scene(), 'chairs:').filter((mesh) => mesh.visible).flatMap((mesh) => instanceSeats(mesh, g).filter((seat) => seat.placeId === 'F').map(() => mesh.name.split(':')[2]));
      return front.length > 0 && front.every((lod) => lod === '2');
    };
    /** Mounts the front section alone read, the camera at Seat 10 of its first row or over the whole venue, and flies to Seat 21. */
    const flying = async (tier: 'full' | 'lite', from: string | null): Promise<Mounted> => {
      const m = await mounted(chart, { preset: 'desktop', size: [758, 662], state: split(chart, ['F']), tier, run: 2000 });
      ended.push(() => m.view.dispose());
      if (from !== null) {
        m.view.show('seat', from);
        await m.advance(2000);
      }
      m.view.show('seat', 'F-1-21');
      return m;
    };
    /** Holds each frame of a venue other than `old` for `ms`, `each` called before each frame's 16 ms; answers how many there were. */
    const frames = async (m: Mounted, old: Object3D, ms: number, what: string, each: (at: number) => void = () => undefined): Promise<number> => {
      let count = 0;
      for (let at = 0; at < ms; at += 16) {
        each(at);
        const drawn = m.gl.drawn.length;
        await m.advance(16);
        // A frame of the venue, not of the room's environment the full tier draws as it builds.
        if (m.gl.drawn.length === drawn || m.scene() === old || named(m.scene(), 'chairs:').length === 0) continue;
        count += 1;
        expect(least(m), `${what}, ${at + 16} ms on`).toBe(false);
        expect(undrawn(m, g, 'F-1-21'), `${what}, ${at + 16} ms on`).toEqual([]);
      }
      return count;
    };
    for (const tier of ['full', 'lite'] as const) {
      for (const from of ['F-1-10', null]) {
        const what = `${tier}, from ${from ?? 'the whole venue'}, the minus key eight times`;
        const m = await flying(tier, from);
        const old = m.scene();
        let pressed = 0;
        const count = await frames(m, old, 2400, what, (at) => {
          if (at >= 16 && pressed < 8) pressed += Number(key(m.view, '-'));
          if (at === 160) m.update(whole);
        });
        expect(pressed, what).toBe(8);
        expect(count, what).toBeGreaterThan(15);
        // The eye landed on the way back found again, eight steps back and over the parapet of the section behind.
        expect(m.eye().y, what).toBeGreaterThan(3);
        m.view.dispose();
      }
      for (const [from, name] of [['F-1-10', 'ArrowRight'], [null, 'ArrowRight'], ['F-1-10', '-']] as const) {
        const what = `${tier}, from ${from ?? 'the whole venue'}, ${name} before the next frame`;
        const m = await flying(tier, from);
        await m.advance(160);
        const old = m.scene();
        // The old venue's chairs' material, freed as the venue built again is handed over.
        let handed = false;
        (named(old, 'chairs:')[0]?.material as Material).addEventListener('dispose', () => {
          handed = true;
        });
        m.update(whole);
        for (let k = 0; !handed && k < 500; k += 1) await m.advance(1);
        const at = m.gl.drawn.length;
        key(m.view, name);
        const count = await frames(m, old, 1500, what);
        // The key came between the hand-over and the new venue's first frame.
        expect(handed, what).toBe(true);
        expect(m.gl.drawn.slice(0, at).some((one) => one.scene === m.scene()), what).toBe(false);
        expect(count, what).toBeGreaterThan(15);
        m.view.dispose();
      }
    }
  });

  it("the opening dolly of a page's first build draws each chair at the detail of its distance from the dolly's first eye, from its first frame, on either tier, where it drew every chair at the least detail until it landed: on two sections of 15 seats behind a stage 6 m wide, the one behind raised 1.5 m, both read, in a desktop frame of 800 x 600, each frame of the dolly draws every chair at that detail, none of the 30 at the least detail on the full tier and 15 on the lite tier", async () => {
    const small = rowsChart([['F', 200, 3, 5], ['B', 470, 3, 5, 150]], 300);
    const g = geometryOf(stateOf(small));
    for (const tier of ['full', 'lite'] as const) {
      // A new page, whose first build flies the opening dolly.
      vi.resetModules();
      const mount = (await import('./index')).mountVenueView;
      const m = await mounted(small, { preset: 'desktop', size: [800, 600], tier, mount, run: 0 });
      ended.push(() => m.view.dispose());
      // From its first frame of the venue, not of the room's environment the full tier draws as it builds.
      for (let k = 0; (m.gl.drawn.length === 0 || named(m.scene(), 'chairs:').length === 0) && k < 1000; k += 1) await m.advance(1);
      const eye = m.eye().clone();
      const want = new Map(g.seats.map((seat) => [seat.id, chairLod(Math.hypot(seat.x - eye.x, seat.floor - eye.y, seat.z - eye.z), tier, seat.spacing)]));
      // Each frame of the dolly, which lands 600 ms after its first.
      for (let at = 0; at < FLIGHT_MS.intro - 16; at += 16) {
        const drawn = new Map(named(m.scene(), 'chairs:').filter((mesh) => mesh.visible && mesh.count > 0).flatMap((mesh) => instanceSeats(mesh, g).map((seat) => [seat.id, Number(mesh.name.split(':')[2])] as const)));
        expect(drawn, `${tier}, ${at} ms into the dolly`).toEqual(want);
        expect([...drawn.values()].filter((lod) => lod === 2).length, `${tier}, ${at} ms into the dolly`).toBe(tier === 'full' ? 0 : 15);
        const before = m.gl.drawn.length;
        await m.advance(16);
        expect(m.gl.drawn.length, `${tier}, ${at + 16} ms into the dolly`).toBeGreaterThan(before);
      }
      // The camera flew: the eye moved in from where the dolly set out.
      expect(m.eye().distanceTo(eye), tier).toBeGreaterThan(1);
      m.view.dispose();
    }
  });

  it('dispose frees the scene, then calls renderer.dispose() and forceContextLoss() once', async () => {
    const m = await mounted(THEATRE, { tier: 'full' });
    const log: string[] = [];
    const owned = new Set<{ addEventListener(type: 'dispose', listener: () => void): void }>();
    m.scene().traverse((object: Object3D) => {
      const made = object as Object3D & { geometry?: { addEventListener(type: 'dispose', listener: () => void): void }; material?: Material | Material[] };
      if (made.geometry !== undefined) owned.add(made.geometry);
      for (const material of made.material === undefined ? [] : Array.isArray(made.material) ? made.material : [made.material]) {
        owned.add(material as unknown as { addEventListener(type: 'dispose', listener: () => void): void });
        for (const value of Object.values(material)) if ((value as Texture | null)?.isTexture === true) owned.add(value as Texture);
      }
    });
    expect(owned.size).toBeGreaterThan(20);
    for (const made of owned) made.addEventListener('dispose', () => log.push('scene'));
    const calls = m.gl.calls;
    calls.push = (...items: string[]): number => {
      log.push(...items);
      return Array.prototype.push.apply(calls, items);
    };
    m.view.dispose();
    expect(log.filter((entry) => entry === 'scene').length).toBeGreaterThanOrEqual(owned.size);
    expect(log.slice(log.length - 2)).toEqual(['dispose', 'forceContextLoss']);
    expect(log.indexOf('dispose')).toBe(log.length - 2);
    expect(m.host.contains(m.view.element)).toBe(false);
    // Once: a second dispose does nothing, and the context loss it asked for is no failure.
    m.view.dispose();
    m.canvas.dispatchEvent(new Event('webglcontextlost'));
    expect([...m.gl.calls]).toEqual(['dispose', 'forceContextLoss']);
    expect(m.heard.failures).toEqual([]);
  });

  it('the build runs in slices: mountVenueView returns at once, the scene is built across timer turns of at most 8 ms of work, and onReady comes after the first frame', async () => {
    vi.useFakeTimers({ now: T0 });
    const state = stateOf(ARENA);
    let turn = 0;
    let work = 0;
    const readings: [number, number][] = [];
    // The work clock: every reading of it is a millisecond of work since the last.
    vi.spyOn(performance, 'now').mockImplementation(() => {
      work += 1;
      readings.push([turn, work]);
      return work;
    });
    const ready: number[] = [];
    const host = document.createElement('div');
    document.body.append(host);
    let reads = 0;
    const store = {
      getState: () => {
        reads += 1;
        return state;
      },
      openSection: () => undefined,
      closeSection: () => undefined,
    } as unknown as Parameters<typeof mountVenueView>[1];
    const view = mountVenueView(host, store, {
      tier: 'lite',
      colours: COLOURS,
      words: WORDS,
      reducedMotion: () => true,
      onSeatTap: () => undefined,
      onSeatHover: () => undefined,
      onAreaTap: () => undefined,
      onGroundTap: () => undefined,
      onCamera: () => undefined,
      onFailure: () => undefined,
      onReady: () => ready.push(gl.drawn.length),
    });
    ended.push(() => view.dispose());
    const gl = lastRenderer();
    view.setPlacement({ preset: 'desktop', picking: true, insets: { top: 128, right: 24, bottom: 64, left: 24 } });
    view.update(state, new Set());
    // At once: nothing built, nothing drawn, no work done; and the store is never read.
    expect([gl.drawn.length, ready.length, readings.length, reads]).toEqual([0, 0, 0, 0]);
    while (ready.length === 0 && turn < 20_000) {
      turn += 1;
      await vi.advanceTimersToNextTimerAsync();
    }
    expect([ready, reads]).toEqual([[1], 0]);
    const turns = new Map<number, number[]>();
    for (const [at, value] of readings) turns.set(at, [...(turns.get(at) ?? []), value]);
    const building = [...turns.entries()].filter(([at]) => at < turn);
    expect(building.length).toBeGreaterThan(20);
    for (const [, values] of building) expect(Math.max(...values) - Math.min(...values)).toBeLessThanOrEqual(8);
    // The build's end, which hands the venue to the view, has a turn of its own: it reads the clock once and takes no step.
    expect(building[building.length - 1]?.[1]).toHaveLength(1);
  });

  it("in its thread's work, no step of the build is more than a twentieth of all its steps together: the floors, the chairs, the boxes clicks are cast against, where each place is seen from and the fit of the arena are each made in short steps", async () => {
    // The clock the build is sliced by is the real one, and each step of the build is weighed by the work of this
    // thread, which neither another process nor a pause of the machine's adds to. A step is judged against the work of
    // the same build's steps together, never against a number of milliseconds, so that the speed of the machine the
    // test runs on cancels out: a slower one makes every step slower alike. A first view builds the arena before, so
    // that what is weighed is the work and not the first compilation of its code; and the best of three builds is
    // judged, so that a collection of garbage in one of them is not taken for a long step: a long step is long in each.
    // Where a turn ends is held by the test before, on a clock of work the test hands over.
    vi.useFakeTimers({ now: T0, toNotFake: ['performance', 'hrtime'] });
    const clock = performance.now.bind(performance);
    const work = (): number => {
      const used = process.threadCpuUsage();
      return (used.user + used.system) / 1000;
    };
    // The work done at each reading of the clock the build takes, by the turn it is taken in: two readings in a row in
    // one turn are a step apart.
    let turn = 0;
    const readings: [number, number][] = [];
    vi.spyOn(performance, 'now').mockImplementation(() => {
      readings.push([turn, work()]);
      return clock();
    });
    const state = stateOf(ARENA);
    const store = { openSection: () => undefined, closeSection: () => undefined } as unknown as Parameters<typeof mountVenueView>[1];
    const share = (steps: readonly number[]): number => Math.max(...steps) / steps.reduce((sum, step) => sum + step, 0);
    const within = (steps: readonly number[]): boolean => share(steps) <= 1 / 20;
    const weighed: number[][] = [];
    for (let run = 0; run < 4 && !weighed.some(within); run += 1) {
      const host = document.createElement('div');
      document.body.append(host);
      let ready = false;
      const view = mountVenueView(host, store, {
        tier: 'lite',
        colours: COLOURS,
        words: WORDS,
        reducedMotion: () => true,
        onSeatTap: () => undefined,
        onSeatHover: () => undefined,
        onAreaTap: () => undefined,
        onGroundTap: () => undefined,
        onCamera: () => undefined,
        onFailure: () => undefined,
        onReady: () => {
          ready = true;
        },
      });
      ended.push(() => view.dispose());
      const gl = lastRenderer();
      Object.defineProperty(view.element, 'clientWidth', { configurable: true, get: () => 1280 });
      Object.defineProperty(view.element, 'clientHeight', { configurable: true, get: () => 800 });
      view.setPlacement({ preset: 'desktop', picking: true, insets: { top: 128, right: 24, bottom: 64, left: 24 } });
      view.update(state, new Set());
      readings.length = 0;
      // The turns before the first frame are the build's, the last of them the build's end, which hands the venue to
      // the view.
      let turns = 0;
      for (let k = 0; !ready && k < 20_000; k += 1) {
        const drawn = gl.drawn.length;
        turn = k;
        await vi.advanceTimersToNextTimerAsync();
        if (gl.drawn.length === drawn) turns += 1;
      }
      expect(ready).toBe(true);
      view.dispose();
      const steps = readings.slice(1).flatMap(([at, done], k) => (readings[k]?.[0] === at && at < turns ? [done - (readings[k]?.[1] ?? done)] : []));
      expect(turns).toBeGreaterThan(5);
      expect(steps.length).toBeGreaterThan(100);
      if (run > 0) weighed.push(steps);
    }
    const best = weighed.find(within) ?? weighed[weighed.length - 1] ?? [Infinity];
    expect(share(best)).toBeLessThanOrEqual(1 / 20);
  });

  it('where each place is seen from is laid in steps of 5,000 points of the rows and 5,000 seats', () => {
    const state = stateOf(ARENA);
    const g = geometryOf(state);
    let [expected, laid] = [0, 0];
    for (const tread of g.treads) {
      laid += tread.path.length / 2;
      if (laid >= 5000) [expected, laid] = [expected + 1, 0];
    }
    expected += Math.floor(g.seats.length / 5000);
    const steps = sampleSteps(state, g, resolveHeights(state).metresPerUnit);
    let yields = 0;
    let made = steps.next();
    while (made.done !== true) {
      yields += 1;
      made = steps.next();
    }
    expect(yields).toBe(expected);
    expect(made.value.seats.size).toBe(g.seats.length);
    const points = [...made.value.samples.values()].reduce((sum, one) => sum + one.xyz.length / 3, 0);
    expect(points).toBe(g.treads.reduce((sum, tread) => sum + tread.path.length / 2, 0) + g.seats.filter((seat) => seat.rowId === null).length);
  });

  it('a size and a placement that change while the venue is built are fitted at the end of the build, and one that did not change is not fitted again', async () => {
    vi.useFakeTimers({ now: T0 });
    // The work clock: every reading of it is a millisecond of work since the last, so that the build takes turns.
    let work = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => (work += 1));
    const state = stateOf(THEATRE);
    const store = { openSection: () => undefined, closeSection: () => undefined } as unknown as Parameters<typeof mountVenueView>[1];
    // Each camera a pose is set for at the view's size, as the fit's trials and the view's frames set them (the stage
    // light's shadow sets one of its own size), with a hook into the first.
    const placed: PerspectiveCamera[] = [];
    let onFirst: (() => void) | null = null;
    const offset = PerspectiveCamera.prototype.setViewOffset;
    vi.spyOn(PerspectiveCamera.prototype, 'setViewOffset').mockImplementation(function (this: PerspectiveCamera, ...args: Parameters<typeof offset>) {
      if (args[0] === 1280 && args[1] === 800) {
        placed.push(this);
        const hook = onFirst;
        onFirst = null;
        hook?.();
      }
      return offset.apply(this, args);
    });
    const build = async (change: 'never' | 'after two turns' | 'while fitting'): Promise<{ eye: Vector3; own: number }> => {
      const host = document.createElement('div');
      document.body.append(host);
      const view = mountVenueView(host, store, {
        tier: 'lite',
        colours: COLOURS,
        words: WORDS,
        reducedMotion: () => true,
        onSeatTap: () => undefined,
        onSeatHover: () => undefined,
        onAreaTap: () => undefined,
        onGroundTap: () => undefined,
        onCamera: () => undefined,
        onFailure: () => undefined,
        onReady: () => undefined,
      });
      ended.push(() => view.dispose());
      const gl = lastRenderer();
      let size = [1280, 800];
      Object.defineProperty(view.element, 'clientWidth', { configurable: true, get: () => size[0] });
      Object.defineProperty(view.element, 'clientHeight', { configurable: true, get: () => size[1] });
      const panel = (): void => {
        size = [400, 300];
        view.setPlacement({ preset: 'panel', picking: true, insets: INSETS.panel });
      };
      view.setPlacement({ preset: 'desktop', picking: true, insets: INSETS.desktop });
      placed.length = 0;
      // While fitting: as the build's fit sets its first trial pose, the first pose at the view's size before the venue
      // is built (the view's own camera is placed only once there is a venue).
      if (change === 'while fitting') onFirst = panel;
      view.update(state, new Set());
      await vi.advanceTimersToNextTimerAsync();
      await vi.advanceTimersToNextTimerAsync();
      expect(gl.drawn).toEqual([]);
      if (change === 'after two turns') panel();
      for (let k = 0; gl.drawn.length === 0 && k < 1000; k += 1) await vi.advanceTimersToNextTimerAsync();
      const first = gl.drawn[0];
      if (first === undefined) throw new Error('no frame');
      return { eye: first.eye, own: placed.filter((camera) => camera === first.camera).length };
    };
    const still = await build('never');
    expectAt(still.eye, orbitPose(fittedOf(state, 'desktop')).eye);
    // The view's own camera is placed for the build's end and its first frame, and not for a fit again.
    expect(still.own).toBeLessThanOrEqual(3);
    for (const change of ['after two turns', 'while fitting'] as const) expectAt((await build(change)).eye, orbitPose(fittedOf(state, 'panel')).eye);
  });

  it("the frame watch judges a drag by the device's frames, as it does a flight's: on a device that draws a frame in 48 ms, 60 frames of a drag move the full tier to lite, and 60 more on lite are TOO_SLOW, where motion is reduced too", async () => {
    for (const reduced of [false, true]) {
      // A view in a page that has flown its opening dolly already, so that the first motion is the buyer's drag.
      const warm = await mounted(THEATRE, { preset: 'panel', reduced });
      warm.view.dispose();
      const clock = deviceClock();
      const m = await mounted(THEATRE, { preset: 'panel', reduced, tier: 'full', keepTimers: true });
      ended.push(() => m.view.dispose());
      expect(m.view.inspect().tier).toBe('full');
      clock.speed(3);
      // A move each frame. The first frame of the drag follows a still one; each of the next 60 is a frame time.
      expect(await dragEachFrame(m, () => m.view.inspect().tier === 'lite')).toBe(61);
      expect(m.heard.failures).toEqual([]);
      await m.advance(500);
      expect(await dragEachFrame(m, () => m.heard.failures.length > 0)).toBe(61);
      expect(m.heard.failures).toEqual(['TOO_SLOW']);
      m.view.dispose();
      clock.restore();
    }
  });

  it("on a device that draws a frame every 16 ms, a drag whose moves come 25 to 50 ms apart, by a mouse or a finger, with a pause in it, keeps the full tier: while it lasts the frames come back to back, and the watch times the device's frames, not the pace of the hand", async () => {
    for (const [gap, pointerType] of [[25, 'mouse'], [30, 'mouse'], [34, 'touch'], [45, 'touch'], [50, 'mouse']] as const) {
      const warm = await mounted(THEATRE, { preset: 'panel' });
      warm.view.dispose();
      const clock = deviceClock();
      const m = await mounted(THEATRE, { preset: 'panel', tier: 'full', keepTimers: true });
      ended.push(() => m.view.dispose());
      // Two drags of 62 moves each, `gap` ms apart with a pause of 120 ms in the middle, half a second apart.
      for (let d = 0; d < 2; d += 1) {
        let x = 200;
        pointer(m.canvas, 'pointerdown', 9, x, 150, { pointerType });
        for (let k = 0; k < 62; k += 1) {
          x += k === 0 ? 10 : k % 40 < 20 ? 1 : -1;
          pointer(m.canvas, 'pointermove', 9, x, 150, { pointerType });
          await m.advance(k === 30 ? 120 : gap);
        }
        pointer(m.canvas, 'pointerup', 9, x, 150, { pointerType });
        await m.advance(500);
      }
      expect([gap, pointerType, m.view.inspect().tier, m.heard.failures]).toEqual([gap, pointerType, 'full', []]);
      // The watch judged those frames and kept the full tier: frames of 48 ms change nothing now.
      clock.speed(3);
      expect(await dragEachFrame(m, () => m.view.inspect().tier !== 'full' || m.heard.failures.length > 0, 130, pointerType)).toBe(130);
      expect([m.view.inspect().tier, m.heard.failures]).toEqual(['full', []]);
      m.view.dispose();
      clock.restore();
    }
  });

  it("the frame watch judges a pinch by the device's frames, as a drag: two fingers that spread about a still midpoint move the full tier to lite on a device that draws a frame in 48 ms, and keep it where it draws one every 16 ms and their moves come 45 ms apart", async () => {
    for (const [slow, gap] of [[true, 16], [false, 45]] as const) {
      const warm = await mounted(THEATRE, { preset: 'panel' });
      warm.view.dispose();
      const clock = deviceClock();
      const m = await mounted(THEATRE, { preset: 'panel', tier: 'full', keepTimers: true });
      ended.push(() => m.view.dispose());
      if (slow) clock.speed(3);
      // Each finger moves 1 px out in turn: after each pair of moves the midpoint is where it was, (200, 150).
      pointer(m.canvas, 'pointerdown', 1, 150, 150);
      pointer(m.canvas, 'pointerdown', 2, 250, 150);
      let pairs = 0;
      for (; m.view.inspect().tier === 'full' && pairs < 130; pairs += 1) {
        pointer(m.canvas, 'pointermove', 1, 149 - pairs, 150);
        pointer(m.canvas, 'pointermove', 2, 251 + pairs, 150);
        await m.advance(gap);
      }
      pointer(m.canvas, 'pointerup', 1, 149 - pairs, 150);
      pointer(m.canvas, 'pointerup', 2, 251 + pairs, 150);
      expect([slow, pairs, m.view.inspect().tier, m.heard.failures]).toEqual(slow ? [true, 61, 'lite', []] : [false, 130, 'full', []]);
      if (!slow) {
        // Judged and kept: frames of 48 ms change nothing now.
        await m.advance(500);
        clock.speed(3);
        expect(await dragEachFrame(m, () => m.view.inspect().tier !== 'full', 130)).toBe(130);
      }
      m.view.dispose();
      clock.restore();
    }
  });

  it("the frame watch times a flight's frames: on a device that draws a frame in 48 ms, the flights' first 60 frames move the full tier to lite", async () => {
    const warm = await mounted(THEATRE, { preset: 'panel' });
    warm.view.dispose();
    // The clock the view reads runs three times as fast as the frames come: each frame takes 48 ms by it.
    const fake = performance.now.bind(performance);
    vi.spyOn(performance, 'now').mockImplementation(() => 3 * fake());
    const m = await mounted(THEATRE, { preset: 'panel', tier: 'full', keepTimers: true });
    ended.push(() => m.view.dispose());
    expect(m.view.inspect().tier).toBe('full');
    for (let k = 0; k < 8 && m.view.inspect().tier === 'full'; k += 1) {
      m.view.show(k % 2 === 0 ? 'seat' : 'overview', 'S1-C-5');
      await m.advance(1000);
    }
    expect(m.view.inspect().tier).toBe('lite');
  });

  it('the frame watch takes no turn of a key, no notch of a wheel and no pause between drags for a frame time, and asks for no frame once a drag ends; a fast drag keeps the full tier, and once it is kept nothing more is judged and a drag held still asks for no frame', async () => {
    const warm = await mounted(THEATRE, { preset: 'panel' });
    warm.view.dispose();
    const clock = deviceClock();
    const m = await mounted(THEATRE, { preset: 'panel', tier: 'full', keepTimers: true });
    ended.push(() => m.view.dispose());
    // On a device that draws a frame in 48 ms: no frame of a key's turn or of a wheel's notch is timed, and none asks
    // for the next.
    clock.speed(3);
    for (let k = 0; k < 130; k += 1) {
      key(m.view, k % 2 === 0 ? 'ArrowLeft' : 'ArrowRight');
      await m.advance(50);
    }
    for (let k = 0; k < 130; k += 1) {
      m.canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: k % 2 === 0 ? -100 : 100, clientX: 200, clientY: 150, bubbles: true, cancelable: true }));
      await m.advance(50);
    }
    expect([m.view.inspect().tier, m.heard.failures]).toEqual(['full', []]);
    clock.speed(1);
    // A short drag, still judged: once its pointer is lifted, the frame its last frame asked for and the one the
    // camera settles in are drawn, and no more.
    await m.advance(500);
    pointer(m.canvas, 'pointerdown', 9, 200, 150, { pointerType: 'mouse' });
    for (let k = 0; k < 10; k += 1) {
      pointer(m.canvas, 'pointermove', 9, 210 + k, 150, { pointerType: 'mouse' });
      await m.advance(16);
    }
    pointer(m.canvas, 'pointerup', 9, 219, 150, { pointerType: 'mouse' });
    const lifted = m.gl.drawn.length;
    await m.advance(1000);
    expect(m.gl.drawn.length - lifted).toBe(2);
    // 60 short drags, half a second apart: two moves each, drawn a frame apart.
    for (let k = 0; k < 60; k += 1) {
      pointer(m.canvas, 'pointerdown', 9, 200, 150, { pointerType: 'mouse' });
      pointer(m.canvas, 'pointermove', 9, 210, 150, { pointerType: 'mouse' });
      await m.advance(16);
      pointer(m.canvas, 'pointermove', 9, 212, 150, { pointerType: 'mouse' });
      await m.advance(16);
      pointer(m.canvas, 'pointerup', 9, 212, 150, { pointerType: 'mouse' });
      await m.advance(500);
    }
    expect([m.view.inspect().tier, m.heard.failures]).toEqual(['full', []]);
    // Judged and kept: a drag on a device that draws a frame in 48 ms changes nothing.
    clock.speed(3);
    expect(await dragEachFrame(m, () => m.view.inspect().tier !== 'full' || m.heard.failures.length > 0, 130)).toBe(130);
    expect([m.view.inspect().tier, m.heard.failures]).toEqual(['full', []]);
    // And a drag held still draws only the frame of its move and the one the camera settles in.
    await m.advance(500);
    pointer(m.canvas, 'pointerdown', 9, 200, 150, { pointerType: 'mouse' });
    pointer(m.canvas, 'pointermove', 9, 212, 150, { pointerType: 'mouse' });
    const moved = m.gl.drawn.length;
    await m.advance(1000);
    expect(m.gl.drawn.length - moved).toBe(2);
    pointer(m.canvas, 'pointerup', 9, 212, 150, { pointerType: 'mouse' });
    m.view.dispose();
    clock.restore();
  });

  it('the renderer: antialias on full, the pixel ratio held to 2 on full and 1.5 on lite; a lost context fails once and is not brought back; a build that throws fails, and nothing is thrown at the host', async () => {
    vi.stubGlobal('devicePixelRatio', 3);
    const full = await mounted(THEATRE, { tier: 'full' });
    ended.push(() => full.view.dispose());
    expect([full.gl.params.antialias, full.gl.pixelRatio, full.view.inspect().tier]).toEqual([true, 2, 'full']);
    const lite = await mounted(THEATRE, { tier: 'lite' });
    ended.push(() => lite.view.dispose());
    expect([lite.gl.params.antialias, lite.gl.pixelRatio]).toEqual([false, 1.5]);
    // A lost context: a failure, said once; a context given back draws nothing more.
    const frames = lite.gl.drawn.length;
    lite.canvas.dispatchEvent(new Event('webglcontextlost'));
    lite.canvas.dispatchEvent(new Event('webglcontextlost'));
    lite.canvas.dispatchEvent(new Event('webglcontextrestored'));
    lite.view.show('seat', 'S1-C-5');
    await lite.advance(1600);
    expect(lite.heard.failures).toEqual(['WEBGL_CONTEXT_LOST']);
    expect(lite.gl.drawn.length).toBe(frames);
    // A chart the geometry cannot be built from.
    const broken = stateOf(THEATRE);
    const index = broken.index;
    if (index === null) throw new Error('no index');
    const failing = await mounted(THEATRE, { state: { ...broken, index: { ...index, levels: [{ id: 'main', name: 'Main', sections: 5 as unknown as [] }] } } });
    ended.push(() => failing.view.dispose());
    expect(failing.heard.failures).toEqual(['BUILD_FAILED']);
    expect(failing.gl.drawn).toEqual([]);
  });

  it('in the view from a seat on the full tier, a turn inside the margin sorts no chair again, and a turn past it draws the chairs it brings in at once, before the camera settles', async () => {
    const chart = house(20, 10, 20, 50, 85);
    const state = stateOf(chart);
    const geometry = geometryOf(state);
    const m = await mounted(chart, { preset: 'desktop', tier: 'full', state });
    ended.push(() => m.view.dispose());
    m.view.show('seat', 'C-15-10');
    await m.advance(1600);
    expect(m.view.inspect().mode).toBe('seat');
    const drawnChairs = (): string[] => named(m.scene(), 'chairs:').flatMap((mesh) => instanceSeats(mesh, geometry).map((seat) => seat.id)).sort();
    const before = drawnChairs();
    // A turn of 5°, inside the margin, and the camera settled after it: the chairs are as they were.
    expect(key(m.view, 'ArrowLeft')).toBe(true);
    await m.advance(400);
    expect(drawnChairs()).toEqual(before);
    // Two more, 15° in all, past the margin: the chairs the picture now shows are drawn 50 ms on, before the camera
    // settles (150 ms after it stops).
    key(m.view, 'ArrowLeft');
    key(m.view, 'ArrowLeft');
    await m.advance(50);
    const camera = m.camera();
    const frustum = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const seen = geometry.seats.filter((seat) => seat.id !== 'C-15-10' && frustum.intersectsSphere(new Sphere(new Vector3(seat.x, seat.floor + 0.5, seat.z), 0.7))).map((seat) => seat.id);
    const fresh = seen.filter((id) => !before.includes(id));
    expect(fresh.length).toBeGreaterThan(0);
    const now = drawnChairs();
    expect(fresh.filter((id) => !now.includes(id))).toEqual([]);
  });

  it('in the view from a seat on the full tier, a flight to another seat leaves no chair in its picture undrawn at any frame, and sorts for that seat once it lands', async () => {
    const chart = house(20, 10, 20, 50, 85);
    const state = stateOf(chart);
    const geometry = geometryOf(state);
    const m = await mounted(chart, { preset: 'desktop', tier: 'full', state });
    ended.push(() => m.view.dispose());
    m.view.show('seat', 'C-15-10');
    await m.advance(1600);
    expect(m.view.inspect().mode).toBe('seat');
    const drawnChairs = (): Set<string> => new Set(named(m.scene(), 'chairs:').flatMap((mesh) => instanceSeats(mesh, geometry).map((seat) => seat.id)));
    expect(drawnChairs().has('C-16-10')).toBe(false);
    // To a seat of the next block, two rows nearer the stage: each frame of the flight, every chair in its picture is drawn.
    m.view.show('seat', 'L-13-5');
    let frames = 0;
    for (let at = 0; at < 900; at += 16) {
      await m.advance(16);
      const camera = m.camera();
      const frustum = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      const drawn = drawnChairs();
      const missing = geometry.seats.filter((seat) => seat.id !== 'L-13-5' && frustum.intersectsSphere(new Sphere(new Vector3(seat.x, seat.floor + 0.5, seat.z), 0.7)) && !drawn.has(seat.id));
      expect(missing.map((seat) => seat.id), `${at + 16} ms into the flight`).toEqual([]);
      frames += 1;
    }
    expect(frames).toBeGreaterThan(50);
    // Landed and settled: sorted for the seat it came to, so that the chair behind its eye is not drawn.
    await m.advance(400);
    expect(m.view.inspect().mode).toBe('seat');
    expect(drawnChairs().has('L-14-5')).toBe(false);
    expect(drawnChairs().has('L-12-5')).toBe(true);
  });

  it('a zoom step pressed while the camera flies from seat to seat leaves no chair in its picture undrawn at any frame, on either tier: on the arena, in a phone frame of 390 x 600, the plus key 100 ms and 150 ms into the flight from Section 110 Row 1 Seat 1 to Section 130 Row 15 Seat 20', async () => {
    const state = stateOf(ARENA);
    const geometry = geometryOf(state);
    const id = 'S130-R15-20';
    /** Points of a chair as the scene makes it: the middle and the corners of its pan, and the top of its back. */
    const points = (seat: (typeof geometry.seats)[number]): Vector3[] => {
      const [fx, fz] = seat.facing;
      const at = (ahead: number, side: number, up: number): Vector3 => new Vector3(seat.x + fx * ahead - fz * side, seat.floor + up, seat.z + fz * ahead + fx * side);
      return [at(0, 0, 0.45), at(0.2, 0.22, 0.45), at(0.2, -0.22, 0.45), at(-0.2, 0.22, 0.45), at(-0.2, -0.22, 0.45), at(-0.3, 0.22, 1), at(-0.3, -0.22, 1), at(-0.3, 0, 0.8)];
    };
    for (const tier of ['lite', 'full'] as const) {
      const m = await mounted(ARENA, { preset: 'phone', size: [390, 600], tier, state, run: 6000 });
      ended.push(() => m.view.dispose());
      /** The chairs with a point in the picture that are not drawn, but the seat's own. */
      const missing = (): string[] => {
        const camera = m.camera();
        const frustum = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
        const drawn = new Set(named(m.scene(), 'chairs:').filter((mesh) => mesh.visible).flatMap((mesh) => instanceSeats(mesh, geometry).map((seat) => seat.id)));
        return geometry.seats.filter((seat) => seat.id !== id && !seat.flags.includes('wheelchair') && !drawn.has(seat.id) && points(seat).some((point) => frustum.containsPoint(point))).map((seat) => seat.id);
      };
      for (const after of [100, 150]) {
        m.view.show('seat', 'S110-R1-1');
        await m.advance(2500);
        m.view.show('seat', id);
        await m.advance(after);
        key(m.view, '+');
        const drawn = m.gl.drawn.length;
        for (let at = 0; at < 600; at += 16) {
          await m.advance(16);
          expect(missing().length, `${tier}, the plus key ${after} ms in, ${at + 16} ms after it`).toBe(0);
        }
        // The step's flight drew a frame at most of those.
        expect(m.gl.drawn.length - drawn).toBeGreaterThan(15);
        await m.advance(600);
      }
      m.view.dispose();
    }
  });

  it('a flight to another seat that stops a zoom step or a turn of the view from a seat leaves no chair in its picture undrawn at any frame, on either tier, as one from rest does: on the house of 3,200, in a picture of 800 x 600, Seat 10 of the right block\'s 20th row asked for 100 ms into a step out, a step in, or a turn up that stops a step out, at Seat 10 of the left block\'s 20th row turned left by ten presses of the arrow', async () => {
    const chart = house(40, 20, 40, 48, 80);
    const state = stateOf(chart);
    const g = geometryOf(state);
    for (const tier of ['full', 'lite'] as const) {
      const m = await mounted(chart, { preset: 'desktop', size: [800, 600], tier, state, run: 4000 });
      ended.push(() => m.view.dispose());
      for (const move of ['-', '+', 'ArrowUp']) {
        m.view.show('seat', 'L-20-10');
        await m.advance(2500);
        for (let k = 0; k < 10; k += 1) {
          key(m.view, 'ArrowLeft');
          await m.advance(20);
        }
        await m.advance(400);
        if (move === '+') {
          for (let k = 0; k < 3; k += 1) {
            key(m.view, '-');
            await m.advance(400);
          }
        }
        if (move === 'ArrowUp') {
          key(m.view, '-');
          await m.advance(60);
        }
        key(m.view, move);
        await m.advance(100);
        m.view.show('seat', 'R-20-10');
        const drawn = m.gl.drawn.length;
        for (let at = 0; at < 1000; at += 16) {
          await m.advance(16);
          expect(undrawn(m, g, 'R-20-10'), `${tier}, ${move}, ${at + 16} ms into the flight`).toEqual([]);
        }
        expect(m.gl.drawn.length - drawn).toBeGreaterThan(50);
        m.view.show('overview');
        await m.advance(2000);
      }
      m.view.dispose();
    }
  });

  it('in the view from a seat on the full tier, a zoom step that moves the eye back or forward leaves no chair in its picture undrawn at any frame, and sorts for the eye it lands at', async () => {
    const chart = house(20, 10, 20, 50, 85);
    const state = stateOf(chart);
    const geometry = geometryOf(state);
    const m = await mounted(chart, { preset: 'desktop', tier: 'full', state });
    ended.push(() => m.view.dispose());
    m.view.show('seat', 'C-15-10');
    await m.advance(1600);
    const drawnChairs = (): Set<string> => new Set(named(m.scene(), 'chairs:').flatMap((mesh) => instanceSeats(mesh, geometry).map((seat) => seat.id)));
    const seen = (): string[] => {
      const camera = m.camera();
      const frustum = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      return geometry.seats.filter((seat) => seat.id !== 'C-15-10' && frustum.intersectsSphere(new Sphere(new Vector3(seat.x, seat.floor + 0.5, seat.z), 0.7))).map((seat) => seat.id);
    };
    const own = m.eye().clone();
    // Two steps out widen it to its widest, the eye at the seat; two more step it back, and two in bring it forward to
    // the seat again: every chair in the picture is drawn at each frame of each step's flight.
    for (const [k, direction] of ([-1, -1, -1, -1, 1, 1] as const).entries()) {
      m.view.zoom(direction);
      for (let at = 0; at < 300; at += 16) {
        await m.advance(16);
        const drawn = drawnChairs();
        expect(seen().filter((id) => !drawn.has(id)), `${at + 16} ms into step ${k + 1}, ${direction < 0 ? 'out' : 'in'}`).toEqual([]);
      }
      await m.advance(400);
      if (k === 1) {
        // At its widest, from the seat: the chair right behind the eye is not drawn.
        expect(m.eye().toArray()).toEqual(own.toArray());
        expect(drawnChairs().has('C-16-10')).toBe(false);
      }
      if (k === 3) expect(m.eye().z - own.z).toBeCloseTo(3, 9);
    }
    // Back at the seat's eye and settled: sorted for it again, so that the chair right behind it is not drawn.
    expect(m.eye().toArray()).toEqual(own.toArray());
    expect(drawnChairs().has('C-16-10')).toBe(false);
  });

  it('arrow keys pressed while a zoom step of the view from a seat flies leave no chair in its picture undrawn at any frame, on either tier: Seat 20 of the house of 3,200 in its 20th row, in a picture of 800 x 600, a step out and then the right or the left arrow every 32 ms, ten times', async () => {
    const chart = house(40, 20, 40, 48, 80);
    const state = stateOf(chart);
    const geometry = geometryOf(state);
    const id = 'C-20-20';
    /** Points of a chair as the scene makes it: the middle and the corners of its pan, and the top of its back. */
    const points = (seat: (typeof geometry.seats)[number]): Vector3[] => {
      const [fx, fz] = seat.facing;
      const at = (ahead: number, side: number, up: number): Vector3 => new Vector3(seat.x + fx * ahead - fz * side, seat.floor + up, seat.z + fz * ahead + fx * side);
      return [at(0, 0, 0.45), at(0.2, 0.22, 0.45), at(0.2, -0.22, 0.45), at(-0.2, 0.22, 0.45), at(-0.2, -0.22, 0.45), at(-0.3, 0.22, 1), at(-0.3, -0.22, 1), at(-0.3, 0, 0.8)];
    };
    for (const tier of ['full', 'lite'] as const) {
      const m = await mounted(chart, { preset: 'desktop', size: [800, 600], tier, state, run: 4000 });
      ended.push(() => m.view.dispose());
      /** The chairs with a point in the picture that are not drawn, but the seat's own. */
      const missing = (): string[] => {
        const camera = m.camera();
        const frustum = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
        const drawn = new Set(named(m.scene(), 'chairs:').filter((mesh) => mesh.visible).flatMap((mesh) => instanceSeats(mesh, geometry).map((seat) => seat.id)));
        return geometry.seats.filter((seat) => seat.id !== id && !drawn.has(seat.id) && points(seat).some((point) => frustum.containsPoint(point))).map((seat) => seat.id);
      };
      for (const arrow of ['ArrowRight', 'ArrowLeft']) {
        m.view.show('seat', id);
        await m.advance(2500);
        key(m.view, '-');
        await m.advance(16);
        for (let at = 0; at < 600; at += 16) {
          if (at < 320 && at % 32 === 0) key(m.view, arrow);
          await m.advance(16);
          expect(missing(), `${tier}, ${arrow}, ${at + 16} ms after the step began`).toEqual([]);
        }
        expect(Math.abs(m.view.inspect().yaw)).toBeCloseTo(MathUtils.degToRad(50), 9);
        m.view.show('overview');
        await m.advance(2000);
      }
      m.view.dispose();
    }
  });

  it('in the view from a seat turned to its limit, a zoom step out or in leaves no chair in its picture undrawn at any frame, on either tier: Seat 20 of the front row of the house of 3,200, turned right as far as it goes, three steps out and three in', async () => {
    const chart = house(40, 20, 40, 48, 80);
    const state = stateOf(chart);
    const geometry = geometryOf(state);
    const id = 'C-1-20';
    /** Points of a chair as the scene makes it: the middle and the corners of its pan, and the top of its back. */
    const points = (seat: (typeof geometry.seats)[number]): Vector3[] => {
      const [fx, fz] = seat.facing;
      const at = (ahead: number, side: number, up: number): Vector3 => new Vector3(seat.x + fx * ahead - fz * side, seat.floor + up, seat.z + fz * ahead + fx * side);
      return [at(0, 0, 0.45), at(0.2, 0.22, 0.45), at(0.2, -0.22, 0.45), at(-0.2, 0.22, 0.45), at(-0.2, -0.22, 0.45), at(-0.3, 0.22, 1), at(-0.3, -0.22, 1), at(-0.3, 0, 0.8)];
    };
    for (const tier of ['full', 'lite'] as const) {
      const m = await mounted(chart, { preset: 'desktop', size: [800, 600], tier, state, run: 4000 });
      ended.push(() => m.view.dispose());
      m.view.show('seat', id);
      await m.advance(2000);
      for (let k = 0; k < 16; k += 1) {
        key(m.view, 'ArrowRight');
        await m.advance(50);
      }
      await m.advance(600);
      expect(m.view.inspect().yaw).toBeCloseTo(-1.25, 9);
      /** The chairs with a point in the picture that are not drawn, but the seat's own. */
      const missing = (): string[] => {
        const camera = m.camera();
        const frustum = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
        const drawn = new Set(named(m.scene(), 'chairs:').filter((mesh) => mesh.visible).flatMap((mesh) => instanceSeats(mesh, geometry).map((seat) => seat.id)));
        return geometry.seats.filter((seat) => seat.id !== id && !drawn.has(seat.id) && points(seat).some((point) => frustum.containsPoint(point))).map((seat) => seat.id);
      };
      let frames = 0;
      for (const [k, name] of (['-', '-', '-', '+', '+', '+'] as const).entries()) {
        key(m.view, name);
        for (let at = 0; at < 320; at += 16) {
          await m.advance(16);
          expect(missing(), `${tier}, ${at + 16} ms into step ${k + 1}, ${name === '-' ? 'out' : 'in'}`).toEqual([]);
          frames += 1;
        }
        await m.advance(400);
      }
      expect(frames).toBe(120);
      m.view.dispose();
    }
  });

  it("stepped back from the seat, the view from a seat draws the seat's own chair in the seat's state, as the whole venue draws it: held, in the yours colour, glowing 0.25, with its ring; releasing, free or taken, as such, with no yours colour and a ring only where it is held; from the step out's first frame until a step in lands at the seat, where it is hidden again", async () => {
    const geometry = geometryOf(stateOf(THEATRE));
    // S1-A-5 held; S1-A-7 held and on its way out of the hold; S1-B-3 free; S1-C-2 taken.
    const base = stateOf(THEATRE, { taken: { S1: ['S1-C-2'] } });
    const state: PickerState = { ...base, pending: { add: [], remove: ['S1-A-7'] } };
    for (const tier of ['lite', 'full'] as const) {
      const m = await mounted(THEATRE, { preset: 'desktop', tier, state, held: ['S1-A-5', 'S1-A-7'] });
      ended.push(() => m.view.dispose());
      /** The chair drawn at a seat, its colour and its glow; `null` where none is. */
      const chair = (id: string): { colour: Color; glow: number } | null => {
        for (const mesh of named(m.scene(), 'chairs:')) {
          const index = instanceSeats(mesh, geometry).findIndex((seat) => seat.id === id);
          if (index < 0) continue;
          const colour = new Color();
          mesh.getColorAt(index, colour);
          return { colour, glow: mesh.geometry.getAttribute('glow').getX(index) };
        }
        return null;
      };
      const ringed = (): string[] => named(m.scene(), 'rings').flatMap((mesh) => instanceSeats(mesh, geometry).map((seat) => seat.id));
      const ids = ['S1-A-5', 'S1-A-7', 'S1-B-3', 'S1-C-2'];
      // Over the whole venue, each seat as its state draws it.
      await m.advance(1600);
      const overview = new Map(ids.map((id) => [id, { chair: chair(id), ringed: ringed().includes(id) }]));
      expectColour(overview.get('S1-A-5')?.chair?.colour ?? new Color(), new Color(COLOURS.yours), `${tier}: the held seat's colour`);
      expect(overview.get('S1-A-5')?.chair?.glow).toBeCloseTo(0.25, 6);
      expect([...overview.values()].map((seen) => seen.ringed)).toEqual([true, true, false, false]);
      for (const id of ['S1-A-7', 'S1-B-3', 'S1-C-2']) {
        const seen = overview.get(id)?.chair;
        expect(seen, `${tier}: ${id}`).not.toBeNull();
        expect(seen?.glow, `${tier}: ${id}'s glow`).toBe(0);
        expect(seen?.colour.equals(new Color(COLOURS.yours)), `${tier}: ${id} is not drawn as the buyer's`).toBe(false);
      }
      const hidden = (id: string, when: string): void => {
        expect(chair(id), `${tier}, ${when}: ${id}'s chair`).toBeNull();
        expect(ringed(), `${tier}, ${when}: the rings`).not.toContain(id);
      };
      const asItIs = (id: string, when: string): void => {
        const drawn = chair(id);
        const seen = overview.get(id);
        expect(drawn, `${tier}, ${when}: ${id}'s chair`).not.toBeNull();
        expectColour(drawn?.colour ?? new Color(), seen?.chair?.colour ?? new Color(), `${tier}, ${when}: ${id}'s colour`);
        expect(drawn?.glow, `${tier}, ${when}: ${id}'s glow`).toBeCloseTo(seen?.chair?.glow ?? NaN, 6);
        expect(ringed().includes(id), `${tier}, ${when}: ${id}'s ring`).toBe(seen?.ringed);
      };
      for (const id of ids) {
        // From its own eye, then two steps out to the widest, from the seat.
        m.view.show('seat', id);
        await m.advance(1600);
        expect(m.view.inspect().mode).toBe('seat');
        const own = m.eye().clone();
        hidden(id, 'at the seat');
        for (let step = 0; step < 2; step += 1) {
          m.view.zoom(-1);
          await m.advance(600);
        }
        expect(m.eye().toArray()).toEqual(own.toArray());
        hidden(id, 'at the widest, from the seat');
        // A third steps the eye back: the chair is drawn from the step's first frame.
        m.view.zoom(-1);
        await m.advance(16);
        asItIs(id, 'stepping back');
        await m.advance(600);
        expect(m.eye().distanceTo(own)).toBeGreaterThan(1);
        asItIs(id, 'stepped back');
        // A step in brings the eye back to the seat: the chair is drawn on the way, and hidden once it lands.
        m.view.zoom(1);
        await m.advance(100);
        expect(m.eye().distanceTo(own)).toBeGreaterThan(0.05);
        asItIs(id, 'on the way back');
        await m.advance(600);
        expect(m.eye().toArray()).toEqual(own.toArray());
        hidden(id, 'back at the seat');
      }
    }
  });

  it("a zoom step at the seat's own eye that the venue built once a section is read stops flies on straight to the new way's look, its eye at the seat's own but for the arithmetic's last bits, and draws neither the seat's own chair nor its pin at any frame: on the two sections in a row, the one behind raised 1.5 m and read 16 ms into a step in or out, at Seat 2 of the front section's first and second rows, Seat 3 of its third and Seat 1 of its fourth, held", async () => {
    const chart = frontAndBack(150);
    const whole = stateOf(chart);
    const g = geometryOf(whole);
    for (const id of ['F-1-2', 'F-2-2', 'F-3-3', 'F-4-1']) {
      for (const direction of [1, -1] as const) {
        const what = `${id}, zoom(${direction})`;
        const m = await mounted(chart, { preset: 'desktop', size: [758, 662], state: split(chart, ['F']), held: [id] });
        ended.push(() => m.view.dispose());
        m.view.show('seat', id);
        await m.advance(1600);
        const own = m.eye().clone();
        const old = m.scene();
        m.view.zoom(direction);
        await m.advance(16);
        m.update(whole);
        const fovs = new Set<number>();
        for (let at = 0; at < 600; at += 16) {
          await m.advance(16);
          if (m.scene() === old) continue;
          fovs.add(m.camera().fov);
          expect(m.eye().distanceTo(own), what).toBeLessThan(1e-12);
          expect(named(m.scene(), 'chairs:').some((mesh) => mesh.visible && instanceSeats(mesh, g).some((seat) => seat.id === id)), what).toBe(false);
          expect(shownLabels(m.view, 'yours'), what).toEqual([]);
        }
        // The step flew on over the new venue's frames, its field of view moving.
        expect(fovs.size, what).toBeGreaterThan(5);
        m.view.dispose();
      }
    }
  });

  it("the programs a venue draws with are compiled, and each used once, before its first frame, and again for the venue built once a split chart's sections are read: on the full tier the shadow maps' too", async () => {
    for (const tier of ['lite', 'full'] as const) {
      const m = await mounted(THEATRE, { tier, state: split(THEATRE) });
      ended.push(() => m.view.dispose());
      // The sections read: the venue is built again, its chairs drawn in place of the seats not known before.
      m.update(split(THEATRE, ['S1', 'S2']));
      await m.advance(1000);
      // The venues drawn, not the scenes three draws the full tier's room environment from.
      const scenes = [...new Set(m.gl.drawn.map((one) => one.scene))].filter((one) => named(one, 'chairs:').length > 0);
      expect(scenes.length, tier).toBe(2);
      for (const drawn of scenes) {
        const first = m.gl.events.findIndex((event) => event.kind === 'draw' && event.scene === drawn);
        const before = m.gl.events.slice(0, first);
        // The scene compiled as it is drawn, straight to the picture; on the full tier, next to it, its shadow maps'
        // programs, into a render target.
        const at = before.findIndex((event) => event.kind === 'compile' && event.root === drawn && event.target === null);
        expect(at, tier).toBeGreaterThanOrEqual(0);
        const next = before[at + 1];
        const depths = next?.kind === 'compile' && next.target !== null ? [next.root] : [];
        expect(depths.length, tier).toBe(tier === 'full' ? 1 : 0);
        // Each settled, then every material of the scene and of the stand-ins used, before the first frame of the scene.
        const trees = [drawn, ...depths];
        const settled = trees.map((root) => before.findIndex((event) => event.kind === 'compiled' && event.root === root));
        expect(settled.every((one) => one > at), tier).toBe(true);
        const used = new Set(before.slice(Math.max(...settled)).flatMap((event) => (event.kind === 'use' ? [event.material] : [])));
        const materials = new Set<Material>();
        for (const root of trees) root.traverse((object) => [(object as Partial<Mesh>).material ?? []].flat().forEach((material) => materials.add(material)));
        expect(materials.size, tier).toBeGreaterThan(10);
        expect([...materials].filter((material) => !used.has(material)).map((material) => material.type), tier).toEqual([]);
      }
    }
  });

  it('a build asks the GPU nothing until the GPU has done what it was handed before: it waits on a fence, asked once on each later turn, and goes on after a second where the fence never signals', async () => {
    const quiet = (events: { kind: string }[]): string[] => events.flatMap((event) => (event.kind === 'fence' || event.kind === 'poll' || event.kind === 'size' ? [] : [event.kind]));
    for (const tier of ['lite', 'full'] as const) {
      gpu.polls = 5;
      const m = await mounted(THEATRE, { tier });
      ended.push(() => m.view.dispose());
      const { events } = m.gl;
      expect(events.find((event) => event.kind !== 'size')?.kind, tier).toBe('fence');
      const polls = events.flatMap((event) => (event.kind === 'poll' ? [event] : []));
      expect(polls.map((poll) => poll.signalled), tier).toEqual([false, false, false, false, false, true]);
      // Each on a turn of its own, of the timers' clock.
      expect(polls.every((poll, i) => i === 0 || poll.at > (polls[i - 1] as { at: number }).at), tier).toBe(true);
      // Nothing readied or drawn before the GPU is done: on the full tier the room's environment neither, whose programs
      // are used as it is made.
      const signalled = events.findIndex((event) => event.kind === 'poll' && event.signalled);
      expect(quiet(events.slice(0, signalled)), tier).toEqual([]);
      if (tier === 'full') expect(events.slice(signalled).some((event) => event.kind === 'use' && event.material.type === 'MeshStandardMaterial'), tier).toBe(true);
      expect(m.gl.drawn.length, tier).toBeGreaterThan(0);
    }
    // The fence comes after all the task that asked for the build handed the GPU: a host that hands the view its state
    // before its placement, which sizes the drawing buffer, as the picker's does.
    const hosted = await mounted(THEATRE, { first: (view) => view.update(stateOf(THEATRE), new Set()) });
    ended.push(() => hosted.view.dispose());
    const kinds = hosted.gl.events.map((event) => event.kind);
    expect(kinds.indexOf('size')).toBeGreaterThanOrEqual(0);
    expect(kinds.indexOf('fence')).toBeGreaterThan(kinds.indexOf('size'));
    // A fence that never signals: the build waits a second, then goes on.
    gpu.never = true;
    const m = await mounted(THEATRE, { run: 900 });
    ended.push(() => m.view.dispose());
    expect(quiet(m.gl.events)).toEqual([]);
    await m.advance(1100);
    expect(m.gl.drawn.length).toBeGreaterThan(0);
  });

  it('inspect() counts the draw calls and triangles of the last frame\'s picture, and leaves out what the frame drew into its shadow maps', async () => {
    const m = await mounted(THEATRE, { tier: 'full' });
    ended.push(() => m.view.dispose());
    expect(m.gl.drawn.length).toBeGreaterThan(0);
    expect([m.view.inspect().drawCalls, m.view.inspect().triangles]).toEqual([PICTURE_DRAWS.calls, PICTURE_DRAWS.triangles]);
  });

  it('where motion is reduced, the cut to the view from a seat on the full tier draws the chairs by what the eye sees from its first frame: none behind the eye', async () => {
    const chart = house(20, 10, 20, 50, 85);
    const state = stateOf(chart);
    const geometry = geometryOf(state);
    const m = await mounted(chart, { preset: 'desktop', tier: 'full', state, reduced: true });
    ended.push(() => m.view.dispose());
    m.view.show('seat', 'C-15-10');
    await m.advance(50);
    expect(m.view.inspect().mode).toBe('seat');
    const drawnChairs = (): string[] => named(m.scene(), 'chairs:').flatMap((mesh) => instanceSeats(mesh, geometry).map((seat) => seat.id));
    expect(drawnChairs()).toContain('C-14-10');
    expect(drawnChairs()).not.toContain('C-16-10');
    await m.advance(1000);
    expect(drawnChairs()).not.toContain('C-16-10');
  });
});
