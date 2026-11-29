/**
 * The dev server's way to make a run, the twelve crowds or a search fail on purpose, so the failure state can be seen
 * and its "Try again" proved: `window.__exitusFail = ['run']` fails the next run once. Production builds drop it.
 */
export function devFail(what: 'run' | 'crowds' | 'search' | 'replay'): void {
  if (!import.meta.env.DEV) return;
  const w = globalThis as { __exitusFail?: string[] };
  const i = w.__exitusFail?.indexOf(what) ?? -1;
  if (i < 0) return;
  w.__exitusFail!.splice(i, 1);
  throw new Error(`${what} failed on purpose (dev)`);
}
