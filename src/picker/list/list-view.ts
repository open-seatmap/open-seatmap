// The list mode of the picker: the whole purchase with a keyboard and a
// screen reader, best available included. It is drawn from the store's state
// and nothing else, with DOM calls only, and every word it shows is a text of
// `strings.ts`, the host's where it gave one, or a name of the chart, a price
// of the host, a printed name of the hold, each shown as given.
//
// From the top: in a picker, the bar that holds the switch of its views;
// Best available seats, a row that shows and hides the best-available form
// (`forms.ts`) under it, shown at first; the key of the marks the list shows
// (`key.ts`); the places of the chart (`section.ts`); the cart (`cart.ts`);
// and, at the foot, what the store's answers bring and
// take away: what is shown while the map loads, is unavailable, or cannot be
// chosen from; the question about a wheelchair space (`forms.ts`); the
// buyer's other hold in payment (`cart.ts`); the status region
// (`announce.ts`); and one line of the hold, with its time left (`cart.ts`).
// The map's view has the map first, then the form. Where the host draws its
// own cart (`cart: 'host'`), the cart and the line of the hold are left out,
// and the hold model beneath them stays (`cart.ts`): what the hold gained and
// lost is said all the same, and a removal that waits for a section is made.
// Nothing above the places changes its height when the store answers (the
// form does not; the key keeps the room of a taken seat's entry and of one on
// its way while it does not show them; and the cart, which grows with a hold,
// is below them), so that a seat does not move under the buyer's finger
// between two presses. The
// foot stays in sight at the bottom of the view and takes at most 40% of its
// height, scrolling inside itself beyond that (`picker.css`); a question that
// opens is scrolled to its top. The controls keep a scroll margin of its
// height, so that it never covers the one that has the keyboard's focus. The
// styles are `picker.css`, and the theme is set on the container
// (`apply-theme.ts`).
//
// The list restricts nothing by itself. Every act asks the store, and what
// the store refuses it says in its message, which the status region speaks.
// What the store has no message for, the list says: the outcome of each seat
// the buyer pressed, once the store has an answer for it; the seats and
// places a request held or gave up, as the cart names them; that the cart is
// empty after the hold ended; and, for a press that changed nothing, the
// reason again.

import type { SeatFlag } from '../../format/index';
import type { Hold } from '../adapter';
import type { PickerOptions, PickerState, PickerStore } from '../api';
import { flagBits } from '../canvas/seat-index';
import { formatString } from '../strings';
import { createAnnouncer } from './announce';
import { applyTheme, keepTheme } from './apply-theme';
import { createCart, createCartModel, createHoldSummary, createOtherHold } from './cart';
import { button, clockValues, holdsFocus, label, listColours, make, setAttribute, setText, show, type ListContext } from './dom';
import { createBestForm, createQuestion } from './forms';
import { KEY_MARKS, keyItem, takenByOthers } from './key';
import { removeSeat } from './remove-seat';
import { createPlaces, type Places } from './section';

/** Mounts in one document, counted, so that the ids of two lists never meet. */
let mounts = 0;

/**
 * What draws the places of the chart in a view, and is handed a press of a
 * seat to pass on: the list's sections and tables (`createPlaces`), or the
 * drawn map. Everything else of a view is the list's own.
 */
export type PlacesMaker = (ctx: ListContext, tap: (seatId: string) => void) => Places;

/**
 * A view in a picker, and what the picker does through it. Each act is the
 * view's own: said as a press in the view is said, through every check of
 * the store and its questions, in the view's foot. A picker calls none of
 * them once it has unmounted the view.
 */
export interface MountedView {
  /** The view's root. */
  element: HTMLElement;
  /** Where a picker puts the switch of its views, first: the start of the map's bar, or the list's own bar where it was asked for one. */
  bar?: HTMLElement;
  /** The slot under the bar for an element of the host's (`setOverlay`); the list has none. */
  slot?: HTMLElement;
  /** An act of the buyer's, as a press in the view is one; `seatId` is the seat it is about, whose outcome is said. */
  act: (run: () => void, seatId?: string) => void;
  /** What the cart's Remove of a seat does. */
  removeSeat: (seatId: string) => void;
  /** What the cart's Give up all seats does. */
  giveUp: () => void;
  /** Opens the best-available form, with a category chosen where it offers it, and puts the focus in it. */
  openBest: (category?: string) => void;
  /**
   * Closes the best-available form where it is open: the map's or the 3D view's popover, the focus that was in it going
   * back as the Escape key gives it; the list's row, the focus that was in its form going to the row. Holds nothing.
   */
  closeBest: () => void;
  /** Whether the view is shown: hidden, the map closes its sections and its popover. */
  setShown: (shown: boolean) => void;
  /** Unmounts the view, as `mountListView`'s answer does. */
  unmount: () => void;
}

