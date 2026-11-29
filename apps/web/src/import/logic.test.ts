/**
 * Your plan's contract: the door snap and swing, the check keys, the figure counts, the history (who's inside and a
 * re-read are one entry each), the scale entry in m and ft, the samples' known scale, and a saved plan opening again as
 * the same building. Runs the real sample drawings (public/samples/<id>/plan.png) through the real reader.
 */
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { parseBuildingModel, serializeBuildingModel, type BuildingModel, type PresetId } from '@exitus/model';
import { layoutArb } from '@exitus/model/testing';
import { autoDetect, detectWalls, drawLayout, rasterise, type EditorState, type P } from '@exitus/imaging';
import {
  HISTORY_CAP,
  applyEntry,
  checksOf,
  emptyHistory,
  figuresOf,
  fileKind,
  isEstimate,
  knownPxPerM,
  modelToState,
  parseLength,
  presetEntry,
  readEntry,
  record,
  reopen,
  revealCounts,
  revealPlan,
  sameBuilding,
  samplePxPerM,
  snapLine,
  snapRead,
  stepBack,
  stepForward,
  swingOf,
  toolForCheck,
  wideText,
  type Doc,
  type Entry,
  type Line,
} from './logic.ts';

/** An 8-bit greyscale, non-interlaced PNG (what tools/png.ts writes), decoded with node's zlib. */
function readGreyPng(file: URL) {
  const buf = readFileSync(file);
  let p = 8;
  let w = 0;
  let h = 0;
  const idat: Buffer[] = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p);
    const type = buf.toString('ascii', p + 4, p + 8);
    const data = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') {
      w = data.readUInt32BE(0);
      h = data.readUInt32BE(4);
      if (data[8] !== 8 || data[9] !== 0 || data[12] !== 0) throw new Error('not 8-bit greyscale');
    } else if (type === 'IDAT') idat.push(data);
    p += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const grey = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (w + 1)];
    const row = raw.subarray(y * (w + 1) + 1, (y + 1) * (w + 1));
    for (let x = 0; x < w; x++) {
      const a = x ? grey[y * w + x - 1] : 0;
      const b = y ? grey[(y - 1) * w + x] : 0;
      const c = x && y ? grey[(y - 1) * w + x - 1] : 0;
      const pa = Math.abs(b - c);
      const pb = Math.abs(a - c);
      const pc = Math.abs(a + b - 2 * c);
      const pred = f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      grey[y * w + x] = (row[x] + pred) & 255;
    }
  }
  return { grey, w, h };
}

const PLAN = readGreyPng(new URL('../../public/samples/apartment-13b/plan.png', import.meta.url));

/** The editor's own read of the apartment: as a sample (its known 40 px/m) or as an upload (the reader's estimate). */
function read(pxPerM?: number, preset: PresetId = 'residential-night', grey = PLAN.grey) {
  const d = detectWalls(grey, PLAN.w, PLAN.h);
  const auto = autoDetect(d.mask, PLAN.w, PLAN.h, d.stroke, preset, { raw: d.raw, pxPerM });
  if (!auto) throw new Error('no outline');
  const S: EditorState = { imgW: PLAN.w, imgH: PLAN.h, wall: auto.wall, doors: auto.doors, exits: auto.exits, rooms: auto.rooms, scale: auto.scale };
  const doc: Doc = { S, preset, threshold: d.threshold, invert: false, auto, widthLine: { a: auto.scale.a, b: auto.scale.b }, dark: d.darkShare, stroke: d.stroke };
  return { d, auto, S, doc };
}

const sample = read(samplePxPerM(1));

// the sample's doorways, in drawing pixels (tools/samples.ts at 40 px/m): Bedroom 2's door and the living room's
const BED2_OPENING = { x0: 360, x1: 399, y0: 160, y1: 169 };
const LIVING_OPENING = { x0: 80, x1: 179, y0: 220, y1: 229 };

