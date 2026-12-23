// @vitest-environment jsdom
// The gestures of the drawn map, on an element of a document: a drag, a
// pinch, a wheel and a tap, as the pointer events of a browser bring them,
// and the arithmetic of a zoom about a point.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGestures, zoomAbout, type GestureHandlers } from './gestures';
import type { Viewport } from './viewport';

type Heard = { kind: 'pan'; dx: number; dy: number } | { kind: 'zoom'; factor: number; cx: number; cy: number } | { kind: 'tap'; x: number; y: number };

const ended: (() => void)[] = [];

afterEach(() => {
  for (const end of ended.splice(0)) end();
  document.body.replaceChildren();
  vi.useRealTimers();
});

/** An element with the gestures on it, its box `left` and `top` from the page's corner, and what its handlers heard. */
function rig(left = 0, top = 0): { target: HTMLElement; heard: Heard[]; end: () => void } {
  const target = document.createElement('div');
  document.body.append(target);
  target.getBoundingClientRect = () => ({ left, top, right: left + 400, bottom: top + 300, width: 400, height: 300, x: left, y: top, toJSON: () => ({}) });
  const heard: Heard[] = [];
  const handlers: GestureHandlers = {
    onPan: (dx, dy) => heard.push({ kind: 'pan', dx, dy }),
    onZoom: (factor, cx, cy) => heard.push({ kind: 'zoom', factor, cx, cy }),
    onTap: (x, y) => heard.push({ kind: 'tap', x, y }),
  };
  const end = createGestures(target, handlers);
  ended.push(end);
  return { target, heard, end };
}

function pointer(target: HTMLElement, type: string, id: number, clientX: number, clientY: number, more: Partial<PointerEventInit> = {}): PointerEvent {
  const event = new PointerEvent(type, { pointerId: id, pointerType: 'touch', isPrimary: id === 1, button: 0, buttons: 1, clientX, clientY, bubbles: true, cancelable: true, ...more });
  target.dispatchEvent(event);
  return event;
}

const pans = (heard: Heard[]) => heard.filter((entry): entry is Extract<Heard, { kind: 'pan' }> => entry.kind === 'pan');
const zooms = (heard: Heard[]) => heard.filter((entry): entry is Extract<Heard, { kind: 'zoom' }> => entry.kind === 'zoom');
const taps = (heard: Heard[]) => heard.filter((entry): entry is Extract<Heard, { kind: 'tap' }> => entry.kind === 'tap');

describe('zoomAbout', () => {
  it('a step outward never raises the scale, and a step inward from below the least is a step, not a jump to it', () => {
    const below: Viewport = { x: 0, y: 0, scale: 1, width: 400, height: 300 };
    const limits = { min: 2, max: 10 };
    expect(zoomAbout(below, 0.5, 200, 150, limits).scale).toBe(1);
    expect(zoomAbout(below, 1.5, 200, 150, limits).scale).toBe(1.5);
    // At or above the least, the least holds as before.
    expect(zoomAbout({ ...below, scale: 4 }, 0.25, 200, 150, limits).scale).toBe(2);
    expect(zoomAbout({ ...below, scale: 2 }, 0.5, 200, 150, limits).scale).toBe(2);
  });

  it('zoomAbout keeps the point under the pointer', () => {
    const before: Viewport = { x: 100, y: 50, scale: 2, width: 400, height: 300 };
    const after = zoomAbout(before, 1.5, 120, 80, { min: 0.5, max: 10 });
    // Under (120, 80) is the chart's (160, 90), before the zoom and after it.
    expect(Math.abs(after.scale - 3)).toBeLessThan(1e-9);
    expect(Math.abs(after.x - 120)).toBeLessThan(1e-9);
    expect(Math.abs(after.y - 63.333333333333336)).toBeLessThan(1e-9);
    expect(Math.abs(before.x + 120 / before.scale - 160)).toBeLessThan(1e-9);
    expect(Math.abs(after.x + 120 / after.scale - 160)).toBeLessThan(1e-9);
    expect(Math.abs(after.y + 80 / after.scale - 90)).toBeLessThan(1e-9);
    expect([after.width, after.height]).toEqual([400, 300]);
    // A zoom out about another point keeps that one.
    const out = zoomAbout(before, 0.25, 0, 300, { min: 0.1, max: 10 });
    expect(Math.abs(out.scale - 0.5)).toBeLessThan(1e-9);
    expect(Math.abs(out.x - 100)).toBeLessThan(1e-9);
    expect(Math.abs(out.y + 300 / out.scale - 200)).toBeLessThan(1e-9);
  });

  it('zoomAbout clamps at both limits', () => {
    const before: Viewport = { x: 0, y: 0, scale: 2, width: 400, height: 300 };
    const limits = { min: 1, max: 8 };
    const inward = zoomAbout(before, 100, 200, 150, limits);
    expect(inward.scale).toBe(8);
    // The point under the pointer, the chart's (100, 75), stays under it at the limit.
    expect(Math.abs(inward.x + 200 / 8 - 100)).toBeLessThan(1e-9);
    expect(Math.abs(inward.y + 150 / 8 - 75)).toBeLessThan(1e-9);
    const outward = zoomAbout(before, 0.01, 200, 150, limits);
    expect(outward.scale).toBe(1);
    expect(Math.abs(outward.x + 200 - 100)).toBeLessThan(1e-9);
    expect(Math.abs(outward.y + 150 - 75)).toBeLessThan(1e-9);
    // At a limit, a zoom further that way moves nothing.
    const again = zoomAbout(inward, 2, 10, 10, limits);
    expect(again.scale).toBe(8);
    expect(Math.abs(again.x - inward.x)).toBeLessThan(1e-9);
    expect(Math.abs(again.y - inward.y)).toBeLessThan(1e-9);
    // A factor that is no number above zero changes nothing.
    for (const factor of [0, -2, Number.NaN, Number.POSITIVE_INFINITY]) expect(zoomAbout(before, factor, 1, 1, limits)).toEqual(before);
  });
});

