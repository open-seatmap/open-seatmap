# open-seatmap

A format for seating plans, and a seat picker for the web that talks to any seating service through an adapter. With them: the reference validator and builders of the format, a mock seating service that runs in the page, and a chart editor. Under the MIT license.

<p>
  <img src="docs/screenshots/map.png" width="360" alt="The picker's map of a sample arena of 30,000 seats: two rings of sections around a standing floor, with zoom buttons and a legend of the categories and of the marks of seats." />
  <img src="docs/screenshots/list.png" width="360" alt="The picker's list of the same arena: the best-seats form and a key of the marks, then section 101 open under a header of its category and what is free in it, its rows A to D of seats 1 to 20, each a button." />
</p>

The picker draws a chart as a map a buyer drags, pinches and taps, as a lit 3D view of the venue where three is there to draw it, flying to each seat held, and as a list that does the whole purchase with a keyboard and a screen reader. It holds seats; it never pays. A [demonstration site](https://open-seatmap.github.io/open-seatmap/) runs every part in the browser, against the mock.

## What is here

| Entry | What it is |
|---|---|
| [`spec/v1`](spec/v1) | the format: its specification, schema, ceilings, samples a reader must accept and files it must refuse, and the vectors of a split. The folder can be copied whole |
| `open-seatmap/format` | the types of a chart, the reference validator (`parseChart`, `validateChart`) and the split of a chart into an index and one document for each section |
| `open-seatmap/build` | builders of rows, tables, labels and ranks, which refuse what the format would refuse |
| `open-seatmap/picker` | `createPicker`, the picker on a page; its store, its list and its map for a host that draws itself; the countdown of a hold the host reads itself (`startHoldCountdown`); the adapter interface and the table of codes. Styles: `open-seatmap/picker.css` |
| `open-seatmap/venue3d` | `mountVenueView`, the 3D view of the venue a picker loads as its third view (`venue3d`), built from the chart: real chairs, lights and shadows, each seat's state, the whole venue and the view from a seat. three is a peer dependency of this entry alone |
| `open-seatmap/react` | `SeatPicker`, the picker as a React component, and `useSeatPickerState`, which follows the state of the picker a handle of it holds |
| `open-seatmap/mock` | `createMockService`, a seating service kept in memory behind the adapter interface |
| `open-seatmap/editor` | the model of a chart editor, which needs no library |
| `open-seatmap/editor/react` | `ChartEditor`, the editor's screen, a React component. Styles: `open-seatmap/editor.css` |

`./react` and `./editor/react` need React `^19.0.0`, an optional peer dependency the other entries never import. `open-seatmap/adapter-examples.json` is data, not code: an example of every document, answer, request body and refusal of [`docs/adapter.md`](docs/adapter.md), as it is on the wire.

## Install

The package is not on the npm registry. Install it from the tarball attached to a [release](https://github.com/open-seatmap/open-seatmap/releases), or build it from a clone:

```sh
npm install ./open-seatmap-X.Y.Z.tgz
```

## A picker on a page, on the mock

```ts
import type { Chart } from 'open-seatmap/format';
import { createMockService } from 'open-seatmap/mock';
import { createPicker } from 'open-seatmap/picker';
import 'open-seatmap/picker.css'; // or a <link rel="stylesheet"> of the file
import theatre from 'open-seatmap/spec/v1/samples/theatre-50.chart.json';

// A seating service in the page. A real one is reached through an adapter of yours (docs/adapter.md).
// A JSON import is typed loosely (its schemaVersion a number, not 1); the mock validates the chart it is given.
const service = createMockService({ chart: theatre as unknown as Chart, now: Date.now });

const picker = createPicker(document.getElementById('seats')!, {
  adapter: service.adapter('buyer'),
  onHoldChange: (hold) => showCart(hold?.seats ?? []),
});

// Going on to payment: with the hold settle() gives, and nothing else.
document.getElementById('pay')!.addEventListener('click', async () => {
  const hold = await picker.settle();
  if (hold?.state === 'active') goToPayment(hold.holdId);
});
```

To show a chart with nothing held and no server, as a venue's page does, give the picker `mode: 'view'` (`docs/picker.md`, "Display only, no server").

## Read

1. [`docs/format.md`](docs/format.md): the format read through, with a small chart explained; then [`spec/v1/SPEC.md`](spec/v1/SPEC.md), the specification itself.
2. [`docs/adapter.md`](docs/adapter.md): what a picker asks of your seating service, call by call, with a worked adapter over `fetch`.
3. [`docs/picker.md`](docs/picker.md): the picker's options, texts and theme, what it does with every answer, and what it never does.
4. [`docs/editor.md`](docs/editor.md): the chart editor, its model and its screen.
5. [`docs/accessibility.md`](docs/accessibility.md): the keyboard, what is checked by machine and by hand, and the known limits.
6. [`docs/benchmark.md`](docs/benchmark.md): the budget the map is held to, and how it is measured.
7. [`docs/versioning.md`](docs/versioning.md): how the specification and the package are versioned. [`CHANGELOG.md`](CHANGELOG.md) says what each version has.

## Contributing

[`CONTRIBUTING.md`](CONTRIBUTING.md) says how to build and test, and what a change needs. A vulnerability is reported privately, as [`SECURITY.md`](SECURITY.md) says.
