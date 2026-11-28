// @vitest-environment jsdom
// What the status region says of what the buyer did, where the store has no
// message for it: a seat that was answered, a seat that waited behind the
// question about a wheelchair space, the seats of a request for the best ones,
// places, and a hold given up; and a refusal that is said again when the buyer
// does the same thing again.

import { within } from '@testing-library/dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MockService } from '../../mock/index';
import { formatString, type StringKey } from '../strings';
import { HALL, fresh, ids, ok } from '../rig.test';
import { cleanUp, heard, listRig, regionChanges, said, type ListRig } from './list-rig.test';

afterEach(cleanUp);

const SECOND = 1000;
const text = (key: StringKey, vars: Record<string, string | number> = {}): string => formatString(undefined, key, vars);
const best = (r: ListRig): HTMLElement => within(r.container).getByRole('form', { name: text('best.heading') });

describe('outcomes the store has no message for', () => {
  it('the yes to the question says the wheelchair space is the buyer\'s, once the service answered', async () => {
    const r = await listRig({ mock: { latencyMs: 100 } });
    await r.user.click(r.toggle('Stalls'));
    await r.advance(300);
    await r.user.click(r.seat('S1-A-1'));
    await r.user.click(within(r.container).getByRole('button', { name: text('wheelchair.confirm') }));
    expect(said(r)).toEqual([]);
    await r.advance(300);
    expect(ids(r.state().hold)).toEqual(['S1-A-1']);
    expect(said(r)).toEqual(['Stalls, Row A, Seat 1, Wheelchair space, Yours']);
  });

  it('two quick taps are both said, each once it is answered', async () => {
    const r = await listRig({ mock: { latencyMs: 100 } });
    await r.user.click(r.toggle('Stalls'));
    await r.advance(300);
    const lines = heard(r);
    await r.user.click(r.seat('S1-C-3'));
    await r.user.click(r.seat('S1-C-4'));
    await r.advance(500);
    expect(ids(r.state().hold)).toEqual(['S1-C-3', 'S1-C-4']);
    expect(lines()).toEqual(['Stalls, Row C, Seat 3, Yours', 'Stalls, Row C, Seat 4, Yours']);
  });

  it('best available says the seats it held, as the cart names them', async () => {
    const r = await listRig();
    await r.user.selectOptions(within(best(r)).getByLabelText(text('best.category')), 'Band B');
    const quantity = within(best(r)).getByLabelText(text('best.quantity'));
    await r.user.clear(quantity);
    await r.user.type(quantity, '2{Enter}');
    await r.settle();
    const seats = r.state().hold?.seats ?? [];
    expect(seats).toHaveLength(2);
    expect(said(r)).toEqual(seats.map((seat) => `Circle, Row ${seat.row ?? ''}, Seat ${seat.seat}, Band B, Yours`));
  });

  it('a standing request says the places held', async () => {
    const r = await listRig({ chart: HALL });
    const standing = within(r.container).getByRole('heading', { name: 'Standing' }).parentElement as HTMLElement;
    const quantity = within(standing).getByRole('spinbutton');
    await r.user.clear(quantity);
    await r.user.type(quantity, '3');
    await r.user.click(within(standing).getByRole('button', { name: text('area.submit') }));
    await r.settle();
    expect(said(r)).toEqual([`Standing, ${text('cart.places', { count: 3 })}, Floor, Yours`]);
    // Fewer places of the same area: what is held now is said.
    await r.user.clear(quantity);
    await r.user.type(quantity, '1');
    await r.user.click(within(standing).getByRole('button', { name: text('area.submit') }));
    await r.settle();
    expect(r.state().hold?.places?.[0]?.quantity).toBe(1);
    expect(said(r)).toEqual([`Standing, ${text('cart.places', { count: 1 })}, Floor, Yours`]);
  });

  it('giving up all seats says the cart is empty, and a seat removed from the cart says it is free', async () => {
    const r = await listRig();
    await r.open('Stalls');
    await r.user.click(r.seat('S1-B-3'));
    await r.user.click(r.seat('S1-B-4'));
    await r.settle();
    await r.user.click(within(r.container).getByRole('button', { name: `${text('cart.remove')} Stalls, Row B, Seat 3, Band A` }));
    await r.settle();
    expect(said(r)).toEqual(['Stalls, Row B, Seat 3, Band A, Free']);
    await r.user.click(within(r.container).getByRole('button', { name: text('cart.release') }));
    await r.settle();
    expect(r.state().hold).toBeNull();
    expect(said(r)).toEqual([text('cart.empty')]);
  });

  it('a hold that another window changed is said too', async () => {
    const r = await listRig({ current: true });
    await r.open('Stalls');
    await r.user.click(r.seat('S1-B-3'));
    await r.settle();
    const holdId = r.state().hold?.holdId ?? '';
    ok(await r.direct(r.window.changeHold(holdId, { version: r.state().hold?.version ?? 0, add: { seats: ['S1-C-1'] } }, fresh())));
    // The store reads the hold on becoming visible again.
    r.store.setVisible(false);
    r.store.setVisible(true);
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-B-3', 'S1-C-1']);
    expect(said(r)).toEqual(['Stalls, Row C, Seat 1, Band A, Yours']);
  });
});

