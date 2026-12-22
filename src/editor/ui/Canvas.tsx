// The editor's canvas: one level of the chart drawn by the picker's own
// renderer, so that it shows what a buyer will see, with the selection marked
// over it and what a form would add shown faintly.
//
// The picker's gestures move the view: one pointer drags it, two pinch it, a
// wheel zooms it. A tap is handed to the editor with what is under it: a seat
// (where seats are drawn as marks), a section or a table, a shape, or a
// standing area. A drag that starts on what is selected moves the selection
// instead of the view: while the pointer is down only its outline moves, and
// the move is made once, as one step, when the pointer is lifted. A pointer
// that is cancelled, or a second finger, moves nothing.
//
// The canvas is hidden from a screen reader, and takes no keyboard focus:
// every tool has a form, and the zoom has buttons, so that a keyboard does
// all that a pointer does.

import { useEffect, useRef, type ReactElement } from 'react';
import { createGestures, zoomAbout } from '../../picker/canvas/gestures';
import { detailOf, type Lod } from '../../picker/canvas/lod';
import type { ModelLevel } from '../../picker/canvas/model';
import { draw, type DrawContext } from '../../picker/canvas/renderer';
import { sectionAt, seatAt } from '../../picker/canvas/seat-index';
import { fit, usable, type Viewport } from '../../picker/canvas/viewport';
import { defaultTheme, type PickerTheme } from '../../picker/theme';
import type { Preview } from './api';
import type { Drawing } from './drawing';
import type { Mark } from './selection';

/** What is under a point of the canvas. A shape is named by its place on the level. */
export type Hit = { kind: 'seat' | 'place' | 'area'; id: string } | { kind: 'shape'; index: number };

export interface CanvasProps {
  drawing: Drawing;
  levelId: string | undefined;
  /** The lines that mark the selection. */
  marks: Mark[];
  preview: Preview | null;
  /** Whether a drag that starts on the selection moves it. */
  movable: boolean;
  /** Whether a hit is part of the selection. */
  isSelected: (hit: Hit) => boolean;
  /** A tap at a point of the chart, with what is under it, and whether Shift was held. */
  onTap: (at: [number, number], hit: Hit | null, additive: boolean) => void;
  /** A drag of the selection, by dx and dy in chart units, made when the pointer was lifted. */
  onMove: (dx: number, dy: number) => void;
  /** Whether the level shown holds nothing, which the canvas then says in words over it, unless a form shows what it would add. */
  empty: boolean;
}

/**
 * The most a level is zoomed in: a seat pitch of this many CSS pixels, or 16 times its fit, whichever is more. An
 * editor places things more finely than a buyer chooses them, and a small venue on a large canvas is past the picker's
 * own limit (64 pixels) at its fit already.
 */
const MAX_PITCH_PX = 256;
const MAX_OF_FIT = 16;
const ZOOM_STEP = 2;
const NONE: ReadonlySet<string> = new Set();

const CUSTOM: readonly (readonly [keyof PickerTheme, string])[] = [
  ['background', '--sp-background'],
  ['text', '--sp-text'],
  ['seatFree', '--sp-seat-free'],
  ['seatTaken', '--sp-seat-taken'],
  ['seatYours', '--sp-seat-yours'],
  ['seatPending', '--sp-seat-pending'],
  ['sectionStroke', '--sp-section-stroke'],
  ['focusRing', '--sp-focus-ring'],
  ['textMuted', '--sp-text-muted'],
  ['seatTakenFill', '--sp-seat-taken-fill'],
  ['stageFill', '--sp-stage-fill'],
  ['stageText', '--sp-stage-text'],
  ['font', '--sp-font'],
];

/** The colours the picker's map draws in under forced colours: the system's, which tell every state by its shape. */
const SYSTEM_COLOURS: Readonly<Pick<PickerTheme, 'background' | 'text' | 'seatFree' | 'seatTaken' | 'seatYours' | 'seatPending' | 'sectionStroke' | 'focusRing' | 'textMuted' | 'seatTakenFill' | 'stageFill' | 'stageText'>> = Object.freeze({
  background: 'Canvas',
  text: 'CanvasText',
  seatFree: 'CanvasText',
  seatTaken: 'GrayText',
  seatYours: 'Highlight',
  seatPending: 'Highlight',
  sectionStroke: 'CanvasText',
  focusRing: 'Highlight',
  textMuted: 'CanvasText',
  seatTakenFill: 'Canvas',
  stageFill: 'Canvas',
  stageText: 'CanvasText',
});
export const FORCED_COLOURS = '(forced-colors: active)';

