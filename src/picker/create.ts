// The picker on a page: a store and its views mounted in a container of the
// host's, with one handle that ends them all. It is what a host calls when it
// wants a picker and not the parts of one: `createPickerStore`,
// `mountListView` and `mountMapView` stay exported for a host that draws a
// store itself.
//
// Where the page has a 2D context, the picker has its views in a list: the
// map, then any view registered (`registerViewMaker`: the 3D view of the
// venue, `venue/venue-host.ts`, where the host gives its loader and the
// device can draw it), then the list. It shows one of them, the map unless `initialView`
// names another it has, and one switch of a button for each view, which goes
// first in the bar of the view shown: the start of the map's bar, or a bar at
// the top of the list. The others are kept as they were, out of the document,
// so that what each shows (its open sections, the map's viewports) is there
// again when the buyer comes back to it. Each view opens and closes the
// sections it shows; the store reads a section while any view has it open.
// Where the page has no 2D context, the picker is the list alone.
//
// The handle's acts run on the view shown, as a press in it does: a seat
// toggled through the handle is said as a tap is, through every check of the
// store and its questions, the wheelchair question in the view's foot and the
// host's own after it. A host's element given with `setOverlay` lies in the
// slot under the bar of the view shown, where it has one (the map, the 3D
// view), and out of the document while the list is shown. The host's panel
// given with `setVenuePanel` holds the 3D view while another view is shown;
// `viewFromSeat` shows the 3D view, where it is not shown, at the view from a
// seat of the hold. A view that can no longer be shown (a 3D view that
// failed) is taken away, and the map shown where it was. Whatever view holds
// it, a seat newly held on another level than the one shown moves the shown
// level to it.
//
// The store and the views are handed one object of options of the picker's
// own. What they read once is copied into it from the host's options when the
// picker is made. What `setOptions` may change is read through it to the last
// value the host gave: the callbacks (`onVenueStatus` among them), the maker of idempotency keys,
// `oneCategoryPerHold`, which the store reads at each tap, and the host's
// own question before an accessible seat, which it reads at each request
// that may be asked about. Nothing else can change in a picker that runs, so
// nothing else is taken: `docs/picker.md`, "A picker on a page", says which
// options need a new picker.

import type { Hold } from './adapter';
import type { PickerOptions, PickerState, PickerStore, PickerView, VenueFailureCode, VenueStatus } from './api';
import { mountMap } from './canvas/map-view';
import { newIdempotencyKey } from './ids';
import { applyTheme, keepTheme } from './list/apply-theme';
import { mountView, type MountedView } from './list/list-view';
import { createPlaces } from './list/section';
import { createPickerStore } from './store';
import { formatString } from './strings';
import { sectionCalls, venueMaker, type ViewFrom, type ViewHooks } from './venue/venue-host';