describe('the door snap', () => {
  it('a crooked line across a doorway lands straight, centred in the wall, its ends on the wall faces', () => {
    const s = snapLine(sample.S, sample.d.stroke, [357, 166], [405, 164]);
    expect(s.a[1]).toBe(s.b[1]);
    expect(s.a[1]).toBeGreaterThanOrEqual(BED2_OPENING.y0);
    expect(s.a[1]).toBeLessThanOrEqual(BED2_OPENING.y1);
    expect(Math.abs(s.a[0] - BED2_OPENING.x0)).toBeLessThanOrEqual(1);
    expect(Math.abs(s.b[0] - BED2_OPENING.x1)).toBeLessThanOrEqual(1);
  });

  it('a wide doorway snaps the same way, and a line drawn right to left keeps its direction', () => {
    const s = snapLine(sample.S, sample.d.stroke, [176, 224], [86, 227]);
    expect(s.a[1]).toBe(s.b[1]);
    expect(s.a[1]).toBeGreaterThanOrEqual(LIVING_OPENING.y0);
    expect(s.a[1]).toBeLessThanOrEqual(LIVING_OPENING.y1);
    expect(Math.abs(s.a[0] - LIVING_OPENING.x1)).toBeLessThanOrEqual(1);
    expect(Math.abs(s.b[0] - LIVING_OPENING.x0)).toBeLessThanOrEqual(1);
  });

  it('with no opening there (a doorway drawn shut) the line is straightened along the wall it crosses', () => {
    const s = snapLine(sample.S, sample.d.stroke, [300, 158], [330, 171]);
    expect(s.a[1]).toBe(s.b[1]);
    expect(s.a[1]).toBeGreaterThanOrEqual(160);
    expect(s.a[1]).toBeLessThanOrEqual(169);
  });

  it('the door swings the way the drawing’s own arc does (Bedroom 2’s opens into the hallway, hinged on the left)', () => {
    for (const drawn of [[[357, 166], [405, 164]], [[405, 164], [357, 166]]] as [P, P][]) {
      const d = snapLine(sample.S, sample.d.stroke, drawn[0], drawn[1]);
      const sw = swingOf(PLAN.grey, PLAN.w, PLAN.h, sample.S.wall, d);
      const hinge = sw.hinge === 'a' ? d.a : d.b;
      const other = sw.hinge === 'a' ? d.b : d.a;
      expect(Math.abs(hinge[0] - BED2_OPENING.x0)).toBeLessThanOrEqual(1);
      const mid = Math.atan2(other[1] - hinge[1], other[0] - hinge[0]) + (sw.dir * Math.PI) / 4;
      expect(Math.sin(mid)).toBeGreaterThan(0.5); // into the hallway, below the wall
    }
  });
});

/** Bedroom 2 with its doorway walled up: nobody in it can reach an exit. */
function bedroomShut(S: EditorState): EditorState {
  const wall = S.wall.slice();
  for (let y = BED2_OPENING.y0; y <= BED2_OPENING.y1; y++) for (let x = BED2_OPENING.x0 - 1; x <= BED2_OPENING.x1 + 1; x++) wall[y * S.imgW + x] = 1;
  const doors = S.doors.filter((d) => !(Math.abs((d.a[0] + d.b[0]) / 2 - 380) < 20 && Math.abs((d.a[1] + d.b[1]) / 2 - 165) < 10));
  return { ...S, wall, doors };
}

