// The adapter: everything a picker asks of a seating service, it asks through
// a `SeatingAdapter` that the host application supplies. The picker makes no
// network call of its own.
//
// The document types are the shapes on the wire, field for field, so that an
// adapter is a request and a check of its status, and renames nothing.
// `docs/adapter.md` is what the writer of an adapter works from: it says what
// each field is, and what an adapter must do.

import type { Chart, ChartIndex, SectionDocument } from '../format/index';

/** The states of a map that this release knows. */
export type MapState = 'on_sale' | 'paused_admissions' | 'paused_holds' | 'paused_payments' | 'closed';

/** The map of one event: its state, which chart it is sold on, the categories it is sold in, and its rules. */
export interface MapDocument {
  /** One of `MapState`. A later release may add a value, so any string is taken. */
  state: MapState | string;
  /** The SHA-256 of the bytes of the chart file, in lower-case hexadecimal. */
  chartHash: string;
  /** A path, from `/`, on the origin the map was read from. */
  chartPath: string;
  /** The categories the seller sells the event in, by id. They may differ from the categories of the chart. */
  categories: Record<string, { priceRef: string }>;
  /**
   * `accessibleSeats` says whether the seats a chart flags `wheelchair` and
   * `companion` are kept for the buyers who need them (`reserved`) or sold
   * like any seat (`released`). Left out, it is `reserved`. A later release
   * may add a value, so any string is taken, and a value the picker does not
   * know is read as `reserved`.
   */
  rules: { holdSeconds: number; maxSeatsPerOrder: number; accessibleSeats?: 'reserved' | 'released' | string };
  pollSeconds?: number;
  /** Reserved: a service may leave it out, and the picker never requires it. */
  chartIndexPath?: string;
  /** Reserved: a service may leave it out, and the picker never requires it. */
  overlay?: { sections?: Record<string, string>; seats?: Record<string, string> };
}

/** For each section, table and standing area, by id: how many places are free in each of the seller's categories. */
export interface AvailabilityDocument {
  sections: Record<string, { free: Record<string, number>; v?: string }>;
}

/** The ids of the seats of one section that are taken. */
export interface SectionTakenDocument {
  taken: string[];
  v?: string;
}

/**
 * A seat of a hold. `seatId` is the seat's id in the chart; `section`, `row`
 * and `seat` are the texts a ticket prints, to be shown as they are.
 */
export interface HeldSeat {
  seatId: string;
  /** The name of the seat's section, or of its table. */
  section: string;
  /** The label of the seat's row. Left out for a seat at a table. */
  row?: string;
  /** The label of the seat. */
  seat: string;
  /** The category the seller sells the seat in, which may differ from the one the chart gives it. */
  category: string;
}

/** Places of a hold in one standing area. `areaId` is the area's id in the chart. */
export interface HeldPlaces {
  areaId: string;
  /** The name of the area, as a ticket prints it. */
  area: string;
  /** The category the seller sells the places in. */
  category: string;
  quantity: number;
}

export interface Hold {
  holdId: string;
  /**
   * `active` or `locked` while the hold holds its seats. A hold that is read
   * after it ended has another value (`released`, `lapsed` or `booked`), and
   * nothing of it can be changed. Any string is taken.
   */
  state: 'active' | 'locked' | string;
  /** A whole number from 0 up: a new hold has version 0. A change to the hold names the version it changes. */
  version: number;
  /** When the hold ends, in epoch seconds. */
  expiresAt: number;
  /** The clock of the service when it answered, in epoch seconds. */
  now: number;
  seats: HeldSeat[];
  /** Left out when the hold has no places. */
  places?: HeldPlaces[];
}

// The three unions below each allow exactly one of their keys. A key marked
// `?: never` is never sent: it is there so that a value with two of the keys
// does not type-check, which a plain union of object types lets through.
// Tell the members apart with `request.seats !== undefined`: `in` does not
// narrow them.

/**
 * What a new hold asks for: exactly one of seats, places in a standing area,
 * or the best seats of one of the seller's categories. A request for the
 * best seats is never given a seat flagged `wheelchair` or `companion` while
 * the map's `rules.accessibleSeats` is `reserved`, unless it asks for them:
 * `accessible.wheelchair` is how many of the `quantity` are to be wheelchair
 * spaces, a whole number from 1 to `quantity`.
 */
export type CreateHoldRequest =
  | { seats: string[]; places?: never; bestAvailable?: never }
  | { places: { areaId: string; quantity: number }; seats?: never; bestAvailable?: never }
  | { bestAvailable: { category: string; quantity: number; accessible?: { wheelchair: number } }; seats?: never; places?: never };

/**
 * A change to a hold, at the version the picker last read: exactly one of an
 * `add`, which asks what a new hold may ask, or a `remove` of exactly one of
 * seats or places.
 */
export type ChangeHoldRequest =
  | { version: number; add: CreateHoldRequest; remove?: never }
  | {
      version: number;
      remove: { seats: string[]; places?: never } | { places: { areaId: string; quantity: number }; seats?: never };
      add?: never;
    };

/** What the picker hands to every call that writes. */
export interface CallOptions {
  /** Sent unchanged as the header `Idempotency-Key`. A resend carries the same one. */
  idempotencyKey: string;
  signal?: AbortSignal;
}

/**
 * The answer of every call: the document, or a refusal with its code and the
 * fields that came beside it. An adapter never throws. `area`, beside a
 * refusal, is the id of a standing area, where `area` in a hold is its name.
 */
export type AdapterResult<T> =
  | { ok: true; value: T }
  | {
      ok: false;
      code: string;
      seats?: string[];
      area?: string;
      holdId?: string;
      expiresAt?: number;
      now?: number;
      max?: number;
      version?: number;
      retryAfterSec?: number;
    };

export interface SeatingAdapter {
  readMap(): Promise<AdapterResult<MapDocument>>;
  /** The chart the map names. The index, only when the map names one with `chartIndexPath`. */
  readChart(map: MapDocument): Promise<AdapterResult<Chart | ChartIndex>>;
  /** One section of a chart that was answered as an index. */
  readChartSection?(map: MapDocument, sectionId: string): Promise<AdapterResult<SectionDocument>>;
  readAvailability(): Promise<AdapterResult<AvailabilityDocument>>;
  readSectionTaken(sectionId: string): Promise<AdapterResult<SectionTakenDocument>>;
  createHold(request: CreateHoldRequest, options: CallOptions): Promise<AdapterResult<Hold>>;
  changeHold(holdId: string, request: ChangeHoldRequest, options: CallOptions): Promise<AdapterResult<Hold>>;
  releaseHold(holdId: string, options: CallOptions): Promise<AdapterResult<{ released: boolean; state?: string }>>;
  readHold(holdId: string): Promise<AdapterResult<Hold>>;
  /**
   * The buyer's live hold for this event, `active` or `locked`, or `null`
   * when the buyer has none. It makes nothing and changes nothing. An adapter
   * whose service cannot answer it leaves it out.
   */
  readCurrentHold?(): Promise<AdapterResult<Hold | null>>;
  /** Asks the host application for a new session. An adapter whose host has none to give leaves it out. */
  refreshSession?(): Promise<void>;
}
