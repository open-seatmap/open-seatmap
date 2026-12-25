// The 3D view of the venue in Chromium, drawing WebGL with SwiftShader, a
// renderer in software that draws the same pixels on every machine (the
// project `chromium-webgl`), on the page of the built site that shows it: the
// colours and the contact shadows a buyer sees, the plaques, the limits of the
// view from a seat, the stage's edge it shows above the frame's controls, how
// bright the lite tier draws a phone's view from the front row beside the full
// tier, the frames it draws, its frame made shorter by the foot, a browser
// with no WebGL, a context lost, the arena's build, what it draws, and what
// axe finds.
// Every other project skips these tests: they read pixels.
//
// A pixel is read where the test's own camera draws a point of the venue: the
// camera of the whole venue, rebuilt from the venue's geometry, which is built
// as the view builds it from the state of the page's picker, and from the
// frame's size and bands, as the view fits it. The test first holds that this
// camera draws the seats where the view says it does (`project`).

import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { Box3, PerspectiveCamera, Vector3 } from 'three';
import type { CameraPreset, Picker, PickerState, PickerView, VenueFailureCode, VenueStatus, VenueView } from '../src/picker/index';
import { formatString, type StringKey } from '../src/picker/strings';
import { CHAIR_TOP, chairFit } from '../src/venue3d/chair';
import { ZOOM_STEP, centreLine, fitOrbit, fitPoints, lookPose, orbitPose, placeCamera, seatLook, zoomedLook } from '../src/venue3d/camera';
import { buildVenueGeometry, type GeoSeat, type VenueGeometry } from '../src/venue3d/geometry';
import { resolveHeights } from '../src/venue3d/heights';
import { captionAnchors } from '../src/venue3d/labels';
import { longTaskLimit } from './long-tasks';

const text = (key: StringKey): string => formatString(undefined, key, {});

/** What the page hands its console and these tests (`site/venue3d/main.ts`). */
interface Demo {
  pickers: Picker[];
  view(): VenueView | undefined;
  mounted(): { start: number; end: number } | undefined;
  statuses: [VenueStatus, VenueFailureCode | undefined, number][];
  views: PickerView[];
}

declare global {
  interface Window {
    longTasks?: { start: number; duration: number }[];
    /** When the 3D view's renderer began and ended its own creation, as the page sees it (`comingUp`). */
    rendererMade?: { start: number; end: number };
    shot?: ImageData;
  }
}

type Rgb = [number, number, number];
type Point = { x: number; y: number };
type Inspected = ReturnType<VenueView['inspect']>;

const VIEW = '#picker .sp-venue-view';
/** The seat view's limits (`src/venue3d/camera.ts`): its turn either way, and its tilt down and up, in radians. */
const YAW = 1.25;
const PITCH = [-0.55, 0.45] as const;

test.beforeEach(() => {
  test.skip(test.info().project.name !== 'chromium-webgl', 'a deterministic WebGL renderer');
});

/** Opens the page with these switches. */
async function open(page: Page, query: string): Promise<void> {
  await page.goto(`/venue3d/?${query}`);
}

/**
 * Waits for the 3D view's first frame, then until its camera stands still: the same mode, field of view, turn and tilt,
 * and the same place on the screen for the chart's first seat, for a second, and then for a frame or two more. It waits
 * on the camera, not on the frames: over the whole venue a frame still comes for a state that changes what a label
 * says (what is free), and the camera does not move for it.
 */
async function settled(page: Page): Promise<void> {
  await expect(page.locator(`${VIEW}[data-ready]`)).toBeVisible({ timeout: 30_000 });
  const pose = (): Promise<string> =>
    page.evaluate(() => {
      const demo = window.demo as unknown as Demo;
      const view = demo.view();
      const first = demo.pickers[0]?.getState().index?.levels[0]?.sections?.[0]?.id;
      const seat = first === undefined ? undefined : demo.pickers[0]?.getState().sections[first]?.rows[0]?.seats[0]?.id;
      const now = view?.inspect();
      return JSON.stringify([now?.mode, now?.fovDeg, now?.yaw, now?.pitch, seat === undefined ? null : view?.project(seat)]);
    });
  let [before, still] = ['', 0];
  for (let tries = 0; tries < 80 && still < 2; tries += 1) {
    await page.waitForTimeout(500);
    const now = await pose();
    still = now === before ? still + 1 : 0;
    before = now;
  }
  await page.waitForTimeout(200);
}

/** Holds a seat through the picker, as a host's own control does, and waits for the hold to have it. */
async function hold(page: Page, seatId: string): Promise<void> {
  await page.evaluate((id) => (window.demo as unknown as Demo).pickers[0]?.toggleSeat(id), seatId);
  await expect
    .poll(() =>
      page.evaluate((id) => {
        const state = (window.demo as unknown as Demo).pickers[0]?.getState();
        return state !== undefined && !state.busy && (state.hold?.seats ?? []).some((seat) => seat.seatId === id);
      }, seatId),
    )
    .toBe(true);
}

const inspect = (page: Page): Promise<Inspected> => page.evaluate(() => (window.demo as unknown as Demo).view()?.inspect() as Inspected);

/** The venue's geometry, built as the view builds it, from the state of the page's picker. */
async function geometryOf(page: Page): Promise<VenueGeometry> {
  const state = await page.evaluate(() => {
    const { index, sections, levels, level } = (window.demo as unknown as Demo).pickers[0]?.getState() as PickerState;
    return { index, sections, levels, level };
  });
  return buildVenueGeometry(state as unknown as PickerState, resolveHeights(state as unknown as PickerState));
}

const seatOf = (g: VenueGeometry, id: string): GeoSeat => {
  const found = g.seats.find((seat) => seat.id === id);
  if (found === undefined) throw new Error(`no seat ${id}`);
  return found;
};

/** The boxes of what lies over the canvas, in CSS pixels from its corner, 4 px wider each way: no pixel of the venue is read there. */
function overlays(page: Page, labels: boolean): Promise<(readonly [number, number, number, number])[]> {
  return page.evaluate(
    ([selector, withLabels]) => {
      const origin = (document.querySelector(selector) as HTMLElement).getBoundingClientRect();
      const parts = [...document.querySelectorAll(`#picker .sp-overlay, #picker .sp-venue-caption, #picker .sp-venue-controls button, #picker .sp-venue-foot${withLabels ? ', #picker .sp-venue-label' : ''}`)];
      return parts
        .filter((part) => getComputedStyle(part).visibility !== 'hidden')
        .map((part) => {
          const rect = part.getBoundingClientRect();
          return [rect.left - origin.left - 4, rect.top - origin.top - 4, rect.right - origin.left + 4, rect.bottom - origin.top + 4] as const;
        });
    },
    [VIEW, labels] as const,
  );
}

const inside = (boxes: readonly (readonly [number, number, number, number])[], point: Point): boolean => boxes.some(([left, top, right, bottom]) => point.x >= left && point.x <= right && point.y >= top && point.y <= bottom);

/**
 * The size of the view, and the bands of the frame the view is fitted inside, measured as the picker measures them: at
 * the top, down to the foot of the bar, then the slot; at the bottom, the foot's, reaching up to the top of the toggle
 * and the zoom buttons over it.
 */
function frameOf(page: Page): Promise<{ w: number; h: number; insets: { top: number; right: number; bottom: number; left: number } }> {
  return page.evaluate((selector) => {
    const view = document.querySelector(selector) as HTMLElement;
    const stage = (document.querySelector('#picker .sp-venue-stage') as HTMLElement).getBoundingClientRect();
    const below = (part: Element | null): number => {
      const rect = part?.getBoundingClientRect();
      return rect !== undefined && rect.height > 0 ? rect.bottom - stage.top : 0;
    };
    const foot = (document.querySelector('#picker .sp-venue-foot') as HTMLElement).getBoundingClientRect();
    const controls = (document.querySelector('#picker .sp-venue-controls') as HTMLElement).getBoundingClientRect();
    const top = Math.max(0, Math.ceil(Math.max(below(document.querySelector('#picker .sp-venue .sp-overlay')), below(document.querySelector('#picker .sp-venue .sp-overlay-slot')))));
    const bottom = foot.height > 0 ? Math.max(0, Math.ceil(stage.bottom - foot.top)) : 0;
    const over = controls.height > 0 ? Math.ceil(stage.bottom - controls.top) : 0;
    return { w: view.clientWidth, h: view.clientHeight, insets: { top, right: 0, bottom: Math.max(bottom, over), left: 0 } };
  }, VIEW);
}

/**
 * The test's camera of the whole venue: the venue fitted in the frame as the view fits it, with a preset's pose, at the
 * size of the view and inside the bands the frame's bar, its foot and the view's controls take (`frameOf`); and whether
 * something lies over a point of the canvas. It first holds that this camera draws three seats where the view says it does.
 */
