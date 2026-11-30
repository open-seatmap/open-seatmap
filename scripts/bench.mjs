#!/usr/bin/env node
// The benchmark of the map: the page `site/bench/` in a browser, run after
// run, each printed as one line of JSON, and the median of the runs held to
// the budget of `scripts/bench-budget.mjs`.
//
//   node scripts/bench.mjs [--throttle 4] [--runs 3] [--cdp <url>]
//
// Build the package and the site first (`npm run build && npm run site:build`):
// the script serves `site/dist` itself, on 127.0.0.1, and stops the server
// when it ends. Each run is a browser of its own: Chromium as Playwright
// installs it, its processor slowed `--throttle` times (4 by default), with a
// viewport of 412 by 915 CSS pixels at a device pixel ratio of 2.625, a
// mobile one with touch. The page loads the sample arena of 30,000 seats,
// runs its sequence by itself and hands back the frames it recorded, which
// are measured here again: `docs/benchmark.md` says what is measured and how.
//
// `--cdp <url>` drives a browser that is open already, by the Chrome DevTools
// Protocol at that address: a phone's Chrome over USB among them. The page is
// then opened in a new tab of it, at the size of that browser's own screen,
// and the processor is slowed only when `--throttle` says so. The page is
// served on port 4174 for it, which a phone reaches through
// `adb reverse tcp:4174 tcp:4174`.
//
// The exit code is 0 when the median of the runs is within the budget in
// every rule, 1 when it is over in one or when a run could not be made, 2
// when the arguments are wrong. Every line on stdout is a run's JSON; what is
// said to a person goes to stderr.

import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { arch, cpus, loadavg, platform, release, totalmem } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { BUDGET, decide, exitCodeOf, median } from './bench-budget.mjs';
import { measureSizes } from './sizes.mjs';

export { BUDGET, DRAWN_SHARE, FAST_RATIO, FAST_SHARE, ONE_FRAME_SHARE, PHASES, PHASE_MS, STEADY_BAND, STEADY_SHARE, STILL_INTERVALS, decide, exitCodeOf, framesIn, intervalsOf, measuresOf, median, percentile, phaseOf, verdictOf, vsyncOf } from './bench-budget.mjs';

const USAGE = 'usage: node scripts/bench.mjs [--throttle 4] [--runs 3] [--cdp <url>]';
const SITE = fileURLToPath(new URL('../site/dist/', import.meta.url));
/** The page of the scripted profile: a phone's screen in CSS pixels, and its ratio of device pixels. */
export const PROFILE = Object.freeze({ viewport: Object.freeze({ width: 412, height: 915 }), deviceScaleFactor: 2.625 });
/** The port the page is served on for `--cdp`, so that a phone can be pointed at it. */
const CDP_PORT = 4174;
/** The longest a run may take, from opening the page to its answer. */
const RUN_TIMEOUT_MS = 150_000;

/**
 * The reference machine of the profile: the median time, in milliseconds,
 * of the page's workload (`site/bench/workload.ts`) at full speed, in the
 * browser this script starts, on the machine and the day named. The profile
 * of a throttle of 4 is a processor on which that workload takes four times
 * as long. It is recorded again only when the workload changes, or the
 * profile is to stand for another machine.
 */
export const REFERENCE = Object.freeze({
  machine: 'Apple M6 (12 cores), macOS 27.2, Chromium 159.0.8154.6 headless as Playwright 1.65.1 starts it',
  recorded: '2026-11-30',
  workloadMs: 215,
});

/** How far from the profile the workload may take, slowed, as a share of the profile's time, either way. */
export const PROFILE_TOLERANCE = 0.15;

/** How many times the rate is set again when the workload, slowed, is outside the tolerance. */
export const CORRECTIONS = 2;

/** How many times the workload is timed for each measure, after one that is not counted; the median is taken. */
const WORKLOAD_RUNS = 5;

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml' };

class Failure extends Error {}

/**
 * A run's record with the exceptions its page threw: none, and it is as it
 * was; else they are kept (`pageErrors`), and the first is the run's error
 * where it has none of its own. An exception of the page's is a fault of the
 * run, whatever it measured, and fails the bench (`exitCodeOf`).
 */
export function withPageErrors(raw, errors) {
  if (errors.length === 0) return raw;
  return { ...raw, pageErrors: [...errors], error: raw?.error ?? `the page threw: ${errors[0]}` };
}

/**
 * What a browser draws with, from its answer to the Chrome DevTools
 * Protocol's `SystemInfo.getInfo`: the status of the 2D canvas, of
 * rasterisation and of compositing (`unavailable_software` and
 * `disabled_software` where they are done in software, by the processor), and
 * the name of its graphics renderer. `null` for what it does not say.
 */
