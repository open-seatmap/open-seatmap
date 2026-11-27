// What the buyer holds, drawn from the hold as the service last answered it
// and never from their taps: each seat as the hold prints it (section, row,
// seat, category), each place of a standing area, with a button that gives it
// up; the time left; and the button that gives up the whole hold, which stays
// in reach while there is a hold, also where seats cannot be chosen. Beside
// it, the buyer's other hold that is in payment, with its own time left and
// a button that gives it up.
//
// A hold that is locked is shown as it is, and nothing is sent for it. Where
// a hold that was to be resumed cannot be read, the store shows none and owes
// a read of it: the cart offers to start again, which is a release by the id
// the store was given. Between a release and the new hold of a swap the store
// shows no hold for one round trip: the cart says nothing of being empty
// while the store is busy, and the focus stays where the buyer is.

import type { HeldSeat } from '../adapter';
import type { PickerState } from '../api';
import { button, clockText, label, make, setAttribute, setText, show, type ListContext } from './dom';
import { flagWords } from './section';

/** Where the seats of the loaded chart are: a seat id, and the section or table it is in. */
export type Locator = (seatId: string) => string | undefined;

interface Item {
  element: HTMLLIElement;
  text: HTMLElement;
  remove: HTMLButtonElement;
}

export interface Cart {
  element: HTMLElement;
  /** The cart's heading, which takes the focus where the control that had it went away. */
  heading: HTMLElement;
  update: (state: PickerState, locate: Locator) => void;
}

/** A countdown that is seen and not read out: a timer, which is not live. */
function countdown(ctx: ListContext): { element: HTMLElement; timer: HTMLElement } {
  const labelId = ctx.id();
  const element = make(ctx.doc, 'p', 'sp-countdown');
  const timer = label(ctx.doc, 'span', 'sp-timer', '', { role: 'timer', 'aria-live': 'off', 'aria-labelledby': labelId });
  element.append(label(ctx.doc, 'span', 'sp-countdown-label', ctx.text('countdown.label'), { id: labelId }), ' ', timer);
  return { element, timer };
}

/**
 * The cart. `open` opens a section of the list: a seat of the hold in a
 * section of a split chart that is not loaded is removed by opening its
 * section first, which loads its seats, and then removing it.
 */