async function cameraOf(page: Page, zoomedOut = 0, preset: CameraPreset = 'desktop'): Promise<{ g: VenueGeometry; at: (point: Vector3) => Point; covered: (point: Point) => boolean; camera: PerspectiveCamera; frame: { w: number; h: number } }> {
  const g = await geometryOf(page);
  const frame = await frameOf(page);
  const points = fitPoints(g, captionAnchors(g));
  const fitted = fitOrbit(points, centreLine(g, points), preset, frame.w, frame.h, frame.insets, new PerspectiveCamera());
  // Zoomed out by the view's button, each step 1.35 times as far, to at most 1.5 times, about the orbit's point, which
  // the view holds in the box of the seats' floors, a metre wider each way, from a metre under to 3 m over.
  const floors = new Box3();
  for (const tread of g.treads) for (let k = 0; k + 1 < tread.path.length; k += 2) floors.expandByPoint(new Vector3(tread.path[k] ?? 0, tread.top, tread.path[k + 1] ?? 0));
  for (const seat of g.seats) if (seat.rowId === null) floors.expandByPoint(new Vector3(seat.x, seat.floor, seat.z));
  const held = floors.isEmpty() ? fitted.at : fitted.at.clone().clamp(floors.min.clone().subScalar(1), floors.max.clone().add(new Vector3(1, 3, 1)));
  const orbit = zoomedOut === 0 ? fitted : { ...fitted, at: held, dist: Math.min(fitted.dist * 1.5, fitted.dist * 1.35 ** zoomedOut) };
  const camera = new PerspectiveCamera();
  placeCamera(camera, orbitPose(orbit), frame.w, frame.h, frame.insets, 1000);
  const at = (point: Vector3): Point => {
    const seen = point.clone().project(camera);
    return { x: ((seen.x + 1) / 2) * frame.w, y: ((1 - seen.y) / 2) * frame.h };
  };
  const probes = [g.seats[0], g.seats[g.seats.length >> 1], g.seats[g.seats.length - 1]].filter((seat): seat is GeoSeat => seat !== undefined);
  const told = await page.evaluate((ids) => ids.map((id) => (window.demo as unknown as Demo).view()?.project(id) ?? null), probes.map((seat) => seat.id));
  probes.forEach((seat, k) => {
    const mine = at(new Vector3(seat.x, seat.floor + 0.62, seat.z));
    const theirs = told[k];
    expect(theirs, seat.id).not.toBeNull();
    expect(Math.hypot(mine.x - (theirs?.x ?? NaN), mine.y - (theirs?.y ?? NaN)), `the test's camera draws ${seat.id} where the view does`).toBeLessThan(0.5);
  });
  const boxes = await overlays(page, true);
  return { g, at, covered: (point) => inside(boxes, point), camera, frame };
}

/** The canvas as a screenshot shows it, read in the page: the colour of each point asked for, in CSS pixels, and how many pixels are near a colour. */
async function pixelsOf(page: Page): Promise<{ read: (points: Point[]) => Promise<Rgb[]>; count: (near: Rgb, within: number, exclude: (point: Point) => boolean) => Promise<number> }> {
  const png = await page.locator(`${VIEW} canvas`).screenshot();
  await page.evaluate(async (b64) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d') as CanvasRenderingContext2D;
    context.drawImage(bitmap, 0, 0);
    window.shot = context.getImageData(0, 0, canvas.width, canvas.height);
  }, png.toString('base64'));
  const read = (points: Point[]): Promise<Rgb[]> =>
    page.evaluate((asked) => {
      const shot = window.shot as ImageData;
      return asked.map(({ x, y }) => {
        const k = (Math.round(y) * shot.width + Math.round(x)) * 4;
        return [shot.data[k] ?? 0, shot.data[k + 1] ?? 0, shot.data[k + 2] ?? 0] as Rgb;
      });
    }, points);
  // Every pixel within `within` of a colour, channel by channel, but where `exclude` says so.
  const count = async (near: Rgb, within: number, exclude: (point: Point) => boolean): Promise<number> => {
    const found = await page.evaluate(
      ([rgb, most]) => {
        const shot = window.shot as ImageData;
        const points: Point[] = [];
        for (let y = 0; y < shot.height; y += 1) {
          for (let x = 0; x < shot.width; x += 1) {
            const k = (y * shot.width + x) * 4;
            if ([0, 1, 2].every((c) => Math.abs((shot.data[k + c] ?? 0) - (rgb[c] ?? 0)) <= most)) points.push({ x, y });
          }
        }
        return points;
      },
      [near, within] as const,
    );
    return found.filter((point) => !exclude(point)).length;
  };
  return { read, count };
}

const linear = (channel: number): number => {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
};

/** The relative luminance of an sRGB colour. */
const luminance = ([r, g, b]: Rgb): number => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);

/** CIE76: the distance of two sRGB colours in CIELAB, white D65. */
function deltaE76(a: Rgb, b: Rgb): number {
  const lab = ([r, g, bl]: Rgb): [number, number, number] => {
    const [R, G, B] = [linear(r), linear(g), linear(bl)];
    const f = (t: number): number => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
    const [fx, fy, fz] = [(0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047, 0.2126 * R + 0.7152 * G + 0.0722 * B, (0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883].map(f) as [number, number, number];
    return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
  };
  const [p, q] = [lab(a), lab(b)];
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

/**
 * The top of a chair's back cushion, which is seen over the chair's back from behind the seats: the middle of its top
 * face, about 0.98 m over the floor and 0.34 m behind the seat's point. The cushion is 0.50 m tall and 0.07 m deep and
 * leans back 12° from its foot, 0.50 m up and 0.20 m behind the point; the chair is as deep as its row lets it be
 * (`chairFit`).
 */
function cushionTop(seat: GeoSeat): Vector3 {
  const tilt = (-12 * Math.PI) / 180;
  const [up, behind] = [0.5, 0.035];
  const height = 0.5 + up * Math.cos(tilt) + behind * Math.sin(tilt);
  const back = (-0.2 + up * Math.sin(tilt) - behind * Math.cos(tilt)) * chairFit(seat.spacing, seat.rowSpacing).depth;
  return new Vector3(seat.x + seat.facing[0] * back, seat.floor + height, seat.z + seat.facing[1] * back);
}

/** The brightest pixel within 2 px of a point: the cushion's top face is a band a few pixels high. */
async function brightest(read: (points: Point[]) => Promise<Rgb[]>, point: Point): Promise<Rgb> {
  const around: Point[] = [];
  for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) around.push({ x: point.x + dx, y: point.y + dy });
  const colours = await read(around);
  return colours.reduce((best, colour) => (luminance(colour) > luminance(best) ? colour : best));
}

/** The mean luminance of the 3 × 3 pixels about a point. */
async function patch(read: (points: Point[]) => Promise<Rgb[]>, point: Point): Promise<number> {
  const around: Point[] = [];
  for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) around.push({ x: point.x + dx, y: point.y + dy });
  const colours = await read(around);
  return colours.reduce((sum, colour) => sum + luminance(colour), 0) / colours.length;
}

/** What axe finds in the parts of the page named, by the rules of WCAG 2.1 A and AA. */
async function violations(page: Page, parts: string[]): Promise<{ id: string; targets: string[] }[]> {
  let builder = new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']);
  for (const part of parts) builder = builder.include(part);
  const results = await builder.analyze();
  return results.violations.map((violation) => ({ id: violation.id, targets: violation.nodes.map((node) => node.target.join(' ')) }));
}

test('the held chair is the brightest seat of its row', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page, 'chart=theatre-50&tier=lite&view=venue3d');
  await settled(page);
  await hold(page, 'S1-C-3');
  // The view flies to the seat held; the whole venue shows its row.
  await page.evaluate(() => (window.demo as unknown as Demo).view()?.show('overview'));
  await expect.poll(async () => (await inspect(page)).mode).toBe('overview');
  await settled(page);
  const { g, at, covered } = await cameraOf(page);
  const { read } = await pixelsOf(page);
  const row = g.seats.filter((seat) => seat.rowId === 'S1-C' && !seat.flags.includes('wheelchair'));
  expect(row.length).toBe(10);
  // Each cushion of the row that nothing lies over (a row's letter stands beside its end seats), the held one among them.
  const shine = new Map<string, number>();
  for (const seat of row) {
    const point = at(cushionTop(seat));
    if (!covered(point)) shine.set(seat.id, luminance(await brightest(read, point)));
  }
  expect(shine.has('S1-C-3')).toBe(true);
  expect(shine.size).toBeGreaterThanOrEqual(7);
  const held = shine.get('S1-C-3') ?? 0;
  const others = Math.max(...[...shine].filter(([id]) => id !== 'S1-C-3').map(([, value]) => value));
  expect(others, JSON.stringify([...shine])).toBeGreaterThan(0);
  expect(held / others, JSON.stringify([...shine])).toBeGreaterThanOrEqual(1.3);
});

