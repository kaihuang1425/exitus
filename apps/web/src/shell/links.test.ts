import { describe, expect, it } from 'vitest';
import type { Ward } from '@exitus/model';
import { encodeShare } from '@exitus/sim';
import { FALLBACK_TOAST, addressFor, arrivesQuiet, atHash, handoffHref, opensOnFire, parseLink, resolveBoot, runHash, shareHash, shareVerdict, warmFor, type OnScreen } from './links.ts';
import { simulatorShows } from './rules.ts';

const SAMPLES = ['blackthorn-manor', 'hollow-warehouse', 'apartment-13b', 'ravenhill-school'];
const RUN = { planId: 'blackthorn-manor', preset: 'attraction' as const, cell: 2350, seed: 1 };

describe('parseLink', () => {
  it('reads an empty address as the front door', () => {
    expect(parseLink('')).toEqual({ kind: 'home' });
    expect(parseLink('#')).toEqual({ kind: 'home' });
  });

  it('reads #import and #haunt', () => {
    expect(parseLink('#import')).toEqual({ kind: 'import' });
    expect(parseLink('#haunt')).toEqual({ kind: 'haunt' });
  });

  it('reads an old run link without a time', () => {
    expect(parseLink('#/run/blackthorn-manor/attraction/2350/1')).toEqual({ kind: 'run', ...RUN, t: null });
  });

  it('reads ?t= as seconds into the run', () => {
    expect(parseLink('#/run/blackthorn-manor/attraction/2350/1?t=12.5')).toMatchObject({ kind: 'run', cell: 2350, seed: 1, t: 12.5 });
    expect(parseLink('#/run/blackthorn-manor/office/7/99?t=0')).toMatchObject({ kind: 'run', preset: 'office', t: 0 });
  });

  it('starts from the beginning when ?t= is not a time', () => {
    for (const q of ['?t=', '?t=abc', '?t=-3', '?t=Infinity', '?x=4', '?']) {
      expect(parseLink(`#/run/blackthorn-manor/attraction/2350/1${q}`)).toMatchObject({ kind: 'run', t: null });
    }
  });

  it('refuses a run link with a crowd type that does not exist', () => {
    expect(parseLink('#/run/blackthorn-manor/zombies/2350/1').kind).toBe('unknown');
  });

  it('refuses a run link with missing or non-numeric parts', () => {
    for (const h of ['#/run/blackthorn-manor/attraction/2350', '#/run/blackthorn-manor/attraction/x/1', '#/run//attraction/1/1', '#/run/a/attraction/1/1/9']) {
      expect(parseLink(h).kind).toBe('unknown');
    }
  });

  it('reads a share link, wards and score included', () => {
    const hash = encodeShare({ planId: 'blackthorn-manor', wards: [{ kind: 'exitSign', x: 11, y: 19.88 }, { kind: 'fireDoor', ref: 'd3' }], simVersion: '1', score: 4.3 });
    const l = parseLink(hash);
    expect(l.kind).toBe('share');
    if (l.kind !== 'share') return;
    expect(l.share).toEqual({ planId: 'blackthorn-manor', wards: [{ kind: 'exitSign', x: 11, y: 19.88 }, { kind: 'fireDoor', ref: 'd3' }], simVersion: '1', score: 4.3 });
  });

  it('calls anything else unknown, keeping the address', () => {
    expect(parseLink('#top')).toEqual({ kind: 'unknown', hash: '#top' });
    expect(parseLink('#/haunt/blackthorn-manor?w=%%%')).toEqual({ kind: 'unknown', hash: '#/haunt/blackthorn-manor?w=%%%' });
  });

  it('reads a link to a building with nothing burning, and who is inside and the crowd when it names them', () => {
    expect(parseLink('#/at/ravenhill-school')).toEqual({ kind: 'at', planId: 'ravenhill-school' });
    expect(parseLink('#/at/ravenhill-school/residential-night')).toEqual({ kind: 'at', planId: 'ravenhill-school', preset: 'residential-night' });
    expect(parseLink('#/at/ravenhill-school/office/48213')).toEqual({ kind: 'at', planId: 'ravenhill-school', preset: 'office', seed: 48213 });
    expect(parseLink('#/at/a%20plan')).toEqual({ kind: 'at', planId: 'a plan' });
  });

  it('refuses a quiet link with a crowd type that does not exist, or with more than it can mean', () => {
    for (const h of ['#/at/', '#/at/ravenhill-school/zombies', '#/at/ravenhill-school/office/x', '#/at/ravenhill-school/office/1/2', '#/at/ravenhill-school?t=4', '#/at/%E0%A4%A']) {
      expect(parseLink(h).kind).toBe('unknown');
    }
  });

  // review A2: a hand-edited crowd number past 32 bits used to be kept, and a longer one came back out of the address
  // bar as 1e+23, which no link can be
  it('takes a crowd number that is a whole number from 0 to 4294967295, in a quiet link and in a run link', () => {
    expect(parseLink('#/at/apartment-13b/office/0')).toEqual({ kind: 'at', planId: 'apartment-13b', preset: 'office', seed: 0 });
    expect(parseLink('#/at/apartment-13b/office/4294967295')).toEqual({ kind: 'at', planId: 'apartment-13b', preset: 'office', seed: 4294967295 });
    expect(parseLink('#/at/apartment-13b/office/007')).toMatchObject({ kind: 'at', seed: 7 });
    expect(parseLink('#/run/blackthorn-manor/attraction/2350/0')).toMatchObject({ kind: 'run', seed: 0 });
    expect(parseLink('#/run/blackthorn-manor/attraction/2350/4294967295?t=3')).toMatchObject({ kind: 'run', seed: 4294967295, t: 3 });
  });

  it('refuses any other crowd number: the link is a bad link, and falls back like any other', () => {
    for (const n of ['4294967296', '4294967297', '99999999999999999999999', '9007199254740993']) {
      for (const h of [`#/at/apartment-13b/office/${n}`, `#/run/blackthorn-manor/attraction/2350/${n}`, `#/run/blackthorn-manor/attraction/2350/${n}?t=4`]) {
        expect(parseLink(h), h).toEqual({ kind: 'unknown', hash: h });
        expect(resolveBoot(parseLink(h), SAMPLES), h).toEqual({ screen: 'simulate', planId: 'blackthorn-manor', run: null, fallback: true });
        // nothing is worked out ahead for it but the first building's own fire, as for any link the app cannot follow
        expect(warmFor(parseLink(h)), h).toEqual({ planId: null, run: null });
        expect(opensOnFire(parseLink(h)), h).toBe(false);
      }
    }
  });

  it('every crowd number a link may carry comes back out of the address as it went in (never 1e+23)', () => {
    // (crowd 1 is the one every building opens with: a quiet link leaves it out)
    for (const seed of [0, 2, 99999, 74208, 4294967295]) {
      const quiet = atHash({ planId: 'apartment-13b', preset: 'office', seed }, 'residential-night');
      expect(quiet).toBe(`#/at/apartment-13b/office/${seed}`);
      expect(parseLink(quiet)).toMatchObject({ kind: 'at', seed });
      const run = runHash({ planId: 'apartment-13b', preset: 'office', cell: 12, seed });
      expect(parseLink(run)).toMatchObject({ kind: 'run', seed });
    }
  });
});

