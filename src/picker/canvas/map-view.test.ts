// @vitest-environment jsdom
// The map view, in a document of jsdom: drawn onto a recording context in
// place of a canvas's, with stand-ins for the observer of its size and for
// the media queries, its frames run by the test's clock. What the view hands
// `draw` is read from a mock of the renderer that draws as the renderer does.

import { readFileSync } from 'node:fs';
import { URL as NodeUrl } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Chart, Seat } from '../../format/index';
import { createMockService } from '../../mock/index';
import { generateArena } from '../../samples/arena';
import type { PickerStore } from '../api';
import { createPicker, type Picker } from '../create';
import { formatString, type StringKey } from '../strings';
import { BALCONY, FRESH, HALL, HOLD_READS_OFF, T0, THEATRE, copy, deferred, fresh, heldBack, ids, ok, override, rig, type Rig, type RigOptions } from '../rig.test';
import { DOTS_FROM_PX, detailOf, lodFor, type Lod } from './lod';
import { TAP_ZOOM_PITCH_PX, mountMap, mountMapView } from './map-view';
import { markSvg, type MarkColours, type MarkSpec } from './marks';
import type { ModelLevel, ModelSection } from './model';
import { RecordingContext } from './recording-context';
import { draw, type DrawState } from './renderer';
import { seatAt, sectionAt } from './seat-index';
import { fit, fitBelowLine, viewRect, type Viewport } from './viewport';
import { TAP_MS, zoomAbout } from './gestures';
import { defaultTheme, type PickerTheme } from '../theme';

vi.mock('./renderer', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./renderer')>();
  return { ...actual, draw: vi.fn(actual.draw) };
});

// The fit the map asks for, read as it is asked: the map calls it from this module.
vi.mock('./viewport', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./viewport')>();
  return { ...actual, fitBelowLine: vi.fn(actual.fitBelowLine) };
});

const drawMock = vi.mocked(draw);
const fitBelowLineSpy = vi.mocked(fitBelowLine);
const ARENA = generateArena();
const text = (key: StringKey, vars: Record<string, string | number> = {}): string => formatString(undefined, key, vars);
const join = (...parts: string[]): string => parts.join(text('text.separator'));
const own = (object: object, key: string): boolean => Object.prototype.hasOwnProperty.call(object, key);

// The browser's parts that jsdom has not: a 2D context (the recording one), the observer of a size, the media queries.

const contexts = new WeakMap<HTMLCanvasElement, RecordingContext>();
const realGetContext = HTMLCanvasElement.prototype.getContext;

class StandInObserver {
  static made: StandInObserver[] = [];
  readonly targets = new Set<Element>();
  /** The options each element is watched with: which of its boxes it is told of. */
  readonly options = new Map<Element, ResizeObserverOptions | undefined>();
  disconnected = false;
  private readonly callback: ResizeObserverCallback;

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    StandInObserver.made.push(this);
  }

  observe(target: Element, options?: ResizeObserverOptions): void {
    this.targets.add(target);
    this.options.set(target, options);
  }

  unobserve(target: Element): void {
    this.targets.delete(target);
    this.options.delete(target);
  }

  disconnect(): void {
    this.targets.clear();
    this.disconnected = true;
  }

  /**
   * Tells of a new size of what it watches: the CSS box, its border box the same (no border or padding of its own), and
   * the device pixels of it where a browser says.
   */
  size(width: number, height: number, device?: [number, number]): void {
    for (const target of [...this.targets]) {
      const entry = {
        target,
        contentRect: { width, height, top: 0, left: 0, right: width, bottom: height, x: 0, y: 0 },
        contentBoxSize: [{ inlineSize: width, blockSize: height }],
        borderBoxSize: [{ inlineSize: width, blockSize: height }],
        devicePixelContentBoxSize: device === undefined ? undefined : [{ inlineSize: device[0], blockSize: device[1] }],
      };
      this.callback([entry as unknown as ResizeObserverEntry], this as unknown as ResizeObserver);
    }
  }

  /**
   * Tells of a new size of one element it watches whose border box is taller than its content box, by a border or a
   * padding of its own: both heights, as a browser tells them, or the content box alone where `border` is undefined, as
   * a browser that tells no border box does.
   */
  boxesOf(target: Element, width: number, content: number, border: number | undefined): void {
    if (!this.targets.has(target)) return;
    const entry = {
      target,
      contentRect: { width, height: content, top: 0, left: 0, right: width, bottom: content, x: 0, y: 0 },
      contentBoxSize: [{ inlineSize: width, blockSize: content }],
      ...(border === undefined ? {} : { borderBoxSize: [{ inlineSize: width, blockSize: border }] }),
      devicePixelContentBoxSize: undefined,
    };
    this.callback([entry as unknown as ResizeObserverEntry], this as unknown as ResizeObserver);
  }

  /** Tells of a new size of one element it watches, and of no other: as a browser tells of the canvas alone, when only it changed. */
  sizeOf(target: Element, width: number, height: number): void {
    if (!this.targets.has(target)) return;
    const entry = { target, contentRect: { width, height, top: 0, left: 0, right: width, bottom: height, x: 0, y: 0 }, contentBoxSize: [{ inlineSize: width, blockSize: height }], devicePixelContentBoxSize: undefined };
    this.callback([entry as unknown as ResizeObserverEntry], this as unknown as ResizeObserver);
  }

  /**
   * Tells, in one call, that the boxes of some elements changed, as a browser tells only of those it watches whose box
   * changed: an element it does not watch is left out, and nothing is told where none is left.
   */
  changed(...elements: Element[]): void {
    const entries = elements
      .filter((target) => this.targets.has(target))
      .map((target) => ({ target, contentRect: { width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, x: 0, y: 0 }, contentBoxSize: [{ inlineSize: 0, blockSize: 0 }] }));
    if (entries.length > 0) this.callback(entries as unknown as ResizeObserverEntry[], this as unknown as ResizeObserver);
  }
}

interface Query {
  matches: boolean;
  listeners: Set<(event: { matches: boolean; media: string }) => void>;
}
const queries = new Map<string, Query>();
const queryOf = (media: string): Query => {
  let query = queries.get(media);
  if (query === undefined) {
    query = { matches: false, listeners: new Set() };
    queries.set(media, query);
  }
  return query;
};
/** A media query's answer changes, and its listeners hear it. */
function setMedia(media: string, matches: boolean): void {
  const query = queryOf(media);
  query.matches = matches;
  for (const listener of [...query.listeners]) listener({ matches, media });
}
function matchMedia(media: string): MediaQueryList {
  const query = queryOf(media);
  const add = (type: string, listener: (event: { matches: boolean; media: string }) => void, options?: AddEventListenerOptions | boolean): void => {
    if (type !== 'change') return;
    query.listeners.add(listener);
    const signal = typeof options === 'object' ? options.signal : undefined;
    signal?.addEventListener('abort', () => query.listeners.delete(listener));
  };
  return {
    get matches() {
      return query.matches;
    },
    media,
    onchange: null,
    addEventListener: add,
    removeEventListener: (_type: string, listener: (event: { matches: boolean; media: string }) => void) => query.listeners.delete(listener),
    addListener: (listener: (event: { matches: boolean; media: string }) => void) => query.listeners.add(listener),
    removeListener: (listener: (event: { matches: boolean; media: string }) => void) => query.listeners.delete(listener),
    dispatchEvent: () => true,
  } as unknown as MediaQueryList;
}

const FORCED = '(forced-colors: active)';
const REDUCED = '(prefers-reduced-motion: reduce)';
const PHONE = '(max-width: 767.98px)';
const FINE = '(pointer: fine)';

interface Browser {
  dpr?: number;
  forced?: boolean;
  reduced?: boolean;
  /** A window narrower than 768 CSS pixels, a phone's: its media query matches. */
  narrow?: boolean;
  /** A mouse or a trackpad, a fine pointer: its media query matches. Else the page has a coarse one, a finger's. */
  fine?: boolean;
  /** No 2D context: `getContext` answers `null`, and the page has no CanvasRenderingContext2D. */
  noCanvas?: boolean;
}

function install(browser: Browser = {}): void {
  if (browser.noCanvas !== true) {
    HTMLCanvasElement.prototype.getContext = function getContext(this: HTMLCanvasElement, kind: string) {
      if (kind !== '2d') return null;
      let context = contexts.get(this);
      if (context === undefined) {
        context = new RecordingContext();
        contexts.set(this, context);
      }
      return context;
    } as unknown as typeof realGetContext;
    vi.stubGlobal('CanvasRenderingContext2D', function CanvasRenderingContext2D() {});
  }
  vi.stubGlobal('ResizeObserver', StandInObserver);
  vi.stubGlobal('matchMedia', matchMedia);
  vi.stubGlobal('devicePixelRatio', browser.dpr ?? 1);
  queryOf(FORCED).matches = browser.forced === true;
  queryOf(REDUCED).matches = browser.reduced !== false;
  queryOf(PHONE).matches = browser.narrow === true;
  queryOf(FINE).matches = browser.fine === true;
}

const ended: (() => void)[] = [];

afterEach(() => {
  for (const end of ended.splice(0)) end();
  document.body.replaceChildren();
  HTMLCanvasElement.prototype.getContext = realGetContext;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  queries.clear();
  StandInObserver.made = [];
  drawMock.mockClear();
  fitBelowLineSpy.mockClear();
  vi.useRealTimers();
});

// What a draw was handed.

interface Drawn {
  context: RecordingContext;
  level: ModelLevel;
  viewport: Viewport;
  state: DrawState;
}

const drawnOf = (call: Parameters<typeof draw>): Drawn => ({ context: call[0] as unknown as RecordingContext, level: call[1], viewport: call[2], state: call[3] });

function placeOf(level: ModelLevel, id: string): ModelSection {
  const place = level.places.find((candidate) => candidate.id === id);
  if (place === undefined) throw new Error(`no place ${id} on ${level.id}`);
  return place;
}

/** The middle of a place's wedge: the mean of its corners, inside the convex wedge. */
function middleOf(place: ModelSection): [number, number] {
  let x = 0;
  let y = 0;
  const corners = place.outline.length / 2;
  for (let at = 0; at < corners; at += 1) {
    x += place.outline[2 * at] as number;
    y += place.outline[2 * at + 1] as number;
  }
  return [x / corners, y / corners];
}

/** A seat of a chart, by its id. */
function seatOf(chart: Chart, seatId: string): Seat {
  for (const level of chart.levels) {
    for (const section of level.sections ?? []) for (const row of section.rows) for (const seat of row.seats) if (seat.id === seatId) return seat;
    for (const table of level.tables ?? []) for (const seat of table.seats) if (seat.id === seatId) return seat;
  }
  throw new Error(`no seat ${seatId}`);
}

const meets = (bounds: readonly number[], viewport: Viewport): boolean => {
  const [x0, y0, x1, y1] = viewRect(viewport);
  return !((bounds[2] as number) < x0 || (bounds[0] as number) > x1 || (bounds[3] as number) < y0 || (bounds[1] as number) > y1);
};

function pointer(target: Element, type: string, id: number, x: number, y: number, pointerType = 'touch'): void {
  target.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType, isPrimary: id === 1, button: 0, buttons: 1, clientX: x, clientY: y, bubbles: true, cancelable: true }));
}

interface MapRig extends Rig {
  container: HTMLElement;
  canvas: HTMLCanvasElement;
  unmount: () => void;
  /** Runs frames of the page, a frame each 16 ms of the clock. */
  frames: (count?: number) => Promise<void>;
  draws: () => Drawn[];
  last: () => Drawn;
  /** Where a point of the chart is on the canvas, by the last draw. */
  screen: (x: number, y: number) => [number, number];
  /** A tap at (x, y): a click of a mouse, unless another pointer is named (`touch`, `pen`). */
  tap: (x: number, y: number, pointerType?: string) => Promise<void>;
  /** A drag of one finger by (dx, dy). */
  drag: (dx: number, dy: number) => Promise<void>;
  /** A pinch about (x, y) by `factor`. */
  pinch: (x: number, y: number, factor: number) => Promise<void>;
  observer: () => StandInObserver;
  /** What the view said last in its status region: a line each. */
  said: () => string[];
  /** The map's own line under the canvas. */
  line: () => string;
  button: (name: string) => HTMLButtonElement;
  cart: () => string[];
}

type MapRigOptions = RigOptions &
  Browser & {
    width?: number;
    height?: number;
    device?: [number, number];
    /** Mounts something other than the map view alone in the container. */
    mount?: (container: HTMLElement, store: PickerStore, r: Rig) => () => void;
  };

async function mapRig(options: MapRigOptions = {}): Promise<MapRig> {
  install(options);
  const r = await rig(options);
  const container = document.createElement('div');
  document.body.append(container);
  const mount = options.mount ?? ((into, store) => mountMapView(into, store, { adapter: r.window, ...options.picker }));
  const unmount = mount(container, r.store, r);
  ended.push(unmount);
  const canvas = container.querySelector('canvas');
  if (canvas === null) throw new Error('the map view has no canvas');
  const frames = async (count = 1): Promise<void> => {
    for (let at = 0; at < count; at += 1) await r.advance(16);
  };
  const draws = (): Drawn[] => drawMock.mock.calls.map(drawnOf);
  const last = (): Drawn => {
    const all = draws();
    const found = all[all.length - 1];
    if (found === undefined) throw new Error('nothing was drawn');
    return found;
  };
  const observer = (): StandInObserver => {
    const found = StandInObserver.made.find((made) => made.targets.has(canvas));
    if (found === undefined) throw new Error('nothing observes the canvas');
    return found;
  };
  observer().size(options.width ?? 412, options.height ?? 915, options.device);
  await frames(3);
  await r.settle();
  await frames(2);
  const made: MapRig = {
    ...r,
    container,
    canvas,
    unmount,
    frames,
    draws,
    last,
    screen: (x, y) => {
      const { viewport } = last();
      return [(x - viewport.x) * viewport.scale, (y - viewport.y) * viewport.scale];
    },
    tap: async (x, y, pointerType = 'mouse') => {
      pointer(canvas, 'pointerdown', 1, x, y, pointerType);
      pointer(canvas, 'pointerup', 1, x, y, pointerType);
      await r.settle();
      await frames(2);
      await r.settle();
      await frames(1);
    },
    drag: async (dx, dy) => {
      pointer(canvas, 'pointerdown', 1, 200, 200);
      pointer(canvas, 'pointermove', 1, 200 + dx, 200 + dy);
      pointer(canvas, 'pointerup', 1, 200 + dx, 200 + dy);
      await frames(2);
      await r.settle();
      await frames(1);
    },
    pinch: async (x, y, factor) => {
      // In small steps, the two fingers moving in turn, as a pinch on a screen comes.
      pointer(canvas, 'pointerdown', 1, x - 50, y);
      pointer(canvas, 'pointerdown', 2, x + 50, y);
      const steps = 24;
      for (let at = 1; at <= steps; at += 1) {
        const half = 50 * factor ** (at / steps);
        pointer(canvas, 'pointermove', 1, x - half, y);
        pointer(canvas, 'pointermove', 2, x + half, y);
      }
      pointer(canvas, 'pointerup', 1, x - 50 * factor, y);
      pointer(canvas, 'pointerup', 2, x + 50 * factor, y);
      await frames(2);
      await r.settle();
      await frames(2);
    },
    observer,
    said: () => [...container.querySelectorAll('[role="status"] .sp-said > *')].map((line) => line.textContent ?? ''),
    line: () => container.querySelector('.sp-map-line')?.textContent ?? '',
    button: (name) => {
      const found = [...container.querySelectorAll('button')].find((candidate) => candidate.textContent === name);
      if (found === undefined) throw new Error(`no button ${name}`);
      return found;
    },
    cart: () => [...container.querySelectorAll('.sp-cart li [data-text]')].map((item) => item.textContent ?? ''),
  };
  return made;
}

const levelButton = (r: MapRig, name: string): HTMLButtonElement => r.button(text('level.name', { name }));

/** The level of detail a draw drew a place at, from what it was handed: as the renderer works it out. */
const lodOf = (drawn: Drawn, placeId: string): Lod => detailOf(placeOf(drawn.level, placeId), drawn.viewport.scale, drawn.state.taken, drawn.state.lods).lod;

/** The names of the buttons in an element that are shown: none in a hidden element. */
const names = (element: Element): string[] =>
  [...element.querySelectorAll('button')].filter((made) => made.closest('[hidden]') === null).map((made) => made.getAttribute('aria-label') ?? made.textContent ?? '');

/** Gives an element of a root the box `getBoundingClientRect` answers: every edge 0 but those given. */
function rectOf(root: Element, selector: string, edges: Partial<DOMRect>): void {
  const element = root.querySelector<HTMLElement>(selector);
  if (element === null) throw new Error(`no ${selector}`);
  element.getBoundingClientRect = () => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}), ...edges }) as DOMRect;
}

/** The bands at the top and the bottom of the canvas that the map reports it keeps clear, in CSS pixels. */
function bandsOf(r: MapRig): [number, number] {
  const map = r.container.querySelector('.sp-map');
  const top = map?.getAttribute('data-band-top');
  const bottom = map?.getAttribute('data-band-bottom');
  if (top === null || top === undefined || bottom === null || bottom === undefined) throw new Error('the map reports no bands');
  return [Number(top), Number(bottom)];
}

/** The words of each item of the map's key, in order. */
const keyOf = (r: MapRig): string[] => [...r.container.querySelectorAll('.sp-map-foot .sp-legend li')].map((item) => item.textContent ?? '');

/** How the last draw drew a seat of a place, by the states it was handed, as the renderer reads them. */
function drawnAs(r: MapRig, seatId: string, placeId: string): string {
  const { state } = r.last();
  if (state.pending.has(seatId)) return 'pending';
  if (state.releasing.has(seatId)) return 'releasing';
  if (state.yours.has(seatId)) return 'yours';
  return state.taken[placeId]?.has(seatId) === true ? 'taken' : 'free';
}

