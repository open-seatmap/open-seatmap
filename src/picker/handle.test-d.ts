// Type tests of a picker's handle: this file is compiled and never run. The
// types of the members are written out here, and the line marked
// `@ts-expect-error` is an error of its own the day it type-checks.

import { describe, expectTypeOf, test } from 'vitest';
import type { Picker, PickerState } from './index';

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
});
