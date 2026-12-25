# The benchmark

How fast the picker's map is on the largest chart the format allows, measured the same way every time and held to a budget, and how large the built package is, held to a budget of its own; and, at the end, what the 3D view draws and how long the largest chart takes it to build, which its browser tests hold. This is for whoever changes the map, the store or the build: a change that takes either over its budget fails a check. A change that makes the map slower and stays within the budget passes; the numbers recorded beside the budget show it ("What the frame rules can see", below).

## Running it

```sh
npx playwright install chromium   # once
npm run build && npm run site:build
npm run bench
```

`npm run bench` serves the built site on 127.0.0.1 itself and stops the server when it ends. It launches a browser of its own for each run until three runs are judged, at most five launches, prints one line of JSON for each launch, says the medians in words on stderr, and exits:
- 0 when the median of the runs judged is within the budget in every rule;
- 1 when it is over in one, when a run judged measured nothing, when the page threw an exception in any launch, whether its own handler caught it or not, when the sequence of any launch did not finish (a hang, a crash, a page or browser that closed), or when SIGTERM or SIGHUP stopped it: the bench then makes no further launch (Playwright closes the browser of the launch the signal came in, which reads `closed`);
- 2 when fewer than three runs were judged in five launches, each of the others refused as no valid measurement: its profile could not be set, its host is slower than the profile, or its vsync is not to be trusted (all below); or when the arguments are wrong, the site is not built, or `dist/` is older than a source it was built from.

Exit 2 is a failure as 1 is: CI's job fails on it, and it is never read as a warning.

```
node scripts/bench.mjs [--throttle 4] [--runs 3] [--cdp <url>]
```

- `--throttle`: the profile, as how many times slower than the reference machine's its processor is (below). 4 by default. With 1, the host is measured as it is: not slowed, and not held to a profile.
- `--runs`: how many runs are judged. 3 by default; at most two launches more than that are made, in the place of launches refused.
- `--cdp <url>`: drive a browser that is open already, by the Chrome DevTools Protocol at that address, instead of starting one. The page opens in a new tab of it, at the size of that browser's own window, and the device is measured as it is unless `--throttle` says otherwise. The page is then served on port 4174.

The page is `site/bench/`. It runs its sequence by itself once it has loaded, shows its numbers under the picker, and hands what it recorded to `window.__benchResult`, so it can also be opened by hand in any browser (`npm run site:dev`, then `/bench/`).

## The scripted profile

**A processor four times slower than the reference machine's, drawing in software**, whatever machine runs it: Chromium as Playwright installs it, headless, with:

- the page's processor slowed until it is four times slower than the reference machine's, by the host's own measure (below, "The reference and the workload");
- a viewport of 412 by 915 CSS pixels at a device pixel ratio of 2.625, mobile, with touch: a common size of a mid-range Android phone. The map's canvas is then 378 by 574 CSS pixels, 992 by 1,507 device pixels;
- the sample arena of 30,000 seats (`generateArena()` of `src/samples/arena.ts`): 100 sections of 300 seats in two tiers, a standing area and a stage, on one level.