describe('the frame', () => {
  const yours = text('seat.yours');
  const taken = text('seat.taken');
  const pending = text('seat.pending');
  const wheelchair = text('seat.wheelchair');
  const companion = text('seat.companion');
  const restricted = text('seat.restrictedView');
  const categoryText = { A: { name: 'Band A', price: 'CA$25.00' }, B: { name: 'Band B', price: 'CA$15.00' } };
  const bands = [join('Band A', 'CA$25.00'), join('Band B', 'CA$15.00')];

  it('the overlay bar holds the level switch and Best available seats; on a fine pointer the zoom group of three sits in the foot', async () => {
    const r = await mapRig({ chart: BALCONY, fine: true });
    const root = r.container;
    expect(names(root.querySelector('.sp-overlay')!)).toEqual(expect.arrayContaining(['Best available seats']));
    expect(names(root.querySelector('.sp-map-foot .sp-zoom')!)).toEqual(['Zoom in', 'Zoom out', 'Show the whole map']);
    // The level switch first, at the bar's start; Best available seats at its end; nothing of the zoom in the bar.
    expect(names(root.querySelector('.sp-overlay-start')!)).toEqual([text('level.name', { name: 'Stalls' }), text('level.name', { name: 'Balcony' })]);
    expect(names(root.querySelector('.sp-overlay-end')!)).toEqual([text('best.heading')]);
    // The frame's parts in the order of the document: the bar and the slot over the canvas, then the foot.
    const map = root.querySelector('.sp-map');
    expect([...(map?.children ?? [])].map((child) => child.className)).toEqual(['sp-map-top', 'sp-map-foot', 'sp-best-pop', 'sp-map-area', 'sp-probe']);
    expect([...(root.querySelector('.sp-map-top')?.children ?? [])].map((child) => child.className)).toEqual(['sp-overlay', 'sp-overlay-slot', 'sp-map-stage']);
    expect(root.querySelector('.sp-overlay-slot')?.childNodes.length).toBe(0);
    expect(root.querySelector('.sp-map-stage > canvas')?.getAttribute('aria-hidden')).toBe('true');
    expect([...(root.querySelector('.sp-map-foot')?.children ?? [])].map((child) => child.className.split(' ')[0])).toEqual(['sp-map-line', 'sp-legend', 'sp-zoom']);
    // The zoom buttons work from the foot.
    const before = r.last().viewport.scale;
    root.querySelector<HTMLButtonElement>('.sp-zoom .sp-zoom-in')?.click();
    await r.frames(1);
    expect(r.last().viewport.scale).toBeCloseTo(2 * before, 9);
  });

  it('on a coarse pointer no zoom group is shown at fit, and one button named "Show the whole map" appears in the bar once zoomed', async () => {
    const r = await mapRig();
    const root = r.container;
    const bar = root.querySelector('.sp-overlay')!;
    const best = text('best.heading');
    // At the fit: no zoom group in the foot, and the bar holds Best available seats alone.
    expect(names(root.querySelector('.sp-map-foot')!)).toEqual([]);
    expect(names(bar)).toEqual([best]);
    // Zoomed by a pinch: the one button, at the bar's end, after Best available seats.
    await r.pinch(206, 400, 1.6);
    expect(names(bar)).toEqual([best, 'Show the whole map']);
    expect(names(root.querySelector('.sp-overlay-end')!)).toEqual([best, 'Show the whole map']);
    expect(names(root.querySelector('.sp-map-foot')!)).toEqual([]);
    // It shows the whole map, and goes, as at the fit; Best available seats stays.
    const fitted = r.draws()[0]?.viewport;
    root.querySelector<HTMLButtonElement>('.sp-overlay-end .sp-fit')?.click();
    await r.frames(2);
    expect(r.last().viewport).toEqual(fitted);
    expect(names(bar)).toEqual([best]);
    // A mouse comes: the zoom group is shown in the foot, and the bar's own fit goes, zoomed or not.
    await r.pinch(206, 400, 1.6);
    setMedia(FINE, true);
    expect(names(bar)).toEqual([best]);
    expect(names(root.querySelector('.sp-map-foot')!)).toEqual(['Zoom in', 'Zoom out', 'Show the whole map']);
    setMedia(FINE, false);
    expect(names(bar)).toEqual([best, 'Show the whole map']);
  });

  it('on a coarse pointer the map alone shows Best available seats in its bar, and it opens the form in its popover', async () => {
    const r = await mapRig();
    const root = r.container;
    const open = root.querySelector<HTMLButtonElement>('.sp-overlay-end .sp-best-open');
    const pop = root.querySelector<HTMLElement>('.sp-map > .sp-best-pop');
    if (open === null || pop === null) throw new Error('no popover');
    // The map drawn alone has no list: its bar is the way to the form, with a finger as with a mouse.
    expect(open.closest('[hidden]')).toBeNull();
    expect(open.textContent).toBe(text('best.heading'));
    expect(root.querySelectorAll('form.sp-best')).toHaveLength(1);
    expect(pop.hidden).toBe(true);
    open.click();
    expect(pop.hidden).toBe(false);
    expect(open.getAttribute('aria-expanded')).toBe('true');
    expect(pop.querySelector('form.sp-best')?.closest('[hidden]')).toBeNull();
    expect(document.activeElement).toBe(pop.querySelector('select'));
    // The form asks the store from there and holds seats; the popover closes, the focus back on the button.
    pop.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await r.advance(500);
    await r.settle();
    await r.frames(1);
    expect(ids(r.state().hold)).toHaveLength(1);
    expect(pop.hidden).toBe(true);
    expect(document.activeElement).toBe(open);
    // Zoomed by a pinch, Show the whole map comes after it, and it opens the popover still.
    await r.pinch(206, 400, 1.6);
    expect(names(root.querySelector('.sp-overlay-end')!)).toEqual([text('best.heading'), text('map.fit')]);
    open.click();
    expect(pop.hidden).toBe(false);
    expect(open.getAttribute('aria-expanded')).toBe('true');
  });

  it('the popover closes when Best available seats leaves the page, so that it is never open without its button', async () => {
    const r = await mapRig();
    const open = r.container.querySelector<HTMLButtonElement>('.sp-overlay-end .sp-best-open');
    const pop = r.container.querySelector<HTMLElement>('.sp-map > .sp-best-pop');
    if (open === null || pop === null) throw new Error('no popover');
    open.click();
    expect(pop.hidden).toBe(false);
    expect(pop.contains(document.activeElement)).toBe(true);
    // A new box of the button that keeps it on the page (a larger text, another width) leaves the popover open.
    r.observer().sizeOf(open, 180, 20);
    expect(pop.hidden).toBe(false);
    // A host hides the button, a layout of its own with a button of its own: the popover closes with it, and the focus
    // that was in it goes to the heading of the cart, not to the page.
    r.observer().sizeOf(open, 0, 0);
    expect(pop.hidden).toBe(true);
    expect(open.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(r.container.querySelector('.sp-cart h2'));
    // Back on the page, the button finds the popover closed, and opens it.
    r.observer().sizeOf(open, 180, 20);
    expect(pop.hidden).toBe(true);
    open.click();
    expect(pop.hidden).toBe(false);
    // Hidden with the focus outside the popover, on a control of the host's, it closes too, and the focus stays there.
    const hosts = document.createElement('button');
    document.body.append(hosts);
    hosts.focus();
    r.observer().sizeOf(open, 0, 0);
    expect(pop.hidden).toBe(true);
    expect(document.activeElement).toBe(hosts);
    // Hidden with the focus on the button itself, the popover closed (the Escape key gives the focus back to it): the
    // focus goes to the heading of the cart too. A style of the host's sets no `hidden` the view could find.
    r.observer().sizeOf(open, 180, 20);
    open.click();
    expect(pop.hidden).toBe(false);
    pop.querySelector('select')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(pop.hidden).toBe(true);
    expect(document.activeElement).toBe(open);
    r.observer().sizeOf(open, 0, 0);
    expect(open.closest('[hidden]')).toBeNull();
    expect(document.activeElement).toBe(r.container.querySelector('.sp-cart h2'));
    // And with the popover open and the focus on the button (Shift+Tab from the form's first control, with a finger at
    // the fit): the popover closes, and the focus goes to the heading of the cart.
    r.observer().sizeOf(open, 180, 20);
    open.click();
    expect(pop.hidden).toBe(false);
    open.focus();
    r.observer().sizeOf(open, 0, 0);
    expect(pop.hidden).toBe(true);
    expect(open.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(r.container.querySelector('.sp-cart h2'));
    // A browser drops the focus of a button a style takes off the page on the page itself, in a task of its own that
    // can come before the observer's word: a blur with no element after it, the button with no box. The focus goes to
    // the heading of the cart then, and the popover closes.
    r.observer().sizeOf(open, 180, 20);
    open.click();
    expect(pop.hidden).toBe(false);
    open.focus();
    expect(open.getClientRects()).toHaveLength(0);
    open.blur();
    expect(pop.hidden).toBe(true);
    expect(open.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(r.container.querySelector('.sp-cart h2'));
    // The same blur of a button still on the page (the window loses the focus, a press on the page's ground) moves
    // nothing, and leaves the popover open.
    open.getClientRects = () => [{ x: 0, y: 0, top: 0, left: 0, right: 180, bottom: 20, width: 180, height: 20 }] as unknown as DOMRectList;
    open.click();
    expect(pop.hidden).toBe(false);
    open.focus();
    open.blur();
    expect(pop.hidden).toBe(false);
    expect(document.activeElement).toBe(document.body);
  });

  it("the stops of Tab around the open popover: with a mouse the foot's zoom buttons come between Best available seats and the form; with a finger at the fit the two are next to each other, and once zoomed Show the whole map comes between them", async () => {
    const r = await mapRig();
    const open = r.container.querySelector<HTMLButtonElement>('.sp-overlay-end .sp-best-open');
    const pop = r.container.querySelector<HTMLElement>('.sp-map > .sp-best-pop');
    const select = pop?.querySelector('select');
    if (open === null || pop === null || select === null || select === undefined) throw new Error('no popover');
    // The stops of Tab in the order of the document, as a browser takes them: the controls that are shown, and an
    // element with a tabindex of 0. The line holds what it shows here, so it is no stop.
    const stops = (): Element[] => [...r.container.querySelectorAll('button, select, input, [tabindex]')].filter((made) => made.closest('[hidden]') === null && made.getAttribute('tabindex') !== '-1');
    const around = (): [string, string] => {
      const all = stops();
      const nameOf = (made: Element | undefined): string => (made === undefined ? '' : made === select ? 'select' : (made.textContent ?? ''));
      return [nameOf(all[all.indexOf(open) + 1]), nameOf(all[all.indexOf(select) - 1])];
    };
    open.click();
    expect(pop.hidden).toBe(false);
    expect(r.container.querySelector('.sp-map-line')?.hasAttribute('tabindex')).toBe(false);
    // A finger, at the fit: after the button the form's first control, and before that control the button.
    expect(around()).toEqual(['select', text('best.heading')]);
    // A mouse: the zoom buttons in the foot come between them.
    setMedia(FINE, true);
    expect(around()).toEqual([text('map.zoomIn'), text('map.fit')]);
    // A finger, once the map is zoomed: the bar's Show the whole map comes between them.
    setMedia(FINE, false);
    await r.pinch(206, 400, 1.6);
    open.click();
    expect(pop.hidden).toBe(false);
    expect(around()).toEqual([text('map.fit'), text('map.fit')]);
  });

  it('while the map is unavailable, Best available seats is aria-disabled: a popover open then closes, the focus back on the button, and a press opens nothing and says why', async () => {
    const r = await mapRig();
    const open = r.container.querySelector<HTMLButtonElement>('.sp-overlay-end .sp-best-open');
    const pop = r.container.querySelector<HTMLElement>('.sp-map > .sp-best-pop');
    if (open === null || pop === null) throw new Error('no popover');
    expect(open.hasAttribute('aria-disabled')).toBe(false);
    open.click();
    expect(pop.hidden).toBe(false);
    expect(pop.contains(document.activeElement)).toBe(true);
    // The map answers NOT_FOUND at a poll (it is read at every third, at 6 s): there is no map to choose from, and the
    // form in the popover is hidden. The map stays drawn, and so does the button; the popover does not stay open empty.
    r.service.failNext('readMap', { ok: false, code: 'NOT_FOUND' });
    await r.advance(6000);
    await r.frames(1);
    expect(r.state().status).toBe('unavailable');
    expect(r.container.querySelector('.sp-map')?.closest('[hidden]')).toBeNull();
    expect(open.closest('[hidden]')).toBeNull();
    expect(open.getAttribute('aria-disabled')).toBe('true');
    expect(pop.hidden).toBe(true);
    expect(open.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(open);
    // A press opens nothing, and says why, as a press on any control that cannot act now does.
    open.click();
    expect(pop.hidden).toBe(true);
    expect(open.getAttribute('aria-expanded')).toBe('false');
    expect(r.said()).toContain(text('code.NOT_FOUND'));
    // The map read again, five seconds after: the button opens the form again.
    await r.advance(5000);
    await r.frames(1);
    expect(r.state().status).toBe('ready');
    expect(open.hasAttribute('aria-disabled')).toBe(false);
    open.click();
    expect(pop.hidden).toBe(false);
    expect(pop.querySelector('form.sp-best')?.closest('[hidden]')).toBeNull();
  });

  it('the fit keeps the level inside the top band the bar and the slot measure and the bottom band the foot measures', async () => {
    const W = 1200;
    const H = 800;
    const r = await mapRig({ chart: ARENA, fine: true, width: W, height: H });
    const root = r.container;
    const setRect = (selector: string, edges: Partial<DOMRect>): void => rectOf(root, selector, edges);
    const fitNow = async (): Promise<void> => {
      root.querySelector<HTMLButtonElement>('.sp-zoom .sp-zoom-fit')?.click();
      await r.frames(2);
    };
    setRect('.sp-overlay', { bottom: 60 });
    setRect('.sp-overlay-slot', { height: 52 });
    setRect('.sp-map-foot', { height: 64 });
    await fitNow();
    expect(fitBelowLineSpy).toHaveBeenLastCalledWith(expect.anything(), W, H, 60 + 52 + 16, 64);
    expect(root.querySelector('.sp-map')!.getAttribute('data-band-top')).toBe('128');
    expect(root.querySelector('.sp-map')!.getAttribute('data-band-bottom')).toBe('64');
    // The level between the two, by the padding, and the draw keeps its labels below the top one.
    const { level, viewport, state } = r.last();
    expect((level.bounds[1] - viewport.y) * viewport.scale).toBeGreaterThanOrEqual(128 + 24 - 1e-6);
    expect((level.bounds[3] - viewport.y) * viewport.scale).toBeLessThanOrEqual(H - 64 - 24 + 1e-6);
    expect(state.bandTop).toBe(128);
    // Measured from the canvas's top: a canvas 100 px down the page, the bar's foot 160 px down.
    setRect('canvas', { top: 100, bottom: 900, height: 800 });
    setRect('.sp-overlay', { top: 116, bottom: 160 });
    await fitNow();
    expect(fitBelowLineSpy).toHaveBeenLastCalledWith(expect.anything(), W, H, 60 + 52 + 16, 64);
    // Whole pixels, rounded up.
    setRect('.sp-overlay', { top: 116, bottom: 160.4 });
    await fitNow();
    expect(fitBelowLineSpy).toHaveBeenLastCalledWith(expect.anything(), W, H, 129, 64);
    // The bar grows while the map is untouched: the observer's word refits it; once the buyer moved it, it stays.
    setRect('.sp-overlay', { top: 116, bottom: 200 });
    r.observer().size(W, H);
    await r.frames(1);
    expect(bandsOf(r)).toEqual([168, 64]);
    expect(r.last().viewport).toEqual(fitBelowLine(level, W, H, 168, 64));
    await r.drag(30, 0);
    const moved = r.last().viewport;
    setRect('.sp-map-foot', { height: 90 });
    r.observer().size(W, H);
    await r.frames(1);
    expect(bandsOf(r)).toEqual([168, 90]);
    expect(r.last().viewport).toEqual(moved);
    // In a phone's window the bar is inset 12 px: 12 + 44 + 12.
    const phone = await mapRig({ chart: ARENA, narrow: true });
    rectOf(phone.container, '.sp-overlay', { top: 12, bottom: 56 });
    phone.observer().size(412, 915);
    await phone.frames(1);
    expect(bandsOf(phone)[0]).toBe(68);
  });

  it('the key lists Yours always, Taken only where the shown level has a taken seat, "Being held for you" only while a seat is pending, and each flag only where the level has it; then each category with its swatch, name and price', async () => {
    const r = await mapRig({ fine: true, width: 1200, height: 800, mock: { latencyMs: 60 }, picker: { categoryText } });
    expect(keyOf(r)).toEqual([yours, wheelchair, companion, ...bands]);
    // Another buyer takes a seat of the stalls: once it is read, the key has Taken.
    r.service.takeAsOther(['S1-C-1']);
    await r.advance(6_000);
    await r.settle();
    await r.frames(2);
    expect(r.state().taken.S1?.has('S1-C-1')).toBe(true);
    expect(keyOf(r)).toEqual([yours, taken, wheelchair, companion, ...bands]);
    // A seat on its way to the buyer, and then the buyer's.
    r.store.toggleSeat('S1-B-3');
    expect(r.state().pending.add).toEqual(['S1-B-3']);
    expect(keyOf(r)).toEqual([yours, taken, pending, wheelchair, companion, ...bands]);
    await r.advance(200);
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    expect(keyOf(r)).toEqual([yours, taken, wheelchair, companion, ...bands]);
    // Each item: its swatch, then its words.
    for (const item of r.container.querySelectorAll('.sp-legend li')) {
      expect(item.className).toBe('sp-legend-item');
      expect([...item.children].map((child) => child.tagName.toLowerCase())).toEqual(['svg', 'span']);
      expect(item.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    }
    // The balcony has seats of a restricted view and no wheelchair space: its key says so.
    const two = await mapRig({ chart: BALCONY, fine: true });
    expect(keyOf(two)).toEqual([yours, wheelchair, companion, 'Stalls', 'Balcony']);
    levelButton(two, 'Balcony').click();
    await two.settle();
    await two.frames(2);
    expect(keyOf(two)).toEqual([yours, restricted, 'Stalls', 'Balcony']);
    // Without the colours of categories a free seat is a mark of its own, where the categories were.
    const plain = await mapRig({ picker: { theme: { noCategoryColors: true } } });
    expect(keyOf(plain)).toEqual([yours, wheelchair, companion, text('seat.free')]);
  });

  it("the key lists no Taken where the only taken seat of the shown level is the buyer's own, held, active or locked, which the section's document lists, as every document does; another's taken seat beside it is listed, and so is a seat the buyer gave up that another takes before the next poll, from that poll, whose read of the section draws it taken, though the section's v is what it was when its document listed the buyer's seat; one nobody takes is drawn free after it: on theatre-50, split", async () => {
    const r = await mapRig({ mock: { split: true } });
    r.store.toggleSeat('S1-A-5');
    await r.advance(6_000);
    await r.settle();
    await r.frames(2);
    expect(ids(r.state().hold)).toEqual(['S1-A-5']);
    expect([...(r.state().taken.S1 ?? [])]).toEqual(['S1-A-5']);
    expect(keyOf(r)).not.toContain(taken);
    // Locked, in payment, as a change refused with HOLD_LOCKED finds: still the buyer's.
    r.service.lock(r.state().hold?.holdId ?? '');
    r.store.toggleSeat('S1-A-6');
    await r.advance(6_000);
    await r.settle();
    await r.frames(2);
    expect(r.state().hold?.state).toBe('locked');
    expect(ids(r.state().hold)).toEqual(['S1-A-5']);
    expect([...(r.state().taken.S1 ?? [])]).toEqual(['S1-A-5']);
    expect(keyOf(r)).not.toContain(taken);
    // Another buyer takes a seat of the stalls too: Taken.
    r.service.takeAsOther(['S1-C-1']);
    await r.advance(6_000);
    await r.settle();
    await r.frames(2);
    expect(r.state().taken.S1?.has('S1-C-1')).toBe(true);
    expect(keyOf(r)).toContain(taken);
    // The buyer gives their seat up, and another takes it before the next poll: it counts from that poll, which reads the stalls.
    /** A map with Stalls Row A Seat 5 held, the stalls read while it was, and given up. */
    const givenUp = async (): Promise<MapRig> => {
      const made = await mapRig({ mock: { split: true } });
      made.store.toggleSeat('S1-A-5');
      await made.advance(6_000);
      await made.settle();
      await made.frames(2);
      expect([...(made.state().taken.S1 ?? [])]).toEqual(['S1-A-5']);
      expect(keyOf(made)).not.toContain(taken);
      made.store.toggleSeat('S1-A-5');
      await made.settle();
      await made.frames(2);
      expect(made.state().hold).toBeNull();
      expect(made.state().taken.S1?.size).toBe(0);
      expect(drawnAs(made, 'S1-A-5', 'S1')).toBe('free');
      expect(keyOf(made)).not.toContain(taken);
      return made;
    };
    const given = await givenUp();
    given.service.takeAsOther(['S1-A-5']);
    await given.advance(2_000);
    await given.settle();
    await given.frames(2);
    expect([...(given.state().taken.S1 ?? [])]).toEqual(['S1-A-5']);
    expect(drawnAs(given, 'S1-A-5', 'S1')).toBe('taken');
    expect(keyOf(given)).toContain(taken);
    // Nobody takes it.
    const plain = await givenUp();
    await plain.advance(2_000);
    await plain.settle();
    await plain.frames(2);
    expect(plain.state().taken.S1?.size).toBe(0);
    expect(drawnAs(plain, 'S1-A-5', 'S1')).toBe('free');
    expect(keyOf(plain)).not.toContain(taken);
  });

  it("the key lists no Taken for a seat on its way into the buyer's hold that the section's document lists, read after the request reached the service and before its answer came, nor once the hold is answered; where the request is refused, the seat being another buyer's, it lists Taken after the next read: on theatre-50, split, Stalls Row A Seat 5", async () => {
    const answer = deferred<undefined>();
    const r = await mapRig({ mock: { split: true }, wrap: heldBack(answer.promise) });
    r.store.toggleSeat('S1-A-5');
    await r.advance(6_000);
    await r.settle();
    await r.frames(2);
    expect(r.state().hold).toBeNull();
    expect(r.state().pending.add).toEqual(['S1-A-5']);
    expect([...(r.state().taken.S1 ?? [])]).toEqual(['S1-A-5']);
    expect(keyOf(r)).not.toContain(taken);
    answer.resolve(undefined);
    await r.settle();
    await r.frames(2);
    expect(ids(r.state().hold)).toEqual(['S1-A-5']);
    expect(keyOf(r)).not.toContain(taken);
    // Another buyer took the seat before the request reached the service, which refuses it.
    const refusal = deferred<undefined>();
    const lost = await mapRig({ mock: { split: true }, wrap: heldBack(refusal.promise) });
    lost.service.takeAsOther(['S1-A-5']);
    lost.store.toggleSeat('S1-A-5');
    await lost.advance(6_000);
    await lost.settle();
    await lost.frames(2);
    expect(lost.state().pending.add).toEqual(['S1-A-5']);
    expect([...(lost.state().taken.S1 ?? [])]).toEqual(['S1-A-5']);
    expect(keyOf(lost)).not.toContain(taken);
    refusal.resolve(undefined);
    await lost.advance(6_000);
    await lost.settle();
    await lost.frames(2);
    expect(lost.state().hold).toBeNull();
    expect(lost.state().pending.add).toEqual([]);
    expect([...(lost.state().taken.S1 ?? [])]).toEqual(['S1-A-5']);
    expect(keyOf(lost)).toContain(taken);
  });

  it("the key keeps Taken once a taken seat of the shown level has been known, and each flag's mark once a section read has had it, as the map closes the section and opens it again, as a zoom in and back to the whole map does: on theatre-50, split, with a seat taken only in the circle, S2, and on balcony-2-levels, split, whose wheelchair space and companion seat stand in the stalls' left section, SL", async () => {
    /** The keys while the map zooms in about a point of the chart, which closes `place`, and back to the whole map, which opens it again, `times` times. */
    async function cycles(r: MapRig, at: [number, number], place: string, times: number): Promise<string[][]> {
      const keys: string[][] = [];
      for (let k = 0; k < times; k += 1) {
        await r.pinch(...r.screen(...at), 8);
        await r.advance(1000);
        await r.frames(2);
        // Closed: the store forgets its taken seats and, of a split chart, its seats.
        expect([own(r.state().taken, place), own(r.state().sections, place)], `${place} closed`).toEqual([false, false]);
        keys.push(keyOf(r));
        r.button(text('map.fit')).click();
        await r.advance(1000);
        await r.settle();
        await r.frames(2);
        expect(own(r.state().taken, place), `${place} open`).toBe(true);
        keys.push(keyOf(r));
      }
      return keys;
    }
    const r = await mapRig({ width: 1200, height: 300, mock: { split: true } });
    r.service.takeAsOther(['S2-D-5']);
    await r.advance(6_000);
    await r.settle();
    await r.frames(2);
    expect(r.state().taken.S2?.has('S2-D-5')).toBe(true);
    expect(keyOf(r)).toContain(taken);
    // Zoomed in on the stalls' front row, the circle leaves the canvas and is closed; the whole map opens it again.
    const over = [keyOf(r), ...(await cycles(r, [375, 100], 'S2', 2))];
    expect(over.every((key) => key.includes(taken)), JSON.stringify(over)).toBe(true);
    expect(new Set(over.map((key) => JSON.stringify(key))).size).toBe(1);
    // The stalls' left section, with its wheelchair space and companion seat, leaves the canvas as the map zooms in on
    // the right one: the map keeps the seats it has read, and the marks stay.
    const two = await mapRig({ chart: BALCONY, width: 260, mock: { split: true } });
    expect(Object.keys(two.state().sections).sort()).toEqual(['SL', 'SR']);
    expect(keyOf(two)).toEqual([yours, wheelchair, companion, 'Stalls', 'Balcony']);
    const flags = [keyOf(two), ...(await cycles(two, [840, 130], 'SL', 2))];
    expect(new Set(flags.map((key) => JSON.stringify(key))).size, JSON.stringify(flags)).toBe(1);
  });

  it("the key forgets the taken seats it has known once the map names another chart: on theatre-50, with another buyer's seat held in the circle, given up as the new chart comes", async () => {
    let changed = false;
    const r = await mapRig({
      width: 1200,
      height: 800,
      wrap: (inner) =>
        override(inner, {
          readMap: async () => {
            const result = await inner.readMap();
            return result.ok && changed ? { ok: true, value: { ...result.value, chartHash: 'f'.repeat(64) } } : result;
          },
          readChart: async (map) => (changed ? { ok: true, value: copy(THEATRE) } : inner.readChart(map)),
        }),
    });
    const hold = ok(await r.direct(r.other.createHold({ seats: ['S2-D-5'] }, fresh())));
    await r.advance(6_000);
    await r.settle();
    await r.frames(2);
    expect(r.state().taken.S2?.has('S2-D-5')).toBe(true);
    expect(keyOf(r)).toContain(taken);
    changed = true;
    ok(await r.direct(r.other.releaseHold(hold.holdId, fresh())));
    await r.advance(12_000);
    await r.settle();
    await r.frames(2);
    expect(r.state().map?.chartHash).toBe('f'.repeat(64));
    expect(r.state().taken.S2?.size).toBe(0);
    expect(keyOf(r)).not.toContain(taken);
  });

  it("the key never lists Taken for the seat of a hold that lapses, read while it was held, and draws it free from the lapse: on theatre-50, Stalls Row B Seat 3, held 30 s, its lapse answered 50 ms after the count reached zero, between two polls", async () => {
    const r = await mapRig({ width: 1200, height: 800, mock: { latencyMs: 50, rules: { holdSeconds: 30, maxSeatsPerOrder: 8 } } });
    await r.advance(1000);
    r.store.toggleSeat('S1-B-3');
    await r.advance(6_000);
    await r.frames(2);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    expect(r.state().taken.S1?.has('S1-B-3')).toBe(true);
    const keys = new Set<string>();
    const drawn = new Set<string>();
    for (let k = 0; k < 400 && r.state().hold !== null; k += 1) {
      await r.advance(100);
      keys.add(JSON.stringify(keyOf(r)));
    }
    expect(r.state().hold).toBeNull();
    for (let k = 0; k < 5; k += 1) {
      await r.frames(1);
      keys.add(JSON.stringify(keyOf(r)));
      drawn.add(drawnAs(r, 'S1-B-3', 'S1'));
      await r.advance(2000);
    }
    expect([...keys].some((key) => key.includes(taken)), [...keys].join(' ')).toBe(false);
    expect([...drawn]).toEqual(['free']);
  });

  it('with legendCategories false the key lists the marks and no category', async () => {
    const r = await mapRig({ fine: true, width: 1200, height: 800, picker: { categoryText, legendCategories: false } });
    expect(keyOf(r)).toEqual([yours, wheelchair, companion]);
    for (const words of keyOf(r)) expect(words).not.toMatch(/Band A|Band B/);
    // Nor the free seat's mark that stands for them without their colours.
    const plain = await mapRig({ picker: { legendCategories: false, theme: { noCategoryColors: true } } });
    expect(keyOf(plain)).toEqual([yours, wheelchair, companion]);
  });

  it('each key swatch is markSvg of the mark the canvas draws', async () => {
    const r = await mapRig({ fine: true, width: 1200, height: 800 });
    r.service.takeAsOther(['S1-C-1']);
    await r.advance(6_000);
    await r.settle();
    await r.frames(2);
    expect(r.state().taken.S1?.has('S1-C-1')).toBe(true);
    const svgs = (): string[] => [...r.container.querySelectorAll('.sp-legend li > svg')].map((svg) => svg.outerHTML);
    const expected = (categories: string[]): string[] => {
      const { theme, categoryColors } = r.last().state;
      const colours = (fill: string): MarkColours => ({ fill, text: theme.text, background: theme.background, seatYours: theme.seatYours, seatPending: theme.seatPending, seatTaken: theme.seatTaken, seatTakenFill: theme.seatTakenFill });
      const specs: MarkSpec[] = [
        { state: 'yours', flags: [], colours: colours(theme.seatFree) },
        { state: 'taken', flags: [], colours: colours(theme.seatFree) },
        { state: 'free', flags: ['wheelchair'], colours: colours(theme.seatFree) },
        { state: 'free', flags: ['companion'], colours: colours(theme.seatFree) },
        ...categories.map((id): MarkSpec => ({ state: 'free', flags: [], colours: colours(categoryColors[id] ?? theme.seatFree) })),
      ];
      return specs.map((spec) => markSvg(document, spec, 16).outerHTML);
    };
    expect(r.last().state.categoryColors.A).toBe(computed('#1F6FEB'));
    expect(svgs()).toEqual(expected(['A', 'B']));
    // Under forced colours: in the system's colours the canvas draws in, a free seat's mark where the categories were.
    setMedia(FORCED, true);
    await r.frames(1);
    expect(r.last().state.theme.noCategoryColors).toBe(true);
    const forced = expected([]);
    const { theme } = r.last().state;
    forced.push(markSvg(document, { state: 'free', flags: [], colours: { fill: theme.seatFree, text: theme.text, background: theme.background, seatYours: theme.seatYours, seatPending: theme.seatPending, seatTaken: theme.seatTaken, seatTakenFill: theme.seatTakenFill } }, 16).outerHTML);
    expect(svgs()).toEqual(forced);
    // The balcony's restricted view.
    const two = await mapRig({ chart: BALCONY, fine: true });
    levelButton(two, 'Balcony').click();
    await two.settle();
    await two.frames(2);
    const shown = two.last().state.theme;
    const restrictedMark = markSvg(document, { state: 'free', flags: ['restricted_view'], colours: { fill: shown.seatFree, text: shown.text, background: shown.background, seatYours: shown.seatYours, seatPending: shown.seatPending, seatTaken: shown.seatTaken, seatTakenFill: shown.seatTakenFill } }, 16).outerHTML;
    expect([...two.container.querySelectorAll('.sp-legend li > svg')].map((svg) => svg.outerHTML)[1]).toBe(restrictedMark);
  });

  it('hovering never refits: the line has a reserved row, and its text changes without a new measure', async () => {
    const r = await mapRig({ fine: true, width: 1200, height: 800 });
    const element = (selector: string): HTMLElement => {
      const found = r.container.querySelector<HTMLElement>(selector);
      if (found === null) throw new Error(`no ${selector}`);
      return found;
    };
    const line = element('.sp-map-line');
    const foot = element('.sp-map-foot');
    // The boxes as a narrow map lays them out: the line a row tall with no words, and two rows with a seat's, which the
    // foot grows by. Every box a measure of the bands reads, counted.
    const lineHeight = (): number => (line.textContent === '' ? 22 : 45);
    const heights: Record<string, () => number> = { '.sp-overlay': () => 0, '.sp-overlay-slot': () => 0, '.sp-map-foot': () => 121 + lineHeight(), '.sp-map-line': lineHeight };
    let measures = 0;
    for (const [selector, height] of Object.entries(heights)) {
      element(selector).getBoundingClientRect = () => {
        measures += 1;
        return { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: height(), width: 0, height: height(), toJSON: () => ({}) } as DOMRect;
      };
    }
    // Fitted to them: the bands are measured at a fit.
    element('.sp-zoom .sp-zoom-fit').click();
    await r.frames(2);
    const before = bandsOf(r);
    expect(before).toEqual([16, 143]);
    const viewport = r.last().viewport;
    measures = 0;
    // The browser tells of each box the words changed: the line's and the foot's.
    const wordsLaidOut = async (): Promise<void> => {
      r.observer().changed(line, foot);
      await r.frames(2);
    };
    const seat = seatOf(THEATRE, 'S1-B-3');
    const [x, y] = r.screen(seat.x, seat.y);
    r.canvas.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, pointerType: 'mouse', buttons: 0, clientX: x, clientY: y, bubbles: true }));
    await r.frames(2);
    // The line says the seat under the mouse, in two rows.
    expect(r.last().state.hover).toBe('S1-B-3');
    expect(r.line()).toContain(join(text('row.name', { name: 'B' }), text('seat.name', { name: '3' })));
    await wordsLaidOut();
    expect(heights['.sp-map-foot']?.()).toBe(166);
    expect(measures).toBe(0);
    expect(bandsOf(r)).toEqual(before);
    expect(r.last().viewport).toEqual(viewport);
    // The mouse leaves: the line has nothing to say again, and still nothing is measured.
    r.canvas.dispatchEvent(new PointerEvent('pointerleave', { pointerId: 1, pointerType: 'mouse', bubbles: true }));
    await r.frames(2);
    expect(r.line()).toBe('');
    await wordsLaidOut();
    expect(measures).toBe(0);
    expect(bandsOf(r)).toEqual(before);
    expect(r.last().viewport).toEqual(viewport);
    // A click holds the seat, and the line names it in two rows: the map stays where it is.
    await r.tap(x, y);
    await r.advance(200);
    await r.settle();
    await r.frames(2);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    expect(r.line()).toContain(join(text('row.name', { name: 'B' }), text('seat.name', { name: '3' })));
    await wordsLaidOut();
    expect(measures).toBe(0);
    expect(bandsOf(r)).toEqual(before);
    expect(r.last().viewport).toEqual(viewport);
    // A fit measures again, and keeps the map above the line as tall as its words make it.
    element('.sp-zoom .sp-zoom-fit').click();
    await r.frames(2);
    expect(bandsOf(r)).toEqual([16, 166]);
    // Its row is kept with no words: unseen, a line's height.
    const css = readFileSync(new NodeUrl('../picker.css', import.meta.url), 'utf8');
    expect(css).toMatch(/\.sp-list \.sp-map-line:empty \{\s*visibility: hidden;\s*\}/);
    expect(css).toMatch(/\.sp-list \.sp-map-line:empty::before \{\s*content: "\\00a0";\s*\}/);
  });

  it('a new size of the key or of the zoom buttons refits a map the buyer has not moved, as one of the bar does, counting the line as it was at the fit; one the buyer moved stays', async () => {
    const W = 1200;
    const H = 800;
    const r = await mapRig({ chart: ARENA, fine: true, width: W, height: H });
    const root = r.container;
    const part = (selector: string): HTMLElement => {
      const found = root.querySelector<HTMLElement>(selector);
      if (found === null) throw new Error(`no ${selector}`);
      return found;
    };
    const line = part('.sp-map-line');
    const foot = part('.sp-map-foot');
    // The foot as a page lays it out: its padding, the line, and the key and the zoom buttons in as many rows as they take,
    // up to its most height (none at first), past which it scrolls what it holds.
    let lineHeight = 22;
    let rows = 1;
    let most = Infinity;
    const box = (height: () => number) => (): DOMRect => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: height(), width: 0, height: height(), toJSON: () => ({}) }) as DOMRect;
    const holds = (): number => 20 + lineHeight + 24 * rows;
    line.getBoundingClientRect = box(() => lineHeight);
    foot.getBoundingClientRect = box(() => Math.min(most, holds()));
    Object.defineProperty(foot, 'scrollHeight', { configurable: true, get: holds });
    Object.defineProperty(foot, 'clientHeight', { configurable: true, get: () => Math.min(most, holds()) });
    const laidOut = async (...elements: HTMLElement[]): Promise<void> => {
      r.observer().changed(...elements, foot);
      await r.frames(1);
    };
    part('.sp-zoom .sp-zoom-fit').click();
    await r.frames(2);
    expect(bandsOf(r)).toEqual([16, 66]);
    const level = r.last().level;
    // The key wraps to another row, which the foot grows by.
    rows = 2;
    await laidOut(part('.sp-legend'));
    expect(bandsOf(r)).toEqual([16, 90]);
    expect(r.last().viewport).toEqual(fitBelowLine(level, W, H, 16, 90));
    // The zoom buttons wrap under the key.
    rows = 3;
    await laidOut(part('.sp-zoom'));
    expect(bandsOf(r)).toEqual([16, 114]);
    expect(r.last().viewport).toEqual(fitBelowLine(level, W, H, 16, 114));
    // The line takes two rows for a seat's words, and the key gives a row up meanwhile: the key's row counts, and the
    // line counts as it was at the fit, so that the words move nothing, by themselves or with the key.
    lineHeight = 45;
    await laidOut(line);
    expect(bandsOf(r)).toEqual([16, 114]);
    rows = 2;
    await laidOut(part('.sp-legend'), line);
    expect(bandsOf(r)).toEqual([16, 90]);
    expect(r.last().viewport).toEqual(fitBelowLine(level, W, H, 16, 90));
    // At a fit the line counts as it is.
    part('.sp-zoom .sp-zoom-fit').click();
    await r.frames(2);
    expect(bandsOf(r)).toEqual([16, 113]);
    // Moved by the buyer: the bands are measured, and the map stays.
    await r.drag(30, 0);
    const moved = r.last().viewport;
    rows = 1;
    await laidOut(part('.sp-legend'));
    expect(bandsOf(r)).toEqual([16, 89]);
    expect(r.last().viewport).toEqual(moved);
    // The foot at its most height at a fit, where a long line took it there. The line gives its rows up, and then the key
    // takes a row: the foot counts as tall as it would be with the line as at the fit, which is its most height, so the
    // map stays.
    most = 120;
    foot.style.setProperty('box-sizing', 'border-box');
    foot.style.setProperty('max-height', '120px');
    lineHeight = 100;
    part('.sp-zoom .sp-zoom-fit').click();
    await r.frames(30);
    expect(bandsOf(r)).toEqual([16, 120]);
    const capped = r.last().viewport;
    expect(capped).toEqual(fitBelowLine(level, W, H, 16, 120));
    lineHeight = 22;
    await laidOut(line);
    rows = 2;
    await laidOut(part('.sp-legend'));
    expect(bandsOf(r)).toEqual([16, 120]);
    expect(r.last().viewport).toEqual(capped);
    // So too where the most height is of the foot's content, its padding and border on top of it.
    rows = 1;
    lineHeight = 100;
    foot.style.setProperty('box-sizing', 'content-box');
    foot.style.setProperty('max-height', '96px');
    foot.style.setProperty('padding', '4px 0 12px');
    foot.style.setProperty('border-bottom', '8px solid');
    part('.sp-zoom .sp-zoom-fit').click();
    await r.frames(30);
    expect(bandsOf(r)).toEqual([16, 120]);
    lineHeight = 22;
    await laidOut(line);
    rows = 2;
    await laidOut(part('.sp-legend'));
    expect(bandsOf(r)).toEqual([16, 120]);
    expect(r.last().viewport).toEqual(capped);
    // A most height that is a share of the frame is no length in pixels: the foot at its most counts as tall as it is.
    rows = 1;
    lineHeight = 100;
    foot.style.setProperty('box-sizing', 'border-box');
    foot.style.setProperty('max-height', '15%');
    foot.style.removeProperty('padding');
    foot.style.removeProperty('border-bottom');
    part('.sp-zoom .sp-zoom-fit').click();
    await r.frames(30);
    expect(bandsOf(r)).toEqual([16, 120]);
    rows = 2;
    await laidOut(part('.sp-legend'));
    expect(bandsOf(r)).toEqual([16, 120]);
    expect(r.last().viewport).toEqual(capped);
  });

  it("the key's entry for a seat on its way counts for nothing in the bands: a click at the fit moves neither them nor the map, and a fit while it shows leaves it out", async () => {
    const W = 1200;
    const H = 800;
    const r = await mapRig({ fine: true, width: W, height: H, mock: { latencyMs: 500 } });
    const root = r.container;
    const part = (selector: string): HTMLElement => {
      const found = root.querySelector<HTMLElement>(selector);
      if (found === null) throw new Error(`no ${selector}`);
      return found;
    };
    const foot = part('.sp-map-foot');
    const legend = part('.sp-legend');
    const onItsWay = (): HTMLElement | undefined => [...legend.querySelectorAll<HTMLElement>('li')].find((item) => item.textContent === pending);
    // The foot as a narrow map lays it out: the key takes a row more for the entry of a seat on its way, where it is laid
    // out. Every row of the key is counted as the browser lays it out at the time it is measured.
    let rows = 1;
    const shownRows = (): number => rows + (onItsWay() !== undefined && onItsWay()?.style.getPropertyValue('display') !== 'none' ? 1 : 0);
    const box = (height: () => number) => (): DOMRect => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: height(), width: 0, height: height(), toJSON: () => ({}) }) as DOMRect;
    part('.sp-map-line').getBoundingClientRect = box(() => 22);
    foot.getBoundingClientRect = box(() => 20 + 22 + 24 * shownRows());
    const keyLaidOut = async (): Promise<void> => {
      r.observer().changed(legend);
      await r.frames(1);
    };
    part('.sp-zoom .sp-zoom-fit').click();
    await r.frames(2);
    expect(bandsOf(r)).toEqual([16, 66]);
    const fitted = r.last().viewport;
    // A seat on its way: the key says so, in a row more, and neither the bands nor the map move.
    r.store.toggleSeat('S1-B-3');
    await r.frames(1);
    expect(keyOf(r)).toContain(pending);
    expect(shownRows()).toBe(2);
    await keyLaidOut();
    expect(bandsOf(r)).toEqual([16, 66]);
    expect(r.last().viewport).toEqual(fitted);
    // Measured without it, and laid out with it again.
    expect(onItsWay()?.style.getPropertyValue('display')).toBe('');
    // Held: the entry goes, and still nothing moves.
    await r.advance(600);
    await r.settle();
    await r.frames(1);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    expect(onItsWay()).toBeUndefined();
    await keyLaidOut();
    expect(bandsOf(r)).toEqual([16, 66]);
    expect(r.last().viewport).toEqual(fitted);
    // While one is on its way, another change of the key counts, the entry still not.
    r.store.toggleSeat('S1-B-4');
    await r.frames(1);
    expect(onItsWay()).toBeDefined();
    rows = 2;
    await keyLaidOut();
    expect(bandsOf(r)).toEqual([16, 90]);
    expect(r.last().viewport).toEqual(fitBelowLine(r.last().level, W, H, 16, 90));
    // A fit while it shows leaves it out too.
    rows = 1;
    part('.sp-zoom .sp-zoom-fit').click();
    await r.frames(2);
    expect(bandsOf(r)).toEqual([16, 66]);
    expect(r.last().viewport).toEqual(fitted);
    expect(onItsWay()?.style.getPropertyValue('display')).toBe('');
    await r.advance(600);
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-B-3', 'S1-B-4']);
  });

  it("on a coarse pointer the bar's Show the whole map lands at the fit of the bands there are once it has gone; a zoom on its way keeps its target", async () => {
    const W = 412;
    const H = 915;
    const r = await mapRig({ chart: ARENA, narrow: true, reduced: false, width: W, height: H });
    const root = r.container;
    const overlay = root.querySelector<HTMLElement>('.sp-overlay');
    const barFit = root.querySelector<HTMLButtonElement>('.sp-overlay-end .sp-fit');
    if (overlay === null || barFit === null) throw new Error('no bar');
    // The bar as a phone lays it out at a large size of text: inset 12 px, a row of 44 px for Best available seats, and
    // a second row while the fit button is in it.
    let more = 0;
    const barHeight = (): number => 44 + (barFit.hidden ? 0 : 44) + more;
    overlay.getBoundingClientRect = () => ({ x: 0, y: 12, top: 12, left: 0, right: W, bottom: 12 + barHeight(), width: W, height: barHeight(), toJSON: () => ({}) }) as DOMRect;
    const barLaidOut = async (): Promise<void> => {
      r.observer().changed(overlay);
      await r.frames(1);
    };
    await barLaidOut();
    expect(bandsOf(r)).toEqual([68, 0]);
    const level = r.last().level;
    const fitted = r.last().viewport;
    expect(fitted).toEqual(fitBelowLine(level, W, H, 68, 0));
    // Zoomed by a pinch: the fit button comes, and the bar grows by it.
    await r.pinch(206, 400, 1.6);
    expect(barFit.hidden).toBe(false);
    await barLaidOut();
    expect(bandsOf(r)).toEqual([112, 0]);
    // Pressed: the fit flies from the band of the bar with the button in it. The button goes at the flight's first frame,
    // and the flight goes on to the fit of the bands there are then.
    barFit.click();
    await r.frames(1);
    expect(barFit.hidden).toBe(true);
    await barLaidOut();
    expect(bandsOf(r)).toEqual([68, 0]);
    await r.frames(30);
    expect(r.last().viewport).toEqual(fitted);
    // A zoom of a button on its way, the bar changing under it: it lands where it was going.
    setMedia(FINE, true);
    const before = r.last().viewport.scale;
    root.querySelector<HTMLButtonElement>('.sp-zoom .sp-zoom-in')?.click();
    await r.frames(1);
    more = 30;
    await barLaidOut();
    expect(bandsOf(r)).toEqual([98, 0]);
    await r.frames(30);
    expect(r.last().viewport.scale).toBeCloseTo(2 * before, 9);
  });

  it('the popover closes once a request it sent holds seats, the focus back on Best available seats; a refusal leaves it open; a press on the canvas closes it, and so does hiding the map', async () => {
    let setShown: (shown: boolean) => void = () => {};
    const r = await mapRig({
      fine: true,
      mount: (into, store, made) => {
        const mounted = mountMap(into, store, { adapter: made.window });
        setShown = mounted.setShown;
        return mounted.unmount;
      },
    });
    const open = r.container.querySelector<HTMLButtonElement>('.sp-overlay-end .sp-best-open');
    const pop = r.container.querySelector<HTMLElement>('.sp-map > .sp-best-pop');
    const submit = pop?.querySelector<HTMLButtonElement>('form.sp-best button[type="submit"]');
    if (open === null || pop === null || submit === null || submit === undefined) throw new Error('no popover');
    const answered = async (): Promise<void> => {
      await r.advance(500);
      await r.settle();
      await r.frames(1);
    };
    const send = (): void => {
      submit.focus();
      submit.closest('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    };
    open.click();
    // Refused: no seat is held, and the popover stays for another try.
    r.service.failNext('createHold', { ok: false, code: 'HOLD_LIMIT_REACHED', max: 8 });
    send();
    await answered();
    expect(r.calls('createHold')).toHaveLength(1);
    expect(r.state().hold).toBeNull();
    expect(r.state().busy).toBe(false);
    expect(pop.hidden).toBe(false);
    expect(document.activeElement).toBe(submit);
    // Sent again: open while it is on its way, and closed once it holds a seat, the focus back on the button.
    send();
    expect(r.state().busy).toBe(true);
    expect(pop.hidden).toBe(false);
    await answered();
    expect(ids(r.state().hold)).toHaveLength(1);
    expect(pop.hidden).toBe(true);
    expect(open.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(open);
    // A form the browser refuses sends nothing, and the popover waits for nothing: a seat held another way leaves it open.
    open.click();
    const quantity = pop.querySelector<HTMLInputElement>('input[type="number"]');
    if (quantity === null) throw new Error('no quantity');
    quantity.value = '0';
    r.forget();
    send();
    expect(r.calls()).toHaveLength(0);
    quantity.value = '1';
    r.store.toggleSeat('S1-B-5');
    await answered();
    expect(ids(r.state().hold)).toContain('S1-B-5');
    expect(pop.hidden).toBe(false);
    open.click();
    // Sent while the question before a wheelchair space is open, which the request withdraws as it is made: the popover
    // still waits for its seats, and closes once they are held.
    r.store.toggleSeat('S1-A-1');
    expect(r.state().confirmation?.seatId).toBe('S1-A-1');
    open.click();
    send();
    expect(r.state().confirmation).toBeNull();
    expect(pop.hidden).toBe(false);
    await answered();
    expect(ids(r.state().hold)).toHaveLength(3);
    expect(pop.hidden).toBe(true);
    // A press on the canvas closes it.
    open.click();
    expect(pop.hidden).toBe(false);
    pointer(r.canvas, 'pointerdown', 1, 4, 4, 'mouse');
    expect(pop.hidden).toBe(true);
    expect(open.getAttribute('aria-expanded')).toBe('false');
    pointer(r.canvas, 'pointerup', 1, 4, 4, 'mouse');
    // Hiding the map closes it, and showing it again leaves it closed.
    open.click();
    expect(pop.hidden).toBe(false);
    setShown(false);
    expect(pop.hidden).toBe(true);
    expect(open.getAttribute('aria-expanded')).toBe('false');
    setShown(true);
    expect(pop.hidden).toBe(true);
  });

  it("the popover lies under the bar, its top from the bar's measured foot, and ends above the canvas's foot, as the bar changes too", async () => {
    const r = await mapRig({ fine: true });
    const root = r.container;
    const open = root.querySelector<HTMLButtonElement>('.sp-overlay-end .sp-best-open');
    const pop = root.querySelector<HTMLElement>('.sp-map > .sp-best-pop');
    const overlay = root.querySelector<HTMLElement>('.sp-overlay');
    if (open === null || pop === null || overlay === null) throw new Error('no popover');
    // The map 100 px down the page, its canvas 600 px tall, the bar's foot 160 px down.
    rectOf(root, '.sp-map', { top: 100, bottom: 760, height: 660 });
    rectOf(root, 'canvas', { top: 100, bottom: 700, height: 600 });
    rectOf(root, '.sp-overlay', { top: 116, bottom: 160 });
    open.click();
    // 8 px under the bar, and 16 px above the canvas's foot at most: what does not fit scrolls inside it.
    expect(pop.style.getPropertyValue('top')).toBe('68px');
    expect(pop.style.getPropertyValue('max-height')).toBe('516px');
    // The bar grows while it is open: the popover follows it.
    rectOf(root, '.sp-overlay', { top: 116, bottom: 200 });
    r.observer().changed(overlay);
    expect(pop.style.getPropertyValue('top')).toBe('108px');
    expect(pop.style.getPropertyValue('max-height')).toBe('476px');
    // The canvas grows while it is open: it may reach further down.
    rectOf(root, 'canvas', { top: 100, bottom: 800, height: 700 });
    r.observer().sizeOf(r.canvas, 412, 700);
    expect(pop.style.getPropertyValue('max-height')).toBe('576px');
    // It lies over the map and takes no room of its own: the frame is the box it is placed in.
    const css = readFileSync(new NodeUrl('../picker.css', import.meta.url), 'utf8');
    expect(css).toMatch(/\.sp-list \.sp-map \{[^}]*position: relative;/);
    expect(css).toMatch(/\.sp-list \.sp-best-pop \{[^}]*position: absolute;/);
  });

  it('the foot takes at most what the bar leaves of three quarters of the canvas, so that the map keeps a quarter of it in sight', async () => {
    const r = await mapRig({ chart: ARENA, fine: true, narrow: true, width: 314, height: 685 });
    const root = r.container;
    const foot = root.querySelector<HTMLElement>('.sp-map-foot');
    if (foot === null) throw new Error('no foot');
    const fitNow = async (): Promise<void> => {
      root.querySelector<HTMLButtonElement>('.sp-zoom .sp-zoom-fit')?.click();
      await r.frames(2);
    };
    const room = (): string => foot.style.getPropertyValue('--sp-foot-room');
    rectOf(root, 'canvas', { top: 0, bottom: 685, height: 685 });
    // Three times the size of text: the bar's foot 263 px down, its band 275 px; the foot as tall as its cap lets it.
    rectOf(root, '.sp-overlay', { bottom: 263 });
    rectOf(root, '.sp-map-foot', { height: 238 });
    await fitNow();
    expect(room()).toBe('238px');
    expect(bandsOf(r)).toEqual([275, 238]);
    expect(685 - 275 - 238).toBeGreaterThanOrEqual(685 / 4);
    // A bar that leaves more: the foot may take more.
    rectOf(root, '.sp-overlay', { bottom: 50 });
    await fitNow();
    expect(room()).toBe('451px');
    // A bar that leaves nothing: the foot keeps a row of buttons.
    rectOf(root, '.sp-overlay', { bottom: 600 });
    await fitNow();
    expect(room()).toBe('44px');
    // A new height of the canvas: the room follows it, from the band of the bar as last measured.
    rectOf(root, '.sp-overlay', { bottom: 263 });
    await fitNow();
    await r.drag(0, 30);
    r.observer().sizeOf(r.canvas, 314, 885);
    await r.frames(1);
    expect(room()).toBe(`${Math.floor(885 * 0.75 - 275)}px`);
    // The cap is the foot's own, with the room as its bound.
    const css = readFileSync(new NodeUrl('../picker.css', import.meta.url), 'utf8');
    expect(css).toMatch(/\.sp-list \.sp-map-foot \{[^}]*max-height: min\([^;]*var\(--sp-foot-room/);
  });

  it('Best available seats opens the form in a popover; Escape closes it, prevents the default, and gives focus back to the button', async () => {
    const r = await mapRig({ fine: true });
    const open = r.container.querySelector<HTMLButtonElement>('.sp-overlay-end .sp-best-open');
    const pop = r.container.querySelector<HTMLElement>('.sp-map > .sp-best-pop');
    if (open === null || pop === null) throw new Error('no popover');
    expect(open.textContent).toBe(text('best.heading'));
    expect(pop.hidden).toBe(true);
    expect(pop.querySelector('form.sp-best')).not.toBeNull();
    // The form is in the popover alone: the view has no other.
    expect(r.container.querySelectorAll('form.sp-best')).toHaveLength(1);
    expect([open.getAttribute('aria-expanded'), open.getAttribute('aria-controls')]).toEqual(['false', pop.id]);
    open.click();
    expect(pop.hidden).toBe(false);
    expect(open.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(pop.querySelector('select'));
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    document.activeElement?.dispatchEvent(escape);
    expect(escape.defaultPrevented).toBe(true);
    expect(pop.hidden).toBe(true);
    expect(open.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(open);
    // Closed, the Escape key is the host's: the popover leaves it alone.
    const again = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    open.dispatchEvent(again);
    expect(again.defaultPrevented).toBe(false);
    // The button closes it as it opens it; and the form asks the store from it.
    open.click();
    open.click();
    expect(pop.hidden).toBe(true);
    open.click();
    const request = vi.spyOn(r.store, 'requestBestAvailable');
    pop.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(request).toHaveBeenCalledWith('A', 1, undefined);
  });

  it('a finger reaches 44 px at a table whose seats stand closer than its level\'s pitch, and the next tap holds', async () => {
    // A table of six seats 30 apart, between the stalls and the circle of theatre-50, whose pitch is 50.
    const chart = structuredClone(THEATRE);
    const level = chart.levels[0];
    if (level === undefined) throw new Error('no level');
    level.tables = [
      {
        id: 'T9',
        name: 'Table 9',
        defaultCategory: 'B',
        seats: Array.from({ length: 6 }, (_, at) => ({ id: `T9-${at + 1}`, label: String(at + 1), x: 375 + 30 * Math.cos((at * Math.PI) / 3), y: 310 + 30 * Math.sin((at * Math.PI) / 3), rank: 1, flags: [] })),
      },
    ];
    const r = await mapRig({ chart });
    expect(r.last().level.pitch).toBe(50);
    expect(placeOf(r.last().level, 'T9').pitch).toBeCloseTo(30, 9);
    const seat = seatOf(chart, 'T9-1');
    const pitch = (): number => placeOf(r.last().level, 'T9').pitch * r.last().viewport.scale;
    expect(pitch()).toBeLessThan(44);
    await r.tap(...r.screen(seat.x, seat.y), 'touch');
    expect(pitch()).toBeGreaterThanOrEqual(44);
    expect(pitch()).toBeCloseTo(44, 9);
    expect(r.state().hold).toBeNull();
    await r.advance(400);
    await r.frames(1);
    await r.tap(...r.screen(seat.x, seat.y), 'touch');
    expect(ids(r.state().hold)).toEqual(['T9-1']);
  });
});

describe('drawing', () => {
  it("the map hands the draw its word for a stage, the band of the bar over the canvas's top, and whether the window is a phone's, narrower than 768 px", async () => {
    // Nothing is laid out here: the band is the room kept below the bar alone, 12 px in a phone's window, 16 elsewhere.
    const phone = await mapRig({ width: 412, height: 915, narrow: true });
    expect(phone.last().state).toMatchObject({ stageLabel: text('map.stage'), bandTop: 12, compact: true });
    expect(bandsOf(phone)[0]).toBe(12);
    // The word on the canvas: theatre-50's stage has no label of its own.
    expect(phone.last().context.of('fillText').map((call) => call.args[0])).toContain(text('map.stage'));
    const desk = await mapRig({ width: 1200, height: 800 });
    expect(desk.last().state).toMatchObject({ stageLabel: text('map.stage'), bandTop: 16, compact: false });
    // The bar grown to two rows of buttons, its foot 108 px down: the next draw keeps the stage's label and the captions
    // below it. A tap on a seat changes nothing of it.
    rectOf(desk.container, '.sp-overlay', { top: 16, bottom: 108, height: 92 });
    desk.observer().size(1200, 800);
    await desk.frames(1);
    expect(desk.last().state.bandTop).toBe(124);
    const stalls = THEATRE.levels[0]?.sections?.[0]?.rows[1]?.seats[2];
    await desk.tap(...desk.screen(stalls?.x ?? 0, stalls?.y ?? 0));
    await desk.frames(2);
    expect(desk.line()).not.toBe('');
    expect(desk.last().state.bandTop).toBe(124);
    // The window decides, not the map's own width: a desktop of 1,024 px whose map is 568 px wide is not at a phone's
    // size, and a phone's map is, however wide it is drawn.
    expect((await mapRig({ width: 568, height: 700 })).last().state.compact).toBe(false);
    expect((await mapRig({ width: 900, height: 700, narrow: true })).last().state.compact).toBe(true);
    // The window crossing 768 px, the map's size unchanged: the next draw is at the other size.
    const turned = await mapRig({ width: 600, height: 700 });
    setMedia(PHONE, true);
    await turned.frames(1);
    expect(turned.last().state.compact).toBe(true);
    setMedia(PHONE, false);
    await turned.frames(1);
    expect(turned.last().state.compact).toBe(false);
    // A host's word for it.
    const own = await mapRig({ picker: { strings: { 'map.stage': 'Bühne' } } });
    expect(own.last().state.stageLabel).toBe('Bühne');
    expect(own.last().context.of('fillText').map((call) => call.args[0])).toContain('Bühne');
  });

  it("captions are built from categoryText, the place's free count and section.free", async () => {
    const r = await mapRig({ width: 1200, height: 800, picker: { categoryText: { A: { name: 'Band A', price: '$25.00' } }, strings: { 'section.free': 'Free: {count}' } } });
    // Another buyer takes seven seats of the stalls, and the next poll brings their free count.
    r.service.takeAsOther(['S1-C-1', 'S1-C-2', 'S1-C-3', 'S1-C-4', 'S1-C-5', 'S1-C-6', 'S1-C-7']);
    await r.advance(2_000);
    await r.settle();
    await r.frames(2);
    expect(r.state().free.S1).toEqual({ A: 23 });
    const { state, context } = r.last();
    expect(state.captions?.S1).toEqual({ title: 'Stalls', detail: 'Band A · $25.00', free: 'Free: 23' });
    // A category with no text of the host's: no detail.
    expect(state.captions?.S2).toEqual({ title: 'Circle', detail: '', free: 'Free: 20' });
    // Drawn on the canvas, from the seats level the map is at.
    expect(context.of('fillText').map((call) => call.args[0])).toEqual(expect.arrayContaining(['Stalls', 'Band A · $25.00', 'Free: 23', 'Circle', 'Free: 20']));
    // A store that changes nothing drawn hands the same captions again.
    const before = r.draws().length;
    await r.drag(10, 0);
    expect(r.draws().length).toBeGreaterThan(before);
    expect(r.last().state.captions).toBe(state.captions);
    // The toolkit's own words where the host gives none.
    const plain = await mapRig({ width: 1200, height: 800 });
    expect(plain.last().state.captions?.S1).toEqual({ title: 'Stalls', detail: '', free: text('section.free', { count: 30 }) });
    // A standing area's caption, by its own name: hall-50's, drawn inside it.
    const hall = await mapRig({ chart: HALL, width: 1200, height: 800, picker: { categoryText: { A: { name: 'Band A', price: '$25.00' } }, strings: { 'section.free': 'Free: {count}' } } });
    expect(hall.last().state.captions?.GA1).toEqual({ title: 'Standing', detail: 'Band A · $25.00', free: 'Free: 10' });
    const drawnWords = hall.last().context.of('fillText');
    expect(drawnWords.map((call) => call.args[0])).toContain('Free: 10');
    expect(drawnWords.find((call) => call.args[0] === 'Standing')?.font).toMatch(/^650 /);
  });

  it("under noCategoryColors a caption still names the category's price, a standing area's and a section's", async () => {
    const r = await mapRig({ chart: HALL, width: 1200, height: 800, picker: { categoryText: { A: { name: 'Band A', price: '$25.00' } }, strings: { 'section.free': 'Free: {count}' }, theme: { noCategoryColors: true } } });
    const { state, context } = r.last();
    expect(state.theme.noCategoryColors).toBe(true);
    expect(state.captions?.GA1).toEqual({ title: 'Standing', detail: 'Band A · $25.00', free: 'Free: 10' });
    expect(state.captions?.S1?.detail).toBe('Band A · $25.00');
    expect(context.of('fillText').map((call) => call.args[0])).toEqual(expect.arrayContaining(['Standing', 'Band A · $25.00', 'Free: 10']));
  });

  it('the map hands the draw the places whose seats it numbered in the frame before, so that numbers stay down to 0.9 of 44 px', async () => {
    const r = await mapRig({ width: 1200, height: 800 });
    const pitch = (): number => placeOf(r.last().level, 'S1').pitch * r.last().viewport.scale;
    // The canvas's one context records every draw: what a pinch drew is what it recorded since it began.
    const numbers = (): string[] => r.last().context.of('fillText').map((call) => call.args[0] as string).filter((words) => /^\d+$/.test(words));
    const pinchTo = async (pitchPx: number): Promise<void> => {
      const factor = pitchPx / pitch();
      r.last().context.reset();
      await r.pinch(600, 400, factor);
      expect(pitch()).toBeCloseTo(pitchPx, 6);
    };
    expect(pitch()).toBeGreaterThanOrEqual(44);
    expect(numbers().length).toBeGreaterThan(0);
    // Out to 41 px: the stalls were numbered in the frame before, and are numbered still.
    await pinchTo(41);
    expect(r.last().state.numbered?.S1).toBe(true);
    expect(numbers().length).toBeGreaterThan(0);
    // Out to 39 px: none.
    await pinchTo(39);
    expect(numbers()).toEqual([]);
    // Back in to 43 px, from below: none; at 44.5: numbered again.
    await pinchTo(43);
    expect(r.last().state.numbered?.S1).toBe(false);
    expect(numbers()).toEqual([]);
    await pinchTo(44.5);
    expect(numbers().length).toBeGreaterThan(0);
  });

  it('the map view draws nothing when nothing changed between two frames', async () => {
    const r = await mapRig();
    const first = r.draws().length;
    expect(first).toBeGreaterThan(0);
    await r.frames(3);
    expect(r.draws().length).toBe(first);
    // A seat held is drawn, and so are the free counts the next poll brings and the taken seats it reads again; then
    // the countdown ticks every second, and the polls bring nothing new, which changes nothing that is drawn.
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    await r.frames(2);
    expect(r.draws().length).toBeGreaterThan(first);
    await r.advance(5_000);
    const held = r.draws().length;
    expect(r.state().remainingSeconds).not.toBeNull();
    const ticks = r.notified();
    await r.advance(3_000);
    expect(r.notified()).toBeGreaterThan(ticks);
    expect(r.draws().length).toBe(held);
  });

  it('one draw a frame at most, however much changed in it', async () => {
    const r = await mapRig();
    const before = r.draws().length;
    // Three moves of a finger and a change of the store, all before the next frame.
    pointer(r.canvas, 'pointerdown', 1, 100, 100);
    pointer(r.canvas, 'pointermove', 1, 120, 100);
    pointer(r.canvas, 'pointermove', 1, 140, 110);
    pointer(r.canvas, 'pointermove', 1, 160, 120);
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(r.draws().length).toBe(before);
    await r.frames(1);
    expect(r.draws().length).toBe(before + 1);
    pointer(r.canvas, 'pointerup', 1, 160, 120);
  });

  it('the state a draw needs is made when the store changes, not at each frame', async () => {
    const r = await mapRig();
    const a = r.last();
    await r.drag(30, 0);
    const b = r.last();
    expect(b).not.toBe(a);
    expect(b.viewport.x).not.toBe(a.viewport.x);
    for (const key of ['free', 'taken', 'yours', 'pending', 'releasing', 'categoryColors', 'theme'] as const) expect(b.state[key], key).toBe(a.state[key]);
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    await r.frames(1);
    const c = r.last();
    expect(c.state.pending === b.state.pending && c.state.yours === b.state.yours).toBe(false);
  });

  it('while a change of the hold is on its way, the draw is handed the seat on its way in as pending and the seat on its way out as releasing, and neither once the service has answered', async () => {
    const r = await mapRig({ mock: { latencyMs: 500 } });
    const drawn = (): string[][] => (['pending', 'releasing', 'yours'] as const).map((key) => [...r.last().state[key]].sort());
    // Every write the service has to answer, at 500 ms each.
    const answered = async (): Promise<void> => {
      await r.advance(1_500);
      await r.settle();
      await r.frames(1);
    };
    // Two seats on their way in, then the buyer's.
    r.store.toggleSeat('S1-B-3');
    r.store.toggleSeat('S1-B-5');
    await r.frames(1);
    expect(r.state().pending).toEqual({ add: ['S1-B-3', 'S1-B-5'], remove: [] });
    expect(drawn()).toEqual([['S1-B-3', 'S1-B-5'], [], []]);
    await answered();
    expect(ids(r.state().hold)).toEqual(['S1-B-3', 'S1-B-5']);
    expect(drawn()).toEqual([[], [], ['S1-B-3', 'S1-B-5']]);
    // At once, a seat of the hold on its way out and another seat on its way in; then the service's answers.
    r.store.toggleSeat('S1-B-3');
    r.store.toggleSeat('S1-B-4');
    await r.frames(1);
    expect(r.state().pending).toEqual({ add: ['S1-B-4'], remove: ['S1-B-3'] });
    expect(drawn()).toEqual([['S1-B-4'], ['S1-B-3'], ['S1-B-3', 'S1-B-5']]);
    await answered();
    expect(ids(r.state().hold)).toEqual(['S1-B-4', 'S1-B-5']);
    expect(r.state().pending).toEqual({ add: [], remove: [] });
    expect(drawn()).toEqual([[], [], ['S1-B-4', 'S1-B-5']]);
  });

  it("the canvas's backing store is the size of its box at the ratio the device has, and draw is handed that ratio", async () => {
    const r = await mapRig({ dpr: 2 });
    expect([r.canvas.width, r.canvas.height]).toEqual([824, 1830]);
    expect(r.last().state.dpr).toBe(2);
    expect([r.last().viewport.width, r.last().viewport.height]).toEqual([412, 915]);
    // Where the browser says how many device pixels the box has, the store is that, and the ratio is the one it has.
    r.observer().size(411.6, 915, [823, 1830]);
    await r.frames(1);
    expect([r.canvas.width, r.canvas.height]).toEqual([823, 1830]);
    expect(r.last().state.dpr).toBe(823 / 411.6);
    expect(r.last().viewport.width).toBe(411.6);
    // A device box that is not of this ratio (a browser's emulation of another screen reports CSS pixels there) is
    // not taken: the box at the ratio is.
    r.observer().size(400, 900, [400, 900]);
    await r.frames(1);
    expect([r.canvas.width, r.canvas.height]).toEqual([800, 1800]);
    expect(r.last().state.dpr).toBe(2);
  });

  it('under forced colours the map is drawn without the colours of categories', async () => {
    const r = await mapRig({ forced: true });
    expect(r.last().state.theme.noCategoryColors).toBe(true);
    setMedia(FORCED, false);
    await r.frames(1);
    expect(r.last().state.theme.noCategoryColors).not.toBe(true);
    // A host's own switch holds without forced colours too.
    const hosted = await mapRig({ picker: { theme: { noCategoryColors: true } } });
    expect(hosted.last().state.theme.noCategoryColors).toBe(true);
  });

  it('under forced colours the stage, filled in the colour of the canvas, has a 1 px line in the system text colour round it', async () => {
    for (const [width, height] of [[1200, 900], [412, 915]] as const) {
      const r = await mapRig({ forced: true, width, height });
      const { context, state } = r.last();
      const { theme } = state;
      expect(theme.stageFill).toBe(theme.background);
      const { calls } = context;
      const ops = calls.map((call) => call.op);
      // Each fill of the stage, the path of the stage's curved front, in each draw so far; and the stroke that follows it.
      const stages = calls.flatMap((call, at) => (call.op === 'fill' && call.fillStyle === theme.stageFill && calls.slice(ops.lastIndexOf('beginPath', at), at).some((one) => one.op === 'quadraticCurveTo') ? [at] : []));
      expect(stages.length, `${width} by ${height}`).toBeGreaterThan(0);
      for (const at of stages) {
        const next = calls.slice(at + 1).find((call) => call.op === 'beginPath' || call.op === 'stroke');
        expect(next && [next.op, next.strokeStyle, next.lineWidth, next.lineDash], `${width} by ${height}`).toEqual(['stroke', theme.sectionStroke, 1, []]);
      }
    }
  });

  it('a zoom stops at half the fit and at a seat pitch of 64 CSS pixels', async () => {
    const r = await mapRig();
    const { level } = r.last();
    const fitted = fit(level, 412, 915);
    for (let turns = 0; turns < 30; turns += 1) r.canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: 200, clientX: 206, clientY: 400, bubbles: true, cancelable: true }));
    await r.frames(1);
    expect(Math.abs(r.last().viewport.scale - fitted.scale / 2)).toBeLessThan(1e-9);
    for (let turns = 0; turns < 60; turns += 1) r.canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -200, clientX: 206, clientY: 400, bubbles: true, cancelable: true }));
    await r.frames(1);
    expect(Math.abs(r.last().viewport.scale - 64 / level.pitch)).toBeLessThan(1e-9);
  });

  it('a pinch resting on a threshold does not flip the level of detail at every frame', async () => {
    const r = await mapRig({ chart: ARENA });
    const section = placeOf(r.last().level, 'S101');
    const [mx, my] = middleOf(section);
    const drawnAt = async (pitch: number): Promise<Lod> => {
      await r.pinch(...r.screen(mx, my), pitch / (section.pitch * r.last().viewport.scale));
      expect(Math.abs(section.pitch * r.last().viewport.scale - pitch)).toBeLessThan(1e-6);
      return lodOf(r.last(), 'S101');
    };
    expect(await drawnAt(12)).toBe('seats');
    // Down past 10 and back: seats until below 9; then dots until 11.
    const seen: Lod[] = [];
    for (const pitch of [10.4, 9.6, 10.3, 9.2, 8.8, 10.2, 10.8, 9.9, 11.4]) seen.push(await drawnAt(pitch));
    expect(seen).toEqual(['seats', 'seats', 'seats', 'seats', 'dots', 'dots', 'dots', 'dots', 'seats']);
  });

  it('a zoom button moves the map at once under reduced motion, and in steps otherwise', async () => {
    const jump = await mapRig({ chart: ARENA, reduced: true });
    const from = jump.last().viewport.scale;
    const before = jump.draws().length;
    jump.button(text('map.zoomIn')).click();
    await jump.frames(1);
    expect(jump.draws().length).toBe(before + 1);
    expect(Math.abs(jump.last().viewport.scale - 2 * from)).toBeLessThan(1e-9);
    const steps = await mapRig({ chart: ARENA, reduced: false });
    const start = steps.last().viewport.scale;
    steps.button(text('map.zoomIn')).click();
    await steps.frames(2);
    const between = steps.last().viewport.scale;
    expect(between).toBeGreaterThan(start);
    expect(between).toBeLessThan(2 * start);
    await steps.frames(30);
    expect(Math.abs(steps.last().viewport.scale - 2 * start)).toBeLessThan(1e-9);
    // Fit takes the whole level back.
    steps.button(text('map.fit')).click();
    await steps.frames(30);
    expect(Math.abs(steps.last().viewport.scale - start)).toBeLessThan(1e-9);
  });
});

