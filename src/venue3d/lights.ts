// The lights of the venue, in three's physical units, as a theatre at rest is
// lit: the seating floor dark grey rather than black, the chairs given form
// from above, the stage the brightest place, and the buyer's seat picked out.
//
//   house ambient  a hemisphere, sky #8a96aa, ground #0b0b0d, 0.8
//   house light    directional, #fff1e0, 1.2, above and behind the
//                  audience, aimed at the middle of the seats; on the full
//                  tier its 1024² shadow map is fitted to the seats, soft
//                  (radius 4), bias −0.0005, normal bias 0.02
//   stage key      a spot, #ffe2bd, 34°, penumbra 0.7, decay 2, 40 cd, from
//                  the lighting bar to 1.2 m above the stage's middle, where
//                  the view from a seat looks, so that it lights the back
//                  curtain the front rows see as well as the deck; a 512²
//                  shadow map on the full tier, of the deck alone: its camera
//                  is fitted to the deck, so that no chair is drawn into it
//   apron fill     a point, #ffd7a8, decay 2, 6 cd, 1.4 m up and 1.4 m in
//                  front of the stage's edge
//   follow spot    a spot, #fff1dc, 6°, decay 2, from the lighting bar to the
//                  seat held last, bright enough that its chair is the
//                  brightest seat (0.9 lux at the seat over the rest); 0 with
//                  nothing held
//   sconces        glowing points, #fff0da, with soft glows, #ffcf9a at 0.55,
//                  on the side walls every pilaster, 3.0 m up (3.6 m beside a
//                  raised floor): they light nothing
//
// The house lights (the ambient, the house light and the sconces) fall to a
// share in the view from a seat; the stage's do not change. three removed its
// PCFSoft shadow maps: PCF with a radius is the soft one now.

import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  DirectionalLight,
  Group,
  HemisphereLight,
  Light,
  PCFShadowMap,
  PointLight,
  Points,
  PointsMaterial,
  SpotLight,
  Vector3,
  type Texture,
  type WebGLRenderer,
} from './three';
import type { GeoSeat, VenueGeometry } from './geometry';

const LIGHT = {
  sky: '#8a96aa',
  ground: '#0b0b0d',
  house: '#fff1e0',
  key: '#ffe2bd',
  apron: '#ffd7a8',
  follow: '#fff1dc',
  sconce: '#fff0da',
  glow: '#ffcf9a',
} as const;
const AMBIENT = 0.8;
const HOUSE = 1.2;
const KEY = 40;
/**
 * How far above the deck's middle the stage key is aimed: where the view from a seat looks over a stage less than 3 m
 * deep (`seatLook`). On theatre-50, aimed at the deck itself, it gave the back curtain behind the deck, which the front
 * rows look at, 0.3 lux 1 m above the deck and none 1.5 m above it; aimed here, it gives those points 1.4 and 1.2 lux,
 * the deck's middle 99% of what it had and the middle of the stage's front edge 62%.
 */
const KEY_AIM = 1.2;
const APRON = 6;
/** The follow spot's illuminance at its seat, in lux, over what the seat has already: its intensity is this times the distance squared. */
const FOLLOW_LUX = 0.9;
const GLOW = 0.55;

/**
 * Fits a spot's shadow camera to a deck, an outline of X and Z pairs raised from `base` to `top`: the window of its view,
 * off its axis where the deck is, as narrow as holds the deck seen from where the spot hangs, its far plane just past
 * the deck and its near plane halfway to it. Its shadow map then holds the deck and what stands on it up to half the
 * spot's height over it, and no chair in front of the stage or under the lighting bar.
 */
