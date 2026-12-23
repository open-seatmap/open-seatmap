// The gestures of the drawn map, from the browser's pointer events alone:
// one pointer drags the map, two pinch it, a wheel zooms it about the
// pointer, and a press that moves less than `TAP_SLOP_PX` and lasts less than
// `TAP_MS` is a tap. Positions are CSS pixels from the element's own top left
// corner. A drag begins once a press has moved `TAP_SLOP_PX`, with the whole
// of that move, so that a tap moves nothing and a drag loses nothing.
//
// The element is to have `touch-action: none` (`picker.css`), so that the
// browser leaves a touch to these handlers and neither scrolls the page nor
// zooms it. A pinch of a trackpad comes as a wheel with Ctrl held, and in
// Safari on a Mac as its own gesture events, which are taken where no two
// pointers are down (on a touch screen those events come beside the
// pointers', which are taken instead); while they drive a pinch, a wheel with
// Ctrl held is not taken as well. A wheel that turns no way the map zooms (one
// that only goes sideways) is left to the page.
//
// A handler is told what made each gesture, so that a view can take a finger
// otherwise than a mouse: a tap comes with its pointer's type, and a drag with
// the button of the press that began it, whether the shift key is held, and
// how many pointers are down (two while a pinch moves the map). A press of a
// mouse with a button that is not the main one is no gesture, as before,
// unless the caller asks for every button (`buttons: 'any'`): then such a
// press drags with its button in `onPan`, and is never a tap, and the
// browser's menu (`contextmenu`) does not open on the element.

import type { Viewport } from './viewport';

/** How far a press may move, in CSS pixels, and still be a tap; and how far it moves before it is a drag. */
export const TAP_SLOP_PX = 8;
/** How long a press may last, in milliseconds, and still be a tap. */
export const TAP_MS = 300;
/** How much a wheel zooms for each pixel it turns: `exp(-deltaY * rate)`. A pinch of a trackpad turns it a little at a time, and is taken faster. */
const WHEEL_RATE = 0.002;
const PINCH_WHEEL_RATE = 0.01;
/** The most one turn of a wheel zooms, either way. */
const WHEEL_MOST = 2;

export interface GestureHandlers {
  /**
   * The map is dragged by (dx, dy) CSS pixels. `info` says with what: the button of the press that began the drag
   * (the pointer event's, 0 for a finger), whether the shift key is held at this move, and how many pointers are down.
   */
  onPan(dx: number, dy: number, info: { button: number; shiftKey: boolean; pointers: number }): void;
  /** The map is zoomed by `factor` about (cx, cy). */
  onZoom(factor: number, cx: number, cy: number): void;
  /** A tap at (x, y), by a pointer of `pointerType` (the pointer event's: `mouse`, `touch` or `pen`). */
  onTap(x: number, y: number, pointerType: string): void;
}

/** What `createGestures` takes beside its handlers. */
export interface GestureOptions {
  /**
   * The buttons of a mouse whose press is a gesture. `'main'`, the default: the main button's only. `'any'`: every
   * button's, where a press of one that is not the main one drags, with its button in `onPan`'s `info.button`, and is
   * never a tap; and the browser's menu does not open on the element (its `contextmenu` event's default action is
   * prevented), so that it takes no drag of the right button.
   */
  buttons?: 'main' | 'any';
}

/**
 * The viewport zoomed by `factor` about the point (cx, cy) of the canvas, in
 * CSS pixels: the point of the chart under it stays under it. The scale is
 * held between `limits.min` and `limits.max`, except that a viewport already
 * below `limits.min` (a fit that the bands over the canvas made smaller) is
 * not raised to it: a step outward leaves its scale, and a step inward is a
 * step. A factor that is no number above zero changes nothing.
 */
