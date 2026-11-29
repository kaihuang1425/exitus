/**
 * The app's links, as pure functions: what an address means, what to open for it, what to start computing before the
 * page has drawn anything, and how a run is written back into an address (by the app after every sample run, and by
 * the landing page when it hands over the run its hero is showing).
 *
 *   (nothing)                                 the first sample, standing quiet: nothing burns until a fire is started
 *   #/at/<plan>                               that sample, standing quiet; `/<preset>` when someone other than its usual
 *                                             crowd is inside, then `/<seed>` for another crowd (a whole number, 0 to
 *                                             4294967295, here and in a run link)
 *   #import                                   the importer, a sample loaded behind it
 *   #haunt                                    the worst-fire search on the first sample
 *   #/run/<plan>/<preset>/<cell>/<seed>       one sample run; `?t=<seconds>` starts it at that moment
 *   #/haunt/<plan>?w=…&v=…&s=…                a share link: the search, then again around these fixes; a score (`s`)
 *                                             is checked. No fixes: only the search, on that plan. `&p=<preset>` when
 *                                             someone other than the plan's usual crowd is inside
 *   anything else                             the first sample, and a toast that says so
 *
 * `addressFor` is the other direction: the one address for what is on screen, so a reload brings the same screen back.
 */
import { PRESET_IDS, type PresetId, type Ward } from '@exitus/model';
import { decodeShare, encodeShare, type ShareState } from '@exitus/sim';

/** One deterministic run of a sample: the plan, who is inside, the fire's cell and the crowd. */
export interface RunRef {
  planId: string;
  preset: PresetId;
  cell: number;
  seed: number;
}

/** The crowd every building opens with, until "New crowd" brings another. */
export const FIRST_CROWD = 1;

export type AppLink =
  | { kind: 'home' }
  | { kind: 'at'; planId: string; preset?: PresetId; seed?: number }
  | { kind: 'import' }
  | { kind: 'haunt' }
  | ({ kind: 'run'; t: number | null } & RunRef)
  | { kind: 'share'; share: ShareState; preset?: PresetId }
  | { kind: 'unknown'; hash: string };

const RUN = /^#\/run\/([^/?#]+)\/([^/?#]+)\/(\d+)\/(\d+)(?:\?([^#]*))?$/;
const AT = /^#\/at\/([^/?#]+)(?:\/([^/?#]+)(?:\/(\d+))?)?$/;

/**
 * The crowd number a link carries: a whole number from 0 to 4294967295 (the crowd is a 32-bit number; "New crowd" makes
 * 0 to 99999). Anything else is not a link this app wrote: a longer run of digits would come back out of the address
 * bar in another spelling (1e+23), which no link here can be.
 */
const MAX_CROWD = 4294967295;
function readCrowd(digits: string): number | null {
  const n = Number(digits);
  return Number.isSafeInteger(n) && n >= 0 && n <= MAX_CROWD ? n : null;
}

