// The picker on a page: a store and its list mounted in a container of the
// host's, with one handle that ends both. It is what a host calls when it
// wants a picker and not the parts of one: `createPickerStore` and
// `mountListView` stay exported for a host that draws a store itself.
//
// The store and the list are handed one object of options of the picker's
// own. What they read once is copied into it from the host's options when the
// picker is made. What `setOptions` may change is read through it to the last
// value the host gave: the two callbacks, the maker of idempotency keys, and
// `oneCategoryPerHold`, which the store reads at each tap. Nothing else can
// change in a picker that runs, so nothing else is taken: `docs/picker.md`,
// "A picker on a page", says which options need a new picker.

import type { Hold } from './adapter';
import type { PickerOptions } from './api';
import { newIdempotencyKey } from './ids';
import { mountListView } from './list/list-view';
import { createPickerStore } from './store';

export interface Picker {
  /** Gives up the buyer's hold. Resolves when the service has answered, or could not be reached; never rejected. */
  releaseHold(): Promise<void>;
  /**
   * The hold as the service last answered it, or `null`. A picker shows what
   * this gives; a host goes to payment with what `settle()` gives.
   */
  getHold(): Hold | null;
  /** What a host goes to payment with: the store's `settle()` (`docs/picker.md`, "Going on to payment"). */
  settle(): Promise<Hold | null>;
  /**
   * Changes the options that can change while the picker runs: `onHoldChange`,
   * `onError`, `newIdempotencyKey` and `oneCategoryPerHold`. A key that is
   * there with `undefined` takes the option away; a key that is not there
   * leaves it as it is. Every other option is read once, when the picker is
   * made, and is left as it was: neither the list nor the store is made again.
   */
  setOptions(options: Partial<PickerOptions>): void;
  /**
   * Ends the picker: the list is taken out of the container, which gets back
   * the inline values it had, and the store is stopped, so that nothing more
   * is read and no timer is left. It releases nothing: `releaseHold()` and
   * `settle()` still work afterwards, as the store's do after `stop()`.
   */
  destroy(): void;
}

/** The options a picker takes while it runs. */
const LIVE = ['onHoldChange', 'onError', 'newIdempotencyKey', 'oneCategoryPerHold'] as const;
type Live = Pick<PickerOptions, (typeof LIVE)[number]>;

const own = (value: object, key: string): boolean => Object.prototype.hasOwnProperty.call(value, key);

/**
 * Makes a picker in `container`: the list mode, drawn from a store on
 * `options.adapter`, which is started at once. The picker reads nothing while
 * the document is hidden, and reads at once when it is shown again.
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

  const store = createPickerStore(handed);
  const doc = container.ownerDocument;
  const controller = new AbortController();
  const seen = (): void => store.setVisible(doc.visibilityState !== 'hidden');
  doc.addEventListener('visibilitychange', seen, { signal: controller.signal });
  seen();
  const unmount = mountListView(container, store, handed);
  store.start();
  let destroyed = false;

  return {
    releaseHold: async () => {
      await store.releaseHold();
    },
    getHold: () => store.getState().hold,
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
