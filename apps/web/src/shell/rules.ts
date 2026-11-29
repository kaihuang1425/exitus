/**
 * The shell's rules, as pure functions: whether a fire is on screen and what the simulator shows for it, what a change
 * of crowd does, and when the results come by themselves.
 */

/** The simulator's layers (results, who's inside) and Your plan's (the plan: name, who's inside, rooms, exits, doors). */
export type LayerKind = 'results' | 'inside' | 'plan';
/** The results layer's views. A failure shows in place of any of them. */
export type ResultsView = 'run' | 'crowds' | 'worst';

/**
 * A fire is on screen: its run is in, or it was just started and is still being worked out (the click is the action,
 * so the screen changes on the click, not when the run is ready), or it failed and says so. A building that has only
 * been opened has none: it stands still until someone starts one.
 */
export function fireOnScreen(s: { run: unknown; running: boolean; failure: unknown }): boolean {
  return !!s.run || s.running || !!s.failure;
}

/** What the simulator's stage shows. */
export interface Shows {
  /** The start strip, where the dock will be: a tile per building, "Your plan", and the one line. */
  strip: boolean;
  /** The pulsing ring on the suggested spot. */
  ring: boolean;
  /** "Click the floor to start a fire". */
  hint: boolean;
  dock: boolean;
  hud: boolean;
}

/**
 * The simulator's one rule: what it shows depends only on whether a fire is on screen.
 * No fire: the building stands still with its people waiting; the start strip sits where the dock will be, with the
 * one line, and a ring marks the suggested spot. No dock, no HUD.
 * A fire: the dock and the HUD. No strip, no ring, no line.
 */
export function simulatorShows(fire: boolean): Shows {
  return { strip: !fire, ring: !fire, hint: !fire, dock: fire, hud: fire };
}

/**
 * Who's inside changed, or a new crowd came in. A fire on screen is run again with them; with none on screen the
 * people standing there change and nothing starts.
 */
export function onCrowdChange(fire: boolean): 'rerun' | 'stand' {
  return fire ? 'rerun' : 'stand';
}

/**
 * The results arrive by themselves with the first loss, or when the run ends, unless another layer is open, the person
 * closed them during this run, or the screen isn't the simulator.
 */
export function shouldOpenResults(s: { tab: string; layer: LayerKind | null; userClosed: boolean; hasRun: boolean; lostSoFar: number; ended: boolean }): boolean {
  return s.tab === 'simulate' && s.layer === null && !s.userClosed && s.hasRun && (s.lostSoFar > 0 || s.ended);
}

/**
 * The person closed the results themselves, so they stay away for the rest of this run. Closing another layer (who's
 * inside, the plan) says nothing about the results: they still arrive by themselves.
 */
export function closesResults(layer: LayerKind | null, byUser: boolean): boolean {
  return byUser && layer === 'results';
}

/**
 * "Click the floor to start a fire" shows on the simulator, once the building is there, for as long as no fire is on
 * screen. It sits in the start strip, so the toast (above the strip) and a phone's sheet no longer push it away.
 */
export function hintVisible(s: { tab: string; hasModel: boolean; fire: boolean }): boolean {
  return s.tab === 'simulate' && s.hasModel && simulatorShows(s.fire).hint;
}