describe('a tap', () => {
  it('a tap on a seat at the seats level calls toggleSeat with its id', async () => {
    const r = await mapRig();
    const toggle = vi.spyOn(r.store, 'toggleSeat');
    const { level, viewport, state } = r.last();
    expect(lodFor(placeOf(level, 'S1').pitch * viewport.scale)).toBe('seats');
    expect(own(state.taken, 'S1')).toBe(true);
    const seat = seatOf(THEATRE, 'S1-B-3');
    await r.tap(...r.screen(seat.x, seat.y));
    expect(toggle.mock.calls).toEqual([['S1-B-3']]);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
  });

  it("the map draws at the theme's seatRadius and a tap reaches a seat as far as the mark it draws there", async () => {
    // Zoomed in to the most, 64 CSS pixels from seat to seat, where 1.22 of a mark's radius is more than 22 pixels.
    const zoomed = async (theme: Partial<PickerTheme>): Promise<MapRig> => {
      const r = await mapRig({ picker: { theme } });
      for (let turns = 0; turns < 60; turns += 1) r.canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -200, clientX: 206, clientY: 400, bubbles: true, cancelable: true }));
      await r.frames(2);
      return r;
    };
    const wide = await zoomed({ seatRadius: 0.45 });
    const { level, viewport, state } = wide.last();
    expect(state.seatRadius).toBe(0.45);
    expect(state.theme.seatRadius).toBe(0.45);
    const radius = (share: number): number => detailOf(placeOf(level, 'S1'), viewport.scale, state.taken, state.lods, share).radius;
    expect(lodOf(wide.last(), 'S1')).toBe('seats');
    const far = Math.max(22, 1.22 * radius(0.45));
    const near = Math.max(22, 1.22 * radius(0.38));
    expect(far - near).toBeGreaterThan(4);
    // A seat on the canvas with no other seat within the far reach of a point beside it, the near reach short of it.
    const block = placeOf(level, 'S1').seats as NonNullable<ModelSection['seats']>;
    const onCanvas = (x: number, y: number): [number, number] => [(x - viewport.x) * viewport.scale, (y - viewport.y) * viewport.scale];
    const away = (far + near) / 2;
    let target: { id: string; at: [number, number] } | undefined;
    for (let index = 0; index < block.count && target === undefined; index += 1) {
      const [sx, sy] = onCanvas(block.x[index] as number, block.y[index] as number);
      for (const [dx, dy] of [[away, 0], [-away, 0], [0, away], [0, -away]] as const) {
        const [px, py] = [sx + dx, sy + dy];
        if (px < 10 || py < 60 || px > 400 || py > 900) continue;
        let others = Infinity;
        for (let other = 0; other < block.count; other += 1) {
          if (other === index) continue;
          const [ox, oy] = onCanvas(block.x[other] as number, block.y[other] as number);
          others = Math.min(others, Math.hypot(ox - px, oy - py));
        }
        if (others > far + 1) {
          target = { id: block.ids[index] as string, at: [px, py] };
          break;
        }
      }
    }
    if (target === undefined) throw new Error('no seat stands alone at that reach');
    const toggle = vi.spyOn(wide.store, 'toggleSeat');
    await wide.tap(...target.at);
    expect(toggle.mock.calls).toEqual([[target.id]]);
    // The default 0.38 draws a smaller mark, and the same point is beyond its reach.
    const plain = await zoomed({});
    expect(plain.last().state.seatRadius).toBe(0.38);
    expect(plain.last().viewport).toEqual(viewport);
    const untouched = vi.spyOn(plain.store, 'toggleSeat');
    await plain.tap(...target.at);
    expect(untouched).not.toHaveBeenCalled();
  });

  it('a tap on a section at fit zoom opens it', async () => {
    const r = await mapRig({ chart: ARENA });
    const { level, viewport, state } = r.last();
    expect(Math.abs(viewport.scale - fitBelowLine(level, 412, 915, ...bandsOf(r)).scale)).toBeLessThan(1e-12);
    const section = placeOf(level, 'S101');
    expect(lodFor(section.pitch * viewport.scale)).toBe('sections');
    // Nothing is opened at the fit of the arena.
    expect(Object.keys(state.taken)).toEqual([]);
    const open = vi.spyOn(r.store, 'openSection');
    const [x, y] = r.screen(...middleOf(section));
    pointer(r.canvas, 'pointerdown', 1, x, y);
    pointer(r.canvas, 'pointerup', 1, x, y);
    // Opened by the tap itself, before the next frame draws the zoom.
    expect(open.mock.calls).toEqual([['S101']]);
    await r.settle();
    await r.frames(2);
    expect(own(r.state().taken, 'S101')).toBe(true);
    // And the map is zoomed to it: in view, at the dots level or finer.
    const after = r.last().viewport;
    expect(meets(section.bounds, after)).toBe(true);
    expect(section.pitch * after.scale).toBeGreaterThanOrEqual(DOTS_FROM_PX);
  });

  it('a tap on a wedge says its name and how many seats are free in it, in the status region and on the line over the map', async () => {
    const r = await mapRig({ chart: ARENA });
    const section = placeOf(r.last().level, 'S101');
    await r.tap(...r.screen(...middleOf(section)));
    const counts = r.state().free.S101 ?? {};
    const free = Object.keys(counts).flatMap((category) => [r.state().categories[category]?.name ?? '', text('section.free', { count: counts[category] ?? 0 })]);
    const words = join(text('section.name', { name: '101' }), ...free);
    expect(free.length).toBeGreaterThan(0);
    expect(r.said()).toEqual([words]);
    expect(r.line()).toBe(words);
    expect(words).not.toContain('S101');
  });

  it('a tapped seat is said by its section, row and seat in words, held, given up and refused', async () => {
    const r = await mapRig();
    const at = (seatId: string): [number, number] => {
      const seat = seatOf(THEATRE, seatId);
      return r.screen(seat.x, seat.y);
    };
    const name = (seat: string, ...rest: string[]): string => join(text('section.name', { name: 'Stalls' }), text('row.name', { name: 'B' }), text('seat.name', { name: seat }), ...rest);
    await r.tap(...at('S1-B-3'));
    expect(r.said()).toEqual([name('3', text('seat.yours'))]);
    expect(r.line()).toBe(name('3', text('seat.yours')));
    await r.tap(...at('S1-B-6'));
    expect(r.said()).toEqual([name('6', text('seat.yours'))]);
    await r.tap(...at('S1-B-3'));
    expect(r.said()).toEqual([name('3', text('seat.free'))]);
    expect(r.line()).toBe(name('3', text('seat.free')));
    // Another buyer takes a seat the map still shows free: the service refuses it, and the seat is said taken.
    r.service.takeAsOther(['S1-B-4']);
    await r.tap(...at('S1-B-4'));
    expect(r.container.querySelector('[role="status"] .sp-message')?.textContent).toBe(text('code.SEAT_NOT_AVAILABLE'));
    expect(r.said()).toEqual([name('4', text('seat.taken'))]);
    expect(r.line()).toBe(name('4', text('seat.taken')));
    expect(ids(r.state().hold)).toEqual(['S1-B-6']);
    expect(r.said().join(' ')).not.toMatch(/S1-|\bS1\b/);
  });

  it("the line names a wheelchair space with no state while the host's own question about it is open, and as the buyer's after its yes", async () => {
    const answer = deferred<boolean>();
    const r = await mapRig({ picker: { confirmAccessibleRequest: () => answer.promise } });
    const seat = seatOf(THEATRE, 'S1-A-1');
    const named = join(text('section.name', { name: 'Stalls' }), text('row.name', { name: 'A' }), text('seat.name', { name: '1' }), text('seat.wheelchair'));
    await r.tap(...r.screen(seat.x, seat.y));
    expect(r.line()).toBe(join(named, text('seat.free')));
    r.button(text('wheelchair.confirm')).click();
    await r.settle();
    await r.frames(1);
    expect(r.state().awaitingHost).not.toBeNull();
    expect(r.line()).toBe(named);
    answer.resolve(true);
    await r.settle();
    await r.frames(1);
    expect(ids(r.state().hold)).toEqual(['S1-A-1']);
    expect(r.line()).toBe(join(named, text('seat.yours')));
  });

  it('at the dots level a tap zooms in to the seats level about the tap, and holds nothing', async () => {
    const r = await mapRig({ chart: ARENA });
    const section = placeOf(r.last().level, 'S101');
    const [mx, my] = middleOf(section);
    await r.pinch(...r.screen(mx, my), 6 / (section.pitch * r.last().viewport.scale));
    expect(lodOf(r.last(), 'S101')).toBe('dots');
    const toggle = vi.spyOn(r.store, 'toggleSeat');
    const [x, y] = r.screen(mx, my);
    const before = r.last().viewport;
    const under = [before.x + x / before.scale, before.y + y / before.scale];
    await r.tap(x, y);
    const after = r.last().viewport;
    expect(Math.abs(section.pitch * after.scale - TAP_ZOOM_PITCH_PX)).toBeLessThan(1e-9);
    expect(Math.abs(after.x + x / after.scale - (under[0] as number))).toBeLessThan(1e-6);
    expect(Math.abs(after.y + y / after.scale - (under[1] as number))).toBeLessThan(1e-6);
    expect(toggle).not.toHaveBeenCalled();
    expect(r.state().hold).toBeNull();
  });

  it('at the seats level a tap that hits no seat does nothing', async () => {
    const r = await mapRig();
    const toggle = vi.spyOn(r.store, 'toggleSeat');
    const before = r.last().viewport;
    const draws = r.draws().length;
    // The aisle between the stalls and the circle; and inside the stalls' wedge, beyond the end of row B.
    for (const [x, y] of [[375, 310], [642, 160]] as const) {
      await r.tap(...r.screen(x, y));
      expect(toggle).not.toHaveBeenCalled();
      expect(r.draws().length).toBe(draws);
      expect(r.last().viewport).toEqual(before);
      expect(r.said()).toEqual([]);
    }
    expect(r.last().level.places.find((place) => place.id === 'S1')?.outline.length).toBeGreaterThan(0);
  });

  it("a tap on a standing area says its name and what is free, and shows the list's form for its places", async () => {
    const r = await mapRig({ chart: HALL });
    const area = HALL.levels[0]?.areas?.[0];
    if (area === undefined) throw new Error('hall-50 has no standing area');
    const mx = area.shape.reduce((sum, point) => sum + point[0], 0) / area.shape.length;
    const my = area.shape.reduce((sum, point) => sum + point[1], 0) / area.shape.length;
    await r.tap(...r.screen(mx, my));
    const words = join(area.name, r.state().categories.A?.name ?? '', text('section.free', { count: 10 }));
    expect(r.said()).toEqual([words]);
    expect(r.line()).toBe(words);
    const form = r.container.querySelector<HTMLFormElement>('.sp-map .sp-area-form');
    const input = form?.querySelector<HTMLInputElement>('input[type="number"]');
    if (form === null || form === undefined || input === null || input === undefined) throw new Error('no form for the places of the area');
    input.value = '2';
    form.requestSubmit();
    await r.settle();
    await r.frames(1);
    expect(r.state().hold?.places).toEqual([expect.objectContaining({ areaId: area.id, quantity: 2 })]);
    expect(r.cart()).toEqual([join(area.name, text('cart.places', { count: 2 }), r.state().categories.A?.name ?? '')]);
  });
});

