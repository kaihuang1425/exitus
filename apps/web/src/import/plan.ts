/**
 * Your plan's store: the drawing, the editor's document and its history, and every change to them. It lives outside
 * the screen, so leaving for the simulator ("Run this plan") and coming back keeps every edit. Each change goes
 * through `commit` (or, for a paint stroke, `endStroke`), so Undo always steps back exactly one change: a patch, a whole
 * re-read, or a change of who's inside. The canvas (view.ts) reads this store and draws; it never keeps its own copy.
 */
import { create } from 'zustand';
import { parseBuildingModel, serializeBuildingModel, type BuildingModel, type PresetId } from '@exitus/model';
import { DENSITY, autoDetect, rasterise, type EditorState, type P, type Patch, type RasterResult } from '@exitus/imaging';
import { useStore } from '../store.ts';
import { closeLayer, focusOnScreen, openLayer, useUi } from '../shell/ui.ts';
import { WHO } from '../shell/words.ts';
import { lockPlan } from './editable.ts';
import { detect, loadPlanFile, loadPlanUrl, type LoadedPlan } from './load.ts';
import {
  MODEL_PX,
  applyEntry,
  checksOf,
  emptyHistory,
  fileKind,
  hintFor,
  knownPxPerM,
  nameFromFile,
  presetEntry,
  readEntry,
  record,
  reopen,
  revealPlan,
  samplePxPerM,
  snapLine,
  snapRead,
  stepBack,
  stepForward,
  toolForCheck,
  type Check,
  type Doc,
  type Entry,
  type History,
  type Line,
  type ListKey,
  type Phase,
  type ReadSnap,
  type Tool,
} from './logic.ts';

export const SAMPLES = [
  { id: 'apartment-13b', name: 'Apartment 13B', preset: 'residential-night' as PresetId },
  { id: 'hollow-warehouse', name: 'Hollow Warehouse', preset: 'attraction' as PresetId },
];
const SAVED = 'exitus.model';
/** A model opened for editing: the editor state that reads back to the very same building. */
type Reopened = NonNullable<ReturnType<typeof reopen>>;

export type ScalePop = { mode: 'width' } | { mode: 'line'; line: Line };

export interface PlanState {
  phase: Phase;
  plan: LoadedPlan | null;
  /** What the reading line names ("Reading Apartment 13B…"). */
  label: string;
  doc: Doc | null;
  hist: History;
  raster: RasterResult | null;
  checks: Check[];
  name: string;
  /** The drawn wall thickness, in pixels (the document's own, kept here for the canvas and the layer). */
  stroke: number;
  brush: number;
  tool: Tool;
  wallMode: 'wall' | 'erase';
  exitMode: 'exit' | 'main';
  /** A file that couldn't be used, said in place on the empty screen. */
  error: string | null;
  /** The tool whose one line shows; it leaves once that tool has been used. */
  hint: Tool | null;
  hintsDone: Tool[];
  /** performance.now() when the drawing started being read, and when the reveal started. */
  readT0: number;
  revealT0: number;
  /** The read is done and the reveal can start (after the drawing has dropped in). */
  ready: boolean;
  /** The reveal replayed from step 02, not a fresh read: no toasts after it. */
  replay: boolean;
  /** Bumped with each new drawing: pills and labels start over without "Fixed" flashes. */
  gen: number;
  /** The figures during the reveal, as each part lands. */
  shown: { rooms: number; doors: number; exits: number; wideK: number };
  tab: ListKey;
  /** "Plan didn't read well?" is open. */
  rdOpen: boolean;
  /** Where focus goes once the plan layer has opened: a row, or the reading settings. */
  layerFocus: { id?: string; reading?: boolean } | null;
  scalePop: ScalePop | null;
  /** The check clicked: its room is highlighted. */
  focusKey: string | null;
  hover: { key: ListKey; id: string } | null;
  /** A check under the pointer: its room is outlined. */
  hoverAt: P | null;
  /** The model "Run this plan" carried into the simulator (so the simulator can offer "Edit plan"). */
  ran: BuildingModel | null;
  /** What the live region says next. */
  say: { text: string; n: number };
}

