// The editor's two entries as `npm run build` wrote them: build first.
// `open-seatmap/editor` is the model alone, which runs wherever JavaScript
// runs, React or none; `open-seatmap/editor/react` is the screen, a client
// component of React, which takes the model, the format and the builders
// from their own entries and draws with a copy of its own of the picker's
// renderer. And what a built file must never hold: a path of the machine it
// was built on.

import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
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

describe("the screen's copy of the picker's modules", () => {
  /**
   * What a module of the sources keeps from one call to the next, at its top level: a `let` or a `var`, a value made
   * by `new` (a map, a set, a cache), a statement that runs as the module loads, or an object or a list that is not
   * frozen and could be changed. Each is answered with its line.
   */
  function stateOf(path: string): string[] {
    const text = readFileSync(join(ROOT, path), 'utf8');
    const file = ts.createSourceFile(path, text, ts.ScriptTarget.ES2020, true, path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const line = (node: ts.Node): string => `${path}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
    const found: string[] = [];
    /** A value that cannot be changed: a literal of a primitive, a function, a regular expression, `as const`, `Object.freeze(...)`. */
    const fixed = (node: ts.Expression): boolean => {
      if (ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) return (ts.isTypeReferenceNode(node.type) && node.type.getText() === 'const') || fixed(node.expression);
      if (ts.isParenthesizedExpression(node)) return fixed(node.expression);
      if (ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isRegularExpressionLiteral(node)) return true;
      if (ts.isLiteralExpression(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isPrefixUnaryExpression(node)) return true;
      if (node.kind === ts.SyntaxKind.TrueKeyword || node.kind === ts.SyntaxKind.FalseKeyword || node.kind === ts.SyntaxKind.NullKeyword) return true;
      if (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node) || ts.isBinaryExpression(node) || ts.isTemplateExpression(node)) return true;
      // A call may make anything, a map or a cache among them: only a freeze is known to make nothing that changes.
      if (ts.isCallExpression(node)) return node.expression.getText() === 'Object.freeze';
      return false;
    };
    for (const statement of file.statements) {
      if (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement) || ts.isTypeAliasDeclaration(statement) || ts.isInterfaceDeclaration(statement) || ts.isFunctionDeclaration(statement) || ts.isEnumDeclaration(statement)) continue;
      if (ts.isClassDeclaration(statement)) {
        for (const member of statement.members) if (ts.isPropertyDeclaration(member) && member.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.StaticKeyword)) found.push(`${line(member)} a static field`);
        continue;
      }
      if (ts.isVariableStatement(statement)) {
        if ((statement.declarationList.flags & ts.NodeFlags.Const) === 0) {
          found.push(`${line(statement)} a let or a var`);
          continue;
        }
        for (const declaration of statement.declarationList.declarations) {
          const value = declaration.initializer;
          if (value === undefined) continue;
          // A list or an object typed read-only: the type check refuses a write to it.
          if (declaration.type !== undefined && /^(?:readonly\b|Readonly(?:Array)?<)/.test(declaration.type.getText()) && !ts.isNewExpression(value)) continue;
          if (ts.isNewExpression(value)) found.push(`${line(declaration)} a value made by new`);
          else if ((ts.isArrayLiteralExpression(value) || ts.isObjectLiteralExpression(value)) && !fixed(value)) found.push(`${line(declaration)} a list or an object that is not frozen`);
          else if (ts.isCallExpression(value) && !fixed(value)) found.push(`${line(declaration)} a value made by a call`);
          else if (!fixed(value) && !ts.isArrayLiteralExpression(value) && !ts.isObjectLiteralExpression(value)) found.push(`${line(declaration)} a value that may change`);
        }
        continue;
      }
      found.push(`${line(statement)} a statement that runs as the module loads`);
    }
    return found;
  }

  it('the copy is of the modules the built file names', () => {
    const copied = [...new Set([...read('editor/react.js').matchAll(/\bsrc\/picker\/[\w/.-]+\.tsx?\b/g)].map((match) => match[0]))].sort();
    expect(copied).toEqual(['src/picker/canvas/colour.ts', 'src/picker/canvas/gestures.ts', 'src/picker/canvas/lod.ts', 'src/picker/canvas/marks.ts', 'src/picker/canvas/model.ts', 'src/picker/canvas/renderer.ts', 'src/picker/canvas/seat-index.ts', 'src/picker/canvas/viewport.ts', 'src/picker/theme.ts']);
  });

  it('keeps no state of its own: a page with a picker and the editor runs two copies of these modules, which must not hold two of anything', () => {
    const copied = [...new Set([...read('editor/react.js').matchAll(/\bsrc\/picker\/[\w/.-]+\.tsx?\b/g)].map((match) => match[0]))];
    expect(copied.length).toBeGreaterThan(0);
    expect(copied.flatMap(stateOf)).toEqual([]);
  });

  it('finds the state it is to refuse', () => {
    const folder = mkdtempSync(join(tmpdir(), 'state-'));
    try {
      const path = relative(ROOT, join(folder, 'held.ts'));
      writeFileSync(join(folder, 'held.ts'), ['let count = 0;', 'const cache = new Map<string, number>();', 'const list = [1, 2];', 'const frozen = Object.freeze([1, 2]);', 'const fixedList = [1, 2] as const;', 'const typed: readonly number[] = [1, 2];', 'const twice = (n: number): number => n * 2;', 'console.log(count);', 'export class Store { static last = 0; }', 'export const made = ((): Map<string, number> => new Map())();', 'const kept = memo(twice);', 'const sealed = Object.freeze({ a: 1 });'].join('\n'));
      expect(stateOf(path).map((found) => found.replace(/^[^:]*:/, ''))).toEqual(['1 a let or a var', '2 a value made by new', '3 a list or an object that is not frozen', '8 a statement that runs as the module loads', '9 a static field', '10 a value made by a call', '11 a value made by a call']);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});