describe('sections on demand', () => {
  it('a section that meets the viewport at the dots level is opened, kept while it is near, closed when it is far, and drawn whole on its way back until it is read again', async () => {
    const r = await mapRig({ chart: ARENA, mock: { latencyMs: 40 } });
    const section = placeOf(r.last().level, 'S101');
    const [mx, my] = middleOf(section);
    await r.pinch(...r.screen(mx, my), 6 / (section.pitch * r.last().viewport.scale));
    await r.advance(200);
    await r.frames(2);
    expect(own(r.state().taken, 'S101')).toBe(true);
    expect(own(r.last().state.taken, 'S101')).toBe(true);
    // Off the canvas by 10 pixels to the left: near, and kept open.
    const { viewport } = r.last();
    const out = (section.bounds[2] - viewport.x) * viewport.scale + 10;
    await r.drag(-out, 0);
    expect(meets(section.bounds, r.last().viewport)).toBe(false);
    expect(own(r.state().taken, 'S101')).toBe(true);
    // Far: closed, and its taken seats are no longer the store's.
    await r.drag(-300, 0);
    expect(own(r.state().taken, 'S101')).toBe(false);
    // Back in view: drawn whole until its taken seats are read again.
    pointer(r.canvas, 'pointerdown', 1, 50, 200);
    pointer(r.canvas, 'pointermove', 1, 50 + out + 300, 200);
    pointer(r.canvas, 'pointerup', 1, 50 + out + 300, 200);
    await r.frames(1);
    const back = r.last();
    expect(meets(section.bounds, back.viewport)).toBe(true);
    expect(own(back.state.taken, 'S101')).toBe(false);
    await r.advance(200);
    await r.frames(2);
    expect(own(r.last().state.taken, 'S101')).toBe(true);
  });

  it('a level is fitted once, and its viewport kept when a section read later widens it', async () => {
    // A row whose second seat stands far from the three the index gives of it: the section's seats widen the level.
    const chart: Chart = {
      schemaVersion: 1,
      name: 'Wide',
      units: 'cm',
      categories: [{ id: 'A', name: 'A', color: '#1F6FEB' }],
      levels: [
        {
          id: 'L',
          name: 'Level',
          sections: [
            {
              id: 'S',
              name: 'Hall',
              defaultCategory: 'A',
              rows: [
                {
                  id: 'S-A',
                  label: 'A',
                  seats: [0, 50, 100, 150, 200].map((x, at) => ({ id: `S-A-${at + 1}`, label: String(at + 1), x, y: at === 1 ? 900 : 0, rank: 1, flags: [] })),
                },
              ],
            },
          ],
        },
      ],
    };
    const r = await mapRig({ chart, mock: { split: true } });
    const first = r.draws()[0];
    if (first === undefined) throw new Error('nothing was drawn');
    expect(Object.keys(r.state().sections)).toEqual(['S']);
    const { level } = r.last();
    expect(level.bounds[3]).toBeGreaterThanOrEqual(900);
    // Fitted to what the index said, and not again.
    expect(r.last().viewport).toEqual(first.viewport);
    r.button(text('map.fit')).click();
    await r.frames(1);
    expect(r.last().viewport).toEqual(fitBelowLine(level, 412, 915, ...bandsOf(r)));
  });

  it('each level keeps its viewport when the buyer goes to another and back', async () => {
    const r = await mapRig({ chart: BALCONY });
    await r.pinch(150, 300, 1.7);
    await r.drag(40, -20);
    const stalls = r.last().viewport;
    levelButton(r, 'Balcony').click();
    await r.frames(1);
    expect(r.last().level.id).toBe('balcony');
    await r.drag(-30, 15);
    const balcony = r.last().viewport;
    expect(balcony).not.toEqual(stalls);
    levelButton(r, 'Stalls').click();
    await r.frames(1);
    expect(r.last().level.id).toBe('stalls');
    expect(r.last().viewport).toEqual(stalls);
    levelButton(r, 'Balcony').click();
    await r.frames(1);
    expect(r.last().viewport).toEqual(balcony);
  });
});

describe('levels', () => {
  it('balcony-2-levels shows a group named by level.switch with two buttons, "Stalls" pressed', async () => {
    const r = await mapRig({ chart: BALCONY });
    const group = r.container.querySelector(`[role="group"][aria-label="${text('level.switch')}"]`);
    if (group === null) throw new Error('no level switch');
    const buttons = [...group.querySelectorAll('button')];
    expect(buttons.map((button) => button.textContent)).toEqual([text('level.name', { name: 'Stalls' }), text('level.name', { name: 'Balcony' })]);
    expect(buttons.map((button) => button.getAttribute('aria-pressed'))).toEqual(['true', 'false']);
    expect(r.last().level.id).toBe('stalls');
  });

  it('pressing "Balcony" calls setLevel, fits that level, and the next draw is of the balcony alone', async () => {
    const r = await mapRig({ chart: BALCONY });
    const setLevel = vi.spyOn(r.store, 'setLevel');
    const before = r.draws().length;
    levelButton(r, 'Balcony').click();
    expect(setLevel.mock.calls).toEqual([['balcony']]);
    await r.frames(1);
    const next = r.draws()[before];
    if (next === undefined) throw new Error('nothing was drawn');
    expect(next.level.id).toBe('balcony');
    expect(next.level.places.map((place) => place.id)).toEqual(['BL', 'BR']);
    const fitted = fitBelowLine(next.level, 412, 915, ...bandsOf(r));
    expect(Math.abs(next.viewport.scale - fitted.scale)).toBeLessThan(1e-9);
    expect(Math.abs(next.viewport.x - fitted.x)).toBeLessThan(1e-9);
    expect(Math.abs(next.viewport.y - fitted.y)).toBeLessThan(1e-9);
    expect([levelButton(r, 'Stalls'), levelButton(r, 'Balcony')].map((button) => button.getAttribute('aria-pressed'))).toEqual(['false', 'true']);
    // The balcony's sections are opened as they come into view; those of the stalls are closed.
    await r.settle();
    await r.frames(2);
    expect(Object.keys(r.state().taken).sort()).toEqual(['BL', 'BR']);
  });

  it('theatre-50 shows no level switch', async () => {
    const r = await mapRig();
    const shown = (element: Element): boolean => element.closest('[hidden]') === null;
    expect([...r.container.querySelectorAll(`[aria-label="${text('level.switch')}"]`)].filter(shown)).toEqual([]);
    const prefix = text('level.name', { name: '' });
    expect([...r.container.querySelectorAll('button')].filter((button) => shown(button) && (button.textContent ?? '').startsWith(prefix))).toEqual([]);
  });

  it('a seat held on the stalls stays in the cart while the balcony is shown', async () => {
    const r = await mapRig({ chart: BALCONY });
    const stalls = seatOf(BALCONY, 'SL-B-3');
    await r.tap(...r.screen(stalls.x, stalls.y));
    expect(ids(r.state().hold)).toEqual(['SL-B-3']);
    const held = r.cart();
    expect(held).toHaveLength(1);
    expect(held[0]).toContain('Stalls Left');
    levelButton(r, 'Balcony').click();
    await r.settle();
    await r.frames(2);
    expect(r.last().level.id).toBe('balcony');
    expect(r.cart()).toEqual(held);
    // The sections of the stalls are closed for polling.
    expect(Object.keys(r.state().taken).filter((id) => id.startsWith('S'))).toEqual([]);
    const balcony = seatOf(BALCONY, 'BR-A-2');
    await r.tap(...r.screen(balcony.x, balcony.y));
    expect(ids(r.state().hold)).toEqual(['BR-A-2', 'SL-B-3']);
    expect(r.cart()).toHaveLength(2);
  });
});