/**
 * The theme the canvas draws in, as the picker's map makes it. Under forced colours: the system's colours, no colours
 * of categories, and no plates. Otherwise: the picker's default theme, with each colour and the font a custom property
 * of the page sets on the canvas, as `picker.css` reads them. A colour is handed to the renderer as the page computes
 * it (`resolve`), so that one the canvas cannot read, such as a system colour, is drawn as the page shows it.
 */
function themeOf(element: Element, forced: boolean, resolve: (colour: string) => string): PickerTheme {
  const theme: PickerTheme = { ...defaultTheme };
  const colours = theme as unknown as Record<string, string>;
  if (forced) {
    for (const [key, colour] of Object.entries(SYSTEM_COLOURS)) colours[key] = resolve(colour);
    theme.noCategoryColors = true;
    theme.plateAlpha = 0;
    return theme;
  }
  try {
    const style = element.ownerDocument.defaultView?.getComputedStyle(element);
    for (const [key, property] of CUSTOM) {
      const value = style?.getPropertyValue(property).trim() ?? '';
      if (value !== '') colours[key] = key === 'font' ? value : resolve(value);
    }
  } catch {
    // The default theme.
  }
  return theme;
}

/** Whether a point lies inside a polygon of flat pairs, by the even-odd rule. */
function inside(points: readonly number[], x: number, y: number): boolean {
  let within = false;
  const count = Math.floor(points.length / 2);
  for (let at = 0, before = count - 1; at < count; before = at, at += 1) {
    const [ax, ay, bx, by] = [points[2 * at] as number, points[2 * at + 1] as number, points[2 * before] as number, points[2 * before + 1] as number];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) within = !within;
  }
  return within;
}

/** The distance from a point to the nearest edge of a closed outline of flat pairs. */
function edgeDistance(points: readonly number[], x: number, y: number): number {
  let nearest = Infinity;
  const count = Math.floor(points.length / 2);
  for (let at = 0; at < count; at += 1) {
    const next = (at + 1) % count;
    const [ax, ay, bx, by] = [points[2 * at] as number, points[2 * at + 1] as number, points[2 * next] as number, points[2 * next + 1] as number];
    const length = (bx - ax) ** 2 + (by - ay) ** 2;
    const t = length > 0 ? Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / length)) : 0;
    nearest = Math.min(nearest, Math.hypot(x - (ax + t * (bx - ax)), y - (ay + t * (by - ay))));
  }
  return nearest;
}

const flat = (points: readonly (readonly [number, number])[]): number[] => points.flatMap((point) => [point[0], point[1]]);

/** Whether every point of a preview is in the part of the chart a viewport shows. */
function inSight(viewport: Viewport, preview: Preview | null): boolean {
  if (preview === null) return true;
  const [x0, y0, x1, y1] = [viewport.x, viewport.y, viewport.x + viewport.width / viewport.scale, viewport.y + viewport.height / viewport.scale];
  const points = [...preview.dots, ...(preview.outline ?? []), ...(preview.cross ?? [])];
  for (let at = 0; at + 1 < points.length; at += 2) {
    const [x, y] = [points[at] as number, points[at + 1] as number];
    if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  }
  return true;
}

/** The box of a level, grown to hold what a form would add; on a level that holds nothing, the box of that alone. */
function withPreview(level: ModelLevel, preview: Preview | null): [number, number, number, number] {
  const points = preview === null ? [] : [...preview.dots, ...(preview.outline ?? []), ...(preview.cross ?? [])];
  const empty = level.places.length === 0 && level.areas.length === 0 && level.shapes.length === 0;
  let box: [number, number, number, number] | undefined = empty ? undefined : [...level.bounds];
  for (let at = 0; at + 1 < points.length; at += 2) {
    const [x, y] = [points[at] as number, points[at + 1] as number];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    box = box === undefined ? [x, y, x, y] : [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)];
  }
  return box ?? level.bounds;
}

interface Held {
  size: { width: number; height: number; ratio: number };
  /** Each level's viewport, the model and the preview it was fitted to, and whether a person moved it since. */
  views: Map<string, { viewport: Viewport; touched: boolean; fittedTo: unknown; previewFrom: unknown }>;
  lods: Map<string, Record<string, Lod>>;
  /** A drag of the selection: the pointer, and how far it went in CSS pixels. */
  drag: { pointer: number; px: number; py: number } | null;
  additive: boolean;
  frame: number | undefined;
  context: DrawContext | null;
  theme: PickerTheme;
}