const idle = { rooms: 0, doors: 0, exits: 0, wideK: 0 };

export const usePlan = create<PlanState>(() => ({
  phase: 'empty',
  plan: null,
  label: '',
  doc: null,
  hist: emptyHistory(),
  raster: null,
  checks: [],
  name: 'My building',
  stroke: 6,
  brush: 6,
  tool: 'pan',
  wallMode: 'wall',
  exitMode: 'exit',
  error: null,
  hint: null,
  hintsDone: [],
  readT0: 0,
  revealT0: 0,
  ready: false,
  replay: false,
  gen: 0,
  shown: idle,
  tab: 'rooms',
  rdOpen: false,
  layerFocus: null,
  scalePop: null,
  focusKey: null,
  hover: null,
  hoverAt: null,
  ran: null,
  say: { text: '', n: 0 },
}));

if (import.meta.env.DEV) Object.assign(window, { __plan: usePlan });
const get = () => usePlan.getState();
const set = (p: Partial<PlanState>) => usePlan.setState(p);
export const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
export const coarse = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
export const say = (text: string) => set({ say: { text, n: get().say.n + 1 } });

/* ---------------- effects the canvas plays (a door snapping in, a room filling, a flash after Undo) ---------------- */

export type PlanFx =
  | { kind: 'flash'; entry: Entry }
  | { kind: 'door'; id: string; a0: P; b0: P }
  | { kind: 'exit'; id: string }
  | { kind: 'room'; id: string; seed: P }
  | { kind: 'star'; from: P; to: P }
  | { kind: 'cleared'; at: P }
  | { kind: 'scale' }
  | { kind: 'zoomTo'; at: P }
  | { kind: 'fit' };
const fxListeners = new Set<(f: PlanFx) => void>();
export const planFx = {
  on(fn: (f: PlanFx) => void) {
    fxListeners.add(fn);
    return () => void fxListeners.delete(fn);
  },
  emit(f: PlanFx) {
    for (const fn of fxListeners) fn(f);
  },
};

/* ---------------- the toast: Undo only while the change it names is still the latest ---------------- */

let toastEntry: Entry | null = null;
let toastId = 0;
function toast(text: string, entry?: Entry, tone?: 'warn') {
  toastEntry = entry ?? null;
  useStore.getState().showToast(text, entry ? () => undoIfLatest(entry) : undefined, tone);
  toastId = useStore.getState().toast?.id ?? 0;
}
/** Another change after the toast's own retires its Undo. */
function retireToastUndo() {
  if (!toastEntry) return;
  const past = get().hist.past;
  if (past[past.length - 1] === toastEntry) return;
  toastEntry = null;
  if (document.activeElement?.closest('.ex-toast')) document.getElementById('plan-cv')?.focus({ preventScroll: true });
  useStore.getState().dropUndo(toastId);
}
export function undoIfLatest(e: Entry) {
  const past = get().hist.past;
  if (past[past.length - 1] !== e) return;
  // the toast's own Undo: it turns into "Undone" by itself, so it isn't retired
  toastEntry = null;
  undo();
}

/* ---------------- recompute: the reader's checks and the model, after every change ---------------- */

/** The plan as it is saved on this device (or as it was opened from there): the same again is never written. */
let savedText: string | null = null;

/** `opened`: the plan was just opened from this device, so it is already saved; only a change writes. */
function recompute(opened = false) {
  const { doc, name } = get();
  if (!doc) return set({ raster: null, checks: [] });
  const raster = rasterise(doc.S, name.trim() || 'My building', doc.preset);
  set({ raster, checks: checksOf(raster, doc.S) });
  if (!raster.model) return;
  // remember the last valid model on this device (the empty screen offers it back)
  const text = serializeBuildingModel(raster.model);
  if (opened) savedText = text;
  if (text === savedText) return;
  try {
    localStorage.setItem(SAVED, text);
    savedText = text;
  } catch {
    /* storage full or blocked: Download still works */
  }
}

