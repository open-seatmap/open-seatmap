// The places of the chart, as the list shows them: grouped by level where
// the chart has more than one, each section and table with a heading button
// that opens it, and each standing area with a number of places to ask for.
// An open section shows its rows, each a group of seat buttons.
//
// The keys among the seats: one seat of each open section is in the tab
// order; Left and Right move along the row, Up and Down to the same position
// in the row before or after (the last seat of a shorter row), Home and End to
// the ends of the row. Space and Enter press the seat's button. In a list that
// runs from right to left, Left and Right go the way the row is seen.
//
// A seat's state is the store's, and the list decides nothing: a seat that is
// taken, or any seat while seats cannot be chosen, is `aria-disabled` and
// stays in reach of the keys, and a tap on it is the store's to answer. An
// open place whose taken seats the store does not keep (not read yet, or not
// read again since the store was started again) shows that it is loading and
// no seat: a seat is never shown free, nor pressed, before it is known to be.
// It keeps the height its rows take meanwhile (`drawReserve`), so that the
// seats' coming moves nothing below it under the buyer's finger.

import { seatCategory, type Area, type ChartIndex, type IndexSection, type Row, type Seat, type SeatFlag, type Section, type Table } from '../../format/index';
import { isCompanion, isWheelchair } from '../accessible';
import type { PickerState } from '../api';
import { overlayCategory } from '../documents';
import { label, make, setAttribute, show, spaced, type ListContext } from './dom';
import { createAreaForm, type AreaForm } from './forms';

/** A seat as the list shows it. `pending`: chosen, and on its way to the service. */
export type SeatStatus = 'free' | 'taken' | 'yours' | 'pending';

/** The text of each state of a seat. */
export const STATUS_KEYS = { free: 'seat.free', taken: 'seat.taken', yours: 'seat.yours', pending: 'seat.pending' } as const;

/**
 * What a seat is to the buyer, from the store's state: chosen and on its way;
 * being given up, which is shown as free; held; taken; or free. A seat of the
 * hold is the buyer's whatever the documents say of it.
 */
export function seatStatus(state: PickerState, held: ReadonlySet<string>, seatId: string, placeId: string): SeatStatus {
  if (state.pending.add.includes(seatId)) return 'pending';
  if (state.pending.remove.includes(seatId)) return 'free';
  if (held.has(seatId)) return 'yours';
  if (state.taken[placeId]?.has(seatId) === true) return 'taken';
  return 'free';
}

/**
 * Whether the store knows which seats of a place are taken, now: the place
 * has an entry of its own in `taken`, which the store keeps while the place
 * is open and drops when it closes it. Where it has none, whether a seat of
 * it is free is not known.
 */
export const takenKnown = (state: PickerState, placeId: string): boolean => Object.prototype.hasOwnProperty.call(state.taken, placeId);

/**
 * A seat's state, where it can be told: always for a seat of the hold or on
 * its way, and else only while its place's taken seats are known
 * (`takenKnown`); `undefined` where they are not, so that no seat is called
 * free from seats the store no longer reads.
 */
export function knownStatus(state: PickerState, held: ReadonlySet<string>, seatId: string, placeId: string): SeatStatus | undefined {
  const own = held.has(seatId) || state.pending.add.includes(seatId) || state.pending.remove.includes(seatId);
  return own || takenKnown(state, placeId) ? seatStatus(state, held, seatId, placeId) : undefined;
}

/**
 * Whether a question of the host's own is open about this seat. Until the
 * host answers, the seat is neither free nor the buyer's: the list and the
 * map name it without a word for its state.
 */
export const askedOfHost = (state: PickerState, seatId: string): boolean => state.awaitingHost?.kind === 'seat' && state.awaitingHost.seatId === seatId;

/** The flags of a seat in words: a seat with both flags is the wheelchair space it is, and no companion seat. */
export function flagWords(ctx: Pick<ListContext, 'text'>, flags: readonly SeatFlag[]): string[] {
  const words: string[] = [];
  const seat = { flags };
  if (isWheelchair(seat)) words.push(ctx.text('seat.wheelchair'));
  else if (isCompanion(seat)) words.push(ctx.text('seat.companion'));
  if (flags.includes('restricted_view')) words.push(ctx.text('seat.restrictedView'));
  return words;
}