function fitToDeck(light: SpotLight, outline: readonly number[], base: number, top: number): void {
  const { camera } = light.shadow;
  camera.position.copy(light.position);
  camera.lookAt(light.target.position);
  camera.updateMatrixWorld();
  // The deck's extent on the plane one metre in front of the camera, and how near and how far it reaches.
  let [left, right, low, high, near, far] = [Infinity, -Infinity, Infinity, -Infinity, Infinity, 0];
  const point = new Vector3();
  for (let k = 0; k + 1 < outline.length; k += 2) {
    for (const y of [base, top]) {
      camera.worldToLocal(point.set(outline[k] ?? 0, y, outline[k + 1] ?? 0));
      const depth = -point.z;
      if (depth <= 0) continue;
      [left, right] = [Math.min(left, point.x / depth), Math.max(right, point.x / depth)];
      [low, high] = [Math.min(low, point.y / depth), Math.max(high, point.y / depth)];
      [near, far] = [Math.min(near, depth), Math.max(far, depth)];
    }
  }
  if (!(far > 0 && right > left && high > low)) return;
  [left, right, low, high] = [left - 0.01, right + 0.01, low - 0.01, high + 0.01];
  // A frustum about the axis that holds the window, and the window within it.
  const half = Math.max(-low, high);
  const wide = Math.max(-left, right) / half;
  light.shadow.focus = Math.atan(half) / light.angle;
  light.shadow.aspect = wide;
  camera.near = Math.max(0.1, near / 2);
  camera.far = far + 0.25;
  camera.setViewOffset(2 * wide * half, 2 * half, left + wide * half, half - high, right - left, high - low);
}

export interface VenueLights {
  group: Group;
  /** Turns the shadow maps of the house light and the stage key on or off, on the renderer too. */
  setShadows(on: boolean, renderer: WebGLRenderer): void;
  /** Aims the follow spot at a seat, or puts it out. */
  follow(seat: GeoSeat | null): void;
  /** The house lights' share: 1 normally, less in the view from a seat. */
  setHouse(share: number): void;
  dispose(): void;
}