/* ---------------- the history ---------------- */

export function commit(e: Entry) {
  const { doc, hist } = get();
  if (!doc) return;
  set({ doc: applyEntry(doc, e, 1), hist: record(hist, e) });
  recompute();
  retireToastUndo();
  return e;
}

export function undo() {
  const { doc, hist, phase } = get();
  if (!doc || phase !== 'edit') return;
  const r = stepBack(doc, hist);
  if (!r) return;
  set({ doc: r.doc, hist: r.h, scalePop: null, stroke: r.doc.stroke });
  recompute();
  retireToastUndo();
  planFx.emit({ kind: 'flash', entry: r.entry });
  say('Undone.');
}

export function redo() {
  const { doc, hist, phase } = get();
  if (!doc || phase !== 'edit') return;
  const r = stepForward(doc, hist);
  if (!r) return;
  set({ doc: r.doc, hist: r.h, scalePop: null, stroke: r.doc.stroke });
  recompute();
  retireToastUndo();
  planFx.emit({ kind: 'flash', entry: r.entry });
  say('Redone.');
}

/** A paint stroke paints the walls directly as the pointer moves; it becomes one entry when the pointer lifts. */
export function beginStroke() {
  const { doc } = get();
  if (!doc) return;
  set({ doc: { ...doc, S: { ...doc.S, wall: doc.S.wall.slice() } } });
}
export function endStroke(p: Extract<Patch, { kind: 'wall' }> | null) {
  const { doc, hist } = get();
  if (!doc || !p || !p.idx.length) return;
  set({ doc: { ...doc, S: { ...doc.S } }, hist: record(hist, p) });
  recompute();
  retireToastUndo();
  used(p.value ? 'wall' : 'erase');
}
/** Recheck mid-stroke, so a check can clear while the person is still painting. */
export const recheck = () => recompute();

/* ---------------- loading ---------------- */

let loadToken = 0;

async function begin(p: LoadedPlan, name: string, preset: PresetId, label: string, pxPerM?: number) {
  const token = ++loadToken;
  closePlanLayer();
  set({
    phase: 'reading',
    plan: p,
    label,
    name,
    doc: null,
    raster: null,
    checks: [],
    hist: emptyHistory(),
    error: null,
    ready: false,
    replay: false,
    readT0: performance.now(),
    gen: get().gen + 1,
    shown: idle,
    hint: null,
    hintsDone: [],
    scalePop: null,
    focusKey: null,
    hover: null,
    rdOpen: false,
    layerFocus: null,
  });
  say(`Reading ${label}`);
  // let the drawing drop in before the read takes the main thread
  await new Promise((r) => setTimeout(r, 30));
  if (token !== loadToken) return;
  const d = detect(p);
  const auto = autoDetect(d.mask, p.w, p.h, d.stroke, preset, { raw: d.raw, pxPerM });
  const S: EditorState = auto
    ? { imgW: p.w, imgH: p.h, wall: auto.wall, doors: auto.doors, exits: auto.exits, rooms: auto.rooms, scale: auto.scale }
    : { imgW: p.w, imgH: p.h, wall: d.mask, doors: [], exits: [], rooms: [], scale: pxPerM ? { a: [20, 20], b: [20 + pxPerM * 5, 20], meters: 5 } : null };
  const widthLine: Line = auto ? { a: [...auto.scale.a], b: [...auto.scale.b] } : { a: [0, 0], b: [p.w, 0] };
  set({
    doc: { S, preset, threshold: d.threshold, invert: false, auto, widthLine, dark: d.darkShare, stroke: d.stroke },
    stroke: d.stroke,
    brush: Math.max(2, Math.round(d.stroke / 2)),
    tool: auto ? 'pan' : S.scale ? 'exit' : 'scale',
    ready: true,
  });
  recompute();
}