**This browser draws in software.** Each run asks it what it draws with (the protocol's `SystemInfo.getInfo`) and prints the answer on its line as `graphics`. On the machine of the numbers below the answer is that the 2D canvas is `unavailable_software`, rasterisation `disabled_software`, compositing `disabled_software`, and the renderer SwiftShader, a renderer in software; another machine's is on its own lines. So, where that is the answer:

- the canvas is rasterised on the page's own thread, the one the profile slows: its raster is slowed with the picker's code;
- the page is composed in software, in another process, which the throttle does not slow;
- no path through a graphics processor is exercised at all.

**It is not a phone.** A phone's Chrome usually rasterises a canvas of this size on its graphics processor, which this profile never does; a phone also gets hot and slows down over a long session, and shares its processor with everything else it runs. What the profile stands for is a processor four times slower than the reference machine's, drawing in software, on every host the benchmark runs on: not four times slower than whatever runs it. The frames are counted at the vsync each run measures (60 Hz here); a phone's screen may run at 90 or 120 Hz, where a frame is shorter.

### The reference and the workload

A browser's throttle slows a page by a rate, and the same rate makes a fast host and a slow one no more alike than they were. At the same rate of 4, GitHub's two-core runner loaded the map in 466 to 538 ms, against 180 to 230 ms on the reference machine, and its throttle slowed a fixed loop anywhere from 2.6 to 4.3 times from one run to the next. So the profile is set by each host's own speed:

1. **The workload** (`site/bench/workload.ts`) is timed at full speed, on a page of its own (`site/bench/calibrate/`) that imports the workload and nothing else, so that no code of the map's runs where the profile is set: the median of five runs, after one that is not counted, about 215 ms each on the reference machine. It is work of the kinds the map does, and fixed: a model of 30,000 seat objects in 100 sections, with their bounds, a map of them by id and a sort by rank; then 60 frames of a scene of 600 seats at the scale of the seats level on a canvas of 992 by 1,507 pixels, each frame read back by one pixel, which makes the browser rasterise it, in software as it does the map. It is not the picker's own code, and must not be: a profile set by the picker's code would move with the code it measures, and a map made twice as slow would be met by a browser slowed half as much, and pass.
2. **The reference**: the same workload's median time at full speed on the reference machine, `REFERENCE` of `scripts/bench.mjs`: **215 ms**, on an Apple M6 (12 cores) under macOS 27.2, in Chromium 159.0.8154.6 headless as Playwright 1.65.1 starts it, recorded on 2026-11-30 (the median of ten launches' medians, which ran from 205.8 to 239.3 ms).
   - **It was recorded under this machine's usual load** from other work, a load average of 7.6 to 10.1. At rest the same machine times the workload at about 176 to 178 ms, so 215 ms makes the profile about 20% harsher than four times this machine at rest: it is four times this machine as it usually runs. It is kept so, as a stated constant, on purpose. A reference recorded at rest, about 178 ms, would make the profile's time about 712 ms, and CI's runner, which times the workload at 653 to 725 ms, would be slower than the profile on some of its runs, and refused.
   - **Where it was timed.** It was recorded on the workload's earlier page, which also loaded the map's modules before the workload ran; the workload now has a page of its own that loads nothing else. The workload itself is the same file (the hash below), and on the new page this machine timed it at 186 to 197.5 ms at a load average of about 5.6, with the earlier times at that load (176 to 192 ms at 4.3 to 5.9). It is recorded again on the new page the next time the reference is recorded (below).
   - **It holds what it was timed with**: the browser's version, the load average, and the SHA-256 of `site/bench/workload.ts` (`workloadSha256`). A test of `npm test` holds the file to that hash, so a change to the workload fails until the reference is recorded again (below).
3. **The rate**: the browser is slowed by `4 × reference / host`, where `host` is the host's time at full speed: about 4 on the reference machine. CI's two-core runner timed the workload at 653 to 725 ms, 3.0 to 3.4 times the reference's, so its first rates were 1.19 to 1.32, and its two runs whose profile was set ran at 1.19 and 1.11. A host on which the workload already takes longer than four times the reference is refused, and not slowed: "slower than the profile".
4. **The verification**: the workload is timed again, slowed. Within 15% of four times the reference, the profile is set. A browser's throttle does not give exactly what it is set to, nor the same on every host (here a rate of 4 made the workload 4.0 to 5.0 times as long; on the runner it made a loop 2.6 to 4.3 times as long). So where the time is outside 15%:
   - **the rate is corrected**, at most twice: to itself over the ratio measured, but by no more than 1.5 times either way, so that one noisy verification cannot swing it far, and never under 1, which is no slowing at all (a rate under 1 is no throttle to the browser either);
   - **still outside, the profile is set again in the same browser**, at most twice: the rate is taken off, the host is timed again at full speed, and the rate set from that time. The same holds for a host found slower than the profile.
   - Only then is the launch refused, before any of the benchmark runs: "the profile could not be set", or "slower than the profile". The workload is not the map's code, so which attempt set the profile says nothing of the map's.
5. **The drift**: after the sequence, the workload is timed once more, at the rate the run ran at (`afterMs`, and `afterRatio` to the profile's time, in each line's `profile`). The verification before the sequence is what the band of 15% holds; how far the profile drifts in the forty seconds of a run is not known well enough to set a rule by (on CI, one launch's three verifications read at least 1.32, then 0.82, then 1.15 of the profile's time, within seconds). CI's first runs on GitHub's shared runner read a drift as low as 0.735 of the profile's time, far outside the band. So it is recorded, not gated, until enough of CI's runs show how far it spreads; then a run that drifted out of the band may be refused, by the same rule of launches as any refusal.

Each line holds the profile it ran on (`profile`): the reference's time, day and browser; the host's time; every rate set and the ratio of each verification (`rates`, `ratios`); each calibration attempt in the browser, with its own (`attempts`); the rate it ran at and its ratio; and the drift. Each line also holds the browser's version (`browser`) and the load average before and after the launch (`loadAverage`). A launch in another browser than the reference's has a warning on its line (`warnings`) and on stderr: the browser alone may change the workload's time, and with it the processor the profile stands for. It is not refused.

#### Recording the reference again

When the workload changes, when the browser does (a new Playwright), or when the profile is to stand for another machine:

