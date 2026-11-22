// The countdown of a hold. It runs on the service's clock: every answer that
// carries a hold's `expiresAt` carries the service's `now` beside it, and the
// time left is the difference of the two, less what has passed on this device
// since the request was sent. From when it was sent, and not from when its
// answer arrived: the service read its clock after the request reached it, so
// a count from the sending can only be early, by the round trip at most, and
// never shows time that is not there. This device's clock is read for the
// time that passed and for nothing else, so a clock that is set wrong, by
// minutes or by hours, changes nothing.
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