export function Canvas(props: CanvasProps): ReactElement {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const probeRef = useRef<HTMLSpanElement>(null);
  const latest = useRef(props);
  const held = useRef<Held>({ size: { width: 0, height: 0, ratio: 1 }, views: new Map(), lods: new Map(), drag: null, additive: false, frame: undefined, context: null, theme: defaultTheme });
  // The functions below read the props of the last drawing, from the handlers of events too.
  latest.current = props;

  const levelNow = (): ModelLevel | undefined => {
    const { drawing, levelId } = latest.current;
    return drawing.model.levels.find((level) => level.id === levelId) ?? drawing.model.levels[0];
  };

  /**
   * The viewport of a level: fitted while nobody has moved it, so that it shows the whole level and what a form would
   * add to it, as they change; else kept, about its middle where the canvas changes size.
   */
  function viewOf(level: ModelLevel): Viewport | undefined {
    const { width, height } = held.current.size;
    if (!(width > 0) || !(height > 0)) return undefined;
    const { drawing, preview } = latest.current;
    const model = drawing.model;
    const views = held.current.views;
    const entry = views.get(level.id);
    // A new preview fits the view again only where it is not in sight: a tap, which puts the preview where it was
    // tapped, never moves the view under the pointer.
    const previewMoved = entry !== undefined && entry.previewFrom !== preview && !inSight(entry.viewport, preview);
    if (entry === undefined || (!entry.touched && (entry.fittedTo !== model || previewMoved || entry.viewport.width !== width || entry.viewport.height !== height))) {
      const viewport = fit({ ...level, bounds: withPreview(level, preview) }, width, height);
      views.set(level.id, { viewport, touched: false, fittedTo: model, previewFrom: preview });
      return viewport;
    }
    entry.previewFrom = preview;
    if (entry.viewport.width !== width || entry.viewport.height !== height) {
      const before = entry.viewport;
      const middleX = before.x + before.width / 2 / before.scale;
      const middleY = before.y + before.height / 2 / before.scale;
      entry.viewport = { x: middleX - width / 2 / before.scale, y: middleY - height / 2 / before.scale, scale: before.scale, width, height };
    }
    return entry.viewport;
  }

  function setView(level: ModelLevel, viewport: Viewport): void {
    if (!usable(viewport)) return;
    held.current.views.set(level.id, { viewport, touched: true, fittedTo: latest.current.drawing.model, previewFrom: latest.current.preview });
    invalidate();
  }

  const limitsOf = (level: ModelLevel): { min: number; max: number } => {
    const fitted = fit(level, held.current.size.width, held.current.size.height).scale;
    return { min: fitted / 4, max: Math.max(fitted * MAX_OF_FIT, MAX_PITCH_PX / level.pitch) };
  };

  function invalidate(): void {
    const state = held.current;
    if (state.frame !== undefined) return;
    if (typeof requestAnimationFrame === 'function') state.frame = requestAnimationFrame(paint);
    else paint();
  }

  function paint(): void {
    const state = held.current;
    state.frame = undefined;
    const context = state.context;
    const level = levelNow();
    const viewport = level === undefined ? undefined : viewOf(level);
    if (context === null || level === undefined || viewport === undefined) return;
    const { drawing, marks, preview } = latest.current;
    const before = state.lods.get(level.id);
    draw(context, level, viewport, { free: {}, taken: drawing.taken, yours: NONE, pending: NONE, releasing: NONE, categoryColors: {}, theme: state.theme, dpr: state.size.ratio, ...(before === undefined ? {} : { lods: before }) });
    const after: Record<string, Lod> = {};
    for (const place of level.places) after[place.id] = detailOf(place, viewport.scale, drawing.taken, before, defaultTheme.seatRadius).lod;
    state.lods.set(level.id, after);
    const toX = (x: number): number => (x - viewport.x) * viewport.scale;
    const toY = (y: number): number => (y - viewport.y) * viewport.scale;
    const line = (points: readonly number[], dx: number, dy: number, closed: boolean): void => {
      context.beginPath();
      for (let at = 0; at + 1 < points.length; at += 2) {
        const x = toX((points[at] as number) + dx);
        const y = toY((points[at + 1] as number) + dy);
        if (at === 0) context.moveTo(x, y);
        else context.lineTo(x, y);
      }
      if (closed) context.closePath();
      context.stroke();
    };
    const strokeMarks = (dx: number, dy: number): void => {
      for (const mark of marks) {
        if (mark.ring !== undefined) {
          context.beginPath();
          context.arc(toX((mark.points[0] ?? 0) + dx), toY((mark.points[1] ?? 0) + dy), Math.max(6, mark.ring * viewport.scale), 0, 2 * Math.PI);
          context.stroke();
        } else if (mark.points.length >= 4) line(mark.points, dx, dy, mark.closed);
      }
    };
    context.save();
    context.globalAlpha = 1;
    context.strokeStyle = state.theme.focusRing;
    context.lineWidth = 3;
    context.setLineDash([]);
    strokeMarks(0, 0);
    const drag = state.drag;
    if (drag !== null && (drag.px !== 0 || drag.py !== 0)) {
      // Where the selection goes when the pointer is lifted.
      context.lineWidth = 2;
      context.setLineDash([6, 4]);
      strokeMarks(drag.px / viewport.scale, drag.py / viewport.scale);
    }
    if (preview !== null) {
      context.strokeStyle = state.theme.text;
      context.fillStyle = state.theme.text;
      context.lineWidth = 1.5;
      context.setLineDash([4, 3]);
      if (preview.outline !== undefined && preview.outline.length >= 4) line(preview.outline, 0, 0, preview.outline.length >= 6);
      context.setLineDash([]);
      for (let at = 0; at + 1 < preview.dots.length; at += 2) {
        context.beginPath();
        context.arc(toX(preview.dots[at] as number), toY(preview.dots[at + 1] as number), 2.5, 0, 2 * Math.PI);
        context.fill();
      }
      if (preview.cross !== undefined) {
        const [x, y] = [toX(preview.cross[0]), toY(preview.cross[1])];
        context.beginPath();
        context.moveTo(x - 9, y);
        context.lineTo(x + 9, y);
        context.moveTo(x, y - 9);
        context.lineTo(x, y + 9);
        context.stroke();
      }
    }
    context.restore();
  }

  /** What is under a point of the canvas, in CSS pixels: a seat drawn as a mark, then a section or a table, then a shape, then a standing area. */
  function hitAt(px: number, py: number): Hit | null {
    const level = levelNow();
    const viewport = level === undefined ? undefined : viewOf(level);
    if (level === undefined || viewport === undefined) return null;
    const { taken } = latest.current.drawing;
    const lods = held.current.lods.get(level.id);
    // At the share of the pitch the renderer draws with where the draw is handed none: the default theme's.
    const seat = seatAt(level, viewport, px, py, lods === undefined ? { taken } : { taken, lods }, undefined, defaultTheme.seatRadius);
    if (seat !== null) return { kind: 'seat', id: seat };
    const place = sectionAt(level, viewport, px, py);
    if (place !== null) return { kind: 'place', id: place };
    const x = viewport.x + px / viewport.scale;
    const y = viewport.y + py / viewport.scale;
    for (let index = level.shapes.length - 1; index >= 0; index -= 1) {
      const points = flat((level.shapes[index] as ModelLevel['shapes'][number]).points);
      if (inside(points, x, y) || edgeDistance(points, x, y) * viewport.scale <= 6) return { kind: 'shape', index };
    }
    for (let index = level.areas.length - 1; index >= 0; index -= 1) {
      const area = level.areas[index] as ModelLevel['areas'][number];
      if (inside(flat(area.shape), x, y)) return { kind: 'area', id: area.id };
    }
    return null;
  }

  function zoomBy(factor: number): void {
    const level = levelNow();
    const viewport = level === undefined ? undefined : viewOf(level);
    if (level === undefined || viewport === undefined) return;
    setView(level, zoomAbout(viewport, factor, viewport.width / 2, viewport.height / 2, limitsOf(level)));
  }

  function fitLevel(): void {
    const level = levelNow();
    if (level === undefined) return;
    held.current.views.delete(level.id);
    invalidate();
  }

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return undefined;
    const state = held.current;
    try {
      state.context = canvas.getContext('2d');
    } catch {
      state.context = null;
    }
    // Forced colours, as the page says them now and as they change.
    const view = canvas.ownerDocument.defaultView;
    const forcedQuery = typeof view?.matchMedia === 'function' ? view.matchMedia(FORCED_COLOURS) : undefined;
    const probe = probeRef.current;
    /** A colour as the page computes it, read from an element of the canvas's that is never seen. */
    const resolve = (colour: string): string => {
      if (probe === null || view === null) return colour;
      probe.style.color = '';
      probe.style.color = colour;
      if (probe.style.color === '') return colour;
      const computed = view.getComputedStyle(probe).color;
      probe.style.color = '';
      return computed !== '' ? computed : colour;
    };
    const readTheme = (): void => {
      state.theme = themeOf(canvas, forcedQuery?.matches === true, resolve);
      invalidate();
    };
    readTheme();
    const listening = new AbortController();
    const listen = { signal: listening.signal };
    const local = (event: { clientX: number; clientY: number }): [number, number] => {
      const box = canvas.getBoundingClientRect();
      return [event.clientX - box.left, event.clientY - box.top];
    };

    // Before the gestures hear the press: whether it starts a drag of the selection.
    canvas.addEventListener(
      'pointerdown',
      (event) => {
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        state.additive = event.shiftKey;
        if (state.drag !== null) {
          // A second finger: no drag of the selection, and the gestures pinch the view.
          state.drag = null;
          invalidate();
          return;
        }
        if (!latest.current.movable) return;
        const [px, py] = local(event);
        const hit = hitAt(px, py);
        if (hit !== null && latest.current.isSelected(hit)) state.drag = { pointer: event.pointerId, px: 0, py: 0 };
      },
      listen,
    );

    const endGestures = createGestures(canvas, {
      onPan(dx, dy) {
        if (state.drag !== null) {
          state.drag.px += dx;
          state.drag.py += dy;
          invalidate();
          return;
        }
        const level = levelNow();
        const viewport = level === undefined ? undefined : viewOf(level);
        if (level === undefined || viewport === undefined) return;
        setView(level, { ...viewport, x: viewport.x - dx / viewport.scale, y: viewport.y - dy / viewport.scale });
      },
      onZoom(factor, cx, cy) {
        const level = levelNow();
        const viewport = level === undefined ? undefined : viewOf(level);
        if (level === undefined || viewport === undefined) return;
        setView(level, zoomAbout(viewport, factor, cx, cy, limitsOf(level)));
      },
      onTap(px, py) {
        const level = levelNow();
        const viewport = level === undefined ? undefined : viewOf(level);
        if (level === undefined || viewport === undefined) return;
        latest.current.onTap([viewport.x + px / viewport.scale, viewport.y + py / viewport.scale], hitAt(px, py), state.additive);
      },
    });

    // After the gestures: the drag of the selection is made, once.
    canvas.addEventListener(
      'pointerup',
      (event) => {
        const drag = state.drag;
        if (drag === null || drag.pointer !== event.pointerId) return;
        state.drag = null;
        const level = levelNow();
        const viewport = level === undefined ? undefined : viewOf(level);
        if (viewport !== undefined && (drag.px !== 0 || drag.py !== 0)) latest.current.onMove(drag.px / viewport.scale, drag.py / viewport.scale);
        invalidate();
      },
      listen,
    );
    canvas.addEventListener(
      'pointercancel',
      () => {
        state.drag = null;
        invalidate();
      },
      listen,
    );

    const resized = (width: number, height: number): void => {
      const ratio = typeof devicePixelRatio === 'number' && devicePixelRatio > 0 ? devicePixelRatio : 1;
      const pixelWidth = Math.round(width * ratio);
      const pixelHeight = Math.round(height * ratio);
      if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
      if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
      state.size = { width, height, ratio: width > 0 && pixelWidth > 0 ? pixelWidth / width : ratio };
      invalidate();
    };
    let observer: ResizeObserver | undefined;
    if (typeof ResizeObserver === 'function') {
      observer = new ResizeObserver((entries) => {
        for (const entry of entries) if (entry.target === canvas) resized(entry.contentRect.width, entry.contentRect.height);
      });
      observer.observe(canvas);
    } else {
      const measure = (): void => resized(canvas.clientWidth, canvas.clientHeight);
      window.addEventListener('resize', measure, listen);
      measure();
    }

    forcedQuery?.addEventListener('change', readTheme, listen);

    return () => {
      listening.abort();
      forcedQuery?.removeEventListener('change', readTheme);
      endGestures();
      observer?.disconnect();
      if (state.frame !== undefined && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(state.frame);
      state.frame = undefined;
      state.drag = null;
    };
    // The canvas is set up once; what changes is read from `latest`.
  }, []);

  // Every new drawing of the component is a frame of the canvas.
  useEffect(() => {
    invalidate();
  });

  return (
    <div className="se-canvas">
      <div className="se-zoom" role="group" aria-label="View">
        <button type="button" onClick={() => zoomBy(ZOOM_STEP)}>
          Zoom in
        </button>
        <button type="button" onClick={() => zoomBy(1 / ZOOM_STEP)}>
          Zoom out
        </button>
        <button type="button" onClick={fitLevel}>
          Fit the level
        </button>
      </div>
      <div className="se-stage">
        <canvas ref={canvasRef} className="se-canvas-element" aria-hidden="true" />
        <span ref={probeRef} className="se-probe" aria-hidden="true" />
        {props.empty && props.preview === null ? <p className="se-empty">This level holds nothing yet: a section, a standing area or a table is added with its tool.</p> : null}
      </div>
    </div>
  );
}