test("a cushion pixel of each band keeps ΔE76 ≥ 15 from the other band's", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page, 'chart=theatre-50&tier=lite&view=venue3d');
  await settled(page);
  const { g, at, covered } = await cameraOf(page);
  const { read } = await pixelsOf(page);
  // Band A sells the stalls (S1), band B the circle (S2).
  const [a, b] = [seatOf(g, 'S1-B-5'), seatOf(g, 'S2-E-5')];
  expect([a.category, b.category]).toEqual(['A', 'B']);
  for (const seat of [a, b]) expect(covered(at(cushionTop(seat))), seat.id).toBe(false);
  const [ca, cb] = [await brightest(read, at(cushionTop(a))), await brightest(read, at(cushionTop(b)))];
  // Each is a cushion, lit, not the dark of the room.
  expect(luminance(ca), JSON.stringify(ca)).toBeGreaterThan(0.01);
  expect(luminance(cb), JSON.stringify(cb)).toBeGreaterThan(0.01);
  expect(deltaE76(ca, cb), JSON.stringify([ca, cb])).toBeGreaterThanOrEqual(15);
});

for (const tier of ['lite', 'full'] as const) {
  test(`${tier}: the floor right under a chair is darker than open floor (its contact shadow)`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await open(page, `chart=theatre-50&tier=${tier}&view=venue3d`);
    await settled(page);
    expect((await inspect(page)).tier).toBe(tier);
    // A step out, so that the floor behind the rows is not under the frame's foot.
    await page.evaluate(() => (window.demo as unknown as Demo).view()?.zoom(-1));
    await settled(page);
    const { g, at, covered } = await cameraOf(page, 1);
    const { read } = await pixelsOf(page);
    // The middle chairs of the row nearest the camera, whose floor is seen under them from behind, between their legs.
    const last = g.seats.reduce((far, seat) => (seat.z > far.z ? seat : far));
    const row = g.seats.filter((seat) => seat.rowId === last.rowId && !seat.flags.includes('wheelchair')).sort((p, q) => p.x - q.x);
    const middle = row.slice(Math.max(0, (row.length >> 1) - 2), (row.length >> 1) + 2);
    const under: number[] = [];
    for (const seat of middle) {
      const point = at(new Vector3(seat.x, seat.floor, seat.z));
      if (!covered(point)) under.push(await patch(read, point));
    }
    // Open floor 2 m clear of every seat, 0.3 m in from the room's walls and off the stage: in this room, beside the stage.
    const room = g.room;
    const stage = g.stage?.outline ?? [];
    const onStage = (x: number, z: number): boolean => {
      let within = false;
      for (let i = 0, j = stage.length - 2; i < stage.length; j = i, i += 2) {
        const [xi, zi, xj, zj] = [stage[i] ?? 0, stage[i + 1] ?? 0, stage[j] ?? 0, stage[j + 1] ?? 0];
        if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) within = !within;
      }
      return within;
    };
    const size = await page.locator(`${VIEW} canvas`).boundingBox();
    const clear: number[] = [];
    for (let x = room.minX + 0.3; x <= room.maxX - 0.3; x += 0.4) {
      for (let z = room.minZ + 0.3; z <= room.maxZ - 0.3; z += 0.4) {
        if (onStage(x, z) || !g.seats.every((seat) => Math.hypot(seat.x - x, seat.z - z) >= 2)) continue;
        const point = at(new Vector3(x, room.floor, z));
        if (size !== null && point.x >= 2 && point.y >= 2 && point.x <= size.width - 2 && point.y <= size.height - 2 && !covered(point)) clear.push(await patch(read, point));
      }
    }
    // That floor is nearer the stage's lights than the seats' is. The floor 0.5 to 1.3 m behind the row, past every
    // contact shadow and lit as the floor under its chairs is, is open floor too, and the shadow is held to both.
    const behind: number[] = [];
    for (const seat of middle) {
      for (const away of [0.5, 0.9, 1.3]) {
        const point = at(new Vector3(seat.x, room.floor, last.z + away));
        if (size !== null && point.y <= size.height - 2 && !covered(point)) behind.push(await patch(read, point));
      }
    }
    expect(under.length).toBeGreaterThanOrEqual(2);
    expect(clear.length).toBeGreaterThanOrEqual(8);
    expect(behind.length).toBeGreaterThanOrEqual(4);
    const median = (values: number[]): number => [...values].sort((p, q) => p - q)[values.length >> 1] ?? NaN;
    const [shadowed, bare, near] = [median(under), median(clear), median(behind)];
    const said = JSON.stringify({ under, clear, behind });
    test.info().annotations.push({ type: 'luminance', description: `${tier}: under a chair ${shadowed.toFixed(5)}, open floor 2 m clear ${bare.toFixed(5)}, behind the row ${near.toFixed(5)}` });
    expect(Math.min(bare, near), said).toBeGreaterThan(0);
    expect(shadowed / bare, said).toBeLessThanOrEqual(0.92);
    expect(shadowed / near, said).toBeLessThanOrEqual(0.92);
  });
}

test('plaques show from a 10 px pitch and are gone in the view from a seat', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page, 'chart=theatre-50&tier=lite&view=venue3d&taken=S1-A-4');
  await settled(page);
  const { g, at, covered } = await cameraOf(page);
  const taken = seatOf(g, 'S1-A-4');
  const pitch = await page.evaluate(() => {
    const view = (window.demo as unknown as Demo).view();
    const [p, q] = [view?.project('S1-A-4'), view?.project('S1-A-5')];
    return p === null || q === null || p === undefined || q === undefined ? 0 : Math.hypot(p.x - q.x, p.y - q.y);
  });
  expect(pitch).toBeGreaterThanOrEqual(10);
  // The taken plaque is the map's taken mark, filled in the default theme's seatTakenFill (#D0D7DE), over the chair.
  const FILL: Rgb = [0xd0, 0xd7, 0xde];
  const over = at(new Vector3(taken.x, taken.floor + CHAIR_TOP + 0.06, taken.z));
  const near = (point: Point): boolean => Math.abs(point.x - over.x) <= 14 && point.y >= over.y - 24 && point.y <= over.y + 4;
  const overview = await pixelsOf(page);
  expect(await overview.count(FILL, 24, (point) => covered(point) || !near(point))).toBeGreaterThanOrEqual(8);
  // The view from a seat of the circle behind it, tilted down by the keys until the taken chair is in the picture: no
  // plaque anywhere.
  await page.evaluate(() => (window.demo as unknown as Demo).view()?.show('seat', 'S2-E-4'));
  await expect.poll(async () => (await inspect(page)).mode).toBe('seat');
  await page.locator(VIEW).focus();
  for (let press = 0; press < 5; press += 1) await page.keyboard.press('ArrowDown');
  await settled(page);
  expect(await page.evaluate(() => (window.demo as unknown as Demo).view()?.project('S1-A-4') ?? null)).not.toBeNull();
  const boxes = await overlays(page, false);
  const seatView = await pixelsOf(page);
  // Nothing counted where the page shows through the frame's rounded corners, within 16 px of the canvas's edges.
  const size = await page.locator(`${VIEW} canvas`).boundingBox();
  const edge = (point: Point): boolean => size === null || point.x < 16 || point.y < 16 || point.x > size.width - 16 || point.y > size.height - 16;
  expect(await seatView.count(FILL, 24, (point) => inside(boxes, point) || edge(point))).toBe(0);
});