describe('what the canvas does not draw', () => {
  it("a key in the map's foot names the marks of the seats in the words of the list, then each category in its colour", async () => {
    const r = await mapRig();
    const items = [...r.container.querySelectorAll('.sp-map-foot .sp-legend li')];
    expect(items.map((item) => item.textContent?.trim() ?? '')).toEqual([text('seat.yours'), text('seat.wheelchair'), text('seat.companion'), 'Band A', 'Band B']);
    // Each category's swatch is a free seat's mark in its colour, as the canvas draws it.
    const fills = items.slice(3).map((item) => [...item.querySelectorAll<SVGElement>('svg *')].map((shape) => shape.style.getPropertyValue('fill')).find((fill) => fill !== '' && fill !== 'none'));
    expect(fills).toEqual([computed('#1F6FEB'), computed('#D29922')]);
    for (const item of items) expect(item.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('with the map shown, a wheelchair space asks the question first, and the answer holds it', async () => {
    const r = await mapRig();
    const space = seatOf(THEATRE, 'S1-A-1');
    await r.tap(...r.screen(space.x, space.y));
    const question = r.container.querySelector<HTMLElement>('.sp-question');
    expect(question?.hidden).toBe(false);
    expect(document.activeElement).toBe(question);
    expect(r.state().hold).toBeNull();
    r.button(text('wheelchair.confirm')).click();
    await r.settle();
    await r.frames(1);
    expect(ids(r.state().hold)).toEqual(['S1-A-1']);
  });

  it('with the map shown, a sale that is paused says why at a tap, and a hold in payment is shown with its button', async () => {
    const r = await mapRig();
    const seat = seatOf(THEATRE, 'S1-B-3');
    const at = r.screen(seat.x, seat.y);
    r.service.setState('paused_holds');
    await r.advance(7_000);
    await r.frames(1);
    await r.tap(...at);
    expect(r.state().hold).toBeNull();
    expect(r.container.querySelector('[role="status"] .sp-message')?.textContent).toBe(text('state.paused_holds'));
    r.service.setState('on_sale');
    await r.advance(7_000);
    await r.frames(1);
    // Another window of the buyer holds a seat, and its payment begins.
    const twin = r.twin();
    twin.store.start();
    await r.advance(10);
    twin.store.toggleSeat('S1-C-5');
    await r.advance(10);
    const other = twin.state().hold;
    if (other === null) throw new Error('the other window holds nothing');
    r.service.lock(other.holdId);
    await r.tap(...at);
    const group = r.container.querySelector<HTMLElement>(`.sp-other`);
    expect(group?.hidden).toBe(false);
    expect(r.button(text('other.release'))).toBeDefined();
    twin.store.stop();
  });
});

describe('the picker on a page', () => {
  /** A picker in a container, on a mock of the theatre, loaded. */
  async function picker(
    options: { initialView?: 'list' | 'map'; chart?: Chart; theme?: Partial<PickerTheme>; confirmAccessibleRequest?: () => Promise<boolean> } & Browser = {},
  ): Promise<{ container: HTMLElement; made: Picker; advance: (ms: number) => Promise<void> }> {
    install(options);
    vi.useFakeTimers({ now: T0 });
    const service = createMockService({ chart: options.chart ?? THEATRE, now: () => Date.now(), lifetimesMs: FRESH });
    const container = document.createElement('div');
    document.body.append(container);
    const made = createPicker(container, {
      adapter: service.adapter('buyer-1'),
      holdPollSeconds: HOLD_READS_OFF,
      ...(options.initialView === undefined ? {} : { initialView: options.initialView }),
      ...(options.theme === undefined ? {} : { theme: options.theme }),
      ...(options.confirmAccessibleRequest === undefined ? {} : { confirmAccessibleRequest: options.confirmAccessibleRequest }),
    });
    ended.push(() => made.destroy());
    const advance = async (ms: number): Promise<void> => {
      await vi.advanceTimersByTimeAsync(ms);
    };
    await advance(50);
    for (const observer of StandInObserver.made) observer.size(412, 915);
    await advance(50);
    return { container, made, advance };
  }

  const viewButton = (container: HTMLElement, key: StringKey): HTMLButtonElement => {
    const found = [...container.querySelectorAll('button')].find((button) => button.textContent === text(key));
    if (found === undefined) throw new Error(`no button ${text(key)}`);
    return found;
  };

  it('the view buttons, Map then List, precede the canvas in the document and the canvas is aria-hidden', async () => {
    const { container } = await picker();
    const canvas = container.querySelector('canvas');
    if (canvas === null) throw new Error('no canvas');
    const list = viewButton(container, 'view.list');
    const map = viewButton(container, 'view.map');
    for (const button of [list, map]) expect(button.compareDocumentPosition(canvas) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(canvas.getAttribute('aria-hidden')).toBe('true');
    expect(canvas.hasAttribute('tabindex')).toBe(false);
    // The first two stops of Tab: nothing has a tabindex above 0, and nothing that takes the focus comes before them.
    expect([...container.querySelectorAll('[tabindex]')].every((element) => Number(element.getAttribute('tabindex')) <= 0)).toBe(true);
    const stops = [...container.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], [tabindex]')].filter((element) => element.getAttribute('tabindex') !== '-1' && element.closest('[hidden]') === null);
    expect(stops.slice(0, 2)).toEqual([map, list]);
    expect([list.getAttribute('aria-pressed'), map.getAttribute('aria-pressed')]).toEqual(['false', 'true']);
    // The zoom buttons are buttons, named by their texts.
    for (const key of ['map.zoomIn', 'map.zoomOut', 'map.fit'] as const) expect(viewButton(container, key).type).toBe('button');
    // The list is one press away.
    list.click();
    expect(container.querySelector('canvas')).toBeNull();
    expect(container.querySelector('button[data-place="S1"]')).not.toBeNull();
    expect([list.getAttribute('aria-pressed'), map.getAttribute('aria-pressed')]).toEqual(['true', 'false']);
  });

  it('the map is shown first where a 2D context exists, and the list where none does or where initialView says so', async () => {
    const drawable = await picker();
    expect(drawable.container.querySelector('.sp-map-view canvas')).not.toBeNull();
    expect(drawable.container.querySelector('button[data-place]')).toBeNull();
    document.body.replaceChildren();
    const asked = await picker({ initialView: 'list' });
    expect(asked.container.querySelector('canvas')).toBeNull();
    expect(asked.container.querySelector('button[data-place="S1"]')).not.toBeNull();
    expect(viewButton(asked.container, 'view.list').getAttribute('aria-pressed')).toBe('true');
    for (const end of ended.splice(0)) end();
    HTMLCanvasElement.prototype.getContext = realGetContext;
    vi.unstubAllGlobals();
    document.body.replaceChildren();
    const none = await picker({ noCanvas: true, initialView: 'map' });
    expect(none.container.querySelector('canvas')).toBeNull();
    expect(none.container.querySelector('button[data-place="S1"]')).not.toBeNull();
    expect([...none.container.querySelectorAll('button')].some((button) => button.textContent === text('view.map'))).toBe(false);
  });

  it("while the list is shown the map's sections are closed, and opened again when the map is shown", async () => {
    const { container, advance, made } = await picker();
    void made;
    const taken = (): string[] => {
      const last = drawMock.mock.calls[drawMock.mock.calls.length - 1] as Parameters<typeof draw>;
      return Object.keys(last[3].taken).sort();
    };
    expect(taken()).toEqual(['S1', 'S2']);
    viewButton(container, 'view.list').click();
    await advance(50);
    viewButton(container, 'view.map').click();
    for (const observer of StandInObserver.made) observer.size(412, 915);
    // The first frame back draws them whole: the store had closed them while the list was shown.
    await advance(16);
    expect(taken()).toEqual([]);
    await advance(50);
    expect(taken()).toEqual(['S1', 'S2']);
  });

  it("a theme of the page's custom properties is read by the map when it is shown and when forced colours change, and by the list's styles as it is", async () => {
    // What the page gives `--demo-font` now, as its styles would resolve it in the probe.
    let page = 'Georgia, serif';
    const real = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element: Element, pseudo?: string | null) =>
      element instanceof HTMLElement && element.classList.contains('sp-probe') && element.style.fontFamily !== ''
        ? ({ color: real(element, pseudo).color, fontFamily: page } as CSSStyleDeclaration)
        : real(element, pseudo),
    );
    const { container, advance } = await picker({ theme: { font: 'var(--demo-font)' } });
    const font = (): string => (drawMock.mock.calls[drawMock.mock.calls.length - 1] as Parameters<typeof draw>)[3].theme.font;
    expect(font()).toBe('Georgia, serif');
    // The list's styles are handed the reference itself, which CSS follows as the page changes it.
    expect(container.style.getPropertyValue('--sp-font')).toBe('var(--demo-font)');
    // The page changes it: the map draws again, with what it resolved when it was shown.
    page = 'Courier New, monospace';
    const canvas = container.querySelector('canvas');
    if (canvas === null) throw new Error('no canvas');
    const before = drawMock.mock.calls.length;
    canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -200, clientX: 200, clientY: 300, bubbles: true, cancelable: true }));
    await advance(100);
    expect(drawMock.mock.calls.length).toBeGreaterThan(before);
    expect(font()).toBe('Georgia, serif');
    // Shown again, after the list, it reads the page anew.
    viewButton(container, 'view.list').click();
    await advance(50);
    viewButton(container, 'view.map').click();
    for (const observer of StandInObserver.made) observer.size(412, 915);
    await advance(50);
    expect(font()).toBe('Courier New, monospace');
    // And when forced colours turn on, and off.
    page = 'Verdana, sans-serif';
    setMedia(FORCED, true);
    await advance(50);
    expect(font()).toBe('Verdana, sans-serif');
    page = 'Georgia, serif';
    setMedia(FORCED, false);
    await advance(50);
    expect(font()).toBe('Georgia, serif');
  });

  it('a section the list has open stays open in the store while the map opens and closes its own', async () => {
    const { container, advance } = await picker({ chart: ARENA, initialView: 'list' });
    container.querySelector<HTMLButtonElement>('button[data-place="S101"]')?.click();
    await advance(50);
    viewButton(container, 'view.map').click();
    for (const observer of StandInObserver.made) observer.size(412, 915);
    await advance(50);
    const canvas = container.querySelector('canvas');
    if (canvas === null) throw new Error('no canvas');
    const at = drawnOf(drawMock.mock.calls[drawMock.mock.calls.length - 1] as Parameters<typeof draw>);
    const section = placeOf(at.level, 'S101');
    expect(own(at.state.taken, 'S101')).toBe(true);
    // The map zooms into the section, which it opens, and out again, which closes what it opened.
    const [mx, my] = middleOf(section);
    const x = (mx - at.viewport.x) * at.viewport.scale;
    const y = (my - at.viewport.y) * at.viewport.scale;
    for (let turns = 0; turns < 20; turns += 1) canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -200, clientX: x, clientY: y, bubbles: true, cancelable: true }));
    await advance(100);
    viewButton(container, 'map.fit').click();
    await advance(100);
    const after = drawnOf(drawMock.mock.calls[drawMock.mock.calls.length - 1] as Parameters<typeof draw>);
    expect(lodFor(section.pitch * after.viewport.scale)).toBe('sections');
    expect(own(after.state.taken, 'S101')).toBe(true);
    // And the list shows its seats with what is taken of them.
    viewButton(container, 'view.list').click();
    expect(container.querySelector('button[data-seat="S101-R1-1"]')).not.toBeNull();
  });

  it("a seat asked for on the map is said as the buyer's in the list, where the buyer went while the host decided", async () => {
    const answer = deferred<boolean>();
    const { container, made, advance } = await picker({ confirmAccessibleRequest: () => answer.promise });
    const canvas = container.querySelector('canvas');
    if (canvas === null) throw new Error('no canvas');
    const at = drawnOf(drawMock.mock.calls[drawMock.mock.calls.length - 1] as Parameters<typeof draw>);
    const seat = seatOf(THEATRE, 'S1-A-1');
    const x = (seat.x - at.viewport.x) * at.viewport.scale;
    const y = (seat.y - at.viewport.y) * at.viewport.scale;
    pointer(canvas, 'pointerdown', 1, x, y, 'mouse');
    pointer(canvas, 'pointerup', 1, x, y, 'mouse');
    await advance(50);
    viewButton(container, 'wheelchair.confirm').click();
    await advance(50);
    expect(made.getState().awaitingHost).toEqual({ kind: 'seat', seatId: 'S1-A-1', flags: ['wheelchair'], rule: 'reserved' });
    // The map has no button of the seat: the focus went from the picker's question to the heading of the cart.
    expect(document.activeElement).toBe(container.querySelector('.sp-map-view .sp-cart h2'));
    viewButton(container, 'view.list').click();
    answer.resolve(true);
    await advance(50);
    expect(ids(made.getState().hold)).toEqual(['S1-A-1']);
    const said = [...container.querySelectorAll('[role="status"] .sp-said > *')].map((line) => line.textContent ?? '');
    const yours = said.filter((line) => line.endsWith(text('seat.yours')));
    expect(yours).toHaveLength(1);
    expect(yours[0]).toContain(join(text('row.name', { name: 'A' }), text('seat.name', { name: '1' })));
  });

  it("in both views what the store's answers bring and take away is at the foot, after the places", async () => {
    const { container } = await picker();
    const order = (): string[] => {
      const root = container.querySelector('.sp-view > .sp-list');
      if (root === null) throw new Error('no view');
      return [...root.children].map((child) => child.className.split(' ')[0] ?? '');
    };
    // The map first in its view, so that the canvas is whole on a phone's first screen: its places are three buttons of
    // Tab, and the best-seats form comes after them. In the list the form comes first, a few presses of Tab from the
    // buttons of the views, not behind every place. The form's height changes with no answer of the store.
    expect(order()).toEqual(['sp-map', 'sp-cart', 'sp-foot']);
    // The map's form is in the popover that Best available seats in its bar opens.
    expect(container.querySelector('.sp-map-view .sp-map > .sp-best-pop > .sp-best')).not.toBeNull();
    viewButton(container, 'view.list').click();
    // The list's own bar first, which holds the switch of the views while the list is shown; then the row of Best
    // available seats with the form under it, and the key.
    expect(order()).toEqual(['sp-list-bar', 'sp-best-row', 'sp-best', 'sp-legend', 'sp-places', 'sp-cart', 'sp-foot']);
    const foot = container.querySelector('.sp-foot');
    expect([...(foot?.children ?? [])].map((child) => child.className.split(' ')[0])).toEqual(['sp-notice', 'sp-question', 'sp-other', 'sp-status', 'sp-summary']);
  });

  it("switching the view closes the map's popover of Best available seats, and the map comes back with it closed and its button shown", async () => {
    // A finger's pointer: the bar holds the button all the same.
    const { container } = await picker();
    const open = container.querySelector<HTMLButtonElement>('.sp-overlay-end .sp-best-open');
    const pop = container.querySelector<HTMLElement>('.sp-map > .sp-best-pop');
    if (open === null || pop === null) throw new Error('no popover');
    expect(open.closest('[hidden]')).toBeNull();
    open.click();
    expect(pop.hidden).toBe(false);
    viewButton(container, 'view.list').click();
    expect(pop.hidden).toBe(true);
    expect(open.getAttribute('aria-expanded')).toBe('false');
    viewButton(container, 'view.map').click();
    expect(container.querySelector('.sp-map > .sp-best-pop')).toBe(pop);
    expect(pop.hidden).toBe(true);
    expect(open.closest('[hidden]')).toBeNull();
    open.click();
    expect(pop.hidden).toBe(false);
  });

  it("where a host hides the bar's Best available seats and opens the popover through openBestAvailable, closing it gives the focus back to the element that had it, else where the view puts it, never to the hidden button, which is not left expanded", async () => {
    const { container, made, advance } = await picker();
    const open = container.querySelector<HTMLButtonElement>('.sp-overlay-end .sp-best-open');
    const pop = container.querySelector<HTMLElement>('.sp-map > .sp-best-pop');
    const select = pop?.querySelector('select');
    const submit = pop?.querySelector<HTMLButtonElement>('form.sp-best button[type="submit"]');
    const home = container.querySelector<HTMLElement>('.sp-map-view .sp-cart h2');
    if (open === null || pop === null || select === null || select === undefined || submit === null || submit === undefined || home === null) throw new Error('no popover');
    const observer = StandInObserver.made.find((watching) => watching.targets.has(open));
    if (observer === undefined) throw new Error('nothing observes Best available seats');
    const escape = (): void => {
      document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    };
    // A host's layout hides the bar's button with a style of its own, which sets no `hidden`, and has a button of its own.
    observer.sizeOf(open, 0, 0);
    const hosts = document.createElement('button');
    hosts.textContent = text('best.heading');
    hosts.addEventListener('click', () => made.openBestAvailable());
    document.body.append(hosts);
    hosts.focus();
    hosts.click();
    // Open, and open it stays, with the hidden button not expanded.
    expect(pop.hidden).toBe(false);
    expect(document.activeElement).toBe(select);
    expect(open.getAttribute('aria-expanded')).toBe('false');
    // The Escape key closes it, the focus back on the host's button.
    escape();
    expect(pop.hidden).toBe(true);
    expect(document.activeElement).toBe(hosts);
    expect(open.getAttribute('aria-expanded')).toBe('false');
    // Asked again while it is open, the focus in it: the focus still goes back to the host's button.
    hosts.click();
    made.openBestAvailable('B');
    expect(document.activeElement).toBe(select);
    escape();
    expect(document.activeElement).toBe(hosts);
    // A request it sent holds seats: it closes, the focus back on the host's button.
    hosts.click();
    submit.focus();
    submit.closest('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await advance(500);
    expect(made.getState().hold?.seats).toHaveLength(1);
    expect(pop.hidden).toBe(true);
    expect(document.activeElement).toBe(hosts);
    expect(open.getAttribute('aria-expanded')).toBe('false');
    // Where the host's button takes no focus now (disabled, or gone from the page), the focus goes where the view puts
    // the focus of a control that goes: the heading of the cart.
    hosts.click();
    hosts.disabled = true;
    escape();
    expect(pop.hidden).toBe(true);
    expect(document.activeElement).toBe(home);
    hosts.disabled = false;
    hosts.focus();
    hosts.click();
    hosts.remove();
    escape();
    expect(document.activeElement).toBe(home);
    // Opened with the focus on the page: the same, where the page itself would take the focus too (a tabindex on it).
    home.blur();
    expect(document.activeElement).toBe(document.body);
    made.openBestAvailable();
    expect(pop.hidden).toBe(false);
    expect(open.getAttribute('aria-expanded')).toBe('false');
    escape();
    expect(document.activeElement).toBe(home);
    document.body.tabIndex = -1;
    try {
      home.blur();
      made.openBestAvailable();
      escape();
      expect(document.activeElement).toBe(home);
    } finally {
      document.body.removeAttribute('tabindex');
    }
    // The bar's button back on the page while the popover is open: it is expanded, and the focus of the page comes back
    // to it.
    home.blur();
    made.openBestAvailable();
    observer.sizeOf(open, 180, 20);
    expect(pop.hidden).toBe(false);
    expect(open.getAttribute('aria-expanded')).toBe('true');
    escape();
    expect(open.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(open);
    // Opened by the host's button while the bar's is shown, and the bar's hidden then: the popover closes with it, and
    // the focus goes back to the host's button.
    document.body.append(hosts);
    hosts.focus();
    hosts.click();
    expect(open.getAttribute('aria-expanded')).toBe('true');
    observer.sizeOf(open, 0, 0);
    expect(pop.hidden).toBe(true);
    expect(open.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(hosts);
    // The bar's button hidden with the focus on it, the popover closed: the focus goes to the heading of the cart, and
    // not back to the host's button that opened the popover before.
    observer.sizeOf(open, 180, 20);
    hosts.click();
    escape();
    expect(document.activeElement).toBe(hosts);
    open.focus();
    observer.sizeOf(open, 0, 0);
    expect(document.activeElement).toBe(home);
  });

  it("each view's root carries its foot's height, which the picker's controls keep clear of as a scroll margin", async () => {
    const { container, made } = await picker();
    for (const view of ['view.map', 'view.list'] as const) {
      viewButton(container, view).click();
      const root = container.querySelector<HTMLElement>('.sp-view > .sp-list');
      const foot = root?.querySelector('.sp-foot');
      if (root === null || root === undefined || foot === null || foot === undefined) throw new Error('no view');
      const observer = StandInObserver.made.find((made) => made.targets.has(foot));
      if (observer === undefined) throw new Error('nothing observes the foot');
      observer.size(412, 107);
      expect(root.style.getPropertyValue('--sp-foot-height')).toBe('107px');
      observer.size(412, 0);
      expect(root.style.getPropertyValue('--sp-foot-height')).toBe('0px');
    }
    const feet = StandInObserver.made.filter((made) => [...made.targets].some((target) => target.classList.contains('sp-foot')));
    expect(feet).toHaveLength(2);
    made.destroy();
    expect(feet.every((made) => made.disconnected)).toBe(true);
    // The stylesheet takes the margin from it, and gives the foot's own controls none.
    const css = readFileSync(new NodeUrl('../picker.css', import.meta.url), 'utf8');
    expect(css).toMatch(/scroll-margin-bottom: calc\(var\(--sp-foot-height, 0px\) \+ 8px\)/);
    const none = [...css.matchAll(/([^{}]+)\{\s*scroll-margin-bottom: 0;\s*\}/g)].map((rule) => (rule[1] ?? '').split(',').map((selector) => selector.trim()));
    expect(none).toHaveLength(1);
    expect(none[0]).toEqual(['.sp-list .sp-foot', '.sp-list .sp-foot button', '.sp-list .sp-foot input', '.sp-list .sp-foot select', '.sp-list .sp-foot [tabindex]']);
  });

  it("the foot's height its observer tells is its border box, a host's border or padding on it counted, as the view measures it when it draws the foot", async () => {
    const { container, made } = await picker();
    for (const view of ['view.map', 'view.list'] as const) {
      viewButton(container, view).click();
      const root = container.querySelector<HTMLElement>('.sp-view > .sp-list');
      const foot = root?.querySelector<HTMLElement>('.sp-foot');
      if (root === null || root === undefined || foot === null || foot === undefined) throw new Error('no view');
      const observer = StandInObserver.made.find((made) => made.targets.has(foot));
      if (observer === undefined) throw new Error('nothing observes the foot');
      // Watched by its border box, so that a border a host gives it, as it shows something, is told too.
      expect(observer.options.get(foot)).toEqual({ box: 'border-box' });
      // A host's line of 1px over it: the browser tells a content box of 107 and a border box of 108, which the frame
      // above it must leave room for.
      foot.style.borderTop = '1px solid #D0D7DE';
      observer.boxesOf(foot, 412, 107, 108);
      expect(root.style.getPropertyValue('--sp-foot-height')).toBe('108px');
      // A browser that tells no border box: the foot's box as the page lays it out, as the view measures it itself.
      foot.getBoundingClientRect = () => ({ top: 600, bottom: 696.4, left: 0, right: 412, width: 412, height: 96.4, x: 0, y: 600, toJSON: () => ({}) }) as DOMRect;
      observer.boxesOf(foot, 412, 95.4, undefined);
      expect(root.style.getPropertyValue('--sp-foot-height')).toBe('97px');
    }
    made.destroy();
  });

  it("whether the foot is a stop of Tab follows what it holds as the observer reports its size, with no draw of the view", async () => {
    const { container } = await picker();
    const foot = [...container.querySelectorAll<HTMLElement>('.sp-foot')].find((element) => element.closest('[hidden]') === null);
    if (foot === undefined) throw new Error('no foot shown');
    const observer = StandInObserver.made.find((made) => made.targets.has(foot));
    if (observer === undefined) throw new Error('nothing observes the foot');
    // What it holds changes with the width or the size of text, which the view does not draw: only the observer tells.
    let holds = 0;
    Object.defineProperty(foot, 'scrollHeight', { get: () => holds, configurable: true });
    Object.defineProperty(foot, 'clientHeight', { get: () => Math.min(100, holds), configurable: true });
    holds = 130;
    observer.size(412, 100);
    expect([foot.getAttribute('tabindex'), foot.getAttribute('aria-label')]).toEqual(['0', text('status.messages')]);
    holds = 90;
    observer.size(412, 90);
    expect([foot.getAttribute('tabindex'), foot.getAttribute('aria-label')]).toEqual([null, null]);
  });

  it("the level switch is in the map's bar after the view buttons, gone while the list is shown, and shown with the map", async () => {
    const { container } = await picker({ chart: BALCONY });
    const group = container.querySelector(`[role="group"][aria-label="${text('level.switch')}"]`);
    if (group === null) throw new Error('no level switch');
    expect(group.closest('[hidden]')).toBeNull();
    expect([...(container.querySelector('.sp-overlay-start')?.children ?? [])].map((child) => child.className)).toEqual(['sp-views', 'sp-levels']);
    viewButton(container, 'view.list').click();
    expect(container.contains(group)).toBe(false);
    viewButton(container, 'view.map').click();
    expect(container.contains(group)).toBe(true);
    expect(group.closest('[hidden]')).toBeNull();
  });

  it('a view shown again says nothing it said while it was not shown', async () => {
    const { container, made, advance } = await picker();
    void made;
    const map = drawnOf(drawMock.mock.calls[drawMock.mock.calls.length - 1] as Parameters<typeof draw>);
    const canvas = container.querySelector('canvas');
    if (canvas === null) throw new Error('no canvas');
    // Two seats held on the map: the list, not shown, follows the hold and says the second in its own region.
    for (const seatId of ['S1-B-3', 'S1-B-6']) {
      const seat = seatOf(THEATRE, seatId);
      const x = (seat.x - map.viewport.x) * map.viewport.scale;
      const y = (seat.y - map.viewport.y) * map.viewport.scale;
      canvas.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1, pointerType: 'mouse', button: 0, clientX: x, clientY: y, bubbles: true }));
      canvas.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, pointerType: 'mouse', button: 0, clientX: x, clientY: y, bubbles: true }));
      await advance(400);
    }
    expect(container.querySelectorAll('.sp-cart li')).toHaveLength(2);
    viewButton(container, 'view.list').click();
    expect([...container.querySelectorAll('[role="status"] .sp-said > *')]).toEqual([]);
  });

  it('the theme is resolved anew when the map is shown again, by the page it is in then', async () => {
    let resolved = 'rgb(1, 2, 3)';
    const real = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element: Element, pseudo?: string | null) =>
      element instanceof HTMLElement && element.classList.contains('sp-probe') ? ({ color: resolved } as CSSStyleDeclaration) : real(element, pseudo),
    );
    // The arena at its fit: the map has no section open, so hiding it changes nothing of the store's.
    const { container, advance } = await picker({ chart: ARENA });
    const background = (): string => (drawMock.mock.calls[drawMock.mock.calls.length - 1] as Parameters<typeof draw>)[3].theme.background;
    expect(background()).toBe('rgb(1, 2, 3)');
    viewButton(container, 'view.list').click();
    await advance(50);
    resolved = 'rgb(4, 5, 6)';
    viewButton(container, 'view.map').click();
    for (const observer of StandInObserver.made) observer.size(412, 915);
    await advance(50);
    expect(background()).toBe('rgb(4, 5, 6)');
  });
});

/** A colour as this page computes it: what the map is to hand `draw` for it. */
function computed(colour: string): string {
  const probe = document.createElement('span');
  document.body.append(probe);
  probe.style.color = colour;
  const value = getComputedStyle(probe).color;
  probe.remove();
  return value;
}

/** Taps a point of the canvas, with nothing run after it: the frames are the test's. */
/** A tap at (x, y), without waiting for anything: a click of a mouse, unless another pointer is named. */
function tapNow(r: MapRig, x: number, y: number, pointerType = 'mouse'): void {
  pointer(r.canvas, 'pointerdown', 1, x, y, pointerType);
  pointer(r.canvas, 'pointerup', 1, x, y, pointerType);
}

/** The chart's point under (x, y) of the canvas, by a viewport. */
const under = (viewport: Viewport, x: number, y: number): [number, number] => [viewport.x + x / viewport.scale, viewport.y + y / viewport.scale];

describe('a tap while the map moves', () => {
  it('a second tap while the zoom of a tap is on its way lands that zoom, zooms in twice about the second tap, and holds nothing', async () => {
    // Where a single tap on the section takes the map.
    const single = await mapRig({ chart: ARENA, reduced: false });
    const section = placeOf(single.last().level, 'S101');
    const [x, y] = single.screen(...middleOf(section));
    tapNow(single, x, y);
    await single.frames(30);
    await single.settle();
    const landed = single.last().viewport;
    single.unmount();
    drawMock.mockClear();
    // The same tap, and 176 ms later, before the zoom has landed and after the section's seats are drawn, another.
    const r = await mapRig({ chart: ARENA, reduced: false });
    const toggle = vi.spyOn(r.store, 'toggleSeat');
    tapNow(r, x, y);
    await r.frames(11);
    expect(lodOf(r.last(), 'S101')).toBe('seats');
    expect(r.last().viewport.scale).toBeLessThan(landed.scale);
    tapNow(r, x, y);
    await r.frames(40);
    await r.settle();
    expect(toggle).not.toHaveBeenCalled();
    expect(r.calls().filter((call) => ['createHold', 'changeHold'].includes(call.method))).toEqual([]);
    const end = r.last().viewport;
    expect(Math.abs(end.scale - 2 * landed.scale)).toBeLessThan(1e-9);
    const [ax, ay] = under(landed, x, y);
    const [bx, by] = under(end, x, y);
    expect(Math.abs(ax - bx)).toBeLessThan(1e-6);
    expect(Math.abs(ay - by)).toBeLessThan(1e-6);
  });

  it('within 300 ms of a tap that zoomed, a tap zooms in twice and holds nothing; a tap later holds', async () => {
    const r = await mapRig({ chart: ARENA });
    const section = placeOf(r.last().level, 'S101');
    tapNow(r, ...r.screen(...middleOf(section)));
    await r.frames(2);
    await r.settle();
    const toggle = vi.spyOn(r.store, 'toggleSeat');
    const zoomed = r.last().viewport;
    const seat = seatOf(ARENA, 'S101-R8-10');
    const [x, y] = r.screen(seat.x, seat.y);
    tapNow(r, x, y);
    await r.frames(2);
    expect(toggle).not.toHaveBeenCalled();
    expect(Math.abs(r.last().viewport.scale - 2 * zoomed.scale)).toBeLessThan(1e-9);
    await r.advance(400);
    tapNow(r, ...r.screen(seat.x, seat.y));
    await r.settle();
    expect(toggle.mock.calls).toEqual([['S101-R8-10']]);
  });
});

describe('a tap while a button moves the map', () => {
  it('a tap while the zoom of a button is on its way holds nothing, and zooms in twice where the zoom lands', async () => {
    const r = await mapRig({ chart: BALCONY, reduced: false });
    const toggle = vi.spyOn(r.store, 'toggleSeat');
    const start = r.last().viewport;
    r.button(text('map.zoomIn')).click();
    await r.frames(3);
    const seat = seatOf(BALCONY, 'SL-B-3');
    tapNow(r, ...r.screen(seat.x, seat.y));
    await r.frames(40);
    await r.settle();
    expect(toggle).not.toHaveBeenCalled();
    expect(r.state().hold).toBeNull();
    // The button's zoom landed at twice the fit, and the tap zoomed in again, as far as the map goes: 64 px of pitch.
    expect(2 * start.scale).toBeLessThan(64 / r.last().level.pitch);
    expect(4 * start.scale).toBeGreaterThan(64 / r.last().level.pitch);
    expect(Math.abs(r.last().viewport.scale - 64 / r.last().level.pitch)).toBeLessThan(1e-9);
  });
});

describe('the window after a zooming tap', () => {
  it('a tap that zoomed again starts the 300 ms again: a third tap within 300 ms of the second holds nothing', async () => {
    const r = await mapRig({ chart: ARENA });
    const toggle = vi.spyOn(r.store, 'toggleSeat');
    tapNow(r, ...r.screen(...middleOf(placeOf(r.last().level, 'S101'))));
    await r.advance(200);
    await r.settle();
    const seat = seatOf(ARENA, 'S101-R8-10');
    tapNow(r, ...r.screen(seat.x, seat.y));
    await r.advance(200);
    const twice = r.last().viewport;
    // 400 ms after the first tap, 200 ms after the second.
    tapNow(r, ...r.screen(seat.x, seat.y));
    await r.frames(1);
    await r.settle();
    expect(toggle).not.toHaveBeenCalled();
    expect(Math.abs(r.last().viewport.scale - Math.min(2 * twice.scale, 64 / r.last().level.pitch))).toBeLessThan(1e-9);
  });
});

