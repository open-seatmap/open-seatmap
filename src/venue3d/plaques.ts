// The plaques: what the map draws in or around a seat's mark, shown in 3D
// over the seat, so that no state is told by a chair's colour alone. Each is
// the map's own mark (`drawMark`), drawn once into one atlas of 512 × 128
// pixels, eight cells of 64 across and two down, and all of them are one
// draw: points that always face the camera.
//
// A plaque stands 0.06 m over the top of its chair's back, or over a
// wheelchair space's tile, and is 0.45 of the pitch between seats on the
// screen, from 10 to 18 CSS pixels; under a pitch of 10 pixels it is not
// drawn, nor in the view from a seat. A seat with a state's plaque and a
// flag's has both side by side from a pitch of 24 pixels, and the state's
// alone below that.

import { BufferAttribute, BufferGeometry, CanvasTexture, Points, SRGBColorSpace, ShaderMaterial, type Sphere, type Texture } from './three';
import { drawMark, type MarkColours, type MarkState } from '../picker/index';
import { VENUE } from './materials';

/** The cell of each plaque in the atlas, and of the white wheelchair figure a space's tile carries. */
export const PLAQUE = { taken: 0, yours: 1, pending: 2, releasing: 3, focused: 4, wheelchair: 5, companion: 6, restricted: 7, figure: 8 } as const;

/** The mark of each cell, in the order of `PLAQUE`: its state and flags. */
const MARKS: readonly (readonly [MarkState, readonly ('wheelchair' | 'companion' | 'restricted_view')[]])[] = [
  ['taken', []],
  ['yours', []],
  ['pending', []],
  ['releasing', []],
  ['focused', []],
  ['free', ['wheelchair']],
  ['free', ['companion']],
  ['free', ['restricted_view']],
  ['free', ['wheelchair']],
];
const CELL = 64;
/** A mark's radius in its cell, which leaves its ring room inside the cell. */
const RADIUS = 19;

/** The size a plaque is drawn at for a pitch between seats on the screen, in CSS pixels: 0 where it is not drawn. */
export function plaqueSize(pitchPx: number): number {
  return pitchPx < 10 ? 0 : Math.min(18, Math.max(10, 0.45 * pitchPx));
}

/** The atlas of the plaques, drawn on a canvas of `doc` with the map's marks in the host's colours. The figure is white on nothing. */
export function plaqueAtlas(doc: Document, colours: MarkColours): CanvasTexture {
  const canvas = doc.createElement('canvas');
  canvas.width = 8 * CELL;
  canvas.height = 2 * CELL;
  const context = canvas.getContext('2d');
  if (context !== null) {
    MARKS.forEach(([state, flags], cell) => {
      const own = cell === PLAQUE.figure ? { ...colours, fill: 'rgba(0, 0, 0, 0)', background: VENUE.white } : colours;
      drawMark(context, ((cell % 8) + 0.5) * CELL, (Math.floor(cell / 8) + 0.5) * CELL, RADIUS, { state, flags, colours: own });
    });
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

/** The UV of a corner of an atlas's cell: what a quad that shows the cell takes, with V up as a canvas texture has it. */
export const cellUv = (cell: number, u: number, v: number): [number, number] => [((cell % 8) + u) / 8, 1 - (Math.floor(cell / 8) + 1 - v) / 2];

/** The points of the plaques: room for `capacity`, none drawn until they are written. */
export function createPlaques(atlas: Texture, capacity: number, bounds: Sphere): Points {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(capacity * 3), 3));
  geometry.setAttribute('size', new BufferAttribute(new Float32Array(capacity), 1));
  geometry.setAttribute('cell', new BufferAttribute(new Float32Array(capacity), 1));
  geometry.setDrawRange(0, 0);
  geometry.boundingSphere = bounds;
  const material = new ShaderMaterial({
    uniforms: { atlas: { value: atlas } },
    vertexShader: 'attribute float size;\nattribute float cell;\nvarying float vCell;\nvoid main() {\n  vCell = cell;\n  gl_PointSize = size;\n  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);\n}',
    fragmentShader:
      'uniform sampler2D atlas;\nvarying float vCell;\nvoid main() {\n  vec2 at = vec2(mod(vCell, 8.0) + gl_PointCoord.x, floor(vCell / 8.0) + gl_PointCoord.y);\n  gl_FragColor = texture2D(atlas, vec2(at.x / 8.0, 1.0 - at.y / 2.0));\n  if (gl_FragColor.a < 0.02) discard;\n  #include <colorspace_fragment>\n}',
    transparent: true,
    depthWrite: false,
    toneMapped: false,
  });
  const points = new Points(geometry, material);
  points.name = 'plaques';
  points.renderOrder = 2;
  return points;
}
