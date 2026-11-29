import { z } from 'zod';
import { runsAreCanonical, type CellRuns } from './runs.ts';

export const CELL_SIZE_M = 0.25;
/** Hard size limit: 80 m on either side keeps replay data under ~30 MB. */
export const MAX_CELLS = 320;
export const MAX_OCCUPANTS = 500;

export const PRESET_IDS = ['office', 'residential-night', 'attraction'] as const;
export type PresetId = (typeof PRESET_IDS)[number];

const Runs = z
  .array(z.number().int().nonnegative())
  .refine(runsAreCanonical, { message: 'cell runs must be sorted, non-overlapping and non-adjacent' });

export const DoorSchema = z.object({
  id: z.string().min(1),
  cells: Runs,
  kind: z.enum(['normal', 'fire']),
  open: z.boolean(),
});

export const ExitSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  cells: Runs,
  isMain: z.boolean(),
});

export const RoomSchema = z.object({
  id: z.string().min(1),
  label: z.string(),
  cells: Runs,
  occupants: z.number().int().nonnegative(),
});

/** Furniture and fittings: solid to the simulation (their cells are also walls), drawn as what they are. */
export const PROP_KINDS = ['table', 'shelf', 'piano', 'stairs', 'counter', 'planter', 'column', 'sofa', 'desk', 'bed'] as const;
export const PropSchema = z.object({
  kind: z.enum(PROP_KINDS),
  cells: Runs,
});

export const BuildingModelSchema = z
  .object({
    version: z.literal(1),
    name: z.string().min(1),
    preset: z.enum(PRESET_IDS),
    cellSizeM: z.literal(CELL_SIZE_M),
    width: z.number().int().min(4).max(MAX_CELLS),
    height: z.number().int().min(4).max(MAX_CELLS),
    walls: Runs,
    doors: z.array(DoorSchema),
    exits: z.array(ExitSchema).min(1),
    rooms: z.array(RoomSchema),
    /** Glazed wall cells: walls to the simulation, glass to the eye. Optional. */
    windows: Runs.optional(),
    props: z.array(PropSchema).optional(),
    fictional: z.boolean(),
  })
  .superRefine((m, ctx) => {
    const size = m.width * m.height;
    const check = (runs: CellRuns, path: string) => {
      if (runs.length && runs[runs.length - 2] + runs[runs.length - 1] > size) {
        ctx.addIssue({ code: 'custom', message: `${path} has cells outside the grid`, path: [path] });
      }
    };
    check(m.walls, 'walls');
    m.doors.forEach((d, i) => check(d.cells, `doors.${i}`));
    m.exits.forEach((e, i) => check(e.cells, `exits.${i}`));
    m.rooms.forEach((r, i) => check(r.cells, `rooms.${i}`));
    if (m.windows) check(m.windows, 'windows');
    m.props?.forEach((p, i) => check(p.cells, `props.${i}`));
    const mains = m.exits.filter((e) => e.isMain).length;
    if (mains !== 1) ctx.addIssue({ code: 'custom', message: 'exactly one exit must be the main entrance', path: ['exits'] });
    const occ = m.rooms.reduce((s, r) => s + r.occupants, 0);
    if (occ > MAX_OCCUPANTS) ctx.addIssue({ code: 'custom', message: `at most ${MAX_OCCUPANTS} occupants`, path: ['rooms'] });
  });

export type BuildingModel = z.infer<typeof BuildingModelSchema>;
export type Door = z.infer<typeof DoorSchema>;
export type Exit = z.infer<typeof ExitSchema>;
export type Room = z.infer<typeof RoomSchema>;
export type Prop = z.infer<typeof PropSchema>;
export type PropKind = (typeof PROP_KINDS)[number];

export function parseBuildingModel(json: unknown): BuildingModel {
  return BuildingModelSchema.parse(json);
}

export function serializeBuildingModel(m: BuildingModel): string {
  return JSON.stringify(m);
}

export const DISCLAIMER = 'For drill awareness and entertainment. Not a fire engineering or code compliance tool.';
