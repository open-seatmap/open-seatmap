# Versions

Two things here have versions of their own: the format's specification and the package. Each has one rule, and the two meet where the package ships a specification.

## The specification

Its version is `spec` in [`spec/v1/MANIFEST.json`](../spec/v1/MANIFEST.json), and each release of it is tagged `spec-vX.Y.Z` (the first is `spec-v1.0.0`). A chart carries only the major version, as `schemaVersion`. The rule is the one `SPEC.md` states for readers ("Versions and readers"), said here for a maintainer:

- **A patch** changes no answer of the reference validator or of the reference splitter: a clarification of the text, and samples, fixtures and vectors that they already pass.
- **A minor** raises a ceiling, or registers a meaning for an `ext` key. A reader of an earlier minor still reads every chart; the only thing that can refuse one is a ceiling of its own, and that refusal says "too large", not "invalid".
- **Anything else that changes an answer is a major**: a property added, removed or renamed outside `ext`, the bounds of `ext` changed, a code point forbidden that was allowed, the label key changed. It is `schemaVersion` 2, in a folder of its own, `spec/v2/`; `spec/v1/` stays in the repository, and its tests still run.

A file of `spec/v1/` is never edited to make a test pass. A change to one is a new version of the specification, with `MANIFEST.json` written again (`npm run spec:manifest`) and checked (`npm run spec:check`), and a tag.

## The package

Its version is `version` in `package.json`, and each release is tagged `vX.Y.Z`. It is held to what its entries export (`open-seatmap/format`, `/picker`, `/react`, `/venue3d`, `/mock`, `/build`, `/editor`, `/editor/react`), to the adapter interface, to the keys of the picker's texts and to the fields of its theme.

- **A major**: an export removed or changed; a new method the adapter must have, or a changed shape of a document, a request or an answer; a key of the texts or a field of the theme removed or renamed; or a major of the specification.
- **A minor**: a new export; a new method the adapter may have; a new code a service may answer, with the picker's action for it; a new key of the texts, which is shown in English until a host gives it, and which the changelog lists under "New string keys" so that a host's test of its locale finds it; a minor of the specification.
- **A patch**: a fix that changes none of those.

**Before 1.0.0** a minor may break what an earlier one gave, and its changelog says so under "Breaking".

## The changelog

[`CHANGELOG.md`](../CHANGELOG.md) has one section for each version of the package, the newest first. A section has these headings, in this order, each only where it has an entry: "Breaking", "Added", "Changed", "Fixed", "New string keys" and "Spec", the last naming the version of the specification that the package ships. A test holds the first section to the version of `package.json`.
