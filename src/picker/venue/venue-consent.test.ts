// @vitest-environment jsdom
// The questions before an accessible seat, driven through the real 3D view
// (`open-seatmap/venue3d`, three's renderer replaced by the stand-in of
// `gl-rig.test.ts`) mounted inside a real picker on the mock service: an
// adapter that records every hold call it is made, and a host's question that
// is answered `false`, `true` or never. A click on the view's canvas is a
// buyer's: the point of the picture is the one the view's own pick takes for
// the seat, by the camera of its last frame. The module is handed none of
// the store's acts, only `openSection` and `closeSection` in a frozen object,
// and the state it is handed is frozen, with its questions, and each seat,
// its flags and the map, which the questions are decided by. A seat is held
// or given up only through a tap the module tells, which meets every check
// of the store and both questions. A module runs in the page and is code the
// host trusts: these tests hold what the picker hands it, not what a page
// lets it reach.

import { Vector3 } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Chart, Seat } from '../../format/index';
import { createMockService, type MockService } from '../../mock/index';
import { lastRenderer } from '../../venue3d/gl-rig.test';
import { pickSeat, seatBoxes } from '../../venue3d/picking';
import { drawnAt, geometryOf, tap } from '../../venue3d/view-rig.test';
import type { SeatingAdapter } from '../adapter';
import type { Venue3dModule, VenueView, VenueViewOptions } from '../api';
import { TAP_MS } from '../canvas/gestures';
import { RecordingContext } from '../canvas/recording-context';
import { createPicker, type AccessibleRequest, type Picker, type PickerOptions, type PickerState } from '../index';
import { BALCONY, FRESH, MIXED, T0, THEATRE, deferred, flagged, tampering } from '../rig.test';

vi.mock('three', async (importOriginal) => {
  const three = await importOriginal<typeof import('three')>();
  return { ...three, WebGLRenderer: (await import('../../venue3d/gl-rig.test')).fakeRenderers(three) };
});

const realGetContext = HTMLCanvasElement.prototype.getContext;
const made: Picker[] = [];
/** The size the real view takes from its element, as jsdom lays nothing out. */
const WIDTH = 1280;
const HEIGHT = 800;

afterEach(() => {
  for (const picker of made.splice(0)) picker.destroy();
  document.body.replaceChildren();
  HTMLCanvasElement.prototype.getContext = realGetContext;
  Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
  Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight');
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** A page that draws: a recording 2D context, a WebGL2 context the probe asks for, and the view's element 1280 by 800. */
function drawable(): void {
  HTMLCanvasElement.prototype.getContext = function getContext(kind: string) {
    if (kind === '2d') return new RecordingContext();
    if (kind === 'webgl2') return { getParameter: () => 16384, getExtension: () => ({ loseContext: () => undefined }) };
    return null;
  } as unknown as typeof realGetContext;
  vi.stubGlobal('CanvasRenderingContext2D', function CanvasRenderingContext2D() {});
  for (const [prop, size] of [
    ['clientWidth', WIDTH],
    ['clientHeight', HEIGHT],
  ] as const) {
    Object.defineProperty(HTMLElement.prototype, prop, {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList.contains('sp-venue-view') ? size : 0;
      },
    });
  }
}

const WRITES = ['createHold', 'changeHold', 'releaseHold'];

/** What the module was handed and what its view told the picker. */
interface Got {
  view?: VenueView;
  options?: VenueViewOptions;
  store?: object;
  /** Every tap the view told, as `[seatId, pointerType, pitchPx]`. */
  taps: [string, string, number][];
  mounts: number;
}

interface Page {
  service: MockService;
  container: HTMLElement;
  picker: Picker;
  /** The questions, the answers, the buyer's own steps and every hold call, in the order they came. */
  log: string[];
  /** Every hold call (a write) the adapter was made, as `adapter <method> <json>`. */
  holds: () => string[];
  gate: ReturnType<typeof vi.fn<(request: AccessibleRequest) => Promise<boolean>>>;
  /** The host's answers still to give, one for each time it was asked. */
  answers: { resolve: (value: boolean) => void }[];
  got: Got;
  advance: (ms?: number) => Promise<void>;
  canvas: () => HTMLCanvasElement;
  /** A buyer's click on the drawn seat; where the seats are drawn too close, the view's zoom, then a click again. */
  pick: (seatId: string, pointerType?: string) => Promise<void>;
}

/** An adapter that notes every call of a hold it is made, then hands it on. */
function recording(inner: SeatingAdapter, log: string[]): SeatingAdapter {
  return new Proxy(inner, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver) as unknown;
      if (typeof value !== 'function' || !String(prop).toLowerCase().includes('hold')) return value;
      return (...args: unknown[]) => {
        const shown = args.filter((arg) => typeof arg !== 'object' || arg === null || !('idempotencyKey' in arg || 'signal' in arg));
        log.push(`adapter ${String(prop)} ${JSON.stringify(shown)}`);
        return (value as (...given: unknown[]) => unknown).apply(target, args);
      };
    },
  });
}

