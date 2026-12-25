// What the modules of the store have in common and no host sees: the shapes
// of what is in flight and of what is owed, the texts for the codes, and a
// few small helpers. It owns no state: the state the modules share is the
// `Core` of `core.ts`. Nothing of this file is exported from the package.

import type { Row, Seat, Section, Table } from '../format/index';
import type { PickerMessage } from './api';
import { actionFor } from './codes';
import { NETWORK } from './documents';
import type { QueueOp } from './hold-queue';
import type { SectionSeen } from './polling';
import type { StringKey } from './strings';

/**
 * Reports what a host's callback or subscriber threw, and lets the store go
 * on: in a page, as a browser reports an exception of an event's listener, to
 * the console and the page's `error` event (`reportError`); elsewhere to the
 * console. Outside a page `reportError` may end the process (Deno's does,
 * where nothing prevents it), and Node has none. So nothing a host does wrong
 * is lost in silence, and nothing it does stops the store.
 */
export function reportThrown(error: unknown): void {
  try {
    if (typeof reportError === 'function' && typeof document === 'object' && document !== null) reportError(error);
    else if (typeof console === 'object' && console !== null) console.error(error);
  } catch {
    // A report that fails is not let stop the store either.
  }
}

/** The `code` of a `SettleError` when `stop()` was called while `settle()` waited. No service answers it. */
export const STOPPED = 'STOPPED';

/** What is said of one section of a split chart whose seats cannot be had for now: a trouble of its own, by its id. */
export const SECTION_TROUBLE = 'chart-section ';

export type Timer = ReturnType<typeof setTimeout>;

/** Where a seat is in the chart. */
export interface SeatRef {
  sectionId: string;
  levelId: string;
  place: Section | Table;
  row: Row | undefined;
  seat: Seat;
}

/** What is asked of one polled document, so that an older answer never overwrites a newer one. */
export interface Track {
  sent: number;
  applied: number;
  /** The number of the read that is in flight, or 0. */
  flying: number;
  /** Reads in a row that got no document. */
  fails: number;
}

/** An open section or table: what is known of its taken seats, and when it was last asked for. */
export interface Watch {
  track: Track;
  /** The taken seats its document listed, or `undefined` before the first one. */
  listed: ReadonlySet<string> | undefined;
  /**
   * Seats the buyer gave up, by an answer of the service, shown free though `listed` has them, each with the number of the
   * last document asked for then (`Track.sent`): until a document asked for after it, of a higher number, is answered.
   */
  freed: Map<string, number>;
  /**
   * What availability said of it when its document was last asked for; once a read of availability sent after that
   * document was answered is answered, with the document's own `v` in place of availability's, where it gave one
   * (`own`): the section is read again where availability gives another.
   */
  seen: SectionSeen | undefined;
  /** The `v` of the document last answered and the number of the last read of availability sent then, until `seen` takes it. */
  own: readonly [string, number] | undefined;
  /** This device's clock when its document was last asked for. */
  sentAt: number;
  /** A read is owed at the next poll: the last one failed in a way that is worth another, or a seat of it was given up since that one was asked for. */
  again: boolean;
}

