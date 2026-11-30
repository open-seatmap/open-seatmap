import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/** A module of the sources. */
const source = (path: string): string => fileURLToPath(new URL(`./src/${path}`, import.meta.url));

export default defineConfig({
  // The site's pages import the package by its published names, which `site/vite.config.ts` points at the build. A
  // test that runs a page (`scripts/bench-page-error.test.mjs`) reads those names from the sources, as every other
  // test reads the code: never from a build that may be missing, or older than the sources (`scripts/aliases.test.mjs`).
  resolve: {
    alias: [
      { find: /^open-seatmap\/picker$/, replacement: source('picker/index.ts') },
      { find: /^open-seatmap\/mock$/, replacement: source('mock/index.ts') },
    ],
  },
  test: {
    include: ['src/**/*.test.{ts,tsx}', 'scripts/**/*.test.mjs'],
    // No test waits in real time: every clock is one the test moves. So the limit for a test is only a net for one
    // that never ends, and a minute costs nothing. The default of five seconds is too near what honest tests take
    // here: the first test of a file also pays for loading everything the file imports, and a few tests build,
    // validate and hash the sample arena of 30,000 seats. A limit they pass by a small margin would fail them by
    // chance, and say nothing about the code.
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // The type tests, `*.test-d.ts`: they are compiled and never run. A test
    // of one fails when a line of it does not type-check, or when a line
    // marked `@ts-expect-error` does.
    typecheck: {
      enabled: true,
      include: ['src/**/*.test-d.ts'],
    },
  },
});