/** A box of the page, for an element whose layout jsdom does not do. */
const box = (top: number, height: number, width = 1200): DOMRect => ({ top, bottom: top + height, left: 0, right: width, width, height, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;

describe('the line of the hold in the foot', () => {
  it('the map view shows it as the list does, ticking with the cart, and it goes with the hold', async () => {
    const r = await mapRig({ chart: ARENA });
    const summary = r.container.querySelector<HTMLElement>('.sp-map-view > .sp-foot > .sp-summary');
    if (summary === null) throw new Error('no line of the hold in the foot');
    const cartTime = (): string | null | undefined => r.container.querySelector('.sp-cart [role="timer"]')?.textContent;
    expect(summary.hidden).toBe(true);
    r.store.toggleSeat('S101-R8-10');
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S101-R8-10']);
    expect(summary.hidden).toBe(false);
    expect(summary.querySelector('.sp-summary-count')?.textContent).toBe(text('cart.count', { count: 1 }));
    await r.advance(2000);
    expect(summary.querySelector('.sp-timer')?.textContent).toBe(cartTime());
    r.store.releaseHold();
    await r.settle();
    expect(r.state().hold).toBeNull();
    expect(summary.hidden).toBe(true);
  });
});

describe('the least zoom', () => {
  /** The wheel turned at the middle of a canvas whose box begins 100 px down the page. */
  const turn = (r: MapRig, deltaY: number, times = 1): void => {
    for (let turns = 0; turns < times; turns += 1) r.canvas.dispatchEvent(new WheelEvent('wheel', { deltaY, clientX: 600, clientY: 300, bubbles: true, cancelable: true }));
  };
  /** The bar and the view's foot made to cover the canvas: the bar's band `bar` px at its top, the foot `foot` px at its bottom. */
  const cover = (r: MapRig, bar: number, foot: number): void => {
    const footElement = r.container.querySelector<HTMLElement>('.sp-foot');
    if (footElement === null) throw new Error('no foot');
    r.canvas.getBoundingClientRect = () => box(100, 400);
    // The room below the bar is 16 px of the band.
    rectOf(r.container, '.sp-overlay', { top: 100, bottom: 100 + bar - 16, height: bar - 16 });
    footElement.getBoundingClientRect = () => box(500 - foot, foot);
  };

  it('is half of the fit without the bands: what lies over the canvas does not move it', async () => {
    const r = await mapRig({ chart: ARENA, width: 1200, height: 400 });
    const { level } = r.last();
    // Held by the height, where bands would change the fit.
    const least = fit(level, 1200, 400).scale / 2;
    expect(fitBelowLine(level, 1200, 400, 62, 60).scale / 2).toBeLessThan(least * 0.95);
    cover(r, 62, 60);
    turn(r, 200, 30);
    await r.frames(1);
    expect(Math.abs(r.last().viewport.scale - least)).toBeLessThan(1e-9);
    // The message goes and the bar is one row again: one step outward leaves the map as it is.
    cover(r, 32, 0);
    turn(r, 100);
    await r.frames(1);
    expect(Math.abs(r.last().viewport.scale - least)).toBeLessThan(1e-9);
  });

  it('a step outward never makes the map larger: from a fit that the bands made smaller than the least zoom, it stays', async () => {
    const r = await mapRig({ chart: ARENA, width: 1200, height: 400 });
    const { level } = r.last();
    const least = fit(level, 1200, 400).scale / 2;
    cover(r, 200, 100);
    r.button(text('map.fit')).click();
    await r.frames(40);
    await r.settle();
    const fitted = r.last().viewport.scale;
    expect(fitted).toBeLessThan(least);
    turn(r, 100);
    await r.frames(1);
    expect(Math.abs(r.last().viewport.scale - fitted)).toBeLessThan(1e-12);
    // And a step inward from there is a step, not a jump to the least zoom.
    turn(r, -100);
    await r.frames(1);
    expect(r.last().viewport.scale).toBeGreaterThan(fitted);
    expect(r.last().viewport.scale).toBeLessThan(least);
  });
});

describe('the line, where it holds more than it shows', () => {
  it('is a stop of Tab, a group named by map.line, while it holds more than it shows: as its words change and as the observer reports its size', async () => {
    const r = await mapRig({ chart: ARENA, width: 1200, height: 400 });
    const line = r.container.querySelector<HTMLElement>('.sp-map-line');
    if (line === null) throw new Error('no line');
    const observer = StandInObserver.made.find((made) => made.targets.has(line));
    if (observer === undefined) throw new Error('nothing observes the line');
    const stop = (): (string | null)[] => [line.getAttribute('tabindex'), line.getAttribute('role'), line.getAttribute('aria-label')];
    // What it holds, against the half of the canvas it may take; the size of text and the width change it, unseen.
    let holds = 30;
    Object.defineProperty(line, 'scrollHeight', { get: () => holds, configurable: true });
    Object.defineProperty(line, 'clientHeight', { get: () => Math.min(200, holds), configurable: true });
    observer.size(1200, 400);
    expect(stop()).toEqual([null, null, null]);
    holds = 600;
    observer.size(1200, 400);
    expect(stop()).toEqual(['0', 'group', text('map.line')]);
    expect(r.container.querySelector(`[role="group"][aria-label="${text('map.line')}"]`)).toBe(line);
    // Where it had the focus when it stops being one, the focus goes to Show the whole map: the zoom group's after the
    // line, on a fine pointer; and on a coarse one the bar's, once the map is zoomed (below).
    const fine = await mapRig({ chart: ARENA, width: 1200, height: 400, fine: true });
    const fineLine = fine.container.querySelector<HTMLElement>('.sp-map-line');
    if (fineLine === null) throw new Error('no line');
    let fineHolds = 600;
    Object.defineProperty(fineLine, 'scrollHeight', { get: () => fineHolds, configurable: true });
    Object.defineProperty(fineLine, 'clientHeight', { get: () => Math.min(200, fineHolds), configurable: true });
    fine.observer().size(1200, 400);
    fineLine.focus();
    fineHolds = 30;
    fine.observer().size(1200, 400);
    expect(document.activeElement).toBe(fine.container.querySelector('.sp-zoom .sp-zoom-fit'));
    // The page's pointer is a finger's again, for the first map. At its fit, with no zoom group and no bar's fit button
    // shown, the focus goes to Best available seats in the bar.
    setMedia(FINE, false);
    expect(line.closest('[hidden]')).toBeNull();
    line.focus();
    expect(document.activeElement).toBe(line);
    holds = 30;
    observer.size(1200, 400);
    expect(stop()).toEqual([null, null, null]);
    expect(r.container.querySelector('.sp-overlay-end .sp-fit')?.closest('[hidden]')).not.toBeNull();
    expect(r.container.querySelector('.sp-zoom')?.closest('[hidden]')).not.toBeNull();
    expect(document.activeElement).toBe(r.container.querySelector('.sp-overlay-end .sp-best-open'));
    // New words are asked about at once, with no word from the observer.
    holds = 600;
    tapNow(r, ...r.screen(...middleOf(placeOf(r.last().level, 'S101'))));
    expect(r.line()).not.toBe('');
    expect(stop()).toEqual(['0', 'group', text('map.line')]);
    // The tap zoomed the map: on this coarse pointer, the bar's Show the whole map takes the focus.
    await r.frames(20);
    line.focus();
    holds = 30;
    observer.size(1200, 400);
    expect(stop()).toEqual([null, null, null]);
    expect(document.activeElement).toBe(r.container.querySelector('.sp-overlay-end .sp-fit'));
  });

  it("hands its focus on where the browser drops it the moment it stops being a stop of Tab, as Chromium does, and where a style of the host's hides the control, to the heading of the cart", async () => {
    /**
     * The line of a map, made to hold more than it shows or not at the word of the observer. Where `drops`, it loses
     * the focus to the page as its tabindex goes, at once, as Chromium does; else it keeps it until later, as WebKit
     * does and as this document does.
     */
    const lineOf = (r: MapRig, drops: boolean): { focusWhileMore: () => void; showAll: () => Element | null } => {
      const line = r.container.querySelector<HTMLElement>('.sp-map-line');
      if (line === null) throw new Error('no line');
      let holds = 30;
      Object.defineProperty(line, 'scrollHeight', { get: () => holds, configurable: true });
      Object.defineProperty(line, 'clientHeight', { get: () => Math.min(200, holds), configurable: true });
      line.removeAttribute = (name: string): void => {
        Element.prototype.removeAttribute.call(line, name);
        if (drops && name === 'tabindex') line.blur();
      };
      return {
        focusWhileMore: () => {
          holds = 600;
          r.observer().sizeOf(line, 1200, 200);
          expect(line.getAttribute('tabindex')).toBe('0');
          line.focus();
          expect(document.activeElement).toBe(line);
        },
        showAll: () => {
          holds = 30;
          r.observer().sizeOf(line, 1200, 30);
          expect(line.hasAttribute('tabindex')).toBe(false);
          return document.activeElement;
        },
      };
    };
    // A mouse: the zoom group's Show the whole map.
    const fine = await mapRig({ chart: ARENA, width: 1200, height: 400, fine: true });
    const fineLine = lineOf(fine, true);
    fineLine.focusWhileMore();
    expect(fineLine.showAll()).toBe(fine.container.querySelector('.sp-zoom .sp-zoom-fit'));
    // A finger at the fit, where neither the zoom group nor the bar's fit button is shown: Best available seats.
    const r = await mapRig({ chart: ARENA, width: 1200, height: 400 });
    const open = r.container.querySelector<HTMLButtonElement>('.sp-overlay-end .sp-best-open');
    if (open === null) throw new Error('no Best available seats');
    expect(r.container.querySelector('.sp-overlay-end .sp-fit')?.closest('[hidden]')).not.toBeNull();
    expect(r.container.querySelector('.sp-zoom')?.closest('[hidden]')).not.toBeNull();
    const dropping = lineOf(r, true);
    dropping.focusWhileMore();
    expect(dropping.showAll()).toBe(open);
    // A host's style hides Best available seats, which sets no `hidden` and takes no focus then: the focus goes to the
    // heading of the cart, not to the page, whether the browser dropped it or not.
    open.focus = (): void => undefined;
    dropping.focusWhileMore();
    expect(dropping.showAll()).toBe(r.container.querySelector('.sp-cart h2'));
    const keeping = lineOf(r, false);
    keeping.focusWhileMore();
    expect(keeping.showAll()).toBe(r.container.querySelector('.sp-cart h2'));
    Reflect.deleteProperty(open, 'focus');
    // Zoomed by a tap: the bar's Show the whole map.
    tapNow(r, ...r.screen(...middleOf(placeOf(r.last().level, 'S101'))));
    await r.frames(20);
    const zoomed = lineOf(r, true);
    zoomed.focusWhileMore();
    expect(zoomed.showAll()).toBe(r.container.querySelector('.sp-overlay-end .sp-fit'));
  });

  it('lays the page out only when its words change: a pan through one place, while the store changes under it, reads no height of the line', async () => {
    const r = await mapRig({ chart: ARENA });
    const section = placeOf(r.last().level, 'S101');
    const [mx, my] = middleOf(section);
    await r.pinch(...r.screen(mx, my), 6 / (section.pitch * r.last().viewport.scale));
    const [sx, sy] = r.screen(mx, my);
    await r.drag(206 - sx, 457.5 - sy);
    const words = r.line();
    expect(words.startsWith(text('section.name', { name: '101' }))).toBe(true);
    const line = r.container.querySelector<HTMLElement>('.sp-map-line');
    if (line === null) throw new Error('no line');
    // The probe: a read of what the line holds is the question that lays the page out.
    let reads = 0;
    Object.defineProperty(line, 'scrollHeight', {
      get: () => {
        reads += 1;
        return 30;
      },
      configurable: true,
    });
    Object.defineProperty(line, 'clientHeight', { get: () => 30, configurable: true });
    const notifiedBefore = r.notified();
    const drawsBefore = r.draws().length;
    // A pan of five seconds, past the slop of a tap and then a pixel to and fro at each frame: the middle stays in the
    // place, and availability is read again at each interval of the map's, so the store changes while the finger moves.
    pointer(r.canvas, 'pointerdown', 1, 200, 200);
    for (let at = 1; at <= 300; at += 1) {
      pointer(r.canvas, 'pointermove', 1, 220 + (at % 2), 200);
      await r.frames(1);
    }
    pointer(r.canvas, 'pointerup', 1, 220, 200);
    await r.frames(1);
    expect(r.draws().length - drawsBefore).toBeGreaterThanOrEqual(300);
    expect(r.notified() - notifiedBefore).toBeGreaterThan(0);
    expect(r.line()).toBe(words);
    expect(reads).toBe(0);
    // And the probe counts: another buyer takes a seat of the place, the next availability says one fewer free, and
    // the new words are asked about once.
    r.service.takeAsOther(['S101-R8-10']);
    await r.advance(2_000);
    await r.frames(1);
    expect(r.line()).not.toBe(words);
    expect(r.line().startsWith(text('section.name', { name: '101' }))).toBe(true);
    expect(reads).toBe(1);
  });
});

describe('the bands of the bar and of the foot', () => {
  it("the band a fit keeps clear at the top follows the bar's measured foot", async () => {
    const r = await mapRig({ chart: ARENA, width: 1200, height: 400 });
    rectOf(r.container, '.sp-overlay', { top: 0, bottom: 46, height: 46 });
    r.button(text('map.fit')).click();
    await r.frames(1);
    const { level, viewport } = r.last();
    // Held by the height: the level's top is the band, the room below the bar in it, and the padding below the band.
    expect(Math.abs((level.bounds[1] - viewport.y) * viewport.scale - (62 + 24))).toBeLessThan(1e-6);
    expect(viewport).toEqual(fitBelowLine(level, 1200, 400, 62, 0));
  });

  it("the bar's band comes first, up to three quarters of the canvas, the foot's takes what is left of those, and a band that is no number is none", async () => {
    const r = await mapRig({ chart: ARENA, width: 1200, height: 400 });
    const { level } = r.last();
    /** Where the level's top and bottom are on the canvas, in CSS pixels. */
    const edges = (viewport: Viewport): [number, number] => [(level.bounds[1] - viewport.y) * viewport.scale, (level.bounds[3] - viewport.y) * viewport.scale];
    const near = ([top, bottom]: [number, number], [wantTop, wantBottom]: [number, number]): void => {
      expect(Math.abs(top - wantTop)).toBeLessThan(1e-6);
      expect(Math.abs(bottom - wantBottom)).toBeLessThan(1e-6);
    };
    // Held by the height in all of these: the level fills what is between the bands, less the padding. A bar of more
    // than half the canvas (buttons of many rows at twice the size of text, in a wide font) is kept clear of whole.
    near(edges(fitBelowLine(level, 1200, 400, 250, 0)), [250 + 24, 400 - 24]);
    // The map keeps a quarter of the canvas, whatever lies over it.
    near(edges(fitBelowLine(level, 1200, 400, 1000, 0)), [300 + 24, 400 - 24]);
    near(edges(fitBelowLine(level, 1200, 400, 32, 1000)), [32 + 24, 32 + 100 - 24]);
    near(edges(fitBelowLine(level, 1200, 400, 250, 100)), [250 + 24, 400 - 50 - 24]);
    near(edges(fitBelowLine(level, 1200, 400, Number.NaN, Number.NaN)), [24, 400 - 24]);
    near(edges(fitBelowLine(level, 1200, 400, -10, -10)), [24, 400 - 24]);
    near(edges(fitBelowLine(level, 1200, 400)), [24, 400 - 24]);
  });

  it("the zoom of a tap on a section keeps it above the foot as tall as the section's name makes the line in it", async () => {
    const r = await mapRig({ chart: ARENA, width: 1200, height: 400 });
    const line = r.container.querySelector<HTMLElement>('.sp-map-line');
    if (line === null) throw new Error('no line');
    const name = text('section.name', { name: '101' });
    // A name of three lines, at the canvas's width: the foot is taller while its line says it.
    rectOf(r.container, '.sp-map-foot', { height: 40 });
    const foot = r.container.querySelector<HTMLElement>('.sp-map-foot') as HTMLElement;
    foot.getBoundingClientRect = () => box(0, (line.textContent ?? '').includes(name) ? 90 : 40);
    expect(r.line()).not.toContain(name);
    const section = placeOf(r.last().level, 'S101');
    tapNow(r, ...r.screen(...middleOf(section)));
    await r.frames(40);
    await r.settle();
    expect(r.line()).toContain(name);
    const [top] = bandsOf(r);
    expect(bandsOf(r)).toEqual([16, 90]);
    const zoomed = r.last().viewport;
    const above = (section.bounds[1] - zoomed.y) * zoomed.scale;
    const below = (section.bounds[3] - zoomed.y) * zoomed.scale;
    expect(below).toBeLessThanOrEqual(400 - 90 + 1e-6);
    expect(above).toBeGreaterThanOrEqual(top - 1e-6);
    expect(Math.abs((above + below) / 2 - (top + (400 - top - 90) / 2))).toBeLessThan(1e-6);
  });

  it('the zoom of a tap on a section, over a foot of more than half the canvas, brings what was tapped to the middle of what the foot leaves', async () => {
    const r = await mapRig({ chart: ARENA, width: 1200, height: 400 });
    const line = r.container.querySelector<HTMLElement>('.sp-map-line');
    if (line === null) throw new Error('no line');
    const name = text('section.name', { name: '101' });
    // A name of many lines at twice the size of text in a wide font: the foot covers 250 of the canvas's 400 px, and
    // the section does not fit whole in what is left at the dots level: the zoom is about the tap.
    const foot = r.container.querySelector<HTMLElement>('.sp-map-foot') as HTMLElement;
    foot.getBoundingClientRect = () => box(0, (line.textContent ?? '').includes(name) ? 250 : 40);
    const section = placeOf(r.last().level, 'S101');
    const before = r.last().viewport;
    const [x, y] = r.screen(...middleOf(section));
    tapNow(r, x, y);
    await r.frames(40);
    await r.settle();
    expect(r.line()).toContain(name);
    const [top] = bandsOf(r);
    const zoomed = r.last().viewport;
    const tapped = before.y + y / before.scale;
    expect(Math.abs((tapped - zoomed.y) * zoomed.scale - (top + (400 - top - 250) / 2))).toBeLessThan(1e-6);
  });

  it("while the view's foot lies over the canvas, a fit and a zoom to a section keep the map clear of it too", async () => {
    const r = await mapRig({ chart: ARENA, width: 1200, height: 400 });
    const foot = r.container.querySelector<HTMLElement>('.sp-foot');
    if (foot === null) throw new Error('no foot');
    r.canvas.getBoundingClientRect = () => box(100, 400);
    foot.getBoundingClientRect = () => box(440, 80);
    r.button(text('map.fit')).click();
    await r.frames(1);
    const { level, viewport } = r.last();
    const [band] = bandsOf(r);
    expect(bandsOf(r)).toEqual([band, 60]);
    // 60 px of the canvas lie under the foot: the level's bottom stays above them, by the padding.
    expect(Math.abs((level.bounds[3] - viewport.y) * viewport.scale - (400 - 60 - 24))).toBeLessThan(1e-6);
    expect(viewport).toEqual(fitBelowLine(level, 1200, 400, band, 60));
    // The map's own foot, where it is taller, is the band: the larger of the two.
    rectOf(r.container, '.sp-map-foot', { height: 72 });
    r.button(text('map.fit')).click();
    await r.frames(1);
    expect(bandsOf(r)).toEqual([band, 72]);
    rectOf(r.container, '.sp-map-foot', { height: 0 });
    // A section zoomed to is shown whole between the two bands. (The canvas's box begins 100 px down the page: a tap is
    // given where the page has it.)
    const section = placeOf(level, 'S101');
    r.button(text('map.fit')).click();
    await r.frames(1);
    const [x, y] = r.screen(...middleOf(section));
    await r.tap(x, y + 100);
    const zoomed = r.last().viewport;
    const top = (section.bounds[1] - zoomed.y) * zoomed.scale;
    const bottom = (section.bounds[3] - zoomed.y) * zoomed.scale;
    expect(top).toBeGreaterThanOrEqual(band - 1e-6);
    expect(bottom).toBeLessThanOrEqual(400 - 60 + 1e-6);
    expect(Math.abs((top + bottom) / 2 - (band + (400 - band - 60) / 2))).toBeLessThan(1e-6);
  });
});

/**
 * A click on a seat of the arena's S101 where a tap on the section left it, about 13 px from the next: below 20 px a
 * click zooms in to 20 px about itself and holds nothing; then the 300 ms after a tap that zoomed go by.
 */
async function clickIn(r: MapRig, seat: Seat): Promise<void> {
  const section = placeOf(r.last().level, 'S101');
  expect(section.pitch * r.last().viewport.scale).toBeLessThan(TAP_ZOOM_PITCH_PX);
  expect(lodOf(r.last(), 'S101')).toBe('seats');
  await r.tap(...r.screen(seat.x, seat.y));
  expect(r.state().hold).toBeNull();
  expect(section.pitch * r.last().viewport.scale).toBeCloseTo(TAP_ZOOM_PITCH_PX, 9);
  await r.advance(400);
  await r.frames(1);
}

describe('the line', () => {
  it('a seat whose section the store closed is named by its section, and called neither free nor taken', async () => {
    const r = await mapRig({ chart: ARENA });
    tapNow(r, ...r.screen(...middleOf(placeOf(r.last().level, 'S101'))));
    await r.frames(2);
    await r.settle();
    await r.advance(400);
    const seat = seatOf(ARENA, 'S101-R8-10');
    await clickIn(r, seat);
    // A seat another buyer took, which the map still shows free: the service refuses it, and the line says taken.
    r.service.takeAsOther([seat.id]);
    await r.tap(...r.screen(seat.x, seat.y));
    expect(r.line()).toMatch(new RegExp(`${text('seat.taken')}$`));
    // The whole map: the section is closed, and the store no longer reads its taken seats.
    r.button(text('map.fit')).click();
    await r.frames(2);
    await r.advance(5_000);
    await r.frames(2);
    expect(own(r.state().taken, 'S101')).toBe(false);
    const words = r.line();
    expect(words.startsWith(text('section.name', { name: '101' }))).toBe(true);
    expect(words).not.toContain(text('seat.name', { name: seat.label }));
    expect(words).not.toMatch(new RegExp(`(${text('seat.free')}|${text('seat.taken')})$`));
  });

  it('the answer to a seat tapped before its section was closed is said without calling the seat free or taken', async () => {
    const r = await mapRig({ chart: ARENA, mock: { latencyMs: 60 } });
    tapNow(r, ...r.screen(...middleOf(placeOf(r.last().level, 'S101'))));
    for (let step = 0; step < 4; step += 1) {
      await r.advance(100);
      await r.frames(1);
    }
    const seat = seatOf(ARENA, 'S101-R8-10');
    await clickIn(r, seat);
    // A seat another buyer took, which the map still shows free, tapped; the whole map before the refusal comes back.
    r.service.takeAsOther([seat.id]);
    tapNow(r, ...r.screen(seat.x, seat.y));
    r.button(text('map.fit')).click();
    await r.frames(2);
    expect(own(r.state().taken, 'S101')).toBe(false);
    await r.advance(400);
    await r.frames(1);
    expect(r.state().hold).toBeNull();
    const said = r.said();
    expect(said).toEqual([join(text('section.name', { name: '101' }), text('row.name', { name: 'H' }), text('seat.name', { name: '10' }))]);
  });

  it("a held seat whose section the store closed is still called the buyer's", async () => {
    const r = await mapRig({ chart: ARENA });
    tapNow(r, ...r.screen(...middleOf(placeOf(r.last().level, 'S101'))));
    await r.frames(2);
    await r.settle();
    await r.advance(400);
    const seat = seatOf(ARENA, 'S101-R8-10');
    await clickIn(r, seat);
    await r.tap(...r.screen(seat.x, seat.y));
    expect(ids(r.state().hold)).toEqual([seat.id]);
    r.button(text('map.fit')).click();
    await r.frames(2);
    await r.settle();
    expect(own(r.state().taken, 'S101')).toBe(false);
    expect(r.line()).toBe(join(text('section.name', { name: '101' }), text('row.name', { name: 'H' }), text('seat.name', { name: '10' }), text('seat.yours')));
  });

  it('the line forgets a seat when the level changes', async () => {
    const r = await mapRig({ chart: BALCONY });
    const seat = seatOf(BALCONY, 'SL-B-3');
    await r.tap(...r.screen(seat.x, seat.y));
    expect(r.line()).not.toBe('');
    levelButton(r, 'Balcony').click();
    await r.frames(2);
    expect(r.line()).toBe('');
  });

  it('once the map is moved at the dots level, the line names the place in its middle', async () => {
    const r = await mapRig({ chart: ARENA });
    const section = placeOf(r.last().level, 'S101');
    const [mx, my] = middleOf(section);
    await r.pinch(...r.screen(mx, my), 6 / (section.pitch * r.last().viewport.scale));
    const [sx, sy] = r.screen(mx, my);
    await r.drag(206 - sx, 457.5 - sy);
    const counts = r.state().free.S101 ?? {};
    const free = Object.keys(counts).flatMap((category) => [r.state().categories[category]?.name ?? '', text('section.free', { count: counts[category] ?? 0 })]);
    expect(r.line()).toBe(join(text('section.name', { name: '101' }), ...free));
  });

  it('the fit and the zoom to a section keep the map clear of the band of the bar, and a section that fits is shown whole in the middle', async () => {
    // On a wide canvas the fit is held by the height: there the band decides where the level's top is, at the first fit.
    const r = await mapRig({ chart: ARENA, width: 1200, height: 400 });
    rectOf(r.container, '.sp-overlay', { top: 16, bottom: 60, height: 44 });
    r.observer().size(1200, 400);
    await r.frames(1);
    const [band] = bandsOf(r);
    expect(band).toBe(76);
    const wide = r.last();
    expect(Math.abs((wide.level.bounds[1] - wide.viewport.y) * wide.viewport.scale - (band + 24))).toBeLessThan(1e-6);
    r.observer().size(412, 915);
    await r.frames(1);
    const { level, viewport } = r.last();
    expect((level.bounds[1] - viewport.y) * viewport.scale).toBeGreaterThanOrEqual(band - 1e-9);
    const section = placeOf(level, 'S101');
    const [mx, my] = middleOf(section);
    const [x, y] = r.screen(mx, my);
    await r.tap(x + 3, y + 3);
    const zoomed = r.last().viewport;
    expect((section.bounds[1] - zoomed.y) * zoomed.scale).toBeGreaterThanOrEqual(band - 1e-9);
    const middle = [(section.bounds[0] / 2 + section.bounds[2] / 2 - zoomed.x) * zoomed.scale, (section.bounds[1] / 2 + section.bounds[3] / 2 - zoomed.y) * zoomed.scale];
    expect(Math.abs((middle[0] as number) - 206)).toBeLessThan(1e-6);
    expect(Math.abs((middle[1] as number) - (band + (915 - band) / 2))).toBeLessThan(1e-6);
  });

  it('a tap on a section too large to show whole at the dots level zooms in to that level all the same', async () => {
    const row = (id: string, y: number, count: number): Chart['levels'][number]['sections'] => [
      { id, name: id, defaultCategory: 'A', rows: [{ id: `${id}-A`, label: 'A', seats: Array.from({ length: count }, (_, at) => ({ id: `${id}-A-${at + 1}`, label: String(at + 1), x: at * 50, y, rank: 1, flags: [] })) }] },
    ];
    const chart: Chart = { schemaVersion: 1, name: 'Long', units: 'cm', categories: [{ id: 'A', name: 'A', color: '#1F6FEB' }], levels: [{ id: 'L', name: 'Level', sections: [...(row('W', 0, 100) ?? []), ...(row('F', 20_000, 2) ?? [])] }] };
    const r = await mapRig({ chart });
    const wide = placeOf(r.last().level, 'W');
    expect(lodFor(wide.pitch * r.last().viewport.scale)).toBe('sections');
    await r.tap(...r.screen(...middleOf(wide)));
    expect(wide.pitch * r.last().viewport.scale).toBeGreaterThanOrEqual(DOTS_FROM_PX * 1.1 - 1e-9);
  });
});

describe('the viewport', () => {
  it('a drag never takes the level off the canvas: at least a quarter of the canvas still shows it', async () => {
    const r = await mapRig();
    const { level } = r.last();
    for (const [dx, dy] of [[1500, 1500], [-1500, -1500], [1500, -1500], [-1500, 1500]] as const) {
      for (let drags = 0; drags < 6; drags += 1) await r.drag(dx / 6, dy / 6);
      const { viewport } = r.last();
      const [x0, y0, x1, y1] = viewRect(viewport);
      const across = Math.min(x1, level.bounds[2]) - Math.max(x0, level.bounds[0]);
      const down = Math.min(y1, level.bounds[3]) - Math.max(y0, level.bounds[1]);
      expect(across, `${dx} ${dy}`).toBeGreaterThanOrEqual(Math.min((x1 - x0) / 4, level.bounds[2] - level.bounds[0]) - 1e-6);
      expect(down, `${dx} ${dy}`).toBeGreaterThanOrEqual(Math.min((y1 - y0) / 4, level.bounds[3] - level.bounds[1]) - 1e-6);
    }
  });

  it('a new size fits a level the buyer has not moved, and keeps the middle and the scale of one the buyer moved', async () => {
    const r = await mapRig();
    const { level } = r.last();
    r.observer().size(300, 600);
    await r.frames(1);
    expect(r.last().viewport).toEqual(fitBelowLine(level, 300, 600, ...bandsOf(r)));
    await r.drag(40, 20);
    const moved = r.last().viewport;
    r.observer().size(412, 915);
    await r.frames(1);
    const after = r.last().viewport;
    expect(after.scale).toBe(moved.scale);
    expect(Math.abs(after.x + 206 / after.scale - (moved.x + 150 / moved.scale))).toBeLessThan(1e-9);
    expect(Math.abs(after.y + 457.5 / after.scale - (moved.y + 300 / moved.scale))).toBeLessThan(1e-9);
  });

  it('a canvas that shrinks while a seat has the focus pans the least that keeps the seat in the room the bar and the foot leave; with no focus it keeps the middle and the scale', async () => {
    const r = await mapRig({ picker: { touchPreview: true } });
    const seat = seatOf(THEATRE, 'S1-B-3');
    // One tap of a finger takes the map to 44 px; a drag puts the seat low on the canvas, and a tap focuses it.
    await r.tap(...r.screen(seat.x, seat.y), 'touch');
    await r.advance(400);
    await r.frames(1);
    const [sx, sy] = r.screen(seat.x, seat.y);
    await r.drag(150 - sx, 760 - sy);
    await r.advance(400);
    await r.frames(1);
    await r.tap(...r.screen(seat.x, seat.y), 'touch');
    expect(r.state().focused).toBe('S1-B-3');
    const before = r.last().viewport;
    const [, bottom] = bandsOf(r);
    const half = (placeOf(r.last().level, 'S1').pitch * before.scale) / 2;
    expect(r.screen(seat.x, seat.y)[1]).toBeCloseTo(760, 6);
    // A sheet takes the lower part: the canvas is 500 tall. Kept at its middle the seat would lie at 760 - 457.5 + 250 =
    // 552.5, out of it; it is panned up the least, to the foot's band less half its pitch, and not across.
    r.observer().size(412, 500);
    await r.frames(1);
    const after = r.last().viewport;
    expect(after.scale).toBe(before.scale);
    const [ax, ay] = r.screen(seat.x, seat.y);
    expect(ax).toBeCloseTo(150, 6);
    expect(ay).toBeCloseTo(500 - bottom - half, 6);
    expect(ay).toBeLessThan(500);
    // Grown again, the canvas keeps the middle and the scale: nothing is panned for a seat that stays in it.
    r.observer().size(412, 915);
    await r.frames(1);
    const grown = r.last().viewport;
    expect(Math.abs(grown.y + 457.5 / grown.scale - (after.y + 250 / after.scale))).toBeLessThan(1e-9);
    // With no focus, a canvas that shrinks keeps the middle and the scale, as before.
    r.store.focusSeat(null);
    const free = r.last().viewport;
    r.observer().size(412, 500);
    await r.frames(1);
    const kept = r.last().viewport;
    expect(kept.scale).toBe(free.scale);
    expect(Math.abs(kept.x + 206 / kept.scale - (free.x + 206 / free.scale))).toBeLessThan(1e-9);
    expect(Math.abs(kept.y + 250 / kept.scale - (free.y + 457.5 / free.scale))).toBeLessThan(1e-9);
  });

  it("the pan is for a canvas that shrinks, and for a focused seat of the shown level that lay in it: a seat by the edge stays as the canvas grows, a seat outside it or of another level moves nothing, and a room smaller than the seat's cell holds the seat in its middle", async () => {
    /** The viewport a new size gives by the middle and the scale alone. */
    const middleKept = (from: Viewport, width: number, height: number): Viewport => ({
      x: from.x + from.width / 2 / from.scale - width / 2 / from.scale,
      y: from.y + from.height / 2 / from.scale - height / 2 / from.scale,
      scale: from.scale,
      width,
      height,
    });
    const close = (a: Viewport, b: Viewport): void => {
      expect(a.scale).toBe(b.scale);
      expect(Math.abs(a.x - b.x)).toBeLessThan(1e-9);
      expect(Math.abs(a.y - b.y)).toBeLessThan(1e-9);
    };
    /** A map of 412 by `height`, zoomed by a finger's tap to 44 px about the seat, which a drag then puts at (`across`, at). */
    const placed = async (chart: Chart, seatId: string, height: number, at: number, across = 150): Promise<MapRig> => {
      const r = await mapRig({ chart, height, picker: { touchPreview: true } });
      const seat = seatOf(chart, seatId);
      await r.tap(...r.screen(seat.x, seat.y), 'touch');
      await r.advance(400);
      await r.frames(1);
      const [sx, sy] = r.screen(seat.x, seat.y);
      await r.drag(across - sx, at - sy);
      await r.advance(400);
      await r.frames(1);
      return r;
    };
    // A focused seat 5 px above the foot of a canvas 500 tall: the canvas grows by 6 px, and the seat is not panned up,
    // though it lies within half its pitch of the edge.
    const grow = await placed(THEATRE, 'S1-B-3', 500, 495);
    const seat = seatOf(THEATRE, 'S1-B-3');
    await grow.tap(...grow.screen(seat.x, seat.y), 'touch');
    expect(grow.state().focused).toBe('S1-B-3');
    const small = grow.last().viewport;
    grow.observer().size(412, 506);
    await grow.frames(1);
    close(grow.last().viewport, middleKept(small, 412, 506));
    expect(grow.screen(seat.x, seat.y)[1]).toBeCloseTo(498, 6);
    // A seat the host focuses that is not in the canvas: a canvas that shrinks keeps its middle and scale.
    const away = await placed(THEATRE, 'S1-B-3', 915, 760);
    away.store.focusSeat('S2-E-10');
    const far = seatOf(THEATRE, 'S2-E-10');
    const [fx, fy] = away.screen(far.x, far.y);
    expect(fx < 0 || fx > 412 || fy < 0 || fy > 915).toBe(true);
    const wide = away.last().viewport;
    away.observer().size(412, 500);
    await away.frames(1);
    close(away.last().viewport, middleKept(wide, 412, 500));
    // A seat of another level, at the very place of the shown level's seat that would be panned: nothing moves.
    const other = await placed(BALCONY, 'SL-B-3', 915, 760);
    other.store.openSection('BL');
    await other.settle();
    other.store.focusSeat('BL-B-3');
    expect(other.state().focused).toBe('BL-B-3');
    const balcony = seatOf(BALCONY, 'BL-B-3');
    expect(other.screen(balcony.x, balcony.y)[1]).toBeCloseTo(760, 6);
    const stalls = other.last().viewport;
    other.observer().size(412, 500);
    await other.frames(1);
    close(other.last().viewport, middleKept(stalls, 412, 500));
    // A canvas that only narrows, the focused seat by its right edge: kept at its middle the seat would lie at
    // 380 - 206 + 150 = 324, out of a canvas 300 wide; it is panned left the least, to the edge less half its pitch, and
    // not up or down.
    const narrow = await placed(THEATRE, 'S1-B-3', 915, 460, 380);
    await narrow.tap(...narrow.screen(seat.x, seat.y), 'touch');
    expect(narrow.state().focused).toBe('S1-B-3');
    expect(narrow.screen(seat.x, seat.y)[0]).toBeCloseTo(380, 6);
    const broad = narrow.last().viewport;
    narrow.observer().size(300, 915);
    await narrow.frames(1);
    const thin = narrow.last().viewport;
    expect(thin.scale).toBe(broad.scale);
    const half = (placeOf(narrow.last().level, 'S1').pitch * thin.scale) / 2;
    const [nx, ny] = narrow.screen(seat.x, seat.y);
    expect(nx).toBeCloseTo(300 - half, 6);
    expect(ny).toBeCloseTo(460, 6);
    // A canvas that shrinks to less room than the seat's cell: the seat is put in the middle of that room.
    const tiny = await placed(THEATRE, 'S1-B-3', 915, 460);
    await tiny.tap(...tiny.screen(seat.x, seat.y), 'touch');
    expect(tiny.state().focused).toBe('S1-B-3');
    tiny.observer().size(412, 50);
    await tiny.frames(1);
    const [top, bottom] = bandsOf(tiny);
    const cell = placeOf(tiny.last().level, 'S1').pitch * tiny.last().viewport.scale;
    expect(50 - bottom - top).toBeLessThan(cell);
    expect(tiny.screen(seat.x, seat.y)[1]).toBeCloseTo((top + 50 - bottom) / 2, 6);
  });

  it('a level switch while a zoom is on its way lands that zoom on its own level first', async () => {
    const r = await mapRig({ chart: BALCONY, reduced: false });
    const start = r.last().viewport;
    r.button(text('map.zoomIn')).click();
    await r.frames(3);
    expect(r.last().viewport.scale).toBeLessThan(2 * start.scale);
    levelButton(r, 'Balcony').click();
    await r.frames(2);
    levelButton(r, 'Stalls').click();
    await r.frames(2);
    const back = r.last().viewport;
    const target = zoomAbout(start, 2, 206, 457.5, { min: 0, max: Infinity });
    expect(Math.abs(back.scale - target.scale)).toBeLessThan(1e-9);
    expect(Math.abs(back.x - target.x)).toBeLessThan(1e-6);
    expect(Math.abs(back.y - target.y)).toBeLessThan(1e-6);
  });
});

describe('sections on demand, as the map moves', () => {
  it('the sections a zoom passes over stay open until it lands', async () => {
    const r = await mapRig({ chart: ARENA, reduced: false });
    const section = placeOf(r.last().level, 'S101');
    await r.pinch(...r.screen(...middleOf(section)), 6 / (section.pitch * r.last().viewport.scale));
    expect(own(r.state().taken, 'S101')).toBe(true);
    r.button(text('map.fit')).click();
    await r.frames(6);
    expect(section.pitch * r.last().viewport.scale).toBeLessThan(DOTS_FROM_PX * 0.9);
    expect(own(r.state().taken, 'S101')).toBe(true);
    await r.frames(30);
    await r.settle();
    expect(own(r.state().taken, 'S101')).toBe(false);
  });

  it('zooming out past the dots threshold closes the sections still in view', async () => {
    const r = await mapRig({ chart: ARENA });
    const section = placeOf(r.last().level, 'S101');
    const [mx, my] = middleOf(section);
    await r.pinch(...r.screen(mx, my), 6 / (section.pitch * r.last().viewport.scale));
    expect(own(r.state().taken, 'S101')).toBe(true);
    await r.pinch(...r.screen(mx, my), 2 / (section.pitch * r.last().viewport.scale));
    expect(meets(section.bounds, r.last().viewport)).toBe(true);
    expect(own(r.state().taken, 'S101')).toBe(false);
  });

  it('after the store is started again, the sections the map had open are read again', async () => {
    const r = await mapRig();
    expect(Object.keys(r.last().state.taken).sort()).toEqual(['S1', 'S2']);
    r.store.stop();
    r.store.start();
    for (let step = 0; step < 6; step += 1) {
      await r.settle();
      await r.frames(1);
    }
    expect(Object.keys(r.last().state.taken).sort()).toEqual(['S1', 'S2']);
  });

  it('Remove on a seat of a section the map has not loaded goes to its level, opens its section and removes the seat', async () => {
    const r = await mapRig({ chart: BALCONY, mock: { split: true } });
    const seat = seatOf(BALCONY, 'SL-B-3');
    await r.tap(...r.screen(seat.x, seat.y));
    expect(ids(r.state().hold)).toEqual(['SL-B-3']);
    levelButton(r, 'Balcony').click();
    await r.frames(2);
    await r.settle();
    expect(r.state().sections.SL).toBeUndefined();
    r.container.querySelector<HTMLButtonElement>('.sp-cart li .sp-remove')?.click();
    for (let step = 0; step < 6; step += 1) {
      await r.settle();
      await r.frames(1);
    }
    expect(r.state().level).toBe('stalls');
    expect(r.state().hold).toBeNull();
  });

  /** Two levels, a standing area on the first. */
  const twoLevels: Chart = {
    schemaVersion: 1,
    name: 'Two',
    units: 'cm',
    categories: [{ id: 'A', name: 'A', color: '#1F6FEB' }],
    levels: [
      {
        id: 'L1',
        name: 'Ground',
        sections: [{ id: 'S1', name: 'Front', defaultCategory: 'A', rows: [{ id: 'S1-A', label: 'A', seats: [0, 50, 100].map((x, at) => ({ id: `S1-A-${at + 1}`, label: String(at + 1), x, y: 0, rank: 1, flags: [] })) }] }],
        areas: [{ id: 'GA', name: 'Floor', capacity: 10, defaultCategory: 'A', shape: [[0, 300], [400, 300], [400, 600], [0, 600]] }],
      },
      { id: 'L2', name: 'Upper', sections: [{ id: 'S2', name: 'Back', defaultCategory: 'A', rows: [{ id: 'S2-A', label: 'A', seats: [0, 50, 100].map((x, at) => ({ id: `S2-A-${at + 1}`, label: String(at + 1), x, y: 0, rank: 1, flags: [] })) }] }] },
    ],
  };

  it("a standing area's form goes when its level is not shown", async () => {
    const r = await mapRig({ chart: twoLevels });
    await r.tap(...r.screen(200, 450));
    expect(r.container.querySelector('.sp-map .sp-area-form')).not.toBeNull();
    levelButton(r, 'Upper').click();
    await r.frames(2);
    expect(r.container.querySelector('.sp-map .sp-area-form')).toBeNull();
  });

  it('a control that had the focus and leaves the page as the view draws, the form of a standing area whose level goes, gives the focus to the heading of the cart, not to the page', async () => {
    const r = await mapRig({ chart: twoLevels });
    await r.tap(...r.screen(200, 450));
    const input = r.container.querySelector<HTMLInputElement>('.sp-map .sp-area-form input');
    if (input === null) throw new Error('no form of the standing area');
    input.focus();
    expect(document.activeElement).toBe(input);
    // The level changes with the focus in the form (a host's own control, say): the form goes, and the focus with it.
    r.store.setLevel('L2');
    await r.frames(2);
    expect(input.isConnected).toBe(false);
    expect(document.activeElement).toBe(r.container.querySelector('.sp-cart h2'));
  });
});

/** The theme the map hands `draw` for a host's theme, as the map resolves it. */
const resolvedThemeOf = async (theme: Partial<PickerTheme>): Promise<PickerTheme> => (await mapRig({ picker: { theme } })).last().state.theme;
/** The theme the map hands `draw` under forced colours. */
const forcedThemeOf = async (): Promise<PickerTheme> => (await mapRig({ forced: true })).last().state.theme;

describe('the theme', () => {
  it('the resolved theme copies the new colours, clamps seatRadius to [0.2, 0.45] and plateAlpha to [0, 0.3], and reads a non-finite number as its default', async () => {
    expect(await resolvedThemeOf({ seatRadius: 0.9, plateAlpha: -1 })).toMatchObject({ seatRadius: 0.45, plateAlpha: 0 });
    expect(await resolvedThemeOf({ seatRadius: 0.1, plateAlpha: 0.9 })).toMatchObject({ seatRadius: 0.2, plateAlpha: 0.3 });
    expect(await resolvedThemeOf({ seatRadius: 0.26, plateAlpha: 0.06 })).toMatchObject({ seatRadius: 0.26, plateAlpha: 0.06 });
    expect(await resolvedThemeOf({ seatRadius: Number.NaN })).toMatchObject({ seatRadius: 0.38 });
    expect(await resolvedThemeOf({ seatRadius: Number.POSITIVE_INFINITY, plateAlpha: Number.NEGATIVE_INFINITY })).toMatchObject({ seatRadius: 0.38, plateAlpha: 0.08 });
    expect((await resolvedThemeOf({ stageText: '#010203' })).stageText).toBe('rgb(1, 2, 3)');
  });

  it('under forced colours the new colours are system colours and plates are not drawn', async () => {
    // As the page resolves the system's colours, as the theme's others are under forced colours.
    expect(await forcedThemeOf()).toMatchObject({ textMuted: computed('CanvasText'), seatTakenFill: computed('Canvas'), stageFill: computed('Canvas'), stageText: computed('CanvasText'), plateAlpha: 0 });
  });

  it("a host's venue colours are resolved as the page resolves them, and left out under forced colours", async () => {
    const hosted = (await resolvedThemeOf({ venueColors: { A: 'red', B: 'hsl(120 100% 25%)' } })).venueColors;
    expect([hosted?.A, hosted?.B, Object.keys(hosted ?? {}).length]).toEqual(['rgb(255, 0, 0)', 'rgb(0, 128, 0)', 2]);
    expect('venueColors' in (await resolvedThemeOf({}))).toBe(false);
    const forced = (await mapRig({ forced: true, picker: { theme: { venueColors: { A: 'red' } } } })).last().state.theme;
    expect('venueColors' in forced).toBe(false);
  });

  it("under forced colours the theme is the system's colours, as the page resolves them", async () => {
    const r = await mapRig({ forced: true });
    const { theme } = r.last().state;
    expect([theme.text, theme.seatYours, theme.seatTaken]).toEqual([computed('CanvasText'), computed('Highlight'), computed('GrayText')]);
    expect(theme.seatYours).not.toBe(computed(defaultTheme.seatYours));
  });

  it("the theme's colours are handed to draw as the page resolves them", async () => {
    const r = await mapRig({ picker: { theme: { background: 'white', seatYours: 'hsl(120 100% 25%)', categoryColors: { A: 'red' } } } });
    const { theme, categoryColors } = r.last().state;
    expect(theme.background).toBe('rgb(255, 255, 255)');
    expect(theme.seatYours).toBe('rgb(0, 128, 0)');
    expect(theme.categoryColors?.A).toBe('rgb(255, 0, 0)');
    expect(categoryColors.A).toBe('rgb(255, 0, 0)');
    expect(categoryColors.B).toBe(computed('#D29922'));
  });

  it("the theme's font is handed to draw as the page resolves it", async () => {
    const real = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element: Element, pseudo?: string | null) =>
      element instanceof HTMLElement && element.classList.contains('sp-probe') && element.style.fontFamily !== ''
        ? ({ color: real(element, pseudo).color, fontFamily: 'Resolved, serif' } as CSSStyleDeclaration)
        : real(element, pseudo),
    );
    const r = await mapRig({ picker: { theme: { font: 'Given, sans-serif' } } });
    expect(r.last().state.theme.font).toBe('Resolved, serif');
  });

  it('a font the page refuses is handed to draw as it was given, never as the family the probe inherits', async () => {
    const real = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element: Element, pseudo?: string | null) =>
      element instanceof HTMLElement && element.classList.contains('sp-probe') ? ({ color: real(element, pseudo).color, fontFamily: 'Inherited, serif' } as CSSStyleDeclaration) : real(element, pseudo),
    );
    const r = await mapRig({ picker: { theme: { font: 'bold 16px Georgia' } } });
    expect(r.last().state.theme.font).toBe('bold 16px Georgia');
  });

  it('the legend follows forced colours as they change', async () => {
    const r = await mapRig();
    const words = (): string[] => [...r.container.querySelectorAll('.sp-legend li')].map((item) => item.textContent?.trim() ?? '');
    expect(words().slice(-2)).toEqual(['Band A', 'Band B']);
    setMedia(FORCED, true);
    expect(words().slice(-1)).toEqual([text('seat.free')]);
    expect(words()).not.toContain('Band A');
    setMedia(FORCED, false);
    expect(words().slice(-2)).toEqual(['Band A', 'Band B']);
  });

  it('a new pixel ratio with no new size gives the canvas a backing store of that ratio', async () => {
    const r = await mapRig();
    expect(queryOf('(resolution: 1dppx)').listeners.size).toBe(1);
    vi.stubGlobal('devicePixelRatio', 2);
    setMedia('(resolution: 1dppx)', false);
    await r.frames(1);
    expect([r.canvas.width, r.canvas.height]).toEqual([824, 1830]);
    expect(r.last().state.dpr).toBe(2);
    expect(queryOf('(resolution: 1dppx)').listeners.size).toBe(0);
    expect(queryOf('(resolution: 2dppx)').listeners.size).toBe(1);
    r.unmount();
    expect(queryOf('(resolution: 2dppx)').listeners.size).toBe(0);
  });
});