/** Seconds from a run link's `?t=`: a finite number, zero or more. Anything else starts from the beginning. */
function readT(query: string | undefined): number | null {
  if (!query) return null;
  const raw = new URLSearchParams(query).get('t');
  if (raw === null || raw.trim() === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function parseLink(hash: string): AppLink {
  if (!hash || hash === '#') return { kind: 'home' };
  if (hash === '#import') return { kind: 'import' };
  if (hash === '#haunt') return { kind: 'haunt' };
  const r = RUN.exec(hash);
  if (r) {
    if (!(PRESET_IDS as readonly string[]).includes(r[2])) return { kind: 'unknown', hash };
    let planId: string;
    try {
      planId = decodeURIComponent(r[1]);
    } catch {
      return { kind: 'unknown', hash };
    }
    const seed = readCrowd(r[4]);
    if (seed === null) return { kind: 'unknown', hash };
    return { kind: 'run', planId, preset: r[2] as PresetId, cell: Number(r[3]), seed, t: readT(r[5]) };
  }
  const a = AT.exec(hash);
  if (a) {
    if (a[2] !== undefined && !(PRESET_IDS as readonly string[]).includes(a[2])) return { kind: 'unknown', hash };
    let planId: string;
    try {
      planId = decodeURIComponent(a[1]);
    } catch {
      return { kind: 'unknown', hash };
    }
    const seed = a[3] !== undefined ? readCrowd(a[3]) : undefined;
    if (seed === null) return { kind: 'unknown', hash };
    return { kind: 'at', planId, ...(a[2] !== undefined ? { preset: a[2] as PresetId } : {}), ...(seed !== undefined ? { seed } : {}) };
  }
  const share = decodeShare(hash);
  if (share) {
    // who is inside, when it isn't the plan's usual crowd (the search's result belongs to one crowd type)
    const p = new URLSearchParams(hash.slice(hash.indexOf('?') + 1)).get('p');
    return p !== null && (PRESET_IDS as readonly string[]).includes(p) ? { kind: 'share', share, preset: p as PresetId } : { kind: 'share', share };
  }
  return { kind: 'unknown', hash };
}

/**
 * What the app opens for a link, once it knows which samples exist. On the simulator, `run` is the fire a link names;
 * without one the building stands quiet (`crowd`: who is inside and which crowd, when the link says).
 */
export type Boot =
  | { screen: 'simulate'; planId: string; run: (Omit<RunRef, 'planId'> & { t: number | null }) | null; crowd?: { preset?: PresetId; seed?: number }; fallback: boolean }
  | { screen: 'haunt'; planId: string; share: ShareState | null; preset?: PresetId }
  | { screen: 'import'; planId: string };

export const FALLBACK_TOAST = 'That link points to a plan this app doesn’t have. Showing a sample instead.';

export function resolveBoot(link: AppLink, sampleIds: readonly string[]): Boot {
  const first = sampleIds[0] ?? 'hollow-warehouse';
  const known = (id: string) => sampleIds.includes(id);
  switch (link.kind) {
    case 'home':
      return { screen: 'simulate', planId: first, run: null, fallback: false };
    case 'at': {
      if (!known(link.planId)) break;
      const crowd = { ...(link.preset !== undefined ? { preset: link.preset } : {}), ...(link.seed !== undefined ? { seed: link.seed } : {}) };
      return { screen: 'simulate', planId: link.planId, run: null, ...(link.preset !== undefined || link.seed !== undefined ? { crowd } : {}), fallback: false };
    }
    case 'import':
      return { screen: 'import', planId: first };
    case 'haunt':
      return { screen: 'haunt', planId: first, share: null };
    case 'run':
      if (!known(link.planId)) break;
      return { screen: 'simulate', planId: link.planId, run: { preset: link.preset, cell: link.cell, seed: link.seed, t: link.t }, fallback: false };
    case 'share':
      if (!known(link.share.planId)) break;
      return link.preset ? { screen: 'haunt', planId: link.share.planId, share: link.share, preset: link.preset } : { screen: 'haunt', planId: link.share.planId, share: link.share };
  }
  return { screen: 'simulate', planId: first, run: null, fallback: true };
}

/**
 * A link that opens with a fire on screen: a run link plays its run, and the worst place for a fire is searched over
 * the building's own first fire. Every other way in arrives quiet (an unknown plan falls back to a quiet sample).
 */
export function opensOnFire(link: AppLink): boolean {
  return link.kind === 'run' || link.kind === 'haunt' || link.kind === 'share';
}

/** The simulator with nothing burning: the page's front door, a link to a building, and any link it cannot follow. */
export function arrivesQuiet(boot: Boot): boolean {
  return boot.screen === 'simulate' && boot.run === null;
}

/**
 * The run to start in the worker as the page opens, before the sample list has even arrived: a sample's own first
 * fire (planId null: the first sample), worked out behind the quiet building so starting at the suggested spot answers
 * at once; or exactly the run a link names. Links that open the search start nothing early, and neither does a quiet
 * link that names another crowd (the app works that one out as soon as the building is in).
 */
export function warmFor(link: AppLink): { planId: string | null; run: Omit<RunRef, 'planId'> | null } | null {
  if (link.kind === 'run') return { planId: link.planId, run: { preset: link.preset, cell: link.cell, seed: link.seed } };
  if (link.kind === 'haunt' || link.kind === 'share') return null;
  if (link.kind === 'at') return link.preset !== undefined || link.seed !== undefined ? null : { planId: link.planId, run: null };
  return { planId: null, run: null };
}

/** A run's address. `t` (seconds, kept to a tenth) is left out at the start, so a fresh run has the old form. */
export function runHash(r: RunRef, t?: number | null): string {
  const at = t !== null && t !== undefined && Number.isFinite(t) && t >= 0.05 ? `?t=${Math.round(t * 10) / 10}` : '';
  return `#/run/${encodeURIComponent(r.planId)}/${r.preset}/${r.cell}/${r.seed}${at}`;
}

/**
 * A building's address with nothing burning. Who is inside is named only when it isn't the usual crowd, and the crowd
 * only when it isn't the one every building opens with.
 */
export function atHash(at: { planId: string; preset: PresetId; seed: number }, usual: PresetId): string {
  const crowd = at.seed !== FIRST_CROWD ? `/${at.preset}/${at.seed}` : at.preset !== usual ? `/${at.preset}` : '';
  return `#/at/${encodeURIComponent(at.planId)}${crowd}`;
}

/**
 * Where the landing page's "Start simulation" and "Open simulator" go: the run its hero is showing, at the moment it
 * has reached, or the simulator's front door when the hero has no run yet.
 */
export function handoffHref(hero: (RunRef & { t: number }) | null, page = 'app.html'): string {
  return hero ? page + runHash(hero, hero.t) : page;
}

/** A share link's address. Who is inside is added only when it isn't the plan's usual crowd. */
export function shareHash(s: ShareState, preset?: PresetId | null): string {
  const hash = encodeShare(s);
  return preset ? `${hash}&p=${preset}` : hash;
}

/** What is on screen, as far as an address can say it. */
export interface OnScreen {
  screen: 'simulate' | 'import';
  /** The sample on screen. */
  planId: string | null;
  /** A plan of your own is on screen: it lives in Your plan, and no address can carry it. */
  own: boolean;
  /** The first sample, the one `#haunt` opens. */
  firstId: string | null;
  /** Who is inside, and the plan's usual crowd. */
  preset: PresetId;
  usual: PresetId;
  /** The worst place for a fire is on show. */
  worst: boolean;
  /** The fixes on show: the ones on the plan (the worst place), or the ones the run on screen is played with. */
  fixes: readonly Ward[];
  /** What those fixes save on the worst fire, once a search around exactly them has finished. */
  score: number | null;
  /** A fire is on screen (rules.ts `fireOnScreen`): one that was just started has no run yet. */
  fire: boolean;
  /** The crowd inside (its number), as "New crowd" left it. */
  seed: number;
  /** The run on screen. */
  run: Omit<RunRef, 'planId'> | null;
  simVersion: string;
}

/**
 * The address for what is on screen, so a reload brings the same screen back: `#import` on Your plan (and for a plan
 * of your own on the simulator, which only Your plan keeps); `#haunt` or the share link on the worst place for a fire
 * (and for a run played with fixes, which no run link can name); the run's link, from its start, while a fire burns;
 * and with nothing burning the building's own quiet link (the first sample with its usual crowd is the bare address,
 * given as ''). Null while there is nothing to name yet (no building, or a fire just started whose run is not in), so
 * the address the page opened with stays.
 */
export function addressFor(s: OnScreen): string | null {
  if (s.screen === 'import' || s.own) return '#import';
  if (!s.planId) return null;
  if (s.worst || s.fixes.length) {
    const usual = s.preset === s.usual;
    if (!s.fixes.length) return usual && s.planId === s.firstId ? '#haunt' : shareHash({ planId: s.planId, wards: [], simVersion: s.simVersion }, usual ? null : s.preset);
    const share: ShareState = { planId: s.planId, wards: [...s.fixes], simVersion: s.simVersion };
    if (s.score !== null) share.score = s.score;
    return shareHash(share, usual ? null : s.preset);
  }
  if (s.run) return runHash({ planId: s.planId, ...s.run });
  if (s.fire) return null;
  if (s.planId === s.firstId && s.preset === s.usual && s.seed === FIRST_CROWD) return '';
  return atHash({ planId: s.planId, preset: s.preset, seed: s.seed }, s.usual);
}

/**
 * What a share link's second search may say. Only a search that finished, on the link's own plan, around the link's
 * own fixes, has anything to say: a cancelled or failed search, or another building by then, says nothing.
 * `fixes` are keys (simulate/logic `fixesKey`); `saved` is what the finished search found, null when there is none.
 */
export function shareVerdict(
  link: { planId: string; simVersion: string; score?: number; fixes: string },
  now: { planId: string | null; simVersion: string; fixes: string | null; saved: number | null },
): { text: string; warn: boolean } | null {
  if (now.planId !== link.planId || now.saved === null || now.fixes !== link.fixes) return null;
  if (link.simVersion !== now.simVersion) return { text: 'This link is from another version of EXITUS, so the score can’t be verified here.', warn: true };
  if (link.score !== undefined && now.saved === link.score) return { text: `Verified: these fixes mean ${now.saved} fewer lost on the worst fire.`, warn: false };
  return { text: `Searched again here: these fixes mean ${now.saved} fewer lost on the worst fire.`, warn: false };
}