describe('the check keys', () => {
  const shut = bedroomShut(sample.S);
  const bedroom = shut.rooms.find((r) => r.seed[0] > 360 && r.seed[1] < 160)!;
  const checks = checksOf(rasterise(shut, 'Apartment 13B', 'residential-night'), shut);
  const unreachable = checks.find((c) => c.code === 'UNREACHABLE')!;

  it('a check that names a room is keyed by its code and that room’s id', () => {
    expect(bedroom).toBeTruthy();
    expect(unreachable.key).toBe(`UNREACHABLE|${bedroom.id}`);
    expect(unreachable.block).toBe(true);
  });

  it('renaming the room changes the words but not the key, so the pill is not shown as fixed', () => {
    const renamed = { ...shut, rooms: shut.rooms.map((r) => (r.id === bedroom.id ? { ...r, label: 'Guest room' } : r)) };
    const again = checksOf(rasterise(renamed, 'Apartment 13B', 'residential-night'), renamed);
    const same = again.find((c) => c.code === 'UNREACHABLE')!;
    expect(same.message).not.toBe(unreachable.message);
    expect(same.message).toContain('Guest room');
    expect(new Set(again.map((c) => c.key))).toEqual(new Set(checks.map((c) => c.key)));
  });

  it('blockers come first, a warning does not block, and nobody inside at all does', () => {
    const empty = { ...sample.S, rooms: sample.S.rooms.map((r) => ({ ...r, occupants: 0 })) };
    const r = rasterise(empty, 'x', 'office');
    const c = checksOf(r, empty);
    expect(c.find((x) => x.code === 'NO_PEOPLE')?.block).toBe(true);
    const two = { ...sample.S, rooms: [...sample.S.rooms, { id: 'rX', seed: sample.S.rooms[0].seed.map((v) => v + 6) as P, label: 'Nook', occupants: 1 }] };
    const c2 = checksOf(rasterise(two, 'x', 'office'), two);
    const same = c2.find((x) => x.code === 'SAME_ROOM')!;
    expect(same.key).toBe('SAME_ROOM|rX');
    expect(same.block).toBe(false);
    expect(c2[0].block || c2.every((x) => !x.block)).toBe(true);
  });

  it('each check switches on the tool that fixes it', () => {
    expect(toolForCheck('UNREACHABLE')).toBe('door');
    expect(toolForCheck('NO_EXIT')).toBe('exit');
    expect(toolForCheck('MAIN_COUNT')).toBe('main');
    expect(toolForCheck('NO_SCALE')).toBe('scale');
    expect(toolForCheck('TOO_SMALL')).toBe('width');
    expect(toolForCheck('NO_PEOPLE')).toBe('rooms');
  });
});

describe('the figures', () => {
  it('Apartment 13B: 5 rooms, 4 doorways, 1 exit, 12 m wide, with no "≈" at its known scale', () => {
    const f = figuresOf(sample.S, sample.doc.widthLine);
    expect({ rooms: f.rooms, doors: f.doors, exits: f.exits }).toEqual({ rooms: 5, doors: 4, exits: 1 });
    expect(f.wide).toBeCloseTo(12, 1);
    expect(wideText(f.wide, isEstimate(sample.auto, sample.S.scale))).toBe('12 m');
  });

  it('a door drawn across a doorway adds one to the doorways figure', () => {
    const d = snapLine(sample.S, sample.d.stroke, [86, 227], [176, 224]);
    const S = { ...sample.S, doors: [...sample.S.doors, { id: 'dX', ...d, kind: 'normal' as const, open: true }] };
    expect(figuresOf(S, sample.doc.widthLine).doors - figuresOf(sample.S, sample.doc.widthLine).doors).toBe(1);
  });

  it('during the reveal each figure counts up as its part lands, from nothing to the whole', () => {
    const f = figuresOf(sample.S, sample.doc.widthLine);
    const R = revealPlan(f.rooms, f.doors, true);
    expect(revealCounts(R, 0, f)).toEqual({ rooms: 0, doors: 0, exits: 0, wideK: 0 });
    let last = { rooms: 0, doors: 0, exits: 0 };
    for (let t = 0; t <= R.end; t += 0.05) {
      const c = revealCounts(R, t, f);
      expect(c.rooms).toBeGreaterThanOrEqual(last.rooms);
      expect(c.doors).toBeGreaterThanOrEqual(last.doors);
      last = c;
    }
    expect(revealCounts(R, R.end, f)).toEqual({ rooms: 5, doors: 4, exits: 1, wideK: 1 });
    // rooms land before doors, doors before exits, exits before the width
    expect(R.dAt).toBeGreaterThan(0.75);
    expect(R.eAt).toBeGreaterThan(R.dAt);
    expect(R.sAt).toBeGreaterThan(R.eAt);
  });
});

describe('the samples’ known scale', () => {
  it('samples read at 40 px per metre (scaled down: fewer per working pixel)', () => {
    expect(samplePxPerM(1)).toBe(40);
    expect(samplePxPerM(2)).toBe(20);
    expect(sample.auto.scaleFrom).toBe('given');
    expect(isEstimate(sample.auto, sample.S.scale)).toBe(false);
    expect(knownPxPerM(sample.auto, sample.S.scale)).toBeCloseTo(40, 5);
  });

  it('an uploaded drawing keeps the reader’s estimate, with "≈", until someone sets the scale', () => {
    const up = read();
    expect(up.auto.scaleFrom).not.toBe('given');
    expect(isEstimate(up.auto, up.S.scale)).toBe(true);
    expect(wideText(figuresOf(up.S, up.doc.widthLine).wide, true).startsWith('≈')).toBe(true);
    // a re-read estimates again rather than freezing the guess as if it were known
    expect(knownPxPerM(up.auto, up.S.scale)).toBeUndefined();
    const typed = { ...up.S.scale!, meters: 12 };
    expect(isEstimate(up.auto, typed)).toBe(false);
    expect(knownPxPerM(up.auto, typed)).toBeGreaterThan(0);
  });
});

