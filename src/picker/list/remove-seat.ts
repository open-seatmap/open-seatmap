// The cart's Remove of a seat, which a host's own cart asks for through the
// handle (`removeSeat`): the same act whether the toolkit draws the cart or
// the host does. Only a seat the buyer has or that is on its way to them is
// given up; a Remove of any other seat, or of one already being given up,
// sends nothing and says nothing. A host's cart drawn from the state a moment
// late would otherwise ask for a seat the hold no longer has, and a second
// press would take a removal back. A seat whose section is loaded is given up
// as a tap gives it up. A seat of the hold in a section that is not loaded,
// of a split chart, waits for it: its section is opened, which loads its
// seats, and the hold model removes the seat once they are there
// (`cart.ts`). Which section is the store's to say (`holdSections`); the name
// the hold prints is only shown, and never looked up.

import type { CartModel } from './cart';
import type { ListContext } from './dom';

/**
 * Removes a seat of the hold, as the cart's Remove does. A seat on its way into the hold is let through, and taken
 * back; for a seat the hold does not have and that is not on its way into it, or one being given up, nothing.
 */
export function removeSeat(ctx: ListContext, model: CartModel, seatId: string): void {
  // What the store has now: a tap on any other seat would ask for it, and a tap on a seat on its way out takes it back.
  const now = ctx.store.getState();
  const theirs = now.hold?.seats.some((seat) => seat.seatId === seatId) === true || now.pending.add.includes(seatId);
  if (!theirs || now.pending.remove.includes(seatId)) return;
  const { state: current, locate } = model.last();
  if (current === undefined || locate(seatId) !== undefined) {
    ctx.act(() => ctx.store.toggleSeat(seatId), undefined, true);
    return;
  }
  const sectionId = current.holdSections[seatId];
  if (sectionId === undefined) {
    // The store found the seat in no section of the chart: it cannot be removed on its own, and the buyer is told.
    ctx.say([ctx.text('cart.notFound')]);
    return;
  }
  // A press while seats cannot be chosen is answered at once, with the reason.
  if (!current.selectable || current.hold?.state === 'locked') {
    ctx.act(() => ctx.store.toggleSeat(seatId), undefined, true);
    return;
  }
  // The press says that it waits for the section, and why where the store said why: each press asks for the section
  // again, at once.
  const why = current.message !== null && current.message.key.startsWith('code.') ? [ctx.text(current.message.key, current.message.vars)] : [];
  ctx.say([...why, ctx.text('status.loading')]);
  model.wait(seatId, sectionId);
}
