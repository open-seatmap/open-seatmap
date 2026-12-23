// The chair: its parts in three levels of detail, and how it fits a chart.

import { BoxGeometry, CylinderGeometry, Matrix4, PlaneGeometry, Vector3, type BufferGeometry } from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { describe, expect, it, vi } from 'vitest';
import { CHAIR_TOP, chairFit, chairLod, chairParts, joined, merged, triangles, type Lod } from './chair';
import { behind, built, named, sample, seatOf, show } from './scene-rig.test';

/** The triangles of a chair at a level of detail, every part of it summed, the right armrest of a row's end included. */
function trianglesAt(lod: Lod): number {
  const parts = chairParts(lod);
  const sum = triangles(parts.upholstery) + triangles(parts.frame) + triangles(parts.arm);
  for (const part of [parts.upholstery, parts.frame, parts.arm]) part?.dispose();
  return sum;
}

describe('the chair', () => {
  it('LOD0 has at most 1,200 triangles, LOD1 at most 120, LOD2 exactly 4', () => {
    expect(trianglesAt(0)).toBeLessThanOrEqual(1200);
    expect(trianglesAt(1)).toBeLessThanOrEqual(120);
    expect(trianglesAt(2)).toBe(4);
    // LOD0 is rounded, so it is more than boxes; LOD2 is the seat and the back alone, with no frame.
    expect(trianglesAt(0)).toBeGreaterThan(trianglesAt(1));
    const far = chairParts(2);
    expect([far.frame, far.arm]).toEqual([null, null]);
    // The seat pan's top at 0.46 m, 0.48 m wide; the back reaching about 0.98 m; the shell no higher than CHAIR_TOP.
    const near = chairParts(0);
    near.upholstery.computeBoundingBox();
    near.frame?.computeBoundingBox();
    const seat = near.upholstery.boundingBox;
    expect(seat?.max.x).toBeCloseTo(0.24, 3);
    expect(seat?.min.x).toBeCloseTo(-0.24, 3);
    expect(seat?.max.y).toBeGreaterThan(0.97);
    expect(seat?.max.y).toBeLessThan(1.0);
    expect(near.frame?.boundingBox?.max.y).toBeLessThanOrEqual(CHAIR_TOP);
    for (const part of [near.upholstery, near.frame, near.arm, far.upholstery]) part?.dispose();
  });

  it('a chair narrows to min(0.50, spacing − 0.02) under 0.52 m and seats closer than 0.35 m use LOD1', () => {
    expect(chairFit(0.6, 0.9).width).toBe(0.5);
    expect(chairFit(0.52, 0.9).width).toBe(0.5);
    expect(chairFit(0.51, 0.9).width).toBeCloseTo(0.49, 12);
    expect(chairFit(0.45, 0.9).width).toBeCloseTo(0.43, 12);
    expect(chairFit(0.3, 0.9).width).toBeCloseTo(0.28, 12);
    // Its depth: min(1, (row spacing − 0.25) / 0.55).
    expect(chairFit(0.6, 0.8).depth).toBe(1);
    expect(chairFit(0.6, 0.6).depth).toBeCloseTo(0.35 / 0.55, 12);
    // LOD0 within 14 m on the full tier and 8 m on the lite; LOD1 to 40 m and 25 m; LOD2 beyond.
    expect([5, 14, 15, 40, 41].map((distance) => chairLod(distance, 'full', 0.5))).toEqual([0, 0, 1, 1, 2]);
    expect([5, 8, 9, 25, 26].map((distance) => chairLod(distance, 'lite', 0.5))).toEqual([0, 0, 1, 1, 2]);
    expect(chairLod(5, 'full', 0.34)).toBe(1);
    expect(chairLod(5, 'full', 0.35)).toBe(0);
    expect(chairLod(50, 'full', 0.34)).toBe(2);

    // In the scene: theatre-50 drawn at 0.3 m between seats. Every chair near the camera is LOD1, 0.28 m wide.
    const chart = sample('theatre-50');
    for (const level of chart.levels) for (const section of level.sections ?? []) for (const row of section.rows) for (const seat of row.seats) seat.x = 100 + (seat.x - 100) * 0.6;
    const r = built(chart);
    show(r);
    r.scene.rebucket(behind(seatOf(r.geometry, 'S1-B-3'), 3));
    expect(named(r.scene.scene, 'chairs:main:0').reduce((sum, mesh) => sum + mesh.count, 0)).toBe(0);
    const near = named(r.scene.scene, 'chairs:main:1');
    expect(near.reduce((sum, mesh) => sum + mesh.count, 0)).toBeGreaterThan(0);
    const matrix = new Matrix4();
    const scale = new Vector3();
    for (const mesh of near) {
      for (let index = 0; index < mesh.count; index += 1) {
        mesh.getMatrixAt(index, matrix);
        scale.setFromMatrixScale(matrix);
        expect(scale.x * 0.5).toBeCloseTo(0.28, 5);
      }
    }
    r.scene.dispose();
  });
});

describe('parts joined into one geometry', () => {
  it('joined a few parts a step makes the geometry merged makes, and frees each part once it is in', () => {
    // Indexed parts of two kinds and two that are not indexed, each the same twice over: one set merged, one joined.
    const made = (): BufferGeometry[] => [
      new CylinderGeometry(0.6, 0.6, 0.04, 28).translate(1, 0.72, 2),
      new RoundedBoxGeometry(1.2, 0.04, 0.8, 2, 0.02).translate(-1, 0.72, 0),
      new BoxGeometry(0.3, 0.2, 0.1).toNonIndexed(),
      new CylinderGeometry(0.05, 0.08, 0.7, 12).translate(1, 0.35, 2),
      new PlaneGeometry(2, 1).toNonIndexed(),
    ];
    const whole = merged(made());
    const parts = made();
    const freed = parts.map((part) => vi.spyOn(part, 'dispose'));
    const steps = joined(parts, 2);
    const between: number[] = [];
    for (;;) {
      const step = steps.next();
      if (step.done === true) {
        expect(step.value.index).toBeNull();
        expect(Object.keys(step.value.attributes)).toEqual(['position', 'normal', 'uv']);
        for (const name of Object.keys(whole.attributes)) expect(Array.from(step.value.getAttribute(name).array), name).toEqual(Array.from(whole.getAttribute(name).array));
        step.value.dispose();
        break;
      }
      between.push(freed.filter((spy) => spy.mock.calls.length > 0).length);
    }
    // Two parts joined between two steps, the last one after the last step; each part freed once.
    expect(between).toEqual([2, 4]);
    for (const spy of freed) expect(spy).toHaveBeenCalledTimes(1);
    whole.dispose();
  });
});
