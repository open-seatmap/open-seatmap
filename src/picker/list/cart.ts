// What the buyer holds, drawn from the hold as the service last answered it
// and never from their taps: each seat as the hold prints it (section, row,
// seat, category), each place of a standing area, with a button that gives it
// up; the time left; and the button that gives up the whole hold, which stays
// usable while there is a hold, also where seats cannot be chosen. Beside it,
// the buyer's other hold that is in payment, with its own time left and a
// button that gives it up.
//
// A hold that is locked is shown as it is, and nothing is sent for it; its
// remove buttons, like every remove button while seats cannot be chosen, are
// `aria-disabled`, and a press on one says why. Where a hold that was to be
// resumed cannot be read, the store shows none and owes a read of it: the
// cart offers to start again, which is a release by the id the store was
// given. Between a release and the new hold of a swap the store shows no hold
// for one round trip: the cart says nothing of being empty while the store is
// busy, and the focus stays where the buyer is. The line that says the cart
// is empty keeps its place meanwhile, unseen and unread, so that what is
// below it does not move when it is said: at the start, the places would move
// down when the first look for the buyer's hold is answered, and a tap made
// in that moment would land on something else.
//
// A seat of the hold in a section the buyer has not opened is removed by
// opening that section, which loads its seats, and then removing it. Which
// section is the store's to say (`holdSections`); the name the hold prints is
// only shown, and never looked up.

import type { HeldSeat } from '../adapter';
import type { PickerState } from '../api';
import { button, label, make, setAttribute, setText, show, type ListContext } from './dom';
import { flagWords } from './section';

/** Where the seats of the loaded chart are: a seat id, and the section or table it is in. */
export type Locator = (seatId: string) => string | undefined;

/** An item of the cart that came, went or changed in a drawing: its text, and its seat where it is one. */
export interface Outcome {
  seatId?: string;
  text: string;
}

/** What changed in the cart at one drawing: nothing, where the hold's seats and places are what they were. */
export interface CartChange {
  added: Outcome[];
  removed: Outcome[];
  /** Whether the hold's seats or places, or whether there is a hold at all, changed. */
  changed: boolean;
  /** Whether a hold appeared where there was none. */
  appeared: boolean;
}

interface Item {
  element: HTMLLIElement;
  text: HTMLElement;
  remove: HTMLButtonElement;
  seatId?: string;
  /** For places: how many, as last drawn. */
  quantity?: number;
}

export interface Cart {
  element: HTMLElement;
  /** The cart's heading, which takes the focus where the control that had it went away. */
  heading: HTMLElement;
  update: (state: PickerState, locate: Locator) => CartChange;
}

/** A countdown that is seen and not read out: a timer, which is not live, named by `countdown.label`. */
function countdown(ctx: ListContext): { element: HTMLElement; timer: HTMLElement } {
  const labelId = ctx.id();
  const element = make(ctx.doc, 'p', 'sp-countdown');
  const timer = label(ctx.doc, 'span', 'sp-timer', '', { role: 'timer', 'aria-live': 'off', 'aria-labelledby': labelId });
  element.append(label(ctx.doc, 'span', 'sp-countdown-label', ctx.text('countdown.label'), { id: labelId }), ' ', timer);
  return { element, timer };
}