interface SeatView {
  seat: Seat;
  row: Row | undefined;
  button: HTMLButtonElement;
  rowIndex: number;
  index: number;
}

interface PlaceView {
  id: string;
  kind: 'section' | 'table';
  /** What the place is called in the list: `section.name` of a section, the name of a table. */
  name: string;
  table: Table | undefined;
  element: HTMLElement;
  toggle: HTMLButtonElement;
  free: HTMLElement;
  body: HTMLElement;
  /** What the rows were drawn from, while the place is open. */
  drawnFrom: Section | Table | undefined;
  /** What the rows the place keeps the height of while it loads were drawn from: its own, or its entry in the index. */
  reservedFrom: Section | Table | IndexSection | undefined;
  rows: SeatView[][];
  /** The seat of the place in the tab order. */
  active: string | undefined;
  /** What the seats were last drawn from, so that a tick of the countdown draws nothing. */
  drawn: unknown[];
  freeFrom: unknown[];
}

export interface Places {
  element: HTMLElement;
  update: (state: PickerState, held: ReadonlySet<string>) => void;
  /** The name of a seat with its state, as the list says it; `undefined` for a seat it does not show. */
  seatName: (seatId: string) => string | undefined;
  seatButton: (seatId: string) => HTMLButtonElement | undefined;
  /** Opens a section or a table that is not open. */
  open: (placeId: string) => void;
  /** Asks the store again for every place that is open in the list: after the store was started again. */
  reopen: () => void;
  /** What the places have to say since this was last asked, a line each: the view says it with its own lines. */
  takeSaid?: () => string[];
  /** Where the view puts its best-available form, where the places have such a place (the map's popover); else the view's own order. */
  bestHome?: HTMLElement;
  /** Shows the form where the places keep it (`bestHome`), and puts the focus in it. */
  openBest?: () => void;
  /** The start of the places' own bar, where a picker puts the switch of its views; else the view makes a bar of its own. */
  barHome?: HTMLElement;
  /** Under the bar, the slot for an element of the host's (`setOverlay`), where the places have one. */
  slot?: HTMLElement;
  /** Whether the view is shown: a picker hides the views it does not show. */
  setShown?: (shown: boolean) => void;
}