describe('the scale entry', () => {
  it('takes any decimal in metres', () => {
    expect(parseLength('12', 'm')).toBe(12);
    expect(parseLength(' 10.85 ', 'm')).toBe(10.85);
    expect(parseLength('12,5', 'm')).toBe(12.5);
    expect(parseLength('.5', 'm')).toBe(0.5);
  });
  it('turns feet into metres (39.37 ft, which step 0.1 used to refuse, is 12 m)', () => {
    expect(parseLength('39.37', 'ft')).toBeCloseTo(12, 2);
    expect(parseLength('10', 'ft')).toBeCloseTo(3.048, 6);
  });
  it('refuses nothing, zero, negatives and words', () => {
    for (const t of ['', '0', '-3', 'abc', '1.2.3', '12 m']) expect(parseLength(t, 'm')).toBeNull();
  });
});

describe('the history', () => {
  it('who’s inside is one entry: Undo puts back the crowd type and every head count together', () => {
    const e = presetEntry(sample.doc, 'attraction')!;
    const after = applyEntry(sample.doc, e, 1);
    expect(after.preset).toBe('attraction');
    expect(after.S.rooms.map((r) => r.occupants)).not.toEqual(sample.doc.S.rooms.map((r) => r.occupants));
    const h = record(emptyHistory(), e);
    expect(h.past).toHaveLength(1);
    const back = stepBack(after, h)!;
    expect(back.doc.preset).toBe('residential-night');
    expect(back.doc.S.rooms).toEqual(sample.doc.S.rooms);
    const again = stepForward(back.doc, back.h)!;
    expect(again.doc.preset).toBe('attraction');
    expect(again.doc.S.rooms).toEqual(after.S.rooms);
    expect(presetEntry(sample.doc, 'residential-night')).toBeNull();
  });

  it('a re-read is one entry however many times the slider moved, and Undo brings back the plan as it was', () => {
    let doc = sample.doc;
    const before = snapRead(doc);
    for (const t of [90, 140, 180]) {
      const r = detectWalls(PLAN.grey, PLAN.w, PLAN.h, { threshold: t });
      const auto = autoDetect(r.mask, PLAN.w, PLAN.h, r.stroke, doc.preset, { raw: r.raw, pxPerM: 40 });
      const S = auto ? { ...doc.S, wall: auto.wall, doors: auto.doors, exits: auto.exits, rooms: auto.rooms, scale: auto.scale } : { ...doc.S, wall: r.mask };
      doc = { ...doc, S, threshold: t, auto: auto ?? doc.auto };
    }
    const e = readEntry(before, snapRead(doc))!;
    const h = record(record(emptyHistory(), { kind: 'scale', before: null, after: sample.S.scale }), e);
    expect(h.past).toHaveLength(2);
    const back = stepBack(doc, h)!;
    expect(back.entry.kind).toBe('read');
    expect(back.doc.threshold).toBe(sample.doc.threshold);
    expect(back.doc.S).toBe(sample.doc.S);
    expect(back.h.past).toHaveLength(1);
    expect(readEntry(before, before)).toBeNull();
  });

  it('Undo of a re-read puts back the wall thickness doors snap with, and Redo brings the new one', () => {
    // read as a dark drawing, the paper is the "wall": the reader measures a far thicker stroke
    const r = detectWalls(PLAN.grey, PLAN.w, PLAN.h, { invert: true });
    expect(r.stroke).not.toBe(sample.d.stroke);
    const after: Doc = { ...sample.doc, S: { ...sample.doc.S, wall: r.mask }, invert: true, stroke: r.stroke };
    const e = readEntry(snapRead(sample.doc), snapRead(after))!;
    const back = stepBack(after, record(emptyHistory(), e))!;
    expect(back.doc.stroke, 'the wall thickness after Undo of "Read it again"').toBe(sample.d.stroke);
    expect(back.doc.invert).toBe(false);
    expect(stepForward(back.doc, back.h)!.doc.stroke).toBe(r.stroke);
  });

  it('keeps 100 steps, and a new change after Undo drops what could be redone', () => {
    let h = emptyHistory();
    const e: Entry = { kind: 'scale', before: null, after: null };
    for (let i = 0; i < HISTORY_CAP + 7; i++) h = record(h, e);
    expect(h.past).toHaveLength(HISTORY_CAP);
    const back = stepBack(sample.doc, h)!;
    expect(back.h.future).toHaveLength(1);
    expect(record(back.h, e).future).toHaveLength(0);
  });
});