describe('a hold that comes by itself', () => {
  const TWELVE = ['A', 'B'].flatMap((row) => Array.from({ length: 6 }, (_, index) => `S1-${row}-${index + 3}`));
  const twelve = {
    mock: { rules: { holdSeconds: 600, maxSeatsPerOrder: 12 } },
    setup: async (service: MockService) => ({ resumeHoldId: ok(await service.adapter('buyer-1').createHold({ seats: TWELVE }, fresh())).holdId }),
  };

  it('a resumed hold of twelve seats is not read out where the list was mounted before the store read it', async () => {
    const r = await listRig({ ...twelve, start: false });
    // An act of the buyer that the store is done with before it starts: it asks for no hold.
    await r.user.click(within(r.container).getByRole('button', { name: text('cart.release') }));
    const lines = heard(r);
    r.store.start();
    await r.settle();
    expect(ids(r.state().hold)).toEqual([...TWELVE].sort());
    expect(within(r.container).getAllByRole('listitem')).toHaveLength(12);
    expect(lines()).toEqual([]);
  });

  it('nor where the list was mounted after the store read it', async () => {
    const r = await listRig(twelve);
    expect(ids(r.state().hold)).toEqual([...TWELVE].sort());
    expect(within(r.container).getAllByRole('listitem')).toHaveLength(12);
    expect(said(r)).toEqual([]);
  });

  it('a change another window made to the hold that is shown is said, after a hold that came by itself', async () => {
    const r = await listRig({ ...twelve, start: false, current: true });
    r.store.start();
    await r.settle();
    const hold = r.state().hold;
    ok(await r.direct(r.window.changeHold(hold?.holdId ?? '', { version: hold?.version ?? 0, remove: { seats: ['S1-A-3'] } }, fresh())));
    r.store.setVisible(false);
    r.store.setVisible(true);
    await r.settle();
    expect(said(r)).toEqual(['Stalls, Row A, Seat 3, Band A, Free']);
  });
});

describe('a press that changed nothing, where the second of the countdown is late', () => {
  /**
   * The clock passes a second whose tick has not run yet, as a browser runs input before timers: the store works the
   * time left out again in the publish the press makes, though the press changed nothing.
   */
  const late = (): void => {
    vi.setSystemTime(Date.now() + SECOND);
  };

  it('a repeated press on a taken seat says the reason', async () => {
    const r = await listRig();
    r.service.takeAsOther(['S1-B-3']);
    await r.open('Stalls');
    await r.user.click(r.seat('S1-B-1'));
    await r.settle();
    await r.user.click(r.seat('S1-B-3'));
    late();
    await r.user.click(r.seat('S1-B-3'));
    expect(said(r)).toEqual([text('code.SEAT_NOT_AVAILABLE'), 'Stalls, Row B, Seat 3, Taken']);
  });

  /** A hold of S1-B-3 on hall-50, and the map paused for holds since. */
  async function viewOnly(): Promise<ListRig> {
    const r = await listRig({ chart: HALL });
    await r.open('Section 1');
    await r.user.click(r.seat('S1-B-3'));
    await r.settle();
    r.service.setState('paused_holds');
    await r.advance(6 * SECOND);
    expect(r.state().selectable).toBe(false);
    return r;
  }

  it('a free seat in view-only with a hold says why', async () => {
    const r = await viewOnly();
    late();
    await r.user.click(r.seat('S1-A-5'));
    expect(said(r)).toEqual([text('state.paused_holds'), 'Section 1, Row A, Seat 5, Free']);
  });

  it('Remove in view-only with a hold says why', async () => {
    const r = await viewOnly();
    late();
    await r.user.click(within(r.container).getByRole('button', { name: `${text('cart.remove')} Section 1, Row B, Seat 3, Floor` }));
    expect(said(r)).toEqual([text('state.paused_holds')]);
  });

  it('"Find seats" in view-only with a hold says why', async () => {
    const r = await viewOnly();
    late();
    await r.user.click(within(best(r)).getByRole('button', { name: text('best.submit') }));
    expect(said(r)).toEqual([text('state.paused_holds')]);
  });
});

