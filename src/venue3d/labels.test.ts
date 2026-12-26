// @vitest-environment jsdom
// The words over the venue: which label wins where two overlap, how many are
// shown, where the rows' letters are, and that none is shown in the view from
// a seat, driven through `createLabels` and through the view the entry mounts.

import { Color, PerspectiveCamera, Vector3 } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PickerState } from '../picker/index';
import { sample } from '../picker/rig.test';
import { generateArena } from '../samples/arena';
import { placeCamera } from './camera';
import { LABELS_MOST, ROW_LETTERS_PX, captionAnchors, createLabels, labelSpots, stagePoint, type LabelSpot } from './labels';
import { COLOURS, drawnNow, expectColour, instanceOf, instanceSeats, named, seatOf, stateOf, type Built } from './scene-rig.test';
import { WORDS, drag, drawnAt, expectAt, geometryOf, key, labelAt, mounted, shownLabels, wheel, type Mounted } from './view-rig.test';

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
  vi.restoreAllMocks();
});

/** Gives every element of the document a size, as a browser's layout would. */
function sized(width: number, height: number): void {
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(width);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(height);
}

const visible = (layer: HTMLElement): string[] =>
  [...layer.children].filter((label) => (label as HTMLElement).style.getPropertyValue('visibility') === 'visible').map((label) => label.textContent ?? '');

/** How many of the rows' ends are drawn 18 px or more from the row behind them, by the view's camera now. */
function rowEndsApart(m: Mounted, width: number, height: number): number {
  const g = geometryOf(m.state());
  let count = 0;
  for (const tread of g.treads) {
    const last = tread.path.length - 2;
    for (const [end, seat] of [
      [0, 2],
      [last, last - 2],
    ] as const) {
      const [sx, sz] = [tread.path[seat] ?? 0, tread.path[seat + 1] ?? 0];
      // 0.4 m beyond the end seat, toward the tread's end 0.6 m beyond it.
      const point = new Vector3(sx + ((tread.path[end] ?? 0) - sx) * (0.4 / 0.6), tread.top, sz + ((tread.path[end + 1] ?? 0) - sz) * (0.4 / 0.6));
      const next = point.clone().add(new Vector3(tread.facing[0], 0, tread.facing[1]).multiplyScalar(tread.front + tread.back));
      const [a, b] = [drawnAt(m.camera(), point, width, height), drawnAt(m.camera(), next, width, height)];
      if (Math.hypot(a[0] - b[0], a[1] - b[1]) >= ROW_LETTERS_PX && a[0] >= 0 && a[0] <= width && a[1] >= 0 && a[1] <= height) count += 1;
    }
  }
  return count;
}

