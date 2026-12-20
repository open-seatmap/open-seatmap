// The state of a picker for a component of the host's: what a way to payment
// beside the picker reads. It reads the handle of `SeatPicker` and nothing of
// the picker's code, so it adds nothing but React's own hook to a page.

import { useCallback, useSyncExternalStore } from 'react';
import type { PickerState } from '../picker/index';
import type { SeatPickerHandle } from './SeatPicker';

const nothingToEnd = (): void => undefined;
/** A server draws no picker, and neither does the browser's first drawing of what a server wrote. */
const onServer = (): null => null;

/**
 * The state of the picker that `handle` holds, drawn again at every change of
 * it. `null` while there is no handle, before the component has made its
 * picker, and on a server. The handle is kept in the host's own state, which a
 * callback ref sets (`<SeatPicker ref={setHandle} />`): a ref object changes
 * without a drawing, and is not followed.
 */
export function useSeatPickerState(handle: SeatPickerHandle | null): PickerState | null {
  const subscribe = useCallback((listener: () => void) => handle?.subscribe(listener) ?? nothingToEnd, [handle]);
  const getState = useCallback(() => handle?.getState() ?? null, [handle]);
  return useSyncExternalStore(subscribe, getState, onServer);
}
