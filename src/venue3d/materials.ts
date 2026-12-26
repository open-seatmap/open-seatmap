// What the venue is made of, and the colours it starts from: these are the
// view's defaults, and the only colours it holds of its own; the chairs and
// the marks take the host's (`VenueColours`). Every texture is made here in
// code, 512 pixels on a side or smaller, and nothing is fetched.
//
//   upholstery   each chair's colour, roughness 0.85; on the full tier a
//                velvet: sheen 0.6, sheen roughness 0.8, its sheen the chair's
//                colour 20% toward white. A chair may glow by a share of its
//                own colour (its `glow`), which the house lights dim
//   frame        #26262b, roughness 0.55, metalness 0.1
//   carpet       #1c1c21, roughness 0.95, over a fine noise, tiled; on the
//                lite tier, which has no environment, glowing by 0.8 of its
//                own colour, for the light the environment gives the floor on
//                the full tier: the floor reads dark grey on both, and the
//                chairs' contact shadows show on it
//   riser        #141417, roughness 0.9, its nosing #2a2a2f
//   walls        #1a1a1e, roughness 0.9, pilasters #202025
//   stage deck   planks over #5a432e, roughness 0.55; its fascia, the
//                proscenium and the masking #0f0f12, roughness 1. On the
//                lite tier the deck glows by 0.1 of its own colour and
//                planks, the rest by 0.8 of theirs, for the light the
//                environment gives the stage on the full tier
//   curtain      folds from #2a2420 to #4a403a, roughness 1: a warm dark
//                grey-brown, never red, which would read as an alarm beside
//                the seats; on the lite tier glowing by 0.8 of its folds
//   parapet      #2b2a31, roughness 0.8, its rail glowing #7c766d at 0.4
//
// The renderer maps tones with three's Neutral tone mapping at an exposure of
// 1, which keeps a base colour true, and writes sRGB. On the full tier the
// room has three's RoomEnvironment as its environment, made once through a
// PMREMGenerator, in steps, at 0.25.

import {
  BackSide,
  BoxGeometry,
  Color,
  DataTexture,
  DoubleSide,
  LinearFilter,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  NeutralToneMapping,
  PerspectiveCamera,
  PMREMGenerator,
  RepeatWrapping,
  RoomEnvironment,
  ShaderChunk,
  SRGBColorSpace,
  WebGLRenderTarget,
  type Material,
  type WebGLRenderer,
} from './three';
import type { Tier } from './chair';
import { useProgram } from './programs';

/** The view's own colours. */
export const VENUE = {
  background: '#09090b',
  frame: '#26262b',
  carpet: '#1c1c21',
  riser: '#141417',
  nosing: '#2a2a2f',
  wall: '#1a1a1e',
  pilaster: '#202025',
  deck: '#5a432e',
  dark: '#0f0f12',
  curtainLow: '#2a2420',
  curtainHigh: '#4a403a',
  parapet: '#2b2a31',
  rail: '#7c766d',
  taken: '#45454c',
  pending: '#fafafa',
  dim: '#2a2a2e',
  plate: '#34343b',
  step: '#ffe3b8',
  white: '#ffffff',
  black: '#000000',
} as const;

/** The bytes of a colour written `#rrggbb`. */
const bytes = (hex: string): [number, number, number] => {
  const value = parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
};

/** How many texels are painted between two steps of the build, at most. */
export const TEXELS_PER_STEP = 16_384;

/**
 * A texture of `width` × `height` texels from a function of each texel's place, which answers its red, green, blue and
 * alpha: painted a band of rows at a time, the generator yielding after each band of at most `TEXELS_PER_STEP` texels.
 */
function* painted(width: number, height: number, texel: (x: number, y: number) => readonly number[], colour: boolean): Generator<void, DataTexture> {
  const data = new Uint8Array(width * height * 4);
  const texture = new DataTexture(data, width, height);
  const band = Math.max(1, Math.floor(TEXELS_PER_STEP / width));
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) data.set(texel(x, y), (y * width + x) * 4);
    if ((y + 1) % band === 0 || y + 1 === height) yield;
  }
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.magFilter = texture.minFilter = LinearFilter;
  if (colour) texture.colorSpace = SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/** The same numbers from 0 to 1 on every machine. */
function numbers(seed: number): () => number {
  let state = seed;
  return () => (state = (state * 16807) % 2147483647) / 2147483647;
}

/** The carpet's noise, 256 texels square: a grey near white that the carpet's colour is multiplied by. */
function* carpetNoise(): Generator<void, DataTexture> {
  const next = numbers(7);
  return yield* painted(256, 256, () => {
    const grey = 215 + 40 * next();
    return [grey, grey, grey, 255];
  }, false);
}