export function graphicsFrom(info) {
  const status = info?.gpu?.featureStatus ?? {};
  const said = (value) => (typeof value === 'string' ? value : null);
  return { canvas2d: said(status['2d_canvas']), rasterization: said(status.rasterization), compositing: said(status.gpu_compositing), renderer: said(info?.gpu?.auxAttributes?.glRenderer) };
}

/** What `browser` draws with, as it says when it is asked; the error where it does not answer. */
async function graphicsOf(browser) {
  try {
    const session = await browser.newBrowserCDPSession();
    const info = await session.send('SystemInfo.getInfo');
    await session.detach().catch(() => undefined);
    return graphicsFrom(info);
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

/** The rate to slow the browser by for a profile `target` times the reference: `target × referenceMs / hostMs`. */
export function rateFor(target, referenceMs, hostMs) {
  return (target * referenceMs) / hostMs;
}

const two = (value) => Math.round(value * 100) / 100;

/**
 * Sets the profile on a host, with `measure()`, the median time of the
 * workload as the browser runs it now, and `setRate(rate)`, which slows the
 * browser. The profile is a processor `target` times slower than the
 * reference's: the workload taking `target × referenceMs`.
 *
 * The workload is timed at full speed (`hostMs`). A host on which it takes
 * longer than the profile already is refused, and not slowed: "slower than
 * the profile". Else the browser is slowed by `rateFor(target, referenceMs,
 * hostMs)`, and the workload timed again. Where that is within
 * `PROFILE_TOLERANCE` of the profile's time, the profile is set. Where it is
 * not (a browser's throttle gives a little more or less than it is set to,
 * and not the same on every host), the rate is set again, to itself times
 * the profile's time over the time measured, at most `CORRECTIONS` times,
 * and the run is refused when the workload is still outside: "the profile
 * could not be set".
 *
 * With a `target` of 1, the host is measured as it is: not slowed, nothing
 * verified, its time beside the reference's.
 */
export async function calibrate(target, { measure, setRate, referenceMs = REFERENCE.workloadMs }) {
  const hostMs = await measure();
  const targetMs = target * referenceMs;
  const profile = { target, referenceMs, targetMs, hostMs, rates: [], rate: 1, verifiedMs: null, ratio: null, calibrated: false };
  if (target === 1) return { ...profile, ratio: hostMs / referenceMs };
  if (!(hostMs > 0)) return { ...profile, refused: 'the profile could not be set: the workload took no time' };
  if (hostMs > targetMs) {
    return { ...profile, refused: `slower than the profile: the workload took ${two(hostMs)} ms at full speed, more than the profile's ${two(targetMs)} ms, ${target} times the reference's ${referenceMs} ms` };
  }
  let rate = rateFor(target, referenceMs, hostMs);
  for (let set = 0; ; set += 1) {
    await setRate(rate);
    profile.rates.push(rate);
    const verifiedMs = await measure();
    const ratio = verifiedMs / targetMs;
    if (Math.abs(ratio - 1) <= PROFILE_TOLERANCE) return { ...profile, rate, verifiedMs, ratio, calibrated: true };
    if (set === CORRECTIONS) {
      return { ...profile, rate, verifiedMs, ratio, refused: `the profile could not be set: at a rate of ${two(rate)}, the workload took ${two(verifiedMs)} ms, ${two(ratio)} of the profile's ${two(targetMs)} ms` };
    }
    rate = Math.max(1, rate * (targetMs / verifiedMs));
  }
}

/** A run's record with the refusal of its profile, where it was refused. */
function withProfile(raw, profile) {
  return typeof profile?.refused === 'string' ? { ...raw, profileRefused: profile.refused } : raw;
}

/** The options of the command line. */
export function parseArguments(argv) {
  const options = { throttle: undefined, runs: 3, cdp: undefined };
  for (let index = 0; index < argv.length; index += 1) {
    const name = argv[index];
    const value = argv[index + 1];
    if (name !== '--throttle' && name !== '--runs' && name !== '--cdp') throw new Failure(`unknown option ${name}\n${USAGE}`);
    if (value === undefined || value === '') throw new Failure(`${name} needs a value\n${USAGE}`);
    index += 1;
    if (name === '--cdp') {
      options.cdp = value;
      continue;
    }
    const number = Number(value);
    if (name === '--runs' && !(Number.isInteger(number) && number >= 1)) throw new Failure(`--runs is a whole number from 1 up\n${USAGE}`);
    if (name === '--throttle' && !(Number.isFinite(number) && number >= 1)) throw new Failure(`--throttle is a number from 1 up\n${USAGE}`);
    options[name.slice(2)] = number;
  }
  // A browser of this machine is slowed to stand for a phone; a phone is not.
  options.throttle ??= options.cdp === undefined ? 4 : 1;
  return options;
}

/** Serves the built site on 127.0.0.1: a file of `site/dist`, or `index.html` of a folder. */
function serve(port) {
  if (!existsSync(join(SITE, 'bench', 'index.html'))) throw new Failure(`${join(SITE, 'bench', 'index.html')} is not there: run npm run build && npm run site:build first`);
  const root = resolve(SITE);
  const server = createServer((request, response) => {
    const path = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
    let file = resolve(join(root, path));
    if (file !== root && !file.startsWith(root + sep)) file = '';
    else if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (file === '' || !existsSync(file) || !statSync(file).isFile()) {
      response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('not found');
      return;
    }
    response.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
    createReadStream(file).pipe(response);
  });
  return new Promise((resolveServer, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const address = server.address();
      resolveServer({ origin: `http://127.0.0.1:${address.port}`, close: () => new Promise((done) => server.close(() => done())) });
    });
  });
}