/** The cart. `open` opens a section of the list, where a seat of the hold is to be removed from a section not loaded. */
export function createCart(ctx: ListContext, open: (placeId: string) => void): Cart {
  const { doc } = ctx;
  const headingId = ctx.id();
  const element = make(doc, 'div', 'sp-cart');
  const heading = label(doc, 'h2', 'sp-heading', ctx.text('cart.heading'), { id: headingId, tabindex: '-1' });
  const locked = label(doc, 'p', 'sp-note', ctx.text('code.HOLD_LOCKED'));
  const time = countdown(ctx);
  const empty = label(doc, 'p', 'sp-empty', ctx.text('cart.empty'));
  const list = make(doc, 'ul', 'sp-items');
  const startAgain = button(ctx, 'sp-start-again', ctx.text('hold.startAgain'), () => ctx.act(() => void ctx.store.releaseHold()));
  const release = button(ctx, 'sp-release', ctx.text('cart.release'), () => ctx.act(() => void ctx.store.releaseHold()));
  element.append(heading, locked, time.element, empty, list, startAgain, release);
  const items = new Map<string, Item>();
  /** Seats to remove once their section is loaded, with that section. */
  const removals = new Map<string, string>();
  let state: PickerState | undefined;
  let locate: Locator = () => undefined;
  /** Whether a hold was drawn at the last drawing; `undefined` before the first. */
  let hadHold: boolean | undefined;

  function removeSeat(seatId: string): void {
    const current = state;
    if (current === undefined || locate(seatId) !== undefined) {
      ctx.act(() => ctx.store.toggleSeat(seatId), undefined, true);
      return;
    }
    const sectionId = current.holdSections[seatId];
    if (sectionId === undefined) {
      // The store found the seat in no section of the chart: it cannot be removed on its own, and the buyer is told.
      ctx.say([ctx.text('cart.notFound')]);
      return;
    }
    // A seat of a section that is not loaded, of a split chart: its section is opened, and the seat is removed once
    // its seats are there. A press while seats cannot be chosen is answered at once, with the reason.
    if (!current.selectable || current.hold?.state === 'locked') {
      ctx.act(() => ctx.store.toggleSeat(seatId), undefined, true);
      return;
    }
    // The press says that it waits for the section, and why where the store said why: each press asks for the section
    // again, at once.
    removals.set(seatId, sectionId);
    const why = current.message !== null && current.message.key.startsWith('code.') ? [ctx.text(current.message.key, current.message.vars)] : [];
    ctx.say([...why, ctx.text('status.loading')]);
    open(sectionId);
  }

  /** What an item of the cart says of a seat: as the hold prints it, with its flags, its category and its price. */
  function seatText(current: PickerState, seat: HeldSeat): string {
    // A seat at a table has no row, and its section is the table's name, which `section.name` is not for.
    const parts: string[] = [seat.row === undefined ? seat.section : ctx.text('section.name', { name: seat.section })];
    if (seat.row !== undefined) parts.push(ctx.text('row.name', { name: seat.row }));
    parts.push(ctx.text('seat.name', { name: seat.seat }));
    parts.push(...flagWords(ctx, current.holdFlags[seat.seatId] ?? []));
    const known = current.categories[seat.category];
    if (known?.name !== undefined) parts.push(known.name);
    if (known?.price !== undefined) parts.push(known.price);
    return ctx.join(parts);
  }

  function item(key: string, act: () => void, seatId?: string): { made: Item; fresh: boolean } {
    const found = items.get(key);
    if (found !== undefined) return { made: found, fresh: false };
    const textId = ctx.id();
    const removeId = ctx.id();
    const li = make(doc, 'li', 'sp-item');
    const text = label(doc, 'span', 'sp-item-text', '', { id: textId, 'data-text': '' });
    const remove = make(doc, 'button', 'sp-remove', { type: 'button', 'aria-labelledby': `${removeId} ${textId}` });
    remove.append(label(doc, 'span', 'sp-button-text', ctx.text('cart.remove'), { id: removeId }));
    remove.addEventListener('click', act, { signal: ctx.signal });
    li.append(text, ' ', remove);
    const made: Item = { element: li, text, remove };
    if (seatId !== undefined) made.seatId = seatId;
    items.set(key, made);
    return { made, fresh: true };
  }

  function update(current: PickerState, locator: Locator): CartChange {
    state = current;
    locate = locator;
    const hold = current.hold;
    const added: Outcome[] = [];
    const removed: Outcome[] = [];
    const wanted: Item[] = [];
    for (const seat of hold?.seats ?? []) {
      const { made, fresh } = item(`seat ${seat.seatId}`, () => removeSeat(seat.seatId), seat.seatId);
      setText(made.text, seatText(current, seat));
      if (fresh) added.push({ seatId: seat.seatId, text: made.text.textContent ?? '' });
      wanted.push(made);
    }
    for (const entry of hold?.places ?? []) {
      const { made, fresh } = item(`places ${entry.areaId}`, () => ctx.act(() => ctx.store.requestPlaces(entry.areaId, 0)));
      const known = current.categories[entry.category];
      const words = [entry.area, ctx.text('cart.places', { count: entry.quantity }), known?.name, known?.price].filter((word): word is string => word !== undefined);
      setText(made.text, ctx.join(words));
      // More or fewer places of an area that was held: what is held now is what is said.
      if (fresh || made.quantity !== entry.quantity) added.push({ text: made.text.textContent ?? '' });
      made.quantity = entry.quantity;
      wanted.push(made);
    }
    const inPayment = hold?.state === 'locked';
    // Nothing can be given up seat by seat while the hold is in payment or seats cannot be chosen: the store says why.
    for (const made of wanted) setAttribute(made.remove, 'aria-disabled', inPayment || !current.selectable ? 'true' : null);
    // Items that went: where one of them had the focus, it goes to the item after it, or before it, or to the button
    // that gives up the hold.
    const kept = new Set(wanted);
    const order = [...list.children];
    let refocus: HTMLElement | undefined;
    for (const [key, made] of [...items]) {
      if (kept.has(made)) continue;
      items.delete(key);
      const gone: Outcome = { text: made.text.textContent ?? '' };
      if (made.seatId !== undefined) gone.seatId = made.seatId;
      removed.push(gone);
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
    for (const [seatId, sectionId] of [...removals]) {
      if (hold === null || !hold.seats.some((seat) => seat.seatId === seatId)) removals.delete(seatId);
      else if (locator(seatId) !== undefined) {
        removals.delete(seatId);
        ctx.later(() => ctx.store.toggleSeat(seatId));
      } else if (current.sections[sectionId] !== undefined) {
        // Loaded, and it does not have the seat: the store will not find it there either.
        removals.delete(seatId);
        ctx.later(() => ctx.say([ctx.text('cart.notFound')]));
      }
    }

    show(locked, inPayment);
    show(time.element, current.remainingSeconds !== null);
    setText(time.timer, current.remainingSeconds === null ? '' : ctx.clock(current.remainingSeconds));
    // Empty only where the store is done: not between a release and a new hold, not while a hold is being read. While
    // it is not done, the line keeps its place: `data-waiting` hides it from the eye (`picker.css`), and `aria-hidden`
    // from a screen reader.
    const waiting = hold === null && current.busy;
    show(empty, hold === null);
    setAttribute(empty, 'data-waiting', waiting ? '' : null);
    setAttribute(empty, 'aria-hidden', waiting ? 'true' : null);
    const message = current.message;
    const offer = hold === null && current.busy && current.pending.add.length === 0 && message !== null && message.key.startsWith('code.');
    if (!offer && startAgain === doc.activeElement) heading.focus();
    show(startAgain, offer);
    setAttribute(release, 'aria-disabled', hold === null && !current.busy ? 'true' : null);
    const first = hadHold === undefined;
    const changed = !first && (added.length > 0 || removed.length > 0 || hadHold !== (hold !== null));
    const appeared = hadHold === false && hold !== null;
    hadHold = hold !== null;
    return first ? { added: [], removed: [], changed: false, appeared: false } : { added, removed, changed, appeared };
  }

  return { element, heading, update };
}

export interface HoldSummary {
  element: HTMLElement;
  update: (state: PickerState) => void;
}

/**
 * One line of the hold, for the foot, which stays in sight: how many tickets it has, its seats and its places to
 * stand together; the time left as the cart shows it (the same field of the store, drawn in the same draw); and a
 * button that takes the focus to the cart. It is there while the hold has a seat, or a place held more than 0 times:
 * a place of quantity 0 is no ticket. Its time is text, not a second timer: the cart's is the timer of the page, and
 * neither is live, so the status region says what it said before.
 */
export function createHoldSummary(ctx: ListContext, toCart: () => void): HoldSummary {
  const { doc } = ctx;
  const element = make(doc, 'div', 'sp-summary');
  const count = label(doc, 'span', 'sp-summary-count', '');
  const time = { element: make(doc, 'span', 'sp-countdown'), timer: label(doc, 'span', 'sp-timer', '') };
  time.element.append(label(doc, 'span', 'sp-countdown-label', ctx.text('countdown.label')), ' ', time.timer);
  element.append(count, time.element, button(ctx, 'sp-to-cart', ctx.text('cart.heading'), toCart));
  element.hidden = true;

  function update(state: PickerState): void {
    const hold = state.hold;
    const held = (hold?.seats.length ?? 0) + (hold?.places ?? []).reduce((sum, entry) => sum + entry.quantity, 0);
    show(element, held > 0);
    setText(count, held > 0 ? ctx.text('cart.count', { count: held }) : '');
    show(time.element, held > 0 && state.remainingSeconds !== null);
    setText(time.timer, held > 0 && state.remainingSeconds !== null ? ctx.clock(state.remainingSeconds) : '');
  }

  return { element, update };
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
  element.append(label(doc, 'h2', 'sp-heading', ctx.text('other.heading'), { id: headingId }), time.element, button(ctx, 'sp-release-other', ctx.text('other.release'), () => ctx.act(() => void ctx.store.releaseOtherHold())));
  element.hidden = true;

  function update(state: PickerState): void {
    const other = state.otherHold;
    show(element, other !== null);
    setText(time.timer, other === null ? '' : ctx.clock(other.remainingSeconds));
  }

  return { element, update };
}
