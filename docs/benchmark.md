# The benchmark

How fast the picker's map is on the largest chart the format allows, measured the same way every time and held to a budget, and how large the built package is, held to a budget of its own. This is for whoever changes the map, the store or the build: a change that makes either worse fails a check.

## Running it

```sh
npx playwright install chromium   # once
npm run build && npm run site:build
npm run bench
```

`npm run bench` serves the built site on 127.0.0.1 itself and stops the server when it ends. It makes three runs, each in a browser of its own, prints one line of JSON for each run, says the medians in words on stderr, and exits 0 when the median of the runs is within the budget in every rule, 1 when it is over in one or a run measured nothing, and 2 when its arguments are wrong or the site is not built.

```
node scripts/bench.mjs [--throttle 4] [--runs 3] [--cdp <url>]
```

- `--throttle`: how many times the browser slows the page's processor. 4 by default.
- `--runs`: how many runs. 3 by default.
- `--cdp <url>`: drive a browser that is open already, by the Chrome DevTools Protocol at that address, instead of starting one. The page opens in a new tab of it, at the size of that browser's own window, and is not slowed unless `--throttle` says so. The page is then served on port 4174.

The page is `site/bench/`. It runs its sequence by itself once it has loaded, shows its numbers under the picker, and hands what it recorded to `window.__benchResult`, so it can also be opened by hand in any browser (`npm run site:dev`, then `/bench/`).

## The scripted profile

Chromium as Playwright installs it, headless, with:

- the processor of the page slowed four times (the Chrome DevTools Protocol's `Emulation.setCPUThrottlingRate`);
- a viewport of 412 by 915 CSS pixels at a device pixel ratio of 2.625, mobile, with touch: a common size of a mid-range Android phone. The map's canvas is then 378 by 574 CSS pixels, 992 by 1,507 device pixels;
- the sample arena of 30,000 seats (`generateArena()` of `src/samples/arena.ts`): 100 sections of 300 seats in two tiers, a standing area and a stage, on one level.

**It is not a phone.** The throttle slows the page's own thread, where the picker's code runs; the browser rasterises the canvas and composes the page on other threads and on this machine's graphics processor, at full speed. A phone is slower there too, it gets hot and slows down over a long session, and its browser shares the processor with everything else the phone runs. The profile stands for a phone's processor and nothing else. A frame here comes at 60 Hz, as on most phones.

## What is measured

The page makes the arena's text before anything is timed (`arenaText(generateArena())`, about seven megabytes), and a mock service that sells the chart whole and answers every call at once. Then, in order:

1. **The load.** The clock starts as `createPicker(container, { adapter, initialView: 'map' })` is called. The adapter parses the text when the store asks for the chart (`JSON.parse`), the store validates the chart and splits it into an index and its sections, and the map builds its model and draws. The load ends at the start of the frame after the map's first draw: the frame in which that draw has been shown.
2. **A pan at the sections level**, ten seconds: the map moved round a circle a quarter of the canvas across, four times, at the fit, where every place is drawn whole. A finger strokes for half a second, is lifted, and the next is put down in the same frame.
3. **A zoom**, ten seconds: two fingers about the middle of a section of the lower tier, from the fit to a seat pitch of 20 CSS pixels (the seats level) and back, twice, steadily on a scale of ratios.
4. **A pan at the seats level**, ten seconds: after a zoom in to a pitch of 20 pixels, the map moved along the lower tier from the middle of section 101 to the middle of section 113, twelve sections, in strokes of half a second. Sections are opened and read as they come into view and closed as they leave, as a buyer would have them.
5. **A tap** on a seat of the middle of section 113: timed from the moment the finger is lifted to the start of the frame after the first draw since. The page then reads the canvas round the tap and counts the run only if that frame shows the seat in the theme's colour of a pending seat, which no pixel there had before. The mock keeps its answer to the hold back for a second, so that the seat stays pending while it is looked for.

The fingers are the browser's own pointer events, of type `touch`, dispatched on the canvas once a frame, as a browser delivers a touch. They move by the time that has passed, not by the frame: a slow device covers the same ground in the same ten seconds with fewer frames. Where they go is worked out from the chart and the canvas's size, as the map fits a level. The tap tries the point it aims at and then rings round it, 4 pixels apart, to 16 pixels, until a seat is pending; each run's line says how many tries it took (`tapAttempts`).

**The time between frames** is the difference of the times two calls of `requestAnimationFrame` are handed: the start of each frame, as the browser schedules frames. It counts whatever happened in the frame, the map's draw, the store's work and the page's events. Its 95th percentile is by the nearest rank: the smallest value that at least 95% of the phase's intervals are at or below. At 60 Hz the times come in steps of about 16.7 ms, so 33.4 ms is two frames: 95% of the frames must come at 30 a second or better.

**A phase measures the map only if the map drew in it.** The page counts the map's draws (each begins with one call of the canvas's `setTransform`, which the page counts) and a phase in which the map drew in fewer than 90% of the frames, or that lasted less than ten seconds, counts as over the budget. A tap whose frame was not seen to show the seat pending, and a page that threw, count the same.

