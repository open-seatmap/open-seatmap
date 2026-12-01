// Type tests: this file is compiled and never run. A test passes when its
// lines type-check, and each one has a line marked `@ts-expect-error`, which
// the compiler reports as an error of its own the day that line type-checks.

import { describe, expectTypeOf, test } from 'vitest';
import type { Chart, ChartIndex, SectionDocument } from '../format/index';
import type {
  AdapterResult,
  AvailabilityDocument,
  CallOptions,
  ChangeHoldRequest,
  CreateHoldRequest,
  HeldPlaces,
  HeldSeat,
  Hold,
  MapDocument,
  MapState,
  SeatingAdapter,
  SectionTakenDocument,
} from './adapter';
import { PICKER_CODES, SERVICE_CODES, actionFor, type CodeAction } from './codes';

type Places = { areaId: string; quantity: number };
type Best = { category: string; quantity: number; accessible?: { wheelchair: number } };

/** The eight methods an adapter must have, written out here and not taken from the interface. */
interface Eight {
  readMap(): Promise<AdapterResult<MapDocument>>;
  readChart(map: MapDocument): Promise<AdapterResult<Chart | ChartIndex>>;
  readAvailability(): Promise<AdapterResult<AvailabilityDocument>>;
  readSectionTaken(sectionId: string): Promise<AdapterResult<SectionTakenDocument>>;
  createHold(request: CreateHoldRequest, options: CallOptions): Promise<AdapterResult<Hold>>;
  changeHold(holdId: string, request: ChangeHoldRequest, options: CallOptions): Promise<AdapterResult<Hold>>;
  releaseHold(holdId: string, options: CallOptions): Promise<AdapterResult<{ released: boolean; state?: string }>>;
  readHold(holdId: string): Promise<AdapterResult<Hold>>;
}

/** The keys of `T` that may not be left out. */
type RequiredKeys<T> = { [K in keyof T]-?: Record<never, never> extends Pick<T, K> ? never : K }[keyof T];

/** Each member of a union without the keys that can hold nothing: what is left is what is sent. */
type Sent<T> = T extends unknown ? { [K in keyof T as [T[K]] extends [undefined] ? never : K]: T[K] } : never;

declare const eight: Eight;
const take = <T>(value: T): T => value;
const adapter = (value: SeatingAdapter): SeatingAdapter => value;
const create = (request: CreateHoldRequest): CreateHoldRequest => request;
const change = (request: ChangeHoldRequest): ChangeHoldRequest => request;
const map = (document: MapDocument): MapDocument => document;

