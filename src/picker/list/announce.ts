// The one status region of the list: what a screen reader says without the
// buyer moving to it. It holds the store's message, which is the answer to
// what the buyer last did or why nothing can be chosen; and, beside it, what
// the list itself says, a line for each thing: the outcome of a press, the
// seats a request held or gave up, the reason again where a press changed
// nothing, and the time the hold has left at 300, 120, 60 and 30 seconds.
// Each saying puts new lines in, also where a text is the one said before, so
// that a refusal that repeats is heard again. The countdown that is seen is a
// timer that is not live, so that it is not read out every second. The end of
// the hold is the store's message, `countdown.ended`.

import type { PickerState } from '../api';
import { label, make, setText, type ListContext } from './dom';

/** The seconds left at which the time is said. */
export const COUNTDOWN_MARKS: readonly number[] = Object.freeze([300, 120, 60, 30]);

export interface Announcer {
  region: HTMLElement;
  /** Draws the store's message. Answers the time left to say, where the hold has passed a mark since it was last seen. */
  update: (state: PickerState) => string | undefined;
  /** Says texts beside the message, in place of what was said before; none empties the line. */
  say: (texts: readonly string[]) => void;
}

export function createAnnouncer(ctx: ListContext): Announcer {
  // Each of the two parts is read when it changes, and the other is not read again with it.
  const region = make(ctx.doc, 'div', 'sp-status', { role: 'status', 'aria-live': 'polite', 'aria-atomic': 'false' });
  const message = label(ctx.doc, 'p', 'sp-message', '');
  const said = make(ctx.doc, 'div', 'sp-said sp-visually-hidden');
  region.append(message, said);
  /** The hold whose time was last seen, and the seconds it had then. */
  let seen: { holdId: string; seconds: number } | undefined;

  function update(state: PickerState): string | undefined {
    setText(message, state.message === null ? '' : ctx.text(state.message.key, state.message.vars));
    const hold = state.hold;
    const left = state.remainingSeconds;
    if (hold === null || left === null) {
      seen = undefined;
      return undefined;
    }
    // A hold that is new to the list says nothing until it passes a mark: a hold that was resumed with less time
    // than the first mark is not announced at once.
    const passed = seen !== undefined && seen.holdId === hold.holdId && left > 0 && COUNTDOWN_MARKS.some((mark) => seen !== undefined && seen.seconds > mark && left <= mark);
    seen = { holdId: hold.holdId, seconds: left };
    return passed ? ctx.text('countdown.announce', { time: ctx.clock(left), seconds: left }) : undefined;
  }

  function say(texts: readonly string[]): void {
    // New nodes every time: a screen reader speaks a change, and a text put in again is one.
    said.replaceChildren(...texts.map((text) => label(ctx.doc, 'p', 'sp-said-line', text)));
  }

  return { region, update, say };
}