`scripts/bench.mjs` measures each run again from the frames the page recorded (`scripts/bench-budget.mjs` holds the arithmetic, which the page uses to show its numbers too), takes **the median of the runs for each rule**, and holds the medians to the budget. A run that measured nothing counts as over in each rule it did not measure, so one bad run of three does not decide and two do.

## The budget

| Measure | At most |
|---|---|
| From the chart's text in hand to the first frame of the whole venue (parse, split, model, draw) | 2,000 ms |
| Pan for 10 s at the sections level: 95th percentile of the time between frames | 33.4 ms |
| Pan for 10 s at the seats level: the same | 33.4 ms |
| Zoom from the fit to the seats and back for 10 s: the same | 33.4 ms |
| The same zoom: the worst frame | 150 ms |
| From a tap to the frame that shows the seat as pending | 100 ms |

When the median is over the budget, the change that made it so is what is fixed, not the budget.

Recorded beside it, and held to nothing: the same numbers without the throttle (`--throttle 1`), the parse alone, the time to the start of the first draw, the JavaScript heap before the picker is made and after its first frame (each after a collection, where the browser was started with `--js-flags=--expose-gc`), the map's own work in a frame for each phase (from the start of a draw to the end of the map's call of the frame), the built size of each entry of the package, the machine and its load average.

## The numbers

Measured on a desktop computer with an Apple M6 (12 cores) and 24 GiB, under macOS 27.2, Node 24.21.0 and Chromium 159.0.8154.6 as Playwright 1.65.1 installs it, at a load average of 3.4 to 5.0 from other work. Three runs each; the median of each rule.

| Measure | Budget | Throttle 4 (the profile) | Throttle 1 |
|---|---|---|---|
| The load | 2,000 ms | 184.9 ms | 48.1 ms |
| Pan at the sections level, 95th percentile | 33.4 ms | 16.7 ms | 16.7 ms |
| Pan at the seats level, 95th percentile | 33.4 ms | 16.7 ms | 16.7 ms |
| Zoom, 95th percentile | 33.4 ms | 16.7 ms | 16.8 ms |
| Zoom, the worst frame | 150 ms | 16.8 ms | 16.8 ms |
| A tap to the pending frame | 100 ms | 34.8 ms | 33.3 ms |

On this machine, every frame of every phase came at the next 60th of a second, with or without the throttle. The map's own work in a frame was well under the frame: at the profile's throttle, at most 1.0 ms at the 95th percentile in any phase of any run, and 5.1 ms at worst (in a zoom). The tap is two frames: the one that draws the seat pending and the one after it. Of the load, the parse of the text took about 15 ms and the first draw began about 160 to 195 ms after the picker was made. The heap grew from 14.5 MB to 23.0 MB with the picker: about 8.5 MB for the arena's model, its store and its map.

On GitHub's shared runner, the `bench` job of CI runs the same command; its numbers are in its log, a line of JSON for each run.

**A real phone: not measured on a device.** With an Android phone on USB with debugging on, and Chrome open on it:

```sh
adb forward tcp:9222 localabstract:chrome_devtools_remote
adb reverse tcp:4174 tcp:4174
node scripts/bench.mjs --cdp http://127.0.0.1:9222 --runs 3
```

The line of each run then holds the phone's screen size and pixel ratio, and its model where Chrome tells it.

## The size budget

Separate from the benchmark, and checked by `npm test` (`scripts/sizes.test.mjs`) on the package as `npm run build` wrote it in `dist/`, so by CI's `check` job on every push:

| What | At most, gzipped |
|---|---|
| `dist/picker.js`, the picker's entry, as the file is | 64 KiB (65,536 bytes) |
| A list-only host: the bundle of a host that imports `createPickerStore` and `mountListView` from `dist/picker.js`, and nothing else | 40 KiB (40,960 bytes) |

Gzipped means Node's `zlib.gzipSync` at its default level, as a server sends a script. The list-only host is built by Vite, the site's bundler, as an application's build is: minified, tree-shaken, and with the package's own `sideEffects`, so that what the host does not import is left out; the test also checks that the map's code is not in it. At the time of writing, `dist/picker.js` is 250,664 bytes, 60,202 gzipped, and the list-only host 140,025 bytes, 36,162 gzipped. Other bundlers make other sizes of the same host: esbuild's minified bundle of it is about 2 KB larger gzipped.

`npm run bench` records the size of every entry of the package beside these, alone and with the chunks it imports, and holds them to nothing.
