// The longest task the browser tests of the 3D view's coming up allow
// (e2e/long-tasks.ts). The rule is 50 ms, measured on the reference machine
// and on real devices: a run of the browser tests where `CI` is unset. CI's
// runner draws WebGL with SwiftShader on its processor, where one program
// compile, which cannot be split, takes longer than that; where `CI` is set,
// the tests hold a tripwire of 250 ms against a gross regression instead.
// Every timing test of the coming up reads the limit from there, and
// docs/benchmark.md says so. On CI's runner, with motion on, the view's
// opening flight lands, and the sections it sees are read, about 4 s after
// its first frame: only that case, only there, waits for the read.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LONG_TASK_MS, longTaskLimit } from '../e2e/long-tasks.ts';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

describe("the browser tests of the 3D view's coming up", () => {
  it('allow a task of at most 50 ms where CI is unset, and a tripwire of 250 ms where it is set, empty or not', () => {
    expect(LONG_TASK_MS).toEqual({ rule: 50, ci: 250 });
    expect(longTaskLimit({})).toBe(50);
    expect(longTaskLimit({ CI: undefined })).toBe(50);
    expect(longTaskLimit({ CI: 'true' })).toBe(250);
    // As playwright.config.ts reads it: a variable that is set is set, whatever it holds.
    expect(longTaskLimit({ CI: '' })).toBe(250);
  });

  it("read the limit in each of their four tests, the arena's and theatre-50's three, and hold no other number of milliseconds to a task", () => {
    const spec = read('e2e/venue3d.spec.ts');
    expect(spec).toMatch(/^import \{ longTaskLimit \} from '\.\/long-tasks';$/m);
    expect(spec).toMatch(/^const LONG_TASK = longTaskLimit\(process\.env\);$/m);
    // The mount's task less the renderer's own creation, and every task from the mount's return on, in the arena's
    // test and in the loop of theatre-50's three.
    expect(spec.match(/\.filter\(\(rest\) => rest > LONG_TASK\)/g)).toHaveLength(2);
    expect(spec.match(/\.filter\(\(task\) => task\.duration > LONG_TASK\)/g)).toHaveLength(2);
    expect(spec).not.toMatch(/\brest > \d/);
    expect(spec).not.toMatch(/\bduration > \d/);
  });

  it('wait for the sections the view sees to be read only where CI is set and motion is on, and hold the read to 4 s after the first frame everywhere else', () => {
    const spec = read('e2e/venue3d.spec.ts');
    expect(spec.match(/process\.env\.CI\b/g)).toHaveLength(1);
    expect(spec).toMatch(/^ {4}if \(motion && process\.env\.CI !== undefined\) await expect\.poll\(sectionsRead, \{ timeout: 30_000 \}\)\.toBeGreaterThan\(0\);\n {4}else expect\(await sectionsRead\(\)\)\.toBeGreaterThan\(0\);$/m);
  });

  it('docs/benchmark.md says where each limit holds', () => {
    const docs = read('docs/benchmark.md');
    const section = docs.slice(docs.indexOf('## The 3D view in a browser'));
    expect(section).toMatch(/where `CI` is unset[^\n]*50 ms/);
    expect(section).toMatch(/where `CI` is set[^\n]*250 ms/);
    expect(section).toContain('`e2e/long-tasks.ts`');
  });
});
