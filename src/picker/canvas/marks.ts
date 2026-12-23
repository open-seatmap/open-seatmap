// The marks of a seat: what the map draws for a seat, by its state and its
// flags, at the `seats` level. One code draws them everywhere: the map's
// canvas, which gathers the seats of a kind into one path (`renderer.ts`,
// through `markPaints`), `drawMark`, which draws one mark onto any 2D context,
// and `markSvg`, which draws the same commands as an SVG, for a key or a
// swatch of a host's own, so that neither can drift from the map; and
// `markShapeSvg`, the same SVG without a seat's number, for the list's key
// and glyphs, which needs none of the code that chooses the number's ink.
//
// `r` is a mark's radius: the share of the pitch the theme's `seatRadius`
// gives, times the pitch. Every size below is a share of it, and some have a
// least size in CSS pixels:
//
//   free        filled in its category's colour (`fill`)
//   hover       free, with a 1.5 px ring 2.5 px off it, in `seatTaken`
//   focused     free and 6% larger, with a 2.5 px ring max(3.5 px, 0.3r) off
//               it, in `seatYours`
//   yours       filled in `seatYours`, a 2 px ring of it max(3 px, 0.28r) off
//               it, and a tick max(1.8 px, 0.17r) wide in `background`, with
//               round caps and joins
//   pending     filled in `background`, a 2 px edge dashed 3 and 2.5 in
//               `seatPending`, and a dot of 0.28r of it in the middle
//   releasing   free, with a 1.5 px ring dashed 3 and 2 px off it by 2.5, in
//               `seatTaken`: still held, on its way to being free
//   taken       filled in `seatTakenFill`, with an × reaching 0.34r each way,
//               max(1.4 px, 0.13r) wide, in `seatTaken`
//
// Its flags are in its shape, whatever its state: a wheelchair space is a
// square of half-side 0.95r with corners rounded by 0.34r, and a figure of a
// wheelchair in `background` 1.45r wide where it is free (never taken, yours
// or pending); a companion seat is a square of half-side 0.8r turned on its
// corner, its corners rounded by 0.26r; any other seat a circle. A ring
// follows the shape, at the distance it stands off it. A seat with a
// restricted view has a bar r long and max(1.5 px, 0.12r) thick in `text`,
// its middle 0.35r over the top of its mark. A seat's number, where one is
// given, is drawn in the middle of a free, hovered, focused or releasing
// circle or diamond, 600 at 0.9r, from 10 px to 13 px, in `background` or
// `text`, whichever stands out on the seat's colour (`inkOn`); the map draws
// it only where it fits inside the mark (`numberFits`).
//
// The marks are paths of `arc`, `arcTo`, `moveTo` and `lineTo`, and no
// `Path2D`, which a worker's context, a test's and an older browser's may not
// have. Nothing here holds anything from one call to the next.

import type { SeatFlag } from '../../format/index';
import { defaultTheme } from '../theme';
import { inkOn, parseColour } from './colour';
import { FOCUSED_GROWTH, SEAT_RADIUS } from './lod';
import type { DrawContext } from './renderer';
import { COMPANION, RESTRICTED_VIEW, WHEELCHAIR, flagBits } from './seat-index';

/** The state a mark shows. `hover` and `focused` are a free seat's, under a pointer and with the focus. */
export type MarkState = 'free' | 'hover' | 'focused' | 'yours' | 'pending' | 'releasing' | 'taken';

/** The colours of a mark: `fill` is its category's, or the theme's `seatFree`; the rest are the theme's fields of those names. */
export interface MarkColours {
  fill: string;
  text: string;
  background: string;
  seatYours: string;
  seatPending: string;
  seatTaken: string;
  seatTakenFill: string;
}

/** A mark to draw: its state, the flags of its seat, its colours, and the seat's number where it is to be shown. */
export interface MarkSpec {
  state: MarkState;
  flags: readonly SeatFlag[];
  colours: MarkColours;
  label?: string;
}

/** The shape of a mark, from its seat's flags: a wheelchair space's square, a companion seat's diamond, or a circle. */
export type MarkShape = 'circle' | 'square' | 'diamond';

/** The part of a context a path of a mark is made with. */
export type PathContext = Pick<DrawContext, 'moveTo' | 'lineTo' | 'arc' | 'arcTo' | 'closePath'>;

