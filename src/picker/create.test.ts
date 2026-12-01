// @vitest-environment jsdom
// `createPicker`: the store and its list in one container, with one handle.
// What it starts and what `destroy()` ends, which options `setOptions` takes
// while the picker runs and which it leaves as they were, and what a host is
// told between the release and the new hold of a swap.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMockService, type MockOptions, type MockService } from '../mock/index';
import type { Hold } from './adapter';
import { createPicker, type Picker } from './index';
import { FRESH, T0, THEATRE, ids } from './rig.test';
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
