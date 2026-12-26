// The site: the pages that show the picker on the mock seating service, its
// 3D view of the venue, a chart shown with no server, the page of its
// benchmark, and the chart editor.
// It is a workspace of its own and no part of the package. Its pages import
// the package by its published names, which point here at what
// `npm run build` wrote, so the pages run the built code a host would run:
// build the package first.
//
// The styles of the picker and of the editor are `dist/picker.css` and
// `dist/editor.css` as they are, served and written at `picker.css` and
// `editor.css` and loaded by a `<link>` of each page, as a host loads them:
// nothing injects a style.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));
const STYLES = ['picker.css', 'editor.css'];
// The schema of the format, served at the address that is its `$id` once the site is published at the folder the `$id`
// names: the file of `spec/v1/` as it is, byte for byte.
const SCHEMA = 'spec/v1/chart.schema.json';

const packageStyles = (): Plugin => ({
  name: 'package-styles',
  configureServer(server) {
    for (const name of STYLES) {
      server.middlewares.use(`/${name}`, (_request, response) => {
        response.setHeader('Content-Type', 'text/css; charset=utf-8');
        response.end(readFileSync(here(`../dist/${name}`)));
      });
    }
    server.middlewares.use(`/${SCHEMA}`, (_request, response) => {
      response.setHeader('Content-Type', 'application/json');
      response.end(readFileSync(here(`../${SCHEMA}`)));
    });
  },
  generateBundle() {
    for (const name of STYLES) this.emitFile({ type: 'asset', fileName: name, source: readFileSync(here(`../dist/${name}`), 'utf8') });
    this.emitFile({ type: 'asset', fileName: SCHEMA, source: readFileSync(here(`../${SCHEMA}`)) });
  },
});

export default defineConfig({
  root: here('.'),
  // Every address the pages hold is relative, so the built site can be served from any folder.
  base: './',
  // Pages of their own, and no page in the place of one that is not there: an address of no page answers 404.
  appType: 'mpa',
  plugins: [packageStyles()],
  resolve: {
    alias: {
      'open-seatmap/picker': here('../dist/picker.js'),
      'open-seatmap/mock': here('../dist/mock.js'),
      'open-seatmap/react': here('../dist/react/index.js'),
      'open-seatmap/venue3d': here('../dist/venue3d/index.js'),
      // Before the model's: an alias of a name also takes the names under it.
      'open-seatmap/editor/react': here('../dist/editor/react.js'),
      'open-seatmap/editor': here('../dist/editor.js'),
    },
  },
  build: {
    outDir: here('dist'),
    emptyOutDir: true,
    rolldownOptions: {
      input: {
        index: here('index.html'),
        demo: here('demo/index.html'),
        embed: here('embed/index.html'),
        two: here('two/index.html'),
        react: here('react/index.html'),
        bench: here('bench/index.html'),
        benchCalibrate: here('bench/calibrate/index.html'),
        editor: here('editor/index.html'),
        view: here('view/index.html'),
        venue3d: here('venue3d/index.html'),
      },
    },
  },
  // The samples of the format and the built package are outside the site's folder.
  server: { fs: { allow: [here('..')] } },
  preview: { host: '127.0.0.1', port: 4173, strictPort: true },
});
