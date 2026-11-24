// The table of codes: what the picker does for each code a refusal carries.
// `docs/adapter.md`, "The codes", has the same table with what each code
// carries and what the action is, in words.

/** What the picker does about a refusal. */
export type CodeAction =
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
  | 'fault';

/** The word an adapter answers for an answer that did not come. No service answers it. */
const NETWORK = 'NETWORK';

/** Every code the picker knows, with its action: the seventeen a service answers, and `NETWORK`. */
export const PICKER_CODES: Readonly<Record<string, CodeAction>> = Object.freeze({
  SEAT_NOT_AVAILABLE: 'mark-taken',
  NOT_ON_SALE: 'view-only',
  HOLD_IN_PAYMENT: 'show-other-hold',
  HOLD_LIMIT_REACHED: 'revert',
  COMPANION_NEEDS_WHEELCHAIR: 'reread-map',
  HOLD_LOCKED: 'freeze',
  HOLD_ENDED: 'restart',
  HOLD_CHANGED: 'reread-and-repeat',
  HOLD_RATE_LIMITED: 'wait',
  SESSION_INVALID: 'refresh-session',
  HOLD_NOT_FOUND: 'forget',
  HOLD_NOT_YOURS: 'forget',
  SEATING_BUSY: 'resend',
  BAD_REQUEST: 'reject',
  NOT_FOUND: 'unavailable',
  ORIGIN_REFUSED: 'stop',
  INTERNAL_ERROR: 'fault',
  [NETWORK]: 'resend',
});

/** The seventeen codes a service answers, in the order of the table. */
export const SERVICE_CODES: readonly string[] = Object.freeze(Object.keys(PICKER_CODES).filter((code) => code !== NETWORK));

/**
 * The action for a code, or `unknown` for a code that is not in the table. A
 * name that every object has, such as `constructor`, is not in the table.
 */
export function actionFor(code: string): CodeAction | 'unknown' {
  return Object.prototype.hasOwnProperty.call(PICKER_CODES, code) ? (PICKER_CODES[code] ?? 'unknown') : 'unknown';
}
