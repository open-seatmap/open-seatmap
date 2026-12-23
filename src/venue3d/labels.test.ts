// @vitest-environment jsdom
// The words over the venue: which label wins where two overlap, how many are
// shown, where the rows' letters are, and that none is shown in the view from
// a seat, driven through `createLabels` and through the view the entry mounts.

import { Vector3 } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PickerState } from '../picker/index';
import { sample } from '../picker/rig.test';
import { LABELS_MOST, ROW_LETTERS_PX, captionAnchors, createLabels, stagePoint, type LabelSpot } from './labels';
import { stateOf } from './scene-rig.test';
import { WORDS, drag, drawnAt, geometryOf, mounted, shownLabels, wheel, type Mounted } from './view-rig.test';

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
  it('the Yours pin wins over a caption it overlaps; at most 60 labels; row letters from an 18 px row spacing; no label at all in the seat view', async () => {
    sized(80, 20);
    const layer = document.createElement('div');
    const labels = createLabels(layer);
    // The caption comes first, and the pin over the buyer's seat overlaps it: the pin is shown, the caption not.
    labels.draw([
      { key: 'caption:S1', kind: 'caption', parts: ['Stalls', 'Band · $25.00'], x: 100, y: 100 },
      { key: 'yours:S1-C-5', kind: 'yours', parts: ['Yours'], x: 120, y: 112 },
      { key: 'row:S1:A:0', kind: 'row', parts: ['A'], x: 400, y: 400 },
    ]);
    expect(visible(layer)).toEqual(['Yours', 'A']);
    // Apart, both are shown; the same label is kept, moved, and not made again.
    labels.draw([
      { key: 'caption:S1', kind: 'caption', parts: ['Stalls', 'Band · $25.00'], x: 100, y: 100 },
      { key: 'yours:S1-C-5', kind: 'yours', parts: ['Yours'], x: 300, y: 100 },
    ]);
    expect(visible(layer).sort()).toEqual(['StallsBand · $25.00', 'Yours']);
    expect(layer.children).toHaveLength(3);
    // A hundred letters, none overlapping: sixty are shown.
    const many: LabelSpot[] = Array.from({ length: 100 }, (_, k) => ({ key: `row:${k}`, kind: 'row', parts: [String(k)], x: (k % 10) * 100 + 50, y: Math.floor(k / 10) * 40 + 20 }));
    const grid = document.createElement('div');
    createLabels(grid).draw(many);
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
      return Object.fromEntries(shownLabels(m.view).filter((label) => !label.classList.contains('sp-venue-row')).map((label) => [label.textContent ?? '', label.style.getPropertyValue('opacity')]));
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
