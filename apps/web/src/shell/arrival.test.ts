// Owner decision 6 (2026-11-16): the simulator arrives quiet, and you pick a start. These are the ways in from inside
// the app, on the real store: a building opened from a tile or the menu, "Run this plan", a link that names a fire,
// the worst place for a fire, who's inside and New crowd. (The ways in by an address are in links.test.ts.)
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { parseBuildingModel, type RecordedRun } from '@exitus/model';
import { useStore, type SampleInfo } from '../store.ts';
import { fireOnScreen, simulatorShows } from './rules.ts';
import { spotSeenFromHome, standing, suggestedSpot } from '../simulate/spot.ts';
import { pickBuilding, useUi } from './ui.ts';
import { moveRing } from '../simulate/fire.ts';
import { sceneName } from './words.ts';

// Node has no workers. This one never answers, so a fire that is started stays "being worked out": all these need.
class SilentWorker {
  postMessage() {}
  addEventListener() {}
  removeEventListener() {}
  terminate() {}
}
Object.assign(globalThis, { Worker: SilentWorker });

const read = (path: string) => JSON.parse(readFileSync(new URL(`../../public/samples/${path}`, import.meta.url), 'utf8'));
const SAMPLES = read('index.json') as SampleInfo[];
const manor = parseBuildingModel(read('blackthorn-manor/model.json'));
const school = parseBuildingModel(read('ravenhill-school/model.json'));
const flat = parseBuildingModel(read('apartment-13b/model.json'));

const st = () => useStore.getState();
const shows = () => simulatorShows(fireOnScreen(st()));
const QUIET = { strip: true, ring: true, hint: true, dock: false, hud: false };
const FIRE = { strip: false, ring: false, hint: false, dock: true, hud: true };
/** Where everyone stands, as one string. */
const places = (r: RecordedRun | null) => (r ? Array.from(r.xs.slice(0, r.occupantCount)).map((x, i) => `${x.toFixed(2)},${r.ys[i].toFixed(2)}`).join(' ') : '');

beforeEach(() => {
  // the simulator's way of opening a building (main.tsx sets it); the first building, as the page opens it
  useStore.setState({ arriveQuiet: true, samples: SAMPLES, seed: 1 });
  st().setModel(manor, 'blackthorn-manor');
});

describe('a building opened in the simulator stands quiet', () => {
  it('the first building: nothing burns, nothing plays, the people stand waiting, the ring is on its own fire hint', () => {
    const s = st();
    expect(s.run).toBeNull();
    expect(s.running).toBe(false);
    expect(s.playing).toBe(false);
    expect(s.t).toBe(0);
    expect(shows()).toEqual(QUIET);
    expect(s.still?.occupantCount).toBe(144);
    expect(s.still?.frameCount).toBe(1);
    expect(new Set(s.still!.states)).toEqual(new Set([0]));
    // Blackthorn Manor names where its first fire starts: 9.5 m, 14 m, in the Entrance Hall
    expect(s.ignition).toBe(1811);
    expect(s.suggested).toBe(1811);
    expect(s.compiled!.rooms[s.compiled!.fireRoom[s.ignition]].label).toBe('Entrance Hall');
  });

  it('a building picked from a tile or the menu: quiet, for that building', () => {
    st().setModel(school, 'ravenhill-school');
    const s = st();
    expect(s.planId).toBe('ravenhill-school');
    expect(shows()).toEqual(QUIET);
    expect(s.still?.occupantCount).toBe(254);
    // no hint of its own: the most open spot of its largest room
    const C = s.compiled!;
    const largest = C.rooms.filter((r) => !r.isCorridor).sort((a, b) => b.cells.length - a.cells.length)[0];
    expect(C.rooms[C.fireRoom[s.ignition]]).toBe(largest);
    expect(C.fireFlammable[s.ignition]).toBe(1);
    // the one function everyone asks (the worker that starts this fire as the page opens asks it too)
    expect(s.suggested).toBe(suggestedSpot(school, C));
    expect(s.ignition).toBe(s.suggested);
  });

  it('"Run this plan" (a plan of your own has no id): quiet too, the ring in its largest room', () => {
    st().setModel(flat, null);
    const s = st();
    expect(s.planId).toBeNull();
    expect(shows()).toEqual(QUIET);
    expect(s.still?.occupantCount).toBe(flat.rooms.reduce((n, r) => n + r.occupants, 0));
    const C = s.compiled!;
    const largest = C.rooms.filter((r) => !r.isCorridor).sort((a, b) => b.cells.length - a.cells.length)[0];
    expect(C.rooms[C.fireRoom[s.ignition]]).toBe(largest);
    // ...on floor the opening view shows (review A8): not the old spot behind the flat's front wall (cell 339)
    expect(s.suggested).toBe(suggestedSpot(flat, C));
    expect(s.ignition).toBe(295);
    expect(spotSeenFromHome(standing(flat, C), C, s.ignition)).toBe(true);
    expect(spotSeenFromHome(standing(flat, C), C, 339)).toBe(false);
    // and the people stand as that fire finds them, so the fire worked out ahead is the one the ring starts
    expect(s.still?.config.ignitionCell).toBe(295);
  });

  it('a quiet link may name who is inside and the crowd: still quiet, with them', () => {
    st().setModel(manor, 'blackthorn-manor', { preset: 'office', seed: 77 });
    const s = st();
    expect(shows()).toEqual(QUIET);
    expect(s.preset).toBe('office');
    expect(s.seed).toBe(77);
    expect(s.still?.config).toMatchObject({ preset: 'office', seed: 77, ignitionCell: 1811 });
  });

  it('opening another building drops the fire that was on screen', () => {
    useStore.setState({ run: {} as RecordedRun, running: true });
    expect(shows()).toEqual(FIRE);
    st().setModel(school, 'ravenhill-school');
    expect(st().run).toBeNull();
    expect(st().running).toBe(false);
    expect(shows()).toEqual(QUIET);
  });
});

