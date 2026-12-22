// The lights: the house, the stage, and the follow spot on the buyer's seat.

import { Box3, Color, HemisphereLight, Points, PointsMaterial, SpotLight, Vector3, type DirectionalLight, type Material } from 'three';
import { describe, expect, it } from 'vitest';
import { CHAIR_TOP } from './chair';
import { behind, built, expectColour, named, sample, seatOf, show, type Built } from './scene-rig.test';

/** The share of the house lights the chairs' glow is drawn with: the uniform the upholstery hands its shader. */
function chairsShare(r: Built): number {
  const material = named(r.scene.scene, 'chairs:')[0]?.material as Material | undefined;
  if (material === undefined) throw new Error('no chairs');
  const shader = { uniforms: {} as Record<string, { value: unknown }>, vertexShader: '', fragmentShader: '' };
  material.onBeforeCompile(shader as unknown as Parameters<Material['onBeforeCompile']>[0], r.renderer);
  return shader.uniforms.venueHouse?.value as number;
}

/** The opacity of the points named so: the sconces or their glows. */
function opacityOf(r: Built, name: 'sconces' | 'glows'): number {
  const points = r.scene.scene.getObjectByName(name);
  if (!(points instanceof Points)) throw new Error(`no ${name}`);
  return (points.material as PointsMaterial).opacity;
}

describe('the lights', () => {
  it('the follow spot is 0 with nothing held and aims at the most recently held seat', () => {
    const r = built(sample('theatre-50'));
    const follow = r.scene.scene.getObjectByName('follow');
    if (!(follow instanceof SpotLight)) throw new Error('no follow spot');
    expect(follow.intensity).toBe(0);
    show(r);
    expect(follow.intensity).toBe(0);
    expect(follow.angle).toBeCloseTo((6 * Math.PI) / 180, 12);
    expect(follow.decay).toBe(2);
    expectColour(follow.color, new Color('#fff1dc'));

    const aimedAt = (id: string): void => {
      const seat = seatOf(r.geometry, id);
      expect(follow.intensity, id).toBeGreaterThan(0);
      expect(follow.target.position.x, id).toBeCloseTo(seat.x, 9);
      expect(follow.target.position.z, id).toBeCloseTo(seat.z, 9);
      expect(follow.target.position.y, id).toBeGreaterThanOrEqual(seat.floor);
      expect(follow.target.position.y, id).toBeLessThan(seat.floor + 1.2);
    };
    show(r, ['S1-B-3', 'S2-E-5']);
    aimedAt('S2-E-5');
    show(r, ['S2-E-5', 'S1-B-3']);
    aimedAt('S1-B-3');
    show(r, []);
    expect(follow.intensity).toBe(0);
    r.scene.dispose();
  });

  it("the stage key's shadow map is the deck's alone: its camera holds every corner of the deck and no chair, and each side of its view and its far plane touch the deck", () => {
    let checked = 0;
    for (const name of ['theatre-50', 'balcony-2-levels', 'balcony-heights', 'mixed-floor', 'hall-50', 'club-12']) {
      const r = built(sample(name), { tier: 'full' });
      show(r);
      const key = r.scene.scene.getObjectByName('key');
      const { stage } = r.geometry;
      if (!(key instanceof SpotLight) || stage === null) {
        r.scene.dispose();
        continue;
      }
      checked += 1;
      expect(key.castShadow, name).toBe(true);
      expect([key.shadow.mapSize.x, key.shadow.mapSize.y], name).toEqual([512, 512]);
      // The shadow camera as the renderer places it for the shadow pass.
      r.scene.scene.updateMatrixWorld(true);
      key.shadow.updateMatrices(key);
      const frustum = key.shadow.getFrustum();
      const deck = [...stage.outline, ...(stage.extension ?? [])];
      const corners: Vector3[] = [];
      for (let k = 0; k + 1 < deck.length; k += 2) for (const y of [stage.base, stage.top]) corners.push(new Vector3(deck[k], y, deck[k + 1]));
      for (const corner of corners) expect(frustum.containsPoint(corner), `${name}: the deck at ${corner.toArray().join(', ')}`).toBe(true);
      // Fitted: each of the four sides of the view (three's planes 0 to 3) passes within 0.1 m of a corner, and the far
      // plane (4) within 0.3 m.
      const gap = (side: number): number => Math.min(...corners.map((corner) => frustum.planes[side]?.distanceToPoint(corner) ?? Infinity));
      for (const side of [0, 1, 2, 3]) expect(gap(side), `${name}: side ${side}`).toBeLessThan(0.1);
      expect(gap(4), `${name}: far`).toBeLessThan(0.3);
      for (const seat of r.geometry.seats) {
        const chair = new Box3(new Vector3(seat.x - 0.3, seat.floor, seat.z - 0.3), new Vector3(seat.x + 0.3, seat.floor + CHAIR_TOP, seat.z + 0.3));
        expect(frustum.intersectsBox(chair), `${name}: ${seat.id}`).toBe(false);
      }
      r.scene.dispose();
    }
    expect(checked).toBe(6);
  });

  it('the house lights fall to a share in the view from a seat; the stage lights do not', () => {
    const r = built(sample('theatre-50'), { tier: 'full' });
    show(r);
    r.scene.rebucket(behind(seatOf(r.geometry, 'S1-B-3'), 10));
    const ambient = r.scene.scene.getObjectByName('ambient') as HemisphereLight;
    const house = r.scene.scene.getObjectByName('house') as DirectionalLight;
    const key = r.scene.scene.getObjectByName('key') as SpotLight;
    expect([ambient.intensity, house.intensity, key.intensity]).toEqual([0.8, 1.2, 40]);
    expectColour(ambient.color, new Color('#8a96aa'));
    expectColour(ambient.groundColor, new Color('#0b0b0d'));
    expectColour(house.color, new Color('#fff1e0'));
    expectColour(key.color, new Color('#ffe2bd'));
    expect([key.angle, key.penumbra, key.decay]).toEqual([(34 * Math.PI) / 180, 0.7, 2]);
    expect([chairsShare(r), opacityOf(r, 'sconces'), opacityOf(r, 'glows')]).toEqual([1, 1, 0.55]);
    // In the view from a seat: the ambient, the house light, the sconces, their glows and the chairs' glow at 35%.
    r.scene.setHouseLights(0.35);
    expect(ambient.intensity).toBeCloseTo(0.8 * 0.35, 12);
    expect(house.intensity).toBeCloseTo(1.2 * 0.35, 12);
    expect(chairsShare(r)).toBe(0.35);
    expect(opacityOf(r, 'sconces')).toBeCloseTo(0.35, 12);
    expect(opacityOf(r, 'glows')).toBeCloseTo(0.55 * 0.35, 12);
    expect(key.intensity).toBe(40);
    // On the lite tier too, whose upholstery is made anew.
    r.scene.setTier('lite');
    expect(chairsShare(r)).toBe(0.35);
    r.scene.setHouseLights(1);
    expect([ambient.intensity, house.intensity]).toEqual([0.8, 1.2]);
    expect([chairsShare(r), opacityOf(r, 'sconces'), opacityOf(r, 'glows')]).toEqual([1, 1, 0.55]);
    r.scene.dispose();
  });
});
