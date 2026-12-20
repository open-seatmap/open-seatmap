// The core of a store: what its modules share. `createCore` makes one object
// for each store, with the state that more than one module reads or writes,
// the collections, the numbers worked out from the host's options, and the
// tools every module uses: this device's clocks, the timers, a call with a
// deadline. When `store.ts` wires the modules, each adds its own functions
// to that object, and that is how one module calls another: `core.pump()`.
//
// It decides nothing. No rule of the picker is in this file: a field here is
// a place to keep something, and the module that owns the rule says what is
// kept there. What only one module reads and writes is not here, but a
// variable of that module.

import type { SeatFlag } from '../format/index';
import type { AdapterResult, Hold, SeatingAdapter } from './adapter';
import { CURRENT_HOLD_DEADLINE_MS, HOLD_POLL_SECONDS, HOLD_POLL_SECONDS_MIN, READ_DEADLINE_MS, WRITE_DEADLINE_MS, type PickerMessage, type PickerOptions, type PickerState, type SettleError } from './api';
import type { ClockBase } from './countdown';
import { record, type Refusal } from './documents';
import { createHoldQueue, type HoldQueue } from './hold-queue';
import { newIdempotencyKey } from './ids';
import { pollSecondsOf, type SectionSeen } from './polling';
import { NO_ANSWER, NO_PLACES, NO_SEATS, isWhole, reportThrown, type Flight, type Owed, type SeatRef, type Timer, type Track, type Watch } from './shared';

/** The shape of an idempotency key the store sends: 1 to 255 printable ASCII characters other than the space. */
const KEY_SHAPE = /^[!-~]{1,255}$/;

/** The state the modules share, and their collections. Each is made by `createCore` and kept for the life of the store. */
export interface CoreState {
  // The state, and who is told of it.
  state: PickerState;
  listeners: Set<() => void>;

  // The run: a number for each start() and each stop(). Whatever was begun under another number is dropped when it
  // comes back, so that nothing is fired after stop().
  started: boolean;
  run: number;
  visible: boolean;
  /** Nothing more is read until start(): the map is unavailable. */
  halted: boolean;
  /**
   * The code that ended the run (`ORIGIN_REFUSED`), from when it came until start(): nothing makes the store send
   * again by itself, and it is said once. What the store would have sent again by itself is answered with this code.
   */
  ended: string | undefined;
  /** The load after `NOT_FOUND` that the store makes by itself: its timer while it waits, and when it is due. */
  retry: { timer: Timer | undefined; at: number } | undefined;
  timers: Set<Timer>;
  seers: (() => void)[];

  // The chart.
  refs: Map<string, SeatRef>;
  places: Map<string, { kind: 'section' | 'table' | 'area'; levelId: string; name: string }>;
  /** Whether the chart came whole: every section is loaded, and none is read one by one. */
  whole: boolean;
  /** The `chartHash` of the chart that is loaded, and of one that could not be. */
  loadedHash: string | undefined;
  chartFlying: boolean;
  levelChosen: boolean;

  // The documents that are polled.
  mapTrack: Track;
  availabilityTrack: Track;
  availability: Record<string, SectionSeen>;
  ticks: number;
  pollTimer: Timer | undefined;
  watches: Map<string, Watch>;
  /** Sections and tables the service has no document of taken seats for, until the chart changes. */
  noDocument: Set<string>;
  /** Sections of a split chart that could not be had, until the chart changes. */
  noSection: Set<string>;
  sectionReads: Map<string, number>;
  /**
   * Open sections of a split chart whose seats could not be had for a reason that may pass: the last try that failed,
   * counted as the documents count theirs, and this device's clock before which the poll does not read it again.
   */
  sectionWaits: Map<string, { tries: number; at: number }>;
  /** Seats a hold call's answer said are gone: this device's clock at the answer, and the seat's section where it was known. */
  marks: Map<string, { at: number; sectionId: string | undefined }>;
  /** The map as JSON would write it, so that the next one is compared with a text and written once. */
  mapText: string | undefined;
  /** For a section with such a seat: when to read its document again, whatever availability says. */
  forced: Map<string, number>;

