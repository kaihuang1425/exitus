import { describe, expect, it } from 'vitest';
import type { BuildingModel, RecordedRun } from '@exitus/model';
import { dockMarks } from './marks.ts';
import { Drain, MIN_AFTER_HOLD_MS, TOAST_MS, UNDONE_MS } from './drain.ts';
import { closesResults, fireOnScreen, hintVisible, onCrowdChange, shouldOpenResults, simulatorShows } from './rules.ts';
import { buildingName, menuEntries, sizeLine, startLine, stripTiles, WHO } from './words.ts';

const SAMPLES = [
  { id: 'blackthorn-manor', name: 'Blackthorn Manor', occupants: 144, widthM: 32, heightM: 22 },
  { id: 'hollow-warehouse', name: 'The Hollow Warehouse', occupants: 120, widthM: 36, heightM: 24 },
  { id: 'apartment-13b', name: 'Apartment 13B', occupants: 4, widthM: 12, heightM: 9 },
  { id: 'ravenhill-school', name: 'Ravenhill School, East Wing', occupants: 254, widthM: 48, heightM: 20 },
];

describe('the building menu', () => {
  it('says people and size in one mono line', () => {
    expect(sizeLine(144, 32, 22)).toBe('144 people · 32 × 22 m');
    expect(sizeLine(1, 10.75, 9)).toBe('1 person · 10.8 × 9 m');
  });

  it('lists the four samples, then "Your plan", with the one on screen selected', () => {
    const e = menuEntries(SAMPLES, 'apartment-13b', null, false);
    expect(e.map((x) => x.name)).toEqual(['Blackthorn Manor', 'The Hollow Warehouse', 'Apartment 13B', 'Ravenhill School, East Wing', 'Your plan']);
    expect(e.filter((x) => x.selected).map((x) => x.key)).toEqual(['apartment-13b']);
    expect(e[2].meta).toBe('4 people · 12 × 9 m');
    expect(e[4].meta).toBe('Drop in your own floor plan');
  });

  it('selects "Your plan" on the importer', () => {
    const e = menuEntries(SAMPLES, 'blackthorn-manor', null, true);
    expect(e.filter((x) => x.selected).map((x) => x.key)).toEqual(['plan']);
    expect(buildingName(SAMPLES, 'blackthorn-manor', null, true)).toBe('Your plan');
  });

  it('keeps a plan you loaded yourself in the menu, between the samples and "Your plan"', () => {
    const model = { name: 'My building', width: 80, height: 40, rooms: [{ occupants: 7 }, { occupants: 5 }] } as unknown as BuildingModel;
    const e = menuEntries(SAMPLES, null, model, false);
    expect(e.map((x) => x.key)).toEqual(['blackthorn-manor', 'hollow-warehouse', 'apartment-13b', 'ravenhill-school', 'custom', 'plan']);
    expect(e[4]).toEqual({ key: 'custom', name: 'My building', meta: '12 people · 20 × 10 m', selected: true });
    expect(buildingName(SAMPLES, null, model, false)).toBe('My building');
  });

  it('uses the decided words for who is inside', () => {
    expect(WHO).toEqual({ office: 'Office day', 'residential-night': 'Home at night', attraction: 'Event crowd' });
  });

  it('on a phone, whose bar has no "Your plan" button, the list leads with "Your plan"', () => {
    const e = menuEntries(SAMPLES, 'apartment-13b', null, false, true);
    expect(e.map((x) => x.key)).toEqual(['plan', 'blackthorn-manor', 'hollow-warehouse', 'apartment-13b', 'ravenhill-school']);
    expect(e.filter((x) => x.selected).map((x) => x.key)).toEqual(['apartment-13b']);
    const model = { name: 'My building', width: 80, height: 40, rooms: [{ occupants: 7 }] } as unknown as BuildingModel;
    expect(menuEntries(SAMPLES, null, model, false, true).map((x) => x.key)).toEqual(['plan', 'blackthorn-manor', 'hollow-warehouse', 'apartment-13b', 'ravenhill-school', 'custom']);
    // everywhere else it stays last, as it was
    expect(menuEntries(SAMPLES, 'apartment-13b', null, false, false).map((x) => x.key).pop()).toBe('plan');
  });
});

