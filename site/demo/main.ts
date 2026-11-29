// The demonstration: the picker on the chart of the page's address, sold by
// the mock, its map first and its list one button away, with a button that
// goes on to payment as a host's does.

import { createPicker, type Picker } from 'open-seatmap/picker';
import { chartOfPage, noteOf, payWith, saleOf, viewOfPage } from '../shared';

const container = document.getElementById('picker') as HTMLElement;
const pay = document.getElementById('pay') as HTMLButtonElement;
const note = noteOf(document.getElementById('note') as HTMLElement);

let picker: Picker | undefined;
try {
  const sale = saleOf(chartOfPage());
  // The hold is read every five seconds, so that a payment begun here shows in the picker soon.
  picker = createPicker(container, { adapter: sale.adapter(), holdPollSeconds: 5, ...viewOfPage() });
  payWith(pay, () => picker, sale.service, note);
  window.demo = { service: sale.service, pickers: [picker], othersTook: sale.othersTook };
} catch (error) {
  // A chart the mock refuses, for one renamed to what the format does not allow.
  note(`This chart cannot be shown: ${error instanceof Error ? error.message : String(error)}`);
}
