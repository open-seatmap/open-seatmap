#!/usr/bin/env node
// The benchmark of the map: the page `site/bench/` in a browser, launch after
// launch, each printed as one line of JSON, and the median of the runs judged
// held to the budget of `scripts/bench-budget.mjs`.
//
//   node scripts/bench.mjs [--throttle 4] [--runs 3] [--cdp <url>]
//
// Build the package and the site first (`npm run build && npm run site:build`):
// the script serves `site/dist` itself, on 127.0.0.1, and stops the server
// when it ends. Each launch is a browser of its own: Chromium as Playwright
// installs it, its processor slowed to the profile, `--throttle` times slower
// than the reference machine's (4 by default), with a viewport of 412 by 915
// CSS pixels at a device pixel ratio of 2.625, a mobile one with touch. The
// page loads the sample arena of 30,000 seats, runs its sequence by itself
// and hands back the frames it recorded, which are measured here again:
// `docs/benchmark.md` says what is measured and how.
//
// A launch that is no measurement (its profile could not be set, its host is
// slower than the profile, its vsync cannot be trusted) is refused, and
// another is made in its place, until `--runs` runs are judged or
// `EXTRA_LAUNCHES` more launches than that have been made. A launch whose
// page threw an exception, whether the page's own handler of its sequence
// caught it or not, or whose sequence did not finish (`UNFINISHED`), is not
// judged either, and another is made in its place.
//
// `--cdp <url>` drives a browser that is open already, by the Chrome DevTools
// Protocol at that address: a phone's Chrome over USB among them. The page is
// then opened in a new tab of it, at the size of that browser's own screen,
// and the processor is slowed only when `--throttle` says so. The page is
// served on port 4174 for it, which a phone reaches through
// `adb reverse tcp:4174 tcp:4174`.
//
// The exit code is 0 when the median of the runs judged is within the budget
// in every rule; 1 when it is over in one, when the page threw an exception
// in any launch, caught by its own handler or not, or when the sequence of
// any launch did not finish (a run that could not be made among them), the
// last two ahead of the rest, or when SIGTERM or SIGHUP stopped it, after
// which no launch is made; 2 when fewer runs than `--runs` were judged in
// the launches allowed, which is no verdict and fails as surely as 1 does,
// or when the arguments are wrong or the build is not there. Every line on
// stdout is a launch's JSON; what is said to a person goes to stderr.

import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { arch, cpus, loadavg, platform, release, totalmem } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { BUDGET, decide, exitCodeOf, measuresOf, median, verdictOf } from './bench-budget.mjs';
import { measureSizes } from './sizes.mjs';

export { BUDGET, DRAWN_SHARE, FAST_RATIO, FAST_SHARE, HEADLESS_VSYNC_MS, ONE_FRAME_SHARE, PHASES, PHASE_MS, STEADY_BAND, STEADY_SHARE, STILL_INTERVALS, decide, exitCodeOf, framesIn, intervalsOf, measuresOf, median, percentile, phaseOf, verdictOf, vsyncOf } from './bench-budget.mjs';

const USAGE = 'usage: node scripts/bench.mjs [--throttle 4] [--runs 3] [--cdp <url>]';
const SITE = fileURLToPath(new URL('../site/dist/', import.meta.url));
/** The page of the scripted profile: a phone's screen in CSS pixels, and its ratio of device pixels. */
export const PROFILE = Object.freeze({ viewport: Object.freeze({ width: 412, height: 915 }), deviceScaleFactor: 2.625 });
/** The port the page is served on for `--cdp`, so that a phone can be pointed at it. */
const CDP_PORT = 4174;
/** The longest a run may take, from opening the page to its answer. */
const RUN_TIMEOUT_MS = 150_000;
/**
 * The longest one timing of the workload may take: its runs together, at the
 * rate set, about ten times what they take under the profile. A timing that
 * takes longer reads `timeout`, in the calibration and after the sequence.
 */
export const WORKLOAD_TIMEOUT_MS = 60_000;

