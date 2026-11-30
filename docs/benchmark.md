# The benchmark

How fast the picker's map is on the largest chart the format allows, measured the same way every time and held to a budget, and how large the built package is, held to a budget of its own. This is for whoever changes the map, the store or the build: a change that takes either over its budget fails a check. A change that makes the map slower and stays within the budget passes; the numbers recorded beside the budget show it ("What the frame rules can see", below).

## Running it

```sh
npx playwright install chromium   # once
npm run build && npm run site:build
npm run bench
```

`npm run bench` serves the built site on 127.0.0.1 itself and stops the server when it ends. It makes three runs, each in a browser of its own, prints one line of JSON for each run, says the medians in words on stderr, and exits:
- 0 when the median of the runs is within the budget in every rule;
- 1 when it is over in one, when a run measured nothing, or when the page threw an exception in any run;
- 2 when a run is not a valid measurement, its vsync not to be trusted (below), or when the arguments are wrong, the site is not built, or `dist/` is older than a source it was built from.

```
node scripts/bench.mjs [--throttle 4] [--runs 3] [--cdp <url>]
```

- `--throttle`: how many times the browser slows the page's processor. 4 by default.
- `--runs`: how many runs. 3 by default.
- `--cdp <url>`: drive a browser that is open already, by the Chrome DevTools Protocol at that address, instead of starting one. The page opens in a new tab of it, at the size of that browser's own window, and is not slowed unless `--throttle` says so. The page is then served on port 4174.

The page is `site/bench/`. It runs its sequence by itself once it has loaded, shows its numbers under the picker, and hands what it recorded to `window.__benchResult`, so it can also be opened by hand in any browser (`npm run site:dev`, then `/bench/`).

## The scripted profile

Chromium as Playwright installs it, headless, with:

- the processor of the page slowed four times (the Chrome DevTools Protocol's `Emulation.setCPUThrottlingRate`). Each run sees that it took: a fixed loop is timed before the throttle is set and after, and a run in which it took less than half as many times longer fails (the line's `throttleSeen`, 3.7 to 4.2 in the runs made here);
- a viewport of 412 by 915 CSS pixels at a device pixel ratio of 2.625, mobile, with touch: a common size of a mid-range Android phone. The map's canvas is then 378 by 574 CSS pixels, 992 by 1,507 device pixels;
- the sample arena of 30,000 seats (`generateArena()` of `src/samples/arena.ts`): 100 sections of 300 seats in two tiers, a standing area and a stage, on one level.