export function zoomAbout(viewport: Viewport, factor: number, cx: number, cy: number, limits: { min: number; max: number }): Viewport {
  if (!(factor > 0) || !Number.isFinite(factor) || !Number.isFinite(cx) || !Number.isFinite(cy)) return viewport;
  const least = Number.isFinite(limits.min) && limits.min > 0 ? limits.min : 0;
  const most = Number.isFinite(limits.max) && limits.max >= least ? limits.max : Infinity;
  const scale = Math.min(Math.max(viewport.scale * factor, Math.min(least, viewport.scale)), most);
  if (!(scale > 0) || !Number.isFinite(scale)) return viewport;
  // The chart's point under (cx, cy), then the corner that keeps it there.
  const px = viewport.x + cx / viewport.scale;
  const py = viewport.y + cy / viewport.scale;
  return { ...viewport, x: px - cx / scale, y: py - cy / scale, scale };
}

interface Point {
  x: number;
  y: number;
}

/** A press of one pointer: where and when it began, how far it went, whether it can still be a tap, and what made it. */
interface Press {
  id: number;
  x: number;
  y: number;
  at: number;
  far: number;
  tap: boolean;
  button: number;
  pointerType: string;
}

/** The event of Safari's own pinch, which the DOM's types do not have. */
type SafariGesture = Event & { scale?: number; clientX?: number; clientY?: number };

/**
 * Listens for the gestures on `target` and hands each to its handler. The
 * answer removes every listener.
 */