test('after 20 wheel zooms each way the seat view stays between max(15°, default / 3) and min(default × 1.5, 90°), past which a zoom out steps the eye back, and yaw and pitch stay inside their limits after long drags', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page, 'chart=theatre-50&tier=lite&view=venue3d');
  await settled(page);
  await hold(page, 'S1-C-5');
  await expect.poll(async () => (await inspect(page)).mode).toBe('seat');
  const fov0 = (await inspect(page)).fovDeg;
  const [least, most] = [Math.max(15, fov0 / 3), Math.min(fov0 * 1.5, 90)];
  const box = await page.locator(`${VIEW} canvas`).boundingBox();
  if (box === null) throw new Error('the canvas has no box');
  const [cx, cy] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(cx, cy);
  for (const [deltaY, end] of [[-300, least], [300, most]] as const) {
    for (let turn = 0; turn < 20; turn += 1) {
      await page.mouse.wheel(0, deltaY);
      const now = await inspect(page);
      expect(now.mode).toBe('seat');
      expect(now.fovDeg).toBeGreaterThanOrEqual(least - 1e-9);
      expect(now.fovDeg).toBeLessThanOrEqual(most + 1e-9);
    }
    expect((await inspect(page)).fovDeg).toBeCloseTo(end, 6);
  }
  // Past the widest, the turns out stepped the eye back: a turn in brings it forward, the field of view still the
  // widest, so that the seat ahead is drawn elsewhere.
  const ahead = (): Promise<Point | null> => page.evaluate(() => (window.demo as unknown as Demo).view()?.project('S1-B-5') ?? null);
  const back = await ahead();
  await page.mouse.wheel(0, -300);
  const forward = await ahead();
  expect((await inspect(page)).fovDeg).toBeCloseTo(most, 6);
  expect(back).not.toBeNull();
  expect(forward).not.toBeNull();
  expect(forward).not.toEqual(back);
  // Long drags each way, far past the limits: the camera stops at each.
  const drag = async (dx: number, dy: number): Promise<Inspected> => {
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + dx, cy + dy, { steps: 12 });
    await page.mouse.up();
    return inspect(page);
  };
  for (const [dx, dy] of [[3000, 0], [-6000, 0], [0, 3000], [0, -6000]] as const) {
    const now = await drag(dx, dy);
    expect(now.mode).toBe('seat');
    expect(Math.abs(now.yaw)).toBeLessThanOrEqual(YAW + 1e-9);
    expect(now.pitch).toBeGreaterThanOrEqual(PITCH[0] - 1e-9);
    expect(now.pitch).toBeLessThanOrEqual(PITCH[1] + 1e-9);
    if (dx !== 0) expect(Math.abs(now.yaw)).toBeCloseTo(YAW, 6);
    else expect(PITCH.some((limit) => Math.abs(now.pitch - limit) < 1e-6)).toBe(true);
  }
  // The view is still there: the drags were not judged too slow for the device.
  expect(await page.evaluate(() => (window.demo as unknown as Demo).statuses.map(([status]) => status))).not.toContain('failed');
});

for (const [frame, preset, size] of [
  ['the phone frame', 'phone', { width: 390, height: 760 }],
  ['the desktop frame', 'desktop', { width: 1280, height: 800 }],
] as const) {
  test(`in ${frame}, the view from Stalls Row A Seat 5 draws the middle of the stage's front edge, at the deck, above the toggle and the zoom buttons`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize(size);
    await open(page, 'chart=theatre-50&tier=lite&view=venue3d');
    await settled(page);
    // The test's camera of the whole venue draws seats where the view does: its bands are the view's.
    await cameraOf(page, 0, preset);
    await hold(page, 'S1-A-5');
    await expect.poll(async () => (await inspect(page)).mode).toBe('seat');
    await settled(page);
    const g = await geometryOf(page);
    const { w, h, insets } = await frameOf(page);
    const look = seatLook(seatOf(g, 'S1-A-5'), g, w, h, insets);
    const now = await inspect(page);
    expect([now.yaw, now.fovDeg]).toEqual([0, look.fov]);
    expect(Math.abs(now.pitch - look.pitch), 'the view tilts as the test does, with the same bands').toBeLessThan(1e-9);
    const camera = new PerspectiveCamera();
    placeCamera(camera, lookPose(look), w, h, insets, 1000);
    const stage = g.stage;
    if (stage === null) throw new Error('no stage');
    const seen = new Vector3((stage.front[0] + stage.front[2]) / 2, stage.top, (stage.front[1] + stage.front[3]) / 2).project(camera);
    const edge = { x: ((seen.x + 1) / 2) * w, y: ((1 - seen.y) / 2) * h };
    // The controls of the view, where they lie on its canvas.
    const controls = await page.evaluate((selector) => {
      const origin = (document.querySelector(selector) as HTMLElement).getBoundingClientRect();
      return [...document.querySelectorAll<HTMLElement>('#picker .sp-venue-controls button')]
        .filter((button) => button.offsetParent !== null && getComputedStyle(button).visibility !== 'hidden')
        .map((button) => ({ name: button.textContent ?? '', top: button.getBoundingClientRect().top - origin.top }));
    }, VIEW);
    expect(controls.map(({ name }) => name)).toEqual([text('venue3d.wholeVenue'), text('map.zoomIn'), text('map.zoomOut')]);
    const where = JSON.stringify({ edge, w, h, insets, controls });
    expect(edge.x, where).toBeGreaterThan(0);
    expect(edge.x, where).toBeLessThan(w);
    expect(edge.y, where).toBeGreaterThan(insets.top);
    for (const control of controls) expect(edge.y, `${control.name}: ${where}`).toBeLessThan(control.top);
    test.info().annotations.push({ type: 'edge', description: where });
  });

  test(`in ${frame}, stepped back from Stalls Row A Seat 5, held, the pin stands over the seat's own chair as over the whole venue, under the caption and the controls, and is gone at the seat's own eye`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize(size);
    await open(page, 'chart=theatre-50&tier=lite&view=venue3d');
    await settled(page);
    await hold(page, 'S1-A-5');
    await expect.poll(async () => (await inspect(page)).mode).toBe('seat');
    await settled(page);
    // The labels shown, each with its box on the view's canvas and the words it says.
    const shown = (): Promise<{ kind: string; text: string; left: number; top: number; right: number; bottom: number }[]> =>
      page.evaluate((selector) => {
        const origin = (document.querySelector(selector) as HTMLElement).getBoundingClientRect();
        return [...document.querySelectorAll<HTMLElement>('#picker .sp-venue-label')]
          .filter((label) => label.style.getPropertyValue('visibility') === 'visible')
          .map((label) => {
            const box = label.getBoundingClientRect();
            return { kind: label.className, text: label.textContent ?? '', left: box.left - origin.left, top: box.top - origin.top, right: box.right - origin.left, bottom: box.bottom - origin.top };
          });
      }, VIEW);
    expect(await shown()).toEqual([]);
    // Three steps out, by the key, as the walk took them: the eye steps back from the seat's.
    await page.locator(VIEW).focus();
    for (let press = 0; press < 3; press += 1) await page.keyboard.press('-');
    await settled(page);
    const g = await geometryOf(page);
    const { w, h, insets } = await frameOf(page);
    const seat = seatOf(g, 'S1-A-5');
    let look = seatLook(seat, g, w, h, insets);
    for (let press = 0; press < 3; press += 1) look = zoomedLook(look, 1 / ZOOM_STEP);
    expect(look.back).toBeGreaterThan(0);
    const camera = new PerspectiveCamera();
    placeCamera(camera, lookPose(look), w, h, insets, 1000);
    const seen = new Vector3(seat.x, seat.floor + 1.05, seat.z).project(camera);
    const point = { x: ((seen.x + 1) / 2) * w, y: ((1 - seen.y) / 2) * h };
    // The pin alone, its words the host's, its foot's middle, where its arrow points down from, at its point 1.05 m over
    // the seat's floor, as over the whole venue.
    const [pin, ...more] = await shown();
    const where = JSON.stringify({ pin, point, w, h, insets });
    expect(more, where).toEqual([]);
    expect([pin?.kind, pin?.text], where).toEqual(['sp-venue-label sp-venue-label-yours', text('seat.yours')]);
    expect(Math.abs(((pin?.left ?? NaN) + (pin?.right ?? NaN)) / 2 - point.x), where).toBeLessThan(1);
    expect(Math.abs((pin?.bottom ?? NaN) - point.y), where).toBeLessThan(1);
    test.info().annotations.push({ type: 'pin', description: where });
    // The caption and the controls lie over the labels, as over the whole venue: the pin moved under the middle of each
    // is not what the page finds there, either taking the pointer for the test (the caption and the labels take none).
    const under = await page.evaluate(() => {
      const label = [...document.querySelectorAll<HTMLElement>('#picker .sp-venue-label-yours')].find((one) => one.style.getPropertyValue('visibility') === 'visible');
      const layer = label?.parentElement?.getBoundingClientRect();
      if (label === undefined || layer === undefined) return null;
      label.style.setProperty('pointer-events', 'auto');
      return [...document.querySelectorAll<HTMLElement>('#picker .sp-venue-caption, #picker .sp-venue-controls button')]
        .filter((part) => part.offsetParent !== null && getComputedStyle(part).visibility !== 'hidden')
        .map((part) => {
          part.style.setProperty('pointer-events', 'auto');
          const box = part.getBoundingClientRect();
          const [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
          label.style.setProperty('transform', `translate(${x - layer.left - label.offsetWidth / 2}px, ${y - layer.top - label.offsetHeight / 2}px)`);
          const found = document.elementFromPoint(x, y);
          return [part.className, found !== null && part.contains(found), found !== null && label.contains(found)] as const;
        });
    });
    expect(under?.length).toBeGreaterThanOrEqual(3);
    expect(under?.filter(([, covered, pinned]) => !covered || pinned)).toEqual([]);
    // Three steps in bring the eye back to the seat's own: no label.
    for (let press = 0; press < 3; press += 1) await page.keyboard.press('+');
    await settled(page);
    expect(await shown()).toEqual([]);
  });

  test(`in ${frame}, stepped back from Stalls Row A Seat 10, at the side, held, the pin's box lies inside the view at every step, its arrow's tip on the seat's point, where in the phone frame it ran past the view's right edge`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize(size);
    await open(page, 'chart=theatre-50&tier=lite&view=venue3d');
    await settled(page);
    await hold(page, 'S1-A-10');
    await expect.poll(async () => (await inspect(page)).mode).toBe('seat');
    await settled(page);
    await page.locator(VIEW).focus();
    const g = await geometryOf(page);
    const { w, h, insets } = await frameOf(page);
    const seat = seatOf(g, 'S1-A-10');
    let look = seatLook(seat, g, w, h, insets);
    let moved = 0;
    for (let press = 1; press <= 4; press += 1) {
      await page.keyboard.press('-');
      await settled(page);
      look = zoomedLook(look, 1 / ZOOM_STEP, true);
      if (look.back === 0) continue;
      const camera = new PerspectiveCamera();
      placeCamera(camera, lookPose(look), w, h, insets, 1000);
      const seen = new Vector3(seat.x, seat.floor + 1.05, seat.z).project(camera);
      const point = { x: ((seen.x + 1) / 2) * w, y: ((1 - seen.y) / 2) * h };
      // The pin's box on the view's canvas, and its arrow's tip: the middle of its `::after`, which is 12 px wide.
      const pin = await page.evaluate((selector) => {
        const origin = (document.querySelector(selector) as HTMLElement).getBoundingClientRect();
        const label = [...document.querySelectorAll<HTMLElement>('#picker .sp-venue-label-yours')].find((one) => one.style.getPropertyValue('visibility') === 'visible');
        if (label === undefined) return null;
        const box = label.getBoundingClientRect();
        const arrow = getComputedStyle(label, '::after');
        return { left: box.left - origin.left, right: box.right - origin.left, bottom: box.bottom - origin.top, tip: box.left - origin.left + Number.parseFloat(arrow.left) + Number.parseFloat(arrow.marginLeft) + 6 };
      }, VIEW);
      const where = JSON.stringify({ press, pin, point, w, h });
      if (point.x < 0 || point.x > w || point.y < 0 || point.y > h) continue;
      expect(pin, where).not.toBeNull();
      expect(pin?.left ?? NaN, where).toBeGreaterThanOrEqual(-0.5);
      expect(pin?.right ?? NaN, where).toBeLessThanOrEqual(w + 0.5);
      expect(Math.abs((pin?.bottom ?? NaN) - point.y), where).toBeLessThan(1);
      // On the point, but where the point is nearer the pin's side than half the arrow: there the arrow keeps inside it.
      expect(Math.abs((pin?.tip ?? NaN) - Math.min(Math.max(point.x, (pin?.left ?? NaN) + 6), (pin?.right ?? NaN) - 6)), where).toBeLessThan(1);
      if (Math.abs(((pin?.left ?? NaN) + (pin?.right ?? NaN)) / 2 - point.x) > 1) moved += 1;
      test.info().annotations.push({ type: 'pin at the side', description: where });
    }
    if (preset === 'phone') expect(moved).toBeGreaterThan(0);
  });
}