describe('resolveBoot', () => {
  it('opens the first sample on the simulator by default', () => {
    expect(resolveBoot(parseLink(''), SAMPLES)).toEqual({ screen: 'simulate', planId: 'blackthorn-manor', run: null, fallback: false });
  });

  it('opens the importer and the search on the first sample', () => {
    expect(resolveBoot(parseLink('#import'), SAMPLES)).toEqual({ screen: 'import', planId: 'blackthorn-manor' });
    expect(resolveBoot(parseLink('#haunt'), SAMPLES)).toEqual({ screen: 'haunt', planId: 'blackthorn-manor', share: null });
  });

  it('opens a run link on its own building, at its time', () => {
    expect(resolveBoot(parseLink('#/run/apartment-13b/residential-night/40/7?t=9'), SAMPLES)).toEqual({
      screen: 'simulate',
      planId: 'apartment-13b',
      run: { preset: 'residential-night', cell: 40, seed: 7, t: 9 },
      fallback: false,
    });
  });

  it('opens a share link in the search on its building', () => {
    const b = resolveBoot(parseLink(encodeShare({ planId: 'hollow-warehouse', wards: [], simVersion: '1' })), SAMPLES);
    expect(b).toMatchObject({ screen: 'haunt', planId: 'hollow-warehouse' });
  });

  it('falls back to the first sample, with the toast, for unknown links and unknown plans', () => {
    for (const h of ['#top', '#/run/nowhere/office/1/1', encodeShare({ planId: 'nowhere', wards: [], simVersion: '1' })]) {
      expect(resolveBoot(parseLink(h), SAMPLES)).toEqual({ screen: 'simulate', planId: 'blackthorn-manor', run: null, fallback: true });
    }
    expect(FALLBACK_TOAST).toMatch(/Showing a sample instead/);
  });

  it('still names a building when the sample list is empty', () => {
    expect(resolveBoot(parseLink(''), []).planId).toBe('hollow-warehouse');
  });

  it('opens a quiet link on its own building, with the crowd it names, and falls back for a plan it does not have', () => {
    expect(resolveBoot(parseLink('#/at/apartment-13b'), SAMPLES)).toEqual({ screen: 'simulate', planId: 'apartment-13b', run: null, fallback: false });
    expect(resolveBoot(parseLink('#/at/apartment-13b/office'), SAMPLES)).toEqual({ screen: 'simulate', planId: 'apartment-13b', run: null, crowd: { preset: 'office' }, fallback: false });
    expect(resolveBoot(parseLink('#/at/apartment-13b/office/77'), SAMPLES)).toEqual({ screen: 'simulate', planId: 'apartment-13b', run: null, crowd: { preset: 'office', seed: 77 }, fallback: false });
    expect(resolveBoot(parseLink('#/at/nowhere'), SAMPLES)).toEqual({ screen: 'simulate', planId: 'blackthorn-manor', run: null, fallback: true });
  });
});

