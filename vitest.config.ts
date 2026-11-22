import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.{ts,tsx}', 'scripts/**/*.test.mjs'],
    // No test waits in real time: every clock is one the test moves. So the limit for a test is only a net for one
    // that never ends, and a minute costs nothing; five seconds is passed by a first test of a file, which pays for
    // the file's imports, on a machine that is busy with other work.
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
