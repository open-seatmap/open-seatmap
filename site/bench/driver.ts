// The scripted sequence of the benchmark, which the page runs on the map of a
// picker by itself: fingers made of pointer events the page makes and
// dispatches on the canvas once a frame, where a browser would deliver a
// touch, and the frames recorded while they move. The browser's own input
// path (its hit testing, its coalescing of moves) is not what is measured.
//
// A frame is a call of `requestAnimationFrame`; its time is the time the
// browser hands that call, the start of the frame, and the time between two
// frames is the difference of theirs. The map draws in a frame only when
// something it draws changed, so a phase moves the fingers at every frame, by
// how much time has passed: a slow device covers the same ground in the same
// ten seconds with fewer frames, as a finger on its glass does. The page
// counts the frames the map drew in by the call of `setTransform` that each
// draw of the map begins with, so that a phase in which the map did not draw
// is seen not to have measured it.
//
// Where to put the fingers is worked out from the chart, the canvas's size
// and the bands the map reports it keeps clear at the top and the bottom of
// the canvas, as the map fits a level: near enough to land on the lower tier,
// not to the pixel. The tap is the one place where a pixel counts, and it
// looks for a seat about the point it aims at, as a buyer does.

import type { RecordedPhase } from '../../scripts/bench-budget.mjs';
import type { Chart } from '../../src/format/index';

export interface Point {
  x: number;
  y: number;
}

/** How long a phase lasts, at least, in milliseconds. */
export const PHASE_MS = 10_000;
/** How long one stroke of a pan lasts before the finger is lifted and put down again. */
const STROKE_MS = 500;
/** The seat pitch the zoom goes to and the seats are panned at, in CSS pixels: the seats level, with room to spare. */
export const SEATS_PITCH_PX = 20;
/**
 * The seat pitch the tap is made at, in CSS pixels: a click of a mouse, which holds a seat drawn 20 pixels or more from
 * the next. The fit the driver works out from the chart may land the seats level a little short of 20.
 */
export const TAP_PITCH_PX = 24;
/** The pitch of the arena's seats, in its units. */
export const SEAT_PITCH = 50;
/** How far apart the two fingers of a pinch are at the fit, in CSS pixels. */
const PINCH_FROM_PX = 24;
/** The room the map keeps round a fit, in CSS pixels, inside the bands it reports. */
const FIT_PADDING = 24;
/** The least share of the canvas's height the map keeps for the level, whatever its bands say. */
const MAP_LEAST = 0.25;

/** The bands the map keeps clear at the top of its canvas (its bar) and at the bottom (its foot), in CSS pixels. */
export interface Bands {
  top: number;
  bottom: number;
}

/**
 * The bands the map reports on its element once it has measured them
 * (`data-band-top` and `data-band-bottom`, whole CSS pixels). A page whose
 * map reports none, or not whole pixels, is refused: the driver has no band
 * of its own to put in their place.
 */
export function bandsOf(map: { getAttribute(name: string): string | null } | null): Bands {
  const read = (name: string): number => {
    const value = map?.getAttribute(name);
    const number = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
    if (!Number.isSafeInteger(number)) throw new Error(`the map reports no ${name.replace('data-', '')} in whole pixels`);
    return number;
  };
  return { top: read('data-band-top'), bottom: read('data-band-bottom') };
}

/** A draw of the map: when it began, and when the frame after it began, which is when it had been shown; by `performance.now()`. */
export interface Drawn {
  drawnAt: number;
  shownAt: number;
}

/** The draws of the map, counted, and the next of them. */
export interface DrawWatch {
  /** The frames in which the map drew: each once, however many times it drew in it. */
  count(): number;
  /** The next draw from now. */
  next(): Promise<Drawn>;
  /**
   * The map's work in each frame it drew in from the `from`th to before the `to`th (by default, to now), in
   * milliseconds, from the start of its draw: to the end of the map's call
   * of the frame (`inCall`, marked by a microtask, which runs at the end of
   * each call of a frame), and to the first message after the frame was
   * rendered (`toRendered`, marked by a message posted at the draw). The
   * second takes in what a browser does with the drawing after the call:
   * where it rasterises the canvas on the page's own thread, as a browser
   * without a graphics processor does, that raster.
   */
  work(from: number, to?: number): { inCall: number[]; toRendered: number[] };
  /** Stops timing the work: the channel the messages go through is closed. The count goes on. */
  stop(): void;
}