// owner decision 6 (2026-11-16): what the simulator shows depends only on whether a fire is on screen. These are the
// ways in by an address; the ways in from inside the app (a tile, the menu, "Run this plan") are in arrival.test.ts.
describe('every way in by an address: quiet, or a fire', () => {
  const way = (hash: string) => {
    const link = parseLink(hash);
    const boot = resolveBoot(link, SAMPLES);
    // a fire is on screen from the first paint for a link that opens on one, unless the app has to fall back
    const fire = opensOnFire(link) && !arrivesQuiet(boot);
    return { fire, boot, shows: simulatorShows(fire) };
  };

  it('the bare address arrives quiet: the strip and the ring, no dock, no HUD', () => {
    const w = way('');
    expect(w.fire).toBe(false);
    expect(arrivesQuiet(w.boot)).toBe(true);
    expect(w.shows).toEqual({ strip: true, ring: true, hint: true, dock: false, hud: false });
  });

  it('a link to a building arrives quiet, on that building', () => {
    const w = way('#/at/hollow-warehouse');
    expect(w.fire).toBe(false);
    expect(w.boot).toMatchObject({ screen: 'simulate', planId: 'hollow-warehouse', run: null });
    expect(w.shows.strip && w.shows.ring && !w.shows.dock && !w.shows.hud).toBe(true);
  });

  it('a run link plays its run, with or without ?t=: the dock and the HUD, no strip, no ring, no line', () => {
    for (const h of ['#/run/blackthorn-manor/attraction/1811/1', '#/run/blackthorn-manor/attraction/1811/1?t=40']) {
      const w = way(h);
      expect(w.fire).toBe(true);
      expect(arrivesQuiet(w.boot)).toBe(false);
      expect(w.shows).toEqual({ strip: false, ring: false, hint: false, dock: true, hud: true });
    }
  });

  it('#haunt and a share link open on a fire, as before', () => {
    for (const h of ['#haunt', encodeShare({ planId: 'blackthorn-manor', wards: [{ kind: 'fireDoor', ref: 'd3' }], simVersion: '1', score: 2 })]) {
      const w = way(h);
      expect(w.fire).toBe(true);
      expect(w.boot.screen).toBe('haunt');
      expect(w.shows.dock && w.shows.hud && !w.shows.hint).toBe(true);
    }
  });

  it('a link the app cannot follow falls back to a quiet sample, even when it was written as a run', () => {
    for (const h of ['#/somewhere/else', '#/run/nowhere/office/1/1', '#/at/nowhere']) {
      const w = way(h);
      expect(w.boot).toEqual({ screen: 'simulate', planId: 'blackthorn-manor', run: null, fallback: true });
      expect(w.fire).toBe(false);
      expect(w.shows.strip).toBe(true);
    }
  });

  it('#import opens Your plan, not the simulator; the sample behind it stands quiet', () => {
    const link = parseLink('#import');
    expect(opensOnFire(link)).toBe(false);
    expect(resolveBoot(link, SAMPLES)).toEqual({ screen: 'import', planId: 'blackthorn-manor' });
  });
});