/** A read of the hold: by its id, or, with `null`, of the buyer's live hold, whichever it is. */
export interface ReadOp {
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
export type Op = QueueOp | { kind: 'release-all'; holdId: string } | { kind: 'release-other'; holdId: string } | ReadOp;

/** A read of the hold that is owed. Until it is answered, nothing else is asked of the hold, and the store is not done. */
export interface Owed {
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
  /**
   * It confirms the hold for `settle()`, and nothing else rests on it: the
   * read `settle()` made for itself, or a check that was owed or under way
   * when `settle()` was called. `young`: when it was taken for that, the
   * service's last answer about the hold was young enough for the hold to be
   * handed over as it is, should this read get no answer. `old`: it was not.
   */
  confirm?: 'young' | 'old';
  /** How many tries of it failed. After the first, a try is one send. */
  fails: number;
  /** While it is parked for the polls: the polls since, and how long it waits before the next try, in milliseconds. */
  ticks: number;
  waitMs: number;
  /** The wait its refusal asked for, in milliseconds: until the polls since have come to that, a tap does not ask for it again. */
  holdOffMs?: number;
  /** The code that stood in the way the last time, and what the buyer is told of it. */
  code?: string;
  text?: PickerMessage;
  /** For the buyer's live hold: this device's clock from when no hold that was made before can be live. */
  until?: number;
  /** For a hold to resume: this device's clock when the store first had its id. A hold's time after it, no hold of that id can be live. */
  since?: number;
}

/** The one hold call in flight, with what was already tried for it. */
export interface Flight {
  op: Op;
  /** The idempotency key: the same for every send of one request. Made when the request is first sent; a read has none. */
  key: string;
  /** How many times this request was sent. */
  sends: number;
  refreshed: boolean;
  reread: boolean;
  /** A send of it got no answer: nobody knows whether it was carried out. */
  unsure: boolean;
  /** The buyer's live hold was looked for after `HOLD_ENDED` on this addition. It is looked for once. */
  looked?: boolean;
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

export const NO_ANSWER = Object.freeze({ ok: false, code: NETWORK });
export const NO_SEATS: ReadonlySet<string> = new Set<string>();
export const NO_PLACES: ReadonlyMap<string, number> = new Map<string, number>();
export const STATE_KEYS: Readonly<Record<string, StringKey>> = Object.freeze({
  paused_admissions: 'state.paused_admissions',
  paused_holds: 'state.paused_holds',
  paused_payments: 'state.paused_payments',
  closed: 'state.closed',
});
export const CODE_KEYS: Readonly<Record<string, StringKey>> = Object.freeze({
  SEAT_NOT_AVAILABLE: 'code.SEAT_NOT_AVAILABLE',
  NOT_ON_SALE: 'code.NOT_ON_SALE',
  HOLD_IN_PAYMENT: 'code.HOLD_IN_PAYMENT',
  HOLD_LIMIT_REACHED: 'code.HOLD_LIMIT_REACHED',
  COMPANION_NEEDS_WHEELCHAIR: 'code.COMPANION_NEEDS_WHEELCHAIR',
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

export const own = (object: object, key: string): boolean => Object.prototype.hasOwnProperty.call(object, key);
export const isName = (value: unknown): value is string => typeof value === 'string' && value !== '';
export const isWhole = (value: unknown, min: number): value is number => typeof value === 'number' && Number.isInteger(value) && value >= min;
export const sameList = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((item, index) => item === b[index]);

/** The text of a code: its own for a code of the table, the one general text for any other. */
export const codeMessage = (code: string): PickerMessage => ({ key: own(CODE_KEYS, code) ? (CODE_KEYS[code] ?? 'code.unknown') : 'code.unknown' });

/** Whether two values are the same as JSON would write them. */
export function sameJson(a: unknown, b: unknown): boolean {
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

/** A value as JSON would write it, or `undefined` for one it cannot write. */
export function jsonOf(value: unknown): string | undefined {
  try {
    return JSON.stringify(value);
  } catch {
    return undefined;
  }
}

/**
 * The value frozen, and every object and list in it, without a call for each level: a document may be nested deeper
 * than the stack goes. An object that throws as it is read or frozen is left as it is: JSON makes none.
 */
export function frozenAll<T>(value: T): T {
  const seen = new Set<object>();
  const left: unknown[] = [value];
  while (left.length > 0) {
    const item = left.pop();
    if (typeof item !== 'object' || item === null || seen.has(item)) continue;
    seen.add(item);
    try {
      for (const key of Object.keys(item)) left.push((item as Record<string, unknown>)[key]);
      Object.freeze(item);
    } catch {
      // Not a value JSON could have made, such as a proxy of the adapter's: what can be frozen of it is.
    }
  }
  return value;
}

/** The value of an answer that says it is one, or `undefined` for a refusal and for what is neither. */
export function valueOf(result: unknown): { value: unknown } | undefined {
  try {
    if (typeof result !== 'object' || result === null || (result as { ok?: unknown }).ok !== true) return undefined;
    return { value: (result as { value?: unknown }).value };
  } catch {
    return undefined;
  }
}

/** What a read that got no document is to the store. */
export type Verdict =
  /** There is no such document. */
  | 'unavailable'
  /** The service refuses this page: nothing more is asked. */
  | 'stop'
  /** Worth another read later: the last document is kept. */
  | 'later'
  /** Nothing the store knows what to do about: the last document is kept, and it is not asked for in a hurry. */
  | 'unknown';

export function verdictOf(code: string): Verdict {
  const action = actionFor(code);
  if (action === 'unavailable') return 'unavailable';
  if (action === 'stop') return 'stop';
  if (action === 'resend' || action === 'fault' || action === 'wait') return 'later';
  return 'unknown';
}
