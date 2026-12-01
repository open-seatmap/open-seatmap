#!/usr/bin/env node
// The screenshots of the README: the picker's map and its list, on the sample
// arena of 30,000 seats, taken from the built site in Chromium, so that they
// can be made again whenever the picker changes.
//
//   node scripts/screenshots.mjs [--out docs/screenshots]
//
// Build the package and the site first (`npm run build && npm run site:build`).
// The script serves `site/dist` on 127.0.0.1 itself, takes each picture of the
// picker's own box at a fixed size, and stops the server and the browser when
// it ends. It exits 1 where a picture is larger than `MOST_BYTES`, so that the
// repository does not grow by a large file unseen.

import { createReadStream, existsSync, mkdirSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const SITE = join(ROOT, 'site', 'dist');
/** The largest a picture may be, in bytes. */
export const MOST_BYTES = 200 * 1024;
/** The window the pictures are taken in, in CSS pixels, at one device pixel to each. */
const VIEWPORT = { width: 720, height: 760 };
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json' };

/** The pictures: a name, the page, and what to do before it is taken. */
const SHOTS = [
  { name: 'map', path: '/demo/?view=map', ready: async () => undefined },
  {
    name: 'list',
    path: '/demo/?view=list',
    // Section 101 open, its first rows in sight.
    ready: async (page, picker) => {
      await picker.locator('button[data-place="S101"]').click();
      await picker.locator('button[data-seat="S101-R1-1"]').waitFor();
    },
  },
];

function parseArguments(argv) {
  let out = join(ROOT, 'docs', 'screenshots');
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--out' && argv[index + 1] !== undefined) out = resolve(argv[(index += 1)]);
    else throw new Error(`unknown option ${argv[index]}\nusage: node scripts/screenshots.mjs [--out <folder>]`);
  }
  return { out };
}

/** Serves the built site on 127.0.0.1, on a port the system gives. */
function serve() {
  if (!existsSync(join(SITE, 'demo', 'index.html'))) throw new Error(`${join(SITE, 'demo', 'index.html')} is not there: run npm run build && npm run site:build first`);
  const server = createServer((request, response) => {
    const path = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
    let file = resolve(join(SITE, path));
    if (file !== SITE && !file.startsWith(SITE + sep)) file = '';
    else if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (file === '' || !existsSync(file) || !statSync(file).isFile()) {
      response.writeHead(404).end('not found');
      return;
    }
    response.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' });
    createReadStream(file).pipe(response);
  });
  return new Promise((done, failed) => {
    server.once('error', failed);
    server.listen(0, '127.0.0.1', () => done({ origin: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((closed) => server.close(() => closed())) }));
  });
}

async function main() {
  const { out } = parseArguments(process.argv.slice(2));
  mkdirSync(out, { recursive: true });
  const server = await serve();
  const { chromium } = await import('@playwright/test');
  const browser = await chromium.launch();
  let code = 0;
  try {
    const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: 1, reducedMotion: 'reduce' });
    for (const shot of SHOTS) {
      await page.goto(`${server.origin}${shot.path}`);
      const picker = page.locator('#picker');
      // Settled: the store's first look for the buyer's hold is done, which the cart says by being empty.
      await picker.getByText('You have not chosen a seat yet.', { exact: true }).waitFor({ timeout: 30_000 });
      await shot.ready(page, picker);
      // Two frames, so that what was drawn last is on the screen.
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(undefined)))));
      const file = join(out, `${shot.name}.png`);
      // The picker's box from its top, as much of it as the window holds: the list is far longer than a screen.
      await picker.evaluate((element) => element.scrollIntoView({ block: 'start' }));
      const box = await picker.boundingBox();
      if (box === null) throw new Error(`the picker of ${shot.path} is not shown`);
      await page.screenshot({ path: file, animations: 'disabled', caret: 'hide', clip: { x: box.x, y: box.y, width: box.width, height: Math.min(box.height, VIEWPORT.height - box.y) } });
      const bytes = statSync(file).size;
      console.log(`${file}: ${bytes} bytes`);
      if (bytes > MOST_BYTES) {
        console.error(`screenshots: ${file} is ${bytes} bytes, more than ${MOST_BYTES}`);
        code = 1;
      }
    }
  } finally {
    await browser.close();
    await server.close();
  }
  return code;
}

process.exitCode = await main();
