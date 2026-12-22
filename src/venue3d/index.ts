// open-seatmap/venue3d: a 3D view of the venue, drawn with three from the
// store a picker draws. three is a peer dependency of this entry alone, and
// the picker is its own entry: the build leaves both to the host's modules
// (`tsup.config.ts`), so that a page has one three and one picker.
//
// The view itself is not built yet. Until it is, `mountVenueView` builds the
// venue's geometry from the store's state, as the view will, and throws: no
// host mounts it yet.

import { REVISION } from 'three';
import { drawMark, type PickerStore } from '../picker/index';
import { buildVenueGeometry } from './geometry';
import { resolveHeights } from './heights';

/**
 * Mounts the 3D view of the venue that `store` shows in `element`. Not built
 * yet: it builds the venue's geometry, then throws.
 *
 * @throws {Error} always, until the view is built.
 */
export function mountVenueView(element: HTMLElement, store: PickerStore): never {
  const state = store.getState();
  buildVenueGeometry(state, resolveHeights(state));
  throw new Error(`open-seatmap/venue3d: the view is not built yet, so nothing was mounted in ${element.tagName.toLowerCase()} (three r${REVISION}, the picker's ${drawMark.name})`);
}
