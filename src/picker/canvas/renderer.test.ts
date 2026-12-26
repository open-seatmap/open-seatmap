import { describe, expect, it } from 'vitest';
import { splitChart, type ChartIndex, type Level, type Point, type Row, type SeatFlag, type Shape, type Table } from '../../format/index';
import { generateRows } from '../../build/index';
import { generateArena } from '../../samples/arena';
import type { MapDocument } from '../adapter';
import { overlayCategory } from '../documents';
import { defaultTheme } from '../theme';
import { around, arena, built, chartOf, drawState, drawn, expectSound, fitPhone, hit, knownTaken, levelOf, onScreen, row, sample, seat, sectionLevel } from './canvas-rig.test';
import { NUMBERS_FROM_PX, detailOf, dotSide, lodFor, numbersAt } from './lod';
import { drawMark, markExtent, numberFits, type MarkColours, type MarkState } from './marks';
import { addSection, buildModel, tableTop, type ModelLevel, type ModelSection } from './model';
import { ADVANCE, RecordingContext as RecordingContextClass, type Recorded, type RecordingContext } from './recording-context';
import { LABEL_ORDER, NAME_PX, colourOn, draw, inkOn, overlayOf, parseColour, textDirection, themeOn, type Caption, type DrawState } from './renderer';
import { inConvex, seatAt, sectionAt } from './seat-index';
import { fit, type Viewport } from './viewport';

const LOWER = '#1F6FEB';
const UPPER = '#8250DF';

/** The calls that draw, without the values set between them. */
const shapeOf = (context: RecordingContext): string[] => context.ops().filter((op) => !op.startsWith('set ') && op !== 'measureText');

/** The calls of each path stroked in a colour: from its `beginPath` to its `stroke`. */
const strokedPaths = (context: RecordingContext, colour: string): Recorded[][] =>
  context.calls.flatMap((call, at) => {
    if (call.op !== 'stroke' || call.strokeStyle !== colour) return [];
    const begin = context.calls.map((one) => one.op).lastIndexOf('beginPath', at);
    return [context.calls.slice(begin, at)];
  });

/** The `lineTo` calls of the paths stroked in a colour. */
const strokedLines = (context: RecordingContext, colour: string): Recorded[] => strokedPaths(context, colour).flatMap((path) => path.filter((call) => call.op === 'lineTo'));

/** The fills of seats: at full opacity, where the plate of a section under them is faint. */
const seatFills = (context: RecordingContext, colour: string): Recorded[] => context.of('fill').filter((call) => call.fillStyle === colour && call.globalAlpha === 1);

/**
 * A level with one seat on the canvas, S-A-1 at (0, 0), and the viewport that shows it at the seats level: 20 CSS
 * pixels from seat to seat, by the pitch of row B, 50 cm. The other seat of its row, a wheelchair space so that
 * S-A-1 may be a companion seat, and row B are 2,000 pixels off.
 */
function oneSeat(flags: SeatFlag[] = []): { level: ModelLevel; viewport: Viewport } {
  const rows = [row('S-A', 'A', [seat('S-A-1', 0, 0, flags), seat('S-A-2', 5000, 0, ['wheelchair'])]), row('S-B', 'B', [seat('S-B-1', 0, 5000), seat('S-B-2', 50, 5000), seat('S-B-3', 100, 5000)])];
  const { model } = built(chartOf([sectionLevel(rows)]));
  const level = levelOf(model, 'L');
  expect(level.sections[0]?.pitch).toBe(50);
  return { level, viewport: around(0, 0, 0.4, 30, 30) };
}

/** What a draw of the one seat of `oneSeat` records, in a state. */
const seatDrawn = (state: Partial<DrawState>, flags: SeatFlag[] = []): RecordingContext => {
  const { level, viewport } = oneSeat(flags);
  return drawn(level, viewport, drawState(state)).context;
};

/** The section of a level by id. */
const sectionOf = (level: ModelLevel, id: string): ModelSection => {
  const found = level.places.find((place) => place.id === id);
  if (found === undefined) throw new Error(`no place ${id}`);
  return found;
};

/** The outline of a place on the canvas, as flat pairs. */
const outlineOnScreen = (place: ModelSection, viewport: Viewport): Float64Array => {
  const points = new Float64Array(place.outline.length);
  for (let at = 0; at < place.outline.length; at += 2) {
    points[at] = ((place.outline[at] as number) - viewport.x) * viewport.scale;
    points[at + 1] = ((place.outline[at + 1] as number) - viewport.y) * viewport.scale;
  }
  return points;
};

/** The plate of a place on the canvas, as flat pairs: what its rows' letters lie in. */
const plateOnScreen = (place: ModelSection, viewport: Viewport): Float64Array => {
  const plate = place.plate as Float64Array;
  const points = new Float64Array(plate.length);
  for (let at = 0; at < plate.length; at += 2) {
    points[at] = ((plate[at] as number) - viewport.x) * viewport.scale;
    points[at + 1] = ((plate[at + 1] as number) - viewport.y) * viewport.scale;
  }
  return points;
};

/** Whether the box the stand-in measures for a recorded `fillText` lies inside an outline on the canvas. */
const textInside = (call: Recorded, outline: Float64Array): boolean => {
  const [text, x, y] = call.args as [string, number, number];
  const size = Number(/(\d+(?:\.\d+)?)px/.exec(call.font)?.[1]);
  const half = ([...text].length * size * ADVANCE) / 2;
  return [
    [x - half, y - size / 2],
    [x + half, y - size / 2],
    [x + half, y + size / 2],
    [x - half, y + size / 2],
  ].every(([px, py]) => inConvex(outline, px as number, py as number));
};

describe('the levels of detail on the arena', () => {
  it('at fit zoom on a 412 by 915 viewport the draw makes 100 section paths and 0 seat marks', () => {
    const level = levelOf(arena().model, 'arena');
    const viewport = fitPhone(level);
    expect(lodFor(level.sections[0]!.pitch * viewport.scale)).toBe('sections');
    const { counts, context } = drawn(level, viewport);
    expect(counts).toEqual({ sections: 100, seats: 0 });
    // A path filled in a tier's colour for every section, and no seat's circle or square.
    expect(context.of('fill').filter((call) => call.fillStyle === LOWER || call.fillStyle === UPPER)).toHaveLength(100);
    expect(context.of('arc')).toHaveLength(0);
    expect(context.of('rect')).toHaveLength(0);
    expectSound(context, 4000);
  });

  it('at the seats level over one section it draws more than 0 and fewer than 2,000 seats', () => {
    const { model, index } = arena();
    const level = levelOf(model, 'arena');
    const [minX, minY, maxX, maxY] = index.levels[0]!.sections![0]!.bounds;
    const viewport = around((minX + maxX) / 2, (minY + maxY) / 2, 10.5 / 50);
    expect(lodFor(level.sections[0]!.pitch * viewport.scale)).toBe('seats');
    const { counts, context } = drawn(level, viewport);
    expect(counts.seats).toBeGreaterThan(0);
    expect(counts.seats).toBeLessThan(2000);
    // Each seat a circle of its own in the path, but for the wheelchair and companion seats.
    expect(context.of('arc').length + context.of('rect').length + context.of('closePath').length).toBeGreaterThanOrEqual(counts.seats);
    expectSound(context, 20 * counts.seats + 1000);
  });

  it('at the dots level a free seat is a small square and a taken one a stroke with no square', () => {
    const { model } = built(chartOf([sectionLevel([row('S-A', 'A', [seat('S-A-1', 0, 0), seat('S-A-2', 50, 0)])])]));
    const level = levelOf(model, 'L');
    // 6 CSS pixels from seat to seat.
    const viewport = around(25, 0, 6 / 50, 200, 200);
    expect(lodFor(50 * viewport.scale)).toBe('dots');
    const free = drawn(level, viewport).context;
    const taken = drawn(level, viewport, drawState({ taken: { S: new Set(['S-A-1', 'S-A-2']) } })).context;
    expect(free.of('rect')).toHaveLength(2);
    expect(taken.of('rect')).toHaveLength(0);
    expect(strokedLines(taken, defaultTheme.seatTaken)).toHaveLength(2);
  });
});

describe('the state of a seat', () => {
  it('a taken seat and a free seat produce different call sequences, not only different fill styles', () => {
    const free = seatDrawn({});
    const taken = seatDrawn({ taken: { S: new Set(['S-A-1']) } });
    expect(shapeOf(taken)).not.toEqual(shapeOf(free));
    // Free: the seat's circle filled in its category's colour. Taken: its circle filled in the taken fill, and an × over it.
    expect(seatFills(free, LOWER)).toHaveLength(1);
    expect(seatFills(taken, LOWER)).toHaveLength(0);
    expect(seatFills(taken, defaultTheme.seatTakenFill)).toHaveLength(1);
    const stroke = taken.of('stroke').filter((call) => call.strokeStyle === defaultTheme.seatTaken);
    expect(stroke).toHaveLength(1);
    expect(taken.of('arc')).toHaveLength(1);
    expect(strokedLines(taken, defaultTheme.seatTaken)).toHaveLength(2);
  });

  it("a taken seat's × is in the theme's colour for a taken seat, #818B98 by default, its disc in seatTakenFill, and both follow a theme that changes them", () => {
    expect(defaultTheme.seatTaken).toBe('#818B98');
    const taken = seatDrawn({ taken: { S: new Set(['S-A-1']) } });
    expect(taken.of('stroke').map((call) => call.strokeStyle)).toContain('#818B98');
    expect(seatFills(taken, defaultTheme.seatTakenFill)).toHaveLength(1);
    const themed = seatDrawn({ taken: { S: new Set(['S-A-1']) }, theme: { ...defaultTheme, seatTaken: '#123456', seatTakenFill: '#654321' } });
    expect(themed.of('stroke').map((call) => call.strokeStyle)).toContain('#123456');
    expect(themed.of('stroke').map((call) => call.strokeStyle)).not.toContain('#818B98');
    expect(seatFills(themed, '#654321')).toHaveLength(1);
    expect(seatFills(themed, defaultTheme.seatTakenFill)).toHaveLength(0);
  });

  it("each state draws a sequence of its own: free, taken, the buyer's, on its way in, and on its way out", () => {
    const seats = new Set(['S-A-1']);
    const sequences = {
      free: shapeOf(seatDrawn({})),
      taken: shapeOf(seatDrawn({ taken: { S: seats } })),
      yours: shapeOf(seatDrawn({ yours: seats })),
      pending: shapeOf(seatDrawn({ pending: seats })),
      releasing: shapeOf(seatDrawn({ yours: seats, releasing: seats })),
    };
    expect(new Set(Object.values(sequences).map((ops) => ops.join(' '))).size).toBe(5);
  });

  it('the store\'s state decides as the list does: on its way in, then out, then held, then taken', () => {
    const seats = new Set(['S-A-1']);
    const yours = shapeOf(seatDrawn({ yours: seats }));
    const pending = shapeOf(seatDrawn({ pending: seats }));
    const releasing = shapeOf(seatDrawn({ yours: seats, releasing: seats }));
    // Every document lists the buyer's seats as taken: the hold wins.
    expect(shapeOf(seatDrawn({ yours: seats, taken: { S: seats } }))).toEqual(yours);
    expect(shapeOf(seatDrawn({ pending: seats, taken: { S: seats } }))).toEqual(pending);
    expect(shapeOf(seatDrawn({ pending: seats, releasing: seats, yours: seats }))).toEqual(pending);
    expect(shapeOf(seatDrawn({ releasing: seats, yours: seats, taken: { S: seats } }))).toEqual(releasing);
    // The buyer's seat: filled in the buyer's colour, with a tick in the background's.
    const mine = seatDrawn({ yours: seats });
    expect(mine.of('fill').map((call) => call.fillStyle)).toContain(defaultTheme.seatYours);
    expect(mine.of('stroke').map((call) => call.strokeStyle)).toContain(defaultTheme.background);
    // On its way out: in its category's colour, with a dashed ring in the colour of a taken seat's ×.
    const out = seatDrawn({ yours: seats, releasing: seats });
    expect(out.of('fill').map((call) => call.fillStyle)).toContain(LOWER);
    expect(out.of('stroke').filter((call) => call.strokeStyle === defaultTheme.seatTaken && call.lineDash.length > 0)).toHaveLength(1);
    // On its way in: a dashed ring and a dot, in the colour of a seat that is pending.
    const going = seatDrawn({ pending: seats });
    expect(going.of('stroke').filter((call) => call.strokeStyle === defaultTheme.seatPending && call.lineDash.length > 0)).toHaveLength(1);
    expect(going.of('fill').map((call) => call.fillStyle)).toContain(defaultTheme.seatPending);
    // The focused seat and the hovered one are marks of a free seat: over any other state they draw that state.
    // The two have the same calls, a fill and a ring, of other colours and sizes: told apart by what each is painted with.
    const painted = (change: Partial<DrawState>): string => JSON.stringify(paintsFor(seatDrawn(change).calls));
    expect(new Set([painted({ focused: 'S-A-1' }), painted({ hover: 'S-A-1' }), painted({})]).size).toBe(3);
    expect(painted({ focused: 'S-A-1', hover: 'S-A-1' })).toBe(painted({ focused: 'S-A-1' }));
    for (const other of [{ yours: seats }, { taken: { S: seats } }, { pending: seats }, { releasing: seats, yours: seats }] as Partial<DrawState>[]) {
      expect(painted({ ...other, focused: 'S-A-1' })).toBe(painted(other));
      expect(painted({ ...other, hover: 'S-A-1' })).toBe(painted(other));
    }
    // Absent, null or another seat's id: neither mark.
    for (const other of [null, 'S-A-2', undefined]) expect(painted({ focused: other, hover: other })).toBe(painted({}));
  });

  it('a seat radius that is no number above zero draws and hits as the default 0.38', () => {
    const { level, viewport } = oneSeat();
    const radii = (seatRadius: number | undefined): number[] => drawn(level, viewport, seatRadius === undefined ? {} : { seatRadius }).context.of('arc').map((call) => call.args[2] as number);
    const plain = radii(undefined);
    expect(plain).toEqual([0.38 * 20]);
    for (const share of [0, -0.3, Number.NaN, Infinity, -Infinity]) {
      expect(radii(share), String(share)).toEqual(plain);
      expect(detailOf(level.places[0] as ModelSection, viewport.scale, knownTaken(level), undefined, share).radius, String(share)).toBe(0.38 * 20);
    }
    expect(radii(0.26)).toEqual([0.26 * 20]);
  });

  it('a seat just off the canvas whose bar or ring reaches onto it is drawn: the cull margin is as far as a mark reaches', () => {
    // A seat with a restricted view at 64 px from seat to seat, its middle 33.5 px below the canvas: its bar, 1.35r over
    // it and 2.9 px thick at r = 24.32, reaches 0.8 px onto the canvas.
    const { level } = oneSeat(['restricted_view']);
    const scale = 64 / 50;
    const below: Viewport = { x: -100 / scale, y: -(200 + 33.5) / scale, scale, width: 200, height: 200 };
    const { counts, context } = drawn(level, below);
    expect(counts.seats).toBe(1);
    const bar = strokedLines(context, defaultTheme.text);
    expect(bar).toHaveLength(1);
    const width = context.of('stroke').find((call) => call.strokeStyle === defaultTheme.text)?.lineWidth as number;
    expect((bar[0]?.args[1] as number) - width / 2).toBeLessThan(200);
    // The focused ring about a wheelchair space at the least mark, r = 2.6 at 10 px and 0.26: its edge 7.22 px out.
    const space = oneSeat(['wheelchair']).level;
    const small = 10 / 50;
    const left: Viewport = { x: 7.17 / small, y: -100 / small, scale: small, width: 200, height: 200 };
    const ring = drawn(space, left, { seatRadius: 0.26, focused: 'S-A-1' });
    expect(ring.counts.seats).toBe(1);
    expect(ring.context.of('stroke').filter((call) => call.strokeStyle === defaultTheme.seatYours)).toHaveLength(1);
  });

  it('one seat drawn by the map is drawn as drawMark draws it, in every state, with every flag and at both shares', () => {
    const seats = new Set(['S-A-1']);
    const states: [MarkState, Partial<DrawState>][] = [
      ['free', {}],
      ['hover', { hover: 'S-A-1' }],
      ['focused', { focused: 'S-A-1' }],
      ['yours', { yours: seats }],
      ['pending', { pending: seats }],
      ['releasing', { yours: seats, releasing: seats }],
      ['taken', { taken: { S: seats } }],
    ];
    const colours: MarkColours = { fill: LOWER, text: defaultTheme.text, background: defaultTheme.background, seatYours: defaultTheme.seatYours, seatPending: defaultTheme.seatPending, seatTaken: defaultTheme.seatTaken, seatTakenFill: defaultTheme.seatTakenFill };
    let compared = 0;
    for (const flags of [[], ['wheelchair'], ['companion'], ['restricted_view'], ['wheelchair', 'restricted_view'], ['companion', 'restricted_view']] as SeatFlag[][]) {
      const { level, viewport } = oneSeat(flags);
      const place = level.places[0] as ModelSection;
      for (const [state, change] of states) {
        for (const share of [0.38, 0.26]) {
          const { context } = drawn(level, viewport, { ...change, seatRadius: share });
          const r = detailOf(place, viewport.scale, knownTaken(level), undefined, share).radius;
          const reference = new RecordingContextClass();
          drawMark(reference, ...onScreen(viewport, 0, 0), r, { state, flags, colours });
          const expected = paintsFor(reference.calls);
          const got = paintsFor(context.calls);
          const start = got.findIndex((paint) => JSON.stringify(paint) === JSON.stringify(expected[0]));
          expect(start, `${state} ${flags.join()} ${share}`).toBeGreaterThan(0);
          expect(got.slice(start, start + expected.length), `${state} ${flags.join()} ${share}`).toEqual(expected);
          // And nothing more of the seat after it.
          expect(got.slice(start + expected.length)).toEqual([]);
          compared += 1;
        }
      }
    }
    expect(compared).toBe(84);
  });

  it("the hovered and the focused seat are painted after every other seat's mark, the focused one last, so that their rings lie over a neighbour's", () => {
    // A row of seven seats, one in each state, 12 px apart at 0.26: the ring of the buyer's seat reaches 4.9 px from the
    // focused seat's middle, across its ring, from 5.4 to 7.9 px.
    const states: [string, MarkState][] = [
      ['S-A-1', 'yours'],
      ['S-A-2', 'focused'],
      ['S-A-3', 'taken'],
      ['S-A-4', 'hover'],
      ['S-A-5', 'pending'],
      ['S-A-6', 'releasing'],
      ['S-A-7', 'free'],
    ];
    const level = levelOf(built(chartOf([sectionLevel([row('S-A', 'A', states.map(([id], k) => seat(id, k * 50, 0)))])])).model, 'L');
    const viewport = around(150, 0, 12 / 50, 200, 60);
    const { context } = drawn(level, viewport, {
      yours: new Set(['S-A-1', 'S-A-6']),
      releasing: new Set(['S-A-6']),
      pending: new Set(['S-A-5']),
      taken: { S: new Set(['S-A-3']) },
      focused: 'S-A-2',
      hover: 'S-A-4',
      seatRadius: 0.26,
    });
    const middles = states.map(([, state], k) => ({ state, at: onScreen(viewport, k * 50, 0) }));
    // Each path filled or stroked, by the seat whose mark it is: the one every point of it lies near, within 0.75 pitch.
    const painted: MarkState[] = [];
    let path: Recorded[] = [];
    for (const call of context.calls) {
      if (call.op === 'beginPath') path = [];
      else if (call.op === 'fill' || call.op === 'stroke') {
        const points = path.flatMap((one) => (one.op === 'closePath' ? [] : [[one.args[0] as number, one.args[1] as number]]));
        const owner = middles.find(({ at: [x, y] }) => points.length > 0 && points.every(([px, py]) => Math.hypot((px as number) - x, (py as number) - y) <= 9));
        if (owner !== undefined) painted.push(owner.state);
      } else path.push(call);
    }
    expect(new Set(painted)).toEqual(new Set(states.map(([, state]) => state)));
    const last = (states: MarkState[]): number => Math.max(...states.map((state) => painted.lastIndexOf(state)));
    const first = (state: MarkState): number => painted.indexOf(state);
    expect(first('hover')).toBeGreaterThan(last(['free', 'releasing', 'taken', 'pending', 'yours']));
    expect(first('focused')).toBeGreaterThan(last(['free', 'releasing', 'taken', 'pending', 'yours', 'hover']));
  });

  it('at the seats level a wheelchair space, a companion seat and a restricted-view seat each draw a mark of their own, by shape and not by colour', () => {
    const plain = seatDrawn({});
    const wheelchair = seatDrawn({}, ['wheelchair']);
    const companion = seatDrawn({}, ['companion']);
    const restricted = seatDrawn({}, ['restricted_view']);
    const both = seatDrawn({}, ['wheelchair', 'companion']);
    const sequences = [plain, wheelchair, companion, restricted].map((context) => shapeOf(context).join(' '));
    expect(new Set(sequences).size).toBe(4);
    // The same fill colour for every one of them: the mark is in the shape.
    for (const context of [plain, wheelchair, companion, restricted]) expect(seatFills(context, LOWER)).toHaveLength(1);
    const inSeatColour = (call: Recorded): boolean => call.op === 'fill' && call.fillStyle === LOWER && call.globalAlpha === 1;
    expect(pick(shapesIn(plain, inSeatColour))).toEqual({ circles: 1, squares: 0, diamonds: 0 });
    expect(pick(shapesIn(wheelchair, inSeatColour))).toEqual({ circles: 0, squares: 1, diamonds: 0 });
    expect(pick(shapesIn(companion, inSeatColour))).toEqual({ circles: 0, squares: 0, diamonds: 1 });
    // No rounded corner in the plain seat's mark: the only ones drawn are the plate's under it, at the plates' strength.
    const markCorners = plain.calls.flatMap((call, at) => (call.op === 'fill' && call.globalAlpha === 1 ? plain.calls.slice(plain.ops().lastIndexOf('beginPath', at), at).filter((one) => one.op === 'arcTo') : []));
    expect(markCorners).toHaveLength(0);
    expect(plain.of('arcTo')).toHaveLength(4);
    // The wheelchair space's figure over it, in the background's colour: a head, and a body with a wheel.
    expect(shapesIn(wheelchair, (call) => call.op === 'fill' && call.fillStyle === defaultTheme.background).circles).toBe(1);
    expect(shapesIn(wheelchair, (call) => call.op === 'stroke' && call.strokeStyle === defaultTheme.background)).toMatchObject({ lines: 1, arcs: 1 });
    // A bar over the seat, in the colour of text.
    const bar = strokedLines(restricted, defaultTheme.text);
    expect(bar).toHaveLength(1);
    expect((bar[0]?.args[1] as number) < 100).toBe(true);
    // A seat with both flags is the wheelchair space it is.
    expect(shapeOf(both)).toEqual(shapeOf(wheelchair));
    // The shape stays whatever the state: a taken wheelchair space is a square in the taken fill, with the × and no figure.
    const takenSpace = seatDrawn({ taken: { S: new Set(['S-A-1']) } }, ['wheelchair']);
    expect(pick(shapesIn(takenSpace, (call) => call.op === 'fill' && call.fillStyle === defaultTheme.seatTakenFill))).toEqual({ circles: 0, squares: 1, diamonds: 0 });
    expect(takenSpace.of('stroke').filter((call) => call.strokeStyle === defaultTheme.seatTaken)).toHaveLength(1);
    expect(takenSpace.calls.filter((call) => (call.op === 'fill' || call.op === 'stroke') && (call.op === 'fill' ? call.fillStyle : call.strokeStyle) === defaultTheme.background)).toEqual([]);
  });
});

describe('what is known of a place', () => {
  it('a place whose taken seats are not known is drawn whole at every level of detail, and none of its seats is hit', () => {
    const { model } = built(sample('club-12'));
    const level = levelOf(model, 'ground');
    const s1 = sectionOf(level, 'S1').seats!;
    const near = around(5, 4.5, 60, 800, 400);
    const dots = around(5, 4.5, 6, 800, 400);
    expect(level.places.every((place) => lodFor(place.pitch * near.scale) === 'seats')).toBe(true);
    // Nothing known: every place is its wedge, at the seats level as at the dots level, and no seat is found.
    for (const viewport of [near, dots]) {
      const { counts, context } = drawn(level, viewport, { taken: {} }, false);
      expect(counts).toEqual({ sections: level.places.length, seats: 0 });
      expect(context.of('arc')).toEqual([]);
    }
    const nothing = { taken: {} };
    for (let at = 0; at < s1.count; at += 1) expect(seatAt(level, near, ...onScreen(near, s1.x[at] as number, s1.y[at] as number), nothing)).toBeNull();
    // S1 known, with nothing taken: its seats are drawn and found, and those of S2 and of the table are not.
    const one = { taken: { S1: new Set<string>() } };
    expect(drawn(level, near, one, false).counts.seats).toBe(s1.count);
    expect(seatAt(level, near, ...onScreen(near, 1, 4), one)).toBe('S1-A-1');
    expect(seatAt(level, near, ...onScreen(near, 6, 4), one)).toBeNull();
    expect(seatAt(level, near, ...onScreen(near, 9, 4), one)).toBeNull();
    // The key must be the place's own: one every object has is not an entry.
    const inherited = { taken: Object.create({ S1: new Set<string>() }) as Record<string, ReadonlySet<string>> };
    expect(drawn(level, near, inherited, false).counts.seats).toBe(0);
  });
});

