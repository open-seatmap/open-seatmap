// @vitest-environment jsdom
// The probe of a device for the venue's 3D view: whether it has WebGL2, a
// context that is not refused for a major performance caveat, enough memory,
// a fine pointer and a large texture, and what a host's own tier changes.
// The page's canvas, its memory and its pointer are stood in for.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { probeVenueTier } from './probe';

const realGetContext = HTMLCanvasElement.prototype.getContext;

afterEach(() => {
  HTMLCanvasElement.prototype.getContext = realGetContext;
  Reflect.deleteProperty(navigator, 'deviceMemory');
  vi.unstubAllGlobals();
});

interface Env {
  webgl2?: boolean;
  caveat?: boolean;
  deviceMemory?: number;
  coarse?: boolean;
  maxTexture?: number;
}

/** The contexts the probe was given, and how many of them it gave back. */
const asked: { attributes: unknown }[] = [];
let lost = 0;

function stand(env: Env): void {
  asked.length = 0;
  lost = 0;
  const gl = {
    MAX_TEXTURE_SIZE: 0x0d33,
    getParameter: (name: number) => (name === 0x0d33 ? (env.maxTexture ?? 16384) : 0),
    getExtension: (name: string) => (name === 'WEBGL_lose_context' ? { loseContext: () => (lost += 1) } : null),
  };
  HTMLCanvasElement.prototype.getContext = function getContext(kind: string, attributes?: { failIfMajorPerformanceCaveat?: boolean }) {
    if (kind !== 'webgl2') return null;
    asked.push({ attributes });
    if (env.webgl2 === false) return null;
    if (env.caveat === true && attributes?.failIfMajorPerformanceCaveat === true) return null;
    return gl;
  } as unknown as typeof realGetContext;
  if (env.deviceMemory !== undefined) Object.defineProperty(navigator, 'deviceMemory', { value: env.deviceMemory, configurable: true });
  vi.stubGlobal('matchMedia', (media: string) => ({ matches: media === '(pointer: coarse)' && env.coarse === true, media }));
}

function probeWith(env: Env, options?: { tier?: 'full' | 'lite' }): ReturnType<typeof probeVenueTier> {
  stand(env);
  return probeVenueTier(document, options);
}

describe('probeVenueTier', () => {
  it.each([
    ['no WebGL2', { webgl2: false }, 'off'],
    ['a performance caveat', { caveat: true }, 'off'],
    ['2 GB of memory', { deviceMemory: 2 }, 'off'],
    ['a coarse pointer', { coarse: true }, 'lite'],
    ['4 GB of memory', { deviceMemory: 4 }, 'lite'],
    ['a 4096 texture limit', { maxTexture: 4096 }, 'lite'],
    ['a fine pointer, 8 GB, 16384', { deviceMemory: 8, maxTexture: 16384 }, 'full'],
  ] as [string, Env, string][])('%s → %s', (_n, env, tier) => expect(probeWith(env)).toBe(tier));

  it('options.tier wins wherever WebGL2 exists, the caveat included, and the probe gives its context back', () => {
    for (const tier of ['full', 'lite'] as const) {
      for (const env of [{ caveat: true }, { deviceMemory: 2 }, { coarse: true, maxTexture: 4096 }, { deviceMemory: 8 }] as Env[]) expect([env, probeWith(env, { tier })]).toEqual([env, tier]);
      // No WebGL2 at all: off, whatever the host asks.
      expect(probeWith({ webgl2: false }, { tier })).toBe('off');
    }
    // The first context is asked for with the caveat; a refused one is asked for again only where the host gave a tier.
    probeWith({ caveat: true });
    expect(asked).toEqual([{ attributes: { failIfMajorPerformanceCaveat: true } }]);
    expect(lost).toBe(0);
    probeWith({ caveat: true }, { tier: 'lite' });
    expect(asked.map((one) => one.attributes)).toEqual([{ failIfMajorPerformanceCaveat: true }, undefined]);
    // Each context the probe was given is given back, once.
    expect(lost).toBe(1);
    probeWith({ deviceMemory: 8 });
    expect(lost).toBe(1);
    probeWith({ deviceMemory: 2 });
    expect(lost).toBe(1);
    // A tier that is neither is no tier of the host's: the probe decides.
    expect(probeWith({ caveat: true }, { tier: 'high' as unknown as 'full' })).toBe('off');
  });
});