  // The hold.
  queue: HoldQueue;
  held: ReadonlySet<string>;
  heldPlaces: ReadonlyMap<string, number>;
  holdBase: ClockBase | undefined;
  otherBase: ClockBase | undefined;
  /** The hold's time ran out on this device's count: the countdown stays at 0 until there is a hold again. */
  ranOut: boolean;
  clockTimer: Timer | undefined;
  flight: Flight | undefined;
  waitTimer: Timer | undefined;
  rateWaits: number;
  /** The read of the hold that is owed, if one is. */
  sync: Owed | undefined;
  /** The polls since the service last answered about the hold. */
  ticksSinceHold: number;
  /**
   * How many times something was asked of the hold: every hold call that was
   * sent, of any kind, and a release that found nothing to send. What was
   * sent before another is older than it.
   */
  holdSends: number;
  /** Seats of a new hold that nobody answered: they may be the buyer's own, until the time each is kept with. */
  unsure: Map<string, number>;
  /** Those who wait in `settle()`. */
  settlers: { resolve: (hold: Hold | null) => void; reject: (error: SettleError) => void }[];
  /** Somebody waits in `settle()`, and no answer of the service has said what the hold is since they began to. */
  confirm: boolean;
  resumed: boolean;
  releaseAsked: boolean;
  otherAsked: boolean;
  releaseWaiters: ((released: boolean) => void)[];
  otherWaiters: (() => void)[];
  /** Seats of the hold in sections that are not loaded: where they are, and their flags. */
  heldInfo: Map<string, { sectionId: string; levelId: string; flags: readonly SeatFlag[] }>;
  /** Seats of a hold that no section of the chart has. */
  unlocatable: Set<string>;
  locating: number;
  /** Whether a search for the seats of the hold is under way. */
  searching: boolean;
  levelFromHold: boolean;
  /** When a hold call was refused with `NOT_ON_SALE`, by this device's clock. */
  notOnSaleAt: number | undefined;
  /** The limit a refusal gave, which may be lower than the map's. */
  learnedMax: number | undefined;
  /** The question the buyer has still to answer before a tap is sent, which the state shows as `confirmation`. */
  asking: PickerState['confirmation'];
  /** The buyer has said in this run what a wheelchair space is for: the question is not asked again until stop(). */
  wheelchairConfirmed: boolean;
  /** The request the host was asked about and has not answered, which the state shows as `awaitingHost`: this very object. An answer counts only while it is still here. */
  gating: PickerState['awaitingHost'];
  /** The host has said yes in this run to a request it was asked about: it is not asked again until stop(). */
  hostAgreed: boolean;

  // What is said. A notice is the answer to something the buyer did, and goes with their next action. A trouble is
  // about a document that cannot be read, and goes when it can be again.
  notice: PickerMessage | null;
  troubles: Map<string, PickerMessage>;
  /** Why the map is unavailable. */
  why: PickerMessage | null;
}

/** What is worked out once from the host's options, and the tools every module uses. */
export interface CoreTools {
  /** The host's options, as they were handed over. */
  options: PickerOptions;
  adapter: SeatingAdapter;
  mode: 'select' | 'view';
  readDeadline: number;
  writeDeadline: number;
  optionMax: number | undefined;
  holdEveryMs: number;
  lookDeadline: number;
  /** This device's clock, in milliseconds. */
  deviceNow: () => number;
  /** A clock that only goes forward, where the platform has one and the host handed over no clock of its own. */
  steadyNow: () => number | undefined;
  makeKey: () => string;
  track: () => Track;
  later: (ms: number, work: () => void) => Timer;
  cancel: (timer: Timer | undefined) => void;
  /** Resolves after that long. After stop() it never resolves: what waited for it is dropped. */
  pause: (ms: number) => Promise<void>;
  /** Resolves when the picker is on screen. */
  seen: () => Promise<void>;
  /** A call with a deadline: the answer, or "no answer" when the call throws, is rejected, or takes longer than `ms`. */
  within: (ms: number, call: () => Promise<AdapterResult<unknown>>, giveUp?: () => void) => Promise<unknown>;
  pollMs: () => number;
  report: (code: string) => void;
}

/**
 * What the modules add to the core when `store.ts` wires them: the functions
 * of each that another module calls. What each does is said where it is
 * written.
 */
export interface CoreParts {
  // view.ts
  publish: (patch?: Partial<PickerState>) => void;
  halt: (code: string) => void;
  unavailable: (message: PickerMessage, retry?: CoreState['retry']) => void;
  say: (source: string, message: PickerMessage) => void;
  tell: (hold: Hold | null) => void;
  soldAs: (ref: SeatRef) => string;

  // loader.ts
  rebuildTaken: (id: string) => void;
  load: (mine: number) => Promise<void>;
  readAvailabilityNow: () => void;
  readMapNow: () => void;
  checkSections: () => void;
  schedule: () => void;
  openSection: (sectionId: string) => void;
  closeSection: (sectionId: string) => void;