describe('createGestures', () => {
  it('one pointer moved 30 px is a pan of 30', () => {
    const { target, heard } = rig();
    pointer(target, 'pointerdown', 1, 10, 10);
    pointer(target, 'pointermove', 1, 13, 10);
    pointer(target, 'pointermove', 1, 25, 10);
    pointer(target, 'pointermove', 1, 40, 10);
    pointer(target, 'pointerup', 1, 40, 10);
    const moved = pans(heard);
    expect(moved.length).toBeGreaterThan(0);
    expect(moved.reduce((sum, pan) => sum + pan.dx, 0)).toBe(30);
    expect(moved.reduce((sum, pan) => sum + pan.dy, 0)).toBe(0);
    expect(zooms(heard)).toEqual([]);
    expect(taps(heard)).toEqual([]);
    // Down and to the left, with a mouse: the same.
    heard.length = 0;
    pointer(target, 'pointerdown', 7, 100, 100, { pointerType: 'mouse' });
    pointer(target, 'pointermove', 7, 82, 124, { pointerType: 'mouse' });
    pointer(target, 'pointerup', 7, 82, 124, { pointerType: 'mouse' });
    expect(pans(heard).reduce((sum, pan) => sum + pan.dx, 0)).toBe(-18);
    expect(pans(heard).reduce((sum, pan) => sum + pan.dy, 0)).toBe(24);
    // A button of a mouse that is not the main one moves nothing.
    heard.length = 0;
    pointer(target, 'pointerdown', 7, 100, 100, { pointerType: 'mouse', button: 2, buttons: 2 });
    pointer(target, 'pointermove', 7, 160, 100, { pointerType: 'mouse', buttons: 2 });
    pointer(target, 'pointerup', 7, 160, 100, { pointerType: 'mouse', button: 2 });
    expect(heard).toEqual([]);
  });

  it('two pointers moving apart from 100 to 200 px is a zoom of 2 about their midpoint', () => {
    const { target, heard } = rig();
    pointer(target, 'pointerdown', 1, 100, 100);
    pointer(target, 'pointerdown', 2, 200, 100);
    pointer(target, 'pointermove', 1, 75, 100);
    pointer(target, 'pointermove', 2, 225, 100);
    pointer(target, 'pointermove', 1, 50, 100);
    pointer(target, 'pointermove', 2, 250, 100);
    pointer(target, 'pointerup', 1, 50, 100);
    pointer(target, 'pointerup', 2, 250, 100);
    const zoomed = zooms(heard);
    expect(Math.abs(zoomed.reduce((product, zoom) => product * zoom.factor, 1) - 2)).toBeLessThan(1e-9);
    expect(zoomed[zoomed.length - 1]).toMatchObject({ cx: 150, cy: 100 });
    expect(taps(heard)).toEqual([]);
    // Played on a viewport, the chart's point under the midpoint at the start is under it at the end, at twice the scale.
    let viewport: Viewport = { x: 0, y: 0, scale: 1, width: 400, height: 300 };
    for (const entry of heard) {
      if (entry.kind === 'pan') viewport = { ...viewport, x: viewport.x - entry.dx / viewport.scale, y: viewport.y - entry.dy / viewport.scale };
      if (entry.kind === 'zoom') viewport = zoomAbout(viewport, entry.factor, entry.cx, entry.cy, { min: 0.01, max: 100 });
    }
    expect(Math.abs(viewport.scale - 2)).toBeLessThan(1e-9);
    expect(Math.abs(viewport.x + 150 / viewport.scale - 150)).toBeLessThan(1e-9);
    expect(Math.abs(viewport.y + 100 / viewport.scale - 100)).toBeLessThan(1e-9);
    // One finger left on the glass pans on, and the pinch ends no tap.
    heard.length = 0;
    pointer(target, 'pointerdown', 3, 100, 100);
    pointer(target, 'pointerdown', 4, 200, 100);
    pointer(target, 'pointerup', 4, 200, 100);
    pointer(target, 'pointermove', 3, 120, 110);
    pointer(target, 'pointerup', 3, 120, 110);
    expect(pans(heard).reduce((sum, pan) => sum + pan.dx, 0)).toBe(20);
    expect(taps(heard)).toEqual([]);
  });

  it('a press of 5 px and 100 ms is a tap, of 12 px is not', () => {
    vi.useFakeTimers({ now: 1_000 });
    const { target, heard } = rig(10, 20);
    pointer(target, 'pointerdown', 1, 60, 70);
    vi.advanceTimersByTime(60);
    pointer(target, 'pointermove', 1, 65, 70);
    vi.advanceTimersByTime(40);
    pointer(target, 'pointerup', 1, 65, 70);
    // Where the press was, from the element's own corner, and no pan.
    expect(heard).toEqual([{ kind: 'tap', x: 50, y: 50 }]);
    heard.length = 0;
    pointer(target, 'pointerdown', 1, 60, 70);
    pointer(target, 'pointermove', 1, 72, 70);
    pointer(target, 'pointerup', 1, 72, 70);
    expect(taps(heard)).toEqual([]);
    expect(pans(heard).reduce((sum, pan) => sum + pan.dx, 0)).toBe(12);
    // Five pixels that last 300 ms are not a tap either, and a press the browser cancels is none.
    heard.length = 0;
    pointer(target, 'pointerdown', 1, 60, 70);
    vi.advanceTimersByTime(300);
    pointer(target, 'pointerup', 1, 63, 74);
    pointer(target, 'pointerdown', 1, 60, 70);
    pointer(target, 'pointercancel', 1, 60, 70);
    expect(heard).toEqual([]);
  });

  it('a wheel event zooms about its position', () => {
    const { target, heard } = rig(10, 20);
    const wheel = (init: WheelEventInit): WheelEvent => {
      const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, ...init });
      target.dispatchEvent(event);
      return event;
    };
    const inward = wheel({ deltaY: -100, clientX: 110, clientY: 70 });
    expect(inward.defaultPrevented).toBe(true);
    const outward = wheel({ deltaY: 100, clientX: 110, clientY: 70 });
    const [zoomIn, zoomOut] = zooms(heard);
    expect(zoomIn).toMatchObject({ cx: 100, cy: 50 });
    expect(zoomIn?.factor).toBeGreaterThan(1);
    expect(zoomOut?.factor).toBeLessThan(1);
    expect(Math.abs((zoomIn?.factor ?? 0) * (zoomOut?.factor ?? 0) - 1)).toBeLessThan(1e-9);
    expect(outward.defaultPrevented).toBe(true);
    // A wheel that counts in lines zooms in too.
    heard.length = 0;
    wheel({ deltaY: -3, deltaMode: 1, clientX: 30, clientY: 40 });
    expect(zooms(heard)[0]?.factor).toBeGreaterThan(1);
    expect(zooms(heard)[0]).toMatchObject({ cx: 20, cy: 20 });
  });

  it('two fingers put down and lifted without moving are no tap, whichever is lifted first', () => {
    vi.useFakeTimers({ now: 1_000 });
    const { target, heard } = rig();
    for (const order of [
      [2, 1],
      [1, 2],
    ]) {
      pointer(target, 'pointerdown', 1, 100, 100);
      pointer(target, 'pointerdown', 2, 160, 100);
      vi.advanceTimersByTime(50);
      for (const id of order) pointer(target, 'pointerup', id, id === 1 ? 100 : 160, 100);
    }
    expect(heard).toEqual([]);
  });

  it('a wheel that turns no way the map zooms is left to the page, and while a pinch of Safari runs its wheel is not taken twice', () => {
    const { target, heard } = rig();
    const wheel = (init: WheelEventInit): WheelEvent => {
      const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: 50, clientY: 50, ...init });
      target.dispatchEvent(event);
      return event;
    };
    // Sideways: the page scrolls past the map.
    const sideways = wheel({ deltaX: 120, deltaY: 0 });
    expect(sideways.defaultPrevented).toBe(false);
    expect(heard).toEqual([]);
    // Safari's pinch is driving the zoom: the wheel of the same pinch is kept from the page and not taken again.
    const gesture = (type: string, scale: number): void => {
      const event = new Event(type, { bubbles: true, cancelable: true }) as Event & { scale: number; clientX: number; clientY: number };
      Object.assign(event, { scale, clientX: 50, clientY: 50 });
      target.dispatchEvent(event);
    };
    gesture('gesturestart', 1);
    gesture('gesturechange', 1.5);
    const during = wheel({ deltaY: -10, ctrlKey: true });
    expect(during.defaultPrevented).toBe(true);
    expect(zooms(heard).map((zoom) => zoom.factor)).toEqual([1.5]);
    gesture('gestureend', 1.5);
    wheel({ deltaY: -10, ctrlKey: true });
    expect(zooms(heard)).toHaveLength(2);
  });

  it('onTap carries the pointer type, and onPan the button, the shift key and the number of pointers', () => {
    vi.useFakeTimers({ now: 1_000 });
    const target = document.createElement('div');
    document.body.append(target);
    target.getBoundingClientRect = () => ({ left: 0, top: 0, right: 400, bottom: 300, width: 400, height: 300, x: 0, y: 0, toJSON: () => ({}) });
    const tapped: [number, number, string][] = [];
    const panned: { button: number; shiftKey: boolean; pointers: number }[] = [];
    ended.push(
      createGestures(target, {
        onPan: (_dx, _dy, info) => panned.push(info),
        onZoom: () => undefined,
        onTap: (x, y, pointerType) => tapped.push([x, y, pointerType]),
      }),
    );
    for (const pointerType of ['mouse', 'touch', 'pen']) {
      pointer(target, 'pointerdown', 1, 40, 50, { pointerType });
      pointer(target, 'pointerup', 1, 40, 50, { pointerType });
    }
    expect(tapped).toEqual([
      [40, 50, 'mouse'],
      [40, 50, 'touch'],
      [40, 50, 'pen'],
    ]);
    // A drag of a mouse, the shift key held from its second move; and of a pen held by its barrel button.
    pointer(target, 'pointerdown', 7, 100, 100, { pointerType: 'mouse' });
    pointer(target, 'pointermove', 7, 120, 100, { pointerType: 'mouse' });
    pointer(target, 'pointermove', 7, 140, 100, { pointerType: 'mouse', shiftKey: true });
    pointer(target, 'pointerup', 7, 140, 100, { pointerType: 'mouse' });
    expect(panned).toEqual([
      { button: 0, shiftKey: false, pointers: 1 },
      { button: 0, shiftKey: true, pointers: 1 },
    ]);
    panned.length = 0;
    pointer(target, 'pointerdown', 3, 100, 100, { pointerType: 'pen', button: 2, buttons: 2 });
    pointer(target, 'pointermove', 3, 100, 130, { pointerType: 'pen', button: -1, buttons: 2 });
    pointer(target, 'pointerup', 3, 100, 130, { pointerType: 'pen', button: 2, buttons: 0 });
    expect(panned).toEqual([{ button: 2, shiftKey: false, pointers: 1 }]);
    // Two fingers: the pinch's moves pan with two pointers; the finger left on the glass pans on with one.
    panned.length = 0;
    pointer(target, 'pointerdown', 1, 100, 100);
    pointer(target, 'pointerdown', 2, 200, 100);
    pointer(target, 'pointermove', 1, 110, 110);
    pointer(target, 'pointerup', 2, 200, 100);
    pointer(target, 'pointermove', 1, 130, 110);
    pointer(target, 'pointerup', 1, 130, 110);
    expect(panned).toEqual([
      { button: 0, shiftKey: false, pointers: 2 },
      { button: 0, shiftKey: false, pointers: 1 },
    ]);
    // No tap came of any of them.
    expect(tapped).toHaveLength(3);
  });

  it("with buttons: 'any', a drag of a mouse's other button pans with that button and a press of one is never a tap; without it, neither moves anything", () => {
    vi.useFakeTimers({ now: 1_000 });
    const made = (options?: Parameters<typeof createGestures>[2]): { target: HTMLElement; tapped: string[]; panned: { dx: number; button: number }[] } => {
      const target = document.createElement('div');
      document.body.append(target);
      target.getBoundingClientRect = () => ({ left: 0, top: 0, right: 400, bottom: 300, width: 400, height: 300, x: 0, y: 0, toJSON: () => ({}) });
      const tapped: string[] = [];
      const panned: { dx: number; button: number }[] = [];
      const handlers: GestureHandlers = { onPan: (dx, _dy, info) => panned.push({ dx, button: info.button }), onZoom: () => undefined, onTap: (_x, _y, pointerType) => tapped.push(pointerType) };
      ended.push(options === undefined ? createGestures(target, handlers) : createGestures(target, handlers, options));
      return { target, tapped, panned };
    };
    const press = (target: HTMLElement, button: number, to: number): void => {
      pointer(target, 'pointerdown', 7, 100, 100, { pointerType: 'mouse', button, buttons: 1 << button });
      if (to !== 100) pointer(target, 'pointermove', 7, to, 100, { pointerType: 'mouse', button: -1, buttons: 1 << button });
      pointer(target, 'pointerup', 7, to, 100, { pointerType: 'mouse', button, buttons: 0 });
    };
    const any = made({ buttons: 'any' });
    // A drag of the right button, then of the middle one: each pans, with its button.
    press(any.target, 2, 130);
    press(any.target, 1, 90);
    expect(any.panned).toEqual([
      { dx: 30, button: 2 },
      { dx: -10, button: 1 },
    ]);
    // A click of the right button is no tap; one of the main button still is.
    press(any.target, 2, 100);
    expect(any.tapped).toEqual([]);
    press(any.target, 0, 100);
    expect(any.tapped).toEqual(['mouse']);
    // Without the option, and with `buttons: 'main'`, the other buttons are no gesture.
    for (const plain of [made(), made({ buttons: 'main' })]) {
      press(plain.target, 2, 130);
      press(plain.target, 2, 100);
      press(plain.target, 1, 90);
      expect(plain.panned).toEqual([]);
      expect(plain.tapped).toEqual([]);
    }
  });

  it("with buttons: 'any', the browser's menu does not open on the element, so that it takes no drag of the right button; without it, and after the end, it opens as before", () => {
    const made = (options?: Parameters<typeof createGestures>[2]): { target: HTMLElement; end: () => void } => {
      const target = document.createElement('div');
      document.body.append(target);
      const handlers: GestureHandlers = { onPan: () => undefined, onZoom: () => undefined, onTap: () => undefined };
      const end = options === undefined ? createGestures(target, handlers) : createGestures(target, handlers, options);
      ended.push(end);
      return { target, end };
    };
    /** Whether the menu's event, as a right press brings it, had its default action taken away. */
    const menuPrevented = (target: HTMLElement): boolean => {
      const event = new MouseEvent('contextmenu', { button: 2, buttons: 2, clientX: 100, clientY: 100, bubbles: true, cancelable: true });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const any = made({ buttons: 'any' });
    expect(menuPrevented(any.target)).toBe(true);
    // Without the option, and with `buttons: 'main'`, the menu is the browser's, as for the map and the editor.
    expect(menuPrevented(made().target)).toBe(false);
    expect(menuPrevented(made({ buttons: 'main' }).target)).toBe(false);
    // After its end, the element's menu is the browser's again.
    any.end();
    expect(menuPrevented(any.target)).toBe(false);
  });

  it('after its end the element answers no gesture', () => {
    const { target, heard, end } = rig();
    end();
    pointer(target, 'pointerdown', 1, 10, 10);
    pointer(target, 'pointermove', 1, 60, 10);
    pointer(target, 'pointerup', 1, 60, 10);
    target.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true }));
    expect(heard).toEqual([]);
  });
});