/** The places of the chart. `tap` is a press of a seat's button. */
export function createPlaces(ctx: ListContext, tap: (seatId: string) => void): Places {
  const { doc } = ctx;
  const element = make(doc, 'div', 'sp-places');
  const views = new Map<string, PlaceView>();
  const areas = new Map<string, AreaForm>();
  const seats = new Map<string, { view: PlaceView; seat: SeatView }>();
  /** The places that are open, by id: kept when the chart is drawn again. */
  const opened = new Set<string>();
  let builtFrom: ChartIndex | null = null;
  let state: PickerState | undefined;
  let held: ReadonlySet<string> = new Set();
  /** The seat that had the focus when the chart was drawn again, to have it again once it is drawn. */
  let returnTo: string | undefined;
  /** A place's seats went on their way since the view last asked: the loading line is said, once for all of them. */
  let loadingOwed = false;

  function build(index: ChartIndex | null): void {
    builtFrom = index;
    element.replaceChildren();
    views.clear();
    areas.clear();
    seats.clear();
    if (index === null) return;
    const ids = new Set<string>();
    const grouped = index.levels.length > 1;
    const heading = grouped ? 'h3' : 'h2';
    for (const level of index.levels) {
      let parent = element;
      if (grouped) {
        parent = make(doc, 'div', 'sp-level');
        parent.append(label(doc, 'h2', 'sp-level-name', ctx.text('level.name', { name: level.name })));
        element.append(parent);
      }
      for (const section of level.sections ?? []) {
        ids.add(section.id);
        parent.append(place(section.id, 'section', ctx.text('section.name', { name: section.name }), undefined, heading).element);
      }
      for (const table of level.tables ?? []) {
        ids.add(table.id);
        parent.append(place(table.id, 'table', table.name, table, heading).element);
      }
      for (const area of level.areas ?? []) parent.append(areaOf(area, heading));
    }
    for (const id of [...opened]) if (!ids.has(id)) opened.delete(id);
  }

  function place(id: string, kind: 'section' | 'table', name: string, table: Table | undefined, heading: 'h2' | 'h3'): PlaceView {
    const bodyId = ctx.id();
    const element = make(doc, 'section', 'sp-place');
    const title = make(doc, heading, 'sp-place-heading');
    const toggle = make(doc, 'button', 'sp-toggle', { type: 'button', 'aria-expanded': 'false', 'aria-controls': bodyId, 'data-place': id });
    const free = make(doc, 'span', 'sp-free');
    toggle.append(...spaced([label(doc, 'span', 'sp-place-name', name), free]));
    title.append(toggle);
    const body = make(doc, 'div', 'sp-body', { id: bodyId });
    body.hidden = true;
    element.append(title, body);
    const view: PlaceView = { id, kind, name, table, element, toggle, free, body, drawnFrom: undefined, reservedFrom: undefined, rows: [], active: undefined, drawn: [], freeFrom: [] };
    views.set(id, view);
    return view;
  }

  function areaOf(area: Area, heading: 'h2' | 'h3'): HTMLElement {
    const form = createAreaForm(ctx, area, heading);
    areas.set(area.id, form);
    return form.element;
  }

  /** The free places of each category, in words: the category's name and price where the host or the chart gives them. */
  function freeParts(counts: Record<string, number> | undefined): string[][] {
    if (state === undefined || counts === undefined) return [];
    const order = [...Object.keys(state.map?.categories ?? {}), ...Object.keys(counts)];
    const parts: string[][] = [];
    for (const category of new Set(order)) {
      if (!Object.prototype.hasOwnProperty.call(counts, category)) continue;
      const known = state.categories[category];
      const words: string[] = [];
      if (known?.name !== undefined) words.push(known.name);
      if (known?.price !== undefined) words.push(known.price);
      words.push(ctx.text('section.free', { count: counts[category] ?? 0 }));
      parts.push(words);
    }
    return parts;
  }

  function drawFree(view: PlaceView, current: PickerState): void {
    const counts = current.free[view.id];
    const from = [counts, current.categories, current.map];
    if (from.every((value, index) => value === view.freeFrom[index])) return;
    view.freeFrom = from;
    const parts = freeParts(counts);
    view.free.replaceChildren(...spaced(parts.map((words) => {
      const item = make(doc, 'span', 'sp-free-item');
      item.append(...spaced(words.map((word) => label(doc, 'span', 'sp-free-word', word))));
      return item;
    })));
    setAttribute(view.toggle, 'aria-label', ctx.join([view.name, ...parts.flat()]));
  }

  /** A section's entry in a chart's index, where the index has one. */
  function indexSection(index: ChartIndex | null, sectionId: string): IndexSection | undefined {
    for (const level of index?.levels ?? []) for (const section of level.sections ?? []) if (section.id === sectionId) return section;
    return undefined;
  }

  /** The rows of an open place: a section's own, or the one row of a table, which is named by the table. */
  function drawRows(view: PlaceView, from: Section | Table): void {
    // The seat of these rows that has the focus has it again once they are drawn. Only one of these rows: a seat of
    // another list in the document, another picker's, has an id of the same chart and is not this list's to take.
    const active = doc.activeElement;
    const focused = active !== null && view.body.contains(active) ? active.getAttribute('data-seat') : null;
    for (const row of view.rows) for (const seat of row) seats.delete(seat.seat.id);
    view.body.replaceChildren();
    view.rows = [];
    view.drawnFrom = from;
    view.reservedFrom = undefined;
    view.drawn = [];
    const lines: { row: Row | undefined; name: string; seats: Seat[] }[] =
      'rows' in from ? from.rows.map((row) => ({ row, name: ctx.text('row.name', { name: row.label }), seats: row.seats })) : [{ row: undefined, name: view.name, seats: from.seats }];
    lines.forEach((line, rowIndex) => {
      const labelId = ctx.id();
      const group = make(doc, 'div', 'sp-row', { role: 'group', 'aria-labelledby': labelId });
      const buttons = make(doc, 'div', 'sp-seats');
      const drawn: SeatView[] = line.seats.map((seat, index) => {
        const button = make(doc, 'button', 'sp-seat', { type: 'button', 'data-seat': seat.id, tabindex: '-1', 'aria-pressed': 'false' });
        seatFace(button, seat.label, seat.flags);
        buttons.append(button);
        const made: SeatView = { seat, row: line.row, button, rowIndex, index };
        seats.set(seat.id, { view, seat: made });
        return made;
      });
      group.append(label(doc, 'span', 'sp-row-label', line.name, { id: labelId }), buttons);
      view.body.append(group);
      view.rows.push(drawn);
    });
    if (view.active === undefined || seats.get(view.active)?.view !== view) view.active = view.rows[0]?.[0]?.seat.id;
    if (focused !== null) seats.get(focused)?.seat.button.focus();
  }

  /** A seat's button with its words: its label, and its flags in words. */
  function seatFace(button: HTMLElement, seatLabel: string, flags: readonly SeatFlag[]): void {
    button.append(...spaced([label(doc, 'span', 'sp-seat-label', seatLabel), ...flagWords(ctx, flags).map((word) => label(doc, 'span', 'sp-seat-flag', word))]));
  }

  /**
   * The rows of a place that is on its way, as tall as its rows will be once its taken seats are read, so that their
   * coming moves nothing below it: the same rows, row names and seat buttons, with the class of each seat's state where
   * it is known already (the buyer's, or on its way) and else that of a free seat, which a taken one is as large as;
   * unseen, out of reach of the keys and the pointer (`inert`), out of what a screen reader reads, and no seat's
   * (no `data-seat`). The loading line lies over them. A place of a split chart whose document is not read yet is
   * drawn from its entry in the index: each row's name and number of seats, the seats numbered from 1, with no flags.
   * That is the height to the pixel for rows of seats numbered so and with no flag; a row with a flagged seat is
   * taller, by the line of the flag's words (`.sp-seat-flag`, 0.75rem at a line height of 1.4: 7.2 px of a seat's
   * 44 at the default size), and more where the flags' words make the row take one more line of seats.
   */
  function drawReserve(view: PlaceView, from: Section | Table | IndexSection, current: PickerState): void {
    const lines: { name: string; seats: { label: string; flags: readonly SeatFlag[]; status: SeatStatus }[] }[] =
      'seats' in from
        ? [{ name: view.name, seats: from.seats.map((seat) => ({ label: seat.label, flags: seat.flags ?? [], status: knownStatus(current, held, seat.id, view.id) ?? 'free' })) }]
        : 'seatCount' in from
          ? from.rows.map((row) => ({ name: ctx.text('row.name', { name: row.label }), seats: Array.from({ length: row.seatCount }, (_, index) => ({ label: String(index + 1), flags: [], status: 'free' as const })) }))
          : from.rows.map((row) => ({ name: ctx.text('row.name', { name: row.label }), seats: row.seats.map((seat) => ({ label: seat.label, flags: seat.flags ?? [], status: knownStatus(current, held, seat.id, view.id) ?? 'free' })) }));
    view.reservedFrom = from;
    view.body.replaceChildren(
      label(doc, 'p', 'sp-loading', ctx.text('status.loading')),
      ...lines.map((line) => {
        const group = make(doc, 'div', 'sp-row sp-row--reserve', { 'aria-hidden': 'true', inert: '' });
        const buttons = make(doc, 'div', 'sp-seats');
        for (const seat of line.seats) {
          const button = make(doc, 'button', `sp-seat sp-seat--${seat.status}`, { type: 'button', tabindex: '-1' });
          seatFace(button, seat.label, seat.flags);
          buttons.append(button);
        }
        group.append(label(doc, 'span', 'sp-row-label', line.name), buttons);
        return group;
      }),
    );
  }

  /** A seat in words, with the word of its state where it has one to tell (`askedOfHost`). */
  function seatNameOf(view: PlaceView, seat: SeatView, current: PickerState, status: SeatStatus | undefined): string {
    const place = view.table ?? current.sections[view.id];
    const parts = [view.name];
    if (seat.row !== undefined) parts.push(ctx.text('row.name', { name: seat.row.label }));
    parts.push(ctx.text('seat.name', { name: seat.seat.label }));
    // What the seat is sold as: the map's overlay where it names one, else the category the chart gives the seat.
    const category = overlayCategory(current.map, view.id, seat.seat.id) ?? (place === undefined ? undefined : seatCategory(seat.seat, seat.row, place));
    const price = category === undefined ? undefined : current.categories[category]?.price;
    if (price !== undefined) parts.push(price);
    parts.push(...flagWords(ctx, seat.seat.flags));
    if (status !== undefined) parts.push(ctx.text(STATUS_KEYS[status]));
    return ctx.join(parts);
  }

  function drawSeats(view: PlaceView, current: PickerState): void {
    const from = [current.hold, current.pending, current.taken[view.id], current.selectable, current.categories, current.map, view.active, held, current.awaitingHost];
    if (from.every((value, index) => value === view.drawn[index])) return;
    view.drawn = from;
    for (const row of view.rows) {
      for (const seat of row) {
        const status = seatStatus(current, held, seat.seat.id, view.id);
        const { button } = seat;
        setAttribute(button, 'aria-label', seatNameOf(view, seat, current, askedOfHost(current, seat.seat.id) ? undefined : status));
        setAttribute(button, 'aria-pressed', status === 'yours' || status === 'pending' ? 'true' : 'false');
        setAttribute(button, 'aria-disabled', status === 'taken' || !current.selectable ? 'true' : null);
        setAttribute(button, 'class', `sp-seat sp-seat--${status}`);
        setAttribute(button, 'tabindex', seat.seat.id === view.active ? '0' : '-1');
      }
    }
  }

  function drawPlace(view: PlaceView, current: PickerState): void {
    drawFree(view, current);
    const open = opened.has(view.id);
    setAttribute(view.toggle, 'aria-expanded', open ? 'true' : 'false');
    show(view.body, open);
    if (!open) {
      if (view.drawnFrom !== undefined || view.body.firstChild !== null) {
        for (const row of view.rows) for (const seat of row) seats.delete(seat.seat.id);
        view.rows = [];
        view.drawnFrom = undefined;
        view.reservedFrom = undefined;
        view.drawn = [];
        view.body.replaceChildren();
      }
      return;
    }
    const from = view.table ?? current.sections[view.id];
    if (from === undefined || !takenKnown(current, view.id)) {
      // A section of a split chart on its way, or a place whose taken seats are not known: on its way too. The focus
      // does not go with the seats: it stays on the heading of the place. The place keeps the height of its rows.
      const reserve = from ?? indexSection(current.index, view.id);
      const entering = view.drawnFrom !== undefined || view.body.firstChild === null;
      if (entering || reserve !== view.reservedFrom) {
        if (view.body.contains(doc.activeElement)) view.toggle.focus();
        for (const row of view.rows) for (const seat of row) seats.delete(seat.seat.id);
        view.rows = [];
        view.drawnFrom = undefined;
        view.drawn = [];
        if (reserve === undefined) {
          view.reservedFrom = undefined;
          view.body.replaceChildren(label(doc, 'p', 'sp-loading', ctx.text('status.loading')));
        } else drawReserve(view, reserve, current);
        // Said too, once: a keyboard user who goes on at once does not pass the line. Not again for the exact rows that
        // take the place of the index's, when a split chart's section is read.
        if (entering) loadingOwed = true;
      }
      return;
    }
    if (from !== view.drawnFrom) drawRows(view, from);
    drawSeats(view, current);
  }

  function update(current: PickerState, heldNow: ReadonlySet<string>): void {
    state = current;
    held = heldNow;
    if (current.index !== builtFrom) {
      // The chart is drawn again, after the store was started again: the seat that had the focus has it again once
      // it is drawn, unless the buyer went somewhere else meanwhile.
      const focused = doc.activeElement?.getAttribute('data-seat') ?? null;
      if (focused !== null && element.contains(doc.activeElement)) returnTo = focused;
      build(current.index);
    }
    show(element, current.index !== null);
    for (const view of views.values()) drawPlace(view, current);
    for (const form of areas.values()) form.update(current);
    if (returnTo !== undefined) {
      const button = seats.get(returnTo)?.seat.button;
      if (!ctx.looseFocus()) returnTo = undefined;
      else if (button !== undefined) {
        button.focus();
        returnTo = undefined;
      }
    }
  }

  function setOpen(view: PlaceView, open: boolean): void {
    if (open && opened.has(view.id)) {
      // Asked again: the store reads a section again at once whose seats it could not have.
      ctx.store.openSection(view.id);
      return;
    }
    if (open === opened.has(view.id)) return;
    if (open) {
      opened.add(view.id);
      ctx.store.openSection(view.id);
    } else {
      // The focus does not go with the seats: it stays on the heading of the place.
      if (view.body.contains(doc.activeElement)) view.toggle.focus();
      opened.delete(view.id);
      ctx.store.closeSection(view.id);
    }
    ctx.redraw();
  }

  /** Puts the focus on a seat, which is the one of its place in the tab order from now. */
  function focusSeat(view: PlaceView, seat: SeatView): void {
    if (view.active !== seat.seat.id) {
      const before = view.active === undefined ? undefined : seats.get(view.active)?.seat.button;
      before?.setAttribute('tabindex', '-1');
      seat.button.setAttribute('tabindex', '0');
      view.active = seat.seat.id;
    }
    seat.button.focus();
  }

  const seatOf = (target: EventTarget | null): { view: PlaceView; seat: SeatView } | undefined => {
    const found = target instanceof Element ? target.closest('button[data-seat]') : null;
    if (found === null || !element.contains(found)) return undefined;
    return seats.get(found.getAttribute('data-seat') ?? '');
  };

  element.addEventListener(
    'click',
    (event) => {
      const at = seatOf(event.target);
      if (at !== undefined) {
        tap(at.seat.seat.id);
        return;
      }
      const toggle = event.target instanceof Element ? event.target.closest('button[data-place]') : null;
      const view = toggle === null ? undefined : views.get(toggle.getAttribute('data-place') ?? '');
      if (view !== undefined) setOpen(view, !opened.has(view.id));
    },
    { signal: ctx.signal },
  );

  element.addEventListener(
    'focusin',
    (event) => {
      const at = seatOf(event.target);
      if (at !== undefined && at.view.active !== at.seat.seat.id) focusSeat(at.view, at.seat);
    },
    { signal: ctx.signal },
  );

  element.addEventListener(
    'keydown',
    (event) => {
      const at = seatOf(event.target);
      if (at === undefined || event.altKey || event.ctrlKey || event.metaKey) return;
      const { view, seat } = at;
      const rows = view.rows;
      const row = rows[seat.rowIndex] ?? [];
      // Left and Right go the way the row is seen.
      const win = doc.defaultView;
      const backwards = win !== null && win.getComputedStyle(seat.button).direction === 'rtl';
      const near = (rowIndex: number): SeatView | undefined => {
        const other = rows[rowIndex];
        return other === undefined ? undefined : other[Math.min(seat.index, other.length - 1)];
      };
      let next: SeatView | undefined;
      switch (event.key) {
        case 'ArrowLeft':
          next = row[seat.index + (backwards ? 1 : -1)];
          break;
        case 'ArrowRight':
          next = row[seat.index + (backwards ? -1 : 1)];
          break;
        case 'ArrowUp':
          next = near(seat.rowIndex - 1);
          break;
        case 'ArrowDown':
          next = near(seat.rowIndex + 1);
          break;
        case 'Home':
          next = row[0];
          break;
        case 'End':
          next = row[row.length - 1];
          break;
        default:
          return;
      }
      event.preventDefault();
      if (next !== undefined) focusSeat(view, next);
    },
    { signal: ctx.signal },
  );

  return {
    element,
    update,
    seatName: (seatId) => {
      const at = seats.get(seatId);
      return at === undefined ? undefined : (at.seat.button.getAttribute('aria-label') ?? undefined);
    },
    seatButton: (seatId) => seats.get(seatId)?.seat.button,
    open: (placeId) => {
      const view = views.get(placeId);
      if (view !== undefined) setOpen(view, true);
    },
    reopen: () => {
      for (const id of opened) ctx.store.openSection(id);
    },
    takeSaid: () => {
      if (!loadingOwed) return [];
      loadingOwed = false;
      return [ctx.text('status.loading')];
    },
  };
}
