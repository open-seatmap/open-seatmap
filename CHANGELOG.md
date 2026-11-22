# Changelog

What changes in each release. Versions follow [Semantic Versioning](https://semver.org/).

## Unreleased

- The package scaffold: the type check, the lint, the tests, the build, and a check for text that does not belong in a public repository.
- The seat map format, version 1, in `spec/v1`: the schema, the printable-text rule with its code point lists, the ceilings, the extension point `ext`, the specification, and samples that hold a validator to it (charts it must accept, files it must refuse, ceiling entries).
- `open-seatmap/format`: the types of a chart and the reference validator (`validateChart`, `parseChart`, `parseChartBytes`, `isTooLarge`, `textProblem`, `labelKey`, `seatCategory`).
- Splitting a chart, in `spec/v1`: the rule that turns one chart into an index and one document for each section, the exact bytes of those documents, and `split.vectors.json`, the vectors a splitter must reproduce. The specification now has two conformance levels, a validator's and a splitter's.
- `open-seatmap/format`: `splitChart`, `joinChart`, `documentText` and `documentBytes`, the errors `InvalidChartError` and `DocumentError`, and the types of the index and of a section document.
- `spec/v1/MANIFEST.json`: the SHA-256 of every file of the format, so that a copy of the folder can be checked against the original. `npm run spec:manifest` writes it and `npm run spec:check` checks it.
