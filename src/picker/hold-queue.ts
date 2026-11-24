// The hold queue: what the buyer has asked for and the service has still to
// answer. A buyer taps faster than a network answers, and a service takes
// one change to a hold at a time, each naming the version it changes. So one
// write is in flight at a time, and the taps made meanwhile are folded into
// the fewest writes that say the same thing: one for the removals and then
// one for the additions, because a change is one or the other. A removal
// that can only follow an addition waits behind it: a swap of every seat of
// the hold, which would leave the hold empty and is dropped with the
// addition when that is refused; and a removal that keeps the companion rule
// only once the addition has landed (`flight.ts` has that rule, and drops
// the removal when the addition did not land). Where a swap of every seat
// would not fit, the new seats beside the old ones being more than a hold
// may have, the hold is released first, and what is to be added makes a new
// hold.
//
// The queue holds no hold. It is told what the buyer holds each time it is
// asked something, and answers the next write to make. It never sends, never
// waits and reads no clock: the store does that.

import type { CreateHoldRequest } from './adapter';

/** The next write: what the queue hands the store to send. */
export type QueueOp =
  /** A new hold. */
  | { kind: 'create'; ask: CreateHoldRequest }
  /** A change that adds to the hold. */
  | { kind: 'add'; ask: CreateHoldRequest }
  /** A change that removes seats. */
  | { kind: 'remove'; seats: string[] }
  /** A change that removes places of one standing area. */
  | { kind: 'remove-places'; areaId: string; quantity: number }
  /**
   * A release: the buyer gave up the last of what the hold had, and a hold is
   * never left empty. `of` is what the buyer gave up, as this window knows
   * the hold: the store reads the hold before it releases, and where the hold
   * has more than that, it removes these and releases nothing.
   */
  | { kind: 'release'; of: { seats: string[]; places?: never } | { places: { areaId: string; quantity: number }; seats?: never } };

/** What the buyer holds now, as the service last answered it. */
export interface HeldNow {
  seats: ReadonlySet<string>;
  /** Places by the id of their standing area. */
  places: ReadonlyMap<string, number>;
}

/** Of seats that wait to be removed from a hold of these seats, those that can only go once an addition has landed. */
export type Behind = (removals: readonly string[], held: ReadonlySet<string>) => readonly string[];

/** What became of the write that was in flight. */
export type Outcome =
  /** The service carried it out. */
  | 'done'
  /** It was refused, or given up: what it asked is dropped. */
  | 'undone'
  /** It was not carried out and is to be asked again later: what it asked goes back to wait. */
  | 'again';

export interface HoldQueue {
  /** Whether the buyer wants this seat, by everything tapped so far. */
  wants(seatId: string, held: ReadonlySet<string>): boolean;
  /** How many seats the buyer wants in all, by everything tapped so far. */
  count(held: ReadonlySet<string>): number;
  /** The seats the buyer wants that the service has still to answer as theirs. */
  wanted(held: ReadonlySet<string>): string[];
  /** A tap on a seat: wanted becomes not wanted, and the other way round. */
  toggle(seatId: string, held: ReadonlySet<string>): void;
  /** How many places of a standing area the buyer wants: the number wanted, not a number to add. */
  setPlaces(areaId: string, quantity: number): void;
  /** How many places of an area the buyer wants, when a number waits to be sent. */
  placesWanted(areaId: string): number | undefined;
  /**
   * A request for the best seats of a category, `wheelchair` of them wheelchair spaces where that is given. `false`
   * when one is waiting or in flight: two would double it.
   */
  askBest(category: string, quantity: number, wheelchair?: number): boolean;
  /** How many seats a waiting or flying request for the best seats asks for. */
  bestCount(): number;
  /**
   * The next write, which is then in flight, or `null` when nothing waits.
   * Called only when none is in flight. `behind`, where it is handed over,
   * answers which of the seats that wait to be removed from a hold can only
   * go once an addition has landed: they wait behind the additions. `max` is
   * the most seats and places a hold may have: where every seat of the hold
   * waits to be removed and what is to be added would not fit beside them,
   * the release goes first.
   */
  next(held: HeldNow | null, behind?: Behind, max?: number): QueueOp | null;
  /**
   * How many of the seats that wait to be removed will still be in the hold
   * while the seats that wait to be added are sent: those that `behind` says
   * must follow an addition. They count toward the most seats a hold may
   * have until they are gone. `held` is the hold's seats as last answered.
   */
  heldBack(held: ReadonlySet<string>, behind?: Behind): number;
  /**
   * How many places the buyer has, over every standing area. `atMost`: for
   * each area the larger of the number held and the number asked for, which
   * is the most it has while a change of it is still to be answered. Else
   * the number asked for, or held where none is: what there will be once
   * every change of places is carried out. `without` leaves one area out.
   */
  placesCount(held: ReadonlyMap<string, number>, atMost: boolean, without?: string): number;
  /** Seats of the write in flight that are not sent with it after all: they are no longer on their way in or out. */
  unfly(seats: readonly string[]): void;
  /** What became of the write in flight. `held` is what the buyer holds after it. */
  settle(outcome: Outcome, held: ReadonlySet<string>): void;
  /** Drops what waits and what is in flight: nothing more will be sent of it. */
  clear(held: ReadonlySet<string>): void;
  /** Drops the additions that wait: seats, places beyond those held, a request for the best seats. Removals that wait stay. */
  clearAdditions(places: ReadonlyMap<string, number>): void;
  /** What a picker shows as on its way: the seats being added and the seats being removed. */
  pending(held: ReadonlySet<string>): { add: string[]; remove: string[] };
  /** Whether nothing waits and nothing is in flight. */
  idle(): boolean;
}

