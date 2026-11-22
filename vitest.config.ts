import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.{ts,tsx}', 'scripts/**/*.test.mjs'],
    // The type tests, `*.test-d.ts`: they are compiled and never run. A test
    // of one fails when a line of it does not type-check, or when a line
    // marked `@ts-expect-error` does.
    typecheck: {
      enabled: true,
      include: ['src/**/*.test-d.ts'],
    },
  },
});
