// Type tests of a picker's handle: this file is compiled and never run. The
// types of the members are written out here, and the line marked
// `@ts-expect-error` is an error of its own the day it type-checks.

import { describe, expectTypeOf, test } from 'vitest';
import type { SeatFlag } from '../format/index';
import type { SeatPickerHandle } from '../react/index';
import type { mountVenueView } from '../venue3d/index';
import type { AccessibleRequest, CartOffers, Picker, PickerOptions, PickerState, PickerStore, PickerView, Venue3dModule, VenueFailureCode, VenueStatus, VenueTier, cartOffers, probeVenueTier } from './index';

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

  test('a host drives the shown view through the handle: the ten calls its own controls need', () => {
    expectTypeOf<PickerView>().toEqualTypeOf<'map' | 'venue3d' | 'list'>();
    expectTypeOf<Picker['toggleSeat']>().toEqualTypeOf<(seatId: string) => void>();
    expectTypeOf<Picker['removeSeat']>().toEqualTypeOf<(seatId: string) => void>();
    expectTypeOf<Picker['giveUpHold']>().toEqualTypeOf<() => void>();
    expectTypeOf<Picker['focusSeat']>().toEqualTypeOf<(seatId: string | null) => void>();
    expectTypeOf<Picker['setHighlight']>().toEqualTypeOf<(categoryId: string | null) => void>();
    expectTypeOf<Picker['showView']>().toEqualTypeOf<(view: PickerView) => void>();
    expectTypeOf<Picker['getView']>().toEqualTypeOf<() => PickerView>();
    expectTypeOf<Picker['openBestAvailable']>().toEqualTypeOf<(category?: string) => void>();
    expectTypeOf<Picker['closeBestAvailable']>().toEqualTypeOf<() => void>();
    expectTypeOf<Picker['setOverlay']>().toEqualTypeOf<(element: HTMLElement | null) => void>();
    expectTypeOf<PickerOptions['initialView']>().toEqualTypeOf<PickerView | undefined>();
    expectTypeOf<PickerOptions['cart']>().toEqualTypeOf<'toolkit' | 'host' | undefined>();
    expectTypeOf<NonNullable<PickerOptions['onViewChange']>>().toEqualTypeOf<(view: PickerView) => void>();
    expectTypeOf<typeof cartOffers>().toEqualTypeOf<(state: PickerState) => CartOffers>();
    expectTypeOf<CartOffers>().toEqualTypeOf<{ startAgain: boolean; giveUp: boolean; locked: boolean; removable: boolean }>();
    // An object of a host's typed as a picker has the ten.
    // @ts-expect-error a picker without the calls of the shown view is not a Picker
    const partial: Picker = { ...({} as Omit<Picker, 'toggleSeat' | 'removeSeat' | 'giveUpHold' | 'focusSeat' | 'setHighlight' | 'showView' | 'getView' | 'openBestAvailable' | 'closeBestAvailable' | 'setOverlay'>) };
    void partial;
  });

  test("the 3D view: a loader read once, a status that is live, a host's panel on the picker and on the handle, and the probe", () => {
    expectTypeOf<NonNullable<PickerOptions['venue3d']>>().toEqualTypeOf<{ load(): Promise<Venue3dModule>; tier?: 'full' | 'lite' }>();
    expectTypeOf<NonNullable<PickerOptions['onVenueStatus']>>().toEqualTypeOf<(status: VenueStatus, code?: VenueFailureCode) => void>();
    expectTypeOf<VenueStatus>().toEqualTypeOf<'none' | 'loading' | 'ready' | 'failed'>();
    expectTypeOf<VenueTier>().toEqualTypeOf<'full' | 'lite' | 'off'>();
    expectTypeOf<typeof probeVenueTier>().toEqualTypeOf<(doc: Document, options?: { tier?: 'full' | 'lite' }) => VenueTier>();
    expectTypeOf<Picker['setVenuePanel']>().toEqualTypeOf<(element: HTMLElement | null) => void>();
    expectTypeOf<SeatPickerHandle['setVenuePanel']>().toEqualTypeOf<(element: HTMLElement | null) => void>();
    // The view from a seat of the hold, for a host's own button: the most recent seat where no id is given.
    expectTypeOf<Picker['viewFromSeat']>().toEqualTypeOf<(seatId?: string) => void>();
    expectTypeOf<SeatPickerHandle['viewFromSeat']>().toEqualTypeOf<(seatId?: string) => void>();
    // Whether Best available is open, for a host's own button; the store's setter is the views', and optional.
    expectTypeOf<PickerState['bestAvailableOpen']>().toEqualTypeOf<boolean | undefined>();
    expectTypeOf<PickerStore['setBestAvailableOpen']>().toEqualTypeOf<((open: boolean) => void) | undefined>();
    // @ts-expect-error a picker without setVenuePanel is not a Picker
    const partial: Picker = { ...({} as Omit<Picker, 'setVenuePanel'>) };
    void partial;
  });

  test('the 3D module is handed only the two calls of the store it makes, in the picker and in its own entry', () => {
    expectTypeOf<Parameters<Venue3dModule['mountVenueView']>[1]>().toEqualTypeOf<Pick<PickerStore, 'openSection' | 'closeSection'>>();
    expectTypeOf<Parameters<typeof mountVenueView>[1]>().toEqualTypeOf<Pick<PickerStore, 'openSection' | 'closeSection'>>();
    const handed = {} as Parameters<Venue3dModule['mountVenueView']>[1];
    // @ts-expect-error what the module is handed has no call that answers the buyer's question
    handed.acceptConfirmation();
    // @ts-expect-error nor one that holds a seat
    handed.toggleSeat('S1-A-1');
  });
});
