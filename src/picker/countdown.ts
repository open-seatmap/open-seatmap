// The countdown of a hold. It runs on the service's clock: every answer that
// carries a hold's `expiresAt` carries the service's `now` beside it, and the
// time left is the difference of the two, less what has passed on this device
// since the answer arrived. This device's clock is read for nothing else, so
// a clock that is set wrong, by minutes or by hours, changes nothing.
//
// The time left is worked out again from the clock whenever it is asked for,
// and never counted down: a tick that comes late, after the device slept,
// reads what is left and not one second less than before.

/** What a countdown is worked out from. */
export interface ClockBase {
  /** When the hold ends, in epoch seconds of the service's clock. */
  expiresAt: number;
  /** The service's clock when it answered, in epoch seconds. */
  serverNow: number;
  /** This device's clock when the answer arrived, in milliseconds. */
  readAt: number;
}

/**
 * The milliseconds a hold has left at `deviceNow`, never below zero. A device
 * clock that reads earlier than when the answer arrived was set back: nothing
 * has passed that can be known, so the answer's own time is what is left.
 */
export function millisecondsLeft(base: ClockBase, deviceNow: number): number {
  const elapsed = Math.max(0, deviceNow - base.readAt);
  return Math.max(0, (base.expiresAt - base.serverNow) * 1000 - elapsed);
}

/**
 * The seconds a hold has left at `deviceNow`, as a countdown shows them: a
 * second that has begun counts until it is over, so the last second reads 1,
 * and it reads 0 exactly when no time is left. A hold is ended at 0, and
 * never while this still reads 1.
 */
export function remainingAt(base: ClockBase, deviceNow: number): number {
  return Math.ceil(millisecondsLeft(base, deviceNow) / 1000);
}

/** How long until the seconds left change, in milliseconds: at least 1 and at most 1,000. */
export function untilNextSecond(base: ClockBase, deviceNow: number): number {
  const part = millisecondsLeft(base, deviceNow) % 1000;
  return part > 0 ? Math.max(1, Math.ceil(part)) : 1000;
}
