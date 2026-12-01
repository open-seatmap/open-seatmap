import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import js from '@eslint/js';
import { defineConfig, includeIgnoreFile } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

// The lint reads what git tracks: it leaves out whatever `.gitignore` and the
// clone's own exclude file leave out.
const ignoreFiles = ['.gitignore', '.git/info/exclude']
  .map((file) => fileURLToPath(new URL(file, import.meta.url)))
  .filter((file) => existsSync(file));

// The built code runs in browsers that lack these, and a strict content
// security policy refuses code made from text.
const tooNew = 'is newer than the oldest browser this package supports.';
const fromText = 'runs code made from text, which a strict content security policy refuses.';
const hosts = ['window', 'globalThis', 'self'];

export default defineConfig(
  ignoreFiles.map((file) => includeIgnoreFile(file)),
  // Written by `scripts/build-schema.mjs`. That script refuses to write code
  // that imports, requires or makes code from text, and a test holds the file
  // to it.
  { ignores: ['src/format/schema.generated.js'] },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
    },
    rules: {
      'no-implied-eval': 'error',
      'no-restricted-properties': [
        'error',
        { property: 'isWellFormed', message: `isWellFormed ${tooNew}` },
        { property: 'findLast', message: `findLast ${tooNew}` },
        { property: 'findLastIndex', message: `findLastIndex ${tooNew}` },
        ...hosts.map((object) => ({ object, property: 'OffscreenCanvas', message: `OffscreenCanvas ${tooNew}` })),
        ...hosts.map((object) => ({ object, property: 'eval', message: `eval ${fromText}` })),
        ...hosts.map((object) => ({ object, property: 'Function', message: `The Function constructor ${fromText}` })),
      ],
      'no-restricted-globals': [
        'error',
        { name: 'OffscreenCanvas', message: `OffscreenCanvas ${tooNew}` },
        { name: 'eval', message: `eval ${fromText}` },
        { name: 'Function', message: `The Function constructor ${fromText}` },
      ],
    },
  },
);