export function createCart(ctx: ListContext, open: (placeId: string) => void): Cart {
  const { doc } = ctx;
  const headingId = ctx.id();
  const element = make(doc, 'div', 'sp-cart');
  const heading = label(doc, 'h2', 'sp-heading', ctx.text('cart.heading'), { id: headingId, tabindex: '-1' });
  const locked = label(doc, 'p', 'sp-note', ctx.text('code.HOLD_LOCKED'));
  const time = countdown(ctx);
  const empty = label(doc, 'p', 'sp-empty', ctx.text('cart.empty'));
  const list = make(doc, 'ul', 'sp-items');
  const startAgain = button(ctx, 'sp-start-again', ctx.text('hold.startAgain'), () => ctx.later(() => void ctx.store.releaseHold()));
  const release = button(ctx, 'sp-release', ctx.text('cart.release'), () => ctx.later(() => void ctx.store.releaseHold()));
  element.append(heading, locked, time.element, empty, list, startAgain, release);
  const items = new Map<string, Item>();
  /** Seats to remove once their section is loaded, with the sections the hold's printed name points at. */
  const removals = new Map<string, string[]>();
  let state: PickerState | undefined;
  let locate: Locator = () => undefined;

  function removeSeat(seat: HeldSeat): void {
    if (state === undefined || locate(seat.seatId) !== undefined) {
      ctx.later(() => ctx.store.toggleSeat(seat.seatId));
      return;
    }
    // A seat of a section that is not loaded, of a split chart: the sections of the name the hold prints are opened,
    // and the seat is removed once one of them has it.
    const sections = (state.index?.levels ?? []).flatMap((level) => level.sections ?? []).filter((section) => section.name === seat.section && state?.sections[section.id] === undefined);
    if (sections.length === 0) {
      ctx.later(() => ctx.store.toggleSeat(seat.seatId));
      return;
    }
    removals.set(seat.seatId, sections.map((section) => section.id));
    for (const section of sections) open(section.id);
  }

  /** What an item of the cart says of a seat: as the hold prints it, with its flags, its category and its price. */
  function seatText(current: PickerState, seat: HeldSeat): string {
    const parts: string[] = [];
    // A seat at a table has no row, and its section is the table's name.
    parts.push(seat.row === undefined ? seat.section : ctx.text('section.name', { name: seat.section }));
    if (seat.row !== undefined) parts.push(ctx.text('row.name', { name: seat.row }));
    parts.push(ctx.text('seat.name', { name: seat.seat }));
    parts.push(...flagWords(ctx, current.holdFlags[seat.seatId] ?? []));
    const known = current.categories[seat.category];
    if (known?.name !== undefined) parts.push(known.name);
    if (known?.price !== undefined) parts.push(known.price);
    return parts.join(', ');
  }

  function item(key: string, act: () => void): Item {
    const found = items.get(key);
    if (found !== undefined) return found;
    const textId = ctx.id();
    const removeId = ctx.id();
    const li = make(doc, 'li', 'sp-item');
    const text = label(doc, 'span', 'sp-item-text', '', { id: textId, 'data-text': '' });
    const remove = make(doc, 'button', 'sp-remove', { type: 'button', 'aria-labelledby': `${removeId} ${textId}` });
    remove.append(label(doc, 'span', 'sp-button-text', ctx.text('cart.remove'), { id: removeId }));
    remove.addEventListener('click', act, { signal: ctx.signal });
    li.append(text, ' ', remove);
    const made = { element: li, text, remove };
    items.set(key, made);
    return made;
  }

  function update(current: PickerState, locator: Locator): void {
    state = current;
    locate = locator;
    const hold = current.hold;
    const wanted: Item[] = [];
    for (const seat of hold?.seats ?? []) {
      const made = item(`seat ${seat.seatId}`, () => removeSeat(state?.hold?.seats.find((held) => held.seatId === seat.seatId) ?? seat));
      setText(made.text, seatText(current, seat));
      wanted.push(made);
    }
    for (const entry of hold?.places ?? []) {
      const made = item(`places ${entry.areaId}`, () => ctx.later(() => ctx.store.requestPlaces(entry.areaId, 0)));
      const known = current.categories[entry.category];
      const words = [entry.area, ctx.text('cart.places', { count: entry.quantity }), known?.name, known?.price].filter((word): word is string => word !== undefined);
      setText(made.text, words.join(', '));
      wanted.push(made);
    }
    const inPayment = hold?.state === 'locked';
    for (const made of wanted) setAttribute(made.remove, 'aria-disabled', inPayment ? 'true' : null);
    // Items that went: where one of them had the focus, it goes to the item after it, or before it, or to the button
    // that gives up the hold.
    const kept = new Set(wanted);
    const order = [...list.children];
    let refocus: HTMLElement | undefined;
    for (const [key, made] of [...items]) {
      if (kept.has(made)) continue;
      items.delete(key);
      if (made.element.contains(doc.activeElement)) {
        const at = order.indexOf(made.element);
        const after = order.slice(at + 1).find((li) => [...kept].some((other) => other.element === li));
        const before = order.slice(0, at).reverse().find((li) => [...kept].some((other) => other.element === li));
        refocus = [...kept].find((other) => other.element === (after ?? before))?.remove ?? release;
      }
      made.element.remove();
    }
    wanted.forEach((made, index) => {
      if (list.children[index] !== made.element) list.insertBefore(made.element, list.children[index] ?? null);
    });
    refocus?.focus();

    // A removal that waited for its section.
    for (const [seatId, sections] of [...removals]) {
      if (hold === null || !hold.seats.some((seat) => seat.seatId === seatId)) removals.delete(seatId);
      else if (locator(seatId) !== undefined) {
        removals.delete(seatId);
        ctx.later(() => ctx.store.toggleSeat(seatId));
      } else if (sections.every((id) => current.sections[id] !== undefined)) {
        // Loaded, and none of them has it: the hold's name led nowhere, and the store answers the tap as it does.
        removals.delete(seatId);
        ctx.later(() => ctx.store.toggleSeat(seatId));
      }
    }

    show(locked, inPayment);
    show(time.element, current.remainingSeconds !== null);
    setText(time.timer, current.remainingSeconds === null ? '' : clockText(current.remainingSeconds));
    // Empty only where the store is done: not between a release and a new hold, not while a hold is being read.
    show(empty, hold === null && !current.busy);
    const message = current.message;
    const offer = hold === null && current.busy && current.pending.add.length === 0 && message !== null && message.key.startsWith('code.');
    if (!offer && holdsFocusOf(startAgain)) heading.focus();
    show(startAgain, offer);
    setAttribute(release, 'aria-disabled', hold === null && !current.busy ? 'true' : null);
  }

  const holdsFocusOf = (element: HTMLElement): boolean => element === doc.activeElement;

  return { element, heading, update };
}

export interface OtherHold {
  element: HTMLElement;
  update: (state: PickerState) => void;
}

/** The buyer's other hold, which is in payment: its time left, and a button that gives it up. */
export function createOtherHold(ctx: ListContext): OtherHold {
  const { doc } = ctx;
  const headingId = ctx.id();
  const element = make(doc, 'div', 'sp-other', { role: 'group', 'aria-labelledby': headingId });
  const time = countdown(ctx);
  element.append(label(doc, 'h2', 'sp-heading', ctx.text('other.heading'), { id: headingId }), time.element, button(ctx, 'sp-release-other', ctx.text('other.release'), () => ctx.later(() => void ctx.store.releaseOtherHold())));
  element.hidden = true;

  function update(state: PickerState): void {
    const other = state.otherHold;
    show(element, other !== null);
    setText(time.timer, other === null ? '' : clockText(other.remainingSeconds));
  }

  return { element, update };
}
