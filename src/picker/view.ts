// What the store shows. `publish` works out, from what the store knows,
// everything of `PickerState` that is worked out from something else (what
// can be chosen, what is on its way, the seconds left, the one message) and
// tells the subscribers when it changed. `tell` tells the host of a hold.
// `say`, `unavailable` and `halt` are for what is about no one hold call.
// This module reads no document and sends nothing. It writes one thing of
// the core while it works the state out: where the map lets accessible
// seats go, `publish` drops the question about a wheelchair space
// (`core.asking`), because that is where the rule of the event is worked
// out from the map, whichever read brought the map. And where the seat with
// the focus joins the buyer's hold, `publish` takes the focus away: the seat
// is shown as the buyer's from then on, whichever answer brought it.

import { seatCategory, type ChartIndex, type Row, type SeatFlag } from '../format/index';
import { isCompanion, wheelchairSpacesBeside } from './accessible';
import type { Hold, MapDocument } from './adapter';
import type { CategoryText, PickerMessage, PickerState } from './api';
import type { Core } from './core';
import { remainingAt } from './countdown';
import { overlayCategory, record } from './documents';
import { wantedOf } from './hold-queue';
import { NO_SEATS, STATE_KEYS, codeMessage, isName, own, reportThrown, sameJson, sameList, type SeatRef } from './shared';
import { strandedSeats } from './stranded';