describe('the start strip', () => {
  it('has a tile per building with its own drawing, the one on screen selected, then "Your plan"', () => {
    const t = stripTiles(SAMPLES, 'hollow-warehouse', null, './');
    expect(t.map((x) => x.name)).toEqual(['Blackthorn Manor', 'The Hollow Warehouse', 'Apartment 13B', 'Ravenhill School, East Wing', 'Your plan']);
    expect(t.map((x) => x.thumb)).toEqual([
      './samples/blackthorn-manor/plan.png',
      './samples/hollow-warehouse/plan.png',
      './samples/apartment-13b/plan.png',
      './samples/ravenhill-school/plan.png',
      null,
    ]);
    expect(t.filter((x) => x.selected).map((x) => x.key)).toEqual(['hollow-warehouse']);
    expect(t[t.length - 1]).toEqual({ key: 'plan', name: 'Your plan', selected: false, thumb: null });
  });

  it('gives a loaded plan of your own a tile too, where the menu lists it: after the samples, before "Your plan"', () => {
    const model = { name: 'My building', width: 80, height: 40, rooms: [{ occupants: 7 }, { occupants: 5 }] } as unknown as BuildingModel;
    const t = stripTiles(SAMPLES, null, model, './');
    expect(t.map((x) => x.key)).toEqual(['blackthorn-manor', 'hollow-warehouse', 'apartment-13b', 'ravenhill-school', 'custom', 'plan']);
    expect(t[4]).toEqual({ key: 'custom', name: 'My building', selected: true, thumb: null });
    expect(t.map((x) => x.key)).toEqual(menuEntries(SAMPLES, null, model, false).map((x) => x.key));
  });

  // PLAN section 3 (2026-11-16): on a phone the "Your plan" tile is on screen without scrolling the strip
  it('on a phone the row leads with "Your plan", in the phone building list’s own order', () => {
    const t = stripTiles(SAMPLES, 'blackthorn-manor', null, './', true);
    expect(t.map((x) => x.key)).toEqual(['plan', 'blackthorn-manor', 'hollow-warehouse', 'apartment-13b', 'ravenhill-school']);
    expect(t[0]).toEqual({ key: 'plan', name: 'Your plan', selected: false, thumb: null });
    // the building on screen comes right after it, so both are in view before any swipe
    expect(t[1]).toMatchObject({ key: 'blackthorn-manor', selected: true, thumb: './samples/blackthorn-manor/plan.png' });
    expect(t.map((x) => x.key)).toEqual(menuEntries(SAMPLES, 'blackthorn-manor', null, false, true).map((x) => x.key));
    // a plan of your own goes where the phone's list puts it: after the samples
    const model = { name: 'My building', width: 80, height: 40, rooms: [{ occupants: 7 }] } as unknown as BuildingModel;
    const own = stripTiles(SAMPLES, null, model, './', true);
    expect(own.map((x) => x.key)).toEqual(['plan', 'blackthorn-manor', 'hollow-warehouse', 'apartment-13b', 'ravenhill-school', 'custom']);
    expect(own.map((x) => x.key)).toEqual(menuEntries(SAMPLES, null, model, false, true).map((x) => x.key));
    expect(own.filter((x) => x.selected).map((x) => x.key)).toEqual(['custom']);
    // everywhere else the order is as it was: "Your plan" last
    expect(stripTiles(SAMPLES, 'blackthorn-manor', null, './').map((x) => x.key).pop()).toBe('plan');
  });

  // review A3: a pressed tile shows as pressed at once, while its plan is on its way
  it('a building just picked is the selected tile, and the chosen entry of the list, before its plan has arrived', () => {
    const t = stripTiles(SAMPLES, 'blackthorn-manor', null, './', false, 'ravenhill-school');
    expect(t.filter((x) => x.selected).map((x) => x.key)).toEqual(['ravenhill-school']);
    expect(menuEntries(SAMPLES, 'blackthorn-manor', null, false, false, 'ravenhill-school').filter((x) => x.selected).map((x) => x.key)).toEqual(['ravenhill-school']);
    // over a plan of your own too: its tile lets go at once
    const model = { name: 'My building', width: 80, height: 40, rooms: [{ occupants: 7 }] } as unknown as BuildingModel;
    expect(stripTiles(SAMPLES, null, model, './', true, 'apartment-13b').filter((x) => x.selected).map((x) => x.key)).toEqual(['apartment-13b']);
    // nothing on its way: the building on screen, as before
    expect(stripTiles(SAMPLES, 'blackthorn-manor', null, './', false, null).filter((x) => x.selected).map((x) => x.key)).toEqual(['blackthorn-manor']);
    expect(stripTiles(SAMPLES, null, model, './', false, null).filter((x) => x.selected).map((x) => x.key)).toEqual(['custom']);
    // Your plan's own screen selects "Your plan", whatever is on its way behind it
    expect(menuEntries(SAMPLES, 'blackthorn-manor', null, true, false, 'ravenhill-school').filter((x) => x.selected).map((x) => x.key)).toEqual(['plan']);
  });

  it('says the one line, and no other: click with a mouse, tap with a finger', () => {
    expect(startLine(false)).toBe('Click the floor to start a fire');
    expect(startLine(true)).toBe('Tap the floor to start a fire');
  });
});

