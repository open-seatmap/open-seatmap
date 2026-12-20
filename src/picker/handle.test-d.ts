// Type tests of a picker's handle: this file is compiled and never run. The
// types of the members are written out here, and the line marked
// `@ts-expect-error` is an error of its own the day it type-checks.

import { describe, expectTypeOf, test } from 'vitest';
import type { SeatFlag } from '../format/index';
import type { AccessibleRequest, Picker, PickerOptions, PickerState } from './index';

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
});
