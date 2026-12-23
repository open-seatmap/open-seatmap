// What the buyer holds, drawn from the hold as the service last answered it
// and never from their taps: each seat as the hold prints it (section, row,
// seat, category), each place of a standing area, with a button that gives it
// up; the time left; and the button that gives up the whole hold, which stays
// usable while there is a hold, also where seats cannot be chosen. Beside it,
// the buyer's other hold that is in payment, with its own time left and a
// button that gives it up.
//
// Two parts. The hold model (`createCartModel`) has no DOM: it works out at
// each drawing what the hold gained and lost, which the view says in its
// status region, and runs the removals that wait for a section. The cart
// (`createCart`) is the DOM drawn over it. A view whose host draws its own
// cart (`cart: 'host'`) makes the model and not the cart, so it says what it
// says, and removes what it removes, as a view with the cart does. What the
// cart offers is one rule for the toolkit's cart and a host's
// (`cartOffers`).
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
// opening that section, which loads its seats, and then removing it
// (`remove-seat.ts`). Which section is the store's to say (`holdSections`);
// the name the hold prints is only shown, and never looked up.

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

/** An item of the hold: a seat, or the places of a standing area; its key, its text, and what it is. */
export interface CartEntry {
  key: string;
  text: string;
  seatId?: string;
  areaId?: string;
}

/**
 * What a host that draws its own cart offers, by the rules the toolkit's cart
 * draws by: each is what that cart shows for the state.
 */
export interface CartOffers {
  /** Start again: no hold, the store busy with no seat on its way, and its message a code's (a hold to resume that cannot be read). It releases by the id the store was given. */
  startAgain: boolean;
  /** Give up all seats: a hold, or a busy store. */
  giveUp: boolean;
  /** The hold is in payment (`locked`): the note `code.HOLD_LOCKED` shows. */
  locked: boolean;
  /** Seats can be chosen and the hold is not locked: else every Remove is `aria-disabled`, and a press on one says why. */
  removable: boolean;
}

/** What the cart offers for a state: the toolkit's cart shows exactly this, and a host's cart reads it. */
export function cartOffers(state: PickerState): CartOffers {
  const { hold, message } = state;
  const locked = hold?.state === 'locked';
  return {
    startAgain: hold === null && state.busy && state.pending.add.length === 0 && message !== null && message.key.startsWith('code.'),
    giveUp: hold !== null || state.busy,
    locked,
    removable: state.selectable && !locked,
  };
}

/** The hold model of a view: what the hold gained and lost at each drawing, and the removals that wait for a section. */
export interface CartModel {
  /** Works out the hold's items for a state, and what changed since the last drawing; runs the removals whose section is loaded. */
  update: (state: PickerState, locate: Locator) => CartChange;
  /** The hold's items, in the hold's order, as the last drawing worked them out. */
  entries: () => readonly CartEntry[];
  /** The state and the locator of the last drawing; no state before the first. */
  last: () => { state: PickerState | undefined; locate: Locator };
  /** Removes a seat once its section is loaded: the seat waits for it, and the section is opened. */
  wait: (seatId: string, sectionId: string) => void;
}

/** The hold model. `open` opens a section of the view, where a seat of the hold is to be removed from a section not loaded. */
export function createCartModel(ctx: ListContext, open: (placeId: string) => void): CartModel {
  /** The items of the hold at the last drawing, by key, in the order each first came, with how many places as last worked out. */
  const known = new Map<string, { entry: CartEntry; quantity?: number }>();
  let current: CartEntry[] = [];
  /** Seats to remove once their section is loaded, with that section. */
  const removals = new Map<string, string>();
  let state: PickerState | undefined;
  let locate: Locator = () => undefined;
  /** Whether a hold was worked out at the last drawing; `undefined` before the first. */
  let hadHold: boolean | undefined;

  /** What an item of the cart says of a seat: as the hold prints it, with its flags, its category and its price. */
  function seatText(now: PickerState, seat: HeldSeat): string {
    // A seat at a table has no row, and its section is the table's name, which `section.name` is not for.
    const parts: string[] = [seat.row === undefined ? seat.section : ctx.text('section.name', { name: seat.section })];
    if (seat.row !== undefined) parts.push(ctx.text('row.name', { name: seat.row }));
    parts.push(ctx.text('seat.name', { name: seat.seat }));
    parts.push(...flagWords(ctx, now.holdFlags[seat.seatId] ?? []));
    const known = now.categories[seat.category];
    if (known?.name !== undefined) parts.push(known.name);
    if (known?.price !== undefined) parts.push(known.price);
    return ctx.join(parts);
  }

  function update(now: PickerState, locator: Locator): CartChange {
    state = now;
    locate = locator;
    const hold = now.hold;
    const added: Outcome[] = [];
    const removed: Outcome[] = [];
    const entries: CartEntry[] = [];
    for (const seat of hold?.seats ?? []) {
      const entry: CartEntry = { key: `seat ${seat.seatId}`, text: seatText(now, seat), seatId: seat.seatId };
      if (!known.has(entry.key)) added.push({ seatId: seat.seatId, text: entry.text });
      known.set(entry.key, { entry });
      entries.push(entry);
    }
    for (const place of hold?.places ?? []) {
      const category = now.categories[place.category];
      const words = [place.area, ctx.text('cart.places', { count: place.quantity }), category?.name, category?.price].filter((word): word is string => word !== undefined);
      const entry: CartEntry = { key: `places ${place.areaId}`, text: ctx.join(words), areaId: place.areaId };
      // More or fewer places of an area that was held: what is held now is what is said.
      const before = known.get(entry.key);
      if (before === undefined || before.quantity !== place.quantity) added.push({ text: entry.text });
      known.set(entry.key, { entry, quantity: place.quantity });
      entries.push(entry);
    }
    // Items that went, each with its text as it was last worked out.
    const kept = new Set(entries.map((entry) => entry.key));
    for (const [key, { entry }] of [...known]) {
      if (kept.has(key)) continue;
      known.delete(key);
      const gone: Outcome = { text: entry.text };
      if (entry.seatId !== undefined) gone.seatId = entry.seatId;
      removed.push(gone);
    }
    current = entries;

    // A removal that waited for its section.
    for (const [seatId, sectionId] of [...removals]) {
      if (hold === null || !hold.seats.some((seat) => seat.seatId === seatId)) removals.delete(seatId);
      else if (locator(seatId) !== undefined) {
        removals.delete(seatId);
        ctx.later(() => ctx.store.toggleSeat(seatId));
      } else if (now.sections[sectionId] !== undefined) {
        // Loaded, and it does not have the seat: the store will not find it there either.
        removals.delete(seatId);
        ctx.later(() => ctx.say([ctx.text('cart.notFound')]));
      }
    }

    const first = hadHold === undefined;
    const changed = !first && (added.length > 0 || removed.length > 0 || hadHold !== (hold !== null));
    const appeared = hadHold === false && hold !== null;
    hadHold = hold !== null;
    return first ? { added: [], removed: [], changed: false, appeared: false } : { added, removed, changed, appeared };
  }

  return {
    update,
    entries: () => current,
    last: () => ({ state, locate }),
    wait: (seatId, sectionId) => {
      removals.set(seatId, sectionId);
      open(sectionId);
    },
  };
}

