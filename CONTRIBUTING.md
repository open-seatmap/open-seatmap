# Contributing

Thank you for helping. This repository is the seat map format (`spec/v1`), its reference code, a mock seating service, the picker and the chart editor. What follows is what a change needs to be taken.

## Build and test

Use the Node.js version that `.node-version` names, then:

| Script | What it does |
|---|---|
| `npm ci` | installs exactly what the lockfile names |
| `npm run typecheck` | the type check |
| `npm run lint` | the lint |
| `npm run build` | builds the package into `dist/`; the tests read the build, so it comes first |
| `npm test` | the unit tests, the type tests, and the budget of the built sizes |
| `npm run spec:check` | every file of `spec/v1` has the hash its manifest lists |
| `npm run check:public` | reads every tracked file for what should not be published (below) |
| `npm run site:build` | builds the demonstration site into `site/dist/` |
| `npm run e2e` | the browser tests, in Chromium and WebKit, on the built site (`npx playwright install chromium webkit` once) |
| `npm run bench` | the benchmark of the map, held to its budget (`docs/benchmark.md`) |
| `npm run screenshots` | the README's pictures, taken again from the built site |
| `npm run site:dev` | the site with a server that reloads, on the built package |

CI runs the type check, the lint, the build, the tests, `spec:check` and the public-text check on every push and pull request, the browser tests, and the benchmark.

## The rules of a change

- **A file of the specification is never edited to make a test pass.** A test that disagrees with `spec/v1` is wrong, or the specification needs a new version: changing a file of it means a new version (`docs/versioning.md`) and a manifest written again with `npm run spec:manifest`.
- **No backend code, and no backend's name.** The picker talks to a seating service through the adapter interface (`docs/adapter.md`), and that interface is all of a service that belongs here: no adapter for a particular service, no address of one, no account, no name of a company's system.
- **`npm run check:public` must pass.** It reads every tracked file for keys and tokens, cloud account numbers, addresses of hosted services, paths inside a home folder, e-mail addresses and files that are not text. CI also holds every commit's author and committer to `scripts/public-allow.json`: if yours is not there, add an entry with a reason in your pull request. The check knows shapes, not names, so read your own change for a name you should not publish.
- **Tests come with the change**, and they freeze the clock: every time comes from an injected `now` and the test's fake timers, never the real clock or a sleep.
- **Dependencies are pinned exactly**, and the lockfile is committed. The parts of the package that run in a browser have no runtime dependency; React is an optional peer of the React entries alone.
- **What runs in a browser** stays within the platform floor: ES2020, the WebKit of iOS 15.6 and current Chromium, a content policy of `script-src 'self'; style-src 'self'`, no network call of its own, no analytics.
- **A new text of the picker** is a key of `defaultStrings` with its English default, listed in the changelog under "New string keys".

## Commit messages

In plain words: what changed and why, for a reader who was not there. The first line says what a reader of the history needs; the body says why, where that is not plain. No reference to a ticket, a discussion or a person that a reader cannot see.

## Reporting a vulnerability

Not in an issue: see [`SECURITY.md`](SECURITY.md).