describe('the labels', () => {
  it("each label is `.sp-venue-label` and `.sp-venue-label-<kind>`, no class of the host's frame or of its caption (`.sp-venue-stage`, `.sp-venue-caption`)", () => {
    sized(80, 20);
    const layer = document.createElement('div');
    createLabels(layer).draw(
      (['yours', 'tooltip', 'stage', 'caption', 'row'] as const).map((kind, k) => ({ key: `${kind}:${k}`, kind, parts: [kind], x: 100 + k * 200, y: 100 })),
      1280,
    );
    expect([...layer.children].map((label) => label.className)).toEqual(['yours', 'tooltip', 'stage', 'caption', 'row'].map((kind) => `sp-venue-label sp-venue-label-${kind}`));
  });

  it('the Yours pin wins over a caption it overlaps; at most 60 labels; row letters from an 18 px row spacing; no label at all in the seat view', async () => {
    sized(80, 20);
    const layer = document.createElement('div');
    const labels = createLabels(layer);
    // The caption comes first, and the pin over the buyer's seat overlaps it: the pin is shown, the caption not.
    labels.draw([
      { key: 'caption:S1', kind: 'caption', parts: ['Stalls', 'Band · $25.00'], x: 100, y: 100 },
      { key: 'yours:S1-C-5', kind: 'yours', parts: ['Yours'], x: 120, y: 112 },
      { key: 'row:S1:A:0', kind: 'row', parts: ['A'], x: 400, y: 400 },
    ], 1280);
    expect(visible(layer)).toEqual(['Yours', 'A']);
    // Apart, both are shown; the same label is kept, moved, and not made again.
    labels.draw([
      { key: 'caption:S1', kind: 'caption', parts: ['Stalls', 'Band · $25.00'], x: 100, y: 100 },
      { key: 'yours:S1-C-5', kind: 'yours', parts: ['Yours'], x: 300, y: 100 },
    ], 1280);
    expect(visible(layer).sort()).toEqual(['StallsBand · $25.00', 'Yours']);
    expect(layer.children).toHaveLength(3);
    // A hundred letters, none overlapping: sixty are shown.
    const many: LabelSpot[] = Array.from({ length: 100 }, (_, k) => ({ key: `row:${k}`, kind: 'row', parts: [String(k)], x: (k % 10) * 100 + 50, y: Math.floor(k / 10) * 40 + 20 }));
    const grid = document.createElement('div');
    createLabels(grid).draw(many, 1280);
    expect(LABELS_MOST).toBe(60);
    expect(visible(grid)).toHaveLength(60);
    vi.restoreAllMocks();

    // In the view: the pin over the held seat, the rows' letters where the rows are drawn 18 px apart or more, and
    // none of either in the view from a seat.
    const m = await mounted(THEATRE, { preset: 'desktop', held: ['S1-C-5'], state: stateOf(THEATRE) });
    ended.push(() => m.view.dispose());
    expect(shownLabels(m.view, 'yours').map((label) => label.textContent)).toEqual(['Yours']);
    expect(shownLabels(m.view, 'stage').map((label) => label.textContent)).toEqual(['Stage']);
    expect(shownLabels(m.view, 'caption').map((label) => label.textContent).sort()).toEqual(['Place S1Band · $25.00', 'Place S2Band · $25.00']);
    const near = rowEndsApart(m, 1280, 800);
    expect(near).toBeGreaterThan(0);
    expect(shownLabels(m.view, 'row')).toHaveLength(near);
    // In a small panel, dollied out, fewer rows are drawn 18 px apart, and only theirs keep their letters.
    const panel = await mounted(THEATRE, { preset: 'panel', state: stateOf(THEATRE), keepTimers: true });
    ended.push(() => panel.view.dispose());
    for (let k = 0; k < 10; k += 1) wheel(panel.canvas, 300, 200, 150);
    await panel.advance(400);
    const far = rowEndsApart(panel, 400, 300);
    expect(far).toBeLessThan(near);
    expect(shownLabels(panel.view, 'row')).toHaveLength(far);
    // From the back of the circle, looking down at the stalls, the stalls' caption stands in the picture, and is not
    // shown; nor is any other.
    m.view.show('seat', 'S2-E-5');
    await m.advance(1600);
    drag(m.canvas, 0, -800);
    await m.advance(50);
    const g = geometryOf(m.state());
    const stage = g.stage;
    if (stage === null) throw new Error('no stage');
    const front = captionAnchors(g).find((anchor) => anchor.id === 'S1');
    if (front === undefined) throw new Error('no caption of the stalls');
    const inPicture = [stagePoint(stage), front.point].filter((point) => {
      const [x, y] = drawnAt(m.camera(), point, 1280, 800);
      return x > 0 && x < 1280 && y > 0 && y < 800;
    });
    expect(inPicture.length).toBeGreaterThan(0);
    expect(shownLabels(m.view)).toEqual([]);
  });

  it("each label stands where the spec puts it: a row's letter 0.4 m beyond each end seat, a caption 0.8 m before its place's front row and 0.1 m over its floor, the stage's at the top of its proscenium or else 2.5 m over its middle; a pin 1.05 m over its seat, the most recently held one's where pins overlap; a pin and a tooltip over their point, or under it near the top edge", async () => {
    const m = await mounted(THEATRE, { preset: 'desktop', state: stateOf(THEATRE) });
    ended.push(() => m.view.dispose());
    const g = geometryOf(m.state());
    // Where a label stands, to the thousandth of a pixel its transform is written to.
    const near = (label: HTMLElement, point: Vector3): boolean => {
      const [x, y] = labelAt(label);
      const [px, py] = drawnAt(m.camera(), point, 1280, 800);
      return Math.hypot(x - px, y - py) < 0.01;
    };
    // Each row's letter: 0.4 m beyond either end seat of the row, outward along it, at its tread; on the theatre, and on
    // a chart with a row at 45°, where the letter's point moves along both axes.
    const rowsAsSaid = (view: Mounted, width: number, height: number): string[] => {
      const geometry = geometryOf(view.state());
      const ends: { text: string; point: Vector3 }[] = [];
      for (const tread of geometry.treads) {
        const seats = geometry.seats.filter((seat) => seat.placeId === tread.placeId && seat.rowId === tread.rowId);
        const along = new Vector3(tread.facing[1], 0, -tread.facing[0]);
        seats.sort((a, b) => a.x * along.x + a.z * along.z - (b.x * along.x + b.z * along.z));
        for (const [end, next, side] of [
          [seats[0], seats[1], -1],
          [seats[seats.length - 1], seats[seats.length - 2], 1],
        ] as const) {
          if (end === undefined) throw new Error('a row of no seat');
          // Outward, away from the seat beside it; a row of one seat has a letter on either side of it along the row.
          const out = next === undefined ? along.clone().multiplyScalar(side) : new Vector3(end.x - next.x, 0, end.z - next.z).normalize();
          ends.push({ text: `Row ${tread.rowId}`, point: new Vector3(end.x + out.x * 0.4, tread.top, end.z + out.z * 0.4) });
        }
      }
      const shown = shownLabels(view.view, 'row');
      for (const label of shown) {
        const [x, y] = labelAt(label);
        expect([label.textContent, ends.some((end) => end.text === label.textContent && Math.hypot(...drawnAt(view.camera(), end.point, width, height).map((value, k) => value - (k === 0 ? x : y))) < 0.01)]).toEqual([label.textContent, true]);
      }
      return shown.map((label) => label.textContent ?? '');
    };
    expect(rowsAsSaid(m, 1280, 800).length).toBeGreaterThan(0);
    // The theatre's rows turned by 45°, seen from above: each letter's point moves along both axes.
    const turnBy = (x: number, z: number): [number, number] => [(x - z) * Math.SQRT1_2, (x + z) * Math.SQRT1_2];
    const turned = {
      ...g,
      stage: null,
      treads: g.treads.map((tread) => ({ ...tread, path: tread.path.flatMap((value, k) => (k % 2 === 0 ? turnBy(value, tread.path[k + 1] ?? 0) : [])), facing: turnBy(...tread.facing) })),
    };
    const above = new PerspectiveCamera();
    placeCamera(above, { eye: new Vector3(0, 30, 0.01), at: new Vector3(0, 0, 0), fov: 30 }, 1280, 800, { top: 0, right: 0, bottom: 0, left: 0 }, 100);
    const spots = labelSpots({ g: turned, anchors: [], seats: new Map(), words: WORDS, camera: above, w: 1280, h: 800, shown: () => true, held: new Set(), hover: null, stageLabel: undefined, highlight: null, categoryOf: () => undefined });
    const letters = spots.filter((spot) => spot.kind === 'row');
    expect(letters).toHaveLength(2 * turned.treads.length);
    for (const tread of turned.treads) {
      const last = tread.path.length - 2;
      for (const [end, seat] of [
        [0, 2],
        [last, last - 2],
      ] as const) {
        // The end seat, and 0.6 m beyond it the tread's end: the letter 0.4 m beyond the seat, toward the end.
        const [sx, sz, ex, ez] = [tread.path[seat] ?? 0, tread.path[seat + 1] ?? 0, tread.path[end] ?? 0, tread.path[end + 1] ?? 0];
        const out = new Vector3(ex - sx, 0, ez - sz);
        expect(out.length()).toBeCloseTo(0.6, 9);
        const point = new Vector3(sx, tread.top, sz).addScaledVector(out.normalize(), 0.4);
        const at = drawnAt(above, point, 1280, 800);
        expect(letters.some((spot) => spot.parts[0] === `Row ${tread.rowId}` && Math.hypot(spot.x - at[0], spot.y - at[1]) < 1e-6)).toBe(true);
      }
    }
    // Each place's caption: 0.8 m before its front row, along the way the row faces, and 0.1 m over its floor.
    const captions = shownLabels(m.view, 'caption');
    expect(captions).toHaveLength(2);
    for (const label of captions) {
      const id = (label.textContent ?? '').replace('Place ', '').replace('Band · $25.00', '');
      const ahead = (tread: (typeof g.treads)[number]): number => (tread.path[0] ?? 0) * tread.facing[0] + (tread.path[1] ?? 0) * tread.facing[1];
      const front = g.treads.filter((tread) => tread.placeId === id).sort((a, b) => ahead(b) - ahead(a))[0];
      if (front === undefined) throw new Error(`no rows of ${id}`);
      const k = (front.path.length >> 2) * 2;
      expect([id, near(label, new Vector3((front.path[k] ?? 0) + front.facing[0] * 0.8, front.top + 0.1, (front.path[k + 1] ?? 0) + front.facing[1] * 0.8))]).toEqual([id, true]);
    }
    // The stage's: at the top of its proscenium, else 2.5 m over its middle.
    const stage = g.stage;
    const arch = stage?.proscenium;
    if (stage === null || arch === null || arch === undefined) throw new Error('no proscenium');
    expectAt(stagePoint(stage), new Vector3((arch.line[0] + arch.line[2]) / 2, arch.top, (arch.line[1] + arch.line[3]) / 2));
    expectAt(stagePoint({ ...stage, proscenium: null }), new Vector3(stage.focus[0], stage.top + 2.5, stage.focus[1]));
    const [stageLabel] = shownLabels(m.view, 'stage');
    if (stageLabel === undefined) throw new Error('no stage label');
    expect(near(stageLabel, stagePoint(stage))).toBe(true);

    // Labels of a size: two seats held side by side, their pins overlapping; the one held last is shown, 1.05 m over it.
    sized(80, 20);
    m.update(m.state(), ['S1-C-5', 'S1-C-6']);
    await m.advance(50);
    const pins = shownLabels(m.view, 'yours');
    expect(pins).toHaveLength(1);
    const [x, y] = labelAt(pins[0] as HTMLElement);
    const last = seatOf(g, 'S1-C-6');
    const [px, py] = drawnAt(m.camera(), new Vector3(last.x, last.floor + 1.05, last.z), 1280, 800);
    expect(Math.hypot(x + 40 - px, y + 20 - py)).toBeLessThan(0.01);
    // A pin and a tooltip stand over their point, and under it where they would cross the top edge.
    const layer = document.createElement('div');
    createLabels(layer).draw([
      { key: 'tooltip', kind: 'tooltip', parts: ['Seat'], x: 300, y: 100 },
      { key: 'yours:a', kind: 'yours', parts: ['Yours'], x: 600, y: 10 },
      { key: 'yours:b', kind: 'yours', parts: ['Yours'], x: 900, y: 100 },
    ], 1280);
    // (The layer holds them in the order of their kinds: the pins, then the tooltip.)
    expect([...layer.children].map((label) => (label as HTMLElement).style.getPropertyValue('transform'))).toEqual(['translate(560px, 10px)', 'translate(860px, 80px)', 'translate(260px, 80px)']);
    createLabels(layer).draw([{ key: 'tooltip', kind: 'tooltip', parts: ['Seat'], x: 300, y: 19 }], 1280);
    expect((layer.lastElementChild as HTMLElement).style.getPropertyValue('transform')).toBe('translate(260px, 19px)');
  });

  it("a label is kept inside the picture's width, its box moved in from the edge it would cross, and a pin's arrow (`--sp-arrow`, from the box's left) stays on its point; one wider than the picture starts at its left edge", () => {
    sized(80, 20);
    const layer = document.createElement('div');
    const at = (key: string): [string, string] => {
      const label = [...layer.children].find((one) => one.textContent === key) as HTMLElement;
      return [label.style.getPropertyValue('transform'), label.style.getPropertyValue('--sp-arrow')];
    };
    createLabels(layer).draw(
      [
        { key: 'yours:a', kind: 'yours', parts: ['a'], x: 30, y: 100 },
        { key: 'yours:b', kind: 'yours', parts: ['b'], x: 590, y: 300 },
        { key: 'yours:c', kind: 'yours', parts: ['c'], x: 300, y: 500 },
        { key: 'tooltip', kind: 'tooltip', parts: ['t'], x: 600, y: 100 },
        { key: 'caption:x', kind: 'caption', parts: ['x'], x: 0, y: 300 },
        { key: 'row:y', kind: 'row', parts: ['y'], x: 575, y: 500 },
      ],
      600,
    );
    expect(at('a')).toEqual(['translate(0px, 80px)', '30px']);
    expect(at('b')).toEqual(['translate(520px, 280px)', '70px']);
    expect(at('c')).toEqual(['translate(260px, 480px)', '40px']);
    expect(at('t')).toEqual(['translate(520px, 80px)', '80px']);
    expect(at('x')[0]).toBe('translate(0px, 290px)');
    expect(at('y')[0]).toBe('translate(520px, 490px)');
    // A picture narrower than the label: at its left edge.
    createLabels(layer).draw([{ key: 'yours:d', kind: 'yours', parts: ['d'], x: 30, y: 100 }], 50);
    expect(at('d')).toEqual(['translate(0px, 80px)', '30px']);
  });

  it("stepped back from Stalls Row A Seat 10 at the side of theatre-50, in a phone frame of 358 x 554, the pin's box lies inside the picture, its arrow on the seat's point, where it ran 19 px past the right edge", async () => {
    const m = await mounted(THEATRE, { preset: 'phone', size: [358, 554], held: ['S1-A-10'], state: stateOf(THEATRE) });
    ended.push(() => m.view.dispose());
    const seat = seatOf(geometryOf(m.state()), 'S1-A-10');
    const point = new Vector3(seat.x, seat.floor + 1.05, seat.z);
    m.view.show('seat', 'S1-A-10');
    await m.advance(1600);
    // The pin of a browser's layout: 56 x 25 CSS pixels.
    sized(56, 25);
    let near = 0;
    for (let press = 1; press <= 4; press += 1) {
      key(m.view, '-');
      await m.advance(400);
      const [x, y] = drawnAt(m.camera(), point, 358, 554);
      const [pin] = shownLabels(m.view, 'yours');
      if (pin === undefined) continue;
      const [left, top] = labelAt(pin);
      const arrow = Number.parseFloat(pin.style.getPropertyValue('--sp-arrow'));
      const where = `${press} out: pin at ${left}, ${top}, arrow ${arrow}, point ${x}, ${y}`;
      expect(left, where).toBeGreaterThanOrEqual(0);
      expect(left + 56, where).toBeLessThanOrEqual(358);
      expect(Math.abs(left + arrow - x), where).toBeLessThan(0.01);
      expect(Math.abs(top + 25 - y), where).toBeLessThan(0.01);
      if (x + 28 > 358) near += 1;
    }
    // The point stood nearer the right edge than half the pin at a step at least.
    expect(near).toBeGreaterThan(0);
  });

  it("stepped back, the view from a held seat shows the pin over the seat's own chair, as the whole venue does, at every frame as the eye moves, and nothing else; none at the seat's own eye, and none once a step in lands there: on theatre-50 at Stalls Row A Seat 5, in the desktop frame and the phone frame, with motion reduced and not", async () => {
    for (const [preset, size] of [
      ['desktop', [758, 662]],
      ['phone', [356, 494]],
    ] as const) {
      for (const reduced of [false, true]) {
        const what = `${preset}${reduced ? ', motion reduced' : ''}`;
        const m = await mounted(THEATRE, { preset, size, held: ['S1-A-5'], reduced, state: stateOf(THEATRE) });
        ended.push(() => m.view.dispose());
        const seat = seatOf(geometryOf(m.state()), 'S1-A-5');
        const own = new Vector3(seat.x - seat.facing[0] * 0.1, seat.floor + 1.15, seat.z - seat.facing[1] * 0.1);
        // The pin's point, 1.05 m over the seat's floor, where the last frame's camera draws it; `null` off the picture.
        const point = new Vector3(seat.x, seat.floor + 1.05, seat.z);
        const drawn = (): [number, number] | null => {
          const seen = point.clone().project(m.camera());
          const [x, y] = drawnAt(m.camera(), point, size[0], size[1]);
          return seen.z > -1 && seen.z < 1 && x >= 0 && x <= size[0] && y >= 0 && y <= size[1] ? [x, y] : null;
        };
        // What the labels say after a frame: the pin where its point is drawn, and nothing else, or nothing at all.
        const pins = (): string => {
          const shown = shownLabels(m.view);
          const [pin, ...more] = shown;
          if (pin === undefined) return 'none';
          const [x, y] = labelAt(pin);
          const at = drawn();
          return more.length === 0 && pin.classList.contains('sp-venue-label-yours') && at !== null && Math.hypot(x - at[0], y - at[1]) < 0.01 ? 'pin' : `astray: ${shown.map((label) => label.className).join(', ')} at ${x}, ${y} for ${String(at)}`;
        };
        const stepped = (): boolean => m.eye().distanceTo(own) > 1e-6;
        m.view.show('seat', 'S1-A-5');
        await m.advance(1600);
        expect([stepped(), pins()], what).toEqual([false, 'none']);
        // Out, a step at a time, each landed, then frame by frame through the next: at the seat's own eye, no pin; once
        // the eye leaves it, the pin, wherever its point is on the picture, at every frame.
        const seen: string[] = [];
        for (let press = 0; press < 4; press += 1) {
          key(m.view, '-');
          for (let t = 0; t < 400; t += 16) {
            await m.advance(16);
            const now = pins();
            seen.push(now);
            expect(now, `${what}: out ${press + 1}, ${t} ms`).toBe(stepped() ? (drawn() === null ? 'none' : 'pin') : 'none');
          }
        }
        expect(stepped(), what).toBe(true);
        expect(pins(), what).toBe('pin');
        expect(seen.filter((one) => one === 'pin').length, what).toBeGreaterThan(reduced ? 20 : 40);
        // A turn moves the eye, and the pin with it.
        const before = labelAt(shownLabels(m.view, 'yours')[0] as HTMLElement);
        key(m.view, 'ArrowLeft');
        await m.advance(50);
        expect(pins(), what).toBe('pin');
        expect(labelAt(shownLabels(m.view, 'yours')[0] as HTMLElement)[0], what).toBeGreaterThan(before[0] + 1);
        // In: the pin stays while the eye is away from the seat's own, on the way in too, and is gone once it lands there.
        for (let press = 0; press < 4; press += 1) {
          key(m.view, '+');
          for (let t = 0; t < 400; t += 16) {
            await m.advance(16);
            expect(pins(), `${what}: in ${press + 1}, ${t} ms`).toBe(stepped() ? (drawn() === null ? 'none' : 'pin') : 'none');
          }
        }
        expect([stepped(), pins()], what).toEqual([false, 'none']);
        await m.advance(2000);
        expect(pins(), what).toBe('none');
        m.view.dispose();
      }
    }
  });

  it("steps in pressed faster than a step flies (a held key's repeat), each flying on from the frame drawn last, keep the pin over the seat's own chair, and the chair, at every frame the eye is still away from the seat's own, though the step pressed last goes from the seat's own eye on, and neither once it lands there: on theatre-50 at Stalls Row A Seat 5, held, 3 to 5 steps out, each landed, then one more step in, 33 or 100 ms apart, in frames of 758 x 662, 358 x 554 and 384 x 352", async () => {
    for (const [preset, size] of [
      ['desktop', [758, 662]],
      ['phone', [358, 554]],
      ['panel', [384, 352]],
    ] as const) {
      for (const outs of [3, 4, 5]) {
        for (const gap of [33, 100]) {
          const what = `${preset}, ${outs} out, in every ${gap} ms`;
          const m = await mounted(THEATRE, { preset, size, held: ['S1-A-5'], state: stateOf(THEATRE) });
          ended.push(() => m.view.dispose());
          const g = geometryOf(m.state());
          const seat = seatOf(g, 'S1-A-5');
          const own = new Vector3(seat.x - seat.facing[0] * 0.1, seat.floor + 1.15, seat.z - seat.facing[1] * 0.1);
          const point = new Vector3(seat.x, seat.floor + 1.05, seat.z);
          /** Where the last frame draws the pin's point; `null` off the picture. */
          const drawn = (): [number, number] | null => {
            const seen = point.clone().project(m.camera());
            const [x, y] = drawnAt(m.camera(), point, size[0], size[1]);
            return seen.z > -1 && seen.z < 1 && x >= 0 && x <= size[0] && y >= 0 && y <= size[1] ? [x, y] : null;
          };
          const chair = (): boolean => named(m.scene(), 'chairs:').some((mesh) => drawnNow(mesh) && instanceSeats(mesh, g).some((one) => one.id === 'S1-A-5'));
          m.view.show('seat', 'S1-A-5');
          await m.advance(1600);
          for (let press = 0; press < outs; press += 1) {
            key(m.view, '-');
            await m.advance(400);
          }
          let away = 0;
          for (let press = 0; press <= outs; press += 1) {
            key(m.view, '+');
            for (let t = 0; t < gap; t += 16) {
              await m.advance(Math.min(16, gap - t));
              const back = m.eye().distanceTo(own) > 1e-6;
              const at = drawn();
              // The labels shown: the pin alone, where its point is drawn, or none.
              const shown = shownLabels(m.view).map((label) => [label.className, ...labelAt(label)] as const);
              const pins = shown.map(([kind, x, y]) => (kind.endsWith('yours') && at !== null && Math.hypot(x - at[0], y - at[1]) < 0.01 ? 'pin' : `${kind} at ${x}, ${y}`));
              const when = `${what}: in ${press + 1}, ${t} ms, ${m.eye().distanceTo(own).toFixed(3)} m back`;
              expect(pins, when).toEqual(back && at !== null ? ['pin'] : []);
              expect(chair(), when).toBe(back);
              if (back && at !== null) away += 1;
            }
          }
          expect(away, what).toBeGreaterThan(4);
          await m.advance(800);
          expect([m.eye().distanceTo(own), shownLabels(m.view).length, chair()], what).toEqual([0, 0, false]);
          m.view.dispose();
        }
      }
    }
  });

  it("stepped back from a seat, a held seat's pin on another level than the seat's is shown only where its floor is not above the eye, which from under it, as from the stalls under a balcony, sees the floor and not the seat: on balcony-2-levels, from Stalls Left Row A Seat 5 and Seat 2 and Stalls Right Row A Seat 5 with a stalls seat and balcony seats held, and from Balcony Left Row B Seat 3 and Balcony Right Row A Seat 4 with stalls seats held, one to five steps out, in frames of 758 x 662 and 358 x 554", async () => {
    const BALCONY = sample('balcony-2-levels');
    const state = stateOf(BALCONY);
    const g = geometryOf(state);
    const balcony = g.seats.filter((seat) => seat.levelId === 'balcony').map((seat) => seat.id);
    const cases: [string, string[]][] = [
      ['SL-A-5', ['SL-A-5', 'BR-A-1']],
      ['SL-A-2', ['SL-A-2', 'SR-A-3', ...balcony]],
      ['SR-A-5', ['SR-A-5', ...balcony]],
      ['BL-B-3', ['BL-B-3', 'SL-A-5', 'SR-A-2', 'SR-B-4']],
      ['BR-A-4', ['BR-A-4', 'SL-B-3', 'SR-A-5']],
    ];
    let below = 0;
    let above = 0;
    for (const [preset, size] of [
      ['desktop', [758, 662]],
      ['phone', [358, 554]],
    ] as const) {
      for (const [from, held] of cases) {
        const m = await mounted(BALCONY, { preset, size, held, state });
        ended.push(() => m.view.dispose());
        m.view.show('seat', from);
        await m.advance(1600);
        for (let step = 1; step <= 5; step += 1) {
          key(m.view, '-');
          await m.advance(400);
          const what = `${preset}, from ${from}, ${step} out`;
          const eye = m.eye();
          const own = seatOf(g, from);
          const back = eye.distanceTo(new Vector3(own.x - own.facing[0] * 0.1, own.floor + 1.15, own.z - own.facing[1] * 0.1)) > 1e-6;
          // Stepped back, the held seats whose pins' points are on the picture: shown where the floor is not above the eye.
          const expected: [string, number, number][] = [];
          for (const id of back ? held : []) {
            const seat = seatOf(g, id);
            const point = new Vector3(seat.x, seat.floor + 1.05, seat.z);
            const seen = point.clone().project(m.camera());
            const [x, y] = drawnAt(m.camera(), point, size[0], size[1]);
            if (!(seen.z > -1 && seen.z < 1 && x >= 0 && x <= size[0] && y >= 0 && y <= size[1])) continue;
            if (seat.floor > eye.y) below += 1;
            else {
              if (seat.levelId !== seatOf(g, from).levelId) above += 1;
              expected.push([id, x, y]);
            }
          }
          // Each pin shown stands at the point of a seat expected, and each seat expected has one.
          const pins = shownLabels(m.view, 'yours').map(labelAt);
          const whose = pins.map(([x, y]) => expected.find(([, ex, ey]) => Math.hypot(ex - x, ey - y) < 0.01)?.[0] ?? `astray at ${x}, ${y}`);
          expect(whose.sort(), what).toEqual(expected.map(([id]) => id).sort());
        }
        m.view.dispose();
      }
    }
    // Seats seen from under their floor, and seats of the other level seen from over it, were each on the picture.
    expect(below).toBeGreaterThan(50);
    expect(above).toBeGreaterThan(5);
  });

  it("stepped back from a seat, a held seat on the seat's own level keeps its pin wherever its point is on the picture, its floor above the eye or not: on the arena, one level, an open bowl with no floor over the eye, from Section 102 Row 1 Seat 1 and Section 119 Row 1 Seat 7 on its floor, with three seats across the bowl held, 3.1 m to 7.8 m up, and on the arena drawn as two levels, its 100s and its 200s, from Section 202 Row 1 Seat 10 and Section 231 Row 1 Seat 10 of the upper level, the second of the chart's levels, with four seats of the upper level across the bowl held, one to four steps out, in frames of 758 x 662 and 358 x 554", async () => {
    const ARENA = generateArena();
    // The same bowl drawn as two levels, the 100s with the floor and the stage, the 200s above them: the level of the seat whose view
    // it is, the upper, is not the chart's first.
    const bowl = ARENA.levels[0]!;
    const sections = bowl.sections ?? [];
    const SPLIT = {
      ...structuredClone(ARENA),
      levels: [
        { ...structuredClone(bowl), id: 'lower', name: 'Lower', sections: structuredClone(sections.filter((section) => section.id.startsWith('S1'))) },
        { id: 'upper', name: 'Upper', sections: structuredClone(sections.filter((section) => section.id.startsWith('S2'))) },
      ],
    };
    const charts: [typeof ARENA, [string, string[]][]][] = [
      [
        ARENA,
        [
          ['S102-R1-1', ['S102-R1-1', 'S127-R13-8', 'S232-R15-7', 'S240-R15-20']],
          ['S119-R1-7', ['S119-R1-7', 'S134-R13-1', 'S253-R9-5', 'S260-R15-20']],
        ],
      ],
      [
        SPLIT,
        [
          ['S202-R1-10', ['S202-R1-10', 'S231-R15-10', 'S232-R15-7', 'S240-R15-20', 'S260-R15-20']],
          ['S231-R1-10', ['S231-R1-10', 'S202-R15-10', 'S210-R10-5', 'S250-R12-12', 'S260-R15-20']],
        ],
      ],
    ];
    let above = 0;
    for (const [chart, cases] of charts) {
      const state = stateOf(chart);
      const g = geometryOf(state);
      for (const [preset, size] of [
        ['desktop', [758, 662]],
        ['phone', [358, 554]],
      ] as const) {
        for (const [from, held] of cases) {
          const m = await mounted(chart, { preset, size, held, state });
          ended.push(() => m.view.dispose());
          m.view.show('seat', from);
          await m.advance(2500);
          for (let step = 1; step <= 4; step += 1) {
            key(m.view, '-');
            await m.advance(500);
            const what = `${preset}, from ${from}, ${step} out`;
            const eye = m.eye();
            const own = seatOf(g, from);
            const back = eye.distanceTo(new Vector3(own.x - own.facing[0] * 0.1, own.floor + 1.15, own.z - own.facing[1] * 0.1)) > 1e-6;
            // Stepped back, every held seat whose pin's point is on the picture: all of one level, each shown.
            const expected: [string, number, number][] = [];
            for (const id of back ? held : []) {
              const seat = seatOf(g, id);
              expect(seat.levelId, what).toBe(own.levelId);
              const point = new Vector3(seat.x, seat.floor + 1.05, seat.z);
              const seen = point.clone().project(m.camera());
              const [x, y] = drawnAt(m.camera(), point, size[0], size[1]);
              if (!(seen.z > -1 && seen.z < 1 && x >= 0 && x <= size[0] && y >= 0 && y <= size[1])) continue;
              if (seat.floor > eye.y) above += 1;
              expected.push([id, x, y]);
            }
            const pins = shownLabels(m.view, 'yours').map(labelAt);
            const whose = pins.map(([x, y]) => expected.find(([, ex, ey]) => Math.hypot(ex - x, ey - y) < 0.01)?.[0] ?? `astray at ${x}, ${y}`);
            expect(whose.sort(), what).toEqual(expected.map(([id]) => id).sort());
          }
          m.view.dispose();
        }
      }
    }
    // Seats whose floors are above the stepped-back eye were on the picture: in each frame, from each seat, at each step back.
    expect(above).toBeGreaterThan(40);
  });

  it("under a band's highlight, every other band's captions are at 40%, by the category the map sells a place in, else the chart's; the pin, the stage and the rows' letters stay whole", async () => {
    // mixed-floor: the rows of S1 in band A, the standing area GA1 in band C.
    const MIXED = sample('mixed-floor');
    const m = await mounted(MIXED, { preset: 'desktop', held: ['S1-1-1'], state: stateOf(MIXED) });
    ended.push(() => m.view.dispose());
    const rows = (): string[] => shownLabels(m.view, 'row').map((label) => label.style.getPropertyValue('opacity'));
    const faintness = async (highlight: string | null, overlay?: Record<string, string>): Promise<Record<string, string>> => {
      const map = overlay === undefined ? null : ({ state: 'on_sale', chartHash: '', chartPath: '/chart.json', categories: {}, rules: { holdSeconds: 600, maxSeatsPerOrder: 10 }, overlay: { sections: overlay } } as const);
      m.update({ ...m.state(), map, highlight } as PickerState, ['S1-1-1']);
      await m.advance(50);
      return Object.fromEntries(shownLabels(m.view).filter((label) => !label.classList.contains('sp-venue-label-row')).map((label) => [label.textContent ?? '', label.style.getPropertyValue('opacity')]));
    };
    const S1 = 'Place S1Band · $25.00';
    const GA1 = 'Place GA1Band · $25.00Free: 3';
    expect(await faintness(null)).toEqual({ Yours: '', Stage: '', [S1]: '', [GA1]: '' });
    expect(rows().length).toBeGreaterThan(0);
    expect(await faintness('A')).toEqual({ Yours: '', Stage: '', [S1]: '', [GA1]: '0.4' });
    expect(await faintness('C')).toEqual({ Yours: '', Stage: '', [S1]: '0.4', [GA1]: '' });
    expect(rows().every((opacity) => opacity === '')).toBe(true);
    // The map sells S1 in band C: its caption names C, and is whole under C's highlight and faint under A's.
    expect(await faintness('C', { S1: 'C' })).toEqual({ Yours: '', Stage: '', [S1]: '', [GA1]: '' });
    expect(await faintness('A', { S1: 'C' })).toEqual({ Yours: '', Stage: '', [S1]: '0.4', [GA1]: '0.4' });
    // An overlay that names no text for a place leaves it in the chart's category.
    expect(await faintness('A', { S1: 7 } as unknown as Record<string, string>)).toEqual({ Yours: '', Stage: '', [S1]: '', [GA1]: '0.4' });
    expect(await faintness(null)).toEqual({ Yours: '', Stage: '', [S1]: '', [GA1]: '' });
  });

  it("an update that changes a caption's words or its place's band, and no chair, draws a frame, so that the captions follow it", async () => {
    // mixed-floor, nothing held (no ring calls for frames): GA1, a standing area in band C, says what is free in it.
    const MIXED = sample('mixed-floor');
    let free = 'Free: 3';
    vi.spyOn(WORDS, 'caption').mockImplementation((placeId) => ({ title: `Place ${placeId}`, detail: 'Band', free }));
    const m = await mounted(MIXED, { preset: 'desktop', state: stateOf(MIXED), run: 3000 });
    ended.push(() => m.view.dispose());
    const area = (): [string, string][] => shownLabels(m.view, 'caption').filter((label) => (label.textContent ?? '').includes('GA1')).map((label) => [label.textContent ?? '', label.style.getPropertyValue('opacity')]);
    expect(area()).toEqual([['Place GA1BandFree: 3', '']]);
    // Two places of GA1 are free now: the host's words say so, and the state is another; no chair changes.
    free = 'Free: 2';
    m.update({ ...m.state(), free: { GA1: { C: 2 } } } as unknown as PickerState);
    await m.advance(50);
    expect(area()).toEqual([['Place GA1BandFree: 2', '']]);
    // Under A's highlight GA1 is faint; the map's overlay then sells it in A, and it is whole.
    m.update({ ...m.state(), highlight: 'A' } as PickerState);
    await m.advance(50);
    expect(area()).toEqual([['Place GA1BandFree: 2', '0.4']]);
    const map = { state: 'on_sale', chartHash: '', chartPath: '/chart.json', categories: {}, rules: { holdSeconds: 600, maxSeatsPerOrder: 10 }, overlay: { sections: { GA1: 'A' } } };
    m.update({ ...m.state(), map } as unknown as PickerState);
    await m.advance(50);
    expect(area()).toEqual([['Place GA1BandFree: 2', '']]);
  });

  /** The colour of the chair at a seat, as the last frame of a mounted view drew it. */
  const chairColour = (m: Mounted, id: string): Color => {
    const [found] = instanceOf({ scene: { scene: m.scene() }, geometry: geometryOf(m.state()) } as unknown as Built, 'chairs:', id);
    if (found === undefined) throw new Error(`no chair at ${id}`);
    const made = new Color();
    found.mesh.getColorAt(found.index, made);
    return made;
  };

  it("the chairs of a section the map's overlay sells in another band are dimmed by that band, as its caption is: whole under its highlight, dimmed under the chart's", async () => {
    // theatre-50: S1 in band A, S2 in band B, every seat free. The overlay sells S2 in band C.
    const m = await mounted(THEATRE, { preset: 'desktop', state: stateOf(THEATRE), run: 3000 });
    ended.push(() => m.view.dispose());
    const colour = (id: string): Color => chairColour(m, id);
    const dim = (twin: string): Color => new Color(twin).lerp(new Color('#2a2a2e'), 0.7);
    const [A, B] = [COLOURS.chairs.A ?? '', COLOURS.chairs.B ?? ''];
    const caption = (): string => shownLabels(m.view, 'caption').find((label) => (label.textContent ?? '').includes('S2'))?.style.getPropertyValue('opacity') ?? 'none';
    const map = { state: 'on_sale', chartHash: '', chartPath: '/chart.json', categories: {}, rules: { holdSeconds: 600, maxSeatsPerOrder: 10 }, overlay: { sections: { S2: 'C' } } };
    // Without the overlay, under B's highlight: S2 whole, S1 dimmed.
    m.update({ ...m.state(), highlight: 'B' } as PickerState);
    await m.advance(50);
    expectColour(colour('S2-D-4'), new Color(B), 'S2 under B, no overlay');
    expectColour(colour('S1-B-4'), dim(A), 'S1 under B, no overlay');
    // Sold in C: under C's highlight S2's chairs are whole, as its caption is; under B's they are dimmed with it.
    m.update({ ...m.state(), map, highlight: 'C' } as unknown as PickerState);
    await m.advance(50);
    expectColour(colour('S2-D-4'), new Color(B), 'S2 sold in C, under C');
    expectColour(colour('S1-B-4'), dim(A), 'S1 under C');
    expect(caption()).toBe('');
    m.update({ ...m.state(), highlight: 'B' } as PickerState);
    await m.advance(50);
    expectColour(colour('S2-D-4'), dim(B), 'S2 sold in C, under B');
    expect(caption()).toBe('0.4');
  });

  it("a chair whose seat has a band of its own goes by it, as the map's seat does, unless the overlay names the seat or its place", async () => {
    // mixed-floor: S1 of band A with its Row 1 in band P; T1 of band B with T1-1 in band P. P has no chair colour of its own.
    const MIXED = sample('mixed-floor');
    const m = await mounted(MIXED, { preset: 'desktop', state: stateOf(MIXED), run: 3000 });
    ended.push(() => m.view.dispose());
    const dim = (twin: string): Color => new Color(twin).lerp(new Color('#2a2a2e'), 0.7);
    const [A, B, P] = [COLOURS.chairs.A ?? '', COLOURS.chairs.B ?? '', COLOURS.chairDefault];
    m.update({ ...m.state(), highlight: 'P' } as PickerState);
    await m.advance(50);
    expectColour(chairColour(m, 'S1-1-3'), new Color(P), 'Row 1, band P, under P');
    expectColour(chairColour(m, 'T1-1'), new Color(P), 'T1-1, band P, under P');
    expectColour(chairColour(m, 'S1-2-3'), dim(A), 'Row 2, band A, under P');
    expectColour(chairColour(m, 'T1-2'), dim(B), 'T1-2, band B, under P');
    // The overlay sells one seat of Row 2 in P, and T1 in A: the seat named goes by it, and so does every seat of T1.
    const map = { state: 'on_sale', chartHash: '', chartPath: '/chart.json', categories: {}, rules: { holdSeconds: 600, maxSeatsPerOrder: 10 }, overlay: { seats: { 'S1-2-3': 'P' }, sections: { T1: 'A' } } };
    m.update({ ...m.state(), map } as unknown as PickerState);
    await m.advance(50);
    expectColour(chairColour(m, 'S1-2-3'), new Color(A), 'Row 2 seat sold in P, under P');
    expectColour(chairColour(m, 'S1-2-4'), dim(A), 'Row 2 seat of A, under P');
    expectColour(chairColour(m, 'T1-1'), dim(P), 'T1-1 sold in A, under P');
  });

  it('a highlight that changes no chair still draws a frame, so that the captions follow it', async () => {
    // Every seat of theatre-50 taken: a highlight leaves every chair as it was. S1 is in band A, S2 in band B.
    const seatsOf = (placeId: string): string[] => THEATRE.levels.flatMap((level) => (level.sections ?? []).filter((section) => section.id === placeId).flatMap((section) => section.rows.flatMap((row) => row.seats.map((seat) => seat.id))));
    const m = await mounted(THEATRE, { preset: 'desktop', state: stateOf(THEATRE, { taken: { S1: seatsOf('S1'), S2: seatsOf('S2') } }), run: 3000 });
    ended.push(() => m.view.dispose());
    const drawn = m.gl.drawn.length;
    await m.advance(500);
    expect(m.gl.drawn.length).toBe(drawn);
    m.update({ ...m.state(), highlight: 'A' } as PickerState);
    await m.advance(50);
    expect(m.gl.drawn.length).toBe(drawn + 1);
    const faint = Object.fromEntries(shownLabels(m.view, 'caption').map((label) => [label.textContent ?? '', label.style.getPropertyValue('opacity')]));
    expect(faint).toEqual({ 'Place S1Band · $25.00': '', 'Place S2Band · $25.00': '0.4' });
  });
});
