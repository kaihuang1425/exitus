/**
 * The opening 3D view, as numbers: the camera stands on one line from the middle of the plan, up and back, and looks at
 * the middle. A narrow stage needs it further away along that line, because the near edge looks widest. The scene
 * frames the building with these, and the suggested spot (simulate/spot.ts) is chosen on floor this view shows.
 * No three.js here: the worker reads it too.
 */

/** How high the camera stands, as a share of its distance. */
export const HOME_UP = 0.8;
/** How far back (towards the viewer, down the plan) it stands, as a share of its distance. */
export const HOME_BACK = 0.72;

/** The camera's distance for a plan W × H metres on a stage of this shape (width / height). */
export function homeDistance(W: number, H: number, aspect = 1.6): number {
  return Math.max(W * Math.max(1, 1.6 / aspect), H * 1.5) * 1.22 + 4;
}