interface PageOptions {
  chart?: Chart;
  split?: boolean;
  /** Called after each update the picker hands its view, with what the module was handed of the store, the state of that update and the module's options. */
  onUpdate?: (store: object, state: PickerState, given: VenueViewOptions) => void;
  /** A change of the service's adapter, before the hold calls are recorded. */
  wrap?: (inner: SeatingAdapter) => SeatingAdapter;
}

/** A picker on the 3D view, the real module mounted through a wrapper that notes what it is handed and what it tells. */
async function page(options: Partial<PickerOptions> = {}, { chart = THEATRE, split = false, onUpdate, wrap = (inner) => inner }: PageOptions = {}): Promise<Page> {
  drawable();
  vi.useFakeTimers({ now: T0 });
  const log: string[] = [];
  const answers: { resolve: (value: boolean) => void }[] = [];
  const gate = vi.fn<(request: AccessibleRequest) => Promise<boolean>>((request) => {
    log.push(`gate ${JSON.stringify(request)}`);
    const answer = deferred<boolean>();
    answers.push({
      resolve: (value) => {
        log.push(`gate-answer ${String(value)}`);
        answer.resolve(value);
      },
    });
    return answer.promise;
  });
  const service = createMockService({ chart, now: () => Date.now(), lifetimesMs: FRESH, split });
  const container = document.createElement('div');
  document.body.append(container);
  const real = await import('../../venue3d/index');
  const got: Got = { taps: [], mounts: 0 };
  const module: Venue3dModule = {
    mountVenueView: (element, store, given) => {
      got.mounts += 1;
      got.options = given;
      got.store = store;
      const inner = real.mountVenueView(element, store, {
        ...given,
        onSeatTap: (seatId, pointerType, pitch) => {
          got.taps.push([seatId, pointerType, pitch]);
          given.onSeatTap(seatId, pointerType, pitch);
        },
      });
      got.view =
        onUpdate === undefined
          ? inner
          : {
              ...inner,
              update: (state, held) => {
                inner.update(state, held);
                onUpdate(store, state, given);
              },
            };
      return got.view;
    },
  };
  const picker = createPicker(container, {
    adapter: recording(wrap(service.adapter('buyer-1')), log),
    venue3d: { load: () => Promise.resolve(module) },
    initialView: 'venue3d',
    confirmAccessibleRequest: gate,
    ...options,
  });
  made.push(picker);
  // What the buyer is asked, as it opens and closes, and what the host is asked.
  let question: string | null = null;
  let waiting: string | null = null;
  picker.subscribe(() => {
    const state = picker.getState();
    const asked = state.confirmation === null ? null : state.confirmation.seatId;
    if (asked !== question) log.push(asked === null ? 'question closed' : `question ${asked}`);
    question = asked;
    const host = state.awaitingHost === null ? null : JSON.stringify(state.awaitingHost);
    if (host !== waiting) log.push(host === null ? 'host-question closed' : `host-question ${host}`);
    waiting = host;
  });
  const advance = async (ms = 0): Promise<void> => {
    await vi.advanceTimersByTimeAsync(ms);
  };
  await advance();
  await advance();
  await advance(3000);
  const canvas = (): HTMLCanvasElement => {
    const found = got.view?.element.querySelector('canvas');
    if (found === null || found === undefined) throw new Error('no 3D canvas');
    return found;
  };
  /** A point of the picture the view's own pick takes for this seat, by the camera of its last frame. */
  const aim = (seatId: string, pointerType: string): { x: number; y: number } | null => {
    const drawn = lastRenderer().drawn;
    const camera = drawn[drawn.length - 1]?.camera;
    if (camera === undefined) return null;
    const g = geometryOf(picker.getState());
    const seat = g.seats.find((one) => one.id === seatId);
    if (seat === undefined) return null;
    const boxes = seatBoxes(g.seats);
    for (const up of [0.62, 0.45, 0.3, 0.15, 0.05, 0.8]) {
      for (const along of [0, 0.15, -0.15, 0.25, -0.25]) {
        const [x, y] = drawnAt(camera, new Vector3(seat.x + seat.facing[0] * along, seat.floor + up, seat.z + seat.facing[1] * along), WIDTH, HEIGHT);
        if (pickSeat(x, y, pointerType !== 'mouse', camera, WIDTH, HEIGHT, g.seats, boxes, () => true)?.seat.id === seatId) return { x, y };
      }
    }
    return null;
  };
  const pick = async (seatId: string, pointerType = 'mouse'): Promise<void> => {
    for (let k = 0; k < 5; k += 1) {
      const at = aim(seatId, pointerType);
      if (at === null) throw new Error(`${seatId}: no point of the picture picks it`);
      const before = got.taps.length;
      tap(canvas(), at.x, at.y, pointerType);
      const told = got.taps[before];
      if (told === undefined) throw new Error(`the view told no tap for ${seatId}`);
      if (told[0] !== seatId) throw new Error(`the view picked ${told[0]} for ${seatId}`);
      // A click the picker takes as a choice, not a zoom.
      if (told[2] >= (pointerType === 'mouse' ? 20 : 44)) return;
      await advance(1500);
    }
    throw new Error(`could not zoom to ${seatId}`);
  };
  const holds = (): string[] => log.filter((line) => WRITES.some((method) => line.startsWith(`adapter ${method} `)));
  return { service, container, picker, log, holds, gate, answers, got, advance, canvas, pick };
}

