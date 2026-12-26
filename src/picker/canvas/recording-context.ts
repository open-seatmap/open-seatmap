// A stand-in for a 2D context, for the tests of the canvas: it draws nothing,
// and keeps every call made of it and every value set on it, in order, each
// with the state of the context at that moment. No build carries it: no entry
// imports it. Its `measureText` is a rule of its own, so that a test knows
// what a label measures: 0.6 of the font's size for each code point.

/** One thing done to the context: a method called (`fill`), or a value set (`set fillStyle`). */
export interface Recorded {
  op: string;
  args: unknown[];
  fillStyle: string;
  strokeStyle: string;
  globalAlpha: number;
  lineWidth: number;
  lineDash: number[];
  lineCap: string;
  lineJoin: string;
  font: string;
  textAlign: string;
  textBaseline: string;
  direction: string;
  /** The transform last set, `[a, b, c, d, e, f]`. */
  transform: number[];
  /** How many clips are in force: those since the `save` that is still open. */
  clips: number;
}

interface Values {
  fillStyle: string;
  strokeStyle: string;
  globalAlpha: number;
  lineWidth: number;
  lineDash: number[];
  lineCap: CanvasLineCap;
  lineJoin: CanvasLineJoin;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  direction: CanvasDirection;
  transform: number[];
  clips: number;
}

const initial = (): Values => ({
  fillStyle: '#000000',
  strokeStyle: '#000000',
  globalAlpha: 1,
  lineWidth: 1,
  lineDash: [],
  lineCap: 'butt',
  lineJoin: 'miter',
  font: '10px sans-serif',
  textAlign: 'start',
  textBaseline: 'alphabetic',
  direction: 'inherit',
  transform: [1, 0, 0, 1, 0, 0],
  clips: 0,
});

/** What `measureText` answers for each code point, as a share of the font's size in pixels. */
export const ADVANCE = 0.6;

export class RecordingContext {
  readonly calls: Recorded[] = [];
  private values: Values = initial();
  private readonly saved: Values[] = [];

  private note(op: string, args: unknown[]): void {
    const v = this.values;
    this.calls.push({
      op,
      args,
      fillStyle: v.fillStyle,
      strokeStyle: v.strokeStyle,
      globalAlpha: v.globalAlpha,
      lineWidth: v.lineWidth,
      lineDash: [...v.lineDash],
      lineCap: v.lineCap,
      lineJoin: v.lineJoin,
      font: v.font,
      textAlign: v.textAlign,
      textBaseline: v.textBaseline,
      direction: v.direction,
      transform: [...v.transform],
      clips: v.clips,
    });
  }

  get fillStyle(): string {
    return this.values.fillStyle;
  }
  set fillStyle(value: string | CanvasGradient | CanvasPattern) {
    this.values.fillStyle = String(value);
    this.note('set fillStyle', [value]);
  }
  get strokeStyle(): string {
    return this.values.strokeStyle;
  }
  set strokeStyle(value: string | CanvasGradient | CanvasPattern) {
    this.values.strokeStyle = String(value);
    this.note('set strokeStyle', [value]);
  }
  get globalAlpha(): number {
    return this.values.globalAlpha;
  }
  set globalAlpha(value: number) {
    this.values.globalAlpha = value;
    this.note('set globalAlpha', [value]);
  }
  get lineWidth(): number {
    return this.values.lineWidth;
  }
  set lineWidth(value: number) {
    this.values.lineWidth = value;
    this.note('set lineWidth', [value]);
  }
  get lineCap(): CanvasLineCap {
    return this.values.lineCap;
  }
  set lineCap(value: CanvasLineCap) {
    this.values.lineCap = value;
    this.note('set lineCap', [value]);
  }
  get lineJoin(): CanvasLineJoin {
    return this.values.lineJoin;
  }
  set lineJoin(value: CanvasLineJoin) {
    this.values.lineJoin = value;
    this.note('set lineJoin', [value]);
  }
  get font(): string {
    return this.values.font;
  }
  set font(value: string) {
    this.values.font = value;
    this.note('set font', [value]);
  }
  get textAlign(): CanvasTextAlign {
    return this.values.textAlign;
  }
  set textAlign(value: CanvasTextAlign) {
    this.values.textAlign = value;
    this.note('set textAlign', [value]);
  }
  get textBaseline(): CanvasTextBaseline {
    return this.values.textBaseline;
  }
  set textBaseline(value: CanvasTextBaseline) {
    this.values.textBaseline = value;
    this.note('set textBaseline', [value]);
  }
  get direction(): CanvasDirection {
    return this.values.direction;
  }
  set direction(value: CanvasDirection) {
    this.values.direction = value;
    this.note('set direction', [value]);
  }