describe('files and saved plans', () => {
  it('says in plain words what it can’t use', () => {
    expect(fileKind({ name: 'site.png', type: 'image/png', size: 14889779 })).toEqual({ kind: 'error', message: 'That file is 14.2 MB. The limit is 10 MB.' });
    expect(fileKind({ name: 'notes.docx', type: '', size: 10 })).toEqual({ kind: 'error', message: 'Use a PNG, JPEG or PDF floor plan.' });
    expect(fileKind({ name: 'a.pdf', type: '', size: 10 }).kind).toBe('pdf');
    expect(fileKind({ name: 'b.exitus.json', type: '', size: 10 }).kind).toBe('json');
  });

  it('a saved model opens as an editable plan that reads back to the same building', () => {
    const m = parseBuildingModel(JSON.parse(readFileSync(new URL('../../public/samples/apartment-13b/model.json', import.meta.url), 'utf8')));
    const { S, widthLine } = modelToState(m);
    const r = rasterise(S, m.name, m.preset);
    expect(r.model).toBeTruthy();
    expect(r.model!.width).toBe(m.width);
    expect(r.model!.exits.length).toBe(m.exits.length);
    expect(r.model!.doors.length).toBe(m.doors.length);
    expect(r.model!.rooms.reduce((n, x) => n + x.occupants, 0)).toBe(m.rooms.reduce((n, x) => n + x.occupants, 0));
    expect(isEstimate(null, S.scale)).toBe(false);
    expect(figuresOf(S, widthLine).wide).toBeCloseTo(12, 5);
    const line: Line = widthLine;
    expect(line.b[0] - line.a[0]).toBe(S.imgW);
    // the same contract for what is really saved: the models the reader makes from both sample drawings
    // (the hand-made model above reads back, but none is ever saved; the suite below goes further on these two)
    for (const dr of DRAWINGS) {
      const made = saved(dr.S, dr.name, dr.preset);
      const st = modelToState(made);
      const back = rasterise(st.S, made.name, made.preset);
      expect(back.model, `${dr.name}: reads back`).toBeTruthy();
      expect(back.model!.width).toBe(made.width);
      expect(back.model!.exits.length).toBe(made.exits.length);
      expect(back.model!.doors.length).toBe(made.doors.length);
      expect(back.model!.rooms.length, `${dr.name}: rooms`).toBe(made.rooms.length);
      expect(back.model!.rooms.reduce((n, x) => n + x.occupants, 0), `${dr.name}: people`).toBe(made.rooms.reduce((n, x) => n + x.occupants, 0));
      expect(back.errors.map((e) => e.code), `${dr.name}: checks`).toEqual([]);
      expect(isEstimate(null, st.S.scale)).toBe(false);
      expect(figuresOf(st.S, st.widthLine).wide).toBeCloseTo(figuresOf(dr.S, dr.widthLine).wide!, 5);
    }
  });
});

/* ---------------- a saved plan, opened again (the reader's own models, for both sample drawings) ---------------- */