/** The yes of the wheelchair question in the foot of a view. */
const yesIn = (root: ParentNode, view: 'venue' | 'map' | 'list'): HTMLButtonElement => {
  const scope = view === 'venue' ? '.sp-venue-mode' : view === 'map' ? '.sp-map-view' : '.sp-list:not(.sp-map-view):not(.sp-venue-mode)';
  const found = root.querySelector<HTMLButtonElement>(`${scope} .sp-foot .sp-answer--yes`);
  if (found === null) throw new Error(`no yes in the ${view} foot`);
  return found;
};
const shown = (element: Element): boolean => element.closest('[hidden]') === null && element.isConnected;
/** The hold calls that name one of the seats. */
const holdsOf = (p: Page, ...seatIds: string[]): string[] => p.holds().filter((line) => seatIds.some((id) => line.includes(`"${id}"`)));

/** The seat of the state with this id: in a section read, or at a table of the index. */
function seatIn(state: PickerState, seatId: string): Seat | undefined {
  for (const section of Object.values(state.sections)) for (const row of section?.rows ?? []) for (const seat of row.seats) if (seat.id === seatId) return seat;
  for (const level of state.index?.levels ?? []) for (const table of level.tables ?? []) for (const seat of table.seats) if (seat.id === seatId) return seat;
  return undefined;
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

describe('the questions before an accessible seat, through the real 3D view in a picker', () => {
  it("a click on a wheelchair space in the 3D view asks the buyer, then the host, in that order; the host's never or false holds nothing; its true holds the space once", async () => {
    const p = await page();
    expect(p.got.mounts).toBe(1);
    expect(p.picker.getView()).toBe('venue3d');
    await p.pick('S1-A-1');
    expect(p.picker.getState().confirmation).toEqual({ kind: 'wheelchair', seatId: 'S1-A-1' });
    expect(p.gate).not.toHaveBeenCalled();
    expect(p.holds()).toEqual([]);
    const yes = yesIn(p.container, 'venue');
    expect(shown(yes)).toBe(true);
    p.log.push('buyer-yes');
    yes.click();
    expect(p.gate).toHaveBeenCalledTimes(1);
    expect(p.gate.mock.calls[0]?.[0]).toEqual({ kind: 'seat', seatId: 'S1-A-1', flags: ['wheelchair'], rule: 'reserved' });
    // The host never answers: nothing is held, through polls and a minute.
    await p.advance(60_000);
    expect(p.holds()).toEqual([]);
    expect(p.picker.getHold()).toBeNull();
    // The host says no.
    p.answers[0]?.resolve(false);
    await p.advance(100);
    expect(p.holds()).toEqual([]);
    expect(p.picker.getState().awaitingHost).toBeNull();
    expect(p.picker.getState().confirmation).toBeNull();
    // Again: the buyer's yes is kept for the run, and the host is asked again; its yes now holds the space, once.
    await p.pick('S1-A-1');
    expect(p.picker.getState().confirmation).toBeNull();
    expect(p.gate).toHaveBeenCalledTimes(2);
    await p.advance(5000);
    expect(p.holds()).toEqual([]);
    p.answers[1]?.resolve(true);
    await p.advance(100);
    expect(holdsOf(p, 'S1-A-1')).toHaveLength(1);
    expect(p.holds()).toHaveLength(1);
    const order = ['question S1-A-1', 'buyer-yes', 'gate {"kind":"seat"', 'gate-answer false', 'gate-answer true', 'adapter createHold'].map((prefix) => p.log.findIndex((line) => line.startsWith(prefix)));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("the list shown with the 3D view in a host's panel: a tap on the panel tells nothing, a pick handed to the picker there does nothing, and the buyer's yes in two views asks the host once", async () => {
    const p = await page();
    const panel = document.createElement('div');
    document.body.append(panel);
    p.picker.showView('list');
    p.picker.setVenuePanel(panel);
    await p.advance(500);
    expect(panel.contains(p.got.view?.element ?? null)).toBe(true);
    // A click and a finger's tap on the panel's canvas, where picking is off: the view tells no tap.
    const at = p.got.view?.project('S1-A-1');
    if (at === null || at === undefined) throw new Error('S1-A-1 is not drawn in the panel');
    const taps = p.got.taps.length;
    tap(p.canvas(), at.x, at.y, 'mouse');
    tap(p.canvas(), at.x, at.y, 'touch');
    expect(p.got.taps.length).toBe(taps);
    // A pick handed to the picker's own handler while the view is in the panel does nothing either.
    p.got.options?.onSeatTap('S1-A-1', 'mouse', 60);
    expect(p.picker.getState().confirmation).toBeNull();
    expect(p.gate).not.toHaveBeenCalled();
    // A press in the list asks the question, in the list's foot.
    await pressInList(p, 'S1', 'S1-A-1');
    expect(p.picker.getState().confirmation?.seatId).toBe('S1-A-1');
    // The panel's canvas again while the question is open: nothing.
    tap(p.canvas(), at.x, at.y, 'mouse');
    expect(p.got.taps.length).toBe(taps);
    expect(p.picker.getState().confirmation?.seatId).toBe('S1-A-1');
    // The list's yes, then in the same turn the 3D view shown and its yes pressed too: the host is asked once.
    yesIn(p.container, 'list').click();
    p.picker.showView('venue3d');
    yesIn(p.container, 'venue').click();
    expect(p.gate).toHaveBeenCalledTimes(1);
    // A click on the space in the 3D view while the host thinks asks the host again, and its first answer counts no more.
    await p.advance(1500);
    await p.pick('S1-A-1');
    expect(p.gate).toHaveBeenCalledTimes(2);
    p.answers[0]?.resolve(true);
    await p.advance(200);
    expect(p.holds()).toEqual([]);
    p.answers[1]?.resolve(false);
    await p.advance(200);
    expect(p.holds()).toEqual([]);
    // The handle's toggle with the 3D view shown, the buyer's yes already given: the host is asked again.
    p.picker.toggleSeat('S1-A-1');
    expect(p.gate).toHaveBeenCalledTimes(3);
    // A press in the list on the same space while the host thinks asks a fourth time, and the third answer counts no more.
    p.picker.showView('list');
    await p.advance(100);
    p.container.querySelector<HTMLButtonElement>('button[data-seat="S1-A-1"]')?.click();
    expect(p.gate).toHaveBeenCalledTimes(4);
    p.answers[2]?.resolve(true);
    await p.advance(200);
    expect(p.holds()).toEqual([]);
    p.answers[3]?.resolve(false);
    await p.advance(200);
    expect(p.holds()).toEqual([]);
  });

  it('a pick that names no seat the picker has read, a flagged seat of a section not read among them, asks nothing, holds nothing and throws nothing; once read, the same seat meets the question', async () => {
    const chart = flagged(BALCONY, { 'BL-A-1': ['wheelchair'], 'BL-A-2': ['companion'] });
    const p = await page({}, { chart, split: true });
    expect(p.picker.getState().level).toBe('stalls');
    expect(p.picker.getState().sections.BL).toBeUndefined();
    const onSeatTap = p.got.options?.onSeatTap;
    if (onSeatTap === undefined) throw new Error('the module was handed no options');
    for (const id of ['BL-A-1', 'BL-A-2', 'NOPE-1', '__proto__', 'constructor', 'toString', '']) expect(() => onSeatTap(id, 'mouse', 60)).not.toThrow();
    for (const bad of [123, null, undefined, {}, ['BL-A-1']]) expect(() => onSeatTap(bad as unknown as string, 'mouse', 60)).not.toThrow();
    await p.advance(2000);
    expect(p.picker.getState().confirmation).toBeNull();
    expect(p.picker.getState().awaitingHost).toBeNull();
    expect(p.gate).not.toHaveBeenCalled();
    expect(p.holds()).toEqual([]);
    // The handle's toggle and a removal of a seat never held: nothing either.
    p.picker.toggleSeat('BL-A-1');
    p.picker.removeSeat('BL-A-1');
    await p.advance(500);
    expect(p.picker.getState().confirmation).toBeNull();
    expect(p.holds()).toEqual([]);
    expect(p.gate).not.toHaveBeenCalled();
    // The section read, through the call the module is handed: the same pick now meets the buyer's question, and holds nothing.
    const handed = p.got.store as { openSection: (sectionId: string) => void } | undefined;
    handed?.openSection('BL');
    await p.advance(500);
    expect(p.picker.getState().sections.BL).toBeDefined();
    onSeatTap('BL-A-1', 'mouse', 60);
    expect(p.picker.getState().confirmation?.seatId).toBe('BL-A-1');
    expect(p.gate).not.toHaveBeenCalled();
    await p.advance(1000);
    expect(p.holds()).toEqual([]);
  });

  it("a lost context with the buyer's question open: a tap in the same turn is dropped, the question is kept and answered in the map's foot, and nothing is held without both answers", async () => {
    const p = await page();
    await p.pick('S1-A-1');
    expect(p.picker.getState().confirmation?.seatId).toBe('S1-A-1');
    const canvas = p.canvas();
    const at = p.got.view?.project('S1-A-2');
    canvas.dispatchEvent(new Event('webglcontextlost'));
    // The same turn: a click on the canvas, and a pick handed to the picker's own handler, which would take the question back.
    if (at !== null && at !== undefined) tap(canvas, at.x, at.y, 'mouse');
    p.got.options?.onSeatTap('S1-A-1', 'mouse', 60);
    expect(p.picker.getState().confirmation?.seatId).toBe('S1-A-1');
    await p.advance(100);
    expect(p.picker.getView()).toBe('map');
    expect(p.got.view?.element.isConnected).toBe(false);
    // The question is what it was, and shown in the map's foot.
    expect(p.picker.getState().confirmation?.seatId).toBe('S1-A-1');
    const yes = yesIn(p.container, 'map');
    expect(shown(yes)).toBe(true);
    expect(p.holds()).toEqual([]);
    yes.click();
    expect(p.gate).toHaveBeenCalledTimes(1);
    await p.advance(30_000);
    expect(p.holds()).toEqual([]);
    p.answers[0]?.resolve(false);
    await p.advance(100);
    expect(p.holds()).toEqual([]);
    expect(p.picker.getState().confirmation).toBeNull();
    expect(p.picker.getState().awaitingHost).toBeNull();
  });

  it("the real module is handed only openSection and closeSection, frozen: one that reaches for any other call of the store finds none, and the buyer's question stays theirs to answer", async () => {
    const reached: string[] = [];
    const p = await page(
      { confirmAccessibleRequest: undefined },
      {
        onUpdate: (store) => {
          for (const name of ['acceptConfirmation', 'toggleSeat', 'requestBestAvailable', 'releaseHold', 'removeSeat', 'setLevel', 'getState', 'subscribe']) {
            const call = Reflect.get(store, name) as unknown;
            if (typeof call === 'function') {
              reached.push(name);
              if (name === 'acceptConfirmation') (call as () => void)();
            }
          }
        },
      },
    );
    const handed = p.got.store;
    if (handed === undefined) throw new Error('the module was handed nothing');
    expect(Object.isFrozen(handed)).toBe(true);
    expect(Reflect.ownKeys(handed).map(String).sort()).toEqual(['closeSection', 'openSection']);
    await p.pick('S1-A-1');
    await p.advance(500);
    expect(reached).toEqual([]);
    expect(p.picker.getState().confirmation).toEqual({ kind: 'wheelchair', seatId: 'S1-A-1' });
    expect(p.holds()).toEqual([]);
    expect(p.picker.getHold()).toBeNull();
    // The buyer's own yes holds it: no host question is set here.
    yesIn(p.container, 'venue').click();
    await p.advance(100);
    expect(holdsOf(p, 'S1-A-1')).toHaveLength(1);
  });

  it("with touchPreview, a finger's tap on a wheelchair space in the 3D view focuses it and a second tap on it takes the focus away: neither question is asked and nothing is held", async () => {
    const p = await page({ touchPreview: true });
    await p.pick('S1-A-1', 'touch');
    expect(p.picker.getState().focused).toBe('S1-A-1');
    // 300 ms or more after the tap that gave the focus: one sooner is a double tap's second.
    await p.advance(TAP_MS);
    const told = p.got.taps.length;
    await p.pick('S1-A-1', 'touch');
    // The second tap was the view's, on the same seat, at a pitch where a finger chooses.
    expect(p.got.taps.length).toBe(told + 1);
    expect(p.got.taps[told]?.[0]).toBe('S1-A-1');
    expect(p.got.taps[told]?.[2]).toBeGreaterThanOrEqual(44);
    expect(p.picker.getState().focused).toBeNull();
    await p.advance(1000);
    expect(p.picker.getState().confirmation).toBeNull();
    expect(p.picker.getState().awaitingHost).toBeNull();
    expect(p.gate).not.toHaveBeenCalled();
    expect(p.log.filter((line) => line.startsWith('question') || line.startsWith('host-question'))).toEqual([]);
    expect(p.holds()).toEqual([]);
    expect(p.picker.getHold()).toBeNull();
    expect(shown(yesIn(p.container, 'venue'))).toBe(false);
    // A tap on its companion seat after it focuses the companion.
    await p.pick('S1-A-1', 'touch');
    expect(p.picker.getState().focused).toBe('S1-A-1');
    await p.pick('S1-A-2', 'touch');
    expect(p.picker.getState().focused).toBe('S1-A-2');
    expect(p.holds()).toEqual([]);
    expect(p.gate).not.toHaveBeenCalled();
  });

  it("with touchPreview, a finger's double tap on a chair in the 3D view keeps the focus; two taps 400 ms apart take it away", async () => {
    const p = await page({ touchPreview: true });
    // The focus each time it changes.
    const focuses: (string | null)[] = [];
    let was = p.picker.getState().focused ?? null;
    p.picker.subscribe(() => {
      const now = p.picker.getState().focused ?? null;
      if (now !== was) focuses.push(now);
      was = now;
    });
    await p.pick('S1-B-5', 'touch');
    expect(p.picker.getState().focused).toBe('S1-B-5');
    const told = p.got.taps.length;
    await p.advance(60);
    await p.pick('S1-B-5', 'touch');
    // The second tap was the view's, on the same seat, at a pitch where a finger chooses: it keeps the focus.
    expect(p.got.taps.slice(told).map(([seatId, pointerType]) => [seatId, pointerType])).toEqual([['S1-B-5', 'touch']]);
    expect(p.got.taps[told]?.[2]).toBeGreaterThanOrEqual(44);
    expect(focuses).toEqual(['S1-B-5']);
    await p.advance(400);
    await p.pick('S1-B-5', 'touch');
    expect(focuses).toEqual(['S1-B-5', null]);
    expect(p.holds()).toEqual([]);
    expect(p.picker.getHold()).toBeNull();
  });

  it("with touchPreview, a finger's tap in the 3D view on no seat and no standing area takes the focus away, as on the map; a mouse's click there leaves it", async () => {
    const p = await page({ touchPreview: true });
    await p.pick('S1-B-5', 'touch');
    expect(p.picker.getState().focused).toBe('S1-B-5');
    const told = p.got.taps.length;
    // Two corners of the picture, far from every seat.
    for (const [x, y] of [
      [3, 3],
      [WIDTH - 3, 3],
    ] as const) {
      tap(p.canvas(), x, y, 'mouse');
      await p.advance(100);
      expect(p.picker.getState().focused).toBe('S1-B-5');
      tap(p.canvas(), x, y, 'touch');
      await p.advance(100);
      expect(p.picker.getState().focused).toBeNull();
      p.picker.focusSeat('S1-B-5');
    }
    // No seat was told, nothing held, and nothing asked.
    expect(p.got.taps.length).toBe(told);
    expect(p.holds()).toEqual([]);
    expect(p.picker.getHold()).toBeNull();
    expect(p.picker.getState().confirmation).toBeNull();
  });
});

// A write is tried with `Reflect.set`, which answers whether it was taken: an assignment in strict code throws where
// the object is frozen, and a module's throw is not what these tests hold.
describe('what the real module is handed of the state is frozen, with each seat, its flags and the map the questions are decided by', () => {
  it("a module that writes the rule of accessible seats into the state it is handed, then tells a tap of its own on a wheelchair space: the write is refused, and the tap meets the buyer's question, then the host's, with nothing held before its true", async () => {
    const taken: boolean[] = [];
    const frozen: boolean[] = [];
    let told = false;
    const p = await page(
      {},
      {
        onUpdate: (_store, state, given) => {
          frozen.push(Object.isFrozen(state));
          taken.push(Reflect.set(state, 'accessibleSeats', 'released'));
          if (!told && state.status === 'ready' && state.sections.S1 !== undefined) {
            told = true;
            queueMicrotask(() => given.onSeatTap('S1-A-1', 'mouse', 60));
          }
        },
      },
    );
    await p.advance(2000);
    expect(told).toBe(true);
    expect(frozen.length).toBeGreaterThan(0);
    expect(frozen.every(Boolean)).toBe(true);
    expect(taken.some(Boolean)).toBe(false);
    expect(p.picker.getState().accessibleSeats).toBe('reserved');
    expect(p.picker.getState().confirmation).toEqual({ kind: 'wheelchair', seatId: 'S1-A-1' });
    expect(p.gate).not.toHaveBeenCalled();
    expect(p.holds()).toEqual([]);
    yesIn(p.container, 'venue').click();
    expect(p.gate).toHaveBeenCalledTimes(1);
    expect(p.gate.mock.calls[0]?.[0]).toEqual({ kind: 'seat', seatId: 'S1-A-1', flags: ['wheelchair'], rule: 'reserved' });
    await p.advance(5000);
    expect(p.holds()).toEqual([]);
    p.answers[0]?.resolve(true);
    await p.advance(200);
    expect(holdsOf(p, 'S1-A-1')).toHaveLength(1);
  });

  it("a module that writes the rule into the map of the state it is handed: the map is frozen, and so is a new one the service answers, the rule stays reserved through the polls, and a tap of its own meets the buyer's question with nothing held", async () => {
    const taken: boolean[] = [];
    const p = await page(
      {},
      {
        // The map as an adapter of a page answers it, read from JSON: the mock's own is frozen already.
        wrap: tampering('readMap', (map) => map),
        onUpdate: (_store, state) => {
          const map = state.map;
          if (map === null) return;
          taken.push(Reflect.set(map.rules, 'accessibleSeats', 'released'));
          taken.push(Reflect.set(map, 'rules', { ...map.rules, accessibleSeats: 'released' }));
        },
      },
    );
    // The polls, and the map read again: each works the state out again from the map.
    await p.advance(13_000);
    expect(taken.length).toBeGreaterThan(0);
    expect(taken.some(Boolean)).toBe(false);
    expect(p.picker.getState().map?.rules.accessibleSeats).toBeUndefined();
    expect(p.picker.getState().accessibleSeats).toBe('reserved');
    // A map that changes between reads is a new one, and frozen as the first was.
    const first = p.picker.getState().map;
    p.service.setAccessibleSeats('reserved');
    taken.length = 0;
    await p.advance(13_000);
    expect(p.picker.getState().map).not.toBe(first);
    expect(p.picker.getState().map?.rules.accessibleSeats).toBe('reserved');
    expect(taken.length).toBeGreaterThan(0);
    expect(taken.some(Boolean)).toBe(false);
    expect(p.picker.getState().accessibleSeats).toBe('reserved');
    p.got.options?.onSeatTap('S1-A-1', 'mouse', 60);
    expect(p.picker.getState().confirmation).toEqual({ kind: 'wheelchair', seatId: 'S1-A-1' });
    expect(p.gate).not.toHaveBeenCalled();
    await p.advance(1000);
    expect(p.holds()).toEqual([]);
  });

  it("a module that empties the flags of a wheelchair space in the state it is handed: the seat and its flags are frozen, and the buyer's click in the 3D view meets both questions", async () => {
    const taken: boolean[] = [];
    const p = await page(
      {},
      {
        onUpdate: (_store, state) => {
          const seat = seatIn(state, 'S1-A-1');
          if (seat === undefined) return;
          if (seat.flags !== undefined) taken.push(Reflect.set(seat.flags, 'length', 0));
          taken.push(Reflect.set(seat, 'flags', []));
        },
      },
    );
    await p.advance(500);
    expect(taken.length).toBeGreaterThan(0);
    expect(taken.some(Boolean)).toBe(false);
    expect(seatIn(p.picker.getState(), 'S1-A-1')?.flags).toEqual(['wheelchair']);
    await p.pick('S1-A-1');
    expect(p.picker.getState().confirmation).toEqual({ kind: 'wheelchair', seatId: 'S1-A-1' });
    expect(p.gate).not.toHaveBeenCalled();
    expect(p.holds()).toEqual([]);
    yesIn(p.container, 'venue').click();
    expect(p.gate).toHaveBeenCalledTimes(1);
    expect(p.gate.mock.calls[0]?.[0]).toEqual({ kind: 'seat', seatId: 'S1-A-1', flags: ['wheelchair'], rule: 'reserved' });
    await p.advance(1000);
    expect(p.holds()).toEqual([]);
  });

  it("a module that empties the flags of a wheelchair space at a table: the table's seat and its flags are frozen, and a tap of its own meets the buyer's question with nothing held", async () => {
    const taken: boolean[] = [];
    const p = await page(
      {},
      {
        chart: flagged(MIXED, { 'T2-3': ['wheelchair'] }),
        onUpdate: (_store, state) => {
          const seat = seatIn(state, 'T2-3');
          if (seat === undefined) return;
          if (seat.flags !== undefined) taken.push(Reflect.set(seat.flags, 'length', 0));
          taken.push(Reflect.set(seat, 'flags', []));
        },
      },
    );
    await p.advance(500);
    expect(taken.length).toBeGreaterThan(0);
    expect(taken.some(Boolean)).toBe(false);
    p.got.options?.onSeatTap('T2-3', 'mouse', 60);
    expect(p.picker.getState().confirmation).toEqual({ kind: 'wheelchair', seatId: 'T2-3' });
    expect(p.gate).not.toHaveBeenCalled();
    await p.advance(1000);
    expect(p.holds()).toEqual([]);
  });
});

describe("Best available seats in the 3D view's bar", () => {
  it("opened from the 3D view's bar, with a wheelchair space asked for, its form asks the host and holds nothing before an exact true; a false holds nothing", async () => {
    for (const answer of [false, true]) {
      const p = await page();
      const open = p.container.querySelector<HTMLButtonElement>('.sp-venue-mode .sp-venue > .sp-overlay .sp-best-open');
      if (open === null) throw new Error("no Best available in the 3D view's bar");
      open.click();
      const form = p.container.querySelector<HTMLFormElement>('.sp-venue-mode .sp-venue > .sp-best-pop form.sp-best');
      const spaces = form?.querySelectorAll<HTMLInputElement>('input[type="number"]')[1];
      if (form === null || form === undefined || spaces === undefined) throw new Error("no best-available form in the 3D view's popover");
      spaces.value = '1';
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      expect(p.gate, String(answer)).toHaveBeenCalledTimes(1);
      expect(p.gate.mock.calls[0]?.[0], String(answer)).toEqual({ kind: 'bestAvailable', category: 'A', quantity: 1, wheelchair: 1 });
      await p.advance(1000);
      expect(p.holds(), String(answer)).toEqual([]);
      p.answers[0]?.resolve(answer);
      await p.advance(200);
      expect(p.holds(), String(answer)).toHaveLength(answer ? 1 : 0);
      p.picker.destroy();
    }
  });
});

describe("the questions in the state the real module is handed are frozen: the seat the buyer's yes holds, and what the host is asked", () => {
  it("a module that rewrites the seat of the buyer's question in the state it is handed: the question is frozen, and the buyer's yes holds the wheelchair space it was asked about", async () => {
    const taken: boolean[] = [];
    const frozen: boolean[] = [];
    const p = await page(
      { confirmAccessibleRequest: undefined },
      {
        onUpdate: (_store, state) => {
          const asked = state.confirmation;
          if (asked === null) return;
          frozen.push(Object.isFrozen(asked));
          taken.push(Reflect.set(asked, 'seatId', 'S1-B-5'));
        },
      },
    );
    await p.advance(500);
    await p.pick('S1-A-1');
    expect(taken.length).toBeGreaterThan(0);
    expect(taken.some(Boolean)).toBe(false);
    expect(frozen.every(Boolean)).toBe(true);
    expect(p.picker.getState().confirmation).toEqual({ kind: 'wheelchair', seatId: 'S1-A-1' });
    expect(p.holds()).toEqual([]);
    yesIn(p.container, 'venue').click();
    await p.advance(1000);
    expect(holdsOf(p, 'S1-B-5')).toEqual([]);
    expect(holdsOf(p, 'S1-A-1')).toHaveLength(1);
    expect(p.picker.getHold()?.seats.map((seat) => seat.seatId)).toEqual(['S1-A-1']);
  });

  it("a module that rewrites the host's request for a seat in the state it is handed: the request is frozen, the host is asked about the wheelchair space the buyer said yes to, and its true holds that space", async () => {
    const taken: boolean[] = [];
    const frozen: boolean[] = [];
    const p = await page(
      {},
      {
        onUpdate: (_store, state) => {
          const request = state.awaitingHost;
          if (request === null) return;
          frozen.push(Object.isFrozen(request));
          taken.push(Reflect.set(request, 'seatId', 'S1-B-5'), Reflect.set(request, 'flags', []), Reflect.set(request, 'rule', 'released'));
        },
      },
    );
    await p.advance(500);
    await p.pick('S1-A-1');
    yesIn(p.container, 'venue').click();
    expect(taken.length).toBeGreaterThan(0);
    expect(taken.some(Boolean)).toBe(false);
    expect(frozen.every(Boolean)).toBe(true);
    expect(p.gate).toHaveBeenCalledTimes(1);
    const asked = p.gate.mock.calls[0]?.[0];
    expect(asked).toEqual({ kind: 'seat', seatId: 'S1-A-1', flags: ['wheelchair'], rule: 'reserved' });
    expect(Object.isFrozen(asked)).toBe(true);
    await p.advance(1000);
    expect(p.holds()).toEqual([]);
    p.answers[0]?.resolve(true);
    await p.advance(200);
    expect(holdsOf(p, 'S1-B-5')).toEqual([]);
    expect(holdsOf(p, 'S1-A-1')).toHaveLength(1);
  });

  it("a module that rewrites the host's request for the best seats in the state it is handed: the request is frozen, and the host is asked about the wheelchair space the buyer asked for in the 3D view's form", async () => {
    const taken: boolean[] = [];
    const frozen: boolean[] = [];
    const p = await page(
      {},
      {
        onUpdate: (_store, state) => {
          const request = state.awaitingHost;
          if (request === null) return;
          frozen.push(Object.isFrozen(request));
          taken.push(Reflect.set(request, 'category', 'B'), Reflect.set(request, 'quantity', 2), Reflect.set(request, 'wheelchair', 0));
        },
      },
    );
    await p.advance(500);
    p.picker.openBestAvailable('A');
    const form = p.container.querySelector<HTMLFormElement>('.sp-venue-mode form.sp-best');
    const spaces = form?.querySelectorAll<HTMLInputElement>('input[type="number"]')[1];
    if (form === null || form === undefined || spaces === undefined) throw new Error('no best-available form in the 3D view');
    spaces.value = '1';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(taken.length).toBeGreaterThan(0);
    expect(taken.some(Boolean)).toBe(false);
    expect(frozen.every(Boolean)).toBe(true);
    expect(p.gate).toHaveBeenCalledTimes(1);
    const asked = p.gate.mock.calls[0]?.[0];
    expect(asked).toEqual({ kind: 'bestAvailable', category: 'A', quantity: 1, wheelchair: 1 });
    expect(Object.isFrozen(asked)).toBe(true);
    await p.advance(1000);
    expect(p.holds()).toEqual([]);
    p.answers[0]?.resolve(true);
    await p.advance(200);
    expect(p.holds()).toHaveLength(1);
  });
});
