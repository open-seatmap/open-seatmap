// The store: the state a seat picker is drawn from, and the one place that
// talks to the seating service, through the adapter its host supplies. It
// reads the map, the chart and availability, reads them again at an
// interval, keeps the buyer's hold in step with their taps, counts the hold
// down by the service's clock, and does for every refusal what the table of
// codes says. It draws nothing and needs no framework and no document: it
// runs wherever JavaScript does.
//
// `docs/adapter.md` says what every document, call, field and code means.
// `docs/picker.md` says what the store does with them, in words.

import { seatCategory, splitChart, type ChartIndex, type Row, type Seat, type SeatFlag, type Section, type SectionDocument, type Table } from '../format/index';
import type { AdapterResult, CallOptions, Hold, MapDocument, SeatingAdapter } from './adapter';
import { actionFor } from './codes';
import { clockBase, remainingAt, untilNextSecond, type ClockBase } from './countdown';
import {
  MAX_HOLD_SECONDS,
  NETWORK,
  UNREADABLE,
  holdsSeats,
  overlayCategory,
  readAvailabilityDocument,
  readChartIndex,
  readHoldDocument,
  readMapDocument,
  readRefusal,
  readReleased,
  readSectionDocument,
  readSectionTakenDocument,
  record,
  saysIndex,
  type Refusal,
} from './documents';
import { createHoldQueue, type QueueOp } from './hold-queue';
import { newIdempotencyKey } from './ids';
import { MAP_EVERY, POLL_SECONDS, pollSecondsOf, sameFree, sectionChanged, type SectionSeen } from './polling';
import { strandedSeats } from './stranded';
import type { PickerStrings, StringKey } from './strings';
import type { PickerTheme } from './theme';

/** How long a read may take before the store counts it as not answered, in milliseconds, unless the host says otherwise. */
export const READ_DEADLINE_MS = 10_000;
/** How long a write may take before the store gives it up and counts it as not answered, in milliseconds. */
export const WRITE_DEADLINE_MS = 15_000;
/** A call that was not answered, or met `SEATING_BUSY`, is sent three times in all: again after 400 ms, and again 1,200 ms after that. */
export const RESEND_DELAYS_MS: readonly number[] = Object.freeze([400, 1200]);
/** After `HOLD_RATE_LIMITED` the store waits and sends again this many times in a row; then the change is undone. */
export const RATE_WAITS = 3;
/** The longest the store waits after `HOLD_RATE_LIMITED`, in seconds, whatever `retryAfterSec` says. With a hold it never waits longer than the hold has left. */
export const MAX_WAIT_SECONDS = 3600;
/** How often the store reads the hold by itself while one is shown, in seconds, unless the host says otherwise. Never more often than it polls. */
export const HOLD_POLL_SECONDS = 30;
/** The least that `holdPollSeconds` can be, in seconds: a smaller number is taken as this one. */
export const HOLD_POLL_SECONDS_MIN = 5;
/** How long the look for the buyer's live hold may take while a tap waits behind it, in milliseconds, unless the host says otherwise. */
export const CURRENT_HOLD_DEADLINE_MS = 3000;

/** The `code` of a `SettleError` when `stop()` was called while `settle()` waited. No service answers it. */
const STOPPED = 'STOPPED';

/**
 * What `settle()` is rejected with when the hold cannot be confirmed. `code`
 * is the code of the answer that stood in the way: `NETWORK` where no answer
 * came; `STOPPED` where `stop()` was called while it waited.
 */
export class SettleError extends Error {
  readonly code: string;

  constructor(code: string) {
    super(`the hold could not be confirmed by the service (${code})`);
    this.name = 'SettleError';
    this.code = code;
  }
}

export interface PickerOptions {
  adapter: SeatingAdapter;
  /** The host's texts. The store shows none: it names a text by its key, in `PickerState.message`. */
  strings?: Partial<PickerStrings>;
  /** The host's colours. The store reads `categoryColors` of it and nothing else. */
  theme?: Partial<PickerTheme>;
  /** `view` shows the map and makes no hold call of any kind. Default `select`. */
  mode?: 'select' | 'view';
  /** Which of its two views a picker shows first. The store does not read it: it is for whatever draws the picker. */
  initialView?: 'list' | 'map';
  /** The most seats the buyer may choose. The map's `rules.maxSeatsPerOrder` applies as well, and the smaller wins. */
  maxSeats?: number;
  /** Whether a tap on a seat of another category than the hold's is not sent. The service has the rule; this spares the call. */
  oneCategoryPerHold?: boolean;
  /** What each of the seller's categories is called and what it costs, by category id, as the host resolved them. */
  categoryText?: Record<string, { name?: string; price?: string }>;
  /** The id of a hold the buyer had before the page was loaded again. It is read once the chart is loaded. */
  resumeHoldId?: string;
  /**
   * The clock of this device, in milliseconds. Default `Date.now`, with the
   * platform's steady clock beside it where there is one. It is read for the
   * time that passed, and for nothing else. A clock that is handed over is
   * the only one read.
   */
  now?: () => number;
  /**
   * How often the hold is read while one is shown, in seconds, so that a hold
   * that ended or changed somewhere else is not shown as it was for long.
   * Default `HOLD_POLL_SECONDS`. It is read at a poll, so never more often
   * than the polling interval, and not while the picker is hidden. A number
   * below `HOLD_POLL_SECONDS_MIN` is taken as that.
   */
  holdPollSeconds?: number;
  /**
   * How long the look for the buyer's live hold may take where the buyer's
   * first tap waits behind it, in milliseconds: at the start, and wherever
   * else that look is only worth a try. Default `CURRENT_HOLD_DEADLINE_MS`.
   * An answer that comes later is still taken, when nothing was asked of the
   * hold meanwhile.
   */
  currentHoldDeadlineMs?: number;
  /** Makes the idempotency key of a write. Default `newIdempotencyKey`. */
  newIdempotencyKey?: () => string;
  /** How long a read may take, in milliseconds. Default `READ_DEADLINE_MS`. */
  readDeadlineMs?: number;
  /** How long a write may take, in milliseconds. Default `WRITE_DEADLINE_MS`. */
  writeDeadlineMs?: number;
  /**
   * Called with the hold when the service answers one that differs, in
   * something a host can show, from the one it was last called with: the
   * id, the `state`, the `version`, `expiresAt`, the seats or the places.
   * And with `null` when the buyer no longer has a hold. An answer that
   * only moved the service's `now` calls nothing.
   */
  onHoldChange?(hold: Hold | null): void;
  /**
   * Called for what a buyer cannot mend: a session that cannot be renewed,
   * a request the service calls malformed, a refused origin, a fault of the
   * service. And once for a read of the hold that is left owed with a code
   * that will not pass by itself.
   */
  onError?(error: { code: string }): void;
}

/** A text to show, by its key, with the values its placeholders stand for. */
export interface PickerMessage {
  key: StringKey;
  vars?: Record<string, string | number>;
}

/** What a category is called, what it costs and its colour, as far as the host and the chart say. */
export interface CategoryText {
  name?: string;
  price?: string;
  color?: string;
}

export interface PickerState {
  /** `loading` until the map, the chart and availability are read; `unavailable` when there is no map to show. */
  status: 'loading' | 'ready' | 'unavailable';
  /** Whether a seat can be chosen: the mode is `select` and the map's state is exactly `on_sale`. */
  selectable: boolean;
  map: MapDocument | null;
  /** The chart without the seats of its sections. A chart that came whole is split, so this is always what there is. */
  index: ChartIndex | null;
  /** The levels of the chart, in its order. */
  levels: { id: string; name: string }[];
  /** The level a view of one level shows. */
  level: string | null;
  /** The sections loaded so far, by id: all of them for a chart that came whole, the open ones for a split chart. */
  sections: Record<string, Section | undefined>;
  /** For each section, table and standing area: the free places of each of the seller's categories. */
  free: Record<string, Record<string, number>>;
  /**
   * For each open section and table: the seats that are not to be had. A seat
   * of the buyer's own hold may be among them, as every document lists it:
   * a seat of `hold` is the buyer's whatever this says.
   */
  taken: Record<string, ReadonlySet<string>>;
  /** The buyer's hold as the service last answered it, or `null`. */
  hold: Hold | null;
  /** The seats on their way: tapped, and still to be answered by the service. */
  pending: { add: string[]; remove: string[] };
  /** Another hold of the buyer, which is in payment, with the seconds it has left. */
  otherHold: { holdId: string; expiresAt: number; remainingSeconds: number } | null;
  /** The seconds the hold has left; 0 once its time ran out; `null` with no hold. */
  remainingSeconds: number | null;
  message: PickerMessage | null;
  /** Free seats the selection would leave on their own. A hint: nothing is refused for it. */
  stranded: string[];
  /** The most seats the buyer may choose, as far as the store knows. */
  maxSeats: number;
  /**
   * Whether the store is not done with the hold: a hold call is in flight or
   * waits to be sent, or a read of the hold is owed, which is also so while
   * that read cannot be had. While it is true, `hold` may not be what the
   * service has. A host goes on to payment with what `settle()` gives, not
   * with `hold` when `busy` happens to be false.
   */
  busy: boolean;
  /** For each of the seller's categories: its name, its price and its colour, where the host or the chart gives one. */
  categories: Record<string, CategoryText>;
  /** For each seat of the hold, by seat id: the flags the chart gives it. A seat whose section is not read yet has no entry. */
  holdFlags: Record<string, readonly SeatFlag[]>;
}

export interface PickerStore {
  getState(): PickerState;
  /** Calls `listener` after every change of the state. Answers a function that ends the subscription. */
  subscribe(listener: () => void): () => void;
  /** Reads the documents and begins to poll. */
  start(): void;
  /**
   * Ends the polling, every timer and everything that waits to be sent, and
   * gives up the call that is in flight. It releases nothing: a purchase goes
   * on with the hold. Whether a call it gave up was carried out, nobody
   * reads: a host that goes on to payment awaits `settle()` first, and stops
   * afterwards.
   */
  stop(): void;
  /**
   * What a host goes to payment with. Resolves, once nothing is in flight,
   * nothing waits to be sent and no read of the hold is owed, with the hold
   * as the service has it: the answer of the last hold call, or of one read
   * made for this. `null`: the buyer has no hold. It is rejected with a
   * `SettleError` when the service could not be brought to say what the hold
   * is, so that "cannot tell" is never taken for "no hold"; `message` says
   * why, and `settle()` can be called again. It works after `stop()` too.
   *
   * A host looks at the `state` of the hold it is handed. `active`: it goes
   * to payment with it. `locked`: a payment for it is under way already, in
   * another window or from before the page was loaded again; the host shows
   * that, and begins no other.
   */
  settle(): Promise<Hold | null>;
  /** A tap on a seat: chosen becomes not chosen, and the other way round. */
  toggleSeat(seatId: string): void;
  /** Asks the service for the best free seats of one of the seller's categories, in addition to what is held. */
  requestBestAvailable(category: string, quantity: number): void;
  /** Sets how many places of a standing area the buyer wants: the number wanted in all, 0 for none. */
  requestPlaces(area: string, quantity: number): void;
  /**
   * Gives up the hold. Resolves when the service has answered, or could not
   * be reached; it is never rejected. `true`: the buyer holds nothing now,
   * because the hold was released, was gone already, or there was none.
   * `false`: the hold is still there, or its seats are sold, or nobody can
   * tell; `hold` and `message` say which.
   */
  releaseHold(): Promise<boolean>;
  /** Gives up the buyer's other hold, the one `otherHold` names. */
  releaseOtherHold(): Promise<void>;
  /** Shows the seats of a section or a table: reads its taken seats, and for a split chart its seats. */
  openSection(sectionId: string): void;
  /** Forgets what `openSection` read. */
  closeSection(sectionId: string): void;
  /** Changes the level shown. An id the chart does not have changes nothing. */
  setLevel(levelId: string): void;
  /** Whether the picker is on screen. Nothing is read while it is not; the countdown of a hold goes on. */
  setVisible(visible: boolean): void;
}

type Timer = ReturnType<typeof setTimeout>;

/** Where a seat is in the chart. */
interface SeatRef {
  sectionId: string;
  levelId: string;
  place: Section | Table;
  row: Row | undefined;
  seat: Seat;
}

/** What is asked of one polled document, so that an older answer never overwrites a newer one. */
interface Track {
  sent: number;
  applied: number;
  /** The number of the read that is in flight, or 0. */
  flying: number;
  /** Reads in a row that got no document. */
  fails: number;
}

/** An open section or table: what is known of its taken seats, and when it was last asked for. */
interface Watch {
  track: Track;
  /** The taken seats its document listed, or `undefined` before the first one. */
  listed: ReadonlySet<string> | undefined;
  /** What availability said of it when its document was last asked for. */
  seen: SectionSeen | undefined;
  /** This device's clock when its document was last asked for. */
  sentAt: number;
  /** The last read failed in a way that is worth another at the next poll. */
  again: boolean;
}

