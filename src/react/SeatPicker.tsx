// The picker as a React component. It makes one picker with `createPicker`
// in an effect, when it is mounted, and destroys it when it is unmounted, so
// strict mode's mount, unmount and mount leaves one picker and no timer of
// the first. Later props are handed to `setOptions`: the component is never
// mounted again for a new callback or a new object of the same options, and
// what `setOptions` does not take is read once (`docs/picker.md`, "A picker
// on a page"). React draws the `div` and nothing in it: the list in it is the
// picker's.

import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { createPicker, type Hold, type Picker, type PickerOptions } from '../picker/index';

/** What a ref of the component holds. */
export interface SeatPickerHandle {
  /** Gives up the buyer's hold. Resolves when the service has answered, or could not be reached. */
  releaseHold(): Promise<void>;
  /** The hold as the service last answered it, or `null`. */
  getHold(): Hold | null;
  /** What a host goes to payment with (`docs/picker.md`, "Going on to payment"). Rejected while no picker was made yet. */
  settle(): Promise<Hold | null>;
}

export type SeatPickerProps = PickerOptions & {
  /** The class of the `div` the picker is drawn in, through which the host gives it its size. */
  className?: string;
};

/**
 * The seat picker: the list mode, drawn from a store on `adapter`, which is
 * started when the component is mounted and stopped when it is unmounted.
 * The `div` is a block, as wide as its container; the host gives it a height
 * and a way to scroll through `className`, where it wants one. The styles are
 * `open-seatmap/picker.css`, which the host loads as a stylesheet: the
 * component injects none.
 */
export const SeatPicker = forwardRef<SeatPickerHandle, SeatPickerProps>(function SeatPicker(props, ref) {
  const { className, ...options } = props;
  const element = useRef<HTMLDivElement>(null);
  const picker = useRef<Picker | null>(null);

  // Made once, with the options of the first drawing; strict mode runs this twice, with a destroy() between.
  useEffect(() => {
    const container = element.current;
    if (container === null) return undefined;
    const made = createPicker(container, options);
    picker.current = made;
    return () => made.destroy();
    // The picker is made once: what changes later goes to setOptions below.
  }, []);

  // Every drawing hands the options that can change, each named, so that one the host took away is taken away.
  useEffect(() => {
    picker.current?.setOptions({
      onHoldChange: options.onHoldChange,
      onError: options.onError,
      newIdempotencyKey: options.newIdempotencyKey,
      oneCategoryPerHold: options.oneCategoryPerHold,
    });
  });

  useImperativeHandle(
    ref,
    () => ({
      releaseHold: () => picker.current?.releaseHold() ?? Promise.resolve(),
      getHold: () => picker.current?.getHold() ?? null,
      settle: () => picker.current?.settle() ?? Promise.reject(new Error('no picker has been made yet: the component is not mounted')),
    }),
    [],
  );

  return <div ref={element} className={className} />;
});
