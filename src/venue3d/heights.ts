// The heights of a venue, in metres: how high each level's floor stands, how
// much it rises from row to row, how high and deep a stage's deck is, and how
// tall a wall is. A chart says them in the `ext` keys that the format
// registers (`spec/v1/SPEC.md`, "Registered keys": `elevation`, `rake`,
// `height`, `depth`), in its own units; where it says nothing, or something
// that is not a number, the default stands, and a number outside what a venue
// can be is brought to the nearest end of its range.
//
// A shape of the format has no id, so a shape is named by its level's id and
// its index in `level.shapes`, and its heights are read from its own `ext`.

import type { PickerState } from '../picker/index';

export interface VenueHeights {
  /** How many metres one unit of the chart is: 0.01 for "cm", 1 for "m". */
  metresPerUnit: number;
  /** The floor of a level, or of one of its sections: the height of its front row, and how much it rises a row, in metres. */
  floor(levelId: string, sectionId: string | null): { elevation: number; rake: number };
  /** The deck of the stage that is shape `shapeIndex` of the level: its height and how far it reaches past its drawn shape, in metres. */
  stage(levelId: string, shapeIndex: number): { height: number; depth: number };
  /** The height of the wall that is shape `shapeIndex` of the level, in metres. */
  wall(levelId: string, shapeIndex: number): number;
}

/** The fields of an `ext`, as the chart has them. */
type Ext = Readonly<Record<string, string | number | boolean>> | undefined;
/** The least and the most a height may be, in metres. */
type Range = readonly [number, number];

/** Each value's range, in metres. */
const ELEVATION: Range = [0, 30];
const RAKE: Range = [0, 0.6];
const STAGE_HEIGHT: Range = [0, 2.5];
const STAGE_DEPTH: Range = [0, 20];
const WALL_HEIGHT: Range = [0, 20];

/** The defaults, in metres. */
const LEVEL_STEP = 3.2;
const RAKE_STAGED = 0.12;
const RAKE_ABOVE = 0.35;
const DEFAULT_STAGE = { height: 0.9, depth: 1.5 } as const;
const DEFAULT_WALL = 2.4;

/** A level of the chart's index. */
type IndexLevel = NonNullable<PickerState['index']>['levels'][number];

/**
 * The heights of the venue that `state` shows: the chart's registered keys
 * where it has them, else the defaults. The chart's index says the levels and
 * their shapes; a section's own keys are read once the store has read that
 * section, and until then the section stands as its level does.
 */
export function resolveHeights(state: PickerState): VenueHeights {
  const index = state.index;
  const unitsPerMetre = index?.units === 'cm' ? 100 : 1;
  const levels = new Map<string, { at: number; level: IndexLevel }>();
  (index?.levels ?? []).forEach((level, at) => levels.set(level.id, { at, level }));

  /** A key of an `ext` in metres, within its range; `undefined` where it is absent or no finite number. */
  const metres = (ext: Ext, key: string, [least, most]: Range): number | undefined => {
    const value = ext?.[key];
    if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
    return Math.min(most, Math.max(least, value / unitsPerMetre));
  };

  /** The `ext` of a level's shape, named by the level's id and the shape's index. */
  const shapeExt = (levelId: string, shapeIndex: number): Ext => levels.get(levelId)?.level.shapes?.[shapeIndex]?.ext;

  /** A level's own floor: its keys, else the defaults for its place among the levels. */
  const levelFloor = (levelId: string): { elevation: number; rake: number } => {
    const found = levels.get(levelId);
    if (found === undefined) return { elevation: 0, rake: 0 };
    const { at, level } = found;
    const staged = (level.shapes ?? []).some((shape) => shape.kind === 'stage');
    const rake = at === 0 ? (staged ? RAKE_STAGED : 0) : RAKE_ABOVE;
    return { elevation: metres(level.ext, 'elevation', ELEVATION) ?? LEVEL_STEP * at, rake: metres(level.ext, 'rake', RAKE) ?? rake };
  };

  return {
    metresPerUnit: 1 / unitsPerMetre,
    floor(levelId, sectionId) {
      const own = levelFloor(levelId);
      if (sectionId === null) return own;
      const ext = state.sections[sectionId]?.ext;
      return { elevation: metres(ext, 'elevation', ELEVATION) ?? own.elevation, rake: metres(ext, 'rake', RAKE) ?? own.rake };
    },
    stage(levelId, shapeIndex) {
      const ext = shapeExt(levelId, shapeIndex);
      return { height: metres(ext, 'height', STAGE_HEIGHT) ?? DEFAULT_STAGE.height, depth: metres(ext, 'depth', STAGE_DEPTH) ?? DEFAULT_STAGE.depth };
    },
    wall(levelId, shapeIndex) {
      return metres(shapeExt(levelId, shapeIndex), 'height', WALL_HEIGHT) ?? DEFAULT_WALL;
    },
  };
}
