// The store's public face: the numbers a host may want to know, the options
// it hands over, the state it reads and the methods it calls. Nothing here
// does anything: what the store does is in `store.ts` and the modules it
// wires together. `store.ts` hands on every name of this file, so that an
// import from `./store` finds them where they were.

import type { ChartIndex, SeatFlag, Section } from '../format/index';
import type { Hold, MapDocument, SeatingAdapter } from './adapter';
import type { MarkColours } from './canvas/marks';
import type { Caption } from './canvas/renderer';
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
/**
 * The oldest the service's last answer about a hold may be, in seconds, for
 * `settle()` to hand that hold over when the read that confirms it gets no
 * answer; or `holdPollSeconds`, where that is less.
 */
export const HAND_OVER_MAX_AGE_SECONDS = 60;

/**
 * What `settle()` is rejected with when the hold cannot be confirmed. `code`
 * is the code of the answer that stood in the way: `NETWORK` where no answer
 * came; `STOPPED` where `stop()` was called while it waited. The other
 * fields are what the store knows of the hold, for a host that chooses to go
 * on to a payment step that checks the hold itself.
 */
export class SettleError extends Error {
  readonly code: string;
  /**
   * The hold as the service last answered it, or `null` where the store has
   * none. It is what could not be confirmed, handed over so that a host can
   * choose for itself: its payment step checks a hold with the service
   * whatever the picker says.
   */
  readonly hold: Hold | null;
  /** How long ago the service gave that answer, in milliseconds, by this device's count; `null` where there is no hold. */
  readonly ageMs: number | null;
  /**
   * Whether, when this error was made, a read of the hold was owed that
   * something rests on: a change whose answer was lost or was not in, a
   * hold to resume that was never read. The service may then hold what
   * `hold` does not show. `false`: what stood in the way was only a check,
   * the read `settle()` made for itself or a routine one, and `hold` is the
   * service's last word.
   */
  readonly readOwed: boolean;

  constructor(code: string, known: { hold?: Hold | null; ageMs?: number | null; readOwed?: boolean } = {}) {
    super(`the hold could not be confirmed by the service (${code})`);
    this.name = 'SettleError';
    this.code = code;
    this.hold = known.hold ?? null;
    this.ageMs = known.ageMs ?? null;
    this.readOwed = known.readOwed === true;
  }
}

/**
 * A request a host is asked about before anything of it is sent: a tap that
 * would add a seat flagged `wheelchair` or `companion` while the map keeps
 * those seats reserved, or a request for the best seats with wheelchair
 * spaces. `flags` are the chart's flags of the seat, as they are, and `rule`
 * is `PickerState.accessibleSeats` when the host is asked: `reserved` for
 * every seat this version asks about.
 */
export type AccessibleRequest =
  | { kind: 'seat'; seatId: string; flags: readonly SeatFlag[]; rule: 'reserved' | 'released' }
  | { kind: 'bestAvailable'; category: string; quantity: number; wheelchair: number };

/**
 * A view of a picker: the map, the 3D view of the venue, the list. A picker
 * has the map and the list where the page has a 2D context, and the list
 * alone where it has none; the 3D view only where it is given one.
 */
export type PickerView = 'map' | 'venue3d' | 'list';

