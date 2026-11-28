// @vitest-environment jsdom
// The React component: it makes a picker once, in an effect, hands later
// props to `setOptions`, survives strict mode's mount, unmount and mount, and
// gives its handle to a ref. The last tests read what `npm run build` wrote.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath, URL as NodeUrl } from 'node:url';
import { act, cleanup, render } from '@testing-library/react';
import { createRef, StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMockService, type MockService } from '../mock/index';
import type { Hold } from '../picker/index';
import { FRESH, T0, THEATRE, ids } from '../picker/rig.test';
import { SeatPicker, type SeatPickerHandle } from './index';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** Lets every answer that is due arrive, and moves the clock by `ms`. */
const advance = (ms = 0): Promise<void> =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

function mock(): MockService {
  vi.useFakeTimers({ now: T0 });
  return createMockService({ chart: THEATRE, now: () => Date.now(), lifetimesMs: FRESH });
}

/** Opens the first section with a click on its heading button, and presses a seat of it. */
async function hold(container: HTMLElement, seatId: string): Promise<void> {
  container.querySelector<HTMLButtonElement>('button[aria-expanded]')?.click();
  await advance();
  const seat = container.querySelector<HTMLButtonElement>(`button[data-seat="${seatId}"]`);
  if (seat === null) throw new Error(`no button for the seat ${seatId}`);
  seat.click();
  await advance();
}

describe('SeatPicker', () => {
  it('renders the list for a mock adapter', async () => {
    const service = mock();
    const view = render(<SeatPicker adapter={service.adapter('buyer-1')} className="host-box" />);
    await advance();
    const box = view.container.querySelector('.host-box');
    expect(box?.querySelector('.sp-list')).not.toBeNull();
    expect([...(box?.querySelectorAll('button[aria-expanded]') ?? [])].map((button) => button.getAttribute('aria-label')?.split(', ')[0])).toEqual(['Stalls', 'Circle']);
  });

  it('under StrictMode no timer is left after unmount', async () => {
    const service = mock();
    const view = render(
      <StrictMode>
        <SeatPicker adapter={service.adapter('buyer-1')} holdPollSeconds={5} />
      </StrictMode>,
    );
    await advance();
    // The picker of the first mount was destroyed with its list: one list is drawn.
    expect(view.container.querySelectorAll('.sp-list')).toHaveLength(1);
    await hold(view.container, 'S1-B-3');
    expect(view.container.querySelector('.sp-cart li')).not.toBeNull();
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
    const before = service.calls.length;
    await vi.advanceTimersByTimeAsync(120_000);
    expect(service.calls.length).toBe(before);
  });

  it('a new onHoldChange function does not remount', async () => {
    const service = mock();
    const first: (Hold | null)[] = [];
    const second: (Hold | null)[] = [];
    const view = render(<SeatPicker adapter={service.adapter('buyer-1')} onHoldChange={(hold) => first.push(hold)} strings={{ 'cart.heading': 'Seats' }} />);
    await advance();
    const box = view.container.firstElementChild;
    const root = box?.firstElementChild;
    expect(root?.classList.contains('sp-list')).toBe(true);
    // A host that writes its props inline: a new function, a new adapter object and a new object of texts each time.
    view.rerender(<SeatPicker adapter={service.adapter('buyer-1')} onHoldChange={(hold) => second.push(hold)} strings={{ 'cart.heading': 'Seats' }} />);
    expect(view.container.firstElementChild).toBe(box);
    expect(box?.firstElementChild).toBe(root);
    await hold(view.container, 'S1-B-3');
    expect(view.container.firstElementChild?.firstElementChild).toBe(root);
    expect(first).toEqual([]);
    expect(second.map(ids)).toEqual([['S1-B-3']]);
  });

  it("the handle's releaseHold releases", async () => {
    const service = mock();
    const handle = createRef<SeatPickerHandle>();
    const view = render(<SeatPicker ref={handle} adapter={service.adapter('buyer-1')} />);
    await advance();
    await hold(view.container, 'S1-B-3');
    expect(ids(handle.current?.getHold() ?? null)).toEqual(['S1-B-3']);
    let released: Promise<void> | undefined;
    await act(async () => {
      released = handle.current?.releaseHold();
      await vi.advanceTimersByTimeAsync(0);
    });
    await expect(released).resolves.toBeUndefined();
    expect(handle.current?.getHold()).toBeNull();
    expect(service.calls.filter((call) => call.method === 'releaseHold')).toHaveLength(1);
  });
});

describe('the built react entry', () => {
  const dist = new NodeUrl('../../dist/', import.meta.url);
  const read = (path: string): string => {
    const file = fileURLToPath(new NodeUrl(path, dist));
    if (!existsSync(file)) throw new Error(`${file} is not there: run \`npm run build\` before the tests`);
    return readFileSync(file, 'utf8');
  };

  it("the built file's first statement is 'use client'", () => {
    const text = read('react/index.js');
    // Nothing but comments and white space may stand before it, or it is no directive.
    const leading = text.replace(/^(?:\s+|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*/, '');
    expect(leading).toMatch(/^(['"])use client\1;?\s/);
  });

  it('the built file takes React from the host and the picker from its own entry, and a host of the picker alone needs no React', () => {
    const text = read('react/index.js');
    const from = [...text.matchAll(/\bfrom\s*["']([^"']+)["']/g)].map((match) => match[1]);
    expect(new Set(from)).toEqual(new Set(['react', 'react/jsx-runtime', '../picker.js']));
    // No copy of React's code, and no copy of the list's: one picker for a page that uses both entries.
    expect(text).not.toMatch(/__CLIENT_INTERNALS|react\.production|function mountListView/);
    for (const name of readdirSync(dist).filter((file) => file.endsWith('.js'))) expect(read(name), name).not.toMatch(/\bfrom\s*["']react/);
  });
});