/**
 * Whether a call of `setTransform` is the one each draw of the map begins
 * with: a scale by the canvas's pixel ratio `ratio`, the same along both
 * axes, with no turn and no shift. The map's ratio is that of its box, which
 * may be a fraction of a pixel from the canvas's own, so it is matched to 2%.
 */
export function isDrawStart(args: readonly unknown[], ratio: number): boolean {
  if (args.length !== 6 || !args.every((value) => typeof value === 'number')) return false;
  const [a, b, c, d, e, f] = args as number[];
  return a === d && b === 0 && c === 0 && e === 0 && f === 0 && ratio > 0 && Math.abs((a as number) - ratio) <= 0.02 * ratio;
}

/**
 * Counts the frames in which the map on `canvas` drew. Each draw of the map
 * begins with one call of `setTransform` that `isDrawStart` tells; a frame is
 * counted once, by `frameTime()` at the call (the time of the frame being
 * drawn, which `document.timeline` gives inside a frame), so that a second
 * call in a frame, or one that is not a draw's, counts nothing.
 */
export function watchDraws(canvas: HTMLCanvasElement, frameTime: () => unknown = () => document.timeline.currentTime): DrawWatch {
  // The context the map draws with: a canvas has one 2D context, and hands the same one to each who asks.
  const context = canvas.getContext('2d');
  if (context === null) throw new Error('the page has no 2D context');
  const own = context.setTransform as (this: CanvasRenderingContext2D, ...args: unknown[]) => void;
  let count = 0;
  let lastFrame: unknown;
  let waiting: ((drawn: Drawn) => void)[] = [];
  const inCall: number[] = [];
  const toRendered: number[] = [];
  const begun: number[] = [];
  const channel = new MessageChannel();
  channel.port1.onmessage = (event: MessageEvent<number>) => {
    const index = event.data;
    toRendered[index] = performance.now() - (begun[index] as number);
  };
  function counted(this: CanvasRenderingContext2D, ...args: unknown[]): void {
    const ratio = canvas.clientWidth > 0 ? canvas.width / canvas.clientWidth : 0;
    const frame = frameTime();
    if (isDrawStart(args, ratio) && frame !== lastFrame) {
      lastFrame = frame;
      const index = count;
      count += 1;
      const at = performance.now();
      begun[index] = at;
      inCall[index] = NaN;
      toRendered[index] = NaN;
      queueMicrotask(() => {
        inCall[index] = performance.now() - at;
      });
      channel.port2.postMessage(index);
      if (waiting.length > 0) {
        const these = waiting;
        waiting = [];
        // Asked for inside the map's frame, so answered at the start of the next one.
        requestAnimationFrame(() => {
          const shownAt = performance.now();
          for (const resolve of these) resolve({ drawnAt: at, shownAt });
        });
      }
    }
    own.apply(this, args);
  }
  Object.defineProperty(context, 'setTransform', { value: counted, configurable: true, writable: true });
  const finite = (values: number[], from: number, to: number): number[] => values.slice(from, to).filter((value) => Number.isFinite(value));
  return {
    count: () => count,
    next: () => new Promise((resolve) => waiting.push(resolve)),
    work: (from, to = count) => ({ inCall: finite(inCall, from, to), toRendered: finite(toRendered, from, to) }),
    stop: () => {
      channel.port1.close();
      channel.port2.close();
    },
  };
}

/** A frame from now. */
export const nextFrame = (): Promise<number> => new Promise((resolve) => requestAnimationFrame(resolve));

/** Frames for `ms`, the fingers left as they are. */
export async function idle(ms: number): Promise<void> {
  const start = await nextFrame();
  while ((await nextFrame()) - start < ms) {
    // Nothing: the map answers what the store does meanwhile.
  }
}