describe('warmFor', () => {
  it('warms the first sample for the front door, the importer and unknown links', () => {
    for (const h of ['', '#import', '#nope']) expect(warmFor(parseLink(h))).toEqual({ planId: null, run: null });
  });

  it('warms exactly the run a run link names', () => {
    expect(warmFor(parseLink('#/run/blackthorn-manor/attraction/2350/1?t=30'))).toEqual({ planId: 'blackthorn-manor', run: { preset: 'attraction', cell: 2350, seed: 1 } });
  });

  it('warms nothing for the search, which runs on the batch workers', () => {
    expect(warmFor(parseLink('#haunt'))).toBeNull();
    expect(warmFor(parseLink(encodeShare({ planId: 'blackthorn-manor', wards: [], simVersion: '1' })))).toBeNull();
  });

  it('warms a quiet link’s own building, so starting at the suggested spot answers at once', () => {
    expect(warmFor(parseLink('#/at/ravenhill-school'))).toEqual({ planId: 'ravenhill-school', run: null });
  });

  it('leaves a quiet link that names another crowd to the app (the early run would be the wrong crowd’s)', () => {
    expect(warmFor(parseLink('#/at/ravenhill-school/residential-night'))).toBeNull();
    expect(warmFor(parseLink('#/at/ravenhill-school/office/77'))).toBeNull();
  });
});

describe('runHash and the landing hand-off', () => {
  it('writes the old form for a run at its start', () => {
    expect(runHash(RUN)).toBe('#/run/blackthorn-manor/attraction/2350/1');
    expect(runHash(RUN, 0)).toBe('#/run/blackthorn-manor/attraction/2350/1');
    expect(runHash(RUN, null)).toBe('#/run/blackthorn-manor/attraction/2350/1');
  });

  it('adds the moment, to a tenth of a second', () => {
    expect(runHash(RUN, 23.456)).toBe('#/run/blackthorn-manor/attraction/2350/1?t=23.5');
    expect(runHash(RUN, 40)).toBe('#/run/blackthorn-manor/attraction/2350/1?t=40');
  });

  it('round-trips through parseLink', () => {
    const t = 31.2;
    expect(parseLink(runHash({ ...RUN, preset: 'residential-night', cell: 12, seed: 4294967295 }, t))).toEqual({ kind: 'run', planId: 'blackthorn-manor', preset: 'residential-night', cell: 12, seed: 4294967295, t });
  });

  it('hands over the hero’s run at its playhead', () => {
    expect(handoffHref({ ...RUN, cell: 2911, t: 17.04 })).toBe('app.html#/run/blackthorn-manor/attraction/2911/1?t=17');
  });

  it('goes to the simulator’s front door before the hero has a run', () => {
    expect(handoffHref(null)).toBe('app.html');
  });

  it('keeps the page it was given', () => {
    expect(handoffHref({ ...RUN, t: 0 }, './app.html')).toBe('./app.html#/run/blackthorn-manor/attraction/2350/1');
  });
});

