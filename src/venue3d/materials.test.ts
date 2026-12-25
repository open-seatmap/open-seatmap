// The materials and the renderer's colour: tone mapping that keeps the
// bands' colours, what each tier draws with, and a curtain that never reads
// as an alarm.

import { Color, DataTexture, DirectionalLight, MeshPhysicalMaterial, MeshStandardMaterial, NeutralToneMapping, PCFShadowMap, RenderTarget, SRGBColorSpace, SpotLight, type Mesh, type Object3D } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { behind, built, named, sample, seatOf, show, type Built } from './scene-rig.test';

afterEach(() => {
  vi.restoreAllMocks();
});

/** Every light of the scene that casts a shadow. */
function casting(root: Object3D): string[] {
  const found: string[] = [];
  root.traverse((object) => {
    if ((object as { castShadow?: boolean; isLight?: boolean }).isLight === true && object.castShadow) found.push(object.name);
  });
  return found;
}

function lit(tier: 'full' | 'lite'): Built {
  const r = built(sample('theatre-50'), { tier });
  show(r);
  r.scene.rebucket(behind(seatOf(r.geometry, 'S1-C-5'), 10));
  return r;
}

/** Expects the scene of `r` to be on the lite tier: no shadow map, no sheen, no environment. */
function expectLite(r: Built): void {
  expect(r.renderer.shadowMap.enabled).toBe(false);
  expect(casting(r.scene.scene)).toEqual([]);
  const chairs = named(r.scene.scene, 'chairs:');
  expect(chairs.length).toBeGreaterThan(0);
  for (const mesh of chairs) {
    expect(mesh.material).toBeInstanceOf(MeshStandardMaterial);
    expect(mesh.material).not.toBeInstanceOf(MeshPhysicalMaterial);
  }
  expect(r.scene.scene.environment).toBeNull();
}

