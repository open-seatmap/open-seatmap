# Changelog

What changes in each release. Versions follow [Semantic Versioning](https://semver.org/).

## Unreleased

- The package scaffold: the type check, the lint, the tests, the build, and a check for text that does not belong in a public repository.
- The seat map format, version 1, in `spec/v1`: the schema, the printable-text rule with its code point lists, the ceilings, the extension point `ext`, the specification, and samples that hold a validator to it (charts it must accept, files it must refuse, ceiling entries).
- `open-seatmap/format`: the types of a chart and the reference validator (`validateChart`, `parseChart`, `parseChartBytes`, `isTooLarge`, `textProblem`, `labelKey`, `seatCategory`).
- Splitting a chart, in `spec/v1`: the rule that turns one chart into an index and one document for each section, the exact bytes of those documents, and `split.vectors.json`, the vectors a splitter must reproduce. The specification now has two conformance levels, a validator's and a splitter's.
- `open-seatmap/format`: `splitChart`, `joinChart`, `documentText` and `documentBytes`, the errors `InvalidChartError` and `DocumentError`, and the types of the index and of a section document.
- `spec/v1/MANIFEST.json`: the SHA-256 of every file of the format, so that a copy of the folder can be checked against the original. `npm run spec:manifest` writes it and `npm run spec:check` checks it.
- The adapter interface, in `src/picker/adapter.ts`: the types through which a picker talks to the seating service of a host application (`SeatingAdapter`, the map, availability, taken seats and hold documents, the hold requests, `AdapterResult`). A hold request allows exactly one of its keys, and a value with two does not type-check.
- The table of codes, in `src/picker/codes.ts`: `PICKER_CODES`, `SERVICE_CODES` and `actionFor`, which say what the picker does for each code a refusal carries.
- `docs/adapter.md`: what the writer of an adapter works from. Every document and call with its fields, the table of codes, and what an adapter must do.
- The type tests, `src/**/*.test-d.ts`, run with `npm test`.
- `open-seatmap/build`: `labels`, `generateRows`, `originFor`, `generateTable` and `rankByDistance`, which make the parts of a chart from a few numbers and refuse what the format would refuse; `originFor` places a block of rows by the middle of its front row. Coordinates are whole units by default, or rounded to the `decimals` a spec names (2 for a chart in metres), and no two seats are put on one point.
- A sample arena of 30,000 seats, `npm run gen:arena`, with the SHA-256 of its text pinned.
- `open-seatmap/mock`: `createMockService`, a seating service kept in memory behind the adapter interface, for a picker's tests and a demonstration without a server. It serves the documents stale for a lifetime each, lets holds lapse by the clock it is given, keeps one live hold for each buyer and the refusals of the table of codes, and has controls to set the map's state, take seats as another buyer, lock and book a hold, make the next call fail, and read every call made. `bestAvailable` is its demonstration of choosing the best free seats of a category.
- The picker's store, `createPickerStore`, exported with the adapter types and the table of codes as `open-seatmap/picker`: the state a seat picker is drawn from, with no framework and no document. It reads the map, the chart and availability through the host's adapter and polls them (`POLL_SECONDS`), folds a buyer's taps into the fewest changes of their hold, counts the hold down by the service's clock, checks the type of everything it reads, and does for every refusal what the table of codes says. With it: `strandedSeats`, the texts and their English defaults (`defaultStrings`, `missingStringKeys`, `formatString`), `defaultTheme`, and `newIdempotencyKey`.
- `docs/picker.md`: what the store does, call by call and code by code, with its numbers. `docs/adapter.md` now points there for the states of a map.
- The format's address is the organisation's: the `$id` of the schema, and the `$schema` line of every sample and fixture, is now under `https://open-seatmap.github.io/open-seatmap/`.
