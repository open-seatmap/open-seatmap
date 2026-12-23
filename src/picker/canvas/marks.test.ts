// @vitest-environment jsdom
// The marks of a seat, read off a recording context: the shape, its fill, its
// rings, the tick, the cross, the wheelchair figure, the bar of a restricted
// view and the number, each with its size as a share of the mark's radius; and
// the swatch of a mark, which is the same drawing written as SVG.

import { describe, expect, it } from 'vitest';
import type { SeatFlag } from '../../format/index';
import { defaultTheme } from '../theme';
import { SvgPathContext, drawMark, markShapeSvg, markSvg, type MarkColours, type MarkSpec, type MarkState } from './marks';
import { RecordingContext, type Recorded } from './recording-context';
import type { DrawContext } from './renderer';

/** A colour for each part of a mark, every one of them its own. */
const C: MarkColours = Object.freeze({
  fill: '#1F6FEB',
  text: '#1F2328',
  background: '#FEFEFE',
  seatYours: '#0969DA',
  seatPending: '#0550AE',
  seatTaken: '#71717A',
  seatTakenFill: '#E4E4E7',
});

const mark = (state: MarkState, flags: SeatFlag[] = []): MarkSpec => ({ state, flags, colours: C });

/** What a drawing does to a recording context. */
function record(draw: (ctx: DrawContext) => void): Recorded[] {
  const context = new RecordingContext();
  draw(context);
  return context.calls;
}

const PATH_OPS = ['moveTo', 'lineTo', 'arc', 'arcTo', 'quadraticCurveTo', 'closePath', 'rect'];

/** A path filled or stroked: the calls that made it since its `beginPath`, and what it was painted with. */
interface Paint {
  op: 'fill' | 'stroke';
  colour: string;
  width: number;
  dash: number[];
  cap: string;
  path: Recorded[];
}

function paintsOf(calls: Recorded[]): Paint[] {
  const paints: Paint[] = [];
  let path: Recorded[] = [];
  for (const call of calls) {
    if (call.op === 'beginPath') path = [];
    else if (call.op === 'fill' || call.op === 'stroke') paints.push({ op: call.op, colour: call.op === 'fill' ? call.fillStyle : call.strokeStyle, width: call.lineWidth, dash: call.lineDash, cap: call.lineCap, path });
    else if (PATH_OPS.includes(call.op)) path.push(call);
  }
  return paints;
}

const argsOf = (call: Recorded): number[] => call.args as number[];

/** Each fill: its colour, and its shape: a circle by its radius, a rounded outline by the radius of its corners. */
const fillsOf = (calls: Recorded[]): { colour: string; shape: string; r: number }[] =>
  paintsOf(calls)
    .filter((paint) => paint.op === 'fill')
    .map((paint) => {
      const arc = paint.path.find((call) => call.op === 'arc');
      if (arc !== undefined) return { colour: paint.colour, shape: 'arc', r: argsOf(arc)[2] as number };
      const corner = paint.path.find((call) => call.op === 'arcTo');
      return corner !== undefined ? { colour: paint.colour, shape: 'arcTo', r: argsOf(corner)[4] as number } : { colour: paint.colour, shape: 'lines', r: 0 };
    });

/** The straight segments of a path, `[x0, y0, x1, y1]` each. */
function segmentsOf(path: Recorded[]): number[][] {
  const segments: number[][] = [];
  let at: number[] | undefined;
  for (const call of path) {
    if (call.op === 'moveTo') at = argsOf(call);
    else if (call.op === 'lineTo') {
      if (at !== undefined) segments.push([at[0] as number, at[1] as number, ...argsOf(call)]);
      at = argsOf(call);
    }
  }
  return segments;
}

/** Each stroke of straight lines only: its colour, its width and its segments. */
const strokesOf = (calls: Recorded[]): { colour: string; width: number; segments: number[][] }[] =>
  paintsOf(calls)
    .filter((paint) => paint.op === 'stroke' && paint.path.every((call) => call.op === 'moveTo' || call.op === 'lineTo'))
    .map((paint) => ({ colour: paint.colour, width: paint.width, segments: segmentsOf(paint.path) }));