1. On the reference machine, under its usual load, a load average of about 7 to 10: the reference was recorded at a load average of 7.6 to 10.1 (`REFERENCE.loadAverage`), and is to be recorded again at the same. Not at rest: a quieter machine times the workload faster (about 176 to 178 ms at rest, against 215 ms), and a profile of four times that time is about 20% more lenient, a processor about 20% faster than the one the budget was set for; it would also make CI's runner slower than the profile on some of its runs, which would be refused (above). Build: `npm run build && npm run site:build`.
2. Time the workload at full speed in ten launches: `node scripts/bench.mjs --throttle 1 --runs 10 > reference.jsonl` (each launch also runs the sequence, about forty seconds). Each line's `profile.hostMs` is that launch's median of five timings, after one that is not counted.
3. Take the median of the ten `profile.hostMs`, and note their least and most, the browser (`browser`), the load average (`loadAverage`), the machine and the day. Where the load average left about 7 to 10 during the launches, record again.
4. Set them in `REFERENCE` of `scripts/bench.mjs`, with `workloadSha256` (`shasum -a 256 site/bench/workload.ts`), in the test that pins `REFERENCE`, and in this section.

A new reference changes what the budget means, as a change to one of its numbers does, and is made as one; so is another load to record it at, on this machine or another.

## What is measured

The page makes the arena's text before anything is timed (`arenaText(generateArena())`, about seven megabytes), and a mock service that sells the chart whole and answers every call at once. Then, in order:

1. **A still second**: frames in which nothing moves, recorded before the picker is made. The median of their intervals is the run's vsync, the length of one frame, which the frames of the phases below are counted in. No code of the map's runs in it, so the vsync is the display's alone.
2. **The load.** The clock starts as `createPicker(container, { adapter, initialView: 'map' })` is called. The adapter parses the text when the store asks for the chart (`JSON.parse`), the store validates the chart and splits it into an index and its sections, and the map builds its model and draws. The load ends at the start of the frame after the map's first draw: the frame in which that draw has been shown.
3. **A pan at the sections level**, ten seconds: the map moved round a circle a quarter of the canvas across, four times, at the fit, where every place is drawn whole. A finger strokes for half a second, is lifted, and the next is put down in the same frame.
4. **A zoom**, ten seconds: two fingers about the middle of a section of the lower tier, from the fit to a seat pitch of 20 CSS pixels (the seats level) and back, twice, steadily on a scale of ratios.
5. **A pan at the seats level**, ten seconds: after a zoom in to a pitch of 20 pixels, the map moved along the lower tier from the middle of section 101 to the middle of section 113, twelve sections, in strokes of half a second. Sections are opened and read as they come into view and closed as they leave, as a buyer would have them.
6. **A tap** on a seat of the middle of section 113: a click of a mouse, after a zoom in to a pitch of 24 pixels that is not timed. A finger there would only zoom in to a pitch of 44 pixels, and a mouse below a pitch of 20 to 20, where the fit the page works out from the chart can leave the seats level a little short of 20. Timed from the moment the button is released to the start of the frame after the first draw since. The page then reads the canvas round the tap and counts the run only if that frame shows the seat in the theme's colour of a pending seat, which no pixel there had before. The mock keeps its answer to the hold back for a second, so that the seat stays pending while it is looked for.

The fingers are pointer events of type `touch` that the page itself makes and dispatches on the canvas once a frame, where a browser would deliver a touch, and the tap's are of type `mouse`. The browser's own input path, its hit testing and its coalescing of moves, is not exercised. They move by the time that has passed, not by the frame: a slow device covers the same ground in the same ten seconds with fewer frames. Where they go is worked out from the chart, the canvas's size and the bands the map reports it keeps clear at the top and the bottom of the canvas (`data-band-top` and `data-band-bottom` on its element), as the map fits a level. The tap tries the point it aims at and then rings round it, 4 pixels apart, to 16 pixels, until a seat is pending; each run's line says how many tries it took (`tapAttempts`).

**The time between frames** is the difference of the times two calls of `requestAnimationFrame` are handed: the start of each frame, as the browser schedules frames. It counts whatever happened in the frame, the map's draw and its raster, the store's work and the page's events. A browser starts its frames on the vsync, and the times it hands carry a jitter of a tenth of a millisecond or two: two vsyncs at 60 Hz read anywhere from 33.2 to 33.5 ms. So each interval is **counted in frames**: the whole number of the run's vsync nearest it, and at least one. The still second gives the vsync, and not a phase's own intervals: once the map is slow enough, most of those are two vsyncs long. For each pan and the zoom, two rules hold:

- **the 95th percentile, in frames**, by the nearest rank: the smallest count that at least 95% of the phase's intervals are at or below. At most 2 frames: 95% of the frames come at half the display's rate or better (30 a second at 60 Hz);
- **the share of intervals longer than one frame**: at most a tenth. A map that misses its frame now and then passes; one that misses it as a rule does not.

