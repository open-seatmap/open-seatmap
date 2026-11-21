# open-seatmap

A seat map format, a seat picker and a chart editor for the web, under the MIT license.

Nothing is released yet. To work on it, use the Node.js version that `.node-version` names and run `npm ci`, then `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` and `npm run check:public`.

## What the checks read

`npm run check:public` reads every tracked file for text that should not be published: keys and tokens, cloud account numbers, addresses of hosted services, paths inside a home folder, e-mail addresses, and files that are not text. CI runs the same rules on the files and on every commit, and holds each author and committer to the list in `scripts/public-allow.json`. If your name and address are not in that list yet, add an entry for them, with a reason, in your pull request: merging it is the maintainer's acceptance. These rules know shapes, not names. No check in your clone or in CI can tell that a word is a name you should not publish, so read your own changes for that before you open a pull request.
