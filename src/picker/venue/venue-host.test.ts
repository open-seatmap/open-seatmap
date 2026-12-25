// @vitest-environment jsdom
// The 3D view of the venue inside a picker: its segment in the switch, the
// one view a picker mounts, in the 3D view's frame or in a host's panel, the
// policy of a tap in it, how it follows the hold, its failure and its end.
// The module is a stand-in whose view records every call made of it and can
// tap, fail and draw its first frame when a test says so. The page is given
// a 2D context (a recording one) and a WebGL2 context the probe asks for and
// gives back.

import { readFileSync } from 'node:fs';
import { URL as NodeUrl } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMockService, type MockService } from '../../mock/index';
import type { SeatingAdapter } from '../adapter';
import type { CameraPreset, PickerState, PickerStore, Venue3dModule, VenueFailureCode, VenueInsets, VenueView, VenueViewOptions } from '../api';
import { TAP_MS } from '../canvas/gestures';
import { RecordingContext } from '../canvas/recording-context';
import { seatStates } from '../canvas/seat-states';
import { createPicker, type AccessibleRequest, type Picker, type PickerOptions, type PickerView } from '../index';
import { BALCONY, FRESH, T0, THEATRE, deferred, flagged, fresh, heldBack, ids, ok, override } from '../rig.test';
import { formatString, type StringKey } from '../strings';
import type { Chart } from '../../format/index';

const made: Picker[] = [];
const realGetContext = HTMLCanvasElement.prototype.getContext;
/** Every store a picker of this file made, the newest last: the 3D module is handed none of them, and a test that stops and starts one reaches it here. */
const stores = vi.hoisted((): PickerStore[] => []);

vi.mock('../store', async (importOriginal) => {
  const real = await importOriginal<typeof import('../store')>();
  return {
    ...real,
    createPickerStore: (options: PickerOptions): PickerStore => {
      const store = real.createPickerStore(options);
      stores.push(store);
      return store;
    },
  };
});