/** One path of a mark, and how it is painted: filled, or stroked with a width, a dash, caps and joins. `path` adds it about (x, y). */
export interface MarkPaint {
  fill: boolean;
  colour: string;
  width: number;
  dash: readonly number[];
  cap: CanvasLineCap;
  join: CanvasLineJoin;
  path: (ctx: PathContext, x: number, y: number) => void;
}

const NO_DASH: readonly number[] = Object.freeze([]);

/** `hundredths` of r, written so that a share with two decimals is exact: 0.34 of 10 is 3.4, not 3.4000000000000004. */
const share = (r: number, hundredths: number): number => (r * hundredths) / 100;

/** The shape of a seat of these flags (the bits of `flagBits`). A seat that is both is the wheelchair space it is. */
export const shapeOf = (bits: number): MarkShape => ((bits & WHEELCHAIR) !== 0 ? 'square' : (bits & COMPANION) !== 0 ? 'diamond' : 'circle');

/** The radius a mark is drawn at: 6% more than r for the focused seat (`FOCUSED_GROWTH`, which `seatAt` reaches it by too). */
const drawnRadius = (state: MarkState, r: number): number => (state === 'focused' ? share(r, FOCUSED_GROWTH * 100) : r);

/**
 * Adds the outline of a mark of radius r about (x, y) to the path, `grow`
 * CSS pixels outward on every side: the shape itself at 0, a ring at the
 * distance it stands off it. A rounded outline grows by its corners too, so
 * that a ring is everywhere as far from the mark.
 */
function outlinePath(ctx: PathContext, shape: MarkShape, x: number, y: number, r: number, grow: number): void {
  if (shape === 'square') {
    const half = share(r, 95) + grow;
    const corner = share(r, 34) + grow;
    ctx.moveTo(x, y - half);
    ctx.arcTo(x + half, y - half, x + half, y + half, corner);
    ctx.arcTo(x + half, y + half, x - half, y + half, corner);
    ctx.arcTo(x - half, y + half, x - half, y - half, corner);
    ctx.arcTo(x - half, y - half, x + half, y - half, corner);
    ctx.closePath();
  } else if (shape === 'diamond') {
    // A square of half-side 0.8r turned on its corner: its corners on the axes, 0.8r × √2 from the middle.
    const reach = (share(r, 80) + grow) * Math.SQRT2;
    const corner = share(r, 26) + grow;
    ctx.moveTo(x - reach / 2, y - reach / 2);
    ctx.arcTo(x, y - reach, x + reach, y, corner);
    ctx.arcTo(x + reach, y, x, y + reach, corner);
    ctx.arcTo(x, y + reach, x - reach, y, corner);
    ctx.arcTo(x - reach, y, x, y - reach, corner);
    ctx.closePath();
  } else {
    const radius = r + grow;
    ctx.moveTo(x + radius, y);
    ctx.arc(x, y, radius, 0, 2 * Math.PI);
  }
}

/** How far a mark of radius r reaches above its middle: a circle's radius, a square's half-side, a rounded diamond's top corner. */
function topOf(shape: MarkShape, r: number): number {
  if (shape === 'square') return share(r, 95);
  if (shape === 'circle') return r;
  const corner = share(r, 26);
  return share(r, 80) * Math.SQRT2 - corner * Math.SQRT2 + corner;
}

/**
 * The farthest any mark of radius r reaches from its middle: the focused ring
 * about a wheelchair space's rounded corner, and half the ring's width beyond
 * it. Along either axis it is more than the bar over the focused diamond
 * reaches too, from 0.35r over its top.
 */
export function markExtent(r: number): number {
  const corner = share(r, 34);
  const square = (share(r, 95) - corner) * Math.SQRT2 + corner;
  return square + Math.max(3.5, share(r, 30)) + 1.25;
}

