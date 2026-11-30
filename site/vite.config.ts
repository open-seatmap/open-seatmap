// The site: the pages that show the picker on the mock seating service, and
// the page of its benchmark.
// It is a workspace of its own and no part of the package. Its pages import
// the package by its published names, which point here at what
// `npm run build` wrote, so the pages run the built code a host would run:
// build the package first.
//
// The picker's styles are `dist/picker.css` as it is, served and written at
// `picker.css` and loaded by a `<link>` of each page, as a host loads them:
// nothing injects a style.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));
const STYLES = here('../dist/picker.css');

const pickerStyles = (): Plugin => ({
  name: 'picker-styles',
  configureServer(server) {
    server.middlewares.use('/picker.css', (_request, response) => {
      response.setHeader('Content-Type', 'text/css; charset=utf-8');
      response.end(readFileSync(STYLES));
    });
  },
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: 'picker.css', source: readFileSync(STYLES, 'utf8') });
  },
});

export default defineConfig({
  root: here('.'),
  // Every address the pages hold is relative, so the built site can be served from any folder.
  base: './',
  plugins: [pickerStyles()],
  resolve: {
    alias: {
      'open-seatmap/picker': here('../dist/picker.js'),
      'open-seatmap/mock': here('../dist/mock.js'),
      'open-seatmap/react': here('../dist/react/index.js'),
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
      },
    },
  },
  // The samples of the format and the built package are outside the site's folder.
  server: { fs: { allow: [here('..')] } },
  preview: { host: '127.0.0.1', port: 4173, strictPort: true },
});