describe('colours', () => {
  it("an overlay's category colours the seat", () => {
    const { model } = built(sample('club-12'));
    const level = levelOf(model, 'ground');
    const viewport = fitPhone(level);
    const colours = { A: '#1F6FEB', VIP: '#AA0000' };
    const plain = drawn(level, viewport, drawState({ categoryColors: colours })).context;
    expect(plain.of('fill').filter((call) => call.fillStyle === '#AA0000')).toHaveLength(0);
    const overlay = { seats: { 'S1-A-1': 'VIP' } };
    const one = drawn(level, viewport, drawState({ categoryColors: colours, overlay })).context;
    // The one seat in a group of its own, filled in the overlay's category's colour.
    const red = one.of('fill').filter((call) => call.fillStyle === '#AA0000');
    expect(red).toHaveLength(1);
    const redAt = one.calls.lastIndexOf(red[0] as Recorded);
    const path = one.calls.slice(one.calls.map((call) => call.op).lastIndexOf('beginPath', redAt), redAt).filter((call) => call.op === 'arc' || call.op === 'rect' || call.op === 'closePath');
    expect(path).toHaveLength(1);
    // A section named by the overlay: its seats and, at the sections level, its wedge.
    const sections = { sections: { S2: 'VIP' } };
    const wholeSeats = drawn(level, viewport, drawState({ categoryColors: colours, overlay: sections })).context;
    const s2 = wholeSeats.calls.filter((call) => call.op === 'fill' && call.fillStyle === '#AA0000');
    expect(s2.length).toBeGreaterThan(0);
    const far: Viewport = { ...viewport, scale: 3.5, x: viewport.x, y: viewport.y };
    expect(lodFor(level.sections[1]!.pitch * far.scale)).toBe('sections');
    const wedges = drawn(level, far, drawState({ categoryColors: colours, overlay: sections })).context;
    expect(wedges.of('fill').filter((call) => call.fillStyle === '#AA0000')).toHaveLength(1);
    // An overlay that has not its shape is not read.
    for (const bad of ['VIP', ['VIP'], { seats: 'VIP' }, { seats: { 'S1-A-1': 7 } }, null]) {
      const context = drawn(level, viewport, drawState({ categoryColors: colours, overlay: bad })).context;
      expect(context.of('fill').filter((call) => call.fillStyle === '#AA0000'), JSON.stringify(bad)).toHaveLength(0);
    }
  });

  it('the overlay is read as the store reads it', () => {
    const shapes: unknown[] = [
      { seats: { s1: 'X' }, sections: { p1: 'Y' } },
      { seats: { s1: '' } },
      { sections: { p1: 'Y' } },
      { seats: ['X'], sections: 'Y' },
      JSON.parse('{"seats":{"__proto__":"X"},"sections":{"constructor":"Y"}}'),
      { seats: { constructor: 3 } },
      'overlay',
      [],
      null,
    ];
    const asked: [string, string][] = [
      ['p1', 's1'],
      ['p2', 's2'],
      ['constructor', '__proto__'],
      ['p1', 'constructor'],
    ];
    for (const overlay of shapes) {
      const read = overlayOf(overlay);
      for (const [placeId, seatId] of asked) {
        expect(read(placeId, seatId), `${JSON.stringify(overlay)} ${placeId} ${seatId}`).toBe(overlayCategory({ overlay } as unknown as MapDocument, placeId, seatId));
      }
    }
  });

  it("a category's colour is the theme's, else the store's, else the chart's, else the theme's colour of a free seat", () => {
    const fills = (state: Partial<DrawState>): string[] => seatDrawn(state).of('fill').map((call) => call.fillStyle);
    expect(fills({})).toContain(LOWER);
    expect(fills({ categoryColors: { A: '#111111' } })).toContain('#111111');
    expect(fills({ categoryColors: { A: '#111111' }, theme: { ...defaultTheme, categoryColors: { A: '#222222' } } })).toContain('#222222');
    expect(fills({ categoryColors: { A: '#111111' }, theme: { ...defaultTheme, categoryColors: { A: '#222222' } } })).not.toContain('#111111');
    // A category the chart has no colour for, though every object has a key of its name.
    const { level, viewport } = oneSeat();
    level.sections[0]!.seats!.categories[0] = 'toString';
    expect(seatFills(drawn(level, viewport).context, defaultTheme.seatFree)).toHaveLength(1);
  });

  it('a place or a standing area with nothing free is outlined dashed, with the colours of categories and without them', () => {
    const level = levelOf(arena().model, 'arena');
    const free = { S101: { LOWER: 0 }, S102: { LOWER: 300 }, floor: { FLOOR: 0 } };
    for (const theme of [defaultTheme, { ...defaultTheme, noCategoryColors: true }]) {
      const { context } = drawn(level, fitPhone(level), { free, theme });
      // The strokes of outlines: of a path of four corners or more, in the colour of a section's edge.
      const outlines = context.calls.filter((call, at) => {
        if (call.op !== 'stroke' || call.strokeStyle !== defaultTheme.sectionStroke) return false;
        const begin = context.calls.map((one) => one.op).lastIndexOf('beginPath', at);
        return context.calls.slice(begin, at).filter((one) => one.op === 'lineTo').length >= 3;
      });
      const dashed = outlines.filter((call) => call.lineDash.length > 0);
      // S101 and the floor have nothing free; every other place is outlined solid.
      expect(dashed.length, String(theme.noCategoryColors)).toBe(2);
      expect(outlines.length - dashed.length).toBeGreaterThanOrEqual(99);
    }
  });

  it('at the sections level a section with no free seat is drawn fainter than one that is all free', () => {
    const level = levelOf(arena().model, 'arena');
    const free = { S101: { LOWER: 300 }, S102: { LOWER: 0 }, S103: { LOWER: 150, OTHER: -5 } };
    const { context } = drawn(level, fitPhone(level), drawState({ free }));
    const wedges = context.of('fill').filter((call) => call.fillStyle === LOWER);
    // In the order of the level: 101, 102, 103, then the rest, of which nothing is known.
    expect(wedges.slice(0, 4).map((call) => call.globalAlpha)).toEqual([1, 0.25, 0.25 + 0.75 * 0.5, 1]);
  });
});

/** A section of five rows, one for each state, of six seats: plain, wheelchair, companion, restricted view, and the first two of those with a restricted view too. */
function statesLevel(): { level: ModelLevel; state: Partial<DrawState> } {
  const states = ['free', 'taken', 'yours', 'pending', 'releasing'];
  const flags: SeatFlag[][] = [[], ['wheelchair'], ['companion'], ['restricted_view'], ['wheelchair', 'restricted_view'], ['companion', 'restricted_view']];
  const rows = states.map((name, r) => row(`S-${name}`, name.slice(0, 1).toUpperCase(), flags.map((one, k) => seat(`S-${name}-${k}`, 100 + 50 * k, 100 + 60 * r, one))));
  const level = levelOf(built(chartOf([sectionLevel(rows)])).model, 'L');
  const ids = (name: string): string[] => flags.map((_, k) => `S-${name}-${k}`);
  return { level, state: { taken: { S: new Set(ids('taken')) }, yours: new Set([...ids('yours'), ...ids('releasing')]), pending: new Set(ids('pending')), releasing: new Set(ids('releasing')) } };
}

/**
 * A theatre made with the format's builders: Stalls of 12 rows of 24 seats, Circle of 8 rows of 24, Box A of one row
 * of 2, and a stage; and any more shapes asked for.
 */
function theatre(more: Shape[] = []): ModelLevel {
  const shape = (idPrefix: string, origin: [number, number], rows: number, seatsPerRow: number): Row[] =>
    generateRows({ idPrefix, origin, rows, seatsPerRow, seatPitch: 50, rowPitch: 85, angle: 0, curvature: 0, rowLabels: { kind: 'letter', start: 'A' }, seatLabels: { kind: 'number', start: 1, step: 1 }, rank: 1 });
  const sections = [
    { id: 'ST', name: 'Stalls', defaultCategory: 'A', rows: shape('ST', [0, 300], 12, 24) },
    { id: 'CI', name: 'Circle', defaultCategory: 'A', rows: shape('CI', [0, 1500], 8, 24) },
    { id: 'BA', name: 'Box A', defaultCategory: 'A', rows: shape('BA', [1400, 400], 1, 2) },
  ];
  const stage: Shape = { kind: 'stage', label: 'Stage', points: [[200, 0], [1000, 0], [1000, 180], [200, 180]] };
  return levelOf(built(chartOf([{ id: 'L', name: 'Theatre', sections, shapes: [stage, ...more] }])).model, 'L');
}

/** Whether an `arc` goes all the way round. */
const wholeArc = (call: Recorded): boolean => call.op === 'arc' && (call.args[4] as number) - (call.args[3] as number) >= 2 * Math.PI;

/**
 * The shapes of the paths that end in a fill or a stroke matching `ends`, each part of a path from its `moveTo`: a
 * circle (an arc all the way round), a square (four rounded corners on a box's corners), a diamond (four rounded
 * corners on its axes), a line (straight lines alone) and an arc (a part of a circle, with lines or without).
 */
function shapesIn(context: RecordingContext, ends: (call: Recorded) => boolean): { circles: number; squares: number; diamonds: number; lines: number; arcs: number } {
  const found = { circles: 0, squares: 0, diamonds: 0, lines: 0, arcs: 0 };
  const classify = (part: Recorded[]): void => {
    if (part.length === 0) return;
    const corners = part.filter((one) => one.op === 'arcTo');
    if (part.some(wholeArc)) found.circles += 1;
    else if (corners.length === 4) {
      const xs = new Set(corners.map((one) => Math.round((one.args[0] as number) * 1e6)));
      const ys = new Set(corners.map((one) => Math.round((one.args[1] as number) * 1e6)));
      if (xs.size === 2 && ys.size === 2) found.squares += 1;
      else found.diamonds += 1;
    } else if (part.some((one) => one.op === 'arc')) found.arcs += 1;
    else if (part.some((one) => one.op === 'lineTo')) found.lines += 1;
  };
  let parts: Recorded[][] = [];
  for (const call of context.calls) {
    if (call.op === 'beginPath') parts = [];
    else if (call.op === 'moveTo') parts.push([call]);
    else if (call.op === 'fill' || call.op === 'stroke') {
      if (ends(call)) parts.forEach(classify);
    } else if (['lineTo', 'arc', 'arcTo', 'quadraticCurveTo', 'closePath', 'rect'].includes(call.op)) {
      if (parts.length === 0) parts.push([]);
      (parts[parts.length - 1] as Recorded[]).push(call);
    }
  }
  return found;
}

/** The counts of circles, squares and diamonds of `shapesIn`. */
const pick = ({ circles, squares, diamonds }: { circles: number; squares: number; diamonds: number }): { circles: number; squares: number; diamonds: number } => ({ circles, squares, diamonds });

/** Each path filled or stroked, from its `beginPath`: its calls with their arguments, and the values it was painted with. */
function paintsFor(calls: Recorded[]): unknown[] {
  const paints: unknown[] = [];
  let path: { op: string; args: unknown[] }[] = [];
  for (const call of calls) {
    if (call.op === 'beginPath') path = [];
    else if (call.op === 'fill') paints.push({ op: 'fill', fillStyle: call.fillStyle, globalAlpha: call.globalAlpha, path });
    else if (call.op === 'stroke') paints.push({ op: 'stroke', strokeStyle: call.strokeStyle, globalAlpha: call.globalAlpha, lineWidth: call.lineWidth, lineDash: call.lineDash, lineCap: call.lineCap, lineJoin: call.lineJoin, path });
    else if (['moveTo', 'lineTo', 'arc', 'arcTo', 'quadraticCurveTo', 'closePath', 'rect'].includes(call.op)) path.push({ op: call.op, args: call.args });
  }
  return paints;
}

describe('what each mark is drawn with', () => {
  it('a seat is drawn at the point the chart gives it', () => {
    const level = levelOf(built(sample('balcony-2-levels')).model, 'balcony');
    const viewport = fitPhone(level);
    // By hand: the plates reach 1.6 pitches, 80, past the rows' ends at 100 and 750, so the level is 810 wide and 170
    // high (the rail at 40, the wedges to 210): scale min(364 / 810, 867 / 170) = 0.449383, x = 425 - 206 / scale,
    // y = 125 - 457.5 / scale. The seat at (200, 100) is at (104.889, 446.265).
    expect(viewport.scale).toBeCloseTo(364 / 810, 9);
    const arcs = drawn(level, viewport).context.of('arc').map((call) => call.args as number[]);
    const expected: [number, number][] = [
      [104.889, 446.265],
      [(250 - viewport.x) * viewport.scale, (160 - viewport.y) * viewport.scale],
      [(700 - viewport.x) * viewport.scale, (100 - viewport.y) * viewport.scale],
    ];
    for (const [x, y] of expected) expect(arcs.some(([ax, ay]) => Math.abs((ax as number) - x) < 0.001 && Math.abs((ay as number) - y) < 0.001), `${x}, ${y}`).toBe(true);
  });

  it("a level is never given another level's tables, neither drawn nor hit", () => {
    const table = (id: string): Table => ({ id, name: `Table ${id}`, defaultCategory: 'A', seats: [0, 1, 2, 3].map((k) => seat(`${id}-${k + 1}`, 100 * Math.cos((k * Math.PI) / 2), 100 * Math.sin((k * Math.PI) / 2))) });
    const { model } = built(chartOf([
      { id: 'one', name: 'One', tables: [table('T1')] },
      { id: 'two', name: 'Two', tables: [table('T2')] },
    ]));
    for (const [id, own] of [['one', 'T1'], ['two', 'T2']] as const) {
      const level = levelOf(model, id);
      expect(level.places.map((place) => place.id)).toEqual([own]);
      const viewport = around(0, 0, 0.2, 400, 400);
      expect(drawn(level, viewport).counts).toEqual({ sections: 1, seats: 4 });
      expect(hit(level, viewport, ...onScreen(viewport, 100, 0))).toBe(`${own}-1`);
    }
  });

  it("every colour a draw uses is one of the theme's, a category's, or the stated fallback of a label, at every site", () => {
    const theme = { ...defaultTheme, background: '#FEFDFC', text: '#010203', seatFree: '#A1A2A3', seatTaken: '#B1B2B3', seatYours: '#C1C2C3', seatPending: '#D1D2D3', sectionStroke: '#E1E2E3', focusRing: '#F1F2F3', seatTakenFill: '#91929A', stageFill: '#C5C6C7', stageText: '#2B2C2D' };
    const tokens = [theme.background, theme.text, theme.seatFree, theme.seatTaken, theme.seatYours, theme.seatPending, theme.sectionStroke, theme.seatTakenFill, theme.stageFill];
    const { level, state } = statesLevel();
    const arenaLevel = levelOf(arena().model, 'arena');
    const categories = [...Object.values(level.chartColors), ...Object.values(arenaLevel.chartColors)];
    // Black and white are the stated fallback of a label, and of nothing else; the stage's label is in its own colour,
    // and a row's letter in the muted one.
    const allowed = new Set([...tokens, ...categories]);
    const forLabels = new Set([...tokens, theme.stageText, theme.textMuted, '#000000', '#FFFFFF']);
    const used = new Set<string>();
    // A seat whose category has no colour anywhere: the theme's colour of a free seat.
    const overlay = { seats: { 'S-free-0': 'NONE' } };
    const draws = [around(225, 220, 20 / 50, 600, 500), around(225, 220, 6 / 50, 600, 500), around(225, 220, 3 / 50, 600, 500)].map((viewport) => drawn(level, viewport, { ...state, theme, overlay }).context);
    draws.push(drawn(arenaLevel, fit(arenaLevel, 1920, 1080), { theme }).context);
    for (const context of draws) {
      for (const call of context.calls) {
        if (call.op === 'fill' || call.op === 'fillRect') {
          expect(allowed.has(call.fillStyle), `${call.op} in ${call.fillStyle}`).toBe(true);
          used.add(call.fillStyle);
        }
        if (call.op === 'fillText') {
          expect(forLabels.has(call.fillStyle), `label in ${call.fillStyle}`).toBe(true);
          used.add(call.fillStyle);
        }
        if (call.op === 'stroke') {
          expect(allowed.has(call.strokeStyle), `stroke in ${call.strokeStyle}`).toBe(true);
          used.add(call.strokeStyle);
        }
      }
    }
    // And every token is drawn with somewhere, so that every site was drawn.
    for (const token of [...tokens, theme.stageText]) expect(used.has(token), token).toBe(true);
  });

  it('at the seats level every state keeps the shape of every flag, and the bar of a restricted view', () => {
    const { level, state } = statesLevel();
    const { context } = drawn(level, around(225, 220, 20 / 50, 600, 500), state);
    const twoOfEach = { circles: 2, squares: 2, diamonds: 2 };
    const fills = (colour: string) => (call: Recorded): boolean => call.op === 'fill' && call.fillStyle === colour && call.globalAlpha === 1;
    const strokes = (colour: string, dashed: boolean) => (call: Recorded): boolean => call.op === 'stroke' && call.strokeStyle === colour && call.lineDash.length > 0 === dashed;
    // Free: filled in the category's colour at full strength (seats being given up are filled so too: the ring tells them).
    expect(pick(shapesIn(context, fills('#1F6FEB')))).toEqual({ circles: 4, squares: 4, diamonds: 4 });
    // Taken: filled in the taken fill, with an × of two strokes each; being given up: a dashed ring of the same colour.
    expect(pick(shapesIn(context, fills(defaultTheme.seatTakenFill)))).toEqual(twoOfEach);
    expect(shapesIn(context, strokes(defaultTheme.seatTaken, false))).toEqual({ circles: 0, squares: 0, diamonds: 0, lines: 12, arcs: 0 });
    expect(pick(shapesIn(context, strokes(defaultTheme.seatTaken, true)))).toEqual(twoOfEach);
    // Yours: filled in the buyer's colour, with a ring of it.
    expect(pick(shapesIn(context, fills(defaultTheme.seatYours)))).toEqual(twoOfEach);
    expect(pick(shapesIn(context, strokes(defaultTheme.seatYours, false)))).toEqual(twoOfEach);
    // On its way: the background's colour, a dashed edge and a dot.
    expect(pick(shapesIn(context, strokes(defaultTheme.seatPending, true)))).toEqual(twoOfEach);
    expect(pick(shapesIn(context, fills(defaultTheme.seatPending)))).toEqual({ circles: 6, squares: 0, diamonds: 0 });
    // Fifteen seats have a restricted view, three of each state: fifteen bars.
    expect(shapesIn(context, (call) => call.op === 'stroke' && call.strokeStyle === defaultTheme.text).lines).toBe(15);
  });

  it('the bar of a restricted view stands 0.35r over the top of its own mark, whatever the shape, r long and max(1.5, 0.12r) thick', () => {
    // A circle, a square and a diamond, each with a restricted view, alone in rows far apart.
    const marks = [[], ['wheelchair'], ['companion']] as SeatFlag[][];
    const rows = marks.map((flags, r) => row(`S-${r}`, String(r + 1), [seat(`S-${r}-1`, 0, r * 400, [...flags, 'restricted_view']), seat(`S-${r}-2`, 50, r * 400, flags.includes('companion') ? ['wheelchair'] : [])]));
    const level = levelOf(built(chartOf([sectionLevel(rows)])).model, 'L');
    // How far each shape reaches above its middle, as a share of r: a circle, a square, a rounded diamond's corner.
    const top = [1, 0.95, 0.8 * Math.SQRT2 - 0.26 * Math.SQRT2 + 0.26];
    for (const share of [0.38, 0.26]) {
      for (const pitchPx of [10, 13, 16, 24, 40, 64]) {
        const viewport = around(25, 400, pitchPx / 50, 400, 1200);
        const { context } = drawn(level, viewport, { seatRadius: share });
        const r = share * pitchPx;
        const paths = strokedPaths(context, defaultTheme.text);
        const bars = paths.flatMap((path) => path.filter((one) => one.op === 'lineTo'));
        expect(bars).toHaveLength(3);
        for (const [at, call] of bars.entries()) {
          const flat = paths.flatMap((path) => path);
          const start = flat[flat.indexOf(call) - 1] as Recorded;
          const where = `${share} at ${pitchPx} px, mark ${at}`;
          const [mx, my] = onScreen(viewport, 0, at * 400);
          expect(call.args[1] as number, where).toBeCloseTo(my - (top[at] as number) * r - 0.35 * r, 9);
          expect(start.args[1], where).toBe(call.args[1]);
          expect(start.args[0] as number, where).toBeCloseTo(mx - r / 2, 9);
          expect(call.args[0] as number, where).toBeCloseTo(mx + r / 2, 9);
          const stroke = context.calls.slice(context.calls.indexOf(call)).find((one) => one.op === 'stroke');
          expect(stroke?.lineWidth, where).toBeCloseTo(Math.max(1.5, 0.12 * r), 9);
          expect(stroke?.strokeStyle).toBe(defaultTheme.text);
        }
      }
    }
  });

  it('the bar of a restricted view stays clear of the seat in the row before, where rows are one pitch apart', () => {
    // Row A: a plain seat, a wheelchair space and a companion seat; row B, one pitch behind, a seat with a restricted
    // view under each, of each shape.
    const above = row('S-A', 'A', [seat('S-A-1', 0, 0), seat('S-A-2', 50, 0, ['wheelchair']), seat('S-A-3', 100, 0, ['companion'])]);
    const below = row('S-B', 'B', [seat('S-B-1', 0, 50, ['restricted_view']), seat('S-B-2', 50, 50, ['wheelchair', 'restricted_view']), seat('S-B-3', 100, 50, ['companion', 'restricted_view'])]);
    const level = levelOf(built(chartOf([sectionLevel([above, below])])).model, 'L');
    // How far each seat of row A reaches below its middle, as a share of its radius: a circle, a square, a rounded diamond.
    const reach = [1, 0.95, 0.8 * Math.SQRT2 - 0.26 * Math.SQRT2 + 0.26];
    for (const pitchPx of [10, 12, 16, 20, 24, 32, 40, 64]) {
      const viewport = around(50, 25, pitchPx / 50, 400, 300);
      const { context } = drawn(level, viewport);
      const r = 0.38 * pitchPx;
      const paths = strokedPaths(context, defaultTheme.text);
      const bars = paths.flatMap((path) => path.filter((one) => one.op === 'lineTo'));
      expect(bars).toHaveLength(3);
      const width = context.of('stroke').find((one) => one.strokeStyle === defaultTheme.text)?.lineWidth as number;
      for (const call of bars) {
        const top = (call.args[1] as number) - width / 2;
        const x = call.args[0] as number;
        const column = [0, 50, 100].findIndex((cx) => Math.abs(onScreen(viewport, cx, 0)[0] + r / 2 - x) < 1e-9);
        expect(column).toBeGreaterThanOrEqual(0);
        const bottomAbove = onScreen(viewport, 0, 0)[1] + (reach[column] as number) * r;
        expect(top, `${pitchPx} px, column ${column}`).toBeGreaterThan(bottomAbove);
        // Shorter than the seat, so that it reads as a mark of this seat and not as a line between seats.
        const flat = paths.flatMap((path) => path);
        const start = flat[flat.indexOf(call) - 1] as Recorded;
        expect((call.args[0] as number) - (start.args[0] as number)).toBeLessThan(1.5 * r);
      }
    }
  });

  it('a free dot is a square of dotSide(pitch) in its band colour; taken a 1.5 px seatTaken stroke; yours a square 1.6 times the side in seatYours; pending hollow 1.5 px in seatPending; releasing the square with a dashed ring', () => {
    const { level, state } = statesLevel();
    for (const dpr of [1, 2]) {
      const pitchPx = 8;
      const { context } = drawn(level, around(225, 220, pitchPx / 50, 600, 500), { ...state, dpr, focused: 'S-free-0', hover: 'S-free-1' });
      const snap = (value: number): number => Math.round(value * dpr) / dpr;
      const side = dotSide(pitchPx);
      expect(side).toBe(4);
      /** The sides of the squares of the paths painted so. */
      const sides = (ends: (call: Recorded) => boolean): number[] => {
        const found: number[] = [];
        let path: Recorded[] = [];
        for (const call of context.calls) {
          if (call.op === 'beginPath') path = [];
          else if (call.op === 'rect') path.push(call);
          else if ((call.op === 'fill' || call.op === 'stroke') && ends(call)) found.push(...path.map((one) => one.args[2] as number));
        }
        return found;
      };
      // Free, and the focused and hovered seats, which are free seats at this level, with the six being given up: twelve
      // squares, in two paths, the free seats' one and the others'.
      expect(sides((call) => call.op === 'fill' && call.fillStyle === LOWER && call.globalAlpha === 1)).toEqual(Array(12).fill(snap(side)));
      expect(context.of('fill').filter((call) => call.fillStyle === LOWER && call.globalAlpha === 1)).toHaveLength(2);
      // Taken: a stroke across, 1.5 px, and no square.
      const taken = context.of('stroke').filter((call) => call.strokeStyle === defaultTheme.seatTaken && call.lineDash.length === 0);
      expect(taken.map((call) => call.lineWidth)).toEqual([1.5]);
      expect(shapesIn(context, (call) => call === taken[0]).lines).toBe(6);
      expect(sides((call) => call === taken[0])).toEqual([]);
      // Yours: a square 1.6 times the side, on the device's pixels.
      expect(sides((call) => call.op === 'fill' && call.fillStyle === defaultTheme.seatYours)).toEqual(Array(6).fill(snap(1.6 * side)));
      // On its way: a hollow square, 1.5 px, a pixel larger than the dot.
      const pending = context.of('stroke').filter((call) => call.strokeStyle === defaultTheme.seatPending);
      expect(pending.map((call) => [call.lineWidth, call.lineDash])).toEqual([[1.5, []]]);
      expect(sides((call) => call === pending[0])).toEqual(Array(6).fill(snap(side + 1)));
      expect(context.of('fill').filter((call) => call.fillStyle === defaultTheme.seatPending)).toEqual([]);
      // Being given up: the dot, and a dashed ring about it.
      const releasing = context.of('stroke').filter((call) => call.strokeStyle === defaultTheme.seatTaken && call.lineDash.length > 0);
      expect(releasing).toHaveLength(1);
      expect(sides((call) => call === releasing[0])).toEqual(Array(6).fill(snap(side + 3)));
      // No ring of the focused or hovered mark at this level.
      expect(context.of('stroke').filter((call) => call.strokeStyle === defaultTheme.seatYours)).toEqual([]);
    }
  });

  it('where two outlines hold a point, sectionAt answers the one drawn later, which is on top', () => {
    const level = levelOf(built(sample('mixed-floor')).model, 'floor');
    const viewport = fit(level, 1200, 900);
    let both = 0;
    for (let y = level.bounds[1]; y <= level.bounds[3]; y += 0.05) {
      for (let x = level.bounds[0]; x <= level.bounds[2]; x += 0.05) {
        const holding = level.places.filter((place) => inConvex(place.outline, x, y));
        if (holding.length < 2) continue;
        both += 1;
        expect(sectionAt(level, viewport, ...onScreen(viewport, x, y))).toBe((holding[holding.length - 1] as ModelSection).id);
      }
    }
    expect(both).toBeGreaterThan(10);
  });

  it('a shape is labelled where its label fits, and a standing area is drawn by its free share and its overlay', () => {
    const level = levelOf(built(sample('mixed-floor')).model, 'floor');
    const viewport = fit(level, 1200, 900);
    expect(drawn(level, viewport).context.of('fillText').map((call) => call.args[0])).toContain('Stage');
    // By its free share where the level is drawn whole, 3 CSS pixels from seat to seat; from the dots level in, a plate.
    const far = around(9, 9, 3, 1200, 900);
    expect(lodFor(level.pitch * far.scale)).toBe('sections');
    const areaFill = (state: Partial<DrawState>, at: Viewport = far): Recorded | undefined => {
      const { context } = drawn(level, at, state);
      return context.of('fill').find((call) => call.fillStyle === (state.categoryColors?.VIP ?? level.chartColors.C));
    };
    expect(areaFill({ free: { GA1: { C: 0 } } }, viewport)?.globalAlpha).toBe(defaultTheme.plateAlpha);
    expect(areaFill({ free: { GA1: { C: 150 } } })?.globalAlpha).toBe(1);
    expect(areaFill({ free: { GA1: { C: 0 } } })?.globalAlpha).toBe(0.25);
    expect(areaFill({ free: { GA1: { C: 75 } } })?.globalAlpha).toBe(0.25 + 0.75 * 0.5);
    expect(areaFill({ overlay: { sections: { GA1: 'VIP' } }, categoryColors: { VIP: '#AA0000' } })).toBeDefined();
  });
});