/** Hides what lies over the 3D view's canvas, or shows it again: the bar, the slot, the caption, the controls, the labels, the frame's foot and the picker's. */
async function bare(page: Page, hidden: boolean): Promise<void> {
  await page.evaluate((on) => {
    document.getElementById('test-bare')?.remove();
    if (!on) return;
    const style = document.createElement('style');
    style.id = 'test-bare';
    style.textContent = '#picker .sp-overlay, #picker .sp-overlay-slot, #picker .sp-venue-caption, #picker .sp-venue-controls, #picker .sp-venue-labels, #picker .sp-venue-label, #picker .sp-venue-foot, #picker .sp-foot { visibility: hidden !important; }';
    document.head.append(style);
  }, hidden);
}

/**
 * The pixels where a camera draws a grid of points 0.1 m apart inside an outline of X and Z pairs, at a height: once
 * each, those in front of it, in its `w` × `h` picture and more than 16 px in from its edges.
 */
function gridPixels(camera: PerspectiveCamera, w: number, h: number, outline: readonly number[], y: number): Point[] {
  const xs = outline.filter((_, k) => k % 2 === 0);
  const zs = outline.filter((_, k) => k % 2 === 1);
  const found = new Map<string, Point>();
  for (let x = Math.min(...xs) + 0.05; x < Math.max(...xs); x += 0.1) {
    for (let z = Math.min(...zs) + 0.05; z < Math.max(...zs); z += 0.1) {
      let within = false;
      for (let i = 0, j = outline.length - 2; i < outline.length; j = i, i += 2) {
        const [xi, zi, xj, zj] = [outline[i] ?? 0, outline[i + 1] ?? 0, outline[j] ?? 0, outline[j + 1] ?? 0];
        if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) within = !within;
      }
      const seen = new Vector3(x, y, z).project(camera);
      const point = { x: Math.round(((seen.x + 1) / 2) * w), y: Math.round(((1 - seen.y) / 2) * h) };
      if (within && seen.z < 1 && point.x > 16 && point.y > 16 && point.x < w - 16 && point.y < h - 16) found.set(`${point.x} ${point.y}`, point);
    }
  }
  return [...found.values()];
}

type Box = readonly [number, number, number, number];
/** A picture of the 3D view as its canvas shows it, with nothing over it: its size, the red, green and blue of each pixel, and the boxes of what lies over it. */
type Picture = { w: number; h: number; rgb: Buffer; boxes: Box[] };

/** The picture the 3D view shows now: its canvas read with all that lies over it hidden, and the boxes of what does, of the labels too where `labels`. */
async function pictureOf(page: Page, labels: boolean): Promise<Picture> {
  const boxes = await overlays(page, labels);
  await bare(page, true);
  await pixelsOf(page);
  await bare(page, false);
  const read = await page.evaluate(() => {
    const shot = window.shot as ImageData;
    let text = '';
    for (let k = 0; k < shot.data.length; k += 4) text += String.fromCharCode(shot.data[k] ?? 0, shot.data[k + 1] ?? 0, shot.data[k + 2] ?? 0);
    return { w: shot.width, h: shot.height, rgb: btoa(text) };
  });
  return { w: read.w, h: read.h, rgb: Buffer.from(read.rgb, 'base64'), boxes };
}

/** A pixel's Rec. 709 luma, of its sRGB values from 0 to 1, and its relative luminance. */
function lumaAt(picture: Picture, x: number, y: number): [number, number] {
  const k = (y * picture.w + x) * 3;
  const [r, g, b] = [picture.rgb[k] ?? 0, picture.rgb[k + 1] ?? 0, picture.rgb[k + 2] ?? 0];
  return [(0.2126 * r + 0.7152 * g + 0.0722 * b) / 255, luminance([r, g, b])];
}

/**
 * The mean luma and the mean relative luminance of the pixels of a picture that lie more than 16 px in from its edges
 * (where the page shows through the frame's rounded corners) and outside the boxes given.
 */
function seenOf(picture: Picture, boxes: readonly Box[]): { luma: number; luminance: number; pixels: number } {
  let [luma, light, pixels] = [0, 0, 0];
  for (let y = 17; y < picture.h - 16; y += 1) {
    for (let x = 17; x < picture.w - 16; x += 1) {
      if (inside(boxes, { x, y })) continue;
      const [one, lit] = lumaAt(picture, x, y);
      luma += one;
      light += lit;
      pixels += 1;
    }
  }
  return { luma: luma / pixels, luminance: light / pixels, pixels };
}

/** The mean luma of a picture at a region's pixels. */
const regionLuma = (picture: Picture, points: readonly Point[]): number => points.reduce((sum, point) => sum + lumaAt(picture, point.x, point.y)[0], 0) / points.length;

/**
 * Theatre-50 in the phone's frame on a tier, a seat of Row C taken, so that the frame's key says Taken from the
 * first: the whole venue as it is fitted, with the pixels of its deck (inside the stage's outline) and of the stalls'
 * floor in front of the front row (between the stage's front edge and the line 0.6 m in front of the row's seats,
 * across the stage's width); then the view from Stalls Row A Seat 5, as a buyer who holds the seat sees it. From that
 * seat no floor is in the picture, the deck's fascia filling it under the deck, so the deck and the floor are read over
 * the whole venue.
 */