/**
 * Why a launch's sequence did not finish, as its line says (`unfinished`):
 *   `timeout`    the page gave no answer within `RUN_TIMEOUT_MS`: a map
 *                that never drew, say, or a page whose `show()` threw before
 *                it handed its answer; or a timing of the workload took more
 *                than `WORKLOAD_TIMEOUT_MS`, in the calibration or after the
 *                sequence;
 *   `crashed`    the page crashed;
 *   `closed`     the page, its context or its browser closed;
 *   `no-result`  the page answered with no record (no `window.__benchDone`);
 *   `failed`     the launch failed otherwise before the answer: the browser
 *                did not start, a page did not load, the profile's timing
 *                threw.
 * Such a launch is never judged, another is made in its place, and the bench
 * exits 1 (`exitCodeOf`): a hang or a crash is a fault the map can cause, and
 * the median is there to absorb noise, not faults.
 */
export const UNFINISHED = Object.freeze(['timeout', 'crashed', 'closed', 'no-result', 'failed']);

/**
 * The reference machine of the profile: the median time, in milliseconds,
 * of the page's workload (`site/bench/workload.ts`) at full speed, in the
 * browser this script starts (its version, `browser`), on the machine and the
 * day named, at the load average named, which the machine's other work kept
 * it at. The profile of a throttle of 4 is a processor on which that workload
 * takes four times as long. `workloadSha256` is the hash of the workload's
 * file the time was taken with, and a test holds the file to it: a change to
 * the workload is a new reference. It is recorded again then, or when the
 * profile is to stand for another machine (`docs/benchmark.md` says how).
 */
export const REFERENCE = Object.freeze({
  machine: 'Apple M6 (12 cores), macOS 27.2, Chromium 159.0.8154.6 headless as Playwright 1.65.1 starts it',
  browser: '159.0.8154.6',
  recorded: '2026-11-30',
  loadAverage: Object.freeze([7.6, 10.1]),
  workloadMs: 215,
  workloadSha256: '1fea6a889e74eae8657c74218d5b651490355e82f236a673cda02dc6d7a5805f',
});

/** How far from the profile the workload may take, slowed, as a share of the profile's time, either way. */
export const PROFILE_TOLERANCE = 0.15;

/** How many times the rate is set again when the workload, slowed, is outside the tolerance. */
export const CORRECTIONS = 2;

/** The most a correction changes the rate by: to at most this times it, and to at least it over this. */
export const CORRECTION_STEP = 1.5;

/** How many times a launch whose profile could not be set has it set again, the host timed again, in the same browser. */
export const RECALIBRATIONS = 2;

/** How many launches may be made beyond the runs asked for, in the place of launches refused. */
export const EXTRA_LAUNCHES = 2;

/**
 * The page where the workload is timed, and the page of the benchmark, on the
 * same origin. The first imports the workload and nothing else, so that no
 * code of the map's runs where the profile is set.
 */
export const CALIBRATE_PATH = '/bench/calibrate/';
const BENCH_PATH = '/bench/';

/** How many times the workload is timed for each measure, after one that is not counted; the median is taken. */
const WORKLOAD_RUNS = 5;

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml' };

class Failure extends Error {}

/** The page's answer did not come within its time limit (`within`). */
class PageTimeout extends Error {}

/**
 * A run's record with the exceptions the browser reported its page threw:
 * none, and it is as it was; else they are kept (`pageErrors`), after those
 * the page's own handler of its sequence caught and handed in the record,
 * and the first is the run's error where it has none of its own. An
 * exception of the page's, caught or not, is a fault of the run, whatever it
 * measured: the run is not judged, and the bench fails (`exitCodeOf`).
 */
export function withPageErrors(raw, errors) {
  if (errors.length === 0) return raw;
  return { ...raw, pageErrors: [...(raw?.pageErrors ?? []), ...errors], error: raw?.error ?? `the page threw: ${errors[0]}` };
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
 * and not the same on every host), the rate is corrected (`correctedRate`),
 * at most `CORRECTIONS` times, and the run is refused when the workload is
 * still outside: "the profile could not be set". Every rate set and the
 * ratio of each verification to the profile's time are kept (`rates`,
 * `ratios`).
 *
 * With a `target` of 1, the host is measured as it is: not slowed, nothing
 * verified, its time beside the reference's.
 */
