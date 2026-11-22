# Changelog

What changes in each release. Versions follow [Semantic Versioning](https://semver.org/).

## Unreleased

- The package scaffold: the type check, the lint, the tests, the build, and a check for text that does not belong in a public repository.
- The seat map format, version 1, in `spec/v1`: the schema, the printable-text rule with its code point lists, the ceilings, the extension point `ext`, the specification, and samples that hold a validator to it (charts it must accept, files it must refuse, ceiling entries).
- `open-seatmap/format`: the types of a chart and the reference validator (`validateChart`, `parseChart`, `parseChartBytes`, `isTooLarge`, `textProblem`, `labelKey`, `seatCategory`).
