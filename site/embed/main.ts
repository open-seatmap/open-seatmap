// The picker alone, under the content security policy of a page a web view
// loads: no inline script, no inline style, nothing from another origin. The
// picker makes no style element and no style attribute, so the policy has
// nothing to refuse.

import { createPicker } from 'open-seatmap/picker';
import { chartOfPage, saleOf, viewOfPage } from '../shared';

const sale = saleOf(chartOfPage());
const picker = createPicker(document.getElementById('picker') as HTMLElement, { adapter: sale.adapter(), ...viewOfPage() });
window.demo = { service: sale.service, pickers: [picker], othersTook: sale.othersTook };
