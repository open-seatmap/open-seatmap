// The words over the venue: elements of the page in the view's own layer,
// which is hidden from a screen reader (the list says the same), placed at
// the point each names whenever a frame is drawn, over the whole venue; in
// the view from a seat, only the buyer's pins, and only while its eye is
// stepped back from the seat's own, where the seat's own chair is drawn.
//
//   yours     the host's word for the buyer's seat, 1.05 m over its floor;
//             of several that overlap, the most recently held one's; from
//             a seat, none on another level whose floor is above the eye,
//             which from under it, as from the stalls under a balcony, sees
//             the floor
//   tooltip   what the host says of the seat under a mouse, over it, or
//             under it near the picture's top edge
//   stage     the host's word for the stage, at the top of its proscenium,
//             else 2.5 m over its middle
//   caption   a place's caption, 0.8 m before its front row and 0.1 m over
//             its floor; a standing area's at its middle, with what is free;
//             at 40% while a band the place is not sold in is highlighted
//   row       a row's letter 0.4 m beyond each end, where its rows are
//             drawn 18 px apart or more
//
// Where two overlap, the one higher in that list is shown, and at most 60
// are. A label that would cross the picture's left or right edge is moved in
// to it, a pin's arrow (`--sp-arrow`, from its box's left) still on its
// point. A label that gives way keeps its place and its size, hidden, so that
// the host's style may fade it.

import { MathUtils, Vector3, type PerspectiveCamera } from './three';
import type { VenueWords } from '../picker/index';
import type { GeoSeat, GeoStage, VenueGeometry } from './geometry';
import { screenOf } from './picking';

/** The most labels shown at once; the least distance between rows on the screen at which their letters are, in CSS pixels. */
export const LABELS_MOST = 60;
export const ROW_LETTERS_PX = 18;
/** A caption's opacity while another band than its place's is highlighted. */
export const CAPTION_FAINT = 0.4;
/** The kinds of label, the first winning over the rest where two overlap. */
const RANKS = ['yours', 'tooltip', 'stage', 'caption', 'row'] as const;
export type LabelKind = (typeof RANKS)[number];
/** A label's box on the picture: left, top, right, bottom. */
type Box = [number, number, number, number];

/** A label to show: its key, its kind, its parts' words, the point of the picture it names, and its opacity (1 where none is given). */
export interface LabelSpot {
  key: string;
  kind: LabelKind;
  parts: readonly string[];
  x: number;
  y: number;
  alpha?: number;
}

/** Where a place's caption stands, and the level it is on. */
export interface Anchor {
  id: string;
  levelId: string;
  point: Vector3;
  area: boolean;
}

/** Where each place's and standing area's caption stands: before the place's front row, the one farthest along the way its rows face. */
export function captionAnchors(g: VenueGeometry): Anchor[] {
  const fronts = new Map<string, { score: number; anchor: Anchor }>();
  for (const tread of g.treads) {
    const k = (tread.path.length >> 2) * 2;
    const [fx, fz] = tread.facing;
    const [x, z] = [(tread.path[k] ?? 0) + fx * 0.8, (tread.path[k + 1] ?? 0) + fz * 0.8];
    const score = x * fx + z * fz;
    if (score > (fronts.get(tread.placeId)?.score ?? -Infinity)) fronts.set(tread.placeId, { score, anchor: { id: tread.placeId, levelId: tread.levelId, point: new Vector3(x, tread.top + 0.1, z), area: false } });
  }
  return [...[...fronts.values()].map((front) => front.anchor), ...g.areas.map((area) => ({ id: area.id, levelId: area.levelId, point: new Vector3(area.centroid[0], area.top, area.centroid[1]), area: true }))];
}

/** Where the stage's label stands: at the top of its proscenium, else 2.5 m over its middle. */
export function stagePoint(stage: GeoStage): Vector3 {
  const arch = stage.proscenium;
  return arch === null ? new Vector3(stage.focus[0], stage.top + 2.5, stage.focus[1]) : new Vector3((arch.line[0] + arch.line[2]) / 2, arch.top, (arch.line[1] + arch.line[3]) / 2);
}

/** What the view knows when it places its labels. */
export interface LabelScene {
  g: VenueGeometry;
  anchors: readonly Anchor[];
  seats: ReadonlyMap<string, GeoSeat>;
  words: VenueWords;
  camera: PerspectiveCamera;
  w: number;
  h: number;
  shown: (levelId: string) => boolean;
  held: ReadonlySet<string>;
  hover: string | null;
  stageLabel: string | undefined;
  /** The band highlighted (`PickerState.highlight`), and the band a place is sold in. */
  highlight: string | null;
  categoryOf: (placeId: string) => string | undefined;
  /** The seat whose view is stepped back from its own eye, where it is one: the pins alone, then. */
  back?: string | false;
}