describe('a press with no message of the store to say', () => {
  it('a seat pressed in a picker of mode view says that seats cannot be chosen', async () => {
    const r = await listRig({ picker: { mode: 'view' } });
    await r.open('Stalls');
    await r.user.click(r.seat('S1-B-3'));
    expect(r.state().message).toBeNull();
    expect(said(r)).toEqual([text('status.viewOnly'), 'Stalls, Row B, Seat 3, Free']);
  });

  it('a seat pressed after the host stopped the store says that seats cannot be chosen, not only that the seat is free', async () => {
    const r = await listRig();
    await r.open('Stalls');
    r.store.stop();
    await r.user.click(r.seat('S1-B-3'));
    expect(said(r)).toEqual([text('code.NOT_ON_SALE'), 'Stalls, Row B, Seat 3, Free']);
  });
});

describe('a refusal that repeats, and the line that is said', () => {
  it('a Space that repeats on a taken seat changes the status region each time, and says why', async () => {
    const r = await listRig();
    r.service.takeAsOther(['S1-B-3']);
    await r.open('Stalls');
    r.seat('S1-B-3').focus();
    await r.user.keyboard(' ');
    await r.settle();
    const second = regionChanges(r);
    await r.user.keyboard(' ');
    await r.settle();
    expect(second()).toBeGreaterThan(0);
    expect(said(r)).toEqual([text('code.SEAT_NOT_AVAILABLE'), 'Stalls, Row B, Seat 3, Taken']);
    // A third press says the very same: the lines are put in again, so that they are heard again.
    const third = regionChanges(r);
    await r.user.keyboard(' ');
    await r.settle();
    expect(third()).toBeGreaterThan(0);
    expect(said(r)).toEqual([text('code.SEAT_NOT_AVAILABLE'), 'Stalls, Row B, Seat 3, Taken']);
  });

  it('a tap that changed nothing says the store\'s message again, with the seat', async () => {
    const r = await listRig({ picker: { maxSeats: 1 } });
    await r.open('Stalls');
    await r.user.click(r.seat('S1-B-3'));
    await r.settle();
    await r.user.click(r.seat('S1-B-5'));
    expect(r.state().message).toEqual({ key: 'limit.max', vars: { max: 1 } });
    await r.user.click(r.seat('S1-B-6'));
    expect(said(r)).toEqual([text('limit.max', { max: 1 }), 'Stalls, Row B, Seat 6, Free']);
  });

  it('at the end of the countdown only the store\'s own text is said: no time left beside it, and no empty cart after it', async () => {
    const r = await listRig();
    await r.open('Stalls');
    await r.user.click(r.seat('S1-B-3'));
    await r.settle();
    await r.advance(570 * SECOND);
    expect(said(r)).toEqual([text('countdown.announce', { time: '0:30' })]);
    const lines = heard(r);
    await r.advance(30 * SECOND);
    expect(r.state().hold).toBeNull();
    expect(r.status()).toContain(text('countdown.ended'));
    expect(said(r)).toEqual([]);
    await r.advance(5 * SECOND);
    expect(lines()).not.toContain(text('cart.empty'));
  });

  it('what was said of a hold that ended is taken away while the next hold is on its way', async () => {
    const r = await listRig({ mock: { latencyMs: 100 } });
    await r.user.click(r.toggle('Stalls'));
    await r.advance(300);
    await r.user.click(r.seat('S1-B-3'));
    await r.advance(300);
    expect(said(r)).toEqual(['Stalls, Row B, Seat 3, Yours']);
    // Another window of the buyer makes a hold, which ends this one. The next tap here is refused HOLD_ENDED and sent
    // again as a new hold: between the two answers there is no hold, and the store is busy.
    await r.direct(r.window.createHold({ seats: ['S1-C-1'] }, fresh()));
    await r.user.click(r.seat('S1-B-4'));
    await r.advance(150);
    expect(r.state().hold).toBeNull();
    expect(r.state().busy).toBe(true);
    expect(said(r)).toEqual([]);
    await r.advance(200);
    expect(ids(r.state().hold)).toEqual(['S1-B-4']);
    expect(said(r)).toEqual(['Stalls, Row B, Seat 4, Yours']);
  });

  it('a hold that was resumed says nothing of its time until it passes a mark', async () => {
    const r = await listRig({
      start: false,
      setup: async (service: MockService) => ({ resumeHoldId: ok(await service.adapter('buyer-1').createHold({ seats: ['S1-B-3'] }, fresh())).holdId }),
    });
    await r.advance(350 * SECOND);
    r.store.start();
    await r.settle();
    expect(r.state().remainingSeconds).toBe(250);
    // Neither the seat of a hold that came by itself nor its time is said.
    expect(said(r)).toEqual([]);
    await r.advance(130 * SECOND);
    expect(said(r)).toEqual([text('countdown.announce', { time: '2:00' })]);
  });
});
