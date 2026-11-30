# open-seatmap

A format for seat maps, the code that reads and builds charts in it, a mock seating service, and the core of a seat picker for the web. Under the MIT license.

Nothing is released: the package is version 0.0.0 and is not on the registry.

## What is here

- **The format**, in [`spec/v1`](spec/v1): a chart is the seating plan of a venue as one JSON document. The folder is the whole format and can be copied as it is. It holds the specification, the schema, the lists of the printable-text rule, the ceilings, sample charts a reader must accept and files it must refuse, the vectors a splitter must reproduce, and a manifest of hashes.
- **The code that reads it**, in `src/format`: the types of a chart, the reference validator, and the split of a chart into an index and one document for each section.
- **Builders**, in `src/build`: functions that make rows, tables, labels and ranks from a few numbers, and refuse what the format would refuse.
- **A sample arena** of 30,000 seats, in `src/samples`: the most seats the format lets a chart have. `npm run gen:arena -- --out <file>` writes it to a file.
- **The model of a chart editor**, in `src/editor` (`open-seatmap/editor`), which needs no library and runs wherever JavaScript runs: pure functions that edit a chart and give a new one, sharing what they did not change; an undo history; the seat list, a CSV of section, row and seat that a chart is checked against and started from; and `serializeChart`, the text a chart is saved as.
- **The chart editor's screen**, in `src/editor/ui`: `ChartEditor`, a React component (`open-seatmap/editor/react`, a client component that takes the model from `open-seatmap/editor`), which draws one level of a chart through the picker's own renderer and adds sections of rows, standing areas, tables and shapes, gives categories and flags, ranks seats by distance, checks a chart against a seat list and starts one from it, lists the problems the validator finds, and opens and saves a chart's file. Every tool has a form of numbers, so a keyboard does all that a pointer does. Its styles are `editor.css`, in the picker's custom properties.
- **A mock seating service**, in `src/mock`: a service kept in memory behind the adapter interface, for a picker's tests and for a demonstration without a server.
- **The core of a picker**, in `src/picker`: a store that holds the state a seat picker is drawn from, and talks to a seating service through an adapter that the host application supplies. The store draws nothing.
- **The list mode of the picker**, in `src/picker/list`: `mountListView` draws a store as a list, for a purchase with a keyboard and a screen reader, best available included. Its styles are `picker.css`, the picker's only styles, and `applyTheme` hands them the host's colours.
- **The map mode of the picker**, in `src/picker/canvas`: `mountMapView` draws a store on a canvas a buyer drags, pinches and taps, with the list's cart, messages and forms around it, a legend, and the words of what was tapped.
- **A picker on a page**: `createPicker`, in `src/picker`, puts a store and both its modes in a container, the map first and the list one button away, and ends them with one call; `SeatPicker`, in `src/react`, is the same as a React component (`open-seatmap/react`, with React as an optional peer dependency). The range is React 19 (`^19.0.0`), the one version the tests run: it widens to React 18 once CI runs the tests on 18 too.
- **Demonstration pages**, in `site`: the picker on the mock seating service, which runs in the page, and the chart editor. A private workspace, not in the package.
- **A benchmark**, `npm run bench`: the map on the sample arena in a browser slowed, by each host's own measure, to a processor four times slower than a reference machine's, held to a stated budget, and a budget of the built sizes. [`docs/benchmark.md`](docs/benchmark.md) says what is measured, and what the profile is not.

`package.json` names an entry point that has no file behind it yet, `./adapter-examples.json`. The entry points that are built are `./format`, `./build`, `./mock`, `./picker`, `./react`, `./editor` and `./editor/react`, with the styles of the picker and of the editor's screen at `./picker.css` and `./editor.css`, and `./spec/v1/*` is the format's folder. `./react` and `./editor/react` need React (`^19.0.0`), an optional peer dependency that the other entries never import.

## What to read, in this order

1. [`spec/v1/SPEC.md`](spec/v1/SPEC.md): the format, and what a validator and a splitter must do.
2. [`docs/adapter.md`](docs/adapter.md): what a picker asks of a seating service, document by document and call by call, with the table of codes. It is what the writer of an adapter works from.
3. [`docs/picker.md`](docs/picker.md): what the picker's store does with all of that, and how a picker is put on a page, React included. It assumes `docs/adapter.md`: the documents, the calls and the codes are explained there, and only used here.

[`CHANGELOG.md`](CHANGELOG.md) lists what each part has.

## Working on it

Use the Node.js version that `.node-version` names and run `npm ci`, then `npm run typecheck`, `npm run lint`, `npm run build`, `npm test` and `npm run check:public`. The build comes before the tests: tests read the build, the react entry and the sizes held to a budget.

The demonstration pages import the package by its published names, from what `npm run build` wrote: `npm run build && npm run site:dev` serves them, and `site/shared.ts` lists the switches of their addresses. The browser tests, in `e2e`, run the built site in Chromium and in WebKit: `npx playwright install chromium webkit` once, then `npm run build && npm run site:build && npm run e2e`. The run starts the site's server and stops it. The benchmark runs the built site too: `npm run build && npm run site:build && npm run bench` (`docs/benchmark.md`).

## What the checks read

`npm run check:public` reads every tracked file for text that should not be published: keys and tokens, cloud account numbers, addresses of hosted services, paths inside a home folder, e-mail addresses, and files that are not text. CI runs the same rules on the files and on every commit, and holds each author and committer to the list in `scripts/public-allow.json`. If your name and address are not in that list yet, add an entry for them, with a reason, in your pull request: merging it is the maintainer's acceptance. These rules know shapes, not names. No check in your clone or in CI can tell that a word is a name you should not publish, so read your own changes for that before you open a pull request.