/** A finger on the canvas: the pointer events of one touch; or a mouse, its main button. */
class Finger {
  private down_ = false;
  private at: Point = { x: 0, y: 0 };

  constructor(
    private readonly target: HTMLElement,
    private readonly id: number,
    private readonly pointerType: 'touch' | 'mouse' = 'touch',
  ) {}

  private send(type: string, point: Point): void {
    const box = this.target.getBoundingClientRect();
    this.at = point;
    this.target.dispatchEvent(
      new PointerEvent(type, {
        pointerId: this.id,
        pointerType: this.pointerType,
        isPrimary: this.pointerType === 'mouse' || this.id % 2 === 1,
        clientX: box.left + point.x,
        clientY: box.top + point.y,
        button: type === 'pointermove' ? -1 : 0,
        buttons: type === 'pointerup' ? 0 : 1,
        pressure: type === 'pointerup' ? 0 : 0.5,
        width: 12,
        height: 12,
        bubbles: true,
        cancelable: true,
        composed: true,
      }),
    );
  }

  get isDown(): boolean {
    return this.down_;
  }

  get point(): Point {
    return this.at;
  }

  down(point: Point): void {
    this.down_ = true;
    this.send('pointerdown', point);
  }

  move(point: Point): void {
    if (this.down_) this.send('pointermove', point);
  }

  up(): void {
    if (!this.down_) return;
    this.down_ = false;
    this.send('pointerup', this.at);
  }
}

/** Makes fingers on a target, each with a pointer id of its own, as each new touch has; or a mouse, whose id is 1. */
export function fingers(target: HTMLElement, pointerType: 'touch' | 'mouse' = 'touch'): () => Finger {
  let next = 1;
  return () => new Finger(target, pointerType === 'mouse' ? 1 : (next += 1), pointerType);
}

/** No draws at all: the count of a page with no map on it yet, for frames recorded before the picker is made. */
export const NO_DRAWS: Pick<DrawWatch, 'count'> = { count: () => 0 };

/**
 * Frames for `durationMs` from the first, calling `step` at each with the
 * time since the first, and the frames' times and the map's draws between
 * the first and the last. `step` is not called at the last.
 *
 * The next frame is asked for after `step`, so that the frame the map asks
 * for when it is moved comes first in it: the map draws the move at the
 * start of the next frame, as it draws a touch that the browser delivers
 * before a frame. Asked for before, the map's frame would come after this
 * one's in the next frame, where this one's move would find a frame asked
 * for already, and the map would draw at every other frame.
 */
