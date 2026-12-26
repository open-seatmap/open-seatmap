// A rig for the tests of the store: a mock service on a clock the test moves,
// and a store that talks to it. It is a test file by its name, so that
// whatever leaves the tests out leaves it out: it is not part of what the
// package exports, and no build carries it. The one test at its end runs
// only when this file is the one being run.

import { readFileSync } from 'node:fs';
// Node's own URL, which a test in a document's environment needs too: the document's URL does not resolve a path
// against a `file:` address as Node does, and Node reads a file only from a `file:` address.
import { URL as NodeUrl, fileURLToPath } from 'node:url';
import { expect, it, vi } from 'vitest';
import { parseChartBytes, validateChart, type Chart, type Seat, type SeatFlag } from '../format/index';
import { createMockService, type MockOptions, type MockService } from '../mock/index';
import type { AdapterResult, CallOptions, Hold, SeatingAdapter } from './adapter';
import { createPickerStore, type PickerOptions, type PickerState, type PickerStore } from './store';

const SPEC = new NodeUrl('../../spec/v1/', import.meta.url);

/** A sample chart of the format, read from its bytes as a reader reads a chart. */
export function sample(name: string): Chart {
  const read = parseChartBytes(readFileSync(new NodeUrl(`samples/${name}.chart.json`, SPEC)));
  if (read.chart === null) throw new Error(`${name} is not a valid chart`);
  return read.chart;
}

// theatre-50: one level, `main`. S1 "Stalls" of category A, rows A, B and C of ten seats; S2 "Circle" of category B,
// rows D and E of ten. S1-A-1 is a wheelchair seat and S1-A-2 its companion.
export const THEATRE = sample('theatre-50');
// balcony-2-levels: level `stalls` with SL and SR, category A, and level `balcony` with BL and BR, category B; each
// section has rows A and B of six seats. SL-A-1 is a wheelchair seat, SL-A-2 its companion; BL-B-6 and BR-B-1 have a
// restricted view.
export const BALCONY = sample('balcony-2-levels');
// hall-50: S1 "Section 1" and S2 "Section 2", category A, rows A and B of ten; GA1 "Standing", 10 places of A.
export const HALL = sample('hall-50');
// mixed-floor: S1 "Front rows" with "Row 1" of category P and "Row 2" of the section's A; tables T1 to T3 of B, six
// seats each (T1-1 is P of its own); GA1 "Standing floor", 150 places of C.
export const MIXED = sample('mixed-floor');

/**
 * A copy of a chart with the flags of some of its seats set, for what no
 * sample has: two wheelchair spaces in one row, a flagged seat at a table, a
 * seat that is both. The copy is a valid chart, or this throws.
 */
export function flagged(chart: Chart, flags: Record<string, SeatFlag[]>): Chart {
  const made = structuredClone(chart);
  const left = new Set(Object.keys(flags));
  const set = (seat: Seat): void => {
    if (left.delete(seat.id)) seat.flags = [...(flags[seat.id] ?? [])];
  };
  for (const level of made.levels) {
    for (const section of level.sections ?? []) for (const row of section.rows) row.seats.forEach(set);
    for (const table of level.tables ?? []) table.seats.forEach(set);
  }
  if (left.size > 0) throw new Error(`the chart has no seat ${[...left].join(', ')}`);
  const problem = validateChart(made)[0];
  if (problem !== undefined) throw new Error(`the chart with these flags is not valid: ${problem.rule} at ${problem.path}`);
  return made;
}

/** When the clock of every test starts, in milliseconds: on a whole second. */
export const T0 = 1_800_000_000_000;
export const T0S = T0 / 1000;
/** Lifetimes of 0: every document is built at its read. */
export const FRESH = { map: 0, availability: 0, section: 0 };
export const HOLD_METHODS = ['createHold', 'changeHold', 'releaseHold', 'readHold', 'readCurrentHold', 'refreshSession'];

export interface RigOptions {
  chart?: Chart;
  mock?: Partial<MockOptions>;
  picker?: Partial<PickerOptions>;
  /** Changes the adapter the store is handed, so that a test can put an answer in the way. */
  wrap?: (inner: SeatingAdapter, service: MockService) => SeatingAdapter;
  /** How far the clock of this device is ahead of the service's, in milliseconds. */
  skewMs?: number;
  /** `false`: the store is made and not started. */
  start?: boolean;
  /**
   * `true`: the adapter has `readCurrentHold`. Otherwise it is left out, as
   * by an adapter whose service cannot say what a buyer's live hold is.
   */
  current?: boolean;
  /**
   * Runs on the service before the store is made, and answers options for the
   * store: for a hold that exists before the page is loaded.
   */
  setup?: (service: MockService) => Promise<Partial<PickerOptions>> | Partial<PickerOptions>;
}

export interface Call {
  method: string;
  args: unknown[];
}