async function phoneFrontRow(page: Page, tier: 'full' | 'lite'): Promise<{ venue: Picture; seat: Picture; deck: Point[]; floor: Point[] }> {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 760 });
  await open(page, `chart=theatre-50&tier=${tier}&view=venue3d&taken=S1-C-9`);
  await settled(page);
  expect((await inspect(page)).tier).toBe(tier);
  const g = await geometryOf(page);
  const stage = g.stage;
  if (stage === null) throw new Error('no stage');
  const front = seatOf(g, 'S1-A-5');
  const [ax, az, bx, bz] = stage.front;
  const [ux, uz] = stage.upstage;
  const toRow = (front.x - ax) * -ux + (front.z - az) * -uz - 0.6;
  // The whole venue, through the test's camera of it, which first holds that it draws the seats where the view does.
  const { camera, frame } = await cameraOf(page, 0, 'phone');
  const deck = gridPixels(camera, frame.w, frame.h, stage.outline, stage.top);
  const floor = gridPixels(camera, frame.w, frame.h, [ax, az, bx, bz, bx - ux * toRow, bz - uz * toRow, ax - ux * toRow, az - uz * toRow], g.room.floor);
  const venue = await pictureOf(page, true);
  // The view from the seat, as the view tilts it.
  await hold(page, 'S1-A-5');
  await expect.poll(async () => (await inspect(page)).mode).toBe('seat');
  await settled(page);
  const { w, h, insets } = await frameOf(page);
  const look = seatLook(front, g, w, h, insets);
  expect(Math.abs((await inspect(page)).pitch - look.pitch), 'the view tilts as the test does, with the same bands').toBeLessThan(1e-9);
  const seat = await pictureOf(page, false);
  expect((await inspect(page)).tier).toBe(tier);
  return { venue, seat, deck, floor };
}

test("on the lite tier, a phone's view from Stalls Row A Seat 5 is about as bright as on the full tier: the mean luma of its picture within 15% of the full tier's, the whole venue no brighter than the full tier's, and its deck brighter than the stalls' floor", async ({ page }) => {
  const full = await phoneFrontRow(page, 'full');
  const lite = await phoneFrontRow(page, 'lite');
  // From the seat, what the buyer sees of both tiers' pictures: the same pixels of each, outside what lies over either.
  // Over the whole venue, the whole of each picture: its labels, which lie over the chairs, may stand elsewhere.
  const over = [...full.seat.boxes, ...lite.seat.boxes];
  const seen = {
    seat: { full: seenOf(full.seat, over), lite: seenOf(lite.seat, over) },
    venue: { full: seenOf(full.venue, []), lite: seenOf(lite.venue, []) },
    deck: { full: regionLuma(full.venue, full.deck), lite: regionLuma(lite.venue, lite.deck), pixels: lite.deck.length },
    floor: { full: regionLuma(full.venue, full.floor), lite: regionLuma(lite.venue, lite.floor), pixels: lite.floor.length },
  };
  const said = JSON.stringify(seen);
  test.info().annotations.push({ type: 'luma', description: said });
  console.log(`front row luma: ${said}`);
  expect(seen.seat.full.pixels, said).toBeGreaterThan(30_000);
  expect(seen.venue.full.pixels, said).toBeGreaterThan(30_000);
  expect(Math.min(seen.deck.pixels, seen.floor.pixels), said).toBeGreaterThanOrEqual(30);
  expect(Math.abs(seen.seat.lite.luma / seen.seat.full.luma - 1), said).toBeLessThanOrEqual(0.15);
  expect(seen.venue.lite.luma, said).toBeLessThanOrEqual(seen.venue.full.luma);
  expect(seen.deck.lite, said).toBeGreaterThan(seen.floor.lite);
});

test('no frame is drawn while idle, and under reduced motion the pulse ring adds none', async ({ page }) => {
  await open(page, 'chart=theatre-50&tier=lite&view=venue3d');
  await settled(page);
  const idle = (await inspect(page)).frames;
  await page.waitForTimeout(1000);
  expect((await inspect(page)).frames).toBe(idle);
  // A seat held, over the whole venue, its ring on the floor: under reduced motion, a frame only for a change of the
  // state that changes what a label says (what is free), none for the ring and none for the time left, which changes the
  // state every second.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await hold(page, 'S1-C-5');
  await page.evaluate(() => (window.demo as unknown as Demo).view()?.show('overview'));
  await expect.poll(async () => (await inspect(page)).mode).toBe('overview');
  await settled(page);
  await page.evaluate(() => {
    const counted = window as unknown as { changes: number };
    counted.changes = 0;
    (window.demo as unknown as Demo).pickers[0]?.subscribe(() => {
      counted.changes += 1;
    });
  });
  const before = (await inspect(page)).frames;
  await page.waitForTimeout(1500);
  const frames = (await inspect(page)).frames - before;
  const changes = await page.evaluate(() => (window as unknown as { changes: number }).changes);
  expect(frames, `${frames} frames for ${changes} changes of the state`).toBeLessThanOrEqual(changes);
  // Motion not reduced: the ring pulses, and frames come one after another.
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.waitForTimeout(1200);
  const pulsing = (await inspect(page)).frames;
  await page.waitForTimeout(1000);
  expect((await inspect(page)).frames - pulsing).toBeGreaterThan(5);
});

test("a frame a host makes shorter by the foot's height follows it down as the wheelchair question comes into the foot: the canvas is measured anew and the 3D key stays above the foot", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page, 'chart=theatre-50&tier=lite&view=venue3d');
  await settled(page);
  // The host's box, of a height of its own, that scrolls; the frame as tall as the box less the foot, which has a line
  // of 1px over it.
  await page.addStyleTag({
    content: [
      '#picker { height: 620px; overflow: auto; container-type: size; }',
      '#picker .sp-list .sp-venue { margin: 0; min-height: calc(100cqh - var(--sp-foot-height, 0px)); }',
      '#picker .sp-list .sp-foot { border-top: 1px solid #d0d7de; }',
    ].join('\n'),
  });
  const measure = (): Promise<{ footVar: number; footBox: number; footTop: number; frame: number; keyBottom: number; canvas: number; view: number }> =>
    page.evaluate((selector) => {
      const root = document.querySelector('#picker .sp-venue')?.closest('.sp-list') as HTMLElement;
      const foot = root.querySelector(':scope > .sp-foot') as HTMLElement;
      const view = document.querySelector(selector) as HTMLElement;
      return {
        footVar: Number.parseFloat(root.style.getPropertyValue('--sp-foot-height')),
        footBox: foot.getBoundingClientRect().height,
        footTop: foot.getBoundingClientRect().top,
        frame: (document.querySelector('#picker .sp-venue') as HTMLElement).getBoundingClientRect().height,
        keyBottom: (document.querySelector('#picker .sp-venue-foot .sp-legend') as HTMLElement).getBoundingClientRect().bottom,
        canvas: (view.querySelector('canvas') as HTMLCanvasElement).clientHeight,
        view: view.clientHeight,
      };
    }, VIEW);
  // At rest: the foot is its line alone, and the frame the box's height less it.
  await expect.poll(async () => (await measure()).frame).toBeCloseTo(619, 0);
  const before = await measure();
  expect(before.footVar).toBe(1);
  expect(before.canvas).toBe(before.view);
  // The host asks for the wheelchair space, and the picker asks its question in the foot.
  await page.evaluate(() => (window.demo as unknown as Demo).pickers[0]?.toggleSeat('S1-A-1'));
  await expect(page.locator('#picker .sp-foot .sp-question')).toBeVisible();
  await expect.poll(async () => (await measure()).footVar).toBeGreaterThan(40);
  // The foot's height, as the frame takes it, is its border box, its line counted; the frame follows it down, and the
  // view measures itself anew.
  await expect.poll(async () => {
    const now = await measure();
    return Math.abs(now.frame + now.footVar - 620);
  }).toBeLessThanOrEqual(1);
  const shorter = Math.round((await measure()).frame);
  await expect.poll(async () => {
    const now = await measure();
    return [now.view, now.canvas];
  }).toEqual([shorter, shorter]);
  const after = await measure();
  expect(after.canvas).toBeLessThan(before.canvas);
  expect(after.footVar, JSON.stringify(after)).toBe(Math.ceil(after.footBox));
  expect(after.keyBottom, JSON.stringify(after)).toBeLessThanOrEqual(after.footTop + 0.5);
  test.info().annotations.push({ type: 'sizes', description: JSON.stringify({ before, after }) });
});

test('without WebGL the switch reads Map, List and nothing says so', async ({ browser, baseURL }) => {
  const plain = await browser.browserType().launch({ args: ['--disable-3d-apis'] });
  try {
    const page = await plain.newPage();
    await page.goto(new URL('/venue3d/?chart=theatre-50&tier=lite', baseURL).toString());
    await expect(page.locator('#picker canvas').first()).toBeVisible({ timeout: 20_000 });
    expect(await page.evaluate(() => document.createElement('canvas').getContext('webgl2'))).toBeNull();
    await expect(page.locator('#picker .sp-views .sp-view-button')).toHaveText([text('view.map'), text('view.list')]);
    expect(await page.evaluate(() => (window.demo as unknown as Demo).statuses.map(([status, code]) => [status, code ?? null]))).toEqual([['none', null]]);
    // No word of a 3D view in the picker, or in the panel beside it: nothing was promised, and nothing is said.
    expect(await page.locator('#picker').innerText()).not.toContain('3D');
    expect(await page.locator('#panel').innerText()).toBe('');
    await expect(page.getByText(text('venue3d.unavailable'))).toHaveCount(0);
  } finally {
    await plain.close();
  }
});