// The wheelchair figure, on a box of 24 units: a head; a body down from the shoulder, forward along the thigh, down the
// shin and forward along the foot; and a wheel of 300 degrees about the seat, open where the body meets it. Its strokes
// are 2.4 units wide, with round caps and joins, so that from the wheel's left edge to the foot's end it is the whole
// 24 units wide.
const FIGURE_BOX = 24;
const FIGURE_LINE = 2.4;
const FIGURE_HEAD: readonly number[] = Object.freeze([13.6, 3.2, 2.6]);
const FIGURE_BODY: readonly number[] = Object.freeze([12.6, 8, 12.6, 14.8, 18.4, 14.8, 20.6, 21, 22.8, 21]);
const FIGURE_WHEEL: readonly number[] = Object.freeze([8.4, 15, 7.2]);
const FIGURE_WHEEL_TURN = (5 * Math.PI) / 3;

/** The size of a unit of the figure on a mark of radius r: the box is 1.45r wide. */
const figureUnit = (r: number): number => share(r, 145) / FIGURE_BOX;

function figureHead(ctx: PathContext, x: number, y: number, r: number): void {
  const unit = figureUnit(r);
  const [hx, hy, radius] = FIGURE_HEAD as [number, number, number];
  const cx = x + (hx - FIGURE_BOX / 2) * unit;
  const cy = y + (hy - FIGURE_BOX / 2) * unit;
  ctx.moveTo(cx + radius * unit, cy);
  ctx.arc(cx, cy, radius * unit, 0, 2 * Math.PI);
}

