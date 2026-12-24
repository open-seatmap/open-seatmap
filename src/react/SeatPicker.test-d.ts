import { describe, expectTypeOf, test } from 'vitest';
import type { AccessibleRequest, PickerState, PickerView } from '../picker/index';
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

  test('the ten calls of the shown view, as the picker has them', () => {
    expectTypeOf<SeatPickerHandle['toggleSeat']>().toEqualTypeOf<(seatId: string) => void>();
    expectTypeOf<SeatPickerHandle['removeSeat']>().toEqualTypeOf<(seatId: string) => void>();
    expectTypeOf<SeatPickerHandle['giveUpHold']>().toEqualTypeOf<() => void>();
    expectTypeOf<SeatPickerHandle['focusSeat']>().toEqualTypeOf<(seatId: string | null) => void>();
    expectTypeOf<SeatPickerHandle['setHighlight']>().toEqualTypeOf<(categoryId: string | null) => void>();
    expectTypeOf<SeatPickerHandle['showView']>().toEqualTypeOf<(view: PickerView) => void>();
    expectTypeOf<SeatPickerHandle['getView']>().toEqualTypeOf<() => PickerView>();
    expectTypeOf<SeatPickerHandle['openBestAvailable']>().toEqualTypeOf<(category?: string) => void>();
    expectTypeOf<SeatPickerHandle['closeBestAvailable']>().toEqualTypeOf<() => void>();
    expectTypeOf<SeatPickerHandle['setOverlay']>().toEqualTypeOf<(element: HTMLElement | null) => void>();
    expectTypeOf<NonNullable<SeatPickerProps['onViewChange']>>().toEqualTypeOf<(view: PickerView) => void>();
    expectTypeOf<SeatPickerProps['cart']>().toEqualTypeOf<'toolkit' | 'host' | undefined>();
    // @ts-expect-error a handle without the calls of the shown view is not a SeatPickerHandle
    const partial: SeatPickerHandle = { ...({} as Omit<SeatPickerHandle, 'toggleSeat' | 'removeSeat' | 'giveUpHold' | 'focusSeat' | 'setHighlight' | 'showView' | 'getView' | 'openBestAvailable' | 'closeBestAvailable' | 'setOverlay'>) };
    void partial;
  });
});
