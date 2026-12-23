// open-seatmap/venue3d: a 3D view of the venue, drawn with three from the
// store a picker draws. three is a peer dependency of this entry alone, and
// the picker is its own entry: the build leaves both to the host's modules
// (`tsup.config.ts`), so that a page has one three and one picker.

import type { PickerStore, VenueView, VenueViewOptions } from '../picker/index';
import { createVenueView } from './view';

/**
 * Mounts the 3D view of the venue that `store` shows in `element`, and
 * answers it. It returns at once: the venue is built in short slices from the
 * first state `view.update` hands over, and `options.onReady()` follows its
 * first frame. Of the store it needs only `openSection` and `closeSection`,
 * which are all a picker hands it, to open and close the sections the view
 * shows; the state comes through `view.update`. `view.dispose()` frees
 * everything, the renderer's context too.
 */
export function mountVenueView(element: HTMLElement, store: Pick<PickerStore, 'openSection' | 'closeSection'>, options: VenueViewOptions): VenueView {
  return createVenueView(element, store, options);
}