**The vsync is checked**, because the rules in frames are only as right as it is. Read too long, they would be lenient without a word: an interval of one frame and one of two would both count as one. Read too short, they would fail a map that keeps its frames. A run whose vsync cannot be trusted is refused: it is not a measurement, every rule in frames is over, and another launch is made in its place ("Launches and the verdict", below). The line says why (`refused`), and how the still second spread (`still`: its intervals, how many were near the median, the least and the most).

Only what the map cannot cause refuses a run, and the still second is recorded before the picker is made for that reason. Recorded after it, a map that kept drawing while nothing moved, and was slow, slowed the still second's frames too: with each draw 26 ms longer and a redraw in every frame, the still second read two vsyncs, 33.3 ms, and the map, judged in frames that long, passed every rule at 30 frames a second. A run is refused when:

- **the still second is too short or unsteady**: fewer than 30 intervals, or fewer than two thirds of them within a tenth of their median. A display's frames come within a fraction of a millisecond of each other (16.5 to 16.8 ms at 60 Hz here, 1% either way), so a tenth is ten times that. A second in which more than a third of the frames came elsewhere was busy, or dropped frames, and its median is no display's period;
- **in a headless browser, the vsync is longer than 20 ms.** A headless browser shows its frames at 60 Hz, and no display runs under 50 Hz: a longer vsync is not the display the profile assumes.

A headless browser keeps its display's rate through the phases, so their frames are judged as they come, against the still second. A phase in which the map almost never kept the vsync is a map that slow: it fails its rule of a tenth, and the bench exits 1. On a device (`--cdp`), whose display may change its rate between the still second and the phases (a phone's screen slows down while nothing moves, or speeds up), two more checks refuse a run:

- **a phase came faster than the vsync**: more than a tenth of its intervals are shorter than three quarters of it. At the display's true vsync none is: the shortest read here is 0.99 of it. Frames faster than the still second's came at another rate, as on a display that runs slower while nothing moves, and the vsync was read too long for them;
- **a phase almost never kept the vsync**: fewer than one in twenty of its intervals are one frame. On a device, from its frames alone, a map that slow cannot be told from a vsync read too short, as on a display that runs faster while nothing moves.

**A phase measures the map only if the map drew in it.** The page counts the frames in which the map drew, by the call of the canvas's `setTransform` that each draw of the map begins with: a scale by the canvas's pixel ratio, with no turn and no shift, counted once in its frame however often it comes. A phase in which the map drew in fewer than 90% of its frames, or that lasted less than ten seconds, counts as over the budget, and so does a tap whose frame was not seen to show the seat pending. A page that threw an exception fails the bench outright, whatever the other runs measured: an exception is a fault of the picker, not noise. That holds for an exception the page's own handler of its sequence caught, which it hands on as one it threw, as for one the browser reported; such a run is never judged. So does a launch whose sequence did not finish, for the same reason ("Launches and the verdict", rule 6).

### Launches and the verdict

`scripts/bench.mjs` measures each run again from the frames the page recorded (`scripts/bench-budget.mjs` holds the arithmetic, which the page uses to show its numbers too), and decides by this rule:

1. Launches are made until three runs are judged (`--runs`), at most five.
2. A launch whose profile could not be set first sets it again in its own browser, the host timed again, up to twice (above).
3. Only what the map cannot cause refuses a launch: a profile that could not be set, a host slower than the profile, a still second too short or unsteady, a headless vsync over 20 ms, and on a device the two checks of its phases.
4. The verdict is **the median of each rule over the runs judged**, held to the budget. A refused launch has no part in it, nor has a launch whose page threw or whose sequence did not finish. A run judged is one that finished its sequence; where it measured nothing in a rule (a tap whose frame was never seen to show the seat, a phase in which the map drew in too few frames), it counts as over in that rule, so one such run of three does not decide and two do.
5. Fewer than three runs judged after five launches is no verdict: the bench exits 2, and that fails CI's job as an over-budget run does.
6. A page exception in any launch exits 1, ahead of the rules above, whatever the other launches measured: one the page's own handler of its sequence caught as one the browser reported, in a launch refused or not. So does a launch whose sequence did not finish, and its line says why (`unfinished`):
   - `timeout`: the page gave no answer within 150 s of being opened. A map that never draws ends so, and so does a page whose `show()`, which puts the numbers on the page after the sequence, threw before the answer was handed, whether or not the browser reports that exception too. So does a timing of the workload, in the calibration or after the sequence, that takes more than 60 s, about ten times what it takes under the profile;
   - `crashed`: the page crashed;
   - `closed`: the page, its context or its browser closed;
   - `no-result`: the page answered with no record (it has no `window.__benchDone`);
   - `failed`: the launch failed otherwise before the answer: its browser did not start, a page did not load, or the profile's timing threw.

   A launch whose page threw, or whose sequence did not finish, is never judged, and another is made in its place, as for a refused one; so a picker that throws, or never finishes, in one launch of three fails, though the median of the other runs passes. A hang or a crash is a fault the map can cause, not noise, and the median is there to absorb noise, not faults. A runner whose browser dies for reasons of its own fails the job too, and a run again clears it.

