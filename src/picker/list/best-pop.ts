// Best available seats in a frame's bar, and the best-available form in a
// popover under it: the map's and the 3D view's, one code for both. The view
// puts its form in the popover (`Places.bestHome`); the frame puts the
// button at the end of its bar and the popover in itself, over what it draws.
//
// The button opens and closes the popover, and is `aria-expanded` while it is
// open, unless a host's style hides it. Opened, the focus goes to the form's
// first control. It closes by the button, by the Escape key in it or on the
// button (the popover's own, so a host's use of the key leaves it alone), by
// a request it sent that holds a seat (a refused one leaves it open for
// another try), when there is no map to choose from, and when the frame is
// hidden. Closed from inside, the focus goes back to the element of a host's
// that opened it (`openBest`), where that still takes the focus, else to the
// button, else where the view puts the focus of a control that goes. It is
// never open without its button: where a host's style takes the button off
// the page, it closes, and the focus that was in it or on the button goes
// back to the host's element, or home.

import type { PickerState } from '../api';
import { button, make, setAttribute, show, type ListContext } from './dom';

/** The room between the bar's foot and the popover under it, in CSS pixels. */
const POP_GAP_PX = 8;

/** A number, or 0 where it is none: what a box of an element that is not laid out may answer. */
const finite = (value: number): number => (Number.isFinite(value) ? value : 0);

export interface BestPop {
  /** Best available seats (`.sp-best-open`), for the end of the frame's bar. */
  opener: HTMLButtonElement;
  /** The popover (`.sp-best-pop`), for the frame; the view puts its form in it. */
  pop: HTMLElement;
  /** Opens or closes the popover. Closed from inside it, the focus goes back, unless `focusBack` is false (the frame is being hidden). */
  set: (open: boolean, focusBack?: boolean) => void;
  /** As a host's `openBestAvailable`: opens it, or puts the focus back in it; the element that had the focus gets it back as it closes. */
  openBest: () => void;
  isOpen: () => boolean;
  /** Places the open popover: asked as the bar or what it lies over changes its size. */
  place: () => void;
  /** The observer's word of the button's box: a box with no size is a button a host's style took off the page. */
  keepOpener: (box: { width: number; height: number }) => void;
  /** The store's state and the seats held: whether the form can be shown, and whether a request it sent holds a seat. */
  update: (state: PickerState, held: ReadonlySet<string>) => void;
}

/**
 * The button and the popover of a frame (`frame`, which the popover is placed in): its top `POP_GAP_PX` under the foot
 * of `bar`, as the page lays the bar out, and its foot no lower than `gap()` above the foot of `under`, what does not
 * fit scrolling inside it.
 */