  save(): void {
    this.saved.push({ ...this.values, lineDash: [...this.values.lineDash], transform: [...this.values.transform] });
    this.note('save', []);
  }
  restore(): void {
    const back = this.saved.pop();
    if (back !== undefined) this.values = back;
    this.note('restore', []);
  }
  setTransform(a?: number | DOMMatrix2DInit, b?: number, c?: number, d?: number, e?: number, f?: number): void {
    const args = [a, b, c, d, e, f];
    if (typeof a === 'number') this.values.transform = args as number[];
    this.note('setTransform', args);
  }
  beginPath(): void {
    this.note('beginPath', []);
  }
  closePath(): void {
    this.note('closePath', []);
  }
  moveTo(x: number, y: number): void {
    this.note('moveTo', [x, y]);
  }
  lineTo(x: number, y: number): void {
    this.note('lineTo', [x, y]);
  }
  arc(x: number, y: number, radius: number, startAngle: number, endAngle: number, counterclockwise?: boolean): void {
    this.note('arc', counterclockwise === undefined ? [x, y, radius, startAngle, endAngle] : [x, y, radius, startAngle, endAngle, counterclockwise]);
  }
  arcTo(x1: number, y1: number, x2: number, y2: number, radius: number): void {
    this.note('arcTo', [x1, y1, x2, y2, radius]);
  }
  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void {
    this.note('quadraticCurveTo', [cpx, cpy, x, y]);
  }
  rect(x: number, y: number, w: number, h: number): void {
    this.note('rect', [x, y, w, h]);
  }
  fill(...args: unknown[]): void {
    this.note('fill', args);
  }
  stroke(...args: unknown[]): void {
    this.note('stroke', args);
  }
  fillRect(x: number, y: number, w: number, h: number): void {
    this.note('fillRect', [x, y, w, h]);
  }
  clip(...args: unknown[]): void {
    this.values.clips += 1;
    this.note('clip', args);
  }
  fillText(text: string, x: number, y: number, maxWidth?: number): void {
    this.note('fillText', maxWidth === undefined ? [text, x, y] : [text, x, y, maxWidth]);
  }
  setLineDash(segments: number[]): void {
    this.values.lineDash = [...segments];
    this.note('setLineDash', [[...segments]]);
  }
  measureText(text: string): TextMetrics {
    const size = Number(/(\d+(?:\.\d+)?)px/.exec(this.values.font)?.[1] ?? 10);
    const width = [...text].length * size * ADVANCE;
    this.note('measureText', [text]);
    return { width } as TextMetrics;
  }

  /** The calls of one kind. */
  of(op: string): Recorded[] {
    return this.calls.filter((call) => call.op === op);
  }

  /** The kinds of the calls, in order: what a sequence of drawing is, apart from its values. */
  ops(): string[] {
    return this.calls.map((call) => call.op);
  }

  /** Every number of every call: its arguments, and the numbers of the state it was made in. */
  numbers(): number[] {
    const found: number[] = [];
    const walk = (value: unknown): void => {
      if (typeof value === 'number') found.push(value);
      else if (Array.isArray(value)) value.forEach(walk);
    };
    for (const call of this.calls) {
      walk(call.args);
      found.push(call.globalAlpha, call.lineWidth, ...call.lineDash, ...call.transform);
    }
    return found;
  }

  /** Forgets every call, and the state with them. */
  reset(): void {
    this.calls.length = 0;
    this.saved.length = 0;
    this.values = initial();
  }
}
