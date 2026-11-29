// Two pickers of one buyer on one mock service: two adapters of one subject,
// which share the buyer's holds, as two windows of a browser do. Each has a
// button that goes on to payment.

import { createPicker, type Picker } from 'open-seatmap/picker';
import { chartOfPage, noteOf, payWith, saleOf, viewOfPage } from '../shared';

const sale = saleOf(chartOfPage());
const pickers: Picker[] = [];
for (const name of ['first', 'second']) {
  const picker = createPicker(document.getElementById(name) as HTMLElement, { adapter: sale.adapter(), holdPollSeconds: 5, ...viewOfPage() });
  pickers.push(picker);
  payWith(document.getElementById(`${name}-pay`) as HTMLButtonElement, () => picker, sale.service, noteOf(document.getElementById(`${name}-note`) as HTMLElement));
}
window.demo = { service: sale.service, pickers, othersTook: sale.othersTook };