/** Something wrong with a file: in place on the empty screen, or (while a plan is open) in the toast, keeping the plan. */
function fileError(message: string) {
  const { doc, phase } = get();
  if (doc && phase !== 'empty') {
    toast(`${message} Your plan is still open.`, undefined, 'warn');
    return;
  }
  set({ phase: 'empty', error: message });
  say(message);
}

export async function loadFile(file: File | undefined | null) {
  if (!file) return;
  const k = fileKind(file);
  if (k.kind === 'error') return fileError(k.message);
  set({ error: null });
  if (k.kind === 'json') {
    let m: BuildingModel;
    try {
      m = parseBuildingModel(JSON.parse(await file.text()));
    } catch {
      return fileError('That JSON isn’t an EXITUS building.');
    }
    // an exported plan goes straight to the simulator; it stays open here to edit, when the editor can hand the very
    // same building back (a building with furniture or windows can't be: it runs, and "Edit plan" isn't offered)
    const st = reopen(m);
    if (st) openModel(m, st);
    else lockPlan(m);
    toSimulator(m, `Loaded ${m.name}.`);
    return;
  }
  try {
    const p = await loadPlanFile(file);
    await begin(p, nameFromFile(file.name), 'office', file.name);
  } catch (e) {
    fileError(e instanceof Error ? e.message : String(e));
  }
}

export async function loadSample(id: string) {
  const s = SAMPLES.find((x) => x.id === id);
  if (!s) return;
  set({ error: null });
  try {
    const p = await loadPlanUrl(`${import.meta.env.BASE_URL}samples/${id}/plan.png`);
    await begin(p, s.name, s.preset, s.name, samplePxPerM(p.factor));
  } catch (e) {
    fileError(e instanceof Error ? e.message : String(e));
  }
}

/**
 * A model (an exported .json, or the plan saved on this device) opened for editing: no drawing, its own scale.
 * `saved`: it is the plan saved on this device, which stays as it is until something is changed.
 */
function openModel(m: BuildingModel, { S, widthLine }: Reopened, saved = false) {
  ++loadToken;
  closePlanLayer();
  const grey = new Uint8Array(S.imgW * S.imgH).fill(255);
  set({
    phase: 'edit',
    plan: { grey, w: S.imgW, h: S.imgH, factor: 1, blank: true },
    label: m.name,
    name: m.name,
    doc: { S, preset: m.preset, threshold: 128, invert: false, auto: null, widthLine, dark: 0, stroke: MODEL_PX },
    hist: emptyHistory(),
    stroke: MODEL_PX,
    brush: 4,
    tool: 'pan',
    error: null,
    ready: true,
    replay: false,
    gen: get().gen + 1,
    hint: null,
    hintsDone: [],
    scalePop: null,
    focusKey: null,
    hover: null,
    rdOpen: false,
  });
  recompute(saved);
}

/** The saved text last looked at, and the plan it opens as (null: the editor can't hand that building back). */
let savedSeen: { raw: string; model: BuildingModel; st: Reopened | null } | null = null;
/**
 * The plan saved on this device, if there is one the editor can open as the very same building: offered back on the
 * empty screen. Looking never writes; neither does opening it (until something is changed).
 */
export function savedPlan(): BuildingModel | null {
  try {
    const raw = localStorage.getItem(SAVED);
    if (!raw) return null;
    if (savedSeen?.raw !== raw) {
      const model = parseBuildingModel(JSON.parse(raw));
      savedSeen = { raw, model, st: reopen(model) };
    }
    return savedSeen.st ? savedSeen.model : null;
  } catch {
    return null;
  }
}
export function openSaved() {
  const m = savedPlan();
  const st = savedSeen?.st;
  if (!m || !st) return;
  savedSeen = null;
  openModel(m, st, true);
  say(`${m.name} is open again.`);
}

