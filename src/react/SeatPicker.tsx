// The picker as a React component. It makes one picker with `createPicker`
// in an effect, when it is mounted, and destroys it when it is unmounted, so
// strict mode's mount, unmount and mount leaves one picker and no timer of
// the first. Later props are handed to `setOptions`: the component is never
// mounted again for a new callback or a new object of the same options, and
// what `setOptions` does not take is read once (`docs/picker.md`, "A picker
// on a page"). React draws the `div` and nothing in it: the views in it are the
// picker's. The `div` has the class `sp-picker`, by which `picker.css` gives
// it the height of its container: no inline style, which a content security
// policy refuses where a server wrote it.
//
// The handle passes through to the picker that runs, and to the last one made
// once the component is gone. The listeners a host gave it are kept by the
// component and not by a picker: a host subscribes as early as a layout effect
// or the ref itself, before the component's own effect has made a picker, and
// strict mode makes two. Each picker the component makes is given them all,
// and so the host's elements given to `setOverlay` and `setVenuePanel`. The handle's other calls of
// the view shown reach the picker that runs, and do nothing while none does.

import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { SettleError, createPicker, type Hold, type Picker, type PickerOptions, type PickerState, type PickerView } from '../picker/index';

/**
 * What a ref of the component holds: one object for as long as the component is mounted. One that is kept after the
 * component is gone still reaches the picker it made last.
 */
export interface SeatPickerHandle {
  /** Gives up the buyer's hold. Resolves when the service has answered, or could not be reached. */
  releaseHold(): Promise<void>;
  /**
   * Gives up the buyer's hold as `releaseHold()` does, and resolves with the picker's answer: `true` where the buyer
   * holds nothing now. `false` before the component has made its picker: nothing was released.
   */
  tryReleaseHold(): Promise<boolean>;
  /** The hold as the service last answered it, or `null`. */
  getHold(): Hold | null;
  /**
   * The state of the picker's store: the store's own object, the same one until something changes. `null` before the
   * component has made its picker.
   */
  getState(): PickerState | null;
  /**
   * Calls `listener` after every change of the state, and when the component has made a picker, where `getState()`
   * answers that picker's state from then on. It may be called before there is a picker, and the listener stays through
   * strict mode's second mount. Answers a function that ends the subscription; it ends with the component too.
   */
  subscribe(listener: () => void): () => void;
  /**
   * What a host goes to payment with (`docs/picker.md`, "Going on to payment"). Before the component has made its
   * picker, it is rejected with a `SettleError` whose code is `STOPPED`: there is no picker that runs to ask.
   */
  settle(): Promise<Hold | null>;
  /** The picker's `toggleSeat`: a seat toggled as a tap on it in the view shown does. Nothing before there is a picker. */
  toggleSeat(seatId: string): void;
  /** The picker's `removeSeat`: what the cart's Remove does. Nothing before there is a picker. */
  removeSeat(seatId: string): void;
  /** The picker's `giveUpHold`: what the cart's Give up all seats does. Nothing before there is a picker. */
  giveUpHold(): void;
  /** The picker's `focusSeat`. Nothing before there is a picker. */
  focusSeat(seatId: string | null): void;
  /** The picker's `setHighlight`. Nothing before there is a picker. */
  setHighlight(categoryId: string | null): void;
  /** The picker's `showView`. Nothing before there is a picker. */
  showView(view: PickerView): void;
  /** The view the picker shows; before there is a picker, the view it is to show first (`initialView`, else the map). */
  getView(): PickerView;
  /** The picker's `viewFromSeat`: the 3D view at the view from a seat of the hold. Nothing before there is a picker. */
  viewFromSeat(seatId?: string): void;
  /** The picker's `openBestAvailable`. Nothing before there is a picker. */
  openBestAvailable(category?: string): void;
  /** The picker's `closeBestAvailable`. Nothing before there is a picker. */
  closeBestAvailable(): void;
  /**
   * The picker's `setOverlay`. Given before there is a picker, or between strict mode's two, the element is kept and
   * given to the picker that runs.
   */
  setOverlay(element: HTMLElement | null): void;
  /**
   * The picker's `setVenuePanel`. Given before there is a picker, or between strict mode's two, the element is kept and
   * given to the picker that runs.
   */
  setVenuePanel(element: HTMLElement | null): void;
}

export type SeatPickerProps = PickerOptions & {
  /** The class of the `div` the picker is drawn in, through which the host gives it its size. */
  className?: string;
};

/**
 * Calls a listener of the host's as the store does: what it throws stops nothing, and is reported as the store reports
 * it, with `reportError` in a page and on the console elsewhere, where a `reportError` may end the process.
 */
function tell(listener: () => void): void {
  try {
    listener();
  } catch (error) {
    try {
      if (typeof reportError === 'function' && typeof document === 'object' && document !== null) reportError(error);
      else if (typeof console === 'object' && console !== null) console.error(error);
    } catch {
      // A report that fails is not let stop the component either.
    }
  }
}

