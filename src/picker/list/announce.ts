// The one status region of the list: what a screen reader says without the
// buyer moving to it. It holds the store's message, which is the answer to
// what the buyer last did or why nothing can be chosen; and, beside it, what
// the list itself says: the outcome of a tap, and the time the hold has left
// at 300, 120, 60 and 30 seconds. The countdown that is seen is a timer that
// is not live, so that it is not read out every second. The end of the hold
// is the store's message, `countdown.ended`.

import type { PickerState } from '../api';
import { clockText, label, make, setText, type ListContext } from './dom';

/** The seconds left at which the time is said. */
export const COUNTDOWN_MARKS: readonly number[] = Object.freeze([300, 120, 60, 30]);

export interface Announcer {
  region: HTMLElement;
  /** Draws the store's message, and says the time left when it has passed a mark. */
  update: (state: PickerState) => void;
  /** Says a text beside the message: the outcome of a tap. */
  say: (text: string) => void;
}

export function createAnnouncer(ctx: ListContext): Announcer {
  // Each of the two parts is read when it changes, and the other is not read again with it.
  const region = make(ctx.doc, 'div', 'sp-status', { role: 'status', 'aria-live': 'polite', 'aria-atomic': 'false' });
  const message = label(ctx.doc, 'p', 'sp-message', '');
  const said = label(ctx.doc, 'p', 'sp-said sp-visually-hidden', '');
  region.append(message, said);
  /** The hold whose time was last seen, and the seconds it had then. */
  let seen: { holdId: string; seconds: number } | undefined;

  function update(state: PickerState): void {
    setText(message, state.message === null ? '' : ctx.text(state.message.key, state.message.vars));
    const hold = state.hold;
    const left = state.remainingSeconds;
    if (hold === null || left === null) {
      seen = undefined;
      return;
    }
    // A hold that is new to the list says nothing until it passes a mark: a hold that was resumed with less time
    // than the first mark is not announced at once.
    if (seen !== undefined && seen.holdId === hold.holdId && left > 0 && COUNTDOWN_MARKS.some((mark) => seen !== undefined && seen.seconds > mark && left <= mark)) {
      setText(said, ctx.text('countdown.announce', { time: clockText(left), seconds: left }));
    }
    seen = { holdId: hold.holdId, seconds: left };
  }

  return { region, update, say: (text) => setText(said, text) };
}
