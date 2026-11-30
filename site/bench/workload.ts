// The workload the benchmark sets its profile by: a fixed piece of work of
// the kinds the map does, timed in the page before the benchmark runs. Each
// host's time for it, against the reference machine's, sets how much the
// browser slows the page, so that the profile is one processor on every
// host (`scripts/bench.mjs`, `REFERENCE`).
//
// It is not the picker's code, and it must not be. Work of the picker's own
// would move with the code the benchmark measures: a map made twice as slow
// would make it twice as slow too, the browser would be slowed half as much
// to make up for it, and the regression would be calibrated away. So it is
// written here once, and kept as it is: a change to it is a new reference,
// to be recorded again on the reference machine.
//
// What it does, each time, the same:
//   a model    30,000 seats in 100 sections of 15 rows of 20, each an object
//              with an id, a place and a rank; the bounds of each section, a
//              map of the seats by id, and the seats sorted by rank
//   draws      60 frames of two sections at about the scale of the seats
//              level on a canvas of 992 by 1,507 pixels (the scripted
//              profile's): the canvas filled, six sections' bounds filled a
//              quarter opaque, 600 seats drawn as discs filled in one of
//              three colours and ringed, the sections outlined and named;
//              and after each frame one pixel read back, which makes the
//              browser rasterise what was drawn, in software where it has no
//              graphics processor, as it does for the map

/** The frames the workload draws. */
const FRAMES = 60;
/** The canvas it draws on, in pixels: the map's backing store under the scripted profile. */
const WIDTH = 992;
const HEIGHT = 1507;

interface Seat {
  id: string;
  section: number;
  x: number;
  y: number;
  rank: number;
}

/** The model: the seats, the bounds of each section, the seats by id, and the seats by rank. */
function model(): { seats: Seat[]; bounds: number[][]; byId: Map<string, Seat>; byRank: Seat[] } {
  const seats: Seat[] = [];
  const bounds: number[][] = [];
  for (let section = 0; section < 100; section += 1) {
    const angle = (2 * Math.PI * section) / 100;
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    for (let row = 0; row < 15; row += 1) {
      const radius = 9000 + row * 85;
      for (let place = 0; place < 20; place += 1) {
        const turn = angle + ((place - 9.5) * 50) / radius;
        const x = 14000 + radius * Math.cos(turn);
        const y = 12000 + radius * 0.75 * Math.sin(turn);
        seats.push({ id: `S${section}-${String.fromCharCode(65 + row)}-${place + 1}`, section, x, y, rank: Math.round(Math.hypot(x - 14000, y - 12000) / 100) });
        box[0] = Math.min(box[0] as number, x);
        box[1] = Math.min(box[1] as number, y);
        box[2] = Math.max(box[2] as number, x);
        box[3] = Math.max(box[3] as number, y);
      }
    }
    bounds.push(box);
  }
  const byId = new Map(seats.map((seat) => [seat.id, seat]));
  const byRank = [...seats].sort((a, b) => a.rank - b.rank || (a.id < b.id ? -1 : 1));
  return { seats, bounds, byId, byRank };
}

/**
 * The draws: `FRAMES` frames of the first two sections at about the scale of
 * the seats level, panned a little each frame. Each frame fills the canvas,
 * fills each of the first six sections' bounds in a colour a quarter opaque,
 * draws each seat of the two as a disc of 19 pixels' radius, filled and
 * ringed, outlines and names the six sections, and reads one pixel back.
 */
function draws(context: CanvasRenderingContext2D, seats: Seat[], bounds: number[][]): number {
  const colours = ['#1F6FEB', '#8250DF', '#D29922'];
  const shown = seats.filter((seat) => seat.section < 2);
  const [cx, cy] = [((bounds[0]?.[0] as number) + (bounds[1]?.[2] as number)) / 2, ((bounds[0]?.[1] as number) + (bounds[1]?.[3] as number)) / 2];
  let read = 0;
  for (let frame = 0; frame < FRAMES; frame += 1) {
    const scale = 1;
    const [x0, y0] = [cx + (frame % 8) * 12, cy - (frame % 5) * 9];
    const at = (x: number, y: number): [number, number] => [(x - x0) * scale + WIDTH / 2, (y - y0) * scale + HEIGHT / 2];
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.globalAlpha = 1;
    context.fillStyle = '#FFFFFF';
    context.fillRect(0, 0, WIDTH, HEIGHT);
    context.globalAlpha = 0.25;
    for (let section = 0; section < 6; section += 1) {
      const [minX, minY, maxX, maxY] = bounds[section] as number[];
      const [left, top] = at(minX as number, minY as number);
      context.fillStyle = colours[section % 3] as string;
      context.fillRect(left, top, ((maxX as number) - (minX as number)) * scale, ((maxY as number) - (minY as number)) * scale);
    }
    context.globalAlpha = 1;
    context.lineWidth = 2;
    context.strokeStyle = '#57606A';
    for (const seat of shown) {
      const [x, y] = at(seat.x, seat.y);
      context.beginPath();
      context.arc(x, y, 19, 0, 2 * Math.PI);
      context.fillStyle = colours[seat.rank % 3] as string;
      context.fill();
      context.stroke();
    }
    context.font = '28px sans-serif';
    context.fillStyle = '#1F2328';
    for (let section = 0; section < 6; section += 1) {
      const [minX, minY, maxX, maxY] = bounds[section] as number[];
      const [left, top] = at(minX as number, minY as number);
      context.strokeRect(left, top, ((maxX as number) - (minX as number)) * scale, ((maxY as number) - (minY as number)) * scale);
      context.fillText(`Section ${section + 101}`, left + 8, top + 32);
    }
    read += context.getImageData(WIDTH / 2, HEIGHT / 2, 1, 1).data[0] ?? 0;
  }
  return read;
}

/**
 * The time of the workload, once, in milliseconds by `performance.now()`:
 * the model, then the draws on `canvas`, which is made the profile's size.
 */
export function workloadOnce(canvas: HTMLCanvasElement): number {
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const context = canvas.getContext('2d', { willReadFrequently: false });
  if (context === null) throw new Error('the page has no 2D context');
  const started = performance.now();
  const { seats, bounds, byId, byRank } = model();
  const read = draws(context, seats, bounds);
  const took = performance.now() - started;
  // What was made is used, so that no engine can leave it unmade.
  if (byId.size !== 30_000 || byRank.length !== 30_000 || read < 0) throw new Error('the workload made something else');
  return took;
}

/** The times of the workload, `runs` times after one that warms the engine and is not counted. */
export function workload(runs: number): number[] {
  const canvas = document.createElement('canvas');
  workloadOnce(canvas);
  const times: number[] = [];
  for (let run = 0; run < runs; run += 1) times.push(workloadOnce(canvas));
  return times;
}