describe('the materials', () => {
  it('tone mapping is Neutral at exposure 1 with sRGB output; the full tier has both shadow maps, sheen and the room environment, the lite tier none of them', () => {
    const full = lit('full');
    const lite = lit('lite');
    for (const r of [full, lite]) {
      expect(r.renderer.toneMapping).toBe(NeutralToneMapping);
      expect(r.renderer.toneMappingExposure).toBe(1);
      expect(r.renderer.outputColorSpace).toBe(SRGBColorSpace);
      expect(r.scene.scene.background).toEqual(new Color('#09090b'));
      expect(r.scene.scene.fog).toBeNull();
    }

    // Full: the house light's 1024² map fitted to the seats, soft, and the stage key's 512² map; velvet; the room.
    expect(full.renderer.shadowMap.enabled).toBe(true);
    expect(full.renderer.shadowMap.type).toBe(PCFShadowMap);
    expect(casting(full.scene.scene).sort()).toEqual(['house', 'key']);
    const house = full.scene.scene.getObjectByName('house') as DirectionalLight;
    expect([house.shadow.mapSize.x, house.shadow.mapSize.y, house.shadow.radius, house.shadow.bias, house.shadow.normalBias]).toEqual([1024, 1024, 4, -0.0005, 0.02]);
    // Every seat inside the box the house light's shadow camera sees, as the renderer places that camera.
    full.scene.scene.updateMatrixWorld(true);
    house.shadow.updateMatrices(house);
    const box = house.shadow.camera;
    for (const seat of full.geometry.seats) {
      const at = box.worldToLocal(house.position.clone().set(seat.x, seat.floor, seat.z));
      expect(at.x >= box.left && at.x <= box.right && at.y >= box.bottom && at.y <= box.top && -at.z >= box.near && -at.z <= box.far, seat.id).toBe(true);
    }
    const key = full.scene.scene.getObjectByName('key') as SpotLight;
    expect([key.shadow.mapSize.x, key.shadow.mapSize.y]).toEqual([512, 512]);
    // What stands in the house casts a shadow; the room's shell, the floors and the stage never do, or the ceiling would
    // put the whole house in its shadow.
    const casters = new Set<string>();
    full.scene.scene.traverse((object) => {
      if ((object as Mesh).isMesh === true && object.castShadow) casters.add(object.name.split(':')[0] ?? '');
    });
    expect([...casters].sort()).toEqual(['arms', 'chairs', 'frames']);
    for (const mesh of named(full.scene.scene, 'chairs:')) {
      const material = mesh.material as MeshPhysicalMaterial;
      expect(material).toBeInstanceOf(MeshPhysicalMaterial);
      expect([material.sheen, material.sheenRoughness, material.roughness, material.metalness]).toEqual([0.6, 0.8, 0.85, 0]);
    }
    expect(full.scene.scene.environment).not.toBeNull();
    expect(full.scene.scene.environmentIntensity).toBe(0.25);

    // Lite: none of them.
    expectLite(lite);

    // A full scene put on the lite tier drops them, and frees its environment and its velvet.
    const environment = full.scene.scene.environment;
    const velvet = named(full.scene.scene, 'chairs:')[0]?.material;
    const targets = vi.spyOn(RenderTarget.prototype, 'dispose');
    const materials = vi.spyOn(MeshPhysicalMaterial.prototype, 'dispose');
    full.scene.setTier('lite');
    expectLite(full);
    expect(targets.mock.contexts.some((target) => (target as RenderTarget).texture === environment)).toBe(true);
    expect(materials.mock.contexts).toContain(velvet);
    full.scene.dispose();
    lite.scene.dispose();
  });

  it("on the lite tier, which has no environment, the floor's carpet glows by 0.8 of its own colour, for the light the environment gives it on the full tier, where it does not glow; a change of tier moves it", () => {
    const full = lit('full');
    const lite = lit('lite');
    /** The floor and the rows' treads, each as its carpet glows: its colour, and by how much. */
    const glows = (r: Built): [string, number][] =>
      ['floor', 'treads'].flatMap((name) => {
        const found: Mesh[] = [];
        r.scene.scene.traverse((object) => {
          if ((object as Mesh).isMesh === true && object.name === name) found.push(object as Mesh);
        });
        return found.map((mesh) => {
          const material = mesh.material as MeshStandardMaterial;
          return [`#${material.emissive.getHexString()}`, material.emissiveIntensity] as [string, number];
        });
      });
    expect(glows(lite).length).toBeGreaterThanOrEqual(2);
    expect(new Set(glows(lite).map(String))).toEqual(new Set(['#1c1c21,0.8']));
    expect(new Set(glows(full).map(([, by]) => by))).toEqual(new Set([0]));
    full.scene.setTier('lite');
    expect(new Set(glows(full).map(String))).toEqual(new Set(['#1c1c21,0.8']));
    full.scene.dispose();
    lite.scene.dispose();
  });

  it("on the lite tier the stage's dressing glows by its own colour too, for the light the environment gives it on the full tier, where it does not glow: the deck by 0.1 of its colour and planks, the back curtain by 0.8 of its folds, and the fascia, the proscenium and the masking by 0.8 of theirs; a change of tier moves it", () => {
    const full = lit('full');
    const lite = lit('lite');
    /** Each surface of the stage's dressing as it glows: its colour, whether it glows through its own map, and by how much. */
    const glows = (r: Built): Record<string, [string, boolean, number]> => {
      const found: Record<string, [string, boolean, number]> = {};
      const look = (name: string, material: MeshStandardMaterial): void => {
        found[name] = [`#${material.emissive.getHexString()}`, material.emissiveMap !== null && material.emissiveMap === material.map, material.emissiveIntensity];
      };
      const mesh = (name: string): Mesh => {
        const one = r.scene.scene.getObjectByName(name);
        if (one === undefined) throw new Error(`no ${name}`);
        return one as Mesh;
      };
      const [deck, fascia] = mesh('stage').material as MeshStandardMaterial[];
      if (deck === undefined || fascia === undefined) throw new Error('the stage has no deck or fascia');
      look('deck', deck);
      look('fascia', fascia);
      look('curtain', mesh('curtain').material as MeshStandardMaterial);
      look('proscenium', mesh('proscenium').material as MeshStandardMaterial);
      return found;
    };
    const glowing = { deck: ['#5a432e', true, 0.1], fascia: ['#0f0f12', false, 0.8], curtain: ['#ffffff', true, 0.8], proscenium: ['#0f0f12', false, 0.8] };
    const unlit = Object.fromEntries(Object.entries(glowing).map(([name, [colour, mapped]]) => [name, [colour, mapped, 0]]));
    expect(glows(lite)).toEqual(glowing);
    expect(glows(full)).toEqual(unlit);
    full.scene.setTier('lite');
    expect(glows(full)).toEqual(glowing);
    lite.scene.setTier('full');
    expect(glows(lite)).toEqual(unlit);
    full.scene.dispose();
    lite.scene.dispose();
  });

  it('the curtain is drawn in folds from #2a2420 to #4a403a, warm dark grey-brown, never red', () => {
    const r = lit('full');
    const curtain = r.scene.scene.getObjectByName('curtain') as Mesh | undefined;
    const map = (curtain?.material as MeshStandardMaterial | undefined)?.map;
    expect(map).toBeInstanceOf(DataTexture);
    const { data, width, height } = (map as DataTexture).image as { data: Uint8Array; width: number; height: number };
    expect([width, height]).toEqual([512, 64]);
    const low = [0x2a, 0x24, 0x20];
    const high = [0x4a, 0x40, 0x3a];
    let darkest = 255;
    let lightest = 0;
    for (let at = 0; at < data.length; at += 4) {
      const [red, green, blue] = [data[at] ?? 0, data[at + 1] ?? 0, data[at + 2] ?? 0];
      [red, green, blue].forEach((value, channel) => {
        expect(value).toBeGreaterThanOrEqual((low[channel] ?? 0) - 1);
        expect(value).toBeLessThanOrEqual((high[channel] ?? 0) + 1);
      });
      // Never red: red leads green by no more than the lighter end does.
      expect(red - green).toBeLessThanOrEqual(0x4a - 0x40 + 1);
      darkest = Math.min(darkest, red);
      lightest = Math.max(lightest, red);
    }
    expect(darkest).toBeLessThanOrEqual(0x2a + 2);
    expect(lightest).toBeGreaterThanOrEqual(0x4a - 2);
    expect(map?.colorSpace).toBe(SRGBColorSpace);
    r.scene.dispose();
  });
});
