// The rule a tap on the map is taken by: a finger or a pen is never let choose
// a seat drawn closer than 44 CSS pixels to the next, and a mouse zooms in
// below 20, as it always did.

import { describe, expect, it } from 'vitest';
import { TOUCH_SEAT_PX, touchAction } from './touch';

describe('touchAction', () => {
  it.each([
    [{ pointerType: 'touch', pitchPx: 43.9, onSeat: true, touchPreview: true }, 'zoom'],
    [{ pointerType: 'touch', pitchPx: 44, onSeat: true, touchPreview: true }, 'focus'],
    [{ pointerType: 'touch', pitchPx: 44, onSeat: true, touchPreview: false }, 'toggle'],
    [{ pointerType: 'pen', pitchPx: 30, onSeat: true, touchPreview: false }, 'zoom'],
    [{ pointerType: 'touch', pitchPx: 60, onSeat: false, touchPreview: true }, 'clear'],
    [{ pointerType: 'mouse', pitchPx: 19.9, onSeat: true, touchPreview: true }, 'zoom'],
    [{ pointerType: 'mouse', pitchPx: 20, onSeat: true, touchPreview: true }, 'toggle'],
  ])('%o → %s', (tap, action) => expect(touchAction(tap)).toBe(action));

  it('a finger or a pen below 44 px zooms whatever is under it; a pitch that is no number is taken as below; a mouse off a seat at 20 px or more does nothing', () => {
    expect(TOUCH_SEAT_PX).toBe(44);
    for (const pointerType of ['touch', 'pen']) {
      for (const onSeat of [true, false]) {
        for (const touchPreview of [true, false]) {
          expect(touchAction({ pointerType, pitchPx: 43.9, onSeat, touchPreview })).toBe('zoom');
          expect(touchAction({ pointerType, pitchPx: Number.NaN, onSeat, touchPreview })).toBe('zoom');
        }
      }
      expect(touchAction({ pointerType, pitchPx: 44, onSeat: false, touchPreview: false })).toBe('clear');
      expect(touchAction({ pointerType, pitchPx: 64, onSeat: true, touchPreview: true })).toBe('focus');
    }
    expect(touchAction({ pointerType: 'mouse', pitchPx: 20, onSeat: false, touchPreview: true })).toBe('none');
    expect(touchAction({ pointerType: 'mouse', pitchPx: 64, onSeat: true, touchPreview: false })).toBe('toggle');
    expect(touchAction({ pointerType: 'mouse', pitchPx: 5, onSeat: false, touchPreview: false })).toBe('zoom');
    // A pointer of a kind this rule does not know is taken as a mouse.
    expect(touchAction({ pointerType: '', pitchPx: 30, onSeat: true, touchPreview: true })).toBe('toggle');
  });
});