/** The calls of the path a fill or a stroke paints: from its `beginPath` up to it. */
const pathOf = (context: RecordingContext, call: Recorded): Recorded[] => {
  const at = context.calls.indexOf(call);
  return context.calls.slice(context.calls.map((one) => one.op).lastIndexOf('beginPath', at) + 1, at);
};

/** Whether the path a fill paints is stroked too: a stroke after the fill, before the next path begins. */
const strokedAfter = (context: RecordingContext, call: Recorded): boolean => {
  for (const one of context.calls.slice(context.calls.indexOf(call) + 1)) {
    if (one.op === 'beginPath') return false;
    if (one.op === 'stroke') return true;
  }
  return false;
};

/** The stroke of the path a fill paints, where it has one: the first stroke after the fill, before the next path begins. */
const strokeAfter = (context: RecordingContext, call: Recorded): Recorded | undefined => {
  for (const one of context.calls.slice(context.calls.indexOf(call) + 1)) {
    if (one.op === 'beginPath') return undefined;
    if (one.op === 'stroke') return one;
  }
  return undefined;
};

/** The corners a path rounds, as its `arcTo` calls name them, sorted, to six places. */
const cornersOf = (path: Recorded[]): number[][] =>
  path
    .filter((call) => call.op === 'arcTo')
    .map((call) => [call.args[0] as number, call.args[1] as number].map((value) => Math.round(value * 1e6) / 1e6))
    .sort((a, b) => (a[0] as number) - (b[0] as number) || (a[1] as number) - (b[1] as number));

/** Points of the chart as they are on the canvas, sorted and to six places as `cornersOf` gives them. */
const cornersOnScreen = (points: ArrayLike<number>, viewport: Viewport): number[][] => {
  const out: number[][] = [];
  for (let at = 0; at + 1 < points.length; at += 2) out.push(onScreen(viewport, points[at] as number, points[at + 1] as number).map((value) => Math.round(value * 1e6) / 1e6));
  return out.sort((a, b) => (a[0] as number) - (b[0] as number) || (a[1] as number) - (b[1] as number));
};

/** theatre-50's level, with its stage's points and label as given. */
function theatre50(stage?: Partial<Shape>): ModelLevel {
  const chart = sample('theatre-50');
  if (stage === undefined) return levelOf(built(chart).model, 'main');
  const levels = chart.levels.map((one) => ({ ...one, shapes: (one.shapes ?? []).map((shape) => ({ ...shape, ...stage })) }));
  return levelOf(built({ ...chart, levels }).model, 'main');
}

describe('places, the stage and the shapes', () => {
  const BAND_A = '#1F6FEB';
  const BAND_B = '#D29922';

  it('a plate is its category colour at plateAlpha with no stroke, its corners min(22 px, 0.5 × pitch)', () => {
    const level = theatre50();
    const stalls = sectionOf(level, 'S1');
    for (const [pitchPx, corner] of [[22, 11], [60, 22]] as const) {
      const viewport = around(375, 160, pitchPx / 50, 1200, 900);
      expect(detailOf(stalls, viewport.scale, knownTaken(level)).lod).toBe('seats');
      const { context } = drawn(level, viewport, { theme: { ...defaultTheme, plateAlpha: 0.06 } });
      // The stalls' plate: the one fill of band A's colour that is not at full strength, which every seat of it is.
      const plates = context.of('fill').filter((call) => call.fillStyle === BAND_A && call.globalAlpha < 1);
      expect(plates.map((call) => call.globalAlpha), String(pitchPx)).toEqual([0.06]);
      const plate = plates[0] as Recorded;
      const path = pathOf(context, plate);
      expect(path.filter((call) => call.op === 'arcTo').map((call) => call.args[4]), String(pitchPx)).toEqual([corner, corner, corner, corner]);
      expect(cornersOf(path)).toEqual(cornersOnScreen(stalls.plate as Float64Array, viewport));
      expect(strokedAfter(context, plate), String(pitchPx)).toBe(false);
      // The circle behind, of band B, has its own; and nothing outlines a place that has seats free.
      expect(context.of('fill').filter((call) => call.fillStyle === BAND_B && call.globalAlpha < 1).map((call) => call.globalAlpha)).toEqual([0.06]);
      expect(context.of('stroke').filter((call) => call.strokeStyle === defaultTheme.sectionStroke)).toEqual([]);
    }
    // At the default theme's 0.08.
    const { context } = drawn(level, around(375, 160, 22 / 50, 1200, 900));
    expect(context.of('fill').filter((call) => call.fillStyle === BAND_A && call.globalAlpha < 1).map((call) => call.globalAlpha)).toEqual([0.08]);
    // A plate of no strength is not drawn.
    const none = drawn(level, around(375, 160, 22 / 50, 1200, 900), { theme: { ...defaultTheme, plateAlpha: 0 } }).context;
    expect(none.of('fill').filter((call) => call.globalAlpha < 1)).toEqual([]);
  });

  it('a corner rounded by less than half a CSS pixel is drawn as a plain corner: the arena at a phone\'s fit draws no rounding', () => {
    const level = levelOf(arena().model, 'arena');
    const viewport = fitPhone(level);
    // Seats under a CSS pixel apart: half of it, the rounding of a wedge's corner, is less than half a pixel.
    expect(level.pitch * viewport.scale).toBeLessThan(1);
    const { context } = drawn(level, viewport);
    expect(context.of('arcTo')).toEqual([]);
    expect(context.of('lineTo').length).toBeGreaterThan(100 * 8);
    // At 2 CSS pixels apart, a rounding of 1: rounded.
    expect(drawn(level, around(14000, 12000, 2 / 50, 1200, 900)).context.of('arcTo').length).toBeGreaterThan(0);
  });

  it('under noCategoryColors a plate is seatFree at plateAlpha', () => {
    const level = theatre50();
    const { context } = drawn(level, fit(level, 1200, 900), { theme: { ...defaultTheme, noCategoryColors: true } });
    const plates = context.of('fill').filter((call) => call.globalAlpha < 1);
    expect(plates.map((call) => [call.fillStyle, call.globalAlpha])).toEqual([
      [defaultTheme.seatFree, 0.08],
      [defaultTheme.seatFree, 0.08],
    ]);
    expect(cornersOf(pathOf(context, plates[0] as Recorded))).toEqual(cornersOnScreen(sectionOf(level, 'S1').plate as Float64Array, fit(level, 1200, 900)));
    expect(context.of('fill').filter((call) => call.fillStyle === BAND_A || call.fillStyle === BAND_B)).toEqual([]);
  });

  it('a section with nothing free keeps its dashed outline, 1.5 px, dash [4, 3], in seatTaken', () => {
    const level = theatre50();
    const viewport = fit(level, 1200, 900);
    expect(detailOf(sectionOf(level, 'S1'), viewport.scale, knownTaken(level)).lod).toBe('seats');
    const { context } = drawn(level, viewport, { free: { S1: { A: 0 }, S2: { B: 12 } } });
    const dashed = context.of('stroke').filter((call) => call.lineDash.length > 0);
    expect(dashed.map((call) => [call.strokeStyle, call.lineWidth, call.lineDash])).toEqual([[defaultTheme.seatTaken, 1.5, [4, 3]]]);
    // The outline of the plate it is drawn on, the stalls'.
    expect(cornersOf(pathOf(context, dashed[0] as Recorded))).toEqual(cornersOnScreen(sectionOf(level, 'S1').plate as Float64Array, viewport));
    // Nothing known of what is free, or something free: no outline.
    expect(drawn(level, viewport).context.of('stroke').filter((call) => call.lineDash.length > 0)).toEqual([]);
  });

  it('the stage is stageFill with no stroke; the edge that faces the seats is one quadraticCurveTo whose control point is 12% of the stage width toward the seats', () => {
    const theme = { ...defaultTheme, stageFill: '#E4E4E7' };
    const curveOf = (level: ModelLevel): { viewport: Viewport; path: Recorded[]; stroked: boolean } => {
      const viewport = fit(level, 1200, 900);
      const { context } = drawn(level, viewport, { theme });
      const fills = context.of('fill').filter((call) => call.fillStyle === theme.stageFill);
      expect(fills.map((call) => call.globalAlpha)).toEqual([1]);
      return { viewport, path: pathOf(context, fills[0] as Recorded), stroked: strokedAfter(context, fills[0] as Recorded) };
    };
    // theatre-50: the seats below the stage, so its lower edge, from (650, -50) to (100, -50), faces them; the stage is
    // 550 wide, so the control point is that edge's middle, 66 down toward the seats.
    const level = theatre50();
    const { viewport, path, stroked } = curveOf(level);
    expect(stroked).toBe(false);
    const curves = path.filter((call) => call.op === 'quadraticCurveTo');
    expect(curves).toHaveLength(1);
    const [cx, cy] = onScreen(viewport, 375, -50 + 0.12 * 550);
    expect(curves[0]?.args[0] as number).toBeCloseTo(cx, 9);
    expect(curves[0]?.args[1] as number).toBeCloseTo(cy, 9);
    // It ends on that edge, short of its corner by the corner's rounding, min(16 px, 0.32 × pitch).
    const corner = Math.min(16, 0.32 * level.pitch * viewport.scale);
    expect(path.filter((call) => call.op === 'arcTo').map((call) => call.args[4])).toEqual([corner, corner, corner, corner]);
    expect(curves[0]?.args[3] as number).toBeCloseTo(onScreen(viewport, 0, -50)[1], 9);
    expect(curves[0]?.args[2] as number).toBeCloseTo(onScreen(viewport, 100, 0)[0] + corner, 9);
    expect(cornersOf(path)).toEqual(cornersOnScreen([100, -200, 650, -200, 650, -50, 100, -50], viewport));
    // A stage narrower at its front: the width is the stage's across, 550, not its front edge's 350.
    const narrowing = curveOf(theatre50({ points: [[100, -200], [650, -200], [550, -50], [200, -50]] }));
    const [nx, ny] = onScreen(narrowing.viewport, 375, -50 + 0.12 * 550);
    const narrowCurves = narrowing.path.filter((call) => call.op === 'quadraticCurveTo');
    expect(narrowCurves).toHaveLength(1);
    expect(narrowCurves[0]?.args[0] as number).toBeCloseTo(nx, 9);
    expect(narrowCurves[0]?.args[1] as number).toBeCloseTo(ny, 9);
    // A stage to the left of the seats: its right edge faces them, and the control point is 12% of its 500 to the right.
    const beside = curveOf(theatre50({ points: [[-300, 0], [-100, 0], [-100, 500], [-300, 500]] }));
    const [bx, by] = onScreen(beside.viewport, -100 + 0.12 * 500, 250);
    const besideCurves = beside.path.filter((call) => call.op === 'quadraticCurveTo');
    expect(besideCurves).toHaveLength(1);
    expect(besideCurves[0]?.args[0] as number).toBeCloseTo(bx, 9);
    expect(besideCurves[0]?.args[1] as number).toBeCloseTo(by, 9);
    // A stage with seats all round it, the arena's, has no edge that faces them all: no curve.
    const arenaLevel = levelOf(arena().model, 'arena');
    const ring = drawn(arenaLevel, fit(arenaLevel, 1200, 900), { theme }).context;
    const ringFill = ring.of('fill').find((call) => call.fillStyle === theme.stageFill) as Recorded;
    expect(pathOf(ring, ringFill).filter((call) => call.op === 'quadraticCurveTo')).toEqual([]);
    expect(pathOf(ring, ringFill).filter((call) => call.op === 'arcTo')).toHaveLength(4);
  });

  it('a stage whose corners are all above the canvas is drawn while its curved front reaches onto it, and culled past that', () => {
    const theme = { ...defaultTheme, stageFill: '#ABCDEF' };
    const level = theatre50();
    // theatre-50's stage spans y -200 to -50, 550 wide: its front bulges 0.12 × 550 = 66 toward the seats at its
    // control point, so the curve itself reaches half of that, 33, below y = -50.
    const stageAt = (top: number): Recorded[] => {
      const viewport: Viewport = { x: 0, y: top, scale: 1.2, width: 900, height: 600 };
      const { context } = drawn(level, viewport, { theme });
      return context.of('fill').flatMap((call) => (call.fillStyle === theme.stageFill ? pathOf(context, call).filter((one) => one.op === 'quadraticCurveTo') : []));
    };
    for (const top of [-60, -51, -49, -40, -30, -20]) {
      const curves = stageAt(top);
      expect(curves, String(top)).toHaveLength(1);
      // The control point on the canvas: the curve's middle, halfway to it from the edge, is on it too.
      expect(curves[0]?.args[1] as number, String(top)).toBeCloseTo((-50 + 66 - top) * 1.2, 9);
    }
    // Well past the curve's reach: not drawn.
    expect(stageAt(100)).toEqual([]);
  });

  it("the stage's label is the chart's, else stageLabel, in stageText at weight 600, 15 px or 13 px compact, centred in the part of the stage below bandTop", () => {
    const level = theatre50();
    const viewport = fit(level, 1200, 900);
    const [left, top] = onScreen(viewport, 100, -200);
    const [right, bottom] = onScreen(viewport, 650, -50);
    const labelOf = (state: Partial<DrawState>, at: ModelLevel = level, view: Viewport = viewport): Recorded[] => drawn(at, view, state).context.of('fillText').filter((call) => call.args[0] === 'Stage' || call.args[0] === 'Podium');
    // theatre-50's stage has no label, and with no word of the host's (the editor's draw) none is drawn.
    expect(labelOf({})).toEqual([]);
    const [named] = labelOf({ stageLabel: 'Stage' });
    expect(named).toMatchObject({ fillStyle: defaultTheme.stageText, font: `600 15px ${defaultTheme.font}`, textAlign: 'center', textBaseline: 'middle' });
    expect(named?.args[1] as number).toBeCloseTo((left + right) / 2, 9);
    expect(named?.args[2] as number).toBeCloseTo((top + bottom) / 2, 9);
    expect(labelOf({ stageLabel: 'Stage', compact: true })[0]?.font).toBe(`600 13px ${defaultTheme.font}`);
    // The chart's own label first, whatever the host's word.
    expect(labelOf({ stageLabel: 'Stage' }, theatre50({ label: 'Podium' })).map((call) => call.args[0])).toEqual(['Podium']);
    // The top of the stage under a bar 40% of the way down it: the label in the middle of what is below the bar.
    const bandTop = top + 0.4 * (bottom - top);
    const [under] = labelOf({ stageLabel: 'Stage', bandTop });
    expect(under?.args[1] as number).toBeCloseTo((left + right) / 2, 9);
    expect(under?.args[2] as number).toBeCloseTo((bandTop + bottom) / 2, 9);
    // The stage half off the left of the canvas: in the middle of the part on it.
    const shifted = { ...viewport, x: viewport.x + (left + (right - left) / 2) / viewport.scale };
    const [half] = labelOf({ stageLabel: 'Stage' }, level, shifted);
    expect(half?.args[1] as number).toBeCloseTo(onScreen(shifted, 650, 0)[0] / 2, 9);
    // A stage all under the bar shows no label; nor one whose visible part is too small to hold it.
    expect(labelOf({ stageLabel: 'Stage', bandTop: bottom + 1 })).toEqual([]);
    expect(labelOf({ stageLabel: 'Stage', bandTop: bottom - 10 })).toEqual([]);
  });

  it('a table is a disc of the mean seat distance less 0.6 pitch in its category at plateAlpha, or a rounded rectangle when its seats are not on a circle', () => {
    // mixed-floor: three tables of six seats round them, of category B.
    const mixed = levelOf(built(sample('mixed-floor')).model, 'floor');
    const viewport = fit(mixed, 1200, 900);
    const { context } = drawn(mixed, viewport);
    const tops = context.of('fill').filter((call) => call.fillStyle === mixed.chartColors.B && call.globalAlpha === 0.08);
    expect(tops).toHaveLength(3);
    mixed.tables.forEach((table, at) => {
      const place = sectionOf(mixed, table.id);
      expect(detailOf(place, viewport.scale, knownTaken(mixed)).lod).toBe('seats');
      const [cx, cy] = [table.seats.reduce((sum, one) => sum + one.x, 0) / table.seats.length, table.seats.reduce((sum, one) => sum + one.y, 0) / table.seats.length];
      const mean = table.seats.reduce((sum, one) => sum + Math.hypot(one.x - cx, one.y - cy), 0) / table.seats.length;
      const path = pathOf(context, tops[at] as Recorded).filter((call) => call.op !== 'moveTo' && !call.op.startsWith('set '));
      expect(path.map((call) => call.op), table.id).toEqual(['arc']);
      const [x, y, r, from, to] = path[0]?.args as [number, number, number, number, number];
      expect(x).toBeCloseTo(onScreen(viewport, cx, cy)[0], 9);
      expect(y).toBeCloseTo(onScreen(viewport, cx, cy)[1], 9);
      expect(r).toBeCloseTo((mean - 0.6 * place.pitch) * viewport.scale, 9);
      expect(to - from).toBeCloseTo(2 * Math.PI, 12);
      expect(strokedAfter(context, tops[at] as Recorded)).toBe(false);
    });
    // A long table of two sides of four seats, facing across it: not on a circle, so a rounded rectangle, the seats' box
    // less 0.6 pitch on each side, its corners rounded as a plate's; turned by 30 degrees, the rectangle turns with it.
    const banquet = (turn: number): ModelLevel => {
      const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
      const at = (x: number, y: number): [number, number] => [1000 + x * cos - y * sin, 1000 + x * sin + y * cos];
      const places = [[0, 0], [60, 0], [120, 0], [180, 0], [180, 160], [120, 160], [60, 160], [0, 160]].map(([x, y], k) => seat(`T-${k + 1}`, ...at((x as number) - 90, (y as number) - 80)));
      return levelOf(built(chartOf([{ id: 'L', name: 'Level', tables: [{ id: 'T', name: 'Long table', defaultCategory: 'A', seats: places }] }])).model, 'L');
    };
    for (const turn of [0, Math.PI / 6]) {
      const level = banquet(turn);
      const table = sectionOf(level, 'T');
      expect(table.pitch).toBeCloseTo(60, 9);
      const view = around(1000, 1000, 0.5, 600, 600);
      const drawnTable = drawn(level, view).context;
      const [top] = drawnTable.of('fill').filter((call) => call.globalAlpha === 0.08);
      expect(top).toMatchObject({ fillStyle: LOWER });
      const path = pathOf(drawnTable, top as Recorded);
      expect(path.filter((call) => call.op === 'arc')).toEqual([]);
      const radii = path.filter((call) => call.op === 'arcTo').map((call) => call.args[4] as number);
      expect(radii).toHaveLength(4);
      for (const radius of radii) expect(radius).toBeCloseTo(15, 9);
      const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
      const box = [[-54, -44], [54, -44], [54, 44], [-54, 44]].flatMap(([x, y]) => [1000 + (x as number) * cos - (y as number) * sin, 1000 + (x as number) * sin + (y as number) * cos]);
      expect(cornersOf(path), String(turn)).toEqual(cornersOnScreen(box, view));
    }
    // club-12's table for two: its two seats are one pitch apart, which leaves no room between them for a top 0.6 pitch
    // clear of each. The table is drawn on its outline instead, as a plate: rounded, in its category at plateAlpha, with
    // no stroke, and its seats over it.
    const club = levelOf(built(sample('club-12')).model, 'ground');
    const clubView = around(9.5, 4, 40, 600, 400);
    const clubDraw = drawn(club, clubView);
    const forTwo = sectionOf(club, 'T1');
    expect(tableTop(forTwo)).toBeUndefined();
    expect(detailOf(forTwo, clubView.scale, knownTaken(club)).lod).toBe('seats');
    expect(clubDraw.counts.seats).toBeGreaterThanOrEqual(2);
    expect(clubDraw.context.of('fill').filter((call) => call.globalAlpha === 0.08 && pathOf(clubDraw.context, call).some((one) => one.op === 'arc'))).toEqual([]);
    // Band A's fills at the plates' strength: the plates of the two sections beside it, and the table's outline.
    const bandA = clubDraw.context.of('fill').filter((call) => call.globalAlpha === 0.08 && call.fillStyle === club.chartColors.A);
    expect(bandA).toHaveLength(3);
    const onOutline = bandA.filter((call) => JSON.stringify(cornersOf(pathOf(clubDraw.context, call))) === JSON.stringify(cornersOnScreen(forTwo.outline, clubView)));
    expect(onOutline).toHaveLength(1);
    const outlineRadii = pathOf(clubDraw.context, onOutline[0] as Recorded).filter((call) => call.op === 'arcTo').map((call) => call.args[4] as number);
    expect(outlineRadii.length).toBe(forTwo.outline.length / 2);
    for (const radius of outlineRadii) expect(radius).toBeLessThanOrEqual(Math.min(22, 0.5 * forTwo.pitch * clubView.scale));
    expect(strokedAfter(clubDraw.context, onOutline[0] as Recorded)).toBe(false);
    // Nothing free at it: the dashed outline of a plate, round the same outline.
    const soldTable = drawn(club, clubView, { free: { T1: { A: 0 } } }).context;
    const dashedTable = soldTable.of('stroke').filter((call) => call.lineDash.length > 0);
    expect(dashedTable.map((call) => [call.strokeStyle, call.lineWidth, call.lineDash])).toEqual([[defaultTheme.seatTaken, 1.5, [4, 3]]]);
    expect(cornersOf(pathOf(soldTable, dashedTable[0] as Recorded))).toEqual(cornersOnScreen(forTwo.outline, clubView));
    // A bar of five seats in a line, 60 apart: no rectangle between them, so its outline too.
    const bar = levelOf(built(chartOf([{ id: 'L', name: 'Level', tables: [{ id: 'T', name: 'Bar', defaultCategory: 'A', seats: [0, 60, 120, 180, 240].map((x, k) => seat(`T-${k + 1}`, 1000 + x, 1000)) }] }])).model, 'L');
    const counter = sectionOf(bar, 'T');
    expect(tableTop(counter)).toBeUndefined();
    const barView = around(1120, 1000, 0.5, 600, 600);
    const barDraw = drawn(bar, barView).context;
    const barFills = barDraw.of('fill').filter((call) => call.globalAlpha < 1);
    expect(barFills.map((call) => [call.fillStyle, call.globalAlpha])).toEqual([[LOWER, 0.08]]);
    expect(cornersOf(pathOf(barDraw, barFills[0] as Recorded))).toEqual(cornersOnScreen(counter.outline, barView));
  });

  it('a standing area is its outline at plateAlpha with rounded corners; a wall is stageFill; decor a 1 px seatTaken line', () => {
    const chart = sample('mixed-floor');
    const wall: Shape = { kind: 'wall', points: [[12, 10], [17, 10], [17, 10.5], [12, 10.5]] };
    const decor: Shape = { kind: 'decor', points: [[0.5, 8], [3, 8], [3, 10], [0.5, 10]] };
    const levels = chart.levels.map((one) => ({ ...one, shapes: [...(one.shapes ?? []), wall, decor] }));
    const level = levelOf(built({ ...chart, levels }).model, 'floor');
    const viewport = fit(level, 1200, 900);
    const pitchPx = level.pitch * viewport.scale;
    expect(pitchPx).toBeGreaterThan(44);
    const theme = { ...defaultTheme, stageFill: '#E4E4E7', seatTaken: '#71717A' };
    const { context } = drawn(level, viewport, { theme });
    // The standing floor, of category C: its six corners rounded by min(22 px, 0.5 × the level's pitch), no stroke.
    const area = level.areas[0] as (typeof level.areas)[number];
    const [floor] = context.of('fill').filter((call) => call.fillStyle === level.chartColors.C);
    expect(floor?.globalAlpha).toBe(0.08);
    const floorPath = pathOf(context, floor as Recorded);
    expect(floorPath.filter((call) => call.op === 'arcTo').map((call) => call.args[4])).toEqual(Array.from({ length: 6 }, () => Math.min(22, 0.5 * pitchPx)));
    expect(cornersOf(floorPath)).toEqual(cornersOnScreen(area.shape.flat(), viewport));
    expect(strokedAfter(context, floor as Recorded)).toBe(false);
    // Nothing free on it: the dashed outline of a plate.
    const sold = drawn(level, viewport, { theme, free: { GA1: { C: 0 } } }).context;
    const dashed = sold.of('stroke').filter((call) => call.lineDash.length > 0);
    expect(dashed.map((call) => [call.strokeStyle, call.lineWidth, call.lineDash])).toEqual([[theme.seatTaken, 1.5, [4, 3]]]);
    expect(cornersOf(pathOf(sold, dashed[0] as Recorded))).toEqual(cornersOnScreen(area.shape.flat(), viewport));
    // The wall: filled in stageFill at full strength, with no stroke; the stage is the other fill of that colour.
    const stageFills = context.of('fill').filter((call) => call.fillStyle === theme.stageFill);
    expect(stageFills.map((call) => call.globalAlpha)).toEqual([1, 1]);
    const wallFill = stageFills.find((call) => pathOf(context, call).some((one) => one.op === 'moveTo' && Math.abs((one.args[0] as number) - onScreen(viewport, 12, 10)[0]) < 1e-9)) as Recorded;
    expect(wallFill).toBeDefined();
    expect(strokedAfter(context, wallFill)).toBe(false);
    // The decor: a line 1 px wide in seatTaken round its outline, and no fill of it.
    const lines = context.of('stroke').filter((call) => call.strokeStyle === theme.seatTaken && call.lineWidth === 1);
    expect(lines).toHaveLength(1);
    const decorPath = pathOf(context, lines[0] as Recorded);
    expect(decorPath.filter((call) => call.op === 'moveTo' || call.op === 'lineTo').map((call) => call.args)).toEqual(decor.points.map(([x, y]) => onScreen(viewport, x, y)));
    const [dx, dy] = onScreen(viewport, 0.5, 8);
    expect(context.of('fill').filter((call) => pathOf(context, call).some((one) => one.op === 'moveTo' && one.args[0] === dx && one.args[1] === dy))).toEqual([]);
    expect(context.of('stroke').filter((call) => call.strokeStyle === theme.sectionStroke)).toEqual([]);
  });

  it('under noCategoryColors the stage and a wall are outlined 1 px in sectionStroke: under forced colours stageFill is the background, and the line is what shows them', () => {
    // The theme the map makes under forced colours: the stage's fill and the background one system colour, no plates.
    const system = { ...defaultTheme, background: 'Canvas', text: 'CanvasText', seatFree: 'CanvasText', seatTaken: 'GrayText', seatYours: 'Highlight', seatPending: 'Highlight', sectionStroke: 'CanvasText', focusRing: 'Highlight', textMuted: 'CanvasText', seatTakenFill: 'Canvas', stageFill: 'Canvas', stageText: 'CanvasText', plateAlpha: 0, noCategoryColors: true };
    const wall: Shape = { kind: 'wall', points: [[700, -200], [720, -200], [720, -50], [700, -50]] };
    const chart = sample('theatre-50');
    const level = levelOf(built({ ...chart, levels: chart.levels.map((one) => ({ ...one, shapes: [...(one.shapes ?? []), wall] })) }).model, 'main');
    const outlines = (theme: typeof system, width: number, height: number): Record<'stage' | 'wall', (string | number | number[])[] | undefined> => {
      const viewport = fit(level, width, height);
      const { context } = drawn(level, viewport, { theme });
      const fills = context.of('fill').filter((call) => call.fillStyle === theme.stageFill && call.globalAlpha === 1);
      const stage = fills.find((call) => pathOf(context, call).some((one) => one.op === 'quadraticCurveTo'));
      const [wx, wy] = onScreen(viewport, 700, -200);
      const wallFill = fills.find((call) => pathOf(context, call).some((one) => one.op === 'moveTo' && Math.abs((one.args[0] as number) - wx) < 1e-9 && Math.abs((one.args[1] as number) - wy) < 1e-9));
      expect([stage !== undefined, wallFill !== undefined], `${width} by ${height}`).toEqual([true, true]);
      const line = (fill: Recorded): (string | number | number[])[] | undefined => {
        const stroke = strokeAfter(context, fill);
        return stroke === undefined ? undefined : [stroke.strokeStyle, stroke.lineWidth, stroke.lineDash];
      };
      return { stage: line(stage as Recorded), wall: line(wallFill as Recorded) };
    };
    for (const [width, height] of [[1200, 900], [412, 915]] as const) {
      expect(outlines(system, width, height), `${width} by ${height}`).toEqual({ stage: [system.sectionStroke, 1, []], wall: [system.sectionStroke, 1, []] });
      // A host's own switch, with the default colours: the same line.
      const plain = { ...defaultTheme, stageFill: '#E4E4E7', plateAlpha: 0.08, noCategoryColors: true };
      expect(outlines(plain, width, height)).toEqual({ stage: [plain.sectionStroke, 1, []], wall: [plain.sectionStroke, 1, []] });
      // With the colours of categories, neither has a line.
      expect(outlines({ ...plain, noCategoryColors: false }, width, height)).toEqual({ stage: undefined, wall: undefined });
    }
  });

  it("with a highlight at strength 1, other categories' seats draw at alpha 0.26 and their plates and captions at 0.40; at strength 0 nothing is dimmed", () => {
    const level = theatre50();
    const captions: Record<string, Caption> = { S1: { title: 'Stalls', detail: 'Band A', free: 'Free: 30' }, S2: { title: 'Circle', detail: 'Band B', free: 'Free: 20' } };
    const at = (highlight: DrawState['highlight'], viewport: Viewport = fit(level, 1200, 900)): RecordingContext => drawn(level, viewport, highlight === undefined ? { captions } : { captions, highlight }).context;
    /** An opacity to six places, as the draw's arithmetic gives it near enough. */
    const six = (value: number): number => Math.round(value * 1e6) / 1e6;
    const alphas = (context: RecordingContext, colour: string): number[] => [...new Set(context.of('fill').filter((call) => call.fillStyle === colour).map((call) => six(call.globalAlpha)))].sort();
    const textAlpha = (context: RecordingContext, text: string): number[] => context.of('fillText').filter((call) => call.args[0] === text).map((call) => six(call.globalAlpha));
    const plate = defaultTheme.plateAlpha;
    const lit = at({ category: 'A', strength: 1 });
    // Band B's seats at 0.26, its plate at 0.40 of its strength; band A's as they are.
    expect(alphas(lit, BAND_B)).toEqual([six(plate * 0.4), 0.26].sort());
    expect(alphas(lit, BAND_A)).toEqual([plate, 1].sort());
    for (const text of ['Circle', 'Band B', 'Free: 20']) expect(textAlpha(lit, text), text).toEqual([0.4]);
    for (const text of ['Stalls', 'Band A', 'Free: 30']) expect(textAlpha(lit, text), text).toEqual([1]);
    // Half way: as far between.
    const half = at({ category: 'A', strength: 0.5 });
    expect(alphas(half, BAND_B)).toEqual([six(plate * 0.7), 0.63].sort());
    expect(textAlpha(half, 'Circle')).toEqual([0.7]);
    // At strength 0, and with no highlight, the very same draw as with none handed.
    const none = at(undefined);
    expect(alphas(none, BAND_B)).toEqual([plate, 1].sort());
    expect(at({ category: 'A', strength: 0 }).calls).toEqual(none.calls);
    expect(at(null).calls).toEqual(none.calls);
    // Another category lit: the other way round.
    const other = at({ category: 'B', strength: 1 });
    expect(alphas(other, BAND_A)).toEqual([six(plate * 0.4), 0.26].sort());
    expect(alphas(other, BAND_B)).toEqual([plate, 1].sort());
    // Seats drawn as dots are dimmed as marks are, and so are the numbers on the marks of band B from a pitch of 44 px.
    const far = around(375, 200, 6 / sectionOf(level, 'S2').pitch, 1200, 900);
    expect(lodFor(sectionOf(level, 'S2').pitch * far.scale)).toBe('dots');
    expect(alphas(at({ category: 'A', strength: 1 }, far), BAND_B)).toContain(0.26);
    expect(alphas(at({ category: 'A', strength: 1 }, far), BAND_A)).toContain(1);
    const near = around(375, 230, 48 / 50, 1200, 900);
    const numbers = (context: RecordingContext, seatIds: string[]): number[] => {
      const labels = new Set(seatIds.map((id) => id.split('-').pop() as string));
      return [...new Set(context.of('fillText').filter((call) => labels.has(call.args[0] as string) && call.font.startsWith('600 ')).map((call) => six(call.globalAlpha)))].sort();
    };
    const close = at({ category: 'A', strength: 1 }, near);
    expect(numbers(close, ['S2-D-3'])).toEqual([0.26, 1]);
  });
});

