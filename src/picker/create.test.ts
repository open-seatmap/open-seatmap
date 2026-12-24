// @vitest-environment jsdom
// `createPicker`: the store and its views in one container, with one handle.
// What it starts and what `destroy()` ends, which options `setOptions` takes
// while the picker runs and which it leaves as they were, what a host is told
// between the release and the new hold of a swap, and the views on the one
// store: the switch, a host's own cart, and the calls a host's own controls
// make through the handle. Where a case needs the map, the page is given a
// 2D context, a recording one, which jsdom has not.

import { readFileSync } from 'node:fs';
import { URL as NodeUrl } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMockService, type MockOptions, type MockService } from '../mock/index';
import type { Hold } from './adapter';
import { RecordingContext } from './canvas/recording-context';
import { registerViewMaker, type ViewMaker } from './create';
import { createPicker, type AccessibleRequest, type Picker, type PickerView } from './index';
import { FRESH, T0, THEATRE, deferred, fresh, ids, ok } from './rig.test';
import type { PickerOptions } from './store';
import { formatString, type StringKey } from './strings';

const made: Picker[] = [];
/** Views registered by a test, each taken away after it. */
const registered: (() => void)[] = [];
const realGetContext = HTMLCanvasElement.prototype.getContext;

afterEach(() => {
  for (const picker of made.splice(0)) picker.destroy();
  for (const end of registered.splice(0)) end();
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  document.body.replaceChildren();
  HTMLCanvasElement.prototype.getContext = realGetContext;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Gives the page a 2D context, a recording one, so that a picker made after it draws the map beside the list. */
function drawable(): void {
  HTMLCanvasElement.prototype.getContext = function getContext(kind: string) {
    return kind === '2d' ? new RecordingContext() : null;
  } as unknown as typeof realGetContext;
  vi.stubGlobal('CanvasRenderingContext2D', function CanvasRenderingContext2D() {});
}

const text = (key: StringKey, vars?: Record<string, string | number>): string => formatString(undefined, key, vars);
const join = (...parts: string[]): string => parts.join(text('text.separator'));
/** The buttons of the switch, in its order. */
const switchOf = (container: HTMLElement): HTMLButtonElement[] => [...container.querySelectorAll<HTMLButtonElement>('.sp-views > button')];
const pressed = (container: HTMLElement): (string | null)[] => switchOf(container).map((button) => button.getAttribute('aria-pressed'));
/** What the status region of the view shown says beside the store's message, a line each. */
const said = (container: HTMLElement): string[] => [...container.querySelectorAll('[role="status"] .sp-said > *')].map((line) => line.textContent ?? '');
const message = (container: HTMLElement): string => container.querySelector('[role="status"] .sp-message')?.textContent ?? '';
const creates = (service: MockService): unknown[] => service.calls.filter((call) => call.method === 'createHold');
/** The calls that write a hold, from the call numbered `from` on. */
const holdWrites = (service: MockService, from = 0): MockService['calls'] => service.calls.slice(from).filter((call) => call.method === 'createHold' || call.method === 'changeHold' || call.method === 'releaseHold');

/** A view a test registers: a box with a bar and a slot, which records whether it is shown and whether it was unmounted. */
function fakeView(): { maker: ViewMaker; shown: boolean[]; unmounted: number[]; parts: { element?: HTMLElement; bar?: HTMLElement; slot?: HTMLElement } } {
  const shown: boolean[] = [];
  const unmounted: number[] = [];
  const parts: { element?: HTMLElement; bar?: HTMLElement; slot?: HTMLElement } = {};
  const maker: ViewMaker = {
    name: () => 'Venue',
    mount: (host) => {
      const element = document.createElement('div');
      element.className = 'fake-view';
      const bar = document.createElement('div');
      const slot = document.createElement('div');
      element.append(bar, slot);
      host.append(element);
      Object.assign(parts, { element, bar, slot });
      return {
        element,
        bar,
        slot,
        act: (run) => run(),
        removeSeat: () => undefined,
        giveUp: () => undefined,
        openBest: () => undefined,
        closeBest: () => undefined,
        setShown: (now) => shown.push(now),
        unmount: () => {
          unmounted.push(1);
          element.remove();
        },
      };
    },
  };
  return { maker, shown, unmounted, parts };
}

interface Page {
  service: MockService;
  container: HTMLElement;
  picker: Picker;
  /** Lets every answer that is due arrive, and moves the clock by `ms`. */
  advance: (ms?: number) => Promise<void>;
  /** The button of a seat, by its id. */
  seat: (seatId: string) => HTMLButtonElement;
  /** Opens a section with a click on its heading button, by the start of its name. */
  open: (name: string) => Promise<void>;
}

async function page(options: Partial<PickerOptions> = {}, mock: Partial<MockOptions> = {}, setup?: (service: MockService) => Promise<Partial<PickerOptions>>): Promise<Page> {
  vi.useFakeTimers({ now: T0 });
  const service = createMockService({ chart: THEATRE, now: () => Date.now(), lifetimesMs: FRESH, ...mock });
  const container = document.createElement('div');
  document.body.append(container);
  const set = setup === undefined ? {} : await setup(service);
  const picker = createPicker(container, { adapter: service.adapter('buyer-1'), ...set, ...options });
  made.push(picker);
  const advance = async (ms = 0): Promise<void> => {
    await vi.advanceTimersByTimeAsync(ms);
  };
  await advance(mock.latencyMs ?? 0);
  await advance(mock.latencyMs ?? 0);
  const seat = (seatId: string): HTMLButtonElement => {
    const found = container.querySelector<HTMLButtonElement>(`button[data-seat="${seatId}"]`);
    if (found === null) throw new Error(`no button for the seat ${seatId}`);
    return found;
  };
  const open = async (name: string): Promise<void> => {
    const toggle = [...container.querySelectorAll<HTMLButtonElement>('button[aria-expanded]')].find((button) => (button.getAttribute('aria-label') ?? '').startsWith(name));
    if (toggle === undefined) throw new Error(`no heading button for ${name}`);
    toggle.click();
    await advance(mock.latencyMs ?? 0);
  };
  return { service, container, picker, advance, seat, open };
}

const reads = (service: MockService): number => service.calls.filter((call) => call.method.startsWith('read')).length;

/** Sets what the document says of its visibility, and tells it as a browser does. */
function visibility(state: 'visible' | 'hidden'): void {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
  Object.defineProperty(document, 'hidden', { value: state === 'hidden', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('createPicker', () => {
  it('draws the list of a started store in the container', async () => {
    const p = await page();
    expect(p.container.querySelector('.sp-list')).not.toBeNull();
    expect(p.container.querySelectorAll('button[aria-expanded]').length).toBeGreaterThan(0);
    await p.open('Stalls');
    p.seat('S1-B-3').click();
    await p.advance();
    expect(ids(p.picker.getHold())).toEqual(['S1-B-3']);
  });

  it('destroy() stops the store: no timer is left, and nothing more is read', async () => {
    const p = await page({ holdPollSeconds: 5 });
    await p.open('Stalls');
    p.seat('S1-B-3').click();
    await p.advance();
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    p.picker.destroy();
    expect(vi.getTimerCount()).toBe(0);
    const before = reads(p.service);
    await p.advance(120_000);
    expect(reads(p.service)).toBe(before);
  });

  it('destroy() removes the list and gives the container back as it was; a second destroy() does nothing', async () => {
    const p = await page({ theme: { text: '#000000' } });
    expect(p.container.style.getPropertyValue('--sp-text')).toBe('#000000');
    p.picker.destroy();
    expect(p.container.childNodes).toHaveLength(0);
    expect(p.container.style.getPropertyValue('--sp-text')).toBe('');
    p.picker.destroy();
    expect(p.container.childNodes).toHaveLength(0);
  });

  it('destroy() takes its listener off the document: nothing of the picker is kept by the page', async () => {
    const added: { type: string; options: unknown }[] = [];
    const original = Document.prototype.addEventListener;
    const spy = vi.spyOn(Document.prototype, 'addEventListener').mockImplementation(function (this: Document, type, listener, options) {
      added.push({ type, options });
      original.call(this, type, listener, options);
    });
    const p = await page();
    spy.mockRestore();
    const listened = added.filter((entry) => entry.type === 'visibilitychange');
    expect(listened).toHaveLength(1);
    const signal = (listened[0]?.options as { signal?: AbortSignal } | undefined)?.signal;
    expect(signal?.aborted).toBe(false);
    p.picker.destroy();
    expect(signal?.aborted).toBe(true);
  });

  it('releaseHold() releases, and settle() answers the hold the service has', async () => {
    const p = await page();
    await p.open('Stalls');
    p.seat('S1-B-3').click();
    await p.advance();
    const settled = p.picker.settle();
    await p.advance();
    expect(ids(await settled)).toEqual(['S1-B-3']);
    const released = p.picker.releaseHold();
    await p.advance();
    await expect(released).resolves.toBeUndefined();
    expect(p.picker.getHold()).toBeNull();
    expect(p.service.calls.filter((call) => call.method === 'releaseHold')).toHaveLength(1);
  });

  it('a picker made in a hidden document reads nothing until the document is shown, and then at once', async () => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    vi.useFakeTimers({ now: T0 });
    const service = createMockService({ chart: THEATRE, now: () => Date.now(), lifetimesMs: FRESH });
    const container = document.createElement('div');
    document.body.append(container);
    const picker = createPicker(container, { adapter: service.adapter('buyer-1') });
    made.push(picker);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(reads(service)).toBe(0);
    visibility('visible');
    await vi.advanceTimersByTimeAsync(0);
    expect(reads(service)).toBeGreaterThan(0);
  });

  it('the document hidden reads nothing; shown again, it reads at once', async () => {
    const p = await page();
    visibility('hidden');
    const before = reads(p.service);
    await p.advance(60_000);
    expect(reads(p.service)).toBe(before);
    visibility('visible');
    await p.advance();
    expect(reads(p.service)).toBeGreaterThan(before);
    p.picker.destroy();
    // After destroy() the document's visibility is nobody's business of the picker's.
    const after = reads(p.service);
    visibility('hidden');
    visibility('visible');
    await p.advance(10_000);
    expect(reads(p.service)).toBe(after);
  });
});

describe('setOptions', () => {
  it('a new onHoldChange and a new onError are called from then on, and the list is not drawn again', async () => {
    const first: (Hold | null)[] = [];
    const second: (Hold | null)[] = [];
    const errors: string[] = [];
    const p = await page({ onHoldChange: (hold) => first.push(hold) });
    const root = p.container.firstElementChild;
    await p.open('Stalls');
    p.seat('S1-B-3').click();
    await p.advance();
    expect(first).toHaveLength(1);
    const seat = p.seat('S1-B-4');
    p.picker.setOptions({ onHoldChange: (hold) => second.push(hold), onError: (error) => errors.push(error.code) });
    expect(p.container.firstElementChild).toBe(root);
    expect(p.seat('S1-B-4')).toBe(seat);
    seat.click();
    await p.advance();
    expect(first).toHaveLength(1);
    expect(ids(second[second.length - 1] ?? null)).toEqual(['S1-B-3', 'S1-B-4']);
    p.service.failNext('changeHold', { ok: false, code: 'BAD_REQUEST' });
    p.seat('S1-B-5').click();
    await p.advance();
    expect(errors).toEqual(['BAD_REQUEST']);
  });

  it('an option given as undefined is taken away: onHoldChange is called no more', async () => {
    const told: (Hold | null)[] = [];
    const p = await page({ onHoldChange: (hold) => told.push(hold) });
    p.picker.setOptions({ onHoldChange: undefined });
    await p.open('Stalls');
    p.seat('S1-B-3').click();
    await p.advance();
    expect(ids(p.picker.getHold())).toEqual(['S1-B-3']);
    expect(told).toEqual([]);
  });

  it('oneCategoryPerHold is taken for the next tap', async () => {
    const p = await page();
    await p.open('Stalls');
    await p.open('Circle');
    p.seat('S1-B-3').click();
    await p.advance();
    p.picker.setOptions({ oneCategoryPerHold: true });
    p.seat('S2-D-1').click();
    await p.advance();
    expect(ids(p.picker.getHold())).toEqual(['S1-B-3']);
    expect(p.container.querySelector('[role="status"]')?.textContent).toContain(formatString(undefined, 'limit.category'));
    p.picker.setOptions({ oneCategoryPerHold: false });
    p.seat('S2-D-1').click();
    await p.advance();
    expect(ids(p.picker.getHold())).toEqual(['S1-B-3', 'S2-D-1']);
  });

  it('an option that is read once is left as it was: the texts, the seat limit, the adapter', async () => {
    const p = await page({ maxSeats: 1 });
    const root = p.container.firstElementChild;
    const heading = p.container.querySelector('.sp-cart h2')?.textContent;
    expect(heading).toBe(formatString(undefined, 'cart.heading'));
    const other = createMockService({ chart: THEATRE, now: () => Date.now(), lifetimesMs: FRESH });
    p.picker.setOptions({ strings: { 'cart.heading': 'Another heading' }, maxSeats: 8, adapter: other.adapter('buyer-1') });
    expect(p.container.firstElementChild).toBe(root);
    expect(p.container.querySelector('.sp-cart h2')?.textContent).toBe(heading);
    await p.open('Stalls');
    p.seat('S1-B-3').click();
    await p.advance();
    p.seat('S1-B-4').click();
    await p.advance();
    expect(ids(p.picker.getHold())).toEqual(['S1-B-3']);
    expect(other.calls).toEqual([]);
  });

  it('after destroy() it takes nothing: the callback of before is told of a release after it, and the new one is not', async () => {
    const before: (Hold | null)[] = [];
    const after: (Hold | null)[] = [];
    const p = await page({ onHoldChange: (hold) => before.push(hold) });
    await p.open('Stalls');
    p.seat('S1-B-3').click();
    await p.advance();
    expect(before.map(ids)).toEqual([['S1-B-3']]);
    p.picker.destroy();
    p.picker.setOptions({ onHoldChange: (hold) => after.push(hold) });
    expect(p.container.childNodes).toHaveLength(0);
    // releaseHold() works after destroy(), and the host is told of it: through what it gave before.
    const released = p.picker.releaseHold();
    await p.advance();
    await released;
    expect(p.picker.getHold()).toBeNull();
    expect(before[before.length - 1]).toBeNull();
    expect(after).toEqual([]);
  });
});

describe('a swap that does not fit beside the hold', () => {
  it('between its release and the new hold, getHold() answers null and onHoldChange is told null, then the new hold', async () => {
    const told: (Hold | null)[] = [];
    const seen: (Hold | null)[] = [];
    const p = await page({ onHoldChange: (hold) => told.push(hold) }, { latencyMs: 300, rules: { holdSeconds: 600, maxSeatsPerOrder: 1 } });
    await p.open('Stalls');
    p.seat('S1-B-1').click();
    await p.advance(1000);
    expect(ids(p.picker.getHold())).toEqual(['S1-B-1']);
    const timer = setInterval(() => seen.push(p.picker.getHold()), 50);
    p.seat('S1-B-1').click();
    p.seat('S1-B-5').click();
    await p.advance(3000);
    clearInterval(timer);
    expect(ids(p.picker.getHold())).toEqual(['S1-B-5']);
    expect(told.map(ids)).toEqual([['S1-B-1'], [], ['S1-B-5']]);
    expect(told[1]).toBeNull();
    expect(seen.some((hold) => hold === null)).toBe(true);
  });
});

describe('the state through the handle', () => {
  it("getState() is the store's state, the same object until something changes", async () => {
    const p = await page();
    const first = p.picker.getState();
    expect(p.picker.getState()).toBe(first);
    expect(first.status).toBe('ready');
    await p.open('Stalls');
    p.seat('S1-B-3').click();
    await p.advance();
    const after = p.picker.getState();
    expect(after).not.toBe(first);
    expect(ids(after.hold)).toEqual(['S1-B-3']);
    expect(p.picker.getState()).toBe(after);
  });

  it('subscribe() calls the listener after every change, and the function it answers ends that', async () => {
    const p = await page();
    let calls = 0;
    const off = p.picker.subscribe(() => { calls += 1; });
    await p.open('Stalls');
    p.seat('S1-B-3').click();
    await p.advance();
    expect(calls).toBeGreaterThan(0);
    off();
    const before = calls;
    p.seat('S1-B-4').click();
    await p.advance();
    expect(calls).toBe(before);
    expect(ids(p.picker.getHold())).toEqual(['S1-B-3', 'S1-B-4']);
  });

  it('busy is true while a hold call is on its way, and remainingSeconds runs on the service clock', async () => {
    const p = await page({}, { latencyMs: 100 });
    await p.open('Stalls');
    p.seat('S1-B-3').click();
    expect(p.picker.getState().busy).toBe(true);
    await p.advance(100);
    expect(p.picker.getState().busy).toBe(false);
    expect(p.picker.getState().remainingSeconds).toBe(600);
    await p.advance(1000);
    expect(p.picker.getState().remainingSeconds).toBe(599);
  });

  it("tryReleaseHold() answers the store's answer: true once the hold is released, false for one whose seats are bought", async () => {
    const p = await page();
    await p.open('Stalls');
    p.seat('S1-B-3').click();
    await p.advance();
    const released = p.picker.tryReleaseHold();
    await p.advance();
    await expect(released).resolves.toBe(true);
    expect(p.picker.getHold()).toBeNull();
    p.seat('S1-B-4').click();
    await p.advance();
    p.service.book(p.picker.getHold()!.holdId);
    const refused = p.picker.tryReleaseHold();
    await p.advance();
    await expect(refused).resolves.toBe(false);
    const again = p.picker.releaseHold();
    await p.advance();
    await expect(again).resolves.toBeUndefined();
  });

  it('after destroy() all three still work: a release is made and answered, and a listener hears of it, subscribed before or after', async () => {
    const p = await page();
    await p.open('Stalls');
    p.seat('S1-B-3').click();
    await p.advance();
    const before: string[][] = [];
    const after: string[][] = [];
    p.picker.subscribe(() => { before.push(ids(p.picker.getState().hold)); });
    p.picker.destroy();
    p.picker.subscribe(() => { after.push(ids(p.picker.getState().hold)); });
    expect(ids(p.picker.getState().hold)).toEqual(['S1-B-3']);
    const released = p.picker.tryReleaseHold();
    await p.advance();
    await expect(released).resolves.toBe(true);
    expect(p.picker.getState().hold).toBeNull();
    expect(before[before.length - 1]).toEqual([]);
    expect(after[after.length - 1]).toEqual([]);
  });

  it('a release that destroy() gave up answers false: the hold is shown as it was, nothing is said, and busy is true', async () => {
    const p = await page({}, { latencyMs: 100 });
    await p.open('Stalls');
    p.seat('S1-B-3').click();
    await p.advance(100);
    const given = p.picker.tryReleaseHold();
    p.picker.destroy();
    await expect(given).resolves.toBe(false);
    const { hold, message, busy } = p.picker.getState();
    expect({ hold: ids(hold), message, busy }).toEqual({ hold: ['S1-B-3'], message: null, busy: true });
  });

  it('a release that destroy() gave up behind a first hold answers false, where the state shows nothing of it: the adapter cannot look for the hold', async () => {
    const p = await page({}, { latencyMs: 100, currentHold: false });
    await p.open('Stalls');
    p.seat('S1-B-3').click();
    const given = p.picker.tryReleaseHold();
    p.picker.destroy();
    await expect(given).resolves.toBe(false);
    expect(p.picker.getState()).toMatchObject({ hold: null, message: null, busy: false });
  });

  describe('a release asked after destroy() while the picker was still loading', () => {
    /** A mock service whose every answer takes 100 ms, and a picker on it, made at once and not yet loaded. */
    function slow(mock: Partial<MockOptions> = {}): { service: MockService; make: () => Picker } {
      vi.useFakeTimers({ now: T0 });
      const service = createMockService({ chart: THEATRE, now: () => Date.now(), lifetimesMs: FRESH, latencyMs: 100, ...mock });
      const make = (): Picker => {
        const picker = createPicker(document.body.appendChild(document.createElement('div')), { adapter: service.adapter('buyer-1') });
        made.push(picker);
        return picker;
      };
      return { service, make };
    }

    /** Moves the clock until a call the test made itself is answered. */
    async function direct<T>(call: Promise<T>): Promise<T> {
      await vi.advanceTimersByTimeAsync(100);
      return call;
    }

    /** What a promise settled with, or `pending` while it has not. */
    function settled<T>(promise: Promise<T>): { value: T | 'pending' } {
      const seen: { value: T | 'pending' } = { value: 'pending' };
      void promise.then((value) => {
        seen.value = value;
      });
      return seen;
    }

    it('looks for the live hold, and with none there tryReleaseHold() answers true and releaseHold() resolves', async () => {
      const { service, make } = slow();
      const picker = make();
      await vi.advanceTimersByTimeAsync(150);
      expect(picker.getState().status).toBe('loading');
      picker.destroy();
      const tried = settled(picker.tryReleaseHold());
      const plain = settled(picker.releaseHold());
      await vi.advanceTimersByTimeAsync(30_000);
      expect(tried.value).toBe(true);
      expect(plain.value).toBeUndefined();
      expect(picker.getState()).toMatchObject({ hold: null, busy: false });
      expect(service.calls.filter((call) => call.method === 'readCurrentHold')).toHaveLength(1);
      expect(service.calls.filter((call) => call.method === 'releaseHold')).toEqual([]);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('finds the hold the buyer made in another window, and releases it', async () => {
      const { service, make } = slow();
      const theirs = ok(await direct(service.adapter('buyer-1').createHold({ seats: ['S1-B-3'] }, fresh())));
      const picker = make();
      await vi.advanceTimersByTimeAsync(150);
      expect(picker.getState().status).toBe('loading');
      picker.destroy();
      const tried = settled(picker.tryReleaseHold());
      await vi.advanceTimersByTimeAsync(30_000);
      expect(tried.value).toBe(true);
      expect(picker.getState()).toMatchObject({ hold: null, busy: false });
      expect(service.calls.filter((call) => call.method === 'releaseHold').map((call) => call.args[0])).toEqual([theirs.holdId]);
      expect(ok(await direct(service.adapter('buyer-1').readHold(theirs.holdId))).state).toBe('released');
    });

    it('where the adapter cannot look for the live hold, there is nothing to release: true at once', async () => {
      const { service, make } = slow({ currentHold: false });
      const picker = make();
      await vi.advanceTimersByTimeAsync(150);
      picker.destroy();
      const tried = settled(picker.tryReleaseHold());
      const plain = settled(picker.releaseHold());
      await vi.advanceTimersByTimeAsync(0);
      expect(tried.value).toBe(true);
      expect(plain.value).toBeUndefined();
      expect(service.calls.filter((call) => call.method === 'releaseHold' || call.method === 'readCurrentHold')).toEqual([]);
    });
  });

  it('in the view mode tryReleaseHold() answers false, and nothing is sent', async () => {
    const p = await page({ mode: 'view' });
    await expect(p.picker.tryReleaseHold()).resolves.toBe(false);
    expect(p.picker.getState()).toMatchObject({ hold: null, message: null, busy: false });
    expect(p.service.calls.filter((call) => call.method === 'releaseHold')).toEqual([]);
  });

  it('docs/picker.md lists every method of the handle, and no other', () => {
    const p = createPicker(document.body.appendChild(document.createElement('div')), { adapter: createMockService({ chart: THEATRE, now: () => Date.now() }).adapter('b') });
    made.push(p);
    const docs = readFileSync(new NodeUrl('../../docs/picker.md', import.meta.url), 'utf8');
    const table = docs.slice(docs.indexOf('| Method | What it does |'), docs.indexOf('The picker reads nothing while its document is hidden'));
    const rows = [...table.matchAll(/^\| `([A-Za-z]+)\(/gm)].map((match) => match[1]).sort();
    expect(rows).toEqual(Object.keys(p).sort());
  });
});

it("setOptions gives the picker a gate for the next yes, and the list's own yes button waits for it", async () => {
  const p = await page();
  const gate = vi.fn(() => Promise.resolve(false));
  p.picker.setOptions({ confirmAccessibleRequest: gate });
  await p.open('Stalls');
  p.seat('S1-A-1').click();
  const yes = [...p.container.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === formatString(undefined, 'wheelchair.confirm'));
  yes?.click();
  await p.advance();
  expect(gate).toHaveBeenCalledWith({ kind: 'seat', seatId: 'S1-A-1', flags: ['wheelchair'], rule: 'reserved' });
  expect(p.service.calls.filter((call) => call.method === 'createHold')).toEqual([]);
});

it('a picker whose host has no gate, or has taken it away, holds the space at the yes', async () => {
  const p = await page({ confirmAccessibleRequest: () => false });
  p.picker.setOptions({ confirmAccessibleRequest: undefined });
  await p.open('Stalls');
  p.seat('S1-A-1').click();
  [...p.container.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === formatString(undefined, 'wheelchair.confirm'))?.click();
  await p.advance();
  expect(ids(p.picker.getHold())).toEqual(['S1-A-1']);
});

describe('three views on one store', () => {
  it('the switch reads Map then List, Map pressed; initialView "list" opens on the list; each button keeps aria-pressed', async () => {
    drawable();
    const p = await page();
    expect(switchOf(p.container).map((button) => button.textContent)).toEqual([text('view.map'), text('view.list')]);
    expect(pressed(p.container)).toEqual(['true', 'false']);
    expect(p.picker.getView()).toBe('map');
    expect(p.container.querySelector('.sp-map-view canvas')).not.toBeNull();
    const [map, list] = switchOf(p.container);
    list?.click();
    expect(pressed(p.container)).toEqual(['false', 'true']);
    expect(p.picker.getView()).toBe('list');
    expect(p.container.querySelector('canvas')).toBeNull();
    expect(p.container.querySelector('button[data-place="S1"]')).not.toBeNull();
    map?.click();
    expect(pressed(p.container)).toEqual(['true', 'false']);
    expect(p.picker.getView()).toBe('map');
    p.picker.destroy();
    const asked = await page({ initialView: 'list' });
    expect(asked.picker.getView()).toBe('list');
    expect(pressed(asked.container)).toEqual(['false', 'true']);
    expect(asked.container.querySelector('canvas')).toBeNull();
    expect(asked.container.querySelector('button[data-place="S1"]')).not.toBeNull();
    asked.picker.destroy();
    // Where the page has no 2D context the list is alone: no switch, and a view the picker does not have is ignored.
    HTMLCanvasElement.prototype.getContext = realGetContext;
    vi.unstubAllGlobals();
    const alone = await page({ initialView: 'map' });
    expect(alone.container.querySelector('.sp-views')).toBeNull();
    expect(alone.picker.getView()).toBe('list');
    alone.picker.showView('map');
    expect(alone.picker.getView()).toBe('list');
    expect(alone.container.querySelector('button[data-place="S1"]')).not.toBeNull();
  });

  it("showView moves the one switch into the shown view's bar and calls onViewChange once per change, never for the same view", async () => {
    drawable();
    const changes: PickerView[] = [];
    const p = await page({ onViewChange: (view) => changes.push(view) });
    const views = p.container.querySelector('.sp-views');
    const mapBar = p.container.querySelector('.sp-map-view .sp-overlay-start');
    if (views === null || mapBar === null) throw new Error('no switch in the map');
    // First in the map's bar, before the level switch.
    expect(views.parentElement).toBe(mapBar);
    expect(mapBar.firstElementChild).toBe(views);
    expect(changes).toEqual([]);
    p.picker.showView('list');
    expect(p.container.querySelectorAll('.sp-views')).toHaveLength(1);
    expect(p.container.querySelector('.sp-views')).toBe(views);
    const listRoot = p.container.querySelector('.sp-view > .sp-list');
    expect(listRoot?.classList.contains('sp-map-view')).toBe(false);
    expect(views.parentElement?.className).toBe('sp-list-bar');
    expect(listRoot?.firstElementChild).toBe(views.parentElement);
    // The same view, and a view the picker does not have: nothing changes, and nobody is told.
    p.picker.showView('list');
    p.picker.showView('venue3d');
    expect(p.picker.getView()).toBe('list');
    p.picker.showView('map');
    expect(views.parentElement).toBe(mapBar);
    expect(changes).toEqual(['list', 'map']);
    // A press of a button is a change as well, and the focus stays on the button as the switch moves to the other bar.
    const list = switchOf(p.container)[1];
    if (list === undefined) throw new Error('no List button');
    list.focus();
    list.click();
    expect(document.activeElement).toBe(list);
    expect(views.parentElement?.className).toBe('sp-list-bar');
    list.click();
    expect(changes).toEqual(['list', 'map', 'list']);
    // A new onViewChange through setOptions is called from then on, and one taken away is called no more.
    const later: PickerView[] = [];
    p.picker.setOptions({ onViewChange: (view) => later.push(view) });
    p.picker.showView('map');
    p.picker.setOptions({ onViewChange: undefined });
    p.picker.showView('list');
    expect(changes).toEqual(['list', 'map', 'list']);
    expect(later).toEqual(['map']);
  });

  it("showView puts the focus on the shown view's button where it was in the view that went, or in the host's element that left the page; a focus outside the picker stays where it is", async () => {
    drawable();
    const p = await page({ initialView: 'list' });
    await p.open('Stalls');
    const [map, list] = switchOf(p.container);
    if (map === undefined || list === undefined) throw new Error('no switch');
    p.seat('S1-B-3').focus();
    expect(document.activeElement).toBe(p.seat('S1-B-3'));
    p.picker.showView('map');
    expect(document.activeElement).toBe(map);
    // A button of the host's element under the map's bar: the element leaves the page as the list is shown.
    const mine = document.createElement('div');
    const chip = document.createElement('button');
    mine.append(chip);
    p.picker.setOverlay(mine);
    chip.focus();
    expect(document.activeElement).toBe(chip);
    p.picker.showView('list');
    expect(mine.isConnected).toBe(false);
    expect(document.activeElement).toBe(list);
    // A focus outside the picker is the host's: it stays, both ways.
    const outside = document.createElement('button');
    document.body.append(outside);
    outside.focus();
    p.picker.showView('map');
    expect(document.activeElement).toBe(outside);
    p.picker.showView('list');
    expect(document.activeElement).toBe(outside);
  });

  it('a third view registered with registerViewMaker sits between Map and List and is shown by showView', async () => {
    drawable();
    const fake = fakeView();
    registered.push(registerViewMaker('venue3d', fake.maker));
    const changes: PickerView[] = [];
    const p = await page({ onViewChange: (view) => changes.push(view) });
    expect(switchOf(p.container).map((button) => button.textContent)).toEqual([text('view.map'), 'Venue', text('view.list')]);
    expect(pressed(p.container)).toEqual(['true', 'false', 'false']);
    const element = fake.parts.element;
    expect(element?.isConnected).toBe(false);
    expect(fake.shown).toEqual([false]);
    p.picker.showView('venue3d');
    expect(p.picker.getView()).toBe('venue3d');
    expect(pressed(p.container)).toEqual(['false', 'true', 'false']);
    expect(element === undefined ? false : p.container.contains(element)).toBe(true);
    expect(p.container.querySelector('canvas')).toBeNull();
    expect(p.container.querySelector('.sp-views')?.parentElement).toBe(fake.parts.bar);
    expect(fake.shown).toEqual([false, true]);
    switchOf(p.container)[2]?.click();
    expect(p.picker.getView()).toBe('list');
    expect(element?.isConnected).toBe(false);
    expect(fake.shown).toEqual([false, true, false]);
    expect(changes).toEqual(['venue3d', 'list']);
    p.picker.destroy();
    expect(fake.unmounted).toHaveLength(1);
    // initialView names it: the picker opens on it.
    const opened = await page({ initialView: 'venue3d' });
    expect(opened.picker.getView()).toBe('venue3d');
    expect(pressed(opened.container)).toEqual(['false', 'true', 'false']);
  });

  it("a registered view's hooks.sections holds only openSection and closeSection, frozen, and counts its own opens in the picker's one count", async () => {
    drawable();
    const fake = fakeView();
    const handed: Parameters<ViewMaker['mount']>[3][] = [];
    registered.push(
      registerViewMaker('venue3d', {
        name: fake.maker.name,
        mount: (host, store, options, hooks) => {
          handed.push(hooks);
          return fake.maker.mount(host, store, options, hooks);
        },
      }),
    );
    const p = await page({}, { split: true });
    const hooks = handed[0];
    if (hooks === undefined) throw new Error('the view was not mounted');
    const sections: object = hooks.sections;
    expect(Object.isFrozen(sections)).toBe(true);
    expect(Reflect.ownKeys(sections).map(String).sort()).toEqual(['closeSection', 'openSection']);
    for (const name of ['getState', 'subscribe', 'start', 'stop', 'settle', 'toggleSeat', 'acceptConfirmation', 'declineConfirmation', 'requestBestAvailable', 'requestPlaces', 'releaseHold', 'releaseOtherHold', 'setLevel', 'focusSeat', 'setHighlight', 'setBestAvailableOpen', 'setVisible']) {
      expect(Reflect.get(sections, name), name).toBeUndefined();
    }
    expect(Reflect.set(sections, 'acceptConfirmation', () => undefined)).toBe(false);
    expect(Reflect.get(sections, 'acceptConfirmation')).toBeUndefined();
    // What it holds reaches the store: a section of a split chart is read once it opens it, and closed once it closes it.
    expect(p.picker.getState().sections.S1).toBeUndefined();
    hooks.sections.openSection('S1');
    await p.advance(100);
    expect(p.picker.getState().sections.S1).toBeDefined();
    // A close of a section it never opened does nothing; its own close closes it.
    hooks.sections.closeSection('S2');
    hooks.sections.closeSection('S1');
    await p.advance(100);
    expect(p.picker.getState().sections.S1).toBeUndefined();
  });

  it('with cart "host" no view draws .sp-cart or the hold summary, and the status region still says a seat became yours and each time mark', async () => {
    drawable();
    const p = await page({ cart: 'host' });
    for (const view of ['map', 'list'] as const) {
      p.picker.showView(view);
      expect(p.container.querySelector('.sp-cart'), view).toBeNull();
      expect(p.container.querySelector('.sp-summary'), view).toBeNull();
      expect(p.container.querySelector('.sp-foot [role="status"]'), view).not.toBeNull();
    }
    // The list is shown. A request for the best seats holds one, which no press of a seat explains: the hold model says it.
    const form = p.container.querySelector<HTMLFormElement>('form.sp-best');
    if (form === null) throw new Error('no form');
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await p.advance();
    const seat = p.picker.getHold()?.seats[0];
    if (seat === undefined || seat.row === undefined) throw new Error('no seat held');
    const band = p.picker.getState().categories[seat.category]?.name ?? '';
    expect(band).not.toBe('');
    expect(said(p.container)).toEqual([join(text('section.name', { name: seat.section }), text('row.name', { name: seat.row }), text('seat.name', { name: seat.seat }), band, text('seat.yours'))]);
    // Each mark of the time left: 300, 120, 60 and 30 seconds.
    for (const [ms, time] of [
      [300_000, '5:00'],
      [180_000, '2:00'],
      [60_000, '1:00'],
      [30_000, '0:30'],
    ] as const) {
      await p.advance(ms);
      expect(said(p.container)).toEqual([text('countdown.announce', { time })]);
    }
  });

  it('toggleSeat through the handle is said as a tap is, and a refused one says why', async () => {
    const p = await page({}, { buyerLimit: 2 });
    await p.open('Stalls');
    p.picker.toggleSeat('S1-B-3');
    await p.advance();
    expect(ids(p.picker.getHold())).toEqual(['S1-B-3']);
    const yours = p.seat('S1-B-3').getAttribute('aria-label') ?? '';
    expect(yours.endsWith(text('seat.yours'))).toBe(true);
    expect(said(p.container)).toEqual([yours]);
    // A press of a seat's button says the same of its seat.
    p.seat('S1-B-4').click();
    await p.advance();
    expect(ids(p.picker.getHold())).toEqual(['S1-B-3', 'S1-B-4']);
    expect(said(p.container)).toEqual([p.seat('S1-B-4').getAttribute('aria-label')]);
    // Refused by the service: the status region says why, and names the seat as it is.
    p.picker.toggleSeat('S1-B-5');
    await p.advance();
    expect(ids(p.picker.getHold())).toEqual(['S1-B-3', 'S1-B-4']);
    expect(message(p.container)).toBe(text('code.HOLD_LIMIT_REACHED', { max: 2 }));
    const free = p.seat('S1-B-5').getAttribute('aria-label') ?? '';
    expect(free.endsWith(text('seat.free'))).toBe(true);
    expect(said(p.container)).toEqual([free]);
    p.picker.destroy();
    // On the map too: a first hold, which a hold appearing by itself would not say, is said in the map's status region
    // as a tap on the map says its seat.
    drawable();
    const map = await page({ cart: 'host' });
    expect(map.picker.getView()).toBe('map');
    map.picker.toggleSeat('S1-B-3');
    await map.advance();
    expect(ids(map.picker.getHold())).toEqual(['S1-B-3']);
    expect(map.container.querySelector('.sp-map-view [role="status"]')).not.toBeNull();
    expect(said(map.container)).toEqual([join(text('section.name', { name: 'Stalls' }), text('row.name', { name: 'B' }), text('seat.name', { name: '3' }), text('seat.yours'))]);
  });

  it('toggleSeat("S1-A-1") asks the wheelchair question, then confirmAccessibleRequest, and sends nothing before an exact true', async () => {
    drawable();
    for (const view of ['map', 'list'] as const) {
      // An answer that is not exactly true sends nothing.
      const near = await page({ initialView: view, confirmAccessibleRequest: () => Promise.resolve(1 as unknown as boolean) });
      near.picker.toggleSeat('S1-A-1');
      near.container.querySelector<HTMLButtonElement>('.sp-answer--yes')?.click();
      await near.advance(1000);
      expect(creates(near.service), view).toEqual([]);
      near.picker.destroy();

      const answer = deferred<boolean>();
      const gate = vi.fn<(request: AccessibleRequest) => Promise<boolean>>(() => answer.promise);
      const { picker, service, container, advance } = await page({ initialView: view, confirmAccessibleRequest: gate });
      const settled = (): Promise<void> => advance();
      const acceptWheelchairQuestion = (): void => {
        const yes = container.querySelector<HTMLButtonElement>('.sp-answer--yes');
        if (yes === null || yes.closest('[hidden]') !== null) throw new Error(`no question in the ${view}`);
        yes.click();
      };
      const gateAnswers = (value: boolean): void => answer.resolve(value);
      picker.toggleSeat('S1-A-1');
      expect(picker.getState().confirmation).not.toBeNull();
      expect(service.calls.filter((c) => c.method === 'createHold')).toEqual([]);
      expect(gate).not.toHaveBeenCalled();
      acceptWheelchairQuestion();
      expect(gate).toHaveBeenCalledWith(expect.objectContaining({ kind: 'seat', seatId: 'S1-A-1' }));
      expect(service.calls.filter((c) => c.method === 'createHold')).toEqual([]);
      await advance(1000);
      expect(service.calls.filter((c) => c.method === 'createHold'), view).toEqual([]);
      gateAnswers(true);
      await settled();
      expect(service.calls.filter((c) => c.method === 'createHold'), view).toHaveLength(1);
      expect(ids(picker.getHold())).toEqual(['S1-A-1']);
      picker.destroy();
    }
  });

  it('Best available opened through openBestAvailable, with a wheelchair space asked for, asks the host and sends nothing before an exact true', async () => {
    drawable();
    const answer = deferred<boolean>();
    const gate = vi.fn<(request: AccessibleRequest) => Promise<boolean>>(() => answer.promise);
    const p = await page({ confirmAccessibleRequest: gate });
    p.picker.openBestAvailable('A');
    const form = p.container.querySelector<HTMLFormElement>('.sp-best-pop form.sp-best');
    const spaces = form?.querySelectorAll<HTMLInputElement>('input[type="number"]')[1];
    if (form === null || form === undefined || spaces === undefined) throw new Error('no form in the popover');
    spaces.value = '1';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(gate).toHaveBeenCalledWith({ kind: 'bestAvailable', category: 'A', quantity: 1, wheelchair: 1 });
    await p.advance(1000);
    expect(creates(p.service)).toEqual([]);
    answer.resolve(true);
    await p.advance();
    expect(creates(p.service)).toHaveLength(1);
  });

  it('removeSeat of a held seat sends one change; giveUpHold releases through the store and says the outcome', async () => {
    const p = await page();
    await p.open('Stalls');
    p.seat('S1-B-3').click();
    await p.advance();
    p.seat('S1-B-4').click();
    await p.advance();
    const item = [...p.container.querySelectorAll('.sp-cart li [data-text]')].map((line) => line.textContent ?? '')[0] ?? '';
    expect(item).toContain(text('seat.name', { name: '3' }));
    const before = p.service.calls.length;
    p.picker.removeSeat('S1-B-3');
    await p.advance();
    const sent = p.service.calls.slice(before).filter((call) => call.method === 'createHold' || call.method === 'changeHold' || call.method === 'releaseHold');
    expect(sent).toHaveLength(1);
    expect(sent[0]?.method).toBe('changeHold');
    expect(sent[0]?.args[1]).toMatchObject({ remove: { seats: ['S1-B-3'] } });
    expect(ids(p.picker.getHold())).toEqual(['S1-B-4']);
    // Said as the cart's Remove says it: the item, and that its seat is free.
    expect(said(p.container)).toEqual([join(item, text('seat.free'))]);
    p.picker.giveUpHold();
    await p.advance();
    expect(p.service.calls.filter((call) => call.method === 'releaseHold')).toHaveLength(1);
    expect(p.picker.getHold()).toBeNull();
    expect(said(p.container)).toEqual([text('cart.empty')]);
  });

  it('removeSeat of a seat the hold does not have sends nothing and holds nothing', async () => {
    const gate = vi.fn<(request: AccessibleRequest) => Promise<boolean>>(() => Promise.resolve(true));
    const p = await page({ cart: 'host', holdPollSeconds: 5, confirmAccessibleRequest: gate });
    await p.open('Stalls');
    const before = said(p.container);
    // No hold: a Remove of a free seat of an open section asks for nothing, nor does one of a wheelchair space.
    p.picker.removeSeat('S1-B-3');
    p.picker.removeSeat('S1-A-1');
    expect(p.picker.getState().confirmation).toBeNull();
    await p.advance(1000);
    expect(holdWrites(p.service)).toEqual([]);
    expect(gate).not.toHaveBeenCalled();
    expect(p.picker.getHold()).toBeNull();
    expect(said(p.container)).toEqual(before);
    // A host's cart drawn a moment late: the hold ended in another window, a poll read it, and the Remove of its old
    // seat comes after.
    p.picker.toggleSeat('S1-B-3');
    await p.advance();
    const holdId = p.picker.getHold()?.holdId;
    if (holdId === undefined) throw new Error('no hold');
    await p.service.adapter('buyer-1').releaseHold(holdId, fresh());
    await p.advance(6000);
    expect(p.picker.getHold()).toBeNull();
    const sent = p.service.calls.length;
    p.picker.removeSeat('S1-B-3');
    await p.advance(1000);
    expect(holdWrites(p.service, sent)).toEqual([]);
    expect(p.picker.getHold()).toBeNull();
  });

  it("a second removeSeat, or a second press of the cart's Remove, while the first is on its way sends nothing more; a seat on its way in is taken back", async () => {
    for (const via of ['handle', 'cart'] as const) {
      const p = await page(via === 'handle' ? { cart: 'host' } : {}, { latencyMs: 200 });
      await p.open('Stalls');
      await p.advance(500);
      p.seat('S1-B-3').click();
      await p.advance(500);
      p.seat('S1-B-4').click();
      await p.advance(500);
      expect(ids(p.picker.getHold()), via).toEqual(['S1-B-3', 'S1-B-4']);
      const sent = p.service.calls.length;
      const remove = (): void => {
        if (via === 'handle') p.picker.removeSeat('S1-B-3');
        else p.container.querySelector<HTMLButtonElement>('.sp-cart .sp-remove')?.click();
      };
      remove();
      expect(p.picker.getState().pending.remove, via).toEqual(['S1-B-3']);
      remove();
      await p.advance(1000);
      expect(holdWrites(p.service, sent).map((call) => call.method), via).toEqual(['changeHold']);
      expect(holdWrites(p.service, sent)[0]?.args[1], via).toMatchObject({ remove: { seats: ['S1-B-3'] } });
      expect(ids(p.picker.getHold()), via).toEqual(['S1-B-4']);
      p.picker.destroy();
    }
    // A seat on its way in: its Remove takes it back, and the hold that came with it is given up.
    const q = await page({ cart: 'host' }, { latencyMs: 200 });
    await q.open('Stalls');
    await q.advance(500);
    q.picker.toggleSeat('S1-B-5');
    expect(q.picker.getState().pending.add).toEqual(['S1-B-5']);
    q.picker.removeSeat('S1-B-5');
    await q.advance(2000);
    expect(holdWrites(q.service).map((call) => call.method)).toEqual(['createHold', 'releaseHold']);
    expect(q.picker.getHold()).toBeNull();
  });

  it('with cart "host", answering the wheelchair question never leaves the focus on body: it lands on the foot group, named status.messages', async () => {
    drawable();
    const p = await page({ cart: 'host' });
    const foot = p.container.querySelector<HTMLElement>('.sp-map-view > .sp-foot');
    if (foot === null) throw new Error('no foot');
    expect(foot.getAttribute('tabindex')).toBe('-1');
    expect(foot.getAttribute('aria-label')).toBe(text('status.messages'));
    p.picker.toggleSeat('S1-A-1');
    const yes = p.container.querySelector<HTMLButtonElement>('.sp-answer--yes');
    if (yes === null) throw new Error('no question');
    yes.focus();
    yes.click();
    expect(document.activeElement).toBe(foot);
    expect(foot.getAttribute('role')).toBe('group');
    expect(foot.getAttribute('tabindex')).toBe('-1');
    expect(foot.getAttribute('aria-label')).toBe(text('status.messages'));
    await p.advance();
    expect(ids(p.picker.getHold())).toEqual(['S1-A-1']);
    expect(document.activeElement).toBe(foot);
  });

  it('with cart "host", removeSeat of a held seat in an unloaded section of a split chart opens the section and removes the seat once it loads', async () => {
    const p = await page({ cart: 'host' }, { split: true }, async (service) => ({ resumeHoldId: ok(await service.adapter('buyer-1').createHold({ seats: ['S2-D-1', 'S2-D-2'] }, fresh())).holdId }));
    await p.advance();
    expect(ids(p.picker.getHold())).toEqual(['S2-D-1', 'S2-D-2']);
    expect(p.picker.getState().sections.S2).toBeUndefined();
    expect(p.picker.getState().holdSections).toEqual({ 'S2-D-1': 'S2', 'S2-D-2': 'S2' });
    expect(p.container.querySelector('.sp-cart')).toBeNull();
    const before = p.service.calls.length;
    p.picker.removeSeat('S2-D-1');
    expect(said(p.container)).toEqual([text('status.loading')]);
    await p.advance();
    await p.advance();
    const after = p.service.calls.slice(before);
    expect(after.filter((call) => call.method === 'readChartSection' || call.method === 'changeHold').map((call) => call.method)).toEqual(['readChartSection', 'changeHold']);
    expect(after.find((call) => call.method === 'readChartSection')?.args[1]).toBe('S2');
    expect(after.find((call) => call.method === 'changeHold')?.args[1]).toEqual({ version: 0, remove: { seats: ['S2-D-1'] } });
    expect(ids(p.picker.getHold())).toEqual(['S2-D-2']);
    const circle = [...p.container.querySelectorAll<HTMLButtonElement>('button[aria-expanded]')].find((button) => (button.getAttribute('aria-label') ?? '').startsWith('Circle'));
    expect(circle?.getAttribute('aria-expanded')).toBe('true');
  });

  it('after destroy() the calls of the shown view do nothing: nothing is sent, the state stays, and no element is taken', async () => {
    drawable();
    const p = await page();
    p.picker.toggleSeat('S1-B-3');
    await p.advance();
    expect(ids(p.picker.getHold())).toEqual(['S1-B-3']);
    const pop = p.container.querySelector<HTMLElement>('.sp-map > .sp-best-pop');
    const select = pop?.querySelector('select');
    if (pop === null || select === null || select === undefined) throw new Error('no popover');
    expect(select.value).toBe('A');
    p.picker.destroy();
    const state = p.picker.getState();
    const sent = p.service.calls.length;
    const mine = document.createElement('div');
    p.picker.toggleSeat('S1-B-4');
    p.picker.removeSeat('S1-B-3');
    p.picker.giveUpHold();
    p.picker.openBestAvailable('B');
    p.picker.focusSeat('S1-B-5');
    p.picker.setHighlight('B');
    p.picker.showView('list');
    p.picker.setOverlay(mine);
    await p.advance(1000);
    expect(p.service.calls.length).toBe(sent);
    expect(p.picker.getState()).toBe(state);
    expect(p.picker.getView()).toBe('map');
    expect(mine.parentNode).toBeNull();
    expect(p.container.childNodes).toHaveLength(0);
    // The map's popover, out of the page with the map, was neither opened nor changed.
    expect(pop.hidden).toBe(true);
    expect(select.value).toBe('A');
  });

  it('after destroy() closeBestAvailable does nothing: a popover open as the picker ended is left as it was, and nothing is told', async () => {
    drawable();
    const p = await page();
    p.picker.openBestAvailable('B');
    const pop = p.container.querySelector<HTMLElement>('.sp-map > .sp-best-pop');
    if (pop === null) throw new Error('no popover');
    expect(pop.hidden).toBe(false);
    p.picker.destroy();
    const state = p.picker.getState();
    p.picker.closeBestAvailable();
    expect(pop.hidden).toBe(false);
    expect(p.picker.getState()).toBe(state);
  });

  it('openBestAvailable("B") opens the form with category B chosen', async () => {
    drawable();
    const p = await page();
    const pop = p.container.querySelector<HTMLElement>('.sp-map > .sp-best-pop');
    const select = pop?.querySelector('select');
    if (pop === null || select === null || select === undefined) throw new Error('no popover');
    expect(pop.hidden).toBe(true);
    p.picker.openBestAvailable('B');
    expect(pop.hidden).toBe(false);
    expect(select.value).toBe('B');
    expect(document.activeElement).toBe(select);
    expect(p.container.querySelector('.sp-best-open')?.getAttribute('aria-expanded')).toBe('true');
    // The list: its form, with the category chosen, takes the focus.
    p.picker.showView('list');
    const own = p.container.querySelector<HTMLSelectElement>('.sp-list > form.sp-best select');
    if (own === null) throw new Error('no form in the list');
    p.picker.openBestAvailable('A');
    expect(own.value).toBe('A');
    expect(document.activeElement).toBe(own);
    // Without a category the one chosen stays, and so it does for a category the form does not offer.
    p.picker.openBestAvailable();
    expect(own.value).toBe('A');
    p.picker.openBestAvailable('Z');
    expect(own.value).toBe('A');
  });

  it("openBestAvailable opens the list's row of Best available seats where the buyer closed it, and puts the focus in its form", async () => {
    drawable();
    const p = await page();
    p.picker.showView('list');
    const row = p.container.querySelector<HTMLButtonElement>('.sp-list > button.sp-best-row');
    const select = p.container.querySelector<HTMLSelectElement>('.sp-list > form.sp-best select');
    if (row === null || select === null) throw new Error('no row');
    row.click();
    expect(row.getAttribute('aria-expanded')).toBe('false');
    expect(select.closest('[hidden]')).not.toBeNull();
    p.picker.openBestAvailable('B');
    expect(row.getAttribute('aria-expanded')).toBe('true');
    expect(select.closest('[hidden]')).toBeNull();
    expect(select.value).toBe('B');
    expect(document.activeElement).toBe(select);
  });

  it("bestAvailableOpen is true while Best available is open: opened from the bar, from the handle, and from the list's row", async () => {
    drawable();
    const p = await page();
    const open = p.container.querySelector<HTMLButtonElement>('.sp-map-view .sp-best-open');
    if (open === null) throw new Error('no Best available seats in the bar');
    let heard = 0;
    p.picker.subscribe(() => (heard += 1));
    const now = (): boolean | undefined => p.picker.getState().bestAvailableOpen;
    expect(now()).toBe(false);
    open.click();
    expect(now()).toBe(true);
    expect(heard).toBeGreaterThan(0);
    open.click();
    expect(now()).toBe(false);
    p.picker.openBestAvailable('B');
    expect(now()).toBe(true);
    // The list's row is open at first, and says so; its button closes it and opens it again.
    p.picker.showView('list');
    const row = p.container.querySelector<HTMLButtonElement>('.sp-best-row');
    if (row === null) throw new Error("no list's row");
    expect(row.getAttribute('aria-expanded')).toBe('true');
    expect(now()).toBe(true);
    row.click();
    expect(now()).toBe(false);
    row.click();
    expect(now()).toBe(true);
    row.click();
    p.picker.openBestAvailable();
    expect(now()).toBe(true);
  });

  it("closeBestAvailable closes the map's popover, gives the focus back as the Escape key does, turns bestAvailableOpen false, and holds nothing", async () => {
    drawable();
    const p = await page();
    const open = p.container.querySelector<HTMLButtonElement>('.sp-map-view .sp-best-open');
    const pop = p.container.querySelector<HTMLElement>('.sp-map > .sp-best-pop');
    if (open === null || pop === null) throw new Error('no popover');
    const now = (): boolean | undefined => p.picker.getState().bestAvailableOpen;
    const writes = (): number => p.service.calls.filter((call) => ['createHold', 'changeHold', 'releaseHold'].includes(call.method)).length;
    // Opened from the bar, the focus in it: closed, and the focus back on the button.
    open.focus();
    open.click();
    expect(pop.contains(document.activeElement)).toBe(true);
    expect(now()).toBe(true);
    p.picker.closeBestAvailable();
    expect(pop.hidden).toBe(true);
    expect(open.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(open);
    expect(now()).toBe(false);
    // Opened by a host's own button through the handle: the focus goes back to that button.
    const host = document.createElement('button');
    host.type = 'button';
    document.body.append(host);
    host.focus();
    p.picker.openBestAvailable('B');
    expect(pop.contains(document.activeElement)).toBe(true);
    p.picker.closeBestAvailable();
    expect(pop.hidden).toBe(true);
    expect(document.activeElement).toBe(host);
    expect(now()).toBe(false);
    // With the focus outside the popover, it stays where it is.
    open.click();
    host.focus();
    p.picker.closeBestAvailable();
    expect(pop.hidden).toBe(true);
    expect(document.activeElement).toBe(host);
    // Nothing of it is a request: nothing is sent, and nothing is held.
    await p.advance(1000);
    expect(writes()).toBe(0);
    expect(p.picker.getHold()).toBeNull();
  });

  it("closeBestAvailable closes the list's row of Best available seats, the focus that was in its form going to the row, and turns bestAvailableOpen false", async () => {
    drawable();
    const p = await page();
    p.picker.showView('list');
    const row = p.container.querySelector<HTMLButtonElement>('.sp-list > button.sp-best-row');
    const select = p.container.querySelector<HTMLSelectElement>('.sp-list > form.sp-best select');
    if (row === null || select === null) throw new Error('no row');
    // Open at first.
    expect(row.getAttribute('aria-expanded')).toBe('true');
    expect(p.picker.getState().bestAvailableOpen).toBe(true);
    select.focus();
    p.picker.closeBestAvailable();
    expect(row.getAttribute('aria-expanded')).toBe('false');
    expect(select.closest('[hidden]')).not.toBeNull();
    expect(document.activeElement).toBe(row);
    expect(p.picker.getState().bestAvailableOpen).toBe(false);
    // Opened again by its row, the focus elsewhere: closed, and the focus stays.
    row.click();
    expect(p.picker.getState().bestAvailableOpen).toBe(true);
    const host = document.createElement('button');
    host.type = 'button';
    document.body.append(host);
    host.focus();
    p.picker.closeBestAvailable();
    expect(row.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(host);
    expect(p.picker.getState().bestAvailableOpen).toBe(false);
  });

  it('closeBestAvailable does nothing where nothing is open: the focus, the state and what is said stay as they are', async () => {
    drawable();
    const p = await page();
    const pop = p.container.querySelector<HTMLElement>('.sp-map > .sp-best-pop');
    const open = p.container.querySelector<HTMLButtonElement>('.sp-map-view .sp-best-open');
    if (pop === null || open === null) throw new Error('no popover');
    const host = document.createElement('button');
    host.type = 'button';
    document.body.append(host);
    host.focus();
    let heard = 0;
    p.picker.subscribe(() => (heard += 1));
    const said = (): string => [...p.container.querySelectorAll('[role="status"]')].map((region) => region.textContent ?? '').join('|');
    // The map's popover closed.
    const mapped = { state: p.picker.getState(), said: said() };
    expect(mapped.state.bestAvailableOpen).toBe(false);
    p.picker.closeBestAvailable();
    expect(pop.hidden).toBe(true);
    expect(open.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(host);
    expect(heard).toBe(0);
    expect(p.picker.getState()).toBe(mapped.state);
    expect(said()).toBe(mapped.said);
    // The list's row closed by the buyer.
    p.picker.showView('list');
    const row = p.container.querySelector<HTMLButtonElement>('.sp-list > button.sp-best-row');
    if (row === null) throw new Error('no row');
    row.click();
    host.focus();
    heard = 0;
    const listed = { state: p.picker.getState(), said: said() };
    p.picker.closeBestAvailable();
    expect(row.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(host);
    expect(heard).toBe(0);
    expect(p.picker.getState()).toBe(listed.state);
    expect(said()).toBe(listed.said);
  });

  it('bestAvailableOpen turns false as Best available closes: by the Escape key, by a hold its request made, by a view switch, and by its button leaving the page', async () => {
    drawable();
    const p = await page();
    const open = p.container.querySelector<HTMLButtonElement>('.sp-map-view .sp-best-open');
    const pop = p.container.querySelector<HTMLElement>('.sp-map > .sp-best-pop');
    if (open === null || pop === null) throw new Error('no popover');
    const now = (): boolean | undefined => p.picker.getState().bestAvailableOpen;
    // The Escape key in the popover.
    open.click();
    expect(now()).toBe(true);
    pop.querySelector('select')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(pop.hidden).toBe(true);
    expect(now()).toBe(false);
    // A hold its request made: the popover has done its work.
    open.click();
    expect(now()).toBe(true);
    pop.querySelector<HTMLFormElement>('form.sp-best')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await p.advance();
    expect(p.picker.getHold()?.seats.length).toBeGreaterThan(0);
    expect(pop.hidden).toBe(true);
    expect(now()).toBe(false);
    // A view switch: from the map with the popover open to the list with its row closed, and from the list's open row to the map.
    p.picker.showView('list');
    expect(now()).toBe(true);
    p.container.querySelector<HTMLButtonElement>('.sp-best-row')?.click();
    expect(now()).toBe(false);
    p.picker.showView('map');
    open.click();
    expect(now()).toBe(true);
    p.picker.showView('list');
    expect(now()).toBe(false);
    p.container.querySelector<HTMLButtonElement>('.sp-best-row')?.click();
    expect(now()).toBe(true);
    p.picker.showView('map');
    expect(now()).toBe(false);
    // Its button leaves the page, by a style of the host's: a blur with no element after it, the button with no box.
    open.click();
    expect(now()).toBe(true);
    open.focus();
    expect(open.getClientRects()).toHaveLength(0);
    open.blur();
    expect(pop.hidden).toBe(true);
    expect(now()).toBe(false);
  });

  it("setOverlay puts the host's element under the map's bar, inside the top band, follows the map and the 3D view, is absent from the list, and null gives it back untouched", async () => {
    drawable();
    const fake = fakeView();
    registered.push(registerViewMaker('venue3d', fake.maker));
    const p = await page();
    const mine = document.createElement('div');
    mine.className = 'host-chips';
    mine.setAttribute('data-host', 'chips');
    mine.append(document.createElement('button'));
    const before = mine.outerHTML;
    p.picker.setOverlay(mine);
    const slot = p.container.querySelector<HTMLElement>('.sp-map-view .sp-overlay-slot');
    const bar = p.container.querySelector<HTMLElement>('.sp-map-view .sp-overlay');
    if (slot === null || bar === null) throw new Error('no slot');
    expect(mine.parentElement).toBe(slot);
    // Inside the top band: the band is measured down the bar, then the slot that holds it, then the bar's inset.
    vi.spyOn(bar, 'getBoundingClientRect').mockReturnValue({ top: 16, bottom: 60, left: 0, right: 0, width: 0, height: 44, x: 0, y: 16, toJSON: () => ({}) });
    vi.spyOn(slot, 'getBoundingClientRect').mockImplementation(() => ({ top: 60, bottom: 112, left: 0, right: 0, width: 0, height: slot.contains(mine) ? 52 : 0, x: 0, y: 60, toJSON: () => ({}) }));
    window.dispatchEvent(new Event('resize'));
    expect(p.container.querySelector('.sp-map')?.getAttribute('data-band-top')).toBe(String(60 + 52 + 16));
    // It follows the shown view: the 3D view's slot, nowhere in the list, and the map's again.
    p.picker.showView('venue3d');
    expect(mine.parentElement).toBe(fake.parts.slot);
    p.picker.showView('list');
    expect(mine.parentNode).toBeNull();
    expect(p.container.contains(mine)).toBe(false);
    p.picker.showView('map');
    expect(mine.parentElement).toBe(slot);
    // Taken back: out of the slot, as the host gave it.
    p.picker.setOverlay(null);
    expect(mine.parentNode).toBeNull();
    expect(mine.outerHTML).toBe(before);
    expect(slot.childNodes).toHaveLength(0);
    // Given again, and the picker destroyed: given back too.
    p.picker.setOverlay(mine);
    expect(mine.parentElement).toBe(slot);
    p.picker.destroy();
    expect(mine.parentNode).toBeNull();
    expect(mine.outerHTML).toBe(before);
  });
});