export function createBestPop(ctx: ListContext, frame: HTMLElement, bar: HTMLElement, under: HTMLElement, gap: () => number): BestPop {
  const { doc } = ctx;
  let state: PickerState | undefined;
  let held: ReadonlySet<string> = new Set();
  /** A request the form in the popover sent: the seats held as it went, and whether the form is still asking the store for it. */
  let sent: { from: ReadonlySet<string>; asking: boolean } | undefined;
  /** Where a host opened the popover (`openBest`), the element that had the focus then, which gets it back as it closes. */
  let popOpener: HTMLElement | null = null;
  /** Whether the observer last said that the button has no box: a host's style hides it, for a button of its own. */
  let openHidden = false;

  const pop = make(doc, 'div', 'sp-best-pop', { id: ctx.id() });
  pop.hidden = true;
  // While there is no map to choose from, a press opens nothing and says why, as a press on any control that cannot act now does.
  const opener = button(ctx, 'sp-best-open', ctx.text('best.heading'), () => {
    if (usable()) set(pop.hidden !== false);
    else ctx.act(() => undefined);
  });
  opener.setAttribute('aria-expanded', 'false');
  opener.setAttribute('aria-controls', pop.id);

  /** Whether the form can be shown: the store is ready, with a map (`forms.ts`, `createBestForm`). */
  const usable = (): boolean => state !== undefined && state.status === 'ready' && state.map !== null;
  const firstControl = (): void => pop.querySelector<HTMLElement>('select, input, button')?.focus();

  function set(open: boolean, focusBack = true): void {
    if (open === !pop.hidden) return;
    const inside = pop.contains(doc.activeElement);
    const from = popOpener;
    show(pop, open);
    setAttribute(opener, 'aria-expanded', open && !openHidden ? 'true' : 'false');
    if (open) {
      place();
      firstControl();
    } else {
      sent = undefined;
      popOpener = null;
      if (inside && focusBack) giveFocusBack(from, false);
    }
    ctx.bestChanged();
  }

  /**
   * To the host's element that opened it, where that takes the focus still; else to the button, never where a host's
   * style hides it or it has just left the page (`gone`); else where the view puts the focus of a control that goes.
   */
  function giveFocusBack(from: HTMLElement | null, gone: boolean): void {
    for (const target of [from, opener]) {
      if (target === null || (target === opener && (gone || openHidden))) continue;
      target.focus();
      if (doc.activeElement === target) return;
    }
    ctx.focusHome();
  }

  /** The button has left the page: the popover closes, and the focus that was in it or on it goes back, to the host's element, or home. */
  function openerGone(hadFocus: boolean): void {
    const from = popOpener;
    set(false, false);
    if (hadFocus) giveFocusBack(from, true);
  }

  function place(): void {
    if (pop.hidden !== false) return;
    const at = frame.getBoundingClientRect();
    const below = under.getBoundingClientRect();
    const top = Math.round(Math.max(0, finite(bar.getBoundingClientRect().bottom - at.top)) + POP_GAP_PX);
    pop.style.setProperty('top', `${top}px`);
    if (below.height > 0) pop.style.setProperty('max-height', `${Math.max(0, Math.floor(finite(below.bottom - at.top) - gap() - top))}px`);
    else pop.style.removeProperty('max-height');
  }

  frame.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape' || pop.hidden !== false || !(event.target instanceof Node) || !(pop.contains(event.target) || opener.contains(event.target))) return;
      event.preventDefault();
      // From inside the popover the focus comes back; pressed on the button, it stays there.
      set(false);
    },
    { signal: ctx.signal },
  );
  // A browser drops the focus of a button that a style takes off the page in a task of its own, which can come before
  // the observer's word: a blur with no element after it, the button with no box. The focus goes home then too.
  opener.addEventListener(
    'blur',
    (event) => {
      if (event.relatedTarget === null && opener.getClientRects().length === 0) openerGone(true);
    },
    { signal: ctx.signal },
  );
  // A request the form sends: the seats held as it goes, before the form asks the store; and once the form has asked,
  // nothing on its way (a request refused at once, or none sent) is no request to wait for.
  pop.addEventListener(
    'submit',
    () => {
      if (pop.hidden === false) sent = { from: held, asking: true };
    },
    { capture: true, signal: ctx.signal },
  );
  pop.addEventListener(
    'submit',
    () => {
      if (sent === undefined) return;
      sent.asking = false;
      const now = ctx.store.getState();
      if (!now.busy && now.awaitingHost === null) sent = undefined;
    },
    { signal: ctx.signal },
  );

  return {
    opener,
    pop,
    set,
    openBest: () => {
      if (!usable()) {
        ctx.act(() => undefined);
        return;
      }
      const active = doc.activeElement;
      if (active instanceof HTMLElement && active !== doc.body && !pop.contains(active)) popOpener = active;
      if (pop.hidden) set(true);
      else firstControl();
    },
    isOpen: () => pop.hidden === false,
    place,
    keepOpener: (box) => {
      openHidden = !(box.width > 0 || box.height > 0);
      if (!openHidden) setAttribute(opener, 'aria-expanded', pop.hidden ? 'false' : 'true');
      else openerGone(pop.contains(doc.activeElement) || opener.contains(doc.activeElement));
    },
    update: (next, heldNow) => {
      state = next;
      held = heldNow;
      // While there is no map to choose from, the button is `aria-disabled`, and a popover open then closes.
      const can = usable();
      setAttribute(opener, 'aria-disabled', can ? null : 'true');
      if (!can) set(false);
      // A request it sent: once it holds a seat, the popover has done its work and closes; answered with none held, it stays open.
      const request = sent;
      if (request !== undefined) {
        if ([...heldNow].some((seatId) => !request.from.has(seatId))) set(false);
        else if (!request.asking && !next.busy && next.awaitingHost === null) sent = undefined;
      }
    },
  };
}