/* ---------------- the reveal ---------------- */

export function startReveal(replay = false) {
  const { doc } = get();
  if (!doc) return;
  const R = revealPlan(doc.S.rooms.length, doc.S.doors.length, !!doc.auto);
  const now = performance.now();
  set({ phase: 'reveal', replay, revealT0: reduced() ? now - R.end * 1000 : now, shown: idle, ...(replay ? { readT0: now - 10_000 } : {}) });
}

export function finishReveal() {
  const { doc, replay, plan, tool } = get();
  if (!doc) return;
  set({ phase: 'edit', replay: false });
  if (!replay) {
    if (!doc.auto) toast(`Couldn’t find the building’s outline. Mark the exits and rooms by hand.${plan?.note ? ` ${plan.note}` : ''}`, undefined, 'warn');
    else if (plan?.note) toast(plan.note);
    if (!doc.auto || doc.dark > 0.6) set({ hint: tool });
  }
  planFx.emit({ kind: 'fit' });
}

export function replayReveal() {
  const { doc, phase } = get();
  if (!doc || phase === 'reading') return;
  closePlanLayer();
  set({ scalePop: null, focusKey: null });
  startReveal(true);
}

/* ---------------- steps ---------------- */

export function goEmpty() {
  closePlanLayer();
  set({ phase: 'empty', scalePop: null, focusKey: null, hover: null });
}
export function backToPlan() {
  if (!get().doc) return;
  set({ phase: 'edit', error: null });
  planFx.emit({ kind: 'fit' });
}

/* ---------------- tools ---------------- */

export function setTool(t: Tool, o: { hint?: boolean; force?: boolean } = {}) {
  const st = get();
  const changed = t !== st.tool;
  const p: Partial<PlanState> = { tool: t };
  if (t === 'wall' || t === 'erase') p.wallMode = t;
  if (t === 'exit' || t === 'main') p.exitMode = t;
  if (o.hint && (o.force || !st.hintsDone.includes(t))) p.hint = t;
  else if (changed) p.hint = null;
  // another tool cancels a drawn scale line and keeps the old scale
  if (changed) p.scalePop = null;
  set(p);
}
/** A tool has been used: its line has done its job. */
export function used(t: Tool) {
  const st = get();
  set({ hintsDone: st.hintsDone.includes(t) ? st.hintsDone : [...st.hintsDone, t], hint: st.hint === t ? null : st.hint });
}
export const hintText = (t: Tool) => hintFor(t, coarse());
export const setBrush = (brush: number) => set({ brush: Math.max(1, Math.min(40, Math.round(brush))) });

let uid = 0;
const nextId = (p: string) => `${p}${Date.now().toString(36)}${(uid++).toString(36)}`;

/** A door or exit drawn on the plan: snapped to the doorway (straight, on the wall faces). */
export function addLine(kind: 'door' | 'exit', a: P, b: P) {
  const { doc, stroke } = get();
  if (!doc) return;
  const S = doc.S;
  const sn = snapLine(S, stroke, a, b);
  if (kind === 'door') {
    const id = nextId('d');
    commit({ kind: 'list', key: 'doors', before: S.doors, after: [...S.doors, { id, a: sn.a, b: sn.b, kind: 'normal', open: true }] });
    planFx.emit({ kind: 'door', id, a0: a, b0: b });
  } else {
    const id = nextId('e');
    commit({ kind: 'list', key: 'exits', before: S.exits, after: [...S.exits, { id, a: sn.a, b: sn.b, name: `Exit ${S.exits.length + 1}`, isMain: S.exits.length === 0 }] });
    planFx.emit({ kind: 'exit', id });
  }
  used(kind);
}