/** The lights of a venue; `radial` is the soft spot the sconces' glows are drawn with. */
export function createLights(geometry: VenueGeometry, radial: Texture): VenueLights {
  const group = new Group();
  const { room, stage } = geometry;
  // The middle of the seats, and how far they spread from it.
  let [cx, cy, cz] = [(room.minX + room.maxX) / 2, room.floor, (room.minZ + room.maxZ) / 2];
  if (geometry.seats.length > 0) {
    [cx, cy, cz] = [0, 0, 0];
    for (const seat of geometry.seats) {
      cx += seat.x / geometry.seats.length;
      cy += seat.floor / geometry.seats.length;
      cz += seat.z / geometry.seats.length;
    }
  }
  let spread = 1;
  for (const seat of geometry.seats) spread = Math.max(spread, Math.hypot(seat.x - cx, seat.floor - cy, seat.z - cz));
  // Away from the stage, along the floor: where the audience's backs are.
  const focus = geometry.stageFocus ?? [cx, room.minZ];
  const away = Math.hypot(cx - focus[0], cz - focus[1]);
  const [bx, bz] = away > 1e-6 ? [(cx - focus[0]) / away, (cz - focus[1]) / away] : [0, 1];

  const ambient = new HemisphereLight(LIGHT.sky, LIGHT.ground, AMBIENT);
  ambient.name = 'ambient';
  const house = new DirectionalLight(LIGHT.house, HOUSE);
  house.name = 'house';
  const reach = spread + 8;
  house.position.set(cx + bx * reach * 0.6, cy + reach * 0.8, cz + bz * reach * 0.6);
  house.target.position.set(cx, cy, cz);
  const box = house.shadow.camera;
  box.left = box.bottom = -(spread + 1);
  box.right = box.top = spread + 1;
  box.near = Math.max(0.1, reach - spread - 2);
  box.far = reach + spread + 2;
  house.shadow.mapSize.set(1024, 1024);
  house.shadow.radius = 4;
  house.shadow.bias = -0.0005;
  house.shadow.normalBias = 0.02;
  group.add(ambient, house, house.target);

  // The lighting bar, where the stage's spots hang: the proscenium's, else above the stage's front, else above the room's front.
  const bar = stage?.proscenium?.bar;
  const front = stage === null ? null : ([(stage.front[0] + stage.front[2]) / 2, (stage.front[1] + stage.front[3]) / 2] as const);
  const hang: [number, number, number] =
    bar !== undefined && stage?.proscenium !== null && stage?.proscenium !== undefined
      ? [(bar[0] + bar[2]) / 2, stage.proscenium.barHeight, (bar[1] + bar[3]) / 2]
      : stage !== null && front !== null
        ? [front[0] - stage.upstage[0] * 1.5, stage.top + 5, front[1] - stage.upstage[1] * 1.5]
        : [focus[0], room.ceiling - 0.5, focus[1]];
  let key: SpotLight | null = null;
  if (stage !== null && front !== null) {
    key = new SpotLight(LIGHT.key, KEY, 0, (34 * Math.PI) / 180, 0.7, 2);
    key.name = 'key';
    key.position.set(...hang);
    key.target.position.set(stage.focus[0], stage.top + KEY_AIM, stage.focus[1]);
    key.shadow.mapSize.set(512, 512);
    fitToDeck(key, [...stage.outline, ...(stage.extension ?? [])], stage.base, stage.top);
    const apron = new PointLight(LIGHT.apron, APRON, 0, 2);
    apron.name = 'apron';
    apron.position.set(front[0] - stage.upstage[0] * 1.4, stage.base + 1.4, front[1] - stage.upstage[1] * 1.4);
    group.add(key, key.target, apron);
  }

  const spot = new SpotLight(LIGHT.follow, 0, 0, (6 * Math.PI) / 180, 0.3, 2);
  spot.name = 'follow';
  spot.position.set(...hang);
  group.add(spot, spot.target);

  // The sconces, at each pilaster of either side wall, and their glows.
  const raised = geometry.parapets.map((parapet) => {
    const zs = parapet.path.filter((_, index) => index % 2 === 1);
    return [Math.min(...zs) - 1, Math.max(...zs) + 1];
  });
  const places: number[] = [];
  for (const x of [room.minX + 0.08, room.maxX - 0.08]) {
    for (const z of room.pilasters) places.push(x, room.floor + (raised.some(([from = 0, to = 0]) => z >= from && z <= to) ? 3.6 : 3), z);
  }
  const lamps = new BufferGeometry();
  lamps.setAttribute('position', new BufferAttribute(new Float32Array(places), 3));
  const sconce = new PointsMaterial({ color: LIGHT.sconce, size: 0.14, transparent: true });
  const glow = new PointsMaterial({ color: LIGHT.glow, size: 0.9, map: radial, transparent: true, opacity: GLOW, blending: AdditiveBlending, depthWrite: false });
  const sconces = new Points(lamps, sconce);
  const glows = new Points(lamps, glow);
  sconces.name = 'sconces';
  glows.name = 'glows';
  group.add(sconces, glows);

  return {
    group,
    setShadows(on, renderer) {
      renderer.shadowMap.enabled = on;
      renderer.shadowMap.type = PCFShadowMap;
      house.castShadow = on;
      if (key !== null) key.castShadow = on;
    },
    follow(seat) {
      if (seat === null) {
        spot.intensity = 0;
        return;
      }
      spot.target.position.set(seat.x, seat.floor + 0.5, seat.z);
      spot.intensity = FOLLOW_LUX * spot.position.distanceToSquared(spot.target.position);
    },
    setHouse(share) {
      ambient.intensity = AMBIENT * share;
      house.intensity = HOUSE * share;
      sconce.opacity = share;
      glow.opacity = GLOW * share;
    },
    dispose() {
      lamps.dispose();
      sconce.dispose();
      glow.dispose();
      group.traverse((object) => {
        if (object instanceof Light) object.dispose();
      });
    },
  };
}
