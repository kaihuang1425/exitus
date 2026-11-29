import type { Cause } from '@exitus/model';
import type { Rng } from './rng.ts';

/** Epitaphs mock the situation, never the person. Max 60 characters. No injuries, no gore. */
export const EPITAPHS: Record<Cause, readonly string[]> = {
  LATE_START: [
    'Finished the email first.',
    'Waited to see if it was a drill.',
    'Just one more minute.',
    'Thought someone else would check.',
    'Assumed it was the toaster again.',
    'Wanted to save their work.',
  ],
  FAMILIAR_EXIT: [
    'Left the way they came in.',
    'Walked past the nearer exit.',
    'Trusted the front door.',
    'Knew one way out. Used it.',
    'Never noticed the side exit.',
    'Old habits, long hallway.',
  ],
  CROWD: [
    'Took the stairs everyone else took.',
    'Was polite in the queue.',
    'Waited their turn at the door.',
    'Followed the crowd. All of it.',
    'One door, too many people.',
    'Stuck in the doorway jam.',
  ],
  WENT_BACK: [
    'Went back for their laptop.',
    'Returned for the charger.',
    'Needed their bag. Mostly.',
    'Went back for the good coat.',
    'Forgot their keys. Remembered.',
    'The phone was still on the desk.',
  ],
  CUT_OFF: [
    'Their way out caught fire first.',
    'The exit was right there. Was.',
    'Took the route the fire took.',
    'Arrived after the flames did.',
    'Their shortcut burned.',
    'The hallway changed its mind.',
  ],
  TRAPPED: [
    'No door left that was not burning.',
    'Ran out of hallways.',
    'The building had other plans.',
    'Every exit was somewhere else.',
    'Out of routes, not out of hope.',
    'Nowhere left to walk.',
  ],
  SMOKE: [
    'The smoke found them first.',
    'Could not see the sign.',
    'Lost in the grey.',
    'Kept low. Not low enough.',
    'The air gave up first.',
    'Followed the wall into the fog.',
  ],
};

/** Order used to pick the cause that tells the story best. */
export const CAUSE_PRIORITY: readonly Cause[] = ['WENT_BACK', 'LATE_START', 'FAMILIAR_EXIT', 'CROWD', 'CUT_OFF', 'TRAPPED', 'SMOKE'];

export function pickEpitaph(causes: readonly Cause[], rng: Rng): string {
  const primary = CAUSE_PRIORITY.find((c) => causes.includes(c)) ?? 'SMOKE';
  return rng.pick(EPITAPHS[primary]);
}