describe('the dock’s marks', () => {
  const run = {
    durationS: 80,
    lastOutS: 60,
    ghosts: [{ timeS: 20 }, { timeS: 40 }, { timeS: 90 }],
    events: [{ t: 0, kind: 'ignition', cell: 1 }, { t: 30, kind: 'jam', x: 0, y: 0 }, { t: 64, kind: 'lastOut', occId: 3 }],
  } as unknown as RecordedRun;

  it('places the fire, a tick per loss, the jams and the last one out on the scrubber', () => {
    expect(dockMarks(run)).toEqual({ dur: 80, ignition: 0, ticks: [{ at: 0.25, i: 0 }, { at: 0.5, i: 1 }, { at: 1, i: 2 }], jams: [0.375], out: 0.8 });
  });

  it('falls back to the run’s last-out time, and to no mark when nobody got out', () => {
    expect(dockMarks({ ...run, events: [] }).out).toBe(0.75);
    expect(dockMarks({ ...run, events: [], lastOutS: null }).out).toBeNull();
  });

  it('copes with an empty run', () => {
    expect(dockMarks({ durationS: 0, lastOutS: null, ghosts: [], events: [] } as unknown as RecordedRun)).toEqual({ dur: 0, ignition: 0, ticks: [], jams: [], out: null });
  });
});

describe('the toast’s clock', () => {
  it('lasts 5.2 s', () => {
    const d = new Drain();
    d.start(1000);
    expect(TOAST_MS).toBe(5200);
    expect(d.remaining(1000)).toBe(5200);
    expect(d.remaining(4000)).toBe(2200);
    expect(d.remaining(9000)).toBe(0);
  });

  it('stops while held, and keeps what was left', () => {
    const d = new Drain();
    d.start(0);
    d.hold(2000);
    expect(d.remaining(60000)).toBe(Infinity);
    d.release(60000);
    expect(d.remaining(60000)).toBe(3200);
    expect(d.remaining(61000)).toBe(2200);
  });

  it('a second hold or release changes nothing', () => {
    const d = new Drain();
    d.start(0);
    d.hold(1000);
    d.hold(3000);
    d.release(5000);
    d.release(9000);
    expect(d.remaining(5000)).toBe(4200);
  });

  it('let go with almost nothing left, it still stays a moment', () => {
    const d = new Drain();
    d.start(0);
    d.hold(5150);
    d.release(5150);
    expect(d.remaining(5150)).toBe(MIN_AFTER_HOLD_MS);
  });

  it('after Undo it says "Undone" for 1.4 s, then leaves', () => {
    const d = new Drain();
    d.start(0);
    d.undone(1000);
    expect(d.remaining(1000)).toBe(UNDONE_MS);
    expect(d.remaining(2400)).toBe(0);
  });

  it('the "Undone" beat runs even though the press had the pointer or the keyboard on the toast', () => {
    const d = new Drain();
    d.start(0);
    d.hold(1000);
    d.undone(1500);
    expect(d.isHeld).toBe(false);
    expect(d.remaining(1500)).toBe(UNDONE_MS);
    expect(d.remaining(2900)).toBe(0);
  });

  it('nothing holds it once it says "Undone"; the next toast can be held again', () => {
    const d = new Drain();
    d.start(0);
    d.undone(1000);
    d.hold(1200);
    expect(d.remaining(1200)).toBe(1200);
    d.release(2000);
    expect(d.remaining(2400)).toBe(0);
    d.start(5000);
    d.hold(6000);
    expect(d.remaining(9000)).toBe(Infinity);
  });
});