/** The floor area (m²) of the open space a point is in, to seat a room's people. */
function areaAt(p: P): number | null {
  const g = get().raster?.grid;
  if (!g) return null;
  const cx = Math.floor(p[0] / g.pxPerCell);
  const cy = Math.floor(p[1] / g.pxPerCell);
  if (cx < 0 || cy < 0 || cx >= g.w || cy >= g.h) return null;
  const r = g.room[cy * g.w + cx];
  if (r < 0) return null;
  let n = 0;
  for (let i = 0; i < g.room.length; i++) if (g.room[i] === r) n++;
  return n * 0.0625;
}

export function addRoom(p: P) {
  const { doc } = get();
  if (!doc) return;
  const S = doc.S;
  const seed: P = [Math.round(p[0]), Math.round(p[1])];
  const area = areaAt(seed);
  const occupants = area ? Math.max(1, Math.round(area * DENSITY[doc.preset])) : 5;
  const id = nextId('r');
  commit({ kind: 'list', key: 'rooms', before: S.rooms, after: [...S.rooms, { id, seed, label: `Room ${S.rooms.length + 1}`, occupants }] });
  planFx.emit({ kind: 'room', id, seed });
  used('room');
}

export function setMain(id: string) {
  const { doc } = get();
  if (!doc) return;
  const S = doc.S;
  const old = S.exits.find((x) => x.isMain);
  if (old?.id === id) return;
  const to = S.exits.find((x) => x.id === id);
  commit({ kind: 'list', key: 'exits', before: S.exits, after: S.exits.map((x) => ({ ...x, isMain: x.id === id })) });
  const mid = (l: Line): P => [(l.a[0] + l.b[0]) / 2, (l.a[1] + l.b[1]) / 2];
  if (old && to) planFx.emit({ kind: 'star', from: mid(old), to: mid(to) });
}

/** A tap or click with Main entrance: the nearest exit within reach becomes the main one. */
export function setMainNear(p: P, reach: number) {
  const { doc } = get();
  if (!doc) return;
  let best: string | null = null;
  let bd = reach;
  for (const e of doc.S.exits) {
    const d = Math.hypot((e.a[0] + e.b[0]) / 2 - p[0], (e.a[1] + e.b[1]) / 2 - p[1]);
    if (d < bd) { bd = d; best = e.id; }
  }
  if (!best) return toast(`${coarse() ? 'Tap' : 'Click'} an exit to make it the main entrance.`, undefined, 'warn');
  setMain(best);
  used('main');
}

/* ---------------- the scale ---------------- */

export function openScale(pop: ScalePop) {
  if (get().phase !== 'edit') return;
  closePlanLayer();
  set({ scalePop: pop });
}
export const closeScale = () => set({ scalePop: null });
export function applyScale(meters: number) {
  const { doc, scalePop } = get();
  if (!doc || !scalePop) return;
  const line = scalePop.mode === 'width' ? doc.widthLine : scalePop.line;
  commit({ kind: 'scale', before: doc.S.scale, after: { a: [...line.a], b: [...line.b], meters } });
  set({ scalePop: null });
  planFx.emit({ kind: 'scale' });
  used('scale');
}

/* ---------------- the plan layer: name, who's inside, rooms / exits / doors, reading ---------------- */

export function openPlanLayer(o: { tab?: ListKey; id?: string; reading?: boolean } = {}) {
  const { phase } = get();
  if (phase !== 'edit') return;
  set({ scalePop: null, ...(o.tab ? { tab: o.tab } : {}), ...(o.reading ? { rdOpen: true } : {}), layerFocus: o.id || o.reading ? { id: o.id, reading: o.reading } : null, hover: o.id && o.tab ? { key: o.tab, id: o.id } : get().hover });
  if (useUi.getState().layer !== 'plan') openLayer('plan');
}
export function closePlanLayer(user = false) {
  if (useUi.getState().layer === 'plan') closeLayer({ user });
  set({ hover: null, layerFocus: null });
}

export function setName(name: string) {
  set({ name });
}
export function commitName() {
  if (!get().name.trim()) set({ name: 'My building' });
  recompute();
}

