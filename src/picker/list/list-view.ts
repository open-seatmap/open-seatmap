// The list mode of the picker: the whole purchase with a keyboard and a
// screen reader, best available included. It is drawn from the store's state
// and nothing else, with DOM calls only, and every word it shows is a text of
// `strings.ts`, the host's where it gave one, or a name of the chart, a price
// of the host, a printed name of the hold, each shown as given.
//
// From the top: the status region (`announce.ts`); what is shown while the
// map loads, is unavailable, or cannot be chosen from; the question about a
// wheelchair space (`forms.ts`); the buyer's other hold in payment and the
// cart (`cart.ts`); the best-available form (`forms.ts`); and the places of
// the chart (`section.ts`). The styles are `picker.css`, and the theme is set
// on the container (`apply-theme.ts`).
//
// The list restricts nothing by itself. Every act asks the store, and what
// the store refuses it says in its message, which the status region speaks.

import type { Hold } from '../adapter';
import type { PickerOptions, PickerState, PickerStore } from '../api';
import { formatString } from '../strings';
import { createAnnouncer } from './announce';
import { applyTheme, removeTheme } from './apply-theme';
import { createCart, createOtherHold } from './cart';
import { button, holdsFocus, label, make, setText, show, type ListContext } from './dom';
import { createBestForm, createQuestion } from './forms';
import { createPlaces } from './section';

/** Mounts in one document, counted, so that the ids of two lists never meet. */
let mounts = 0;

/**
 * Draws the list of a store into `container`, and keeps it drawn as the
 * store changes. `options` are the options the store was made with: the list
 * reads its strings, its theme and its category texts. The store is the
 * host's to start and to stop. The answer unmounts the list: it ends the
 * subscription, removes every listener and every node the list added, and
 * the theme it set on the container.
 */
export function mountListView(container: HTMLElement, store: PickerStore, options: PickerOptions): () => void {
  const doc = container.ownerDocument;
  const controller = new AbortController();
  const prefix = `sp${(mounts += 1)}-`;
  let serial = 0;
  let drawing = false;
  let again = false;
  let gone = false;
  const acts: (() => void)[] = [];

  const ctx: ListContext = {
    doc,
    store,
    options,
    signal: controller.signal,
    text: (key, vars) => formatString(options.strings, key, vars),
    id: () => `${prefix}${(serial += 1)}`,
    redraw: () => render(),
    later: (act) => {
      if (drawing) acts.push(act);
      else act();
    },
  };

  applyTheme(container, options.theme ?? {});
  const root = make(doc, 'div', 'sp-list');
  const announcer = createAnnouncer(ctx);
  const notice = make(doc, 'div', 'sp-notice', { tabindex: '-1' });
  const noticeText = label(doc, 'p', 'sp-notice-text', '');
  const retry = button(ctx, 'sp-retry', ctx.text('status.retry'), () =>
    ctx.later(() => {
      store.stop();
      store.start();
    }),
  );
  notice.append(noticeText, retry);
  const question = createQuestion(ctx);
  const other = createOtherHold(ctx);
  /** The seat the buyer last pressed, whose outcome the status region says once the store has an answer for it. */
  let watched: string | undefined;
  const places = createPlaces(ctx, (seatId) => {
    watched = seatId;
    ctx.later(() => store.toggleSeat(seatId));
    render();
  });
  const cart = createCart(ctx, (placeId) => places.open(placeId));
  const best = createBestForm(ctx);
  root.append(announcer.region, notice, question.element, other.element, cart.element, best.element, places.element);
  container.append(root);

  let lastStatus: PickerState['status'] | undefined;
  let heldOf: { hold: Hold | null; seats: ReadonlySet<string> } = { hold: null, seats: new Set() };
  let locatorOf: { from: unknown[]; seats: Map<string, string> } = { from: [], seats: new Map() };

  /** Where each seat of the loaded chart is: the sections that are loaded, and the tables. */
  function locator(state: PickerState): (seatId: string) => string | undefined {
    const from = [state.sections, state.index];
    if (!from.every((value, index) => value === locatorOf.from[index])) {
      const seats = new Map<string, string>();
      for (const [id, section] of Object.entries(state.sections)) for (const row of section?.rows ?? []) for (const seat of row.seats) seats.set(seat.id, id);
      for (const level of state.index?.levels ?? []) for (const table of level.tables ?? []) for (const seat of table.seats) seats.set(seat.id, table.id);
      locatorOf = { from, seats };
    }
    const { seats } = locatorOf;
    return (seatId) => seats.get(seatId);
  }

  function drawNotice(state: PickerState): void {
    let text = '';
    if (state.status === 'loading') text = ctx.text('status.loading');
    else if (state.status === 'unavailable') text = state.message === null ? ctx.text('status.unavailable') : '';
    // Where the store's message says it already, it is not said twice.
    else if (!state.selectable && state.message?.key !== 'status.viewOnly') text = ctx.text('status.viewOnly');
    setText(noticeText, text);
    show(noticeText, text !== '');
    // The button to try again goes once the store is started: the focus stays where the buyer can read what follows.
    if (state.status !== 'unavailable' && retry === doc.activeElement && text !== '') notice.focus();
    show(retry, state.status === 'unavailable');
    show(notice, text !== '' || state.status === 'unavailable');
  }

  function draw(state: PickerState): void {
    const focused = holdsFocus(root, doc);
    if (heldOf.hold !== state.hold) heldOf = { hold: state.hold, seats: new Set((state.hold?.seats ?? []).map((seat) => seat.seatId)) };
    announcer.update(state);
    drawNotice(state);
    other.update(state);
    best.update(state);
    places.update(state, heldOf.seats);
    cart.update(state, locator(state));
    question.update(state, places.seatButton);
    // The outcome of the seat the buyer pressed, once it is not on its way; a question about it says it itself.
    if (watched !== undefined) {
      if (state.confirmation?.seatId === watched) watched = undefined;
      else if (!state.pending.add.includes(watched) && !state.pending.remove.includes(watched)) {
        const name = places.seatName(watched);
        if (name !== undefined) announcer.say(name);
        watched = undefined;
      }
    }
    // The store was started again: what is open in the list is asked for again.
    if (state.status === 'ready' && lastStatus !== 'ready') ctx.later(() => places.reopen());
    lastStatus = state.status;
    // The control that had the focus went away, or is hidden now: the focus stays in the list, on the heading of the
    // cart. A browser would otherwise drop it on the page when it next draws.
    const active = doc.activeElement;
    const hidden = active !== null && root.contains(active) && active.closest('[hidden]') !== null;
    if ((focused && !holdsFocus(root, doc)) || hidden) cart.heading.focus();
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
    for (const act of acts.splice(0)) if (!gone) act();
  }

  const end = store.subscribe(render);
  render();

  return () => {
    if (gone) return;
    gone = true;
    end();
    controller.abort();
    root.remove();
    removeTheme(container);
  };
}
