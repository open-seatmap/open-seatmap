// Type tests of a picker's handle: this file is compiled and never run. The
// types of the members are written out here, and the line marked
// `@ts-expect-error` is an error of its own the day it type-checks.

import { describe, expectTypeOf, test } from 'vitest';
import type { SeatFlag } from '../format/index';
import type { AccessibleRequest, Picker, PickerOptions, PickerState, PickerStore } from './index';

describe('the handle of a picker', () => {
  test('releaseHold() resolves with nothing, as in 0.1.0, and tryReleaseHold() with a boolean', () => {
    expectTypeOf<Picker['releaseHold']>().toEqualTypeOf<() => Promise<void>>();
    expectTypeOf<Picker['tryReleaseHold']>().toEqualTypeOf<() => Promise<boolean>>();
    expectTypeOf<Picker['getState']>().toEqualTypeOf<() => PickerState>();
    expectTypeOf<Picker['subscribe']>().toEqualTypeOf<(listener: () => void) => () => void>();
    // @ts-expect-error releaseHold() gives no answer to read
    const answer: Promise<boolean> = ({} as Picker).releaseHold();
    void answer;
  });

  test('the host is asked about a seat with its flags and the rule, or about a request for the best seats; the state shows what it was asked', () => {
    expectTypeOf<Extract<AccessibleRequest, { kind: 'seat' }>>().toEqualTypeOf<{ kind: 'seat'; seatId: string; flags: readonly SeatFlag[]; rule: 'reserved' | 'released' }>();
    expectTypeOf<Extract<AccessibleRequest, { kind: 'bestAvailable' }>>().toEqualTypeOf<{ kind: 'bestAvailable'; category: string; quantity: number; wheelchair: number }>();
    expectTypeOf<NonNullable<PickerOptions['confirmAccessibleRequest']>>().toEqualTypeOf<(request: AccessibleRequest) => boolean | Promise<boolean>>();
    expectTypeOf<PickerState['awaitingHost']>().toEqualTypeOf<AccessibleRequest | null>();
  });

  test('the store keeps a focused seat and a highlighted category, which a host sets and the state shows; touchPreview is a switch', () => {
    expectTypeOf<PickerStore['focusSeat']>().toEqualTypeOf<(seatId: string | null) => void>();
    expectTypeOf<PickerStore['setHighlight']>().toEqualTypeOf<(categoryId: string | null) => void>();
    expectTypeOf<PickerState['focused']>().toEqualTypeOf<string | null | undefined>();
    expectTypeOf<PickerState['highlight']>().toEqualTypeOf<string | null | undefined>();
    expectTypeOf<PickerOptions['touchPreview']>().toEqualTypeOf<boolean | undefined>();
    // An object of a host's typed as a store has the two.
    // @ts-expect-error a store without focusSeat and setHighlight is not a PickerStore
    const partial: PickerStore = { ...({} as Omit<PickerStore, 'focusSeat' | 'setHighlight'>) };
    void partial;
  });
});