/** The deck's planks, 512 texels square for 4 m of deck: eight planks, each its own shade, with a joint along it and a grain. */
function* deckPlanks(): Generator<void, DataTexture> {
  const next = numbers(11);
  const shades = Array.from({ length: 8 }, () => 0.8 + 0.2 * next());
  const joints = Array.from({ length: 8 }, () => Math.floor(next() * 512));
  return yield* painted(512, 512, (x, y) => {
    const plank = y >> 6;
    const edge = (y & 63) === 0 || Math.abs(x - (joints[plank] ?? 0)) < 2;
    const grey = 255 * (shades[plank] ?? 1) * (edge ? 0.55 : 0.96 + 0.04 * Math.sin(x * 0.21 + plank * 1.7) * Math.sin(y * 0.9));
    return [grey, grey, grey, 255];
  }, false);
}

/** The curtain's folds, 512 × 64 texels: from its darker colour in a fold to its lighter on a crest, twelve folds across. */
export function* curtainFolds(): Generator<void, DataTexture> {
  const low = bytes(VENUE.curtainLow);
  const high = bytes(VENUE.curtainHigh);
  return yield* painted(512, 64, (x) => {
    const crest = Math.pow(0.5 + 0.5 * Math.sin((x / 512) * Math.PI * 24), 1.6);
    return [...low.map((value, channel) => Math.round(value + ((high[channel] ?? value) - value) * crest)), 255];
  }, true);
}

/** A soft round spot, 32 texels square: white, its alpha falling from the middle to nothing at the edge. Contact shadows and glows are drawn with it. */
export function* radialSpot(): Generator<void, DataTexture> {
  return yield* painted(32, 32, (x, y) => {
    const reach = Math.min(1, Math.hypot(x - 15.5, y - 15.5) / 16);
    return [255, 255, 255, Math.round(255 * (1 - reach) * (1 - reach))];
  }, false);
}

/** The house lights' share of the chairs' glow, which `setHouseLights` sets: one uniform for every material that glows. */
export interface HouseShare {
  value: number;
}

/**
 * The upholstery of the chairs: a velvet on the full tier, plain on the lite.
 * Each chair takes its instance's colour, glows by its `glow` share of that
 * colour times the house lights' share, and on the full tier has a sheen of
 * its own colour 20% toward white.
 */