  // hold.ts
  locate: () => void;
  dropHold: (gone?: boolean) => void;
  takeHold: (hold: Hold, sentAt: number, steadyAt: number | undefined) => void;
  freed: (seats: Iterable<string>) => void;
  mark: (seats: readonly string[]) => void;
  clock: () => void;
  expire: () => void;
  applyHold: (hold: Hold, quiet: boolean, sentAt: number, steadyAt: number | undefined, wished?: boolean) => boolean;

  // owed-read.ts
  owe: (
    holdId: string | null,
    how?: { quiet?: boolean; soft?: boolean; atZero?: boolean; wished?: boolean; gated?: boolean; check?: boolean; confirm?: 'young' | 'old'; until?: number; since?: number; parked?: 'act' },
  ) => void;
  unpark: (byTap?: boolean) => boolean;
  readAnswered: () => void;
  clearOwed: () => void;
  outlived: () => void;
  givesWay: () => boolean;
  settleUp: () => void;
  refuseSettlers: (code: string) => void;
  lateLook: (result: unknown, flying: Flight, sent: number, mine: number) => void;
  unanswered: (flying: Flight) => void;
  settle: () => Promise<Hold | null>;
  atPoll: () => void;
  park: (flying: Flight, refusal: Refusal, how: 'poll' | 'act', text: PickerMessage) => 'done';

  // flight.ts
  pump: () => void;
  staying: (removals: readonly string[], held: ReadonlySet<string>) => string[];
  resolveAll: { (waiters: (() => void)[]): void; (waiters: ((released: boolean) => void)[], released: boolean): void };
  tellWaiters: () => void;

  // answers.ts
  answered: (flying: Flight, result: unknown, mine: number) => Promise<'again' | 'done'>;

  // acts.ts
  toggleSeat: (seatId: string) => void;
  acceptConfirmation: () => void;
  declineConfirmation: () => void;
  requestBestAvailable: (category: string, quantity: number, accessible?: { wheelchair: number }) => void;
  requestPlaces: (area: string, quantity: number) => void;
  releaseHold: () => Promise<boolean>;
  releaseOtherHold: () => Promise<void>;
}

/** The core, once the modules are wired. */
export type Core = CoreState & CoreTools & CoreParts;