/**
 * The seat picker: the map and the list, drawn from a store on `adapter`, which is
 * started when the component is mounted and stopped when it is unmounted.
 * The `div` fills its container: as wide as it, and as tall as it where the
 * container has a height, the picker scrolling inside. The host gives the
 * container its size. The styles are `open-seatmap/picker.css`, which the
 * host loads as a stylesheet: the component injects none.
 */
export const SeatPicker = forwardRef<SeatPickerHandle, SeatPickerProps>(function SeatPicker(props, ref) {
  const { className, ...options } = props;
  const element = useRef<HTMLDivElement>(null);
  const picker = useRef<Picker | null>(null);
  // The picker that runs. `picker` keeps the last one made, which a handle still reaches once it is destroyed.
  const running = useRef<Picker | null>(null);
  // The host's listeners, each with the end of its subscription to the picker that runs, where one runs.
  const listeners = useRef(new Map<() => void, (() => void) | undefined>());
  // The host's element for the slot under the map's bar, and its panel for the 3D view, which each picker made is given.
  const overlay = useRef<HTMLElement | null>(null);
  const panel = useRef<HTMLElement | null>(null);
  // The view the picker is to show first, of the first drawing: what getView() answers before there is a picker.
  const firstView = useRef<PickerView>(options.initialView ?? 'map');

  // Made once, with the options of the first drawing; strict mode runs this twice, with a destroy() between.
  useEffect(() => {
    const container = element.current;
    if (container === null) return undefined;
    const made = createPicker(container, options);
    const heard = listeners.current;
    picker.current = made;
    running.current = made;
    if (overlay.current !== null) made.setOverlay(overlay.current);
    if (panel.current !== null) made.setVenuePanel(panel.current);
    const waiting = [...heard.keys()];
    for (const listener of waiting) heard.set(listener, made.subscribe(listener));
    // The state was null, or a destroyed picker's: each is told that there is another to read.
    for (const listener of waiting) tell(listener);
    return () => {
      // First, so that the listeners hear what it changes, such as a question it closes.
      made.destroy();
      running.current = null;
      for (const [listener, end] of heard) {
        end?.();
        heard.set(listener, undefined);
      }
    };
    // The picker is made once: what changes later goes to setOptions below.
  }, []);

  // Every drawing hands the options that can change, each named, so that one the host took away is taken away.
  useEffect(() => {
    picker.current?.setOptions({
      onHoldChange: options.onHoldChange,
      onError: options.onError,
      newIdempotencyKey: options.newIdempotencyKey,
      oneCategoryPerHold: options.oneCategoryPerHold,
      confirmAccessibleRequest: options.confirmAccessibleRequest,
      onViewChange: options.onViewChange,
      onVenueStatus: options.onVenueStatus,
    });
  });

  // One handle for as long as the component is mounted. React hands a callback ref that is a new function at every
  // drawing the handle again, which a host may keep in its state: a new object each time would draw the host again
  // without end.
  const handle = useRef<SeatPickerHandle | null>(null);
  if (handle.current === null) {
    handle.current = {
      releaseHold: () => picker.current?.releaseHold() ?? Promise.resolve(),
      tryReleaseHold: () => picker.current?.tryReleaseHold() ?? Promise.resolve(false),
      getHold: () => picker.current?.getHold() ?? null,
      getState: () => picker.current?.getState() ?? null,
      subscribe: (listener) => {
        const heard = listeners.current;
        heard.set(listener, running.current?.subscribe(listener));
        return () => {
          heard.get(listener)?.();
          heard.delete(listener);
        };
      },
      settle: () => picker.current?.settle() ?? Promise.reject(new SettleError('STOPPED')),
      toggleSeat: (seatId) => running.current?.toggleSeat(seatId),
      removeSeat: (seatId) => running.current?.removeSeat(seatId),
      giveUpHold: () => running.current?.giveUpHold(),
      focusSeat: (seatId) => running.current?.focusSeat(seatId),
      setHighlight: (categoryId) => running.current?.setHighlight(categoryId),
      showView: (view) => running.current?.showView(view),
      getView: () => picker.current?.getView() ?? firstView.current,
      viewFromSeat: (seatId) => running.current?.viewFromSeat(seatId),
      openBestAvailable: (category) => running.current?.openBestAvailable(category),
      closeBestAvailable: () => running.current?.closeBestAvailable(),
      setOverlay: (element) => {
        overlay.current = element;
        running.current?.setOverlay(element);
      },
      setVenuePanel: (element) => {
        panel.current = element;
        running.current?.setVenuePanel(element);
      },
    };
  }
  const stable = handle.current;
  useImperativeHandle(ref, () => stable, []);

  return <div ref={element} className={className === undefined ? 'sp-picker' : `sp-picker ${className}`} />;
});
