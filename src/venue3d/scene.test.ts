// The venue's lit scene: the chairs in buckets of level and detail, their
// colours by the seats' states, the seats whose state is not known, the view
// from a seat, the contact shadows, the frames it owes, and what it frees.

import { BackSide, BufferGeometry, Color, InstancedMesh, LightShadow, Material, Matrix4, MeshBasicMaterial, Path, RenderTarget, Texture, Mesh as ThreeMesh, Vector3, type Camera, type DataTexture, type Mesh, type Object3D, type Scene, type ShaderMaterial } from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateArena } from '../samples/arena';
import { chairLod } from './chair';
import { buildVenueGeometry, type GeoSeat, type VenueGeometry } from './geometry';
import { resolveHeights } from './heights';
import { sceneSteps } from './scene';
import { COLOURS, behind, built, camera, chairsAt, drawnNow, expectColour, fakeDocument, fakeRenderer, instanceOf, instanceSeats, instances, named, sample, seatOf, show, stateOf } from './scene-rig.test';

afterEach(() => {
  vi.restoreAllMocks();
});

/** What a scene holds that it made: every geometry, material, texture and instanced mesh in it, and its lights' shadows. */
function heldBy(scene: Scene): { geometries: Set<BufferGeometry>; materials: Set<Material>; textures: Set<Texture>; meshes: Set<InstancedMesh>; shadows: Set<LightShadow> } {
  const geometries = new Set<BufferGeometry>();
  const materials = new Set<Material>();
  const textures = new Set<Texture>();
  const meshes = new Set<InstancedMesh>();
  const shadows = new Set<LightShadow>();
  scene.traverse((object: Object3D) => {
    const { geometry, material } = object as Partial<Mesh>;
    if (geometry !== undefined) geometries.add(geometry);
    for (const one of [material ?? []].flat()) materials.add(one);
    if (object instanceof InstancedMesh) meshes.add(object);
    const { shadow } = object as { shadow?: unknown };
    if (shadow instanceof LightShadow) shadows.add(shadow);
  });
  for (const material of materials) {
    const uniforms = Object.values((material as Partial<ShaderMaterial>).uniforms ?? {}).map((uniform) => uniform.value as unknown);
    for (const value of [...Object.values(material), ...uniforms]) if (value instanceof Texture) textures.add(value);
  }
  return { geometries, materials, textures, meshes, shadows };
}

/** Records every object of these kinds whose `dispose` is called from now on. */
function disposals(): { geometries: Set<unknown>; materials: Set<unknown>; textures: Set<unknown>; meshes: Set<unknown>; targets: Set<unknown>; shadows: Set<unknown> } {
  const record = <T extends object>(prototype: T, into: Set<unknown>): void => {
    const original = (prototype as unknown as { dispose: () => void }).dispose;
    vi.spyOn(prototype as unknown as { dispose: () => void }, 'dispose').mockImplementation(function (this: unknown) {
      into.add(this);
      original.call(this);
    });
  };
  const sets = { geometries: new Set(), materials: new Set(), textures: new Set(), meshes: new Set(), targets: new Set(), shadows: new Set() };
  record(BufferGeometry.prototype, sets.geometries);
  record(Material.prototype, sets.materials);
  record(Texture.prototype, sets.textures);
  record(InstancedMesh.prototype, sets.meshes);
  record(RenderTarget.prototype, sets.targets);
  record(LightShadow.prototype, sets.shadows);
  return sets;
}

