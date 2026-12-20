// The picker on a page: a store and its two views mounted in a container of
// the host's, with one handle that ends them all. It is what a host calls
// when it wants a picker and not the parts of one: `createPickerStore`,
// `mountListView` and `mountMapView` stay exported for a host that draws a
// store itself.
//
// Where the page has a 2D context, the picker shows two buttons first, the
// list and the map, and one of the two views under them: the map, unless
// `initialView` says the list. The other is kept as it was, out of the
// document, so that what it shows (its open sections, the map's viewports) is
// there again when the buyer comes back to it. Each view opens and closes the
// sections it shows; the store reads a section while either view has it open.
// Where the page has no 2D context, the picker is the list alone.
//
// The store and the list are handed one object of options of the picker's
// own. What they read once is copied into it from the host's options when the
// picker is made. What `setOptions` may change is read through it to the last
// value the host gave: the two callbacks, the maker of idempotency keys,
// `oneCategoryPerHold`, which the store reads at each tap, and the host's
// own question before an accessible seat, which it reads at each request
// that may be asked about. Nothing else can change in a picker that runs, so
// nothing else is taken: `docs/picker.md`, "A picker on a page", says which
// options need a new picker.

import type { Hold } from './adapter';
import type { PickerOptions, PickerState, PickerStore } from './api';
import { mountMap } from './canvas/map-view';
import { newIdempotencyKey } from './ids';
import { applyTheme, keepTheme } from './list/apply-theme';
import { mountListView } from './list/list-view';
import { createPickerStore } from './store';
import { formatString } from './strings';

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
   * `onError`, `newIdempotencyKey`, `oneCategoryPerHold` and
   * `confirmAccessibleRequest`. A key that is there with `undefined` takes
   * the option away; a key that is not there leaves it as it is. Every other
   * option is read once, when the picker is made, and is left as it was:
   * neither a view nor the store is made again.
   */
  setOptions(options: Partial<PickerOptions>): void;
  /**
   * Ends the picker: its views are taken out of the container, which gets
   * back the inline values it had, and the store is stopped, so that nothing
   * more is read and no timer is left. It releases nothing: `releaseHold()` and
   * `settle()` still work afterwards, as the store's do after `stop()`. A
   * release still in flight is given up: a host awaits it first.
   */
  destroy(): void;
}

/** The options a picker takes while it runs. */
const LIVE = ['onHoldChange', 'onError', 'newIdempotencyKey', 'oneCategoryPerHold', 'confirmAccessibleRequest'] as const;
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
 * The store as each of two views is handed it: a section is opened in the
 * store when one view opens it, and closed only when no view has it open, so
 * that a view never shows the seats of a section the other closed. Every
 * other method is the store's.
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

/** The two views of a picker in `container`, the buttons that switch them first. The answer unmounts both. */
function mountViews(container: HTMLElement, store: PickerStore, options: PickerOptions): () => void {
  const doc = container.ownerDocument;
  const restoreTheme = keepTheme(container);
  applyTheme(container, options.theme ?? {});
  const shared = sharedSections(store);
  const bar = doc.createElement('div');
  // Of the list's class, so that it takes the picker's styles: its font, its buttons, its focus ring.
  bar.className = 'sp-list sp-views';
  const hosts = { list: doc.createElement('div'), map: doc.createElement('div') };
  hosts.list.className = 'sp-view';
  hosts.map.className = 'sp-view';
  // The map's level switch sits beside the two buttons, while the map is shown.
  const levels = doc.createElement('div');
  levels.className = 'sp-views-levels';
  const controller = new AbortController();
  const viewButton = (view: 'list' | 'map'): HTMLButtonElement => {
    const made = doc.createElement('button');
    made.type = 'button';
    made.className = 'sp-view-button';
    const text = doc.createElement('span');
    text.className = 'sp-button-text';
    text.dir = 'auto';
    text.textContent = formatString(options.strings, view === 'list' ? 'view.list' : 'view.map');
    made.append(text);
    made.addEventListener('click', () => showView(view), { signal: controller.signal });
    return made;
  };
  const buttons = { list: viewButton('list'), map: viewButton('map') };
  bar.append(buttons.list, buttons.map, levels);
  container.append(bar);
  const unmountList = mountListView(hosts.list, shared('list'), options);
  const map = mountMap(hosts.map, shared('map'), options, levels);
  let shown: 'list' | 'map' | undefined;

  function showView(view: 'list' | 'map'): void {
    if (view === shown) return;
    shown = view;
    for (const name of ['list', 'map'] as const) {
      buttons[name].setAttribute('aria-pressed', name === view ? 'true' : 'false');
      if (name === view) container.append(hosts[name]);
      else hosts[name].remove();
    }
    // What the view said while it was not shown is not said now: its status region comes back with nothing in it.
    hosts[view].querySelector('.sp-said')?.replaceChildren();
    levels.hidden = view !== 'map';
    map.setShown(view === 'map');
  }

  showView(options.initialView === 'list' ? 'list' : 'map');
  return () => {
    controller.abort();
    unmountList();
    map.unmount();
    bar.remove();
    hosts.list.remove();
    hosts.map.remove();
    restoreTheme();
  };
}

/**
 * Makes a picker in `container`, drawn from a store on `options.adapter`,
 * which is started at once: the map and the list, with the buttons that
 * switch between them first, where the page can draw; else the list alone.
 * The picker reads nothing while the document is hidden, and reads at once
 * when it is shown again.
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
  const unmount = canDraw(doc) ? mountViews(container, store, handed) : mountListView(container, store, handed);
  store.start();
  let destroyed = false;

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
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      controller.abort();
      unmount();
      store.stop();
    },
  };
}
