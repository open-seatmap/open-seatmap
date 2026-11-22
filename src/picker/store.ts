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
import { remainingAt, untilNextSecond, type ClockBase } from './countdown';
import {
  NETWORK,
  UNREADABLE,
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
/** The longest the store waits after `HOLD_RATE_LIMITED`, in seconds, whatever `retryAfterSec` says. */
export const MAX_WAIT_SECONDS = 3600;

export interface PickerOptions {
  adapter: SeatingAdapter;
  /** The host's texts. The store shows none: it names a text by its key, in `PickerState.message`. */
  strings?: Partial<PickerStrings>;
  /** The host's colours. The store reads `categoryColors` of it and nothing else. */
  theme?: Partial<PickerTheme>;
  /** `view` shows the map and makes no hold call of any kind. Default `select`. */
  mode?: 'select' | 'view';
  initialView?: 'list' | 'map';
  /** The most seats the buyer may choose. The map's `rules.maxSeatsPerOrder` applies as well, and the smaller wins. */
  maxSeats?: number;
  /** Whether a tap on a seat of another category than the hold's is not sent. The service has the rule; this spares the call. */
  oneCategoryPerHold?: boolean;
  /** What each of the seller's categories is called and what it costs, by category id, as the host resolved them. */
  categoryText?: Record<string, { name?: string; price?: string }>;
  /** The id of a hold the buyer had before the page was loaded again. It is read once the chart is loaded. */
  resumeHoldId?: string;
  /** The clock of this device, in milliseconds. Default `Date.now`. It is read for the time that passed, and for nothing else. */
  now?: () => number;
  /** Makes the idempotency key of a write. Default `newIdempotencyKey`. */
  newIdempotencyKey?: () => string;
  /** How long a read may take, in milliseconds. Default `READ_DEADLINE_MS`. */
  readDeadlineMs?: number;
  /** How long a write may take, in milliseconds. Default `WRITE_DEADLINE_MS`. */
  writeDeadlineMs?: number;
  /** Called with the hold whenever the service answers one, and with `null` when the buyer no longer has a hold. */
  onHoldChange?(hold: Hold | null): void;
  /** Called for what a buyer cannot mend: a session that cannot be renewed, a request the service calls malformed, a refused origin, a fault of the service. */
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
  /** Whether a hold call is in flight or waits to be sent. */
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
  /** Ends the polling, every timer and everything that waits to be sent. It releases nothing: a purchase goes on with the hold. */
  stop(): void;
  /** A tap on a seat: chosen becomes not chosen, and the other way round. */
  toggleSeat(seatId: string): void;
  /** Asks the service for the best free seats of one of the seller's categories, in addition to what is held. */
  requestBestAvailable(category: string, quantity: number): void;
  /** Sets how many places of a standing area the buyer wants: the number wanted in all, 0 for none. */
  requestPlaces(area: string, quantity: number): void;
  /** Gives up the hold. Resolves when the service has answered, or could not be reached; it is never rejected. */
  releaseHold(): Promise<void>;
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

/** What the store sends: a write of the queue, a release the buyer asked for, or a read of the hold. */
type Op = QueueOp | { kind: 'release-all' } | { kind: 'release-other'; holdId: string } | { kind: 'read'; holdId: string; quiet: boolean };

/** The one hold call in flight, with what was already tried for it. */
interface Flight {
  op: Op;
  /** The idempotency key: the same for every send of one request. */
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
  controller?: AbortController;
}

const NO_ANSWER = Object.freeze({ ok: false, code: NETWORK });
/** What a removal is answered with when the hold it was of has ended meanwhile: there is nothing left to remove. */
const NOTHING_LEFT = Object.freeze({ ok: false, code: 'HOLD_ENDED' });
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
 * The store never throws at its host and never rejects: an adapter that
 * throws is answered as an answer that did not come, and a callback or a
 * subscriber of the host that throws is not let stop it.
 */
export function createPickerStore(options: PickerOptions): PickerStore {
  const adapter = options.adapter;
  const mode: 'select' | 'view' = options.mode === 'view' ? 'view' : 'select';
  const duration = (value: unknown, otherwise: number): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : otherwise);
  const readDeadline = duration(options.readDeadlineMs, READ_DEADLINE_MS);
  const writeDeadline = duration(options.writeDeadlineMs, WRITE_DEADLINE_MS);
  const optionMax = isWhole(options.maxSeats, 1) ? options.maxSeats : undefined;

  /** This device's clock, in milliseconds. */
  const deviceNow = (): number => {
    try {
      const value: unknown = options.now === undefined ? Date.now() : options.now();
      return typeof value === 'number' && Number.isFinite(value) ? value : Date.now();
    } catch {
      return Date.now();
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
  /** Seats a hold call's answer said are gone, with this device's clock at the answer. */
  const marks = new Map<string, number>();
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
  /** A hold to read before anything else is asked of it. `parked`: the read failed, and is tried again at a poll or a tap. */
  let sync: { holdId: string; quiet: boolean; parked: boolean } | undefined;
  let resumed = false;
  let releaseAsked = false;
  let otherAsked = false;
  const releaseWaiters: (() => void)[] = [];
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

  function tell(hold: Hold | null): void {
    if (told === hold) return;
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
    next.busy = flight !== undefined || waitTimer !== undefined || releaseAsked || otherAsked || !queue.idle();

    const now = deviceNow();
    next.remainingSeconds = next.hold !== null && holdBase !== undefined ? remainingAt(holdBase, now) : ranOut ? 0 : null;
    if (next.otherHold !== null && otherBase !== undefined) {
      const left = remainingAt(otherBase, now);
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

    // One text at a time: the answer to what the buyer did; a document that cannot be read; the hint; why seats
    // cannot be chosen.
    let message: PickerMessage | null = notice ?? troubles.values().next().value ?? null;
    if (message === null && next.stranded.length > 0) message = { key: 'hint.stranded' };
    if (message === null && next.status === 'unavailable') message = why;
    if (message === null && next.status === 'ready' && mode === 'select' && map !== null && map.state !== 'on_sale') {
      message = { key: own(STATE_KEYS, map.state) ? (STATE_KEYS[map.state] ?? 'status.viewOnly') : 'status.viewOnly' };
    }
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
    troubles.clear();
    queue.clear(held);
    publish({ status: 'unavailable' });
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
    for (const document of model.sections ?? []) {
      sections[document.section.id] = document.section;
      addRefs(document.section, document.levelId);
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
        const document = got === undefined ? undefined : readSectionDocument(got.value, id, place.levelId);
        if (document !== undefined) {
          sectionReads.delete(id);
          addRefs(document.section, document.levelId);
          const sections = record<Section | undefined>();
          Object.assign(sections, state.sections);
          sections[id] = document.section;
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
   * before this one came. A read that takes longer than the deadline no
   * longer stands in the way of the next one.
   */
  function ask(tracked: Track, call: () => Promise<AdapterResult<unknown>>, apply: (result: unknown, sentAt: number) => void): void {
    if (tracked.flying !== 0) return;
    const number = (tracked.sent += 1);
    const mine = run;
    const sentAt = deviceNow();
    tracked.flying = number;
    const free = later(readDeadline, () => {
      if (tracked.flying === number) tracked.flying = 0;
    });
    const arrived = (result: unknown): void => {
      cancel(free);
      if (tracked.flying === number) tracked.flying = 0;
      if (mine !== run || number < tracked.applied) return;
      tracked.applied = number;
      apply(result, sentAt);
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
      const document = got === undefined ? undefined : readAvailabilityDocument(got.value);
      if (document === undefined) {
        pollFailed('availability', availabilityTrack, got === undefined ? readRefusal(result).code : UNREADABLE);
        return;
      }
      availabilityTrack.fails = 0;
      troubles.delete('availability');
      applyAvailability(document.sections);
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
      const document = got === undefined ? undefined : readMapDocument(got.value);
      if (document === undefined) {
        pollFailed('map', mapTrack, got === undefined ? readRefusal(result).code : UNREADABLE);
        return;
      }
      mapTrack.fails = 0;
      troubles.delete('map');
      applyMap(document, sentAt);
    });
  }

  function applyMap(document: MapDocument, sentAt: number): void {
    // After NOT_ON_SALE the map is believed again once it was read pollSeconds after the refusal: one read sooner
    // may be the document the refusal contradicted.
    if (notOnSaleAt !== undefined && sentAt >= notOnSaleAt + pollMs()) {
      notOnSaleAt = undefined;
      if (notice?.key === 'code.NOT_ON_SALE') notice = null;
    }
    const map = state.map !== null && sameJson(state.map, document) ? state.map : document;
    publish({ map });
    if (state.status === 'ready' && map.chartHash !== loadedHash) reloadChart(map);
  }

  const entryOf = (id: string): SectionSeen | undefined => (own(availability, id) ? availability[id] : undefined);

  /** The taken seats of a section as the picker shows them: what its document listed, and the seats a refusal named. */
  function rebuildTaken(id: string): void {
    const watch = watches.get(id);
    if (watch === undefined) return;
    const set = new Set(watch.listed);
    for (const seat of marks.keys()) if (refs.get(seat)?.sectionId === id) set.add(seat);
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
      const document = got === undefined ? undefined : readSectionTakenDocument(got.value);
      if (document === undefined) {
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
      watch.listed = new Set(document.taken);
      // A seat a refusal named stays marked until a document that was asked for pollSeconds after the refusal: an
      // earlier one may be older than the refusal, and show the seat free.
      for (const [seat, at] of marks) if (sentAt >= at + pollMs() && refs.get(seat)?.sectionId === id) marks.delete(seat);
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
    // A hold that could not be read is asked for again, and so are the flags of seats that could not be found.
    if (sync?.parked === true) {
      sync.parked = false;
      pump();
    }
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
      await pause(retryDelay(tries));
      if (mine !== run) return;
    }
  }

  // --- the hold -----------------------------------------------------------------------------------------------------

  /** The countdowns: works out what is left, ends what has run out, and sets the timer for the next second. */
  function clock(): void {
    cancel(clockTimer);
    clockTimer = undefined;
    const now = deviceNow();
    if (state.hold !== null && holdBase !== undefined && remainingAt(holdBase, now) === 0) {
      // The hold's time ran out. It is dropped here; nothing is released, because there is nothing left to release.
      ranOut = true;
      sync = undefined;
      queue.clear(NO_SEATS);
      notice = { key: 'countdown.ended' };
      dropHold();
    }
    if (state.otherHold !== null && otherBase !== undefined && remainingAt(otherBase, now) === 0) {
      otherBase = undefined;
      publish({ otherHold: null });
    }
    publish();
    if (!started) return;
    const waits: number[] = [];
    if (state.hold !== null && holdBase !== undefined) waits.push(untilNextSecond(holdBase, now));
    if (state.otherHold !== null && otherBase !== undefined) waits.push(untilNextSecond(otherBase, now));
    if (waits.length > 0) clockTimer = later(Math.min(...waits), clock);
  }

  /** The buyer has no hold any more. `gone`: the host is told so though the store had none, of a hold it asked to be read. */
  function dropHold(gone = false): void {
    holdBase = undefined;
    held = NO_SEATS;
    heldPlaces = NO_PLACES;
    heldInfo.clear();
    locating += 1;
    searching = false;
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
      marks.set(seat, now);
      const sectionId = refs.get(seat)?.sectionId;
      if (sectionId === undefined) continue;
      forced.set(sectionId, now + pollMs());
      touched.add(sectionId);
    }
    for (const sectionId of touched) rebuildTaken(sectionId);
  }

  /** Seats the buyer gave up, by an answer of the service: free at once, though the document read before lists them. */
  function freed(seats: Iterable<string>): void {
    const touched = new Set<string>();
    for (const seat of seats) {
      const sectionId = refs.get(seat)?.sectionId;
      const watch = sectionId === undefined ? undefined : watches.get(sectionId);
      if (sectionId === undefined || watch?.listed === undefined || !watch.listed.has(seat)) continue;
      const listed = new Set(watch.listed);
      listed.delete(seat);
      watch.listed = listed;
      touched.add(sectionId);
    }
    for (const sectionId of touched) rebuildTaken(sectionId);
  }

  /** A hold the service answered, which holds its seats: it is the buyer's hold from now. */
  function takeHold(hold: Hold): void {
    holdBase = { expiresAt: hold.expiresAt, serverNow: hold.now, readAt: deviceNow() };
    ranOut = false;
    held = new Set(hold.seats.map((seat) => seat.seatId));
    heldPlaces = new Map((hold.places ?? []).map((entry) => [entry.areaId, entry.quantity]));
    for (const seat of [...heldInfo.keys()]) if (!held.has(seat)) heldInfo.delete(seat);
    // A seat the buyer came to hold is theirs, and no longer marked as gone.
    const unmarked = new Set<string>();
    for (const seat of held) {
      if (!marks.delete(seat)) continue;
      const sectionId = refs.get(seat)?.sectionId;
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
   * they are shown as taken and never as free.
   */
  function applyHold(hold: Hold, quiet: boolean): boolean {
    if (hold.state === 'active' || hold.state === 'locked') {
      takeHold(hold);
      return true;
    }
    const seats = hold.seats.length > 0 ? hold.seats.map((seat) => seat.seatId) : [...held];
    sync = undefined;
    queue.clear(NO_SEATS);
    if (hold.state === 'booked') notice = { key: 'hold.booked' };
    else if (hold.state === 'lapsed') notice = { key: 'countdown.ended' };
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
        const document = got === undefined ? undefined : readSectionDocument(got.value, next, levelId);
        if (document === undefined) {
          // Not now: the next answer of a hold, or the next poll, looks again. Anything else: the next section.
          if (verdictOf(got === undefined ? readRefusal(result).code : UNREADABLE) === 'later') end();
          else step();
          return;
        }
        for (const row of document.section.rows) {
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
  const resolveAll = (waiters: (() => void)[]): void => {
    answeredWaiters.push(...waiters.splice(0));
  };
  const tellWaiters = (): void => {
    for (const resolve of answeredWaiters.splice(0)) resolve();
  };

  /** The next hold call, when none is in flight and the store is not waiting. */
  function plan(): Op | null {
    if (otherAsked) {
      if (state.otherHold !== null) return { kind: 'release-other', holdId: state.otherHold.holdId };
      otherAsked = false;
      resolveAll(otherWaiters);
    }
    if (releaseAsked) {
      if (state.hold !== null) return { kind: 'release-all' };
      releaseAsked = false;
      resolveAll(releaseWaiters);
    }
    if (sync !== undefined) {
      // The hold is read before anything else is asked of it. Until it can be, nothing is: a new hold made meanwhile
      // would take the place of the one the buyer has.
      if (sync.parked || state.status !== 'ready') return null;
      return { kind: 'read', holdId: sync.holdId, quiet: sync.quiet };
    }
    if (state.hold?.state === 'locked') return null;
    return queue.next(state.hold === null ? null : { seats: held, places: heldPlaces });
  }

  function pump(): void {
    if (flight === undefined && waitTimer === undefined) {
      const op = plan();
      if (op !== null) {
        flight = { op, key: makeKey(), sends: 0, refreshed: false, reread: false, unsure: false, seatsBefore: held.size };
        void fly(flight, run);
      }
    }
    publish();
    if (flight === undefined) tellWaiters();
  }

  async function fly(flying: Flight, mine: number): Promise<void> {
    for (;;) {
      const result = await send(flying);
      if (mine !== run || flight !== flying) return;
      if (result === NOTHING_LEFT) {
        queue.settle('undone', held);
        break;
      }
      const next = await answered(flying, result, mine);
      if (mine !== run || flight !== flying) return;
      if (next === 'done') break;
    }
    // Whatever the answer was, nothing stays in flight: a request that was neither carried out nor undone would be
    // sent again by the next look at the queue, and again after that.
    queue.settle('undone', held);
    flight = undefined;
    pump();
  }

  /** Sends the call of a flight once. A write is handed its key and a signal, and is given up at its deadline. */
  function send(flying: Flight): Promise<unknown> {
    flying.sends += 1;
    const op = flying.op;
    const hold = state.hold;
    const write = (call: (options: CallOptions) => Promise<AdapterResult<unknown>>): Promise<unknown> => {
      const controller = typeof AbortController === 'function' ? new AbortController() : undefined;
      flying.controller = controller;
      const callOptions: CallOptions = controller === undefined ? { idempotencyKey: flying.key } : { idempotencyKey: flying.key, signal: controller.signal };
      return within(writeDeadline, () => call(callOptions), () => controller?.abort());
    };
    switch (op.kind) {
      case 'read':
        return within(readDeadline, () => adapter.readHold(op.holdId));
      case 'create':
        return write((callOptions) => adapter.createHold(op.ask, callOptions));
      case 'release-other':
        return write((callOptions) => adapter.releaseHold(op.holdId, callOptions));
      default:
    }
    // The rest are of the buyer's hold, whose time may have run out while the call waited to be sent again. An
    // addition is then what HOLD_ENDED says of one, and is sent as a new hold. A release has nothing to release. A
    // removal has nothing to remove, and says nothing: the buyer was told that the time ran out.
    if (hold === null) {
      if (op.kind === 'add') return Promise.resolve({ ok: false, code: 'HOLD_ENDED' });
      return Promise.resolve(op.kind === 'remove' || op.kind === 'remove-places' ? NOTHING_LEFT : { ok: true, value: { released: true } });
    }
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
   * The flight came to nothing: what it asked is undone. `all` drops what
   * waits behind it too; `additions` drops the additions that wait and
   * leaves the removals; `this` leaves what waits to be sent.
   */
  function undo(flying: Flight, scope: 'this' | 'additions' | 'all'): void {
    const kind = flying.op.kind;
    if (kind === 'release-all') {
      releaseAsked = false;
      resolveAll(releaseWaiters);
    } else if (kind === 'release-other') {
      otherAsked = false;
      resolveAll(otherWaiters);
    } else {
      queue.settle('undone', held);
    }
    if (scope === 'all') queue.clear(held);
    else if (scope === 'additions') queue.clearAdditions(heldPlaces);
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
        sync = undefined;
        if (!answer.released) notice = { key: 'hold.booked' };
        dropHold();
        // Released: the seats are free. Booked: they are sold to the buyer, nothing was released, and they are not free.
        if (answer.released) freed(seats);
        else mark(seats);
        resolveAll(releaseWaiters);
        clock();
        return 'done';
      }
      // Nothing was released, and the hold is in a state the picker does not know: it is read, to learn which.
      undo(flying, 'all');
      notice = codeMessage(UNREADABLE);
      if (state.hold !== null) sync = { holdId: state.hold.holdId, quiet: false, parked: false };
      return 'done';
    }

    const hold = readHoldDocument(value);
    if (hold === undefined) return refused(flying, { code: UNREADABLE });
    if (op.kind === 'read') {
      sync = undefined;
      troubles.delete('hold');
      const lives = applyHold(hold, op.quiet);
      const after = flying.after;
      if (after === undefined) return 'done';
      if (!lives || hold.state === 'locked') {
        queue.clear(held);
        if (hold.state === 'locked') notice = codeMessage('HOLD_LOCKED');
        return 'done';
      }
      return repeat(flying, after, hold);
    }
    if (op.kind === 'remove') freed(op.seats.filter((seat) => !hold.seats.some((kept) => kept.seatId === seat)));
    queue.settle('done', new Set(hold.seats.map((seat) => seat.seatId)));
    if (!applyHold(hold, false)) queue.clear(NO_SEATS);
    return 'done';
  }

  /**
   * After `HOLD_CHANGED` the hold was read: the change is made once more, at
   * the version that was read, as far as it is still to be made. A seat that
   * is in the hold already is not added again, and one that is gone is not
   * removed again: a change that was sent twice may have been carried out
   * the first time.
   */
  function repeat(flying: Flight, change: QueueOp, hold: Hold): 'again' | 'done' {
    let next: QueueOp | undefined;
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
      // A removal that would now leave the hold empty is a release.
      if (seats.length > 0) next = held.size - seats.length + [...heldPlaces.values()].reduce((sum, quantity) => sum + quantity, 0) > 0 ? { kind: 'remove', seats } : { kind: 'release' };
    } else if (change.kind === 'remove-places') {
      const wanted = queue.placesWanted(change.areaId) ?? 0;
      const fewer = (heldPlaces.get(change.areaId) ?? 0) - wanted;
      if (fewer > 0) next = held.size + [...heldPlaces.values()].reduce((sum, quantity) => sum + quantity, 0) - fewer > 0 ? { kind: 'remove-places', areaId: change.areaId, quantity: fewer } : { kind: 'release' };
    }
    flying.after = undefined;
    if (next === undefined) {
      queue.settle('done', held);
      return 'done';
    }
    // Another request than the one that was refused: it has a key of its own.
    flying.op = next;
    flying.key = makeKey();
    flying.sends = 0;
    return 'again';
  }

  /** A hold call was refused, or its answer could not be read: what the table of codes says for the code. */
  function refused(flying: Flight, refusal: Refusal): 'again' | 'done' | Promise<'again' | 'done'> {
    const op = flying.op;
    const code = refusal.code;
    const action = actionFor(code);
    if (action !== 'wait') rateWaits = 0;
    const reading = op.kind === 'read';
    const releasing = op.kind === 'release-all' || op.kind === 'release-other' || op.kind === 'release';
    /** The hold the call was about cannot be read now: it is asked for again at a poll, or when the buyer taps. */
    const park = (): void => {
      if (op.kind !== 'read') return;
      sync = { holdId: op.holdId, quiet: op.quiet, parked: true };
      troubles.set('hold', codeMessage(code));
    };

    switch (action) {
      case 'resend': {
        // An answer that did not come: nobody knows whether the call was carried out. SEATING_BUSY is a refusal: it was not.
        if (code === NETWORK) flying.unsure = true;
        const delay = RESEND_DELAYS_MS[flying.sends - 1];
        if (delay !== undefined) return pause(delay).then(() => 'again' as const);
        undo(flying, 'all');
        if (reading) park();
        else notice = codeMessage(code);
        // After a write nobody knows the outcome of, the hold is read, so that the seats shown are the seats held.
        if (!reading && flying.unsure && state.hold !== null && op.kind !== 'release-other') sync = { holdId: state.hold.holdId, quiet: false, parked: false };
        return 'done';
      }
      case 'refresh-session': {
        const refresh = adapter.refreshSession;
        if (refresh === undefined || flying.refreshed) {
          undo(flying, 'all');
          if (reading) sync = undefined;
          notice = codeMessage(code);
          report(code);
          return 'done';
        }
        // Once, and then the same call once more, with the same key.
        flying.refreshed = true;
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
        rateWaits += 1;
        const seconds = refusal.retryAfterSec ?? pollSecondsOf(state.map?.pollSeconds);
        notice = { key: 'code.HOLD_RATE_LIMITED', vars: { seconds } };
        if (rateWaits > RATE_WAITS) {
          rateWaits = 0;
          undo(flying, 'all');
          if (reading) park();
          return 'done';
        }
        // Nothing is undone: what was asked waits, with whatever is tapped meanwhile, and is sent when the time is up.
        if (op.kind === 'read') sync = { holdId: op.holdId, quiet: op.quiet, parked: false };
        else if (op.kind !== 'release-all' && op.kind !== 'release-other') queue.settle('again', held);
        // At least a second, so that a service that says 0 is not asked in a loop; at most an hour, whatever it says.
        waitTimer = later(Math.max(POLL_SECONDS.min, Math.min(seconds, MAX_WAIT_SECONDS)) * 1000, () => {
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
        // The service knows no such hold of this buyer. When the buyer was giving it up, or it was only being read to
        // resume it, there is nothing to say.
        undo(flying, 'all');
        sync = undefined;
        queue.clear(NO_SEATS);
        if (!(releasing || (op.kind === 'read' && op.quiet))) notice = codeMessage(code);
        dropHold(op.kind === 'read' && op.quiet);
        clock();
        return 'done';
      }
      case 'stop':
        undo(flying, 'all');
        if (reading) sync = undefined;
        halt(code);
        return 'done';
      default:
    }

    if (reading) {
      // What is left is nothing a read of a hold should meet. A fault of the service is worth another read later;
      // anything else is given up, so that the store never asks in a loop.
      queue.clear(held);
      if (action === 'fault') {
        park();
      } else {
        sync = undefined;
        if (!op.quiet) notice = codeMessage(action === 'unknown' ? UNREADABLE : code);
      }
      return 'done';
    }

    switch (action) {
      case 'mark-taken':
        // The seats it names are gone. Nothing is concluded of the others of the request: they are what the documents
        // say, and the section is read again.
        undo(flying, 'this');
        mark(refusal.seats ?? []);
        notice = codeMessage(code);
        return 'done';
      case 'view-only':
        notOnSaleAt = deviceNow();
        undo(flying, 'additions');
        notice = codeMessage(code);
        return 'done';
      case 'show-other-hold': {
        undo(flying, 'additions');
        notice = codeMessage(code);
        const { holdId, expiresAt, now } = refusal;
        // A countdown is shown from the service's two times, or not at all.
        if (holdId !== undefined && expiresAt !== undefined && now !== undefined) {
          otherBase = { expiresAt, serverNow: now, readAt: deviceNow() };
          publish({ otherHold: { holdId, expiresAt, remainingSeconds: remainingAt(otherBase, deviceNow()) } });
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
        notice = codeMessage(code);
        const hold = state.hold;
        if (hold !== null) {
          // It is in payment. What the store has of it says so from now; one read gives its state and its expiry,
          // which a lock moves, so that the countdown does not end before the hold does.
          publish({ hold: hold.state === 'locked' ? hold : { ...hold, state: 'locked' } });
          tell(state.hold);
          sync = { holdId: hold.holdId, quiet: false, parked: false };
        }
        return 'done';
      }
      case 'restart':
        if (op.kind === 'add') {
          // The hold has ended. The refused addition is sent once as a new hold: a new call, with a key of its own.
          // Once: what is in flight from here is a new hold, and a new hold that is refused is not sent again.
          notice = codeMessage(code);
          dropHold();
          flying.op = { kind: 'create', ask: op.ask };
          flying.key = makeKey();
          flying.sends = 0;
          return 'again';
        }
        // On a new hold, on the second in a row, and on a removal there is nothing to send again by itself: two
        // windows of one buyer would otherwise end each other's holds in turn. The buyer chooses again.
        undo(flying, 'all');
        queue.clear(NO_SEATS);
        notice = codeMessage(code);
        dropHold();
        clock();
        return 'done';
      case 'reread-and-repeat': {
        const hold = state.hold;
        if (hold === null || releasing || op.kind === 'create') {
          undo(flying, 'all');
          notice = codeMessage(code);
          return 'done';
        }
        if (flying.reread) {
          // A second one in a row: only the message. The hold is read once more, and the change is not made again.
          undo(flying, 'all');
          notice = codeMessage(code);
          sync = { holdId: hold.holdId, quiet: false, parked: false };
          return 'done';
        }
        flying.reread = true;
        flying.after = op;
        flying.op = { kind: 'read', holdId: hold.holdId, quiet: false };
        flying.sends = 0;
        return 'again';
      }
      case 'reject':
      case 'fault':
        undo(flying, 'all');
        notice = codeMessage(code);
        report(code);
        return 'done';
      default:
        // `unavailable` on a hold call, and every code the table does not have: undone, said, and nothing more sent.
        undo(flying, 'all');
        notice = codeMessage(action === 'unknown' ? UNREADABLE : code);
        // An answer that could not be read may be the answer of a call that was carried out: the hold is read once.
        if (code === UNREADABLE && state.hold !== null && op.kind !== 'release-other') sync = { holdId: state.hold.holdId, quiet: false, parked: false };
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

  /** Whether the buyer can choose now. A tap on a hold that is in payment says why it does nothing. */
  function choosing(): boolean {
    if (!started || state.status !== 'ready' || !state.selectable) return false;
    notice = null;
    if (state.hold?.state === 'locked') {
      notice = codeMessage('HOLD_LOCKED');
      publish();
      return false;
    }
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
      // A seat that is shown as taken is not asked for.
      const gone = !held.has(seatId) && (marks.has(seatId) || state.taken[ref.sectionId]?.has(seatId) === true);
      if (gone) {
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

  function releaseHold(): Promise<void> {
    if (mode === 'view') return Promise.resolve();
    notice = null;
    // Everything that waits to be sent is dropped. A write in flight is let land, and what it made is released.
    const creating = flight !== undefined && (flight.op.kind === 'create' || flight.op.kind === 'add');
    queue.clearAdditions(NO_PLACES);
    if (state.hold === null && !creating) {
      queue.clear(held);
      pump();
      return Promise.resolve();
    }
    releaseAsked = true;
    const done = new Promise<void>((resolve) => {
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
    levelChosen = false;
    rateWaits = 0;
    queue.clear(held);
    sync = undefined;
    levelFromHold = false;
    locating += 1;
    searching = false;
    if (mode === 'select') {
      if (state.hold !== null) {
        // The hold the store had before it was stopped: read again, to learn what became of it meanwhile.
        sync = { holdId: state.hold.holdId, quiet: false, parked: false };
      } else if (!resumed && isName(options.resumeHoldId)) {
        resumed = true;
        levelFromHold = true;
        sync = { holdId: options.resumeHoldId, quiet: true, parked: false };
      }
    }
    publish({ status: 'loading', map: null, index: null, levels: [], level: null, sections: record(), free: record(), taken: record() });
    clock();
    void load(run);
  }

  function stop(): void {
    if (!started) return;
    started = false;
    run += 1;
    // The write in flight is given up. Whether the service carried it out, nobody will read here.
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
    publish();
    resolveAll(releaseWaiters);
    resolveAll(otherWaiters);
    tellWaiters();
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
    if (state.status !== 'ready' || halted) return;
    // One read at once, and the interval begins again from now.
    readAvailabilityNow();
    checkSections();
    schedule();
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
