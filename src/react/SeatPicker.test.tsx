// @vitest-environment jsdom
// The React component: it makes a picker once, in an effect, hands later
// props to `setOptions`, survives strict mode's mount, unmount and mount, and
// gives its handle to a ref. The last tests read what `npm run build` wrote.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath, URL as NodeUrl } from 'node:url';
import { act, cleanup, render } from '@testing-library/react';
import { createRef, StrictMode, useLayoutEffect, useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMockService, type MockService } from '../mock/index';
import { RecordingContext } from '../picker/canvas/recording-context';
import { SettleError, formatString, type Hold, type PickerState, type PickerView, type Venue3dModule, type VenueViewOptions } from '../picker/index';
import { FRESH, T0, THEATRE, ids } from '../picker/rig.test';
import { SeatPicker, type SeatPickerHandle } from './index';

const realGetContext = HTMLCanvasElement.prototype.getContext;

afterEach(() => {
  cleanup();
  HTMLCanvasElement.prototype.getContext = realGetContext;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/**
 * Gives the page a 2D context, a recording one, so that a picker made after it draws the map beside the list; with
 * `webgl2`, a WebGL2 context too, which the probe of the 3D view asks for and gives back.
 */
function drawable(webgl2 = false): void {
  HTMLCanvasElement.prototype.getContext = function getContext(kind: string) {
    if (kind === 'webgl2' && webgl2) return { getParameter: () => 16384, getExtension: () => ({ loseContext: () => undefined }) };
    return kind === '2d' ? new RecordingContext() : null;
  } as unknown as typeof realGetContext;
  vi.stubGlobal('CanvasRenderingContext2D', function CanvasRenderingContext2D() {});
}

/** A loader of a stand-in 3D module, whose views count their mounts and disposes, note where they were asked to show, and can fail. */
function fakeVenue(): { load: () => Promise<Venue3dModule>; mounts: number; disposes: number; shows: string[][]; fail: (code: 'WEBGL_CONTEXT_LOST') => void } {
  const heard: VenueViewOptions[] = [];
  const module: Venue3dModule = {
    mountVenueView(host, _store, options) {
      fake.mounts += 1;
      heard.push(options);
      const element = document.createElement('div');
      element.className = 'fake-venue';
      host.append(element);
      const nothing = (): void => undefined;
      return {
        element,
        update: nothing,
        setPlacement: nothing,
        show: (to, seatId) => {
          fake.shows.push(seatId === undefined ? [to] : [to, seatId]);
        },
        zoom: nothing,
        refit: nothing,
        zoomToPitch: nothing,
        project: () => null,
        inspect: () => ({ mode: 'overview', fovDeg: 50, yaw: 0, pitch: 0, frames: 0, drawCalls: 0, triangles: 0, tier: options.tier }),
        setActive: nothing,
        resize: nothing,
        dispose: () => {
          fake.disposes += 1;
          element.remove();
        },
      };
    },
  };
  const fake = {
    mounts: 0,
    disposes: 0,
    shows: [] as string[][],
    load: () => Promise.resolve(module),
    fail: (code: 'WEBGL_CONTEXT_LOST') => heard[heard.length - 1]?.onFailure(code),
  };
  return fake;
}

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
  container.querySelector<HTMLButtonElement>('button[data-place]')?.click();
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
    // The component's own box, which picker.css gives the container's height: by a class, and never by an inline style,
    // which a page's content security policy refuses where a server wrote it.
    expect(box?.classList.contains('sp-picker')).toBe(true);
    expect(box?.getAttribute('style')).toBeNull();
    expect([...(box?.querySelectorAll('button[data-place]') ?? [])].map((button) => button.getAttribute('aria-label')?.split(', ')[0])).toEqual(['Stalls', 'Circle']);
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
    const view = render(
      <SeatPicker adapter={service.adapter('buyer-1')} onHoldChange={(hold) => first.push(hold)} strings={{ 'cart.heading': 'Seats' }} categoryText={{ A: { price: '10' } }} theme={{ text: '#000000' }} />,
    );
    await advance();
    const box = view.container.firstElementChild;
    const root = box?.firstElementChild;
    expect(root?.classList.contains('sp-list')).toBe(true);
    // A host that writes its props inline: a new function, and a new object for the adapter, the texts, the categories
    // and the theme, each time.
    view.rerender(
      <SeatPicker adapter={service.adapter('buyer-1')} onHoldChange={(hold) => second.push(hold)} strings={{ 'cart.heading': 'Seats' }} categoryText={{ A: { price: '10' } }} theme={{ text: '#000000' }} />,
    );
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

describe('SeatPicker, the options that change', () => {
  it('later props reach the picker: oneCategoryPerHold, onError and newIdempotencyKey, each from the next act', async () => {
    const service = mock();
    const adapter = service.adapter('buyer-1');
    const errors: string[] = [];
    const view = render(<SeatPicker adapter={adapter} />);
    await advance();
    view.rerender(<SeatPicker adapter={adapter} oneCategoryPerHold onError={(error) => errors.push(error.code)} newIdempotencyKey={() => `host-key-${service.calls.length}`} />);
    await hold(view.container, 'S1-B-3');
    // The key the host's function made.
    const created = service.calls.find((call) => call.method === 'createHold');
    expect((created?.args[1] as { idempotencyKey?: string } | undefined)?.idempotencyKey).toMatch(/^host-key-/);
    // A seat of the circle, another category: not sent, and said why.
    const circle = [...view.container.querySelectorAll<HTMLButtonElement>('button[data-place]')][1];
    circle?.click();
    await advance();
    view.container.querySelector<HTMLButtonElement>('button[data-seat="S2-D-1"]')?.click();
    await advance();
    expect(service.calls.filter((call) => call.method === 'changeHold')).toEqual([]);
    expect(view.container.querySelector('[role="status"]')?.textContent).toContain(formatString(undefined, 'limit.category'));
    // A fault of the service, told to the host's function.
    service.failNext('changeHold', { ok: false, code: 'BAD_REQUEST' });
    view.container.querySelector<HTMLButtonElement>('button[data-seat="S1-B-4"]')?.click();
    await advance();
    expect(errors).toEqual(['BAD_REQUEST']);
  });

  it('settle() of the handle before a picker is made is rejected with a SettleError, as every settle() that cannot tell is', async () => {
    const service = mock();
    let early: unknown;
    function Host() {
      const handle = useRef<SeatPickerHandle>(null);
      // A layout effect runs before the component's own effect has made the picker.
      useLayoutEffect(() => {
        handle.current?.settle().then(
          () => undefined,
          (error: unknown) => {
            early = error;
          },
        );
      }, []);
      return <SeatPicker ref={handle} adapter={service.adapter('buyer-1')} />;
    }
    render(<Host />);
    await advance();
    expect(early).toBeInstanceOf(SettleError);
    expect((early as SettleError).code).toBe('STOPPED');
    expect((early as SettleError).hold).toBeNull();
  });
});

describe('the package', () => {
  const manifest = JSON.parse(readFileSync(fileURLToPath(new NodeUrl('../../package.json', import.meta.url)), 'utf8')) as {
    files: string[];
    exports: Record<string, unknown>;
    peerDependencies?: Record<string, string>;
    peerDependenciesMeta?: Record<string, { optional?: boolean }>;
  };

  it('React is an optional peer dependency, of the version the tests run', () => {
    // three is the other optional peer, of the 3D view's entry alone.
    expect(manifest.peerDependencies).toEqual({ react: '^19.0.0', 'react-dom': '^19.0.0', three: '>=0.186.0 <0.190.0' });
    expect(manifest.peerDependenciesMeta).toEqual({ react: { optional: true }, 'react-dom': { optional: true }, three: { optional: true } });
  });

  it('publishes the built code and the format, and neither the site nor the browser tests', () => {
    expect(manifest.files).toEqual(['dist', 'spec']);
    expect(manifest.exports['./react']).toEqual({ types: './dist/react/index.d.ts', default: './dist/react/index.js' });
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

describe('the state through the handle', () => {
  it('a listener subscribed through the handle before strict mode made the picker twice hears the picker that runs', async () => {
    const service = mock();
    const heard: (PickerState | null)[] = [];
    const box: { handle: SeatPickerHandle | null } = { handle: null };
    function Host() {
      const ref = useRef<SeatPickerHandle>(null);
      // A layout effect runs before the component's own effect has made its picker, and strict mode runs both twice.
      useLayoutEffect(() => {
        box.handle = ref.current;
        return ref.current?.subscribe(() => heard.push(ref.current?.getState() ?? null));
      }, []);
      return <SeatPicker ref={ref} adapter={service.adapter('buyer-1')} />;
    }
    const view = render(<StrictMode><Host /></StrictMode>);
    await advance();
    await hold(view.container, 'S1-B-3');
    const last = heard[heard.length - 1];
    expect(ids(last?.hold ?? null)).toEqual(['S1-B-3']);
    expect(last).toBe(box.handle?.getState());
  });

  it('the function subscribe() answers ends the subscription, made before there is a picker or after', async () => {
    const service = mock();
    const heard: string[] = [];
    const ends: ((() => void) | undefined)[] = [];
    const ref = createRef<SeatPickerHandle>();
    function Host() {
      useLayoutEffect(() => {
        ends.push(ref.current?.subscribe(() => heard.push('early')));
        ends.push(ref.current?.subscribe(() => heard.push('ended before a picker was made')));
        ends[1]?.();
      }, []);
      return <SeatPicker ref={ref} adapter={service.adapter('buyer-1')} />;
    }
    const view = render(<Host />);
    await advance();
    ends.push(ref.current?.subscribe(() => heard.push('late')));
    heard.length = 0;
    await hold(view.container, 'S1-B-3');
    expect(new Set(heard)).toEqual(new Set(['early', 'late']));
    for (const end of ends) end?.();
    heard.length = 0;
    view.container.querySelector<HTMLButtonElement>('button[data-seat="S1-B-4"]')?.click();
    await advance();
    expect(ids(ref.current?.getHold() ?? null)).toEqual(['S1-B-3', 'S1-B-4']);
    expect(heard).toEqual([]);
  });

  it('a listener is told when the picker is made, and one that throws is reported and stops neither the picker nor another listener', async () => {
    const reported = vi.fn();
    vi.stubGlobal('reportError', reported);
    const service = mock();
    const thrown = new Error('a listener of the host');
    const heard: (string | undefined)[] = [];
    const ref = createRef<SeatPickerHandle>();
    function Host() {
      useLayoutEffect(() => {
        ref.current?.subscribe(() => { throw thrown; });
        ref.current?.subscribe(() => heard.push(ref.current?.getState()?.status));
      }, []);
      return <SeatPicker ref={ref} adapter={service.adapter('buyer-1')} />;
    }
    const view = render(<Host />);
    // Before any answer of the service: the state of the picker that was made just now.
    expect(heard).toEqual(['loading']);
    expect(reported.mock.calls).toEqual([[thrown]]);
    await advance();
    expect(heard[heard.length - 1]).toBe('ready');
    expect(view.container.querySelector('.sp-list')).not.toBeNull();
  });

  it('where the platform has no reportError, what a listener throws as the picker is made is said on the console', async () => {
    vi.stubGlobal('reportError', undefined);
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const service = mock();
    const thrown = new Error('a listener of the host');
    let calls = 0;
    const ref = createRef<SeatPickerHandle>();
    function Host() {
      useLayoutEffect(() => ref.current?.subscribe(() => {
        calls += 1;
        if (calls === 1) throw thrown;
      }), []);
      return <SeatPicker ref={ref} adapter={service.adapter('buyer-1')} />;
    }
    const view = render(<Host />);
    const messages = said.mock.calls.map(([error]) => error as unknown);
    said.mockRestore();
    expect(messages).toEqual([thrown]);
    await advance();
    expect(view.container.querySelector('.sp-list')).not.toBeNull();
  });

  it('outside a page, where a reportError would end the process, what a listener throws as the picker is made is said on the console', async () => {
    const reported = vi.fn();
    vi.stubGlobal('reportError', reported);
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const service = mock();
    const page = document;
    const thrown = new Error('a listener of the host');
    let calls = 0;
    const ref = createRef<SeatPickerHandle>();
    function Host() {
      useLayoutEffect(() => {
        // The first listener takes the document away as it throws, and the second gives it back.
        ref.current?.subscribe(() => {
          calls += 1;
          if (calls > 1) return;
          vi.stubGlobal('document', undefined);
          throw thrown;
        });
        ref.current?.subscribe(() => vi.stubGlobal('document', page));
      }, []);
      return <SeatPicker ref={ref} adapter={service.adapter('buyer-1')} />;
    }
    const view = render(<Host />);
    const messages = said.mock.calls.map(([error]) => error as unknown);
    said.mockRestore();
    expect(reported).not.toHaveBeenCalled();
    expect(messages).toEqual([thrown]);
    await advance();
    expect(view.container.querySelector('.sp-list')).not.toBeNull();
  });

  it('a report that fails stops neither the component nor another listener', async () => {
    vi.stubGlobal('reportError', () => {
      throw new Error('the report');
    });
    const service = mock();
    const heard: (string | undefined)[] = [];
    const ref = createRef<SeatPickerHandle>();
    let calls = 0;
    function Host() {
      useLayoutEffect(() => {
        ref.current?.subscribe(() => {
          calls += 1;
          if (calls === 1) throw new Error('a listener of the host');
        });
        ref.current?.subscribe(() => heard.push(ref.current?.getState()?.status));
      }, []);
      return <SeatPicker ref={ref} adapter={service.adapter('buyer-1')} />;
    }
    const view = render(<Host />);
    expect(heard).toEqual(['loading']);
    await advance();
    expect(view.container.querySelector('.sp-list')).not.toBeNull();
  });

  it('a listener hears what the end of the component changes, and nothing of the picker after it', async () => {
    const service = mock();
    const ref = createRef<SeatPickerHandle>();
    const view = render(<SeatPicker ref={ref} adapter={service.adapter('buyer-1')} />);
    await advance();
    await hold(view.container, 'S1-B-3');
    // A wheelchair space: the picker's own question is open, and the end of the component closes it.
    view.container.querySelector<HTMLButtonElement>('button[data-seat="S1-A-1"]')?.click();
    await advance();
    const kept = ref.current;
    expect(kept?.getState()?.confirmation).not.toBeNull();
    const heard: unknown[] = [];
    kept?.subscribe(() => heard.push(kept.getState()?.confirmation));
    view.unmount();
    expect(heard).toEqual([null]);
    kept?.subscribe(() => heard.push('given after the component was gone'));
    let released: Promise<boolean> | undefined;
    await act(async () => {
      released = kept?.tryReleaseHold();
      await vi.advanceTimersByTimeAsync(0);
    });
    await expect(released).resolves.toBe(true);
    expect(kept?.getState()?.hold).toBeNull();
    expect(heard).toEqual([null]);
  });

  it('the handle is one object for as long as the component is mounted, though a callback ref written inline is handed it at every drawing', async () => {
    const service = mock();
    const adapter = service.adapter('buyer-1');
    const given: (SeatPickerHandle | null)[] = [];
    const view = render(<SeatPicker ref={(handle) => { given.push(handle); }} adapter={adapter} />);
    await advance();
    view.rerender(<SeatPicker ref={(handle) => { given.push(handle); }} adapter={adapter} />);
    await advance();
    view.rerender(<SeatPicker ref={(handle) => { given.push(handle); }} adapter={adapter} />);
    await advance();
    expect(given.map((handle) => (handle === null ? null : handle === given[0]))).toEqual([true, null, true, null, true]);
  });

  it("the handle's getState() passes the store's object through, unchanged", async () => {
    const service = mock();
    const ref = createRef<SeatPickerHandle>();
    render(<SeatPicker ref={ref} adapter={service.adapter('buyer-1')} />);
    await advance();
    expect(ref.current?.getState()).not.toBeNull();
    expect(ref.current?.getState()).toBe(ref.current?.getState());
  });

  it('before the component has made its picker, getState() is null and tryReleaseHold() resolves false', async () => {
    const service = mock();
    let state: PickerState | null | undefined;
    let released: Promise<boolean> | undefined;
    function Host() {
      const ref = useRef<SeatPickerHandle>(null);
      useLayoutEffect(() => {
        state = ref.current?.getState();
        released = ref.current?.tryReleaseHold();
      }, []);
      return <SeatPicker ref={ref} adapter={service.adapter('buyer-1')} />;
    }
    render(<Host />);
    await advance();
    expect(state).toBeNull();
    await expect(released).resolves.toBe(false);
  });

  it("under strict mode a release a layout effect asks on the second pass, of the first picker, destroyed while it loaded, is answered", async () => {
    const service = mock();
    const states: (PickerState | null | undefined)[] = [];
    const answers: (boolean | 'pending')[] = [];
    function Host() {
      const ref = useRef<SeatPickerHandle>(null);
      useLayoutEffect(() => {
        states.push(ref.current?.getState());
        const at = answers.push('pending') - 1;
        void ref.current?.tryReleaseHold().then((released) => {
          answers[at] = released;
        });
      }, []);
      return <SeatPicker ref={ref} adapter={service.adapter('buyer-1')} />;
    }
    render(<StrictMode><Host /></StrictMode>);
    await advance(30_000);
    // The first pass ran before any picker was made; the second reached the first picker, which was destroyed.
    expect(states.map((state) => (state === null || state === undefined ? state : state.status))).toEqual([null, 'loading']);
    expect(answers).toEqual([false, true]);
    expect(service.calls.filter((call) => call.method === 'releaseHold')).toEqual([]);
  });

  it("the handle's tryReleaseHold() releases and resolves true", async () => {
    const service = mock();
    const ref = createRef<SeatPickerHandle>();
    const view = render(<SeatPicker ref={ref} adapter={service.adapter('buyer-1')} />);
    await advance();
    await hold(view.container, 'S1-B-3');
    let released: Promise<boolean> | undefined;
    await act(async () => {
      released = ref.current?.tryReleaseHold();
      await vi.advanceTimersByTimeAsync(0);
    });
    await expect(released).resolves.toBe(true);
    expect(ref.current?.getHold()).toBeNull();
  });

  it('a handle kept after the component is gone still reaches the picker it made: tryReleaseHold() releases', async () => {
    const service = mock();
    const ref = createRef<SeatPickerHandle>();
    const view = render(<SeatPicker ref={ref} adapter={service.adapter('buyer-1')} />);
    await advance();
    await hold(view.container, 'S1-B-3');
    const kept = ref.current;
    view.unmount();
    let released: Promise<boolean> | undefined;
    await act(async () => {
      released = kept?.tryReleaseHold();
      await vi.advanceTimersByTimeAsync(0);
    });
    await expect(released).resolves.toBe(true);
    expect(service.calls.filter((call) => call.method === 'releaseHold')).toHaveLength(1);
  });

  it('a later confirmAccessibleRequest prop reaches the picker for the next yes', async () => {
    const service = mock();
    const gate = vi.fn(() => Promise.resolve(false));
    const adapter = service.adapter('buyer-1');
    const view = render(<SeatPicker adapter={adapter} />);
    await advance();
    view.rerender(<SeatPicker adapter={adapter} confirmAccessibleRequest={gate} />);
    view.container.querySelector<HTMLButtonElement>('button[data-place]')?.click();
    await advance();
    view.container.querySelector<HTMLButtonElement>('button[data-seat="S1-A-1"]')?.click();
    await advance();
    [...view.container.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === formatString(undefined, 'wheelchair.confirm'))?.click();
    await advance();
    expect(gate).toHaveBeenCalledWith({ kind: 'seat', seatId: 'S1-A-1', flags: ['wheelchair'], rule: 'reserved' });
    expect(service.calls.filter((call) => call.method === 'createHold')).toEqual([]);
  });

  it('an overlay given through the handle before strict mode made the picker twice is used by the picker that runs', async () => {
    drawable();
    const service = mock();
    const mine = document.createElement('div');
    mine.className = 'host-chips';
    const box: { handle: SeatPickerHandle | null } = { handle: null };
    function Host() {
      const ref = useRef<SeatPickerHandle>(null);
      // A layout effect runs before the component's own effect has made its picker, and strict mode runs both twice.
      useLayoutEffect(() => {
        box.handle = ref.current;
        ref.current?.setOverlay(mine);
        // Before there is a picker the others do nothing, and the view is the one the picker will show first.
        ref.current?.toggleSeat('S1-B-3');
        ref.current?.showView('list');
        expect(ref.current?.getView()).toBe('map');
      }, []);
      return <SeatPicker ref={ref} adapter={service.adapter('buyer-1')} />;
    }
    const view = render(<StrictMode><Host /></StrictMode>);
    await advance();
    // One picker runs, and its map's slot holds the element.
    expect(view.container.querySelectorAll('.sp-map-view')).toHaveLength(1);
    expect(mine.parentElement).toBe(view.container.querySelector('.sp-map-view .sp-overlay-slot'));
    expect(box.handle?.getView()).toBe('map');
    expect(service.calls.filter((call) => call.method === 'createHold')).toEqual([]);
    // Taken back through the handle: out of the slot.
    act(() => box.handle?.setOverlay(null));
    expect(mine.parentNode).toBeNull();
  });

  it('onViewChange passes through setOptions', async () => {
    drawable();
    const service = mock();
    const first: PickerView[] = [];
    const second: PickerView[] = [];
    const ref = createRef<SeatPickerHandle>();
    const adapter = service.adapter('buyer-1');
    const view = render(<SeatPicker ref={ref} adapter={adapter} onViewChange={(shown) => first.push(shown)} />);
    await advance();
    view.rerender(<SeatPicker ref={ref} adapter={adapter} onViewChange={(shown) => second.push(shown)} />);
    act(() => ref.current?.showView('list'));
    expect(ref.current?.getView()).toBe('list');
    expect(first).toEqual([]);
    expect(second).toEqual(['list']);
    // Taken away by a drawing without it.
    view.rerender(<SeatPicker ref={ref} adapter={adapter} />);
    act(() => ref.current?.showView('map'));
    expect(second).toEqual(['list']);
  });

  it('a panel given through the handle before strict mode made the picker twice is used by the picker that runs', async () => {
    drawable(true);
    const service = mock();
    const venue = fakeVenue();
    const panel = document.createElement('div');
    document.body.append(panel);
    const box: { handle: SeatPickerHandle | null } = { handle: null };
    function Host() {
      const ref = useRef<SeatPickerHandle>(null);
      // A layout effect runs before the component's own effect has made its picker, and strict mode runs both twice.
      useLayoutEffect(() => {
        box.handle = ref.current;
        ref.current?.setVenuePanel(panel);
      }, []);
      return <SeatPicker ref={ref} adapter={service.adapter('buyer-1')} venue3d={{ load: venue.load }} />;
    }
    const view = render(<StrictMode><Host /></StrictMode>);
    await advance();
    // One picker runs, and one view of the venue lies in the panel: the first picker was destroyed before its module came.
    expect(view.container.querySelectorAll('.sp-map-view')).toHaveLength(1);
    expect(venue.mounts).toBe(1);
    expect(venue.disposes).toBe(0);
    expect(panel.querySelectorAll('.fake-venue')).toHaveLength(1);
    // Taken back through the handle: out of the panel, and not disposed.
    act(() => box.handle?.setVenuePanel(null));
    expect(panel.childNodes).toHaveLength(0);
    expect(venue.disposes).toBe(0);
    // Given again: the same view.
    act(() => box.handle?.setVenuePanel(panel));
    expect(panel.querySelectorAll('.fake-venue')).toHaveLength(1);
    expect(venue.mounts).toBe(1);
    view.unmount();
    expect(venue.disposes).toBe(1);
  });

  it('onVenueStatus passes through setOptions', async () => {
    drawable(true);
    const service = mock();
    const venue = fakeVenue();
    const first: string[] = [];
    const second: string[] = [];
    const ref = createRef<SeatPickerHandle>();
    const adapter = service.adapter('buyer-1');
    const load = venue.load;
    const view = render(<SeatPicker ref={ref} adapter={adapter} venue3d={{ load }} onVenueStatus={(status) => first.push(status)} />);
    await advance();
    view.rerender(<SeatPicker ref={ref} adapter={adapter} venue3d={{ load }} onVenueStatus={(status, code) => second.push(code === undefined ? status : `${status} ${code}`)} />);
    act(() => ref.current?.showView('venue3d'));
    await advance();
    expect(first).toEqual([]);
    expect(second).toEqual(['loading']);
    act(() => venue.fail('WEBGL_CONTEXT_LOST'));
    await advance();
    expect(second).toEqual(['loading', 'failed WEBGL_CONTEXT_LOST']);
    // Taken away by a drawing without it; and none is said for a picker without the option.
    view.rerender(<SeatPicker ref={ref} adapter={adapter} venue3d={{ load }} />);
    expect(second).toEqual(['loading', 'failed WEBGL_CONTEXT_LOST']);
    view.unmount();
    const none: string[] = [];
    render(<SeatPicker adapter={adapter} onVenueStatus={(status) => none.push(status)} />);
    await advance();
    expect(none).toEqual(['none']);
  });

  it("the handle's toggleSeat reaches the picker that runs", async () => {
    const service = mock();
    const ref = createRef<SeatPickerHandle>();
    const view = render(
      <StrictMode>
        <SeatPicker ref={ref} adapter={service.adapter('buyer-1')} />
      </StrictMode>,
    );
    await advance();
    view.container.querySelector<HTMLButtonElement>('button[data-place]')?.click();
    await advance();
    act(() => ref.current?.toggleSeat('S1-B-3'));
    await advance();
    expect(ids(ref.current?.getHold() ?? null)).toEqual(['S1-B-3']);
    // And the others, each to the same picker: the cart's Remove, and its Give up all seats.
    act(() => ref.current?.toggleSeat('S1-B-4'));
    await advance();
    act(() => ref.current?.removeSeat('S1-B-3'));
    await advance();
    expect(ids(ref.current?.getHold() ?? null)).toEqual(['S1-B-4']);
    act(() => ref.current?.giveUpHold());
    await advance();
    expect(ref.current?.getHold()).toBeNull();
    expect(service.calls.filter((call) => call.method === 'releaseHold')).toHaveLength(1);
  });

  it("the handle's closeBestAvailable closes Best available in the picker that runs, and does nothing before there is a picker", async () => {
    drawable();
    const service = mock();
    const ref = createRef<SeatPickerHandle>();
    const asked: boolean[] = [];
    const thrown: unknown[] = [];
    function Host() {
      // A layout effect runs before the component's own effect has made its picker: the handle is there, the picker not.
      useLayoutEffect(() => {
        asked.push(ref.current !== null);
        try {
          ref.current?.closeBestAvailable();
        } catch (error) {
          thrown.push(error);
        }
      }, []);
      return <SeatPicker ref={ref} adapter={service.adapter('buyer-1')} />;
    }
    const view = render(<Host />);
    expect(asked).toEqual([true]);
    expect(thrown).toEqual([]);
    await advance();
    // Nothing held, no hold asked of the service, and the picker made as ever.
    expect(ref.current?.getHold()).toBeNull();
    expect(ref.current?.getState()?.bestAvailableOpen).toBe(false);
    expect(service.calls.filter((call) => ['createHold', 'changeHold', 'releaseHold'].includes(call.method))).toEqual([]);
    const pop = view.container.querySelector<HTMLElement>('.sp-map > .sp-best-pop');
    if (pop === null) throw new Error('no popover');
    act(() => ref.current?.openBestAvailable('B'));
    expect(pop.hidden).toBe(false);
    expect(ref.current?.getState()?.bestAvailableOpen).toBe(true);
    act(() => ref.current?.closeBestAvailable());
    expect(pop.hidden).toBe(true);
    expect(ref.current?.getState()?.bestAvailableOpen).toBe(false);
  });

  it("the handle's viewFromSeat shows the 3D view of the picker that runs at the view from a seat of the hold, the most recent with no id, and does nothing before there is a picker", async () => {
    drawable(true);
    const service = mock();
    const venue = fakeVenue();
    const ref = createRef<SeatPickerHandle>();
    const asked: boolean[] = [];
    const thrown: unknown[] = [];
    const views: PickerView[] = [];
    function Host() {
      // A layout effect runs before the component's own effect has made its picker: the handle is there, the picker not.
      useLayoutEffect(() => {
        asked.push(ref.current !== null);
        try {
          ref.current?.viewFromSeat();
          ref.current?.viewFromSeat('S1-B-3');
        } catch (error) {
          thrown.push(error);
        }
      }, []);
      return <SeatPicker ref={ref} adapter={service.adapter('buyer-1')} venue3d={{ load: venue.load }} onViewChange={(view) => views.push(view)} />;
    }
    render(<Host />);
    expect(asked).toEqual([true]);
    expect(thrown).toEqual([]);
    await advance();
    expect([ref.current?.getView(), venue.mounts, views]).toEqual(['map', 0, []]);
    for (const seat of ['S1-B-3', 'S1-B-4']) {
      act(() => ref.current?.toggleSeat(seat));
      await advance();
    }
    expect(ids(ref.current?.getHold() ?? null)).toEqual(['S1-B-3', 'S1-B-4']);
    act(() => ref.current?.viewFromSeat());
    await advance();
    expect([ref.current?.getView(), venue.mounts, views, venue.shows]).toEqual(['venue3d', 1, ['venue3d'], [['seat', 'S1-B-4']]]);
    act(() => ref.current?.viewFromSeat('S1-B-3'));
    expect(venue.shows).toEqual([['seat', 'S1-B-4'], ['seat', 'S1-B-3']]);
    expect(service.calls.filter((call) => call.method === 'releaseHold')).toEqual([]);
  });

  it('docs/picker.md names every method of the handle in "In React"', async () => {
    const service = mock();
    const ref = createRef<SeatPickerHandle>();
    render(<SeatPicker ref={ref} adapter={service.adapter('buyer-1')} />);
    await advance();
    const docs = readFileSync(fileURLToPath(new NodeUrl('../../docs/picker.md', import.meta.url)), 'utf8');
    const react = docs.slice(docs.indexOf('### In React'), docs.indexOf('## The options'));
    for (const key of Object.keys(ref.current ?? {})) expect(react, key).toContain(`\`${key}(`);
    expect(react).toContain('useSeatPickerState(');
  });
});