export interface Picker {
  /** Gives up the buyer's hold. Resolves when the service has answered, or could not be reached; never rejected. */
  releaseHold(): Promise<void>;
  /**
   * Gives up the buyer's hold as `releaseHold()` does, and resolves with the
   * store's answer. `true`: the buyer holds nothing now. `false`: the hold is
   * still there, or its seats are bought, or nobody can tell; `getState()`
   * says which, in its `hold`, its `message` and its `busy`, which is true
   * while the hold is still to be read. A release that `destroy()` gave up
   * answers `false` too, and a host takes it that nobody can tell, whatever
   * the state shows. In the `view` mode nothing is released, and the answer
   * is `false`. Never rejected.
   */
  tryReleaseHold(): Promise<boolean>;
  /**
   * The hold as the service last answered it, or `null`. A picker shows what
   * this gives; a host goes to payment with what `settle()` gives.
   */
  getHold(): Hold | null;
  /**
   * The state of the picker's store: the store's own object, the same one
   * until something changes. A host reads `busy` and `remainingSeconds` here.
   */
  getState(): PickerState;
  /**
   * Calls `listener` after every change of the state. Answers a function that
   * ends the subscription, which `destroy()` does not end.
   */
  subscribe(listener: () => void): () => void;
  /** What a host goes to payment with: the store's `settle()` (`docs/picker.md`, "Going on to payment"). */
  settle(): Promise<Hold | null>;
  /**
   * Changes the options that can change while the picker runs: `onHoldChange`,
   * `onError`, `newIdempotencyKey`, `oneCategoryPerHold`,
   * `confirmAccessibleRequest`, `onViewChange` and `onVenueStatus`. A key that is there with
   * `undefined` takes the option away; a key that is not there leaves it as
   * it is. Every other option is read once, when the picker is made, and is
   * left as it was: neither a view nor the store is made again.
   */
  setOptions(options: Partial<PickerOptions>): void;
  /**
   * Toggles a seat as a tap on it in the view shown does: said as a tap is,
   * through every check of the store, and the questions before an accessible
   * seat (the wheelchair question in the view's foot, then the host's own).
   */
  toggleSeat(seatId: string): void;
  /**
   * Removes a seat of the hold as the cart's Remove does: of a split chart, by opening its section first. A seat on its
   * way into the hold is let through, and taken back. A seat the hold does not have and that is not on its way into
   * it, or one already being given up, sends nothing.
   */
  removeSeat(seatId: string): void;
  /** Gives up the whole hold as the cart's Give up all seats does, and says the outcome. */
  giveUpHold(): void;
  /** The store's `focusSeat`: the seat the map and the host show, or none. */
  focusSeat(seatId: string | null): void;
  /** The store's `setHighlight`: the category drawn above the others, or none. */
  setHighlight(categoryId: string | null): void;
  /**
   * Shows a view of the picker's; a view it does not have is ignored. A focus in the view that goes, or in the host's
   * element as it leaves the document, goes to the button of the view shown.
   */
  showView(view: PickerView): void;
  /** The view shown. */
  getView(): PickerView;
  /**
   * Brings the 3D view to the view from a seat of the hold, `seatId` or, with none, the most recent: where the 3D view
   * is shown it flies there, from the whole venue or from another seat; else the 3D view is shown, as `showView` shows
   * it, at that seat's view. It holds nothing. With no seat held and no `seatId`, with a seat the hold does not have,
   * or with no 3D view (none given, the device cannot draw it, or it failed), it does nothing.
   */
  viewFromSeat(seatId?: string): void;
  /** Opens the best-available form of the view shown (the map's or the 3D view's popover, the list's form), with a category chosen where the form offers it. */
  openBestAvailable(category?: string): void;
  /**
   * Closes the best-available form of the view shown where it is open: the map's or the 3D view's popover, the focus
   * that was in it going back as the Escape key gives it, or the list's row of Best available seats, the focus that was
   * in its form going to the row; `bestAvailableOpen` turns false. It holds nothing, and does nothing where nothing is
   * open.
   */
  closeBestAvailable(): void;
  /**
   * Puts an element of the host's in the slot under the bar of the map, and
   * of the 3D view, whichever is shown; never in the list. `null` takes it
   * out again, as it was given: the picker changes nothing of it.
   */
  setOverlay(element: HTMLElement | null): void;
  /**
   * Gives the 3D view a panel of the host's: while the map or the list is
   * shown, the one 3D view lies in it, with picking off, and the module is
   * loaded for it; for the 3D view it moves into the picker's frame, and
   * comes back after. `null` takes the view out of the panel, kept for
   * later: a new element gets the same view. A picker with no 3D view
   * changes nothing.
   */
  setVenuePanel(element: HTMLElement | null): void;
  /**
   * Ends the picker: its views are taken out of the container, which gets
   * back the inline values it had, and the store is stopped, so that nothing
   * more is read and no timer is left. It releases nothing: `releaseHold()` and
   * `settle()` still work afterwards, as the store's do after `stop()`. A
   * release still in flight is given up: a host awaits it first.
   */
  destroy(): void;
}