export function createGestures(target: HTMLElement, handlers: GestureHandlers, options: GestureOptions = {}): () => void {
  const anyButton = options.buttons === 'any';
  const controller = new AbortController();
  const listen = { signal: controller.signal };
  const pointers = new Map<number, Point>();
  let press: Press | undefined;
  /** Whether the one pointer down drags the map. */
  let dragging = false;
  let last: Point = { x: 0, y: 0 };
  /** The two pointers of a pinch: how far apart they were and their midpoint, at the last move. */
  let pinch: { distance: number; x: number; y: number } | undefined;
  let safariScale = 1;
  /** Safari's own pinch events are driving a zoom: from its `gesturestart` to its `gestureend`. */
  let safariPinch = false;

  const local = (event: { clientX: number; clientY: number }): Point => {
    const box = target.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };

  /** The distance and the midpoint of the first two pointers down. */
  function pinchOf(): { distance: number; x: number; y: number } | undefined {
    const [a, b] = [...pointers.values()];
    if (a === undefined || b === undefined) return undefined;
    return { distance: Math.hypot(b.x - a.x, b.y - a.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }

  target.addEventListener(
    'pointerdown',
    (event) => {
      const otherButton = event.pointerType === 'mouse' && event.button !== 0;
      if (otherButton && !anyButton) return;
      if (pointers.size >= 2 || pointers.has(event.pointerId)) return;
      const at = local(event);
      pointers.set(event.pointerId, at);
      try {
        if (typeof target.setPointerCapture === 'function') target.setPointerCapture(event.pointerId);
      } catch {
        // A pointer the browser no longer has: its moves come to the element only while it is over it.
      }
      if (pointers.size === 1) {
        // A mouse's other button drags only.
        press = { id: event.pointerId, x: at.x, y: at.y, at: event.timeStamp, far: 0, tap: !otherButton, button: event.button, pointerType: event.pointerType };
        dragging = false;
        last = at;
        pinch = undefined;
      } else {
        // A second finger: a pinch. The press is no tap: the first of the two to be lifted leaves one down, which drags.
        dragging = false;
        pinch = pinchOf();
      }
    },
    listen,
  );

  target.addEventListener(
    'pointermove',
    (event) => {
      if (!pointers.has(event.pointerId)) return;
      const at = local(event);
      pointers.set(event.pointerId, at);
      const info = (): Parameters<GestureHandlers['onPan']>[2] => ({ button: press?.button ?? 0, shiftKey: event.shiftKey, pointers: pointers.size });
      if (pointers.size >= 2) {
        const next = pinchOf();
        if (pinch !== undefined && next !== undefined) {
          // The midpoint's move first, then the zoom about where the midpoint is now: the chart's point under the
          // fingers' middle stays under it.
          if (next.x !== pinch.x || next.y !== pinch.y) handlers.onPan(next.x - pinch.x, next.y - pinch.y, info());
          if (pinch.distance > 0 && next.distance > 0 && next.distance !== pinch.distance) handlers.onZoom(next.distance / pinch.distance, next.x, next.y);
        }
        pinch = next;
        return;
      }
      if (press !== undefined && press.id === event.pointerId) press.far = Math.max(press.far, Math.hypot(at.x - press.x, at.y - press.y));
      if (!dragging) {
        if (press === undefined || press.far < TAP_SLOP_PX) return;
        // The press is a drag from now, with the whole of its move.
        dragging = true;
        press.tap = false;
        last = { x: press.x, y: press.y };
      }
      handlers.onPan(at.x - last.x, at.y - last.y, info());
      last = at;
    },
    listen,
  );

  function lift(event: PointerEvent, cancelled: boolean): void {
    if (!pointers.has(event.pointerId)) return;
    const at = local(event);
    pointers.delete(event.pointerId);
    if (!cancelled && press !== undefined && press.id === event.pointerId && press.tap && pointers.size === 0) {
      const far = Math.max(press.far, Math.hypot(at.x - press.x, at.y - press.y));
      if (far < TAP_SLOP_PX && event.timeStamp - press.at < TAP_MS) handlers.onTap(press.x, press.y, press.pointerType);
    }
    if (pointers.size === 1) {
      // The pinch is over: the finger left on the glass drags on, from where it is.
      const [rest] = [...pointers.values()];
      if (rest !== undefined) last = rest;
      dragging = true;
      pinch = undefined;
      if (press !== undefined) press.tap = false;
    } else if (pointers.size === 0) {
      press = undefined;
      dragging = false;
      pinch = undefined;
    }
  }

  target.addEventListener('pointerup', (event) => lift(event, false), listen);
  target.addEventListener('pointercancel', (event) => lift(event, true), listen);

  // A drag of the right button is a gesture: the browser's menu, which a right press opens (at the press on some
  // systems, at the release on others), would take the rest of the drag or come at its end.
  if (anyButton) target.addEventListener('contextmenu', (event) => event.preventDefault(), listen);

  target.addEventListener(
    'wheel',
    (event) => {
      // Sideways only: no zoom, and the page scrolls past the map.
      if (event.deltaY === 0) return;
      event.preventDefault();
      // The pinch is taken from Safari's own events: its wheel is not taken as well.
      if (safariPinch && event.ctrlKey) return;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? target.clientHeight || 800 : 1;
      const rate = event.ctrlKey ? PINCH_WHEEL_RATE : WHEEL_RATE;
      const factor = Math.min(WHEEL_MOST, Math.max(1 / WHEEL_MOST, Math.exp(-event.deltaY * unit * rate)));
      if (factor === 1 || !Number.isFinite(factor)) return;
      const at = local(event);
      handlers.onZoom(factor, at.x, at.y);
    },
    { signal: controller.signal, passive: false },
  );

  // Safari's pinch of a trackpad, which is no pointer: taken where no two pointers are down.
  target.addEventListener(
    'gesturestart',
    (event: SafariGesture) => {
      event.preventDefault();
      safariScale = 1;
      safariPinch = true;
    },
    listen,
  );
  target.addEventListener(
    'gestureend',
    (event: SafariGesture) => {
      event.preventDefault();
      safariPinch = false;
    },
    listen,
  );
  target.addEventListener(
    'gesturechange',
    (event: SafariGesture) => {
      event.preventDefault();
      const scale = event.scale;
      if (pointers.size >= 2 || typeof scale !== 'number' || !(scale > 0) || !(safariScale > 0)) return;
      const factor = scale / safariScale;
      safariScale = scale;
      const at = local({ clientX: event.clientX ?? 0, clientY: event.clientY ?? 0 });
      if (factor !== 1 && Number.isFinite(factor)) handlers.onZoom(factor, at.x, at.y);
    },
    listen,
  );

  return () => {
    controller.abort();
    pointers.clear();
    press = undefined;
    pinch = undefined;
  };
}