/** Makes the functions of this module on the core they share, and hands back those that another module calls: `store.ts` adds them to the core. Nothing runs here. */
export function viewPart(core: Core): Pick<Core, 'publish' | 'halt' | 'unavailable' | 'say' | 'tell' | 'soldAs'> {
  const { cancel, deviceNow, heldInfo, listeners, mode, optionMax, options, queue, refs, report, steadyNow, troubles } = core;

  const rowIds = new WeakMap<Row, string[]>();
  /** What the host was last told through `onHoldChange`; `undefined` before it was told anything. */
  let told: Hold | null | undefined;
  let categoriesOf: { map: MapDocument | null; index: ChartIndex | null; value: Record<string, CategoryText> } | undefined;

  /** Whether a hold has a seat. */
  const holds = (hold: Hold | null, seatId: string): boolean => hold !== null && hold.seats.some((seat) => seat.seatId === seatId);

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
    } catch (error) {
      // A host's callback is not let stop the store; what it threw is reported.
      reportThrown(error);
    }
  }

  /** What a seat is sold as, as far as the picker can tell: by the map's overlay when it has one, else by the chart. */
  const soldAs = (ref: SeatRef): string => overlayCategory(core.state.map, ref.sectionId, ref.seat.id) ?? seatCategory(ref.seat, ref.row, ref.place);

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
    const before = core.state.categories;
    categoriesOf = { map, index, value: sameJson(before, value) && Object.keys(before).length === Object.keys(value).length ? before : value };
    return categoriesOf.value;
  }

  /**
   * The free seats the selection would leave on their own, over every row that has a seat the buyer wants. While
   * accessible seats are kept, a companion seat with no wheelchair space of its row wanted is left out: a tap on it
   * would be refused, and the hint is not to point at a seat the buyer cannot choose.
   */
  function stranded(taken: Record<string, ReadonlySet<string>>, reserved: boolean): string[] {
    const wanted = wantedOf(queue, core.held).seats;
    const choosable = (seatId: string): boolean => {
      const ref = refs.get(seatId);
      return !reserved || ref === undefined || !isCompanion(ref.seat) || wheelchairSpacesBeside(ref).some((space) => wanted.has(space));
    };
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
      found.push(...strandedSeats(ids, (own(taken, sectionId) ? taken[sectionId] : undefined) ?? NO_SEATS, wanted).filter(choosable));
    }
    return found;
  }

  /** The state with everything worked out again that is worked out from something else, and the subscribers told if it changed. */
  function publish(patch: Partial<PickerState> = {}): void {
    const next: PickerState = { ...core.state, ...patch };
    const map = next.map;
    next.selectable = mode === 'select' && next.status === 'ready' && map !== null && map.state === 'on_sale' && core.notOnSaleAt === undefined;
    next.maxSeats = map === null ? (optionMax ?? 0) : Math.min(optionMax ?? Infinity, Math.floor(map.rules.maxSeatsPerOrder), core.learnedMax ?? Infinity);
    next.categories = categories(map, next.index);
    next.accessibleSeats = map !== null && map.rules.accessibleSeats === 'released' ? 'released' : 'reserved';
    // A wheelchair space is asked about only while such seats are kept. Where the map lets them go while a question
    // is open, the question is dropped and nothing is sent: a write begins with something the buyer does, never with
    // a map that was read.
    if (next.accessibleSeats === 'released') core.asking = null;
    next.confirmation = core.asking;
    // The host's own question stays open when the map lets such seats go: the buyer asked, and the host's answer stands.
    next.awaitingHost = core.gating;

    const pending = queue.pending(core.held);
    if (core.flight?.op.kind === 'release-all') pending.remove = [...core.held];
    next.pending = sameList(pending.add, core.state.pending.add) && sameList(pending.remove, core.state.pending.remove) ? core.state.pending : pending;
    // Not done while a call is in flight or waits, and not while a read of the hold is owed, though it cannot be had.
    next.busy = core.flight !== undefined || core.waitTimer !== undefined || core.releaseAsked || core.otherAsked || !queue.idle() || core.sync !== undefined;

    const now = deviceNow();
    const steady = steadyNow();
    next.remainingSeconds = next.hold !== null && core.holdBase !== undefined ? remainingAt(core.holdBase, now, steady) : core.ranOut ? 0 : null;
    if (next.otherHold !== null && core.otherBase !== undefined) {
      const left = remainingAt(core.otherBase, now, steady);
      if (left !== next.otherHold.remainingSeconds) next.otherHold = { ...next.otherHold, remainingSeconds: left };
    }

    // The seat with the focus joins the hold: the focus goes. A seat that was held already keeps a focus it is given.
    const focused = next.focused ?? null;
    if (focused !== null && holds(next.hold, focused) && !holds(core.state.hold, focused)) next.focused = null;

    const flags = record<readonly SeatFlag[]>();
    for (const seat of next.hold?.seats ?? []) {
      const known = refs.get(seat.seatId)?.seat.flags ?? heldInfo.get(seat.seatId)?.flags;
      if (known !== undefined) flags[seat.seatId] = known;
    }
    next.holdFlags = sameJson(flags, core.state.holdFlags) ? core.state.holdFlags : flags;
    // Where each seat of the hold is, by the store's own lookup: a loaded seat's section or table, else the section a
    // seat was found in when it was looked for. Never the printed name of the hold, which is only shown.
    const sections = record<string>();
    for (const seat of next.hold?.seats ?? []) {
      const known = refs.get(seat.seatId)?.sectionId ?? heldInfo.get(seat.seatId)?.sectionId;
      if (known !== undefined) sections[seat.seatId] = known;
    }
    next.holdSections = sameJson(sections, core.state.holdSections) ? core.state.holdSections : sections;

    const alone = next.status === 'ready' ? stranded(next.taken, next.accessibleSeats === 'reserved') : [];
    next.stranded = sameList(alone, core.state.stranded) ? core.state.stranded : alone;

    // One text at a time: the answer to what the buyer did; a document or a hold that cannot be read; why there is
    // no map; why seats cannot be chosen; the hint.
    let message: PickerMessage | null = core.notice ?? troubles.values().next().value ?? null;
    if (message === null && next.status === 'unavailable') message = core.why;
    if (message === null && next.status === 'ready' && mode === 'select' && map !== null && map.state !== 'on_sale') {
      message = { key: own(STATE_KEYS, map.state) ? (STATE_KEYS[map.state] ?? 'status.viewOnly') : 'status.viewOnly' };
    }
    if (message === null && next.stranded.length > 0) message = { key: 'hint.stranded' };
    next.message = sameJson(message, core.state.message) ? core.state.message : message;
    // Said only while the map is unavailable and the store will read it again by itself.
    const retry = next.status === 'unavailable' ? core.retry : undefined;
    if (retry === undefined) delete next.retrying;
    else next.retrying = core.state.retrying?.at === retry.at ? core.state.retrying : { at: retry.at };

    // A field that is left out now and was there before is a change too.
    const keys = [...new Set([...Object.keys(next), ...Object.keys(core.state)])] as (keyof PickerState)[];
    if (keys.every((key) => next[key] === core.state[key])) return;
    // Frozen: the views and the host it is handed to cannot write its fields, the rule of accessible seats that a tap
    // is decided by among them.
    core.state = Object.freeze(next);
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch (error) {
        // A subscriber of the host is not let stop the store; what it threw is reported.
        reportThrown(error);
      }
    }
  }

  function say(source: string, message: PickerMessage): void {
    troubles.set(source, message);
    publish();
  }

  /**
   * There is no map to show: nothing more is read, and what waited to be sent is dropped. With `retry`, the store
   * reads the map again by itself then (`NOT_FOUND`); without it, this is the end of the run.
   */
  function unavailable(message: PickerMessage, retry?: Core['retry']): void {
    if (core.retry !== retry) cancel(core.retry?.timer);
    core.retry = retry;
    core.halted = true;
    core.why = message;
    cancel(core.pollTimer);
    core.pollTimer = undefined;
    // What is said of the hold stays: it is the buyer's still.
    const ofHold = troubles.get('hold');
    troubles.clear();
    if (ofHold !== undefined) troubles.set('hold', ofHold);
    queue.clear(core.held);
    publish({ status: 'unavailable' });
    // A read of the hold that waited for the chart waits no longer: there will be none.
    core.pump();
  }

  /**
   * The service refuses this page: the map is unavailable, nothing more is asked, not even after `NOT_FOUND`, and the
   * host is told, once for the run.
   */
  function halt(code: string): void {
    if (core.ended !== undefined) return;
    core.ended = code;
    unavailable(codeMessage(code));
    report(code);
  }

  return { publish, halt, unavailable, say, tell, soldAs };
}