describe('the ways in that open on a fire', () => {
  it('a run link plays the fire it names, from the first moment: the dock and the HUD, no strip, no ring', () => {
    st().setModel(manor, 'blackthorn-manor', { preset: 'residential-night', ignition: 808, seed: 7, t: 40 });
    const s = st();
    expect(s.running).toBe(true);
    expect(s.ignition).toBe(808);
    expect(s.preset).toBe('residential-night');
    expect(s.seed).toBe(7);
    expect(shows()).toEqual(FIRE);
  });

  it('#haunt and share links play the building’s own first fire under the search, as before', () => {
    st().setModel(manor, 'blackthorn-manor', { play: true });
    expect(st().running).toBe(true);
    expect(st().ignition).toBe(1811);
    expect(st().preset).toBe(manor.preset);
    expect(shows()).toEqual(FIRE);
  });

  it('the landing page’s hero still plays by itself (it never asks to arrive quiet)', () => {
    useStore.setState({ arriveQuiet: false });
    st().setModel(manor, 'blackthorn-manor');
    expect(st().running).toBe(true);
    expect(st().still).toBeNull();
  });
});

describe('starting the fire', () => {
  it('the click is the action: a fire is on screen at once, before its run is in', () => {
    void st().runSim();
    expect(st().running).toBe(true);
    expect(st().run).toBeNull();
    expect(shows()).toEqual(FIRE);
  });

  it('a first fire somewhere else re-stands the people for it at once (nobody starts standing in the fire)', () => {
    const before = places(st().still);
    st().setIgnition(349); // the Ballroom
    void st().runSim();
    const s = st();
    expect(s.still?.config.ignitionCell).toBe(349);
    expect(places(s.still)).not.toBe(before);
    expect(s.still?.occupantCount).toBe(144);
  });

  it('moving the ring starts nothing', () => {
    st().setIgnition(349);
    expect(st().running).toBe(false);
    expect(shows()).toEqual(QUIET);
    expect(st().suggested).toBe(1811);
  });
});

describe('who’s inside and New crowd', () => {
  it('while quiet they start nothing: no run, nothing running, nothing playing', () => {
    st().setPreset('office');
    st().crowdChanged();
    let s = st();
    expect(s.preset).toBe('office');
    expect(s.still?.config.preset).toBe('office');
    expect([s.run, s.running, s.playing, s.failure]).toEqual([null, false, false, null]);
    expect(shows()).toEqual(QUIET);
    st().setSeed(48213);
    st().crowdChanged();
    s = st();
    expect(s.seed).toBe(48213);
    expect([s.run, s.running, s.playing, s.failure]).toEqual([null, false, false, null]);
    expect(shows()).toEqual(QUIET);
  });

  it('a new crowd changes the people shown; who is inside changes who they are, not where they stand', () => {
    const first = places(st().still);
    st().setSeed(48213);
    st().crowdChanged();
    const second = places(st().still);
    expect(second).not.toBe(first);
    expect(st().still?.occupantCount).toBe(144);
    st().setPreset('residential-night');
    st().crowdChanged();
    expect(st().still?.config).toMatchObject({ preset: 'residential-night', seed: 48213 });
    expect(places(st().still)).toBe(second);
  });

  it('with a fire on screen they run it again, as before', () => {
    useStore.setState({ run: {} as RecordedRun, running: false });
    st().setPreset('office');
    st().crowdChanged();
    expect(st().running).toBe(true);
    useStore.setState({ running: false });
    st().setSeed(9);
    st().crowdChanged();
    expect(st().running).toBe(true);
  });
});