/** The room kept above an element scrolled to the top of the foot, in CSS px: a focus ring reaches 5 px out (`picker.css`). */
const RING_ROOM = 6;

/** What in the foot takes the keyboard's focus in the order of Tab, where it is shown. */
const CONTROLS = 'button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])';

/** The store's texts that say already that the buyer's seats are gone: no empty cart is said after them. */
const GONE = new Set<string>(['countdown.ended', 'hold.booked', 'code.HOLD_ENDED', 'code.HOLD_NOT_FOUND', 'code.HOLD_NOT_YOURS']);

/**
 * Whether an act changed nothing a buyer is to be told of: what the store
 * says, what is on its way, the hold, the question, the host's question,
 * whether the store is busy, whether it is ready, and whether there is
 * another hold. The store keeps each of these the same while it is
 * unchanged, but works the time left out again at every publish: a press
 * that lands after a second whose tick has not run yet makes a new state,
 * and is still a press that changed nothing.
 */
const unchanged = (before: PickerState, after: PickerState): boolean =>
  before.message === after.message &&
  before.pending === after.pending &&
  before.hold === after.hold &&
  before.confirmation === after.confirmation &&
  before.awaitingHost === after.awaitingHost &&
  before.busy === after.busy &&
  before.status === after.status &&
  (before.otherHold === null) === (after.otherHold === null);

/**
 * Draws the list of a store into `container`, and keeps it drawn as the
 * store changes. `options` are the options the store was made with: the list
 * reads its strings, its theme and its category texts. The store is the
 * host's to start and to stop.
 *
 * The answer unmounts the list: it ends the subscription, removes every
 * listener and every node the list added, and gives the container back the
 * inline values of the theme's properties it had before. Where the focus is
 * in the list then, it goes back to the element that had it when the list was
 * mounted, where that is outside the container and still in the document, as
 * a keyboard user came from there; and else it is left to the host, which
 * knows what it shows in place of the list and puts the focus there.
 */
export function mountListView(container: HTMLElement, store: PickerStore, options: PickerOptions): () => void {
  return mountView(container, store, options, createPlaces, 'list').unmount;
}

/**
 * A view of a store: the list's status region, its notices, the question
 * about a wheelchair space, the other hold, the cart and the best-available
 * form, with the places `makePlaces` draws: in the list the row of Best
 * available seats with the form under it, and the key, first, then the
 * places; in the map the places first, then the form; then the cart, and
 * the notices, the question, the other hold, the status region and a line of
 * the hold at the foot. The root is `.sp-list`, `.sp-list.sp-map-view` for
 * the map, and `.sp-list.sp-venue-mode` for the 3D view of the venue, whose
 * parts are in the map's order. The map and the 3D view keep the form in a
 * popover of their own (`Places.bestHome`). `bar`: where the places have no bar of their
 * own, the view makes one at its top (`.sp-list-bar`), for the switch of a
 * picker's views. The answer is the view's controller; its `unmount` is
 * `mountListView`'s answer.
 */