interface Item {
  element: HTMLLIElement;
  text: HTMLElement;
  remove: HTMLButtonElement;
}

export interface Cart {
  element: HTMLElement;
  /** The cart's heading, which takes the focus where the control that had it went away. */
  heading: HTMLElement;
  /** Draws the cart from a state, and the hold's items as the model worked them out for it. */
  update: (state: PickerState) => void;
}

/** A countdown that is seen and not read out: a timer, which is not live, named by `countdown.label`. */
function countdown(ctx: ListContext): { element: HTMLElement; timer: HTMLElement } {
  const labelId = ctx.id();
  const element = make(ctx.doc, 'p', 'sp-countdown');
  const timer = label(ctx.doc, 'span', 'sp-timer', '', { role: 'timer', 'aria-live': 'off', 'aria-labelledby': labelId });
  element.append(label(ctx.doc, 'span', 'sp-countdown-label', ctx.text('countdown.label'), { id: labelId }), ' ', timer);
  return { element, timer };
}

/**
 * The toolkit's cart, drawn over the hold model, its offers by `cartOffers`. `remove` is the cart's Remove of a seat
 * (`remove-seat.ts`); a Remove of places asks for none of them.
 */
export function createCart(ctx: ListContext, model: CartModel, remove: (seatId: string) => void): Cart {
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

  function item(entry: CartEntry): Item {
    const found = items.get(entry.key);
    if (found !== undefined) return found;
    const textId = ctx.id();
    const removeId = ctx.id();
    const li = make(doc, 'li', 'sp-item');
    const text = label(doc, 'span', 'sp-item-text', '', { id: textId, 'data-text': '' });
    const removeButton = make(doc, 'button', 'sp-remove', { type: 'button', 'aria-labelledby': `${removeId} ${textId}` });
    removeButton.append(label(doc, 'span', 'sp-button-text', ctx.text('cart.remove'), { id: removeId }));
    const { seatId, areaId } = entry;
    if (seatId !== undefined) removeButton.addEventListener('click', () => remove(seatId), { signal: ctx.signal });
    else if (areaId !== undefined) removeButton.addEventListener('click', () => ctx.act(() => ctx.store.requestPlaces(areaId, 0)), { signal: ctx.signal });
    li.append(text, ' ', removeButton);
    const made: Item = { element: li, text, remove: removeButton };
    items.set(entry.key, made);
    return made;
  }

  function update(current: PickerState): void {
    const hold = current.hold;
    const offers = cartOffers(current);
    const wanted = model.entries().map((entry) => {
      const made = item(entry);
      setText(made.text, entry.text);
      return made;
    });
    // Nothing can be given up seat by seat while the hold is in payment or seats cannot be chosen: the store says why.
    for (const made of wanted) setAttribute(made.remove, 'aria-disabled', offers.removable ? null : 'true');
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

    show(locked, offers.locked);
    show(time.element, current.remainingSeconds !== null);
    setText(time.timer, current.remainingSeconds === null ? '' : ctx.clock(current.remainingSeconds));
    // Empty only where the store is done: not between a release and a new hold, not while a hold is being read. While
    // it is not done, the line keeps its place: `data-waiting` hides it from the eye (`picker.css`), and `aria-hidden`
    // from a screen reader.
    const waiting = hold === null && current.busy;
    show(empty, hold === null);
    setAttribute(empty, 'data-waiting', waiting ? '' : null);
    setAttribute(empty, 'aria-hidden', waiting ? 'true' : null);
    if (!offers.startAgain && startAgain === doc.activeElement) heading.focus();
    show(startAgain, offers.startAgain);
    setAttribute(release, 'aria-disabled', offers.giveUp ? null : 'true');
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