describe('what a draw leaves to nobody', () => {
  it('a dash the context was left with does not reach the first strokes of a draw', () => {
    const level = levelOf(built(sample('club-12')).model, 'ground');
    const context = new RecordingContextClass();
    context.setLineDash([6, 4]);
    draw(context, level, fitPhone(level), drawState({ taken: knownTaken(level) }));
    const strokes = context.of('stroke');
    expect(strokes.length).toBeGreaterThan(0);
    expect(strokes[0]?.lineDash).toEqual([]);
  });

  it('a dot and the outline of a dot lie on the device pixels, the outline 1.5 px wide, at a ratio of 1 and of 2', () => {
    const { model } = built(chartOf([sectionLevel([row('S-A', 'A', [0, 1, 2, 3, 4].map((k) => seat(`S-A-${k + 1}`, k * 50 + 0.3, 0.7)))])]));
    const level = levelOf(model, 'L');
    const seats = new Set(['S-A-2', 'S-A-3']);
    for (const dpr of [1, 2]) {
      for (const pitchPx of [4.4, 7.3, 9.9]) {
        const { context } = drawn(level, around(100, 0, pitchPx / 50, 300, 100), { dpr, pending: new Set(['S-A-2']), yours: seats, releasing: new Set(['S-A-3']) });
        const rects = context.of('rect');
        expect(rects.length).toBeGreaterThan(5);
        for (const call of rects) {
          const [x, y, w, h] = (call.args as number[]).map((value) => value * dpr) as [number, number, number, number];
          const stroked = context.calls.slice(context.calls.indexOf(call)).find((one) => one.op === 'fill' || one.op === 'stroke')?.op === 'stroke';
          // A line of 1.5 px is 3 device pixels at a ratio of 2: its edge on a pixel's middle, so that it is sharp.
          const offset = stroked && dpr === 2 ? 0.5 : 0;
          for (const value of [x, y]) expect(Math.abs(value - offset - Math.round(value - offset)), `${dpr} ${pitchPx} ${stroked ? 'outline' : 'dot'}`).toBeLessThan(1e-9);
          for (const value of [w, h]) expect(Math.abs(value - Math.round(value))).toBeLessThan(1e-9);
        }
        for (const call of context.of('stroke').filter((one) => one.strokeStyle === defaultTheme.seatPending || one.strokeStyle === defaultTheme.seatTaken)) expect(call.lineWidth).toBe(1.5);
      }
    }
  });

  it("the tick of the buyer's seat is max(1.8, 0.17r) wide in each place, whatever the first seat drawn", () => {
    // Two sections, 40 and 60 cm from seat to seat, every seat the buyer's.
    const near = row('A-A', 'A', [0, 1, 2].map((k) => seat(`A-A-${k + 1}`, k * 40, 0)));
    const far = row('B-A', 'A', [0, 1, 2].map((k) => seat(`B-A-${k + 1}`, 400 + k * 60, 0)));
    const level = levelOf(built(chartOf([{ id: 'L', name: 'Level', sections: [{ id: 'A', name: 'A', defaultCategory: 'A', rows: [near] }, { id: 'B', name: 'B', defaultCategory: 'A', rows: [far] }] }])).model, 'L');
    const yours = new Set([...['A-A-1', 'A-A-2', 'A-A-3'], ...['B-A-1', 'B-A-2', 'B-A-3']]);
    for (const [scale, widths] of [
      [1, [0.17 * 0.38 * 40, 0.17 * 0.38 * 60]],
      [0.3, [1.8, 1.8]],
    ] as const) {
      for (const order of [[0, 1], [1, 0]]) {
        level.places.reverse();
        const { context } = drawn(level, around(300, 0, scale, 800, 200), { yours });
        // Each tick by the seat it is drawn on: three in each place, each as wide as its place's radius makes it.
        const ticks = context.of('stroke').filter((call) => call.strokeStyle === defaultTheme.background);
        expect(ticks.length, String(order)).toBe(2);
        const byX = ticks.map((call) => {
          const path = context.calls.slice(0, context.calls.indexOf(call));
          const first = path[path.map((one) => one.op).lastIndexOf('beginPath') + 1] as Recorded;
          return [first.args[0] as number, call.lineWidth] as const;
        });
        byX.sort((a, b) => a[0] - b[0]);
        expect(byX[0]?.[1], `${scale} ${String(order)}`).toBeCloseTo(widths[0], 9);
        expect(byX[1]?.[1], `${scale} ${String(order)}`).toBeCloseTo(widths[1], 9);
      }
    }
  });

  it("a name's place is the middle of its outline's area, not the mean of its corners", () => {
    const level = levelOf(built(sample('mixed-floor')).model, 'floor');
    const viewport = fit(level, 1200, 900);
    const call = drawn(level, viewport).context.of('fillText').find((one) => one.args[0] === 'Standing floor');
    // The L of the standing floor: [0,12] [18,12] [18,18] [10,18] [10,16] [0,16], by the area of its two rectangles.
    const [ax, ay, aArea] = [9, 14, 18 * 4];
    const [bx, by, bArea] = [14, 17, 8 * 2];
    const [cx, cy] = [(ax * aArea + bx * bArea) / (aArea + bArea), (ay * aArea + by * bArea) / (aArea + bArea)];
    const [px, py] = onScreen(viewport, cx, cy);
    expect(call?.args[1] as number).toBeCloseTo(px, 6);
    expect(call?.args[2] as number).toBeCloseTo(py, 6);
  });

  it('a shape, a point, a row or a seat that is null is left out, and nothing throws', () => {
    const { index, sections } = splitChart(sample('mixed-floor'));
    const made = JSON.parse(JSON.stringify(index)) as ChartIndex;
    const floor = made.levels[0]!;
    (floor.areas![0] as unknown as { shape: unknown }).shape = null;
    (floor.shapes![0]!.points as unknown[])[1] = null;
    (floor.tables![0]!.seats as unknown[])[2] = null;
    (floor.sections![0]!.rows as unknown[])[1] = null;
    (floor.shapes as unknown[]).push(null);
    const model = buildModel(made);
    const part = JSON.parse(JSON.stringify(sections[0])) as (typeof sections)[number];
    (part.section.rows as unknown[]).push(null);
    (part.section.rows[0]!.seats as unknown[])[3] = null;
    addSection(model, part);
    const level = model.levels[0] as ModelLevel;
    for (const viewport of [fitPhone(level), fit(level, 1200, 900), around(5, 4.5, 40, 800, 400)]) expectSound(drawn(level, viewport).context, 4000);
    expect(level.places[1]?.seats?.count).toBe(5);
    expect(level.sections[0]?.seats?.count).toBe(15);
  });
});

describe('the device pixel ratio', () => {
  it('the transform is set once per draw, to the device pixel ratio, and line widths stay in CSS pixels at 1, 2, 3, 1.5 and 2.625', () => {
    const { model, index } = arena();
    const level = levelOf(model, 'arena');
    const [minX, minY, maxX, maxY] = index.levels[0]!.sections![0]!.bounds;
    const viewport = around((minX + maxX) / 2, (minY + maxY) / 2, 12 / 50);
    const widths: string[] = [];
    const arcs: string[] = [];
    for (const dpr of [1, 2, 3, 1.5, 2.625]) {
      const { context } = drawn(level, viewport, drawState({ dpr, taken: { S101: new Set(['S101-R1-5']) } }));
      const transforms = context.of('setTransform');
      expect(transforms.map((call) => call.args)).toEqual([[dpr, 0, 0, dpr, 0, 0]]);
      expect(context.calls[0]?.op).toBe('setTransform');
      expect(context.calls.every((call, at) => at === 0 || call.transform.join() === [dpr, 0, 0, dpr, 0, 0].join())).toBe(true);
      widths.push(JSON.stringify([...new Set(context.of('set lineWidth').map((call) => call.args[0]))].sort()));
      arcs.push(JSON.stringify(context.of('arc').map((call) => call.args)));
    }
    // The same widths and the same circles at every ratio: CSS pixels, scaled once by the transform.
    expect(new Set(widths).size).toBe(1);
    expect(new Set(arcs).size).toBe(1);
    // The taken seat's ×, at its least width.
    expect(JSON.parse(widths[0] as string)).toContain(1.4);
  });

  it("a dot is put on the device's pixels, at a ratio of 1.5 as at 2", () => {
    const { model } = built(chartOf([sectionLevel([row('S-A', 'A', [seat('S-A-1', 0, 0), seat('S-A-2', 50, 0), seat('S-A-3', 100.3, 0.7)])])]));
    const level = levelOf(model, 'L');
    for (const dpr of [1, 1.5, 2, 2.625]) {
      const { context } = drawn(level, around(33.3, 1.1, 7.3 / 50, 200, 200), drawState({ dpr }));
      const rects = context.of('rect');
      expect(rects).toHaveLength(3);
      for (const call of rects) {
        for (const value of (call.args as number[]).slice(0, 2)) expect(Math.abs(value * dpr - Math.round(value * dpr))).toBeLessThan(1e-9);
      }
    }
  });

  it('a ratio that is no number above zero draws at 1', () => {
    for (const dpr of [0, -2, Number.NaN, Infinity]) {
      const context = seatDrawn({ dpr });
      expect(context.of('setTransform').map((call) => call.args)).toEqual([[1, 0, 0, 1, 0, 0]]);
    }
  });
});

/**
 * The box the stand-in measures for a recorded `fillText`: as wide as its text and as tall as its font, about its point
 * as its alignment puts it (centred, or from its left or to its right edge).
 */
const boxOf = (call: Recorded): [number, number, number, number] => {
  const [text, x, y] = call.args as [string, number, number];
  const size = Number(/(\d+(?:\.\d+)?)px/.exec(call.font)?.[1]);
  const width = [...text].length * size * ADVANCE;
  const left = call.textAlign === 'right' ? x - width : call.textAlign === 'left' ? x : x - width / 2;
  return [left, y - size / 2, left + width, y + size / 2];
};
const meet = (a: number[], b: number[]): boolean => (a[0] as number) <= (b[2] as number) && (b[0] as number) <= (a[2] as number) && (a[1] as number) <= (b[3] as number) && (b[1] as number) <= (a[3] as number);

/** That no two labels of a draw are on each other. */
const expectApart = (context: RecordingContext, what: string): void => {
  const boxes = context.of('fillText').map((call) => ({ text: String(call.args[0]), box: boxOf(call) }));
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) expect(meet(boxes[i]!.box, boxes[j]!.box), `${what}: ${boxes[i]!.text} and ${boxes[j]!.text}`).toBe(false);
  }
};

/** A chart outline as flat CSS-pixel pairs on a viewport. */
const toPixels = (points: readonly (readonly number[])[], viewport: Viewport): number[] => points.flatMap(([x, y]) => [((x as number) - viewport.x) * viewport.scale, ((y as number) - viewport.y) * viewport.scale]);

/** Whether a segment meets a box, by clipping it to the box. */
const segmentMeets = (ax: number, ay: number, bx: number, by: number, [x0, y0, x1, y1]: number[]): boolean => {
  let from = 0;
  let to = 1;
  for (const [p, q] of [
    [ax - bx, ax - (x0 as number)],
    [bx - ax, (x1 as number) - ax],
    [ay - by, ay - (y0 as number)],
    [by - ay, (y1 as number) - ay],
  ] as [number, number][]) {
    if (p === 0) {
      if (q < 0) return false;
    } else if (p < 0) from = Math.max(from, q / p);
    else to = Math.min(to, q / p);
    if (from > to) return false;
  }
  return true;
};

/** Whether a point is inside a polygon of flat pairs, by the even-odd rule. */
const insidePolygon = (points: number[], px: number, py: number): boolean => {
  let within = false;
  for (let i = 0, j = points.length / 2 - 1; i < points.length / 2; j = i, i += 1) {
    const [ax, ay, bx, by] = [points[2 * i] as number, points[2 * i + 1] as number, points[2 * j] as number, points[2 * j + 1] as number];
    if (ay > py !== by > py && px < ((bx - ax) * (py - ay)) / (by - ay) + ax) within = !within;
  }
  return within;
};

/** Whether a box meets a polygon: one of its edges crosses the box, or, for a filled one, the box is in it. */
const boxMeetsPolygon = (box: number[], points: number[], filled: boolean): boolean => {
  const corners = points.length / 2;
  for (let i = 0; i < corners; i += 1) {
    const j = (i + 1) % corners;
    if (segmentMeets(points[2 * i] as number, points[2 * i + 1] as number, points[2 * j] as number, points[2 * j + 1] as number, box)) return true;
  }
  return filled && insidePolygon(points, ((box[0] as number) + (box[2] as number)) / 2, ((box[1] as number) + (box[3] as number)) / 2);
};

/** Whether a box lies wholly in a polygon: its corners in it, and no edge of it across the box. */
const boxInPolygon = (box: number[], points: number[]): boolean =>
  [[box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]]].every(([x, y]) => insidePolygon(points, x as number, y as number)) && !boxMeetsPolygon(box, points, false);