/**
 * A view a picker may have beside the map and the list: the words of its
 * button in the switch, and what mounts it in its box on the store it is
 * handed. `mount` answers `undefined` where this picker is to have no such
 * view.
 */
export interface ViewMaker {
  name: (options: PickerOptions) => string;
  mount: (host: HTMLElement, store: PickerStore, options: PickerOptions, hooks: ViewHooks) => ViewMounted | undefined;
}

/**
 * A view a maker mounted: with `setPanel` where it lies in a panel of the host's while it is not shown (the 3D view),
 * `describedBy`, the id of an element of its own that describes its button in the switch, and `viewFrom`, what
 * `viewFromSeat` asks of it (the 3D view).
 */
type ViewMounted = MountedView & { setPanel?: (element: HTMLElement | null) => void; describedBy?: string; viewFrom?: ViewFrom };

/**
 * The views registered beside the map and the list, in the order they were registered: the 3D view of the venue, from
 * the start. Made with it, and not by a call at the module's top, so that a host that imports no picker leaves it out.
 */
const makers = new Map<PickerView, ViewMaker>([['venue3d', venueMaker]]);

/**
 * Registers a view that every picker made from then on has, between the map
 * and the list, where the page has a 2D context. The map and the list are
 * the picker's own, and are not registered. Answers a function that takes
 * the view away again, and gives back the one it took the place of.
 */
export function registerViewMaker(id: PickerView, maker: ViewMaker): () => void {
  const before = makers.get(id);
  makers.set(id, maker);
  return () => {
    if (makers.get(id) !== maker) return;
    if (before === undefined) makers.delete(id);
    else makers.set(id, before);
  };
}

/** The options a picker takes while it runs. */
const LIVE = ['onHoldChange', 'onError', 'newIdempotencyKey', 'oneCategoryPerHold', 'confirmAccessibleRequest', 'onViewChange', 'onVenueStatus'] as const;
type Live = Pick<PickerOptions, (typeof LIVE)[number]>;

const own = (value: object, key: string): boolean => Object.prototype.hasOwnProperty.call(value, key);

/** Whether the page can draw a map: it has a 2D context. */
function canDraw(doc: Document): boolean {
  const view = doc.defaultView as (Window & { CanvasRenderingContext2D?: unknown }) | null;
  // A page without the type has no context to give, and is not asked: jsdom says so out loud when it is.
  if (view === null || typeof view.CanvasRenderingContext2D !== 'function') return false;
  try {
    return doc.createElement('canvas').getContext('2d') !== null;
  } catch {
    return false;
  }
}

/**
 * The store as each view is handed it: a section is opened in the store when
 * one view opens it, and closed only when no view has it open, so that a view
 * never shows the seats of a section another closed. Every other method is
 * the store's. One for each picker, so that every view counts in one place.
 */
function sharedSections(store: PickerStore): (view: string) => PickerStore {
  const holders = new Map<string, Set<string>>();
  return (view) => ({
    ...store,
    openSection: (sectionId) => {
      let held = holders.get(sectionId);
      if (held === undefined) {
        held = new Set();
        holders.set(sectionId, held);
      }
      held.add(view);
      // Asked again by a view that has it open: the store reads again a section it could not have.
      store.openSection(sectionId);
    },
    closeSection: (sectionId) => {
      const held = holders.get(sectionId);
      if (held === undefined || !held.delete(view)) return;
      if (held.size > 0) return;
      holders.delete(sectionId);
      store.closeSection(sectionId);
    },
  });
}

/** The views of a picker in its container, and what the handle does with them. */
interface Views {
  /** The view shown. */
  shown: () => { id: PickerView; mounted: MountedView };
  /** Whether the picker has a view. */
  has: (id: PickerView) => boolean;
  showView: (id: PickerView) => void;
  viewFromSeat: (seatId?: string) => void;
  setOverlay: (element: HTMLElement | null) => void;
  setPanel: (element: HTMLElement | null) => void;
  unmount: () => void;
}

