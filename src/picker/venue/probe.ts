// Whether a device draws the venue's 3D view, and how: asked once, with a
// WebGL2 context of the probe's own, which it gives back at once.
//
//   off    no WebGL2; a context refused for a major performance caveat (a
//          renderer in software); 2 GB of memory or less
//   lite   a coarse pointer (a phone, a tablet); 4 GB of memory; a texture
//          limit under 8192
//   full   anything else
//
// A host's own tier needs only WebGL2: the caveat, the memory, the pointer
// and the texture limit are then the host's to judge.

/** The tier the 3D view is drawn at, or `off` for none. */
export type VenueTier = 'full' | 'lite' | 'off';

/** `MAX_TEXTURE_SIZE`, and the least of it the full tier takes. */
const MAX_TEXTURE_SIZE = 0x0d33;
const FULL_TEXTURE = 8192;

/**
 * The tier of the 3D view on the device of `doc`: `off` where it cannot be
 * drawn. `options.tier`, a host's own choice, is answered wherever the
 * device has WebGL2.
 */
export function probeVenueTier(doc: Document, options?: { tier?: 'full' | 'lite' }): VenueTier {
  const chosen = options?.tier === 'full' || options?.tier === 'lite' ? options.tier : undefined;
  const open = (attributes?: WebGLContextAttributes): WebGL2RenderingContext | null => {
    try {
      return doc.createElement('canvas').getContext('webgl2', attributes) as WebGL2RenderingContext | null;
    } catch {
      return null;
    }
  };
  let gl = open({ failIfMajorPerformanceCaveat: true });
  // Refused for the caveat, or there is no WebGL2: only a host's own tier asks which.
  if (gl === null && chosen !== undefined) gl = open();
  if (gl === null) return 'off';
  try {
    if (chosen !== undefined) return chosen;
    const view = doc.defaultView;
    const memory: unknown = (view?.navigator as { deviceMemory?: unknown } | undefined)?.deviceMemory;
    if (typeof memory === 'number' && memory <= 2) return 'off';
    const coarse = typeof view?.matchMedia === 'function' && view.matchMedia('(pointer: coarse)').matches;
    const texture: unknown = gl.getParameter(MAX_TEXTURE_SIZE);
    return coarse || memory === 4 || !(typeof texture === 'number' && texture >= FULL_TEXTURE) ? 'lite' : 'full';
  } finally {
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