export interface Rig {
  service: MockService;
  store: PickerStore;
  /** Another window of the same buyer: an adapter of its own, with the buyer's holds. */
  window: SeatingAdapter;
  /** Another buyer. */
  other: SeatingAdapter;
  /** Every hold the host was told of through `onHoldChange`, in order. */
  holds: (Hold | null)[];
  /** The code of every error the host was told of through `onError`, in order. */
  errors: string[];
  /** How many times a subscriber was called. */
  notified: () => number;
  state: () => PickerState;
  /** The calls made so far, of one method or of all. */
  calls: (method?: string) => Call[];
  /** The calls of the methods that carry the session's token. */
  holdCalls: () => Call[];
  /** Forgets the calls made so far. */
  forget: () => void;
  /** Moves the clock and the timers, and lets every answer that is due arrive. */
  advance: (ms: number) => Promise<void>;
  /** Lets every answer that is due arrive, without moving the clock. */
  settle: () => Promise<void>;
  /** Another window of the same buyer: a store of its own on the same service, made and not started. */
  twin: (picker?: Partial<PickerOptions>) => Twin;
  /** The answer of a call a test makes itself, with the timers moved until the service has answered it. */
  direct: <T>(call: Promise<T>) => Promise<T>;
}

/** A second store on the service of a rig. */
export interface Twin {
  store: PickerStore;
  holds: (Hold | null)[];
  errors: string[];
  state: () => PickerState;
}

/**
 * How often the rig's store reads the hold by itself: so seldom that no test
 * meets it by chance. A test of that read hands over `holdPollSeconds` itself
 * (`undefined` for the store's own number).
 */
export const HOLD_READS_OFF = 100_000;

let direct = 0;
/** The options of a write a test makes itself, with a key no other write has. */
export const fresh = (): CallOptions => ({ idempotencyKey: `direct-${(direct += 1)}` });

/** The value of an answer; a refusal fails the test. */
export function ok<T>(result: AdapterResult<T>): T {
  if (!result.ok) throw new Error(`a refusal: ${JSON.stringify(result)}`);
  return result.value;
}

/** The seat ids of a hold, sorted. */
export const ids = (hold: Hold | null): string[] => (hold === null ? [] : hold.seats.map((seat) => seat.seatId).sort());

/** A promise a test settles when it chooses. */
export function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** An adapter that is `inner` but for the methods given. */
export const override = (inner: SeatingAdapter, methods: Partial<SeatingAdapter>): SeatingAdapter => ({ ...inner, ...methods });

/**
 * An adapter whose answers of `createHold` are held back until `gate` settles: the service carries each request out
 * as it arrives, and the store hears what became of it only then, so that a document read meanwhile lists the seat.
 */
export const heldBack = (gate: Promise<unknown>) => (inner: SeatingAdapter): SeatingAdapter =>
  override(inner, {
    createHold: async (request, options) => {
      const answer = await inner.createHold(request, options);
      await gate;
      return answer;
    },
  });

/** An object without one of its keys. */
export function without<T extends object, K extends keyof T>(value: T, key: K): Omit<T, K> {
  const rest = { ...value };
  delete rest[key];
  return rest;
}

/** A copy of a frozen answer that a test may change. */
export const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/**
 * A mock service and a store on it, on fake timers that start at `T0`. Unless
 * `start` is `false` the store is started and has finished loading.
 */
export async function rig(options: RigOptions = {}): Promise<Rig> {
  vi.useFakeTimers({ now: T0 });
  const service = createMockService({ chart: options.chart ?? THEATRE, now: () => Date.now(), lifetimesMs: FRESH, currentHold: options.current === true, ...options.mock });
  const inner = service.adapter('buyer-1');
  const holds: (Hold | null)[] = [];
  const errors: string[] = [];
  let keys = 0;
  let notified = 0;
  const skew = options.skewMs ?? 0;
  const latency = options.mock?.latencyMs ?? 0;
  /** Moves the timers until a call a test made itself is answered: the service answers through a timer. */
  const direct = async <T>(call: Promise<T>): Promise<T> => {
    let answered = false;
    const answer = call.then((value) => {
      answered = true;
      return value;
    });
    for (let tries = 0; tries < 50 && !answered; tries += 1) await vi.advanceTimersByTimeAsync(latency);
    return answer;
  };
  const prepared = options.setup === undefined ? {} : await direct(Promise.resolve(options.setup(service)));
  // What a test did before the store was made is not what the store sent.
  service.calls.length = 0;
  const store = createPickerStore({
    adapter: options.wrap === undefined ? inner : options.wrap(inner, service),
    now: () => Date.now() + skew,
    newIdempotencyKey: () => `key-${(keys += 1)}`,
    onHoldChange: (hold) => holds.push(hold),
    onError: (error) => errors.push(error.code),
    holdPollSeconds: HOLD_READS_OFF,
    ...options.picker,
    ...prepared,
  });
  const twin = (picker: Partial<PickerOptions> = {}): Twin => {
    const seen: (Hold | null)[] = [];
    const failed: string[] = [];
    const second = createPickerStore({
      adapter: service.adapter('buyer-1'),
      now: () => Date.now() + skew,
      newIdempotencyKey: () => `twin-${(keys += 1)}`,
      onHoldChange: (hold) => seen.push(hold),
      onError: (error) => failed.push(error.code),
      holdPollSeconds: HOLD_READS_OFF,
      ...picker,
    });
    return { store: second, holds: seen, errors: failed, state: () => second.getState() };
  };
  store.subscribe(() => {
    notified += 1;
  });
  const advance = async (ms: number): Promise<void> => {
    await vi.advanceTimersByTimeAsync(ms);
  };
  const made: Rig = {
    service,
    store,
    window: service.adapter('buyer-1'),
    other: service.adapter('buyer-2'),
    holds,
    errors,
    notified: () => notified,
    state: () => store.getState(),
    calls: (method) => service.calls.filter((call) => method === undefined || call.method === method),
    holdCalls: () => service.calls.filter((call) => HOLD_METHODS.includes(call.method)),
    forget: () => {
      service.calls.length = 0;
    },
    advance,
    settle: () => advance(0),
    twin,
    direct,
  };
  if (options.start !== false) {
    store.start();
    // The map, then the chart and availability together: two steps of the service's latency.
    for (let tries = 0; tries < 8 && store.getState().status === 'loading'; tries += 1) await advance(latency);
  }
  return made;
}