/** A request for the best seats, as it is sent. */
type Best = Extract<CreateHoldRequest, { bestAvailable: object }>['bestAvailable'];

export function createHoldQueue(): HoldQueue {
  // Seats tapped and still to be sent.
  const wantAdd = new Set<string>();
  const wantRemove = new Set<string>();
  // Seats of the write in flight.
  let flyAdd = new Set<string>();
  let flyRemove = new Set<string>();
  // The number of places wanted in an area, until the hold has that many.
  const places = new Map<string, number>();
  let flyPlaces: { areaId: string; target: number } | undefined;
  // The numbers that waited when a release took their place: back to wait if the release is to be asked again.
  let flyTargets: Map<string, number> | undefined;
  let best: Best | undefined;
  let flyBest: Best | undefined;
  // The removals that wait behind the addition in flight because they would have left the hold empty: the buyer
  // asked for these seats in place of those. When the addition is refused, they are dropped with it.
  let flyInPlaceOf: string[] | undefined;

  /** Whether the seat is the buyer's once the write in flight has landed. */
  const coming = (seat: string, held: ReadonlySet<string>): boolean => (held.has(seat) && !flyRemove.has(seat)) || flyAdd.has(seat);
  const wants = (seat: string, held: ReadonlySet<string>): boolean => wantAdd.has(seat) || (coming(seat, held) && !wantRemove.has(seat));

  /** What waits must make sense for what is held: no removal of a seat the buyer has not, no addition of one they have. */
  const tidy = (held: ReadonlySet<string>): void => {
    for (const seat of wantRemove) if (!coming(seat, held)) wantRemove.delete(seat);
    for (const seat of wantAdd) if (coming(seat, held)) wantAdd.delete(seat);
  };

  const takeAdditions = (): string[] => {
    flyAdd = new Set(wantAdd);
    wantAdd.clear();
    return [...flyAdd];
  };

  /** The release of a hold whose last seats and places the buyer gave up. */
  const release = (held: HeldNow, of: Extract<QueueOp, { kind: 'release' }>['of']): QueueOp => {
    flyRemove = new Set(held.seats);
    wantRemove.clear();
    flyTargets = new Map(places);
    places.clear();
    return { kind: 'release', of };
  };

  return {
    wants,
    count: (held) => {
      let count = wantAdd.size;
      for (const seat of held) if (!flyRemove.has(seat) && !wantRemove.has(seat)) count += 1;
      for (const seat of flyAdd) if (!held.has(seat) && !wantRemove.has(seat)) count += 1;
      return count;
    },
    wanted: (held) => [...[...flyAdd].filter((seat) => !held.has(seat) && !wantRemove.has(seat)), ...wantAdd],
    toggle: (seat, held) => {
      if (wantAdd.delete(seat) || wantRemove.delete(seat)) return;
      if (coming(seat, held)) wantRemove.add(seat);
      else wantAdd.add(seat);
    },
    setPlaces: (areaId, quantity) => {
      places.set(areaId, quantity);
    },
    placesWanted: (areaId) => places.get(areaId),
    askBest: (category, quantity, wheelchair) => {
      if (best !== undefined || flyBest !== undefined) return false;
      // What is sent has `accessible` only where wheelchair spaces were asked for.
      best = wheelchair === undefined ? { category, quantity } : { category, quantity, accessible: { wheelchair } };
      return true;
    },
    bestCount: () => (best?.quantity ?? 0) + (flyBest?.quantity ?? 0),
    unfly: (seats) => {
      for (const seat of seats) {
        flyAdd.delete(seat);
        flyRemove.delete(seat);
      }
    },
    heldBack: (held, behind) => {
      if (behind === undefined || wantRemove.size === 0) return 0;
      // The hold as the next write will find it: with the write in flight landed.
      const landed = new Set<string>();
      for (const seat of held) if (!flyRemove.has(seat)) landed.add(seat);
      for (const seat of flyAdd) landed.add(seat);
      return behind([...wantRemove], landed).length;
    },
    placesCount: (held, atMost, without) => {
      let count = 0;
      for (const areaId of new Set([...held.keys(), ...places.keys()])) {
        if (areaId === without) continue;
        const has = held.get(areaId) ?? 0;
        const asked = places.get(areaId) ?? has;
        count += atMost ? Math.max(has, asked) : asked;
      }
      return count;
    },
    next: (held, behind, max) => {
      if (held === null) {
        // No hold: nothing to remove, and the first thing wanted makes the hold.
        wantRemove.clear();
        if (wantAdd.size > 0) return { kind: 'create', ask: { seats: takeAdditions() } };
        for (const [areaId, quantity] of places) {
          if (quantity <= 0) {
            places.delete(areaId);
            continue;
          }
          flyPlaces = { areaId, target: quantity };
          return { kind: 'create', ask: { places: { areaId, quantity } } };
        }
        if (best !== undefined) {
          flyBest = best;
          best = undefined;
          return { kind: 'create', ask: { bestAvailable: flyBest } };
        }
        return null;
      }
      tidy(held.seats);
      let placesHeld = 0;
      for (const quantity of held.places.values()) placesHeld += quantity;
      const morePlaces = [...places].some(([areaId, quantity]) => quantity > (held.places.get(areaId) ?? 0));
      const toAdd = wantAdd.size > 0 || best !== undefined || morePlaces;

      // The removals first, in one change: all but those that can only go once an addition that waits has landed.
      const wait = wantRemove.size > 0 && wantAdd.size > 0 && behind !== undefined ? behind([...wantRemove], held.seats) : [];
      const removals = [...wantRemove].filter((seat) => !wait.includes(seat));
      if (removals.length > 0) {
        if (held.seats.size - removals.length + placesHeld > 0) {
          flyRemove = new Set(removals);
          for (const seat of removals) wantRemove.delete(seat);
          return { kind: 'remove', seats: removals };
        }
        // They are all the hold has. With nothing to add, that is a release. With something to add, the addition goes
        // first, so that the hold is never empty, and the removal follows it.
        if (!toAdd) return release(held, { seats: removals });
        // But where what is added first would not fit beside them, the hold is released first, and what is to be
        // added makes a new hold: the same two requests a buyer makes who gives the seats up and then chooses.
        const first = wantAdd.size > 0 ? wantAdd.size : ([...places.values()].find((quantity) => quantity > 0) ?? best?.quantity ?? 0);
        if (max !== undefined && held.seats.size + first > max) {
          flyRemove = new Set(held.seats);
          wantRemove.clear();
          return { kind: 'release', of: { seats: removals } };
        }
        if (wantAdd.size > 0) flyInPlaceOf = removals;
      }
      // Then the additions, in one change.
      if (wantAdd.size > 0) return { kind: 'add', ask: { seats: takeAdditions() } };
      for (const [areaId, quantity] of places) {
        const has = held.places.get(areaId) ?? 0;
        if (quantity === has) {
          places.delete(areaId);
        } else if (quantity > has) {
          flyPlaces = { areaId, target: quantity };
          return { kind: 'add', ask: { places: { areaId, quantity: quantity - has } } };
        } else if (held.seats.size + placesHeld - (has - quantity) > 0) {
          flyPlaces = { areaId, target: quantity };
          return { kind: 'remove-places', areaId, quantity: has - quantity };
        } else if (best === undefined && !morePlaces) {
          // The last of what the hold has, and nothing to add in its place.
          return release(held, { places: { areaId, quantity: has - quantity } });
        }
      }
      if (best !== undefined) {
        flyBest = best;
        best = undefined;
        return { kind: 'add', ask: { bestAvailable: flyBest } };
      }
      return null;
    },
    settle: (outcome, held) => {
      if (outcome === 'again') {
        // Back to wait, in front of what was tapped since; a tap made since that undoes it cancels it.
        const later = [...wantAdd];
        wantAdd.clear();
        for (const seat of flyAdd) if (!wantRemove.delete(seat)) wantAdd.add(seat);
        for (const seat of later) wantAdd.add(seat);
        for (const seat of flyRemove) if (!wantAdd.delete(seat)) wantRemove.add(seat);
        if (flyBest !== undefined) best = flyBest;
        for (const [areaId, quantity] of flyTargets ?? []) if (!places.has(areaId)) places.set(areaId, quantity);
      } else if (outcome === 'undone' && flyInPlaceOf !== undefined) {
        // "These in place of those", and these were refused: the buyer keeps those.
        for (const seat of flyInPlaceOf) wantRemove.delete(seat);
      } else if (flyPlaces !== undefined && places.get(flyPlaces.areaId) === flyPlaces.target) {
        // The number that was sent is answered. A number the buyer set since stays to be sent.
        places.delete(flyPlaces.areaId);
      }
      flyAdd = new Set();
      flyRemove = new Set();
      flyPlaces = undefined;
      flyBest = undefined;
      flyTargets = undefined;
      flyInPlaceOf = undefined;
      tidy(held);
    },
    clear: (held) => {
      wantAdd.clear();
      wantRemove.clear();
      places.clear();
      best = undefined;
      flyAdd = new Set();
      flyRemove = new Set();
      flyPlaces = undefined;
      flyBest = undefined;
      flyTargets = undefined;
      flyInPlaceOf = undefined;
      tidy(held);
    },
    clearAdditions: (heldPlaces) => {
      wantAdd.clear();
      best = undefined;
      for (const [areaId, quantity] of places) if (quantity > (heldPlaces.get(areaId) ?? 0)) places.delete(areaId);
    },
    pending: (held) => ({
      add: [...[...flyAdd].filter((seat) => !held.has(seat)), ...wantAdd],
      remove: [...[...flyRemove].filter((seat) => held.has(seat)), ...wantRemove],
    }),
    idle: () => wantAdd.size === 0 && wantRemove.size === 0 && places.size === 0 && best === undefined && flyAdd.size === 0 && flyRemove.size === 0 && flyPlaces === undefined && flyBest === undefined && flyTargets === undefined,
  };
}

/**
 * What the buyer wants: the hold as it will be once everything that is
 * pending is carried out. Every rule about what a buyer may choose is about
 * this, and not about the hold as the service last answered it.
 */
export interface Wanted {
  /** Every seat the buyer wants: those of the hold that are not being given up, then those on their way into it. */
  seats: ReadonlySet<string>;
  /** Those of them the hold has not got yet, in the order they will be asked for. */
  coming: readonly string[];
  /** How many seats that is in all, with the seats a request for the best seats asks for, whichever they will be. Places are not in it. */
  count: number;
}

/** What the buyer wants, pending taps included. `held` is what the service last answered as theirs. */
export function wantedOf(queue: HoldQueue, held: ReadonlySet<string>): Wanted {
  const coming = queue.wanted(held);
  const seats = new Set<string>();
  for (const seat of held) if (queue.wants(seat, held)) seats.add(seat);
  for (const seat of coming) seats.add(seat);
  return { seats, coming, count: queue.count(held) + queue.bestCount() };
}