/** The list alone in `container`, where the page cannot draw a map: no switch, and no slot. */
function listAlone(container: HTMLElement, store: PickerStore, options: PickerOptions): Views {
  const mounted = mountView(container, store, options, createPlaces, 'list');
  const none = (): void => undefined;
  return { shown: () => ({ id: 'list', mounted }), has: (id) => id === 'list', showView: none, viewFromSeat: none, setOverlay: none, setPanel: none, unmount: mounted.unmount };
}

/**
 * The views of a picker in `container`: the map, the views registered, the
 * list, each in a box of its own, and one switch, which goes first in the bar
 * of the view shown. `changed` is told of each view shown after the first.
 */
function mountViews(container: HTMLElement, store: PickerStore, options: PickerOptions, changed: (view: PickerView) => void): Views {
  const doc = container.ownerDocument;
  const restoreTheme = keepTheme(container);
  applyTheme(container, options.theme ?? {});
  // The one count of open sections, which every view is handed: a second would let one view close what another shows.
  const shared = sharedSections(store);
  const controller = new AbortController();
  const box = (): HTMLElement => {
    const made = doc.createElement('div');
    made.className = 'sp-view';
    return made;
  };
  // Mounted in the order of before, the list first, so that each is drawn at a change of the store as it was.
  const listBox = box();
  const list: ViewMounted = mountView(listBox, shared('list'), options, createPlaces, 'list', true);
  const mapBox = box();
  const map: ViewMounted = mountMap(mapBox, shared('map'), options);
  const others: { id: PickerView; name: string; host: HTMLElement; mounted: ViewMounted }[] = [];
  for (const [id, maker] of makers) {
    if (id === 'map' || id === 'list') continue;
    const host = box();
    const mounted = maker.mount(host, shared(id), options, { gone: () => gone(id), sections: sectionCalls(shared(`${id}:seat`)) });
    if (mounted !== undefined) others.push({ id, name: maker.name(options), host, mounted });
  }
  // The switch, in the order of the views: Map, then the views registered, then List.
  const switcher = doc.createElement('div');
  switcher.className = 'sp-views';
  const views: { id: PickerView; name: string; host: HTMLElement; mounted: ViewMounted; button: HTMLButtonElement }[] = [
    { id: 'map' as PickerView, name: formatString(options.strings, 'view.map'), host: mapBox, mounted: map },
    ...others,
    { id: 'list' as PickerView, name: formatString(options.strings, 'view.list'), host: listBox, mounted: list },
  ].map((view) => {
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'sp-view-button';
    if (view.mounted.describedBy !== undefined) button.setAttribute('aria-describedby', view.mounted.describedBy);
    const words = doc.createElement('span');
    words.className = 'sp-button-text';
    words.dir = 'auto';
    words.textContent = view.name;
    button.append(words);
    button.addEventListener('click', () => showView(view.id), { signal: controller.signal });
    switcher.append(button);
    return { ...view, button };
  });
  let shown = views[0] as (typeof views)[number];
  let overlay: HTMLElement | null = null;

  /** Whether the host's element lies in a slot of the picker's, where the picker put it. */
  const placed = (element: HTMLElement): boolean => views.some((view) => view.mounted.slot !== undefined && element.parentNode === view.mounted.slot);

  /** Puts the host's element in the slot of the view shown, or takes it out of the document where that view has none. */
  function placeOverlay(): void {
    if (overlay === null) return;
    const slot = shown.mounted.slot;
    if (slot === undefined) {
      if (placed(overlay)) overlay.remove();
    } else if (overlay.parentNode !== slot) slot.append(overlay);
  }

  /**
   * Shows a view: its box in the container and the others out of it, the switch first in its bar, and the host's
   * element in its slot. A browser drops the focus of an element taken out of the document: where it was on a button
   * of the switch, or in the host's element, it is put back once they are in their new place. Where it was anywhere
   * else in the picker (the view that goes), or in the host's element that leaves the document with it, it goes to the
   * button of the view shown, never to the page. A focus outside the picker is the host's, and stays where it is.
   */
  function show(next: (typeof views)[number]): void {
    const active = doc.activeElement;
    const within = active instanceof HTMLElement && (container.contains(active) || (overlay?.contains(active) ?? false)) ? active : undefined;
    const carried = within !== undefined && (switcher.contains(within) || (overlay?.contains(within) ?? false));
    shown = next;
    for (const view of views) {
      view.button.setAttribute('aria-pressed', view === next ? 'true' : 'false');
      if (view === next) container.append(view.host);
      else view.host.remove();
    }
    if (next.mounted.bar === undefined) switcher.remove();
    else next.mounted.bar.prepend(switcher);
    placeOverlay();
    if (within !== undefined && (doc.activeElement !== within || !within.isConnected)) {
      if (carried && within.isConnected) within.focus({ preventScroll: true });
      else if (next.button.isConnected) next.button.focus();
    }
    // What the view said while it was not shown is not said now: its status region comes back with nothing in it.
    next.host.querySelector('.sp-said')?.replaceChildren();
    for (const view of views) view.mounted.setShown(view === next);
  }

  function showView(id: PickerView): void {
    const next = views.find((view) => view.id === id);
    if (next === undefined || next === shown) return;
    show(next);
    changed(id);
  }

  /** A view that can no longer be shown: its button goes, and where it was shown the map is, with the focus on its button. */
  function gone(id: PickerView): void {
    const at = views.findIndex((view) => view.id === id);
    const view = views[at];
    if (view === undefined) return;
    views.splice(at, 1);
    view.button.remove();
    if (shown === view) {
      const map = views[0] as (typeof views)[number];
      show(map);
      map.button.focus();
      changed(map.id);
    }
    view.mounted.unmount();
    view.host.remove();
  }

  show(views.find((view) => view.id === options.initialView) ?? shown);
  return {
    shown: () => shown,
    has: (id) => views.some((view) => view.id === id),
    showView,
    // The 3D view shows itself, through the switch's own showView, only where it has the seat to fly to.
    viewFromSeat: (seatId) => {
      for (const view of views) view.mounted.viewFrom?.(seatId, () => showView(view.id));
    },
    setPanel: (element) => {
      for (const view of views) view.mounted.setPanel?.(element);
    },
    setOverlay: (element) => {
      if (overlay !== null && overlay !== element && placed(overlay)) overlay.remove();
      overlay = element;
      placeOverlay();
    },
    unmount: () => {
      controller.abort();
      // The host's element is given back first, as it was given.
      if (overlay !== null && placed(overlay)) overlay.remove();
      overlay = null;
      // The list first, then the map, as they were mounted.
      for (const view of [...views].reverse()) {
        view.mounted.unmount();
        view.host.remove();
      }
      switcher.remove();
      restoreTheme();
    },
  };
}

