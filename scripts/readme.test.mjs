// The README's example is code a stranger pastes first. It is type-checked
// here as it is written, with the repository's own compiler and its strict
// settings, the way a TypeScript host builds it: Vite's types for the
// stylesheet it imports (as Vite's TypeScript template has them), and the
// package's names read from the sources. Only the two functions it leaves to
// the page, `showCart` and `goToPayment`, are declared beside it.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
/** Where the example is put, as a file of a host at the root of the repository: it exists only in this compiler's memory. */
const EXAMPLE = `${ROOT}readme-example.ts`;
const PAGE = 'declare function showCart(seats: readonly { seatId: string }[]): void;\ndeclare function goToPayment(holdId: string): void;\n';

/** The code of the README under "A picker on a page, on the mock". */
function example() {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const start = readme.indexOf('\n## A picker on a page, on the mock\n');
  const block = /```ts\n([\s\S]*?)```/.exec(readme.slice(start));
  if (start === -1 || block === null) throw new Error('README.md has no example under "A picker on a page, on the mock"');
  return block[1];
}

/** The problems the compiler finds in `code`, with the settings of tsconfig.json and the types a Vite host has. */
function problemsOf(code) {
  const config = ts.readConfigFile(`${ROOT}tsconfig.json`, ts.sys.readFile);
  const { options } = ts.parseJsonConfigFileContent(config.config, ts.sys, ROOT);
  const paths = { ...options.paths, 'open-seatmap/spec/v1/*': ['./spec/v1/*'] };
  const settings = { ...options, paths, types: ['vite/client'], noEmit: true };
  const host = ts.createCompilerHost(settings);
  const text = `${PAGE}${code}`;
  const { fileExists, readFile, getSourceFile } = host;
  host.fileExists = (name) => name === EXAMPLE || fileExists.call(host, name);
  host.readFile = (name) => (name === EXAMPLE ? text : readFile.call(host, name));
  host.getSourceFile = (name, language, ...rest) => (name === EXAMPLE ? ts.createSourceFile(name, text, language) : getSourceFile.call(host, name, language, ...rest));
  const program = ts.createProgram([EXAMPLE], settings, host);
  return ts
    .getPreEmitDiagnostics(program)
    .filter((problem) => problem.file?.fileName === EXAMPLE || problem.file === undefined)
    .map((problem) => {
      const where = problem.file === undefined || problem.start === undefined ? '' : `line ${problem.file.getLineAndCharacterOfPosition(problem.start).line + 1 - 2}: `;
      return `${where}TS${problem.code} ${ts.flattenDiagnosticMessageText(problem.messageText, ' ')}`;
    });
}

it("the README's example type-checks as it is written, under the repository's strict settings", () => {
  const code = example();
  expect(code.split('\n').filter((line) => line.trim() !== '').length).toBeLessThanOrEqual(22);
  expect(problemsOf(code)).toEqual([]);
});

it('the check finds a fault in the example: a seat id given where a hold id is wanted', () => {
  const broken = example().replace('goToPayment(hold.holdId)', 'goToPayment(hold.seats)');
  expect(broken).not.toBe(example());
  expect(problemsOf(broken).some((problem) => problem.includes('TS2345'))).toBe(true);
});
