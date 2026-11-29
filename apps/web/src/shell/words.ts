/** The shell's words: who is inside, the building menu's entries, the start strip's tiles and its one line. */
import { CELL_SIZE_M, type BuildingModel, type PresetId } from '@exitus/model';

/** Who's inside, in the words people use (PLAN section 3). */
export const WHO: Record<PresetId, string> = {
  office: 'Office day',
  'residential-night': 'Home at night',
  attraction: 'Event crowd',
};

const metres = (m: number) => String(Math.round(m * 10) / 10);

/** "144 people · 32 × 22 m": what the building menu says under each name. */
export function sizeLine(people: number, widthM: number, heightM: number): string {
  return `${people} ${people === 1 ? 'person' : 'people'} · ${metres(widthM)} × ${metres(heightM)} m`;
}

export interface SampleLike {
  id: string;
  name: string;
  occupants: number;
  widthM: number;
  heightM: number;
}

export interface MenuEntry {
  key: string;
  name: string;
  meta: string;
  selected: boolean;
}

export const PLAN_ENTRY = 'plan';
export const CUSTOM_ENTRY = 'custom';

/**
 * The four samples, then the plan you loaded yourself (while one is loaded), then "Your plan", which opens the importer.
 * The entry for what is on screen is the selected one; a building just picked, whose plan is still on its way
 * (`picking`), is the selected one at once. On a phone the bar has no room for a "Your plan" button of its own, so the
 * list leads with it (`planFirst`).
 */
export function menuEntries(samples: readonly SampleLike[], planId: string | null, model: BuildingModel | null, onPlanScreen: boolean, planFirst = false, picking: string | null = null): MenuEntry[] {
  const out: MenuEntry[] = samples.map((s) => ({ key: s.id, name: s.name, meta: sizeLine(s.occupants, s.widthM, s.heightM), selected: !onPlanScreen && (picking ?? planId) === s.id }));
  if (planId === null && model) {
    const people = model.rooms.reduce((n, r) => n + r.occupants, 0);
    out.push({ key: CUSTOM_ENTRY, name: model.name, meta: sizeLine(people, model.width * CELL_SIZE_M, model.height * CELL_SIZE_M), selected: !onPlanScreen && picking === null });
  }
  const plan: MenuEntry = { key: PLAN_ENTRY, name: 'Your plan', meta: 'Drop in your own floor plan', selected: onPlanScreen };
  return planFirst ? [plan, ...out] : [...out, plan];
}

export interface StripTile {
  key: string;
  name: string;
  selected: boolean;
  /** A sample's own drawing. A plan of your own is drawn from its walls, and "Your plan" carries a plus: null for both. */
  thumb: string | null;
}

/**
 * The start strip's tiles: what the building menu lists, in the menu's order. One per building (the one on screen
 * selected; a plan of your own while it is loaded), then "Your plan", which opens Your plan. On a phone the row is
 * swiped and the bar has no "Your plan" button, so, like the phone's list, the row leads with "Your plan"
 * (`planFirst`): it is on screen without swiping. `base` is where the app is served from. A tile just pressed
 * (`picking`) is the selected one at once, while its plan is on its way.
 */
export function stripTiles(samples: readonly SampleLike[], planId: string | null, model: BuildingModel | null, base = '', planFirst = false, picking: string | null = null): StripTile[] {
  return menuEntries(samples, planId, model, false, planFirst, picking).map((e) => ({
    key: e.key,
    name: e.name,
    selected: e.selected,
    thumb: e.key === PLAN_ENTRY || e.key === CUSTOM_ENTRY ? null : `${base}samples/${e.key}/plan.png`,
  }));
}

/** The one line that says what to do first. A finger taps; a mouse clicks. */
export function startLine(touch: boolean): string {
  return `${touch ? 'Tap' : 'Click'} the floor to start a fire`;
}

/**
 * What the scene's button is called while the ring is up (a screen reader says it; nothing of it is drawn): what Enter
 * does and where, and what the arrow keys do. The room is named the way the results name it ("Fire in the …").
 */
export function sceneName(room: string): string {
  return `Start a fire at the ring, in the ${room}. The arrow keys move the ring.`;
}

/** The name on the building button. */
export function buildingName(samples: readonly SampleLike[], planId: string | null, model: BuildingModel | null, onPlanScreen: boolean): string {
  if (onPlanScreen) return 'Your plan';
  return samples.find((s) => s.id === planId)?.name ?? model?.name ?? 'Loading';
}