describe('unmounting', () => {
  it('unmount removes the observers and listeners', async () => {
    const r = await mapRig();
    const observer = r.observer();
    expect(queryOf(FORCED).listeners.size).toBeGreaterThan(0);
    expect(Object.keys(r.state().taken).sort()).toEqual(['S1', 'S2']);
    const cancel = vi.spyOn(globalThis, 'cancelAnimationFrame');
    // A frame is asked for, and not run yet, when it goes.
    pointer(r.canvas, 'pointerdown', 1, 100, 100);
    pointer(r.canvas, 'pointermove', 1, 140, 100);
    r.unmount();
    expect(observer.disconnected).toBe(true);
    expect(cancel).toHaveBeenCalled();
    expect(queryOf(FORCED).listeners.size).toBe(0);
    expect(queryOf('(resolution: 1dppx)').listeners.size).toBe(0);
    expect(r.container.childElementCount).toBe(0);
    // What the map opened, it closed.
    expect(Object.keys(r.state().taken)).toEqual([]);
    const count = r.draws().length;
    const toggle = vi.spyOn(r.store, 'toggleSeat');
    await r.frames(2);
    pointer(r.canvas, 'pointerup', 1, 140, 100);
    pointer(r.canvas, 'pointerdown', 1, 100, 100);
    pointer(r.canvas, 'pointerup', 1, 100, 100);
    const wheel = new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true });
    r.canvas.dispatchEvent(wheel);
    // Nothing listens for the wheel any more: it is left to the page.
    expect(wheel.defaultPrevented).toBe(false);
    setMedia(FORCED, true);
    observer.size(300, 300);
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    await r.frames(2);
    expect(r.draws().length).toBe(count);
    expect(toggle.mock.calls).toEqual([['S1-B-3']]);
  });
});