function figureBody(ctx: PathContext, x: number, y: number, r: number): void {
  const unit = figureUnit(r);
  const at = (value: number, middle: number): number => middle + (value - FIGURE_BOX / 2) * unit;
  for (let index = 0; index + 1 < FIGURE_BODY.length; index += 2) {
    const px = at(FIGURE_BODY[index] as number, x);
    const py = at(FIGURE_BODY[index + 1] as number, y);
    if (index === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  const [wx, wy, radius] = FIGURE_WHEEL as [number, number, number];
  const cx = at(wx, x);
  const cy = at(wy, y);
  ctx.moveTo(cx + radius * unit, cy);
  ctx.arc(cx, cy, radius * unit, 0, FIGURE_WHEEL_TURN);
}

/**
 * The paths of a mark of radius r in a state and a shape, in the order they
 * are painted, each with what it is painted with. The canvas paints each of
 * them once for every seat of a kind, `drawMark` once for its one seat.
 */
export function markPaints(state: MarkState, shape: MarkShape, r: number, colours: MarkColours): MarkPaint[] {
  const paints: MarkPaint[] = [];
  const fill = (colour: string, path: MarkPaint['path']): void => {
    paints.push({ fill: true, colour, width: 0, dash: NO_DASH, cap: 'butt', join: 'miter', path });
  };
  const stroke = (colour: string, width: number, dash: readonly number[], path: MarkPaint['path'], round = false): void => {
    paints.push({ fill: false, colour, width, dash, cap: round ? 'round' : 'butt', join: round ? 'round' : 'miter', path });
  };
  /** The mark's outline at radius `size`, `grow` outward. */
  const outline = (grow: number, size = r): MarkPaint['path'] => (ctx, x, y) => outlinePath(ctx, shape, x, y, size, grow);
  if (state === 'taken') {
    fill(colours.seatTakenFill, outline(0));
    const arm = share(r, 34);
    stroke(
      colours.seatTaken,
      Math.max(1.4, share(r, 13)),
      NO_DASH,
      (ctx, x, y) => {
        ctx.moveTo(x - arm, y - arm);
        ctx.lineTo(x + arm, y + arm);
        ctx.moveTo(x - arm, y + arm);
        ctx.lineTo(x + arm, y - arm);
      },
      true,
    );
  } else if (state === 'pending') {
    fill(colours.background, outline(0));
    stroke(colours.seatPending, 2, [3, 2.5], outline(0));
    const dot = share(r, 28);
    fill(colours.seatPending, (ctx, x, y) => outlinePath(ctx, 'circle', x, y, dot, 0));
  } else if (state === 'yours') {
    fill(colours.seatYours, outline(0));
    stroke(colours.seatYours, 2, NO_DASH, outline(Math.max(3, share(r, 28))));
    stroke(
      colours.background,
      Math.max(1.8, share(r, 17)),
      NO_DASH,
      (ctx, x, y) => {
        ctx.moveTo(x - share(r, 42), y + share(r, 2));
        ctx.lineTo(x - share(r, 10), y + share(r, 34));
        ctx.lineTo(x + share(r, 46), y - share(r, 32));
      },
      true,
    );
  } else {
    // Free, under a pointer, with the focus, or on its way out: in its category's colour.
    const size = drawnRadius(state, r);
    fill(colours.fill, outline(0, size));
    if (shape === 'square') {
      fill(colours.background, (ctx, x, y) => figureHead(ctx, x, y, size));
      stroke(colours.background, FIGURE_LINE * figureUnit(size), NO_DASH, (ctx, x, y) => figureBody(ctx, x, y, size), true);
    }
    if (state === 'hover') stroke(colours.seatTaken, 1.5, NO_DASH, outline(2.5));
    else if (state === 'releasing') stroke(colours.seatTaken, 1.5, [3, 2], outline(2.5));
    else if (state === 'focused') stroke(colours.seatYours, 2.5, NO_DASH, outline(Math.max(3.5, share(r, 30))));
  }
  return paints;
}

/** The bar over a seat with a restricted view, on a mark of radius r in a state and a shape: r long, its middle 0.35r over the mark's top. */
export function barPaint(state: MarkState, shape: MarkShape, r: number, colours: MarkColours): MarkPaint {
  const above = topOf(shape, drawnRadius(state, r)) + share(r, 35);
  return {
    fill: false,
    colour: colours.text,
    width: Math.max(1.5, share(r, 12)),
    dash: NO_DASH,
    cap: 'butt',
    join: 'miter',
    path: (ctx, x, y) => {
      ctx.moveTo(x - r / 2, y - above);
      ctx.lineTo(x + r / 2, y - above);
    },
  };
}

/** Whether a mark of a state and a shape shows its seat's number: a free, hovered, focused or releasing circle or diamond. */
export const numbered = (state: MarkState, shape: MarkShape): boolean => shape !== 'square' && (state === 'free' || state === 'hover' || state === 'focused' || state === 'releasing');

/** The size of a seat's number on a mark of radius r, in CSS pixels: 0.9r, from 10 to 13, to a thousandth. */
export const numberSize = (r: number): number => Math.round(Math.min(13, Math.max(10, share(r, 90))) * 1000) / 1000;

/**
 * Whether a seat's number, `width` CSS pixels wide as measured in the size it
 * is drawn in, fits inside a mark of radius r: the box of it, `numberSize(r)`
 * tall, inside the circle, or inside the diamond (its corners taken sharp); a
 * wheelchair space's square shows none. The map draws a number only where it
 * fits: one that spilled out of its mark would stand on the plate in an ink
 * chosen for the mark's colour, and reach its neighbour's.
 */
export function numberFits(width: number, shape: MarkShape, r: number): boolean {
  const half = width / 2;
  const tall = numberSize(r) / 2;
  if (!(half >= 0) || !Number.isFinite(half) || !(r > 0)) return false;
  if (shape === 'circle') return half * half + tall * tall <= r * r;
  if (shape === 'diamond') return half + tall <= share(r, 80) * Math.SQRT2;
  return false;
}

/** The part of a 2D context a mark's shapes are painted with: `drawMark`'s, without what its number takes. */
type MarkPen = PathContext & Pick<DrawContext, 'fillStyle' | 'strokeStyle' | 'globalAlpha' | 'lineWidth' | 'lineCap' | 'lineJoin' | 'setLineDash' | 'beginPath' | 'fill' | 'stroke'>;

/** Paints one path of a mark about (x, y), setting every value it is painted with. */
function paintOne(ctx: MarkPen, paint: MarkPaint, x: number, y: number): void {
  if (paint.fill) ctx.fillStyle = paint.colour;
  else {
    ctx.strokeStyle = paint.colour;
    ctx.lineWidth = paint.width;
    ctx.setLineDash(paint.dash as number[]);
    ctx.lineCap = paint.cap;
    ctx.lineJoin = paint.join;
  }
  ctx.beginPath();
  paint.path(ctx, x, y);
  if (paint.fill) ctx.fill();
  else ctx.stroke();
}

/** The paths of a mark about (x, y), as `drawMark` paints them, and its shape; nothing, and no shape, where `drawMark` draws nothing. */
function drawShapes(ctx: MarkPen, x: number, y: number, r: number, mark: MarkSpec): MarkShape | undefined {
  if (!(r > 0) || !Number.isFinite(r) || !Number.isFinite(x) || !Number.isFinite(y)) return undefined;
  const bits = flagBits(Array.isArray(mark.flags) ? mark.flags : []);
  const shape = shapeOf(bits);
  ctx.globalAlpha = 1;
  for (const paint of markPaints(mark.state, shape, r, mark.colours)) paintOne(ctx, paint, x, y);
  if ((bits & RESTRICTED_VIEW) !== 0) paintOne(ctx, barPaint(mark.state, shape, r, mark.colours), x, y);
  return shape;
}

/**
 * Draws the mark of one seat about (x, y) onto a 2D context, r its radius in
 * the context's units: the mark the map draws for a seat of that state and
 * those flags, its number among it where `label` is given and the mark shows
 * one. It sets every value it draws with, the opacity, the dash, the caps and
 * the joins among them, and leaves them so. A radius that is no number above
 * zero draws nothing.
 */
export function drawMark(ctx: DrawContext, x: number, y: number, r: number, mark: MarkSpec): void {
  const shape = drawShapes(ctx, x, y, r, mark);
  if (shape === undefined || typeof mark.label !== 'string' || mark.label === '' || !numbered(mark.state, shape)) return;
  const rgb = parseColour(mark.colours.fill);
  ctx.fillStyle = inkOn({ ground: rgb === undefined || rgb[3] < 1 ? undefined : [rgb[0], rgb[1], rgb[2]], fill: undefined }, mark.colours);
  ctx.font = `600 ${numberSize(r)}px ${defaultTheme.font}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  // A seat's number is read as a number, left to right.
  ctx.direction = 'ltr';
  ctx.fillText(mark.label, x, y);
}

const SVG = 'http://www.w3.org/2000/svg';

/** A number as an SVG path writes it: to a thousandth, with no `-0`. */
const num = (value: number): string => String(Math.round(value * 1000) / 1000 || 0);

/** What a save of the path context keeps. */
interface PenState {
  fillStyle: string | CanvasGradient | CanvasPattern;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  globalAlpha: number;
  lineWidth: number;
  lineCap: CanvasLineCap;
  lineJoin: CanvasLineJoin;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  direction: CanvasDirection;
  dash: number[];
}

/**
 * The paths of a mark drawn into an SVG element: each path filled or stroked
 * becomes a `path` whose `d` the canvas's commands are written into, an arc
 * and a rounded corner as the SVG arc that draws them. Colours are set
 * through the element's style, so that a `var()` of the page is read; nothing
 * is written into a `style` attribute as text. What a mark's number takes
 * besides is `SvgPathContext`'s.
 */
class SvgPen implements MarkPen {
  fillStyle: string | CanvasGradient | CanvasPattern = '#000000';
  strokeStyle: string | CanvasGradient | CanvasPattern = '#000000';
  globalAlpha = 1;
  lineWidth = 1;
  lineCap: CanvasLineCap = 'butt';
  lineJoin: CanvasLineJoin = 'miter';
  protected dash: number[] = [];
  protected d = '';
  /** The current point of the path, and the start of its subpath, where it has one. */
  protected at: [number, number] | undefined;
  protected start: [number, number] | undefined;
  protected readonly svg: SVGSVGElement;

  constructor(svg: SVGSVGElement) {
    this.svg = svg;
  }

  setLineDash(segments: Iterable<number>): void {
    this.dash = [...segments];
  }

  beginPath(): void {
    this.d = '';
    this.at = this.start = undefined;
  }

  closePath(): void {
    if (this.at === undefined) return;
    this.d += 'Z';
    this.at = this.start;
  }

  moveTo(x: number, y: number): void {
    this.d += `M${num(x)} ${num(y)}`;
    this.at = this.start = [x, y];
  }

  lineTo(x: number, y: number): void {
    if (this.at === undefined) {
      this.moveTo(x, y);
      return;
    }
    this.d += `L${num(x)} ${num(y)}`;
    this.at = [x, y];
  }

  /** A line to (x, y) from the current point, or a move to it where the path has none; nothing where it is the current point. */
  private reach(x: number, y: number): void {
    if (this.at === undefined) this.moveTo(x, y);
    else if (num(this.at[0]) !== num(x) || num(this.at[1]) !== num(y)) this.lineTo(x, y);
  }

  arc(x: number, y: number, radius: number, startAngle: number, endAngle: number, counterclockwise = false): void {
    const point = (angle: number): [number, number] => [x + radius * Math.cos(angle), y + radius * Math.sin(angle)];
    const [sx, sy] = point(startAngle);
    this.reach(sx, sy);
    const r = num(radius);
    const sweep = counterclockwise ? '0' : '1';
    const turn = counterclockwise ? startAngle - endAngle : endAngle - startAngle;
    if (turn >= 2 * Math.PI) {
      // All the way round: two halves, as one SVG arc cannot end where it starts.
      const [mx, my] = point(startAngle + (counterclockwise ? -Math.PI : Math.PI));
      this.d += `A${r} ${r} 0 0 ${sweep} ${num(mx)} ${num(my)}A${r} ${r} 0 0 ${sweep} ${num(sx)} ${num(sy)}`;
      this.at = [sx, sy];
      return;
    }
    const angle = ((turn % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    if (angle === 0) return;
    const [ex, ey] = point(endAngle);
    this.d += `A${r} ${r} 0 ${angle > Math.PI ? '1' : '0'} ${sweep} ${num(ex)} ${num(ey)}`;
    this.at = [ex, ey];
  }

  arcTo(x1: number, y1: number, x2: number, y2: number, radius: number): void {
    if (this.at === undefined) this.moveTo(x1, y1);
    const [x0, y0] = this.at as [number, number];
    const [ax, ay, bx, by] = [x0 - x1, y0 - y1, x2 - x1, y2 - y1];
    const cross = ax * by - ay * bx;
    const la = Math.hypot(ax, ay);
    const lb = Math.hypot(bx, by);
    // A corner on a straight line, or of no radius, is a line to it.
    if (radius === 0 || la === 0 || lb === 0 || Math.abs(cross) < 1e-12 * la * lb) {
      this.lineTo(x1, y1);
      return;
    }
    const angle = Math.acos(Math.max(-1, Math.min(1, (ax * bx + ay * by) / (la * lb))));
    const along = radius / Math.tan(angle / 2);
    const t1: [number, number] = [x1 + (ax / la) * along, y1 + (ay / la) * along];
    const t2: [number, number] = [x1 + (bx / lb) * along, y1 + (by / lb) * along];
    this.reach(t1[0], t1[1]);
    const r = num(radius);
    // Turning clockwise on the screen, from the first edge to the second, is a sweep of 1.
    this.d += `A${r} ${r} 0 0 ${cross < 0 ? '1' : '0'} ${num(t2[0])} ${num(t2[1])}`;
    this.at = t2;
  }

  fill(): void {
    this.paint(this.d, true);
  }

  stroke(): void {
    this.paint(this.d, false);
  }

  protected paint(d: string, filled: boolean): void {
    if (d === '') return;
    const element = this.svg.ownerDocument.createElementNS(SVG, 'path');
    element.setAttribute('d', d);
    if (this.globalAlpha !== 1) element.setAttribute('opacity', num(this.globalAlpha));
    if (filled) element.style.setProperty('fill', String(this.fillStyle));
    else {
      element.style.setProperty('fill', 'none');
      element.style.setProperty('stroke', String(this.strokeStyle));
      element.setAttribute('stroke-width', num(this.lineWidth));
      if (this.dash.length > 0) element.setAttribute('stroke-dasharray', this.dash.map(num).join(' '));
      if (this.lineCap !== 'butt') element.setAttribute('stroke-linecap', this.lineCap);
      if (this.lineJoin !== 'miter') element.setAttribute('stroke-linejoin', this.lineJoin);
    }
    this.svg.appendChild(element);
  }
}

/**
 * A 2D context that draws into an SVG element: the paths of `SvgPen`, and
 * each text a `text`. A mark sets no transform and clips nothing: those calls
 * are taken and do nothing, and a text is measured as no width.
 */
export class SvgPathContext extends SvgPen implements DrawContext {
  font = '10px sans-serif';
  textAlign: CanvasTextAlign = 'start';
  textBaseline: CanvasTextBaseline = 'alphabetic';
  direction: CanvasDirection = 'inherit';
  private readonly saved: PenState[] = [];

  save(): void {
    const { fillStyle, strokeStyle, globalAlpha, lineWidth, lineCap, lineJoin, font, textAlign, textBaseline, direction } = this;
    this.saved.push({ fillStyle, strokeStyle, globalAlpha, lineWidth, lineCap, lineJoin, font, textAlign, textBaseline, direction, dash: [...this.dash] });
  }

  restore(): void {
    const back = this.saved.pop();
    if (back === undefined) return;
    const { dash, ...values } = back;
    Object.assign(this, values);
    this.dash = dash;
  }

  setTransform(): void {
    // A mark is drawn in the SVG's own units.
  }

  clip(): void {
    // A mark clips nothing.
  }

  measureText(): TextMetrics {
    return { width: 0 } as TextMetrics;
  }

  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void {
    if (this.at === undefined) this.moveTo(cpx, cpy);
    this.d += `Q${num(cpx)} ${num(cpy)} ${num(x)} ${num(y)}`;
    this.at = [x, y];
  }

  rect(x: number, y: number, w: number, h: number): void {
    this.moveTo(x, y);
    this.d += `L${num(x + w)} ${num(y)}L${num(x + w)} ${num(y + h)}L${num(x)} ${num(y + h)}Z`;
    this.at = this.start = [x, y];
  }

  fillRect(x: number, y: number, w: number, h: number): void {
    this.paint(`M${num(x)} ${num(y)}L${num(x + w)} ${num(y)}L${num(x + w)} ${num(y + h)}L${num(x)} ${num(y + h)}Z`, true);
  }

  fillText(text: string, x: number, y: number): void {
    const element = this.svg.ownerDocument.createElementNS(SVG, 'text');
    element.setAttribute('x', num(x));
    element.setAttribute('y', num(y));
    const anchor = this.textAlign === 'center' ? 'middle' : this.textAlign === 'right' || this.textAlign === 'end' ? 'end' : 'start';
    if (anchor !== 'start') element.setAttribute('text-anchor', anchor);
    if (this.textBaseline === 'middle') element.setAttribute('dominant-baseline', 'central');
    if (this.direction !== 'inherit') element.setAttribute('direction', this.direction);
    if (this.globalAlpha !== 1) element.setAttribute('opacity', num(this.globalAlpha));
    element.style.setProperty('fill', String(this.fillStyle));
    element.style.setProperty('font', this.font);
    element.textContent = text;
    this.svg.appendChild(element);
  }
}

/**
 * The mark of a seat as an SVG `sizePx` CSS pixels square, for a key or a
 * swatch: `drawMark` drawn into it about its middle, at the radius the map
 * gives a seat by default (0.38 of the pitch, the SVG's side taken as the
 * pitch), so that it is the canvas's mark command for command. Its rings may
 * reach past its box, and show (`overflow: visible`). It is hidden from a
 * screen reader: its words are the host's, beside it.
 */
export function markSvg(doc: Document, mark: MarkSpec, sizePx: number): SVGSVGElement {
  const svg = svgBox(doc, sizePx);
  drawMark(new SvgPathContext(svg), sizePx / 2, sizePx / 2, sizePx * SEAT_RADIUS, mark);
  return svg;
}

/**
 * `markSvg` without the seat's number, whatever `mark.label` says: for the
 * list's key and the glyph beside a seat's number, where the number is text
 * of its own. For a mark without a number it is `markSvg`'s SVG, path for
 * path.
 */
export function markShapeSvg(doc: Document, mark: MarkSpec, sizePx: number): SVGSVGElement {
  const svg = svgBox(doc, sizePx);
  drawShapes(new SvgPen(svg), sizePx / 2, sizePx / 2, sizePx * SEAT_RADIUS, mark);
  return svg;
}

/** An empty SVG `sizePx` CSS pixels square, hidden from a screen reader, which shows what reaches past its box. */
function svgBox(doc: Document, sizePx: number): SVGSVGElement {
  const svg = doc.createElementNS(SVG, 'svg');
  const side = num(sizePx);
  svg.setAttribute('width', side);
  svg.setAttribute('height', side);
  svg.setAttribute('viewBox', `0 0 ${side} ${side}`);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.style.setProperty('overflow', 'visible');
  return svg;
}
