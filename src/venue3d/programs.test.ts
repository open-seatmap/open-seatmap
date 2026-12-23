// The programs a venue's scene draws with, readied before its first frame:
// every material compiled, the chairs of every bucket among them though none
// is drawn yet; where the shadow maps are on, the depth program three draws
// each caster into them with, compiled as its shadow pass asks for it; and
// each program used once.

import { BackSide, DoubleSide, FrontSide, InstancedMesh, Material, Mesh, MeshDepthMaterial, type Camera, type Object3D, type Scene, type WebGLRenderer } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readyPrograms } from './programs';
import { built, named, sample, type Built } from './scene-rig.test';

const made: Built[] = [];
afterEach(() => {
  for (const r of made.splice(0)) r.scene.dispose();
  vi.restoreAllMocks();
});

interface Compiled {
  root: Object3D;
  target: unknown;
  into: Scene | null | undefined;
}

/** A renderer as far as `readyPrograms` uses one: what it compiled, with the render target set then, and each program's uses. */
function warming(shadows: boolean): { renderer: WebGLRenderer; compiled: Compiled[]; uses: Map<Material, { uniforms: number; attributes: number }>; settle: () => void } {
  const compiled: Compiled[] = [];
  const uses = new Map<Material, { uniforms: number; attributes: number }>();
  const waiting: (() => void)[] = [];
  let target: unknown = null;
  const renderer = {
    shadowMap: { enabled: shadows },
    getRenderTarget: () => target,
    setRenderTarget: (next: unknown) => {
      target = next;
    },
    compileAsync: (root: Object3D, _camera: Camera, into?: Scene | null) => {
      compiled.push({ root, target, into });
      // As three's compile: the material of each mesh, points, line or sprite.
      root.traverse((object) => {
        for (const material of [(object as Partial<Mesh>).material ?? []].flat()) if (!uses.has(material)) uses.set(material, { uniforms: 0, attributes: 0 });
      });
      return new Promise<Object3D>((resolve) => waiting.push(() => resolve(root)));
    },
    properties: {
      get: (material: Material) => {
        const counted = uses.get(material);
        if (counted === undefined) return {};
        return {
          currentProgram: {
            getUniforms: () => (counted.uniforms += 1),
            getAttributes: () => (counted.attributes += 1),
          },
        };
      },
    },
  };
  return { renderer: renderer as unknown as WebGLRenderer, compiled, uses, settle: () => waiting.splice(0).forEach((resolve) => resolve()) };
}

/** Each mesh of a tree, and its material. */
function meshesOf(root: Object3D): Mesh[] {
  const found: Mesh[] = [];
  root.traverse((object) => {
    if (object instanceof Mesh) found.push(object);
  });
  return found;
}

function scene(tier: 'full' | 'lite'): Built {
  const r = built(sample('theatre-50'), { tier });
  made.push(r);
  return r;
}

describe('readyPrograms', () => {
  it('compiles every material of the scene, the chairs of every bucket among them though none is drawn yet, and uses each program once, one at a time', async () => {
    const r = scene('lite');
    const { renderer, compiled, uses, settle } = warming(false);
    const ready = readyPrograms(renderer, r.scene.scene, r.scene.scene.children[0] as unknown as Camera);
    // Compiled at once, straight to the picture: no render target, and nothing compiled for shadow maps that are off.
    expect(compiled.map((one) => [one.root, one.target])).toEqual([[r.scene.scene, null]]);
    const chairs = named(r.scene.scene, 'chairs:');
    expect(chairs.length).toBeGreaterThan(0);
    expect(chairs.every((mesh) => mesh.count === 0)).toBe(true);
    // Every material drawn: the meshes', the plaques' points' and the outlines'.
    const all = new Set<Material>();
    r.scene.scene.traverse((object) => [(object as Partial<Mesh>).material ?? []].flat().forEach((material) => all.add(material)));
    expect([...all].some((material) => material.type === 'ShaderMaterial')).toBe(true);
    expect([...all].filter((material) => !uses.has(material))).toEqual([]);
    // Nothing is used before every program is compiled.
    let done = false;
    void ready.compiled.then(() => (done = true));
    await Promise.resolve();
    expect(done).toBe(false);
    settle();
    await ready.compiled;
    expect([...uses.values()].every((one) => one.uniforms === 0 && one.attributes === 0)).toBe(true);
    // Then each once: one a call, until none is left.
    let calls = 1;
    while (ready.use()) calls += 1;
    expect(calls).toBe(uses.size);
    expect(ready.use()).toBe(false);
    expect([...uses.entries()].filter(([, one]) => one.uniforms !== 1 || one.attributes !== 1).map(([material]) => material.type)).toEqual([]);
    ready.dispose();
  });

  it('where the shadow maps are on, compiles the depth program each caster is drawn into them with, as the shadow pass asks for it: into a render target, its side turned, with its geometry and its colours', () => {
    const r = scene('full');
    const { renderer, compiled, uses } = warming(true);
    const ready = readyPrograms(renderer, r.scene.scene, r.scene.scene.children[0] as unknown as Camera);
    expect(compiled.length).toBe(2);
    const [picture, depths] = compiled as [Compiled, Compiled];
    expect([picture.root, picture.target]).toEqual([r.scene.scene, null]);
    // Into a render target, in the venue's light, and the target put back after.
    expect(depths.target).not.toBeNull();
    expect(depths.into).toBe(r.scene.scene);
    expect(renderer.getRenderTarget()).toBeNull();
    // A caster for each of its materials: a mesh of several, one to each group of its faces, is drawn with each.
    const casters = meshesOf(r.scene.scene)
      .filter((mesh) => mesh.castShadow)
      .flatMap((mesh) => [mesh.material as Material | Material[]].flat().map((material) => [mesh, material] as const));
    expect(casters.filter(([mesh]) => mesh instanceof InstancedMesh && mesh.name.startsWith('chairs:')).length).toBeGreaterThan(0);
    const stands = meshesOf(depths.root);
    expect(stands.length).toBe(casters.length);
    const turned = { [FrontSide]: BackSide, [BackSide]: FrontSide, [DoubleSide]: DoubleSide };
    casters.forEach(([caster, material], k) => {
      const stand = stands[k] as Mesh;
      expect(stand.geometry, caster.name).toBe(caster.geometry);
      expect(stand.material, caster.name).toBeInstanceOf(MeshDepthMaterial);
      expect((stand.material as Material).side, caster.name).toBe(material.shadowSide ?? turned[material.side]);
      expect(stand instanceof InstancedMesh, caster.name).toBe(caster instanceof InstancedMesh);
      if (caster instanceof InstancedMesh) expect((stand as InstancedMesh).instanceColor, caster.name).toBe(caster.instanceColor);
    });
    // Each depth program is among those used once, and the stand-ins' materials are freed with them.
    for (const stand of stands) expect(uses.has(stand.material as Material)).toBe(true);
    const freed = vi.spyOn(MeshDepthMaterial.prototype, 'dispose');
    ready.dispose();
    expect(new Set(freed.mock.contexts)).toEqual(new Set(stands.map((stand) => stand.material)));
  });
});