Each line says which launch it was (`launch`, of at most `launches`), whether it was judged (`judged`), and which of the runs judged it is (`run`, of `of`); stderr says how many runs were judged in how many launches, why each refused launch was refused, the first exception of each launch whose page threw (each line has them all, `pageErrors`), and why each launch that did not finish did not, with its error.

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
- the same numbers on the host as it is (`--throttle 1`), not slowed;
- the parse alone, and the time to the start of the first draw;
- the JavaScript heap before the picker is made and after its first frame, each after a collection, where the browser was started with `--js-flags=--expose-gc`;
- **the map's work in each frame it drew in**, for each phase, as its median, 95th percentile and most:
  - `inCall`, from the start of its draw to the end of the map's call of the frame;
  - `toRendered`, from the start of its draw to the first message the page receives after the frame was rendered. This one takes in the software raster of the canvas, which `inCall` leaves out.

  It is recorded and not gated until the first runs of CI's `bench` job show what it is on a shared runner, from which a number would be set;
- the built size of each entry of the package, the machine, its load average, the browser's version and `graphics`, and the profile, with the workload's time after the sequence (the drift).

## The numbers

Measured on a desktop computer with an Apple M6 (12 cores) and 24 GiB, under macOS 27.2, Node 24.21.0 and Chromium 159.0.8154.6 as Playwright 1.65.1 installs it, drawing in software as above. Three runs judged each, in three launches, none refused; the median of each rule. Other work kept the load average at 8.3 to 15.0 during the runs at the profile, and at 4.9 to 7.6 during those of the host as it is.

| Measure | Budget | The profile (`--throttle 4`) | The host as it is (`--throttle 1`) |
|---|---|---|---|
| The load | 2,000 ms | 216.0 ms | 48.4 ms |
| Pan at the sections level, 95th percentile | 2 frames | 1 frame | 1 frame |
| The same pan, intervals longer than one frame | 10% | 0% | 0% |
| Pan at the seats level, 95th percentile | 2 frames | 1 frame | 1 frame |
| The same pan, intervals longer than one frame | 10% | 0% | 0% |
| Zoom, 95th percentile | 2 frames | 1 frame | 1 frame |
| The same zoom, intervals longer than one frame | 10% | 0% | 0% |
| Zoom, the worst frame | 150 ms | 16.8 ms | 16.8 ms |
| A tap to the pending frame | 100 ms | 33.4 ms | 34.0 ms |