/**
 * Makes a picker in `container`, drawn from a store on `options.adapter`,
 * which is started at once: its views, the map first, with the switch between
 * them, where the page can draw; else the list alone. The picker reads
 * nothing while the document is hidden, and reads at once when it is shown
 * again.
 */
export function createPicker(container: HTMLElement, options: PickerOptions): Picker {
  let live: Live = {};
  for (const key of LIVE) if (own(options, key)) live = { ...live, [key]: options[key] };
  const handed: PickerOptions = { ...options };
  for (const key of LIVE) delete handed[key];
  Object.assign(handed, {
    onHoldChange: (hold: Hold | null) => live.onHoldChange?.(hold),
    onError: (error: { code: string }) => live.onError?.(error),
    newIdempotencyKey: () => (live.newIdempotencyKey ?? newIdempotencyKey)(),
    onVenueStatus: (status: VenueStatus, code?: VenueFailureCode) => {
      if (code === undefined) live.onVenueStatus?.(status);
      else live.onVenueStatus?.(status, code);
    },
  });
  Object.defineProperty(handed, 'oneCategoryPerHold', { get: () => live.oneCategoryPerHold, enumerable: true });
  // Read as it is, and not called through a function of the picker's: the store asks nobody where the host has none.
  Object.defineProperty(handed, 'confirmAccessibleRequest', { get: () => live.confirmAccessibleRequest, enumerable: true });

  const store = createPickerStore(handed);
  const doc = container.ownerDocument;
  const controller = new AbortController();
  const seen = (): void => store.setVisible(doc.visibilityState !== 'hidden');
  doc.addEventListener('visibilitychange', seen, { signal: controller.signal });
  seen();
  const views = canDraw(doc) ? mountViews(container, store, handed, (view) => live.onViewChange?.(view)) : listAlone(container, store, handed);
  if (!views.has('venue3d')) handed.onVenueStatus?.('none');
  // A seat newly held on another level than the one shown, from any view or by Best available: the level moves to it,
  // so that no view shows a level without the buyer's newest seat. The most recent of them, where a request held several.
  let heldIds = new Set<string>();
  let heldFrom: PickerState['hold'] | undefined;
  let newest: string | undefined;
  const endFollow = store.subscribe(() => {
    const now = store.getState();
    if (now.hold !== heldFrom) {
      heldFrom = now.hold;
      const seats = (now.hold?.seats ?? []).map((seat) => seat.seatId);
      newest = seats.filter((seatId) => !heldIds.has(seatId)).pop() ?? (newest !== undefined && seats.includes(newest) ? newest : undefined);
      heldIds = new Set(seats);
    }
    // Once the store has found its section or table: of a split chart, a seat of a section not read yet is found later.
    const place = newest === undefined ? undefined : now.holdSections[newest];
    if (place === undefined) return;
    newest = undefined;
    const level = now.index?.levels.find((one) => [...(one.sections ?? []), ...(one.tables ?? [])].some((candidate) => candidate.id === place));
    if (level !== undefined && level.id !== now.level) store.setLevel(level.id);
  });
  store.start();
  let destroyed = false;
  /** An act of the handle on the view shown, while the picker runs. */
  const onShown = (run: (view: MountedView) => void): void => {
    if (!destroyed) run(views.shown().mounted);
  };

  return {
    releaseHold: async () => {
      await store.releaseHold();
    },
    tryReleaseHold: () => store.releaseHold(),
    getHold: () => store.getState().hold,
    getState: () => store.getState(),
    subscribe: (listener) => store.subscribe(listener),
    settle: () => store.settle(),
    setOptions: (next) => {
      if (destroyed || typeof next !== 'object' || next === null) return;
      for (const key of LIVE) if (own(next, key)) live = { ...live, [key]: next[key] };
    },
    toggleSeat: (seatId) => onShown((view) => view.act(() => store.toggleSeat(seatId), seatId)),
    removeSeat: (seatId) => onShown((view) => view.removeSeat(seatId)),
    giveUpHold: () => onShown((view) => view.giveUp()),
    focusSeat: (seatId) => {
      if (!destroyed) store.focusSeat(seatId);
    },
    setHighlight: (categoryId) => {
      if (!destroyed) store.setHighlight(categoryId);
    },
    showView: (view) => {
      if (!destroyed) views.showView(view);
    },
    getView: () => views.shown().id,
    viewFromSeat: (seatId) => {
      if (!destroyed) views.viewFromSeat(seatId);
    },
    openBestAvailable: (category) => onShown((view) => view.openBest(category)),
    closeBestAvailable: () => onShown((view) => view.closeBest()),
    setOverlay: (element) => {
      if (!destroyed) views.setOverlay(element);
    },
    setVenuePanel: (element) => {
      if (!destroyed) views.setPanel(element);
    },
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      controller.abort();
      endFollow();
      views.unmount();
      store.stop();
    },
  };
}
