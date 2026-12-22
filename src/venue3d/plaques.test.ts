// The plaques: the map's own marks over the seats in 3D, from one atlas, so
// that a seat's state is never told by its colour alone.

import { Points, Vector3, type BufferAttribute } from 'three';
import { describe, expect, it } from 'vitest';
import { CHAIR_TOP } from './chair';
import { PLAQUE, plaqueSize } from './plaques';
import { behind, built, sample, seatOf, show, type Built } from './scene-rig.test';

/** The plaques drawn now: where each stands, its cell of the atlas and its size in pixels. */
function plaques(r: Built): { at: Vector3; cell: number; size: number }[] {
  const points = r.scene.scene.getObjectByName('plaques');
  if (!(points instanceof Points)) throw new Error('no plaques');
  const position = points.geometry.getAttribute('position') as BufferAttribute;
  const cell = points.geometry.getAttribute('cell') as BufferAttribute;
  const size = points.geometry.getAttribute('size') as BufferAttribute;
  const drawn: { at: Vector3; cell: number; size: number }[] = [];
  if (!points.visible) return drawn;
  for (let index = 0; index < points.geometry.drawRange.count && index < position.count; index += 1) {
    drawn.push({ at: new Vector3().fromBufferAttribute(position, index), cell: cell.getX(index), size: size.getX(index) });
  }
  return drawn;
}

/** The plaques over a seat: those within a quarter of a metre of it across the floor. */
const over = (r: Built, id: string): { at: Vector3; cell: number; size: number }[] => {
  const seat = seatOf(r.geometry, id);
  return plaques(r).filter((plaque) => Math.hypot(plaque.at.x - seat.x, plaque.at.z - seat.z) < 0.25);
};

describe('the plaques', () => {
  it('a taken seat carries the taken plaque; plaques hide in the seat view and under a 10 px pitch', () => {
    const r = built(sample('theatre-50'), { taken: { S1: ['S1-B-1'] } });
    show(r);
    const taken = seatOf(r.geometry, 'S1-B-1');
    r.scene.rebucket(behind(taken, 6));
    const [plaque, ...more] = over(r, 'S1-B-1');
    expect(more).toEqual([]);
    expect(plaque?.cell).toBe(PLAQUE.taken);
    // Above the top of the chair's back, its size within 10 to 18 px; drawn with the map's own marks.
    expect(plaque?.at.y).toBeGreaterThan(taken.floor + CHAIR_TOP + 0.06);
    expect(plaque?.size).toBeGreaterThanOrEqual(10);
    expect(plaque?.size).toBeLessThanOrEqual(18);
    expect(r.painted()).toBeGreaterThan(8);
    // A free seat has none; a wheelchair space and a companion seat have their flag's.
    expect(over(r, 'S1-B-5')).toEqual([]);
    expect(over(r, 'S1-A-1').map((one) => one.cell)).toEqual([PLAQUE.wheelchair]);
    expect(over(r, 'S1-A-2').map((one) => one.cell)).toEqual([PLAQUE.companion]);

    // The buyer's seat, one on its way in and one on its way out carry their marks.
    const state = { ...r.state, pending: { add: ['S1-B-4'], remove: ['S1-B-6'] } };
    show(r, ['S1-B-6', 'S1-B-7'], state);
    expect(over(r, 'S1-B-4').map((one) => one.cell)).toEqual([PLAQUE.pending]);
    expect(over(r, 'S1-B-6').map((one) => one.cell)).toEqual([PLAQUE.releasing]);
    expect(over(r, 'S1-B-7').map((one) => one.cell)).toEqual([PLAQUE.yours]);

    // In the view from a seat, none.
    r.scene.setView('seat', 'S1-C-3', new Set(['main']));
    r.scene.rebucket(behind(seatOf(r.geometry, 'S1-C-3'), 1));
    expect(plaques(r)).toEqual([]);
    // Back in the overview, from far enough that seats are under 10 px apart on the screen, none; at 12 px, 10 px ones.
    r.scene.setView('overview', null, new Set(['main']));
    r.scene.rebucket(behind(taken, 300));
    expect(plaques(r)).toEqual([]);
    const focal = 600 / 2 / Math.tan((15 * Math.PI) / 180);
    r.scene.rebucket(behind(taken, (taken.spacing * focal) / 12));
    expect(over(r, 'S1-B-1').map((one) => [one.cell, Math.round(one.size)])).toEqual([[PLAQUE.taken, 10]]);
    r.scene.dispose();
  });

  it('a plaque is 0.45 of the pitch on the screen, from 10 to 18 px, and none under a 10 px pitch', () => {
    expect([9.99, 10, 20, 30, 40, 100].map(plaqueSize)).toEqual([0, 10, 10, 13.5, 18, 18]);
  });

  it("a plaque is drawn in the device's pixels: at a pixel ratio of 2, twice its size in CSS pixels", () => {
    for (const ratio of [1, 2]) {
      const r = built(sample('theatre-50'), { pixelRatio: ratio, taken: { S1: ['S1-B-1'] } });
      show(r);
      const taken = seatOf(r.geometry, 'S1-B-1');
      const focal = 600 / 2 / Math.tan((15 * Math.PI) / 180);
      // A pitch of 12 CSS pixels, then of 30, then of 60: plaques of 10, 13.5 and 18 CSS pixels.
      const sizes = [12, 30, 60].map((pitch) => {
        r.scene.rebucket(behind(taken, (taken.spacing * focal) / pitch));
        return over(r, 'S1-B-1').map((one) => Math.round(one.size * 10) / 10);
      });
      expect(sizes, String(ratio)).toEqual([[10 * ratio], [13.5 * ratio], [18 * ratio]]);
      r.scene.dispose();
    }
  });

  it('two plaques on one seat stand side by side from a 24 px pitch; below it, the state wins', () => {
    const r = built(sample('theatre-50'), { taken: { S1: ['S1-A-2'] } });
    show(r);
    const companion = seatOf(r.geometry, 'S1-A-2');
    r.scene.rebucket(behind(companion, 5));
    const both = over(r, 'S1-A-2');
    expect(both.map((one) => one.cell).sort()).toEqual([PLAQUE.taken, PLAQUE.companion].sort());
    expect(both[0]?.at.distanceTo(both[1]?.at ?? new Vector3())).toBeGreaterThan(0.01);
    const focal = 600 / 2 / Math.tan((15 * Math.PI) / 180);
    r.scene.rebucket(behind(companion, (companion.spacing * focal) / 20));
    expect(over(r, 'S1-A-2').map((one) => one.cell)).toEqual([PLAQUE.taken]);
    r.scene.dispose();
  });
});