export interface PickerOptions {
  adapter: SeatingAdapter;
  /** The host's texts. The store shows none: it names a text by its key, in `PickerState.message`. */
  strings?: Partial<PickerStrings>;
  /** The host's colours. The store reads `categoryColors` of it and nothing else. */
  theme?: Partial<PickerTheme>;
  /** `view` shows the map and makes no hold call of any kind. Default `select`. */
  mode?: 'select' | 'view';
  /**
   * Which of its views a picker shows first. `createPicker` shows the view
   * named, where it has it, and else the map, where the page has a 2D
   * context; the list alone where it has none. Read once. The store does not
   * read it.
   */
  initialView?: PickerView;
  /**
   * Who draws the cart. `toolkit`, the default: each view draws the toolkit's
   * cart and the line of the hold in its foot. `host`: neither is drawn, in
   * any view, for a host that draws its own from the state (`cartOffers`
   * says when it offers what); the foot, its question, its notices and its
   * status region stay, and say what they say with the toolkit's cart. Read
   * once. The store does not read it.
   */
  cart?: 'toolkit' | 'host';
  /**
   * Whether a tap of a finger or a pen on a seat, where the map draws seats
   * 44 CSS pixels apart or more, focuses the seat (`PickerState.focused`)
   * rather than choosing it: the host shows the seat, and chooses it with a
   * control of its own. Below 44 pixels such a tap only zooms in, whatever
   * this says. It changes nothing of a click of a mouse. Read once.
   * Default `false`. The store does not read it.
   */
  touchPreview?: boolean;
  /**
   * Whether the map's key lists each category after the marks, with its
   * colour, its name and its price. `false` leaves the categories out, for a
   * host that draws its own key of them. Read once. Default `true`. The
   * store does not read it.
   */
  legendCategories?: boolean;
  /** The most seats and places together the buyer may choose. The map's `rules.maxSeatsPerOrder` applies as well, and the smaller wins. */
  maxSeats?: number;
  /** Whether a tap on a seat of another category than the hold's is not sent. The service has the rule; this spares the call. */
  oneCategoryPerHold?: boolean;
  /**
   * A question of the host's own before an accessible seat is held. It is
   * asked before a tap that would add a seat flagged `wheelchair` or
   * `companion`, only while the map keeps those seats `reserved` and after
   * the buyer's yes to `confirmation`; and before a request for the best
   * seats with wheelchair spaces, under both rules. Until it answers,
   * `PickerState.awaitingHost` is the request, and nothing of it is sent. On
   * exactly `true` the request is made again with every check, and the host
   * is not asked again until `stop()`. Any other answer, a throw or a
   * rejection sends nothing. A later act of the buyer, `settle()` and
   * `stop()` take its place: an answer that comes after them does nothing.
   */
  confirmAccessibleRequest?(request: AccessibleRequest): boolean | Promise<boolean>;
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
  /**
   * Makes the idempotency key of a write: 1 to 255 printable ASCII characters
   * other than the space, `!` to `~`. A key of any other shape is not sent:
   * the store sends one of its own, and reports a `TypeError` once. Default
   * `newIdempotencyKey`.
   */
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
  /**
   * Called with the view a picker shows, each time it shows another: by a
   * press of the switch, by `showView`, or by a 3D view that failed while it
   * was shown, which shows the map. Not for the view it shows first, and
   * never for the view it shows already. The store does not read it.
   */
  onViewChange?(view: PickerView): void;
  /**
   * The 3D view of the venue, for `createPicker`: a loader of the module
   * `open-seatmap/venue3d` (an `import()` of it, say), and the tier it is
   * drawn at, where the host chooses it (`probeVenueTier`). With it, on a
   * device that can draw it, the picker has a third view, between the map
   * and the list, and loads the module when it is first needed: the 3D
   * view shown, or a panel given (`setVenuePanel`). Read once. The store
   * does not read it.
   */
  venue3d?: { load(): Promise<Venue3dModule>; tier?: 'full' | 'lite' };
  /**
   * Called with what the 3D view is doing: `none` once, when the picker is
   * made, where it has no 3D view; `loading` when its module is first
   * asked for; `ready` once its first frame is drawn; `failed`, with the
   * code, once, when it can no longer be shown. The store does not read it.
   */
  onVenueStatus?(status: VenueStatus, code?: VenueFailureCode): void;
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

/**
 * The colours the venue's 3D view draws with, as the page resolved them: a
 * colour a canvas reads, never a `var()`. `chairs` is the colour of the
 * chairs of each category, by its id, and `chairDefault` that of a category
 * it has none for; `yours` is the buyer's seats'; `marks` are the colours of
 * the marks it shows over the seats, as the map draws them.
 */
export interface VenueColours {
  chairs: Record<string, string>;
  chairDefault: string;
  yours: string;
  marks: MarkColours;
}

export type { Caption };

/** Where the 3D view is shown: the whole of a large frame, a panel beside the map, or a phone's frame. Each has its own pose of the whole venue. */
export type CameraPreset = 'desktop' | 'panel' | 'phone';

/** How far the host's own controls reach in over each edge of the 3D view, in CSS pixels: the whole venue is fitted inside what they leave. */
export interface VenueInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/**
 * Every word the 3D view shows, in the host's language: the view holds none
 * of its own. `caption` is a place's caption (`null` for none), `stage` the
 * stage's name from the chart's label of it (`undefined` where it has none),
 * `yours` the word over each of the buyer's seats, `row` a row's letter by
 * the row's id, and `tooltip` what is said of the seat under a mouse.
 */
export interface VenueWords {
  caption(placeId: string): Caption | null;
  stage(label: string | undefined): string;
  yours: string;
  row(rowId: string): string;
  tooltip(seatId: string): string;
}

/** Why the 3D view is not shown: its module could not be loaded, its context was lost, the device is too slow for it, or its scene could not be built. */
export type VenueFailureCode = 'LOAD_FAILED' | 'WEBGL_CONTEXT_LOST' | 'TOO_SLOW' | 'BUILD_FAILED';

/** What a picker's 3D view is doing (`onVenueStatus`): there is none, its module is loading, its first frame is drawn, or it failed. */
export type VenueStatus = 'none' | 'loading' | 'ready' | 'failed';

/** What `mountVenueView` is handed besides its element and its store. */
export interface VenueViewOptions {
  tier: 'full' | 'lite';
  colours: VenueColours;
  words: VenueWords;
  reducedMotion(): boolean;
  /** A tap or a click on a seat, while picking is on and the whole venue is shown: by what pointer, and how far apart the seats are drawn there, in CSS pixels. */
  onSeatTap(seatId: string, pointerType: string, pitchPx: number): void;
  /** The seat under a mouse, or none: at most once a frame. */
  onSeatHover(seatId: string | null): void;
  /** A tap on a standing area, at any pitch. */
  onAreaTap(areaId: string): void;
  /** A tap or a click on no seat and no standing area, while picking is on and the whole venue is shown: by what pointer. */
  onGroundTap(pointerType: string): void;
  /** The camera's mode, and whether the buyer has moved it from its fitted pose of the whole venue. */
  onCamera(camera: { mode: 'overview' | 'seat'; moved: boolean }): void;
  /** Once, when the view can no longer be shown. */
  onFailure(code: Exclude<VenueFailureCode, 'LOAD_FAILED'>): void;
  /** Once, after the first frame is drawn. */
  onReady(): void;
}

/** The 3D view of a venue, as `mountVenueView` answers it. */
export interface VenueView {
  /** The canvas and its layer of labels, which the host puts where it shows the view. */
  readonly element: HTMLElement;
  /** Draws the seats as the store's state says, with the seats of the hold in `held`. */
  update(state: PickerState, held: ReadonlySet<string>): void;
  /** The pose of the whole venue, whether a tap picks a seat, and the host's insets. */
  setPlacement(placement: { preset: CameraPreset; picking: boolean; insets: VenueInsets }): void;
  /** Flies to the whole venue, or to the view from a seat. */
  show(mode: 'overview' | 'seat', seatId?: string): void;
  /** One step in (1) or out (-1). */
  zoom(direction: 1 | -1): void;
  /** Flies back to the fitted pose of the whole venue. */
  refit(): void;
  /** Zooms in about a seat until the seats there are drawn `pitchPx` apart. */
  zoomToPitch(seatId: string, pitchPx: number): void;
  /** Where a seat is drawn, in CSS pixels from the element's top left corner; `null` where it is off the screen. */
  project(seatId: string): { x: number; y: number } | null;
  /**
   * What the view shows and draws now, for a host's tests and its measures: the draw calls and triangles are its last
   * frame's picture's, what that frame drew into the full tier's shadow maps left out.
   */
  inspect(): { mode: 'overview' | 'seat'; fovDeg: number; yaw: number; pitch: number; frames: number; drawCalls: number; triangles: number; tier: 'full' | 'lite' };
  /** `false`: draws nothing and keeps everything. */
  setActive(active: boolean): void;
  /** Measures the element again. */
  resize(): void;
  /** Frees everything it made, then the renderer and its context. */
  dispose(): void;
}

/**
 * What `open-seatmap/venue3d` exports, as a host's loader hands it over. A picker hands `mountVenueView` only the two
 * calls of its store that the view makes, `openSection` and `closeSection`, in a frozen object.
 */
export interface Venue3dModule {
  mountVenueView(element: HTMLElement, store: Pick<PickerStore, 'openSection' | 'closeSection'>, options: VenueViewOptions): VenueView;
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
  /**
   * The seat a view shows with the focus, by id, or `null`: one a host or a
   * tap of the map's focused (`focusSeat`), a taken seat among them. The
   * store sets it always; it is left out only of a state a host made itself,
   * where it reads as `null`.
   */
  focused?: string | null;
  /**
   * The seller's category a view brings forward, by id, or `null`: the views
   * draw the others fainter (`setHighlight`). The store sets it always; it is
   * left out only of a state a host made itself, where it reads as `null`.
   */
  highlight?: string | null;
  /**
   * Whether the best-available form of the view shown is open: the map's
   * popover, or the list's row of Best available seats, expanded. For a
   * host's own button that opens it (`openBestAvailable`), whose
   * `aria-expanded` says so. The store sets it always, `false` at first; it
   * is left out only of a state a host made itself, where it reads as
   * `false`.
   */
  bestAvailableOpen?: boolean;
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
  /**
   * Free seats the selection would leave on their own. A hint: nothing is
   * refused for it. While `accessibleSeats` is `reserved`, a companion seat
   * with no wheelchair space of its row or table wanted is not one of them:
   * a tap on it would be refused.
   */
  stranded: string[];
  /** The most seats and places together the buyer may choose, as far as the store knows: a place in a standing area counts as a seat. */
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
  /**
   * For each seat of the hold, by seat id: the id of the section or table it
   * is in, by the store's own lookup in the chart, never by the printed name
   * the hold carries. A seat of a section that is not loaded has an entry
   * once the store has found it; a seat no section has, none. A picker opens
   * that section to show or to remove the seat.
   */
  holdSections: Record<string, string>;
  /**
   * The rule of the event for the seats its chart flags `wheelchair` and
   * `companion`, as the map last read says it. `released` only for a map
   * that says exactly that: a map that says nothing of it, or a word the
   * store does not know, is `reserved`, and so is the time before a map is
   * read. While `reserved` a wheelchair space is asked about before it is
   * sent, and a companion seat is taken only with a wheelchair space of its
   * row or table.
   */
  accessibleSeats: 'reserved' | 'released';
  /**
   * A question the buyer has still to answer, or `null`. `wheelchair`: the
   * buyer tapped the wheelchair space `seatId`, and nothing was sent. A
   * picker says what the space is for and offers two answers,
   * `acceptConfirmation()` and `declineConfirmation()`. Whatever else the
   * buyer does about the hold takes the question away.
   */
  confirmation: { kind: 'wheelchair'; seatId: string } | null;
  /** The request the host was asked about and has not answered, or `null`. Nothing of it is sent until it answers `true`. */
  awaitingHost: AccessibleRequest | null;
  /**
   * Only while `status` is `unavailable` after `NOT_FOUND` on the map, the
   * chart or availability: the store reads them again by itself, and `at` is
   * when, by this device's clock (the host's `now`, else `Date.now()`), in
   * milliseconds. Once that time has passed the read is under way. Left out
   * otherwise: an `unavailable` without it is the end of a run, which only
   * `stop()` and `start()` begin again.
   */
  retrying?: { at: number };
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
   * One hold is handed over that the read made for this did not confirm:
   * where that read got no answer, nothing rested on it, and the service's
   * last answer about the hold is no older than `holdPollSeconds`, or than
   * `HAND_OVER_MAX_AGE_SECONDS` where that is less. A read that is down is
   * not let stop every payment; a payment step checks the hold itself.
   *
   * A host looks at the `state` of the hold it is handed. `active`: it goes
   * to payment with it. `locked`: a payment for it is under way already, in
   * another window or from before the page was loaded again; the host shows
   * that, and begins no other.
   */
  settle(): Promise<Hold | null>;
  /**
   * A tap on a seat: chosen becomes not chosen, and the other way round.
   * While `accessibleSeats` is `reserved`: a tap that would add a wheelchair
   * space sends nothing and opens `confirmation`, until the buyer has said
   * yes once in this run; a tap that would add a companion seat while no
   * wheelchair space of its row or table is wanted sends nothing and says
   * so; and a tap that removes a wheelchair space removes with it the
   * companion seats it would leave without one. A tap that would add either
   * of them then waits for `confirmAccessibleRequest`, where the host has it
   * and it has not said yes in this run.
   */
  toggleSeat(seatId: string): void;
  /**
   * Says yes to `confirmation`: the seat is sent as any tap is, where it
   * can still be. From then until `stop()`, a wheelchair space is added
   * without the question. It does nothing where no question is open.
   */
  acceptConfirmation(): void;
  /**
   * Says no to `confirmation`: nothing was sent, and nothing is. It does
   * nothing where no question is open; an open question of the host's own
   * (`awaitingHost`) is withdrawn by it.
   */
  declineConfirmation(): void;
  /**
   * Asks the service for the best free seats of one of the seller's
   * categories, in addition to what is held. `accessible.wheelchair` says
   * how many of them are to be wheelchair spaces, a whole number from 1 to
   * `quantity`: the service then answers that many spaces with the seats
   * beside them. Asking for them is the buyer's statement, so no
   * confirmation is asked for, and once the request is answered the buyer
   * has said yes in the sense of `acceptConfirmation()`. A request without
   * `accessible` is given no wheelchair space and no companion seat while
   * `accessibleSeats` is `reserved`. One with it waits for
   * `confirmAccessibleRequest` under both rules, where the host has it and
   * it has not said yes in this run.
   */
  requestBestAvailable(category: string, quantity: number, accessible?: { wheelchair: number }): void;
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
  /** Changes the level shown. An id the chart does not have changes nothing. A move to another level takes the focus away (`focused`). */
  setLevel(levelId: string): void;
  /**
   * Puts the focus on a seat (`PickerState.focused`), which a view then draws
   * with the focused mark: a seat of a section that is loaded, a taken one
   * among them, so that a host can show what it is and that it is taken. An
   * id of no such seat changes nothing; `null` takes the focus away. The
   * focus also goes when its seat joins the buyer's hold, when the level
   * shown changes to another, and at `stop()`. Nothing is sent.
   */
  focusSeat(seatId: string | null): void;
  /**
   * Brings one of the seller's categories forward (`PickerState.highlight`):
   * the views draw the seats, places and captions of the others fainter. An
   * id that `categories` does not have changes nothing; `null` ends it.
   * Nothing is sent.
   */
  setHighlight(categoryId: string | null): void;
  /**
   * What the view shown says of its best-available form, open or not
   * (`PickerState.bestAvailableOpen`): the views call it, and a host does
   * not. A store of a host's own may leave it out. Nothing is sent.
   */
  setBestAvailableOpen?(open: boolean): void;
  /** Whether the picker is on screen. Nothing is read while it is not; the countdown of a hold goes on. */
  setVisible(visible: boolean): void;
}