export async function calibrate(target, { measure, setRate, referenceMs = REFERENCE.workloadMs }) {
  const hostMs = await measure();
  const targetMs = target * referenceMs;
  const profile = { target, referenceMs, targetMs, hostMs, rates: [], ratios: [], rate: 1, verifiedMs: null, ratio: null, calibrated: false };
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
    profile.ratios.push(ratio);
    if (Math.abs(ratio - 1) <= PROFILE_TOLERANCE) return { ...profile, rate, verifiedMs, ratio, calibrated: true };
    if (set === CORRECTIONS) {
      return { ...profile, rate, verifiedMs, ratio, refused: `the profile could not be set: at a rate of ${two(rate)}, the workload took ${two(verifiedMs)} ms, ${two(ratio)} of the profile's ${two(targetMs)} ms` };
    }
    rate = correctedRate(rate, ratio);
  }
}

/**
 * The rate to set after a verification that came out `ratio` of the
 * profile's time at `rate`: the rate over the ratio, which would give the
 * profile were the throttle's answer in proportion to it, held to within
 * `CORRECTION_STEP` of `rate` either way, so that a noisy verification
 * cannot swing it far; and at least 1, which is no slowing at all (a rate
 * under 1 is no throttle to the browser either).
 */
export function correctedRate(rate, ratio) {
  const wanted = rate / ratio;
  return Math.max(1, Math.min(rate * CORRECTION_STEP, Math.max(rate / CORRECTION_STEP, wanted)));
}

/**
 * The profile of a launch: `calibrate`, and where its profile could not be
 * set (or the host was slower than it), again in the same browser, up to
 * `RECALIBRATIONS` times, each from the host's time at full speed taken again
 * with the rate taken off first. The workload is not the map's code, so the
 * choice of an attempt says nothing of the map's. The last attempt is the
 * profile; every attempt is kept (`attempts`).
 */
export async function calibrateLaunch(target, { measure, setRate, referenceMs }) {
  const attempts = [];
  for (let attempt = 0; attempt <= RECALIBRATIONS; attempt += 1) {
    if (attempt > 0) await setRate(1);
    const profile = await calibrate(target, { measure, setRate, referenceMs });
    attempts.push(profile);
    if (profile.refused === undefined) break;
  }
  return { ...attempts[attempts.length - 1], attempts };
}

/**
 * A launch's record as it is judged: with whether it ran on a device, which
 * the command line says and not the page (`cdp`), and the refusal of its
 * profile, where it was refused (`profileRefused`).
 */
function asLaunched(raw, profile, options) {
  const launched = { ...raw, cdp: options.cdp !== undefined };
  return typeof profile?.refused === 'string' ? { ...launched, profileRefused: profile.refused } : launched;
}

/** The warnings of a launch: a browser other than the one the reference was recorded in, which may make the profile stand for another processor. */
function warningsOf(browser) {
  if (typeof browser !== 'string' || browser === REFERENCE.browser) return [];
  return [`the browser is ${browser}, not ${REFERENCE.browser}, the one the reference was recorded in: its time for the workload may differ by the browser alone, and the profile with it`];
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

/** `promise`, or a rejection after `ms`, a `PageTimeout`. */
function within(ms, promise, what) {
  let timer;
  const late = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new PageTimeout(`${what} took more than ${ms / 1000} s`)), ms);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

const messageOf = (error) => (error instanceof Error ? error.message : String(error));

/**
 * Why a launch that failed with `error` did not finish (`UNFINISHED`): its
 * time limit, else what the page itself was seen to do (`ended`, from the
 * browser's events), else what the error says of a crash or a close, else
 * `failed`.
 */
function unfinishedBy(error, ended) {
  if (error instanceof PageTimeout) return 'timeout';
  if (ended !== undefined) return ended;
  const message = messageOf(error);
  if (/crash/i.test(message)) return 'crashed';
  if (/closed/i.test(message)) return 'closed';
  return 'failed';
}

/**
 * A page of the bench in a browser, for a launch: a browser of its own, or
 * the one at `--cdp`; the exceptions its page throws pushed to `errors`. It
 * answers the browser's version and what it draws with, and:
 *   `workload()`  the median time of the workload, on the calibrating page;
 *   `setRate(r)`  the browser slowed by `r` (1 is not at all);
 *   `bench()`     the benchmark's page, and what it recorded;
 *   `ended()`     `crashed` where the page crashed, `closed` where it or the
 *                 browser closed, the first of them; else nothing;
 *   `close()`     the page closed, and the browser ended, or let go where it
 *                 was open already.
 * The two pages are of one origin, in one tab, which the browser keeps
 * slowed from one to the other.
 */