/**
 * Changes the answers of one method on their way to the store, while `on()`
 * is true: `change` is handed a copy of the value and answers what the store
 * is to read. For an answer no service should give.
 */
export function tampering(method: keyof SeatingAdapter, change: (value: Record<string, unknown>) => unknown, on: () => boolean = () => true) {
  return (inner: SeatingAdapter): SeatingAdapter => {
    const real = inner[method] as unknown as (...args: unknown[]) => Promise<AdapterResult<unknown>>;
    const changed = async (...args: unknown[]): Promise<unknown> => {
      const result = await real(...args);
      return result.ok && on() ? { ok: true, value: change(copy(result.value) as Record<string, unknown>) } : result;
    };
    return { ...inner, [method]: changed } as SeatingAdapter;
  };
}

/**
 * Makes the first `times` calls of one method answer `refusal` as it is, in
 * place of being carried out. `failNext` of the mock checks the types of a
 * refusal's fields; this hands the store whatever a test writes.
 */
export function refusing(method: keyof SeatingAdapter, refusal: Record<string, unknown>, times = 1) {
  return (inner: SeatingAdapter): SeatingAdapter => {
    const real = inner[method] as unknown as (...args: unknown[]) => Promise<AdapterResult<unknown>>;
    let left = times;
    const refused = (...args: unknown[]): Promise<unknown> => ((left -= 1) >= 0 ? Promise.resolve(refusal) : real(...args));
    return { ...inner, [method]: refused } as SeatingAdapter;
  };
}

/**
 * Makes one method answer `code` while `on()` is true. With `carried`, the
 * call is carried out first and its answer lost; without, it never reaches
 * the service.
 */
export function failing(method: keyof SeatingAdapter, code: string, on: () => boolean = () => true, carried = false) {
  return (inner: SeatingAdapter): SeatingAdapter => {
    const real = inner[method] as unknown as (...args: unknown[]) => Promise<AdapterResult<unknown>>;
    const answer = async (...args: unknown[]): Promise<unknown> => {
      if (!on()) return real(...args);
      if (carried) await real(...args);
      return { ok: false, code };
    };
    return { ...inner, [method]: answer } as SeatingAdapter;
  };
}

/**
 * Writes down every call of one method that the store makes, before anything
 * else happens to it: the service's own record has only the calls that
 * reached it.
 */
export function noting(method: keyof SeatingAdapter, log: unknown[][]) {
  return (inner: SeatingAdapter): SeatingAdapter => {
    const real = inner[method] as unknown as (...args: unknown[]) => unknown;
    const noted = (...args: unknown[]): unknown => {
      log.push(args);
      return real(...args);
    };
    return { ...inner, [method]: noted } as SeatingAdapter;
  };
}

/** Several changes of an adapter, the first applied first. */
export const wrapped = (...changes: ((inner: SeatingAdapter) => SeatingAdapter)[]) => (inner: SeatingAdapter): SeatingAdapter =>
  changes.reduce((adapter, change) => change(adapter), inner);

// Only when this file is the one being run: a file that imports the rig does not get this test with it.
if (expect.getState().testPath === fileURLToPath(import.meta.url)) {
  it('the rig starts a store on a clock the test moves, with an adapter that cannot say what the live hold is', async () => {
    const made = await rig();
    expect(made.state().status).toBe('ready');
    expect(Date.now()).toBe(T0);
    expect(made.calls('readCurrentHold')).toEqual([]);
    made.store.toggleSeat('S1-B-3');
    await made.settle();
    expect(ids(made.state().hold)).toEqual(['S1-B-3']);
    made.store.stop();
    vi.useRealTimers();
    const able = await rig({ current: true });
    expect(able.calls('readCurrentHold')).toHaveLength(1);
    able.store.stop();
    vi.useRealTimers();
  });
}