test('losing the context mid-session moves 3D to Map and keeps the hold', async ({ page }) => {
  await open(page, 'chart=theatre-50&tier=lite&view=venue3d');
  await settled(page);
  await hold(page, 'S1-C-5');
  const lost = await page.evaluate((selector) => {
    const extension = (document.querySelector(`${selector} canvas`) as HTMLCanvasElement).getContext('webgl2')?.getExtension('WEBGL_lose_context');
    extension?.loseContext();
    return extension !== undefined && extension !== null;
  }, VIEW);
  expect(lost).toBe(true);
  await expect.poll(() => page.evaluate(() => (window.demo as unknown as Demo).pickers[0]?.getView())).toBe('map');
  await expect(page.locator('#picker .sp-views .sp-view-button')).toHaveText([text('view.map'), text('view.list')]);
  const told = await page.evaluate(() => {
    const demo = window.demo as unknown as Demo;
    return {
      statuses: demo.statuses.map(([status, code]) => [status, code ?? null]),
      views: demo.views,
      hold: (demo.pickers[0]?.getState().hold?.seats ?? []).map((seat) => seat.seatId),
      focus: document.activeElement?.textContent ?? '',
    };
  });
  expect(told.statuses).toContainEqual(['failed', 'WEBGL_CONTEXT_LOST']);
  expect(told.views[told.views.length - 1]).toBe('map');
  expect(told.hold).toEqual(['S1-C-5']);
  expect(told.focus).toBe(text('view.map'));
  await expect(page.locator(VIEW)).toHaveCount(0);
});

/**
 * What the 3D view's coming up costs the page's main thread: the page opened at a width under 1,024 px, where it gives
 * no panel, the 3D view shown once the map has drawn the chart, and every long task recorded from then until `after` ms
 * past the view's first frame. The mount makes the renderer and its context, in the task that loaded the module, and
 * returns; that task is the mount's. The renderer's own creation, the call of the browser's that makes the context and
 * the queries that follow it, is timed as the page sees it: from the call that asks the view's canvas for its context
 * to the return of the last call of WebGL made on that context before the canvas is first sized, which the view does
 * once the renderer's constructor has returned. The rest of the mount's task, its length less that,
 * is the view's own, as is every task from the mount's return on: the build, slice after slice, the programs readied,
 * the end turn that hands the venue to the view, its first frame, and what follows, a split chart's sections read and
 * its chairs first drawn among them.
 */
async function comingUp(page: Page, query: string, motion: boolean, after: number): Promise<{ mount: { ms: number; rendererMs: number; tasks: number[]; rest: number[] }; tasks: { start: number; duration: number }[]; ready: number; mounted: { start: number; end: number }; seats: number }> {
  await page.setViewportSize({ width: 1000, height: 720 });
  await page.emulateMedia({ reducedMotion: motion ? 'no-preference' : 'reduce' });
  await page.addInitScript(() => {
    const tasks: { start: number; duration: number }[] = [];
    window.longTasks = tasks;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) tasks.push({ start: entry.startTime, duration: entry.duration });
    }).observe({ type: 'longtask', buffered: true });
    // Every call of WebGL is timed, and the canvas's context and size are watched, until the view's canvas is first
    // sized; then the page's own methods are put back.
    const back: (() => void)[] = [];
    let making: { canvas: HTMLCanvasElement; gl: unknown; start: number; end: number } | null = null;
    const replace = (proto: object, name: string, change: (own: PropertyDescriptor) => PropertyDescriptor): void => {
      const own = Object.getOwnPropertyDescriptor(proto, name);
      if (own === undefined) return;
      Object.defineProperty(proto, name, change(own));
      back.push(() => Object.defineProperty(proto, name, own));
    };
    const gl2 = WebGL2RenderingContext.prototype;
    for (const name of Object.getOwnPropertyNames(gl2)) {
      if (name === 'constructor' || typeof Object.getOwnPropertyDescriptor(gl2, name)?.value !== 'function') continue;
      replace(gl2, name, (own) => {
        const call = own.value as (...args: unknown[]) => unknown;
        return {
          ...own,
          value(this: unknown, ...args: unknown[]): unknown {
            const result = call.apply(this, args);
            if (making !== null && this === making.gl) making.end = performance.now();
            return result;
          },
        };
      });
    }
    const canvases = HTMLCanvasElement.prototype;
    replace(canvases, 'getContext', (own) => {
      const call = own.value as (this: HTMLCanvasElement, kind: string, attributes?: unknown) => unknown;
      return {
        ...own,
        value(this: HTMLCanvasElement, kind: string, attributes?: unknown): unknown {
          const start = performance.now();
          const gl = call.call(this, kind, attributes);
          if (making === null && gl !== null && kind === 'webgl2' && this.closest('.sp-venue-view') !== null) making = { canvas: this, gl, start, end: performance.now() };
          return gl;
        },
      };
    });
    replace(canvases, 'width', (own) => {
      const set = own.set as (this: HTMLCanvasElement, value: number) => void;
      return {
        ...own,
        set(this: HTMLCanvasElement, value: number): void {
          if (making !== null && this === making.canvas) {
            window.rendererMade = { start: making.start, end: making.end };
            making = null;
            for (const put of back) put();
          }
          set.call(this, value);
        },
      };
    });
  });
  await open(page, query);
  await expect(page.locator('#picker canvas').first()).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => page.evaluate(() => (window.demo as unknown as Demo).pickers[0]?.getState().status), { timeout: 30_000 }).toBe('ready');
  await page.waitForTimeout(2000);
  await page.evaluate(() => (window.demo as unknown as Demo).pickers[0]?.showView('venue3d'));
  await expect(page.locator(`${VIEW}[data-ready]`)).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(after);
  const run = await page.evaluate(() => {
    const demo = window.demo as unknown as Demo;
    const sections = demo.pickers[0]?.getState().index?.levels.flatMap((level) => level.sections ?? []) ?? [];
    return { mounted: demo.mounted(), made: window.rendererMade, ready: demo.statuses.find(([status]) => status === 'ready')?.[2], tasks: window.longTasks ?? [], seats: sections.reduce((sum, section) => sum + section.rows.reduce((rows, row) => rows + row.seatCount, 0), 0) };
  });
  const { mounted, made, ready } = run;
  if (mounted === undefined || ready === undefined) throw new Error('the 3D view was not mounted, or drew no frame');
  if (made === undefined || made.start < mounted.start || made.end > mounted.end) throw new Error(`the renderer was not seen being made within the mount: ${JSON.stringify({ mounted, made })}`);
  const rendererMs = made.end - made.start;
  // The one task the mount ran in: any long task that overlaps it, whatever its times are rounded to.
  const mountTasks = run.tasks.filter((task) => task.start < mounted.end && task.start + task.duration > mounted.start);
  return {
    mount: { ms: mounted.end - mounted.start, rendererMs, tasks: mountTasks.map((task) => task.duration), rest: mountTasks.map((task) => task.duration - rendererMs) },
    tasks: run.tasks.filter((task) => task.start >= mounted.end && task.start <= ready + after),
    ready,
    mounted,
    seats: run.seats,
  };
}

const ms = (value: number): number => Number(value.toFixed(1));
/**
 * The longest task the four tests below allow: 50 ms where `CI` is unset, on the reference machine, and a tripwire of
 * 250 ms where it is set, on CI's runner, which draws WebGL in software on its processor (`e2e/long-tasks.ts`).
 */
const LONG_TASK = longTaskLimit(process.env);

test("building the 30,000-seat arena makes no long task over 50 ms, the renderer's own creation set aside: the rest of its mount's task, the build, its end turn and its first frame included", async ({ page }) => {
  const run = await comingUp(page, 'chart=arena&tier=lite', false, 1000);
  expect(run.seats).toBe(30_000);
  // Where motion is reduced the opening flight is a cut, so that the end turn's settling, over every seat, runs in the
  // task of the first frame, which is held with the rest.
  const summary = {
    mountMs: ms(run.mount.ms),
    rendererMs: ms(run.mount.rendererMs),
    mountToFirstFrameMs: ms(run.ready - run.mounted.start),
    mountLongTasksMs: run.mount.tasks.map(ms),
    mountTaskLessRendererMs: run.mount.rest.map(ms),
    longTasksAfterMountMs: run.tasks.map((task) => [ms(task.start - run.ready), ms(task.duration)]),
  };
  test.info().annotations.push({ type: 'arena build', description: JSON.stringify(summary) });
  console.log(`arena build: ${JSON.stringify(summary)}`);
  expect(run.mount.rest.filter((rest) => rest > LONG_TASK), JSON.stringify(summary)).toEqual([]);
  expect(run.tasks.filter((task) => task.duration > LONG_TASK), JSON.stringify(summary)).toEqual([]);
});