export function setPreset(p: PresetId) {
  const { doc } = get();
  if (!doc) return;
  const e = presetEntry(doc, p);
  if (!e) return;
  commit(e);
  const total = get().doc!.S.rooms.reduce((s, r) => s + r.occupants, 0);
  say(`${WHO[p]}: ${total} ${total === 1 ? 'person' : 'people'} inside.`);
}

/** A list change as one entry (nothing when it changes nothing). */
function listChange<K extends ListKey>(key: K, map: (x: EditorState[K][number]) => EditorState[K][number]) {
  const { doc } = get();
  if (!doc) return;
  const before = doc.S[key] as EditorState[K][number][];
  const after = before.map(map);
  if (JSON.stringify(before) === JSON.stringify(after)) return;
  return commit({ kind: 'list', key, before, after });
}
export const setPeople = (id: string, n: number) => listChange('rooms', (x) => (x.id === id ? { ...x, occupants: Math.max(0, Math.round(n) || 0) } : x));
export const stepPeople = (id: string, d: number) => listChange('rooms', (x) => (x.id === id ? { ...x, occupants: Math.max(0, x.occupants + d) } : x));
export const setDoor = (id: string, v: 'open' | 'closed' | 'fire') =>
  listChange('doors', (x) => (x.id === id ? (v === 'fire' ? { ...x, kind: x.kind === 'fire' ? ('normal' as const) : ('fire' as const) } : { ...x, open: v === 'open' }) : x));

/** Typing a name shows on the plan at once; the whole rename becomes one entry when the field is left. */
export function liveRename(key: 'rooms' | 'exits', id: string, text: string) {
  const { doc } = get();
  if (!doc) return;
  const list = (doc.S[key] as { id: string }[]).map((x) => (x.id === id ? (key === 'rooms' ? { ...x, label: text } : { ...x, name: text }) : x));
  set({ doc: { ...doc, S: { ...doc.S, [key]: list } as EditorState } });
}
export function commitRename(key: 'rooms' | 'exits', id: string, before: unknown[]) {
  const { doc, hist } = get();
  if (!doc) return;
  let S = doc.S;
  if (key === 'exits') S = { ...S, exits: S.exits.map((x) => (x.id === id && !x.name.trim() ? { ...x, name: 'Exit' } : x)) };
  const after = S[key] as unknown[];
  if (JSON.stringify(before) === JSON.stringify(after)) {
    if (S !== doc.S) set({ doc: { ...doc, S } });
    return;
  }
  const e: Entry = { kind: 'list', key, before, after };
  set({ doc: { ...doc, S }, hist: record(hist, e) });
  recompute();
  retireToastUndo();
}

export function removeItem(key: ListKey, id: string) {
  const { doc } = get();
  if (!doc) return;
  const list = doc.S[key] as { id: string; label?: string; name?: string }[];
  const it = list.find((x) => x.id === id);
  if (!it) return;
  const e = commit({ kind: 'list', key, before: list, after: list.filter((x) => x.id !== id) });
  set({ hover: null });
  if (e) toast(`${key === 'rooms' ? it.label : key === 'exits' ? it.name : 'Door'} removed.`, e);
}

/* ---------------- "Plan didn't read well?": read the drawing again ---------------- */