// Review findings A3 and A11: a building's plan is fetched, and may arrive after the person has asked for something
// else. The fetch is held here, plan by plan, and let go when the test says.
describe('the latest thing asked for wins', () => {
  const held = new Map<string, { resolve(json: unknown): void; reject(e: Error): void }>();
  /** A sample address that has never been fetched (each address is fetched once per page), served this building. */
  let n = 0;
  const plans = new Map<string, unknown>();
  const late = (file: string) => {
    const id = `late-${++n}`;
    plans.set(id, read(file));
    return id;
  };
  const idOf = (url: string) => /samples\/([^/]+)\/model\.json/.exec(url)![1];
  Object.assign(globalThis, {
    fetch: (url: string) =>
      new Promise((resolve, reject) => {
        held.set(idOf(String(url)), { resolve: (json) => resolve({ ok: true, json: async () => json }), reject });
      }),
  });
  const arrive = (id: string) => held.get(id)!.resolve(plans.get(id));
  const tick = () => new Promise((r) => setTimeout(r, 0));

  it('a pressed building shows as picked at once, and stops when its plan lands', async () => {
    const id = late('ravenhill-school/model.json');
    const landing = st().selectSample(id);
    await tick();
    expect(st().picking).toBe(id);
    expect(st().planId).toBe('blackthorn-manor');
    arrive(id);
    expect(await landing).toBe(true);
    expect(st().planId).toBe(id);
    expect(st().picking).toBeNull();
    expect(shows()).toEqual(QUIET);
  });

  it('an earlier pick whose plan arrives late never lands over a later pick', async () => {
    const slow = late('ravenhill-school/model.json');
    const quick = late('apartment-13b/model.json');
    const first = st().selectSample(slow);
    await tick();
    const second = st().selectSample(quick);
    await tick();
    expect(st().picking).toBe(quick);
    arrive(quick);
    expect(await second).toBe(true);
    expect(st().planId).toBe(quick);
    arrive(slow);
    expect(await first).toBe(false);
    expect(st().planId).toBe(quick);
    expect(st().model?.name).toBe('Apartment 13B');
    expect(st().picking).toBeNull();
  });

  it('...nor over a fire started on the building still on screen', async () => {
    const slow = late('ravenhill-school/model.json');
    const first = st().selectSample(slow);
    await tick();
    void st().runSim();
    expect(st().picking).toBeNull();
    arrive(slow);
    expect(await first).toBe(false);
    expect(st().planId).toBe('blackthorn-manor');
    expect(st().running).toBe(true);
    expect(shows()).toEqual(FIRE);
  });

  it('...nor over the twelve crowds, or the search for the worst fire, started on the building still on screen', async () => {
    for (const start of [() => void st().startHaunting(), () => void st().summon('before')]) {
      const slow = late('ravenhill-school/model.json');
      const first = st().selectSample(slow);
      await tick();
      expect(st().picking).toBe(slow);
      start();
      expect(st().picking).toBeNull();
      arrive(slow);
      expect(await first).toBe(false);
      expect(st().planId).toBe('blackthorn-manor');
    }
    // the search is still the one that was started: the late plan did not stop it
    expect(st().haunt.searching).toBe('before');
  });

  it('a building picked while a search runs still lands when the search ends and plays its worst fire', async () => {
    const worst = [{ cell: st().ignition, worstSeed: 1 }] as unknown as NonNullable<ReturnType<typeof st>['haunt']['before']>;
    useStore.setState((s) => ({ haunt: { ...s.haunt, before: worst } }));
    const slow = late('ravenhill-school/model.json');
    const picked = st().selectSample(slow);
    await tick();
    void st().replayHaunt('before', true);
    expect(st().picking).toBe(slow);
    arrive(slow);
    expect(await picked).toBe(true);
    expect(st().planId).toBe(slow);
  });

  it('...nor over "Run this plan" or an opened .json (a plan of your own put on screen)', async () => {
    const slow = late('ravenhill-school/model.json');
    const first = st().selectSample(slow);
    await tick();
    st().setModel(flat, null);
    arrive(slow);
    expect(await first).toBe(false);
    expect(st().planId).toBeNull();
    expect(st().model).toBe(flat);
    expect(st().picking).toBeNull();
  });

  it('...nor over the building on screen, picked again', async () => {
    const slow = late('ravenhill-school/model.json');
    const first = st().selectSample(slow);
    await tick();
    expect(st().picking).toBe(slow);
    pickBuilding('blackthorn-manor');
    expect(st().picking).toBeNull();
    arrive(slow);
    expect(await first).toBe(false);
    expect(st().planId).toBe('blackthorn-manor');
  });

  it('a plan that cannot be fetched: the pressed tile goes back, and the building on screen stays', async () => {
    const gone = late('ravenhill-school/model.json');
    const landing = st().selectSample(gone);
    await tick();
    expect(st().picking).toBe(gone);
    held.get(gone)!.reject(new Error('offline'));
    await expect(landing).rejects.toThrow('offline');
    expect(st().picking).toBeNull();
    expect(st().planId).toBe('blackthorn-manor');
    expect(shows()).toEqual(QUIET);
  });

  it('...but a failed older pick does not un-press a newer one', async () => {
    const gone = late('ravenhill-school/model.json');
    const next = late('apartment-13b/model.json');
    const first = st().selectSample(gone);
    await tick();
    const second = st().selectSample(next);
    await tick();
    held.get(gone)!.reject(new Error('offline'));
    await expect(first).rejects.toThrow('offline');
    expect(st().picking).toBe(next);
    arrive(next);
    expect(await second).toBe(true);
  });

  // A11: the page opened on Your plan loads its first sample behind it. Going to the simulator is not asking for
  // another building, so that sample still lands; the screen is whatever the visitor made it.
  it('changing screens asks for nothing: the sample on its way still lands, and the screen stays where the visitor put it', async () => {
    const behind = late('blackthorn-manor/model.json');
    useStore.setState({ tab: 'import' });
    const landing = st().selectSample(behind);
    await tick();
    st().setTab('simulate');
    arrive(behind);
    expect(await landing).toBe(true);
    expect(st().planId).toBe(behind);
    expect(st().tab).toBe('simulate');
  });
});

