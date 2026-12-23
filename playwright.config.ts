import { defineConfig, devices } from '@playwright/test';

// The browser tests: the pages of the site, as `npm run site:build` wrote
// them, in Chromium and in WebKit, and the 3D view's in Chromium with a
// renderer in software (`chromium-webgl`). Build the package and the site first:
// `npm run build && npm run site:build && npm run e2e`. The run starts the
// server of the built site itself and stops it when it ends; a server that is
// already listening on the port fails the run, so that no test reads a site
// another run left behind.

const PORT = 4173;

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: process.env.CI !== undefined,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI !== undefined ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
    // The 3D view's tests, alone, in Chromium drawing WebGL with SwiftShader, a renderer in software that draws the same
    // pixels on every machine, so that a test can read them; the other pages' tests are not run again under it.
    // Where `CI` is set, one test at a time: on CI's runner of four virtual processors, two of them at once share
    // those processors through the renderer, and make each other's tasks longer and frames fewer. Where it is unset,
    // as many at once as the run has workers (`scripts/playwright-config.test.mjs`). It stays the last project, so that
    // its tests start after the other projects' tests are handed out: Playwright hands tests out in the order of the
    // projects, and a project of one worker listed first runs each of its tests beside another project's.
    {
      name: 'chromium-webgl',
      testMatch: /venue3d\.spec\.ts/,
      workers: process.env.CI !== undefined ? 1 : undefined,
      use: { ...devices['Desktop Chrome'], launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] } },
    },
  ],
  webServer: {
    command: `node node_modules/vite/bin/vite.js preview --config site/vite.config.ts --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: `http://127.0.0.1:${PORT}/demo/`,
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