describe('what is drawn over what', () => {
  it('a stage inside a standing area is drawn over the area', () => {
    const level = levelOf(arena().model, 'arena');
    for (const [width, height] of [[412, 915], [1200, 900]] as const) {
      const { context } = drawn(level, fit(level, width, height));
      const fills = context.calls.map((call, at) => ({ call, at })).filter(({ call }) => call.op === 'fill');
      const floor = fills.find(({ call }) => call.fillStyle === '#D29922');
      const stage = fills.find(({ call }) => call.fillStyle === defaultTheme.stageFill && call.globalAlpha === 1);
      expect(floor && stage && stage.at > floor.at, `${width} by ${height}`).toBe(true);
      expectApart(context, `${width} by ${height}`);
    }
  });

  it("the stage is named inside it and the floor's name lies on the floor beside the stage, at a desktop's size and at a phone's", () => {
    const level = levelOf(arena().model, 'arena');
    const floor = level.areas[0]!;
    const stage = level.shapes[0]!;
    for (const [width, height, stageNamed] of [[1200, 900, true], [412, 915, false]] as const) {
      const viewport = fit(level, width, height);
      const texts = drawn(level, viewport).context.of('fillText');
      const stagePoints = toPixels(stage.points, viewport);
      const floorPoints = toPixels(floor.shape, viewport);
      const named = texts.find((call) => call.args[0] === 'Floor');
      expect(named, `${width}`).toBeDefined();
      expect(boxInPolygon(boxOf(named as Recorded), floorPoints), `${width}: Floor on the floor`).toBe(true);
      expect(boxMeetsPolygon(boxOf(named as Recorded), stagePoints, true), `${width}: Floor off the stage`).toBe(false);
      const stageLabel = texts.find((call) => call.args[0] === 'Stage');
      // At a phone's size the stage is about 23 pixels across, and "Stage" does not fit inside it.
      expect(stageLabel !== undefined, `${width}`).toBe(stageNamed);
      if (stageLabel !== undefined) expect(boxInPolygon(boxOf(stageLabel), stagePoints)).toBe(true);
    }
  });

  it('no label is drawn over a shape that is not its own', () => {
    // A standing area with a stage, a wall and a piece of decor in it, each labelled, beside the samples.
    const { model } = built({
      ...chartOf([
        {
          id: 'L',
          name: 'Level',
          areas: [{ id: 'GA', name: 'Standing', capacity: 100, defaultCategory: 'A', shape: [[0, 0], [2000, 0], [2000, 1200], [0, 1200]] }],
          shapes: [
            { kind: 'stage', label: 'Stage', points: [[700, 400], [1300, 400], [1300, 800], [700, 800]] },
            { kind: 'wall', label: 'Wall', points: [[100, 100], [1900, 100], [1900, 160], [100, 160]] },
            { kind: 'decor', label: 'Bar', points: [[1500, 900], [1900, 900], [1900, 1100], [1500, 1100]] },
          ],
        },
      ]),
    });
    const scenes: [ModelLevel, Viewport][] = [];
    const made = levelOf(model, 'L');
    for (const scale of [0.1, 0.3, 0.6, 1.2]) scenes.push([made, around(1000, 600, scale, 1200, 900)]);
    // Decor whose line runs through a standing area's centroid; a wall across the margin at one end of a section's
    // rows, where their letters stand; and decor, a table top, in the middle of a table.
    const rows = ['A', 'B', 'C'].map((label, r) => row(`S-${label}`, label, Array.from({ length: 8 }, (_, k) => seat(`S-${label}-${k + 1}`, 3000 + k * 50, r * 80))));
    const tableSeats = [0, 1, 2, 3, 4, 5].map((k) => seat(`T-${k + 1}`, 6000 + 150 * Math.cos((k * Math.PI) / 3), 150 * Math.sin((k * Math.PI) / 3)));
    const { model: crossed } = built({
      ...chartOf([
        {
          id: 'X',
          name: 'Crossed',
          sections: [{ id: 'S', name: 'Rows', defaultCategory: 'A', rows }],
          tables: [{ id: 'T', name: 'Table 7', defaultCategory: 'A', seats: tableSeats }],
          areas: [{ id: 'GB', name: 'Standing', capacity: 100, defaultCategory: 'A', shape: [[0, 0], [1000, 0], [1000, 600], [0, 600]] }],
          shapes: [
            { kind: 'decor', label: 'Bar', points: [[500, 100], [900, 100], [900, 500], [500, 500]] },
            { kind: 'wall', points: [[3380, -100], [3410, -100], [3410, 260], [3380, 260]] },
            { kind: 'decor', points: [[5980, -20], [6020, -20], [6020, 20], [5980, 20]] },
          ],
        },
      ]),
    });
    const crossedLevel = levelOf(crossed, 'X');
    const area = around(500, 300, 0.8, 900, 600);
    const areaTexts = drawn(crossedLevel, area).context.of('fillText').map((call) => call.args[0]);
    expect(areaTexts).toContain('Standing');
    const rowsView = around(3175, 80, 1.2, 900, 500);
    const rowTexts = drawn(crossedLevel, rowsView).context.of('fillText').filter((call) => ['A', 'B', 'C'].includes(call.args[0] as string));
    // The wall stands in the margin beyond the rows' last seats, where their letters would stand: the rows are lettered
    // at neither end. Without it, at both.
    expect(rowTexts).toEqual([]);
    const { model: open } = built({ ...chartOf([{ id: 'X', name: 'Crossed', sections: [{ id: 'S', name: 'Rows', defaultCategory: 'A', rows }] }]) });
    const openTexts = drawn(levelOf(open, 'X'), rowsView).context.of('fillText').filter((call) => ['A', 'B', 'C'].includes(call.args[0] as string));
    expect(openTexts.filter((call) => (call.args[1] as number) < onScreen(rowsView, 3000, 0)[0]).map((call) => call.args[0])).toEqual(['A', 'B', 'C']);
    expect(openTexts.filter((call) => (call.args[1] as number) > onScreen(rowsView, 3350, 0)[0]).map((call) => call.args[0])).toEqual(['A', 'B', 'C']);
    const tableView = around(6000, 0, 1, 600, 600);
    expect(drawn(crossedLevel, tableView).context.of('fillText').map((call) => call.args[0])).not.toContain('Table 7');
    scenes.push([crossedLevel, area], [crossedLevel, rowsView], [crossedLevel, tableView]);
    const arenaLevel = levelOf(arena().model, 'arena');
    scenes.push([arenaLevel, fit(arenaLevel, 1200, 900)], [arenaLevel, fitPhone(arenaLevel)]);
    for (const name of ['mixed-floor', 'balcony-2-levels', 'club-12', 'hall-50']) for (const level of built(sample(name)).model.levels) scenes.push([level, fit(level, 1200, 900)], [level, fitPhone(level)]);
    let checked = 0;
    for (const [level, viewport] of scenes) {
      for (const call of drawn(level, viewport).context.of('fillText')) {
        for (const shape of level.shapes) {
          if (shape.label === call.args[0]) continue;
          checked += 1;
          // A stage and a wall are filled: no label of another's on them. Decor is an outline: none across its line.
          expect(boxMeetsPolygon(boxOf(call), toPixels(shape.points, viewport), shape.kind !== 'decor'), `${String(call.args[0])} on ${shape.label ?? shape.kind}`).toBe(false);
        }
      }
    }
    expect(checked).toBeGreaterThan(20);
  });

  it("a standing area's name stands in the largest part of the area clear of every shape over it, taken shape by shape", () => {
    // A stage in the middle, a bar at the right edge and a mixing desk at the lower left: the box round all three
    // leaves only a strip 50 cm high at the top, but the part above the stage, left of the bar, is 200 cm high.
    const { model } = built({
      ...chartOf([
        {
          id: 'L',
          name: 'Level',
          areas: [{ id: 'GA', name: 'Standing', capacity: 100, defaultCategory: 'A', shape: [[0, 0], [1200, 0], [1200, 600], [0, 600]] }],
          shapes: [
            { kind: 'stage', label: 'Stage', points: [[450, 200], [750, 200], [750, 400], [450, 400]] },
            { kind: 'wall', label: 'Bar', points: [[1050, 50], [1150, 50], [1150, 550], [1050, 550]] },
            { kind: 'decor', label: 'Mixing desk', points: [[60, 420], [300, 420], [300, 560], [60, 560]] },
          ],
        },
      ]),
    });
    const level = levelOf(model, 'L');
    const viewport = around(600, 300, 0.5, 800, 400);
    const call = drawn(level, viewport).context.of('fillText').find((one) => one.args[0] === 'Standing');
    expect(call).toBeDefined();
    const y = viewport.y + (call?.args[2] as number) / viewport.scale;
    const x = viewport.x + (call?.args[1] as number) / viewport.scale;
    // In the middle of the largest free part: above the stage, left of the bar, at 100 cm.
    expect(y).toBeCloseTo(100, 6);
    expect(x).toBeCloseTo(525, 6);
  });

  it("a wall's or a piece of decor's label gives way to a standing area's name where the two would meet", () => {
    // The decor fills the middle of the area, so the area's name, at its centroid, is inside the decor's outline, where
    // the decor's own label is too.
    const { model } = built({
      ...chartOf([
        {
          id: 'L',
          name: 'Level',
          areas: [{ id: 'GA', name: 'Standing', capacity: 100, defaultCategory: 'A', shape: [[0, 0], [1000, 0], [1000, 600], [0, 600]] }],
          shapes: [{ kind: 'decor', label: 'Bar', points: [[200, 100], [800, 100], [800, 500], [200, 500]] }],
        },
      ]),
    });
    const level = levelOf(model, 'L');
    const texts = drawn(level, around(500, 300, 0.5, 800, 600)).context.of('fillText').map((call) => call.args[0]);
    expect(texts).toEqual(['Standing']);
  });

  it('no two labels of a draw meet, on every sample and at every level of detail', () => {
    const scenes: [string, ModelLevel, Viewport][] = [];
    const arenaLevel = levelOf(arena().model, 'arena');
    const block = arenaLevel.sections[0]!.seats!;
    const [x, y] = [block.x[150] as number, block.y[150] as number];
    scenes.push(['arena fit', arenaLevel, fitPhone(arenaLevel)], ['arena desktop', arenaLevel, fit(arenaLevel, 1920, 1080)]);
    for (const pitchPx of [3.9, 6, 10.5, 14, 24, 40]) scenes.push([`arena ${pitchPx}`, arenaLevel, around(x, y, pitchPx / 50, 1200, 900)]);
    for (const name of ['mixed-floor', 'club-12-fa', 'club-12', 'balcony-2-levels', 'hall-50', 'theatre-50']) {
      for (const level of built(sample(name)).model.levels) {
        scenes.push([`${name} ${level.id} fit`, level, fit(level, 1200, 900)], [`${name} ${level.id} phone`, level, fitPhone(level)]);
      }
    }
    let labels = 0;
    for (const [what, level, viewport] of scenes) {
      const { context } = drawn(level, viewport);
      labels += context.of('fillText').length;
      expectApart(context, what);
    }
    expect(labels).toBeGreaterThan(50);
  });
});