afterEach(() => {
  for (const picker of made.splice(0)) picker.destroy();
  stores.splice(0);
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  Reflect.deleteProperty(HTMLCanvasElement.prototype, 'clientWidth');
  Reflect.deleteProperty(HTMLCanvasElement.prototype, 'clientHeight');
  document.body.replaceChildren();
  HTMLCanvasElement.prototype.getContext = realGetContext;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** A page that draws: a recording 2D context, and a WebGL2 context the probe of the 3D view asks for and gives back. */
function drawable(webgl2 = true): void {
  HTMLCanvasElement.prototype.getContext = function getContext(kind: string) {
    if (kind === '2d') return new RecordingContext();
    if (kind === 'webgl2' && webgl2) return { getParameter: () => 16384, getExtension: () => ({ loseContext: () => undefined }) };
    return null;
  } as unknown as typeof realGetContext;
  vi.stubGlobal('CanvasRenderingContext2D', function CanvasRenderingContext2D() {});
}

const text = (key: StringKey, vars?: Record<string, string | number>): string => formatString(undefined, key, vars);
const join = (...parts: string[]): string => parts.join(text('text.separator'));
const last = <T>(list: readonly T[]): T | undefined => list[list.length - 1];

interface Placement {
  preset: CameraPreset;
  picking: boolean;
  insets: VenueInsets;
}

/** A view of the stand-in module: what it was handed, and every call made of it. */
interface FakeView extends VenueView {
  readonly options: VenueViewOptions;
  readonly store: Pick<PickerStore, 'openSection' | 'closeSection'>;
  readonly placements: Placement[];
  /** Where the camera went: each flight, or cut, to the whole venue or to the view from a seat. */
  readonly shows: string[][];
  /** Every `show()` the host asked for, whether or not the camera went. */
  readonly asks: string[][];
  readonly zooms: [string, number][];
  readonly calls: string[];
  updates: number;
  /** What the last `update()` handed the view: the state and the buyer's seats it draws its chairs from. */
  handed: [PickerState, ReadonlySet<string>] | undefined;
  active: boolean | undefined;
  disposed: number;
  /** A tap on a seat, as the view reports one. */
  tap(seatId: string, pointerType: string, pitchPx: number): void;
  /** A tap on no seat and no standing area, as the view reports one. */
  ground(pointerType: string): void;
  fail(code: Exclude<VenueFailureCode, 'LOAD_FAILED'>): void;
  /** The first frame is drawn. */
  ready(): void;
  /** The buyer moves the camera from the fit of the whole venue. */
  move(): void;
}

interface Fake {
  loads: number;
  mounts: number;
  disposes: number;
  views: FakeView[];
  readonly view: FakeView;
  module: Venue3dModule;
  load: () => Promise<Venue3dModule>;
}

/** The seats a view builds from a state: those of the sections the store has read. */
const builtFrom = (state: PickerState): Set<string> => new Set(Object.values(state.sections).flatMap((section) => (section === undefined ? [] : section.rows.flatMap((row) => row.seats.map((seat) => seat.id)))));

/**
 * The stand-in module. Its view flies wherever it is asked, at once, and says so each time; with `defer`, it behaves
 * as the real one does with a seat it has not built: it builds the seats of the sections read, on a later turn; a seat
 * asked for before it is built is kept and flown to once a build has it, the latest ask winning; it tells its camera
 * only when the camera's mode changes, the first build's included, which shows the whole venue where the seat asked
 * for is not built yet.
 */
function fakeModule(defer = false): Fake {
  const module: Venue3dModule = {
    mountVenueView(host, store, options) {
      fake.mounts += 1;
      const element = document.createElement('div');
      element.className = 'sp-venue-view';
      element.tabIndex = 0;
      element.append(document.createElement('canvas'));
      host.append(element);
      let mode: 'overview' | 'seat' = 'overview';
      let at: string | undefined;
      let moved = false;
      let told = '';
      let built: Set<string> | null = null;
      let wanted: ['overview' | 'seat', string | undefined] | null = null;
      let latest: PickerState | undefined;
      let building = false;
      let ended = false;
      const tell = (): void => {
        if (told === `${mode} ${String(moved)}`) return;
        told = `${mode} ${String(moved)}`;
        options.onCamera({ mode, moved });
      };
      const go = (to: 'overview' | 'seat', seatId: string | undefined): void => {
        mode = to;
        at = seatId;
        view.shows.push(seatId === undefined ? [to] : [to, seatId]);
      };
      const ask = (to: 'overview' | 'seat', seatId: string | undefined): void => {
        wanted = null;
        if (built !== null && mode === to && (to === 'overview' || at === seatId)) return;
        if (built === null || (to === 'seat' && (seatId === undefined || !built.has(seatId)))) {
          wanted = [to, seatId];
          return;
        }
        go(to, seatId);
        tell();
      };
      const build = (): void => {
        building = false;
        if (ended || latest === undefined) return;
        const first = built === null;
        built = builtFrom(latest);
        if (first) {
          const seat = wanted !== null && wanted[0] === 'seat' && wanted[1] !== undefined && built.has(wanted[1]) ? wanted[1] : undefined;
          if (seat !== undefined) {
            wanted = null;
            go('seat', seat);
          }
          tell();
        }
        if (wanted !== null) ask(...wanted);
      };
      const view: FakeView = {
        element,
        options,
        store,
        placements: [],
        shows: [],
        asks: [],
        zooms: [],
        calls: [],
        updates: 0,
        handed: undefined,
        active: undefined,
        disposed: 0,
        update: (state, held) => {
          view.updates += 1;
          view.handed = [state, held];
          if (!defer) return;
          latest = state;
          const had = built;
          if (building || (had !== null && [...builtFrom(state)].every((seatId) => had.has(seatId)))) return;
          building = true;
          setTimeout(build, 0);
        },
        setPlacement: (placement) => {
          view.placements.push(placement);
        },
        show: (to, seatId) => {
          view.asks.push(seatId === undefined ? [to] : [to, seatId]);
          if (defer) return ask(to, seatId);
          mode = to;
          view.shows.push(seatId === undefined ? [to] : [to, seatId]);
          options.onCamera({ mode: to, moved: false });
        },
        zoom: (direction) => {
          view.calls.push(`zoom ${direction}`);
        },
        refit: () => {
          view.calls.push('refit');
          if (!defer) return options.onCamera({ mode, moved: false });
          moved = false;
          go('overview', undefined);
          tell();
        },
        zoomToPitch: (seatId, pitchPx) => {
          view.zooms.push([seatId, pitchPx]);
        },
        project: () => null,
        inspect: () => ({ mode, fovDeg: 50, yaw: 0, pitch: 0, frames: 0, drawCalls: 0, triangles: 0, tier: options.tier }),
        setActive: (active) => {
          view.active = active;
        },
        resize: () => undefined,
        dispose: () => {
          ended = true;
          view.disposed += 1;
          fake.disposes += 1;
          element.remove();
        },
        tap: (seatId, pointerType, pitchPx) => options.onSeatTap(seatId, pointerType, pitchPx),
        ground: (pointerType) => options.onGroundTap(pointerType),
        fail: (code) => options.onFailure(code),
        ready: () => options.onReady(),
        move: () => {
          if (!defer) return options.onCamera({ mode, moved: true });
          moved = true;
          tell();
        },
      };
      fake.views.push(view);
      return view;
    },
  };
  const fake: Fake = {
    loads: 0,
    mounts: 0,
    disposes: 0,
    views: [],
    get view(): FakeView {
      const view = last(fake.views);
      if (view === undefined) throw new Error('no view was mounted');
      return view;
    },
    module,
    load: () => {
      fake.loads += 1;
      return Promise.resolve(module);
    },
  };
  return fake;
}

interface Page {
  service: MockService;
  container: HTMLElement;
  picker: Picker;
  advance: (ms?: number) => Promise<void>;
}

async function page(options: Partial<PickerOptions> = {}, chart: Chart = THEATRE, split = false, adapt: (inner: SeatingAdapter) => SeatingAdapter = (inner) => inner): Promise<Page> {
  vi.useFakeTimers({ now: T0 });
  const service = createMockService({ chart, now: () => Date.now(), lifetimesMs: FRESH, split });
  const container = document.createElement('div');
  document.body.append(container);
  const picker = createPicker(container, { adapter: adapt(service.adapter('buyer-1')), ...options });
  made.push(picker);
  const advance = async (ms = 0): Promise<void> => {
    await vi.advanceTimersByTimeAsync(ms);
  };
  await advance();
  await advance();
  return { service, container, picker, advance };
}

/** What the 3D view's key lists, an item each. */
const keyItems = (root: ParentNode): string[] => [...root.querySelectorAll('.sp-venue-foot .sp-legend li')].map((item) => item.textContent ?? '');

/** The 3D view's keys while its view opens theatre-50's circle, S2, whose seat S2-D-5 is taken, and closes it again, `times` times. */
async function circleCycles(p: Page, fake: Fake, times: number): Promise<string[][]> {
  const keys: string[][] = [];
  for (let k = 0; k < times; k += 1) {
    fake.view.store.openSection('S2');
    await p.advance(1000);
    expect(p.picker.getState().taken.S2?.has('S2-D-5')).toBe(true);
    keys.push(keyItems(p.container));
    fake.view.store.closeSection('S2');
    await p.advance(1000);
    expect(p.picker.getState().taken.S2).toBeUndefined();
    keys.push(keyItems(p.container));
  }
  return keys;
}

/** The buttons of the switch, in its order, and their words. */
const switchOf = (container: HTMLElement): HTMLButtonElement[] => [...container.querySelectorAll<HTMLButtonElement>('.sp-views > button')];
const labels = (container: HTMLElement): string[] => switchOf(container).map((button) => button.textContent ?? '');
const button = (container: HTMLElement, words: string): HTMLButtonElement => {
  const found = switchOf(container).find((one) => one.textContent === words);
  if (found === undefined) throw new Error(`no ${words} in the switch`);
  return found;
};
/** What the status region of the 3D view says beside the store's message, a line each. */
const saidIn3d = (container: HTMLElement): string[] => [...container.querySelectorAll('.sp-venue-mode [role="status"] .sp-said > *')].map((line) => line.textContent ?? '');
const creates = (service: MockService): unknown[] => service.calls.filter((call) => call.method === 'createHold');
const writes = (service: MockService): unknown[] => service.calls.filter((call) => ['createHold', 'changeHold', 'releaseHold'].includes(call.method));
const statusOf = (statuses: string[]) => (status: string, code?: string) => statuses.push(code === undefined ? status : `${status} ${code}`);
const toggleOf = (root: ParentNode): HTMLButtonElement => {
  const found = root.querySelector<HTMLButtonElement>('.sp-venue-toggle');
  if (found === null) throw new Error('no toggle');
  return found;
};
const shownNow = (element: Element): boolean => element.closest('[hidden]') === null;

/** Every member of the store but the two a 3D view's module calls, and the handle's acts: none of them is the module's. */
const NOT_THE_MODULES = ['getState', 'subscribe', 'start', 'stop', 'settle', 'toggleSeat', 'acceptConfirmation', 'declineConfirmation', 'requestBestAvailable', 'requestPlaces', 'releaseHold', 'releaseOtherHold', 'setLevel', 'focusSeat', 'setHighlight', 'setBestAvailableOpen', 'setVisible', 'removeSeat', 'giveUpHold'];

/** Whether what a module was handed holds exactly `openSection` and `closeSection`, frozen, and nothing of the list above. */
function onlySectionCalls(handed: object): void {
  expect(Object.isFrozen(handed)).toBe(true);
  expect(Reflect.ownKeys(handed).map(String).sort()).toEqual(['closeSection', 'openSection']);
  for (const name of NOT_THE_MODULES) expect(Reflect.get(handed, name)).toBeUndefined();
  // A module that adds a call, or puts another in the place of one, changes nothing.
  expect(Reflect.set(handed, 'acceptConfirmation', () => undefined)).toBe(false);
  expect(Reflect.set(handed, 'openSection', () => undefined)).toBe(false);
  expect(Reflect.get(handed, 'acceptConfirmation')).toBeUndefined();
}

function visibility(state: 'visible' | 'hidden'): void {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
  Object.defineProperty(document, 'hidden', { value: state === 'hidden', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
}

function panelOf(): HTMLElement {
  const panel = document.createElement('div');
  panel.className = 'host-panel';
  document.body.append(panel);
  return panel;
}

/**
 * An adapter whose reads of a section of the balcony after the first wait for `open`: the first, the store's search
 * for a seat of the hold, which keeps nothing of the section, is answered at once. Each section read is noted in `reads`.
 */
function gated(open: Promise<undefined>, reads: string[]): (inner: SeatingAdapter) => SeatingAdapter {
  const seen = new Set<string>();
  return (inner) =>
    override(inner, {
      readChartSection: (map, sectionId) => {
        reads.push(sectionId);
        const again = seen.has(sectionId);
        seen.add(sectionId);
        const read = inner.readChartSection;
        if (read === undefined) throw new Error('a chart that came whole');
        return sectionId.startsWith('B') && again ? open.then(() => read.call(inner, map, sectionId)) : read.call(inner, map, sectionId);
      },
    });
}

/** Opens a place of the list shown and presses one of its seats. */
async function pressInList(p: Page, placeId: string, seatId: string): Promise<void> {
  p.container.querySelector<HTMLButtonElement>(`button[data-place="${placeId}"]`)?.click();
  await p.advance(100);
  const seat = p.container.querySelector<HTMLButtonElement>(`button[data-seat="${seatId}"]`);
  if (seat === null) throw new Error(`no seat ${seatId} in the list`);
  seat.click();
  await p.advance(100);
}

/** Asks the list shown for the best seat of a category. */
async function bestInList(p: Page, category: string): Promise<void> {
  const form = p.container.querySelector<HTMLFormElement>('form.sp-best');
  const select = form?.querySelector('select');
  if (form === null || form === undefined || select === null || select === undefined) throw new Error('no form');
  select.value = category;
  form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await p.advance(100);
}

/** The words of a seat of the hold as the cart says them: its section, row and seat. */
function heldWordsOf(picker: Picker, seatId: string): string {
  const seat = picker.getHold()?.seats.find((one) => one.seatId === seatId);
  if (seat === undefined || seat.row === undefined) throw new Error(`no seat ${seatId} with a row in the hold`);
  return join(text('section.name', { name: seat.section }), text('row.name', { name: seat.row }), text('seat.name', { name: seat.seat }));
}

describe('the 3D view inside the picker', () => {
  it('with no venue3d option, or a probe of off, the switch reads Map, List and onVenueStatus says none once', async () => {
    drawable();
    const statuses: string[] = [];
    const without = await page({ onVenueStatus: statusOf(statuses) });
    expect(labels(without.container)).toEqual([text('view.map'), text('view.list')]);
    expect(statuses).toEqual(['none']);
    without.picker.destroy();
    // A device with no WebGL2: the probe says off, the loader is never called, and showView('venue3d') changes nothing.
    drawable(false);
    const fake = fakeModule();
    const heard: string[] = [];
    const off = await page({ venue3d: { load: fake.load }, onVenueStatus: statusOf(heard) });
    expect(labels(off.container)).toEqual([text('view.map'), text('view.list')]);
    off.picker.showView('venue3d');
    off.picker.setVenuePanel(panelOf());
    await off.advance();
    expect(off.picker.getView()).toBe('map');
    expect([fake.loads, fake.mounts]).toEqual([0, 0]);
    expect(heard).toEqual(['none']);
    // The page cannot draw a map at all: the list alone, and none.
    HTMLCanvasElement.prototype.getContext = realGetContext;
    vi.unstubAllGlobals();
    const alone: string[] = [];
    const list = await page({ venue3d: { load: fake.load }, onVenueStatus: statusOf(alone) });
    expect(list.picker.getView()).toBe('list');
    expect(alone).toEqual(['none']);
  });

  it('the 3D segment sits between Map and List; showing it loads the module once and mounts one view with picking on; status goes loading, then ready', async () => {
    drawable();
    const fake = fakeModule();
    const statuses: string[] = [];
    const p = await page({ venue3d: { load: fake.load }, onVenueStatus: statusOf(statuses) });
    expect(labels(p.container)).toEqual([text('view.map'), '3D', text('view.list')]);
    expect(text('view.venue3d')).toBe('3D');
    // Nothing is loaded before it is needed.
    expect([fake.loads, statuses]).toEqual([0, []]);
    p.picker.showView('venue3d');
    expect(statuses).toEqual(['loading']);
    expect(fake.loads).toBe(1);
    await p.advance();
    expect(fake.mounts).toBe(1);
    const view = fake.view;
    expect(p.container.contains(view.element)).toBe(true);
    expect(last(view.placements)).toEqual({ preset: 'desktop', picking: true, insets: { top: 0, right: 0, bottom: 0, left: 0 } });
    expect(view.active).toBe(true);
    expect(view.options.tier).toBe('full');
    expect(view.updates).toBeGreaterThan(0);
    expect(view.element.hasAttribute('data-ready')).toBe(false);
    view.ready();
    expect(statuses).toEqual(['loading', 'ready']);
    expect(view.element.hasAttribute('data-ready')).toBe(true);
    // Back and forth: no second load, no second view, and ready is said once.
    p.picker.showView('map');
    p.picker.showView('venue3d');
    await p.advance();
    view.ready();
    expect([fake.loads, fake.mounts, statuses]).toEqual([1, 1, ['loading', 'ready']]);
    // Under 768 px the frame's pose is the phone's.
    vi.stubGlobal('matchMedia', (media: string) => ({ matches: media === '(max-width: 767.98px)', media, addEventListener: () => undefined }));
    p.picker.showView('list');
    p.picker.showView('venue3d');
    expect(last(view.placements)).toMatchObject({ preset: 'phone', picking: true });
  });

  it('setVenuePanel moves the one view into the panel with picking off while Map or List is shown, and back into the frame for 3D', async () => {
    drawable();
    const fake = fakeModule();
    const { picker, container, advance } = await page({ venue3d: { load: fake.load } });
    const panel = panelOf();
    picker.setVenuePanel(panel);
    await advance();
    expect(panel.contains(fake.view.element)).toBe(true);
    expect(fake.view.placements[fake.view.placements.length - 1]).toEqual({ preset: 'panel', picking: false, insets: { top: 56, right: 12, bottom: 64, left: 12 } });
    expect(fake.view.active).toBe(true);
    picker.showView('venue3d');
    expect(panel.contains(fake.view.element)).toBe(false);
    expect(container.contains(fake.view.element)).toBe(true);
    expect(last(fake.view.placements)?.picking).toBe(true);
    expect(fake.mounts).toBe(1);
    picker.showView('list');
    expect(panel.contains(fake.view.element)).toBe(true);
    expect(last(fake.view.placements)).toEqual({ preset: 'panel', picking: false, insets: { top: 56, right: 12, bottom: 64, left: 12 } });
    expect([fake.loads, fake.mounts, fake.disposes]).toEqual([1, 1, 0]);
  });

  it('setVenuePanel(null) detaches the view from the old panel and makes it inactive; a new panel element gets the same view back', async () => {
    drawable();
    const fake = fakeModule();
    const { picker, advance } = await page({ venue3d: { load: fake.load } });
    const panel = panelOf();
    picker.setVenuePanel(panel);
    await advance();
    picker.setVenuePanel(null);
    expect(panel.contains(fake.view.element)).toBe(false);
    expect(fake.view.element.isConnected).toBe(false);
    expect(fake.view.active).toBe(false);
    const next = document.createElement('div');
    document.body.append(next);
    picker.setVenuePanel(next);
    expect(next.contains(fake.view.element)).toBe(true);
    expect(fake.view.active).toBe(true);
    expect([fake.mounts, fake.disposes]).toEqual([1, 0]);
  });

  it("in the frame, the view's bottom band reaches up to the top of its toggle and zoom buttons, over the foot, measured again as they change their size; the controls themselves stay 12 px over the foot", async () => {
    drawable();
    /** A stand-in of the page's ResizeObserver: what it watches, and a new size of one element, told only where it is watched. */
    const observers: { targets: Set<Element>; callback: ResizeObserverCallback }[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        readonly targets = new Set<Element>();
        constructor(readonly callback: ResizeObserverCallback) {
          observers.push(this);
        }
        observe(target: Element): void {
          this.targets.add(target);
        }
        unobserve(target: Element): void {
          this.targets.delete(target);
        }
        disconnect(): void {
          this.targets.clear();
        }
      },
    );
    const resized = (target: Element): void => {
      for (const one of observers) if (one.targets.has(target)) one.callback([{ target, contentRect: target.getBoundingClientRect() } as unknown as ResizeObserverEntry], one as unknown as ResizeObserver);
    };
    const fake = fakeModule();
    const p = await page({ venue3d: { load: fake.load } });
    p.picker.showView('venue3d');
    const part = (selector: string): HTMLElement => {
      const found = p.container.querySelector<HTMLElement>(selector);
      if (found === null) throw new Error(`no ${selector}`);
      return found;
    };
    /** Lays a part out, as the page would: its top and height in the page, the frame's width across. */
    const lay = (element: HTMLElement, top: number, height: number): void => {
      Object.defineProperty(element, 'getBoundingClientRect', { configurable: true, value: () => ({ x: 0, y: top, left: 0, top, right: 358, bottom: top + height, width: 358, height, toJSON: () => ({}) }) });
    };
    // A phone's frame, as a browser lays it out: the stage 554 px tall from 100 px down the page, the bar's foot 108 px
    // under its top, the slot empty, the foot 68 px tall at its bottom, and the toggle and zoom buttons in a row 44 px
    // tall, 12 px over the foot.
    const [stage, bar, slot, foot, controls] = ['.sp-venue-stage', '.sp-venue .sp-overlay', '.sp-venue .sp-overlay-slot', '.sp-venue-foot', '.sp-venue-controls'].map(part);
    if (stage === undefined || bar === undefined || slot === undefined || foot === undefined || controls === undefined) throw new Error('a part of the frame is missing');
    lay(stage, 100, 554);
    lay(bar, 100, 108);
    lay(slot, 208, 0);
    lay(foot, 654 - 68, 68);
    lay(controls, 654 - 68 - 12 - 44, 44);
    // The module comes, and the view is placed in the frame.
    await p.advance();
    const box = part('.sp-venue-box');
    expect(last(fake.view.placements)).toEqual({ preset: 'desktop', picking: true, insets: { top: 108, right: 0, bottom: 124, left: 0 } });
    expect([box.style.getPropertyValue('--sp-venue-top'), box.style.getPropertyValue('--sp-venue-bottom')]).toEqual(['108px', '68px']);
    // The buttons wrap onto a second row, 8 px apart: the view is handed the taller band at once.
    lay(controls, 654 - 68 - 12 - 96, 96);
    resized(controls);
    expect(last(fake.view.placements)?.insets).toEqual({ top: 108, right: 0, bottom: 176, left: 0 });
    expect(box.style.getPropertyValue('--sp-venue-bottom')).toBe('68px');
    // A host's style that takes the controls off the page: the foot's band alone.
    lay(controls, 0, 0);
    resized(controls);
    expect(last(fake.view.placements)?.insets).toEqual({ top: 108, right: 0, bottom: 68, left: 0 });
  });

  it('the 3D module is handed only openSection and closeSection, in a frozen object: nothing that holds, gives up or answers a question for the buyer', async () => {
    drawable();
    const fake = fakeModule();
    const gate = vi.fn<(request: AccessibleRequest) => Promise<boolean>>(() => Promise.resolve(true));
    const p = await page({ venue3d: { load: fake.load }, initialView: 'venue3d', confirmAccessibleRequest: gate });
    await p.advance();
    expect(fake.mounts).toBe(1);
    onlySectionCalls(fake.view.store);
    // A tap on a wheelchair space asks the buyer, and only the buyer's yes in the foot goes on to the host.
    fake.view.tap('S1-A-1', 'mouse', 60);
    expect(p.picker.getState().confirmation).toEqual({ kind: 'wheelchair', seatId: 'S1-A-1' });
    await p.advance(1000);
    expect(p.picker.getState().confirmation).toEqual({ kind: 'wheelchair', seatId: 'S1-A-1' });
    expect(gate).not.toHaveBeenCalled();
    expect(writes(p.service)).toEqual([]);
    // The same object in a host's panel, and after the view moves back into the frame: one view, one object.
    const handed = fake.view.store;
    p.picker.setVenuePanel(panelOf());
    p.picker.showView('map');
    p.picker.showView('venue3d');
    await p.advance();
    expect(fake.mounts).toBe(1);
    expect(fake.view.store).toBe(handed);
  });

  it("the 3D view's section closes go through the one shared factory: a section it closes stays open in the store while the map has it", async () => {
    // theatre-50 whole, the map 800 by 600 at its fit: its seats are drawn, and the map opens S1 and S2.
    drawable();
    Object.defineProperty(HTMLCanvasElement.prototype, 'clientWidth', { configurable: true, get: () => 800 });
    Object.defineProperty(HTMLCanvasElement.prototype, 'clientHeight', { configurable: true, get: () => 600 });
    const fake = fakeModule();
    const p = await page({ venue3d: { load: fake.load } });
    window.dispatchEvent(new Event('resize'));
    await p.advance(100);
    expect(p.picker.getState().taken.S1).toBeDefined();
    p.picker.setVenuePanel(panelOf());
    await p.advance();
    // The 3D view, through the store mountVenueView got, opens S1 and then closes it: the map still has it.
    fake.view.store.openSection('S1');
    fake.view.store.closeSection('S1');
    await p.advance(100);
    expect(p.picker.getState().taken.S1).toBeDefined();
    expect(p.picker.getView()).toBe('map');
  });

  it("a fine click in 3D holds through the 3D view's act; a coarse tap at p ≥ 44 with touchPreview focuses; at p < 44 it zooms to 48 px and holds nothing", async () => {
    drawable();
    const fake = fakeModule();
    const p = await page({ venue3d: { load: fake.load }, initialView: 'venue3d', touchPreview: true });
    await p.advance();
    fake.view.tap('S1-B-3', 'mouse', 30);
    await p.advance();
    expect(ids(p.picker.getHold())).toEqual(['S1-B-3']);
    // Said in the 3D view as a press of the seat is: its name and its state.
    expect(saidIn3d(p.container)).toContain(join('Stalls', 'Row B', 'Seat 3', text('seat.yours')));
    const before = writes(p.service).length;
    fake.view.tap('S1-B-5', 'touch', 50);
    fake.view.tap('S1-B-6', 'pen', 44);
    await p.advance();
    expect(p.picker.getState().focused).toBe('S1-B-6');
    fake.view.tap('S1-B-7', 'touch', 43.9);
    await p.advance();
    expect(fake.view.zooms).toEqual([['S1-B-7', 48]]);
    expect(writes(p.service)).toHaveLength(before);
    expect(ids(p.picker.getHold())).toEqual(['S1-B-3']);
    // Without touchPreview a finger at 44 px or more holds, as a click does.
    p.picker.destroy();
    const plain = fakeModule();
    const q = await page({ venue3d: { load: plain.load }, initialView: 'venue3d' });
    await q.advance();
    plain.view.tap('S1-C-2', 'touch', 60);
    await q.advance();
    expect(ids(q.picker.getHold())).toEqual(['S1-C-2']);
    // A tap the view reports in the panel, where picking is off, does nothing.
    q.picker.setVenuePanel(panelOf());
    q.picker.showView('map');
    plain.view.tap('S1-C-3', 'mouse', 60);
    await q.advance();
    expect(ids(q.picker.getHold())).toEqual(['S1-C-2']);
  });

  it('with touchPreview, a second coarse tap on the focused chair takes the focus away and holds nothing; a tap on another chair focuses that one; below 44 px it still zooms', async () => {
    drawable();
    const fake = fakeModule();
    const gate = vi.fn<(request: AccessibleRequest) => Promise<boolean>>(() => Promise.resolve(true));
    const p = await page({ venue3d: { load: fake.load }, initialView: 'venue3d', touchPreview: true, confirmAccessibleRequest: gate });
    await p.advance();
    fake.view.tap('S1-B-5', 'touch', 50);
    await p.advance();
    expect(p.picker.getState().focused).toBe('S1-B-5');
    // The same chair again, 300 ms or more after the tap that gave the focus (one sooner is a double tap's second): the
    // focus goes, once, and nothing else is published for the tap.
    await p.advance(TAP_MS);
    const fired: (string | null | undefined)[] = [];
    const stop = p.picker.subscribe(() => fired.push(p.picker.getState().focused));
    fake.view.tap('S1-B-5', 'touch', 50);
    await p.advance();
    stop();
    expect(fired).toEqual([null]);
    expect(p.picker.getState().focused).toBeNull();
    // A third tap focuses it again, and a pen, a coarse pointer too, takes it away again.
    fake.view.tap('S1-B-5', 'touch', 50);
    expect(p.picker.getState().focused).toBe('S1-B-5');
    await p.advance(TAP_MS);
    fake.view.tap('S1-B-5', 'pen', 44);
    expect(p.picker.getState().focused).toBeNull();
    // Another chair after the first: the other is focused, and a second tap on it takes the focus away.
    fake.view.tap('S1-B-5', 'touch', 50);
    fake.view.tap('S1-B-6', 'touch', 50);
    expect(p.picker.getState().focused).toBe('S1-B-6');
    await p.advance(TAP_MS);
    fake.view.tap('S1-B-6', 'touch', 50);
    expect(p.picker.getState().focused).toBeNull();
    // Below 44 px a tap on the focused chair zooms, as before, and the focus stays.
    fake.view.tap('S1-B-6', 'touch', 50);
    fake.view.tap('S1-B-6', 'touch', 43.9);
    expect(fake.view.zooms).toEqual([['S1-B-6', 48]]);
    expect(p.picker.getState().focused).toBe('S1-B-6');
    // A wheelchair space: focused by one tap, its focus gone by the second, and neither question asked.
    fake.view.tap('S1-A-1', 'touch', 50);
    expect(p.picker.getState().focused).toBe('S1-A-1');
    await p.advance(TAP_MS);
    fake.view.tap('S1-A-1', 'touch', 50);
    await p.advance(1000);
    expect(p.picker.getState().focused).toBeNull();
    expect(p.picker.getState().confirmation).toBeNull();
    expect(p.picker.getState().awaitingHost).toBeNull();
    expect(gate).not.toHaveBeenCalled();
    // Nothing was chosen or sent by any of these taps.
    expect(p.picker.getState().pending).toEqual({ add: [], remove: [] });
    expect(writes(p.service)).toEqual([]);
    expect(p.picker.getHold()).toBeNull();
  });

  it('with touchPreview, a coarse tap on the focused chair within 300 ms of the tap that focused it keeps the focus, as the second tap of a double tap; from 300 ms on it takes the focus away', async () => {
    drawable();
    const fake = fakeModule();
    const p = await page({ venue3d: { load: fake.load }, initialView: 'venue3d', touchPreview: true });
    await p.advance();
    // The focus each time it changes.
    const focuses: (string | null)[] = [];
    let was = p.picker.getState().focused ?? null;
    p.picker.subscribe(() => {
      const now = p.picker.getState().focused ?? null;
      if (now !== was) focuses.push(now);
      was = now;
    });
    // A double tap, its taps 60 ms apart: the first focuses the chair, and the second keeps the focus.
    fake.view.tap('S1-B-5', 'touch', 50);
    await p.advance(60);
    fake.view.tap('S1-B-5', 'touch', 50);
    await p.advance();
    expect(focuses).toEqual(['S1-B-5']);
    // Until 300 ms after the tap that gave the focus, a tap on the chair keeps it, a pen's too; from 300 ms it takes it away.
    await p.advance(239);
    fake.view.tap('S1-B-5', 'pen', 44);
    await p.advance();
    expect(p.picker.getState().focused).toBe('S1-B-5');
    await p.advance(1);
    fake.view.tap('S1-B-5', 'touch', 50);
    await p.advance();
    expect(focuses).toEqual(['S1-B-5', null]);
    // Two taps 400 ms apart: the first focuses the chair, the second takes the focus away.
    fake.view.tap('S1-B-5', 'touch', 50);
    await p.advance(400);
    fake.view.tap('S1-B-5', 'touch', 50);
    await p.advance();
    expect(focuses).toEqual(['S1-B-5', null, 'S1-B-5', null]);
    // The window runs from the 3D view's own tap that gave the focus, on that chair: a chair the host focused since
    // loses it to a tap at once.
    fake.view.tap('S1-B-5', 'touch', 50);
    p.picker.focusSeat('S1-B-6');
    await p.advance(60);
    fake.view.tap('S1-B-6', 'touch', 50);
    await p.advance();
    expect(focuses).toEqual(['S1-B-5', null, 'S1-B-5', null, 'S1-B-5', 'S1-B-6', null]);
    // None of the taps chose a seat or asked a question.
    expect(p.picker.getState().pending).toEqual({ add: [], remove: [] });
    expect(writes(p.service)).toEqual([]);
    expect(p.picker.getHold()).toBeNull();
    expect(p.picker.getState().confirmation).toBeNull();
  });

  it("a finger's tap the 3D view reports on no seat and no standing area takes the focus away, as on the map; a mouse's leaves it; in a host's panel, where picking is off, it does nothing", async () => {
    drawable();
    const fake = fakeModule();
    const p = await page({ venue3d: { load: fake.load }, initialView: 'venue3d', touchPreview: true });
    await p.advance();
    fake.view.tap('S1-B-5', 'touch', 50);
    await p.advance();
    expect(p.picker.getState().focused).toBe('S1-B-5');
    fake.view.ground('mouse');
    await p.advance();
    expect(p.picker.getState().focused).toBe('S1-B-5');
    fake.view.ground('touch');
    await p.advance();
    expect(p.picker.getState().focused).toBeNull();
    // A pen is a coarse pointer too; and the focus the host gave goes as well.
    p.picker.focusSeat('S1-B-6');
    fake.view.ground('pen');
    await p.advance();
    expect(p.picker.getState().focused).toBeNull();
    // In a host's panel, where picking is off, the view's report changes nothing.
    p.picker.setVenuePanel(panelOf());
    p.picker.showView('map');
    await p.advance();
    p.picker.focusSeat('S1-B-5');
    fake.view.ground('touch');
    await p.advance();
    expect(p.picker.getState().focused).toBe('S1-B-5');
    // Nothing was chosen or sent.
    expect(p.picker.getState().pending).toEqual({ add: [], remove: [] });
    expect(writes(p.service)).toEqual([]);
    expect(p.picker.getHold()).toBeNull();
    // Without touchPreview, a finger's tap on the ground takes away the focus the host gave, as on the map.
    p.picker.destroy();
    const plain = fakeModule();
    const q = await page({ venue3d: { load: plain.load }, initialView: 'venue3d' });
    await q.advance();
    q.picker.focusSeat('S1-C-2');
    plain.view.ground('mouse');
    expect(q.picker.getState().focused).toBe('S1-C-2');
    plain.view.ground('touch');
    expect(q.picker.getState().focused).toBeNull();
    // Nor from a view that has failed, though it tells one before the picker takes it away.
    q.picker.focusSeat('S1-C-2');
    plain.view.fail('WEBGL_CONTEXT_LOST');
    plain.view.ground('touch');
    expect(q.picker.getState().focused).toBe('S1-C-2');
  });

  it('a click of a mouse on the focused chair still chooses it; without touchPreview a coarse tap on the focused chair still chooses it', async () => {
    drawable();
    const fake = fakeModule();
    const p = await page({ venue3d: { load: fake.load }, initialView: 'venue3d', touchPreview: true });
    await p.advance();
    fake.view.tap('S1-B-3', 'touch', 50);
    await p.advance();
    expect(p.picker.getState().focused).toBe('S1-B-3');
    fake.view.tap('S1-B-3', 'mouse', 50);
    await p.advance();
    expect(ids(p.picker.getHold())).toEqual(['S1-B-3']);
    // The focus goes as the seat joins the hold, as before.
    expect(p.picker.getState().focused).toBeNull();
    p.picker.destroy();
    // Without touchPreview, a finger at 44 px or more on the chair the host focused chooses it, as before.
    const plain = fakeModule();
    const q = await page({ venue3d: { load: plain.load }, initialView: 'venue3d' });
    await q.advance();
    q.picker.focusSeat('S1-C-2');
    expect(q.picker.getState().focused).toBe('S1-C-2');
    plain.view.tap('S1-C-2', 'touch', 60);
    await q.advance();
    expect(ids(q.picker.getHold())).toEqual(['S1-C-2']);
    expect(q.picker.getState().focused).toBeNull();
  });

  it("a 3D tap on S1-A-1 asks the wheelchair question in the 3D view's foot, then confirmAccessibleRequest, and sends nothing before an exact true", async () => {
    drawable();
    // An answer that is not exactly true sends nothing.
    const near = fakeModule();
    const first = await page({ venue3d: { load: near.load }, initialView: 'venue3d', confirmAccessibleRequest: () => Promise.resolve(1 as unknown as boolean) });
    await first.advance();
    near.view.tap('S1-A-1', 'mouse', 60);
    first.container.querySelector<HTMLButtonElement>('.sp-venue-mode .sp-answer--yes')?.click();
    await first.advance(1000);
    expect(creates(first.service)).toEqual([]);
    first.picker.destroy();

    const fake = fakeModule();
    const answer = deferred<boolean>();
    const gate = vi.fn<(request: AccessibleRequest) => Promise<boolean>>(() => answer.promise);
    const { picker, service, container, advance } = await page({ venue3d: { load: fake.load }, initialView: 'venue3d', confirmAccessibleRequest: gate });
    await advance();
    fake.view.tap('S1-A-1', 'mouse', 60);
    expect(picker.getState().confirmation).not.toBeNull();
    expect(creates(service)).toEqual([]);
    expect(gate).not.toHaveBeenCalled();
    // The question is in the 3D view's own foot.
    const yes = container.querySelector<HTMLButtonElement>('.sp-venue-mode .sp-foot .sp-answer--yes');
    if (yes === null || !shownNow(yes)) throw new Error("no question in the 3D view's foot");
    yes.click();
    expect(gate).toHaveBeenCalledWith(expect.objectContaining({ kind: 'seat', seatId: 'S1-A-1' }));
    expect(creates(service)).toEqual([]);
    await advance(1000);
    expect(creates(service)).toEqual([]);
    answer.resolve(true);
    await advance();
    expect(creates(service)).toHaveLength(1);
    expect(ids(picker.getHold())).toEqual(['S1-A-1']);
    // The seat pressed is said as the 3D view's act says it, once answered.
    expect(saidIn3d(container)).toContain(join('Stalls', 'Row A', 'Seat 1', text('seat.wheelchair'), text('seat.yours')));
  });

  it('a newly held seat flies the view to its seat view; when it leaves the hold, to the most recent remaining, else the whole venue', async () => {
    drawable();
    const fake = fakeModule();
    const p = await page({ venue3d: { load: fake.load }, initialView: 'venue3d' });
    await p.advance();
    const shows = fake.view.shows;
    expect(shows).toEqual([]);
    for (const seat of ['S1-B-3', 'S1-B-4', 'S1-B-5']) {
      p.picker.toggleSeat(seat);
      await p.advance();
      expect(last(shows)).toEqual(['seat', seat]);
    }
    p.picker.removeSeat('S1-B-5');
    await p.advance();
    expect(last(shows)).toEqual(['seat', 'S1-B-4']);
    // A seat that is not the one viewed leaves: the view stays where it is.
    const flown = shows.length;
    p.picker.removeSeat('S1-B-3');
    await p.advance();
    expect(shows).toHaveLength(flown);
    p.picker.removeSeat('S1-B-4');
    await p.advance();
    expect(last(shows)).toEqual(['overview']);
    // A seat held before the view is mounted is where it opens.
    p.picker.destroy();
    const later = fakeModule();
    const q = await page({ venue3d: { load: later.load } });
    q.picker.toggleSeat('S1-C-4');
    await q.advance();
    q.picker.showView('venue3d');
    await q.advance();
    expect(later.view.shows).toEqual([['seat', 'S1-C-4']]);
  });

  it('holding a seat on another level, from the list, moves the shown level to it and the panel to its seat view', async () => {
    drawable();
    const fake = fakeModule();
    const p = await page({ venue3d: { load: fake.load } }, BALCONY);
    const panel = panelOf();
    p.picker.setVenuePanel(panel);
    await p.advance();
    expect(p.picker.getState().level).toBe('stalls');
    p.picker.showView('list');
    const press = async (placeId: string, seatId: string): Promise<void> => {
      p.container.querySelector<HTMLButtonElement>(`button[data-place="${placeId}"]`)?.click();
      await p.advance();
      const seat = p.container.querySelector<HTMLButtonElement>(`button[data-seat="${seatId}"]`);
      if (seat === null) throw new Error(`no seat ${seatId} in the list`);
      seat.click();
      await p.advance();
    };
    // A seat of the stalls first: the store moves the level of a first hold by itself, and of no later one.
    await press('SL', 'SL-A-3');
    expect(p.picker.getState().level).toBe('stalls');
    expect(last(fake.view.shows)).toEqual(['seat', 'SL-A-3']);
    await press('BL', 'BL-A-3');
    expect(ids(p.picker.getHold()).sort()).toEqual(['BL-A-3', 'SL-A-3']);
    expect(p.picker.getState().level).toBe('balcony');
    expect(last(fake.view.shows)).toEqual(['seat', 'BL-A-3']);
    expect(panel.contains(fake.view.element)).toBe(true);
    // The map shows the balcony when it is shown again.
    p.picker.showView('map');
    expect(p.container.querySelector('.sp-levels [aria-pressed="true"]')?.textContent).toContain('Balcony');
  });

  it('the best seats of a split chart, held on another level in a section not read yet, move the shown level there once the store has found their section', async () => {
    drawable();
    const fake = fakeModule();
    const p = await page({ venue3d: { load: fake.load } }, BALCONY, true);
    p.picker.setVenuePanel(panelOf());
    await p.advance();
    expect(p.picker.getState().level).toBe('stalls');
    expect(p.picker.getState().sections.BL).toBeUndefined();
    expect(p.picker.getState().sections.BR).toBeUndefined();
    // A seat of the stalls first, from the list: the store moves the level of a first hold by itself, and of no other.
    p.picker.showView('list');
    p.container.querySelector<HTMLButtonElement>('button[data-place="SL"]')?.click();
    await p.advance(100);
    p.container.querySelector<HTMLButtonElement>('button[data-seat="SL-A-3"]')?.click();
    await p.advance(100);
    expect(ids(p.picker.getHold())).toEqual(['SL-A-3']);
    expect(p.picker.getState().level).toBe('stalls');
    // Then the list's form, for one seat of band B, which only the balcony sells.
    const form = p.container.querySelector<HTMLFormElement>('form.sp-best');
    const select = form?.querySelector('select');
    if (form === null || form === undefined || select === null || select === undefined) throw new Error('no form');
    select.value = 'B';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await p.advance(100);
    const held = ids(p.picker.getHold());
    expect(held).toHaveLength(2);
    const seat = held.find((id) => id !== 'SL-A-3');
    expect(seat?.startsWith('B')).toBe(true);
    expect(p.picker.getState().sections.BL === undefined || p.picker.getState().sections.BR === undefined).toBe(true);
    expect(p.picker.getState().holdSections[seat ?? '']).toBeDefined();
    expect(p.picker.getState().level).toBe('balcony');
    expect(last(fake.view.shows)).toEqual(['seat', seat]);
  });

  it('a hold that a poll reads as ended flies the view to the whole venue and the toggle goes', async () => {
    drawable();
    const fake = fakeModule();
    const p = await page({ venue3d: { load: fake.load }, holdPollSeconds: 5 });
    const panel = panelOf();
    p.picker.setVenuePanel(panel);
    await p.advance();
    p.picker.toggleSeat('S1-B-3');
    await p.advance();
    expect(last(fake.view.shows)).toEqual(['seat', 'S1-B-3']);
    const toggle = toggleOf(panel);
    expect(shownNow(toggle)).toBe(true);
    expect(toggle.textContent).toBe(text('venue3d.wholeVenue'));
    // Another window of the buyer gives the hold up; the next read of it says it ended.
    ok(await p.service.adapter('buyer-1').releaseHold(p.picker.getHold()?.holdId ?? '', fresh()));
    await p.advance(6000);
    expect(p.picker.getHold()).toBeNull();
    expect(last(fake.view.shows)).toEqual(['overview']);
    expect(shownNow(toggle)).toBe(false);
    expect(panel.querySelector('.sp-venue-caption')?.textContent).toBe(text('venue3d.wholeVenue') + text('venue3d.dragHint'));
  });

  it('the view from a seat of a section not read yet: the picker reads that section for the view, the caption names the seat only once the view shows it, and the section is closed once the seat is no longer viewed', async () => {
    drawable();
    const fake = fakeModule(true);
    // The balcony's sections are read once the test lets them.
    const gate = deferred<undefined>();
    const reads: string[] = [];
    const p = await page({ venue3d: { load: fake.load } }, BALCONY, true, gated(gate.promise, reads));
    const panel = panelOf();
    p.picker.setVenuePanel(panel);
    await p.advance(100);
    const caption = (): string => panel.querySelector('.sp-venue-caption')?.textContent ?? '';
    // A seat of the stalls from the list: its section is read, and the view flies to it.
    p.picker.showView('list');
    await pressInList(p, 'SL', 'SL-A-3');
    expect(ids(p.picker.getHold())).toEqual(['SL-A-3']);
    expect(last(fake.view.shows)).toEqual(['seat', 'SL-A-3']);
    const stalls = text('venue3d.fromSeat') + heldWordsOf(p.picker, 'SL-A-3');
    expect(caption()).toBe(stalls);
    // Then the list's form, for one seat of band B, which only the balcony sells, in a section not read.
    await bestInList(p, 'B');
    const seat = ids(p.picker.getHold()).find((id) => id !== 'SL-A-3') ?? '';
    const place = p.picker.getState().holdSections[seat] ?? '';
    expect(['BL', 'BR']).toContain(place);
    // The picker asks the store for the seat's section, which the view builds the seat from (the store's search for the
    // seat read it once, and kept nothing); until it is read the view keeps the seat asked for and its camera where it
    // was, and the caption names the seat it shows.
    expect(reads.filter((id) => id === place)).toHaveLength(2);
    expect(p.picker.getState().sections[place]).toBeUndefined();
    expect(last(fake.view.asks)).toEqual(['seat', seat]);
    expect(last(fake.view.shows)).toEqual(['seat', 'SL-A-3']);
    expect(caption()).toBe(stalls);
    // Read: the view builds the seat and flies to it, and the caption names it.
    gate.resolve(undefined);
    await p.advance(100);
    expect(p.picker.getState().sections[place]).toBeDefined();
    expect(last(fake.view.shows)).toEqual(['seat', seat]);
    expect(caption()).toBe(text('venue3d.fromSeat') + heldWordsOf(p.picker, seat));
    // The view opens and closes that section itself, through the store it was handed: the picker's own count of it
    // keeps it open.
    fake.view.store.openSection(place);
    fake.view.store.closeSection(place);
    await p.advance(100);
    expect(p.picker.getState().sections[place]).toBeDefined();
    // The seat leaves the hold while the view has the section open itself: the view goes back to the seat of the
    // stalls; the section stays open while the view has it, and is closed once the view closes it too.
    fake.view.store.openSection(place);
    p.picker.removeSeat(seat);
    await p.advance(100);
    expect(ids(p.picker.getHold())).toEqual(['SL-A-3']);
    expect(last(fake.view.shows)).toEqual(['seat', 'SL-A-3']);
    expect(p.picker.getState().sections[place]).toBeDefined();
    fake.view.store.closeSection(place);
    await p.advance(100);
    expect(p.picker.getState().sections[place]).toBeUndefined();
    // Over the whole venue at first, the caption says the whole venue until the view is at the seat asked for.
    p.picker.destroy();
    const again = fakeModule(true);
    const wait = deferred<undefined>();
    const q = await page({ venue3d: { load: again.load } }, BALCONY, true, gated(wait.promise, []));
    const box = panelOf();
    q.picker.setVenuePanel(box);
    await q.advance(100);
    q.picker.showView('list');
    await bestInList(q, 'B');
    const best = ids(q.picker.getHold())[0] ?? '';
    expect(again.view.asks).toEqual([['seat', best]]);
    expect(again.view.shows).toEqual([]);
    expect(box.querySelector('.sp-venue-caption')?.textContent).toBe(text('venue3d.wholeVenue') + text('venue3d.dragHint'));
    expect(toggleOf(box).textContent).toBe(text('venue3d.fromSeat'));
    wait.resolve(undefined);
    await q.advance(100);
    expect(again.view.shows).toEqual([['seat', best]]);
    expect(box.querySelector('.sp-venue-caption')?.textContent).toBe(text('venue3d.fromSeat') + heldWordsOf(q.picker, best));
    expect(toggleOf(box).textContent).toBe(text('venue3d.wholeVenue'));
    // The view lies nowhere (no panel): the section opened for its seat is closed at once; in a panel again, it is read again.
    const opened = q.picker.getState().holdSections[best] ?? '';
    expect(q.picker.getState().sections[opened]).toBeDefined();
    q.picker.setVenuePanel(null);
    expect(q.picker.getState().sections[opened]).toBeUndefined();
    q.picker.setVenuePanel(box);
    await q.advance(100);
    expect(q.picker.getState().sections[opened]).toBeDefined();
    // The store started again: the section is asked for again.
    const started = last(stores);
    if (started === undefined) throw new Error('no store');
    started.stop();
    started.start();
    await q.advance(100);
    expect(ids(q.picker.getHold())).toEqual([best]);
    expect(q.picker.getState().sections[opened]).toBeDefined();
    // A view that fails: the section opened for its seat is closed with it, as the picker takes the view away.
    again.view.fail('WEBGL_CONTEXT_LOST');
    await q.advance(100);
    expect(q.picker.getState().sections[opened]).toBeUndefined();
  });

  it('a seat held before the view is first built, in a section that build does not have, stays the seat asked for: the view flies to it once it has it, and leaves it for the whole venue when it leaves the hold', async () => {
    drawable();
    const fake = fakeModule(true);
    const gate = deferred<undefined>();
    const p = await page({ venue3d: { load: fake.load } }, BALCONY, true, gated(gate.promise, []));
    // A buyer back at the seats with a hold made earlier: one seat of band B, in a section of the balcony not read.
    p.picker.showView('list');
    await bestInList(p, 'B');
    const seat = ids(p.picker.getHold())[0] ?? '';
    const place = p.picker.getState().holdSections[seat] ?? '';
    expect(['BL', 'BR']).toContain(place);
    // The panel is given: the view is mounted, asked for the seat, and its first build, without the seat, shows the whole venue.
    const panel = panelOf();
    p.picker.setVenuePanel(panel);
    await p.advance(100);
    expect(fake.view.asks).toEqual([['seat', seat]]);
    expect(fake.view.shows).toEqual([]);
    expect(p.picker.getState().sections[place]).toBeUndefined();
    const caption = (): string => panel.querySelector('.sp-venue-caption')?.textContent ?? '';
    expect(caption()).toBe(text('venue3d.wholeVenue') + text('venue3d.dragHint'));
    // Its section read, the view flies to the seat: the caption and the toggle follow it.
    gate.resolve(undefined);
    await p.advance(100);
    expect(fake.view.shows).toEqual([['seat', seat]]);
    expect(caption()).toBe(text('venue3d.fromSeat') + heldWordsOf(p.picker, seat));
    expect(toggleOf(panel).textContent).toBe(text('venue3d.wholeVenue'));
    // The seat leaves the hold: the view flies to the whole venue, and the toggle goes.
    p.picker.removeSeat(seat);
    await p.advance(100);
    expect(p.picker.getHold()).toBeNull();
    expect(last(fake.view.asks)).toEqual(['overview']);
    expect(last(fake.view.shows)).toEqual(['overview']);
    expect(shownNow(toggleOf(panel))).toBe(false);
    expect(caption()).toBe(text('venue3d.wholeVenue') + text('venue3d.dragHint'));
    // The buyer leaves the view from a seat by the view's own control (Home, the refit): the seat is no longer asked for,
    // so its leaving the hold asks the view for nothing more.
    await pressInList(p, 'SL', 'SL-A-3');
    expect(last(fake.view.shows)).toEqual(['seat', 'SL-A-3']);
    fake.view.refit();
    expect(caption()).toBe(text('venue3d.wholeVenue') + text('venue3d.dragHint'));
    expect(toggleOf(panel).textContent).toBe(text('venue3d.fromSeat'));
    const asked = fake.view.asks.length;
    p.picker.removeSeat('SL-A-3');
    await p.advance(100);
    expect(p.picker.getHold()).toBeNull();
    expect(fake.view.asks).toHaveLength(asked);
  });

  it('the buyer back at the whole venue from a seat while the view waits to build another seat asked for: the view drops that seat too, stays over the whole venue once its section is read, and its caption names no seat the camera is not at', async () => {
    drawable();
    const fake = fakeModule(true);
    const gate = deferred<undefined>();
    const p = await page({ venue3d: { load: fake.load } }, BALCONY, true, gated(gate.promise, []));
    const panel = panelOf();
    p.picker.setVenuePanel(panel);
    await p.advance(100);
    const caption = (): string => panel.querySelector('.sp-venue-caption')?.textContent ?? '';
    const whole = text('venue3d.wholeVenue') + text('venue3d.dragHint');
    const refit = panel.querySelector<HTMLButtonElement>('.sp-venue-refit');
    if (refit === null) throw new Error('no refit');
    // The camera at a seat of the stalls, held from the list.
    p.picker.showView('list');
    await pressInList(p, 'SL', 'SL-A-3');
    expect(last(fake.view.shows)).toEqual(['seat', 'SL-A-3']);
    // The toggle to the whole venue and back asks the view once each way: the whole venue the picker asked for is not
    // asked for again as the camera leaves the seat.
    const before = fake.view.asks.length;
    toggleOf(panel).click();
    toggleOf(panel).click();
    expect(fake.view.asks.slice(before)).toEqual([['overview'], ['seat', 'SL-A-3']]);
    expect(last(fake.view.shows)).toEqual(['seat', 'SL-A-3']);
    // Then the list's form for band B: its seat is asked for, its section not read yet, and the camera stays at the stalls.
    await bestInList(p, 'B');
    const seat = ids(p.picker.getHold()).find((id) => id !== 'SL-A-3') ?? '';
    const place = p.picker.getState().holdSections[seat] ?? '';
    expect(['BL', 'BR']).toContain(place);
    expect(last(fake.view.asks)).toEqual(['seat', seat]);
    expect(last(fake.view.shows)).toEqual(['seat', 'SL-A-3']);
    // The buyer moves the camera, then goes back to the whole venue by the refit.
    fake.view.move();
    expect(shownNow(refit)).toBe(true);
    refit.click();
    expect(last(fake.view.shows)).toEqual(['overview']);
    expect(caption()).toBe(whole);
    expect(toggleOf(panel).textContent).toBe(text('venue3d.fromSeat'));
    // The list opens the seat's section, which is read: the view builds it and stays over the whole venue.
    p.container.querySelector<HTMLButtonElement>(`button[data-place="${place}"]`)?.click();
    gate.resolve(undefined);
    await p.advance(100);
    expect(p.picker.getState().sections[place]).toBeDefined();
    expect(last(fake.view.shows)).toEqual(['overview']);
    expect(caption()).toBe(whole);
    expect(toggleOf(panel).textContent).toBe(text('venue3d.fromSeat'));
    // The seat leaves the hold: the view is still over the whole venue.
    p.picker.removeSeat(seat);
    await p.advance(100);
    expect(ids(p.picker.getHold())).toEqual(['SL-A-3']);
    expect(last(fake.view.shows)).toEqual(['overview']);
    expect(caption()).toBe(whole);
    // The same with the seat's section read, but the view's build of it not done yet when the buyer leaves the seat (Home).
    p.picker.destroy();
    const again = fakeModule(true);
    const wait = deferred<undefined>();
    const q = await page({ venue3d: { load: again.load } }, BALCONY, true, gated(wait.promise, []));
    const box = panelOf();
    q.picker.setVenuePanel(box);
    await q.advance(100);
    q.picker.showView('list');
    await pressInList(q, 'SL', 'SL-A-3');
    expect(last(again.view.shows)).toEqual(['seat', 'SL-A-3']);
    await bestInList(q, 'B');
    const next = ids(q.picker.getHold()).find((id) => id !== 'SL-A-3') ?? '';
    const section = q.picker.getState().holdSections[next] ?? '';
    expect(['BL', 'BR']).toContain(section);
    wait.resolve(undefined);
    for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
    expect(q.picker.getState().sections[section]).toBeDefined();
    expect(last(again.view.shows)).toEqual(['seat', 'SL-A-3']);
    again.view.refit();
    await q.advance(100);
    expect(last(again.view.shows)).toEqual(['overview']);
    expect(box.querySelector('.sp-venue-caption')?.textContent).toBe(whole);
    expect(toggleOf(box).textContent).toBe(text('venue3d.fromSeat'));
    q.picker.removeSeat(next);
    await q.advance(100);
    expect(ids(q.picker.getHold())).toEqual(['SL-A-3']);
    expect(last(again.view.shows)).toEqual(['overview']);
    expect(box.querySelector('.sp-venue-caption')?.textContent).toBe(whole);
  });

  it('a module that fails to load, or a view that reports WEBGL_CONTEXT_LOST, removes the 3D segment, moves a buyer in 3D to Map with focus on its button, keeps the hold, and says failed once', async () => {
    drawable();
    for (const path of ['load', 'context'] as const) {
      const fake = fakeModule();
      let reject: (reason: Error) => void = () => undefined;
      const loading = { promise: new Promise<Venue3dModule>((_resolve, no) => (reject = no)) };
      const statuses: string[] = [];
      const changes: PickerView[] = [];
      const load = path === 'load' ? () => loading.promise : fake.load;
      const p = await page({ venue3d: { load }, initialView: 'venue3d', onVenueStatus: statusOf(statuses), onViewChange: (view) => changes.push(view) });
      const panel = panelOf();
      p.picker.setVenuePanel(panel);
      p.picker.toggleSeat('S1-B-3');
      await p.advance();
      expect(ids(p.picker.getHold()), path).toEqual(['S1-B-3']);
      const before = writes(p.service).length;
      if (path === 'load') reject(new Error('the chunk is gone'));
      else fake.view.fail('WEBGL_CONTEXT_LOST');
      await p.advance();
      const code = path === 'load' ? 'LOAD_FAILED' : 'WEBGL_CONTEXT_LOST';
      expect(statuses, path).toEqual(['loading', `failed ${code}`]);
      expect(labels(p.container), path).toEqual([text('view.map'), text('view.list')]);
      expect(p.picker.getView(), path).toBe('map');
      expect(changes, path).toEqual(['map']);
      expect(document.activeElement, path).toBe(button(p.container, text('view.map')));
      expect(ids(p.picker.getHold()), path).toEqual(['S1-B-3']);
      expect(writes(p.service), path).toHaveLength(before);
      // The view is gone, from the frame and from the panel, and nothing brings 3D back in this run.
      expect(panel.childNodes, path).toHaveLength(0);
      expect(p.container.querySelector('.sp-venue-mode'), path).toBeNull();
      expect(fake.disposes, path).toBe(path === 'load' ? 0 : 1);
      if (path === 'context') fake.view.fail('WEBGL_CONTEXT_LOST');
      p.picker.showView('venue3d');
      p.picker.setVenuePanel(document.createElement('div'));
      await p.advance();
      expect(p.picker.getView(), path).toBe('map');
      expect(statuses, path).toEqual(['loading', `failed ${code}`]);
      expect([fake.loads, fake.mounts], path).toEqual(path === 'load' ? [0, 0] : [1, 1]);
      p.picker.destroy();
    }
    // A buyer on the map, with the view in the panel: the panel empties, and the focus is left where it was.
    const fake = fakeModule();
    const statuses: string[] = [];
    const p = await page({ venue3d: { load: fake.load }, onVenueStatus: statusOf(statuses) });
    const panel = panelOf();
    p.picker.setVenuePanel(panel);
    await p.advance();
    const outside = document.createElement('button');
    document.body.append(outside);
    outside.focus();
    fake.view.fail('TOO_SLOW');
    await p.advance();
    expect(statuses).toEqual(['loading', 'failed TOO_SLOW']);
    expect(panel.childNodes).toHaveLength(0);
    expect(document.activeElement).toBe(outside);
    expect(fake.disposes).toBe(1);
    p.picker.destroy();
    // Two failures in one turn say failed once, with the first code; a failure the picker's end overtakes says nothing.
    for (const end of [false, true]) {
      const twice = fakeModule();
      const heard: string[] = [];
      const changes: PickerView[] = [];
      const q = await page({ venue3d: { load: twice.load }, initialView: 'venue3d', onVenueStatus: statusOf(heard), onViewChange: (view) => changes.push(view) });
      await q.advance();
      twice.view.fail('BUILD_FAILED');
      twice.view.fail('WEBGL_CONTEXT_LOST');
      if (end) q.picker.destroy();
      await q.advance();
      expect([heard, changes, twice.disposes], String(end)).toEqual(end ? [['loading'], [], 1] : [['loading', 'failed BUILD_FAILED'], ['map'], 1]);
      q.picker.destroy();
    }
  });

  it('twenty mounts and destroys leave no live view: each destroy disposes its view once', async () => {
    drawable();
    vi.useFakeTimers({ now: T0 });
    const fake = fakeModule();
    const service = createMockService({ chart: THEATRE, now: () => Date.now(), lifetimesMs: FRESH });
    const container = document.createElement('div');
    document.body.append(container);
    const panel = panelOf();
    for (let k = 0; k < 20; k += 1) {
      const picker = createPicker(container, { adapter: service.adapter('buyer-1'), venue3d: { load: fake.load }, initialView: k % 2 === 0 ? 'map' : 'venue3d' });
      picker.setVenuePanel(panel);
      await vi.advanceTimersByTimeAsync(0);
      expect(fake.mounts).toBe(k + 1);
      picker.destroy();
      expect(fake.disposes).toBe(k + 1);
    }
    expect([fake.mounts, fake.disposes]).toEqual([20, 20]);
    expect(fake.views.map((view) => view.disposed)).toEqual(Array.from({ length: 20 }, () => 1));
    expect(panel.childNodes).toHaveLength(0);
    // Destroyed while its module loads: no view is mounted when the module comes.
    const picker = createPicker(container, { adapter: service.adapter('buyer-1'), venue3d: { load: fake.load } });
    picker.setVenuePanel(panel);
    picker.destroy();
    await vi.advanceTimersByTimeAsync(0);
    expect([fake.loads, fake.mounts, fake.disposes]).toEqual([21, 20, 20]);
    expect(panel.childNodes).toHaveLength(0);
  });

  it('the frame starts with the hidden keyboard note, then the List segment is the next focusable; the region is role img named by venue3d.description and the canvas is aria-hidden', async () => {
    drawable();
    const fake = fakeModule();
    const p = await page({ venue3d: { load: fake.load }, initialView: 'venue3d' });
    await p.advance();
    const frame = p.container.querySelector<HTMLElement>('.sp-venue');
    if (frame === null) throw new Error('no frame');
    const note = frame.firstElementChild;
    expect(note?.classList.contains('sp-visually-hidden')).toBe(true);
    expect(note?.textContent).toBe('This 3D map works with a pointer or touch. To choose seats with a keyboard or a screen reader, use the List view.');
    // In the order of Tab after the note: the switch's segments up to List, then Best available seats at the bar's end,
    // then the view, then its controls.
    const focusable = [...frame.querySelectorAll<HTMLElement>('button, [tabindex]:not([tabindex="-1"])')].filter((element) => shownNow(element) && (note?.compareDocumentPosition(element) ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING);
    const [map, three, list] = switchOf(p.container);
    expect(focusable.slice(0, 5)).toEqual([map, three, list, frame.querySelector('.sp-best-open'), fake.view.element]);
    // The note names List, and the List segment is the first stop after the note that is not the view shown or one before it.
    expect(focusable.find((element) => element !== map && element !== three)).toBe(list);
    // The 3D segment, which keeps the focus as the buyer presses it, has the note as its description: the note is heard
    // there, past the note's own place, and List is the next stop.
    const described = three?.getAttribute('aria-describedby') ?? '';
    expect(described).not.toBe('');
    expect(document.getElementById(described)).toBe(note);
    expect([map, list].map((one) => one?.hasAttribute('aria-describedby'))).toEqual([false, false]);
    expect(fake.view.element.getAttribute('role')).toBe('img');
    expect(fake.view.element.getAttribute('aria-label')).toBe('A 3D picture of the venue. The seat map and the list show the same seats.');
    expect(fake.view.element.tabIndex).toBe(0);
    expect(fake.view.element.querySelector('canvas')?.getAttribute('aria-hidden')).toBe('true');
    // The note is the frame's alone: the view in a host's panel goes without it.
    const panel = panelOf();
    p.picker.setVenuePanel(panel);
    p.picker.showView('map');
    expect(panel.textContent).not.toContain(text('venue3d.keyboardNote'));
    expect(panel.querySelector('[role="img"]')).toBe(fake.view.element);
  });

  it('the toggle reads "View from your seat" in the overview and "Whole venue" in the seat view, and is absent with nothing held', async () => {
    drawable();
    const fake = fakeModule();
    const p = await page({ venue3d: { load: fake.load }, initialView: 'venue3d' });
    await p.advance();
    const frame = p.container.querySelector<HTMLElement>('.sp-venue');
    if (frame === null) throw new Error('no frame');
    const toggle = toggleOf(frame);
    const caption = (): string => frame.querySelector('.sp-venue-caption')?.textContent ?? '';
    const refit = frame.querySelector<HTMLButtonElement>('.sp-venue-refit');
    if (refit === null) throw new Error('no refit');
    expect(shownNow(toggle)).toBe(false);
    expect(caption()).toBe(text('venue3d.wholeVenue') + text('venue3d.dragHint'));
    p.picker.toggleSeat('S1-B-3');
    await p.advance();
    expect(shownNow(toggle)).toBe(true);
    expect(toggle.textContent).toBe('Whole venue');
    expect(caption()).toBe('View from your seat' + join('Stalls', 'Row B', 'Seat 3'));
    toggle.click();
    expect(last(fake.view.shows)).toEqual(['overview']);
    expect(toggle.textContent).toBe('View from your seat');
    expect(caption()).toBe('Whole venue' + 'Drag to look around');
    toggle.click();
    expect(last(fake.view.shows)).toEqual(['seat', 'S1-B-3']);
    expect(toggle.textContent).toBe('Whole venue');
    // The zoom buttons and the refit, which shows once the buyer has moved the camera.
    const [zoomIn, zoomOut] = [...frame.querySelectorAll<HTMLButtonElement>('.sp-venue-zoom-in, .sp-venue-zoom-out')];
    expect([zoomIn?.textContent, zoomOut?.textContent, refit.textContent]).toEqual([text('map.zoomIn'), text('map.zoomOut'), text('venue3d.wholeVenue')]);
    zoomIn?.click();
    zoomOut?.click();
    expect(shownNow(refit)).toBe(false);
    fake.view.move();
    expect(shownNow(refit)).toBe(true);
    refit.click();
    expect(fake.view.calls).toEqual(['zoom 1', 'zoom -1', 'refit']);
    expect(shownNow(refit)).toBe(false);
    // Focus order: the toggle, the zoom buttons, the refit.
    fake.view.move();
    const order = [...frame.querySelectorAll<HTMLButtonElement>('.sp-venue-box button')].filter(shownNow);
    expect(order).toEqual([toggle, zoomIn, zoomOut, refit]);
  });

  it("viewFromSeat() from the map shows the 3D view at the view from the most recent seat of the hold, and viewFromSeat(seatId) at that seat of the hold's; it holds nothing", async () => {
    drawable();
    const fake = fakeModule();
    const changes: PickerView[] = [];
    const p = await page({ venue3d: { load: fake.load }, onViewChange: (view) => changes.push(view) });
    p.picker.toggleSeat('S1-B-3');
    await p.advance();
    p.picker.toggleSeat('S1-B-4');
    await p.advance();
    const sent = writes(p.service).length;
    expect([p.picker.getView(), fake.loads]).toEqual(['map', 0]);
    p.picker.viewFromSeat();
    expect(p.picker.getView()).toBe('venue3d');
    expect(changes).toEqual(['venue3d']);
    await p.advance();
    // The one view, mounted in the frame with picking on, opens at the seat's view.
    expect(fake.mounts).toBe(1);
    expect(p.container.contains(fake.view.element)).toBe(true);
    expect(last(fake.view.placements)?.picking).toBe(true);
    expect(fake.view.shows).toEqual([['seat', 'S1-B-4']]);
    // Back on the map, the view in a host's panel at the most recent seat: an older seat of the hold, by its id.
    const panel = panelOf();
    p.picker.setVenuePanel(panel);
    p.picker.showView('map');
    expect(panel.contains(fake.view.element)).toBe(true);
    p.picker.viewFromSeat('S1-B-3');
    expect(p.picker.getView()).toBe('venue3d');
    expect(changes).toEqual(['venue3d', 'map', 'venue3d']);
    expect(p.container.contains(fake.view.element)).toBe(true);
    expect(last(fake.view.placements)?.picking).toBe(true);
    expect(last(fake.view.shows)).toEqual(['seat', 'S1-B-3']);
    // Nothing held or given up, nothing sent, and no second view.
    await p.advance();
    expect(ids(p.picker.getHold()).sort()).toEqual(['S1-B-3', 'S1-B-4']);
    expect(writes(p.service)).toHaveLength(sent);
    expect([fake.loads, fake.mounts]).toEqual([1, 1]);
  });

  it("viewFromSeat() over the 3D view's whole venue flies to the view from the most recent seat of the hold, where showView('venue3d') does nothing", async () => {
    drawable();
    const fake = fakeModule();
    const changes: PickerView[] = [];
    const p = await page({ venue3d: { load: fake.load }, initialView: 'venue3d', onViewChange: (view) => changes.push(view) });
    await p.advance();
    for (const seat of ['S1-B-3', 'S1-B-4']) {
      p.picker.toggleSeat(seat);
      await p.advance();
    }
    const sent = writes(p.service).length;
    const shows = fake.view.shows;
    expect(last(shows)).toEqual(['seat', 'S1-B-4']);
    // The buyer goes back to the whole venue.
    const toggle = toggleOf(p.container);
    toggle.click();
    expect(last(shows)).toEqual(['overview']);
    const flown = shows.length;
    // The 3D view is shown already: showView('venue3d') changes nothing.
    p.picker.showView('venue3d');
    expect(shows).toHaveLength(flown);
    p.picker.viewFromSeat();
    expect(shows.slice(flown)).toEqual([['seat', 'S1-B-4']]);
    expect(toggle.textContent).toBe(text('venue3d.wholeVenue'));
    expect(p.container.querySelector('.sp-venue-caption')?.textContent).toBe(text('venue3d.fromSeat') + heldWordsOf(p.picker, 'S1-B-4'));
    expect([p.picker.getView(), changes]).toEqual(['venue3d', []]);
    await p.advance();
    expect(ids(p.picker.getHold()).sort()).toEqual(['S1-B-3', 'S1-B-4']);
    expect(writes(p.service)).toHaveLength(sent);
  });

  it('viewFromSeat(seatId) in the view from another seat flies to that seat of the hold, where the view stays as the state changes; with no id, to the most recent again', async () => {
    drawable();
    const fake = fakeModule();
    const p = await page({ venue3d: { load: fake.load }, initialView: 'venue3d' });
    await p.advance();
    for (const seat of ['S1-B-3', 'S1-B-4']) {
      p.picker.toggleSeat(seat);
      await p.advance();
    }
    const sent = writes(p.service).length;
    const shows = fake.view.shows;
    const caption = (): string => p.container.querySelector('.sp-venue-caption')?.textContent ?? '';
    expect(last(shows)).toEqual(['seat', 'S1-B-4']);
    p.picker.viewFromSeat('S1-B-3');
    expect(last(shows)).toEqual(['seat', 'S1-B-3']);
    expect(caption()).toBe(text('venue3d.fromSeat') + heldWordsOf(p.picker, 'S1-B-3'));
    // The countdown's seconds and the reads of the taken seats change the state: the view stays at the seat asked for.
    const flown = shows.length;
    await p.advance(6000);
    expect(shows).toHaveLength(flown);
    expect(caption()).toBe(text('venue3d.fromSeat') + heldWordsOf(p.picker, 'S1-B-3'));
    p.picker.viewFromSeat();
    expect(shows.slice(flown)).toEqual([['seat', 'S1-B-4']]);
    expect(p.picker.getView()).toBe('venue3d');
    expect(ids(p.picker.getHold()).sort()).toEqual(['S1-B-3', 'S1-B-4']);
    expect(writes(p.service)).toHaveLength(sent);
  });

  it('viewFromSeat does nothing with no seat held and no id, with a seat the hold does not have, where the picker has no 3D view or its 3D view failed, and once the picker is destroyed', async () => {
    drawable();
    const fake = fakeModule();
    const changes: PickerView[] = [];
    const statuses: string[] = [];
    const p = await page({ venue3d: { load: fake.load }, onViewChange: (view) => changes.push(view), onVenueStatus: statusOf(statuses) });
    // Nothing held: no view shown, nothing loaded, nothing told, nothing sent.
    p.picker.viewFromSeat();
    p.picker.viewFromSeat('S1-B-3');
    await p.advance();
    expect([p.picker.getView(), fake.loads, changes, statuses, writes(p.service)]).toEqual(['map', 0, [], [], []]);
    // A seat held: a seat the hold does not have is no seat to look from.
    p.picker.toggleSeat('S1-B-4');
    await p.advance();
    const sent = writes(p.service).length;
    p.picker.viewFromSeat('S1-B-3');
    await p.advance();
    expect([p.picker.getView(), fake.loads, changes]).toEqual(['map', 0, []]);
    expect(ids(p.picker.getHold())).toEqual(['S1-B-4']);
    // The view fails in a host's panel while the map is shown: nothing from the failure on, also before the picker has
    // taken the 3D view away.
    p.picker.setVenuePanel(panelOf());
    await p.advance();
    fake.view.fail('WEBGL_CONTEXT_LOST');
    p.picker.viewFromSeat();
    expect([p.picker.getView(), changes]).toEqual(['map', []]);
    await p.advance();
    expect(statuses).toEqual(['loading', 'failed WEBGL_CONTEXT_LOST']);
    p.picker.viewFromSeat();
    await p.advance();
    expect([p.picker.getView(), changes, fake.mounts]).toEqual(['map', [], 1]);
    expect(writes(p.service)).toHaveLength(sent);
    p.picker.destroy();
    // A picker with no 3D view.
    const none: PickerView[] = [];
    const q = await page({ onViewChange: (view) => none.push(view) });
    q.picker.toggleSeat('S1-B-3');
    await q.advance();
    q.picker.viewFromSeat();
    q.picker.viewFromSeat('S1-B-3');
    expect([q.picker.getView(), none, labels(q.container)]).toEqual(['map', [], [text('view.map'), text('view.list')]]);
    q.picker.destroy();
    // A picker destroyed: its container stays empty, and nothing is loaded or told.
    const later = fakeModule();
    const ended: PickerView[] = [];
    const r = await page({ venue3d: { load: later.load }, onViewChange: (view) => ended.push(view) });
    r.picker.toggleSeat('S1-B-3');
    await r.advance();
    r.picker.destroy();
    r.picker.viewFromSeat();
    await r.advance();
    expect([r.container.childNodes.length, ended, later.loads]).toEqual([0, [], 0]);
  });

  it('the view is inactive while neither in the frame nor in a panel, and while the document is hidden', async () => {
    drawable();
    const fake = fakeModule();
    const p = await page({ venue3d: { load: fake.load }, initialView: 'venue3d' });
    await p.advance();
    const view = fake.view;
    expect(view.active).toBe(true);
    visibility('hidden');
    expect(view.active).toBe(false);
    visibility('visible');
    expect(view.active).toBe(true);
    p.picker.showView('map');
    expect(view.active).toBe(false);
    const panel = panelOf();
    p.picker.setVenuePanel(panel);
    expect(view.active).toBe(true);
    visibility('hidden');
    expect(view.active).toBe(false);
    visibility('visible');
    expect(view.active).toBe(true);
    p.picker.setVenuePanel(null);
    expect(view.active).toBe(false);
    p.picker.showView('list');
    expect(view.active).toBe(false);
  });

  it('a module that comes after the 3D view stopped being shown, with no panel, is mounted where the view next lies, with the colours the page resolves there', async () => {
    drawable();
    const theme = { seatYours: 'red', venueColors: { A: 'blue' } };
    for (const next of ['frame', 'panel'] as const) {
      const fake = fakeModule();
      const loading = deferred<Venue3dModule>();
      let loads = 0;
      const load = (): Promise<Venue3dModule> => {
        loads += 1;
        return loading.promise;
      };
      const p = await page({ venue3d: { load }, theme });
      // The buyer opens 3D, and goes back to the map before the module comes.
      p.picker.showView('venue3d');
      p.picker.showView('map');
      loading.resolve(fake.module);
      await p.advance();
      expect(fake.mounts, next).toBe(0);
      const panel = panelOf();
      if (next === 'frame') p.picker.showView('venue3d');
      else p.picker.setVenuePanel(panel);
      await p.advance();
      expect([loads, fake.mounts], next).toEqual([1, 1]);
      expect((next === 'frame' ? p.container : panel).contains(fake.view.element), next).toBe(true);
      expect(last(fake.view.placements)?.picking, next).toBe(next === 'frame');
      const colours = fake.view.options.colours;
      expect([colours.yours, colours.marks.seatYours, colours.chairs], next).toEqual(['rgb(255, 0, 0)', 'rgb(255, 0, 0)', { A: 'rgb(0, 0, 255)' }]);
      p.picker.destroy();
    }
  });

  it("the 3D view's bar carries Best available seats, which opens and closes the best-available form in a popover as the map's does, and bestAvailableOpen says so; no form is left under the frame", async () => {
    drawable();
    const fake = fakeModule();
    const p = await page({ venue3d: { load: fake.load } });
    const now = (): boolean | undefined => p.picker.getState().bestAvailableOpen;
    expect(now()).toBe(false);
    p.picker.showView('venue3d');
    await p.advance();
    const root = p.container.querySelector<HTMLElement>('.sp-venue-mode');
    const open = root?.querySelector<HTMLButtonElement>('.sp-venue > .sp-overlay > .sp-overlay-end > .sp-best-open');
    const pop = root?.querySelector<HTMLElement>('.sp-venue > .sp-best-pop');
    if (root === null || root === undefined || open === null || open === undefined || pop === null || pop === undefined) throw new Error('no Best available in the 3D bar');
    expect(open.textContent).toBe(text('best.heading'));
    expect(open.getAttribute('aria-controls')).toBe(pop.id);
    // The one form of the view is in the popover, and none is in the view's own order under the frame.
    const form = root.querySelector<HTMLFormElement>('form.sp-best');
    expect(form?.parentElement).toBe(pop);
    expect(root.querySelectorAll('form.sp-best')).toHaveLength(1);
    expect([...root.children].some((child) => child.matches('form.sp-best'))).toBe(false);
    // Closed at first.
    expect(pop.hidden).toBe(true);
    expect(open.getAttribute('aria-expanded')).toBe('false');
    expect(now()).toBe(false);
    // The button opens it, the focus on its first control, and closes it.
    open.focus();
    open.click();
    expect(pop.hidden).toBe(false);
    expect(open.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(pop.querySelector('select'));
    expect(now()).toBe(true);
    open.click();
    expect(pop.hidden).toBe(true);
    expect(open.getAttribute('aria-expanded')).toBe('false');
    expect(now()).toBe(false);
    // The Escape key in it closes it, and the focus goes back to the button, as on the map.
    open.click();
    pop.querySelector('select')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(pop.hidden).toBe(true);
    expect(document.activeElement).toBe(open);
    expect(now()).toBe(false);
    // Another view shown closes it; shown again, the 3D view has it closed.
    open.click();
    expect(now()).toBe(true);
    p.picker.showView('map');
    expect(pop.hidden).toBe(true);
    expect(now()).toBe(false);
    p.picker.showView('venue3d');
    expect(pop.hidden).toBe(true);
    expect(now()).toBe(false);
  });

  it("a press on the 3D view's stage closes its popover, as a press on the map's canvas closes the map's; a press in the popover leaves it open", async () => {
    drawable();
    const fake = fakeModule();
    const p = await page({ venue3d: { load: fake.load }, initialView: 'venue3d' });
    await p.advance();
    const open = p.container.querySelector<HTMLButtonElement>('.sp-venue-mode .sp-venue .sp-best-open');
    const pop = p.container.querySelector<HTMLElement>('.sp-venue-mode .sp-venue > .sp-best-pop');
    const stage = p.container.querySelector<HTMLElement>('.sp-venue-mode .sp-venue > .sp-venue-stage');
    if (open === null || pop === null || stage === null) throw new Error('no Best available in the 3D bar');
    const drawing = fake.view.element;
    expect(stage.contains(drawing)).toBe(true);
    const press = (target: Element): void => {
      target.dispatchEvent(new Event('pointerdown', { bubbles: true, cancelable: true }));
      target.dispatchEvent(new Event('pointerup', { bubbles: true, cancelable: true }));
    };
    open.click();
    expect(pop.hidden).toBe(false);
    // A press in the popover, on its form: it stays open.
    press(pop.querySelector('select') ?? pop);
    expect(pop.hidden).toBe(false);
    expect(p.picker.getState().bestAvailableOpen).toBe(true);
    // A press on the view, where the buyer turns the camera or picks a chair: it closes.
    press(drawing);
    expect(pop.hidden).toBe(true);
    expect(open.getAttribute('aria-expanded')).toBe('false');
    expect(p.picker.getState().bestAvailableOpen).toBe(false);
    // And on the stage round the view, its controls among it, as the whole of the map's canvas does.
    open.click();
    expect(pop.hidden).toBe(false);
    press(stage);
    expect(pop.hidden).toBe(true);
    expect(p.picker.getState().bestAvailableOpen).toBe(false);
    expect(writes(p.service)).toEqual([]);
  });

  it("a hold its request made closes the 3D view's popover, and the focus that was in it goes back to its button, as on the map; a refused request leaves it open", async () => {
    drawable();
    const fake = fakeModule();
    const p = await page({ venue3d: { load: fake.load }, initialView: 'venue3d' });
    await p.advance();
    const open = p.container.querySelector<HTMLButtonElement>('.sp-venue-mode .sp-venue .sp-best-open');
    const pop = p.container.querySelector<HTMLElement>('.sp-venue-mode .sp-venue > .sp-best-pop');
    if (open === null || pop === null) throw new Error('no Best available in the 3D bar');
    const now = (): boolean | undefined => p.picker.getState().bestAvailableOpen;
    const submit = (): void => {
      pop.querySelector<HTMLFormElement>('form.sp-best')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    };
    // Refused: every seat of the category is taken by someone else meanwhile, and the popover stays open for another try.
    open.click();
    p.service.failNext('createHold', { ok: false, code: 'SEAT_NOT_AVAILABLE' });
    submit();
    await p.advance(500);
    expect(p.picker.getHold()).toBeNull();
    expect(pop.hidden).toBe(false);
    expect(now()).toBe(true);
    // Held: closed, and the focus back on the button.
    pop.querySelector<HTMLElement>('select')?.focus();
    submit();
    await p.advance(500);
    expect(p.picker.getHold()?.seats.length).toBeGreaterThan(0);
    expect(pop.hidden).toBe(true);
    expect(document.activeElement).toBe(open);
    expect(now()).toBe(false);
  });

  it("openBestAvailable in the 3D view opens its popover with the category chosen, and gives the focus back as it closes to the element that had it, as on the map", async () => {
    drawable();
    const fake = fakeModule();
    const p = await page({ venue3d: { load: fake.load }, initialView: 'venue3d' });
    await p.advance();
    const pop = p.container.querySelector<HTMLElement>('.sp-venue-mode .sp-venue > .sp-best-pop');
    if (pop === null) throw new Error('no popover in the 3D view');
    const host = document.createElement('button');
    host.type = 'button';
    document.body.append(host);
    host.focus();
    p.picker.openBestAvailable('B');
    expect(pop.hidden).toBe(false);
    expect(pop.querySelector<HTMLSelectElement>('select')?.value).toBe('B');
    expect(pop.contains(document.activeElement)).toBe(true);
    expect(p.picker.getState().bestAvailableOpen).toBe(true);
    pop.querySelector('select')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(pop.hidden).toBe(true);
    expect(document.activeElement).toBe(host);
    expect(p.picker.getState().bestAvailableOpen).toBe(false);
  });

  it("closeBestAvailable closes the 3D view's popover, the focus that was in it going back to its button as the Escape key gives it, and turns bestAvailableOpen false; with it closed, it does nothing", async () => {
    drawable();
    const fake = fakeModule();
    const p = await page({ venue3d: { load: fake.load }, initialView: 'venue3d' });
    await p.advance();
    const open = p.container.querySelector<HTMLButtonElement>('.sp-venue-mode .sp-venue .sp-best-open');
    const pop = p.container.querySelector<HTMLElement>('.sp-venue-mode .sp-venue > .sp-best-pop');
    if (open === null || pop === null) throw new Error('no Best available in the 3D bar');
    open.focus();
    open.click();
    expect(pop.contains(document.activeElement)).toBe(true);
    expect(p.picker.getState().bestAvailableOpen).toBe(true);
    p.picker.closeBestAvailable();
    expect(pop.hidden).toBe(true);
    expect(open.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(open);
    expect(p.picker.getState().bestAvailableOpen).toBe(false);
    // Closed already: nothing moves.
    const state = p.picker.getState();
    p.picker.closeBestAvailable();
    expect(pop.hidden).toBe(true);
    expect(document.activeElement).toBe(open);
    expect(p.picker.getState()).toBe(state);
    expect(writes(p.service)).toEqual([]);
  });

  it("the box the view moves in carries the theme's custom properties, so that its controls in a host's panel are drawn in the host's theme", async () => {
    drawable();
    const fake = fakeModule();
    const p = await page({ venue3d: { load: fake.load }, theme: { focusRing: 'red', font: 'Georgia, serif' } });
    const panel = panelOf();
    p.picker.setVenuePanel(panel);
    await p.advance();
    const box = panel.querySelector<HTMLElement>('.sp-venue-box');
    if (box === null) throw new Error('no box in the panel');
    expect([box.style.getPropertyValue('--sp-focus-ring'), box.style.getPropertyValue('--sp-font')]).toEqual(['red', 'Georgia, serif']);
  });

  it('the 3D key lists the marks of the levels it shows, then each category with its name, its price and a chair in the colour the view draws its chairs, unless legendCategories is false', async () => {
    drawable();
    const categoryText = { A: { name: 'Band A', price: 'CA$25.00' }, B: { name: 'Band B', price: 'CA$15.00' } };
    const keyOf = (root: ParentNode): string[] => [...root.querySelectorAll('.sp-venue-foot .sp-legend li')].map((item) => item.textContent ?? '');
    const fake = fakeModule();
    const p = await page({ venue3d: { load: fake.load }, initialView: 'venue3d', categoryText, theme: { venueColors: { A: 'blue' } } });
    await p.advance();
    const bands = [join('Band A', 'CA$25.00'), join('Band B', 'CA$15.00')];
    expect(keyOf(p.container)).toEqual([text('seat.yours'), text('seat.wheelchair'), text('seat.companion'), ...bands]);
    const items = [...p.container.querySelectorAll('.sp-venue-foot .sp-legend li')].slice(-2);
    expect(items.map((item) => item.querySelector('svg.sp-venue-chair path')?.getAttribute('fill'))).toEqual(['rgb(0, 0, 255)', '#D4D4D8']);
    expect(items.map((item) => [...item.children].map((child) => child.tagName.toLowerCase()))).toEqual([
      ['svg', 'span'],
      ['svg', 'span'],
    ]);
    p.picker.destroy();
    // Without the categories, the marks alone.
    const none = fakeModule();
    const q = await page({ venue3d: { load: none.load }, initialView: 'venue3d', categoryText, legendCategories: false });
    await q.advance();
    expect(keyOf(q.container)).toEqual([text('seat.yours'), text('seat.wheelchair'), text('seat.companion')]);
    q.picker.destroy();
    // The marks of the levels the view shows: over the whole venue, the shown level and those under it; from a seat, all.
    const two = fakeModule();
    const r = await page({ venue3d: { load: two.load }, initialView: 'venue3d' }, BALCONY);
    await r.advance();
    expect(keyOf(r.container)).toEqual([text('seat.yours'), text('seat.wheelchair'), text('seat.companion'), 'Stalls', 'Balcony']);
    r.picker.toggleSeat('SL-B-2');
    await r.advance();
    expect(last(two.view.shows)).toEqual(['seat', 'SL-B-2']);
    expect(keyOf(r.container)).toEqual([text('seat.yours'), text('seat.wheelchair'), text('seat.companion'), text('seat.restrictedView'), 'Stalls', 'Balcony']);
  });

  it("the 3D key keeps Taken once a taken seat has been known, as the view closes the section it is in and opens it again, over the whole venue: on theatre-50, split, with a seat taken only in the circle, S2, which the view opens and closes as its camera moves", async () => {
    drawable();
    const fake = fakeModule();
    const p = await page({ venue3d: { load: fake.load }, initialView: 'venue3d' }, THEATRE, true);
    p.service.takeAsOther(['S2-D-5']);
    await p.advance();
    // Over the whole venue the view has the stalls read, as the real one opens the places in its picture: none taken.
    fake.view.store.openSection('S1');
    await p.advance(1000);
    expect(keyItems(p.container)).not.toContain(text('seat.taken'));
    const over = await circleCycles(p, fake, 2);
    expect(over.every((key) => key.includes(text('seat.taken'))), JSON.stringify(over)).toBe(true);
    expect(new Set(over.map((key) => JSON.stringify(key))).size).toBe(1);
  });

  it("the 3D key lists no Taken where the only taken seat it knows of is the buyer's own, held, which the section's document lists, as every document does, and keeps Taken once another's taken seat has been known from the seat, as the view closes the section it is in and opens it again, as a step back and in does: on theatre-50, split, from Stalls Row A Seat 5, held, with a seat taken only in the circle, S2", async () => {
    drawable();
    const fake = fakeModule();
    const p = await page({ venue3d: { load: fake.load }, initialView: 'venue3d' }, THEATRE, true);
    p.service.takeAsOther(['S2-D-5']);
    await p.advance();
    fake.view.store.openSection('S1');
    await p.advance(1000);
    p.picker.toggleSeat('S1-A-5');
    await p.advance(1000);
    expect(last(fake.view.shows)).toEqual(['seat', 'S1-A-5']);
    // The stalls read again, their document listing the buyer's seat: the key, which knows it is theirs, lists no Taken.
    await p.advance(6000);
    expect([...(p.picker.getState().taken.S1 ?? [])]).toEqual(['S1-A-5']);
    expect(keyItems(p.container)).not.toContain(text('seat.taken'));
    // From the seat, the circle's taken seat lists Taken, and the key does not change as the circle is opened and closed.
    const seat = await circleCycles(p, fake, 3);
    expect(seat.every((key) => key.includes(text('seat.taken'))), JSON.stringify(seat)).toBe(true);
    expect(new Set(seat.map((key) => JSON.stringify(key))).size).toBe(1);
  });

  it("the 3D key lists Taken for a seat the buyer gave up that another takes before the next poll, from that poll, which reads its section, and the view is handed it as taken, though the section's v is what it was when its document listed the buyer's seat; one nobody takes is handed as free after it: on theatre-50, split, Stalls Row A Seat 5", async () => {
    drawable();
    /** A frame with Stalls Row A Seat 5 held, the stalls read while it was, and given up; and how its view draws the seat. */
    const givenUp = async (): Promise<{ p: Page; drawn: () => string }> => {
      const fake = fakeModule();
      const p = await page({ venue3d: { load: fake.load }, initialView: 'venue3d' }, THEATRE, true);
      const drawn = (): string => {
        const handed = fake.view.handed;
        if (handed === undefined) throw new Error('the view was handed no state');
        return seatStates(...handed)('S1-A-5');
      };
      fake.view.store.openSection('S1');
      await p.advance(1000);
      p.picker.toggleSeat('S1-A-5');
      await p.advance(6000);
      expect([...(p.picker.getState().taken.S1 ?? [])]).toEqual(['S1-A-5']);
      expect(keyItems(p.container)).not.toContain(text('seat.taken'));
      p.picker.toggleSeat('S1-A-5');
      await p.advance();
      expect(p.picker.getState().hold).toBeNull();
      expect(p.picker.getState().taken.S1?.size).toBe(0);
      expect(drawn()).toBe('free');
      expect(keyItems(p.container)).not.toContain(text('seat.taken'));
      return { p, drawn };
    };
    const given = await givenUp();
    given.p.service.takeAsOther(['S1-A-5']);
    await given.p.advance(2000);
    expect([...(given.p.picker.getState().taken.S1 ?? [])]).toEqual(['S1-A-5']);
    expect(given.drawn()).toBe('taken');
    expect(keyItems(given.p.container)).toContain(text('seat.taken'));
    // Nobody takes it.
    const plain = await givenUp();
    await plain.p.advance(2000);
    expect(plain.p.picker.getState().taken.S1?.size).toBe(0);
    expect(plain.drawn()).toBe('free');
    expect(keyItems(plain.p.container)).not.toContain(text('seat.taken'));
  });

  it("the 3D view is handed a seat the buyer gave up as free, its key lists no Taken, and a tap holds it again, where the view closed the seat's section and opened it again while it was held, before the next read of availability, so that the document read then lists it with the v of the hold, and nobody takes it: the document read at the next poll after the release lists it free; on theatre-50, split, Stalls Row A Seat 5", async () => {
    drawable();
    const fake = fakeModule();
    const p = await page({ venue3d: { load: fake.load }, initialView: 'venue3d' }, THEATRE, true);
    const drawn = (): string => {
      const handed = fake.view.handed;
      if (handed === undefined) throw new Error('the view was handed no state');
      return seatStates(...handed)('S1-A-5');
    };
    fake.view.store.openSection('S1');
    await p.advance(2000);
    p.picker.toggleSeat('S1-A-5');
    await p.advance(50);
    expect(ids(p.picker.getState().hold)).toEqual(['S1-A-5']);
    expect(last(fake.view.shows)).toEqual(['seat', 'S1-A-5']);
    // The camera's flight to the seat closes the stalls and opens them again.
    fake.view.store.closeSection('S1');
    await p.advance(50);
    fake.view.store.openSection('S1');
    await p.advance(50);
    expect(drawn()).toBe('yours');
    expect(p.picker.getState().taken.S1?.has('S1-A-5')).toBe(true);
    p.picker.toggleSeat('S1-A-5');
    await p.advance(50);
    expect(p.picker.getState().hold).toBeNull();
    const states: string[] = [];
    const keys = new Set<string>();
    for (let k = 0; k < 15; k += 1) {
      await p.advance(2000);
      states.push(drawn());
      keys.add(JSON.stringify(keyItems(p.container)));
    }
    expect(states).toEqual(states.map(() => 'free'));
    expect([...keys].some((key) => key.includes(text('seat.taken'))), [...keys].join(' ')).toBe(false);
    const creates = p.service.calls.filter((call) => call.method === 'createHold').length;
    fake.view.tap('S1-A-5', 'mouse', 60);
    await p.advance(500);
    expect(p.service.calls.filter((call) => call.method === 'createHold')).toHaveLength(creates + 1);
    expect(ids(p.picker.getState().hold)).toEqual(['S1-A-5']);
  });

  it("the 3D key lists no Taken for a seat on its way into the buyer's hold that the section's document lists, read after the request reached the service and before its answer came, nor once the hold is answered; where the request is refused, the seat being another buyer's, it lists Taken after the next read: on theatre-50, split, Stalls Row A Seat 5", async () => {
    drawable();
    const keyed = async (gate: Promise<unknown>): Promise<Page> => {
      const fake = fakeModule();
      const made = await page({ venue3d: { load: fake.load }, initialView: 'venue3d' }, THEATRE, true, heldBack(gate));
      fake.view.store.openSection('S1');
      await made.advance(1000);
      return made;
    };
    const answer = deferred<undefined>();
    const p = await keyed(answer.promise);
    p.picker.toggleSeat('S1-A-5');
    await p.advance(6000);
    expect(p.picker.getState().hold).toBeNull();
    expect(p.picker.getState().pending.add).toEqual(['S1-A-5']);
    expect([...(p.picker.getState().taken.S1 ?? [])]).toEqual(['S1-A-5']);
    expect(keyItems(p.container)).not.toContain(text('seat.taken'));
    answer.resolve(undefined);
    await p.advance();
    expect(ids(p.picker.getState().hold)).toEqual(['S1-A-5']);
    expect(keyItems(p.container)).not.toContain(text('seat.taken'));
    // Another buyer took the seat before the request reached the service, which refuses it.
    const refusal = deferred<undefined>();
    const lost = await keyed(refusal.promise);
    lost.service.takeAsOther(['S1-A-5']);
    lost.picker.toggleSeat('S1-A-5');
    await lost.advance(6000);
    expect(lost.picker.getState().pending.add).toEqual(['S1-A-5']);
    expect([...(lost.picker.getState().taken.S1 ?? [])]).toEqual(['S1-A-5']);
    expect(keyItems(lost.container)).not.toContain(text('seat.taken'));
    refusal.resolve(undefined);
    await lost.advance(6000);
    expect(lost.picker.getState().hold).toBeNull();
    expect(lost.picker.getState().pending.add).toEqual([]);
    expect([...(lost.picker.getState().taken.S1 ?? [])]).toEqual(['S1-A-5']);
    expect(keyItems(lost.container)).toContain(text('seat.taken'));
  });

  it("the 3D key keeps the mark of a wheelchair space, a companion seat and a restricted view once a seat with it has been known, as the view closes the section it is in and opens it again, over the whole venue and from a seat: on balcony-2-levels, split, whose flags stand in the stalls' left section, SL, and the balcony's, BL and BR", async () => {
    drawable();
    const keyOf = (root: ParentNode): string[] => [...root.querySelectorAll('.sp-venue-foot .sp-legend li')].map((item) => item.textContent ?? '');
    const flags = [text('seat.wheelchair'), text('seat.companion'), text('seat.restrictedView')];
    const flagsIn = (key: readonly string[]): string[] => flags.filter((flag) => key.includes(flag));
    const fake = fakeModule();
    const p = await page({ venue3d: { load: fake.load }, initialView: 'venue3d' }, BALCONY, true);
    await p.advance();
    // Over the whole venue, the stalls shown, no flag is known until a section with one is read.
    expect(flagsIn(keyOf(p.container))).toEqual([]);
    /** The keys while the view opens these places and closes them again, `times` times. */
    async function cycles(places: readonly string[], times: number): Promise<string[][]> {
      const keys: string[][] = [];
      for (let k = 0; k < times; k += 1) {
        for (const place of places) fake.view.store.openSection(place);
        await p.advance(1000);
        for (const place of places) expect(p.picker.getState().sections[place], place).toBeDefined();
        keys.push(keyOf(p.container));
        for (const place of places) fake.view.store.closeSection(place);
        await p.advance(1000);
        for (const place of places) expect(p.picker.getState().sections[place], place).toBeUndefined();
        keys.push(keyOf(p.container));
      }
      return keys;
    }
    const over = await cycles(['SL'], 2);
    expect(over.map(flagsIn), JSON.stringify(over)).toEqual(over.map(() => flags.slice(0, 2)));
    expect(new Set(over.map((key) => JSON.stringify(key))).size).toBe(1);
    // From Stalls Right Row B Seat 2, held, every level shown: the balcony's restricted view joins once a section of the
    // balcony is read, and each mark stays as the view opens and closes SL, BL and BR.
    fake.view.store.openSection('SR');
    await p.advance(1000);
    p.picker.toggleSeat('SR-B-2');
    await p.advance(1000);
    expect(last(fake.view.shows)).toEqual(['seat', 'SR-B-2']);
    const seat = await cycles(['SL', 'BL', 'BR'], 3);
    expect(seat.map(flagsIn), JSON.stringify(seat)).toEqual(seat.map(() => flags));
    expect(new Set(seat.map((key) => JSON.stringify(key))).size).toBe(1);
  });

  it("the 3D key forgets the flags and the taken seats it has known once the map names another chart: on balcony-2-levels, whole, with another buyer's seat held in the stalls' right section, the new chart has no flagged seat and the seat is given up", async () => {
    drawable();
    const plain = flagged(BALCONY, { 'SL-A-1': [], 'SL-A-2': [], 'BL-B-6': [], 'BR-B-1': [] });
    let changed = false;
    const adapt = (inner: SeatingAdapter): SeatingAdapter =>
      override(inner, {
        readMap: async () => {
          const result = await inner.readMap();
          return result.ok && changed ? { ok: true, value: { ...result.value, chartHash: 'f'.repeat(64) } } : result;
        },
        readChart: async (map) => (changed ? { ok: true, value: plain } : inner.readChart(map)),
      });
    const fake = fakeModule();
    const p = await page({ venue3d: { load: fake.load }, initialView: 'venue3d' }, BALCONY, false, adapt);
    const other = p.service.adapter('buyer-2');
    const asked = other.createHold({ seats: ['SR-A-3'] }, fresh());
    await p.advance();
    const hold = ok(await asked);
    fake.view.store.openSection('SR');
    await p.advance(2000);
    expect(keyItems(p.container)).toEqual(expect.arrayContaining([text('seat.taken'), text('seat.wheelchair'), text('seat.companion')]));
    changed = true;
    const released = other.releaseHold(hold.holdId, fresh());
    await p.advance();
    ok(await released);
    await p.advance(12_000);
    const state = p.picker.getState();
    expect(state.map?.chartHash).toBe('f'.repeat(64));
    const sections = Object.values(state.sections).flatMap((section) => (section === undefined ? [] : [section]));
    expect(sections.map((section) => section.id).sort()).toEqual(['BL', 'BR', 'SL', 'SR']);
    expect(sections.flatMap((section) => section.rows.flatMap((row) => row.seats)).filter((seat) => (seat.flags ?? []).length > 0)).toEqual([]);
    expect(state.taken.SR?.size).toBe(0);
    const key = keyItems(p.container);
    for (const gone of [text('seat.taken'), text('seat.wheelchair'), text('seat.companion'), text('seat.restrictedView')]) expect(key, JSON.stringify(key)).not.toContain(gone);
  });

  it("picker.css lays the 3D view's canvas out of the flow in the frame alone, as the map's: under the frame's stage, so that a host's panel, whose box carries .sp-list too, keeps its canvas in the flow", () => {
    const source = readFileSync(new NodeUrl('../picker.css', import.meta.url), 'utf8');
    const rules = [...source.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector = '', body = '']) => ({ selector: selector.trim(), body }));
    const canvasRules = rules.filter((rule) => rule.selector.split(',').some((part) => /\.sp-venue-view\s*>\s*canvas/.test(part)));
    expect(canvasRules.map((rule) => rule.selector)).toEqual(['.sp-list .sp-venue-stage .sp-venue-view > canvas']);
    const declared = Object.fromEntries(
      (canvasRules[0]?.body ?? '')
        .split(';')
        .map((declaration) => declaration.split(':').map((part) => part.trim()))
        .filter(([name]) => name !== undefined && name !== ''),
    );
    expect(declared).toEqual({ position: 'absolute', top: '0', left: '0' });
  });

  it("with picker.css on the page, the view's canvas is out of the flow in the 3D view's frame, so that the frame follows a host's height down, and in the flow in a host's panel, where a panel of no height of its own takes the canvas's", async () => {
    const sheet = document.createElement('style');
    sheet.textContent = readFileSync(new NodeUrl('../picker.css', import.meta.url), 'utf8');
    document.head.append(sheet);
    try {
      drawable();
      const fake = fakeModule();
      const { picker, container, advance } = await page({ venue3d: { load: fake.load }, initialView: 'venue3d' });
      await advance();
      const canvas = fake.view.element.querySelector('canvas');
      if (canvas === null) throw new Error('no canvas');
      expect(container.querySelector('.sp-venue-stage')?.contains(canvas)).toBe(true);
      expect(getComputedStyle(canvas).position).toBe('absolute');
      const panel = panelOf();
      picker.setVenuePanel(panel);
      picker.showView('map');
      expect(panel.contains(canvas)).toBe(true);
      expect(getComputedStyle(canvas).position).not.toBe('absolute');
      picker.showView('venue3d');
      expect(container.querySelector('.sp-venue-stage')?.contains(canvas)).toBe(true);
      expect(getComputedStyle(canvas).position).toBe('absolute');
    } finally {
      sheet.remove();
    }
  });
});