The profile set itself at a rate of 4.23, 4.159 and 4.458 in the three launches, from the host's times of 203.3, 206.8 and 192.9 ms; the workload, slowed, then took 1.061, 1.101 and 1.083 of the profile's 860 ms, each within 15% at the first rate. After the sequence it took 1.133, 0.967 and 1.111 of it. In two runs of the bench just before these, also within the budget with every launch judged, one launch needed a correction (1.152 of the profile's time at its first rate, then 0.939 at a rate of 3.58), and one launch's workload took 1.245 of the profile's time after its sequence: a drift out of the band, which is recorded and decides nothing. The host as it is timed the workload at 184.2 to 202.1 ms.

The reference was recorded under this machine's usual load from other work, and its time for the workload moves with that load: 176 to 192 ms at a load average of 4.3 to 5.9, and 189 to 226 ms at 6.6 to 23.4 in the runs above. So on this machine the rate set runs from about 3.6 to 4.9.

The vsync each launch measured was 16.7 ms, from a still second, recorded before the picker was made, whose 60 or 61 intervals all read 16.5 to 16.8 ms. No interval of any phase of any run at the profile was longer than one frame.

The map's work in a frame, at the profile, in the phases of the three runs:
- `toRendered`: 8.0 to 9.7 ms at the 95th percentile, and 9.4 to 16.8 ms at most;
- `inCall`: 0.8 to 1.4 ms at the 95th percentile.

So the software raster is most of the map's work, and the map uses about half of a 60 Hz frame at the 95th percentile. On the host as it is, `toRendered` was 1.9 to 2.1 ms at the 95th percentile.

Of the load, the parse of the text took about 16 to 18 ms, and the first draw began 183 to 201 ms after the picker was made. The heap grew from 14.6 MB to 23.1 MB with the picker: about 8.5 MB for the arena's model, its store and its map.

### What the frame rules can see

Each draw of the map was made longer on purpose, by a wait right after its `setTransform`, and, in some of the cases below, the map was made to draw in every frame, moving or not, as a map with an animation that never ends would. The first and the last case were run at a throttle of 4 before the profile was set by the host (on the reference machine the rate it sets is about 4); the others are one launch each at the profile, set at rates of 4.66 to 4.81, at load averages of 3.4 to 4.8:

- **20 ms longer.** The map ran at about 36 frames a second (352 to 376 frames in each ten seconds, against 601). The 95th percentile of each phase was still 2 frames; that is within its rule, and the median interval of each phase was 33.3 ms. Of its intervals, 59.8%, 70.7% and 62.9% (sections pan, seats pan, zoom) were longer than one frame, so the run failed the three rules of a tenth, and the bench exited 1.
- **26 ms longer, drawing in every frame.** With the still second recorded after the picker was made, as it once was, its frames were the map's: it read 33.3 ms, and the run passed every rule at 30 frames a second (exit 0). Recorded before, it reads 16.7 ms, and 93.5%, 99.7% and 93.1% of the intervals were longer than one frame: the bench exited 1. With the still second moved back after the picker, the cap of 20 ms refused each of the three launches (exit 2).
- **20 and 25 ms longer, drawing in every frame.** 55.7%, 69.3% and 60.7%, and 88.7%, 97.0% and 88.3% of the intervals were longer than one frame: the bench exited 1 for each.
- **40 ms longer.** The map ran at about 21 frames a second, and almost no interval was one frame (4, 2 and 2 of 215, 207 and 212). Such a phase was once refused (exit 2), as a vsync read too short could not be told from it. Headless it is judged: 98.1%, 99.0% and 99.1% of its intervals were longer than one frame, the 95th percentile 3 frames, and the bench exited 1.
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
| `dist/picker.js`, the picker's entry, as the file is | 88 KiB (90,112 bytes) |
| A list-only host: the bundle of a host that imports `createPickerStore` and `mountListView` from `dist/picker.js`, and nothing else | 44 KiB (45,056 bytes) |
| `dist/venue3d/index.js`, the 3D view's entry, as the file is: three, its peer dependency, and the picker, which it imports from `dist/picker.js`, are not in it | 40 KiB (40,960 bytes) |

0.3.0 draws the map anew (plates, captions, seat numbers, a named stage, a mark for every state), shows three views on one store, lets a host draw its own cart and frames a 3D view, and the list draws the map's marks, with the map's own code, on the seats that have one and in a key; 0.2.0's 64 KiB left 3,099 bytes. The picker's entry and the list-only host were first given 80 KiB and 40 KiB, before the list's marks and key were drawn: with them, the picker's entry came to 80,207 bytes gzipped and the list-only host to 41,109, which is 149 bytes over 40 KiB. 88 KiB and 44 KiB hold both, with room for the 3D view's host in the picker.

The 3D view's entry is measured as `dist/picker.js` is: the file as it is, unminified. It was first given 25 KiB, an estimate made before its cameras, flights, picking and labels were written. With them, with the view from a seat's sorting of its chairs by what the eye sees, with its programs readied before its first frame, with its room's environment made in steps, with the view from a seat's first tilt that shows the stage's front edge, with its step back past its widest field of view, which draws the seat's own chair in its state and keeps over the rows behind, with the lite tier's glow of the stage's dressing, with the lite tier's view from a seat drawing its farther chairs only in the picture, with the step back's climb of at most 1 m a metre, with the step back's keeping clear of the floors of standing areas and decorations on levels above, with a move made while the camera flies starting from the pose drawn last, with the step back's way found again on a venue built again, with the triangle cap of each tier, with a zoom step's chairs sorted for both ends of its flight, with the pin over the seat's own chair while the view from a seat is stepped back, and with a zoom step that stops at the seat's first field of view, at the time of writing, the file is 40,885 bytes gzipped by that measure, and 31,461 bytes gzipped once minified (esbuild's `--minify`), which is what a buyer downloads through a host's build that minifies. 40 KiB holds it, with less than a kilobyte to spare. esbuild keeps a comment among an object's properties and one on a method of a class in the file it writes, and drops the rest: the two the sources had there were moved where it drops them, which made the file 108 bytes smaller gzipped. Its modules import every name of three, and of its addons, from one module of their own (`src/venue3d/three.ts`), so that the file imports three once, under its own names, where it imported it once for each module, under names made up to keep them apart: that made it 335 bytes smaller gzipped.