/** The labels to show over the whole venue, or the pins alone stepped back from a seat, every one whose point is on the picture. */
export function labelSpots(s: LabelScene): LabelSpot[] {
  const spots: LabelSpot[] = [];
  const put = (key: string, kind: LabelKind, parts: readonly string[], point: Vector3, alpha = 1): void => {
    const at = screenOf(point, s.camera, s.w, s.h);
    if (at !== null && at.x >= 0 && at.x <= s.w && at.y >= 0 && at.y <= s.h) spots.push({ key, kind, parts: parts.filter((part) => part !== ''), x: at.x, y: at.y, alpha });
  };
  // Stepped back, a seat on another level whose floor is above the eye is seen from under that floor, which hides it: a
  // balcony's seat from the stalls under it. One on the seat's own level is not, as across an open bowl.
  const over = (seat: GeoSeat | undefined, up: number): Vector3 | null => (seat !== undefined && s.shown(seat.levelId) && (!s.back || s.seats.get(s.back)?.levelId === seat.levelId || seat.floor <= s.camera.position.y) ? new Vector3(seat.x, seat.floor + up, seat.z) : null);
  for (const id of [...s.held].reverse()) {
    const point = over(s.seats.get(id), 1.05);
    if (point !== null) put(`yours:${id}`, 'yours', [s.words.yours], point);
  }
  if (s.back) return spots;
  const hovered = s.hover === null ? null : over(s.seats.get(s.hover), 1.1);
  if (hovered !== null && s.hover !== null) put('tooltip', 'tooltip', [s.words.tooltip(s.hover)], hovered);
  const stage = s.g.stage;
  if (stage !== null && s.shown(stage.levelId)) put('stage', 'stage', [s.words.stage(s.stageLabel)], stagePoint(stage));
  for (const anchor of s.anchors) {
    const caption = s.shown(anchor.levelId) ? s.words.caption(anchor.id) : null;
    if (caption === null) continue;
    const alpha = s.highlight === null || s.categoryOf(anchor.id) === s.highlight ? 1 : CAPTION_FAINT;
    put(`caption:${anchor.id}`, 'caption', anchor.area ? [caption.title, caption.detail, caption.free] : [caption.title, caption.detail], anchor.point, alpha);
  }
  for (const tread of s.g.treads) {
    if (!s.shown(tread.levelId)) continue;
    const path = tread.path;
    const last = path.length - 2;
    for (const [end, seat] of [
      [0, 2],
      [last, last - 2],
    ] as const) {
      const [sx, sz] = [path[seat] ?? 0, path[seat + 1] ?? 0];
      const point = new Vector3(sx + ((path[end] ?? 0) - sx) * (2 / 3), tread.top, sz + ((path[end + 1] ?? 0) - sz) * (2 / 3));
      const here = screenOf(point, s.camera, s.w, s.h);
      const next = screenOf(point.clone().add(new Vector3(tread.facing[0], 0, tread.facing[1]).multiplyScalar(tread.front + tread.back)), s.camera, s.w, s.h);
      if (here !== null && next !== null && here.distanceTo(next) >= ROW_LETTERS_PX) put(`row:${tread.placeId}:${tread.rowId}:${end}`, 'row', [s.words.row(tread.rowId)], point);
    }
  }
  return spots;
}

/** The layer's labels: `draw` shows the spots of a frame in a picture `width` CSS pixels wide, the higher kinds first, and hides every other label. */
export function createLabels(layer: HTMLElement): { draw(spots: readonly LabelSpot[], width: number): void } {
  const made = new Map<string, { element: HTMLElement; text: string }>();
  const doc = layer.ownerDocument;
  return {
    draw(spots, width) {
      const ordered = [...spots].sort((a, b) => RANKS.indexOf(a.kind) - RANKS.indexOf(b.kind));
      const placed = ordered.map((spot) => {
        let label = made.get(spot.key);
        if (label === undefined) {
          label = { element: doc.createElement('div'), text: '' };
          label.element.className = `sp-venue-label sp-venue-label-${spot.kind}`;
          for (const [name, value] of [
            ['position', 'absolute'],
            ['left', '0'],
            ['top', '0'],
          ] as const)
            label.element.style.setProperty(name, value);
          layer.append(label.element);
          made.set(spot.key, label);
        }
        const text = spot.parts.join('\n');
        if (label.text !== text) {
          label.text = text;
          label.element.replaceChildren(
            ...spot.parts.map((part) => {
              const span = doc.createElement('span');
              span.textContent = part;
              return span;
            }),
          );
        }
        return { spot, element: label.element };
      });
      // Measured once all words are in, then placed: the buyer's seat and the tooltip over their point (under it where
      // the top edge is too near), the others about it, each moved in from an edge of the picture it would cross; each
      // shown where it meets none shown before it.
      const sized = placed.map(({ spot, element }) => ({ spot, element, w: element.offsetWidth, h: element.offsetHeight }));
      const kept: Box[] = [];
      const shown = new Set<HTMLElement>();
      for (const { spot, element, w, h } of sized) {
        const top = spot.kind === 'yours' || spot.kind === 'tooltip' ? (spot.y < h ? spot.y : spot.y - h) : spot.y - h / 2;
        const left = MathUtils.clamp(spot.x - w / 2, 0, width - w);
        const box: Box = [left, top, left + w, top + h];
        if (kept.length < LABELS_MOST && kept.every((other) => other[2] <= box[0] || other[0] >= box[2] || other[3] <= box[1] || other[1] >= box[3])) {
          kept.push(box);
          shown.add(element);
        }
        element.style.setProperty('transform', `translate(${left}px, ${top}px)`);
        element.style.setProperty('--sp-arrow', `${spot.x - left}px`);
        if ((spot.alpha ?? 1) < 1) element.style.setProperty('opacity', String(spot.alpha));
        else element.style.removeProperty('opacity');
      }
      for (const { element } of made.values()) element.style.setProperty('visibility', shown.has(element) ? 'visible' : 'hidden');
    },
  };
}
