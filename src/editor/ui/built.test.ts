// The editor's two entries as `npm run build` wrote them: build first.
// `open-seatmap/editor` is the model alone, which runs wherever JavaScript
// runs, React or none; `open-seatmap/editor/react` is the screen, a client
// component of React, which takes the model, the format and the builders
// from their own entries and draws with a copy of its own of the picker's
// renderer. And what a built file must never hold: a path of the machine it
// was built on.

import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const DIST = join(ROOT, 'dist');

const read = (path: string): string => {
  const file = join(DIST, path);
  if (!existsSync(file)) throw new Error(`${file} is not there: run \`npm run build\` before the tests`);
  return readFileSync(file, 'utf8');
};
/** What a built file imports, by the names it writes. */
const sources = (text: string): string[] => [...text.matchAll(/^(?:import|export)\s[^;]*?["']([^"']+)["'];?$/gm)].map((match) => match[1] as string);
/** A built file and every file of `dist/` it imports by a relative path, and those they import, each once. */
function withImports(path: string): string[] {
  const seen = new Set([path]);
  const queue = [path];
  while (queue.length > 0) {
    const current = queue.shift() as string;
    for (const source of sources(read(current))) {
      if (!source.startsWith('.')) continue;
      const next = relative(DIST, resolve(dirname(join(DIST, current)), source));
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return [...seen];
}
/** Every file under a folder. */
const filesUnder = (folder: string): string[] => readdirSync(folder).flatMap((name) => (statSync(join(folder, name)).isDirectory() ? filesUnder(join(folder, name)) : [join(folder, name)]));

/**
 * Imports a built entry in a Node of its own, from a copy of it and of what it imports in a folder outside the
 * repository: there no package can be found, React among them. Answers the exit status and what it wrote.
 */
function importAlone(entry: string, conditions: string[] = []): { status: number | null; out: string } {
  const folder = mkdtempSync(join(tmpdir(), 'entry-alone-'));
  try {
    for (const path of withImports(entry)) {
      mkdirSync(dirname(join(folder, path)), { recursive: true });
      copyFileSync(join(DIST, path), join(folder, path));
    }
    const url = pathToFileURL(join(folder, entry)).href;
    const script = `const entry = await import(${JSON.stringify(url)}); console.log(Object.keys(entry).sort().join(' '));`;
    const run = spawnSync(process.execPath, [...conditions.map((name) => `--conditions=${name}`), '--input-type=module', '-e', script], { cwd: folder, encoding: 'utf8', timeout: 30_000 });
    return { status: run.status, out: `${run.stdout}${run.stderr}` };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

describe('the model, open-seatmap/editor', () => {
  it('imports no React and no other entry, has no directive, and draws nothing', () => {
    const text = read('editor.js');
    expect(sources(text).every((source) => /^\.\/chunk-[A-Z0-9]+\.js$/.test(source))).toBe(true);
    expect(text).not.toMatch(/['"]use client['"]|\breact\b|function draw\(|ChartEditor/);
  });

  it('names no React in its types', () => {
    for (const file of withImports('editor.d.ts').filter((path) => path.endsWith('.d.ts'))) expect(read(file), file).not.toMatch(/\breact\b/i);
    expect(read('editor.d.ts')).toMatch(/declare function serializeChart/);
  });

  it('runs in Node where React cannot be found, and under the condition of React server components', () => {
    const plain = importAlone('editor.js');
    expect(plain.status, plain.out).toBe(0);
    expect(plain.out).toMatch(/\bserializeChart\b/);
    expect(plain.out).toMatch(/\bparseSeatList\b/);
    const server = importAlone('editor.js', ['react-server']);
    expect(server.status, server.out).toBe(0);
    // The same way of importing finds no React: the screen's entry, which needs it, does not load there.
    const screen = importAlone('editor/react.js');
    expect(screen.status).not.toBe(0);
    expect(screen.out).toMatch(/Cannot find package 'react'/);
  });
});

describe('the screen, open-seatmap/editor/react', () => {
  it("the built file's first statement is 'use client'", () => {
    const text = read('editor/react.js');
    // Nothing but comments and white space may stand before it, or it is no directive.
    const leading = text.replace(/^(?:\s+|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*/, '');
    expect(leading).toMatch(/^(['"])use client\1;?\s/);
  });

  it('takes React from the host, and the model, the format and the builders from their own entries', () => {
    const text = read('editor/react.js');
    expect([...new Set(sources(text))].sort()).toEqual(['../build.js', '../editor.js', '../format.js', 'react', 'react/jsx-runtime']);
    // The renderer is in it, a copy of its own; the validator and the model are not: they are their entries'.
    expect(text).toMatch(/function draw\(/);
    expect(text).not.toMatch(/validateSchema|function validateChart\(|function serializeChart\(|function createHistory\(/);
    expect(read('editor/react.d.ts')).toMatch(/declare const ChartEditor/);
  });

  it("the picker's entry keeps its own renderer, shares none of it with the editor, and holds no code of the editor", () => {
    const picker = read('picker.js');
    // Were the renderer shared with the editor, it would be in a chunk the two import, and not in the picker's file.
    expect(picker).toMatch(/function draw\(/);
    expect(picker).not.toMatch(/se-editor|ChartEditor|open-seatmap\.editor\.draft/);
    for (const chunk of sources(picker).filter((source) => source.startsWith('./chunk-'))) expect(read(chunk), chunk).not.toMatch(/function draw\(|se-editor|from\s*["']react/);
  });

  it("publishes the screen's entry and its styles", () => {
    const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { exports: Record<string, unknown> };
    expect(manifest.exports['./editor']).toEqual({ types: './dist/editor.d.ts', default: './dist/editor.js' });
    expect(manifest.exports['./editor/react']).toEqual({ types: './dist/editor/react.d.ts', default: './dist/editor/react.js' });
    expect(manifest.exports['./editor.css']).toBe('./dist/editor.css');
    expect(read('editor.css')).toBe(readFileSync(join(ROOT, 'src/editor/editor.css'), 'utf8'));
  });
});

describe('the build', () => {
  it('holds no path of the machine it was built on: no home folder, no folder of the system, no drive', () => {
    const files = filesUnder(DIST);
    expect(files.length).toBeGreaterThan(10);
    for (const file of files) {
      const text = readFileSync(file, 'latin1');
      const where = relative(DIST, file);
      expect(text, where).not.toMatch(/(?<![\w.-])\/(?:Users|home|private|tmp|var|opt)\/|(?<![A-Za-z0-9])[A-Za-z]:[\\/]/);
      // A module the editor reads as its own copy is named by its path in the repository.
      expect(text, where).not.toMatch(/editor-copy:\//);
    }
  });
});