describe('SeatingAdapter', () => {
  test('an object with the eight required methods is a SeatingAdapter', () => {
    adapter(eight);
    expectTypeOf<Eight>().toExtend<SeatingAdapter>();
    expectTypeOf<RequiredKeys<SeatingAdapter>>().toEqualTypeOf<keyof Eight>();
    // @ts-expect-error an object with no method is not an adapter
    adapter({});
  });

  test('one without readHold is not', () => {
    const { readHold, ...seven } = eight;
    expectTypeOf(readHold).toBeFunction();
    expectTypeOf<Omit<Eight, 'readHold'>>().not.toExtend<SeatingAdapter>();
    // @ts-expect-error readHold is required
    adapter(seven);
  });

  test('one without any other of the eight is not either', () => {
    type StillAnAdapterWithout = { [K in keyof Eight]: Omit<Eight, K> extends SeatingAdapter ? K : never }[keyof Eight];
    expectTypeOf<StillAnAdapterWithout>().toBeNever();
    const { readMap, ...rest } = eight;
    expectTypeOf(readMap).toBeFunction();
    // @ts-expect-error readMap is required
    adapter(rest);
  });

  test('readChartSection, readCurrentHold and refreshSession may be left out, and have these signatures', () => {
    expectTypeOf<Exclude<keyof SeatingAdapter, RequiredKeys<SeatingAdapter>>>().toEqualTypeOf<'readChartSection' | 'readCurrentHold' | 'refreshSession'>();
    // The buyer's live hold takes nothing: no id, no key. It answers the hold, or null where there is none.
    expectTypeOf<NonNullable<SeatingAdapter['readCurrentHold']>>().toEqualTypeOf<() => Promise<AdapterResult<Hold | null>>>();
    adapter({ ...eight, readCurrentHold: () => Promise.resolve({ ok: true, value: null }) });
    adapter({ ...eight, readCurrentHold: () => Promise.resolve({ ok: false, code: 'NETWORK' }) });
    // @ts-expect-error a hold that is absent is null, never a key without a value
    adapter({ ...eight, readCurrentHold: () => Promise.resolve({ ok: true, value: undefined }) });
    // @ts-expect-error it reads the buyer's own hold and is handed no id
    adapter({ ...eight, readCurrentHold: (holdId: string) => Promise.resolve({ ok: true as const, value: null, holdId }) });
    expectTypeOf<NonNullable<SeatingAdapter['readChartSection']>>().toEqualTypeOf<
      (map: MapDocument, sectionId: string) => Promise<AdapterResult<SectionDocument>>
    >();
    expectTypeOf<NonNullable<SeatingAdapter['refreshSession']>>().toEqualTypeOf<() => Promise<void>>();
    // @ts-expect-error refreshSession answers nothing, so a method that takes a hold is not one
    adapter({ ...eight, refreshSession: (holdId: string) => Promise.resolve(holdId) });
  });

  test('every method has the parameters and the answer of the interface', () => {
    expectTypeOf<Pick<SeatingAdapter, keyof Eight>>().toEqualTypeOf<Eight>();
    expectTypeOf<SeatingAdapter['readChart']>().returns.resolves.toEqualTypeOf<AdapterResult<Chart | ChartIndex>>();
    expectTypeOf<SeatingAdapter['createHold']>().parameters.toEqualTypeOf<[CreateHoldRequest, CallOptions]>();
    expectTypeOf<SeatingAdapter['changeHold']>().parameters.toEqualTypeOf<[string, ChangeHoldRequest, CallOptions]>();
    expectTypeOf<SeatingAdapter['releaseHold']>().parameters.toEqualTypeOf<[string, CallOptions]>();
    expectTypeOf<SeatingAdapter['readHold']>().parameters.toEqualTypeOf<[string]>();
    // @ts-expect-error readHold answers a hold, not a map
    adapter({ ...eight, readHold: eight.readMap });
  });

  test('a write takes an idempotency key, and may take a signal', () => {
    expectTypeOf<CallOptions>().toEqualTypeOf<{ idempotencyKey: string; signal?: AbortSignal }>();
    const options: CallOptions = { idempotencyKey: 'k-1' };
    expectTypeOf(options.signal).toEqualTypeOf<AbortSignal | undefined>();
    // @ts-expect-error a write without an idempotency key
    take<CallOptions>({});
  });
});

describe('AdapterResult', () => {
  test('AdapterResult<Hold> narrows on ok', () => {
    const result = {} as AdapterResult<Hold>;
    if (result.ok) {
      expectTypeOf(result.value).toEqualTypeOf<Hold>();
      // @ts-expect-error an answer that is ok has no code
      expectTypeOf(result.code).toBeString();
    } else {
      expectTypeOf(result.code).toEqualTypeOf<string>();
      expectTypeOf(result.seats).toEqualTypeOf<string[] | undefined>();
      // @ts-expect-error a refusal has no value
      expectTypeOf(result.value).toEqualTypeOf<Hold>();
    }
    // @ts-expect-error before the check of ok, neither side is known
    expectTypeOf(result.value).toEqualTypeOf<Hold>();
  });

  test('a refusal has a code and the fields the table of codes names, each of which may be absent', () => {
    expectTypeOf<Extract<AdapterResult<Hold>, { ok: false }>>().toEqualTypeOf<{
      ok: false;
      code: string;
      seats?: string[];
      area?: string;
      holdId?: string;
      expiresAt?: number;
      now?: number;
      max?: number;
      version?: number;
      retryAfterSec?: number;
    }>();
    expectTypeOf<Extract<AdapterResult<Hold>, { ok: true }>>().toEqualTypeOf<{ ok: true; value: Hold }>();
    take<AdapterResult<Hold>>({ ok: false, code: 'HOLD_LOCKED' });
    // @ts-expect-error a refusal without a code
    take<AdapterResult<Hold>>({ ok: false });
  });
});