export function mountView(container: HTMLElement, store: PickerStore, options: PickerOptions, makePlaces: PlacesMaker, kind: 'list' | 'map' | 'venue', bar = false): MountedView {
  const doc = container.ownerDocument;
  const controller = new AbortController();
  const prefix = `sp${(mounts += 1)}-`;
  const opener = doc.activeElement instanceof HTMLElement && doc.activeElement !== doc.body && !container.contains(doc.activeElement) ? doc.activeElement : null;
  let serial = 0;
  let drawing = false;
  let again = false;
  let gone = false;
  const acts: (() => void)[] = [];
  /** The seats the buyer pressed, whose outcome is said once the store has an answer for each, in the order pressed. */
  const watched = new Set<string>();
  /** The hold ended while the store was still busy: that the cart is empty is said once the store is done, if it is. */
  let emptyOwed = false;
  /**
   * The buyer did something that the store is not done with. A hold that
   * appears where there was none is said only then: one that comes by itself
   * (read back at the start, after the list was mounted) is not, as one the
   * list finds at its first drawing is not.
   */
  let outstanding = false;
  /** An act of the buyer is under way: its seat is said when it is done. */
  let acting = false;
  /** Whether the view is shown: a picker hides the views it does not show, and only the view shown says whether its form is open. */
  let shownNow = true;
  /** What the view last told the store of its form. */
  let told: boolean | undefined;
  // Read once: the host draws the cart, and the view leaves out its DOM.
  const hostCart = options.cart === 'host';

  const text: ListContext['text'] = (key, vars) => formatString(options.strings, key, vars);
  const ctx: ListContext = {
    doc,
    store,
    options,
    signal: controller.signal,
    text,
    id: () => `${prefix}${(serial += 1)}`,
    redraw: () => render(),
    later: (act) => {
      if (drawing) acts.push(act);
      else act();
    },
    act: (run, seatId, onSeat) => act(run, seatId, onSeat),
    say: (texts) => announcer.say(texts),
    join: (parts) => parts.join(text('text.separator')),
    clock: (seconds) => text('countdown.time', clockValues(seconds)),
    looseFocus: () => doc.activeElement === null || doc.activeElement === doc.body || doc.activeElement === home(),
    focusHome: () => home().focus(),
    bestChanged: () => tellBest(),
  };

  const restoreTheme = keepTheme(container);
  applyTheme(container, options.theme ?? {});
  const root = make(doc, 'div', kind === 'list' ? 'sp-list' : kind === 'map' ? 'sp-list sp-map-view' : 'sp-list sp-venue-mode');
  const announcer = createAnnouncer(ctx);
  const notice = make(doc, 'div', 'sp-notice', { tabindex: '-1' });
  const noticeText = label(doc, 'p', 'sp-notice-text', '');
  const retry = button(ctx, 'sp-retry', text('status.retry'), () =>
    ctx.act(() => {
      store.stop();
      store.start();
    }),
  );
  notice.append(noticeText, retry);
  const question = createQuestion(ctx);
  const other = createOtherHold(ctx);
  const places = makePlaces(ctx, (seatId) => ctx.act(() => store.toggleSeat(seatId), seatId));
  // The hold model in every view; the cart drawn over it, and the line of the hold, unless the host draws its own.
  const model = createCartModel(ctx, (placeId) => places.open(placeId));
  const cart = hostCart ? undefined : createCart(ctx, model, (seatId) => removeSeat(ctx, model, seatId));
  const best = createBestForm(ctx);
  // The list's top: Best available seats, a row that shows and hides the form under it, open at first; then the key of
  // the marks the list shows (`drawKey`). The key is the eye's, as the marks are: a screen reader hears each seat's
  // flags and state in its name, and nothing of the key.
  let bestOpen = true;
  let bestRow: HTMLButtonElement | undefined;
  const top: HTMLElement[] = [];
  const keyItems: HTMLElement[] = [];
  if (kind === 'list') {
    bestRow = button(ctx, 'sp-best-row', text('best.heading'), () => {
      bestOpen = !bestOpen;
      render();
    });
    bestRow.setAttribute('aria-controls', (best.element.id = ctx.id()));
    const legend = make(doc, 'ul', 'sp-legend', { 'aria-hidden': 'true' });
    const colours = listColours();
    for (const mark of KEY_MARKS) keyItems.push(keyItem(doc, mark.state, mark.flags, text(mark.key), colours));
    legend.append(...keyItems);
    top.push(bestRow, best.element, legend);
  }
  const summary = cart === undefined ? undefined : createHoldSummary(ctx, () => cart.heading.focus());
  // The best-seats form, whose height no answer of the store changes: first in the list, a few presses of Tab from the
  // top and not behind every place; after the map in the map's view, so that a phone's first screen shows the whole
  // canvas, its places being three buttons of Tab. Then the cart, which grows and shrinks with the hold; and at the
  // foot, below everything a buyer presses in a row, what a store's answer brings or takes away, and one line of the
  // hold.
  // A group, so that it can be named while it is a stop of Tab itself (`keepFootReachable`): its role stays, and only
  // its name and its place in the order of Tab come and go, so that the status region in it is never made anew.
  const foot = make(doc, 'div', 'sp-foot', { role: 'group' });
  foot.append(notice, question.element, other.element, announcer.region, ...(summary === undefined ? [] : [summary.element]));
  /**
   * Where the focus goes where the control that had it went away: the heading of the cart; and where the host draws the
   * cart, the foot, which takes the focus from a script then (`keepFootReachable`).
   */
  const home = (): HTMLElement => cart?.heading ?? foot;
  // The map and the 3D view keep the form in a popover of their own, which Best available seats opens from their bar.
  if (places.bestHome !== undefined) places.bestHome.append(best.element);
  // A picker's switch goes first in the places' bar, or in one of the view's own at its top.
  const ownBar = places.barHome === undefined && bar ? make(doc, 'div', 'sp-list-bar') : undefined;
  root.append(
    ...(ownBar === undefined ? [] : [ownBar]),
    ...(places.bestHome !== undefined ? [places.element] : kind === 'list' ? [...top, places.element] : [places.element, best.element]),
    ...(cart === undefined ? [] : [cart.element]),
    foot,
  );
  container.append(root);
  // The foot stays in sight at the bottom of the view, over what is below it, and takes at most 40% of the view's
  // height: what does not fit scrolls inside it (`picker.css`). The picker's controls keep a scroll margin of its
  // height, so that a control the browser scrolls to for the keyboard is never under it. The height is taken as the
  // view draws the foot, and from an observer as the page changes it (its width, the size of text), which says so only
  // at the next frame. Both take its border box, so that a border or a padding a host gives it counts: a frame a host
  // makes shorter by this height then leaves room for all of it. A browser that tells no border box has the foot's box
  // read as the view reads it.
  const footHeight = (height: number): void => {
    root.style.setProperty('--sp-foot-height', `${Math.ceil(Number.isFinite(height) ? height : 0)}px`);
  };
  const Observer = doc.defaultView?.ResizeObserver;
  const footObserver =
    typeof Observer === 'function'
      ? new Observer((entries) => {
          entries.forEach((entry) => footHeight(entry.borderBoxSize?.[0]?.blockSize ?? entry.target.getBoundingClientRect().height));
          keepFootReachable();
        })
      : undefined;
  footObserver?.observe(foot, { box: 'border-box' });
  controller.signal.addEventListener(
    'abort',
    () => {
      footObserver?.disconnect();
      root.style.removeProperty('--sp-foot-height');
    },
    { once: true },
  );

  let lastStatus: PickerState['status'] | undefined;
  let heldOf: { hold: Hold | null; seats: ReadonlySet<string> } = { hold: null, seats: new Set() };
  let locatorOf: { from: unknown[]; seats: Map<string, string>; flags: number } = { from: [], seats: new Map(), flags: 0 };
  /**
   * Whether the chart of this index came split, which is told once, as its index comes: a section of the index that
   * is not read with it. The flags a split chart shows grow as its sections are read; a whole chart's never change.
   */
  let splitOf: { index: PickerState['index']; split: boolean } = { index: null, split: false };

  /**
   * Why a press changed nothing: the store's message, or that seats cannot be chosen. A press on a seat that changed
   * nothing on a map whose seats can be chosen, with nothing said, was not taken: the store is stopped, or not
   * started. That too is that seats cannot be chosen right now.
   */
  function reasonOf(state: PickerState, onSeat: boolean): string | undefined {
    if (state.message !== null) return text(state.message.key, state.message.vars);
    if (state.status === 'ready' && !state.selectable) return text('status.viewOnly');
    if (onSeat) return text('code.NOT_ON_SALE');
    return undefined;
  }

  function act(run: () => void, seatId?: string, onSeat = seatId !== undefined): void {
    if (gone) return;
    const before = store.getState();
    if (seatId !== undefined) watched.add(seatId);
    // The seat pressed is said once, when the act is done: not in a drawing of the store's change inside it, and then
    // again with the reason.
    acting = true;
    try {
      run();
    } finally {
      acting = false;
    }
    const after = store.getState();
    if (unchanged(before, after)) {
      // Nothing changed, so nothing of the store's is read out again: the list says why, and of which seat.
      if (seatId !== undefined) watched.delete(seatId);
      const name = seatId === undefined ? undefined : places.seatName(seatId);
      const texts = [reasonOf(after, onSeat), name].filter((line): line is string => line !== undefined);
      if (texts.length > 0) announcer.say(texts);
    }
    // Only an act the store took, by more than what it says, asks for a hold: a refusal explains no hold that appears.
    // One that waits for the host's answer was taken, and the hold it asks for may come long after.
    if (before.pending !== after.pending || before.hold !== after.hold || before.busy !== after.busy || before.awaitingHost !== after.awaitingHost) outstanding = true;
    render();
  }

  /** Where each seat of the loaded chart is: the sections that are loaded, and the tables; and the bits of the flags of their seats (`flagBits`). */
  function locator(state: PickerState): (seatId: string) => string | undefined {
    const from = [state.sections, state.index];
    if (!from.every((value, index) => value === locatorOf.from[index])) {
      const seats = new Map<string, string>();
      let flags = 0;
      const add = (seat: { id: string; flags: readonly SeatFlag[] }, placeId: string): void => {
        seats.set(seat.id, placeId);
        flags |= flagBits(seat.flags);
      };
      for (const [id, section] of Object.entries(state.sections)) for (const row of section?.rows ?? []) for (const seat of row.seats) add(seat, id);
      for (const level of state.index?.levels ?? []) for (const table of level.tables ?? []) for (const seat of table.seats) add(seat, table.id);
      locatorOf = { from, seats, flags };
    }
    const { seats } = locatorOf;
    return (seatId) => seats.get(seatId);
  }

  /**
   * The list's key: each mark of `KEY_MARKS` the list shows, the buyer's always; a flag's where a seat the store has
   * read has it; a taken seat's where a place the store reads has one not of the buyer's hold (`takenByOthers`), and a
   * seat's on its way while one is. An entry not shown is kept laid out and unseen, so that the key's height changes
   * with no press of a seat: a flag's too on a split chart, whose next section read may bring the flag. A whole chart's
   * flags are known with its index, and a flag's entry no seat of it has is left out.
   */
  function drawKey(state: PickerState): void {
    if (state.index !== splitOf.index) {
      splitOf = { index: state.index, split: (state.index?.levels ?? []).some((level) => (level.sections ?? []).some((section) => state.sections[section.id] === undefined)) };
    }
    const has = { taken: Object.values(state.taken).some((seats) => takenByOthers(seats, heldOf.seats, state.pending.add)), pending: state.pending.add.length > 0, flags: locatorOf.flags };
    KEY_MARKS.forEach((mark, index) => {
      const item = keyItems[index];
      if (item === undefined) return;
      const shown = mark.when(has);
      show(item, shown || mark.flags.length === 0 || splitOf.split);
      if (shown) item.style.removeProperty('visibility');
      else item.style.setProperty('visibility', 'hidden');
    });
  }

  function drawNotice(state: PickerState): void {
    let shown = '';
    if (state.status === 'loading') shown = text('status.loading');
    else if (state.status === 'unavailable') shown = state.message === null ? text('status.unavailable') : '';
    // Where the store's message says it already, it is not said twice.
    else if (!state.selectable && state.message?.key !== 'status.viewOnly') shown = text('status.viewOnly');
    setText(noticeText, shown);
    show(noticeText, shown !== '');
    // The button to try again goes once the store is started: the focus stays where the buyer can read what follows.
    if (state.status !== 'unavailable' && retry === doc.activeElement && shown !== '') notice.focus();
    // Offered once the store has stopped for good: while it reads the map again by itself, it is already trying.
    show(retry, state.status === 'unavailable' && state.retrying === undefined);
    show(notice, shown !== '' || state.status === 'unavailable');
  }

  function draw(state: PickerState): void {
    const focused = holdsFocus(root, doc);
    // A question of the host's own is an act the store took, in whichever view the buyer made it: both views stay
    // mounted, and the one that is shown when the host answers says what its yes held.
    if (state.awaitingHost !== null) outstanding = true;
    if (heldOf.hold !== state.hold) heldOf = { hold: state.hold, seats: new Set((state.hold?.seats ?? []).map((seat) => seat.seatId)) };
    const lines: string[] = [];
    const time = announcer.update(state);
    if (time !== undefined) lines.push(time);
    drawNotice(state);
    other.update(state);
    best.update(state);
    if (bestRow !== undefined) {
      // The row goes with the form, where nothing can be asked for; closed, it keeps the form hidden.
      show(bestRow, !best.element.hidden);
      setAttribute(bestRow, 'aria-expanded', String(bestOpen));
      if (!bestOpen) show(best.element, false);
    }
    places.update(state, heldOf.seats);
    const change = model.update(state, locator(state));
    drawKey(state);
    cart?.update(state);
    // What the places have to say of themselves: that a place's seats are on their way, once.
    lines.push(...(places.takeSaid?.() ?? []));
    const asked = question.update(state, places.seatButton);
    summary?.update(state);
    // All that is in the foot is drawn: its height is the margin of a control the focus moves to from now on.
    footHeight(foot.getBoundingClientRect().height);
    keepFootReachable();
    // A question that opens is scrolled to the top of the foot, which may be shorter than what it holds: its first line
    // is in sight. Only as it opens: the buyer scrolls the foot from there.
    if (asked) toTopOfFoot(question.element);
    // The seats the buyer pressed, each once it is answered: not while the question about it is open, the picker's or
    // the host's, not while it is on its way.
    const pressed = new Set(watched);
    const atHost = state.awaitingHost?.kind === 'seat' ? state.awaitingHost.seatId : undefined;
    for (const seatId of acting ? [] : pressed) {
      if (state.confirmation?.seatId === seatId || atHost === seatId || state.pending.add.includes(seatId) || state.pending.remove.includes(seatId)) continue;
      const name = places.seatName(seatId);
      if (name !== undefined) lines.push(name);
      watched.delete(seatId);
    }
    // What the hold gained or lost that no press of a seat explains: a request for the best seats, places, another
    // window; and an empty cart once the hold has ended, unless the store is still busy with the next one.
    if (change.changed && state.hold === null) emptyOwed = true;
    if (state.hold !== null) emptyOwed = false;
    else if (emptyOwed && !state.busy) {
      // Not after a text of the store's that says the seats are gone already.
      if (state.message === null || !GONE.has(state.message.key)) lines.push(text('cart.empty'));
      emptyOwed = false;
    }
    // A hold that appears where there was none, and that no act of the buyer asked for, is not read out.
    if (change.changed && change.appeared && !outstanding) {
      // Nothing to say of it: the cart shows it.
    } else if (change.changed) {
      if (state.hold !== null) {
        for (const outcome of change.added) if (outcome.seatId === undefined || !pressed.has(outcome.seatId)) lines.push(ctx.join([outcome.text, text('seat.yours')]));
        for (const outcome of change.removed) if (outcome.seatId === undefined || !pressed.has(outcome.seatId)) lines.push(ctx.join([outcome.text, text('seat.free')]));
      }
    }
    // What was said of a hold that ended or changed is said no more.
    if (lines.length > 0 || change.changed) announcer.say(lines);
    // The store is done with what the buyer asked, and waits for no answer of the host about it.
    if (!state.busy && state.awaitingHost === null) outstanding = false;
    // The store was started again: what is open in the list is asked for again.
    if (state.status === 'ready' && lastStatus !== 'ready') ctx.later(() => places.reopen());
    lastStatus = state.status;
    // The control that had the focus went away, or is hidden now: the focus stays in the list, on the heading of the
    // cart, or on the foot where the host draws the cart. A browser would otherwise drop it on the page when it next
    // draws. A focus given to an element of the host's (the one that opened the map's popover, as it closes) stays there.
    const active = doc.activeElement;
    const hidden = active !== null && root.contains(active) && active.closest('[hidden]') !== null;
    if ((focused && (active === null || active === doc.body)) || hidden) home().focus();
    tellBest();
  }

  /**
   * The foot shows at most 40% of the view's height and scrolls inside itself (`picker.css`). While it holds more than
   * it shows and has no control of its own, which the keyboard would scroll it with, it is a stop of Tab itself, named
   * by `status.messages`: the arrows, Page Down and End scroll it to the end of what it says. It stops being one, and
   * loses the name, once it shows all it holds or has a control; where it had the focus then, the focus goes to the
   * cart's heading, as where any control that had it goes away. Where the host draws the cart, the foot is where the
   * focus goes: it keeps the name, takes the focus from a script whenever it is no stop of Tab (`tabindex="-1"`), and
   * keeps the focus it has. Asked at each draw, and when the observer says that the foot's size changed (the view's
   * height, the width, the size of text).
   */
  function keepFootReachable(): void {
    const more = foot.scrollHeight > foot.clientHeight + 1;
    const control = [...foot.querySelectorAll(CONTROLS)].some((element) => element.closest('[hidden]') === null);
    const stop = more && !control;
    setAttribute(foot, 'tabindex', stop ? '0' : hostCart ? '-1' : null);
    setAttribute(foot, 'aria-label', stop || hostCart ? text('status.messages') : null);
    if (!stop && doc.activeElement === foot && !hostCart) home().focus();
  }

  /**
   * Scrolls the foot so that an element of it is at its top, with the room of a focus ring above it. Then the page,
   * and a box of the host's that scrolls, are scrolled to the foot the least it takes: nothing where the foot is in
   * the view, so that the places stay where they are; and where it is not (a box whose bottom is below the screen's),
   * just enough to bring it in.
   */
  function toTopOfFoot(element: HTMLElement): void {
    const offset = element.getBoundingClientRect().top - foot.getBoundingClientRect().top - foot.clientTop;
    foot.scrollTop = Math.max(0, foot.scrollTop + offset - RING_ROOM);
    // A document that lays nothing out may have no such scroll.
    if (typeof foot.scrollIntoView === 'function') foot.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  /**
   * Tells the store whether the best-available form is open, where the view is shown (`bestAvailableOpen`): the map's
   * or the 3D view's popover, the list's row, expanded, or a form in the view's own order, shown. Asked at each draw and as the
   * places open or close their form, it tells only a change of its own answer, so that two views on one store never undo
   * each other without end; as the view is shown, it tells its answer whatever it told before.
   */
  function tellBest(again = false): void {
    if (gone || !shownNow) return;
    // The map's or the 3D view's popover; the list's row, expanded; or the form of a view that keeps it in its own order,
    // while it is shown.
    const open = places.bestOpen?.() ?? (bestRow !== undefined ? !bestRow.hidden && bestOpen : !best.element.hidden);
    if (open === told && !again) return;
    told = open;
    store.setBestAvailableOpen?.(open);
  }

  function render(): void {
    if (gone) return;
    if (drawing) {
      again = true;
      return;
    }
    drawing = true;
    try {
      do {
        again = false;
        draw(store.getState());
      } while (again && !gone);
    } finally {
      drawing = false;
    }
    // What the buyer asked for while the list was drawn: each asks the store, which draws the list again.
    for (const later of acts.splice(0)) if (!gone) later();
  }

  const end = store.subscribe(render);
  render();

  return {
    element: root,
    ...(places.barHome !== undefined ? { bar: places.barHome } : ownBar !== undefined ? { bar: ownBar } : {}),
    ...(places.slot !== undefined ? { slot: places.slot } : {}),
    act: (run, seatId) => act(run, seatId),
    removeSeat: (seatId) => removeSeat(ctx, model, seatId),
    // As the cart's Give up all seats.
    giveUp: () => ctx.act(() => void store.releaseHold()),
    openBest: (category) => {
      best.choose(category);
      if (places.openBest !== undefined) places.openBest();
      else {
        // The list's row, closed by the buyer, opens first.
        if (!bestOpen) {
          bestOpen = true;
          render();
        }
        if (best.element.closest('[hidden]') === null) best.first.focus();
      }
    },
    closeBest: () => {
      if (places.closeBest !== undefined) places.closeBest();
      else if (bestRow !== undefined) {
        // The focus in the form goes to the row, which stays, before the form is hidden. Closed already, nothing changes.
        if (best.element.contains(doc.activeElement)) bestRow.focus();
        bestOpen = false;
        render();
      }
    },
    setShown: (shown) => {
      shownNow = shown;
      places.setShown?.(shown);
      tellBest(true);
    },
    unmount: () => {
      if (gone) return;
      gone = true;
      end();
      controller.abort();
      const hadFocus = holdsFocus(root, doc);
      root.remove();
      restoreTheme();
      if (hadFocus && opener !== null && opener.isConnected) opener.focus();
    },
  };
}
