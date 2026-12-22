// The lights: the house, the stage, and the follow spot on the buyer's seat.

import { Color, HemisphereLight, SpotLight, type DirectionalLight } from 'three';
import { describe, expect, it } from 'vitest';
import { behind, built, expectColour, sample, seatOf, show } from './scene-rig.test';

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
    r.scene.setHouseLights(0.35);
    expect(ambient.intensity).toBeCloseTo(0.8 * 0.35, 12);
    expect(house.intensity).toBeCloseTo(1.2 * 0.35, 12);
    expect(key.intensity).toBe(40);
    r.scene.setHouseLights(1);
    expect([ambient.intensity, house.intensity]).toEqual([0.8, 1.2]);
    r.scene.dispose();
  });
});