/** Whether a call of `arc` goes all the way round. */
const whole = (call: Recorded): boolean => call.op === 'arc' && (argsOf(call)[4] as number) - (argsOf(call)[3] as number) >= 2 * Math.PI;

/** Each stroke that goes round a circle: its colour, its width, its radius and its dash. */
const ringsOf = (calls: Recorded[]): { colour: string; width: number; r: number; dash: number[] }[] =>
  paintsOf(calls).flatMap((paint) => {
    const arc = paint.path.find(whole);
    return paint.op === 'stroke' && arc !== undefined ? [{ colour: paint.colour, width: paint.width, r: argsOf(arc)[2] as number, dash: paint.dash }] : [];
  });

/** The one ring a mark has, without its dash. */
const ringOf = (calls: Recorded[]): { colour: string; width: number; r: number } | undefined => {
  const rings = ringsOf(calls);
  expect(rings).toHaveLength(1);
  const [ring] = rings;
  return ring === undefined ? undefined : { colour: ring.colour, width: ring.width, r: ring.r };
};

/** The width of the tick: the stroke of lines in the background's colour. */
const tickWidthOf = (calls: Recorded[]): number | undefined => strokesOf(calls).find((stroke) => stroke.colour === C.background)?.width;

/** Each text drawn: what, where, in what font and colour. */
const textsOf = (calls: Recorded[]): { text: string; x: number; y: number; font: string; colour: string }[] =>
  calls.filter((call) => call.op === 'fillText').map((call) => ({ text: call.args[0] as string, x: call.args[1] as number, y: call.args[2] as number, font: call.font, colour: call.fillStyle }));

const arcTosOf = (calls: Recorded[]): { x1: number; y1: number; x2: number; y2: number; radius: number }[] =>
  calls.filter((call) => call.op === 'arcTo').map((call) => {
    const [x1, y1, x2, y2, radius] = argsOf(call) as [number, number, number, number, number];
    return { x1, y1, x2, y2, radius };
  });

/** The box of the points the first fill's path is made of: its corners, for a rounded outline. */
function boxOf(calls: Recorded[]): { minX: number; minY: number; maxX: number; maxY: number } {
  const first = paintsOf(calls).find((paint) => paint.op === 'fill');
  const xs: number[] = [];
  const ys: number[] = [];
  for (const call of first?.path ?? []) {
    const args = argsOf(call);
    for (let at = 0; at + 1 < (call.op === 'arcTo' ? 4 : args.length); at += 2) {
      xs.push(args[at] as number);
      ys.push(args[at + 1] as number);
    }
  }
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
}