How they are measured:
- **Gzipped** means Node's `zlib.gzipSync` at its default level, as a server sends a script.
- **The list-only host** is built by Vite, the site's bundler, as an application's build is: minified and tree-shaken. What the host does not import is left out by the bundler's own reading of the code: the size is the same whatever `package.json`'s `sideEffects` says. The test also checks that the map's code is not in it.
- **A `dist/` older than a source it was built from** (any file under `src/` but the tests, or `tsup.config.ts`) is refused, so that a size is never read from a build the sources have left behind.
- **Once minified** means the file as esbuild's `--minify` writes it from its standard input (`esbuild --minify < dist/picker.js`), gzipped as above.
- **The sizes of the build as it is** that this section gives for the picker's entry (in bytes and gzipped) and for the 3D view's entry (gzipped), each as the file is, unminified, are held to the build by the same test: a change of one, made by the sources or by a new version of tsup, which builds both, fails `npm test` until it is written here anew. The list-only host's sizes are not checked, whether Vite minifies it, Vite builds it unminified or esbuild bundles it, because a new version of the bundler makes other bytes from the same sources; nor are the two entries' sizes once minified.

At the time of writing, with the 3D view's host in it, `dist/picker.js` is 361,054 bytes, 89,405 gzipped by the rule's measure, unminified, and 67,913 gzipped once minified (esbuild's `--minify`), which is what a buyer downloads through a host's build that minifies. Beside it, `dist/venue3d/index.js` is 143,871 bytes, 40,885 gzipped by the same measure and 31,461 once minified. The list-only host, which Vite minifies as it builds it, is 155,990 bytes, 41,841 gzipped; built by Vite unminified, it is 58,320 gzipped. Other bundlers make other sizes of the same host: esbuild's minified bundle of it is about 2 KB larger gzipped (44,269). The 3D view's host is left out of the list-only host: the picker registers it with nothing a bundler must keep for a host that makes no picker.

The first rule holds the entry file alone. A host that uses the picker also loads the chunks the entry imports, and code that moves from the entry into a chunk makes this number smaller without making what a host loads smaller. The list-only rule bundles everything on its path and still sees such code. `npm run bench` records the size of every entry of the package beside these, alone and with the chunks it imports, and holds them to nothing.

## The 3D view in a browser

The browser tests of the 3D view (`e2e/venue3d.spec.ts`, the Playwright project `chromium-webgl`: Chromium drawing WebGL with SwiftShader, a renderer in software that draws the same pixels on every machine) open the site's page `/venue3d/` and hold what the view draws, and how the largest chart builds, to the 3D view's own budget. Each run writes what it measured in its output and in the test's annotations:

```sh
npm run build && npm run site:build && npx playwright test --project chromium-webgl
```

What the view draws is what `inspect()` gives: the draw calls and the triangles of its last frame's picture, over the whole venue at its fitted pose in the page's frame, and in the view from a seat. What a frame draws into the full tier's shadow maps is not among them.

| Chart and view | Tier | Draw calls | Triangles | Budget |
|---|---|---|---|---|
| `theatre-50`, the whole venue | lite and full | 22 | 4,100 | 40 calls; 0.6 M triangles on lite, 1.5 M on full |
| `balcony-heights`, the whole venue | lite and full | 22 | 2,240 | 40 calls; as above |
| The arena of 30,000 seats, the whole venue | lite and full | 14 | 594,130 | 80 calls; as above |
| A house of 3,200 seats 48 cm apart, rows 80 cm apart, from seat C-20-20 | full | 19 | 601,090 | 80 calls; 1.5 M triangles |

The arena's whole venue on the lite tier comes within 1% of the lite tier's 0.6 M. In the view from a seat on the full tier, only the chairs in the picture and 10° round it are drawn, the 1,200 nearest the eye in full detail (`docs/picker.md`, "For open-seatmap/venue3d"); by distance alone, the same seat drew about 1.6 M triangles. The full tier draws the chairs it shows twice more, into the house light's shadow map and the stage key's: with those passes, that seat's frame drew 1,957,830 triangles in all. The unit tests (`src/venue3d/seat-view.test.ts`, which count as three culls, by each mesh's bounding sphere) hold the view from a seat, at the seat and stepped back as far as it goes, at its widest field of view, at 800 x 600 and 390 x 600, to the full tier's 1.5 M triangles, the lite tier's 0.6 M and 80 calls on either tier: by that count, the dense house from C-20-20, 6 m back, draws 1.05 M triangles in 23 calls on the full tier, and four of the arena's seats up to 1.40 M in 21. On the lite tier, the chairs within 10 m of the eye go by their distance wherever they stand, as before, and the farther ones are drawn only where they meet the picture widened by 10° on each side, those of the least detail with no contact shadow: the same seats draw at most 0.53 M in that house and 0.58 M at those seats of the arena (Section 236 Row 3 Seat 11, 6 m back), in at most 24 calls, where by distance alone they drew 0.62 M in that house and up to 0.73 M in the arena, over the lite tier's 0.6 M. Other seats of the arena still went over it: at 20 of every 211th seat's 143 at their first look in a picture of 800 x 600, at 37 at their widest field of view, up to 643,960 triangles, and up to 696,522 on a flight from one seat to another. Every choice of the chairs' levels now holds what the scene draws, counted whether in the picture or not, to the tier's cap (`docs/picker.md`), and the unit tests hold the view from every 211th seat of the arena and every 97th of that house, at 800 x 600 and 390 x 600, at its first look, its widest field of view and its full step back, each turned and tilted to the limits too, to 0.6 M on the lite tier, which the arena's seats reach, and 1.5 M on the full tier, which they come within 1.40 M of, and a flight from seat to seat to 0.6 M on the lite tier at each frame.

