// The projects of the browser tests (playwright.config.ts). The 3D view's
// tests, the project `chromium-webgl`, time the tasks of the page's main thread
// and read the pixels that SwiftShader, a renderer in software, draws on the
// processor. Two such browsers at once share the processor's cores and make
// each other's tasks longer: on a machine of four cores, a build beside another
// of the project's tests made tasks of 56 to 79 ms where the rule is 50. So
// the project runs one test at a time, after the other projects' tests are
// handed out, as the figures of docs/benchmark.md were measured.

import { describe, expect, it } from 'vitest';
import config from '../playwright.config.ts';

describe('the browser tests', () => {
  it("run the 3D view's tests one at a time", () => {
    const projects = config.projects ?? [];
    const webgl = projects.find((project) => project.name === 'chromium-webgl');
    expect(webgl?.testMatch).toEqual(/venue3d\.spec\.ts/);
    expect(webgl?.workers).toBe(1);
  });

  it("list the 3D view's project after the others, so that its tests are handed out last", () => {
    const names = (config.projects ?? []).map((project) => project.name);
    expect(names).toEqual(['chromium', 'webkit', 'chromium-webgl']);
  });
});