/** A colour of the form #RGB or #RRGGBB as its three channels, or `undefined`. */
const channels = (colour: string): number[] | undefined => {
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(colour);
  if (short) return short.slice(1).map((digit) => parseInt(digit + digit, 16));
  const long = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(colour);
  return long ? long.slice(1).map((pair) => parseInt(pair, 16)) : undefined;
};
const luminance = (rgb: number[]): number => {
  const [r, g, b] = rgb.map((value) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: number[], b: number[]): number => {
  const [la, lb] = [luminance(a), luminance(b)];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
};

/**
 * The polygon each recorded fill of a path of straight lines filled, with its colour and opacity; a seat's mark is no
 * polygon here. A rounded corner is taken as its corner, and a curved edge as straight.
 */
const filledPolygons = (context: RecordingContext): { at: number; points: number[]; colour: string; alpha: number }[] => {
  const found: { at: number; points: number[]; colour: string; alpha: number }[] = [];
  let points: number[] = [];
  let straight = true;
  context.calls.forEach((call, at) => {
    if (call.op === 'beginPath') {
      points = [];
      straight = true;
    } else if (call.op === 'moveTo' || call.op === 'lineTo' || call.op === 'arcTo') points.push(call.args[0] as number, call.args[1] as number);
    else if (call.op === 'quadraticCurveTo') points.push(call.args[2] as number, call.args[3] as number);
    else if (call.op === 'arc' || call.op === 'rect') straight = false;
    else if (call.op === 'fill' && straight && points.length >= 6) found.push({ at, points, colour: call.fillStyle, alpha: call.globalAlpha });
    else if (call.op === 'fillRect') found.push({ at, points: [call.args[0], call.args[1], (call.args[0] as number) + (call.args[2] as number), call.args[1], (call.args[0] as number) + (call.args[2] as number), (call.args[1] as number) + (call.args[3] as number), call.args[0], (call.args[1] as number) + (call.args[3] as number)] as number[], colour: call.fillStyle, alpha: call.globalAlpha });
  });
  return found;
};
const inside = (points: number[], px: number, py: number): boolean => {
  let within = false;
  for (let i = 0, j = points.length / 2 - 1; i < points.length / 2; j = i, i += 1) {
    const [ax, ay, bx, by] = [points[2 * i] as number, points[2 * i + 1] as number, points[2 * j] as number, points[2 * j + 1] as number];
    if (ay > py !== by > py && px < ((bx - ax) * (py - ay)) / (by - ay) + ax) within = !within;
  }
  return within;
};
/** What is painted under the middle of each recorded label: every fill before it that holds that point, laid one over the other. */
const groundsOf = (context: RecordingContext): { call: Recorded; ground: number[] | undefined }[] => {
  const polygons = filledPolygons(context);
  return context.calls.flatMap((call, at) => {
    if (call.op !== 'fillText') return [];
    const [, x, y] = call.args as [string, number, number];
    let ground: number[] | undefined = [255, 255, 255];
    for (const polygon of polygons) {
      if (polygon.at > at || !inside(polygon.points, x, y)) continue;
      const top = channels(polygon.colour);
      ground = top === undefined || ground === undefined ? undefined : ground.map((value, k) => polygon.alpha * (top[k] as number) + (1 - polygon.alpha) * value);
    }
    return [{ call, ground }];
  });
};

describe('the colours a theme may hold', () => {
  it('reads a colour written as #RGB, #RGBA, #RRGGBB, #RRGGBBAA, rgb() or rgba() with commas or spaces, numbers or percentages, and hsl() or hsla()', () => {
    const white = [255, 255, 255, 1];
    for (const form of ['#FFF', '#FFFF', '#FFFFFF', '#FFFFFFFF', 'rgb(255, 255, 255)', 'rgb(255 255 255)', 'rgb(100% 100% 100%)', 'rgba(255,255,255,1)', 'rgb(255 255 255 / 1)', 'hsl(0 0% 100%)', 'hsl(0, 0%, 100%)', 'hsla(0deg 0% 100% / 1)', ' #ffffff ']) {
      expect(parseColour(form), form).toEqual(white);
    }
    expect(parseColour('#1F6FEB')).toEqual([31, 111, 235, 1]);
    expect(parseColour('hsl(120 100% 25%)')).toEqual([0, 128, 0, 1]);
    expect(parseColour('hsl(0.5turn 100% 50%)')).toEqual([0, 255, 255, 1]);
    expect(parseColour('rgba(0, 0, 0, 0.5)')).toEqual([0, 0, 0, 0.5]);
    expect(parseColour('#00000080')?.[3]).toBeCloseTo(128 / 255, 9);
    // Out of range, clamped as CSS clamps it.
    expect(parseColour('rgb(300 -5 0)')).toEqual([255, 0, 0, 1]);
    // A word, a system colour and the newer functions are the context's to read.
    for (const form of ['white', 'Canvas', '#GGG', '', 'color-mix(in srgb, red, blue)', 'rgb(1 2)', 'rgb(1 2 3 / 4 / 5)']) expect(parseColour(form), form).toBeUndefined();
  });

  it('a colour the parser cannot read is read by the context, which keeps its fill style, and one the context refuses is no colour', () => {
    // A stand-in that, like a browser's context, answers a named colour in hex and keeps its value for a colour it refuses.
    class Browserlike extends RecordingContextClass {
      private style = '#000000';
      override get fillStyle(): string {
        return this.style;
      }
      override set fillStyle(value: string | CanvasGradient | CanvasPattern) {
        const named: Record<string, string> = { white: '#ffffff', canvas: '#ffffff', canvastext: '#000000' };
        const text = String(value).toLowerCase();
        if (Object.prototype.hasOwnProperty.call(named, text)) this.style = named[text] as string;
        else if (parseColour(text) !== undefined) this.style = text;
      }
    }
    const context = new Browserlike();
    context.fillStyle = '#123456';
    expect(colourOn(context, 'white')).toEqual([255, 255, 255, 1]);
    expect(colourOn(context, 'Canvas')).toEqual([255, 255, 255, 1]);
    expect(colourOn(context, 'nonsense')).toBeUndefined();
    expect(colourOn(context, 'hsl(0 0% 0%)')).toEqual([0, 0, 0, 1]);
    expect(context.fillStyle).toBe('#123456');
  });

  it("each of the twelve colours of the theme, refused by the context, is the default theme's, and the other eleven are kept", () => {
    // A stand-in that, like a browser's context, keeps its value for a colour it cannot read.
    const refusing = (): Pick<CanvasRenderingContext2D, 'fillStyle'> => {
      let style = '#000000';
      return {
        get fillStyle(): string {
          return style;
        },
        set fillStyle(value: string | CanvasGradient | CanvasPattern) {
          if (parseColour(String(value)) !== undefined) style = String(value);
        },
      };
    };
    const keys = ['background', 'text', 'seatFree', 'seatTaken', 'seatYours', 'seatPending', 'sectionStroke', 'focusRing', 'textMuted', 'seatTakenFill', 'stageFill', 'stageText'] as const;
    const own = {
      ...defaultTheme,
      background: '#101010',
      text: '#202020',
      seatFree: '#303030',
      seatTaken: '#404040',
      seatYours: '#505050',
      seatPending: '#606060',
      sectionStroke: '#707070',
      focusRing: '#808080',
      textMuted: '#909090',
      seatTakenFill: '#A0A0A0',
      stageFill: '#B0B0B0',
      stageText: '#C0C0C0',
    };
    expect(themeOn(refusing(), own)).toBe(own);
    for (const key of keys) {
      const mended = themeOn(refusing(), { ...own, [key]: 'not-a-colour' });
      for (const other of keys) expect(mended[other], `${key} refused: ${other}`).toBe(other === key ? defaultTheme[key] : own[other]);
    }
  });

  it("a colour of the theme the context refuses is drawn as the default theme's, the background first", () => {
    class Refusing extends RecordingContextClass {
      private style = '#000000';
      override get fillStyle(): string {
        return this.style;
      }
      override set fillStyle(value: string | CanvasGradient | CanvasPattern) {
        // Like a browser's context: a colour it cannot read leaves the value as it was.
        if (parseColour(String(value)) !== undefined) this.style = String(value);
        super.fillStyle = this.style;
      }
    }
    const level = levelOf(built(sample('club-12')).model, 'ground');
    const context = new Refusing();
    draw(context, level, fitPhone(level), drawState({ taken: knownTaken(level), theme: { ...defaultTheme, background: 'not-a-colour', text: 'nor-this' } }));
    const background = context.of('fillRect')[0];
    expect(background?.fillStyle).toBe(defaultTheme.background);
    // A row's letter keeps the muted colour, which the context takes.
    for (const call of context.of('fillText')) expect([defaultTheme.text, defaultTheme.background, defaultTheme.textMuted, '#000000', '#FFFFFF']).toContain(call.fillStyle);
    expect(context.of('fillText').length).toBeGreaterThan(0);
    // A colour the context takes is kept, one it answers as exactly the first mark among them.
    class Inky extends Refusing {
      override set fillStyle(value: string | CanvasGradient | CanvasPattern) {
        super.fillStyle = String(value) === 'ink' ? '#010203' : value;
      }
      override get fillStyle(): string {
        return super.fillStyle;
      }
    }
    const inky = new Inky();
    draw(inky, level, fitPhone(level), drawState({ taken: knownTaken(level), theme: { ...defaultTheme, text: 'ink' } }));
    expect(inky.of('fillText').map((call) => call.fillStyle)).toContain('#010203');
  });

  it('where what is under a label cannot be read but the fill it is on can, the label is black or white, never the theme\'s text alone', () => {
    // The stand-in cannot read a word: the background "white" is unknown to it, and every wedge, translucent, is on it.
    const level = levelOf(arena().model, 'arena');
    const free: Record<string, Record<string, number>> = {};
    level.places.forEach((place, at) => {
      free[place.id] = { X: Math.round(place.seatCount * (0.2 + 0.6 * ((at % 4) / 3))) };
    });
    const [minX, minY, maxX, maxY] = level.sections[0]!.bounds;
    const viewport = around((minX + maxX) / 2, (minY + maxY) / 2, 3.9 / 50, 1600, 1200);
    // The sections' names: on a translucent wedge each. (The stage's label is on the floor, opaque, whose colour is read.)
    const names = drawn(level, viewport, { free, theme: { ...defaultTheme, background: 'white' } }).context.of('fillText').filter((call) => /^\d+$/.test(String(call.args[0])));
    expect(names.length).toBeGreaterThan(3);
    for (const call of names) expect(['#000000', '#FFFFFF'], String(call.args[0])).toContain(call.fillStyle);
  });

  it('a label stands out from a full-strength wedge, whatever form the theme writes its background in, a word or a system colour among them', () => {
    const level = levelOf(arena().model, 'arena');
    const [minX, minY, maxX, maxY] = level.sections[0]!.bounds;
    const viewport = around((minX + maxX) / 2, (minY + maxY) / 2, 3.9 / 50, 1600, 1200);
    for (const background of ['#FFFFFF', 'white', 'hsl(0 0% 100%)', 'rgb(255 255 255)', '#FFFFFFFF', 'Canvas']) {
      const { context } = drawn(level, viewport, { theme: { ...defaultTheme, background } });
      const names = context.of('fillText').filter((call) => /^\d+$/.test(String(call.args[0])));
      expect(names.length, background).toBeGreaterThan(3);
      // Every section is all free: its wedge is its category's colour at full strength, which is what is under its name.
      for (const call of names) {
        const place = level.places.find((one) => one.name === call.args[0]) as ModelSection;
        const fill = channels(level.chartColors[place.category] as string) as number[];
        // The ink may be the theme's own background, in the form the theme wrote it.
        const ink = parseColour(call.fillStyle)?.slice(0, 3) as number[];
        expect(contrast(ink, fill), `${background}: ${String(call.args[0])} in ${call.fillStyle}`).toBeGreaterThanOrEqual(4.5);
      }
      // The stage, opaque on the floor: its label in stageText on stageFill, whatever the background.
      const stage = drawn(level, fit(level, 1200, 900), { theme: { ...defaultTheme, background } }).context.of('fillText').find((call) => call.args[0] === 'Stage');
      expect(stage?.fillStyle, `${background}: Stage`).toBe(defaultTheme.stageText);
      expect(contrast(channels(defaultTheme.stageText) as number[], channels(defaultTheme.stageFill) as number[]), `${background}: Stage`).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('the colour of a label', () => {
  /** Scenes with labels on wedges of every strength, on standing areas and on a stage. */
  const scenes = (): [string, ModelLevel, Viewport, Partial<DrawState>][] => {
    const arenaLevel = levelOf(arena().model, 'arena');
    const free: Record<string, Record<string, number>> = {};
    arenaLevel.places.forEach((place, at) => {
      free[place.id] = { X: Math.round(place.seatCount * ((at % 9) / 8)) };
    });
    const [minX, minY, maxX, maxY] = arenaLevel.sections[0]!.bounds;
    const out: [string, ModelLevel, Viewport, Partial<DrawState>][] = [
      ['arena desktop', arenaLevel, fit(arenaLevel, 1920, 1080), { free }],
      ['arena near', arenaLevel, around((minX + maxX) / 2, (minY + maxY) / 2, 3.9 / 50, 1600, 1200), { free }],
      ['arena near, all free', arenaLevel, around((minX + maxX) / 2, (minY + maxY) / 2, 3.9 / 50, 1600, 1200), {}],
    ];
    // A text colour of 4.54 to 1 on white: every label on a plate's tint of a category stays readable.
    const mixed = built(sample('mixed-floor')).model.levels[0] as ModelLevel;
    out.push(['mixed-floor, a grey text', mixed, fit(mixed, 1200, 900), { theme: { ...defaultTheme, text: '#767676' } }]);
    for (const name of ['mixed-floor', 'club-12', 'hall-50']) {
      const level = built(sample(name)).model.levels[0] as ModelLevel;
      out.push([`${name} fit`, level, fit(level, 1200, 900), {}], [`${name} far`, level, around((level.bounds[0] + level.bounds[2]) / 2, (level.bounds[1] + level.bounds[3]) / 2, 3.9 / level.pitch, 1600, 1200), {}]);
    }
    return out;
  };

  /** Whether a recorded text stands in the middle of a seat: a seat's number, on its mark, which the grounds here do not see; the numbers' test holds its ink. */
  const onASeat = (level: ModelLevel, viewport: Viewport) => {
    const middles = [...seatsOnScreen(level, viewport).values()];
    return (call: Recorded): boolean => middles.some(([x, y]) => Math.abs(x - (call.args[1] as number)) < 1e-9 && Math.abs(y - (call.args[2] as number)) < 1e-9);
  };

  it('every label is drawn in a colour of at least 4.5 to 1 against what is painted under it, on the default theme', () => {
    let labels = 0;
    for (const [what, level, viewport, state] of scenes()) {
      const number = onASeat(level, viewport);
      for (const { call, ground } of groundsOf(drawn(level, viewport, state).context).filter((one) => !number(one.call))) {
        labels += 1;
        const ink = channels(call.fillStyle);
        expect(ground && ink, `${what}: ${String(call.args[0])}`).toBeTruthy();
        expect(contrast(ink as number[], ground as number[]), `${what}: ${String(call.args[0])} in ${call.fillStyle}`).toBeGreaterThanOrEqual(4.5);
      }
    }
    expect(labels).toBeGreaterThan(40);
  });

  it("with the theme's switch for no category colours on, no category colour reaches the context, and every label is the theme's text on the theme's background", () => {
    const system = { ...defaultTheme, background: 'Canvas', text: 'CanvasText', seatFree: 'CanvasText', seatTaken: 'GrayText', seatYours: 'Highlight', seatPending: 'LinkText', sectionStroke: 'CanvasText', focusRing: 'Highlight', textMuted: 'CanvasText', seatTakenFill: 'Canvas', stageFill: 'Canvas', stageText: 'CanvasText', noCategoryColors: true };
    const tokens = new Set([system.background, system.text, system.seatFree, system.seatTaken, system.seatYours, system.seatPending, system.sectionStroke, system.seatTakenFill, system.stageFill]);
    const plain = { ...defaultTheme, noCategoryColors: true };
    let labels = 0;
    for (const [what, level, viewport, state] of scenes()) {
      const { context } = drawn(level, viewport, { ...state, theme: system, categoryColors: { A: '#123456', LOWER: '#123456' } });
      for (const call of context.calls) {
        if (call.op === 'fill' || call.op === 'fillRect' || call.op === 'fillText') expect(tokens.has(call.fillStyle), `${what}: ${call.op} in ${call.fillStyle}`).toBe(true);
        if (call.op === 'stroke') expect(tokens.has(call.strokeStyle), `${what}: stroke in ${call.strokeStyle}`).toBe(true);
      }
      for (const call of context.of('fillText')) expect(call.fillStyle).toBe(system.text);
      // The same with the default theme's colours: every label the theme's text on the background or a plate, a row's
      // letter the muted text, and the stage's its stageText on its stageFill; a seat's number, on its mark, aside.
      const number = onASeat(level, viewport);
      const rows = new Set(level.places.flatMap((place) => place.rows.map((one) => one.label)));
      for (const { call, ground } of groundsOf(drawn(level, viewport, { ...state, theme: plain }).context).filter((one) => !number(one.call))) {
        labels += 1;
        expect(contrast(channels(call.fillStyle) as number[], ground as number[]), `${what}: ${String(call.args[0])}`).toBeGreaterThanOrEqual(4.5);
        expect(call.fillStyle, `${what}: ${String(call.args[0])}`).toBe(call.args[0] === 'Stage' ? plain.stageText : rows.has(call.args[0] as string) && call.font.startsWith('600 ') ? plain.textMuted : plain.text);
      }
    }
    expect(labels).toBeGreaterThan(40);
  });
});

describe('labels', () => {
  it("a label's direction is its own first letter's", () => {
    expect(textDirection('نیم‌طبقه')).toBe('rtl');
    expect(textDirection('ا‌ب')).toBe('rtl');
    expect(textDirection('אב')).toBe('rtl');
    expect(textDirection('101')).toBe('ltr');
    expect(textDirection('1 ب')).toBe('rtl');
    expect(textDirection('A ب')).toBe('ltr');
    expect(textDirection('ᠬᠠ')).toBe('ltr');
    expect(textDirection('👨‍👩')).toBe('ltr');
    expect(textDirection('')).toBe('ltr');
  });

  it('club-12-fa: its Persian row letter is drawn right to left and its Latin one left to right, each inside its plate, and its Persian section name only where it fits', () => {
    const { model } = built(sample('club-12-fa'));
    const level = levelOf(model, 'ground');
    const s1 = sectionOf(level, 'S1');
    const persianRow = 'ا‌ب';
    const persianName = 'نیم‌طبقه';
    // Near enough for the rows' labels to fit beside their seats, clear of the ring a seat at a row's end may have.
    const viewport = around(2, 4.5, 70, 412, 400);
    const { context } = drawn(level, viewport);
    const texts = context.of('fillText');
    const persian = texts.filter((call) => call.args[0] === persianRow);
    const latin = texts.filter((call) => call.args[0] === 'B');
    // One at each end of the row.
    expect(persian).toHaveLength(2);
    expect(latin.length).toBeGreaterThanOrEqual(2);
    for (const call of persian) expect(call.direction).toBe('rtl');
    for (const call of latin) expect(call.direction).toBe('ltr');
    const plate = plateOnScreen(s1, viewport);
    for (const call of [...persian, ...latin.filter((one) => textInside(one, plate))]) {
      expect(textInside(call, plate)).toBe(true);
      expect(call.clips).toBeGreaterThan(0);
    }
    expect(persian.map((call) => call.args[1] as number).sort((a, b) => a - b)[0]).toBeLessThan(onScreen(viewport, 1, 4)[0]);
    // Never 'inherit': a context that is not in a page would read it as left to right.
    expect(new Set(context.of('set direction').map((call) => call.args[0]))).toEqual(new Set(['ltr', 'rtl']));
    // Three seats wide, the section is too narrow at the sections level for its name at any scale: it is not drawn.
    for (const scale of [0.5, 1, 2, 3.9]) {
      const far = drawn(level, around(2, 4.5, scale)).context;
      expect(far.of('fillText').filter((call) => call.args[0] === persianName), String(scale)).toEqual([]);
    }
  });

  it("a section's name is drawn whole inside its wedge where it fits, right to left for a Persian one, and dropped where it does not fit", () => {
    const persianName = 'نیم‌طبقه';
    const { index, sections } = splitChart(generateArena());
    const named: ChartIndex = JSON.parse(JSON.stringify(index)) as ChartIndex;
    named.levels[0]!.sections![0]!.name = persianName;
    const model = buildModel(named);
    for (const part of sections) addSection(model, part);
    const level = levelOf(model, 'arena');
    const s101 = sectionOf(level, 'S101');
    const s102 = sectionOf(level, 'S102');
    // At fit every section is too small for its name; the standing floor is not.
    expect(drawn(level, fitPhone(level)).context.of('fillText').map((call) => call.args[0])).toEqual(['Floor']);
    const [minX, minY, maxX, maxY] = index.levels[0]!.sections![0]!.bounds;
    const viewport = around((minX + maxX) / 2, (minY + maxY) / 2, 3.9 / 50);
    expect(lodFor(s101.pitch * viewport.scale)).toBe('sections');
    const { context } = drawn(level, viewport);
    const persian = context.of('fillText').filter((call) => call.args[0] === persianName);
    expect(persian).toHaveLength(1);
    expect(persian[0]?.direction).toBe('rtl');
    expect(persian[0]?.font).toBe(`${NAME_PX}px ${defaultTheme.font}`);
    expect(textInside(persian[0] as Recorded, outlineOnScreen(s101, viewport))).toBe(true);
    const latin = context.of('fillText').filter((call) => call.args[0] === '102');
    expect(latin).toHaveLength(1);
    expect(latin[0]?.direction).toBe('ltr');
    expect(textInside(latin[0] as Recorded, outlineOnScreen(s102, viewport))).toBe(true);
    // Every name drawn lies in its own wedge, and none in a neighbour's.
    for (const call of context.of('fillText').filter((one) => one.args[0] !== 'Floor')) {
      const place = level.places.find((one) => one.name === call.args[0]) as ModelSection;
      expect(textInside(call, outlineOnScreen(place, viewport)), String(call.args[0])).toBe(true);
      for (const other of level.places) if (other !== place) expect(textInside(call, outlineOnScreen(other, viewport))).toBe(false);
    }
  });

  it("a row's letter is drawn beyond each end of its row where it fits inside its plate, and not where it does not", () => {
    const { model } = built(sample('mixed-floor'));
    const level = levelOf(model, 'floor');
    const s1 = sectionOf(level, 'S1');
    const rowLabelsOf = (context: RecordingContext): Recorded[] => context.of('fillText').filter((call) => call.args[0] === 'Row 1' || call.args[0] === 'Row 2');
    // 12 CSS pixels from seat to seat: the seats level, and no room beside a row for five letters.
    const close = around(5.5, 4.5, 12, 412, 200);
    expect(lodFor(s1.pitch * close.scale)).toBe('seats');
    expect(rowLabelsOf(drawn(level, close).context)).toEqual([]);
    // 100 pixels: room at both ends of both rows, clear of the ring a seat at a row's end may have.
    const closer = around(5.5, 4.5, 100, 1200, 400);
    const labels = rowLabelsOf(drawn(level, closer).context);
    expect(labels.map((call) => call.args[0]).sort()).toEqual(['Row 1', 'Row 1', 'Row 2', 'Row 2']);
    const plate = plateOnScreen(s1, closer);
    for (const call of labels) {
      expect(textInside(call, plate)).toBe(true);
      expect(call.clips).toBeGreaterThan(0);
    }
    // Beyond the first seat and beyond the last: one to the left of seat 1 of its row, one to the right of seat 8.
    const xs = labels.filter((call) => call.args[0] === 'Row 1').map((call) => call.args[1] as number).sort((x, y) => x - y);
    expect(xs[0]).toBeLessThan(onScreen(closer, 2, 4)[0]);
    expect(xs[1]).toBeGreaterThan(onScreen(closer, 9, 4)[0]);
    // On the arena, over one section: whatever row letter is drawn lies in a section's plate.
    const { model: arenaModel, index } = arena();
    const arenaLevel = levelOf(arenaModel, 'arena');
    const [minX, minY, maxX, maxY] = index.levels[0]!.sections![0]!.bounds;
    for (const pitchPx of [10.5, 20, 40]) {
      const viewport = around((minX + maxX) / 2, (minY + maxY) / 2, pitchPx / 50);
      const number = (call: Recorded): boolean => [...seatsOnScreen(arenaLevel, viewport).values()].some(([x, y]) => Math.abs(x - (call.args[1] as number)) < 1e-9 && Math.abs(y - (call.args[2] as number)) < 1e-9);
      const texts = drawn(arenaLevel, viewport).context.of('fillText').filter((call) => !number(call));
      if (pitchPx === 40) expect(texts.length).toBeGreaterThan(0);
      for (const call of texts) expect(arenaLevel.places.some((place) => place.plate !== null && textInside(call, plateOnScreen(place, viewport))), `${String(call.args[0])} at ${pitchPx}`).toBe(true);
    }
  });

  it('names are decided together among places of like size: a box whose name does not fit leaves the stalls and the circle named', () => {
    const level = theatre();
    // Nothing opened yet, the first paint a buyer sees: every place is drawn whole.
    const texts = (width: number, height: number): string[] => drawn(level, fit(level, width, height), { taken: {} }, false).context.of('fillText').map((call) => call.args[0] as string);
    const phone = texts(412, 600);
    expect(phone).toContain('Stalls');
    expect(phone).toContain('Circle');
    expect(phone).not.toContain('Box A');
    expect(texts(900, 700)).toEqual(expect.arrayContaining(['Stalls', 'Circle', 'Box A']));
    // The stalls and the circle are one class, the box another.
    const [stalls, circle, box] = ['ST', 'CI', 'BA'].map((id) => sectionOf(level, id));
    expect(stalls?.nameClass).toBe(circle?.nameClass);
    expect(box?.nameClass).not.toBe(stalls?.nameClass);
  });

  it('the arena is one class of names: none at a phone\'s fit, all hundred at 1200 by 900', () => {
    const level = levelOf(arena().model, 'arena');
    expect(new Set(level.places.map((place) => place.nameClass)).size).toBe(1);
    const names = new Set(level.places.map((place) => place.name));
    const named = (viewport: Viewport): string[] => drawn(level, viewport).context.of('fillText').map((call) => call.args[0] as string).filter((text) => names.has(text));
    expect(named(fitPhone(level))).toEqual([]);
    expect(new Set(named(fit(level, 1200, 900))).size).toBe(100);
  });

  it('eight equal boxes are named together or not at all, and a large section beside them by itself', () => {
    const boxes = (names: string[]): ModelLevel => {
      const sections = names.map((name, at) => ({ id: `B${at + 1}`, name, defaultCategory: 'A', rows: [row(`B${at + 1}-A`, 'A', [seat(`B${at + 1}-A-1`, at * 300, 0), seat(`B${at + 1}-A-2`, at * 300 + 50, 0)])] }));
      const large = { id: 'ST', name: 'Stalls', defaultCategory: 'A', rows: Array.from({ length: 10 }, (_, r) => row(`ST-${r}`, String(r + 1), Array.from({ length: 30 }, (_, k) => seat(`ST-${r}-${k + 1}`, k * 50, 400 + r * 85)))) };
      return levelOf(built(chartOf([{ id: 'L', name: 'Level', sections: [...sections, large] }])).model, 'L');
    };
    const equal = boxes(['Box 1', 'Box 2', 'Box 3', 'Box 4', 'Box 5', 'Box 6', 'Box 7', 'Box 8']);
    expect(new Set(equal.sections.slice(0, 8).map((section) => section.nameClass)).size).toBe(1);
    const viewport = (level: ModelLevel): Viewport => fit(level, 2400, 900);
    const named = (level: ModelLevel): string[] => drawn(level, viewport(level), { taken: {} }, false).context.of('fillText').map((call) => call.args[0] as string);
    expect(named(equal).filter((text) => text.startsWith('Box')).sort()).toEqual(['Box 1', 'Box 2', 'Box 3', 'Box 4', 'Box 5', 'Box 6', 'Box 7', 'Box 8']);
    expect(named(equal)).toContain('Stalls');
    // One box's name too long for its wedge: no box is named, and the stalls still are.
    const one = boxes(['Box 1', 'Box 2', 'Box 3', 'A box with a long name', 'Box 5', 'Box 6', 'Box 7', 'Box 8']);
    expect(named(one).filter((text) => /box/i.test(text))).toEqual([]);
    expect(named(one)).toContain('Stalls');
  });

  it("a draw decides the names from each class's data and the places on the canvas, and reads no other place's wedge", () => {
    const { model } = built(generateArena());
    const level = levelOf(model, 'arena');
    let reads = 0;
    for (const place of level.places) {
      const outline = place.outline;
      Object.defineProperty(place, 'outline', {
        get: () => {
          reads += 1;
          return outline;
        },
      });
    }
    const [minX, minY, maxX, maxY] = level.sections[0]!.bounds;
    const viewport = around((minX + maxX) / 2, (minY + maxY) / 2, 3.9 / 50);
    const meeting = level.places.filter((place) => {
      const [x0, y0, x1, y1] = place.bounds;
      const [vx0, vy0] = [viewport.x, viewport.y];
      const [vx1, vy1] = [viewport.x + viewport.width / viewport.scale, viewport.y + viewport.height / viewport.scale];
      return !(x1 < vx0 || x0 > vx1 || y1 < vy0 || y0 > vy1);
    });
    const { context } = drawn(level, viewport);
    expect(context.of('fillText').length).toBeGreaterThan(0);
    // Each wedge on the canvas read a few times (its path, its name, its row labels), and the one class's tightest place: far from 100.
    expect(meeting.length).toBeLessThanOrEqual(12);
    expect(reads).toBeLessThanOrEqual(4 * meeting.length + 4);
  });

  it("a section's name is never put on a shape that is not its own", () => {
    const level = theatre([{ kind: 'stage', label: 'Platform', points: [[400, 600], [800, 600], [800, 900], [400, 900]] }]);
    const texts = drawn(level, fit(level, 900, 700), { taken: {} }, false).context.of('fillText').map((call) => call.args[0]);
    // The platform covers the stalls' middle: their name is not drawn, nor, with it, the circle's, of the same class.
    expect(texts).not.toContain('Stalls');
    expect(texts).not.toContain('Circle');
    expect(texts).toContain('Box A');
  });

  it('at the sections level the places of a class are named all together or none, by whether every name fits, one off the canvas among them', () => {
    const level = levelOf(arena().model, 'arena');
    const names = new Set(level.places.map((place) => place.name));
    // At a phone's fit "111" alone would fit its wedge, its digits being the narrowest: no section is named.
    const phone = drawn(level, fitPhone(level)).context.of('fillText').map((call) => call.args[0] as string);
    expect(phone.filter((text) => names.has(text))).toEqual([]);
    // Near enough for every name to fit: every section on the canvas is named.
    const [minX, minY, maxX, maxY] = level.sections[0]!.bounds;
    const viewport = around((minX + maxX) / 2, (minY + maxY) / 2, 3.9 / 50, 1600, 1200);
    const near = drawn(level, viewport).context.of('fillText').map((call) => call.args[0] as string).filter((text) => names.has(text));
    const onCanvas = level.places.filter((place) => {
      const [x0, y0, x1, y1] = place.bounds;
      const [px0, py0] = onScreen(viewport, x0, y0);
      const [px1, py1] = onScreen(viewport, x1, y1);
      return px0 >= 0 && py0 >= 0 && px1 <= viewport.width && py1 <= viewport.height;
    });
    expect(onCanvas.length).toBeGreaterThan(3);
    for (const place of onCanvas) expect(near).toContain(place.name);
    // One name that does not fit its wedge, wherever its section is, and no section is named.
    const { index, sections } = splitChart(generateArena());
    const renamed: ChartIndex = JSON.parse(JSON.stringify(index)) as ChartIndex;
    renamed.levels[0]!.sections![59]!.name = 'W'.repeat(40);
    const model = buildModel(renamed);
    for (const part of sections) addSection(model, part);
    const other = levelOf(model, 'arena');
    expect(drawn(other, viewport).context.of('fillText').map((call) => call.args[0] as string).filter((text) => names.has(text))).toEqual([]);
  });

  it("a place's rows are all labelled at an end or none of them, by its widest label, at every zoom", () => {
    // Six rows of twelve seats, 50 cm apart, rows 80 cm apart, labels of one to six letters.
    const labels = ['A', 'BBBBBB', 'CC', 'DDDD', 'E', 'FFF'];
    const rows = labels.map((label, r) => row(`S-${r}`, label, Array.from({ length: 12 }, (_, k) => seat(`S-${r}-${k + 1}`, k * 50, r * 80))));
    const level = levelOf(built(chartOf([sectionLevel(rows)])).model, 'L');
    let both = 0;
    let none = 0;
    for (let pitchPx = 10; pitchPx <= 120; pitchPx += 2) {
      const viewport = around(275, 200, pitchPx / 50, 3000, 2000);
      const [firstX] = onScreen(viewport, 0, 0);
      const [lastX] = onScreen(viewport, 550, 0);
      const texts = drawn(level, viewport).context.of('fillText').filter((call) => labels.includes(call.args[0] as string));
      const left = texts.filter((call) => (call.args[1] as number) < firstX).map((call) => call.args[0]);
      const right = texts.filter((call) => (call.args[1] as number) > lastX).map((call) => call.args[0]);
      for (const end of [left, right]) {
        expect([0, labels.length], `${pitchPx}: ${end.join(' ')}`).toContain(end.length);
        if (end.length === labels.length) both += 1;
        else none += 1;
      }
    }
    // Both happen in the range: none near, all of them far enough in.
    expect(both).toBeGreaterThan(0);
    expect(none).toBeGreaterThan(0);
  });

  it("a place's rows are labelled by every row of it, those off the canvas too, so that panning changes nothing", () => {
    // The last row's label is too wide for the wedge; the others fit. Whether that row is on the canvas or not, no row
    // of the place is labelled.
    const labels = ['A', 'B', 'C', 'D', 'E', 'WWWWWWWWWWWW'];
    const rows = labels.map((label, r) => row(`S-${r}`, label, Array.from({ length: 12 }, (_, k) => seat(`S-${r}-${k + 1}`, k * 50, r * 80))));
    const level = levelOf(built(chartOf([sectionLevel(rows)])).model, 'L');
    for (const y of [0, 400]) {
      const viewport = around(275, y, 60 / 50, 1600, 200);
      const texts = drawn(level, viewport).context.of('fillText').map((call) => call.args[0]);
      expect(texts.filter((text) => labels.includes(text as string)), `${y}`).toEqual([]);
    }
    // Ten rows of one letter, only the middle four on the canvas. A wall off the canvas, where the first row's letter
    // would stand at its left end, keeps every row of the place unlettered, those on the canvas too. Without it, the
    // twelve letters of the rows near the canvas are drawn.
    const ten = 'ABCDEFGHIJ'.split('').map((label, r) => row(`T-${r}`, label, Array.from({ length: 12 }, (_, k) => seat(`T-${r}-${k + 1}`, k * 50, r * 80))));
    const tall = levelOf(built(chartOf([sectionLevel(ten)])).model, 'L');
    const walled = levelOf(built(chartOf([{ ...sectionLevel(ten), shapes: [{ kind: 'wall', points: [[-60, -10], [-40, -10], [-40, 10], [-60, 10]] }] }])).model, 'L');
    const middle = (level: ModelLevel): number => drawn(level, around(275, 360, 60 / 50, 2000, 360)).context.of('fillText').filter((call) => 'ABCDEFGHIJ'.includes(call.args[0] as string)).length;
    expect(middle(walled)).toBe(0);
    expect(middle(tall)).toBe(12);
    // Without the wide label every row is labelled at both ends.
    const short = labels.slice(0, 5).map((label, r) => row(`S-${r}`, label, Array.from({ length: 12 }, (_, k) => seat(`S-${r}-${k + 1}`, k * 50, r * 80))));
    const fine = levelOf(built(chartOf([sectionLevel(short)])).model, 'L');
    // The two rows on the canvas and the one just below it, within two pitches of its edge: three rows, both ends.
    expect(drawn(fine, around(275, 0, 60 / 50, 1600, 200)).context.of('fillText').filter((call) => labels.includes(call.args[0] as string)).length).toBe(6);
  });

  it("a place's row letters are dropped together, at both ends, where one of them meets a label placed before", () => {
    const rows = ['A', 'B', 'C', 'D'].map((label, r) => row(`S-${label}`, label, Array.from({ length: 8 }, (_, k) => seat(`S-${label}-${k + 1}`, k * 50, r * 80))));
    const viewport = around(175, 120, 1, 900, 500);
    const alone = levelOf(built(chartOf([sectionLevel(rows)])).model, 'L');
    const right = drawn(alone, viewport).context.of('fillText').filter((call) => (call.args[1] as number) > onScreen(viewport, 350, 0)[0]);
    expect(right.map((call) => call.args[0])).toEqual(['A', 'B', 'C', 'D']);
    // A standing area, named "Z", just where row B's label stands at the right end: its name is placed before the rows'.
    const [bx, by] = [viewport.x + (right[1]!.args[1] as number) / viewport.scale, viewport.y + (right[1]!.args[2] as number) / viewport.scale];
    const area = { id: 'GA', name: 'Z', capacity: 1, defaultCategory: 'A', shape: [[bx - 15, by - 15], [bx + 15, by - 15], [bx + 15, by + 15], [bx - 15, by + 15]] as [number, number][] };
    const level = levelOf(built(chartOf([{ ...sectionLevel(rows), areas: [area] }])).model, 'L');
    const texts = drawn(level, viewport).context.of('fillText');
    expect(texts.map((call) => call.args[0])).toContain('Z');
    // None of the right end's letters, not only B's; nor the left end's: a place's rows are lettered at both ends or neither.
    expect(texts.filter((call) => call.args[0] !== 'Z' && (call.args[1] as number) > onScreen(viewport, 350, 0)[0])).toEqual([]);
    expect(texts.filter((call) => (call.args[1] as number) < onScreen(viewport, 0, 0)[0])).toEqual([]);
  });

  it('no row letter is set below 11 px: rows closer together than a letter is tall are not lettered, and none is on another', () => {
    // Rows 20 cm apart, seats 50 cm apart: at 30 pixels from seat to seat the rows are 12 pixels apart, and their 11 px
    // letters are all drawn; at 25 they are 10 pixels apart, and no row is lettered.
    const rows = ['A', 'B', 'C', 'D'].map((label, r) => row(`S-${label}`, label, Array.from({ length: 6 }, (_, k) => seat(`S-${label}-${k + 1}`, k * 50, r * 20))));
    const level = levelOf(built(chartOf([sectionLevel(rows)])).model, 'L');
    const texts = drawn(level, around(125, 30, 30 / 50, 1200, 600)).context.of('fillText');
    expect(texts.map((call) => call.args[0]).sort()).toEqual(['A', 'A', 'B', 'B', 'C', 'C', 'D', 'D']);
    for (const call of texts) expect(call.font).toBe(`600 11px ${defaultTheme.font}`);
    expectApart(drawn(level, around(125, 30, 30 / 50, 1200, 600)).context, 'rows 12 px apart');
    expect(drawn(level, around(125, 30, 25 / 50, 1200, 600)).context.of('fillText')).toEqual([]);
  });

  it("a table's name is measured in its own size at every level of detail, and drawn only clear of its seats", () => {
    // Eight seats round a table, 150 cm from its middle, and the name in the middle.
    const name = 'Table WW';
    const seats = Array.from({ length: 8 }, (_, k) => seat(`T-${k + 1}`, 500 + 150 * Math.cos((k * Math.PI) / 4), 500 + 150 * Math.sin((k * Math.PI) / 4)));
    const { model } = built(chartOf([{ id: 'L', name: 'Level', tables: [{ id: 'T', name, defaultCategory: 'A', seats }] }]));
    const level = levelOf(model, 'L');
    const table = sectionOf(level, 'T');
    const font = `${NAME_PX}px ${defaultTheme.font}`;
    let drawnAt = 0;
    for (const scale of [0.02, 0.05, 0.08, 0.2, 0.5, 1]) {
      // The context comes in another font, as a host's may.
      for (const before of ['4px serif', '40px serif']) {
        const context = new RecordingContextClass();
        context.font = before;
        const viewport = around(500, 500, scale, 600, 600);
        draw(context, level, viewport, drawState({ taken: knownTaken(level) }));
        const measured = context.of('measureText').filter((call) => call.args[0] === name);
        expect(measured.length, `${scale} ${before}`).toBeGreaterThan(0);
        for (const call of measured) expect(call.font, `${scale} ${before}`).toBe(font);
        const named = context.of('fillText').filter((call) => call.args[0] === name);
        for (const call of named) {
          drawnAt += 1;
          expect(call.font).toBe(font);
          // Clear of every seat's mark, at every level that draws the seats.
          const detail = detailOf(table, scale, knownTaken(level));
          const [x0, y0, x1, y1] = boxOf(call);
          for (const one of seats) {
            const [sx, sy] = onScreen(viewport, one.x, one.y);
            const dx = Math.max(x0 - sx, 0, sx - x1);
            const dy = Math.max(y0 - sy, 0, sy - y1);
            expect(Math.hypot(dx, dy), `${scale}`).toBeGreaterThan(1.2 * detail.radius);
          }
        }
      }
    }
    expect(drawnAt).toBeGreaterThan(0);
  });

  it("a row's label and a table's name keep clear of the ring of a held or focused seat beside them, at every pitch and share", () => {
    // Each ring drawn in the buyer's colour, the buyer's seats' and the focused seat's: its middle and its outer edge.
    const ringsIn = (context: RecordingContext): { x: number; y: number; outer: number }[] =>
      context.calls.flatMap((call, at) => {
        if (call.op !== 'stroke' || call.strokeStyle !== defaultTheme.seatYours) return [];
        const begin = context.calls.map((one) => one.op).lastIndexOf('beginPath', at);
        return context.calls
          .slice(begin, at)
          .filter(wholeArc)
          .map((arc) => ({ x: arc.args[0] as number, y: arc.args[1] as number, outer: (arc.args[2] as number) + call.lineWidth / 2 }));
      });
    const gap = (box: [number, number, number, number], x: number, y: number): number => Math.hypot(Math.max(box[0] - x, 0, x - box[2]), Math.max(box[1] - y, 0, y - box[3]));

    // Three rows of eight seats, 50 cm apart and rows 80 cm apart, the first seat of every row held and the last of row
    // B focused. A row's label keeps a pixel from the end seat's mark, its ring among it.
    const letters = ['A', 'B', 'C'];
    const rows = letters.map((label, r) => row(`S-${label}`, label, Array.from({ length: 8 }, (_, k) => seat(`S-${label}-${k + 1}`, k * 50, r * 80))));
    const level = levelOf(built(chartOf([sectionLevel(rows)])).model, 'L');
    const yours = new Set(letters.map((label) => `S-${label}-1`));
    let labelled = 0;
    let rings = 0;
    for (const seatRadius of [0.26, 0.38]) {
      for (let pitchPx = 10; pitchPx <= 48; pitchPx += 0.5) {
        const { context } = drawn(level, around(175, 80, pitchPx / 50, 1200, 600), { yours, focused: 'S-B-8', seatRadius });
        const drawnRings = ringsIn(context);
        rings += drawnRings.length;
        for (const label of context.of('fillText').filter((call) => letters.includes(call.args[0] as string))) {
          labelled += 1;
          for (const ring of drawnRings) expect(gap(boxOf(label), ring.x, ring.y), `${seatRadius} at ${pitchPx}: ${String(label.args[0])}`).toBeGreaterThanOrEqual(ring.outer + 1 - 1e-9);
        }
      }
    }
    expect(labelled).toBeGreaterThan(0);
    expect(rings).toBeGreaterThan(0);

    // Sixteen seats round a table, 150 cm from its middle, one of them held and the one beside it focused. Its name keeps
    // 2.5 px from every seat's mark, its ring among it.
    const name = 'Table WW';
    const seats = Array.from({ length: 16 }, (_, k) => seat(`T-${k + 1}`, 500 + 150 * Math.cos((k * Math.PI) / 8), 500 + 150 * Math.sin((k * Math.PI) / 8)));
    const tables = levelOf(built(chartOf([{ id: 'L', name: 'Level', tables: [{ id: 'T', name, defaultCategory: 'A', seats }] }])).model, 'L');
    let named = 0;
    for (const seatRadius of [0.26, 0.38]) {
      for (let scale = 0.15; scale <= 0.6; scale += 0.002) {
        for (const [held, focused] of [['T-1', 'T-2'], ['T-2', 'T-1']]) {
          const { context } = drawn(tables, around(500, 500, scale, 600, 600), { yours: new Set([held as string]), focused, seatRadius });
          const drawnRings = ringsIn(context);
          for (const label of context.of('fillText').filter((call) => call.args[0] === name)) {
            named += 1;
            expect(drawnRings.length, `${seatRadius} at ${scale}`).toBe(2);
            for (const ring of drawnRings) expect(gap(boxOf(label), ring.x, ring.y), `${seatRadius} at ${scale}, ${String(held)} held`).toBeGreaterThanOrEqual(ring.outer + 2.5 - 1e-9);
          }
        }
      }
    }
    expect(named).toBeGreaterThan(0);
  });

  it('a name of 100 code points is drawn whole only where it fits its section, and never outside it', () => {
    const long = 'W'.repeat(100);
    // A section of 10 rows of 200 seats, 50 cm apart: about 200 pitches wide.
    const rows = Array.from({ length: 10 }, (_, r) => row(`S-${r}`, String(r + 1), Array.from({ length: 200 }, (_, s) => seat(`S-${r}-${s + 1}`, s * 50, r * 80))));
    const { model } = built(chartOf([{ id: 'L', name: 'Level', sections: [{ id: 'S', name: long, defaultCategory: 'A', rows }] }]));
    const level = levelOf(model, 'L');
    const section = sectionOf(level, 'S');
    expect([...long]).toHaveLength(100);
    // 720 CSS pixels at 12: the section is about 790 wide at a pitch of 3.9, and about 600 at 3.
    const wide = around(4975, 360, 3.9 / 50, 1200, 400);
    const narrow = around(4975, 360, 3 / 50, 1200, 400);
    const drawnWide = drawn(level, wide).context.of('fillText').filter((call) => call.args[0] === long);
    expect(drawnWide).toHaveLength(1);
    expect(textInside(drawnWide[0] as Recorded, outlineOnScreen(section, wide))).toBe(true);
    expect(drawnWide[0]?.clips).toBeGreaterThan(0);
    expect(drawn(level, narrow).context.of('fillText').filter((call) => call.args[0] === long)).toEqual([]);
    // Where it is drawn, the text is not squeezed to fit: no width is handed to fillText.
    expect(drawnWide[0]?.args).toHaveLength(3);
  });
});

/** theatre-50's level with these shapes on it beside its stage. */
function theatreWith(shapes: Shape[]): ModelLevel {
  const chart = sample('theatre-50');
  const levels = chart.levels.map((one) => ({ ...one, shapes: [...(one.shapes ?? []), ...shapes] }));
  return levelOf(built({ ...chart, levels }).model, 'main');
}

/** Each seat of a level on the canvas of a viewport, by id. */
function seatsOnScreen(level: ModelLevel, viewport: Viewport): Map<string, [number, number]> {
  const found = new Map<string, [number, number]>();
  for (const place of level.places) {
    const block = place.seats;
    for (let at = 0; block !== null && at < block.count; at += 1) found.set(block.ids[at] as string, onScreen(viewport, block.x[at] as number, block.y[at] as number));
  }
  return found;
}

/** A text a draw drew: its words, font, colour and alignment, the seat it is the number of where it stands on one, and the call. */
interface TextDrawn {
  text: string;
  font: string;
  colour: string;
  align: string;
  seatId: string | undefined;
  call: Recorded;
}

const T = defaultTheme;
/** In the stalls of theatre-50: a seat of the buyer's, one taken, one on its way in, one on its way out, the focused one and the hovered one. */
const heldId = 'S1-B-4';
const takenId = 'S1-B-5';
const pendingId = 'S1-B-6';
const releasingId = 'S1-C-2';
const focusedId = 'S1-C-3';
const hoverId = 'S1-C-4';

/** The texts of theatre-50 drawn at a pitch, every seat of it on the canvas, with the stalls' seats in the states above. */
function textsAt({ pitch, seatRadius, numbered, theme }: { pitch: number; seatRadius?: number; numbered?: Record<string, boolean>; theme?: DrawState['theme'] }): TextDrawn[] {
  const level = theatre50();
  const viewport = around(375, 280, pitch / 50, 1200, 900);
  const change: Partial<DrawState> = {
    yours: new Set([heldId, releasingId]),
    taken: { S1: new Set([takenId]) },
    pending: new Set([pendingId]),
    releasing: new Set([releasingId]),
    focused: focusedId,
    hover: hoverId,
  };
  if (seatRadius !== undefined) change.seatRadius = seatRadius;
  if (numbered !== undefined) change.numbered = numbered;
  if (theme !== undefined) change.theme = theme;
  const { context } = drawn(level, viewport, change);
  const seats = seatsOnScreen(level, viewport);
  return context.of('fillText').map((call) => {
    const [text, x, y] = call.args as [string, number, number];
    const seatId = [...seats].find(([, [sx, sy]]) => Math.abs(sx - x) < 1e-9 && Math.abs(sy - y) < 1e-9)?.[0];
    return { text, font: call.font, colour: call.fillStyle, align: call.textAlign, seatId, call };
  });
}

/** The seats' numbers a draw drew: the texts that stand on a seat. */
const numbersOf = (texts: TextDrawn[]): TextDrawn[] => texts.filter((one) => one.seatId !== undefined);

/** A part of a caption as drawn: its font, colour, alignment, point and box. */
interface CaptionPart {
  font: string;
  colour: string;
  align: string;
  x: number;
  y: number;
  box: [number, number, number, number];
  call: Recorded;
}

/** A draw of theatre-50 at a desktop's fit with this state, and what it drew of the stalls' caption, against the corners of the stalls' plate. */
function captionDraw(change: Partial<DrawState>, level: ModelLevel = theatre50(), viewport: Viewport = fit(level, 1200, 900)): {
  title: CaptionPart;
  detail: CaptionPart | undefined;
  free: CaptionPart | undefined;
  gapAbovePlate: number;
  frontLeft: [number, number];
  frontRight: [number, number];
  context: RecordingContext;
} {
  const { context } = drawn(level, viewport, change);
  const caption = change.captions?.S1 as Caption;
  const part = (text: string): CaptionPart | undefined => {
    const call = context.of('fillText').find((one) => one.args[0] === text);
    if (call === undefined || text === '') return undefined;
    return { font: call.font, colour: call.fillStyle, align: call.textAlign, x: call.args[1] as number, y: call.args[2] as number, box: boxOf(call), call };
  };
  const plate = sectionOf(level, 'S1').plate as Float64Array;
  const frontLeft = onScreen(viewport, plate[0] as number, plate[1] as number);
  const frontRight = onScreen(viewport, plate[2] as number, plate[3] as number);
  const title = part(caption.title);
  if (title === undefined) throw new Error('no caption title drawn');
  return { title, detail: part(caption.detail), free: part(caption.free), gapAbovePlate: Math.round((frontLeft[1] - title.box[3]) * 1e9) / 1e9, frontLeft, frontRight, context };
}

describe('captions, row letters and seat numbers', () => {
  it('seat numbers appear from a 44 px pitch at clamp(10, 0.9r, 13) px, weight 600, and never on a wheelchair, taken, yours or pending seat', () => {
    const texts = textsAt({ pitch: 44, seatRadius: 0.26 });
    expect(texts.find((t) => t.text === '3')).toMatchObject({ font: expect.stringMatching(/^600 10\.296px /) });
    expect(texts.map((t) => t.seatId)).not.toEqual(expect.arrayContaining(['S1-A-1', heldId, takenId, pendingId]));
    // None of the four, each on its own; every other seat of the stalls and the circle, by its label, the companion seat
    // S1-A-2, the one on its way out, the focused one and the hovered one among them.
    const numbers = numbersOf(texts);
    for (const seatId of ['S1-A-1', heldId, takenId, pendingId]) expect(numbers.map((t) => t.seatId)).not.toContain(seatId);
    const level = theatre50();
    const every = [...seatsOnScreen(level, fitPhone(level)).keys()];
    expect(numbers.map((t) => t.seatId).sort()).toEqual(every.filter((id) => !['S1-A-1', heldId, takenId, pendingId].includes(id)).sort());
    expect(numbers.map((t) => t.seatId)).toEqual(expect.arrayContaining(['S1-A-2', releasingId, focusedId, hoverId]));
    for (const one of numbers) expect(one.text, one.seatId).toBe(one.seatId?.split('-').pop());
    // In the ink that stands out on the seat's band colour, centred, left to right: as drawMark draws its label.
    const viewport = around(375, 280, 44 / 50, 1200, 900);
    const r = 0.26 * 44;
    const colours: MarkColours = { fill: '#1F6FEB', text: T.text, background: T.background, seatYours: T.seatYours, seatPending: T.seatPending, seatTaken: T.seatTaken, seatTakenFill: T.seatTakenFill };
    const reference = new RecordingContextClass();
    drawMark(reference, ...onScreen(viewport, 250, 160), r, { state: 'free', flags: [], colours, label: '3' });
    const [expected] = reference.of('fillText');
    const three = numbers.find((t) => t.seatId === 'S1-B-3');
    expect(three?.call).toMatchObject({ args: expected?.args, font: expected?.font, fillStyle: expected?.fillStyle, textAlign: 'center', textBaseline: 'middle', direction: 'ltr' });
    for (const one of numbers) {
      const band = one.seatId?.startsWith('S1') === true ? '#1F6FEB' : '#D29922';
      expect(one.colour, one.seatId).toBe(inkOn({ ground: parseColour(band)?.slice(0, 3), fill: undefined }, T));
      expect(contrast(channels(one.colour) as number[], channels(band) as number[]), one.seatId).toBeGreaterThanOrEqual(4.5);
      expect(one.font, one.seatId).toBe(`600 10.296px ${T.font}`);
    }
    // 13 px at the most, at the map's nearest, 64 px; 10 px at the least, for a small mark.
    expect(numbersOf(textsAt({ pitch: 64, seatRadius: 0.26 })).map((t) => t.font)).toContain(`600 13px ${T.font}`);
    expect(new Set(numbersOf(textsAt({ pitch: 44, seatRadius: 0.2 })).map((t) => t.font))).toEqual(new Set([`600 10px ${T.font}`]));
    // Without the colours of categories, the ink that stands out on seatFree.
    const plain = numbersOf(textsAt({ pitch: 44, seatRadius: 0.26, theme: { ...T, noCategoryColors: true } }));
    expect(plain.length).toBe(numbers.length);
    for (const one of plain) {
      expect(one.colour).toBe(inkOn({ ground: parseColour(T.seatFree)?.slice(0, 3), fill: undefined }, T));
      expect(contrast(channels(one.colour) as number[], channels(T.seatFree) as number[])).toBeGreaterThanOrEqual(4.5);
    }
    // A label that does not fit inside its mark is not drawn on it: mixed-floor's table seats are "Seat 1" to "Seat 6".
    const mixed = levelOf(built(sample('mixed-floor')).model, 'floor');
    const near = around(mixed.bounds[0] / 2 + mixed.bounds[2] / 2, mixed.bounds[1] / 2 + mixed.bounds[3] / 2, 64 / mixed.pitch, 2400, 1800);
    const words = drawn(mixed, near, { seatRadius: 0.26 }).context.of('fillText').map((call) => call.args[0] as string);
    expect(words.filter((text) => text.startsWith('Seat '))).toEqual([]);
    expect(words).toEqual(expect.arrayContaining(['1', '8']));
    // Two digits fit a circle of 11.44 px at 10.296 px, four do not; a diamond takes less, by its edges.
    expect([numberFits(12.4, 'circle', 11.44), numberFits(24.8, 'circle', 11.44), numberFits(12.4, 'diamond', 11.44), numberFits(18.6, 'diamond', 11.44), numberFits(6, 'square', 11.44)]).toEqual([true, false, true, false, false]);
  });

  it('below a 44 px pitch no number is drawn; hysteresis keeps them down to 44 × (1 − 0.1)', () => {
    expect(NUMBERS_FROM_PX).toBe(44);
    const both = { S1: true, S2: true };
    // From below: none at 43.9, all at 44.
    expect(numbersOf(textsAt({ pitch: 43.9, seatRadius: 0.26 }))).toEqual([]);
    expect(numbersOf(textsAt({ pitch: 43.9, seatRadius: 0.26, numbered: { S1: false, S2: false } }))).toEqual([]);
    expect(numbersOf(textsAt({ pitch: 44, seatRadius: 0.26 })).length).toBe(46);
    // From above, numbered in the frame before: kept at 40, down to 39.6, and gone at 39.5.
    expect(numbersOf(textsAt({ pitch: 40, seatRadius: 0.26, numbered: both })).length).toBe(46);
    expect(numbersOf(textsAt({ pitch: 39.6, seatRadius: 0.26, numbered: both })).length).toBe(46);
    expect(numbersOf(textsAt({ pitch: 39.5, seatRadius: 0.26, numbered: both }))).toEqual([]);
    expect(numbersOf(textsAt({ pitch: 40, seatRadius: 0.26 }))).toEqual([]);
    // Each place by what it was itself: the stalls kept at 40, the circle, not numbered before, not.
    const one = numbersOf(textsAt({ pitch: 40, seatRadius: 0.26, numbered: { S1: true } }));
    expect(one.length).toBeGreaterThan(0);
    expect(one.every((t) => t.seatId?.startsWith('S1-') === true)).toBe(true);
    expect([numbersAt(43.9, false), numbersAt(44, false), numbersAt(39.6, true), numbersAt(39.5, true), numbersAt(43.9, undefined)]).toEqual([false, true, true, false, false]);
  });

  it('row letters are clamp(11, 0.25 × pitch, 13) px, weight 600, in textMuted, 0.92 pitch past the end seats, at both ends or neither', () => {
    const level = theatre50();
    const rowsY: Record<string, number> = { A: 100, B: 160, C: 220, D: 400, E: 460 };
    const lettersOf = (at: ModelLevel, viewport: Viewport): Recorded[] => drawn(at, viewport).context.of('fillText').filter((call) => Object.prototype.hasOwnProperty.call(rowsY, call.args[0] as string));
    for (const [pitch, size] of [[30, 11], [40, 11], [48, 12], [52, 13], [64, 13]] as const) {
      const viewport = around(375, 280, pitch / 50, 1200, 900);
      const letters = lettersOf(level, viewport);
      expect(letters.map((call) => call.args[0]).sort(), String(pitch)).toEqual(['A', 'A', 'B', 'B', 'C', 'C', 'D', 'D', 'E', 'E']);
      const ends = [onScreen(viewport, 150 - 0.92 * 50, 0)[0], onScreen(viewport, 600 + 0.92 * 50, 0)[0]];
      for (const call of letters) {
        const [label, x, y] = call.args as [string, number, number];
        expect(call.font, `${pitch} ${label}`).toBe(`600 ${size}px ${T.font}`);
        expect(call.fillStyle, `${pitch} ${label}`).toBe(T.textMuted);
        expect(y).toBeCloseTo(onScreen(viewport, 0, rowsY[label] as number)[1], 9);
        expect(Math.min(...ends.map((end) => Math.abs(end - x))), `${pitch} ${label}`).toBeLessThan(1e-9);
      }
      // One letter at each end of each row.
      expect(letters.filter((call) => (call.args[1] as number) < onScreen(viewport, 150, 0)[0])).toHaveLength(5);
    }
    // Where 0.92 pitch past the end seat would reach the end seat's mark, its ring at the default share among it, the rows
    // are not lettered: not moved farther out.
    expect(lettersOf(level, around(375, 280, 15 / 50, 1200, 900))).toEqual([]);
    // A wall where row B's letter stands at the right end: no row of the stalls is lettered, at either end; the circle's are.
    const walled = theatreWith([{ kind: 'wall', points: [[640, 150], [660, 150], [660, 170], [640, 170]] }]);
    const letters = lettersOf(walled, around(375, 280, 48 / 50, 1200, 900)).map((call) => call.args[0]);
    expect(letters.filter((label) => label === 'A' || label === 'B' || label === 'C')).toEqual([]);
    expect(letters.sort()).toEqual(['D', 'D', 'E', 'E']);
    // A muted colour that does not stand out 4.5 to 1 from the plate under it gives way to the ink that does: a row's
    // letter, and a caption's detail and free count.
    const faint = { ...T, textMuted: '#C8C8C8' };
    const viewport = around(375, 280, 48 / 50, 1200, 900);
    const faintLetters = drawn(level, viewport, { theme: faint }).context.of('fillText').filter((call) => Object.prototype.hasOwnProperty.call(rowsY, call.args[0] as string));
    expect(faintLetters).toHaveLength(10);
    for (const call of faintLetters) expect(call.fillStyle).toBe(T.text);
    const cap = captionDraw({ theme: faint, captions: { S1: { title: 'Stalls', detail: 'Band A · $25.00', free: 'Free: 23' } } });
    expect([cap.detail?.colour, cap.free?.colour]).toEqual([T.text, T.text]);
  });

  it("a caption sits above the plate's front-left corner, 12 px clear (9 compact): the title at 650, then the detail and, right-aligned, the free count in textMuted", () => {
    const cap = captionDraw({ captions: { S1: { title: 'Stalls', detail: 'Band A · $25.00', free: 'Free: 23' } } });
    expect(cap.title).toMatchObject({ font: expect.stringMatching(/^650 14px /), colour: T.text });
    expect(cap.detail).toMatchObject({ font: expect.stringMatching(/^500 13px /), colour: T.textMuted });
    expect(cap.free?.align).toBe('right');
    expect(cap.gapAbovePlate).toBe(12);
    // In the theme's font; the free count in textMuted at 500 13 px too.
    expect(cap.title.font).toBe(`650 14px ${T.font}`);
    expect(cap.free).toMatchObject({ font: `500 13px ${T.font}`, colour: T.textMuted });
    // The title begins at the front-left corner and the detail 6 px after it; the free count ends at the front-right corner.
    expect(cap.title.box[0]).toBeCloseTo(cap.frontLeft[0], 9);
    expect(cap.detail?.box[0] as number).toBeCloseTo(cap.title.box[2] + 6, 9);
    expect(cap.free?.box[2] as number).toBeCloseTo(cap.frontRight[0], 9);
    expect(cap.frontRight[0]).toBeGreaterThan(cap.frontLeft[0]);
    // One line: the foot of each part 12 px above the corner.
    for (const part of [cap.title, cap.detail, cap.free]) expect(part?.box[3] as number).toBeCloseTo(cap.frontLeft[1] - 12, 9);
    // Clipped to the canvas, not to an outline: the clip in force is the canvas's rectangle.
    const at = cap.context.calls.indexOf(cap.title.call);
    const clip = cap.context.calls.slice(0, at).filter((call) => call.op === 'clip').pop() as Recorded;
    expect(cap.title.call.clips).toBeGreaterThan(0);
    const clipCorners = pathOf(cap.context, clip).filter((call) => call.op === 'moveTo' || call.op === 'lineTo').map((call) => [call.args[0], call.args[1]]);
    expect(clipCorners).toEqual([
      [0, 0],
      [1200, 0],
      [1200, 900],
      [0, 900],
    ]);
    // At a phone's size: the title at 12.5 px, 9 px clear.
    const compact = captionDraw({ compact: true, captions: { S1: { title: 'Stalls', detail: 'Band A · $25.00', free: 'Free: 23' } } });
    expect(compact.title.font).toBe(`650 12.5px ${T.font}`);
    expect(compact.detail?.font).toBe(`500 13px ${T.font}`);
    expect(compact.gapAbovePlate).toBe(9);
    // A part with no words is left out, and the rest drawn as before.
    const bare = captionDraw({ captions: { S1: { title: 'Stalls', detail: '', free: 'Free: 23' } } });
    expect(bare.detail).toBeUndefined();
    expect(bare.free?.box[2] as number).toBeCloseTo(bare.frontRight[0], 9);
    // No captions handed, as in the editor: none drawn.
    const level = theatre50();
    expect(drawn(level, fit(level, 1200, 900)).context.of('fillText').map((call) => call.args[0])).not.toContain('Stalls');
    // Under a bar over the canvas's top that reaches a pixel into the title: none of it; one that stops at its top: all.
    const top = cap.title.box[1];
    const words = (bandTop: number): string[] => drawn(level, fit(level, 1200, 900), { bandTop, captions: { S1: { title: 'Stalls', detail: 'Band A · $25.00', free: 'Free: 23' } } }).context.of('fillText').map((call) => call.args[0] as string);
    expect(words(top + 1)).not.toContain('Stalls');
    expect(words(top + 1)).not.toContain('Free: 23');
    expect(words(top)).toEqual(expect.arrayContaining(['Stalls', 'Band A · $25.00', 'Free: 23']));
    // Off the canvas at its left, or past its right: none of it.
    const shifted = (dx: number): string[] => drawn(level, { ...fit(level, 1200, 900), x: fit(level, 1200, 900).x + dx }, { captions: { S1: { title: 'Stalls', detail: 'Band A · $25.00', free: 'Free: 23' } } }).context.of('fillText').map((call) => call.args[0] as string);
    expect(shifted((cap.title.box[0] + 1) / fit(level, 1200, 900).scale)).not.toContain('Stalls');
    expect(shifted(-(1200 - (cap.free?.box[2] as number) + 1) / fit(level, 1200, 900).scale)).not.toContain('Free: 23');
  });

  it('a caption that does not fit is left out whole, never cut', () => {
    // Two places side by side, no stage: a narrow one of four seats, 310 px across its front at 50 px from seat to seat,
    // and its neighbour of twelve. A Korean title of 40 characters is 336 px wide at 14 px.
    const long = '가나다라마바사아자차카타파하거너더러머버서어저처커터퍼허고노도로모보소오조초코토';
    expect([...long]).toHaveLength(40);
    const seats = (prefix: string, from: number, count: number) => Array.from({ length: count }, (_, k) => seat(`${prefix}-A-${k + 1}`, from + 50 * k, 0));
    const level = levelOf(
      built(chartOf([{ id: 'L', name: 'Level', sections: [{ id: 'N', name: 'n', defaultCategory: 'A', rows: [row('N-A', 'A', seats('N', 0, 4))] }, { id: 'W', name: 'w', defaultCategory: 'A', rows: [row('W-A', 'A', seats('W', 400, 12))] }] }])).model,
      'L',
    );
    const viewport = around(475, 0, 1, 1400, 600);
    const neighbour = { title: '스톨', detail: 'A석 · ₩25,000', free: '남은 좌석 12' };
    const narrow = { title: long, detail: 'B석 · ₩15,000', free: '남은 좌석 4' };
    const texts = drawn(level, viewport, { captions: { N: narrow, W: neighbour } }).context.of('fillText');
    const words = texts.map((call) => call.args[0] as string);
    // None of the narrow place's three parts, and no piece of its title.
    for (const part of [narrow.title, narrow.detail, narrow.free]) expect(words).not.toContain(part);
    for (const text of words) expect(long.includes(text), text).toBe(false);
    // Its neighbour's whole caption is drawn; and no text is squeezed to a width.
    expect(words).toEqual(expect.arrayContaining([neighbour.title, neighbour.detail, neighbour.free]));
    for (const call of texts) expect(call.args).toHaveLength(3);
    // The same title on the wide place is drawn, whole.
    const wide = drawn(level, viewport, { captions: { W: narrow } }).context.of('fillText').filter((call) => call.args[0] === long);
    expect(wide).toHaveLength(1);
    expect(wide[0]?.args).toHaveLength(3);
    // A short title whose free count does not fit beside it: nothing of the caption, not the title alone.
    const crowded = drawn(level, viewport, { captions: { N: { title: 'n1', detail: '', free: long } } }).context.of('fillText').map((call) => call.args[0]);
    expect(crowded).not.toContain('n1');
    expect(crowded).not.toContain(long);
    // The long title alone, wider than the narrow place's front: not drawn, neither whole past the plate's end nor cut at it.
    const alone = drawn(level, viewport, { captions: { N: { title: long, detail: '', free: '' } } }).context.of('fillText').map((call) => call.args[0] as string);
    for (const text of alone) expect(long.includes(text), text).toBe(false);
  });

  it('captions come after place names in the label order and never overlap a shape or another label', () => {
    expect(LABEL_ORDER).toEqual(['place', 'caption', 'stage', 'area', 'row', 'shape']);
    // K: two rows of ten seats at y 200 and 280, so its plate's front is at y 160; at a scale of 1 its caption's title
    // stands from y 134 to 148, from x -80.
    const ten = (prefix: string, label: string, y: number, from = 0) => row(`${prefix}-${label}`, label, Array.from({ length: 10 }, (_, k) => seat(`${prefix}-${label}-${k + 1}`, from + 50 * k, y)));
    const kept = { id: 'K', name: 'Kept', defaultCategory: 'A', rows: [ten('K', 'A', 200), ten('K', 'B', 280)] };
    const caption = { K: { title: 'Kept', detail: 'Band A · $25.00', free: 'Free: 20' } };
    const parts = [caption.K.title, caption.K.detail, caption.K.free];
    const viewport = around(225, 200, 1, 1200, 800);
    const levelWith = (extra: Partial<Level>): ModelLevel => levelOf(built(chartOf([{ id: 'L', name: 'Level', sections: [kept], ...extra }])).model, 'L');
    const wordsOf = (level: ModelLevel, change: Partial<DrawState>, known = true): string[] => drawn(level, viewport, change, known).context.of('fillText').map((call) => call.args[0] as string);
    expect(wordsOf(levelWith({}), { captions: caption })).toEqual(expect.arrayContaining(parts));
    // A place drawn whole, its taken seats not known, whose name stands where the title would: the name is placed first.
    const upper = levelWith({ sections: [kept, { id: 'U', name: 'Upper', defaultCategory: 'A', rows: [ten('U', 'A', 141, -300)] }] });
    const named = wordsOf(upper, { captions: caption, taken: { K: new Set() } }, false);
    expect(named).toContain('Upper');
    for (const part of parts) expect(named).not.toContain(part);
    // A standing area in front of the plate whose name stands where the title would: the caption is placed first.
    const floor = levelWith({ areas: [{ id: 'GA', name: 'Floor', capacity: 10, defaultCategory: 'A', shape: [[-120, 110], [20, 110], [20, 160], [-120, 160]] }] });
    expect(wordsOf(floor, {})).toContain('Floor');
    const over = wordsOf(floor, { captions: caption });
    expect(over).toEqual(expect.arrayContaining(parts));
    expect(over).not.toContain('Floor');
    // The area's own caption, where it would meet the place's: the place's is placed first.
    const both = wordsOf(floor, { captions: { ...caption, GA: { title: 'F', detail: '', free: '' } } });
    expect(both).toEqual(expect.arrayContaining(parts));
    expect(both).not.toContain('F');
    expect(wordsOf(floor, { captions: { GA: { title: 'F', detail: '', free: '' } } })).toContain('F');
    // A wall across where the caption would stand, or a piece of decor whose line crosses its free count: no part of it.
    for (const shape of [
      { kind: 'wall', points: [[-100, 130], [600, 130], [600, 140], [-100, 140]] },
      { kind: 'decor', points: [[480, 120], [500, 120], [500, 150], [480, 150]] },
    ] as Shape[]) {
      const blocked = wordsOf(levelWith({ shapes: [shape] }), { captions: caption });
      for (const part of parts) expect(blocked, shape.kind).not.toContain(part);
    }
    // Over the samples and the arena, from the dots level in, a caption for every place and standing area: no two labels
    // meet, and no part of a caption is on a shape.
    const scenes: [string, ModelLevel, Viewport][] = [];
    for (const name of ['theatre-50', 'mixed-floor', 'balcony-2-levels', 'hall-50', 'club-12']) {
      for (const level of built(sample(name)).model.levels) {
        const [x0, y0, x1, y1] = level.bounds;
        scenes.push([`${name} ${level.id} fit`, level, fit(level, 1200, 900)], [`${name} ${level.id} phone`, level, fitPhone(level)]);
        for (const pitchPx of [12, 30, 44, 64]) scenes.push([`${name} ${level.id} ${pitchPx}`, level, around((x0 + x1) / 2, (y0 + y1) / 2, pitchPx / level.pitch, 1200, 900)]);
      }
    }
    const arenaLevel = levelOf(arena().model, 'arena');
    const block = arenaLevel.sections[0]!.seats!;
    for (const pitchPx of [6, 12, 24, 40]) scenes.push([`arena ${pitchPx}`, arenaLevel, around(block.x[150] as number, block.y[150] as number, pitchPx / 50, 1200, 900)]);
    let captions = 0;
    for (const [what, level, at] of scenes) {
      const every: Record<string, Caption> = {};
      for (const place of [...level.places, ...level.areas]) every[place.id] = { title: place.name, detail: 'Band A · $25.00', free: 'Free: 123' };
      for (const compact of [false, true]) {
        const { context } = drawn(level, at, { captions: every, compact });
        expectApart(context, `${what}${compact ? ' compact' : ''}`);
        for (const call of context.of('fillText')) {
          if (call.font.startsWith('650 ') || call.args[0] === 'Band A · $25.00' || call.args[0] === 'Free: 123') {
            captions += 1;
            for (const shape of level.shapes) expect(boxMeetsPolygon(boxOf(call), toPixels(shape.points, at), shape.kind !== 'decor'), `${what}: ${String(call.args[0])} on ${shape.kind}`).toBe(false);
          }
        }
      }
    }
    expect(captions).toBeGreaterThan(30);
  });

  it("a caption keeps off every seat's mark and dot, its own place's and every other's, or is left out whole", () => {
    // The arena's sections stand in rings, its side ones turned: the edge of a plate that faces up the canvas most nearly
    // has the seats of the ring beyond it close above it. A caption for every place, about sections all round the
    // rings, at the dots and seats levels, at a desktop's size and a phone's.
    const level = levelOf(arena().model, 'arena');
    const every: Record<string, Caption> = {};
    for (const place of level.places) every[place.id] = { title: `T-${place.id}`, detail: 'Band A · $25.00', free: `Free: ${place.id}` };
    const views: [string, number][] = [
      ['S221', 20],
      ['S111', 20],
      ['S111', 30],
      ['S131', 20],
    ];
    for (const [at, section] of level.sections.entries()) if (at % 8 === 0) for (const pitchPx of [6, 8, 12, 30, 44]) views.push([section.id, pitchPx]);
    const taken = knownTaken(level);
    const over: string[] = [];
    let captions = 0;
    for (const [id, pitchPx] of views) {
      const [x0, y0, x1, y1] = sectionOf(level, id).bounds;
      const viewport = around((x0 + x1) / 2, (y0 + y1) / 2, pitchPx / 50, 1200, 900);
      // Each place drawn with its seats, and how far a seat's mark or dot reaches from its middle there, whatever its
      // state: a mark as far as `markExtent`; a dot as far as the buyer's square, 1.6 times it, or the dashed ring about
      // one being given up, 1.5 px out with half its 1.5 px line.
      const seated = level.places.flatMap((place) => {
        const { lod, radius } = detailOf(place, viewport.scale, taken);
        return place.seats === null || lod === 'sections' ? [] : [{ block: place.seats, dots: lod === 'dots', reach: lod === 'seats' ? markExtent(radius) : Math.max(1.6 * radius, radius + 2.25) }];
      });
      for (const compact of [false, true]) {
        const { context } = drawn(level, viewport, { captions: every, compact });
        for (const call of context.of('fillText')) {
          const text = call.args[0] as string;
          if (!text.startsWith('T-') && text !== 'Band A · $25.00' && !text.startsWith('Free: ')) continue;
          captions += 1;
          const [b0, b1, b2, b3] = boxOf(call);
          for (const { block, dots, reach } of seated) {
            const [s0, t0] = onScreen(viewport, block.bounds[0], block.bounds[1]);
            const [s1, t1] = onScreen(viewport, block.bounds[2], block.bounds[3]);
            if (s1 + reach < b0 || s0 - reach > b2 || t1 + reach < b1 || t0 - reach > b3) continue;
            for (let at = 0; at < block.count; at += 1) {
              const [sx, sy] = onScreen(viewport, block.x[at] as number, block.y[at] as number);
              const [dx, dy] = [Math.max(b0 - sx, 0, sx - b2), Math.max(b1 - sy, 0, sy - b3)];
              // A dot is a square: its side meets the box; a mark lies within its reach of its middle.
              if (dots ? dx < reach && dy < reach : Math.hypot(dx, dy) < reach) over.push(`${id} at ${pitchPx}${compact ? ' compact' : ''}: "${text}" over ${block.ids[at] as string}`);
            }
          }
        }
      }
    }
    expect(over.slice(0, 8)).toEqual([]);
    // Not by leaving every caption out: those clear of seats are drawn.
    expect(captions).toBeGreaterThan(40);
  });

  it("a caption is left out where a seat's mark or dot reaches within 2.5 px of it, and drawn where none does", () => {
    // K: two rows of ten seats at y 200 and 280, its caption a title alone. P, after K among the places: a row of three
    // seats 50 cm apart, its middle seat right above the middle of K's title, `gap` CSS pixels above the title's box.
    const ten = (label: string, y: number) => row(`K-${label}`, label, Array.from({ length: 10 }, (_, k) => seat(`K-${label}-${k + 1}`, 50 * k, y)));
    const kept = { id: 'K', name: 'Kept', defaultCategory: 'A', rows: [ten('A', 200), ten('B', 280)] };
    const captions = { K: { title: 'Kept', detail: '', free: '' } };
    const titleOf = (level: ModelLevel, viewport: Viewport): [number, number, number, number] | undefined => {
      const call = drawn(level, viewport, { captions }).context.of('fillText').find((one) => one.args[0] === 'Kept');
      return call === undefined ? undefined : boxOf(call);
    };
    // At 50 px from seat to seat, the seats level, and at 8, the dots level.
    for (const scale of [1, 0.16]) {
      const viewport = around(225, 240, scale, 1200, 800);
      const title = titleOf(levelOf(built(chartOf([{ id: 'L', name: 'Level', sections: [kept] }])).model, 'L'), viewport);
      if (title === undefined) throw new Error(`no title drawn at a scale of ${scale}`);
      const withSeatsAbove = (gap: number): ModelLevel => {
        const [x, y] = [viewport.x + (title[0] + title[2]) / 2 / scale, viewport.y + (title[1] - gap) / scale];
        const above = { id: 'P', name: 'Above', defaultCategory: 'A', rows: [row('P-A', 'A', [seat('P-A-1', x - 50, y), seat('P-A-2', x, y), seat('P-A-3', x + 50, y)])] };
        return levelOf(built(chartOf([{ id: 'L', name: 'Level', sections: [kept, above] }])).model, 'L');
      };
      const { lod, radius } = detailOf(sectionOf(withSeatsAbove(100), 'P'), scale, { P: new Set() });
      expect(lod).toBe(scale === 1 ? 'seats' : 'dots');
      // As far as P's seat reaches above its middle, whatever its state: its mark (`markExtent`); or its dot, the buyer's
      // square, 1.6 times it, or the dashed ring about one being given up, 1.5 px out with half its 1.5 px line.
      const reach = lod === 'seats' ? markExtent(radius) : Math.max(1.6 * radius, radius + 2.25);
      const drawnAt = (gap: number): boolean => titleOf(withSeatsAbove(gap), viewport) !== undefined;
      expect(drawnAt(100), `${lod}: far off`).toBe(true);
      expect(drawnAt(reach - 0.5), `${lod}: under the seat's reach`).toBe(false);
      expect(drawnAt(reach + 2), `${lod}: within 2.5 px of it`).toBe(false);
      // A mark's reach and 2.5 px more; a dot's, to its corners and with the snap to the device's pixels, under 12 px.
      expect(drawnAt(lod === 'seats' ? reach + 3 : 12), `${lod}: clear of it`).toBe(true);
      if (lod !== 'seats') continue;
      // Whole or not at all: the free count, at the plate's far end and nowhere near P, goes with the title.
      const full = { K: { title: 'Kept', detail: 'Band A · $25.00', free: 'Free: 20' } };
      const words = (gap: number): string[] => drawn(withSeatsAbove(gap), viewport, { captions: full }).context.of('fillText').map((call) => call.args[0] as string);
      expect(words(100)).toEqual(expect.arrayContaining(Object.values(full.K)));
      for (const part of Object.values(full.K)) expect(words(reach - 0.5)).not.toContain(part);
    }
  });

  it("mixed-floor's standing area shows its caption at the dots and seats levels and none at the sections level, and one that does not fit inside it is left out whole", () => {
    const level = levelOf(built(sample('mixed-floor')).model, 'floor');
    expect(level.pitch).toBe(1);
    const short = { title: 'Floor', detail: 'C', free: 'Free: 9' };
    const long = { title: 'Floor', detail: 'Standing · $15', free: 'Free: 150' };
    // About the area's centroid, 9.9 m across and 14.5 m down.
    const words = (scale: number, caption: Caption): unknown[] => drawn(level, around(9.9, 14.5, scale, 1200, 900), { captions: { GA1: caption } }).context.of('fillText').map((call) => call.args[0]);
    for (const scale of [9, 20]) {
      expect(lodFor(level.pitch * scale), String(scale)).not.toBe('sections');
      for (const part of Object.values(short)) expect(words(scale, short).filter((word) => word === part), `${scale}: ${part}`).toHaveLength(1);
    }
    expect(lodFor(level.pitch * 3)).toBe('sections');
    for (const part of Object.values(short)) expect(words(3, short)).not.toContain(part);
    // At the dots level the long one is wider than the area there: none of it, and the area's name in its place.
    const tight = words(9, long);
    for (const part of Object.values(long)) expect(tight).not.toContain(part);
    expect(tight).toContain('Standing floor');
    // At the seats level it fits, whole.
    for (const part of Object.values(long)) expect(words(20, long).filter((word) => word === part), part).toHaveLength(1);
  });

  it("a standing area's caption stands inside it, at its centroid or beside the shapes over it, from the dots level in: whole, else the area's name alone, as before", () => {
    const callsOf = (level: ModelLevel, viewport: Viewport, change: Partial<DrawState>): Recorded[] => drawn(level, viewport, change).context.of('fillText');
    const wordsOf = (level: ModelLevel, viewport: Viewport, change: Partial<DrawState>): string[] => callsOf(level, viewport, change).map((call) => call.args[0] as string);
    // hall-50's standing area at a desktop's fit: each part of its caption, once; its name is not drawn beside it.
    const hall = levelOf(built(sample('hall-50')).model, 'main');
    const standing = { title: 'Standing', detail: 'Band A · $25.00', free: 'Free: 10' };
    const hallCalls = callsOf(hall, fit(hall, 1200, 900), { captions: { GA1: standing } });
    for (const part of Object.values(standing)) expect(hallCalls.filter((call) => call.args[0] === part), part).toHaveLength(1);
    expect(hallCalls.find((call) => call.args[0] === 'Standing')?.font).toMatch(/^650 14px /);
    // Floor: 6,000 by 2,000 cm, its centroid at (3,000, 1,000). The level's pitch, 50 cm, is that of a row of three seats
    // far above it.
    const caption = { title: 'Floor', detail: 'Band A · $25.00', free: 'Free: 120' };
    const parts = Object.values(caption);
    const levelWith = (shape: Point[], extra: Partial<Level> = {}): ModelLevel => {
      const kept = { id: 'K', name: 'Kept', defaultCategory: 'A', rows: [row('K-A', 'A', [seat('K-A-1', 0, -9000), seat('K-A-2', 50, -9000), seat('K-A-3', 100, -9000)])] };
      return levelOf(built(chartOf([{ id: 'L', name: 'Level', ...extra, sections: [kept, ...(extra.sections ?? [])], areas: [{ id: 'GA', name: 'Floor', capacity: 200, defaultCategory: 'A', shape }] }])).model, 'L');
    };
    const wide: Point[] = [[0, 0], [6000, 0], [6000, 2000], [0, 2000]];
    const floor = levelWith(wide);
    const at = (scale: number): Viewport => around(3000, 1000, scale, 1200, 900);
    /** The three parts drawn, each once, and their boxes. */
    const lineOf = (calls: Recorded[], what: string): Recorded[] =>
      parts.map((part) => {
        const found = calls.filter((call) => call.args[0] === part);
        expect(found, `${what}: ${part}`).toHaveLength(1);
        return found[0] as Recorded;
      });
    // At the dots level (8 px from seat to seat) and the seats level (20), and at a phone's size: one line, the title at
    // 650, the detail and the free count at 500 in textMuted, 6 px apart, their feet level, the line's middle at the
    // area's centroid, and every part inside the area.
    let line: [number, number, number, number] = [0, 0, 0, 0];
    for (const [scale, compact] of [
      [0.16, false],
      [0.4, false],
      [0.16, true],
    ] as const) {
      const what = `${scale}${compact ? ' compact' : ''}`;
      expect(lodFor(50 * scale), what).not.toBe('sections');
      const [title, detail, free] = lineOf(callsOf(floor, at(scale), { captions: { GA: caption }, compact }), what) as [Recorded, Recorded, Recorded];
      expect(title.font, what).toMatch(compact ? /^650 12\.5px / : /^650 14px /);
      expect(detail.font, what).toMatch(/^500 13px /);
      expect(free.font, what).toMatch(/^500 13px /);
      expect([detail.fillStyle, free.fillStyle], what).toEqual([defaultTheme.textMuted, defaultTheme.textMuted]);
      const [tb, db, fb] = [boxOf(title), boxOf(detail), boxOf(free)];
      expect(db[0] - tb[2], what).toBeCloseTo(6, 9);
      expect(fb[0] - db[2], what).toBeCloseTo(6, 9);
      expect(db[3], what).toBeCloseTo(tb[3], 9);
      expect(fb[3], what).toBeCloseTo(tb[3], 9);
      const [cx, cy] = onScreen(at(scale), 3000, 1000);
      expect((tb[0] + fb[2]) / 2, what).toBeCloseTo(cx, 6);
      expect((Math.min(tb[1], db[1], fb[1]) + tb[3]) / 2, what).toBeCloseTo(cy, 6);
      for (const box of [tb, db, fb]) expect(boxInPolygon(box, toPixels(wide, at(scale))), what).toBe(true);
      if (scale === 0.16 && !compact) line = [tb[0], Math.min(tb[1], db[1], fb[1]), fb[2], tb[3]];
    }
    // No captions handed, as in the editor, or at the sections level (3 px from seat to seat): its name alone.
    for (const [scale, change] of [
      [0.16, {}],
      [0.06, { captions: { GA: caption } }],
    ] as const) {
      const calls = callsOf(floor, at(scale), change);
      expect(calls.filter((call) => call.args[0] === 'Floor').map((call) => call.font.startsWith('650 ')), String(scale)).toEqual([false]);
      for (const part of [caption.detail, caption.free]) expect(calls.map((call) => call.args[0]), String(scale)).not.toContain(part);
    }
    // A stage over the centroid: the caption stands beside it, every part inside the area and off the stage.
    const stage: Point[] = [[2000, 500], [4000, 500], [4000, 1500], [2000, 1500]];
    for (const call of lineOf(callsOf(levelWith(wide, { shapes: [{ kind: 'stage', points: stage }] }), at(0.16), { captions: { GA: caption } }), 'beside a stage')) {
      expect(boxInPolygon(boxOf(call), toPixels(wide, at(0.16))), String(call.args[0])).toBe(true);
      expect(boxMeetsPolygon(boxOf(call), toPixels(stage, at(0.16)), true), String(call.args[0])).toBe(false);
    }
    // A piece of decor 60 px right of the centroid, which the name there would clear and the line does not: the caption
    // stands beside it, and the name is not drawn as well.
    const decor: Point[] = [[3375, 875], [3435, 875], [3435, 1125], [3375, 1125]];
    const besideDecor = lineOf(callsOf(levelWith(wide, { shapes: [{ kind: 'decor', points: decor }] }), at(0.16), { captions: { GA: caption } }), 'beside decor');
    for (const call of besideDecor) expect(boxMeetsPolygon(boxOf(call), toPixels(decor, at(0.16)), false), String(call.args[0])).toBe(false);
    expect(boxOf(besideDecor[0] as Recorded)[0]).not.toBeCloseTo(onScreen(at(0.16), 3000, 1000)[0] - (line[2] - line[0]) / 2, 3);
    /** That none of the caption is drawn, and the area's name is, once, as a name. */
    const nameOnly = (calls: Recorded[], what: string): void => {
      for (const part of [caption.detail, caption.free]) expect(calls.map((call) => call.args[0]), what).not.toContain(part);
      expect(calls.filter((call) => call.args[0] === 'Floor').map((call) => call.font.startsWith('650 ')), what).toEqual([false]);
    };
    // A narrow area, 1,000 cm across, 160 px at the dots level: the line does not fit inside it.
    nameOnly(callsOf(levelWith([[0, 0], [1000, 0], [1000, 2000], [0, 2000]]), around(500, 1000, 0.16, 1200, 900), { captions: { GA: caption } }), 'narrow');
    // A row of seats of another section 4 px above the line, inside the area: within their dots' reach.
    const y = at(0.16).y + (line[1] - 4) / 0.16;
    const over = { id: 'P', name: 'Over', defaultCategory: 'A', rows: [row('P-A', 'A', [seat('P-A-1', 2950, y), seat('P-A-2', 3000, y), seat('P-A-3', 3050, y)])] };
    nameOnly(callsOf(levelWith(wide, { sections: [over] }), at(0.16), { captions: { GA: caption } }), 'under seats');
    // A shallow area, 250 cm deep, with a section in front of it whose caption stands up in the area across the middle
    // of the line: the section's caption is placed first, and the area's name stands in place of the caption it gave
    // way to, as with no caption of the area's.
    const shallow = levelWith([[0, 0], [6000, 0], [6000, 250], [0, 250]], {
      sections: [{ id: 'S', name: 'Below', defaultCategory: 'A', rows: [row('S-A', 'A', Array.from({ length: 31 }, (_, k) => seat(`S-A-${k + 1}`, 3300 + 50 * k, 290)))] }],
    });
    const front = { title: 'Below', detail: 'Band B · $40.00', free: 'Free: 31' };
    const pit = around(3000, 125, 0.16, 1200, 900);
    lineOf(callsOf(shallow, pit, { captions: { GA: caption } }), 'shallow, alone');
    for (const captions of [{ S: front }, { S: front, GA: caption }] as Record<string, Caption>[]) {
      const calls = callsOf(shallow, pit, { captions });
      const what = `shallow, captions of ${Object.keys(captions).join(' and ')}`;
      expect(calls.map((call) => call.args[0]), what).toEqual(expect.arrayContaining(Object.values(front)));
      nameOnly(calls, what);
    }
    // Under the bar over the canvas's top, or a pixel off its left edge, or its free count a pixel off its right edge,
    // or its foot a pixel below its bottom edge: none of the caption, not the parts that are in sight.
    for (const [what, viewport, change] of [
      ['under the bar', at(0.16), { bandTop: line[1] + 1 }],
      ['off the left edge', { ...at(0.16), x: at(0.16).x + (line[0] + 1) / 0.16 }, {}],
      ['off the right edge', { ...at(0.16), x: at(0.16).x + (line[2] - 1201) / 0.16 }, {}],
      ['off the bottom edge', { ...at(0.16), y: at(0.16).y + (line[3] - 901) / 0.16 }, {}],
    ] as const) {
      const words = wordsOf(floor, viewport, { captions: { GA: caption }, ...change });
      for (const part of [caption.detail, caption.free]) expect(words, what).not.toContain(part);
    }
    // In sight with the bar and the canvas's edges just clear of it: drawn.
    lineOf(callsOf(floor, at(0.16), { captions: { GA: caption }, bandTop: line[1] - 0.5 }), 'below the bar');
    lineOf(callsOf(floor, { ...at(0.16), x: at(0.16).x + (line[0] - 0.5) / 0.16 }, { captions: { GA: caption } }), 'on the left edge');
    lineOf(callsOf(floor, { ...at(0.16), x: at(0.16).x + (line[2] - 1199.5) / 0.16 }, { captions: { GA: caption } }), 'on the right edge');
    lineOf(callsOf(floor, { ...at(0.16), y: at(0.16).y + (line[3] - 899.5) / 0.16 }, { captions: { GA: caption } }), 'on the bottom edge');
  });
});