describe('CreateHoldRequest', () => {
  test('each of the three bodies alone is a CreateHoldRequest', () => {
    create({ seats: ['A-1', 'A-2'] });
    create({ places: { areaId: 'pit', quantity: 2 } });
    create({ bestAvailable: { category: 'floor', quantity: 2 } });
    expectTypeOf<{ seats: string[] }>().toExtend<CreateHoldRequest>();
    expectTypeOf<{ places: Places }>().toExtend<CreateHoldRequest>();
    expectTypeOf<{ bestAvailable: Best }>().toExtend<CreateHoldRequest>();
    // @ts-expect-error a request that asks for nothing
    create({});
  });

  test('a request for the best seats may say how many of them are wheelchair spaces, and nothing else of them', () => {
    create({ bestAvailable: { category: 'floor', quantity: 2, accessible: { wheelchair: 1 } } });
    change({ version: 3, add: { bestAvailable: { category: 'floor', quantity: 2, accessible: { wheelchair: 2 } } } });
    expectTypeOf<Extract<CreateHoldRequest, { bestAvailable: object }>['bestAvailable']>().toEqualTypeOf<{
      category: string;
      quantity: number;
      accessible?: { wheelchair: number };
    }>();
    // @ts-expect-error how many wheelchair spaces is a number
    create({ bestAvailable: { category: 'floor', quantity: 2, accessible: { wheelchair: true } } });
    // @ts-expect-error accessible without the number of wheelchair spaces
    create({ bestAvailable: { category: 'floor', quantity: 2, accessible: {} } });
    // @ts-expect-error accessible says nothing of companion seats: they come with the spaces
    create({ bestAvailable: { category: 'floor', quantity: 2, accessible: { wheelchair: 1, companion: 1 } } });
    // @ts-expect-error seats asked for by id carry no accessible: a wheelchair space is taken by its id like any seat
    create({ seats: ['A-1'], accessible: { wheelchair: 1 } });
  });

  test('seats and places in one request do not type-check', () => {
    expectTypeOf<{ seats: string[]; places: Places }>().not.toExtend<CreateHoldRequest>();
    // @ts-expect-error seats and places
    create({ seats: ['A-1'], places: { areaId: 'pit', quantity: 2 } });
  });

  test('seats and bestAvailable in one request do not type-check', () => {
    expectTypeOf<{ seats: string[]; bestAvailable: Best }>().not.toExtend<CreateHoldRequest>();
    // @ts-expect-error seats and bestAvailable
    create({ seats: ['A-1'], bestAvailable: { category: 'floor', quantity: 2 } });
  });

  test('places and bestAvailable in one request do not type-check', () => {
    expectTypeOf<{ places: Places; bestAvailable: Best }>().not.toExtend<CreateHoldRequest>();
    // @ts-expect-error places and bestAvailable
    create({ places: { areaId: 'pit', quantity: 2 }, bestAvailable: { category: 'floor', quantity: 2 } });
  });

  test('all three in one request do not type-check', () => {
    expectTypeOf<{ seats: string[]; places: Places; bestAvailable: Best }>().not.toExtend<CreateHoldRequest>();
    // @ts-expect-error seats, places and bestAvailable
    create({ seats: ['A-1'], places: { areaId: 'pit', quantity: 2 }, bestAvailable: { category: 'floor', quantity: 2 } });
  });

  test('what is sent is exactly one of the three bodies, and the key a request has tells which', () => {
    expectTypeOf<Sent<CreateHoldRequest>>().toEqualTypeOf<{ seats: string[] } | { places: Places } | { bestAvailable: Best }>();
    const request = {} as CreateHoldRequest;
    if (request.seats !== undefined) expectTypeOf(request).toExtend<{ seats: string[] }>();
    if (request.places !== undefined) expectTypeOf(request.places).toEqualTypeOf<Places>();
    if (request.bestAvailable !== undefined) expectTypeOf(request.bestAvailable).toEqualTypeOf<Best>();
    // @ts-expect-error places is an area and a quantity, not a list
    create({ places: [{ areaId: 'pit', quantity: 2 }] });
  });
});

