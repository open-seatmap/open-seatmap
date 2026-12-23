// What a tap on the map does, by the pointer that made it and how far apart
// the seats under it are drawn. A finger or a pen (a coarse pointer) is wider
// than a seat drawn closer than `TOUCH_SEAT_PX` to the next: such a tap only
// zooms in, and never chooses a seat. From that pitch on, a tap on a seat
// focuses it where the host shows a preview of it first (`touchPreview`), and
// else chooses it, as a mouse does; a tap off every seat takes the focus away.
// A mouse chooses the seat it clicks, and zooms in below
// `TAP_ZOOM_PITCH_PX`. The rule is a function of what it is handed and of
// nothing else, so that the map and the 3D view take a tap by one rule.

/** The least pitch, in CSS pixels, at which a finger or a pen chooses a seat: below it a tap zooms in to it. */
export const TOUCH_SEAT_PX = 44;
/** The least pitch, in CSS pixels, at which a mouse chooses a seat: below it a click zooms in to it. */
export const TAP_ZOOM_PITCH_PX = 20;

/** What a tap does: zoom in about itself, focus the seat, choose it or give it up, take the focus away, or nothing. */
export type TouchAction = 'zoom' | 'focus' | 'toggle' | 'clear' | 'none';

/** Whether a pointer event's `pointerType` is a coarse pointer's, a finger's or a pen's: any other is taken as a mouse. */
export const isCoarse = (pointerType: string): boolean => pointerType === 'touch' || pointerType === 'pen';

/**
 * What a tap does. `pointerType` is the pointer event's: `touch` and `pen`
 * are coarse, anything else is taken as a mouse. `pitchPx` is the distance
 * from seat to seat on the screen where the tap is, in CSS pixels; one that
 * is no number is taken as below every threshold. `onSeat`: a seat is under
 * the tap. `touchPreview`: the host shows a seat before it is chosen.
 */
export function touchAction(tap: { pointerType: string; pitchPx: number; onSeat: boolean; touchPreview: boolean }): TouchAction {
  if (isCoarse(tap.pointerType)) {
    // Below 44 px a finger may land on the seat beside the one it aimed at: it zooms, whatever is under it.
    if (!(tap.pitchPx >= TOUCH_SEAT_PX)) return 'zoom';
    if (!tap.onSeat) return 'clear';
    return tap.touchPreview ? 'focus' : 'toggle';
  }
  if (!(tap.pitchPx >= TAP_ZOOM_PITCH_PX)) return 'zoom';
  return tap.onSeat ? 'toggle' : 'none';
}
