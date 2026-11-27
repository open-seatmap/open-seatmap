// @vitest-environment jsdom
// What the status region says of what the buyer did, where the store has no
// message for it: a seat that was answered, a seat that waited behind the
// question about a wheelchair space, the seats of a request for the best ones,
// places, and a hold given up; and a refusal that is said again when the buyer
// does the same thing again.

import { within } from '@testing-library/dom';
import { afterEach, describe, expect, it } from 'vitest';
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

  it('the line the list said is emptied when the hold ends: no time left is said beside a hold that ran out', async () => {
    const r = await listRig();
    await r.open('Stalls');
    await r.user.click(r.seat('S1-B-3'));
    await r.settle();
    await r.advance(570 * SECOND);
    expect(said(r)).toEqual([text('countdown.announce', { time: '0:30' })]);
    await r.advance(30 * SECOND);
    expect(r.state().hold).toBeNull();
    expect(said(r)).toEqual([text('cart.empty')]);
    expect(r.status()).toContain(text('countdown.ended'));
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
    // The seat of the hold is said as it arrives; its time is not.
    expect(said(r)).toEqual(['Stalls, Row B, Seat 3, Band A, Yours']);
    await r.advance(130 * SECOND);
    expect(said(r)).toEqual([text('countdown.announce', { time: '2:00' })]);
  });
});