/** A read of the hold: by its id, or, with `null`, of the buyer's live hold, whichever it is. */
interface ReadOp {
  kind: 'read';
  holdId: string | null;
  /** The hold is read to resume it: nothing is said when it is gone. */
  quiet: boolean;
  /** Worth one try and no more. */
  soft: boolean;
  /** Read because the count of the hold reached zero. */
  atZero: boolean;
  /** Read after a release whose answer nobody got: when the hold is gone, that is what the buyer asked for. */
  wished: boolean;
  /** Sent once, and not again when no answer comes: a check, a look that is worth a try, or a try after one that failed. */
  single: boolean;
}

/** What the store sends: a write of the queue, a release the buyer asked for, or a read of the hold. */
type Op = QueueOp | { kind: 'release-all'; holdId: string } | { kind: 'release-other'; holdId: string } | ReadOp;

/** A read of the hold that is owed. Until it is answered, nothing else is asked of the hold, and the store is not done. */
interface Owed {
  holdId: string | null;
  quiet: boolean;
  soft: boolean;
  atZero: boolean;
  wished: boolean;
  /** Owed from the start: it waits until the chart is loaded. */
  gated: boolean;
  /**
   * `false`: it is sent as soon as nothing is in flight. Else it could not
   * be had, and is tried again: `poll`, at the next poll; `act`, when the
   * buyer or the host next does something.
   */
  parked: false | 'poll' | 'act';
  /** A check of a hold that is shown, made as a matter of routine: nothing rests on it. */
  check: boolean;
  /** How many tries of it failed. After the first, a try is one send. */
  fails: number;
  /** While it is parked for the polls: the polls since, and how long it waits before the next try, in milliseconds. */
  ticks: number;
  waitMs: number;
  /** The host was told, through `onError`, that it failed with a code that will not pass. */
  reported: boolean;
  /** The code that stood in the way the last time, and what the buyer is told of it. */
  code?: string;
  text?: PickerMessage;
  /** For the buyer's live hold: this device's clock from when no hold that was made before can be live. */
  until?: number;
  /** For a hold to resume: this device's clock when the store first had its id. A hold's time after it, no hold of that id can be live. */
  since?: number;
}

/** The one hold call in flight, with what was already tried for it. */
interface Flight {
  op: Op;
  /** The idempotency key: the same for every send of one request. Made when the request is first sent; a read has none. */
  key: string;
  /** How many times this request was sent. */
  sends: number;
  refreshed: boolean;
  reread: boolean;
  /** A send of it got no answer: nobody knows whether it was carried out. */
  unsure: boolean;
  /** The change to make again once the hold has been read. */
  after?: QueueOp;
  /** How many seats the hold had when the change was first sent. */
  seatsBefore: number;
  /** This device's clock when it was last sent, and the steady clock beside it where there is one. */
  sentAt: number;
  steadyAt: number | undefined;
  /** For a read that was owed and is sent by itself: what was owed. Such a read gives way to what the buyer asks of a hold that is shown. */
  owed?: Owed;
  controller?: AbortController;
}

const NO_ANSWER = Object.freeze({ ok: false, code: NETWORK });
const NO_SEATS: ReadonlySet<string> = new Set<string>();
const NO_PLACES: ReadonlyMap<string, number> = new Map<string, number>();
const STATE_KEYS: Readonly<Record<string, StringKey>> = Object.freeze({
  paused_admissions: 'state.paused_admissions',
  paused_holds: 'state.paused_holds',
  paused_payments: 'state.paused_payments',
  closed: 'state.closed',
});
const CODE_KEYS: Readonly<Record<string, StringKey>> = Object.freeze({
  SEAT_NOT_AVAILABLE: 'code.SEAT_NOT_AVAILABLE',
  NOT_ON_SALE: 'code.NOT_ON_SALE',
  HOLD_IN_PAYMENT: 'code.HOLD_IN_PAYMENT',
  HOLD_LIMIT_REACHED: 'code.HOLD_LIMIT_REACHED',
  HOLD_LOCKED: 'code.HOLD_LOCKED',
  HOLD_ENDED: 'code.HOLD_ENDED',
  HOLD_CHANGED: 'code.HOLD_CHANGED',
  HOLD_RATE_LIMITED: 'code.HOLD_RATE_LIMITED',
  SESSION_INVALID: 'code.SESSION_INVALID',
  HOLD_NOT_FOUND: 'code.HOLD_NOT_FOUND',
  HOLD_NOT_YOURS: 'code.HOLD_NOT_YOURS',
  SEATING_BUSY: 'code.SEATING_BUSY',
  BAD_REQUEST: 'code.BAD_REQUEST',
  NOT_FOUND: 'code.NOT_FOUND',
  ORIGIN_REFUSED: 'code.ORIGIN_REFUSED',
  INTERNAL_ERROR: 'code.INTERNAL_ERROR',
  NETWORK: 'code.NETWORK',
});

const own = (object: object, key: string): boolean => Object.prototype.hasOwnProperty.call(object, key);
const isName = (value: unknown): value is string => typeof value === 'string' && value !== '';
const isWhole = (value: unknown, min: number): value is number => typeof value === 'number' && Number.isInteger(value) && value >= min;
const sameList = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((item, index) => item === b[index]);

/** The text of a code: its own for a code of the table, the one general text for any other. */
const codeMessage = (code: string): PickerMessage => ({ key: own(CODE_KEYS, code) ? (CODE_KEYS[code] ?? 'code.unknown') : 'code.unknown' });

