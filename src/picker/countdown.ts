// The countdown of a hold. It runs on the service's clock: every answer that
// carries a hold's `expiresAt` carries the service's `now` beside it, and the
// time left is the difference of the two, less what has passed on this device
// since the request was sent. From when it was sent, and not from when its
// answer arrived: the service read its clock after the request reached it, so
// a count from the sending runs early against the service's clock, by the
// round trip at most, and never late. It is as fine as the service's `now`:
// one given in whole seconds leaves out the part of a second that had passed,
// and the count may then read up to a second more than the hold has. This
// device's clock is read for the time that passed and for nothing else, so a
// clock that is set wrong, by minutes or by hours, changes nothing.
//
// The time left is worked out again from the clock whenever it is asked for,
// and never counted down: a tick that comes late, after the device slept,
// reads what is left and not one second less than before.
//
// The time that passed never goes down. A device clock that is set back
// would otherwise give a hold time it has not got. Where the platform has a
// clock that only goes forward, it is read beside the device's clock, and the
// larger of the two counts.

/** What a countdown is worked out from. `passed` is kept up to date by `passedMs`. */
export interface ClockBase {
  /** When the hold ends, in epoch seconds of the service's clock. */
  expiresAt: number;
  /** The service's clock when it answered, in epoch seconds. */
  serverNow: number;
  /** This device's clock when the request was sent whose answer gave the two times, in milliseconds. */
  sentAt: number;
  /** A clock that only goes forward, read at the same moment, in milliseconds; absent where there is none. */
  steadyAt?: number;
  /** The most time that was ever seen to have passed since the request was sent, in milliseconds. */
  passed: number;
}

/** A base for a countdown, from the two times of an answer and the moment its request was sent. */
export function clockBase(expiresAt: number, serverNow: number, sentAt: number, steadyAt?: number): ClockBase {
  const base: ClockBase = { expiresAt, serverNow, sentAt, passed: 0 };
  if (steadyAt !== undefined) base.steadyAt = steadyAt;
  return base;
}

/**
 * The milliseconds that have passed since the request was sent: the most that
 * the device's clock or the steady clock ever showed, so that it never goes
 * down. It is remembered in the base.
 */
export function passedMs(base: ClockBase, deviceNow: number, steadyNow?: number): number {
  const steady = steadyNow !== undefined && base.steadyAt !== undefined ? steadyNow - base.steadyAt : 0;
  base.passed = Math.max(base.passed, deviceNow - base.sentAt, steady);
  return base.passed;
}

/** The milliseconds a hold has left, never below zero. */
export function millisecondsLeft(base: ClockBase, deviceNow: number, steadyNow?: number): number {
  return Math.max(0, (base.expiresAt - base.serverNow) * 1000 - passedMs(base, deviceNow, steadyNow));
}

/**
 * The seconds a hold has left, as a countdown shows them: a second that has
 * begun counts until it is over, so the last second reads 1, and it reads 0
 * exactly when no time is left.
 */
export function remainingAt(base: ClockBase, deviceNow: number, steadyNow?: number): number {
  return Math.ceil(millisecondsLeft(base, deviceNow, steadyNow) / 1000);
}

/** How long until the seconds left change, in milliseconds: at least 1 and at most 1,000. */
export function untilNextSecond(base: ClockBase, deviceNow: number, steadyNow?: number): number {
  const part = millisecondsLeft(base, deviceNow, steadyNow) % 1000;
  return part > 0 ? Math.max(1, Math.ceil(part)) : 1000;
}

/** The clock a host handed over in its options, called as a method of them; absent where it handed none. */
export function clockOf(options: { now?: () => number }): (() => number) | undefined {
  const { now } = options;
  return now === undefined ? undefined : () => now.call(options);
}

/** This device's clock, in milliseconds: the one a host handed over, or `Date.now` where that answers no time. */
export function readDeviceClock(now: (() => number) | undefined): number {
  try {
    const value: unknown = now === undefined ? Date.now() : now();
    return typeof value === 'number' && Number.isFinite(value) ? value : Date.now();
  } catch {
    return Date.now();
  }
}

/** A clock that only goes forward, where the platform has one and the host handed over no clock of its own. */
export function readSteadyClock(now: (() => number) | undefined): number | undefined {
  if (now !== undefined) return undefined;
  try {
    const value: unknown = typeof performance === 'object' && performance !== null ? performance.now() : undefined;
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** The countdown of a hold that a host read itself, as `startHoldCountdown` makes it. */
export interface HoldCountdown {
  /** The seconds left, as the picker's countdown shows them: the last second reads 1, 0 exactly when none is left. */
  remainingSeconds(): number;
  /** Milliseconds until `remainingSeconds()` changes: from 1 to 1,000. */
  msUntilNextSecond(): number;
}

/**
 * Counts down a hold that a host read itself, as the store counts its own:
 * for a page that goes on after its picker was stopped. It is called just
 * before a request whose answer carries a hold's `expiresAt` and the
 * service's `now`, both in epoch seconds, because the count runs from when
 * the request was sent; the function it answers makes the countdown of that
 * answer. An answer whose times are not numbers has no time left.
 *
 * `now` is the clock of this device, in milliseconds. Default `Date.now`,
 * with the platform's steady clock beside it where there is one. A clock that
 * is handed over is the only one read.
 */
export function startHoldCountdown(options: { now?: () => number } = {}): (answer: { expiresAt: number; now: number }) => HoldCountdown {
  const clock = clockOf(options);
  const sentAt = readDeviceClock(clock);
  const steadyAt = readSteadyClock(clock);
  return ({ expiresAt, now }) => {
    const readable = Number.isFinite(expiresAt) && Number.isFinite(now);
    // One base for the life of the count: it remembers the most time that was seen to pass, so the count never goes up.
    const base = readable ? clockBase(expiresAt, now, sentAt, steadyAt) : clockBase(0, 0, sentAt, steadyAt);
    return {
      remainingSeconds: () => remainingAt(base, readDeviceClock(clock), readSteadyClock(clock)),
      msUntilNextSecond: () => untilNextSecond(base, readDeviceClock(clock), readSteadyClock(clock)),
    };
  };
}