describe('the touch rule, the focus and the highlight', () => {
  /** A point of the canvas, at least 40 px from its edges, with no seat, place or standing area under it: the ground. */
  function groundOf(r: MapRig): [number, number] {
    const { level, viewport, state } = r.last();
    for (let y = 120; y < viewport.height - 40; y += 8) {
      for (let x = 40; x < viewport.width - 40; x += 8) {
        if (seatAt(level, viewport, x, y, { taken: state.taken }, undefined, state.seatRadius) !== null || sectionAt(level, viewport, x, y) !== null) continue;
        const [cx, cy] = under(viewport, x, y);
        if (level.areas.some((area) => cx >= (area.bounds[0] as number) && cx <= (area.bounds[2] as number) && cy >= (area.bounds[1] as number) && cy <= (area.bounds[3] as number))) continue;
        return [x, y];
      }
    }
    throw new Error('no ground on the canvas');
  }

  it('a coarse tap at a 28 px pitch zooms about the tap to a 44 px pitch over 250 ms and sends no hold call', async () => {
    const r = await mapRig({ reduced: false });
    const stalls = placeOf(r.last().level, 'S1');
    const pitch = (): number => stalls.pitch * r.last().viewport.scale;
    // A phone's fit of theatre-50: about 28 px from seat to seat, where a mark is drawn and a finger is wider than it.
    expect(Math.round(pitch())).toBe(28);
    expect(lodOf(r.last(), 'S1')).toBe('seats');
    const toggle = vi.spyOn(r.store, 'toggleSeat');
    r.forget();
    const seat = seatOf(THEATRE, 'S1-B-3');
    const [x, y] = r.screen(seat.x, seat.y);
    const start = r.last().viewport;
    tapNow(r, x, y, 'touch');
    // The first frame begins the zoom; 240 ms later it is on its way, and at 256 ms it has landed.
    await r.frames(1);
    await r.frames(15);
    expect(pitch()).toBeGreaterThan(28);
    expect(pitch()).toBeLessThan(44);
    await r.frames(1);
    expect(pitch()).toBeCloseTo(44, 9);
    // About the tap: the point of the chart under the finger is under it still.
    const [ax, ay] = under(start, x, y);
    const [bx, by] = under(r.last().viewport, x, y);
    expect(Math.abs(ax - bx)).toBeLessThan(1e-6);
    expect(Math.abs(ay - by)).toBeLessThan(1e-6);
    await r.settle();
    expect(toggle).not.toHaveBeenCalled();
    expect(r.holdCalls()).toEqual([]);
    expect(r.state().hold).toBeNull();
    expect(r.state().focused).toBeNull();
    // A pen is a coarse pointer too; under reduced motion the zoom is a jump.
    const jump = await mapRig();
    const pen = vi.spyOn(jump.store, 'toggleSeat');
    await jump.tap(...jump.screen(seat.x, seat.y), 'pen');
    expect(placeOf(jump.last().level, 'S1').pitch * jump.last().viewport.scale).toBeCloseTo(44, 9);
    expect(pen).not.toHaveBeenCalled();
    // A mouse at 28 px holds as it always did.
    await jump.advance(400);
    const mouse = await mapRig();
    await mouse.tap(...mouse.screen(seat.x, seat.y), 'mouse');
    expect(ids(mouse.state().hold)).toEqual(['S1-B-3']);
  });

  it('a coarse tap on a free seat at 44 px with touchPreview focuses it and sends no hold call; a mouse click there holds', async () => {
    const r = await mapRig({ picker: { touchPreview: true } });
    const seat = seatOf(THEATRE, 'S1-B-3');
    // One tap of a finger takes the map to 44 px, and chooses nothing.
    await r.tap(...r.screen(seat.x, seat.y), 'touch');
    expect(placeOf(r.last().level, 'S1').pitch * r.last().viewport.scale).toBeCloseTo(44, 9);
    expect(r.state().focused).toBeNull();
    await r.advance(400);
    await r.frames(1);
    const toggle = vi.spyOn(r.store, 'toggleSeat');
    r.forget();
    await r.tap(...r.screen(seat.x, seat.y), 'touch');
    expect(r.state().focused).toBe('S1-B-3');
    expect(toggle).not.toHaveBeenCalled();
    expect(r.holdCalls()).toEqual([]);
    // Drawn with the focused mark, and said: in the status region and on the line.
    expect(r.last().state.focused).toBe('S1-B-3');
    const words = join(text('section.name', { name: 'Stalls' }), text('row.name', { name: 'B' }), text('seat.name', { name: '3' }), text('seat.free'));
    expect(r.said()).toEqual([words]);
    expect(r.line()).toBe(words);
    // A taken seat is focused too.
    r.service.takeAsOther(['S1-B-6']);
    await r.advance(2_000);
    await r.settle();
    await r.frames(2);
    const taken = seatOf(THEATRE, 'S1-B-6');
    await r.tap(...r.screen(taken.x, taken.y), 'touch');
    expect(r.state().focused).toBe('S1-B-6');
    expect(toggle).not.toHaveBeenCalled();
    expect(r.holdCalls()).toEqual([]);
    // A mouse click on the seat holds it, and the focus goes as the seat joins the hold.
    await r.tap(...r.screen(seat.x, seat.y), 'mouse');
    expect(toggle.mock.calls).toEqual([['S1-B-3']]);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    expect(r.state().focused).toBe('S1-B-6');
    // Without touchPreview, a finger at 44 px holds as a mouse does.
    const plain = await mapRig();
    await plain.tap(...plain.screen(seat.x, seat.y), 'touch');
    await plain.advance(400);
    await plain.frames(1);
    await plain.tap(...plain.screen(seat.x, seat.y), 'touch');
    expect(ids(plain.state().hold)).toEqual(['S1-B-3']);
    expect(plain.state().focused).toBeNull();
  });

  it('a coarse tap on the ground clears the focus', async () => {
    const r = await mapRig({ picker: { touchPreview: true } });
    const seat = seatOf(THEATRE, 'S1-B-3');
    await r.tap(...r.screen(seat.x, seat.y), 'touch');
    await r.advance(400);
    await r.frames(1);
    await r.tap(...r.screen(seat.x, seat.y), 'touch');
    expect(r.state().focused).toBe('S1-B-3');
    await r.advance(400);
    // The ground of the place between its seats, drawn 44 px apart: a mouse click leaves the focus, a finger takes it
    // away, and neither zooms.
    const { level, viewport, state } = r.last();
    let inside: [number, number] | undefined;
    for (let y = 60; y < viewport.height - 40 && inside === undefined; y += 4) {
      for (let x = 20; x < viewport.width - 20; x += 4) {
        if (sectionAt(level, viewport, x, y) !== 'S1') continue;
        if (seatAt(level, viewport, x, y, { taken: state.taken, lods: state.lods ?? {}, focused: state.focused ?? null }, undefined, state.seatRadius) !== null) continue;
        inside = [x, y];
        break;
      }
    }
    if (inside === undefined) throw new Error('no ground inside S1');
    await r.tap(...inside, 'mouse');
    expect(r.state().focused).toBe('S1-B-3');
    await r.tap(...inside, 'touch');
    expect(r.state().focused).toBeNull();
    expect(r.last().viewport).toEqual(viewport);
    r.store.focusSeat('S1-B-3');
    // Off every place: a mouse click leaves it, a finger takes it away.
    const ground = groundOf(r);
    await r.tap(...ground, 'mouse');
    expect(r.state().focused).toBe('S1-B-3');
    await r.tap(...ground, 'touch');
    expect(r.state().focused).toBeNull();
    expect(r.last().state.focused ?? null).toBeNull();
    expect(r.holdCalls().filter((call) => ['createHold', 'changeHold'].includes(call.method))).toEqual([]);
  });

  it('with touchPreview, a second coarse tap on the focused seat takes the focus away and holds nothing; a tap on another seat focuses that one', async () => {
    const r = await mapRig({ picker: { touchPreview: true } });
    const seat = seatOf(THEATRE, 'S1-B-3');
    const other = seatOf(THEATRE, 'S1-B-6');
    // One tap of a finger takes the map to 44 px.
    await r.tap(...r.screen(seat.x, seat.y), 'touch');
    await r.advance(400);
    await r.frames(1);
    const toggle = vi.spyOn(r.store, 'toggleSeat');
    r.forget();
    await r.tap(...r.screen(seat.x, seat.y), 'touch');
    expect(r.state().focused).toBe('S1-B-3');
    expect(r.last().state.focused).toBe('S1-B-3');
    // The same seat again, 300 ms or more after the tap that gave the focus (one sooner is a double tap's second): the
    // focus goes, once, and nothing else is published for the tap.
    await r.advance(TAP_MS);
    const fired: (string | null | undefined)[] = [];
    const stop = r.store.subscribe(() => fired.push(r.store.getState().focused));
    await r.tap(...r.screen(seat.x, seat.y), 'touch');
    stop();
    expect(fired).toEqual([null]);
    expect(r.state().focused).toBeNull();
    expect(r.last().state.focused ?? null).toBeNull();
    expect(toggle).not.toHaveBeenCalled();
    expect(r.holdCalls()).toEqual([]);
    expect(r.state().hold).toBeNull();
    expect(r.state().confirmation).toBeNull();
    // A third tap focuses it again, and a pen, a coarse pointer too, takes it away again.
    await r.tap(...r.screen(seat.x, seat.y), 'touch');
    expect(r.state().focused).toBe('S1-B-3');
    await r.advance(TAP_MS);
    await r.tap(...r.screen(seat.x, seat.y), 'pen');
    expect(r.state().focused).toBeNull();
    // A tap on another seat after the first focuses the other, and a second tap on it takes the focus away.
    await r.tap(...r.screen(seat.x, seat.y), 'touch');
    expect(r.state().focused).toBe('S1-B-3');
    await r.tap(...r.screen(other.x, other.y), 'touch');
    expect(r.state().focused).toBe('S1-B-6');
    await r.advance(TAP_MS);
    await r.tap(...r.screen(other.x, other.y), 'touch');
    expect(r.state().focused).toBeNull();
    expect(toggle).not.toHaveBeenCalled();
    expect(r.holdCalls()).toEqual([]);
    expect(r.state().hold).toBeNull();
  });

  it("once the focus leaves the seat the line named (a second tap, a tap on the ground, the host's focusSeat(null)), the line and the status region no longer show its words: they show the line's resting text", async () => {
    const r = await mapRig({ picker: { touchPreview: true } });
    const seat = seatOf(THEATRE, 'S1-B-3');
    const seatWords = join(text('section.name', { name: 'Stalls' }), text('row.name', { name: 'B' }), text('seat.name', { name: '3' }), text('seat.free'));
    /** What the line rests on: the place in the middle of the map, at the dots and seats levels, with what is free in it. */
    const resting = (): string => {
      const { level, viewport } = r.last();
      const middle = sectionAt(level, viewport, viewport.width / 2, viewport.height / 2);
      if (middle === null) return '';
      const counts = r.state().free[middle] ?? {};
      const free = Object.keys(counts).flatMap((category) => [r.state().categories[category]?.name ?? '', text('section.free', { count: counts[category] ?? 0 })]);
      return join(text('section.name', { name: middle === 'S1' ? 'Stalls' : 'Circle' }), ...free);
    };
    const focusIt = async (): Promise<void> => {
      await r.tap(...r.screen(seat.x, seat.y), 'touch');
      expect(r.state().focused).toBe('S1-B-3');
      expect(r.line()).toBe(seatWords);
      expect(r.said()).toEqual([seatWords]);
      await r.advance(TAP_MS);
    };
    // One tap of a finger takes the map to 44 px; the next focuses the seat, and its words are on the line and said.
    await r.tap(...r.screen(seat.x, seat.y), 'touch');
    await r.advance(400);
    await r.frames(1);
    await focusIt();
    const rest = resting();
    expect(rest).not.toBe('');
    // A second tap takes the focus away: the line rests, and the status region says what it shows, not the seat.
    await r.tap(...r.screen(seat.x, seat.y), 'touch');
    expect(r.state().focused).toBeNull();
    expect(r.line()).toBe(rest);
    expect(r.said()).toEqual([rest]);
    // A tap of a finger off every place.
    await focusIt();
    await r.tap(...groundOf(r), 'touch');
    expect(r.state().focused).toBeNull();
    expect(r.line()).toBe(rest);
    expect(r.said()).toEqual([rest]);
    // The host takes the focus away (its preview closed by the Escape key, say).
    await focusIt();
    r.store.focusSeat(null);
    expect(r.line()).toBe(rest);
    expect(r.said()).toEqual([rest]);
    expect(r.holdCalls().filter((call) => ['createHold', 'changeHold'].includes(call.method))).toEqual([]);
    // A focus the host gives and takes away, of a seat the line does not name, leaves the line and the region alone: here
    // the words of a seat a mouse has just held.
    const held = seatOf(THEATRE, 'S1-B-5');
    await r.tap(...r.screen(held.x, held.y), 'mouse');
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-B-5']);
    const heldWords = join(text('section.name', { name: 'Stalls' }), text('row.name', { name: 'B' }), text('seat.name', { name: '5' }), text('seat.yours'));
    expect(r.line()).toBe(heldWords);
    expect(r.said()).toEqual([heldWords]);
    r.store.focusSeat('S1-B-6');
    r.store.focusSeat(null);
    expect(r.line()).toBe(heldWords);
    expect(r.said()).toEqual([heldWords]);
  });

  it("where the store takes the focus because the focused seat joined the hold, the line names the seat as the buyer's, as the status region says it; a seat held before, given the focus and tapped again, rests the line as any seat does", async () => {
    let act: (run: () => void, seatId?: string) => void = () => {};
    const r = await mapRig({
      mount: (into, store, made) => {
        const mounted = mountMap(into, store, { adapter: made.window, touchPreview: true });
        act = mounted.act;
        return mounted.unmount;
      },
    });
    const words = (label: string, status: 'seat.free' | 'seat.yours'): string => join(text('section.name', { name: 'Stalls' }), text('row.name', { name: 'B' }), text('seat.name', { name: label }), text(status));
    const focusIt = async (seat: { x: number; y: number }, line: string): Promise<void> => {
      await r.tap(...r.screen(seat.x, seat.y), 'touch');
      expect(r.line()).toBe(line);
      expect(r.said()).toEqual([line]);
      await r.advance(TAP_MS);
    };
    const third = seatOf(THEATRE, 'S1-B-3');
    const fourth = seatOf(THEATRE, 'S1-B-4');
    // One tap of a finger takes the map to 44 px; the next focuses the seat, as a phone previews it.
    await r.tap(...r.screen(third.x, third.y), 'touch');
    await r.advance(400);
    await r.frames(1);
    await focusIt(third, words('3', 'seat.free'));
    expect(r.state().focused).toBe('S1-B-3');
    // Held by a click of a mouse: the store takes the focus, and the line and the region both say the seat is the buyer's.
    await r.tap(...r.screen(third.x, third.y), 'mouse');
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    expect(r.state().focused).toBeNull();
    expect(r.said()).toEqual([words('3', 'seat.yours')]);
    expect(r.line()).toBe(words('3', 'seat.yours'));
    // Held by the act a host's Add seat takes (the handle's toggleSeat), the line still naming the seat the tap focused.
    await focusIt(fourth, words('4', 'seat.free'));
    expect(r.state().focused).toBe('S1-B-4');
    act(() => r.store.toggleSeat('S1-B-4'), 'S1-B-4');
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-B-3', 'S1-B-4']);
    expect(r.state().focused).toBeNull();
    expect(r.said()).toEqual([words('4', 'seat.yours')]);
    expect(r.line()).toBe(words('4', 'seat.yours'));
    // A seat held before keeps a focus it is given; a second tap takes it away, and the line rests on the place in the
    // middle of the map, the region saying the same, as for a free seat.
    await focusIt(third, words('3', 'seat.yours'));
    expect(r.state().focused).toBe('S1-B-3');
    await r.tap(...r.screen(third.x, third.y), 'touch');
    expect(r.state().focused).toBeNull();
    const { level, viewport } = r.last();
    const middle = sectionAt(level, viewport, viewport.width / 2, viewport.height / 2);
    expect(middle).not.toBeNull();
    expect(r.line()).not.toBe(words('3', 'seat.yours'));
    expect(r.line().startsWith(text('section.name', { name: middle === 'S1' ? 'Stalls' : 'Circle' }))).toBe(true);
    expect(r.said()).toEqual([r.line()]);
  });

  it('with touchPreview, a coarse tap on the focused seat within 300 ms of the tap that focused it keeps the focus, as the second tap of a double tap; from 300 ms on it takes the focus away', async () => {
    const r = await mapRig({ picker: { touchPreview: true } });
    const seat = seatOf(THEATRE, 'S1-B-3');
    const other = seatOf(THEATRE, 'S1-B-6');
    // One tap of a finger takes the map to 44 px.
    await r.tap(...r.screen(seat.x, seat.y), 'touch');
    await r.advance(400);
    await r.frames(1);
    const toggle = vi.spyOn(r.store, 'toggleSeat');
    r.forget();
    const [x, y] = r.screen(seat.x, seat.y);
    const [ox, oy] = r.screen(other.x, other.y);
    const touch = (pointerType = 'touch', at: readonly [number, number] = [x, y]): void => {
      pointer(r.canvas, 'pointerdown', 1, at[0], at[1], pointerType);
      pointer(r.canvas, 'pointerup', 1, at[0], at[1], pointerType);
    };
    // The focus each time it changes.
    const focuses: (string | null)[] = [];
    let was = r.state().focused ?? null;
    const stop = r.store.subscribe(() => {
      const now = r.store.getState().focused ?? null;
      if (now !== was) focuses.push(now);
      was = now;
    });
    // A double tap, its taps 60 ms apart: the first focuses the seat, and the second keeps the focus.
    touch();
    await r.advance(60);
    touch();
    await r.settle();
    expect(focuses).toEqual(['S1-B-3']);
    expect(r.state().focused).toBe('S1-B-3');
    // Until 300 ms after the tap that gave the focus, a tap on the seat keeps it, a pen's too; from 300 ms it takes it away.
    await r.advance(239);
    touch('pen');
    await r.settle();
    expect(r.state().focused).toBe('S1-B-3');
    await r.advance(1);
    touch();
    await r.settle();
    expect(focuses).toEqual(['S1-B-3', null]);
    // Two taps 400 ms apart: the first focuses the seat, the second takes the focus away.
    touch();
    await r.advance(400);
    touch();
    await r.settle();
    expect(focuses).toEqual(['S1-B-3', null, 'S1-B-3', null]);
    // The window runs from the map's own tap that gave the focus, on that seat: a seat the host focused since loses it
    // to a tap at once.
    touch();
    r.store.focusSeat('S1-B-6');
    await r.advance(60);
    touch('touch', [ox, oy]);
    await r.settle();
    stop();
    expect(focuses).toEqual(['S1-B-3', null, 'S1-B-3', null, 'S1-B-3', 'S1-B-6', null]);
    await r.frames(2);
    expect(r.last().state.focused ?? null).toBeNull();
    // None of the taps chose a seat or asked a question.
    expect(toggle).not.toHaveBeenCalled();
    expect(r.holdCalls()).toEqual([]);
    expect(r.state().hold).toBeNull();
    expect(r.state().confirmation).toBeNull();
  });

  it('a click of a mouse on the focused seat still chooses it; without touchPreview a coarse tap on the focused seat still chooses it', async () => {
    const r = await mapRig({ picker: { touchPreview: true } });
    const seat = seatOf(THEATRE, 'S1-B-3');
    await r.tap(...r.screen(seat.x, seat.y), 'touch');
    await r.advance(400);
    await r.frames(1);
    await r.tap(...r.screen(seat.x, seat.y), 'touch');
    expect(r.state().focused).toBe('S1-B-3');
    const toggle = vi.spyOn(r.store, 'toggleSeat');
    await r.tap(...r.screen(seat.x, seat.y), 'mouse');
    expect(toggle.mock.calls).toEqual([['S1-B-3']]);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    // The focus goes as the seat joins the hold, as before.
    expect(r.state().focused).toBeNull();
    // Without touchPreview, a finger at 44 px on the seat the host focused chooses it, as before.
    const plain = await mapRig();
    await plain.tap(...plain.screen(seat.x, seat.y), 'touch');
    await plain.advance(400);
    await plain.frames(1);
    plain.store.focusSeat('S1-B-3');
    expect(plain.state().focused).toBe('S1-B-3');
    const plainToggle = vi.spyOn(plain.store, 'toggleSeat');
    await plain.tap(...plain.screen(seat.x, seat.y), 'touch');
    expect(plainToggle.mock.calls).toEqual([['S1-B-3']]);
    expect(ids(plain.state().hold)).toEqual(['S1-B-3']);
    expect(plain.state().focused).toBeNull();
  });

  it('a second coarse tap on a focused wheelchair space takes the focus away and asks neither the buyer nor the host', async () => {
    const gate = vi.fn<() => Promise<boolean>>(() => Promise.resolve(true));
    const r = await mapRig({ picker: { touchPreview: true, confirmAccessibleRequest: gate } });
    const space = seatOf(THEATRE, 'S1-A-1');
    await r.tap(...r.screen(space.x, space.y), 'touch');
    await r.advance(400);
    await r.frames(1);
    const toggle = vi.spyOn(r.store, 'toggleSeat');
    r.forget();
    await r.tap(...r.screen(space.x, space.y), 'touch');
    expect(r.state().focused).toBe('S1-A-1');
    await r.advance(TAP_MS);
    await r.tap(...r.screen(space.x, space.y), 'touch');
    expect(r.state().focused).toBeNull();
    expect(r.state().confirmation).toBeNull();
    expect(r.state().awaitingHost).toBeNull();
    expect(gate).not.toHaveBeenCalled();
    expect(toggle).not.toHaveBeenCalled();
    expect(r.holdCalls()).toEqual([]);
    expect(r.state().hold).toBeNull();
    // The buyer's question was never shown.
    const question = r.container.querySelector<HTMLElement>('.sp-question');
    expect(question).not.toBeNull();
    expect(question?.hidden).toBe(true);
  });

  it("the highlight's change runs 160 ms, and at once under reduced motion", async () => {
    const r = await mapRig({ reduced: false });
    expect(r.last().state.highlight ?? null).toBeNull();
    r.store.setHighlight('A');
    await r.frames(1);
    expect(r.last().state.highlight).toEqual({ category: 'A', strength: 0 });
    await r.frames(5);
    expect(r.last().state.highlight?.category).toBe('A');
    expect(r.last().state.highlight?.strength).toBeCloseTo(0.5, 9);
    await r.frames(5);
    expect(r.last().state.highlight).toEqual({ category: 'A', strength: 1 });
    // Cleared: back to none over as long.
    r.store.setHighlight(null);
    await r.frames(1);
    expect(r.last().state.highlight).toEqual({ category: 'A', strength: 1 });
    await r.frames(5);
    expect(r.last().state.highlight?.strength).toBeCloseTo(0.5, 9);
    await r.frames(5);
    expect(r.last().state.highlight ?? null).toBeNull();
    // Under reduced motion: at once, either way.
    const jump = await mapRig();
    jump.store.setHighlight('B');
    await jump.frames(1);
    expect(jump.last().state.highlight).toEqual({ category: 'B', strength: 1 });
    jump.store.setHighlight(null);
    await jump.frames(1);
    expect(jump.last().state.highlight ?? null).toBeNull();
  });

  it('a click reaches the focused seat as far as its larger mark is drawn, and another seat only as far as its own', async () => {
    // Zoomed in to the most, 64 px from seat to seat, where the focused mark's reach, 6% more, passes 22 px.
    const r = await mapRig();
    for (let turns = 0; turns < 60; turns += 1) r.canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -200, clientX: 206, clientY: 400, bubbles: true, cancelable: true }));
    await r.frames(2);
    const { level, viewport, state } = r.last();
    const radius = detailOf(placeOf(level, 'S1'), viewport.scale, state.taken, state.lods, state.seatRadius).radius;
    const [near, far] = [Math.max(22, 1.22 * radius), Math.max(22, 1.06 * 1.22 * radius)];
    expect(far - near).toBeGreaterThan(1);
    // A free seat on the canvas, and a point beside it between the two reaches, with no other seat within the near one.
    const block = placeOf(level, 'S1').seats as NonNullable<ModelSection['seats']>;
    const onCanvas = (index: number): [number, number] => r.screen(block.x[index] as number, block.y[index] as number);
    const away = (near + far) / 2;
    let target: { id: string; at: [number, number] } | undefined;
    for (let index = 0; index < block.count && target === undefined; index += 1) {
      const [sx, sy] = onCanvas(index);
      for (const [dx, dy] of [[away, 0], [-away, 0], [0, away], [0, -away]] as const) {
        const [px, py] = [sx + dx, sy + dy];
        if (px < 10 || py < 60 || px > 400 || py > 900) continue;
        let others = Infinity;
        for (let other = 0; other < block.count; other += 1) if (other !== index) others = Math.min(others, Math.hypot(onCanvas(other)[0] - px, onCanvas(other)[1] - py));
        if (others > near + 1) {
          target = { id: block.ids[index] as string, at: [px, py] };
          break;
        }
      }
    }
    if (target === undefined) throw new Error('no seat stands alone at that reach');
    const toggle = vi.spyOn(r.store, 'toggleSeat');
    await r.tap(...target.at);
    expect(toggle).not.toHaveBeenCalled();
    r.store.focusSeat(target.id);
    await r.frames(1);
    expect(r.last().state.focused).toBe(target.id);
    await r.tap(...target.at);
    expect(toggle.mock.calls).toEqual([[target.id]]);
  });

  it('a mouse over a free seat hands the draw its hover, and leaving the map or a finger takes it away', async () => {
    const r = await mapRig({ width: 1200, height: 800 });
    const seat = seatOf(THEATRE, 'S1-B-3');
    const [x, y] = r.screen(seat.x, seat.y);
    const move = (pointerType: string, type = 'pointermove'): void => {
      r.canvas.dispatchEvent(new PointerEvent(type, { pointerId: 9, pointerType, button: -1, buttons: 0, clientX: x, clientY: y, bubbles: true }));
    };
    move('mouse');
    await r.frames(1);
    expect(r.last().state.hover).toBe('S1-B-3');
    move('mouse', 'pointerleave');
    await r.frames(1);
    expect(r.last().state.hover ?? null).toBeNull();
    move('touch');
    await r.frames(1);
    expect(r.last().state.hover ?? null).toBeNull();
    expect(r.holdCalls()).toEqual([]);
  });

  it('a tap or a click off every place and standing area moves nothing where the whole of a large venue is drawn; a finger takes the focus away', async () => {
    const seatId = ARENA.levels[0]?.sections?.find((section) => section.id === 'S101')?.rows[0]?.seats[0]?.id;
    if (seatId === undefined) throw new Error('no seat in S101');
    // A phone's fit for a finger, a desktop's for a mouse: seats less than 2 px apart, far below both pitches.
    for (const [pointerType, width, height] of [
      ['touch', 412, 915],
      ['mouse', 1280, 800],
    ] as const) {
      const r = await mapRig({ chart: ARENA, width, height, picker: { touchPreview: true } });
      r.store.openSection('S101');
      await r.settle();
      r.store.focusSeat(seatId);
      expect(r.state().focused).toBe(seatId);
      await r.frames(1);
      const before = r.last().viewport;
      expect(placeOf(r.last().level, 'S101').pitch * before.scale).toBeLessThan(2);
      const ground = groundOf(r);
      await r.tap(...ground, pointerType);
      await r.advance(400);
      await r.frames(2);
      expect(r.last().viewport).toEqual(before);
      expect(r.state().focused).toBe(pointerType === 'touch' ? null : seatId);
      expect(r.holdCalls().filter((call) => ['createHold', 'changeHold'].includes(call.method))).toEqual([]);
    }
  });

  it("a finger reaches 44 px on a place whose seats stand closer than its level's pitch, and chooses there", async () => {
    // Seats 30 and 33.375 apart on a level whose pitch is 50: at the level's 64 px they are drawn 38.4 and 42.72 px apart.
    // And 44 / 33.375 * 33.375 is a hair below 44 in floating point.
    for (const spacing of [30, 33.375]) {
      const chart = structuredClone(THEATRE);
      for (const section of chart.levels[0]?.sections ?? []) {
        if (section.id !== 'S2') continue;
        for (const row of section.rows) row.seats.forEach((seat, index) => (seat.x = 150 + index * spacing));
      }
      const r = await mapRig({ chart });
      expect(r.last().level.pitch).toBe(50);
      expect(placeOf(r.last().level, 'S2').pitch).toBe(spacing);
      const seat = seatOf(chart, 'S2-D-5');
      const pitch = (): number => placeOf(r.last().level, 'S2').pitch * r.last().viewport.scale;
      expect(pitch()).toBeLessThan(44);
      await r.tap(...r.screen(seat.x, seat.y), 'touch');
      expect(pitch()).toBeGreaterThanOrEqual(44);
      expect(pitch()).toBeCloseTo(44, 9);
      expect(r.state().hold).toBeNull();
      await r.advance(400);
      await r.frames(1);
      await r.tap(...r.screen(seat.x, seat.y), 'touch');
      expect(ids(r.state().hold)).toEqual(['S2-D-5']);
    }
  });

  it("the most zoom passes 64 px at the level's pitch only where 64 px would draw a place's seats less than 44 px apart, then only as far as draws them 44 px apart, and never past 192 px", async () => {
    // On a level whose pitch is 50: seats 40 apart are drawn 51.2 px apart at 64 px, and the zoom stops at 64 px. Seats
    // 25 apart are drawn 32 px apart there: the zoom goes on until they are 44 px apart, the level's pitch 88 px. Seats
    // 0.5 apart would need a pitch of 4,400 px: the zoom stops at three times 64 px, and those seats are drawn 1.92 px
    // apart.
    for (const [spacing, levelPx, placePx] of [
      [40, 64, 51.2],
      [25, 88, 44],
      [0.5, 192, 1.92],
    ] as const) {
      const chart = structuredClone(THEATRE);
      for (const section of chart.levels[0]?.sections ?? []) {
        if (section.id !== 'S2') continue;
        for (const row of section.rows) row.seats.forEach((seat, index) => (seat.x = 150 + index * spacing));
      }
      const r = await mapRig({ chart });
      const { level } = r.last();
      expect(level.pitch).toBe(50);
      expect(placeOf(level, 'S2').pitch).toBe(spacing);
      for (let turns = 0; turns < 60; turns += 1) r.canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -200, clientX: 206, clientY: 400, bubbles: true, cancelable: true }));
      await r.frames(1);
      const { scale } = r.last().viewport;
      expect(level.pitch * scale, `level at spacing ${spacing}`).toBeCloseTo(levelPx, 9);
      expect(spacing * scale, `S2 at spacing ${spacing}`).toBeCloseTo(placePx, 9);
    }
  });

  it("a mouse chooses in a place whose seats stand closer than its level's only where the most zoom draws them 20 px apart; closer still, every click zooms and holds nothing", async () => {
    // On a level whose pitch is 50 the most zoom is a pitch of 192 px, where the first click on the place takes it. Seats
    // 2 and 5 apart are drawn 7.68 and 19.2 px apart there: below 20 px a click only zooms, and the zoom is already at
    // its most. Seats 5.25 apart are drawn 20.16 px apart there, and the next click holds.
    for (const [spacing, holds] of [
      [2, false],
      [5, false],
      [5.25, true],
    ] as const) {
      const chart = structuredClone(THEATRE);
      for (const section of chart.levels[0]?.sections ?? []) {
        if (section.id !== 'S2') continue;
        for (const row of section.rows) row.seats.forEach((seat, index) => (seat.x = 150 + index * spacing));
      }
      const r = await mapRig({ chart });
      expect(r.last().level.pitch).toBe(50);
      expect(placeOf(r.last().level, 'S2').pitch).toBe(spacing);
      r.store.openSection('S2');
      await r.settle();
      const seat = seatOf(chart, 'S2-D-5');
      const levelPx = (): number => r.last().level.pitch * r.last().viewport.scale;
      const placePx = (): number => placeOf(r.last().level, 'S2').pitch * r.last().viewport.scale;
      let clicks = 0;
      let before = { levelPx: 0, placePx: 0 };
      for (; clicks < 12 && r.state().hold === null; clicks += 1) {
        before = { levelPx: levelPx(), placePx: placePx() };
        await r.tap(...r.screen(seat.x, seat.y), 'mouse');
        await r.advance(400);
        await r.frames(2);
        await r.settle();
      }
      if (holds) {
        expect(ids(r.state().hold), `spacing ${spacing}`).toEqual(['S2-D-5']);
        // The click that held it came at the most zoom, where its seats were drawn 20 px apart or more.
        expect(clicks).toBe(2);
        expect(before.levelPx).toBeCloseTo(192, 9);
        expect(before.placePx).toBeGreaterThanOrEqual(20);
      } else {
        expect(clicks).toBe(12);
        expect(r.state().hold, `spacing ${spacing}`).toBeNull();
        expect(r.holdCalls().filter((call) => ['createHold', 'changeHold'].includes(call.method))).toEqual([]);
        expect(levelPx(), `level at spacing ${spacing}`).toBeCloseTo(192, 9);
        expect(placePx(), `S2 at spacing ${spacing}`).toBeCloseTo(spacing * (192 / 50), 9);
      }
    }
  });

  it('from one category to another, the highlight takes the first out over 80 ms and brings the next in over 80 ms, and at once under reduced motion', async () => {
    const r = await mapRig({ reduced: false });
    r.store.setHighlight('A');
    await r.frames(12);
    expect(r.last().state.highlight).toEqual({ category: 'A', strength: 1 });
    r.store.setHighlight('B');
    // 0, 48, 80, 128 and 160 ms after the first frame of the change.
    await r.frames(1);
    expect(r.last().state.highlight).toEqual({ category: 'A', strength: 1 });
    await r.frames(3);
    expect(r.last().state.highlight?.category).toBe('A');
    expect(r.last().state.highlight?.strength).toBeCloseTo(0.4, 9);
    await r.frames(2);
    expect(r.last().state.highlight).toEqual({ category: 'B', strength: 0 });
    await r.frames(3);
    expect(r.last().state.highlight?.category).toBe('B');
    expect(r.last().state.highlight?.strength).toBeCloseTo(0.6, 9);
    await r.frames(2);
    expect(r.last().state.highlight).toEqual({ category: 'B', strength: 1 });
    // Under reduced motion: at once.
    const jump = await mapRig();
    jump.store.setHighlight('A');
    await jump.frames(1);
    jump.store.setHighlight('B');
    await jump.frames(1);
    expect(jump.last().state.highlight).toEqual({ category: 'B', strength: 1 });
  });
});
