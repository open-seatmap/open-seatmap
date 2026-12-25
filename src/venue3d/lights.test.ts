// The lights: the house, the stage, and the follow spot on the buyer's seat.

import {
  Box3,
  Color,
  DirectionalLight,
  HemisphereLight,
  Light,
  Mesh,
  MeshStandardMaterial,
  PointLight,
  Points,
  PointsMaterial,
  SpotLight,
  Vector3,
  type DataTexture,
  type Material,
} from 'three';
import { describe, expect, it } from 'vitest';
import { CHAIR_TOP } from './chair';
import { behind, built, expectColour, named, sample, seatOf, show, type Built } from './scene-rig.test';

const UP = new Vector3(0, 1, 0);

/**
 * The light a lamp lays on a point of a surface that faces `normal`, in lux, its colour left out, as three 0.186's
 * shaders reckon it (`lights_pars_begin`, `RE_Direct_Physical`): a spot's or a point's intensity, in candela, over the
 * distance raised to its decay (the lamps have no cut-off distance), a spot's also by the smoothstep from the cosine of
 * its angle to the cosine of its angle less its penumbra's share, taken at the cosine of the angle off its axis; a
 * directional light's intensity; each by the cosine of the angle it strikes the surface at. No shadow is reckoned.
 */
function lux(light: Light, point: Vector3, normal: Vector3): number {
  const at = light.getWorldPosition(new Vector3());
  if (light instanceof DirectionalLight) return light.intensity * Math.max(0, normal.dot(at.sub(light.target.getWorldPosition(new Vector3())).normalize()));
  if (!(light instanceof SpotLight || light instanceof PointLight)) return 0;
  const toLamp = at.clone().sub(point);
  let share = 1 / Math.max(toLamp.length() ** light.decay, 0.01);
  toLamp.normalize();
  if (light instanceof SpotLight) {
    const off = -toLamp.dot(light.target.getWorldPosition(new Vector3()).sub(at).normalize());
    const [cone, full] = [Math.cos(light.angle), Math.cos(light.angle * (1 - light.penumbra))];
    const t = Math.min(1, Math.max(0, (off - cone) / (full - cone)));
    share *= t * t * (3 - 2 * t);
  }
  return light.intensity * share * Math.max(0, normal.dot(toLamp));
}

/**
 * The light every lamp of a scene lays on a point of a surface that faces `normal`, by colour: each lamp's `lux` times
 * its colour, and a hemisphere's ground and sky colours mixed by the normal's lean to the sky, times its intensity
 * (`getHemisphereLightIrradiance`).
 */
function irradiance(r: Built, point: Vector3, normal: Vector3): Color {
  const sum = new Color(0, 0, 0);
  r.scene.scene.updateMatrixWorld(true);
  r.scene.scene.traverse((object) => {
    if (object instanceof HemisphereLight) sum.add(object.groundColor.clone().lerp(object.color, 0.5 * normal.dot(UP) + 0.5).multiplyScalar(object.intensity));
    else if (object instanceof Light) sum.add(object.color.clone().multiplyScalar(lux(object, point, normal)));
  });
  return sum;
}

/** The light a matte surface of `material` sends back from `light` falling on it, by colour: its colour times the mean of its map, times the light, over π (`BRDF_Lambert`), and its glow. */
function radiance(material: MeshStandardMaterial, light: Color): Color {
  const map = material.map as DataTexture | null;
  let mean = 1;
  if (map !== null) {
    const data = map.image.data as Uint8Array;
    let sum = 0;
    for (let k = 0; k < data.length; k += 4) sum += data[k] ?? 0;
    mean = sum / (data.length / 4) / 255;
  }
  return material.color.clone().multiplyScalar(mean / Math.PI).multiply(light).add(material.emissive.clone().multiplyScalar(material.emissiveIntensity));
}

/** The luminance of a linear colour, by the weights of Rec. 709. */
const luminance = (colour: Color): number => 0.2126 * colour.r + 0.7152 * colour.g + 0.0722 * colour.b;

/** The material of the mesh of a scene named so, the first of its materials where it has several. */
function materialOf(r: Built, name: string): MeshStandardMaterial {
  const mesh = r.scene.scene.getObjectByName(name);
  if (!(mesh instanceof Mesh)) throw new Error(`no ${name}`);
  const material: unknown = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  if (!(material instanceof MeshStandardMaterial)) throw new Error(`${name} is not standard`);
  return material;
}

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

  it("the stage key is aimed 1.2 m above the deck's middle, the point the view from a seat looks at: on theatre-50 it lays at least 1 lux on the back curtain's middle 1 m above the deck, which the front rows see, and keeps 95% of its strength on the deck's middle", () => {
    const r = built(sample('theatre-50'));
    show(r);
    const key = r.scene.scene.getObjectByName('key');
    const curtain = r.scene.scene.getObjectByName('curtain');
    const { stage } = r.geometry;
    if (!(key instanceof SpotLight) || !(curtain instanceof Mesh) || stage === null) throw new Error('no stage key or curtain');
    r.scene.scene.updateMatrixWorld(true);
    // The curtain as it is drawn: the middle of its width, 1 m above its foot on the deck, its face to the seats.
    const drawn = new Box3().setFromObject(curtain);
    const middle = drawn.getCenter(new Vector3()).setY(drawn.min.y + 1);
    expect(drawn.min.y).toBeCloseTo(stage.top, 5);
    const seats = new Vector3(-stage.upstage[0], 0, -stage.upstage[1]);
    expect(lux(key, middle, seats)).toBeGreaterThanOrEqual(1);
    // The deck's middle, where the key was aimed before, stays all but fully lit: the smoothstep there is 0.95 or more.
    const deck = new Vector3(stage.focus[0], stage.top, stage.focus[1]);
    const lamp = key.getWorldPosition(new Vector3());
    const onAxis = (key.intensity / lamp.distanceToSquared(deck)) * UP.dot(lamp.sub(deck).normalize());
    expect(lux(key, deck, UP) / onAxis).toBeGreaterThanOrEqual(0.95);
    // Aimed where the view from a seat over a stage less than 3 m deep looks.
    expect(key.target.getWorldPosition(new Vector3()).toArray()).toEqual([stage.focus[0], stage.top + 1.2, stage.focus[1]]);
    r.scene.dispose();
  });

  it("the stage is the brightest place: on theatre-50, in the whole venue, the deck's middle has about 3 times the luminance of the stalls' floor, by three's light on each and what each surface sends back of it, on the lite tier, whose light is all in the scene, the carpet's glow for the environment among it", () => {
    const r = built(sample('theatre-50'), { tier: 'lite' });
    show(r);
    const { stage } = r.geometry;
    if (stage === null) throw new Error('no stage');
    const deck = new Vector3(stage.focus[0], stage.top, stage.focus[1]);
    // The stalls' floor: under the middle of the stalls' seats (Rows A to C), on their treads.
    const stalls = r.geometry.seats.filter((seat) => seat.placeId === 'S1');
    expect(stalls).toHaveLength(30);
    const floor = stalls.reduce((sum, seat) => sum.add(new Vector3(seat.x, seat.floor, seat.z)), new Vector3()).divideScalar(stalls.length);
    expect(materialOf(r, 'treads')).toBe(materialOf(r, 'floor'));
    const ratio = luminance(radiance(materialOf(r, 'stage'), irradiance(r, deck, UP))) / luminance(radiance(materialOf(r, 'treads'), irradiance(r, floor, UP)));
    expect(ratio).toBeGreaterThan(2.5);
    expect(ratio).toBeLessThan(3.5);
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