export function record(durationMs: number, draws: Pick<DrawWatch, 'count'>, step: (elapsedMs: number) => void): Promise<RecordedPhase> {
  return new Promise((resolve) => {
    const frames: number[] = [];
    let start: number | undefined;
    let first = 0;
    const tick = (time: number): void => {
      if (start === undefined) {
        start = time;
        first = draws.count();
      }
      frames.push(time);
      if (time - start >= durationMs) {
        resolve({ frames, draws: draws.count() - first });
        return;
      }
      step(time - start);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

/**
 * A pan of `durationMs` in strokes of `STROKE_MS`: the map is moved by
 * `offsetAt(t)` CSS pixels from where it began, a finger at a time. Each
 * stroke is laid about the middle of the canvas, the next finger is put down
 * in the frame the last is lifted, and the move a stroke ends with is the
 * move the next begins from, so that none of the path is lost.
 */
export function pan(canvas: HTMLElement, draws: DrawWatch, durationMs: number, offsetAt: (t: number) => Point): Promise<RecordedPhase> {
  const finger = fingers(canvas);
  const middle = { x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 };
  let stroke = -1;
  let current: Finger | undefined;
  let anchor: Point = middle;
  let base: Point = offsetAt(0);
  const place = (t: number): Point => {
    const offset = offsetAt(t);
    return { x: anchor.x + offset.x - base.x, y: anchor.y + offset.y - base.y };
  };
  return record(durationMs, draws, (elapsed) => {
    const now = Math.floor(elapsed / STROKE_MS);
    if (now !== stroke) {
      if (current !== undefined) {
        // The stroke ends where its time ends, and is lifted there.
        current.move(place(now * STROKE_MS));
        current.up();
      }
      stroke = now;
      base = offsetAt(now * STROKE_MS);
      const end = offsetAt((now + 1) * STROKE_MS);
      anchor = { x: middle.x - (end.x - base.x) / 2, y: middle.y - (end.y - base.y) / 2 };
      current = finger();
      current.down(anchor);
    }
    current?.move(place(elapsed));
  }).then((phase) => {
    if (current !== undefined) {
      current.move(place(durationMs));
      current.up();
    }
    return phase;
  });
}

/**
 * Two fingers about `centre`, as far apart as `distanceAt(t)` CSS pixels
 * along a line through it; lifted after `durationMs`, at `distanceAt(durationMs)`.
 */
export function pinch(canvas: HTMLElement, draws: DrawWatch, durationMs: number, centre: Point, distanceAt: (t: number) => number): Promise<RecordedPhase> {
  const finger = fingers(canvas);
  const [left, right] = [finger(), finger()];
  const at = (t: number): [Point, Point] => {
    const half = distanceAt(t) / 2;
    return [
      { x: centre.x - half, y: centre.y },
      { x: centre.x + half, y: centre.y },
    ];
  };
  const [a, b] = at(0);
  left.down(a);
  right.down(b);
  return record(durationMs, draws, (elapsed) => {
    const [p, q] = at(elapsed);
    left.move(p);
    right.move(q);
  }).then((phase) => {
    const [p, q] = at(durationMs);
    left.move(p);
    right.move(q);
    left.up();
    right.up();
    return phase;
  });
}

/** The pinch's distance at time `t` of a zoom in by `factor` and out again every `cycleMs`: smooth, and steady on a log scale. */
export function inAndOut(factor: number, cycleMs: number): (t: number) => number {
  return (t) => PINCH_FROM_PX * factor ** ((1 - Math.cos((2 * Math.PI * t) / cycleMs)) / 2);
}

/** The pinch's distance at time `t` of a zoom in by `factor` over `ms`, steady on a log scale. */
export function zoomIn(factor: number, ms: number): (t: number) => number {
  return (t) => PINCH_FROM_PX * factor ** Math.min(1, Math.max(0, t / ms));
}

/** Where the map shows the level at its fit, for a canvas of a size: the scale, and a point of the chart on the canvas. */
export interface Fit {
  scale: number;
  toCanvas(point: readonly [number, number]): Point;
}

/**
 * The fit of the arena's one level on a canvas of `width` by `height` CSS
 * pixels, as the map makes it: the level's bounds (its seats widened by a
 * seat's pitch, its standing areas and its shapes) in the canvas less the
 * bands the map reports at its top and its bottom, which leave it at least a
 * quarter of the canvas, and a padding round it, in the middle of what is
 * left.
 */
export function fitOf(chart: Chart, width: number, height: number, bands: Bands): Fit {
  let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
  const add = (x: number, y: number, by = 0): void => {
    minX = Math.min(minX, x - by);
    minY = Math.min(minY, y - by);
    maxX = Math.max(maxX, x + by);
    maxY = Math.max(maxY, y + by);
  };
  const level = chart.levels[0];
  for (const section of level?.sections ?? []) for (const row of section.rows) for (const seat of row.seats) add(seat.x, seat.y, SEAT_PITCH);
  for (const area of level?.areas ?? []) for (const [x, y] of area.shape) add(x, y);
  for (const shape of level?.shapes ?? []) for (const [x, y] of shape.points) add(x, y);
  const room = height * (1 - MAP_LEAST);
  const above = Math.max(0, Math.min(bands.top, room));
  const under = Math.max(0, Math.min(bands.bottom, room - above));
  const between = height - above - under;
  const scale = Math.min((width - 2 * FIT_PADDING) / (maxX - minX), (between - 2 * FIT_PADDING) / (maxY - minY));
  const [middleX, middleY] = [(minX + maxX) / 2, (minY + maxY) / 2];
  return {
    scale,
    toCanvas: ([x, y]) => ({ x: width / 2 + (x - middleX) * scale, y: above + between / 2 + (y - middleY) * scale }),
  };
}

/** The middle of each section of the lower tier, in the order of their names, which runs clockwise from the top. */
export function lowerTier(chart: Chart): [number, number][] {
  const sections = (chart.levels[0]?.sections ?? []).filter((section) => /^1\d\d$/.test(section.name)).sort((a, b) => Number(a.name) - Number(b.name));
  return sections.map((section) => {
    const seats = section.rows.flatMap((row) => row.seats);
    return [seats.reduce((sum, seat) => sum + seat.x, 0) / seats.length, seats.reduce((sum, seat) => sum + seat.y, 0) / seats.length];
  });
}

/** A point that moves along a line of points at a steady speed: where it is at a share of the way, from 0 to 1. */
export function along(points: readonly (readonly [number, number])[]): (share: number) => [number, number] {
  const lengths = [0];
  for (let index = 1; index < points.length; index += 1) {
    const [a, b] = [points[index - 1] as readonly [number, number], points[index] as readonly [number, number]];
    lengths.push((lengths[index - 1] as number) + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const total = lengths[lengths.length - 1] as number;
  return (share) => {
    const target = Math.min(1, Math.max(0, share)) * total;
    let index = 1;
    while (index < lengths.length - 1 && (lengths[index] as number) < target) index += 1;
    const [from, to] = [lengths[index - 1] as number, lengths[index] as number];
    const [a, b] = [points[index - 1] as readonly [number, number], points[index] as readonly [number, number]];
    const t = to > from ? (target - from) / (to - from) : 0;
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  };
}

/** The colour of `hex` (#RRGGBB) as red, green and blue. */
function rgbOf(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.replace('#', ''), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

/** How many device pixels of the canvas, in a square of `half` CSS pixels each way about `point`, are of the colour `hex`. */
export function pixelsOf(canvas: HTMLCanvasElement, point: Point, half: number, hex: string): number {
  const context = canvas.getContext('2d');
  if (context === null || canvas.clientWidth === 0) return 0;
  const ratio = canvas.width / canvas.clientWidth;
  const x = Math.max(0, Math.round((point.x - half) * ratio));
  const y = Math.max(0, Math.round((point.y - half) * ratio));
  const side = Math.round(2 * half * ratio);
  const { data } = context.getImageData(x, y, Math.min(side, canvas.width - x), Math.min(side, canvas.height - y));
  const [r, g, b] = rgbOf(hex);
  let count = 0;
  for (let index = 0; index + 3 < data.length; index += 4) {
    if (Math.abs((data[index] as number) - r) <= 24 && Math.abs((data[index + 1] as number) - g) <= 24 && Math.abs((data[index + 2] as number) - b) <= 24) count += 1;
  }
  return count;
}

/** Points about `centre`, nearest first: the centre, then rings `step` apart, to `reach`. */
export function aboutPoint(centre: Point, step: number, reach: number): Point[] {
  const points: Point[] = [centre];
  for (let radius = step; radius <= reach; radius += step) {
    const count = Math.max(8, Math.round((2 * Math.PI * radius) / step));
    for (let index = 0; index < count; index += 1) {
      const angle = (2 * Math.PI * index) / count;
      points.push({ x: centre.x + radius * Math.cos(angle), y: centre.y + radius * Math.sin(angle) });
    }
  }
  return points;
}

/**
 * A tap at `point`: down, a few frames, and up; `beforeUp` is called just before it is lifted. Of a finger, or of a
 * mouse's main button: a click.
 */
export async function tap(canvas: HTMLElement, point: Point, beforeUp: () => void, pointerType: 'touch' | 'mouse' = 'touch'): Promise<void> {
  const finger = fingers(canvas, pointerType)();
  finger.down(point);
  // About a tenth of a second on the glass, as a tap is, and well under the map's longest tap.
  await idle(80);
  beforeUp();
  finger.up();
}
