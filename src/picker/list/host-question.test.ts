// @vitest-environment jsdom
// The list while a host's own question before an accessible seat is open
// (`confirmAccessibleRequest`): the status region says nothing of the seat
// until the host has answered, and then what came of it. The map's foot is
// the same view (`mountView`), and says the same.

import { within } from '@testing-library/dom';
import { afterEach, describe, expect, it } from 'vitest';
import { deferred, ids } from '../rig.test';
import { formatString, type StringKey } from '../strings';
import { cleanUp, heard, listRig } from './list-rig.test';

afterEach(cleanUp);

const text = (key: StringKey): string => formatString(undefined, key);
const ends = (lines: string[], key: StringKey): string[] => lines.filter((line) => line.endsWith(text(key)));

describe("a question of the host's own before an accessible seat is held", () => {
  it('the seat is not said to be free while the gate is open, and is said to be yours once it says yes', async () => {
    const answer = deferred<boolean>();
    const r = await listRig({ picker: { confirmAccessibleRequest: () => answer.promise } });
    await r.open('Stalls');
    const lines = heard(r);
    await r.user.click(r.seat('S1-A-1'));
    const question = within(r.container).getByRole('group', { name: text('wheelchair.notice') });
    await r.user.click(within(question).getByRole('button', { name: text('wheelchair.confirm') }));
    await r.settle();
    expect(r.state().awaitingHost).toEqual({ kind: 'seat', seatId: 'S1-A-1', flags: ['wheelchair'], rule: 'reserved' });
    expect(ends(lines(), 'seat.free')).toEqual([]);
    answer.resolve(true);
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-A-1']);
    expect(ends(lines(), 'seat.free')).toEqual([]);
    expect(ends(lines(), 'seat.yours')).toEqual([r.seat('S1-A-1').getAttribute('aria-label')]);
  });

  it('a no of the gate says the seat is free, once', async () => {
    const answer = deferred<boolean>();
    const r = await listRig({ picker: { confirmAccessibleRequest: () => answer.promise } });
    await r.open('Stalls');
    const lines = heard(r);
    await r.user.click(r.seat('S1-A-1'));
    await r.user.click(within(r.container).getByRole('button', { name: text('wheelchair.confirm') }));
    await r.settle();
    answer.resolve(false);
    await r.settle();
    expect(r.state().hold).toBeNull();
    expect(ends(lines(), 'seat.free')).toHaveLength(1);
    expect(ends(lines(), 'seat.yours')).toEqual([]);
  });

  it('the seats a request for the best seats with wheelchair spaces held are read out once the gate says yes', async () => {
    const answer = deferred<boolean>();
    const r = await listRig({ picker: { confirmAccessibleRequest: () => answer.promise } });
    const lines = heard(r);
    const form = within(r.container).getByRole('form', { name: text('best.heading') });
    await r.user.selectOptions(within(form).getByLabelText(text('best.category')), 'Band A');
    const quantity = within(form).getByLabelText(text('best.quantity'));
    await r.user.clear(quantity);
    await r.user.type(quantity, '2');
    const spaces = within(form).getByLabelText(text('best.wheelchair'));
    await r.user.clear(spaces);
    await r.user.type(spaces, '1');
    await r.user.click(within(form).getByRole('button', { name: text('best.submit') }));
    await r.settle();
    expect(r.calls('createHold')).toEqual([]);
    answer.resolve(true);
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-A-1', 'S1-A-2']);
    expect(ends(lines(), 'seat.yours')).toHaveLength(2);
  });

  it('after a no, the next tap on the space says nothing until the gate has answered again', async () => {
    const answers = [deferred<boolean>(), deferred<boolean>()];
    let asked = 0;
    const r = await listRig({ picker: { confirmAccessibleRequest: () => answers[asked++]!.promise } });
    await r.open('Stalls');
    await r.user.click(r.seat('S1-A-1'));
    await r.user.click(within(r.container).getByRole('button', { name: text('wheelchair.confirm') }));
    answers[0]!.resolve(false);
    await r.settle();
    const lines = heard(r);
    await r.user.click(r.seat('S1-A-1'));
    await r.settle();
    expect(asked).toBe(2);
    expect(lines()).toEqual([]);
    answers[1]!.resolve(true);
    await r.settle();
    expect(lines()).toEqual([r.seat('S1-A-1').getAttribute('aria-label')]);
    expect(ends(lines(), 'seat.yours')).toHaveLength(1);
  });
});
