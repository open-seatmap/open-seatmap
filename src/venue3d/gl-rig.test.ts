// A stand-in for three's WebGLRenderer, for the tests of the venue's view in
// a document that has no WebGL. It is made from three's own module, which it
// is handed, so that it imports nothing of three itself and a mock of three
// can be built from it in a test file:
//
//   vi.mock('three', async (importOriginal) => {
//     const three = await importOriginal<typeof import('three')>();
//     return { ...three, WebGLRenderer: (await import('./gl-rig.test')).fakeRenderers(three) };
//   });
//
// Each renderer made is kept in `renderers`, with what it was made with, each
// frame it drew (the scene, the camera, where the camera stood, its field of
// view and when), and the order in which it was disposed and its context
// lost. The list is the page's own, so that a test that loads the modules
// afresh still finds it. A test file by its name, so that no build carries
// it; the one test at its end runs only when this file is the one being run.

import type * as Three from 'three';
import { expect, it } from 'vitest';

export interface Drawn {
  scene: Three.Scene;
  camera: Three.PerspectiveCamera;
  eye: Three.Vector3;
  fov: number;
  at: number;
}

export interface FakeGl {
  params: { canvas?: HTMLCanvasElement; antialias?: boolean };
  pixelRatio: number;
  width: number;
  height: number;
  drawn: Drawn[];
  /** `dispose` and `forceContextLoss`, in the order they were called. */
  calls: string[];
  /**
   * What was readied and drawn, in order: each tree `compileAsync` was handed and the render target then, when it
   * settled, each material whose program was used, and each frame drawn, by its scene.
   */
  events: ({ kind: 'compile'; root: Three.Object3D; target: unknown } | { kind: 'compiled'; root: Three.Object3D } | { kind: 'use'; material: Three.Material } | { kind: 'draw'; scene: Three.Scene } | { kind: 'size' } | { kind: 'fence' } | { kind: 'poll'; signalled: boolean; at: number })[];
}

/**
 * How the stand-in context's fences signal: after `polls` unsignalled answers each, or never. A test sets it before it
 * mounts a view, and puts it back after.
 */
export const gpu = { polls: 0, never: false };

/** What each frame of a stand-in renderer counts as drawn: into its shadow maps, and in its picture. */
export const SHADOW_DRAWS = { calls: 2, triangles: 1000 } as const;
export const PICTURE_DRAWS = { calls: 3, triangles: 300 } as const;

const page = globalThis as { venueRenderers?: FakeGl[] };
/** Every stand-in renderer made in this page, the newest last. */
export const renderers: FakeGl[] = (page.venueRenderers ??= []);

/** The last renderer made. */
export function lastRenderer(): FakeGl {
  const gl = renderers[renderers.length - 1];
  if (gl === undefined) throw new Error('no renderer was made');
  return gl;
}

/** A class to stand in for `WebGLRenderer`, built from three's module. */
export function fakeRenderers(three: typeof Three): typeof Three.WebGLRenderer {
  function FakeWebGLRenderer(params: { canvas?: HTMLCanvasElement; antialias?: boolean } = {}): object {
    const record: FakeGl = { params, pixelRatio: 1, width: 300, height: 150, drawn: [], calls: [], events: [] };
    let target: unknown = null;
    renderers.push(record);
    // What a frame draws, as three counts it: its shadow maps first, inside the same render, then its picture.
    const info = { render: { calls: 0, triangles: 0 }, memory: { geometries: 0, textures: 0 } };
    const shadowMap = {
      enabled: false,
      type: three.BasicShadowMap,
      render: () => {
        info.render.calls += SHADOW_DRAWS.calls;
        info.render.triangles += SHADOW_DRAWS.triangles;
      },
    };
    // A context of fences only: each signals once it has been asked as often as `gpu` says, unless it never does.
    const context = {
      SYNC_GPU_COMMANDS_COMPLETE: 0x9117,
      SYNC_STATUS: 0x9114,
      UNSIGNALED: 0x9118,
      SIGNALED: 0x9119,
      flush: () => undefined,
      fenceSync: () => {
        record.events.push({ kind: 'fence' });
        return { asked: 0 };
      },
      getSyncParameter: (fence: { asked: number }) => {
        fence.asked += 1;
        const signalled = !gpu.never && fence.asked > gpu.polls;
        record.events.push({ kind: 'poll', signalled, at: Date.now() });
        return signalled ? context.SIGNALED : context.UNSIGNALED;
      },
      deleteSync: () => undefined,
    };
    return {
      domElement: params.canvas,
      getContext: () => context,
      toneMapping: three.NoToneMapping,
      toneMappingExposure: 0,
      outputColorSpace: three.LinearSRGBColorSpace,
      autoClear: true,
      shadowMap,
      xr: { enabled: false },
      state: { buffers: { depth: { getReversed: () => false } } },
      info,
      setPixelRatio: (ratio: number) => {
        record.pixelRatio = ratio;
      },
      getPixelRatio: () => record.pixelRatio,
      setSize: (width: number, height: number) => {
        record.width = width;
        record.height = height;
        record.events.push({ kind: 'size' });
      },
      getSize: (target: Three.Vector2) => target.set(record.width, record.height),
      getRenderTarget: () => target,
      getActiveCubeFace: () => 0,
      getActiveMipmapLevel: () => 0,
      getClearColor: (target: Three.Color) => target,
      setRenderTarget: (next: unknown) => {
        target = next;
      },
      clearDepth: () => undefined,
      compile: () => undefined,
      // As three's does where the device cannot say when a program is linked: settled on a later turn, 10 ms on.
      compileAsync: (root: Three.Object3D) => {
        record.events.push({ kind: 'compile', root, target });
        return new Promise((resolve) =>
          setTimeout(() => {
            record.events.push({ kind: 'compiled', root });
            resolve(root);
          }, 10),
        );
      },
      properties: {
        get: (material: Three.Material) => ({
          currentProgram: {
            getUniforms: () => record.events.push({ kind: 'use', material }),
            getAttributes: () => undefined,
          },
        }),
      },
      render: (scene: Three.Scene, camera: Three.PerspectiveCamera) => {
        info.render.calls = 0;
        info.render.triangles = 0;
        shadowMap.render();
        info.render.calls += PICTURE_DRAWS.calls;
        info.render.triangles += PICTURE_DRAWS.triangles;
        record.drawn.push({ scene, camera, eye: camera.position.clone(), fov: camera.fov, at: performance.now() });
        record.events.push({ kind: 'draw', scene });
      },
      dispose: () => {
        record.calls.push('dispose');
      },
      forceContextLoss: () => {
        record.calls.push('forceContextLoss');
      },
    };
  }
  return FakeWebGLRenderer as unknown as typeof Three.WebGLRenderer;
}

// Only when this file is the one being run: a file that imports the rig does not get this test with it.
if (expect.getState().testPath?.endsWith('gl-rig.test.ts') === true) {
  it('the stand-in renderer records its frames and its disposal', async () => {
    const three = await import('three');
    const Made = fakeRenderers(three);
    const gl = new Made({ antialias: true });
    gl.setSize(400, 300);
    gl.render(new three.Scene(), new three.PerspectiveCamera(30));
    gl.dispose();
    gl.forceContextLoss();
    expect([lastRenderer().width, lastRenderer().drawn.length, lastRenderer().calls]).toEqual([400, 1, ['dispose', 'forceContextLoss']]);
  });
}