/** A sample drawing as Your plan reads it (at its known 40 px/m), with the model it saves and runs. */
function drawn(id: string, name: string, preset: PresetId) {
  const png = readGreyPng(new URL(`../../public/samples/${id}/plan.png`, import.meta.url));
  const d = detectWalls(png.grey, png.w, png.h);
  const auto = autoDetect(d.mask, png.w, png.h, d.stroke, preset, { raw: d.raw, pxPerM: samplePxPerM(1) });
  if (!auto) throw new Error('no outline');
  const S: EditorState = { imgW: png.w, imgH: png.h, wall: auto.wall, doors: auto.doors, exits: auto.exits, rooms: auto.rooms, scale: auto.scale };
  return { name, preset, S, widthLine: { a: auto.scale.a, b: auto.scale.b } as Line };
}
/** What "Run this plan" saves on the device, as it comes back from storage. */
function saved(S: EditorState, name: string, preset: PresetId): BuildingModel {
  const r = rasterise(S, name, preset);
  if (!r.model) throw new Error(`blocked: ${r.errors.map((e) => e.code).join(', ')}`);
  return parseBuildingModel(JSON.parse(serializeBuildingModel(r.model)));
}
const across = (l: Line) => Math.abs(l.b[0] - l.a[0]) >= Math.abs(l.b[1] - l.a[1]);
const listed = (m: BuildingModel) => ({
  rooms: m.rooms.filter((r) => r.label !== 'Corridor' || r.occupants).map((r) => `${r.label}: ${r.occupants}`),
  doors: m.doors.map((d) => `${d.kind} ${d.open ? 'open' : 'closed'}`),
  exits: m.exits.map((e) => `${e.name}${e.isMain ? ' (main)' : ''}`),
});
const inEditor = (S: EditorState) => ({
  rooms: S.rooms.map((r) => `${r.label}: ${r.occupants}`),
  doors: S.doors.map((d) => `${d.kind} ${d.open ? 'open' : 'closed'}`),
  exits: S.exits.map((e) => `${e.name}${e.isMain ? ' (main)' : ''}`),
});

const DRAWINGS = [drawn('apartment-13b', 'Apartment 13B', 'residential-night'), drawn('hollow-warehouse', 'Hollow Warehouse', 'attraction')];

describe.each(DRAWINGS)('$name, read from its drawing, saved and opened again', (dr) => {
  const m = saved(dr.S, dr.name, dr.preset);
  const st = reopen(m);

  it('opens for editing, and reads back as the very same building', () => {
    expect(st, 'the saved plan opens for editing').not.toBeNull();
    const back = rasterise(st!.S, m.name, m.preset);
    expect(listed(back.model!), 'rooms, names, head counts, doors and exits after reopening').toEqual(listed(m));
    expect(back.model, 'the whole saved model after reopening').toEqual(m);
  });

  it('lists the same rooms with their names and head counts, doors (kind, open) and exits (name, main)', () => {
    expect(inEditor(st!.S)).toEqual(listed(m));
    expect(figuresOf(st!.S, st!.widthLine)).toMatchObject({ doors: m.doors.length, exits: m.exits.length });
  });

  it('keeps its width, with no "≈", and raises no check the drawing did not have', () => {
    expect(figuresOf(st!.S, st!.widthLine).wide).toBeCloseTo(figuresOf(dr.S, dr.widthLine).wide!, 5);
    expect(isEstimate(null, st!.S.scale)).toBe(false);
    // (a second room marked in one open space is not part of a model, so that one warning can't come back)
    const was = checksOf(rasterise(dr.S, dr.name, dr.preset), dr.S).filter((c) => c.code !== 'SAME_ROOM').map((c) => c.code);
    expect(checksOf(rasterise(st!.S, m.name, m.preset), st!.S).map((c) => c.code)).toEqual(was);
  });

  it('draws each door and exit along its own doorway (a door beside a wall end is taller than it is wide in the model)', () => {
    expect(st!.S.doors.map(across), 'each door runs the way it was drawn').toEqual(dr.S.doors.map(across));
    expect(st!.S.exits.map(across), 'each exit runs the way it was drawn').toEqual(dr.S.exits.map(across));
  });

  it('opened a second time it is still the same: nothing drifts from visit to visit', () => {
    const once = rasterise(st!.S, m.name, m.preset).model!;
    const twice = rasterise(reopen(once)!.S, m.name, m.preset).model;
    expect(twice).toEqual(m);
  });

  it('edited before it was saved (a closed door, a fire door, names, head counts, another main exit), it opens as edited', () => {
    const main = dr.S.exits.length > 1 ? dr.S.exits[1].id : dr.S.exits[0].id;
    const S: EditorState = {
      ...dr.S,
      doors: dr.S.doors.map((d, i) => (i === 0 ? { ...d, open: false } : i === 1 ? { ...d, kind: 'fire' as const } : d)),
      rooms: dr.S.rooms.map((r, i) => (i === 0 ? { ...r, label: 'Kitchen', occupants: r.occupants + 20 } : r)),
      exits: dr.S.exits.map((e) => ({ ...e, name: e.id === main ? 'Front door' : e.name, isMain: e.id === main })),
    };
    const edited = saved(S, 'Edited', 'office');
    const again = reopen(edited)!;
    expect(rasterise(again.S, 'Edited', 'office').model).toEqual(edited);
    const now = inEditor(again.S);
    expect(now.doors.slice(0, 2)).toEqual(['normal closed', 'fire open']);
    expect(now.rooms).toContain(`Kitchen: ${dr.S.rooms[0].occupants + 20}`);
    expect(now.exits).toContain('Front door (main)');
  });
});