describe('the address names what is on screen', () => {
  const FIXES: Ward[] = [{ kind: 'exitSign', x: 1.13, y: 4.61 }, { kind: 'extinguisher', ref: 'r1', x: 12.87, y: 4.86 }];
  // Blackthorn Manor on the simulator, its usual crowd inside, the first run on screen
  const SIM: OnScreen = {
    screen: 'simulate',
    planId: 'blackthorn-manor',
    own: false,
    firstId: 'blackthorn-manor',
    preset: 'attraction',
    usual: 'attraction',
    worst: false,
    fixes: [],
    score: null,
    fire: true,
    seed: 1,
    run: { preset: 'attraction', cell: 1811, seed: 1 },
    simVersion: '1',
  };
  const WORST: OnScreen = { ...SIM, worst: true };
  // the same building with nothing burning
  const QUIET: OnScreen = { ...SIM, fire: false, run: null };

  it('is the run link on a run, from its start (no ?t=)', () => {
    expect(addressFor(SIM)).toBe('#/run/blackthorn-manor/attraction/1811/1');
    expect(addressFor({ ...SIM, run: { preset: 'office', cell: 808, seed: 77 } })).toBe('#/run/blackthorn-manor/office/808/77');
  });

  it('is #import on Your plan, whatever runs behind it', () => {
    expect(addressFor({ ...SIM, screen: 'import' })).toBe('#import');
    expect(addressFor({ ...WORST, screen: 'import', fixes: FIXES, score: 4.3 })).toBe('#import');
  });

  it('is #haunt on the worst place for a fire, never the run behind it', () => {
    expect(addressFor(WORST)).toBe('#haunt');
    expect(addressFor({ ...WORST, run: null })).toBe('#haunt');
  });

  it('is the share link once fixes are placed, with the score once it is searched', () => {
    expect(addressFor({ ...WORST, fixes: FIXES })).toBe(encodeShare({ planId: 'blackthorn-manor', wards: FIXES, simVersion: '1' }));
    expect(addressFor({ ...WORST, fixes: FIXES, score: 4.3 })).toBe(encodeShare({ planId: 'blackthorn-manor', wards: FIXES, simVersion: '1', score: 4.3 }));
    expect(addressFor({ ...WORST, fixes: FIXES, score: 0 })).toMatch(/&s=0$/);
  });

  it('names the building and the crowd when they are not what #haunt opens', () => {
    const other = addressFor({ ...WORST, planId: 'hollow-warehouse', preset: 'office', usual: 'office' })!;
    expect(parseLink(other)).toEqual({ kind: 'share', share: { planId: 'hollow-warehouse', wards: [], simVersion: '1' } });
    const crowd = addressFor({ ...WORST, preset: 'office' })!;
    expect(parseLink(crowd)).toEqual({ kind: 'share', share: { planId: 'blackthorn-manor', wards: [], simVersion: '1' }, preset: 'office' });
    expect(addressFor({ ...WORST, fixes: FIXES, score: 2, preset: 'office' })).toBe(`${encodeShare({ planId: 'blackthorn-manor', wards: FIXES, simVersion: '1', score: 2 })}&p=office`);
  });

  it('is the share link for a run played with fixes, which no run link can name', () => {
    expect(addressFor({ ...SIM, fixes: FIXES, score: 4.3 })).toBe(encodeShare({ planId: 'blackthorn-manor', wards: FIXES, simVersion: '1', score: 4.3 }));
  });

  it('is #import for a plan of your own on the simulator: only Your plan keeps it', () => {
    expect(addressFor({ ...SIM, planId: null, own: true })).toBe('#import');
    expect(addressFor({ ...WORST, planId: null, own: true })).toBe('#import');
  });

  // (decision 6: `{ ...SIM, run: null }` used to mean "the first run is still on its way"; it still does, now said
  // by `fire`: a fire was started and its run is not in. With no fire on screen the building itself is named, below.)
  it('leaves the address alone until there is something to name', () => {
    expect(addressFor({ ...SIM, planId: null, run: null })).toBeNull();
    expect(addressFor({ ...SIM, run: null })).toBeNull();
    expect(addressFor({ ...QUIET, planId: null })).toBeNull();
  });

  it('with nothing burning it is the building’s quiet link; the first sample with its usual crowd stays bare', () => {
    expect(addressFor(QUIET)).toBe('');
    expect(addressFor({ ...QUIET, planId: 'ravenhill-school', usual: 'office', preset: 'office' })).toBe('#/at/ravenhill-school');
    // so a building picked after a run link never keeps the old run's address
    expect(addressFor({ ...QUIET, planId: 'apartment-13b', usual: 'residential-night', preset: 'residential-night' })).toBe('#/at/apartment-13b');
  });

  it('names who is inside and the crowd in the quiet link only when they are not the usual ones', () => {
    expect(addressFor({ ...QUIET, preset: 'office' })).toBe('#/at/blackthorn-manor/office');
    expect(addressFor({ ...QUIET, seed: 48213 })).toBe('#/at/blackthorn-manor/attraction/48213');
    expect(addressFor({ ...QUIET, planId: 'ravenhill-school', usual: 'office', preset: 'residential-night', seed: 9 })).toBe('#/at/ravenhill-school/residential-night/9');
    expect(atHash({ planId: 'a plan', preset: 'office', seed: 1 }, 'office')).toBe('#/at/a%20plan');
  });

  it('a fire just started keeps the address until its run is in, then the run link names it', () => {
    expect(addressFor({ ...QUIET, fire: true })).toBeNull();
    expect(addressFor({ ...QUIET, fire: true, run: { preset: 'attraction', cell: 808, seed: 1 } })).toBe('#/run/blackthorn-manor/attraction/808/1');
  });

  it('the quiet address round-trips: a reload brings back the same building, standing quiet, with the same crowd', () => {
    const back = (s: OnScreen) => resolveBoot(parseLink(addressFor(s)!), SAMPLES);
    expect(back(QUIET)).toEqual({ screen: 'simulate', planId: 'blackthorn-manor', run: null, fallback: false });
    expect(back({ ...QUIET, planId: 'hollow-warehouse' })).toEqual({ screen: 'simulate', planId: 'hollow-warehouse', run: null, fallback: false });
    expect(back({ ...QUIET, planId: 'hollow-warehouse', preset: 'office' })).toEqual({ screen: 'simulate', planId: 'hollow-warehouse', run: null, crowd: { preset: 'office' }, fallback: false });
    expect(back({ ...QUIET, seed: 77 })).toEqual({ screen: 'simulate', planId: 'blackthorn-manor', run: null, crowd: { preset: 'attraction', seed: 77 }, fallback: false });
    for (const s of [QUIET, { ...QUIET, planId: 'ravenhill-school' }, { ...QUIET, preset: 'office' as const, seed: 3 }]) expect(arrivesQuiet(back(s))).toBe(true);
  });

  it('a reload brings back the same screen', () => {
    const boot = (s: OnScreen) => resolveBoot(parseLink(addressFor(s)!), SAMPLES);
    expect(boot(SIM)).toEqual({ screen: 'simulate', planId: 'blackthorn-manor', run: { preset: 'attraction', cell: 1811, seed: 1, t: null }, fallback: false });
    expect(boot({ ...SIM, screen: 'import' })).toEqual({ screen: 'import', planId: 'blackthorn-manor' });
    expect(boot(WORST)).toEqual({ screen: 'haunt', planId: 'blackthorn-manor', share: null });
    expect(boot({ ...WORST, fixes: FIXES, score: 4.3 })).toEqual({ screen: 'haunt', planId: 'blackthorn-manor', share: { planId: 'blackthorn-manor', wards: FIXES, simVersion: '1', score: 4.3 } });
    expect(boot({ ...WORST, planId: 'ravenhill-school', preset: 'residential-night', usual: 'office', fixes: FIXES })).toEqual({
      screen: 'haunt',
      planId: 'ravenhill-school',
      share: { planId: 'ravenhill-school', wards: FIXES, simVersion: '1' },
      preset: 'residential-night',
    });
  });

  it('reads who is inside from a share link, and ignores a crowd type that does not exist', () => {
    const hash = shareHash({ planId: 'blackthorn-manor', wards: FIXES, simVersion: '1', score: 4.3 }, 'residential-night');
    expect(parseLink(hash)).toMatchObject({ kind: 'share', preset: 'residential-night', share: { score: 4.3, wards: FIXES } });
    expect(parseLink(hash.replace('residential-night', 'zombies'))).toEqual({ kind: 'share', share: { planId: 'blackthorn-manor', wards: FIXES, simVersion: '1', score: 4.3 } });
    expect(shareHash({ planId: 'blackthorn-manor', wards: FIXES, simVersion: '1' }, null)).toBe(encodeShare({ planId: 'blackthorn-manor', wards: FIXES, simVersion: '1' }));
  });
});