// Review finding A10: a toast belongs to the building it was raised on.
describe('a toast and the building it was raised on', () => {
  it('leaves when the person picks another building, at the pick', () => {
    st().showToast('A new crowd is inside.');
    pickBuilding('never-fetched-1');
    expect(st().toast).toBeNull();
  });

  it('stays when the building on screen is picked again, and when a building is put on screen (the fallback at boot, "<name> is ready.")', () => {
    st().showToast('A new crowd is inside.');
    pickBuilding('blackthorn-manor');
    expect(st().toast?.text).toBe('A new crowd is inside.');
    st().showToast('That link points to a plan this app doesn’t have. Showing a sample instead.', undefined, 'warn');
    st().setModel(manor, 'blackthorn-manor');
    expect(st().toast?.text).toMatch(/Showing a sample instead/);
    st().setModel(flat, null);
    st().showToast('Apartment 13B is ready.');
    expect(st().toast?.text).toBe('Apartment 13B is ready.');
    // the crowd number carries over to the next building, as it always did
    st().setSeed(74208);
    st().setModel(school, 'ravenhill-school');
    expect(st().seed).toBe(74208);
  });
});

// Review finding A9: the ring's place is said.
describe('the ring moved with the arrow keys', () => {
  it('the scene is named with the room the ring is in, in the results’ own words', () => {
    expect(sceneName('Entrance Hall')).toBe('Start a fire at the ring, in the Entrance Hall. The arrow keys move the ring.');
  });

  it('says the room when it crosses into another one, and nothing while it stays in the same room', () => {
    useUi.setState({ ringSays: null });
    const C = st().compiled!;
    const room = () => C.rooms[C.fireRoom[st().ignition]].label;
    expect(room()).toBe('Entrance Hall');
    moveRing(1, 0);
    expect(room()).toBe('Entrance Hall');
    expect(useUi.getState().ringSays).toBeNull();
    // keep going one way until the ring is in another room
    let said = 0;
    for (let i = 0; i < 80 && room() === 'Entrance Hall'; i++) moveRing(1, 0);
    const second = room();
    expect(second).not.toBe('Entrance Hall');
    expect(useUi.getState().ringSays?.text).toBe(second);
    said = useUi.getState().ringSays!.n;
    // back the other way: the first room is said again, as a new thing to say
    for (let i = 0; i < 80 && room() === second; i++) moveRing(-1, 0);
    expect(room()).toBe('Entrance Hall');
    expect(useUi.getState().ringSays).toEqual({ text: 'Entrance Hall', n: said + 1 });
    // and it started nothing
    expect(shows()).toEqual(QUIET);
  });
});