export function upholstery(tier: Tier, house: HouseShare): MeshStandardMaterial {
  const material =
    tier === 'full'
      ? new MeshPhysicalMaterial({ roughness: 0.85, metalness: 0, sheen: 0.6, sheenRoughness: 0.8, sheenColor: new Color(VENUE.white) })
      : new MeshStandardMaterial({ roughness: 0.85, metalness: 0 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.venueHouse = house;
    shader.vertexShader = shader.vertexShader.replace('#include <common>', 'attribute float glow;\nvarying float vGlow;\n#include <common>').replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = glow;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', 'uniform float venueHouse;\nvarying float vGlow;\n#include <common>')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vColor.rgb * vGlow * venueHouse;')
      .replace('#include <lights_physical_fragment>', ShaderChunk.lights_physical_fragment.replace('material.sheenColor = sheenColor;', 'material.sheenColor = sheenColor * mix(vColor.rgb, vec3(1.0), 0.2);'));
  };
  material.customProgramCacheKey = () => 'venue-upholstery';
  return material;
}

const standard = (colour: string, roughness: number, metalness = 0): MeshStandardMaterial => new MeshStandardMaterial({ color: colour, roughness, metalness });

/**
 * Every material of the venue but the chairs' upholstery, which `upholstery` makes, and the textures they draw with, a
 * step at a time: the generator yields as its textures are painted, and so does `curtain` the first time.
 */
export function* venueMaterials(): Generator<
  void,
  { all: Material[]; textures: DataTexture[]; radial: DataTexture } & Record<
    'frame' | 'carpet' | 'riser' | 'nosing' | 'wall' | 'pilaster' | 'deck' | 'dark' | 'parapet' | 'rail' | 'tile' | 'plate' | 'decor',
    MeshStandardMaterial
  > & { step: MeshBasicMaterial; shadow: MeshBasicMaterial; curtain(): Generator<void, MeshStandardMaterial> }
> {
  const carpetMap = yield* carpetNoise();
  carpetMap.repeat.set(0.5, 0.5);
  const deckMap = yield* deckPlanks();
  deckMap.repeat.set(0.25, 0.25);
  const radial = yield* radialSpot();
  const textures = [carpetMap, deckMap, radial];
  // A wheelchair space's tile takes each instance's colour; a seat whose state is not known, a plain plate. (A comment
  // among the properties below would be kept in the built file, which the size budget counts.)
  const made = {
    frame: standard(VENUE.frame, 0.55, 0.1),
    carpet: new MeshStandardMaterial({ color: VENUE.carpet, roughness: 0.95, map: carpetMap, emissive: VENUE.carpet, emissiveIntensity: 0 }),
    decor: new MeshStandardMaterial({ color: new Color(VENUE.carpet).lerp(new Color(VENUE.white), 0.08), roughness: 0.95, map: carpetMap }),
    riser: standard(VENUE.riser, 0.9),
    nosing: standard(VENUE.nosing, 0.9),
    wall: standard(VENUE.wall, 0.9),
    pilaster: standard(VENUE.pilaster, 0.9),
    deck: new MeshStandardMaterial({ color: VENUE.deck, roughness: 0.55, map: deckMap, emissive: VENUE.deck, emissiveMap: deckMap, emissiveIntensity: 0 }),
    dark: new MeshStandardMaterial({ color: VENUE.dark, roughness: 1, emissive: VENUE.dark, emissiveIntensity: 0 }),
    parapet: standard(VENUE.parapet, 0.8),
    rail: new MeshStandardMaterial({ color: VENUE.parapet, roughness: 0.8, emissive: VENUE.rail, emissiveIntensity: 0.4 }),
    tile: standard(VENUE.white, 0.9),
    plate: standard(VENUE.plate, 0.9),
    step: new MeshBasicMaterial({ color: VENUE.step }),
    shadow: new MeshBasicMaterial({ color: VENUE.black, map: radial, transparent: true, opacity: 0.35, depthWrite: false }),
  };
  const all: Material[] = Object.values(made);
  let curtain: MeshStandardMaterial | undefined;
  return {
    ...made,
    all,
    textures,
    radial,
    *curtain() {
      if (curtain === undefined) {
        const map = yield* curtainFolds();
        textures.push(map);
        curtain = new MeshStandardMaterial({ color: VENUE.white, roughness: 1, map, emissive: VENUE.white, emissiveMap: map, emissiveIntensity: 0, side: DoubleSide });
        all.push(curtain);
      }
      return curtain;
    },
  };
}

/** Sets the renderer's colour: Neutral tone mapping at an exposure of 1, written as sRGB. */
export function toneRenderer(renderer: WebGLRenderer): void {
  renderer.toneMapping = NeutralToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.outputColorSpace = SRGBColorSpace;
}

/** The room's environment for soft reflections, made once, at once: `roomEnvironmentSteps` run to its end. */
export function roomEnvironment(renderer: WebGLRenderer): WebGLRenderTarget {
  const steps = roomEnvironmentSteps(renderer);
  for (;;) {
    const step = steps.next();
    if (step.done === true) return step.value;
  }
}

/**
 * The room's environment, a step at a time: three's RoomEnvironment drawn and blurred through a PMREMGenerator, whose
 * own parts are freed once it is made. Drawn at once, the call that draws it would compile the programs of the room's
 * parts and wait for each. So first each part of the room, and the backdrop three's generator draws behind a scene
 * with no background of its own, is compiled in a step of its own, as the generator draws it: into a render target,
 * which three draws with no tone mapping, among the room's lights (the backdrop among none); then each program is used
 * once, a step each; and the environment is drawn in a last step, which compiles only the generator's own programs.
 */
export function* roomEnvironmentSteps(renderer: WebGLRenderer): Generator<void, WebGLRenderTarget> {
  const room = new RoomEnvironment();
  const backdrop = new Mesh(new BoxGeometry(), new MeshBasicMaterial({ side: BackSide, depthWrite: false, depthTest: false }));
  const camera = new PerspectiveCamera(90, 1, 0.1, 100);
  const parts: Mesh[] = [];
  room.traverse((object) => {
    if (object instanceof Mesh) parts.push(object);
  });
  const target = new WebGLRenderTarget(1, 1);
  const materials: Material[] = [];
  for (const part of [...parts, backdrop]) {
    const before = renderer.getRenderTarget();
    renderer.setRenderTarget(target);
    renderer.compile(part, camera, part === backdrop ? null : room);
    renderer.setRenderTarget(before);
    materials.push(...[part.material as Material | Material[]].flat());
    yield;
  }
  target.dispose();
  for (const material of materials) {
    useProgram(renderer, material);
    yield;
  }
  const generator = new PMREMGenerator(renderer);
  const made = generator.fromScene(room, 0.04);
  generator.dispose();
  room.dispose();
  backdrop.geometry.dispose();
  backdrop.material.dispose();
  return made;
}