describe('ChangeHoldRequest', () => {
  test('a version with an add of each of the three bodies is a ChangeHoldRequest', () => {
    change({ version: 3, add: { seats: ['A-1'] } });
    change({ version: 3, add: { places: { areaId: 'pit', quantity: 1 } } });
    change({ version: 3, add: { bestAvailable: { category: 'floor', quantity: 1 } } });
    expectTypeOf<{ version: number; add: CreateHoldRequest }>().toExtend<ChangeHoldRequest>();
    // @ts-expect-error an add without the version
    change({ add: { seats: ['A-1'] } });
  });

  test('a version with a remove of seats, or of places, is a ChangeHoldRequest', () => {
    change({ version: 3, remove: { seats: ['A-1'] } });
    change({ version: 3, remove: { places: { areaId: 'pit', quantity: 1 } } });
    expectTypeOf<{ version: number; remove: { seats: string[] } }>().toExtend<ChangeHoldRequest>();
    expectTypeOf<{ version: number; remove: { places: Places } }>().toExtend<ChangeHoldRequest>();
    // @ts-expect-error a remove without the version
    change({ remove: { seats: ['A-1'] } });
  });

  test('a ChangeHoldRequest with both add and remove does not type-check', () => {
    expectTypeOf<{ version: number; add: { seats: string[] }; remove: { seats: string[] } }>().not.toExtend<ChangeHoldRequest>();
    // @ts-expect-error add and remove
    change({ version: 3, add: { seats: ['A-1'] }, remove: { seats: ['A-2'] } });
  });

  test('one with neither add nor remove does not type-check', () => {
    expectTypeOf<{ version: number }>().not.toExtend<ChangeHoldRequest>();
    // @ts-expect-error neither add nor remove
    change({ version: 3 });
  });

  test('an add of two bodies does not type-check', () => {
    expectTypeOf<{ version: number; add: { seats: string[]; places: Places } }>().not.toExtend<ChangeHoldRequest>();
    // @ts-expect-error an add of seats and places
    change({ version: 3, add: { seats: ['A-1'], places: { areaId: 'pit', quantity: 1 } } });
  });

  test('a remove of seats and places does not type-check', () => {
    expectTypeOf<{ version: number; remove: { seats: string[]; places: Places } }>().not.toExtend<ChangeHoldRequest>();
    // @ts-expect-error a remove of seats and places
    change({ version: 3, remove: { seats: ['A-1'], places: { areaId: 'pit', quantity: 1 } } });
  });

  test('a remove of bestAvailable does not type-check', () => {
    expectTypeOf<{ version: number; remove: { bestAvailable: Best } }>().not.toExtend<ChangeHoldRequest>();
    // @ts-expect-error nothing is removed by category
    change({ version: 3, remove: { bestAvailable: { category: 'floor', quantity: 1 } } });
  });

  test('what is sent is a version with an add, or a version with a remove of exactly one of two', () => {
    type Remove = Extract<ChangeHoldRequest, { remove: object }>['remove'];
    expectTypeOf<Sent<ChangeHoldRequest>>().toEqualTypeOf<{ version: number; add: CreateHoldRequest } | { version: number; remove: Remove }>();
    expectTypeOf<Sent<Remove>>().toEqualTypeOf<{ seats: string[] } | { places: Places }>();
    const request = {} as ChangeHoldRequest;
    if (request.add !== undefined) expectTypeOf(request.add).toEqualTypeOf<CreateHoldRequest>();
    if (request.remove !== undefined) expectTypeOf(request.remove).toEqualTypeOf<Remove>();
    // @ts-expect-error the version is a number
    change({ version: '3', add: { seats: ['A-1'] } });
  });
});