describe('what the editor can and can’t open again', () => {
  it('a building with furniture and windows (the editor draws neither) is not opened for editing', () => {
    const manor = parseBuildingModel(JSON.parse(readFileSync(new URL('../../public/samples/blackthorn-manor/model.json', import.meta.url), 'utf8')));
    expect((manor.props?.length ?? 0) + (manor.windows?.length ?? 0)).toBeGreaterThan(0);
    expect(reopen(manor)).toBeNull();
    // (the furniture and windows alone decide it: its walls, doors and rooms do read back)
    expect(reopen({ ...manor, fictional: false }), 'a building with furniture and windows').toBeNull();
  });

  it('a building whose door no drawn line could make is not opened for editing (it would read back as another building)', () => {
    const m = saved(DRAWINGS[0].S, 'Apartment 13B', 'residential-night');
    expect(reopen(m)).not.toBeNull();
    // the first door as two cells that don't touch: two rows apart
    const first = m.doors[0].cells[0];
    const odd: BuildingModel = { ...m, doors: m.doors.map((d, i) => (i === 0 ? { ...d, cells: [first, 1, first + 2 * m.width, 1] } : d)) };
    expect(reopen(odd), 'a building that reads back differently').toBeNull();
  });

  it('any drawing the reader reads (margins, a sheet frame, lettering, an estimated scale), saved and opened again, is the same building', () => {
    const drawing = fc.record({
      pxPerM: fc.constantFrom(24, 28, 32, 36, 40, 44, 48),
      margin: fc.integer({ min: 0, max: 60 }),
      frame: fc.boolean(),
      windows: fc.boolean(),
      text: fc.boolean(),
      given: fc.boolean(),
    });
    let opened = 0;
    fc.assert(
      fc.property(layoutArb, drawing, (layout, d) => {
        const { grey, w, h } = drawLayout(layout, d);
        const walls = detectWalls(grey, w, h);
        const auto = autoDetect(walls.mask, w, h, walls.stroke, layout.preset, { raw: walls.raw, pxPerM: d.given ? d.pxPerM : undefined });
        if (!auto) return;
        const S: EditorState = { imgW: w, imgH: h, wall: auto.wall, doors: auto.doors, exits: auto.exits, rooms: auto.rooms, scale: auto.scale };
        const model = rasterise(S, 'Drawn', layout.preset).model;
        if (!model) return;
        const st = reopen(model);
        if (!st) throw new Error(`not opened for editing: ${JSON.stringify(d)}`);
        const back = rasterise(st.S, 'Drawn', layout.preset).model;
        if (!back || !sameBuilding(back, model)) throw new Error(`reads back as another building: ${JSON.stringify(d)}`);
        // the width is the model's own, to the cell: within two cells of the drawing's
        const wide = figuresOf(st.S, st.widthLine).wide!;
        if (Math.abs(wide - figuresOf(S, { a: auto.scale.a, b: auto.scale.b }).wide!) > 0.5) throw new Error(`width ${wide} m: ${JSON.stringify(d)}`);
        // the same building with room ids that aren't the reader's (they say nothing about the ground outside) opens too
        const renamed: BuildingModel = { ...model, rooms: model.rooms.map((r, i) => ({ ...r, id: `room-${i}` })) };
        const st2 = reopen(renamed);
        const back2 = st2 && rasterise(st2.S, 'Drawn', layout.preset).model;
        if (!back2 || !sameBuilding(back2, renamed)) throw new Error(`with other room ids it reads back as another building: ${JSON.stringify(d)}`);
        opened++;
      }),
      { numRuns: 40, seed: 20261116 },
    );
    expect(opened).toBeGreaterThan(20);
  });
});