describe('what a share link may say', () => {
  const LINK = { planId: 'blackthorn-manor', simVersion: '1', score: 4.3, fixes: 'exitSign::1.13,4.61' };
  const DONE = { planId: 'blackthorn-manor', simVersion: '1', fixes: 'exitSign::1.13,4.61', saved: 4.3 };

  it('verifies a score the second search found again', () => {
    expect(shareVerdict(LINK, DONE)).toEqual({ text: 'Verified: these fixes mean 4.3 fewer lost on the worst fire.', warn: false });
  });

  it('says what it found here when the score differs or the link carries none', () => {
    expect(shareVerdict(LINK, { ...DONE, saved: 2.7 })).toEqual({ text: 'Searched again here: these fixes mean 2.7 fewer lost on the worst fire.', warn: false });
    expect(shareVerdict({ ...LINK, score: undefined }, { ...DONE, saved: 0 })).toEqual({ text: 'Searched again here: these fixes mean 0 fewer lost on the worst fire.', warn: false });
  });

  it('says nothing when the second search never finished (cancelled or failed)', () => {
    expect(shareVerdict(LINK, { ...DONE, fixes: null, saved: null })).toBeNull();
    expect(shareVerdict(LINK, { ...DONE, saved: null })).toBeNull();
  });

  it('says nothing over another building, or about other fixes', () => {
    expect(shareVerdict(LINK, { ...DONE, planId: 'hollow-warehouse' })).toBeNull();
    expect(shareVerdict(LINK, { ...DONE, planId: null })).toBeNull();
    expect(shareVerdict(LINK, { ...DONE, fixes: 'fireDoor:d3:,' })).toBeNull();
  });

  it('warns that another version cannot be verified, only once the search has finished', () => {
    expect(shareVerdict({ ...LINK, simVersion: '2' }, DONE)).toEqual({ text: 'This link is from another version of EXITUS, so the score can’t be verified here.', warn: true });
    expect(shareVerdict({ ...LINK, simVersion: '2' }, { ...DONE, saved: null })).toBeNull();
  });
});