/** Whether two values are the same as JSON would write them. */
function sameJson(a: unknown, b: unknown): boolean {
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

/** A value as JSON would write it, or `undefined` for one it cannot write. */
function jsonOf(value: unknown): string | undefined {
  try {
    return JSON.stringify(value);
  } catch {
    return undefined;
  }
}

/** The value of an answer that says it is one, or `undefined` for a refusal and for what is neither. */
function valueOf(result: unknown): { value: unknown } | undefined {
  try {
    if (typeof result !== 'object' || result === null || (result as { ok?: unknown }).ok !== true) return undefined;
    return { value: (result as { value?: unknown }).value };
  } catch {
    return undefined;
  }
}

/** What a read that got no document is to the store. */
type Verdict =
  /** There is no such document. */
  | 'unavailable'
  /** The service refuses this page: nothing more is asked. */
  | 'stop'
  /** Worth another read later: the last document is kept. */
  | 'later'
  /** Nothing the store knows what to do about: the last document is kept, and it is not asked for in a hurry. */
  | 'unknown';

function verdictOf(code: string): Verdict {
  const action = actionFor(code);
  if (action === 'unavailable') return 'unavailable';
  if (action === 'stop') return 'stop';
  if (action === 'resend' || action === 'fault' || action === 'wait') return 'later';
  return 'unknown';
}

/**
 * Makes a store for one event. Nothing is read until `start()`.
 *
 * The store never throws at its host: an adapter that throws is answered as
 * an answer that did not come, and a callback or a subscriber of the host
 * that throws is not let stop it. Of its promises one may be rejected:
 * `settle()`, with a `SettleError`, when the hold cannot be confirmed.
 */
export function createPickerStore(options: PickerOptions): PickerStore {
  const adapter = options.adapter;
  const mode: 'select' | 'view' = options.mode === 'view' ? 'view' : 'select';
  const duration = (value: unknown, otherwise: number): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : otherwise);
  const readDeadline = duration(options.readDeadlineMs, READ_DEADLINE_MS);
  const writeDeadline = duration(options.writeDeadlineMs, WRITE_DEADLINE_MS);
  const optionMax = isWhole(options.maxSeats, 1) ? options.maxSeats : undefined;
  const holdEveryMs = Math.max(duration(options.holdPollSeconds, HOLD_POLL_SECONDS), HOLD_POLL_SECONDS_MIN) * 1000;
  const lookDeadline = duration(options.currentHoldDeadlineMs, CURRENT_HOLD_DEADLINE_MS);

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
  const makeKey = (): string => {
    try {
      const key: unknown = (options.newIdempotencyKey ?? newIdempotencyKey)();
      return isName(key) ? key : newIdempotencyKey();
    } catch {
      return newIdempotencyKey();
    }
  };

  // The state, and who is told of it.
  let state: PickerState = {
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
  };
  const listeners = new Set<() => void>();

  // The run: a number for each start() and each stop(). Whatever was begun under another number is dropped when it
  // comes back, so that nothing is fired after stop().
  let started = false;
  let run = 0;
  let visible = true;
  /** Nothing more is read until start(): the map is unavailable. */
  let halted = false;
  const timers = new Set<Timer>();
  const seers: (() => void)[] = [];

  // The chart.
  const refs = new Map<string, SeatRef>();
  const places = new Map<string, { kind: 'section' | 'table' | 'area'; levelId: string; name: string }>();
  /** Whether the chart came whole: every section is loaded, and none is read one by one. */
  let whole = false;
  /** The `chartHash` of the chart that is loaded, and of one that could not be. */
  let loadedHash: string | undefined;
  let chartFlying = false;
  let levelChosen = false;
  const rowIds = new WeakMap<Row, string[]>();

  // The documents that are polled.
  const track = (): Track => ({ sent: 0, applied: 0, flying: 0, fails: 0 });
  let mapTrack = track();
  let availabilityTrack = track();
  let availability: Record<string, SectionSeen> = record();
  let ticks = 0;
  let pollTimer: Timer | undefined;
  const watches = new Map<string, Watch>();
  /** Sections and tables the service has no document of taken seats for, until the chart changes. */
  const noDocument = new Set<string>();
  /** Sections of a split chart that could not be had, until the chart changes. */
  const noSection = new Set<string>();
  const sectionReads = new Map<string, number>();
  let sectionRead = 0;
  /** Seats a hold call's answer said are gone: this device's clock at the answer, and the seat's section where it was known. */
  const marks = new Map<string, { at: number; sectionId: string | undefined }>();
  /** The map as JSON would write it, so that the next one is compared with a text and written once. */
  let mapText: string | undefined;
  /** For a section with such a seat: when to read its document again, whatever availability says. */
  const forced = new Map<string, number>();

  // The hold.
  const queue = createHoldQueue();
  let held: ReadonlySet<string> = NO_SEATS;
  let heldPlaces: ReadonlyMap<string, number> = NO_PLACES;
  let holdBase: ClockBase | undefined;
  let otherBase: ClockBase | undefined;
  /** The hold's time ran out on this device's count: the countdown stays at 0 until there is a hold again. */
  let ranOut = false;
  let clockTimer: Timer | undefined;
  let flight: Flight | undefined;
  let waitTimer: Timer | undefined;
  let rateWaits = 0;
  /** The read of the hold that is owed, if one is. */
  let sync: Owed | undefined;
  /** By this device's count the hold's time is up, and the service was asked: it is asked once for each time the count reaches zero. */
  let zeroAsked = false;
  /** The polls since the service last answered about the hold. */
  let ticksSinceHold = 0;
  /** How many hold calls were sent, of any kind: what was sent before another is older than it. */
  let holdSends = 0;
  /** Seats of a new hold that nobody answered: they may be the buyer's own, until the time each is kept with. */
  const unsure = new Map<string, number>();
  /** Those who wait in `settle()`. */
  const settlers: { resolve: (hold: Hold | null) => void; reject: (error: SettleError) => void }[] = [];
  /** Somebody waits in `settle()`, and no answer of the service has said what the hold is since they began to. */
  let confirm = false;
  let resumed = false;
  let releaseAsked = false;
  let otherAsked = false;
  const releaseWaiters: ((released: boolean) => void)[] = [];
  const otherWaiters: (() => void)[] = [];
  /** What the host was last told through `onHoldChange`; `undefined` before it was told anything. */
  let told: Hold | null | undefined;
  /** Seats of the hold in sections that are not loaded: where they are, and their flags. */
  const heldInfo = new Map<string, { sectionId: string; levelId: string; flags: readonly SeatFlag[] }>();
  /** Seats of a hold that no section of the chart has. */
  const unlocatable = new Set<string>();
  let locating = 0;
  /** Whether a search for the seats of the hold is under way. */
  let searching = false;
  let levelFromHold = false;
  /** When a hold call was refused with `NOT_ON_SALE`, by this device's clock. */
  let notOnSaleAt: number | undefined;
  /** The limit a refusal gave, which may be lower than the map's. */
  let learnedMax: number | undefined;

  // What is said. A notice is the answer to something the buyer did, and goes with their next action. A trouble is
  // about a document that cannot be read, and goes when it can be again.
  let notice: PickerMessage | null = null;
  const troubles = new Map<string, PickerMessage>();
  /** Why the map is unavailable. */
  let why: PickerMessage | null = null;
  let categoriesOf: { map: MapDocument | null; index: ChartIndex | null; value: Record<string, CategoryText> } | undefined;

  // --- timers -------------------------------------------------------------------------------------------------------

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
  const seen = (): Promise<void> => (visible ? Promise.resolve() : new Promise((resolve) => seers.push(resolve)));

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

  // --- the state ----------------------------------------------------------------------------------------------------

  const pollMs = (): number => pollSecondsOf(state.map?.pollSeconds) * 1000;

  function report(code: string): void {
    try {
      options.onError?.({ code });
    } catch {
      // A host's callback is not let stop the store.
    }
  }

  /** Whether two holds are the same in everything a host can show: all of a hold but the service's clock at its answer. */
  const sameShown = (a: Hold, b: Hold): boolean =>
    a.holdId === b.holdId && a.state === b.state && a.version === b.version && a.expiresAt === b.expiresAt && sameJson(a.seats, b.seats) && sameJson(a.places ?? [], b.places ?? []);

  function tell(hold: Hold | null): void {
    if (told === hold) return;
    // A read that only moved the service's clock is nothing to tell a host.
    if (told !== undefined && told !== null && hold !== null && sameShown(told, hold)) return;
    told = hold;
    try {
      options.onHoldChange?.(hold);
    } catch {
      // A host's callback is not let stop the store.
    }
  }

  /** What a seat is sold as, as far as the picker can tell: by the map's overlay when it has one, else by the chart. */
  const soldAs = (ref: SeatRef): string => overlayCategory(state.map, ref.sectionId, ref.seat.id) ?? seatCategory(ref.seat, ref.row, ref.place);

  function categories(map: MapDocument | null, index: ChartIndex | null): Record<string, CategoryText> {
    if (categoriesOf !== undefined && categoriesOf.map === map && categoriesOf.index === index) return categoriesOf.value;
    const value = record<CategoryText>();
    const text: Record<string, unknown> = typeof options.categoryText === 'object' && options.categoryText !== null ? options.categoryText : {};
    const themed: unknown = options.theme?.categoryColors;
    const colors: Record<string, unknown> = typeof themed === 'object' && themed !== null ? (themed as Record<string, unknown>) : {};
    for (const id of map === null ? [] : Object.keys(map.categories)) {
      const host: unknown = own(text, id) ? text[id] : undefined;
      const given: { name?: unknown; price?: unknown } = typeof host === 'object' && host !== null ? host : {};
      const charted = index?.categories.find((category) => category.id === id);
      const entry: CategoryText = {};
      // The host first. For a colour, and for a name the host gives none for, the chart's category of the same id.
      const name = isName(given.name) ? given.name : charted?.name;
      const color = own(colors, id) && isName(colors[id]) ? (colors[id] as string) : charted?.color;
      if (name !== undefined) entry.name = name;
      if (isName(given.price)) entry.price = given.price;
      if (color !== undefined) entry.color = color;
      value[id] = entry;
    }
    const before = state.categories;
    categoriesOf = { map, index, value: sameJson(before, value) && Object.keys(before).length === Object.keys(value).length ? before : value };
    return categoriesOf.value;
  }

  /** The free seats the selection would leave on their own, over every row that has a seat the buyer wants. */
  function stranded(taken: Record<string, ReadonlySet<string>>): string[] {
    const wanted = new Set<string>();
    for (const seat of held) if (queue.wants(seat, held)) wanted.add(seat);
    for (const seat of queue.wanted(held)) wanted.add(seat);
    const rows = new Map<Row, string>();
    for (const seat of wanted) {
      const ref = refs.get(seat);
      // A table has no row: its seats have no neighbour to leave alone.
      if (ref?.row !== undefined) rows.set(ref.row, ref.sectionId);
    }
    const found: string[] = [];
    for (const [row, sectionId] of rows) {
      let ids = rowIds.get(row);
      if (ids === undefined) {
        ids = row.seats.map((seat) => seat.id);
        rowIds.set(row, ids);
      }
      found.push(...strandedSeats(ids, (own(taken, sectionId) ? taken[sectionId] : undefined) ?? NO_SEATS, wanted));
    }
    return found;
  }

  /** The state with everything worked out again that is worked out from something else, and the subscribers told if it changed. */
  function publish(patch: Partial<PickerState> = {}): void {
    const next: PickerState = { ...state, ...patch };
    const map = next.map;
    next.selectable = mode === 'select' && next.status === 'ready' && map !== null && map.state === 'on_sale' && notOnSaleAt === undefined;
    next.maxSeats = map === null ? (optionMax ?? 0) : Math.min(optionMax ?? Infinity, Math.floor(map.rules.maxSeatsPerOrder), learnedMax ?? Infinity);
    next.categories = categories(map, next.index);

    const pending = queue.pending(held);
    if (flight?.op.kind === 'release-all') pending.remove = [...held];
    next.pending = sameList(pending.add, state.pending.add) && sameList(pending.remove, state.pending.remove) ? state.pending : pending;
    // Not done while a call is in flight or waits, and not while a read of the hold is owed, though it cannot be had.
    next.busy = flight !== undefined || waitTimer !== undefined || releaseAsked || otherAsked || !queue.idle() || sync !== undefined;

    const now = deviceNow();
    const steady = steadyNow();
    next.remainingSeconds = next.hold !== null && holdBase !== undefined ? remainingAt(holdBase, now, steady) : ranOut ? 0 : null;
    if (next.otherHold !== null && otherBase !== undefined) {
      const left = remainingAt(otherBase, now, steady);
      if (left !== next.otherHold.remainingSeconds) next.otherHold = { ...next.otherHold, remainingSeconds: left };
    }

    const flags = record<readonly SeatFlag[]>();
    for (const seat of next.hold?.seats ?? []) {
      const known = refs.get(seat.seatId)?.seat.flags ?? heldInfo.get(seat.seatId)?.flags;
      if (known !== undefined) flags[seat.seatId] = known;
    }
    next.holdFlags = sameJson(flags, state.holdFlags) ? state.holdFlags : flags;

    const alone = next.status === 'ready' ? stranded(next.taken) : [];
    next.stranded = sameList(alone, state.stranded) ? state.stranded : alone;

    // One text at a time: the answer to what the buyer did; a document or a hold that cannot be read; why there is
    // no map; why seats cannot be chosen; the hint.
    let message: PickerMessage | null = notice ?? troubles.values().next().value ?? null;
    if (message === null && next.status === 'unavailable') message = why;
    if (message === null && next.status === 'ready' && mode === 'select' && map !== null && map.state !== 'on_sale') {
      message = { key: own(STATE_KEYS, map.state) ? (STATE_KEYS[map.state] ?? 'status.viewOnly') : 'status.viewOnly' };
    }
    if (message === null && next.stranded.length > 0) message = { key: 'hint.stranded' };
    next.message = sameJson(message, state.message) ? state.message : message;

    const keys = Object.keys(next) as (keyof PickerState)[];
    if (keys.every((key) => next[key] === state[key])) return;
    state = next;
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch {
        // A subscriber of the host is not let stop the store.
      }
    }
  }

  function say(source: string, message: PickerMessage): void {
    troubles.set(source, message);
    publish();
  }

  /** There is no map to show: nothing more is read, and what waited to be sent is dropped. */
  function unavailable(message: PickerMessage): void {
    halted = true;
    why = message;
    cancel(pollTimer);
    pollTimer = undefined;
    // What is said of the hold stays: it is the buyer's still.
    const ofHold = troubles.get('hold');
    troubles.clear();
    if (ofHold !== undefined) troubles.set('hold', ofHold);
    queue.clear(held);
    publish({ status: 'unavailable' });
    // A read of the hold that waited for the chart waits no longer: there will be none.
    pump();
  }

  /** The service refuses this page: the map is unavailable, nothing more is asked, and the host is told. */
  function halt(code: string): void {
    unavailable(codeMessage(code));
    report(code);
  }

  // --- the chart ----------------------------------------------------------------------------------------------------

  function addRefs(section: Section, levelId: string): void {
    for (const row of section.rows) for (const seat of row.seats) refs.set(seat.id, { sectionId: section.id, levelId, place: section, row, seat });
  }

  /** What a chart answer is to the store: the index, with every section for a chart that came whole. */
  function modelOf(value: unknown): { index: ChartIndex; sections: SectionDocument[] | undefined } | undefined {
    if (saysIndex(value)) {
      // An index is of use only to an adapter that can read a section.
      const index = adapter.readChartSection === undefined ? undefined : readChartIndex(value);
      return index === undefined ? undefined : { index, sections: undefined };
    }
    try {
      // A whole chart is validated and split here, so that the store works on one model whichever way the chart came.
      const parts = splitChart(value);
      return { index: parts.index, sections: parts.sections };
    } catch {
      return undefined;
    }
  }

  function applyModel(model: { index: ChartIndex; sections: SectionDocument[] | undefined }, hash: string, also: Partial<PickerState> = {}): void {
    const { index } = model;
    loadedHash = hash;
    whole = model.sections !== undefined;
    refs.clear();
    places.clear();
    noDocument.clear();
    noSection.clear();
    heldInfo.clear();
    unlocatable.clear();
    locating += 1;
    searching = false;
    const sections = record<Section | undefined>();
    for (const level of index.levels) {
      for (const section of level.sections ?? []) places.set(section.id, { kind: 'section', levelId: level.id, name: section.name });
      for (const table of level.tables ?? []) {
        places.set(table.id, { kind: 'table', levelId: level.id, name: table.name });
        for (const seat of table.seats) refs.set(seat.id, { sectionId: table.id, levelId: level.id, place: table, row: undefined, seat });
      }
      for (const area of level.areas ?? []) places.set(area.id, { kind: 'area', levelId: level.id, name: area.name });
    }
    for (const answer of model.sections ?? []) {
      sections[answer.section.id] = answer.section;
      addRefs(answer.section, answer.levelId);
    }
    // What was open stays open where the chart still has it, and is read again.
    const taken = record<ReadonlySet<string>>();
    for (const [id, watch] of [...watches]) {
      const place = places.get(id);
      if (place === undefined || place.kind === 'area') {
        watches.delete(id);
        continue;
      }
      watch.sentAt = -Infinity;
      if (!whole && place.kind === 'section') readSection(id);
    }
    const levels = index.levels.map((level) => ({ id: level.id, name: level.name }));
    const level = levels.some((entry) => entry.id === state.level) ? state.level : (levels[0]?.id ?? null);
    publish({ ...also, index, sections, taken, levels: sameJson(levels, state.levels) ? state.levels : levels, level });
    for (const [id, watch] of watches) readTaken(id, watch);
    locate();
  }

  /** The map names another chart than the one that is loaded: reads it. */
  function reloadChart(map: MapDocument): void {
    if (chartFlying || halted) return;
    chartFlying = true;
    const mine = run;
    void within(readDeadline, () => adapter.readChart(map)).then((result) => {
      if (mine !== run) return;
      chartFlying = false;
      // Another chart again since: its own read follows at the next map.
      if (state.map?.chartHash !== map.chartHash) return;
      const got = valueOf(result);
      const model = got === undefined ? undefined : modelOf(got.value);
      if (model !== undefined) {
        applyModel(model, map.chartHash);
        return;
      }
      const code = got === undefined ? readRefusal(result).code : UNREADABLE;
      const verdict = verdictOf(code);
      if (verdict === 'later') return; // The next read of the map asks again.
      if (verdict === 'stop') halt(code);
      else unavailable(got === undefined ? codeMessage(code) : { key: 'status.unavailable' });
    });
  }

  /** Reads one section of a split chart, for a section that is open. */
  function readSection(id: string): void {
    const place = places.get(id);
    const read = adapter.readChartSection;
    const map = state.map;
    if (place === undefined || read === undefined || map === null || noSection.has(id)) return;
    const mine = run;
    const number = (sectionRead += 1);
    sectionReads.set(id, number);
    const attempt = (sends: number): void => {
      void within(readDeadline, () => read.call(adapter, map, id)).then((result) => {
        // A section the buyer has left, or left and opened again since: this answer is not for it.
        if (mine !== run || sectionReads.get(id) !== number || !watches.has(id)) return;
        const got = valueOf(result);
        const answer = got === undefined ? undefined : readSectionDocument(got.value, id, place.levelId);
        if (answer !== undefined) {
          sectionReads.delete(id);
          addRefs(answer.section, answer.levelId);
          const sections = record<Section | undefined>();
          Object.assign(sections, state.sections);
          sections[id] = answer.section;
          publish({ sections });
          rebuildTaken(id);
          return;
        }
        const code = got === undefined ? readRefusal(result).code : UNREADABLE;
        const verdict = verdictOf(code);
        if (verdict === 'stop') {
          halt(code);
          return;
        }
        if (verdict === 'later' && sends <= RESEND_DELAYS_MS.length) {
          later(RESEND_DELAYS_MS[sends - 1] ?? 0, () => {
            if (mine === run && sectionReads.get(id) === number && watches.has(id)) attempt(sends + 1);
          });
          return;
        }
        // It cannot be shown. The buyer may open it again, but for a section the service has no document of.
        sectionReads.delete(id);
        if (verdict === 'unavailable') noSection.add(id);
        closeSection(id);
        notice = codeMessage(code);
        publish();
      });
    };
    attempt(1);
  }

  // --- the documents that are polled --------------------------------------------------------------------------------

  /**
   * Asks for a document, unless a read of it is in flight. `apply` is handed
   * the answer and when it was asked for, unless a newer answer was applied
   * before this one came. A read that takes longer than the deadline is
   * answered as one that got no answer, and no longer stands in the way of
   * the next one.
   */
  function ask(tracked: Track, call: () => Promise<AdapterResult<unknown>>, apply: (result: unknown, sentAt: number) => void): void {
    if (tracked.flying !== 0) return;
    const number = (tracked.sent += 1);
    const mine = run;
    const sentAt = deviceNow();
    tracked.flying = number;
    let came = false;
    const taken = (result: unknown): void => {
      if (mine !== run || number < tracked.applied) return;
      tracked.applied = number;
      apply(result, sentAt);
    };
    // At the deadline the read is what a read is that got no answer: counted, and asked for again. It stands in the
    // way of the next one no longer. Should its answer come after all, with no newer one applied, it is taken.
    const deadline = later(readDeadline, () => {
      if (tracked.flying === number) tracked.flying = 0;
      if (!came) taken(NO_ANSWER);
    });
    const arrived = (result: unknown): void => {
      came = true;
      cancel(deadline);
      if (tracked.flying === number) tracked.flying = 0;
      taken(result);
    };
    try {
      Promise.resolve(call()).then(arrived, () => arrived(NO_ANSWER));
    } catch {
      arrived(NO_ANSWER);
    }
  }

  /** A polled read got no document. The last one is kept, and the next poll asks again. */
  function pollFailed(source: string, tracked: Track, code: string): void {
    const verdict = verdictOf(code);
    if (verdict === 'unavailable') {
      unavailable(codeMessage(code));
      return;
    }
    if (verdict === 'stop') {
      halt(code);
      return;
    }
    tracked.fails += 1;
    // An answer nobody can read is said at once. One that did not come, or met a busy service, is said when the third
    // in a row did: three sends, then the message. A fault of the service changes nothing that is shown.
    if (verdict === 'unknown' || (actionFor(code) === 'resend' && tracked.fails > RESEND_DELAYS_MS.length)) say(source, codeMessage(code));
  }

  function readAvailabilityNow(): void {
    ask(availabilityTrack, () => adapter.readAvailability(), (result) => {
      const got = valueOf(result);
      const answer = got === undefined ? undefined : readAvailabilityDocument(got.value);
      if (answer === undefined) {
        pollFailed('availability', availabilityTrack, got === undefined ? readRefusal(result).code : UNREADABLE);
        return;
      }
      availabilityTrack.fails = 0;
      troubles.delete('availability');
      applyAvailability(answer.sections);
      checkSections();
    });
  }

  function applyAvailability(sections: Record<string, SectionSeen>): void {
    availability = sections;
    const before = state.free;
    const free = record<Record<string, number>>();
    const ids = Object.keys(sections);
    let same = Object.keys(before).length === ids.length;
    for (const id of ids) {
      const counts = sections[id]?.free ?? {};
      const old = own(before, id) ? before[id] : undefined;
      if (old !== undefined && sameFree(old, counts)) {
        free[id] = old;
      } else {
        free[id] = Object.assign(record<number>(), counts);
        same = false;
      }
    }
    publish(same ? {} : { free });
  }

  function readMapNow(): void {
    ask(mapTrack, () => adapter.readMap(), (result, sentAt) => {
      const got = valueOf(result);
      const answer = got === undefined ? undefined : readMapDocument(got.value);
      if (answer === undefined) {
        pollFailed('map', mapTrack, got === undefined ? readRefusal(result).code : UNREADABLE);
        return;
      }
      mapTrack.fails = 0;
      troubles.delete('map');
      applyMap(answer, sentAt);
    });
  }

  function applyMap(answer: MapDocument, sentAt: number): void {
    // After NOT_ON_SALE the map is believed again once it was read pollSeconds after the refusal: one read sooner
    // may be the document the refusal contradicted.
    if (notOnSaleAt !== undefined && sentAt >= notOnSaleAt + pollMs()) {
      notOnSaleAt = undefined;
      if (notice?.key === 'code.NOT_ON_SALE') notice = null;
    }
    // Compared as texts, and the new one written once: a map may carry a large overlay.
    const text = jsonOf(answer);
    const map = state.map !== null && text !== undefined && text === mapText ? state.map : answer;
    mapText = text;
    publish({ map });
    if (state.status === 'ready' && map.chartHash !== loadedHash) reloadChart(map);
  }

  const entryOf = (id: string): SectionSeen | undefined => (own(availability, id) ? availability[id] : undefined);

  /** The taken seats of a section as the picker shows them: what its document listed, and the seats a refusal named. */
  function rebuildTaken(id: string): void {
    const watch = watches.get(id);
    if (watch === undefined) return;
    const set = new Set(watch.listed);
    // By the section the seat was in when it was marked: its section may not be loaded now.
    for (const [seat, marked] of marks) if ((marked.sectionId ?? refs.get(seat)?.sectionId) === id) set.add(seat);
    if (watch.listed === undefined && set.size === 0) return;
    const taken = record<ReadonlySet<string>>();
    Object.assign(taken, state.taken);
    taken[id] = set;
    publish({ taken });
  }

  function readTaken(id: string, watch: Watch): void {
    if (noDocument.has(id) || watch.track.flying !== 0) return;
    watch.sentAt = deviceNow();
    watch.seen = entryOf(id);
    watch.again = false;
    const due = forced.get(id);
    if (due !== undefined && watch.sentAt >= due) forced.delete(id);
    ask(watch.track, () => adapter.readSectionTaken(id), (result, sentAt) => {
      // A section the buyer has left, or left and opened again: this answer is not for it.
      if (watches.get(id) !== watch) return;
      const got = valueOf(result);
      const answer = got === undefined ? undefined : readSectionTakenDocument(got.value);
      if (answer === undefined) {
        const code = got === undefined ? readRefusal(result).code : UNREADABLE;
        const verdict = verdictOf(code);
        if (verdict === 'unavailable') {
          // The section has no such document: nothing of it is taken, and it is not asked for again.
          noDocument.add(id);
          watch.listed = NO_SEATS;
          rebuildTaken(id);
        } else if (verdict === 'stop') {
          halt(code);
        } else if (verdict === 'later') {
          watch.again = true;
        } else {
          say('section', codeMessage(code));
        }
        return;
      }
      troubles.delete('section');
      watch.listed = new Set(answer.taken);
      // A seat a refusal named stays marked until a document that was asked for pollSeconds after the refusal: an
      // earlier one may be older than the refusal, and show the seat free.
      for (const [seat, marked] of marks) if (sentAt >= marked.at + pollMs() && (marked.sectionId ?? refs.get(seat)?.sectionId) === id) marks.delete(seat);
      rebuildTaken(id);
      publish();
    });
  }

  /**
   * Reads the taken seats of each open section that is due: never read, or
   * changed by what availability says, or named by a refusal pollSeconds
   * ago, or failed last time. And never sooner than pollSeconds after its
   * last read.
   */
  function checkSections(): void {
    if (!started || !visible || halted) return;
    const now = deviceNow();
    for (const [id, watch] of watches) {
      if (now - watch.sentAt < pollMs()) continue;
      const due = forced.get(id);
      if (watch.sentAt === -Infinity || watch.again || (due !== undefined && now >= due) || sectionChanged(watch.seen, entryOf(id))) readTaken(id, watch);
    }
  }

  function schedule(): void {
    cancel(pollTimer);
    pollTimer = undefined;
    if (!started || !visible || halted || state.status !== 'ready') return;
    pollTimer = later(pollMs(), tick);
  }

  function tick(): void {
    pollTimer = undefined;
    ticks += 1;
    readAvailabilityNow();
    if (ticks % MAP_EVERY === 0) readMapNow();
    checkSections();
    // A read of the hold that could not be had is asked for again, when it has waited its time: longer after each
    // try that failed. And while a hold is shown it is read on a slow turn of its own, counted in polls from the
    // service's last answer about it: a hold that ended or changed somewhere else is then not shown as it was for
    // the rest of its time.
    if (sync?.parked === 'poll') {
      sync.ticks += 1;
      if (sync.ticks * pollMs() >= sync.waitMs) sync.parked = false;
      pump();
    } else if (sync !== undefined) {
      pump();
    } else if (state.hold !== null) {
      ticksSinceHold += 1;
      if (ticksSinceHold * pollMs() >= holdEveryMs) {
        owe(state.hold.holdId, { check: true });
        pump();
      }
    }
    // So are the flags of seats that could not be found.
    locate();
    schedule();
  }

  // --- loading ------------------------------------------------------------------------------------------------------

  /** How long to wait before the documents are asked for again: the resends first, then the polling interval, doubled each time. */
  const retryDelay = (tries: number): number =>
    RESEND_DELAYS_MS[tries] ?? Math.min(POLL_SECONDS.max, POLL_SECONDS.fallback * 2 ** (tries - RESEND_DELAYS_MS.length)) * 1000;

  async function load(mine: number): Promise<void> {
    let map: MapDocument | undefined;
    let model: ReturnType<typeof modelOf>;
    let sections: Record<string, SectionSeen> | undefined;
    for (let tries = 0; ; tries += 1) {
      await seen();
      if (mine !== run) return;
      /** A code worth asking again for. */
      let again: string | undefined;
      /** Whether there is no map to show, and what to say. */
      let fatal: { code: string; message: PickerMessage } | undefined;
      const failed = (code: string, message: PickerMessage = codeMessage(code)): void => {
        if (verdictOf(code) === 'later') again = again ?? code;
        else fatal = fatal ?? { code, message };
      };

      if (map === undefined) {
        const result = await within(readDeadline, () => adapter.readMap());
        if (mine !== run) return;
        const got = valueOf(result);
        map = got === undefined ? undefined : readMapDocument(got.value);
        if (map === undefined) failed(got === undefined ? readRefusal(result).code : UNREADABLE);
      }
      if (map !== undefined) {
        const read = map;
        const [chart, free] = await Promise.all([
          model === undefined ? within(readDeadline, () => adapter.readChart(read)) : undefined,
          sections === undefined ? within(readDeadline, () => adapter.readAvailability()) : undefined,
        ]);
        if (mine !== run) return;
        if (model === undefined) {
          const got = valueOf(chart);
          model = got === undefined ? undefined : modelOf(got.value);
          // A chart that is not a chart is no code of anybody's: the map is unavailable, and that is all there is to say.
          if (model === undefined) failed(got === undefined ? readRefusal(chart).code : UNREADABLE, got === undefined ? undefined : { key: 'status.unavailable' });
        }
        if (sections === undefined) {
          const got = valueOf(free);
          sections = got === undefined ? undefined : readAvailabilityDocument(got.value)?.sections;
          if (sections === undefined) failed(got === undefined ? readRefusal(free).code : UNREADABLE);
        }
      }

      const stop = fatal as { code: string; message: PickerMessage } | undefined;
      if (stop !== undefined) {
        if (verdictOf(stop.code) === 'stop') halt(stop.code);
        else unavailable(stop.message);
        return;
      }
      if (map !== undefined && model !== undefined && sections !== undefined) {
        troubles.delete('load');
        mapText = jsonOf(map);
        // Ready in one step: nobody is shown a map that is ready and has no chart or no counts.
        applyAvailability(sections);
        applyModel(model, map.chartHash, { map, status: 'ready' });
        schedule();
        pump();
        return;
      }
      // Not there yet. After the third try in a row the buyer is told, and the store goes on asking, more slowly.
      const code = again as string | undefined;
      if (tries >= RESEND_DELAYS_MS.length && code !== undefined) say('load', codeMessage(code));
      // A chart that could not be had is asked for again by a map that is read again: the one read before may name
      // a chart that is no longer the event's.
      if (model === undefined) map = undefined;
      await pause(retryDelay(tries));
      if (mine !== run) return;
    }
  }

  // --- the hold -----------------------------------------------------------------------------------------------------

  /**
   * Owes a read of the hold: by its id, or, with `null`, of the buyer's live
   * hold, whichever it is. One read is owed at a time. Until it is answered
   * no new hold is made, and the store is not done; a change of a hold that
   * is shown does not wait for it. A read that is owed already is asked for
   * at once, and answers for this one too.
   */
  function owe(
    holdId: string | null,
    how: { quiet?: boolean; soft?: boolean; atZero?: boolean; wished?: boolean; gated?: boolean; check?: boolean; until?: number; since?: number; parked?: 'act' } = {},
  ): void {
    if (holdId === null && adapter.readCurrentHold === undefined) return;
    if (sync !== undefined) {
      if (how.parked === undefined) sync.parked = false;
      if (how.atZero === true) sync.atZero = true;
      // A read that something rests on is no check, whatever it was first owed as.
      if (how.check !== true) sync.check = false;
      return;
    }
    sync = {
      holdId,
      quiet: how.quiet === true,
      soft: how.soft === true,
      atZero: how.atZero === true,
      wished: how.wished === true,
      gated: how.gated === true,
      parked: how.parked ?? false,
      check: how.check === true,
      fails: 0,
      ticks: 0,
      waitMs: 0,
      reported: false,
    };
    if (how.until !== undefined) sync.until = how.until;
    if (how.since !== undefined) sync.since = how.since;
  }

  /**
   * A read that is owed of a hold that can no longer be live is owed no
   * more: a new hold nobody answered, a hold's time after its last send; a
   * hold to resume, a hold's time after the store first had its id. For the
   * second the id is forgotten and the host is told that there is no hold;
   * what was said of the read stays until the buyer acts.
   */
  function outlived(): void {
    if (sync === undefined || flight?.owed !== undefined) return;
    const life = state.map === null ? undefined : state.map.rules.holdSeconds * 1000;
    const until = sync.until ?? (sync.since !== undefined && life !== undefined ? sync.since + life : undefined);
    if (until === undefined || deviceNow() < until) return;
    const resume = sync.since !== undefined;
    const said = troubles.get('hold');
    sync = undefined;
    troubles.delete('hold');
    if (!resume) return;
    if (said !== undefined && notice === null) notice = said;
    dropHold(true);
  }

  /** A new hold may have been made that nobody answered: what the store keeps of it, and the read it owes where it can read. */
  function unanswered(flying: Flight): void {
    const op = flying.op;
    if (op.kind !== 'create') return;
    // A hold made by one of these sends has ended, at the latest, a hold's time after the last of them.
    const until = flying.sentAt + (state.map?.rules.holdSeconds ?? 0) * 1000;
    for (const seat of op.ask.seats ?? []) unsure.set(seat, until);
    owe(null, { until });
  }

  /** The countdowns: works out what is left, asks about a hold whose count is at zero, and sets the timer for the next second. */
  function clock(): void {
    cancel(clockTimer);
    clockTimer = undefined;
    const now = deviceNow();
    const steady = steadyNow();
    let ask = false;
    if (state.hold !== null && holdBase !== undefined && !zeroAsked && remainingAt(holdBase, now, steady) === 0) {
      // By this device's count the hold's time is up. Whether it is, the service says: a clock that leapt forward
      // looks the same from here. The hold is read once, and the answer decides.
      zeroAsked = true;
      owe(state.hold.holdId, { atZero: true });
      ask = true;
    }
    if (state.otherHold !== null && otherBase !== undefined && remainingAt(otherBase, now, steady) === 0) {
      otherBase = undefined;
      publish({ otherHold: null });
    }
    publish();
    if (started) {
      const waits: number[] = [];
      if (state.hold !== null && holdBase !== undefined && !zeroAsked) waits.push(untilNextSecond(holdBase, now, steady));
      if (state.otherHold !== null && otherBase !== undefined) waits.push(untilNextSecond(otherBase, now, steady));
      if (waits.length > 0) clockTimer = later(Math.min(...waits), clock);
    }
    if (ask) pump();
  }

  /** The hold's time ran out, as far as anybody can tell. It is dropped here; nothing is released, because there is nothing left to release. */
  function expire(): void {
    ranOut = true;
    queue.clear(NO_SEATS);
    notice = { key: 'countdown.ended' };
    dropHold();
    clock();
  }

  /** The buyer has no hold any more. `gone`: the host is told so though the store had none, of a hold it asked to be read. */
  function dropHold(gone = false): void {
    holdBase = undefined;
    held = NO_SEATS;
    heldPlaces = NO_PLACES;
    heldInfo.clear();
    locating += 1;
    searching = false;
    zeroAsked = false;
    confirm = false;
    // Whatever was owed of it is answered: there is none.
    sync = undefined;
    troubles.delete('hold');
    const had = state.hold !== null;
    publish({ hold: null });
    if (had || gone) tell(null);
  }

  /** Seats a hold call's answer said are gone: shown as taken from now, and their sections read again in pollSeconds. */
  function mark(seats: readonly string[]): void {
    const now = deviceNow();
    const touched = new Set<string>();
    for (const seat of seats) {
      // Never a seat of the buyer's own hold, whatever a refusal names.
      if (held.has(seat)) continue;
      // The service has answered for the seat: it is no longer one that may be the buyer's.
      unsure.delete(seat);
      const sectionId = refs.get(seat)?.sectionId;
      marks.set(seat, { at: now, sectionId });
      if (sectionId === undefined) continue;
      forced.set(sectionId, now + pollMs());
      touched.add(sectionId);
    }
    for (const sectionId of touched) rebuildTaken(sectionId);
  }

  /** Seats the buyer gave up, by an answer of the service: free at once, though the document read before lists them. */
  function freed(seats: Iterable<string>): void {
    const changed = new Map<string, Set<string>>();
    for (const seat of seats) {
      const sectionId = refs.get(seat)?.sectionId;
      const watch = sectionId === undefined ? undefined : watches.get(sectionId);
      if (sectionId === undefined || watch?.listed === undefined || !watch.listed.has(seat)) continue;
      // One copy of a section's set, however many of its seats were given up.
      let listed = changed.get(sectionId);
      if (listed === undefined) {
        listed = new Set(watch.listed);
        changed.set(sectionId, listed);
        watch.listed = listed;
      }
      listed.delete(seat);
    }
    for (const sectionId of changed.keys()) rebuildTaken(sectionId);
  }

  /** A hold the service answered, which holds its seats: it is the buyer's hold from now. `sentAt`: when its request was sent. */
  function takeHold(hold: Hold, sentAt: number, steadyAt: number | undefined): void {
    holdBase = clockBase(hold.expiresAt, hold.now, sentAt, steadyAt);
    ranOut = false;
    // The service is asked once each time the count reaches zero. A hold that is answered with no time left has not
    // left zero: it is not asked about again.
    if (remainingAt(holdBase, deviceNow(), steadyNow()) > 0) zeroAsked = false;
    confirm = false;
    ticksSinceHold = 0;
    // The service has said what the hold is: no read of it is owed, and no seat is in doubt.
    sync = undefined;
    troubles.delete('hold');
    unsure.clear();
    held = new Set(hold.seats.map((seat) => seat.seatId));
    heldPlaces = new Map((hold.places ?? []).map((entry) => [entry.areaId, entry.quantity]));
    for (const seat of [...heldInfo.keys()]) if (!held.has(seat)) heldInfo.delete(seat);
    // A seat the buyer came to hold is theirs, and no longer marked as gone.
    const unmarked = new Set<string>();
    for (const seat of held) {
      const marked = marks.get(seat);
      if (marked === undefined) continue;
      marks.delete(seat);
      const sectionId = refs.get(seat)?.sectionId ?? marked.sectionId;
      if (sectionId !== undefined) unmarked.add(sectionId);
    }
    // A locked hold cannot be changed: nothing that waits will be sent.
    if (hold.state === 'locked') queue.clear(held);
    publish({ hold });
    for (const sectionId of unmarked) rebuildTaken(sectionId);
    tell(hold);
    locate();
    clock();
  }

  /**
   * A hold as the service answered it, whatever its state. `active` and
   * `locked` hold their seats. Any other state is of a hold that has ended:
   * the buyer has none, and for one that was booked the seats are sold, so
   * they are shown as taken and never as free. `quiet`: the hold was read to
   * resume it, and nothing is said of one that was released. What waits to
   * be sent is left to the caller: a seat that was tapped meanwhile makes a
   * new hold, as a refused addition does after `HOLD_ENDED`.
   */
  function applyHold(hold: Hold, quiet: boolean, sentAt: number, steadyAt: number | undefined, wished = false): boolean {
    if (holdsSeats(hold.state)) {
      takeHold(hold, sentAt, steadyAt);
      return true;
    }
    const seats = hold.seats.length > 0 ? hold.seats.map((seat) => seat.seatId) : [...held];
    if (hold.state === 'booked') {
      notice = { key: 'hold.booked' };
    } else if (hold.state === 'lapsed') {
      ranOut = true;
      notice = { key: 'countdown.ended' };
    } else if (wished) {
      // The buyer gave it up, and it is given up: what was said of the answer that did not come no longer holds.
      notice = null;
    } else if (!quiet) {
      // Released, here or somewhere else: another window of the buyer, or whoever runs the sale.
      notice = codeMessage('HOLD_ENDED');
    }
    dropHold(quiet);
    if (hold.state === 'booked') mark(seats);
    clock();
    return false;
  }

  /**
   * For a split chart: finds the seats of the hold that are in sections the
   * buyer has not opened, for their flags and their level. The printed name
   * of the section says where to look first, and the seat's id decides: when
   * the name leads nowhere, the sections are read one by one. A section read
   * for this is not kept.
   */
  function locate(): void {
    const read = adapter.readChartSection;
    const map = state.map;
    if (whole || read === undefined || map === null || state.index === null || state.status !== 'ready') {
      settleLevel();
      return;
    }
    const missing = (): { seatId: string; section: string }[] =>
      (state.hold?.seats ?? []).filter((seat) => !refs.has(seat.seatId) && !heldInfo.has(seat.seatId) && !unlocatable.has(seat.seatId));
    if (searching || missing().length === 0) {
      settleLevel();
      return;
    }
    const mine = run;
    const job = (locating += 1);
    searching = true;
    const end = (): void => {
      searching = false;
      publish();
      settleLevel();
    };
    const scanned = new Set<string>();
    const sectionIds = [...places].filter(([, place]) => place.kind === 'section').map(([id]) => id);
    const step = (): void => {
      if (mine !== run || job !== locating) return;
      const wanted = missing();
      if (wanted.length === 0) {
        end();
        return;
      }
      const names = new Set(wanted.map((seat) => seat.section));
      const known = new Set([...heldInfo.values()].map((info) => info.sectionId));
      const open = (id: string): boolean => !scanned.has(id) && !noSection.has(id) && own(state.sections, id) === false;
      // Where the hold says the seat is; then where other seats of the hold were found; then every other section.
      const next =
        sectionIds.find((id) => open(id) && names.has(places.get(id)?.name ?? '')) ?? sectionIds.find((id) => open(id) && known.has(id)) ?? sectionIds.find(open);
      if (next === undefined) {
        // No section has them. They are not looked for again while the chart is the same.
        for (const seat of wanted) unlocatable.add(seat.seatId);
        end();
        return;
      }
      scanned.add(next);
      const levelId = places.get(next)?.levelId ?? '';
      void within(readDeadline, () => read.call(adapter, map, next)).then((result) => {
        if (mine !== run || job !== locating) return;
        const got = valueOf(result);
        const answer = got === undefined ? undefined : readSectionDocument(got.value, next, levelId);
        if (answer === undefined) {
          // Not now: the next answer of a hold, or the next poll, looks again. Anything else: the next section.
          if (verdictOf(got === undefined ? readRefusal(result).code : UNREADABLE) === 'later') end();
          else step();
          return;
        }
        for (const row of answer.section.rows) {
          for (const seat of row.seats) if (held.has(seat.id)) heldInfo.set(seat.id, { sectionId: next, levelId, flags: seat.flags });
        }
        step();
      });
    };
    step();
  }

  /** With a hold that was read to resume it, the level shown is the level of its first seat, unless the buyer chose one. */
  function settleLevel(): void {
    if (!levelFromHold) return;
    const first = state.hold?.seats[0]?.seatId;
    if (first === undefined) {
      levelFromHold = state.hold === null && sync !== undefined;
      return;
    }
    const levelId = refs.get(first)?.levelId ?? heldInfo.get(first)?.levelId;
    if (levelId === undefined) {
      // Not found yet; or never to be found, and then the level stays what it is.
      if (whole || unlocatable.has(first)) levelFromHold = false;
      return;
    }
    levelFromHold = false;
    if (!levelChosen) publish({ level: levelId });
  }

  /**
   * Those who wait for a release are answered once the store has finished with it: when the call is no longer in
   * flight and the state says so. Until then they are kept here.
   */
  const answeredWaiters: (() => void)[] = [];
  function resolveAll(waiters: (() => void)[]): void;
  function resolveAll(waiters: ((released: boolean) => void)[], released: boolean): void;
  function resolveAll(waiters: ((released: boolean) => void)[], released = false): void {
    for (const resolve of waiters.splice(0)) answeredWaiters.push(() => resolve(released));
  }
  const tellWaiters = (): void => {
    for (const resolve of answeredWaiters.splice(0)) resolve();
  };

  /**
   * Answers those who wait in `settle()`, once nothing is in flight, nothing
   * waits and no read is owed: with the hold as the service last answered
   * it. A hold that no answer of the service has confirmed since they began
   * to wait is read first. A read that is owed and cannot be had is a hold
   * that cannot be confirmed: they are refused, with the code that stood in
   * the way.
   */
  function settleUp(): void {
    if (settlers.length === 0 || flight !== undefined || waitTimer !== undefined || releaseAsked || otherAsked) return;
    if (sync !== undefined && sync.parked === false) return;
    if (sync === undefined && confirm && state.hold !== null) {
      // Asked for once. From here the read is owed, and what becomes of it is what they are answered with.
      confirm = false;
      owe(state.hold.holdId);
      pump();
      return;
    }
    const waiting = settlers.splice(0);
    const code = sync === undefined ? undefined : (sync.code ?? NETWORK);
    for (const waiter of waiting) {
      if (code === undefined) waiter.resolve(state.hold);
      else waiter.reject(new SettleError(code));
    }
  }

  /** The next hold call, when none is in flight and the store is not waiting. */
  function plan(): Op | null {
    outlived();
    if (otherAsked) {
      if (state.otherHold !== null) return { kind: 'release-other', holdId: state.otherHold.holdId };
      otherAsked = false;
      resolveAll(otherWaiters);
    }
    if (releaseAsked) {
      // The hold the store has, or the one it only knows by the id it was to read.
      const holdId = state.hold?.holdId ?? sync?.holdId ?? null;
      if (holdId !== null) return { kind: 'release-all', holdId };
      if (sync === undefined || sync.parked !== false) {
        // Nothing to release, as far as anybody knows; or a live hold that cannot be looked for, and then nobody can tell.
        releaseAsked = false;
        resolveAll(releaseWaiters, sync === undefined);
      }
      // Else the buyer's live hold is being looked for, and the release waits for that read.
    }
    if (sync !== undefined) {
      // A read that is owed holds back a new hold, which would take the place of a hold the buyer may have. It holds
      // back no change of the hold the store shows: a change carries the version it was shown at, and the service
      // answers it with the hold, or refuses it with HOLD_CHANGED or HOLD_ENDED, which say what a read would.
      if (state.hold !== null && state.hold.state !== 'locked') {
        const change = queue.next({ seats: held, places: heldPlaces });
        if (change !== null) return change;
      }
      if (sync.parked !== false) return null;
      if (sync.gated && state.status === 'loading' && settlers.length === 0) return null;
      return { kind: 'read', holdId: sync.holdId, quiet: sync.quiet, soft: sync.soft, atZero: sync.atZero, wished: sync.wished, single: sync.check || sync.soft || sync.fails > 0 };
    }
    if (state.hold?.state === 'locked') return null;
    return queue.next(state.hold === null ? null : { seats: held, places: heldPlaces });
  }

  /**
   * Whether a read that is owed and in flight gives way: to a change of the
   * hold the store shows, and to giving up a hold whose id the store has.
   */
  const givesWay = (): boolean => {
    if (waitTimer !== undefined) return false;
    if (releaseAsked) return (state.hold?.holdId ?? sync?.holdId ?? null) !== null;
    return state.hold !== null && state.hold.state !== 'locked' && !queue.idle();
  };

  function pump(): void {
    // The read stays owed. Its answer, should it come, is dropped: it was sent before what is sent now, so it is no
    // newer than what that is answered with.
    if (flight?.owed !== undefined && givesWay()) flight = undefined;
    if (flight === undefined && waitTimer === undefined) {
      const op = plan();
      if (op !== null) {
        const made: Flight = { op, key: '', sends: 0, refreshed: false, reread: false, unsure: false, seatsBefore: held.size, sentAt: deviceNow(), steadyAt: undefined };
        if (op.kind === 'read') made.owed = sync;
        if (op.kind === 'release' && state.hold !== null) {
          // A removal of the last this window knows of the hold. The hold is read first: where another window added
          // to it, these are removed at the version read, and nothing is released.
          made.op = { kind: 'read', holdId: state.hold.holdId, quiet: false, soft: false, atZero: false, wished: false, single: false };
          made.after = op.of.seats !== undefined ? { kind: 'remove', seats: op.of.seats } : { kind: 'remove-places', areaId: op.of.places.areaId, quantity: op.of.places.quantity };
        }
        flight = made;
        void fly(made, run);
      }
    }
    publish();
    if (flight === undefined) {
      tellWaiters();
      settleUp();
    }
  }

  async function fly(flying: Flight, mine: number): Promise<void> {
    for (;;) {
      const result = await send(flying);
      if (mine !== run || flight !== flying) return;
      const next = await answered(flying, result, mine);
      if (mine !== run || flight !== flying) return;
      if (next === 'done') break;
    }
    // Whatever the answer was, nothing stays in flight: a request that was neither carried out nor undone would be
    // sent again by the next look at the queue, and again after that.
    queue.settle('undone', held);
    flight = undefined;
    // And a read that was answered is no longer owed as it was: its answer took it, parked it or let it go. Were one
    // left as it was, it would be sent again at once, and the hold read as fast as the service answers. It waits
    // for a poll.
    if (flying.owed !== undefined && sync === flying.owed && sync.parked === false) {
      sync.parked = 'poll';
      sync.ticks = 0;
      sync.waitMs = pollMs();
    }
    pump();
  }

  /** Sends the call of a flight once. A write is handed its key and a signal, and is given up at its deadline. */
  function send(flying: Flight): Promise<unknown> {
    flying.sends += 1;
    holdSends += 1;
    // The countdown of whatever this is answered with runs from here.
    flying.sentAt = deviceNow();
    flying.steadyAt = steadyNow();
    const op = flying.op;
    const hold = state.hold;
    const write = (call: (options: CallOptions) => Promise<AdapterResult<unknown>>): Promise<unknown> => {
      const controller = typeof AbortController === 'function' ? new AbortController() : undefined;
      flying.controller = controller;
      if (flying.key === '') flying.key = makeKey();
      const callOptions: CallOptions = controller === undefined ? { idempotencyKey: flying.key } : { idempotencyKey: flying.key, signal: controller.signal };
      return within(writeDeadline, () => call(callOptions), () => controller?.abort());
    };
    switch (op.kind) {
      case 'read': {
        const holdId = op.holdId;
        const current = adapter.readCurrentHold;
        if (holdId !== null) return within(readDeadline, () => adapter.readHold(holdId));
        if (current === undefined) return Promise.resolve({ ok: true, value: null });
        if (!op.soft) return within(readDeadline, () => current.call(adapter));
        // A look that is only worth a try: a tap may wait behind it, so its deadline is a short one of its own. Its
        // answer may come later all the same, and is taken then where nothing was asked of the hold meanwhile.
        const sent = holdSends;
        const mine = run;
        return within(lookDeadline, () => {
          const answer = Promise.resolve(current.call(adapter));
          answer.then(
            (late) => lateLook(late, flying, sent, mine),
            () => undefined,
          );
          return answer;
        });
      }
      case 'create':
        return write((callOptions) => adapter.createHold(op.ask, callOptions));
      case 'release-other':
      case 'release-all':
        return write((callOptions) => adapter.releaseHold(op.holdId, callOptions));
      default:
    }
    // The rest are of the buyer's hold. A change is planned only for a hold there is, and nothing drops the hold
    // while a call is in flight; were there none all the same, the call is what a change of an ended hold is.
    if (hold === null) return Promise.resolve({ ok: false, code: 'HOLD_ENDED' });
    switch (op.kind) {
      case 'add':
        return write((callOptions) => adapter.changeHold(hold.holdId, { version: hold.version, add: op.ask }, callOptions));
      case 'remove':
        return write((callOptions) => adapter.changeHold(hold.holdId, { version: hold.version, remove: { seats: op.seats } }, callOptions));
      case 'remove-places':
        return write((callOptions) => adapter.changeHold(hold.holdId, { version: hold.version, remove: { places: { areaId: op.areaId, quantity: op.quantity } } }, callOptions));
      default:
        return write((callOptions) => adapter.releaseHold(hold.holdId, callOptions));
    }
  }

  /**
   * The answer of a look for the buyer's live hold, whenever it comes. One
   * that comes while the look is in flight is the flight's own business.
   * One that comes after the look was given up is taken where nothing was
   * asked of the hold meanwhile: no hold call was sent after the look. Then
   * there is no hold, none on its way, and no read owed, and the look's
   * answer is the newest word there is.
   */
  function lateLook(result: unknown, flying: Flight, sent: number, mine: number): void {
    if (mine !== run || flight === flying || holdSends !== sent) return;
    const got = valueOf(result);
    const hold = got === undefined || got.value === null ? undefined : readHoldDocument(got.value);
    if (hold === undefined || !holdsSeats(hold.state)) return;
    takeHold(hold, flying.sentAt, flying.steadyAt);
    pump();
  }

  /**
   * The flight came to nothing: what it asked is undone. `all` drops what
   * waits behind it too; `additions` drops the additions that wait and
   * leaves the removals; `this` leaves what waits to be sent. Those who wait
   * for a release are told that nothing was released.
   */
  function undo(flying: Flight, scope: 'this' | 'additions' | 'all'): void {
    const kind = flying.op.kind;
    if (kind === 'release-all') {
      releaseAsked = false;
      resolveAll(releaseWaiters, false);
    } else if (kind === 'release-other') {
      otherAsked = false;
      resolveAll(otherWaiters);
    } else {
      queue.settle('undone', held);
    }
    if (scope === 'all') queue.clear(held);
    else if (scope === 'additions') queue.clearAdditions(heldPlaces);
  }

  /** The hold the flight was about is no hold of the buyer's any more: nothing of it is sent, and a release of it is done. */
  function gone(flying: Flight): void {
    if (flying.op.kind === 'release-all') {
      releaseAsked = false;
      resolveAll(releaseWaiters, true);
    } else if (flying.op.kind !== 'release-other') {
      queue.settle('undone', held);
    }
    queue.clear(NO_SEATS);
  }

  /** A hold call was accepted: `value` is what the service answered. */
  function accepted(flying: Flight, value: unknown): 'again' | 'done' | Promise<'again' | 'done'> {
    const op = flying.op;
    if (op.kind === 'release-all' || op.kind === 'release-other' || op.kind === 'release') {
      const answer = readReleased(value);
      if (answer === undefined) return refused(flying, { code: UNREADABLE });
      if (op.kind === 'release-other') {
        otherAsked = false;
        // Released, or sold: either way it is no longer a hold to offer.
        if (answer.released || answer.state === 'booked') {
          otherBase = undefined;
          notice = answer.released ? null : { key: 'hold.booked' };
          publish({ otherHold: null });
        } else {
          notice = codeMessage(UNREADABLE);
        }
        resolveAll(otherWaiters);
        return 'done';
      }
      if (answer.released || answer.state === 'booked') {
        const seats = [...held];
        // What was tapped since the release was sent is the buyer's next choice, and stays to be sent.
        if (op.kind === 'release') queue.settle('done', NO_SEATS);
        releaseAsked = false;
        if (!answer.released) notice = { key: 'hold.booked' };
        dropHold(true);
        // Released: the seats are free. Booked: they are sold to the buyer, nothing was released, and they are not free.
        if (answer.released) freed(seats);
        else mark(seats);
        resolveAll(releaseWaiters, answer.released);
        clock();
        return 'done';
      }
      // Nothing was released, and the hold is in a state the picker does not know: it is read, to learn which.
      undo(flying, 'all');
      notice = codeMessage(UNREADABLE);
      if (state.hold !== null) owe(state.hold.holdId);
      return 'done';
    }

    if (op.kind === 'read' && op.holdId === null) {
      // The buyer's live hold, or null where there is none. A hold that has ended is none.
      const hold = value === null ? null : readHoldDocument(value);
      if (hold === undefined) return refused(flying, { code: UNREADABLE });
      sync = undefined;
      troubles.delete('hold');
      if (hold === null || !holdsSeats(hold.state)) unsure.clear();
      else takeHold(hold, flying.sentAt, flying.steadyAt);
      return 'done';
    }

    const hold = readHoldDocument(value);
    if (hold === undefined) return refused(flying, { code: UNREADABLE });
    // An answer about another hold than the one that was asked about is no answer to it.
    const asked = op.kind === 'read' ? op.holdId : op.kind === 'create' ? null : (state.hold?.holdId ?? null);
    if (asked !== null && hold.holdId !== asked) return refused(flying, { code: UNREADABLE });
    if (op.kind === 'read') {
      const atZero = op.atZero || sync?.atZero === true;
      sync = undefined;
      troubles.delete('hold');
      if (atZero && holdsSeats(hold.state) && remainingAt(clockBase(hold.expiresAt, hold.now, flying.sentAt, flying.steadyAt), deviceNow(), steadyNow()) === 0) {
        // Asked because the count was at zero, and answered with a hold that has no time left, counted from when
        // the read was sent: its time is up.
        expire();
        return 'done';
      }
      const lives = applyHold(hold, op.quiet, flying.sentAt, flying.steadyAt, op.wished);
      const after = flying.after;
      if (after === undefined) {
        // The hold that was to be resumed is gone. Another window may have made one since: it is looked for, once.
        if (!lives && op.quiet) owe(null, { quiet: true, soft: true });
        return 'done';
      }
      if (!lives || hold.state === 'locked') {
        queue.clear(held);
        if (hold.state === 'locked') notice = codeMessage('HOLD_LOCKED');
        return 'done';
      }
      return repeat(flying, after, hold);
    }
    if (op.kind === 'remove') freed(op.seats.filter((seat) => !hold.seats.some((kept) => kept.seatId === seat)));
    queue.settle('done', new Set(hold.seats.map((seat) => seat.seatId)));
    if (!applyHold(hold, false, flying.sentAt, flying.steadyAt)) queue.clear(NO_SEATS);
    return 'done';
  }

  /**
   * The hold was read before a change is made: after `HOLD_CHANGED`, or
   * before a removal that would be a release. The change is made at the
   * version that was read, as far as it is still to be made. A seat that is
   * in the hold already is not added again, and one that is gone is not
   * removed again: a change that was sent twice may have been carried out
   * the first time. A removal that leaves the hold with nothing is a
   * release, and one that leaves it with something is not.
   */
  function repeat(flying: Flight, change: QueueOp, hold: Hold): 'again' | 'done' {
    let next: QueueOp | undefined;
    const placesHeld = [...heldPlaces.values()].reduce((sum, quantity) => sum + quantity, 0);
    if (change.kind === 'add' && change.ask.seats !== undefined) {
      const seats = change.ask.seats.filter((seat) => !held.has(seat));
      if (seats.length > 0) next = { kind: 'add', ask: { seats } };
    } else if (change.kind === 'add' && change.ask.places !== undefined) {
      const { areaId } = change.ask.places;
      const wanted = queue.placesWanted(areaId);
      const more = wanted === undefined ? 0 : wanted - (heldPlaces.get(areaId) ?? 0);
      if (more > 0) next = { kind: 'add', ask: { places: { areaId, quantity: more } } };
    } else if (change.kind === 'add' && change.ask.bestAvailable !== undefined) {
      // Which seats a service chose cannot be known. When a send of this got no answer and the hold has grown by as
      // many seats as were asked for, it was carried out: asking again would double them.
      if (!(flying.unsure && hold.seats.length - flying.seatsBefore >= change.ask.bestAvailable.quantity)) next = change;
    } else if (change.kind === 'remove') {
      const seats = change.seats.filter((seat) => held.has(seat));
      if (seats.length > 0) next = held.size - seats.length + placesHeld > 0 ? { kind: 'remove', seats } : { kind: 'release', of: { seats } };
    } else if (change.kind === 'remove-places') {
      const wanted = queue.placesWanted(change.areaId) ?? 0;
      const fewer = (heldPlaces.get(change.areaId) ?? 0) - wanted;
      const places = { areaId: change.areaId, quantity: fewer };
      if (fewer > 0) next = held.size + placesHeld - fewer > 0 ? { kind: 'remove-places', ...places } : { kind: 'release', of: { places } };
    }
    flying.after = undefined;
    if (next === undefined) {
      queue.settle('done', held);
      return 'done';
    }
    // Another request than the one that was refused: it has a key of its own.
    flying.op = next;
    flying.key = '';
    flying.sends = 0;
    return 'again';
  }

  /** A hold call was refused, or its answer could not be read: what the table of codes says for the code. */
  function refused(flying: Flight, refusal: Refusal): 'again' | 'done' | Promise<'again' | 'done'> {
    const op = flying.op;
    const code = refusal.code;
    const action = actionFor(code);
    if (action !== 'wait') rateWaits = 0;
    const releasing = op.kind === 'release-all' || op.kind === 'release-other' || op.kind === 'release';
    /** The text for the code: its own, or the general one for a code the table does not have. */
    const said = codeMessage(action === 'unknown' ? UNREADABLE : code);

    /**
     * A read of the hold could not be had. It stays owed: nobody said the
     * hold is gone, so nobody acts as if it were. `poll`: it is asked for
     * again at a poll, with one send, after the polling interval, then after
     * twice that, and so on up to the slow read's own turn, and no sooner
     * than the refusal asks; `act`: when the buyer or the host next does
     * something. Three reads are let go instead: one that was only worth a
     * try, one of the buyer's live hold that got an answer nobody can use,
     * and one that was made because the count was at zero, where the hold is
     * dropped as the count says. The host is told once, through `onError`,
     * of a read that failed with a code that will not pass by itself.
     */
    const park = (how: 'poll' | 'act', text: PickerMessage = said): 'done' => {
      if (op.kind !== 'read') return 'done';
      if (op.atZero || sync?.atZero === true) {
        expire();
        return 'done';
      }
      if (op.soft || (op.holdId === null && verdictOf(code) !== 'later')) {
        // Let go: the picker goes on as one whose adapter cannot say what the live hold is, and what waits is sent.
        sync = undefined;
        troubles.delete('hold');
        return 'done';
      }
      // A change that needed this read is not made. And where the store shows no hold, nothing is sent in the place of
      // the one that cannot be read. The buyer is told. What waits to be sent of a hold that is shown stays, and is sent.
      if (flying.after !== undefined) {
        notice = text;
      } else if (state.hold === null && !queue.idle()) {
        notice = text;
        queue.clear(held);
      }
      if (sync === undefined) {
        sync = { holdId: op.holdId, quiet: op.quiet, soft: false, atZero: false, wished: op.wished, gated: false, parked: how, check: false, fails: 0, ticks: 0, waitMs: 0, reported: false };
      }
      sync.parked = how;
      sync.code = code;
      sync.text = text;
      sync.fails += 1;
      sync.ticks = 0;
      const most = Math.max(holdEveryMs, pollMs());
      sync.waitMs = Math.max(Math.min(pollMs() * 2 ** (sync.fails - 1), most), Math.min(refusal.retryAfterSec ?? 0, MAX_WAIT_SECONDS) * 1000);
      troubles.set('hold', text);
      const verdict = verdictOf(code);
      if (!sync.reported && (verdict === 'unknown' || verdict === 'unavailable')) {
        sync.reported = true;
        report(code);
      }
      return 'done';
    };

    switch (action) {
      case 'resend': {
        // An answer that did not come: nobody knows whether the call was carried out. SEATING_BUSY is a refusal: it was not.
        if (code === NETWORK) flying.unsure = true;
        // A check, a look that is only worth a try, and a try after one that failed are sent once.
        const delay = op.kind === 'read' && op.single ? undefined : RESEND_DELAYS_MS[flying.sends - 1];
        if (delay !== undefined) return pause(delay).then(() => 'again' as const);
        if (op.kind === 'read') return park('poll');
        undo(flying, 'all');
        notice = said;
        // After a write nobody knows the outcome of, the hold is read, so that the seats shown are the seats held.
        if (flying.unsure && op.kind !== 'release-other') {
          if (state.hold !== null) owe(state.hold.holdId, { wished: releasing });
          else unanswered(flying);
        }
        return 'done';
      }
      case 'refresh-session': {
        const refresh = adapter.refreshSession;
        if (refresh === undefined || flying.refreshed) {
          if (op.kind === 'read') return park('act');
          report(code);
          undo(flying, 'all');
          notice = said;
          return 'done';
        }
        // Once, and then the same call once more, with the same key. The renewed session is given the three sends
        // of any call: those that went before it were refused for the session, not for want of an answer.
        flying.refreshed = true;
        flying.sends = 0;
        return new Promise<void>((resolve) => {
          const timer = later(writeDeadline, resolve);
          const done = (): void => {
            cancel(timer);
            resolve();
          };
          try {
            Promise.resolve(refresh.call(adapter)).then(done, done);
          } catch {
            done();
          }
        }).then(() => 'again' as const);
      }
      case 'wait': {
        const seconds = refusal.retryAfterSec ?? pollSecondsOf(state.map?.pollSeconds);
        // A read does not make the buyer wait: it stays owed, and is asked for again no sooner than the service said.
        if (op.kind === 'read') return park('poll', { key: 'code.HOLD_RATE_LIMITED', vars: { seconds } });
        rateWaits += 1;
        if (rateWaits > RATE_WAITS) {
          rateWaits = 0;
          notice = { key: 'code.HOLD_RATE_LIMITED', vars: { seconds } };
          undo(flying, 'all');
          return 'done';
        }
        notice = { key: 'code.HOLD_RATE_LIMITED', vars: { seconds } };
        // Nothing is undone: what was asked waits, with whatever is tapped meanwhile, and is sent when the time is up.
        if (op.kind !== 'release-all' && op.kind !== 'release-other') queue.settle('again', held);
        // At least a second, so that a service that says 0 is not asked in a loop. At most an hour, whatever it says,
        // and never longer than the hold has left: a wait that outlives the hold serves nobody.
        const left = state.hold !== null && holdBase !== undefined ? Math.max(POLL_SECONDS.min, remainingAt(holdBase, deviceNow(), steadyNow())) : MAX_WAIT_SECONDS;
        waitTimer = later(Math.max(POLL_SECONDS.min, Math.min(seconds, left, MAX_WAIT_SECONDS)) * 1000, () => {
          waitTimer = undefined;
          if (notice?.key === 'code.HOLD_RATE_LIMITED') notice = null;
          pump();
        });
        return 'done';
      }
      case 'forget': {
        if (op.kind === 'release-other') {
          otherAsked = false;
          otherBase = undefined;
          publish({ otherHold: null });
          resolveAll(otherWaiters);
          return 'done';
        }
        if (op.kind === 'read' && op.holdId === null) {
          // The buyer has no live hold.
          sync = undefined;
          troubles.delete('hold');
          unsure.clear();
          return 'done';
        }
        // The service knows no such hold of this buyer. When the buyer was giving it up, or it was only being read to
        // resume it, there is nothing to say.
        const quiet = op.kind === 'read' && op.quiet;
        gone(flying);
        if (!(releasing || quiet)) notice = said;
        dropHold(quiet || releasing);
        if (quiet) owe(null, { quiet: true, soft: true });
        clock();
        return 'done';
      }
      case 'stop':
        if (op.kind === 'read') park('act');
        else undo(flying, 'all');
        // Said once: a store that has stopped asking stays stopped.
        if (!halted) halt(code);
        return 'done';
      default:
    }

    if (op.kind === 'read' && action === 'restart' && op.holdId !== null) {
      // A read is not refused with HOLD_ENDED. Where one is, it says what it says: the hold has ended.
      gone(flying);
      if (!op.quiet) notice = said;
      dropHold(op.quiet);
      clock();
      return 'done';
    }
    // What is left is nothing a read of a hold should meet: a fault of the service, a code of another call, a code
    // nobody knows, an answer that cannot be read. None of them says that the hold is gone. The read stays owed, the
    // buyer is told, and it is asked for again at the next poll, never sooner: a poll is no loop.
    if (op.kind === 'read') return park('poll');

    switch (action) {
      case 'mark-taken':
        // The seats it names are gone. Nothing is concluded of the others of the request: they are what the documents
        // say, and the section is read again.
        undo(flying, 'this');
        mark(refusal.seats ?? []);
        notice = said;
        return 'done';
      case 'view-only':
        notOnSaleAt = deviceNow();
        undo(flying, 'additions');
        notice = said;
        return 'done';
      case 'show-other-hold': {
        undo(flying, 'additions');
        notice = said;
        const { holdId, expiresAt, now } = refusal;
        // A countdown is shown from the service's two times, where they hold together, or not at all. It counts from
        // when the refused request was sent.
        if (holdId !== undefined && expiresAt !== undefined && now !== undefined && expiresAt - now > 0 && expiresAt - now <= MAX_HOLD_SECONDS) {
          otherBase = clockBase(expiresAt, now, flying.sentAt, flying.steadyAt);
          publish({ otherHold: { holdId, expiresAt, remainingSeconds: remainingAt(otherBase, deviceNow(), steadyNow()) } });
          clock();
        }
        return 'done';
      }
      case 'revert':
        if (refusal.max !== undefined) learnedMax = Math.min(learnedMax ?? Infinity, refusal.max);
        undo(flying, 'additions');
        publish();
        notice = { key: 'code.HOLD_LIMIT_REACHED', vars: { max: refusal.max ?? state.maxSeats } };
        return 'done';
      case 'freeze': {
        undo(flying, 'all');
        notice = said;
        const hold = state.hold;
        if (hold !== null) {
          // It is in payment. What the store has of it says so from now; one read gives its state and its expiry,
          // which a lock moves, so that the countdown does not end before the hold does.
          publish({ hold: hold.state === 'locked' ? hold : { ...hold, state: 'locked' } });
          tell(state.hold);
          owe(hold.holdId);
        }
        return 'done';
      }
      case 'restart':
        if (op.kind === 'add') {
          // The hold has ended. The refused addition is sent once as a new hold: a new call, with a key of its own.
          // Once: what is in flight from here is a new hold, and a new hold that is refused is not sent again.
          notice = said;
          dropHold();
          flying.op = { kind: 'create', ask: op.ask };
          flying.key = '';
          flying.sends = 0;
          return 'again';
        }
        // On a new hold, on the second in a row, and on a removal there is nothing to send again by itself: two
        // windows of one buyer would otherwise end each other's holds in turn. The buyer chooses again.
        gone(flying);
        notice = said;
        dropHold();
        // Where the adapter can say what the buyer's live hold is, the one another window made is read and taken.
        if (op.kind === 'create') owe(null, { soft: true });
        clock();
        return 'done';
      case 'reread-and-repeat': {
        const hold = state.hold;
        if (hold === null || releasing || op.kind === 'create') {
          undo(flying, 'all');
          notice = said;
          return 'done';
        }
        if (flying.reread) {
          // A second one in a row: only the message. The hold is read once more, and the change is not made again.
          undo(flying, 'all');
          notice = said;
          owe(hold.holdId);
          return 'done';
        }
        flying.reread = true;
        flying.after = op;
        flying.op = { kind: 'read', holdId: hold.holdId, quiet: false, soft: false, atZero: false, wished: false, single: false };
        flying.sends = 0;
        return 'again';
      }
      case 'reject':
      case 'fault':
        undo(flying, 'all');
        notice = said;
        report(code);
        return 'done';
      default:
        // `unavailable` on a hold call, and every code the table does not have: undone, said, and nothing more sent.
        undo(flying, 'all');
        notice = said;
        // An answer that could not be read may be the answer of a call that was carried out: the hold is read once,
        // and for a new hold, the buyer's live hold where the adapter can say what it is.
        if (code === UNREADABLE && op.kind !== 'release-other') {
          if (state.hold !== null) owe(state.hold.holdId, { wished: releasing });
          else unanswered(flying);
        }
        return 'done';
    }
  }

  async function answered(flying: Flight, result: unknown, mine: number): Promise<'again' | 'done'> {
    const got = valueOf(result);
    if (got !== undefined) rateWaits = 0;
    const outcome = await (got === undefined ? refused(flying, readRefusal(result)) : accepted(flying, got.value));
    if (mine !== run || flight !== flying) return 'done';
    // A read that stood in for a change, and failed: the change is undone with it.
    if (outcome === 'done' && flying.after !== undefined) {
      flying.after = undefined;
      queue.settle('undone', held);
      queue.clear(held);
    }
    return outcome;
  }

  // --- what the buyer does ------------------------------------------------------------------------------------------

  /**
   * Whether the buyer can choose now. A tap that is not sent says why: on a
   * hold that is in payment, and on a map whose seats cannot be chosen.
   */
  function choosing(): boolean {
    if (!started || state.status !== 'ready') return false;
    if (!state.selectable) {
      if (mode === 'select') {
        // Whatever was being said gives way to why nothing can be chosen: the refusal, or the text of the map's state.
        notice = notOnSaleAt !== undefined ? codeMessage('NOT_ON_SALE') : null;
        publish();
      }
      return false;
    }
    notice = null;
    if (state.hold?.state === 'locked') {
      notice = codeMessage('HOLD_LOCKED');
      publish();
      return false;
    }
    // A read of the hold that could not be had is tried again for the tap: before it, where the store shows no hold
    // and the tap would make one; after it, where the tap is a change of the hold that is shown.
    if (sync !== undefined) sync.parked = false;
    return true;
  }

  /** Whether a seat is sold in another category than what the buyer holds and has chosen, as far as the picker can tell. */
  function otherCategory(ref: SeatRef): boolean {
    const wanted = new Set<string>();
    for (const seat of state.hold?.seats ?? []) {
      wanted.add(seat.category);
      const known = refs.get(seat.seatId);
      // Where the service sells a seat as something the picker would not have guessed, its guesses are not to be
      // trusted, and the rule is left to the service.
      if (known !== undefined && soldAs(known) !== seat.category) return false;
    }
    for (const entry of state.hold?.places ?? []) wanted.add(entry.category);
    for (const seat of queue.wanted(held)) {
      const known = refs.get(seat);
      if (known !== undefined) wanted.add(soldAs(known));
    }
    return wanted.size > 0 && !wanted.has(soldAs(ref));
  }

  function toggleSeat(seatId: string): void {
    if (!choosing()) return;
    const ref = typeof seatId === 'string' ? refs.get(seatId) : undefined;
    // A seat the chart does not have, or of a section that is not loaded, is no seat to ask for.
    if (ref === undefined) {
      publish();
      return;
    }
    if (!queue.wants(seatId, held)) {
      // A seat that is shown as taken is not asked for, and the buyer is told. But a seat of a new hold that nobody
      // answered may be the buyer's own, held by a hold the picker cannot see: it is asked for, whatever the
      // documents say, and the service's answer decides.
      const perhapsMine = (unsure.get(seatId) ?? -Infinity) > deviceNow();
      const taken = !held.has(seatId) && !perhapsMine && (marks.has(seatId) || state.taken[ref.sectionId]?.has(seatId) === true);
      if (taken) {
        notice = codeMessage('SEAT_NOT_AVAILABLE');
        publish();
        return;
      }
      if (queue.count(held) + queue.bestCount() + 1 > state.maxSeats) {
        notice = { key: 'limit.max', vars: { max: state.maxSeats } };
        publish();
        return;
      }
      if (options.oneCategoryPerHold === true && otherCategory(ref)) {
        notice = { key: 'limit.category' };
        publish();
        return;
      }
    }
    queue.toggle(seatId, held);
    pump();
  }

  function requestBestAvailable(category: string, quantity: number): void {
    if (!choosing()) return;
    const map = state.map;
    if (map === null || typeof category !== 'string' || !own(map.categories, category) || !isWhole(quantity, 1)) {
      publish();
      return;
    }
    if (queue.count(held) + queue.bestCount() + quantity > state.maxSeats) {
      notice = { key: 'limit.max', vars: { max: state.maxSeats } };
      publish();
      return;
    }
    queue.askBest(category, quantity);
    pump();
  }

  function requestPlaces(area: string, quantity: number): void {
    if (!choosing()) return;
    if (typeof area !== 'string' || places.get(area)?.kind !== 'area' || !isWhole(quantity, 0)) {
      publish();
      return;
    }
    if (quantity > state.maxSeats) {
      notice = { key: 'limit.max', vars: { max: state.maxSeats } };
      publish();
      return;
    }
    // The number wanted in all: the queue sends the difference, and for the same number again it sends nothing.
    queue.setPlaces(area, quantity);
    pump();
  }

  function releaseHold(): Promise<boolean> {
    if (mode === 'view') return Promise.resolve(false);
    notice = null;
    // Everything that waits to be sent is dropped. A write in flight is let land, and what it made is released.
    queue.clearAdditions(NO_PLACES);
    if (state.hold === null && flight === undefined && sync === undefined) {
      // No hold, none on its way, and none that is still to be read: there is nothing to release.
      queue.clear(held);
      pump();
      return Promise.resolve(true);
    }
    releaseAsked = true;
    // Where the buyer's live hold is still being looked for, it is looked for at once.
    if (sync !== undefined && sync.holdId === null) sync.parked = false;
    const done = new Promise<boolean>((resolve) => {
      releaseWaiters.push(resolve);
    });
    // A release waits behind a write that is in flight, and behind a wait the service asked for, like any other call.
    pump();
    return done;
  }

  function releaseOtherHold(): Promise<void> {
    if (mode === 'view' || state.otherHold === null) return Promise.resolve();
    notice = null;
    otherAsked = true;
    const done = new Promise<void>((resolve) => {
      otherWaiters.push(resolve);
    });
    pump();
    return done;
  }

  function settle(): Promise<Hold | null> {
    if (mode === 'view') return Promise.resolve(null);
    return new Promise((resolve, reject) => {
      settlers.push({ resolve, reject });
      // A store that was never started has not read the hold it was to resume: it is read for this.
      if (!started && !resumed && state.hold === null && sync === undefined && isName(options.resumeHoldId)) {
        resumed = true;
        owe(options.resumeHoldId, { quiet: true, since: deviceNow() });
      }
      // The hold is handed on as the service has it now, not as it was when it was last heard of.
      confirm = state.hold !== null;
      // A read that could not be had is tried once more for this.
      if (sync !== undefined) sync.parked = false;
      pump();
    });
  }

  function openSection(sectionId: string): void {
    if (!started || state.status !== 'ready' || typeof sectionId !== 'string' || watches.has(sectionId)) return;
    const place = places.get(sectionId);
    // A standing area has no seats to show and no document of taken seats.
    if (place === undefined || place.kind === 'area') return;
    const watch: Watch = { track: track(), listed: undefined, seen: undefined, sentAt: -Infinity, again: false };
    watches.set(sectionId, watch);
    if (!whole && place.kind === 'section' && !own(state.sections, sectionId)) {
      if (noSection.has(sectionId)) {
        watches.delete(sectionId);
        return;
      }
      readSection(sectionId);
    }
    if (noDocument.has(sectionId)) {
      watch.listed = NO_SEATS;
      rebuildTaken(sectionId);
    } else {
      readTaken(sectionId, watch);
    }
  }

  function closeSection(sectionId: string): void {
    if (!watches.delete(sectionId)) return;
    sectionReads.delete(sectionId);
    const patch: Partial<PickerState> = {};
    if (own(state.taken, sectionId)) {
      const taken = record<ReadonlySet<string>>();
      for (const id of Object.keys(state.taken)) if (id !== sectionId) taken[id] = state.taken[id] ?? NO_SEATS;
      patch.taken = taken;
    }
    const section = state.sections[sectionId];
    if (!whole && section !== undefined) {
      // The seats of a split chart's section go with it. A seat of the hold keeps what the picker shows of it.
      for (const row of section.rows) {
        for (const seat of row.seats) {
          if (held.has(seat.id)) heldInfo.set(seat.id, { sectionId, levelId: refs.get(seat.id)?.levelId ?? '', flags: seat.flags });
          refs.delete(seat.id);
        }
      }
      const sections = record<Section | undefined>();
      for (const id of Object.keys(state.sections)) if (id !== sectionId) sections[id] = state.sections[id];
      patch.sections = sections;
    }
    publish(patch);
  }

  function start(): void {
    if (started) return;
    started = true;
    run += 1;
    halted = false;
    ticks = 0;
    mapTrack = track();
    availabilityTrack = track();
    availability = record();
    chartFlying = false;
    loadedHash = undefined;
    mapText = undefined;
    refs.clear();
    places.clear();
    watches.clear();
    sectionReads.clear();
    noDocument.clear();
    noSection.clear();
    marks.clear();
    forced.clear();
    heldInfo.clear();
    unlocatable.clear();
    troubles.clear();
    notice = null;
    why = null;
    notOnSaleAt = undefined;
    // A limit a refusal gave is the service's for the buyer then: a new run learns it again.
    learnedMax = undefined;
    levelChosen = false;
    rateWaits = 0;
    ticksSinceHold = 0;
    queue.clear(held);
    levelFromHold = false;
    locating += 1;
    searching = false;
    if (mode === 'select') {
      if (sync !== undefined) {
        // A read that was owed when the store was stopped is owed still.
        sync.parked = false;
        sync.gated = true;
        if (sync.text !== undefined) troubles.set('hold', sync.text);
      } else if (state.hold !== null) {
        // The hold the store had before it was stopped: read again, to learn what became of it meanwhile.
        owe(state.hold.holdId, { gated: true });
      } else if (!resumed && isName(options.resumeHoldId)) {
        resumed = true;
        levelFromHold = true;
        owe(options.resumeHoldId, { quiet: true, gated: true, since: deviceNow() });
      } else {
        // No hold to resume. Where the adapter can say what the buyer's live hold is, it is asked once: another
        // window, or this page before it was loaded again, may have made one, and the first tap here would end it.
        levelFromHold = adapter.readCurrentHold !== undefined;
        owe(null, { quiet: true, soft: true, gated: true });
      }
    }
    publish({ status: 'loading', map: null, index: null, levels: [], level: null, sections: record(), free: record(), taken: record() });
    clock();
    void load(run);
  }

  function stop(): void {
    // A store that is stopped may still have a release or a settling in flight, begun after it was stopped: a second
    // stop() gives that up.
    if (!started && flight === undefined && timers.size === 0) return;
    started = false;
    run += 1;
    // The write in flight is given up. Whether the service carried it out, nobody will read here: the hold is to be
    // read before it is trusted again.
    const given = flight;
    flight?.controller?.abort();
    flight = undefined;
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    pollTimer = undefined;
    clockTimer = undefined;
    waitTimer = undefined;
    seers.length = 0;
    queue.clear(held);
    releaseAsked = false;
    otherAsked = false;
    if (given !== undefined && given.op.kind !== 'read' && given.op.kind !== 'release-other') {
      if (state.hold !== null) owe(state.hold.holdId, { parked: 'act' });
      else unanswered(given);
    }
    if (sync !== undefined && sync.parked === false) sync.parked = 'act';
    publish();
    resolveAll(releaseWaiters, false);
    resolveAll(otherWaiters);
    tellWaiters();
    for (const waiter of settlers.splice(0)) waiter.reject(new SettleError(STOPPED));
  }

  function setVisible(next: boolean): void {
    const now = next !== false;
    if (now === visible) return;
    visible = now;
    if (!started) return;
    if (!visible) {
      cancel(pollTimer);
      pollTimer = undefined;
      return;
    }
    for (const resolve of seers.splice(0)) resolve();
    clock();
    // The hold may have ended or changed while nobody looked: it is read at once.
    if (state.hold !== null) owe(state.hold.holdId, { check: true });
    else if (sync !== undefined && sync.parked === 'poll') sync.parked = false;
    if (state.status === 'ready' && !halted) {
      // One read of each at once, and the interval begins again from now. The map too: the sale may have closed.
      readAvailabilityNow();
      readMapNow();
      checkSections();
      schedule();
    }
    pump();
  }

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    start,
    stop,
    settle,
    toggleSeat,
    requestBestAvailable,
    requestPlaces,
    releaseHold,
    releaseOtherHold,
    openSection,
    closeSection,
    setLevel: (levelId) => {
      if (!state.levels.some((level) => level.id === levelId)) return;
      levelChosen = true;
      publish({ level: levelId });
    },
    setVisible,
  };
}