async function openChromium(origin, options, errors) {
  const { chromium } = await import('@playwright/test');
  const browser =
    options.cdp === undefined
      ? // Precise heap figures, and `gc()` for the page to read the heap after a collection.
        await chromium.launch({ args: ['--enable-precise-memory-info', '--js-flags=--expose-gc'] })
      : await chromium.connectOverCDP(options.cdp);
  let page;
  // How the page ended before the launch closed it, from the browser's events: the first is kept.
  let ended;
  const end = (how) => {
    ended ??= how;
  };
  browser.on('disconnected', () => end('closed'));
  const close = async () => {
    await page?.close().catch(() => undefined);
    await browser.close().catch(() => undefined);
  };
  try {
    const context = options.cdp === undefined ? await browser.newContext({ viewport: PROFILE.viewport, deviceScaleFactor: PROFILE.deviceScaleFactor, isMobile: true, hasTouch: true }) : (browser.contexts()[0] ?? (await browser.newContext()));
    page = await context.newPage();
    const graphics = await graphicsOf(browser);
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('crash', () => end('crashed'));
    page.on('close', () => end('closed'));
    const go = (path) => page.goto(`${origin}${path}`, { waitUntil: 'load', timeout: RUN_TIMEOUT_MS });
    // The calibrating page first, and the protocol's session on it, as the throttle is set there.
    await go(CALIBRATE_PATH);
    let at = CALIBRATE_PATH;
    const session = await page.context().newCDPSession(page);
    return {
      version: browser.version(),
      graphics,
      workload: async () => {
        if (at !== CALIBRATE_PATH) await go((at = CALIBRATE_PATH));
        return median(await page.evaluate((runs) => window.__benchWorkload(runs), WORKLOAD_RUNS));
      },
      setRate: (rate) => session.send('Emulation.setCPUThrottlingRate', { rate }),
      bench: async () => {
        await go((at = BENCH_PATH));
        return page.evaluate(() => window.__benchDone);
      },
      ended: () => ended,
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}

/**
 * One launch, in the page `open` makes (`openChromium` by default): the
 * profile set (`calibrateLaunch`), the benchmark when it was, its answer
 * awaited for at most `pageLimitMs`, each timing of the workload for at most
 * `workloadLimitMs`, and the workload timed again after it,
 * at the rate the run ran at, to see how far the profile drifted while it ran
 * (`after`, recorded and held to nothing). It answers what the page recorded
 * (`raw`), the exceptions the page threw (`errors`), the browser, what it
 * draws with, and the profile. A launch whose sequence did not finish answers
 * its error and why (`unfinished`, one of `UNFINISHED`): it is not judged,
 * and fails the bench.
 */
async function runOnce(origin, options, open = openChromium, pageLimitMs = RUN_TIMEOUT_MS, workloadLimitMs = WORKLOAD_TIMEOUT_MS) {
  const answer = { raw: undefined, errors: [], browser: undefined, graphics: undefined, profile: undefined, after: undefined };
  let opened;
  try {
    opened = await open(origin, options, answer.errors);
    answer.browser = opened.version;
    answer.graphics = opened.graphics;
    answer.profile = await calibrateLaunch(options.throttle, { measure: () => within(workloadLimitMs, opened.workload(), 'the workload'), setRate: (rate) => opened.setRate(rate) });
    if (answer.profile.refused !== undefined) {
      // No benchmark on a profile that could not be set: the launch is refused (`asLaunched`).
      answer.raw = {};
      return answer;
    }
    const raw = await within(pageLimitMs, opened.bench(), 'the page');
    answer.raw = typeof raw === 'object' && raw !== null ? raw : { error: 'the page made no result: it has no window.__benchDone', unfinished: 'no-result' };
    try {
      answer.after = { ms: await within(workloadLimitMs, opened.workload(), 'the workload after the sequence') };
    } catch (error) {
      answer.after = { error: messageOf(error) };
      // A timing that hangs is a launch that did not finish, as a page that hangs is; any other failure of it is recorded.
      if (error instanceof PageTimeout) answer.raw = { ...answer.raw, error: messageOf(error), unfinished: 'timeout' };
    }
  } catch (error) {
    answer.raw = { error: messageOf(error), unfinished: unfinishedBy(error, opened?.ended?.()) };
  } finally {
    await opened?.close();
  }
  return answer;
}

/** What this machine is, for the record. */
function machine() {
  const processors = cpus();
  return { platform: `${platform()} ${release()} ${arch()}`, cpu: processors[0]?.model ?? 'unknown', cores: processors.length, memoryGiB: Math.round(totalmem() / 2 ** 30), node: process.versions.node };
}

const round = (value, places = 1) => (Number.isFinite(value) ? Math.round(value * 10 ** places) / 10 ** places : value === Infinity ? 'over' : null);

/** A calibration attempt on its line: the host's time, every rate set and the ratio of each verification, and why it was refused. */
function attemptLine(attempt) {
  return {
    hostMs: round(attempt.hostMs),
    rates: attempt.rates.map((rate) => round(rate, 3)),
    ratios: attempt.ratios.map((ratio) => round(ratio, 3)),
    ...(attempt.refused === undefined ? {} : { refused: attempt.refused }),
  };
}

/**
 * The profile of a launch on its line: the reference, the host's time, the
 * rates set and the ratio of each verification, the rate it ran at and its
 * ratio, every calibration attempt, and the workload's time and ratio after
 * the sequence (`afterMs`, `afterRatio`: the drift, recorded and not held to
 * anything).
 */
function profileLine(profile, after) {
  if (profile === undefined) return null;
  if (profile.target === undefined) return profile;
  const drift = after === undefined ? {} : typeof after.ms === 'number' ? { afterMs: round(after.ms), afterRatio: round(after.ms / profile.targetMs, 3) } : { afterError: after.error ?? null };
  return {
    target: profile.target,
    referenceMs: profile.referenceMs,
    reference: REFERENCE.recorded,
    referenceBrowser: REFERENCE.browser,
    hostMs: round(profile.hostMs),
    rates: profile.rates.map((rate) => round(rate, 3)),
    ratios: profile.ratios.map((ratio) => round(ratio, 3)),
    rate: round(profile.rate, 3),
    verifiedMs: profile.verifiedMs === null ? null : round(profile.verifiedMs),
    ratio: profile.ratio === null ? null : round(profile.ratio, 3),
    calibrated: profile.calibrated,
    ...(profile.refused === undefined ? {} : { refused: profile.refused }),
    attempts: (profile.attempts ?? [profile]).map(attemptLine),
    ...drift,
  };
}

/** The JSON line of a launch: which it was, its measures, its phases without their frames, what it recorded beside them, and the record. */
function lineOf(count, options, answer, raw, measures, verdict, sizes, before, after, seconds) {
  const phases = {};
  for (const [name, phase] of Object.entries(measures.phases)) {
    phases[name] = { frames: phase.frames, draws: phase.draws, lastedMs: round(phase.lastedMs), p95Frames: round(phase.p95Frames), slowShare: round(phase.slowShare, 3), oneFrame: phase.oneFrame, fast: phase.fast, medianMs: round(phase.medianMs), p95Ms: round(phase.p95Ms), worstMs: round(phase.worstMs) };
  }
  const ruled = {};
  for (const rule of Object.keys(BUDGET)) ruled[rule] = round(measures[rule], rule.endsWith('Share') ? 3 : 1);
  return {
    launch: count.launch,
    launches: count.launches,
    judged: count.run !== null,
    run: count.run,
    of: options.runs,
    throttle: options.throttle,
    profile: profileLine(answer.profile, answer.after),
    browser: answer.browser ?? null,
    warnings: warningsOf(answer.browser),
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
    unfinished: measures.unfinished ?? null,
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

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;

/**
 * The command: launches until `--runs` runs are judged, or `EXTRA_LAUNCHES`
 * more than that were made, a line of JSON for each (`print`); then the
 * launches refused and why, the medians of the runs judged, the launches
 * whose page threw or whose sequence did not finish, and the verdict in
 * words (`say`), and the exit code (`exitCodeOf`). Each launch is
 * `runOne(origin, options)`: by default a launch in the page `open` makes,
 * which is a browser's by default, its answer awaited for at most
 * `pageLimitMs`. What serves the site and measures the build can be handed
 * in too, so that the verdict is tested without a browser.
 *
 * @throws {Failure} for wrong arguments, a site not built, or a build older than its sources.
 */
export async function main(
  argv,
  { open, pageLimitMs = RUN_TIMEOUT_MS, workloadLimitMs = WORKLOAD_TIMEOUT_MS, runOne = (origin, options) => runOnce(origin, options, open, pageLimitMs, workloadLimitMs), measure = measureSizes, serveSite = serve, print = (line) => console.log(line), say = (text) => console.error(text), signals = process } = {},
) {
  const options = parseArguments(argv);
  let sizes;
  try {
    sizes = await measure();
  } catch (error) {
    // No build, or one older than its sources: what is measured would not be the code.
    throw new Failure(messageOf(error));
  }
  const server = await serveSite(options.cdp === undefined ? 0 : CDP_PORT);
  const launches = options.runs + EXTRA_LAUNCHES;
  const raws = [];
  const warned = new Set();
  let judged = 0;
  // A signal to end stops the bench: Playwright closes the browsers on SIGTERM and SIGHUP and lets the process go on,
  // so without this the bench would make its next launch. The launch it came in ends as its browser closed.
  let stopped;
  const stops = ['SIGTERM', 'SIGHUP'].map((signal) => [signal, () => (stopped ??= signal)]);
  for (const [signal, stop] of stops) signals.on(signal, stop);
  try {
    if (options.cdp !== undefined) say(`bench: the page is served at ${server.origin}/bench/ (on a phone: adb reverse tcp:${CDP_PORT} tcp:${CDP_PORT})`);
    for (let launch = 1; launch <= launches && judged < options.runs && stopped === undefined; launch += 1) {
      const before = loadavg();
      const started = Date.now();
      const answer = await runOne(server.origin, options);
      const raw = asLaunched(withPageErrors(answer.raw ?? { error: 'the launch gave no answer', unfinished: 'no-result' }, answer.errors ?? []), answer.profile, options);
      const measures = measuresOf(raw);
      // A launch whose page threw is not judged, as a refused one is not; another is made in its place, and the bench exits 1.
      const isJudged = measures.judged;
      if (isJudged) judged += 1;
      raws.push(raw);
      for (const warning of warningsOf(answer.browser)) warned.add(warning);
      print(JSON.stringify(lineOf({ launch, launches, run: isJudged ? judged : null }, options, answer, raw, measures, verdictOf(measures), sizes, before, loadavg(), (Date.now() - started) / 1000)));
    }
  } finally {
    for (const [signal, stop] of stops) signals.off(signal, stop);
    await server.close();
  }
  if (stopped !== undefined) say(`bench: stopped by ${stopped}: no launch was made after launch ${raws.length}`);
  const { runs: measured, median: medians, verdict, refused } = decide(raws);
  const asked = plural(options.runs, 'run', 'runs');
  say(`bench: ${judged} of the ${asked} asked for were judged, in ${plural(raws.length, 'launch', 'launches')}`);
  for (const { run, reasons } of refused) say(`bench: launch ${run} was refused: ${reasons.join('; ')}`);
  const said = Object.keys(BUDGET).map((rule) => `${rule} ${round(medians[rule], rule.endsWith('Share') ? 3 : 1)} (at most ${BUDGET[rule]})`);
  if (judged > 0) say(`bench: the median of the ${plural(judged, 'judged run', 'judged runs')} at a throttle of ${options.throttle}: ${said.join(', ')}`);
  const threw = raws.flatMap((raw, index) => (raw.pageErrors !== undefined ? [`launch ${index + 1}: ${raw.pageErrors[0]}`] : []));
  if (threw.length > 0) say(`bench: the page threw, ${threw.join('; ')}`);
  const cut = measured.flatMap((measures, index) => (measures.unfinished === undefined ? [] : [index]));
  for (const index of cut) say(`bench: launch ${index + 1} did not finish (${measured[index].unfinished}): ${raws[index].error ?? 'no word of why'}`);
  const faults = [...(threw.length > 0 ? ['the page threw an exception'] : []), ...(cut.length > 0 ? ['a launch did not finish its sequence'] : [])];
  for (const warning of warned) say(`bench: warning: ${warning}`);
  if (stopped !== undefined) {
    say(`bench: failed: stopped by ${stopped}`);
    return 1;
  }
  const code = exitCodeOf(raws, { runs: options.runs });
  if (code === 2) say(`bench: not judged: ${judged} of the ${asked} asked for were valid measurements in ${plural(raws.length, 'launch', 'launches')}; this fails as an over-budget run does`);
  else if (faults.length > 0) say(`bench: failed: ${faults.join('; ')}`);
  else say(verdict.pass ? 'bench: within the budget' : `bench: over the budget in ${verdict.failures.join(', ')}`);
  return code;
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