describe('the scene', () => {
  it('instances are bucketed by (level, LOD), each with a bounding sphere, and no mesh turns frustum culling off', () => {
    const r = built(sample('balcony-2-levels'));
    show(r);
    const corner = seatOf(r.geometry, 'SL-A-6');
    const lods = new Set<string>();
    for (const at of [3, 12, 40]) {
      const view = behind(corner, at);
      r.scene.rebucket(view);
      const seen = new Map<string, string>();
      for (const mesh of named(r.scene.scene, 'chairs:')) {
        const [, level, lod] = mesh.name.split(':');
        if (mesh.count > 0) lods.add(`${level}:${lod}`);
        expect(mesh.boundingSphere, mesh.name).not.toBeNull();
        for (const seat of instanceSeats(mesh, r.geometry)) {
          expect(seat.levelId).toBe(level);
          expect(String(chairLod(view.position.distanceTo(new Vector3(seat.x, seat.floor, seat.z)), 'lite', seat.spacing))).toBe(lod);
          expect(seen.has(seat.id), seat.id).toBe(false);
          seen.set(seat.id, mesh.name);
          expect(mesh.boundingSphere?.containsPoint(new Vector3(seat.x, seat.floor, seat.z))).toBe(true);
        }
      }
      // Every seat a chair, but the wheelchair space, which is a tile.
      expect(seen.size).toBe(r.geometry.seats.length - 1);
      // The frame, the right armrests and the contact shadows are in the same buckets, each with its own sphere.
      for (const prefix of ['frames:', 'arms:', 'shadows:']) {
        for (const mesh of named(r.scene.scene, prefix)) {
          if (mesh.count === 0) continue;
          expect(lods.has(mesh.name.slice(prefix.length))).toBe(true);
          expect(mesh.boundingSphere, mesh.name).not.toBeNull();
          for (const seat of instanceSeats(mesh, r.geometry)) expect(mesh.boundingSphere?.containsPoint(new Vector3(seat.x, seat.floor, seat.z))).toBe(true);
        }
      }
    }
    // Both levels, and more than one level of detail on each, were drawn.
    expect([...lods].filter((bucket) => bucket.startsWith('stalls:')).length).toBeGreaterThan(1);
    expect([...lods].filter((bucket) => bucket.startsWith('balcony:')).length).toBeGreaterThan(1);
    // A row's end on its right, as its chairs face, has the right armrest, and no other chair has: one where every chair
    // is near enough for the frame, unless that end is a wheelchair space, which has no chair.
    r.scene.rebucket(behind(corner, 12));
    expect(instances(r, 'chairs:') - named(r.scene.scene, 'chairs:').filter((mesh) => mesh.name.endsWith(':2')).reduce((sum, mesh) => sum + mesh.count, 0)).toBe(r.geometry.seats.length - 1);
    const rows = new Map<string, GeoSeat[]>();
    for (const seat of r.geometry.seats) if (seat.rowId !== null) rows.set(seat.rowId, [...(rows.get(seat.rowId) ?? []), seat]);
    const rightEnds: string[] = [];
    for (const row of rows.values()) {
      const [fx, fz] = row[row.length >> 1]?.facing ?? [0, 1];
      const end = row.reduce((best, seat) => (seat.x * -fz + seat.z * fx > best.x * -fz + best.z * fx ? seat : best));
      if (!end.flags.includes('wheelchair')) rightEnds.push(end.id);
    }
    expect(rightEnds.length).toBeGreaterThan(4);
    expect(named(r.scene.scene, 'arms:').flatMap((mesh) => instanceSeats(mesh, r.geometry).map((seat) => seat.id)).sort()).toEqual(rightEnds.sort());
    r.scene.scene.traverse((object) => expect(object.frustumCulled, object.name).toBe(true));
    r.scene.dispose();
  });

  it('upholstery by state: free the twin, yours the yours colour with emissive 0.25, taken #45454c, pending #fafafa; another band under a highlight 70% toward #2a2a2e', () => {
    const r = built(sample('theatre-50'), { taken: { S1: ['S1-B-1'] } });
    const state = { ...r.state, pending: { add: ['S1-B-2'], remove: [] } };
    show(r, ['S1-B-3'], state, { focused: 'S1-C-6', hover: 'S1-C-5' });
    r.scene.rebucket(behind(seatOf(r.geometry, 'S1-B-5'), 10));
    const look = (id: string): { colour: Color; glow: number } => {
      const [found] = instanceOf(r, 'chairs:', id);
      if (found === undefined) throw new Error(`no chair at ${id}`);
      const colour = new Color();
      found.mesh.getColorAt(found.index, colour);
      return { colour, glow: found.mesh.geometry.getAttribute('glow').getX(found.index) };
    };
    const twinA = new Color(COLOURS.chairs.A);
    const twinB = new Color(COLOURS.chairs.B);
    const cases: [string, Color, number][] = [
      ['S1-B-4', twinA, 0],
      ['S1-B-3', new Color(COLOURS.yours), 0.25],
      ['S1-B-1', new Color('#45454c'), 0],
      ['S1-B-2', new Color('#fafafa'), 0],
      // Under a mouse: the twin 30% toward white, emissive 0.10; with the focus: the twin, emissive 0.10.
      ['S1-C-5', twinA.clone().lerp(new Color(1, 1, 1), 0.3), 0.1],
      ['S1-C-6', twinA, 0.1],
      ['S2-D-4', twinB, 0],
    ];
    for (const [id, colour, glow] of cases) {
      expectColour(look(id).colour, colour, id);
      expect(look(id).glow, id).toBeCloseTo(glow, 6);
    }
    // A wheelchair space has no chair: a tile in its colour at 85% over the carpet.
    expect(chairsAt(r, 'S1-A-1')).toBe(0);
    const [tile] = instanceOf(r, 'tiles:', 'S1-A-1');
    const tiled = new Color();
    tile?.mesh.getColorAt(tile.index, tiled);
    expectColour(tiled, new Color('#1c1c21').lerp(twinA, 0.85), 'S1-A-1');
    // Band B highlighted: band A's free seats 70% toward #2a2a2e, B's as they were, and the taken and the buyer's seats too.
    show(r, ['S1-B-3'], state, { highlight: 'B' });
    expectColour(look('S1-B-4').colour, twinA.clone().lerp(new Color('#2a2a2e'), 0.7), 'S1-B-4 under B');
    expectColour(look('S2-D-4').colour, twinB, 'S2-D-4 under B');
    expectColour(look('S1-B-1').colour, new Color('#45454c'), 'S1-B-1 under B');
    expectColour(look('S1-B-3').colour, new Color(COLOURS.yours), 'S1-B-3 under B');
    r.scene.dispose();
  });

  it('a place with no taken entry draws no chair coloured free', () => {
    const r = built(sample('theatre-50'), { unknown: ['S2'] });
    show(r, ['S2-E-2']);
    r.scene.rebucket(behind(seatOf(r.geometry, 'S2-D-5'), 10));
    const circle = r.geometry.seats.filter((seat) => seat.placeId === 'S2');
    expect(circle).toHaveLength(20);
    for (const seat of circle) if (seat.id !== 'S2-E-2') expect(chairsAt(r, seat.id), seat.id).toBe(0);
    // Flat plates of their footprint instead, one at each of them; the buyer's own seat there is the buyer's chair.
    const plated = named(r.scene.scene, 'plates:').flatMap((mesh) => instanceSeats(mesh, r.geometry).map((seat) => seat.id));
    expect(plated.sort()).toEqual(circle.map((seat) => seat.id).filter((id) => id !== 'S2-E-2').sort());
    expect(chairsAt(r, 'S2-E-2')).toBe(1);
    // Once the store keeps the place's taken seats, they are chairs, and no plate is left.
    show(r, ['S2-E-2'], stateOf(sample('theatre-50')));
    for (const seat of circle) expect(chairsAt(r, seat.id), seat.id).toBe(1);
    expect(instances(r, 'plates:')).toBe(0);
    r.scene.dispose();

    // A wheelchair space of such a place is a plate too, never its tile in its band's colour, which is how a free one looks.
    const spaces = built(sample('theatre-50'), { unknown: ['S1'] });
    show(spaces);
    spaces.scene.rebucket(behind(seatOf(spaces.geometry, 'S1-B-3'), 10));
    expect(seatOf(spaces.geometry, 'S1-A-1').flags).toContain('wheelchair');
    expect(instanceOf(spaces, 'tiles:', 'S1-A-1')).toHaveLength(0);
    expect(instanceOf(spaces, 'figures:', 'S1-A-1')).toHaveLength(0);
    expect(instanceOf(spaces, 'plates:', 'S1-A-1')).toHaveLength(1);
    expect(instances(spaces, 'tiles:')).toBe(0);
    spaces.scene.dispose();
  });

  it("the viewed seat's own chair is hidden in the seat view; the chair in front is not", () => {
    const r = built(sample('theatre-50'));
    show(r);
    const seat = seatOf(r.geometry, 'S1-B-3');
    const stage = r.geometry.stageFocus ?? [0, 0];
    r.scene.setView('seat', 'S1-B-3', new Set(['main']));
    r.scene.rebucket(camera([seat.x, seat.floor + 1.15, seat.z], [stage[0], seat.floor + 1.2, stage[1]]));
    expect(chairsAt(r, 'S1-B-3')).toBe(0);
    expect(instanceOf(r, 'shadows:', 'S1-B-3')).toHaveLength(0);
    expect(chairsAt(r, 'S1-A-3')).toBe(1);
    expect(chairsAt(r, 'S1-B-4')).toBe(1);
    r.scene.setView('overview', null, new Set(['main']));
    r.scene.rebucket(behind(seat, 10));
    expect(chairsAt(r, 'S1-B-3')).toBe(1);
    r.scene.dispose();

    // In the overview, a level that is not shown draws nothing of its own.
    const two = built(sample('balcony-2-levels'));
    show(two);
    two.scene.setView('overview', null, new Set(['stalls']));
    two.scene.rebucket(behind(seatOf(two.geometry, 'SL-B-3'), 12));
    for (const mesh of named(two.scene.scene, '')) {
      const level = mesh.name.split(':')[1];
      if (level === 'balcony') expect(drawnNow(mesh), mesh.name).toBe(false);
    }
    expect(named(two.scene.scene, 'chairs:stalls:').some((mesh) => mesh.count > 0 && drawnNow(mesh))).toBe(true);
    two.scene.dispose();
  });

  it('every chair has a contact shadow on both tiers: one instanced quad per chair under it, transparent, depthWrite false, freed by dispose', () => {
    for (const tier of ['lite', 'full'] as const) {
      const r = built(sample('theatre-50'), { tier });
      show(r);
      r.scene.rebucket(behind(seatOf(r.geometry, 'S1-C-5'), 12));
      // 50 seats, and the wheelchair space is a tile, not a chair.
      expect(instances(r, 'chairs:'), tier).toBe(49);
      expect(instances(r, 'shadows:'), tier).toBe(49);
      const shadows = named(r.scene.scene, 'shadows:').filter((mesh) => mesh.count > 0);
      for (const mesh of shadows) {
        const material = mesh.material as MeshBasicMaterial;
        expect(material.transparent).toBe(true);
        expect(material.depthWrite).toBe(false);
        expect(material.opacity).toBeCloseTo(0.35, 9);
        expectColour(material.color, new Color(0, 0, 0));
        expect(material.map).not.toBeNull();
        mesh.geometry.computeBoundingBox();
        const size = mesh.geometry.boundingBox?.getSize(new Vector3());
        expect(size?.x).toBeCloseTo(0.62, 6);
        expect(size?.z).toBeCloseTo(0.62, 6);
        expect(size?.y).toBeCloseTo(0, 6);
        // Under the chair of each seat: the seats of the shadows are the seats of the chairs of the bucket.
        const chairs = named(r.scene.scene, `chairs:${mesh.name.slice('shadows:'.length)}`)[0];
        expect(chairs).toBeDefined();
        if (chairs !== undefined) expect(instanceSeats(mesh, r.geometry).map((seat) => seat.id)).toEqual(instanceSeats(chairs, r.geometry).map((seat) => seat.id));
      }
      const made = shadows.flatMap((mesh) => [mesh.geometry, mesh.material as MeshBasicMaterial]);
      const maps = shadows.map((mesh) => (mesh.material as MeshBasicMaterial).map);
      const freed = disposals();
      r.scene.dispose();
      for (const one of made) expect(freed.geometries.has(one) || freed.materials.has(one), tier).toBe(true);
      for (const map of maps) expect(freed.textures.has(map), tier).toBe(true);
      for (const mesh of shadows) expect(freed.meshes.has(mesh), tier).toBe(true);
      vi.restoreAllMocks();
    }
  });

  it('no frame is owed while nothing changes; under reduced motion the pulse ring owes none', () => {
    let reduced = false;
    const r = built(sample('theatre-50'), { reducedMotion: () => reduced });
    expect(show(r)).toBe(true);
    // A new function of the same states, and the same function again: no frame.
    expect(show(r)).toBe(false);
    const none = new Set<string>();
    const states = (): 'free' => 'free';
    expect(r.scene.update(states, none, null, null, null)).toBe(false);
    expect(r.scene.update(states, none, null, null, null)).toBe(false);
    expect(show(r, [], r.state, { highlight: 'A' })).toBe(true);
    expect(show(r, [], r.state, { highlight: 'A' })).toBe(false);
    // A seat held: its floor ring pulses, so every frame is owed, unless motion is reduced.
    expect(show(r, ['S1-B-3'])).toBe(true);
    expect(show(r, ['S1-B-3'])).toBe(true);
    reduced = true;
    expect(show(r, ['S1-B-3'])).toBe(false);
    expect(show(r, ['S1-B-3'])).toBe(false);
    // In the view from the one held seat, its ring would lie under the camera, where it is not seen: it is not drawn, and
    // no frame is owed for it. Another held seat's ring is in sight, and pulses.
    reduced = false;
    r.scene.setView('seat', 'S1-B-3', new Set(['main']));
    expect(show(r, ['S1-B-3'])).toBe(false);
    expect(show(r, ['S1-B-3'])).toBe(false);
    expect(instances(r, 'rings')).toBe(0);
    expect(show(r, ['S1-B-3', 'S1-C-5'])).toBe(true);
    expect(show(r, ['S1-B-3', 'S1-C-5'])).toBe(true);
    expect(named(r.scene.scene, 'rings').flatMap((mesh) => instanceSeats(mesh, r.geometry).map((seat) => seat.id))).toEqual(['S1-C-5']);
    // Back in the overview, the seat's ring is drawn again.
    r.scene.setView('overview', null, new Set(['main']));
    expect(instances(r, 'rings')).toBe(2);
    r.scene.dispose();
  });

  it('builds the 30,000 seats of the arena in steps: none places more than 500 seats or the ends of 250 rows, or paints more than 16,384 texels', () => {
    const state = stateOf(generateArena());
    const geometry = buildVenueGeometry(state, resolveHeights(state));
    expect(geometry.seats).toHaveLength(30_000);
    expect(geometry.treads.length).toBeGreaterThanOrEqual(1_000);
    // A seat's place is a transform composed, and so is each end of a row's tread, where its step light stands. A texture
    // is painted into the data it was made with, which is what is counted: its texels painted so far.
    const composed = vi.spyOn(Matrix4.prototype, 'compose');
    const images = vi.spyOn(Texture.prototype, 'image', 'set');
    const painted = (): number => {
      let sum = 0;
      for (const texture of new Set(images.mock.contexts)) {
        const { data } = (texture as DataTexture).image as { data: Uint8Array };
        for (let at = 3; at < data.length; at += 4) if (data[at] !== 0) sum += 1;
      }
      return sum;
    };
    const steps = sceneSteps(geometry, { tier: 'full', colours: COLOURS, reducedMotion: () => false, doc: fakeDocument().doc, renderer: fakeRenderer() });
    const places: number[] = [];
    const texels: number[] = [];
    for (;;) {
      const [composedBefore, paintedBefore] = [composed.mock.calls.length, painted()];
      const step = steps.next();
      places.push(composed.mock.calls.length - composedBefore);
      texels.push(painted() - paintedBefore);
      if (step.done === true) {
        step.value.dispose();
        break;
      }
    }
    // Every seat placed and every texture painted, over the steps: what is counted is the work.
    expect(places.reduce((sum, one) => sum + one, 0)).toBeGreaterThanOrEqual(30_000 + 2 * geometry.treads.length);
    expect(texels.reduce((sum, one) => sum + one, 0)).toBeGreaterThan(512 * 512 + 256 * 256);
    expect(Math.max(...places)).toBeLessThanOrEqual(500);
    expect(Math.max(...texels)).toBeLessThanOrEqual(16_384);
  });

  it('builds a level of 1,000 tables and 200 each of parapets, areas, walls and decorations in steps: none makes more than 20 tables, joins more than 20 of their parts, or lays more than 500 points of outlines but for the last shape', () => {
    const geometryOf = (name: string): VenueGeometry => {
      const state = stateOf(sample(name));
      return buildVenueGeometry(state, resolveHeights(state));
    };
    // club-12's table, every other copy with a rectangular top, and its standing area; a parapet and the wall of
    // balcony-2-levels and the decoration of edges, each copied onto club-12's level.
    const club = geometryOf('club-12');
    const balcony = geometryOf('balcony-2-levels');
    const [table, area, parapet, wall, decor] = [club.tables[0], club.areas[0], balcony.parapets[0], balcony.walls[0], geometryOf('edges').decor[0]];
    if (table === undefined || area === undefined || parapet === undefined || wall === undefined || decor === undefined) throw new Error('a sample has lost a part');
    const { levelId } = table;
    const copies = <T>(made: (k: number) => T, count = 200): T[] => Array.from({ length: count }, (_, k) => made(k));
    const geometry: VenueGeometry = {
      ...club,
      tables: copies((k) => ({ ...table, id: `T${k}`, round: k % 2 === 0, radius: k % 2 === 0 ? table.radius : 0 }), 1_000),
      parapets: copies(() => ({ ...parapet, levelId })),
      areas: copies((k) => ({ ...area, id: `A${k}` })),
      walls: copies((k) => ({ ...wall, levelId, shapeIndex: k })),
      decor: copies((k) => ({ ...decor, levelId, shapeIndex: k })),
    };
    // A table's top and its pedestal are each made and placed where the table stands, and each is freed once it is
    // joined into the level's one geometry of tops or of pedestals. An outline is laid as a shape made from its points.
    const placed = vi.spyOn(BufferGeometry.prototype, 'translate');
    const freed = vi.spyOn(BufferGeometry.prototype, 'dispose');
    const outlined = vi.spyOn(Path.prototype, 'setFromPoints');
    const tableParts = (made: unknown[]): number => made.filter((one) => ['CylinderGeometry', 'RoundedBoxGeometry'].includes((one as BufferGeometry).type)).length;
    const steps = sceneSteps(geometry, { tier: 'full', colours: COLOURS, reducedMotion: () => false, doc: fakeDocument().doc, renderer: fakeRenderer() });
    const made: number[] = [];
    const joined: number[] = [];
    const laid: number[] = [];
    for (;;) {
      const [placedBefore, freedBefore, outlinedBefore] = [placed.mock.contexts.length, freed.mock.contexts.length, outlined.mock.calls.length];
      const step = steps.next();
      made.push(tableParts(placed.mock.contexts.slice(placedBefore)));
      joined.push(tableParts(freed.mock.contexts.slice(freedBefore)));
      laid.push(outlined.mock.calls.slice(outlinedBefore).reduce((sum, [points]) => sum + points.length, 0));
      if (step.done === true) {
        expect(step.value.scene.getObjectsByProperty('name', 'tables')).toHaveLength(1);
        expect(step.value.scene.getObjectsByProperty('name', 'pedestals')).toHaveLength(1);
        step.value.dispose();
        break;
      }
    }
    // Every table made and joined, and every outline laid, over the steps: what is counted is the work.
    const sum = (counts: number[]): number => counts.reduce((total, one) => total + one, 0);
    expect(sum(made)).toBeGreaterThanOrEqual(2 * 1_000);
    expect(sum(joined)).toBeGreaterThanOrEqual(2 * 1_000);
    expect(sum(laid)).toBeGreaterThanOrEqual((200 * (parapet.under.outline.length + area.outline.length + wall.outline.length + decor.outline.length)) / 2);
    // A table's top and pedestal; a shape's outline, and a parapet's path as well, counted against the 500 points.
    expect(Math.max(...made)).toBeLessThanOrEqual(2 * 20);
    expect(Math.max(...joined)).toBeLessThanOrEqual(20);
    expect(Math.max(...laid)).toBeLessThanOrEqual(500 + Math.max(parapet.path.length + parapet.under.outline.length, area.outline.length, wall.outline.length, decor.outline.length) / 2);
  });

  it("makes the full tier's room environment in steps: each part of the room, and the backdrop three's generator draws behind it, compiled in a step of its own, into a render target among the room's lights; each of their programs used in a step of its own; and the environment drawn in a step that compiles and uses none", () => {
    const state = stateOf(sample('theatre-50'));
    const geometry = buildVenueGeometry(state, resolveHeights(state));
    // A renderer that logs, with the step of the build it came in, each tree compiled (with the scene whose lights it is
    // compiled among, and the render target then), each material whose program is used, and each draw.
    type Logged = { kind: 'compile'; root: Object3D; scene: Object3D; target: unknown } | { kind: 'use'; material: Material } | { kind: 'draw'; scene: Object3D };
    const log: (Logged & { step: number })[] = [];
    let step = 0;
    let target: unknown = null;
    const renderer = Object.assign(fakeRenderer(), {
      getRenderTarget: () => target,
      setRenderTarget: (next: unknown) => {
        target = next;
      },
      compile: (...[root, , scene]: [Object3D, Camera, (Object3D | null)?]) => {
        log.push({ kind: 'compile', root, scene: scene ?? root, target, step });
      },
      render: (scene: Object3D) => {
        log.push({ kind: 'draw', scene, step });
      },
      properties: { get: (material: Material) => ({ currentProgram: { getUniforms: () => log.push({ kind: 'use', material, step }), getAttributes: () => undefined } }) },
    });
    const steps = sceneSteps(geometry, { tier: 'full', colours: COLOURS, reducedMotion: () => false, doc: fakeDocument().doc, renderer });
    for (;;) {
      const next = steps.next();
      if (next.done === true) {
        expect(next.value.scene.environment).not.toBeNull();
        next.value.dispose();
        break;
      }
      step += 1;
    }
    const parts: Mesh[] = [];
    new RoomEnvironment().traverse((object) => {
      if (object instanceof ThreeMesh) parts.push(object);
    });
    expect(parts.length).toBeGreaterThanOrEqual(4);
    // Every part of the room compiled among the room's lights, and the backdrop alone, as the generator draws each.
    const compiled = log.flatMap((one) => (one.kind === 'compile' ? [one] : []));
    expect(compiled).toHaveLength(parts.length + 1);
    expect(compiled.filter((one) => one.scene instanceof RoomEnvironment && one.root.parent === one.scene)).toHaveLength(parts.length);
    const backdrops = compiled.filter((one) => one.scene === one.root);
    expect(backdrops).toHaveLength(1);
    const backdrop = backdrops[0]?.root;
    expect(backdrop).toBeInstanceOf(ThreeMesh);
    const backdropMaterial = (backdrop as Mesh).material as Material;
    expect([backdropMaterial.type, backdropMaterial.side]).toEqual(['MeshBasicMaterial', BackSide]);
    // Into a render target, which three draws with no tone mapping, and the generator draws into one; a step each.
    expect(compiled.filter((one) => one.target === null)).toEqual([]);
    expect(new Set(compiled.map((one) => one.step)).size).toBe(compiled.length);
    // Each program then used once, a step each, after every compile.
    const materials = compiled.flatMap((one) => [(one.root as Mesh).material].flat());
    const used = log.flatMap((one) => (one.kind === 'use' ? [one] : []));
    expect(used.map((one) => one.material)).toEqual(materials);
    expect(new Set(used.map((one) => one.step)).size).toBe(used.length);
    expect(Math.min(...used.map((one) => one.step))).toBeGreaterThan(Math.max(...compiled.map((one) => one.step)));
    // The environment drawn and blurred last, in a step of its own that compiles and uses nothing.
    const drawn = log.flatMap((one) => (one.kind === 'draw' ? [one] : []));
    expect(drawn.length).toBeGreaterThanOrEqual(6);
    const drawStep = (drawn[0] as { step: number }).step;
    expect(drawn.filter((one) => one.step !== drawStep)).toEqual([]);
    expect(drawStep).toBeGreaterThan(Math.max(...used.map((one) => one.step)));
    expect(log.filter((one) => one.step === drawStep && one.kind !== 'draw')).toEqual([]);
  });

  it('dispose frees every geometry, material and texture it made', () => {
    for (const [name, tier] of [
      ['theatre-50', 'full'],
      ['balcony-2-levels', 'lite'],
      ['club-12', 'full'],
    ] as const) {
      const r = built(sample(name), { tier, taken: { S1: ['S1-B-1', 'S1-B-2'] } });
      const first = r.geometry.seats[3];
      if (first === undefined) throw new Error('no seat');
      show(r, [first.id], r.state, { focused: r.geometry.seats[5]?.id });
      r.scene.rebucket(behind(first, 8));
      const held = heldBy(r.scene.scene);
      const environment = r.scene.scene.environment;
      const freed = disposals();
      r.scene.dispose();
      const textures = [...held.textures].filter((texture) => texture !== environment);
      expect(held.geometries.size, name).toBeGreaterThan(10);
      expect(textures.length, name).toBeGreaterThanOrEqual(4);
      // Every one it holds is freed: as many freed as it holds.
      expect([...held.geometries].filter((one) => freed.geometries.has(one)).length, name).toBe(held.geometries.size);
      expect([...held.materials].filter((one) => freed.materials.has(one)).length, name).toBe(held.materials.size);
      expect(textures.filter((one) => freed.textures.has(one)).length, name).toBe(textures.length);
      expect([...held.meshes].filter((one) => freed.meshes.has(one)).length, name).toBe(held.meshes.size);
      expect([...held.shadows].filter((one) => freed.shadows.has(one)).length, name).toBe(held.shadows.size);
      // The room's environment is a render target the scene made on the full tier: freed with it.
      if (tier === 'full') {
        expect(environment).not.toBeNull();
        expect([...freed.targets].some((target) => (target as RenderTarget).texture === environment), name).toBe(true);
      } else expect(environment).toBeNull();
      vi.restoreAllMocks();
    }
  });
});
