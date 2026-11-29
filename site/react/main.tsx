// The React component as a host uses it: `open-seatmap/react` as it was
// built, under strict mode, in a container the page gives a height. The
// component fills it, and the list scrolls inside the component's box.

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { SeatPicker } from 'open-seatmap/react';
import { chartOfPage, saleOf, viewOfPage } from '../shared';

const sale = saleOf(chartOfPage());
createRoot(document.getElementById('seats') as HTMLElement).render(
  <StrictMode>
    <SeatPicker adapter={sale.adapter()} holdPollSeconds={5} {...viewOfPage()} />
  </StrictMode>,
);
window.demo = { service: sale.service, pickers: [], othersTook: sale.othersTook };