for (const [tier, motion] of [['lite', false], ['full', false], ['full', true]] as const) {
  test(`${tier}${motion ? '' : ', motion reduced'}: theatre-50's 3D view makes no long task over 50 ms, the renderer's own creation set aside, until 4 s after its first frame: the rest of its mount's task, the build${tier === 'full' ? ' with the room environment' : ''}, the first frame and the frame that first draws its chairs included`, async ({ page }) => {
    const run = await comingUp(page, `chart=theatre-50&tier=${tier}`, motion, 4000);
    // The mount's task less the renderer's own creation, and every task from the mount's return on: the build, slice
    // after slice, the programs readied, the end turn, the first frame, which ends as the view says it is ready, and
    // every task after it.
    const summary = {
      mountMs: ms(run.mount.ms),
      rendererMs: ms(run.mount.rendererMs),
      mountLongTasksMs: run.mount.tasks.map(ms),
      mountTaskLessRendererMs: run.mount.rest.map(ms),
      longTasksAfterMountMs: run.tasks.map((task) => [ms(task.start - run.ready), ms(task.duration)]),
    };
    test.info().annotations.push({ type: 'coming up', description: JSON.stringify(summary) });
    expect((await inspect(page)).tier).toBe(tier);
    // The chairs are drawn by then: the sections the view sees were read. The view reads them once its camera is still:
    // with motion on, once its opening flight lands, on the first frame drawn after the flight's 600 ms. On CI's runner
    // the browser's GPU process, drawing the full tier in software for the first time, holds every frame of the page
    // for seconds, with no long task on the page's own thread: the flight lands, and the sections are read, about 4 s
    // after the first frame, before or after it. The view keeps its tier there, as the line above holds (the frame
    // watch judges 60 frames of motion, and the flight draws about 15), and reads the sections once it lands; so where
    // `CI` is set and motion is on, the test waits for that read.
    const sectionsRead = (): Promise<number> => page.evaluate(() => Object.keys((window.demo as unknown as Demo).pickers[0]?.getState().taken ?? {}).length);
    if (motion && process.env.CI !== undefined) await expect.poll(sectionsRead, { timeout: 30_000 }).toBeGreaterThan(0);
    else expect(await sectionsRead()).toBeGreaterThan(0);
    expect(run.mount.rest.filter((rest) => rest > LONG_TASK), JSON.stringify(summary)).toEqual([]);
    expect(run.tasks.filter((task) => task.duration > LONG_TASK), JSON.stringify(summary)).toEqual([]);
  });
}

test('theatre-50 and balcony-heights draw in at most 40 calls, the arena in at most 80; triangles stay under 0.6 M on lite and 1.5 M on full', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const measured: string[] = [];
  for (const [chart, most] of [['theatre-50', 40], ['balcony-heights', 40], ['arena', 80]] as const) {
    for (const tier of ['lite', 'full'] as const) {
      await open(page, `chart=${chart}&tier=${tier}&view=venue3d`);
      await settled(page);
      const now = await inspect(page);
      measured.push(`${chart} ${tier}: ${now.drawCalls} calls, ${now.triangles} triangles`);
      expect(now.tier, chart).toBe(tier);
      expect(now.drawCalls, `${chart} on ${tier}`).toBeGreaterThan(0);
      expect(now.drawCalls, `${chart} on ${tier}`).toBeLessThanOrEqual(most);
      expect(now.triangles, `${chart} on ${tier}`).toBeLessThan(tier === 'lite' ? 600_000 : 1_500_000);
    }
  }
  // The view from a seat in a house of 3,200 seats close together, on the full tier, where the chairs near the eye take
  // the most detail.
  await open(page, 'chart=house-3200&tier=full&view=venue3d');
  await settled(page);
  await page.evaluate(() => (window.demo as unknown as Demo).view()?.show('seat', 'C-20-20'));
  await expect.poll(async () => (await inspect(page)).mode).toBe('seat');
  await settled(page);
  const seat = await inspect(page);
  measured.push(`house-3200 full, from C-20-20: ${seat.drawCalls} calls, ${seat.triangles} triangles`);
  test.info().annotations.push({ type: 'draws', description: measured.join('; ') });
  console.log(`draws: ${measured.join('; ')}`);
  expect(seat.tier).toBe('full');
  expect(seat.drawCalls).toBeLessThanOrEqual(80);
  expect(seat.triangles).toBeLessThan(1_500_000);
});

test('axe finds no violation in the 3D frame and the panel', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  // The map first, the 3D view in the page's panel beside it.
  await open(page, 'chart=theatre-50&tier=lite');
  await expect(page.locator('#panel .sp-venue-view[data-ready]')).toBeVisible({ timeout: 30_000 });
  expect(await violations(page, ['#panel'])).toEqual([]);
  // The 3D view shown: its frame, with the view in it.
  await page.evaluate(() => (window.demo as unknown as Demo).pickers[0]?.showView('venue3d'));
  await settled(page);
  await expect(page.locator('#panel .sp-venue-view')).toHaveCount(0);
  expect(await violations(page, ['#picker .sp-venue-mode'])).toEqual([]);
  // A seat held: the toggle, and the caption of the view from it.
  await hold(page, 'S1-C-5');
  await expect.poll(async () => (await inspect(page)).mode).toBe('seat');
  expect(await violations(page, ['#picker .sp-venue-mode'])).toEqual([]);
});

test("the 3D view's labels keep their words readable: 4.5:1 against a label's own pill, or against the venue's dark where it has none; the pin points down at its seat", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page, 'chart=theatre-50&tier=lite&view=venue3d');
  await settled(page);
  await hold(page, 'S1-C-5');
  await page.evaluate(() => (window.demo as unknown as Demo).view()?.show('overview'));
  await expect.poll(async () => (await inspect(page)).mode).toBe('overview');
  await settled(page);
  // The words of every label shown, each line's colour, and the colour behind it: its label's pill, else the venue's
  // ground (#09090b), which the view clears its canvas to.
  const lines = await page.evaluate(() => {
    const rgb = (value: string): number[] | null => {
      const parts = /rgba?\(([^)]+)\)/.exec(value)?.[1]?.split(',').map((part) => Number(part.trim()));
      return parts === undefined || (parts[3] !== undefined && parts[3] < 1) ? null : parts.slice(0, 3);
    };
    return [...document.querySelectorAll<HTMLElement>('#picker .sp-venue-label')]
      .filter((label) => label.style.getPropertyValue('visibility') === 'visible')
      .flatMap((label) => [...label.querySelectorAll('span')].map((span) => ({ kind: label.className, text: span.textContent ?? '', colour: rgb(getComputedStyle(span).color), pill: rgb(getComputedStyle(label).backgroundColor) !== null, behind: rgb(getComputedStyle(label).backgroundColor) ?? [9, 9, 11] })));
  });
  const kinds = new Set(lines.map((line) => line.kind));
  for (const kind of ['caption', 'stage', 'row', 'yours']) expect(kinds.has(`sp-venue-label sp-venue-label-${kind}`), kind).toBe(true);
  const ratio = (a: number[], b: number[]): number => {
    const [la, lb] = [luminance(a as Rgb), luminance(b as Rgb)];
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  };
  const faint = lines.filter((line) => line.colour === null || ratio(line.colour, line.behind) < 4.5);
  expect(faint).toEqual([]);
  // A place's caption, the stage's name and the pin each stand on a pill of their own; a row's letter on none.
  expect(lines.filter((line) => !line.kind.endsWith('-row') && !line.pill).map((line) => line.text)).toEqual([]);
  expect(lines.filter((line) => line.kind.endsWith('-row') && line.pill).map((line) => line.text)).toEqual([]);
  // The pin points down at the seat: an arrow 6 px tall and 12 px wide, in the pin's own colour, from the middle of its foot.
  const arrow = await page.evaluate(() => {
    const pin = [...document.querySelectorAll<HTMLElement>('#picker .sp-venue-label-yours')].find((label) => label.style.getPropertyValue('visibility') === 'visible');
    if (pin === undefined) return null;
    const after = getComputedStyle(pin, '::after');
    const px = (value: string): number => Number.parseFloat(value);
    return {
      drawn: after.content !== 'none' && after.position === 'absolute',
      tall: px(after.borderTopWidth),
      wide: px(after.borderLeftWidth) + px(after.borderRightWidth),
      flat: [after.borderBottomWidth, after.borderLeftColor, after.borderRightColor],
      colour: after.borderTopColor === getComputedStyle(pin).backgroundColor,
      under: Math.abs(px(after.top) - pin.getBoundingClientRect().height) <= 0.5,
      middle: Math.abs(px(after.left) + px(after.marginLeft) + px(after.borderLeftWidth) - pin.getBoundingClientRect().width / 2) <= 0.5,
    };
  });
  expect(arrow).toEqual({ drawn: true, tall: 6, wide: 12, flat: ['0px', 'rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)'], colour: true, under: true, middle: true });
});