/** The least and the most x an arc of a circle reaches, going the way of the clock from its start to its end. */
function arcXs(cx: number, r: number, from: number, to: number): number[] {
  const sweep = to - from >= 2 * Math.PI ? 2 * Math.PI : (((to - from) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const xs = [cx + r * Math.cos(from), cx + r * Math.cos(to)];
  for (const angle of [0, Math.PI]) if ((((angle - from) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) <= sweep) xs.push(cx + r * Math.cos(angle));
  return xs;
}

/**
 * How wide the wheelchair figure is drawn: the ink of everything painted in the background's colour on the mark, a
 * stroke by half its width beyond its line on each side, as its round caps and joins draw it.
 */
function figureWidthOf(calls: Recorded[]): number {
  const xs: number[] = [];
  for (const paint of paintsOf(calls)) {
    if (paint.colour !== C.background) continue;
    const half = paint.op === 'stroke' ? paint.width / 2 : 0;
    expect(paint.op === 'fill' || paint.cap === 'round').toBe(true);
    for (const call of paint.path) {
      const args = argsOf(call);
      const reached = call.op === 'arc' ? arcXs(args[0] as number, args[2] as number, args[3] as number, args[4] as number) : call.op === 'closePath' ? [] : [args[0] as number];
      for (const x of reached) xs.push(x - half, x + half);
    }
  }
  return Math.max(...xs) - Math.min(...xs);
}

/** The calls that draw, each with the values of the context it depends on: a fill its colour, a stroke its line, a text its font. */
const drawing = (calls: Recorded[]): unknown[] =>
  calls
    .filter((call) => !call.op.startsWith('set ') && call.op !== 'setLineDash')
    .map((call) => {
      if (call.op === 'fill') return { op: call.op, fillStyle: call.fillStyle, globalAlpha: call.globalAlpha };
      if (call.op === 'stroke') return { op: call.op, strokeStyle: call.strokeStyle, globalAlpha: call.globalAlpha, lineWidth: call.lineWidth, lineDash: call.lineDash, lineCap: call.lineCap, lineJoin: call.lineJoin };
      if (call.op === 'fillText') return { op: call.op, args: call.args, fillStyle: call.fillStyle, globalAlpha: call.globalAlpha, font: call.font, textAlign: call.textAlign, textBaseline: call.textBaseline, direction: call.direction };
      return { op: call.op, args: call.args };
    });

const STATES: MarkState[] = ['free', 'hover', 'focused', 'yours', 'pending', 'releasing', 'taken'];
const FLAGS: SeatFlag[][] = [[], ['wheelchair'], ['companion'], ['restricted_view'], ['wheelchair', 'restricted_view'], ['companion', 'restricted_view']];

/** A mark of every state with every flag, each without a number and with one. */
const everyStateAndFlag = (): MarkSpec[] => STATES.flatMap((state) => FLAGS.flatMap((flags) => [mark(state, flags), { ...mark(state, flags), label: '12' }]));

/** What an SVG holds, in order: each element by its name, its attributes, its text. */
const svgCommandsOf = (svg: SVGSVGElement): unknown[] =>
  [...svg.children].map((child) => ({
    tag: child.tagName,
    attributes: Object.fromEntries([...child.attributes].map((attribute) => [attribute.name, attribute.value])),
    text: child.textContent,
  }));

/** The commands a recording holds, played into a path context of an SVG of their own, as that SVG holds them. */
function commandsOf(calls: Recorded[]): unknown[] {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const context = new SvgPathContext(svg) as unknown as Record<string, unknown>;
  for (const call of calls) {
    if (call.op.startsWith('set ')) context[call.op.slice(4)] = call.args[0];
    else (context[call.op] as (...args: unknown[]) => unknown).apply(context, call.args);
  }
  return svgCommandsOf(svg);
}

describe('the marks of a seat', () => {
  it('a taken seat is a disc in seatTakenFill and an × reaching ±0.34r, max(1.4, 0.13r) wide, in seatTaken', () => {
    const calls = record((ctx) => drawMark(ctx, 0, 0, 10, mark('taken')));
    expect(fillsOf(calls)).toEqual([{ colour: C.seatTakenFill, shape: 'arc', r: 10 }]);
    expect(strokesOf(calls)).toEqual([{ colour: C.seatTaken, width: 1.4, segments: [[-3.4, -3.4, 3.4, 3.4], [-3.4, 3.4, 3.4, -3.4]] }]);
    expect(textsOf(calls)).toEqual([]);
    // Wider on a larger mark: 0.13 of its radius, from 10.8 up.
    const large = record((ctx) => drawMark(ctx, 0, 0, 20, { ...mark('taken'), label: '3' }));
    expect(strokesOf(large).map((stroke) => stroke.width)).toEqual([2.6]);
    expect(textsOf(large)).toEqual([]);
  });

  it('yours is a seatYours disc, a 2 px ring at r + max(3, 0.28r), a tick max(1.8, 0.17r) wide, and never a number', () => {
    const calls = record((ctx) => drawMark(ctx, 0, 0, 20, { ...mark('yours'), label: '3' }));
    expect(fillsOf(calls)).toEqual([{ colour: C.seatYours, shape: 'arc', r: 20 }]);
    expect(ringOf(calls)).toEqual({ colour: C.seatYours, width: 2, r: 20 + 5.6 });
    expect(tickWidthOf(calls)).toBe(3.4);
    expect(textsOf(calls)).toEqual([]);
    // On a small mark the least of each: a ring 3 px off it, a tick 1.8 px wide.
    const small = record((ctx) => drawMark(ctx, 0, 0, 5, mark('yours')));
    expect(ringOf(small)).toEqual({ colour: C.seatYours, width: 2, r: 8 });
    expect(tickWidthOf(small)).toBe(1.8);
    // The tick has round caps and joins, in the background's colour, inside the disc.
    const tick = paintsOf(calls).find((paint) => paint.op === 'stroke' && paint.colour === C.background);
    expect(tick?.cap).toBe('round');
    for (const [x0, y0, x1, y1] of segmentsOf(tick?.path ?? [])) for (const [x, y] of [[x0, y0], [x1, y1]] as [number, number][]) expect(Math.hypot(x, y)).toBeLessThan(20);
  });

  it('the focused mark is drawn 6% larger with a 2.5 px seatYours ring at r + max(3.5, 0.3r)', () => {
    const calls = record((ctx) => drawMark(ctx, 0, 0, 10, mark('focused')));
    expect(fillsOf(calls)).toHaveLength(1);
    expect(fillsOf(calls)[0]?.colour).toBe(C.fill);
    expect(fillsOf(calls)[0]?.r).toBeCloseTo(10.6, 9);
    expect(ringOf(calls)).toEqual({ colour: C.seatYours, width: 2.5, r: 13.5 });
    // From a radius of 11.67 up, 0.3 of it.
    const large = record((ctx) => drawMark(ctx, 0, 0, 20, mark('focused')));
    expect(ringOf(large)).toEqual({ colour: C.seatYours, width: 2.5, r: 26 });
  });

  it('pending is a background disc, a 2 px ring dashed [3, 2.5] in seatPending at r, and a dot of 0.28r', () => {
    const calls = record((ctx) => drawMark(ctx, 0, 0, 10, { ...mark('pending'), label: '3' }));
    expect(fillsOf(calls)).toEqual([
      { colour: C.background, shape: 'arc', r: 10 },
      { colour: C.seatPending, shape: 'arc', r: 2.8 },
    ]);
    expect(ringsOf(calls)).toEqual([{ colour: C.seatPending, width: 2, r: 10, dash: [3, 2.5] }]);
    expect(textsOf(calls)).toEqual([]);
  });

  it('hover adds a 1.5 px seatTaken ring at r + 2.5; releasing a dashed 1.5 px seatTaken ring at r + 2.5', () => {
    const hover = record((ctx) => drawMark(ctx, 0, 0, 10, mark('hover')));
    expect(fillsOf(hover)).toEqual([{ colour: C.fill, shape: 'arc', r: 10 }]);
    expect(ringsOf(hover)).toEqual([{ colour: C.seatTaken, width: 1.5, r: 12.5, dash: [] }]);
    const releasing = record((ctx) => drawMark(ctx, 0, 0, 10, mark('releasing')));
    expect(fillsOf(releasing)).toEqual([{ colour: C.fill, shape: 'arc', r: 10 }]);
    expect(ringsOf(releasing)).toEqual([{ colour: C.seatTaken, width: 1.5, r: 12.5, dash: [3, 2] }]);
    // A free seat has neither: its disc alone.
    const free = record((ctx) => drawMark(ctx, 0, 0, 10, mark('free')));
    expect(fillsOf(free)).toEqual([{ colour: C.fill, shape: 'arc', r: 10 }]);
    expect(paintsOf(free).filter((paint) => paint.op === 'stroke')).toEqual([]);
  });

  it('a wheelchair space is a rounded square of half-side 0.95r with corners of 0.34r, its figure in background; taken: the × and no figure; yours: the tick', () => {
    const calls = record((ctx) => drawMark(ctx, 0, 0, 10, mark('free', ['wheelchair'])));
    expect(arcTosOf(calls)).toHaveLength(4);
    expect(arcTosOf(calls).every((a) => a.radius === 3.4)).toBe(true);
    expect(boxOf(calls)).toEqual({ minX: -9.5, minY: -9.5, maxX: 9.5, maxY: 9.5 });
    expect(figureWidthOf(calls)).toBeCloseTo(14.5, 6);
    // The square in the seat's colour, then the figure over it: a head filled, a body and a wheel stroked.
    expect(paintsOf(calls).map((paint) => [paint.op, paint.colour])).toEqual([
      ['fill', C.fill],
      ['fill', C.background],
      ['stroke', C.background],
    ]);
    // The wheel: an arc of 300 degrees, no more than the figure's box from the middle.
    const wheel = calls.filter((call) => call.op === 'arc' && !whole(call));
    expect(wheel).toHaveLength(1);
    expect((argsOf(wheel[0] as Recorded)[4] as number) - (argsOf(wheel[0] as Recorded)[3] as number)).toBeCloseTo((5 * Math.PI) / 3, 9);
    // No number on a wheelchair space: the figure is its mark.
    expect(textsOf(record((ctx) => drawMark(ctx, 0, 0, 10, { ...mark('free', ['wheelchair']), label: '3' })))).toEqual([]);

    const taken = record((ctx) => drawMark(ctx, 0, 0, 10, mark('taken', ['wheelchair'])));
    expect(fillsOf(taken)).toEqual([{ colour: C.seatTakenFill, shape: 'arcTo', r: 3.4 }]);
    expect(strokesOf(taken)).toEqual([{ colour: C.seatTaken, width: 1.4, segments: [[-3.4, -3.4, 3.4, 3.4], [-3.4, 3.4, 3.4, -3.4]] }]);
    expect(paintsOf(taken).some((paint) => paint.colour === C.background)).toBe(false);

    const yours = record((ctx) => drawMark(ctx, 0, 0, 10, mark('yours', ['wheelchair'])));
    expect(fillsOf(yours)).toEqual([{ colour: C.seatYours, shape: 'arcTo', r: 3.4 }]);
    expect(tickWidthOf(yours)).toBe(1.8);
    expect(paintsOf(yours).filter((paint) => paint.colour === C.background)).toHaveLength(1);
    // Its ring follows the square, 3 px off it: a half-side of 12.5 and corners of 6.4.
    const ring = paintsOf(yours).find((paint) => paint.op === 'stroke' && paint.colour === C.seatYours);
    expect(ring?.width).toBe(2);
    expect(ring?.path.filter((call) => call.op === 'arcTo').map((call) => argsOf(call)[4])).toEqual([6.4, 6.4, 6.4, 6.4]);
    expect(Math.max(...(ring?.path ?? []).flatMap((call) => argsOf(call).slice(0, 2)))).toBe(12.5);
  });

  it('a companion seat is a rounded diamond of half 0.8r with corners of 0.26r, carrying its number', () => {
    const calls = record((ctx) => drawMark(ctx, 0, 0, 10, { ...mark('free', ['companion']), label: '7' }));
    const corners = arcTosOf(calls);
    expect(corners).toHaveLength(4);
    expect(corners.every((a) => a.radius === 2.6)).toBe(true);
    // Its corners on the axes, each side 0.8r from the middle.
    const reach = 8 * Math.SQRT2;
    const points = corners.map((a) => [a.x1, a.y1]);
    for (const [expected, got] of [[0, -reach], [reach, 0], [0, reach], [-reach, 0]].map((point, at) => [point, points[at]] as const)) {
      expect(got?.[0]).toBeCloseTo(expected[0] as number, 9);
      expect(got?.[1]).toBeCloseTo(expected[1] as number, 9);
    }
    expect(fillsOf(calls)).toEqual([{ colour: C.fill, shape: 'arcTo', r: 2.6 }]);
    // Its number in the middle, 600 at 0.9r, from 10 to 13 px, in the background's colour or the text's.
    expect(textsOf(calls)).toHaveLength(1);
    const [number] = textsOf(calls);
    expect(number).toMatchObject({ text: '7', x: 0, y: 0 });
    expect(number?.font).toMatch(/^600 10px /);
    expect([C.background, C.text]).toContain(number?.colour);
    expect(textsOf(record((ctx) => drawMark(ctx, 0, 0, 20, { ...mark('free'), label: '7' })))[0]?.font).toMatch(/^600 13px /);
    // Taken: the disc's colour and the ×, no number.
    const taken = record((ctx) => drawMark(ctx, 0, 0, 10, { ...mark('taken', ['companion']), label: '7' }));
    expect(fillsOf(taken)).toEqual([{ colour: C.seatTakenFill, shape: 'arcTo', r: 2.6 }]);
    expect(strokesOf(taken).map((stroke) => stroke.colour)).toEqual([C.seatTaken]);
    expect(textsOf(taken)).toEqual([]);
    // Yours: the tick, no number.
    const yours = record((ctx) => drawMark(ctx, 0, 0, 10, { ...mark('yours', ['companion']), label: '7' }));
    expect(fillsOf(yours)).toEqual([{ colour: C.seatYours, shape: 'arcTo', r: 2.6 }]);
    expect(tickWidthOf(yours)).toBe(1.8);
    expect(textsOf(yours)).toEqual([]);
  });

  it('a free, hovered, focused or releasing circle or diamond carries its number in its middle, 600 at 0.9r from 10 to 13 px, in the ink inkOn gives its fill', () => {
    const numbers = (spec: MarkSpec, r: number): { text: string; x: number; y: number; font: string; colour: string }[] => textsOf(record((ctx) => drawMark(ctx, 4, -6, r, spec)));
    // The fixture's blue stands out more from the background than from the text: the number is in the background's.
    for (const state of ['free', 'hover', 'focused', 'releasing'] as MarkState[]) {
      for (const flags of [[], ['companion'], ['restricted_view'], ['companion', 'restricted_view']] as SeatFlag[][]) {
        expect(numbers({ ...mark(state, flags), label: '12' }, 12), `${state} ${flags.join()}`).toEqual([{ text: '12', x: 4, y: -6, font: `600 10.8px ${defaultTheme.font}`, colour: C.background }]);
      }
    }
    // On a light fill, in the text's.
    for (const state of ['free', 'hover', 'focused', 'releasing'] as MarkState[]) {
      expect(numbers({ state, flags: [], colours: { ...C, fill: '#F5E6A3' }, label: '7' }, 12).map((text) => text.colour), state).toEqual([C.text]);
    }
    // 0.9r between the bounds, and the bound outside them.
    for (const [r, size] of [[8, 10], [12, 10.8], [14, 12.6], [20, 13]] as const) {
      expect(numbers({ ...mark('free'), label: '3' }, r).map((text) => text.font), String(r)).toEqual([`600 ${size}px ${defaultTheme.font}`]);
    }
    // No number without a label, or with an empty one; none on the other states or on a wheelchair space.
    expect(numbers(mark('free'), 12)).toEqual([]);
    expect(numbers({ ...mark('free'), label: '' }, 12)).toEqual([]);
    for (const state of ['yours', 'pending', 'taken'] as MarkState[]) expect(numbers({ ...mark(state), label: '3' }, 12), state).toEqual([]);
    for (const state of STATES) expect(numbers({ ...mark(state, ['wheelchair']), label: '3' }, 12), state).toEqual([]);
  });

  it('a restricted view adds a bar 1.0r wide and max(1.5, 0.12r) thick in text, centred 0.35r above the mark', () => {
    const bar = (spec: MarkSpec, r: number): { colour: string; width: number; segments: number[][] } | undefined => strokesOf(record((ctx) => drawMark(ctx, 0, 0, r, spec))).find((stroke) => stroke.colour === C.text);
    // A circle's top is r above its middle.
    expect(bar(mark('free', ['restricted_view']), 10)).toEqual({ colour: C.text, width: 1.5, segments: [[-5, -13.5, 5, -13.5]] });
    expect(bar(mark('taken', ['restricted_view']), 20)).toEqual({ colour: C.text, width: 2.4, segments: [[-10, -27, 10, -27]] });
    // A square's top is its half-side, 0.95r; a rounded diamond's the point of its rounded corner.
    expect(bar(mark('free', ['wheelchair', 'restricted_view']), 10)?.segments).toEqual([[-5, -13, 5, -13]]);
    const diamondTop = 8 * Math.SQRT2 - 2.6 * Math.SQRT2 + 2.6;
    expect(bar(mark('yours', ['companion', 'restricted_view']), 10)?.segments[0]?.[1]).toBeCloseTo(-diamondTop - 3.5, 9);
    // Over the focused mark, which is larger, it stands as far over its top.
    expect(bar(mark('focused', ['restricted_view']), 10)?.segments[0]?.[1]).toBeCloseTo(-10.6 - 3.5, 9);
    // None without the flag.
    expect(bar(mark('free'), 10)).toBeUndefined();
  });

  it('a radius that is no number above zero, or a middle that is no number, draws nothing', () => {
    for (const [x, r] of [[0, 0], [0, -4], [0, Number.NaN], [0, Infinity], [Number.NaN, 10], [Infinity, 10]] as const) {
      expect(record((ctx) => drawMark(ctx, x, 0, r, { ...mark('yours', ['restricted_view']), label: '3' })), `${x} ${r}`).toEqual([]);
    }
  });

  it('every mark sets each value it draws with, and takes nothing from what the context held', () => {
    for (const spec of everyStateAndFlag()) {
      const plain = new RecordingContext();
      drawMark(plain, 0, 0, 10, spec);
      const held = new RecordingContext();
      held.globalAlpha = 0.3;
      held.lineWidth = 9;
      held.setLineDash([1, 1]);
      held.lineCap = 'square';
      held.lineJoin = 'bevel';
      held.fillStyle = '#ABCDEF';
      held.strokeStyle = '#ABCDEF';
      held.textAlign = 'left';
      held.textBaseline = 'top';
      held.direction = 'rtl';
      held.font = '30px serif';
      held.calls.length = 0;
      drawMark(held, 0, 0, 10, spec);
      expect(drawing(held.calls), `${spec.state} ${spec.flags.join()}`).toEqual(drawing(plain.calls));
    }
  });
});

describe('the swatch of a mark', () => {
  it('markSvg draws exactly the commands drawMark records', () => {
    for (const spec of everyStateAndFlag()) expect(svgCommandsOf(markSvg(document, spec, 16))).toEqual(commandsOf(record((ctx) => drawMark(ctx, 8, 8, 16 * 0.38, spec))));
  });

  it("markShapeSvg is markSvg's SVG for every mark without a number, and leaves out the number of one that has it", () => {
    for (const spec of everyStateAndFlag()) {
      const { label, ...shape } = spec;
      const made = markShapeSvg(document, spec, 16);
      expect(made.outerHTML, `${spec.state} ${spec.flags.join(' ')} ${String(label)}`).toBe(markSvg(document, shape, 16).outerHTML);
      expect(made.querySelector('text')).toBeNull();
    }
  });

  it('markSvg is an SVG of the size asked for, hidden from a screen reader, with its colours set through the style and no style written as text', () => {
    const svg = markSvg(document, { ...mark('yours', ['wheelchair']), colours: { ...C, seatYours: 'var(--brand)' } }, 16);
    expect(svg.namespaceURI).toBe('http://www.w3.org/2000/svg');
    expect(['width', 'height', 'viewBox', 'aria-hidden', 'focusable'].map((name) => svg.getAttribute(name))).toEqual(['16', '16', '0 0 16 16', 'true', 'false']);
    // Its ring may reach past the box: the SVG lets it show.
    expect(svg.style.getPropertyValue('overflow')).toBe('visible');
    const [disc, ring, tick] = [...svg.children] as SVGElement[];
    expect(disc?.style.getPropertyValue('fill')).toBe('var(--brand)');
    expect(ring?.style.getPropertyValue('fill')).toBe('none');
    expect(ring?.style.getPropertyValue('stroke')).toBe('var(--brand)');
    expect(ring?.getAttribute('stroke-width')).toBe('2');
    expect(tick?.getAttribute('stroke-linecap')).toBe('round');
    // No colour is written into an attribute, where a var() would not be read.
    for (const child of svg.children) for (const name of ['fill', 'stroke', 'color']) expect(child.hasAttribute(name), `${child.tagName} ${name}`).toBe(false);
  });

  it('the path context writes each command of a canvas as the SVG path that draws it', () => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const ctx = new SvgPathContext(svg);
    const paths: string[] = [];
    const paint = (draw: () => void): void => {
      ctx.beginPath();
      draw();
      ctx.fill();
      paths.push(svg.lastElementChild?.getAttribute('d') ?? '');
    };
    // A whole circle, as two halves; a move to where the arc begins adds nothing.
    paint(() => {
      ctx.moveTo(10, 0);
      ctx.arc(0, 0, 10, 0, 2 * Math.PI);
    });
    // A quarter, clockwise, from no point; and the other three quarters, anticlockwise.
    paint(() => ctx.arc(0, 0, 10, 0, Math.PI / 2));
    paint(() => ctx.arc(0, 0, 10, 0, Math.PI / 2, true));
    // From a point, an arc begins with a line to its start.
    paint(() => {
      ctx.moveTo(0, 0);
      ctx.arc(20, 0, 5, Math.PI, 2 * Math.PI);
    });
    // A rounded corner: the line to where the arc meets the first edge, then the arc to the second, turning clockwise.
    paint(() => {
      ctx.moveTo(0, -5);
      ctx.arcTo(5, -5, 5, 5, 2);
      ctx.closePath();
    });
    // Turning anticlockwise, and a corner on a straight line, which is a line to it.
    paint(() => {
      ctx.moveTo(0, 5);
      ctx.arcTo(5, 5, 5, -5, 2);
      ctx.arcTo(5, 10, 5, 20, 2);
    });
    paint(() => {
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(5, 5, 10, 0);
      ctx.lineTo(10, 10);
      ctx.rect(1, 2, 3, 4);
    });
    expect(paths).toEqual([
      'M10 0A10 10 0 0 1 -10 0A10 10 0 0 1 10 0',
      'M10 0A10 10 0 0 1 0 10',
      'M10 0A10 10 0 1 0 0 10',
      'M0 0L15 0A5 5 0 0 1 25 0',
      'M0 -5L3 -5A2 2 0 0 1 5 -3Z',
      'M0 5L3 5A2 2 0 0 0 5 3L5 10',
      'M0 0Q5 5 10 0L10 10M1 2L4 2L4 6L1 6Z',
    ]);
    // A fill takes the fill's colour, a stroke the stroke's with its width, dash, caps and joins.
    ctx.fillStyle = '#123456';
    ctx.strokeStyle = 'var(--line)';
    ctx.lineWidth = 2.5;
    ctx.setLineDash([3, 2.5]);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(1, 1);
    ctx.stroke();
    const stroke = svg.lastElementChild as SVGElement;
    expect([stroke.style.getPropertyValue('fill'), stroke.style.getPropertyValue('stroke')]).toEqual(['none', 'var(--line)']);
    expect(['stroke-width', 'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin'].map((name) => stroke.getAttribute(name))).toEqual(['2.5', '3 2.5', 'round', 'round']);
    // Text, centred on its point.
    ctx.font = '600 10px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.direction = 'ltr';
    ctx.fillText('7', 4, 5);
    const text = svg.lastElementChild as SVGElement;
    expect(text.tagName).toBe('text');
    expect(text.textContent).toBe('7');
    expect(['x', 'y', 'text-anchor', 'dominant-baseline', 'direction'].map((name) => text.getAttribute(name))).toEqual(['4', '5', 'middle', 'central', 'ltr']);
    expect(text.style.getPropertyValue('fill')).toBe('rgb(18, 52, 86)');
  });
});