**This browser draws in software.** Each run asks it what it draws with (the protocol's `SystemInfo.getInfo`) and prints the answer on its line as `graphics`. On the machine of the numbers below the answer is that the 2D canvas is `unavailable_software`, rasterisation `disabled_software`, compositing `disabled_software`, and the renderer SwiftShader, a renderer in software; another machine's is on its own lines. So, where that is the answer:

- the canvas is rasterised on the page's own thread, the one the throttle slows: its raster is slowed four times with the picker's code;
- the page is composed in software, in another process, which the throttle does not slow;
- no path through a graphics processor is exercised at all.

**It is not a phone.** A phone's Chrome usually rasterises a canvas of this size on its graphics processor, which this profile never does; a phone also gets hot and slows down over a long session, and shares its processor with everything else it runs. What the profile stands for is a processor about four times slower than this machine's, drawing in software. The frames are counted at the vsync each run measures (60 Hz here); a phone's screen may run at 90 or 120 Hz, where a frame is shorter.

## What is measured

The page makes the arena's text before anything is timed (`arenaText(generateArena())`, about seven megabytes), and a mock service that sells the chart whole and answers every call at once. Then, in order:

1. **The load.** The clock starts as `createPicker(container, { adapter, initialView: 'map' })` is called. The adapter parses the text when the store asks for the chart (`JSON.parse`), the store validates the chart and splits it into an index and its sections, and the map builds its model and draws. The load ends at the start of the frame after the map's first draw: the frame in which that draw has been shown.
2. **A still second**: frames in which nothing moves. The median of their intervals is the run's vsync, the length of one frame, which the frames of the phases below are counted in.
3. **A pan at the sections level**, ten seconds: the map moved round a circle a quarter of the canvas across, four times, at the fit, where every place is drawn whole. A finger strokes for half a second, is lifted, and the next is put down in the same frame.
4. **A zoom**, ten seconds: two fingers about the middle of a section of the lower tier, from the fit to a seat pitch of 20 CSS pixels (the seats level) and back, twice, steadily on a scale of ratios.
5. **A pan at the seats level**, ten seconds: after a zoom in to a pitch of 20 pixels, the map moved along the lower tier from the middle of section 101 to the middle of section 113, twelve sections, in strokes of half a second. Sections are opened and read as they come into view and closed as they leave, as a buyer would have them.
6. **A tap** on a seat of the middle of section 113: timed from the moment the finger is lifted to the start of the frame after the first draw since. The page then reads the canvas round the tap and counts the run only if that frame shows the seat in the theme's colour of a pending seat, which no pixel there had before. The mock keeps its answer to the hold back for a second, so that the seat stays pending while it is looked for.

The fingers are pointer events of type `touch` that the page itself makes and dispatches on the canvas once a frame, where a browser would deliver a touch. The browser's own input path, its hit testing and its coalescing of moves, is not exercised. They move by the time that has passed, not by the frame: a slow device covers the same ground in the same ten seconds with fewer frames. Where they go is worked out from the chart and the canvas's size, as the map fits a level. The tap tries the point it aims at and then rings round it, 4 pixels apart, to 16 pixels, until a seat is pending; each run's line says how many tries it took (`tapAttempts`).

**The time between frames** is the difference of the times two calls of `requestAnimationFrame` are handed: the start of each frame, as the browser schedules frames. It counts whatever happened in the frame, the map's draw and its raster, the store's work and the page's events. A browser starts its frames on the vsync, and the times it hands carry a jitter of a tenth of a millisecond or two: two vsyncs at 60 Hz read anywhere from 33.2 to 33.5 ms. So each interval is **counted in frames**: the whole number of the run's vsync nearest it, and at least one. The still second gives the vsync, and not a phase's own intervals: once the map is slow enough, most of those are two vsyncs long. For each pan and the zoom, two rules hold:

- **the 95th percentile, in frames**, by the nearest rank: the smallest count that at least 95% of the phase's intervals are at or below. At most 2 frames: 95% of the frames come at half the display's rate or better (30 a second at 60 Hz);
- **the share of intervals longer than one frame**: at most a tenth. A map that misses its frame now and then passes; one that misses it as a rule does not.

**The vsync is checked**, because the rules in frames are only as right as it is. Read too long, they would be lenient without a word: an interval of one frame and one of two would both count as one. Read too short, they would fail a map that keeps its frames. A run whose vsync cannot be trusted is refused: it is not a measurement, every rule in frames is over, and the bench exits 2, never 0. The line says why (`refused`), and how the still second spread (`still`: its intervals, how many were near the median, the least and the most). A run is refused when:

- **the still second is unsteady**: fewer than two thirds of its intervals are within a tenth of their median. A display's frames come within a fraction of a millisecond of each other (16.5 to 16.8 ms at 60 Hz here, 1% either way), so a tenth is ten times that. A second in which more than a third of the frames came elsewhere was busy, or dropped frames, and its median is no display's period;
- **a phase came faster than the vsync**: more than a tenth of its intervals are shorter than three quarters of it. At the display's true vsync none is: the shortest read here is 0.99 of it. Frames faster than the still second's came at another rate, as on a display that runs slower while nothing moves, and the vsync was read too long for them;
- **a phase almost never kept the vsync**: fewer than one in twenty of its intervals are one frame. From its frames alone, a map that slow cannot be told from a vsync read too short, as on a display that runs faster while nothing moves. It would fail its rule of a tenth either way; it is refused rather than judged.

**A phase measures the map only if the map drew in it.** The page counts the frames in which the map drew, by the call of the canvas's `setTransform` that each draw of the map begins with: a scale by the canvas's pixel ratio, with no turn and no shift, counted once in its frame however often it comes. A phase in which the map drew in fewer than 90% of its frames, or that lasted less than ten seconds, counts as over the budget, and so do a run whose still second gave fewer than 30 intervals, a tap whose frame was not seen to show the seat pending, and a throttle that did not take. A page that threw an exception fails the bench outright, whatever the other runs measured: an exception is a fault of the picker, not noise.

`scripts/bench.mjs` measures each run again from the frames the page recorded (`scripts/bench-budget.mjs` holds the arithmetic, which the page uses to show its numbers too), takes **the median of the runs for each rule**, and holds the medians to the budget. A run that measured nothing counts as over in each rule it did not measure, so one bad run of three does not decide and two do.

## The budget

| Measure | At most |
|---|---|
| From the chart's text in hand to the first frame of the whole venue (parse, split, model, draw) | 2,000 ms |
| Pan for 10 s at the sections level: 95th percentile of the time between frames | 2 frames |
| The same pan: intervals longer than one frame | 10% |
| Pan for 10 s at the seats level: 95th percentile of the time between frames | 2 frames |
| The same pan: intervals longer than one frame | 10% |
| Zoom from the fit to the seats and back for 10 s: 95th percentile of the time between frames | 2 frames |
| The same zoom: intervals longer than one frame | 10% |
| The same zoom: the worst frame | 150 ms |
| From a tap to the frame that shows the seat as pending | 100 ms |

The rules of 2 frames keep the meaning of the first budget's 33.4 ms at 60 Hz, two frames, without the jitter of its last tenth of a millisecond. The rules of a tenth are new beside them. When the median is over the budget, the change that made it so is what is fixed, not the budget.

Recorded beside it, and held to nothing:
- the same numbers without the throttle (`--throttle 1`);
- the parse alone, and the time to the start of the first draw;
- the JavaScript heap before the picker is made and after its first frame, each after a collection, where the browser was started with `--js-flags=--expose-gc`;
- **the map's work in each frame it drew in**, for each phase, as its median, 95th percentile and most:
  - `inCall`, from the start of its draw to the end of the map's call of the frame;
  - `toRendered`, from the start of its draw to the first message the page receives after the frame was rendered. This one takes in the software raster of the canvas, which `inCall` leaves out.

  It is recorded and not gated until the first runs of CI's `bench` job show what it is on a shared runner, from which a number would be set;
- the built size of each entry of the package, the machine, its load average, the browser's `graphics` and the throttle it saw (`throttleSeen`).

## The numbers

Measured on a desktop computer with an Apple M6 (12 cores) and 24 GiB, under macOS 27.2, Node 24.21.0 and Chromium 159.0.8154.6 as Playwright 1.65.1 installs it, drawing in software as above. Three runs each; the median of each rule. Other work kept the load average at 7.3 to 9.2 during the runs at the throttle of 4, and at 6.3 to 6.8 during those without it.

| Measure | Budget | Throttle 4 (the profile) | Throttle 1 |
|---|---|---|---|
| The load | 2,000 ms | 205.2 ms | 62.6 ms |
| Pan at the sections level, 95th percentile | 2 frames | 1 frame | 1 frame |
| The same pan, intervals longer than one frame | 10% | 0% | 0% |
| Pan at the seats level, 95th percentile | 2 frames | 1 frame | 1 frame |
| The same pan, intervals longer than one frame | 10% | 0% | 0% |
| Zoom, 95th percentile | 2 frames | 1 frame | 1 frame |
| The same zoom, intervals longer than one frame | 10% | 0% | 0% |
| Zoom, the worst frame | 150 ms | 16.8 ms | 16.8 ms |
| A tap to the pending frame | 100 ms | 33.6 ms | 33.3 ms |

The vsync each run measured was 16.7 ms, from a still second whose 60 or 61 intervals all read 16.6 to 16.8 ms; no run was refused. At the profile's throttle, the most any run had of intervals longer than one frame was 1 in 600, in a pan at the seats level.

The map's work in a frame, at the profile's throttle, in the phases of the three runs:
- `toRendered`: 7.8 to 9.1 ms at the 95th percentile, and 9.9 to 15.1 ms at most;
- `inCall`: 0.9 to 1.4 ms at the 95th percentile.

So the software raster is most of the map's work, and the map uses about half of a 60 Hz frame at the 95th percentile. Without the throttle, `toRendered` was 2.5 to 4.4 ms at the 95th percentile.

Of the load, the parse of the text took about 15 to 16 ms, and the first draw began 168 to 205 ms after the picker was made. The heap grew from 14.5 MB to 23.0 MB with the picker: about 8.5 MB for the arena's model, its store and its map.

### What the frame rules can see

Each draw of the map was made longer on purpose, by a wait right after its `setTransform`, and one run was made at the profile's throttle:

- **20 ms longer.** The map ran at about 36 frames a second (352 to 376 frames in each ten seconds, against 601). The 95th percentile of each phase was still 2 frames; that is within its rule, and the median interval of each phase was 33.3 ms. Of its intervals, 59.8%, 70.7% and 62.9% (sections pan, seats pan, zoom) were longer than one frame, so the run failed the three rules of a tenth, and the bench exited 1.
- **20 ms longer, and every other frame of the still second dropped.** The vsync read 33.3 ms, and at that vsync every phase would have passed every rule. The still second was steady, but 148, 97 and 132 of the phases' intervals were shorter than three quarters of it: the run was refused, and the bench exited 2.
- **8 ms longer.** `toRendered` was 16.9 to 18.1 ms at the 95th percentile, about a frame. Its intervals longer than one frame were 0.2%, 2.0% and 0.7%, and the run passed. A change of this size shows in the recorded work and not in the verdict.

On GitHub's shared runner, the `bench` job of CI runs the same command; its numbers are in its log, a line of JSON for each run.

**A real phone: not measured on a device.** With an Android phone on USB with debugging on, and Chrome open on it:

```sh
adb forward tcp:9222 localabstract:chrome_devtools_remote
adb reverse tcp:4174 tcp:4174
node scripts/bench.mjs --cdp http://127.0.0.1:9222 --runs 3
```

The line of each run then holds the phone's screen size and pixel ratio, its model where Chrome tells it, and what it draws with.

## The size budget

Separate from the benchmark, and checked by `npm test` (`scripts/sizes.test.mjs`) on the package as `npm run build` wrote it in `dist/`, so by CI's `check` job on every push:

| What | At most, gzipped |
|---|---|
| `dist/picker.js`, the picker's entry, as the file is | 64 KiB (65,536 bytes) |
| A list-only host: the bundle of a host that imports `createPickerStore` and `mountListView` from `dist/picker.js`, and nothing else | 40 KiB (40,960 bytes) |

How they are measured:
- **Gzipped** means Node's `zlib.gzipSync` at its default level, as a server sends a script.
- **The list-only host** is built by Vite, the site's bundler, as an application's build is: minified and tree-shaken. What the host does not import is left out by the bundler's own reading of the code: the size is the same whatever `package.json`'s `sideEffects` says. The test also checks that the map's code is not in it.
- **A `dist/` older than a source it was built from** (any file under `src/` but the tests, or `tsup.config.ts`) is refused, so that a size is never read from a build the sources have left behind.

At the time of writing, `dist/picker.js` is 250,664 bytes, 60,202 gzipped, and the list-only host 140,025 bytes, 36,162 gzipped. Other bundlers make other sizes of the same host: esbuild's minified bundle of it is about 2 KB larger gzipped.

The first rule holds the entry file alone. A host that uses the picker also loads the chunks the entry imports, and code that moves from the entry into a chunk makes this number smaller without making what a host loads smaller. The list-only rule bundles everything on its path and still sees such code. `npm run bench` records the size of every entry of the package beside these, alone and with the chunks it imports, and holds them to nothing.
