// The projects of the browser tests (playwright.config.ts). The 3D view's
// tests, the project `chromium-webgl`, draw WebGL with SwiftShader, a renderer
// in software that draws on the processor, and they time the page's tasks and
// count its frames. GitHub's ubuntu-latest runner has four virtual processors:
// two of these tests at once share them through the renderer, and there a task
// of the view's build took 253 ms, and the test that counts the frames of a
// held seat's pulsing ring got 3 and 5 in a second where it asks for more than
// 5. One at a time on the same runner, the longest task took 136 ms and that
// test passed. So where `CI` is set, whatever it holds, as playwright.config.ts
// reads it, the project runs one test at a time; where it is unset, as on a
// maintainer's machine, it keeps Playwright's default and runs as many at once
// as the run has workers. docs/benchmark.md, "The 3D view in a browser", says
// so. The project is the last one, as it was when those figures were measured,
// so that its tests start after the other projects' tests are handed out.

import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

// The run's own `CI`, put back after each test: vitest sets it on CI's runner.
const runCI = process.env.CI;
const setCI = (value) => {
  if (value === undefined) delete process.env.CI;
  else process.env.CI = value;
};

/** The config as playwright.config.ts gives it where `CI` holds this value, or is unset where it is undefined. */
const configWhere = async (value) => {
  setCI(value);
  vi.resetModules();
  return (await import('../playwright.config.ts')).default;
};

const project = (config, name) => (config.projects ?? []).find((each) => each.name === name);

afterEach(() => {
  setCI(runCI);
  vi.resetModules();
});

describe('the browser tests', () => {
  it("run the 3D view's tests one at a time where CI is set, empty or not", async () => {
    for (const value of ['true', '1', '']) {
      const config = await configWhere(value);
      const webgl = project(config, 'chromium-webgl');
      expect(webgl?.testMatch, `CI=${JSON.stringify(value)}`).toEqual(/venue3d\.spec\.ts/);
      expect(webgl?.workers, `CI=${JSON.stringify(value)}`).toBe(1);
      // And the last project, so that its tests start after the other projects' tests are handed out: Playwright hands
      // tests out in the order of the projects, and a project of one worker listed first runs each of its tests beside
      // another project's.
      const names = (config.projects ?? []).map((each) => each.name);
      expect(names[names.length - 1], `CI=${JSON.stringify(value)}`).toBe('chromium-webgl');
      // Only the 3D view's project: the other pages' tests keep the run's workers.
      expect(project(config, 'chromium')?.workers).toBeUndefined();
      expect(project(config, 'webkit')?.workers).toBeUndefined();
      expect(config.workers).toBeUndefined();
    }
  });

  it("run the 3D view's tests as many at once as the run has workers where CI is unset", async () => {
    const config = await configWhere(undefined);
    const webgl = project(config, 'chromium-webgl');
    expect(webgl?.testMatch).toEqual(/venue3d\.spec\.ts/);
    expect(webgl?.workers).toBeUndefined();
    expect(project(config, 'chromium')?.workers).toBeUndefined();
    expect(project(config, 'webkit')?.workers).toBeUndefined();
    expect(config.workers).toBeUndefined();
  });

  it('docs/benchmark.md says where the 3D view runs its tests one at a time, and why', () => {
    const docs = read('docs/benchmark.md');
    const section = docs.slice(docs.indexOf('## The 3D view in a browser'));
    expect(section).toMatch(/where `CI` is set, the project runs one test at a time/);
    expect(section).toMatch(/where it is unset, its tests run as many at once as the run has workers/);
    expect(section).toMatch(/four virtual processors[^\n]*253 ms[^\n]*136 ms/);
  });
});
