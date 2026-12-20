import { describe, expectTypeOf, test } from 'vitest';
import type { AccessibleRequest, PickerState } from '../picker/index';
import { useSeatPickerState, type SeatPickerHandle, type SeatPickerProps } from './index';

describe('the handle of the component', () => {
  test('the members of 0.1.0 as they were, and the new ones', () => {
    expectTypeOf<SeatPickerHandle['releaseHold']>().toEqualTypeOf<() => Promise<void>>();
    expectTypeOf<SeatPickerHandle['tryReleaseHold']>().toEqualTypeOf<() => Promise<boolean>>();
    expectTypeOf<SeatPickerHandle['getState']>().toEqualTypeOf<() => PickerState | null>();
    expectTypeOf<SeatPickerHandle['subscribe']>().toEqualTypeOf<(listener: () => void) => () => void>();
    expectTypeOf(useSeatPickerState).toEqualTypeOf<(handle: SeatPickerHandle | null) => PickerState | null>();
    expectTypeOf<NonNullable<SeatPickerProps['confirmAccessibleRequest']>>().parameter(0).toEqualTypeOf<AccessibleRequest>();
    // @ts-expect-error releaseHold() gives no answer to read
    const answer: Promise<boolean> = ({} as SeatPickerHandle).releaseHold();
    void answer;
  });
});