/** `promise`, or a rejection after `ms`. */
function within(ms, promise, what) {
  let timer;
  const late = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} took more than ${ms / 1000} s`)), ms);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/**
 * One run: a browser, the page, its answer, and the exceptions the page
 * threw (`errors`). A run that fails answers its error, which counts as over
 * the budget.
 */
async function runOnce(origin, options) {
  const { chromium } = await import('@playwright/test');
  let browser;
  let page;
  const answer = { raw: undefined, errors: [], browser: undefined, graphics: undefined, profile: undefined };
  try {
    if (options.cdp === undefined) {
      // Precise heap figures, and `gc()` for the page to read the heap after a collection.
      browser = await chromium.launch({ args: ['--enable-precise-memory-info', '--js-flags=--expose-gc'] });
      const context = await browser.newContext({ viewport: PROFILE.viewport, deviceScaleFactor: PROFILE.deviceScaleFactor, isMobile: true, hasTouch: true });
      page = await context.newPage();
    } else {
      browser = await chromium.connectOverCDP(options.cdp);
      const context = browser.contexts()[0] ?? (await browser.newContext());
      page = await context.newPage();
    }
    answer.browser = browser.version();
    answer.graphics = await graphicsOf(browser);
    page.on('pageerror', (error) => answer.errors.push(error.message));
    // The page in its calibrating state first, where the workload is timed and the profile set: the benchmark follows
    // in the same page of the same origin, which the browser keeps slowed.
    await page.goto(`${origin}/bench/?calibrate`, { waitUntil: 'load', timeout: RUN_TIMEOUT_MS });
    const session = await page.context().newCDPSession(page);
    answer.profile = await calibrate(options.throttle, {
      measure: async () => median(await page.evaluate((runs) => window.__benchWorkload(runs), WORKLOAD_RUNS)),
      setRate: (rate) => session.send('Emulation.setCPUThrottlingRate', { rate }),
    });
    if (answer.profile.refused !== undefined) {
      // No benchmark on a profile that could not be set: the run is refused (`withProfile`).
      answer.raw = {};
      return answer;
    }
    await page.goto(`${origin}/bench/`, { waitUntil: 'load', timeout: RUN_TIMEOUT_MS });
    const raw = await within(
      RUN_TIMEOUT_MS,
      page.evaluate(() => window.__benchDone),
      'the page',
    );
    answer.raw = typeof raw === 'object' && raw !== null ? raw : { error: 'the page made no result: it has no window.__benchDone' };
  } catch (error) {
    answer.raw = { error: error instanceof Error ? error.message : String(error) };
  } finally {
    await page?.close().catch(() => undefined);
    // A browser of its own is ended; one that was open already is only let go.
    await browser?.close().catch(() => undefined);
  }
  return answer;
}

/** What this machine is, for the record. */
function machine() {
  const processors = cpus();
  return { platform: `${platform()} ${release()} ${arch()}`, cpu: processors[0]?.model ?? 'unknown', cores: processors.length, memoryGiB: Math.round(totalmem() / 2 ** 30), node: process.versions.node };
}

const round = (value, places = 1) => (Number.isFinite(value) ? Math.round(value * 10 ** places) / 10 ** places : value === Infinity ? 'over' : null);

/** The profile of a run on its line: the reference, the host's time, the rates set, and the time and ratio verified. */
function profileLine(profile) {
  if (profile === undefined) return null;
  if (profile.target === undefined) return profile;
  return {
    target: profile.target,
    referenceMs: profile.referenceMs,
    reference: REFERENCE.recorded,
    hostMs: round(profile.hostMs),
    rates: profile.rates.map((rate) => round(rate, 3)),
    rate: round(profile.rate, 3),
    verifiedMs: profile.verifiedMs === null ? null : round(profile.verifiedMs),
    ratio: profile.ratio === null ? null : round(profile.ratio, 3),
    calibrated: profile.calibrated,
    ...(profile.refused === undefined ? {} : { refused: profile.refused }),
  };
}

/** The JSON line of a run: its measures, its phases without their frames, what it recorded beside them, and the record. */
function lineOf(index, options, answer, raw, measures, verdict, sizes, before, after, seconds) {
  const phases = {};
  for (const [name, phase] of Object.entries(measures.phases)) {
    phases[name] = { frames: phase.frames, draws: phase.draws, lastedMs: round(phase.lastedMs), p95Frames: round(phase.p95Frames), slowShare: round(phase.slowShare, 3), oneFrame: phase.oneFrame, fast: phase.fast, medianMs: round(phase.medianMs), p95Ms: round(phase.p95Ms), worstMs: round(phase.worstMs) };
  }
  const ruled = {};
  for (const rule of Object.keys(BUDGET)) ruled[rule] = round(measures[rule], rule.endsWith('Share') ? 3 : 1);
  return {
    run: index + 1,
    of: options.runs,
    throttle: options.throttle,
    profile: profileLine(answer.profile),
    browser: answer.browser ?? null,
    graphics: answer.graphics ?? null,
    cdp: options.cdp !== undefined,
    device: raw.device ?? null,
    measures: ruled,
    vsyncMs: round(measures.vsyncMs, 2),
    still: { intervals: measures.still.intervals, steady: measures.still.steady, minMs: round(measures.still.minMs), maxMs: round(measures.still.maxMs) },
    withinBudget: verdict.pass,
    over: verdict.failures,
    refused: measures.refused,
    problems: measures.problems,
    pageErrors: raw.pageErrors ?? [],
    phases,
    load: raw.load ?? null,
    tap: raw.tap ?? null,
    unbudgeted: raw.unbudgeted ?? null,
    sizes: { picker: sizes.picker, listOnly: { bytes: sizes.listOnly.bytes, gzip: sizes.listOnly.gzip }, entries: sizes.entries },
    machine: machine(),
    loadAverage: { before: before.map((value) => round(value, 2)), after: after.map((value) => round(value, 2)) },
    seconds: round(seconds),
  };
}

/**
 * The command: the runs, a line of JSON for each (`print`), the medians and
 * the verdict in words (`say`), and the exit code (`exitCodeOf`). Each run is
 * `runOne(origin, options)`, the browser's by default; what serves the site
 * and measures the build can be handed in too, so that the verdict is tested
 * without a browser.
 *
 * @throws {Failure} for wrong arguments, a site not built, or a build older than its sources.
 */
export async function main(argv, { runOne = runOnce, measure = measureSizes, serveSite = serve, print = (line) => console.log(line), say = (text) => console.error(text) } = {}) {
  const options = parseArguments(argv);
  let sizes;
  try {
    sizes = await measure();
  } catch (error) {
    // No build, or one older than its sources: what is measured would not be the code.
    throw new Failure(error instanceof Error ? error.message : String(error));
  }
  const server = await serveSite(options.cdp === undefined ? 0 : CDP_PORT);
  const raws = [];
  try {
    if (options.cdp !== undefined) say(`bench: the page is served at ${server.origin}/bench/ (on a phone: adb reverse tcp:${CDP_PORT} tcp:${CDP_PORT})`);
    for (let index = 0; index < options.runs; index += 1) {
      const before = loadavg();
      const started = Date.now();
      const answer = await runOne(server.origin, options);
      const raw = withProfile(withPageErrors(answer.raw ?? { error: 'the run gave no answer' }, answer.errors ?? []), answer.profile);
      const {
        runs: [measures],
        verdict,
      } = decide([raw]);
      raws.push(raw);
      print(JSON.stringify(lineOf(index, options, answer, raw, measures, verdict, sizes, before, loadavg(), (Date.now() - started) / 1000)));
    }
  } finally {
    await server.close();
  }
  const { median: medians, verdict, refused } = decide(raws);
  const said = Object.keys(BUDGET).map((rule) => `${rule} ${round(medians[rule], rule.endsWith('Share') ? 3 : 1)} (at most ${BUDGET[rule]})`);
  say(`bench: the median of ${raws.length} run${raws.length === 1 ? '' : 's'} at a throttle of ${options.throttle}: ${said.join(', ')}`);
  const threw = raws.flatMap((raw, index) => (raw.pageErrors !== undefined ? [`run ${index + 1}: ${raw.pageErrors[0]}`] : []));
  if (threw.length > 0) say(`bench: the page threw, ${threw.join('; ')}`);
  for (const { run, reasons } of refused) say(`bench: run ${run} is not a valid measurement: ${reasons.join('; ')}`);
  say(verdict.pass ? 'bench: within the budget' : `bench: over the budget in ${verdict.failures.join(', ')}`);
  return exitCodeOf(raws);
}

const invoked = process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (invoked) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    if (!(error instanceof Failure)) throw error;
    console.error(`bench: ${error.message}`);
    process.exitCode = 2;
  }
}