The arena's build, in a window narrower than 1,024 px, where the page gives no panel, once the map has drawn the arena, on the lite tier: from the mount of the view to its first frame, 249 to 270 ms in seven runs, against a target of 1.5 s, and no task longer than 50 ms, the renderer's own creation set aside: the rest of the mount's task, the build, the programs readied, its end turn, which settles every seat, and its first frame. The mount itself makes the renderer and its WebGL context, one call of the browser's that cannot be split, in the task that loaded the module, and returns before the build begins: it took 37 to 79 ms in fourteen runs, in a task of up to 82 ms, the longest in a fresh browser. The tests time the renderer's own creation as the page sees it, from the call that asks the view's canvas for its context to the return of the last call of WebGL made on that context before the canvas is first sized, which the view does once the renderer's constructor has returned. They record it and hold it to nothing; they hold the rest of the mount's task, its length less the renderer's creation, to 50 ms, and every task after it. The renderer's creation is nearly the whole mount: in seven runs on the arena's page it took 38 to 51 ms of a mount of 39 to 52 ms, and in twenty-one on `theatre-50`'s, 10 to 19 ms of 11 to 20 ms. The mount's task was longer than 50 ms in six of the arena's seven runs, 54 to 55 ms, and 4 to 5 ms of it was not the renderer's creation. A build asks the GPU nothing until the GPU has done what it was handed before the build: the browser's GPU process was still at that work after the mount returned, and the first call of the build that asked the GPU something waited for it, 35 to 49 ms on the full tier in a fresh browser. The build now waits on a fence it asks once a turn, which never waits (`docs/picker.md`, "For open-seatmap/venue3d"): in a fresh browser on the full tier, 64 to 85 ms went by before the GPU was done. Before the venue is handed over, the view compiles every program it draws with, the shadow maps' too on the full tier, and uses each once, so that no frame waits for one: before that, the arena's first frame was one task of 63 to 85 ms, and on `theatre-50` the frame that first drew the chairs, once the sections the view sees were read, held the page for 0.76 s on the lite tier and 0.78 to 2.4 s on the full tier, the compiling of their shaders, which a renderer in software does on the processor. The full tier's room environment was drawn and blurred in one call of three's, which compiled its six programs as it drew: 43 to 51 ms, in a task of up to 61 ms. It is now made in steps, each part's program compiled in a step of its own, then used, and the environment drawn last, 11 to 13 ms in a fresh browser. Now `theatre-50` makes no task longer than 50 ms, the renderer's own creation set aside, from the mount's task to 4 s after its first frame, on both tiers, with motion reduced and not, in seven runs of each: the rest of the mount's task, the build, the room's environment on the full tier, the first frame and the frame that first draws its chairs. Measured on the computer of "The numbers" above, at the time of writing, with no other test running.

The rule of 50 ms is measured there, on the reference machine, and on real devices: where `CI` is unset, as in a run of the browser tests on a maintainer's machine, these tests hold every task of the coming up to 50 ms. GitHub's ubuntu-latest runner, of four virtual processors, draws WebGL with SwiftShader on its processor too, and there one program compile, a single call that cannot be split, took 51 to 136 ms with no other test running. So where `CI` is set, as in CI's `e2e` job, the same tests hold the same tasks to a tripwire of 250 ms, against a gross regression only. Both limits are in `e2e/long-tasks.ts`. On the same runner, with motion on, the view's opening flight lands, and the sections the view sees are read, about 4 s after its first frame, before or after it: the browser's GPU process, drawing the full tier in software for the first time, holds every frame of the page for seconds, with no long task on the page's own thread, and the flight lands on the first frame drawn after its 600 ms. The view keeps its tier there and reads the sections once the flight lands; where `CI` is set, the test of that case waits for the read, and where it is unset, it holds the read to 4 s after the first frame.

On the same runner, two of the project's tests at once share its four virtual processors through the renderer in software: there a task of the view's build took 253 ms, and the test that counts the frames of a held seat's pulsing ring got 3 and 5 in a second, where it asks for more than 5. One at a time there, the longest task took 136 ms and that test passed. So where `CI` is set, the project runs one test at a time (`playwright.config.ts`), and where it is unset, its tests run as many at once as the run has workers.
