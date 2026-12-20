// The demonstration: the picker on the chart of the page's address, sold by
// the mock, its map first and its list one button away, with a button that
// goes on to payment as a host's does, and a panel that makes the mock refuse
// the next call of a kind with any code a seating service answers.

import type { MockService } from 'open-seatmap/mock';
import { SERVICE_CODES, createPicker, defaultStrings, type Picker, type SeatingAdapter, type StringKey } from 'open-seatmap/picker';
import { chartOfPage, noteOf, params, payWith, saleOf, themeOfPage, viewOfPage } from '../shared';

const container = document.getElementById('picker') as HTMLElement;
const pay = document.getElementById('pay') as HTMLButtonElement;
const note = noteOf(document.getElementById('note') as HTMLElement);

/** The calls the panel can make the mock refuse, in the words of the panel. */
const CALLS: readonly (readonly [keyof SeatingAdapter, string])[] = [
  ['createHold', 'The next hold to be made'],
  ['changeHold', 'The next change of the hold'],
  ['releaseHold', 'The next release of the hold'],
  ['readHold', 'The next read of the hold'],
  ['readAvailability', 'The next read of what is free'],
  ['readMap', 'The next read of the map'],
];

/**
 * What a refusal of a code carries beside it, where the picker reads something of it: only fields the table of codes
 * gives that code (`docs/adapter.md`, "The codes").
 */
const FIELDS: Readonly<Record<string, Record<string, unknown>>> = {
  HOLD_LIMIT_REACHED: { max: 8 },
  HOLD_RATE_LIMITED: { retryAfterSec: 2 },
};

/** The switches of the page that a visitor may want, as links: the view, and other buyers. */
function showSwitches(element: HTMLElement): void {
  const link = (text: string, change: Record<string, string | null>): HTMLAnchorElement => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(change)) {
      if (value === null) next.delete(key);
      else next.set(key, value);
    }
    const anchor = document.createElement('a');
    anchor.href = `?${next.toString()}`;
    anchor.textContent = text;
    return anchor;
  };
  const others = params.get('others') === 'on';
  element.append(others ? 'Other buyers take seats now and then: ' : 'You are the only buyer: ', others ? link('stop them', { others: null }) : link('let other buyers take seats too', { others: 'on' }), '. ');
  element.append('A smaller chart: ', link('a theatre', { chart: 'theatre-50' }), ', ', link('rows, tables and a standing area', { chart: 'mixed-floor' }), ', ', link('two levels', { chart: 'balcony-2-levels' }), '; or ', link('the arena of 30,000 seats', { chart: null }), '.');
}

/** The panel of codes, on the page's mock. */
function codePanel(service: MockService): void {
  const call = document.getElementById('code-call') as HTMLSelectElement;
  const code = document.getElementById('code') as HTMLSelectElement;
  const text = document.getElementById('code-text') as HTMLElement;
  const go = document.getElementById('code-go') as HTMLButtonElement;
  const said = noteOf(document.getElementById('code-note') as HTMLElement);
  for (const [method, words] of CALLS) call.append(new Option(words, method));
  for (const name of SERVICE_CODES) code.append(new Option(name, name));
  const show = (): void => {
    // The text of a code is a text, never one of the forms a count chooses between.
    const value = defaultStrings[`code.${code.value}` as StringKey];
    text.textContent = typeof value === 'string' ? value : '';
  };
  code.addEventListener('change', show);
  show();
  go.addEventListener('click', () => {
    const method = call.value as keyof SeatingAdapter;
    service.failNext(method, { ok: false, code: code.value, ...(FIELDS[code.value] ?? {}) });
    const words = CALLS.find(([name]) => name === method)?.[1] ?? method;
    said(`${words} is refused with ${code.value}.`);
  });
}

let picker: Picker | undefined;
showSwitches(document.getElementById('switches') as HTMLElement);
try {
  const sale = saleOf(chartOfPage());
  // The hold is read every five seconds, so that a payment begun here shows in the picker soon.
  picker = createPicker(container, { adapter: sale.adapter(), holdPollSeconds: 5, ...viewOfPage(), ...themeOfPage() });
  payWith(pay, () => picker, sale.service, note);
  codePanel(sale.service);
  window.demo = { service: sale.service, pickers: [picker], othersTook: sale.othersTook };
} catch (error) {
  // A chart the mock refuses, for one renamed to what the format does not allow.
  note(`This chart cannot be shown: ${error instanceof Error ? error.message : String(error)}`);
}
