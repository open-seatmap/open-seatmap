// @vitest-environment jsdom
// Which seat a tap or a click means, driven through the view the entry
// mounts and through `pickSeat` itself; and which levels the whole venue and
// the view from a seat show.

import { Box3, InstancedMesh, Matrix4, Mesh, Vector3 } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sample } from '../picker/rig.test';
import { generateArena } from '../samples/arena';
import { orbitPose } from './camera';
import { pickSeat, pitchOf, seatBoxSteps, seatBoxes, seatPoint } from './picking';
import { seatOf, stateOf } from './scene-rig.test';
import { drag, drawnAt, fittedOf, geometryOf, key, mounted, pointer, tap } from './view-rig.test';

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

describe('picking', () => {
  it('a coarse tap reports the nearest seat and its on-screen pitch; a fine click raycasts the proxy, else the nearest projected seat within 20 px; in the seat view and with picking off nothing is reported', async () => {
    const state = stateOf(THEATRE);
    const g = geometryOf(state);
    const m = await mounted(THEATRE, { preset: 'desktop', state });
    ended.push(() => m.view.dispose());
    const drawn = (id: string): [number, number] => drawnAt(m.camera(), seatPoint(seatOf(g, id)), 1280, 800);
    const at = m.view.project('S1-C-5');
    if (at === null) throw new Error('S1-C-5 is off the screen');
    expect([at.x, at.y]).toEqual(drawn('S1-C-5'));
    // A seat's point is 0.62 m over its floor.
    const held = seatOf(g, 'S1-C-5');
    expect([at.x, at.y]).toEqual(drawnAt(m.camera(), new Vector3(held.x, held.floor + 0.62, held.z), 1280, 800));
    // A finger a few pixels off the seat: that seat, with how far it is drawn from the nearest seat beside it, which
    // is less than a finger's 44 px over the whole venue.
    tap(m.canvas, at.x + 3, at.y + 2, 'touch');
    expect(m.heard.taps).toHaveLength(1);
    const [id, type, pitch] = m.heard.taps[0] ?? ['', '', 0];
    expect([id, type]).toEqual(['S1-C-5', 'touch']);
    const apart = Math.min(...g.seats.filter((other) => other.id !== 'S1-C-5').map((other) => Math.hypot(drawn(other.id)[0] - at.x, drawn(other.id)[1] - at.y)));
    expect(pitch).toBeCloseTo(apart, 9);
    expect(pitch).toBeLessThan(44);
    // Zoomed about the seat to a pitch of 48 px, a click near the front of the top of its box is still that seat,
    // though it is farther than 20 px from the seat's point: the click was cast against the box.
    m.view.zoomToPitch('S1-C-5', 48);
    await m.advance(500);
    const seat = seatOf(g, 'S1-C-5');
    const point = drawnAt(m.camera(), seatPoint(seat), 1280, 800);
    const top = drawnAt(m.camera(), new Vector3(seat.x + seat.facing[0] * 0.22, seat.floor + 0.88, seat.z + seat.facing[1] * 0.22), 1280, 800);
    expect(Math.hypot(top[0] - point[0], top[1] - point[1])).toBeGreaterThan(20);
    expect(Math.hypot(point[0] - (at.x as number), point[1] - (at.y as number))).toBeLessThan(1e-6);
    tap(m.canvas, top[0], top[1], 'mouse');
    expect(m.heard.taps[1]?.slice(0, 2)).toEqual(['S1-C-5', 'mouse']);
    // So is it against the box of that one seat alone: what a ray is tried against first holds the whole box.
    expect(pickSeat(top[0], top[1], false, m.camera(), 1280, 800, [seat], seatBoxes([seat]), () => true)?.seat.id).toBe('S1-C-5');
    expect(Math.abs((m.heard.taps[1]?.[2] ?? 0) - 48)).toBeLessThan(48 * 0.05);
    // Nearer than the buyer's dolly stops where it must be: 60 px apart here is nearer than where the seats under the
    // orbit's point are 64 px apart, and the seat is drawn so.
    m.view.zoomToPitch('S1-C-5', 60);
    await m.advance(500);
    expect(pitchOf(seat, m.camera(), 1280, 800, g.seats)).toBeCloseTo(60, 0);
    // Far from every seat: nothing.
    tap(m.canvas, 5, 795, 'mouse');
    expect(m.heard.taps).toHaveLength(2);
    // In the view from a seat a tap picks nothing, on the seats drawn in it either; nor over the whole venue with
    // picking off.
    m.view.show('seat', 'S2-E-5');
    await m.advance(1600);
    // Looking down at the rows before it.
    drag(m.canvas, 0, -800);
    await m.advance(50);
    const inView = g.seats.map((one) => drawnAt(m.camera(), seatPoint(one), 1280, 800)).filter(([x, y]) => x > 0 && x < 1280 && y > 0 && y < 800);
    expect(inView.length).toBeGreaterThan(5);
    for (const [x, y] of inView) {
      tap(m.canvas, x, y, 'mouse');
      tap(m.canvas, x, y, 'touch');
    }
    m.view.show('overview');
    await m.advance(1300);
    m.view.setPlacement({ preset: 'desktop', picking: false, insets: { top: 128, right: 24, bottom: 64, left: 24 } });
    await m.advance(50);
    const again = m.view.project('S1-C-5');
    if (again === null) throw new Error('S1-C-5 is off the screen');
    tap(m.canvas, again.x, again.y, 'mouse');
    tap(m.canvas, again.x, again.y, 'touch');
    expect(m.heard.taps).toHaveLength(2);
  });

  it('a mouse with no button pressed hovers a seat, at most once a frame; a finger or a pen that moves over one hovers none', async () => {
    const m = await mounted(THEATRE, { preset: 'desktop', state: stateOf(THEATRE) });
    ended.push(() => m.view.dispose());
    const at = m.view.project('S1-C-5');
    if (at === null) throw new Error('S1-C-5 is off the screen');
    for (const pointerType of ['touch', 'pen']) pointer(m.canvas, 'pointermove', 3, at.x, at.y, { pointerType, buttons: 0 });
    await m.advance(50);
    expect(m.heard.hovers).toEqual([]);
    pointer(m.canvas, 'pointermove', 3, at.x, at.y, { pointerType: 'mouse', buttons: 0 });
    pointer(m.canvas, 'pointermove', 3, at.x + 1, at.y, { pointerType: 'mouse', buttons: 0 });
    await m.advance(50);
    expect(m.heard.hovers).toEqual(['S1-C-5']);
  });

  it('under a still mouse, a resize, a placement and a camera that settles hover again the seat a click at that point takes, read against where the canvas is in the page now; a mouse gone from the canvas, or with a button held, hovers nothing anew', async () => {
    const state = stateOf(THEATRE);
    const g = geometryOf(state);
    const m = await mounted(THEATRE, { preset: 'desktop', state });
    ended.push(() => m.view.dispose());
    // Where the canvas is in the page, and its size, as a host's frame places it.
    let box = new DOMRect(0, 0, 1280, 800);
    const rect = vi.spyOn(m.canvas, 'getBoundingClientRect').mockImplementation(() => box);
    ended.push(() => rect.mockRestore());
    const sized = (width: number, left: number): void => {
      box = new DOMRect(left, 0, width, 800);
      Object.defineProperty(m.view.element, 'clientWidth', { configurable: true, get: () => width });
    };
    const hovered = (): string | null => m.heard.hovers[m.heard.hovers.length - 1] ?? null;
    /** The seat a click of the mouse at a point of the page takes, `null` for none. */
    const clicked = (x: number, y: number): string | null => {
      const before = m.heard.taps.length;
      tap(m.canvas, x, y, 'mouse');
      return m.heard.taps.length > before ? (m.heard.taps[m.heard.taps.length - 1]?.[0] ?? null) : null;
    };
    const desktop = { preset: 'desktop', insets: { top: 128, right: 24, bottom: 64, left: 24 } } as const;
    const at = m.view.project('S1-C-5');
    if (at === null) throw new Error('S1-C-5 is off the screen');
    // The mouse, still from here on but for its button, over Row C Seat 5.
    const point: [number, number] = [at.x, at.y];
    pointer(m.canvas, 'pointermove', 3, ...point, { pointerType: 'mouse', buttons: 0 });
    await m.advance(50);
    expect([m.heard.hovers, clicked(...point)]).toEqual([['S1-C-5'], 'S1-C-5']);
    // The frame narrows to 1,100 px and the canvas moves 40 px to the right in the page: the venue is fitted again,
    // and the mouse is over Seat 6, which a click there takes. Where the mouse was in the canvas before is Seat 7 now.
    sized(1100, 40);
    m.view.resize();
    await m.advance(50);
    expect([hovered(), clicked(...point)]).toEqual(['S1-C-6', 'S1-C-6']);
    expect(pickSeat(at.x, at.y, false, m.camera(), 1100, 800, g.seats, seatBoxes(g.seats), () => true)?.seat.id).toBe('S1-C-7');
    // With picking off a click takes no seat, and none is hovered; with it on again, Seat 6 is.
    m.view.setPlacement({ ...desktop, picking: false });
    await m.advance(50);
    expect([hovered(), clicked(...point)]).toEqual([null, null]);
    m.view.setPlacement({ ...desktop, picking: true });
    await m.advance(50);
    expect(hovered()).toBe('S1-C-6');
    // A zoom by a key, once its flight lands and the camera settles: the seat under the mouse then, Row B Seat 6; and
    // Seat 6 of Row C again once the view flies back to the fit.
    key(m.view, '+');
    await m.advance(500);
    expect([hovered(), clicked(...point)]).toEqual(['S1-B-6', 'S1-B-6']);
    key(m.view, 'Home');
    await m.advance(1000);
    expect([hovered(), clicked(...point)]).toEqual(['S1-C-6', 'S1-C-6']);
    // A mouse gone from the canvas hovers nothing, and a resize hovers nothing anew.
    m.canvas.dispatchEvent(new PointerEvent('pointerleave', { pointerId: 3, pointerType: 'mouse', clientX: 1400, clientY: 400 }));
    expect(hovered()).toBeNull();
    const gone = m.heard.hovers.length;
    sized(1280, 0);
    m.view.resize();
    await m.advance(50);
    expect(m.heard.hovers).toHaveLength(gone);
    // Back over the canvas, the next resize hovers the seat under it; with its button held, as in a drag, a resize
    // hovers nothing anew until it is lifted.
    m.canvas.dispatchEvent(new PointerEvent('pointerenter', { pointerId: 3, pointerType: 'mouse', clientX: point[0], clientY: point[1] }));
    m.view.resize();
    await m.advance(50);
    expect([hovered(), clicked(...point)]).toEqual(['S1-C-5', 'S1-C-5']);
    pointer(m.canvas, 'pointerdown', 3, ...point, { pointerType: 'mouse', buttons: 1 });
    const pressed = m.heard.hovers.length;
    sized(1100, 40);
    m.view.resize();
    await m.advance(50);
    expect(m.heard.hovers).toHaveLength(pressed);
    pointer(m.canvas, 'pointerup', 3, ...point, { pointerType: 'mouse', buttons: 0 });
    m.view.resize();
    await m.advance(50);
    expect([hovered(), clicked(...point)]).toEqual(['S1-C-6', 'S1-C-6']);
  });

  it('a still mouse that a canvas shrinking under it leaves outside the canvas hovers nothing, though a seat is drawn past the edge at its point', async () => {
    const state = stateOf(THEATRE);
    const g = geometryOf(state);
    const m = await mounted(THEATRE, { preset: 'desktop', state });
    ended.push(() => m.view.dispose());
    let box = new DOMRect(0, 0, 1280, 800);
    const rect = vi.spyOn(m.canvas, 'getBoundingClientRect').mockImplementation(() => box);
    ended.push(() => rect.mockRestore());
    const sized = (width: number): void => {
      box = new DOMRect(0, 0, width, 800);
      Object.defineProperty(m.view.element, 'clientWidth', { configurable: true, get: () => width });
    };
    const hovered = (): string | null => m.heard.hovers[m.heard.hovers.length - 1] ?? null;
    // Zoomed in three steps and moved 400 px to the right, so that the seats reach past the canvas's right edge and a
    // resize keeps the camera where it is.
    for (let k = 0; k < 3; k += 1) {
      key(m.view, '+');
      await m.advance(400);
    }
    drag(m.canvas, 400, 0, { shiftKey: true });
    await m.advance(400);
    // At 1,100 px wide, the seat drawn nearest past the right edge, inside the canvas top to bottom.
    sized(1100);
    m.view.resize();
    await m.advance(50);
    const past = g.seats
      .map((seat) => ({ seat, at: drawnAt(m.camera(), seatPoint(seat), 1100, 800) }))
      .filter(({ at: [x, y] }) => x > 1100 && y > 0 && y < 800)
      .sort((a, b) => a.at[0] - b.at[0])[0];
    if (past === undefined) throw new Error('no seat is drawn past the right edge');
    // A ray cast there, as the view casts a click's, meets a seat's box: that seat's, or one behind it.
    expect(pickSeat(past.at[0], past.at[1], false, m.camera(), 1100, 800, g.seats, seatBoxes(g.seats), () => true)?.seat.rowId).toMatch(/^S1-[AB]$/);
    // Back at 1,280 px, the mouse comes to that point, inside the canvas, and stays there.
    sized(1280);
    m.view.resize();
    await m.advance(50);
    pointer(m.canvas, 'pointermove', 3, past.at[0], past.at[1], { pointerType: 'mouse', buttons: 0 });
    await m.advance(50);
    // The canvas shrinks to 1,100 px under it: the mouse is outside it, and hovers nothing.
    sized(1100);
    m.view.resize();
    await m.advance(50);
    expect(hovered()).toBeNull();
  });

  it('with no box hit, a mouse means the nearest seat within 20 px and a finger the nearest within max(22 px, half the pitch)', async () => {
    const state = stateOf(THEATRE);
    const g = geometryOf(state);
    const m = await mounted(THEATRE, { preset: 'desktop', state });
    ended.push(() => m.view.dispose());
    const camera = m.camera();
    const none = new InstancedMesh(seatBoxes([]).geometry, undefined, 0);
    const seat = seatOf(g, 'S1-A-10');
    const [x, y] = drawnAt(camera, seatPoint(seat), 1280, 800);
    const pick = (dx: number, coarse: boolean) => pickSeat(x + dx, y, coarse, camera, 1280, 800, [seat], none, () => true);
    // With no other seat near, its pitch is how far a seat at its spacing beside it would be drawn.
    const pitch = pitchOf(seat, camera, 1280, 800, [seat]);
    expect(pitch).toBeGreaterThan(pitchOf(seat, camera, 1280, 800, g.seats));
    expect(pick(19, false)?.seat.id).toBe('S1-A-10');
    expect(pick(21, false)).toBeNull();
    const reach = Math.max(22, pitch / 2);
    expect(pick(reach - 0.5, true)?.seat.id).toBe('S1-A-10');
    expect(pick(reach + 0.5, true)).toBeNull();
    // A seat a level does not show is never meant.
    expect(pickSeat(x, y, false, camera, 1280, 800, [seat], seatBoxes([seat]), () => false)).toBeNull();
  });

  it('the boxes are placed in steps of 2,000 seats, and every box lies in the sphere a ray is tried against first', () => {
    const g = geometryOf(stateOf(generateArena()));
    const steps = seatBoxSteps(g.seats);
    let yields = 0;
    let made = steps.next();
    while (made.done !== true) {
      yields += 1;
      made = steps.next();
    }
    expect(yields).toBe(Math.floor(g.seats.length / 2000));
    const boxes = made.value;
    const sphere = boxes.boundingSphere;
    if (sphere === null) throw new Error('no sphere');
    const box = new Box3();
    for (let i = 0; i < g.seats.length; i += 997) {
      box.setFromObject(new Mesh(boxes.geometry)).applyMatrix4(new Matrix4().fromArray(boxes.instanceMatrix.array, i * 16));
      for (let k = 0; k < 8; k += 1) {
        const corner = new Vector3(k & 1 ? box.max.x : box.min.x, k & 2 ? box.max.y : box.min.y, k & 4 ? box.max.z : box.min.z);
        expect(sphere.distanceToPoint(corner)).toBeLessThanOrEqual(1e-9);
      }
    }
  });

  it('a tap on a standing area tells the host its id, by a finger or a mouse, wherever the seats are drawn', async () => {
    const hall = sample('hall-50');
    const state = stateOf(hall);
    const m = await mounted(hall, { preset: 'desktop', state });
    ended.push(() => m.view.dispose());
    const area = geometryOf(state).areas[0];
    if (area === undefined) throw new Error('no standing area');
    const [x, y] = drawnAt(m.camera(), new Vector3(area.centroid[0], area.top, area.centroid[1]), 1280, 800);
    tap(m.canvas, x, y, 'touch');
    tap(m.canvas, x, y, 'mouse');
    expect([m.heard.areas, m.heard.taps]).toEqual([[area.id, area.id], []]);
    // Off it, nothing; nor on it with picking off.
    tap(m.canvas, 2, 798, 'mouse');
    m.view.setPlacement({ preset: 'desktop', picking: false, insets: { top: 128, right: 24, bottom: 64, left: 24 } });
    await m.advance(50);
    tap(m.canvas, x, y, 'mouse');
    tap(m.canvas, x, y, 'touch');
    expect(m.heard.areas).toHaveLength(2);
  });

  it('a tap on no seat and no standing area tells the host by what pointer, over the whole venue with picking on; never on a seat or an area, in the view from a seat, in a flight or with picking off', async () => {
    const hall = sample('hall-50');
    const state = stateOf(hall);
    const g = geometryOf(state);
    const m = await mounted(hall, { preset: 'desktop', state });
    ended.push(() => m.view.dispose());
    // A corner of the picture, far from every seat and area: by a finger, a pen and a mouse.
    for (const pointerType of ['touch', 'pen', 'mouse']) tap(m.canvas, 3, 3, pointerType);
    expect([m.heard.grounds, m.heard.taps, m.heard.areas]).toEqual([['touch', 'pen', 'mouse'], [], []]);
    // On a seat, or on a standing area: the seat or the area, and no ground.
    const area = g.areas[0];
    const seat = g.seats[0];
    if (area === undefined || seat === undefined) throw new Error('no standing area or no seat');
    const onArea = drawnAt(m.camera(), new Vector3(area.centroid[0], area.top, area.centroid[1]), 1280, 800);
    const onSeat = m.view.project(seat.id);
    if (onSeat === null) throw new Error(`${seat.id} is off the screen`);
    tap(m.canvas, ...onArea, 'touch');
    tap(m.canvas, onSeat.x, onSeat.y, 'touch');
    expect([m.heard.grounds.length, m.heard.areas.length, m.heard.taps.length]).toEqual([3, 1, 1]);
    // In a flight, and in the view from a seat: nothing.
    m.view.show('seat', seat.id);
    await m.advance(16);
    tap(m.canvas, 3, 3, 'touch');
    await m.advance(1600);
    tap(m.canvas, 3, 3, 'touch');
    tap(m.canvas, 640, 400, 'touch');
    // Over the whole venue with picking off: nothing.
    m.view.show('overview');
    await m.advance(1600);
    m.view.setPlacement({ preset: 'desktop', picking: false, insets: { top: 128, right: 24, bottom: 64, left: 24 } });
    await m.advance(50);
    tap(m.canvas, 3, 3, 'touch');
    tap(m.canvas, 3, 3, 'mouse');
    expect(m.heard.grounds).toEqual(['touch', 'pen', 'mouse']);
    // With picking on again, a tap there tells it again.
    m.view.setPlacement({ preset: 'desktop', picking: true, insets: { top: 128, right: 24, bottom: 64, left: 24 } });
    await m.advance(50);
    tap(m.canvas, 3, 3, 'touch');
    expect(m.heard.grounds).toEqual(['touch', 'pen', 'mouse', 'touch']);
    expect([m.heard.areas.length, m.heard.taps.length]).toEqual([1, 1]);
  });

  it('the overview hides the levels above the shown level; the seat view shows every level', async () => {
    const state = stateOf(BALCONY);
    expect(state.levels.map((level) => level.id)).toEqual(['stalls', 'balcony']);
    const m = await mounted(BALCONY, { preset: 'desktop', state: { ...state, level: 'stalls' } });
    ended.push(() => m.view.dispose());
    const visible = (id: string): boolean => m.scene().getObjectByName(`level:${id}`)?.visible === true;
    expect([visible('stalls'), visible('balcony')]).toEqual([true, false]);
    // A tap where a balcony seat is drawn never means it while the balcony is hidden.
    const g = geometryOf(state);
    const fitted = orbitPose(fittedOf(state, 'desktop'));
    expect(fitted.eye.length()).toBeGreaterThan(0);
    for (const id of ['BL-A-3', 'BR-B-2']) {
      const [x, y] = drawnAt(m.camera(), seatPoint(seatOf(g, id)), 1280, 800);
      tap(m.canvas, x, y, 'mouse');
    }
    expect(m.heard.taps.every(([seatId]) => !seatId.startsWith('B'))).toBe(true);
    m.update({ ...state, level: 'balcony' });
    await m.advance(50);
    expect([visible('stalls'), visible('balcony')]).toEqual([true, true]);
    m.update({ ...state, level: 'stalls' });
    m.view.show('seat', 'SL-A-3');
    await m.advance(1600);
    expect([visible('stalls'), visible('balcony')]).toEqual([true, true]);
    m.view.show('overview');
    await m.advance(1300);
    expect([visible('stalls'), visible('balcony')]).toEqual([true, false]);
  });
});