describe('the shell’s rules', () => {
  const base = { tab: 'simulate', layer: null, userClosed: false, hasRun: true, lostSoFar: 0, ended: false };

  it('brings the results with the first loss or at the end of the run', () => {
    expect(shouldOpenResults(base)).toBe(false);
    expect(shouldOpenResults({ ...base, lostSoFar: 1 })).toBe(true);
    expect(shouldOpenResults({ ...base, ended: true })).toBe(true);
  });

  it('never over another layer, after the person closed them, or off the simulator', () => {
    expect(shouldOpenResults({ ...base, lostSoFar: 3, layer: 'inside' })).toBe(false);
    expect(shouldOpenResults({ ...base, lostSoFar: 3, userClosed: true })).toBe(false);
    expect(shouldOpenResults({ ...base, lostSoFar: 3, layer: 'results' })).toBe(false);
    expect(shouldOpenResults({ ...base, lostSoFar: 3, tab: 'import' })).toBe(false);
    expect(shouldOpenResults({ ...base, lostSoFar: 3, hasRun: false })).toBe(false);
  });

  it('only closing the results keeps them away; closing who’s inside or the plan does not', () => {
    expect(closesResults('results', true)).toBe(true);
    expect(closesResults('inside', true)).toBe(false);
    expect(closesResults('plan', true)).toBe(false);
    expect(closesResults('results', false)).toBe(false);
    expect(closesResults(null, true)).toBe(false);
  });

  // owner decision 6 (2026-11-16): the first line no longer waits for "the person has started a fire" (a flag the
  // shell kept, guessed from a moved ignition). It shows for exactly as long as no fire is on screen, and it sits in
  // the start strip, so the toast (above the strip) and a phone's sheet no longer take its place.
  it('shows the first line for as long as no fire is on screen, on the simulator, once the building is there', () => {
    const h = { tab: 'simulate', hasModel: true, fire: false };
    expect(hintVisible(h)).toBe(true);
    expect(hintVisible({ ...h, fire: true })).toBe(false);
    expect(hintVisible({ ...h, tab: 'import' })).toBe(false);
    expect(hintVisible({ ...h, hasModel: false })).toBe(false);
  });

  it('a fire is on screen from the click that starts it (before its run is in), while it burns, and when it failed', () => {
    const quiet = { run: null, running: false, failure: null };
    expect(fireOnScreen(quiet)).toBe(false);
    expect(fireOnScreen({ ...quiet, running: true })).toBe(true);
    expect(fireOnScreen({ ...quiet, run: {} })).toBe(true);
    expect(fireOnScreen({ ...quiet, run: {}, running: true })).toBe(true);
    expect(fireOnScreen({ ...quiet, failure: { what: 'run' } })).toBe(true);
  });

  it('a building that was only opened has no fire: a moved ring, another crowd or an open layer starts nothing', () => {
    // nothing but a run, a start or a failure counts; the ring's cell, who is inside and the layer are not even asked
    const opened = { run: null, running: false, failure: null, ignition: 11, preset: 'office', seed: 7, layer: 'inside' };
    const moved = { ...opened, ignition: 12, preset: 'attraction', seed: 8, layer: null };
    expect(fireOnScreen(opened)).toBe(false);
    expect(fireOnScreen(moved)).toBe(false);
  });

  it('the one rule: no fire shows the strip, its line and the ring; a fire shows the dock and the HUD; never both', () => {
    expect(simulatorShows(false)).toEqual({ strip: true, ring: true, hint: true, dock: false, hud: false });
    expect(simulatorShows(true)).toEqual({ strip: false, ring: false, hint: false, dock: true, hud: true });
    for (const fire of [false, true]) {
      const s = simulatorShows(fire);
      expect(s.strip).not.toBe(s.dock);
      expect(s.hud).toBe(s.dock);
      expect(s.ring).toBe(s.strip);
      expect(s.hint).toBe(s.strip);
    }
  });

  it('who’s inside or a new crowd reruns a fire that is on screen, and starts nothing when none is', () => {
    expect(onCrowdChange(true)).toBe('rerun');
    expect(onCrowdChange(false)).toBe('stand');
  });
});
