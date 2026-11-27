# open-seatmap

A format for seat maps, the code that reads and builds charts in it, a mock seating service, and the core of a seat picker for the web. Under the MIT license.

Nothing is released: the package is version 0.0.0 and is not on the registry.

## What is here

- **The format**, in [`spec/v1`](spec/v1): a chart is the seating plan of a venue as one JSON document. The folder is the whole format and can be copied as it is. It holds the specification, the schema, the lists of the printable-text rule, the ceilings, sample charts a reader must accept and files it must refuse, the vectors a splitter must reproduce, and a manifest of hashes.
- **The code that reads it**, in `src/format`: the types of a chart, the reference validator, and the split of a chart into an index and one document for each section.
- **Builders**, in `src/build`: functions that make rows, tables, labels and ranks from a few numbers, and refuse what the format would refuse.
- **A sample arena** of 30,000 seats, in `src/samples`: the most seats the format lets a chart have. `npm run gen:arena -- --out <file>` writes it to a file.
- **A mock seating service**, in `src/mock`: a service kept in memory behind the adapter interface, for a picker's tests and for a demonstration without a server.
- **The core of a picker**, in `src/picker`: a store that holds the state a seat picker is drawn from, and talks to a seating service through an adapter that the host application supplies. The store draws nothing.
- **The list mode of the picker**, in `src/picker/list`: `mountListView` draws a store as a list, for a purchase with a keyboard and a screen reader, best available included. Its styles are `picker.css`, the picker's only styles, and `applyTheme` hands them the host's colours.

Planned, and not in the tree: a picker that draws the map, and an editor for charts. `package.json` names entry points for them (`./react`, `./editor`, `./adapter-examples.json`) that have no file behind them. The entry points that are built are `./format`, `./build`, `./mock` and `./picker`, with the picker's styles at `./picker.css`, and `./spec/v1/*` is the format's folder.

## What to read, in this order

1. [`spec/v1/SPEC.md`](spec/v1/SPEC.md): the format, and what a validator and a splitter must do.
2. [`docs/adapter.md`](docs/adapter.md): what a picker asks of a seating service, document by document and call by call, with the table of codes. It is what the writer of an adapter works from.
3. [`docs/picker.md`](docs/picker.md): what the picker's store does with all of that. It assumes `docs/adapter.md`: the documents, the calls and the codes are explained there, and only used here.

[`CHANGELOG.md`](CHANGELOG.md) lists what each part has.

## Working on it

Use the Node.js version that `.node-version` names and run `npm ci`, then `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` and `npm run check:public`.

## What the checks read

`npm run check:public` reads every tracked file for text that should not be published: keys and tokens, cloud account numbers, addresses of hosted services, paths inside a home folder, e-mail addresses, and files that are not text. CI runs the same rules on the files and on every commit, and holds each author and committer to the list in `scripts/public-allow.json`. If your name and address are not in that list yet, add an entry for them, with a reason, in your pull request: merging it is the maintainer's acceptance. These rules know shapes, not names. No check in your clone or in CI can tell that a word is a name you should not publish, so read your own changes for that before you open a pull request.
