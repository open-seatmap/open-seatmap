// The 3D view's entry as `npm run build` wrote it in `dist/`: build first.
// three is a peer dependency of this entry alone and the picker is an entry
// of its own, so the built file imports both and carries the code of
// neither, and it is held to its own size budget, gzipped.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';
import { SIZE_BUDGET, gzipSize } from './sizes.mjs';

const DIST = fileURLToPath(new URL('../dist/', import.meta.url));

test('dist/venue3d/index.js imports three and ../picker.js and bundles neither', () => {
  const code = readFileSync(join(DIST, 'venue3d/index.js'), 'utf8');
  assert.match(code, /from\s*["']three["']/);
  assert.match(code, /from\s*["']\.\.\/picker\.js["']/);
  assert.doesNotMatch(code, /isWebGLRenderer\s*=\s*!0|isWebGLRenderer\s*=\s*true/);
  assert.doesNotMatch(code, /createPickerStore\s*\(/);
});

test('package.json exports ./venue3d, and three is an optional peer dependency, which the tests run at 0.186.1', () => {
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.deepEqual(manifest.exports['./venue3d'], { types: './dist/venue3d/index.d.ts', default: './dist/venue3d/index.js' });
  assert.equal(manifest.peerDependencies.three, '>=0.186.0 <0.190.0');
  assert.deepEqual(manifest.peerDependenciesMeta.three, { optional: true });
  assert.equal(manifest.devDependencies.three, '0.186.1');
  assert.equal(manifest.devDependencies['@types/three'], '0.186.0');
});

test('dist/venue3d/index.js is at most 25,600 bytes gzipped', () => {
  assert.equal(SIZE_BUDGET.venue3dGzip, 25_600);
  const size = gzipSize(readFileSync(join(DIST, 'venue3d/index.js')));
  assert.ok(size <= SIZE_BUDGET.venue3dGzip, `dist/venue3d/index.js is ${size} bytes gzipped, at most ${SIZE_BUDGET.venue3dGzip}`);
});