describe('the documents', () => {
  test('a MapDocument without chartIndexPath and overlay type-checks', () => {
    const document = map({
      state: 'on_sale',
      chartHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      chartPath: '/charts/e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855.json',
      categories: { floor: { priceRef: 'floor-standard' } },
      rules: { holdSeconds: 600, maxSeatsPerOrder: 8 },
    });
    expectTypeOf(document.chartIndexPath).toEqualTypeOf<string | undefined>();
    expectTypeOf(document.overlay).toEqualTypeOf<{ sections?: Record<string, string>; seats?: Record<string, string> } | undefined>();
    expectTypeOf<RequiredKeys<MapDocument>>().toEqualTypeOf<'state' | 'chartHash' | 'chartPath' | 'categories' | 'rules'>();
    map({
      state: 'on_sale',
      // @ts-expect-error a map whose chartHash is not a string
      chartHash: 0xe3b0c442,
      chartPath: '/charts/e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855.json',
      categories: {},
      rules: { holdSeconds: 600, maxSeatsPerOrder: 8 },
    });
    // @ts-expect-error a map without its chartHash
    map({ state: 'on_sale', chartPath: document.chartPath, categories: {}, rules: { holdSeconds: 600, maxSeatsPerOrder: 8 } });
  });

  test('a MapDocument has these fields, and its state may be a value this release does not know', () => {
    expectTypeOf<MapDocument>().toEqualTypeOf<{
      state: string;
      chartHash: string;
      chartPath: string;
      categories: Record<string, { priceRef: string }>;
      rules: { holdSeconds: number; maxSeatsPerOrder: number; accessibleSeats?: string };
      pollSeconds?: number;
      chartIndexPath?: string;
      overlay?: { sections?: Record<string, string>; seats?: Record<string, string> };
    }>();
    expectTypeOf<MapState>().toEqualTypeOf<'on_sale' | 'paused_admissions' | 'paused_holds' | 'paused_payments' | 'closed'>();
    expectTypeOf<MapState>().toExtend<MapDocument['state']>();
    // @ts-expect-error a state that is not one of the five is not a MapState
    take<MapState>('sold_out');
  });

  test('the rules of a map may say whether accessible seats are reserved or released, or a word a later release adds', () => {
    const document = map({
      state: 'on_sale',
      chartHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      chartPath: '/charts/e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855.json',
      categories: {},
      rules: { holdSeconds: 600, maxSeatsPerOrder: 8 },
    });
    map({ ...document, rules: { ...document.rules, accessibleSeats: 'reserved' } });
    map({ ...document, rules: { ...document.rules, accessibleSeats: 'released' } });
    map({ ...document, rules: { ...document.rules, accessibleSeats: 'something-new' } });
    expectTypeOf(document.rules.accessibleSeats).toEqualTypeOf<string | undefined>();
    expectTypeOf<'reserved' | 'released'>().toExtend<NonNullable<MapDocument['rules']['accessibleSeats']>>();
    expectTypeOf<RequiredKeys<MapDocument['rules']>>().toEqualTypeOf<'holdSeconds' | 'maxSeatsPerOrder'>();
    // @ts-expect-error the rule is a word, not a switch
    map({ ...document, rules: { ...document.rules, accessibleSeats: true } });
  });

  test('availability and the taken seats of a section have these fields', () => {
    expectTypeOf<AvailabilityDocument>().toEqualTypeOf<{ sections: Record<string, { free: Record<string, number>; v?: string }> }>();
    expectTypeOf<SectionTakenDocument>().toEqualTypeOf<{ taken: string[]; v?: string }>();
    const taken: SectionTakenDocument = { taken: [] };
    expectTypeOf(taken.v).toEqualTypeOf<string | undefined>();
    // @ts-expect-error the taken seats are seat ids, not a count
    take<SectionTakenDocument>({ taken: 3 });
  });

  test('a hold has these fields; a seat at a table has no row, and a hold without places has no list of them', () => {
    expectTypeOf<HeldSeat>().toEqualTypeOf<{ seatId: string; section: string; row?: string; seat: string; category: string }>();
    expectTypeOf<HeldPlaces>().toEqualTypeOf<{ areaId: string; area: string; category: string; quantity: number }>();
    expectTypeOf<Hold>().toEqualTypeOf<{
      holdId: string;
      state: string;
      version: number;
      expiresAt: number;
      now: number;
      seats: HeldSeat[];
      places?: HeldPlaces[];
    }>();
    const hold: Hold = {
      holdId: 'h-1',
      state: 'active',
      version: 1,
      expiresAt: 1800000600,
      now: 1800000000,
      seats: [{ seatId: 'T1-1', section: 'Table 1', seat: '1', category: 'floor' }],
    };
    expectTypeOf(hold.places).toEqualTypeOf<HeldPlaces[] | undefined>();
    // @ts-expect-error a held seat without its category
    take<HeldSeat>({ seatId: 'A-1', section: 'A', row: '1', seat: '1' });
  });
});

describe('the types of the table of codes', () => {
  test('CodeAction is the sixteen actions of the table', () => {
    expectTypeOf<CodeAction>().toEqualTypeOf<
      | 'mark-taken'
      | 'view-only'
      | 'show-other-hold'
      | 'revert'
      | 'reread-map'
      | 'freeze'
      | 'restart'
      | 'reread-and-repeat'
      | 'wait'
      | 'refresh-session'
      | 'forget'
      | 'resend'
      | 'reject'
      | 'unavailable'
      | 'stop'
      | 'fault'
    >();
    // @ts-expect-error unknown is what actionFor answers for a code outside the table, and not an action of it
    take<CodeAction>('unknown');
  });

  test('actionFor takes any string and answers an action or unknown', () => {
    expectTypeOf(actionFor).toEqualTypeOf<(code: string) => CodeAction | 'unknown'>();
    // @ts-expect-error a code is a string
    actionFor(404);
  });

  test('PICKER_CODES and SERVICE_CODES cannot be written to', () => {
    expectTypeOf(PICKER_CODES).toEqualTypeOf<Readonly<Record<string, CodeAction>>>();
    expectTypeOf(SERVICE_CODES).toEqualTypeOf<readonly string[]>();
    // @ts-expect-error the table is read-only
    PICKER_CODES.NETWORK = 'stop';
    // @ts-expect-error the list is read-only
    SERVICE_CODES.push('NETWORK');
  });
});