let readBefore: ReadSnap | null = null;
/** Reads the drawing again with these settings: a preview while the slider moves (not yet in the history). */
export function previewRead(o: { threshold?: number; invert?: boolean }) {
  const { doc, plan } = get();
  if (!doc || !plan) return;
  if (!readBefore) readBefore = snapRead(doc);
  const threshold = o.threshold ?? doc.threshold;
  const invert = o.invert ?? doc.invert;
  const d = detect(plan, threshold, invert);
  const known = knownPxPerM(readBefore.auto, readBefore.S.scale);
  const auto = autoDetect(d.mask, plan.w, plan.h, d.stroke, doc.preset, { raw: d.raw, pxPerM: known });
  const S: EditorState = auto
    ? { imgW: plan.w, imgH: plan.h, wall: auto.wall, doors: auto.doors, exits: auto.exits, rooms: auto.rooms, scale: auto.scale }
    : { imgW: plan.w, imgH: plan.h, wall: d.mask, doors: [], exits: [], rooms: [], scale: readBefore.S.scale };
  set({
    doc: { ...doc, S, threshold, invert, dark: d.darkShare, stroke: d.stroke, ...(auto ? { auto, widthLine: { a: [...auto.scale.a], b: [...auto.scale.b] } as Line } : {}) },
    stroke: d.stroke,
    scalePop: null,
  });
  recompute();
}
/** …and the read goes into the history as one change, with the toast's Undo for as long as it is the latest. */
export function finishRead() {
  const { doc, hist } = get();
  const before = readBefore;
  readBefore = null;
  if (!doc || !before) return;
  const e = readEntry(before, snapRead(doc));
  if (!e) return;
  set({ hist: record(hist, e) });
  retireToastUndo();
  toast('Read it again.', e);
}

/* ---------------- checks ---------------- */

/** A check clicked: its room lights up and the plan zooms to it, and the tool that fixes it switches on. */
export function focusCheck(c: Check) {
  set({ focusKey: c.key });
  if (c.at) planFx.emit({ kind: 'zoomTo', at: c.at });
  const t = toolForCheck(c.code);
  if (t === 'width') openScale({ mode: 'width' });
  else if (t === 'rooms') openPlanLayer({ tab: 'rooms' });
  else if (t) setTool(t, { hint: true, force: true });
  say(c.message);
}

/* ---------------- finishing: download, run ---------------- */

export function download(): string | null {
  const { doc, name } = get();
  if (!doc) return null;
  const r = rasterise(doc.S, name.trim() || 'My building', doc.preset);
  if (!r.model) return null;
  const file = `${r.model.name.replace(/[^\w-]+/g, '-').toLowerCase()}.exitus.json`;
  const blob = new Blob([serializeBuildingModel(r.model)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = file;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast(`Saved ${file}.`);
  return file;
}

/** The simulator's bar, once it has drawn, and where focus lands there: back the way it came. */
const SIM_FROM_RUN = { ready: '.ex-bld', focus: ['#ex-edit-plan', '.ex-bld', '.ex-mark'] };
const SIM_FROM_BACK = { ready: '.ex-bld', focus: ['.ex-bld', '.ex-mark'] };

function toSimulator(model: BuildingModel, message: string) {
  set({ ran: model });
  const app = useStore.getState();
  app.setModel(model, null);
  // the scene opens on the plan from overhead and tilts into 3D; the plan stands quiet there, and the first line asks
  // for a fire
  useUi.setState({ carry: true });
  app.setTab('simulate');
  app.showToast(message);
  // Run leaves with the plan's bar: focus goes on to "Edit plan", the way back
  focusOnScreen(SIM_FROM_RUN);
}

/** "‹ Simulator": back to the simulator as it was; focus goes on to the building menu, where Your plan is. */
export function backToSimulator() {
  useStore.getState().setTab('simulate');
  focusOnScreen(SIM_FROM_BACK);
}

/** Run this plan: into the simulator, or (blocked) the first thing to fix. */
export function runPlan(): boolean {
  const { phase, raster, name, checks } = get();
  if (phase !== 'edit') return false;
  if (!raster?.model) {
    const b = checks.find((c) => c.block);
    if (b) focusCheck(b);
    return false;
  }
  closePlanLayer();
  set({ scalePop: null, hint: null });
  const model = { ...raster.model, name: name.trim() || 'My building' };
  toSimulator(model, `${model.name} is ready.`);
  return true;
}

/** From the simulator back to the plan it ran, every edit kept. */
export function editPlan() {
  const app = useStore.getState();
  app.setTab('import');
  if (get().doc) set({ phase: 'edit' });
}
