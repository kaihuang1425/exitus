/**
 * One compiled building per worker, kept between runs (a search scores the same building dozens of times).
 * It is kept for exactly the building it was made from: the key is the whole building, so a head count, who's inside,
 * a room's name, an exit, a wall or a door changing gets a compile of its own. A key made of a few fields ran an
 * edited plan as the plan it was before the edit.
 */
import type { BuildingModel } from '@exitus/model';

/** Everything a run takes from the building, which is all of it. */
export const compileKey = (model: BuildingModel): string => JSON.stringify(model);

export function compileCache<C>(compile: (model: BuildingModel) => C): (model: BuildingModel) => C {
  let key: string | null = null;
  let compiled: C | null = null;
  return (model) => {
    const k = compileKey(model);
    if (k !== key || compiled === null) {
      compiled = compile(model);
      key = k;
    }
    return compiled;
  };
}
