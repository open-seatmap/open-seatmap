// The programs a venue's scene draws with, readied before its first frame.
// three compiles a program the first time a frame draws with it, and that
// frame then asks the GPU about it and waits, for its link and for each draw
// queued before: the frame in which a split chart's chairs first come could
// hold the page for seconds on a slow device. So, before the first frame:
//
//   every material of the scene is compiled (`compileAsync`, which waits
//   without blocking on a device that links programs in the background), the
//   chairs of every bucket, the plaques and the areas' outlines among them,
//   though none is drawn yet;
//   where the shadow maps are on, the depth program each caster is drawn into
//   them with, compiled as three's shadow pass asks for it: into a render
//   target, its side turned as three turns it, with the caster's geometry and
//   its instances' colours;
//   then each program is used once, one at a time, so that the frame that
//   first draws with it asks the GPU for nothing and waits for nothing.

import { BackSide, DoubleSide, FrontSide, Group, InstancedMesh, Mesh, MeshDepthMaterial, WebGLRenderTarget, type Camera, type Material, type Scene, type Texture, type WebGLRenderer } from './three';

export interface Programs {
  /** Settles once every program is compiled. */
  compiled: Promise<unknown>;
  /** Uses the next program once; answers whether any is left. */
  use(): boolean;
  /** Frees the stand-ins of the shadow pass, once the scene they were made for is no longer drawn. */
  dispose(): void;
}

/** The side three's shadow pass draws a material's faces from, where the material names none. */
const TURNED = { [FrontSide]: BackSide, [BackSide]: FrontSide, [DoubleSide]: DoubleSide } as const;

/** Compiles the programs of `scene` as `renderer` draws it through `camera`; `use` then uses each once. */
export function readyPrograms(renderer: WebGLRenderer, scene: Scene, camera: Camera): Programs {
  const materials = new Set<Material>();
  const depths = new Map<Material, MeshDepthMaterial>();
  const casters = new Group();
  scene.traverse((object) => {
    // What is drawn has a material: a mesh, the plaques' points, an area's outline. A mesh of several materials, one to
    // each group of its faces, is drawn into the shadow maps with a depth material for each.
    for (const material of [(object as Partial<Mesh>).material ?? []].flat()) {
      materials.add(material);
      if (!(object instanceof Mesh) || !renderer.shadowMap.enabled || !object.castShadow) continue;
      let depth = depths.get(material);
      if (depth === undefined) {
        const { map, alphaMap } = material as Material & { map?: Texture | null; alphaMap?: Texture | null };
        depth = new MeshDepthMaterial({ side: material.shadowSide ?? TURNED[material.side], map: map ?? null, alphaMap: alphaMap ?? null, alphaTest: material.alphaTest });
        depths.set(material, depth);
        materials.add(depth);
      }
      const stand = object instanceof InstancedMesh ? new InstancedMesh(object.geometry, depth, 1) : new Mesh(object.geometry, depth);
      if (stand instanceof InstancedMesh) stand.instanceColor = (object as InstancedMesh).instanceColor;
      casters.add(stand);
    }
  });
  const compiled = [renderer.compileAsync(scene, camera)];
  if (casters.children.length > 0) {
    const target = new WebGLRenderTarget(1, 1);
    const before = renderer.getRenderTarget();
    renderer.setRenderTarget(target);
    compiled.push(renderer.compileAsync(casters, camera, scene));
    renderer.setRenderTarget(before);
    target.dispose();
  }
  const left = [...materials];
  return {
    compiled: Promise.all(compiled),
    use() {
      const material = left.shift();
      if (material !== undefined) useProgram(renderer, material);
      return left.length > 0;
    },
    dispose() {
      for (const depth of depths.values()) depth.dispose();
    },
  };
}

/** Uses the program `renderer` compiled for `material` once, where it has one: three asks the GPU about it then, and waits for its link. */
export function useProgram(renderer: WebGLRenderer, material: Material): void {
  const program = (renderer.properties.get(material) as { currentProgram?: { getUniforms(): unknown; getAttributes(): unknown } } | undefined)?.currentProgram;
  program?.getUniforms();
  program?.getAttributes();
}
