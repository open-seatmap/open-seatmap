import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/** An entry of the package as `npm run build` wrote it. */
const built = (entry: string): string => fileURLToPath(new URL(`./dist/${entry}.js`, import.meta.url));

export default defineConfig({
  // The site's pages import the package by its published names, which `site/vite.config.ts` points at the build. A
  // test that runs a page (`scripts/bench-page-error.test.mjs`) reads them there too.
  resolve: {
    alias: [
      { find: /^open-seatmap\/picker$/, replacement: built('picker') },
      { find: /^open-seatmap\/mock$/, replacement: built('mock') },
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