/** Makes the core of one store: its state as it is before `start()`, and the tools. Wiring the modules is what `store.ts` does next. */
export function createCore(options: PickerOptions): CoreState & CoreTools {
  const adapter = options.adapter;
  const mode: 'select' | 'view' = options.mode === 'view' ? 'view' : 'select';
  const duration = (value: unknown, otherwise: number): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : otherwise);
  const readDeadline = duration(options.readDeadlineMs, READ_DEADLINE_MS);
  const writeDeadline = duration(options.writeDeadlineMs, WRITE_DEADLINE_MS);
  const optionMax = isWhole(options.maxSeats, 1) ? options.maxSeats : undefined;
  const holdEveryMs = Math.max(duration(options.holdPollSeconds, HOLD_POLL_SECONDS), HOLD_POLL_SECONDS_MIN) * 1000;
  const lookDeadline = duration(options.currentHoldDeadlineMs, CURRENT_HOLD_DEADLINE_MS);
  const track = (): Track => ({ sent: 0, applied: 0, flying: 0, fails: 0 });

  const core: CoreState = {
    state: {
      status: 'loading',
      selectable: false,
      map: null,
      index: null,
      levels: [],
      level: null,
      sections: record(),
      free: record(),
      taken: record(),
      hold: null,
      pending: { add: [], remove: [] },
      otherHold: null,
      remainingSeconds: null,
      message: null,
      stranded: [],
      maxSeats: optionMax ?? 0,
      busy: false,
      categories: record(),
      holdFlags: record(),
      holdSections: record(),
      accessibleSeats: 'reserved',
      confirmation: null,
      awaitingHost: null,
    },
    listeners: new Set<() => void>(),
    started: false,
    run: 0,
    visible: true,
    halted: false,
    ended: undefined,
    retry: undefined,
    timers: new Set<Timer>(),
    seers: [],
    refs: new Map<string, SeatRef>(),
    places: new Map<string, { kind: 'section' | 'table' | 'area'; levelId: string; name: string }>(),
    whole: false,
    loadedHash: undefined,
    chartFlying: false,
    levelChosen: false,
    mapTrack: track(),
    availabilityTrack: track(),
    availability: record(),
    ticks: 0,
    pollTimer: undefined,
    watches: new Map<string, Watch>(),
    noDocument: new Set<string>(),
    noSection: new Set<string>(),
    sectionReads: new Map<string, number>(),
    sectionWaits: new Map<string, { tries: number; at: number }>(),
    marks: new Map<string, { at: number; sectionId: string | undefined }>(),
    mapText: undefined,
    forced: new Map<string, number>(),
    queue: createHoldQueue(),
    held: NO_SEATS,
    heldPlaces: NO_PLACES,
    holdBase: undefined,
    otherBase: undefined,
    ranOut: false,
    clockTimer: undefined,
    flight: undefined,
    waitTimer: undefined,
    rateWaits: 0,
    sync: undefined,
    ticksSinceHold: 0,
    holdSends: 0,
    unsure: new Map<string, number>(),
    settlers: [],
    confirm: false,
    resumed: false,
    releaseAsked: false,
    otherAsked: false,
    releaseWaiters: [],
    otherWaiters: [],
    heldInfo: new Map<string, { sectionId: string; levelId: string; flags: readonly SeatFlag[] }>(),
    unlocatable: new Set<string>(),
    locating: 0,
    searching: false,
    levelFromHold: false,
    notOnSaleAt: undefined,
    learnedMax: undefined,
    asking: null,
    wheelchairConfirmed: false,
    gating: null,
    hostAgreed: false,
    notice: null,
    troubles: new Map<string, PickerMessage>(),
    why: null,
  };
  const { seers, timers } = core;

  /** This device's clock, in milliseconds. */
  const deviceNow = (): number => {
    try {
      const value: unknown = options.now === undefined ? Date.now() : options.now();
      return typeof value === 'number' && Number.isFinite(value) ? value : Date.now();
    } catch {
      return Date.now();
    }
  };
  /** A clock that only goes forward, where the platform has one and the host handed over no clock of its own. */
  const steadyNow = (): number | undefined => {
    if (options.now !== undefined) return undefined;
    try {
      const value: unknown = typeof performance === 'object' && performance !== null ? performance.now() : undefined;
      return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
    } catch {
      return undefined;
    }
  };
  /** Whether a key of the host's was refused in this store: it is reported once. */
  let keyRefused = false;
  /** Whether the host's function threw in this store: what it threw is reported once. */
  let keyThrew = false;
  const makeKey = (): string => {
    let key: unknown;
    try {
      key = (options.newIdempotencyKey ?? newIdempotencyKey)();
    } catch (error) {
      if (!keyThrew) {
        keyThrew = true;
        reportThrown(error);
      }
      return newIdempotencyKey();
    }
    // What `docs/adapter.md` promises an adapter: 1 to 255 printable ASCII characters other than the space, which no
    // header changes on its way.
    if (typeof key === 'string' && KEY_SHAPE.test(key)) return key;
    if (!keyRefused) {
      keyRefused = true;
      reportThrown(new TypeError('newIdempotencyKey answered a key that is not 1 to 255 printable ASCII characters (! to ~): the store sent a key of its own'));
    }
    return newIdempotencyKey();
  };

  const later = (ms: number, work: () => void): Timer => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      work();
    }, ms);
    timers.add(timer);
    return timer;
  };
  const cancel = (timer: Timer | undefined): void => {
    if (timer === undefined) return;
    clearTimeout(timer);
    timers.delete(timer);
  };
  /** Resolves after that long. After stop() it never resolves: what waited for it is dropped. */
  const pause = (ms: number): Promise<void> =>
    new Promise((resolve) => {
      later(ms, resolve);
    });
  /** Resolves when the picker is on screen. */
  const seen = (): Promise<void> => (core.visible ? Promise.resolve() : new Promise((resolve) => seers.push(resolve)));

  /**
   * A call with a deadline: the answer, or "no answer" when the call throws,
   * is rejected, or takes longer than `ms`. `giveUp` is called at the
   * deadline. An answer that comes after it is dropped.
   */
  function within(ms: number, call: () => Promise<AdapterResult<unknown>>, giveUp?: () => void): Promise<unknown> {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (answer: unknown): void => {
        if (settled) return;
        settled = true;
        cancel(timer);
        resolve(answer);
      };
      const timer = later(ms, () => {
        finish(NO_ANSWER);
        giveUp?.();
      });
      try {
        Promise.resolve(call()).then(finish, () => finish(NO_ANSWER));
      } catch {
        finish(NO_ANSWER);
      }
    });
  }

  const pollMs = (): number => pollSecondsOf(core.state.map?.pollSeconds) * 1000;

  function report(code: string): void {
    try {
      options.onError?.({ code });
    } catch (error) {
      // A host's callback is not let stop the store; what it threw is reported.
      reportThrown(error);
    }
  }

  return Object.assign(core, { options, adapter, mode, readDeadline, writeDeadline, optionMax, holdEveryMs, lookDeadline, deviceNow, steadyNow, makeKey, track, later, cancel, pause, seen, within, pollMs, report });
}
