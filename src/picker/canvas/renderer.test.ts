import { describe, expect, it } from 'vitest';
import { splitChart, type ChartIndex, type SeatFlag } from '../../format/index';
import { generateArena } from '../../samples/arena';
import type { MapDocument } from '../adapter';
import { overlayCategory } from '../documents';
import { defaultTheme } from '../theme';
import { around, arena, built, chartOf, drawState, drawn, expectSound, fitPhone, levelOf, onScreen, row, sample, seat, sectionLevel } from './canvas-rig.test';
import { lodFor } from './lod';
import { addSection, buildModel, type ModelLevel, type ModelSection } from './model';
import { ADVANCE, type Recorded, type RecordingContext } from './recording-context';
import { NAME_PX, overlayOf, textDirection, type DrawState } from './renderer';
import { inConvex } from './seat-index';
import type { Viewport } from './viewport';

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

/** Whether the box the stand-in measures for a recorded `fillText` lies inside an outline on the canvas. */
const textInside = (call: Recorded, outline: Float64Array): boolean => {
  const [text, x, y] = call.args as [string, number, number];
  const size = Number(/(\d+)px/.exec(call.font)?.[1]);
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
    // Free: the seat's circle filled. Taken: no fill of it, its circle stroked and a stroke across it.
    expect(seatFills(free, LOWER)).toHaveLength(1);
    expect(seatFills(taken, LOWER)).toHaveLength(0);
    const stroke = taken.of('stroke').filter((call) => call.strokeStyle === defaultTheme.seatTaken);
    expect(stroke).toHaveLength(1);
    expect(taken.of('arc')).toHaveLength(1);
    expect(strokedLines(taken, defaultTheme.seatTaken)).toHaveLength(1);
  });

  it("a taken seat's ring and stroke are in the theme's colour for a taken seat, #818B98 by default, and follow a theme that changes it", () => {
    expect(defaultTheme.seatTaken).toBe('#818B98');
    const taken = seatDrawn({ taken: { S: new Set(['S-A-1']) } });
    expect(taken.of('stroke').map((call) => call.strokeStyle)).toContain('#818B98');
    const themed = seatDrawn({ taken: { S: new Set(['S-A-1']) }, theme: { ...defaultTheme, seatTaken: '#123456' } });
    expect(themed.of('stroke').map((call) => call.strokeStyle)).toContain('#123456');
    expect(themed.of('stroke').map((call) => call.strokeStyle)).not.toContain('#818B98');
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
    // On its way out: in its category's colour, with a dashed ring in the buyer's.
    const out = seatDrawn({ yours: seats, releasing: seats });
    expect(out.of('fill').map((call) => call.fillStyle)).toContain(LOWER);
    expect(out.of('stroke').filter((call) => call.strokeStyle === defaultTheme.seatYours && call.lineDash.length > 0)).toHaveLength(1);
    // On its way in: a dotted ring and a dot, in the colour of a seat that is pending.
    const going = seatDrawn({ pending: seats });
    expect(going.of('stroke').filter((call) => call.strokeStyle === defaultTheme.seatPending && call.lineDash.length > 0)).toHaveLength(1);
    expect(going.of('fill').map((call) => call.fillStyle)).toContain(defaultTheme.seatPending);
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
    expect(plain.of('arc')).toHaveLength(1);
    expect(wheelchair.of('rect')).toHaveLength(1);
    expect(wheelchair.of('arc')).toHaveLength(0);
    // A diamond: four corners, closed.
    expect(companion.of('arc')).toHaveLength(0);
    expect(companion.of('lineTo').length).toBeGreaterThanOrEqual(3);
    // A bar over the seat, in the colour of text.
    const bar = strokedLines(restricted, defaultTheme.text);
    expect(bar).toHaveLength(1);
    expect((bar[0]?.args[1] as number) < 100).toBe(true);
    // A seat with both flags is the wheelchair space it is.
    expect(shapeOf(both)).toEqual(shapeOf(wheelchair));
    // The shape stays whatever the state: a taken wheelchair space is a square stroked.
    const takenSpace = seatDrawn({ taken: { S: new Set(['S-A-1']) } }, ['wheelchair']);
    expect(takenSpace.of('rect')).toHaveLength(1);
    expect(takenSpace.of('stroke').filter((call) => call.strokeStyle === defaultTheme.seatTaken)).toHaveLength(1);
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

  it('at the sections level a section with no free seat is drawn fainter than one that is all free', () => {
    const level = levelOf(arena().model, 'arena');
    const free = { S101: { LOWER: 300 }, S102: { LOWER: 0 }, S103: { LOWER: 150, OTHER: -5 } };
    const { context } = drawn(level, fitPhone(level), drawState({ free }));
    const wedges = context.of('fill').filter((call) => call.fillStyle === LOWER);
    // In the order of the level: 101, 102, 103, then the rest, of which nothing is known.
    expect(wedges.slice(0, 4).map((call) => call.globalAlpha)).toEqual([1, 0.25, 0.25 + 0.75 * 0.5, 1]);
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
    expect(JSON.parse(widths[0] as string)).toContain(1.5);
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

  it('club-12-fa: its Persian row label is drawn right to left and its Latin one left to right, each inside its section, and its Persian section name only where it fits', () => {
    const { model } = built(sample('club-12-fa'));
    const level = levelOf(model, 'ground');
    const s1 = sectionOf(level, 'S1');
    const persianRow = 'ا‌ب';
    const persianName = 'نیم‌طبقه';
    // Near enough for the rows' labels to fit beside their seats.
    const viewport = around(2, 4.5, 60, 412, 400);
    const { context } = drawn(level, viewport);
    const texts = context.of('fillText');
    const persian = texts.filter((call) => call.args[0] === persianRow);
    const latin = texts.filter((call) => call.args[0] === 'B');
    // One at each end of the row.
    expect(persian).toHaveLength(2);
    expect(latin.length).toBeGreaterThanOrEqual(2);
    for (const call of persian) expect(call.direction).toBe('rtl');
    for (const call of latin) expect(call.direction).toBe('ltr');
    const outline = outlineOnScreen(s1, viewport);
    for (const call of [...persian, ...latin.filter((one) => textInside(one, outline))]) {
      expect(textInside(call, outline)).toBe(true);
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

  it("a row's label is drawn beyond each end of its row where it fits inside its section, and not where it does not", () => {
    const { model } = built(sample('mixed-floor'));
    const level = levelOf(model, 'floor');
    const s1 = sectionOf(level, 'S1');
    const rowLabelsOf = (context: RecordingContext): Recorded[] => context.of('fillText').filter((call) => call.args[0] === 'Row 1' || call.args[0] === 'Row 2');
    // 12 CSS pixels from seat to seat: the seats level, and no room beside a row for five letters.
    const close = around(5.5, 4.5, 12, 412, 200);
    expect(lodFor(s1.pitch * close.scale)).toBe('seats');
    expect(rowLabelsOf(drawn(level, close).context)).toEqual([]);
    // 80 pixels: room at both ends of both rows.
    const closer = around(5.5, 4.5, 80, 1200, 400);
    const labels = rowLabelsOf(drawn(level, closer).context);
    expect(labels.map((call) => call.args[0]).sort()).toEqual(['Row 1', 'Row 1', 'Row 2', 'Row 2']);
    const outline = outlineOnScreen(s1, closer);
    for (const call of labels) {
      expect(textInside(call, outline)).toBe(true);
      expect(call.clips).toBeGreaterThan(0);
    }
    // Beyond the first seat and beyond the last: one to the left of seat 1 of its row, one to the right of seat 8.
    const xs = labels.filter((call) => call.args[0] === 'Row 1').map((call) => call.args[1] as number).sort((x, y) => x - y);
    expect(xs[0]).toBeLessThan(onScreen(closer, 2, 4)[0]);
    expect(xs[1]).toBeGreaterThan(onScreen(closer, 9, 4)[0]);
    // On the arena, over one section: whatever row label is drawn lies in its own section's wedge.
    const { model: arenaModel, index } = arena();
    const arenaLevel = levelOf(arenaModel, 'arena');
    const [minX, minY, maxX, maxY] = index.levels[0]!.sections![0]!.bounds;
    for (const pitchPx of [10.5, 20, 40]) {
      const viewport = around((minX + maxX) / 2, (minY + maxY) / 2, pitchPx / 50);
      const texts = drawn(arenaLevel, viewport).context.of('fillText');
      if (pitchPx === 40) expect(texts.length).toBeGreaterThan(0);
      for (const call of texts) expect(arenaLevel.places.some((place) => textInside(call, outlineOnScreen(place, viewport))), `${String(call.args[0])} at ${pitchPx}`).toBe(true);
    }
  });

  it('a name of 100 code points is drawn whole only where it fits its section, and never outside it', () => {
    const long = 'W'.repeat(100);
    // A section of 10 rows of 200 seats, 50 cm apart: about 200 pitches wide.
    const rows = Array.from({ length: 10 }, (_, r) => row(`S-${r}`, String(r + 1), Array.from({ length: 200 }, (_, s) => seat(`S-${r}-${s + 1}`, s * 50, r * 80))));
    const { model } = built(chartOf([{ id: 'L', name: 'Level', sections: [{ id: 'S', name: long, defaultCategory: 'A', rows }, { id: 'T', name: 'Next', defaultCategory: 'A', rows: [row('T-A', 'A', [seat('T-A-1', 11000, 0), seat('T-A-2', 11050, 0)])] }] }]));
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
