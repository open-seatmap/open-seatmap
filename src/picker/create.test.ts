// @vitest-environment jsdom
// `createPicker`: the store and its list in one container, with one handle.
// What it starts and what `destroy()` ends, which options `setOptions` takes
// while the picker runs and which it leaves as they were, and what a host is
// told between the release and the new hold of a swap.

import { readFileSync } from 'node:fs';
import { URL as NodeUrl } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMockService, type MockOptions, type MockService } from '../mock/index';
import type { Hold } from './adapter';
import { createPicker, type Picker } from './index';
import { FRESH, T0, THEATRE, fresh, ids, ok } from './rig.test';
import type { PickerOptions } from './store';
import { formatString } from './strings';

const made: Picker[] = [];

afterEach(() => {
  for (const picker of made.splice(0)) picker.destroy();
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  document.body.replaceChildren();
  vi.useRealTimers();
});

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

async function page(options: Partial<PickerOptions> = {}, mock: Partial<MockOptions> = {}): Promise<Page> {
  vi.useFakeTimers({ now: T0 });
  const service = createMockService({ chart: THEATRE, now: () => Date.now(), lifetimesMs: FRESH, ...mock });
  const container = document.createElement('div');
  document.body.append(container);
  const picker = createPicker(container, { adapter: service.adapter('buyer-1'), ...options });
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
