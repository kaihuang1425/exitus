/**
 * The plan on screen: one canvas that draws the drawing, what the reader found and what is being drawn now, plus the
 * room and exit labels set into it. It reads the plan store (plan.ts) and never keeps a copy of the document. It also
 * owns the view (fit, zoom, pan, pinch), the gestures that edit (paint, lines, taps), the reveal's motion, and the
 * small effects (a door snapping in, a room filling, a flash after Undo). Motion reads one clock, so reduced motion
 * just jumps each one to its end.
 */
import { brushPatch, type EditorState, type P, type RasterResult } from '@exitus/imaging';
import { useUi } from '../shell/ui.ts';
import type { LoadedPlan } from './load.ts';
import { doorAt, figuresOf, isEstimate, revealCounts, revealPlan, roomAt, sameLine, swingOf, wideText, widthM, type Entry, type Line, type Reveal, type Swing } from './logic.ts';
import {
  addLine,
  addRoom,
  beginStroke,
  endStroke,
  finishReveal,
  openPlanLayer,
  closePlanLayer,
  openScale,
  planFx,
  recheck,
  reduced,
  setMainNear,
  startReveal,
  used,
  usePlan,
  type PlanFx,
} from './plan.ts';

const LILAC = '#C59EFF';
const ECTO = '#B6F36A';
const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const lerp = (a: number, b: number, u: number) => a + (b - a) * u;
const easeOut = (u: number) => 1 - (1 - u) ** 3;
const easeInOut = (u: number) => (u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2);
const back = (u: number) => 1 + 2.2 * (u - 1) ** 3 + 1.2 * (u - 1) ** 2;
const dist = (a: P, b: P) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const mk = (w: number, h: number) => {
  const c = document.createElement('canvas');
  c.width = Math.max(1, w);
  c.height = Math.max(1, h);
  return c;
};
const now = () => performance.now() / 1000;
const phone = () => matchMedia('(max-width: 760px)').matches;
const PERSON = '<svg class="ex-i" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="7.5" r="3.5"/><path d="M5 20a7 7 0 0 1 14 0"/></svg>';
const STAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l2.6 5.6 6 .7-4.5 4 1.3 6-5.4-3.1-5.4 3.1 1.3-6-4.5-4 6-.7z"/></svg>';
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
/** A small stamp as an element arrives (Web Animations, so React never fights over its classes). */
const stamp = (el: Element) => {
  if (!reduced()) el.animate([{ transform: 'scale(1.5) rotate(-6deg)', opacity: 0.2 }, { transform: 'scale(0.94) rotate(1deg)', opacity: 1, offset: 0.55 }, { transform: 'none', opacity: 1 }], { duration: 450, easing: 'cubic-bezier(0.34, 1.45, 0.5, 1)' });
};

type View = { s: number; tx: number; ty: number };
interface Region {
  stroke: Path2D;
  fill: Path2D;
  bbox: { x0: number; y0: number; x1: number; y1: number };
}
type Flash = { t0: number; ids?: Set<string>; key?: string; box?: { x0: number; y0: number; x1: number; y1: number }; scale?: boolean; region?: Region; ok?: boolean };
type Gesture =
  | { mode: 'pan'; last: [number, number]; moved: number; p: P; button: number }
  | { mode: 'pinch'; d: number; m: [number, number] }
  | { mode: 'brush'; value: 0 | 1; idx: number[]; before: number[]; last: P; rc: number }
  | { mode: 'line'; a: P; cur: P }
  | { mode: 'tap'; p: P; start: [number, number]; moved: number };

export class PlanView {
  private ctx: CanvasRenderingContext2D;
  private CW = 1;
  private CH = 1;
  private DPR = 1;
  view: View = { s: 1, tx: 0, ty: 0 };
  private vt: { from: View; to: View; t0: number; dur: number } | null = null;
  userView = false;
  private fitS = 1;
  private saved: { view: View; user: boolean } | null = null;
  private needs = true;
  private animUntil = 0;
  private raf = 0;
  private timer = 0;
  private lastFrame = 0;
  private ink: HTMLCanvasElement | null = null;
  private inkFor: LoadedPlan | null = null;
  private wallCv: HTMLCanvasElement | null = null;
  private wallImg: ImageData | null = null;
  private wallFor: Uint8Array | null = null;
  private floorCv: HTMLCanvasElement | null = null;
  private floorFor: RasterResult | null = null;
  private seeded = new Map<number, number>();
  private regions = new Map<number, Region>();
  private swings = new Map<string, Swing>();
  private R: Reveal | null = null;
  private revealFor = -1;
  private layers: (HTMLCanvasElement | null)[] = [];
  private boxes: (Region['bbox'] | null)[] = [];
  private corr: HTMLCanvasElement | null = null;
  private fx = { door: new Map<string, { t0: number; a0: P; b0: P }>(), exit: new Map<string, { t0: number }>(), room: new Map<string, { t0: number; seed: P }>(), star: null as null | { t0: number; from: P; to: P }, flash: [] as Flash[] };
  private ptrs = new Map<number, [number, number]>();
  private gest: Gesture | null = null;
  private cursor: P | null = null;
  private hover: { key: string; id: string; region?: Region } | null = null;
  private roomEls = new Map<string, HTMLElement>();
  private exitEls = new Map<string, HTMLElement>();
  private gen = -1;
  private off: (() => void)[] = [];
  private scaleShown = false;

  constructor(
    private stage: HTMLElement,
    private cv: HTMLCanvasElement,
    private labels: HTMLElement,
  ) {
    this.ctx = cv.getContext('2d')!;
    this.sizeCanvas();
    this.bind();
    this.off.push(usePlan.subscribe((s, p) => this.onStore(s, p)));
    this.off.push(planFx.on((f) => this.onFx(f)));
    let wasLayer = useUi.getState().layer === 'plan';
    this.off.push(
      useUi.subscribe((u) => {
        const open = u.layer === 'plan';
        if (open !== wasLayer) {
          wasLayer = open;
          this.onLayer(open);
        }
      }),
    );
    const ro = new ResizeObserver(() => {
      const wasPhone = this.wasPhone;
      this.sizeCanvas();
      if (phone() !== wasPhone) {
        this.wasPhone = phone();
        this.userView = false;
        this.saved = null;
      }
      if (!this.userView) this.fitView(true);
    });
    ro.observe(stage);
    this.off.push(() => ro.disconnect());
    // the checks and the dock change size as pills come and go: the plan refits, so a pill never covers its room
    const ro2 = new ResizeObserver(() => {
      if (usePlan.getState().phase === 'edit' && !this.gest && !this.userView) this.fitView(false);
    });
    for (const q of ['.plan-checks', '.plan-dock']) {
      const el = stage.querySelector(q);
      if (el) ro2.observe(el);
    }
    this.off.push(() => ro2.disconnect());
    this.onStore(usePlan.getState(), null);
    this.fitView(true);
    const loop = () => {
      this.lastFrame = performance.now();
      this.tick();
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
    // if frames stop (a hidden or throttled tab), a timer keeps the reveal moving so nothing waits forever
    this.timer = window.setInterval(() => {
      if (performance.now() - this.lastFrame > 150) this.tick();
    }, 80);
    // the dev server lets a browser proof click real spots of the plan (plan pixels → page pixels)
    if (import.meta.env.DEV) Object.assign(window, { __planView: this });
  }
  private wasPhone = phone();

  destroy() {
    cancelAnimationFrame(this.raf);
    clearInterval(this.timer);
    for (const f of this.off) f();
    this.labels.innerHTML = '';
    if ((window as unknown as { __planView?: PlanView }).__planView === this) delete (window as unknown as { __planView?: PlanView }).__planView;
  }

  dirty() {
    this.needs = true;
  }
  private animate(d: number) {
    this.animUntil = Math.max(this.animUntil, now() + d);
  }

  /* ---------------- store and effects ---------------- */

  private onStore(s: ReturnType<typeof usePlan.getState>, p: ReturnType<typeof usePlan.getState> | null) {
    if (s.gen !== this.gen) {
      this.gen = s.gen;
      this.fx = { door: new Map(), exit: new Map(), room: new Map(), star: null, flash: [] };
      this.labels.innerHTML = '';
      this.roomEls.clear();
      this.exitEls.clear();
      this.swings.clear();
      this.userView = false;
      this.saved = null;
      this.scaleShown = false;
    }
    if (s.plan !== this.inkFor) this.makeInk(s.plan);
    if (s.doc && s.doc.S.wall !== this.wallFor) this.rebuildWalls(s.doc.S);
    if (s.raster !== this.floorFor) this.buildFloor(s.raster, s.doc?.S ?? null);
    if (!p || s.doc?.S !== p.doc?.S || s.doc?.S.rooms !== p.doc?.S.rooms || s.doc?.S.exits !== p.doc?.S.exits) this.syncLabels();
    if (s.phase !== p?.phase) {
      if (s.phase === 'reading') this.fitView(true);
      if (s.phase === 'reveal') this.prepareReveal();
      if (s.phase === 'edit' && p && p.phase === 'empty') this.fitView(true);
      if (s.phase !== 'edit') this.gest = null;
    }
    if (s.phase === 'reveal' && s.revealT0 !== this.revealFor) this.prepareReveal();
    if (s.doc?.threshold !== p?.doc?.threshold || s.doc?.invert !== p?.doc?.invert) this.swings.clear();
    this.dirty();
  }

  private onFx(f: PlanFx) {
    const t = now();
    const r = reduced();
    switch (f.kind) {
      case 'flash':
        this.flashEntry(f.entry);
        break;
      case 'door':
        if (!r) this.fx.door.set(f.id, { t0: t, a0: f.a0, b0: f.b0 });
        this.animate(1.1);
        break;
      case 'exit':
        if (!r) this.fx.exit.set(f.id, { t0: t });
        this.animate(0.9);
        break;
      case 'room':
        if (!r) this.fx.room.set(f.id, { t0: t, seed: f.seed });
        this.animate(0.9);
        break;
      case 'star':
        if (!r) this.fx.star = { t0: t, from: f.from, to: f.to };
        this.animate(0.5);
        break;
      case 'cleared': {
        const region = this.regionAt(f.at);
        if (region) this.fx.flash.push({ t0: t, region, ok: true });
        this.animate(0.9);
        break;
      }
      case 'scale':
        this.fx.flash.push({ t0: t, scale: true });
        this.animate(0.8);
        break;
      case 'zoomTo': {
        const region = this.regionAt(f.at);
        if (region) this.zoomTo(region.bbox);
        this.animate(1.8);
        break;
      }
      case 'fit':
        this.userView = false;
        this.fitView(false);
        break;
    }
    this.dirty();
  }

  private flashEntry(e: Entry) {
    const t = now();
    const S = usePlan.getState().doc?.S;
    if (!S || e.kind === 'read') return;
    if (e.kind === 'preset') {
      this.fx.flash.push({ t0: t, ids: new Set(S.rooms.map((r) => r.id)), key: 'rooms' });
    } else if (e.kind === 'list') {
      const ids = new Set<string>();
      const before = new Map((e.before as { id: string }[]).map((x) => [x.id, JSON.stringify(x)]));
      const after = new Map((e.after as { id: string }[]).map((x) => [x.id, JSON.stringify(x)]));
      for (const [id, v] of after) if (before.get(id) !== v) ids.add(id);
      for (const id of before.keys()) if (!after.has(id)) ids.add(id);
      this.fx.flash.push({ t0: t, ids, key: e.key });
    } else if (e.kind === 'wall') {
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -1;
      let y1 = -1;
      for (const i of e.idx) {
        const x = i % S.imgW;
        const y = (i - x) / S.imgW;
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
      this.fx.flash.push({ t0: t, box: { x0, y0, x1, y1 } });
    } else this.fx.flash.push({ t0: t, scale: true });
    this.animate(0.8);
  }

  private onLayer(open: boolean) {
    const st = usePlan.getState();
    if (st.phase !== 'edit' || !st.doc) return;
    if (open) {
      this.saved = { view: { ...this.view }, user: this.userView };
      requestAnimationFrame(() => {
        const V = this.view;
        const S = st.doc!.S;
        const x1 = V.tx + S.imgW * V.s;
        const y1 = V.ty + S.imgH * V.s;
        const covered = phone() ? y1 > this.CH * 0.4 : x1 > this.CW - 420;
        if (covered) this.tweenView(this.fitTarget());
      });
    } else {
      if (this.saved) {
        this.tweenView(this.saved.view);
        this.userView = this.saved.user;
      }
      this.saved = null;
      this.hover = null;
    }
    this.dirty();
  }

  /* ---------------- caches ---------------- */

  private makeInk(p: LoadedPlan | null) {
    this.inkFor = p;
    this.ink = null;
    if (!p) return;
    const c = mk(p.w, p.h);
    const g = c.getContext('2d')!;
    const im = g.createImageData(p.w, p.h);
    for (let i = 0; i < p.grey.length; i++) {
      const o = i * 4;
      im.data[o] = 196;
      im.data[o + 1] = 186;
      im.data[o + 2] = 214;
      im.data[o + 3] = Math.round((255 - p.grey[i]) * 0.55);
    }
    g.putImageData(im, 0, 0);
    this.ink = c;
  }

  private rebuildWalls(S: EditorState) {
    this.wallFor = S.wall;
    const c = mk(S.imgW, S.imgH);
    const g = c.getContext('2d')!;
    const im = g.createImageData(S.imgW, S.imgH);
    for (let i = 0; i < S.wall.length; i++)
      if (S.wall[i]) {
        const o = i * 4;
        im.data[o] = 185;
        im.data[o + 1] = 174;
        im.data[o + 2] = 199;
        im.data[o + 3] = 118;
      }
    g.putImageData(im, 0, 0);
    this.wallCv = c;
    this.wallImg = im;
  }

  private paintWallPixels(idx: ArrayLike<number>, v: number) {
    const S = usePlan.getState().doc?.S;
    if (!S || !this.wallImg || !this.wallCv) return;
    const d = this.wallImg.data;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -1;
    let y1 = -1;
    for (let k = 0; k < idx.length; k++) {
      const i = idx[k];
      const o = i * 4;
      if (v) {
        d[o] = 185;
        d[o + 1] = 174;
        d[o + 2] = 199;
        d[o + 3] = 118;
      } else d[o + 3] = 0;
      const x = i % S.imgW;
      const y = (i - x) / S.imgW;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
    if (x1 >= 0) this.wallCv.getContext('2d')!.putImageData(this.wallImg, 0, 0, x0, y0, x1 - x0 + 1, y1 - y0 + 1);
    this.dirty();
  }

  private regionIndexAt(p: P | undefined | null): number {
    const G = usePlan.getState().raster?.grid;
    if (!G || !p) return -1;
    const cx = Math.floor(p[0] / G.pxPerCell);
    const cy = Math.floor(p[1] / G.pxPerCell);
    if (cx < 0 || cy < 0 || cx >= G.w || cy >= G.h) return -1;
    return G.room[cy * G.w + cx];
  }
  private regionInfo(ri: number): Region | null {
    if (ri < 0) return null;
    const hit = this.regions.get(ri);
    if (hit) return hit;
    const G = usePlan.getState().raster?.grid;
    if (!G) return null;
    const k = G.pxPerCell;
    const stroke = new Path2D();
    const fill = new Path2D();
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -1;
    let y1 = -1;
    for (let i = 0; i < G.room.length; i++) {
      if (G.room[i] !== ri) continue;
      const x = i % G.w;
      const y = (i - x) / G.w;
      fill.rect(x * k, y * k, k + 0.4, k + 0.4);
      if (y === 0 || G.room[i - G.w] !== ri) { stroke.moveTo(x * k, y * k); stroke.lineTo((x + 1) * k, y * k); }
      if (y === G.h - 1 || G.room[i + G.w] !== ri) { stroke.moveTo(x * k, (y + 1) * k); stroke.lineTo((x + 1) * k, (y + 1) * k); }
      if (x === 0 || G.room[i - 1] !== ri) { stroke.moveTo(x * k, y * k); stroke.lineTo(x * k, (y + 1) * k); }
      if (x === G.w - 1 || G.room[i + 1] !== ri) { stroke.moveTo((x + 1) * k, y * k); stroke.lineTo((x + 1) * k, (y + 1) * k); }
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
    const info = { stroke, fill, bbox: { x0: x0 * k, y0: y0 * k, x1: (x1 + 1) * k, y1: (y1 + 1) * k } };
    this.regions.set(ri, info);
    return info;
  }
  regionAt(p: P | undefined | null) {
    return this.regionInfo(this.regionIndexAt(p));
  }

  private buildFloor(raster: RasterResult | null, S: EditorState | null) {
    this.floorFor = raster;
    this.seeded = new Map();
    this.regions = new Map();
    this.floorCv = null;
    const G = raster?.grid;
    if (!G || !S) return;
    S.rooms.forEach((r, i) => {
      const ri = this.regionIndexAt(r.seed);
      if (ri >= 0 && !this.seeded.has(ri)) this.seeded.set(ri, i);
    });
    const c = mk(G.w, G.h);
    const g = c.getContext('2d')!;
    const im = g.createImageData(G.w, G.h);
    for (let i = 0; i < G.room.length; i++) {
      const ri = G.room[i];
      if (ri < 0) continue;
      const si = this.seeded.get(ri);
      im.data.set(si === undefined ? [242, 234, 248, 8] : si % 2 ? [242, 234, 248, 15] : [242, 234, 248, 24], i * 4);
    }
    g.putImageData(im, 0, 0);
    this.floorCv = c;
  }

  private prepareReveal() {
    const st = usePlan.getState();
    this.revealFor = st.revealT0;
    const S = st.doc?.S;
    if (!S || !st.doc) return;
    this.R = revealPlan(S.rooms.length, S.doors.length, !!st.doc.auto);
    const G = st.raster?.grid;
    this.layers = [];
    this.boxes = [];
    this.corr = null;
    if (G) {
      const tints = [[242, 234, 248, 24], [242, 234, 248, 15]];
      this.layers = S.rooms.map((r, i) => {
        const ri = this.regionIndexAt(r.seed);
        if (ri < 0 || this.seeded.get(ri) !== i) return null;
        const c = mk(G.w, G.h);
        const im = c.getContext('2d')!.createImageData(G.w, G.h);
        for (let k = 0; k < G.room.length; k++) if (G.room[k] === ri) im.data.set(tints[i % 2], k * 4);
        c.getContext('2d')!.putImageData(im, 0, 0);
        return c;
      });
      this.boxes = S.rooms.map((r) => this.regionAt(r.seed)?.bbox ?? null);
      const c = mk(G.w, G.h);
      const im = c.getContext('2d')!.createImageData(G.w, G.h);
      for (let k = 0; k < G.room.length; k++) if (G.room[k] >= 0 && !this.seeded.has(G.room[k])) im.data.set([242, 234, 248, 12], k * 4);
      c.getContext('2d')!.putImageData(im, 0, 0);
      this.corr = c;
    }
    for (const el of this.roomEls.values()) delete el.dataset.shown;
    for (const el of this.exitEls.values()) delete el.dataset.shown;
    this.scaleShown = false;
  }

  /* ---------------- the clock ---------------- */

  private tick() {
    this.stepView();
    const st = usePlan.getState();
    const t = performance.now();
    if (st.phase === 'reading' && st.ready && t - st.readT0 >= (reduced() ? 0 : 850)) startReveal();
    if (st.phase === 'reveal' && this.R) {
      const rt = (t - st.revealT0) / 1000;
      const doc = st.doc!;
      const c = revealCounts(this.R, rt, figuresOf(doc.S, doc.widthLine));
      const wk = Math.round(c.wideK * 100) / 100;
      const sh = st.shown;
      if (sh.rooms !== c.rooms || sh.doors !== c.doors || sh.exits !== c.exits || sh.wideK !== wk) usePlan.setState({ shown: { rooms: c.rooms, doors: c.doors, exits: c.exits, wideK: wk } });
      if (rt >= this.R.end) {
        if (!reduced()) {
          const strip = this.stage.querySelector('.plan-strip');
          strip?.querySelectorAll('.plan-tool').forEach((b, k) => b.animate([{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], { duration: 360, delay: k * 28, easing: 'cubic-bezier(0.2, 0.7, 0.2, 1)', fill: 'backwards' }));
        }
        finishReveal();
      }
    }
    const busy = st.phase === 'reading' || st.phase === 'reveal';
    if (this.needs || now() < this.animUntil || this.vt || busy) {
      this.needs = false;
      this.render();
    }
  }

  /* ---------------- the view: fit, zoom, pan ---------------- */

  private sizeCanvas() {
    const r = this.cv.getBoundingClientRect();
    this.DPR = Math.min(2, devicePixelRatio || 1);
    this.CW = Math.max(1, r.width);
    this.CH = Math.max(1, r.height);
    this.cv.width = Math.round(this.CW * this.DPR);
    this.cv.height = Math.round(this.CH * this.DPR);
    this.dirty();
  }

  /** Room for what floats over the plan: the figures, the tool strip, live checks, the layer. */
  private insets() {
    const sr = this.stage.getBoundingClientRect();
    const ph = phone();
    const side = ph ? 28 : 34;
    const I = { top: 28, bottom: 28, left: side, right: side };
    const phase = usePlan.getState().phase;
    const sheet = useUi.getState().layer === 'plan';
    const hud = this.stage.querySelector('.plan-hud')?.getBoundingClientRect();
    if (hud && hud.height) I.top = hud.bottom - sr.top + 34;
    else I.top = ph && sheet ? 40 : ph ? 108 : 84;
    if (phase !== 'empty') {
      I.bottom = ph ? 124 : 92;
      const strip = this.stage.querySelector('.plan-strip')?.getBoundingClientRect();
      if (phase === 'edit' && strip && strip.height) I.bottom = sr.bottom - strip.top + 18;
    }
    if (!ph) I.top = Math.max(I.top, 72);
    const checks = this.stage.querySelector<HTMLElement>('.plan-checks');
    if (phase === 'edit' && checks && checks.querySelector('.plan-chk.live')) {
      const c = checks.getBoundingClientRect();
      // under the figures (a phone, or the narrow column beside the open drawer) they take room at the top; else at the right
      const under = ph || (!!hud && hud.height > 0 && c.top >= hud.bottom - 1);
      if (!under) I.right = Math.max(I.right, checks.offsetWidth + 40);
      else if (c.height) I.top = Math.max(I.top, c.bottom - sr.top + 40);
    }
    if (sheet) {
      const layer = this.stage.querySelector<HTMLElement>('.ex-layer');
      if (ph) I.bottom = Math.max(I.bottom, (layer?.offsetHeight ?? 300) + 14);
      else I.right = Math.max(I.right, 440);
    }
    return I;
  }

  private dims() {
    const st = usePlan.getState();
    const S = st.doc?.S;
    if (S) return { w: S.imgW, h: S.imgH };
    if (st.plan) return { w: st.plan.w, h: st.plan.h };
    return null;
  }

  fitTarget() {
    const d = this.dims() ?? { w: 1, h: 1 };
    const I = this.insets();
    const aw = Math.max(40, this.CW - I.left - I.right);
    const ah = Math.max(40, this.CH - I.top - I.bottom);
    const s = Math.min(aw / d.w, ah / d.h);
    return { s, tx: I.left + (aw - d.w * s) / 2, ty: I.top + (ah - d.h * s) / 2 };
  }

  fitView(instant: boolean) {
    if (!this.dims()) return;
    const t = this.fitTarget();
    this.fitS = t.s;
    if (instant || reduced()) {
      this.view = t;
      this.vt = null;
      this.dirty();
    } else this.tweenView(t);
  }

  private tweenView(to: View, dur = 0.32) {
    if (reduced()) {
      this.view = { ...to };
      this.vt = null;
      this.dirty();
      return;
    }
    this.vt = { from: { ...this.view }, to, t0: now(), dur };
  }

  private stepView() {
    const vt = this.vt;
    if (!vt) return;
    const u = easeOut(clamp((now() - vt.t0) / vt.dur));
    this.view = { s: lerp(vt.from.s, vt.to.s, u), tx: lerp(vt.from.tx, vt.to.tx, u), ty: lerp(vt.from.ty, vt.to.ty, u) };
    if (u >= 1) this.vt = null;
    this.dirty();
  }

  zoomAt(m: [number, number], k: number) {
    const V = this.view;
    const base = this.fitS || V.s;
    const ns = clamp(V.s * k, base * 0.5, base * 14);
    V.tx = m[0] - ((m[0] - V.tx) * ns) / V.s;
    V.ty = m[1] - ((m[1] - V.ty) * ns) / V.s;
    V.s = ns;
    this.vt = null;
    this.userView = true;
    this.dirty();
  }

  private zoomTo(b: Region['bbox']) {
    const d = this.dims();
    if (!d) return;
    const I = this.insets();
    const aw = this.CW - I.left - I.right;
    const ah = this.CH - I.top - I.bottom;
    const F = this.fitTarget();
    const fit = F.s;
    const s = clamp(Math.min(aw / ((b.x1 - b.x0) * 2.6), ah / ((b.y1 - b.y0) * 2.6)), fit, fit * 2.4);
    if (s < fit * 1.15) {
      this.tweenView(F);
      return;
    }
    const cx = (b.x0 + b.x1) / 2;
    const cy = (b.y0 + b.y1) / 2;
    const keep = (t: number, lo: number, span: number, size: number) => (size <= span ? lo + (span - size) / 2 : clamp(t, lo + span - size, lo));
    this.tweenView({ s, tx: keep(I.left + aw / 2 - cx * s, I.left, aw, d.w * s), ty: keep(I.top + ah / 2 - cy * s, I.top, ah, d.h * s) });
    this.userView = true;
  }

  /** Plan pixels → page pixels (the proof clicks real spots with this). */
  toClient(p: P): [number, number] {
    const r = this.cv.getBoundingClientRect();
    return [r.left + this.view.tx + p[0] * this.view.s, r.top + this.view.ty + p[1] * this.view.s];
  }
  private toS(p: P): [number, number] {
    return [this.view.tx + p[0] * this.view.s, this.view.ty + p[1] * this.view.s];
  }
  private local(e: { clientX: number; clientY: number }): [number, number] {
    const r = this.cv.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }
  private toImg(e: { clientX: number; clientY: number }): P {
    const [x, y] = this.local(e);
    return [(x - this.view.tx) / this.view.s, (y - this.view.ty) / this.view.s];
  }

  /** Checks whose own room is under their pill on screen (there should be none). */
  pillOverlap(): string[] {
    const out: string[] = [];
    const r = this.cv.getBoundingClientRect();
    const V = this.view;
    const st = usePlan.getState();
    this.stage.querySelectorAll<HTMLElement>('.plan-chk.live[data-key]').forEach((el) => {
      const c = st.checks.find((x) => x.key === el.dataset.key);
      const reg = c?.at ? this.regionAt(c.at) : null;
      if (!reg || !el.getClientRects().length) return;
      const b = reg.bbox;
      const pr = el.getBoundingClientRect();
      const x0 = r.left + V.tx + b.x0 * V.s;
      const x1 = r.left + V.tx + b.x1 * V.s;
      const y0 = r.top + V.ty + b.y0 * V.s;
      const y1 = r.top + V.ty + b.y1 * V.s;
      if (x0 < pr.right && x1 > pr.left && y0 < pr.bottom && y1 > pr.top) out.push(c!.key);
    });
    return out;
  }

  /* ---------------- labels set into the plan ---------------- */

  private syncLabels() {
    const S = usePlan.getState().doc?.S;
    const seen = new Set<string>();
    for (const r of S?.rooms ?? []) {
      let el = this.roomEls.get(r.id);
      if (!el) {
        el = document.createElement('div');
        el.className = 'plan-rl';
        el.innerHTML = `<span><b></b><span class="pp">${PERSON}<em></em></span></span>`;
        this.labels.append(el);
        this.roomEls.set(r.id, el);
      }
      const b = el.querySelector('b')!;
      const em = el.querySelector('em')!;
      if (b.textContent !== r.label) b.textContent = r.label;
      const v = String(r.occupants);
      if (em.textContent !== v) {
        const was = em.textContent;
        em.textContent = v;
        if (was !== '' && !reduced()) em.animate([{ transform: 'translateY(0.5em)', opacity: 0, filter: 'blur(3px)' }, { transform: 'none', opacity: 1, filter: 'none' }], { duration: 320, easing: 'cubic-bezier(0.2, 0.7, 0.2, 1)' });
      }
      el.classList.toggle('none', r.occupants === 0);
      seen.add(r.id);
    }
    for (const [id, el] of this.roomEls)
      if (!seen.has(id)) {
        el.remove();
        this.roomEls.delete(id);
      }
    const seenX = new Set<string>();
    for (const e of S?.exits ?? []) {
      let el = this.exitEls.get(e.id);
      if (!el) {
        el = document.createElement('div');
        el.className = 'plan-xl';
        el.innerHTML = '<span></span>';
        this.labels.append(el);
        this.exitEls.set(e.id, el);
      }
      const html = `${e.isMain ? STAR : ''}<em>${esc(e.name)}</em>`;
      if (el.dataset.html !== html) {
        const was = el.dataset.html;
        el.dataset.html = html;
        el.firstElementChild!.innerHTML = html;
        if (was && e.isMain) stamp(el.firstElementChild!);
      }
      seenX.add(e.id);
    }
    for (const [id, el] of this.exitEls)
      if (!seenX.has(id)) {
        el.remove();
        this.exitEls.delete(id);
      }
  }

  private positionLabels() {
    const st = usePlan.getState();
    const S = st.doc?.S;
    const ph = st.phase;
    const off = !S || ph === 'empty' || ph === 'reading';
    this.labels.classList.toggle('off', off);
    const wrap = this.stage.querySelector<HTMLElement>('#plan-scale-wrap');
    if (off || !S || !st.doc) {
      if (wrap) wrap.style.visibility = 'hidden';
      return;
    }
    const rt = ph === 'reveal' ? (performance.now() - st.revealT0) / 1000 : 1e9;
    const R = this.R;
    const T = now();
    S.rooms.forEach((r, i) => {
      const el = this.roomEls.get(r.id);
      if (!el) return;
      const f = this.fx.room.get(r.id);
      const at = ph === 'reveal' && R ? roomAt(R, i) + 0.12 : f ? f.t0 + 0.12 : -1;
      const show = (ph === 'reveal' ? rt : T) >= at;
      if (show && !el.dataset.shown) {
        el.dataset.shown = '1';
        stamp(el.firstElementChild!);
      }
      if (!show) delete el.dataset.shown;
      el.style.visibility = show ? '' : 'hidden';
      const [x, y] = this.toS(r.seed);
      el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
    });
    const cx = S.imgW / 2;
    const cy = S.imgH / 2;
    for (const e of S.exits) {
      const el = this.exitEls.get(e.id);
      if (!el) continue;
      const named = this.isLit('exits', e.id);
      el.classList.toggle('named', named);
      const show = rt >= (R && ph === 'reveal' ? R.eAt + 0.1 : 0) && (e.isMain || named);
      if (show && !el.dataset.shown) {
        el.dataset.shown = '1';
        stamp(el.firstElementChild!);
      }
      if (!show) delete el.dataset.shown;
      el.style.visibility = show ? '' : 'hidden';
      const m: P = [(e.a[0] + e.b[0]) / 2, (e.a[1] + e.b[1]) / 2];
      const horiz = Math.abs(e.b[0] - e.a[0]) >= Math.abs(e.b[1] - e.a[1]);
      const [sx, sy] = this.toS(m);
      let dx = 0;
      let dy = 0;
      let ax = '-50%';
      let ay = '-50%';
      // outside the outer wall, on the side the exit faces
      if (horiz) { dy = m[1] < cy ? -12 : 12; ay = m[1] < cy ? '-100%' : '0%'; }
      else { dx = m[0] < cx ? -10 : 10; ax = m[0] < cx ? '-100%' : '0%'; }
      el.style.transform = `translate(${(sx + dx).toFixed(1)}px, ${(sy + dy).toFixed(1)}px) translate(${ax}, ${ay})`;
    }
    // the width, along the building's top edge: retype it in place
    const wl = st.doc.widthLine;
    const showS = rt >= (R && ph === 'reveal' ? R.sAt + 0.4 : 0) && !(phone() && useUi.getState().layer === 'plan');
    if (wrap) {
      if (showS) {
        const A = this.toS(wl.a);
        const B = this.toS(wl.b);
        const y = Math.min(A[1], B[1]) - 12;
        wrap.style.visibility = '';
        wrap.style.transform = `translate(${((A[0] + B[0]) / 2).toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -78%)`;
        if (!this.scaleShown) {
          this.scaleShown = true;
          if (ph === 'reveal') stamp(wrap.firstElementChild!);
        }
      } else {
        wrap.style.visibility = 'hidden';
        if (ph === 'reveal') this.scaleShown = false;
      }
    }
    const pop = this.stage.querySelector<HTMLElement>('#plan-scale-pop');
    if (pop) this.placeScalePop(pop);
  }

  private placeScalePop(f: HTMLElement) {
    const st = usePlan.getState();
    const pop = st.scalePop;
    if (!pop || !st.doc) return;
    const line = pop.mode === 'width' ? st.doc.widthLine : pop.line;
    const A = this.toS(line.a);
    const B = this.toS(line.b);
    const p = pop.mode === 'width' ? [(A[0] + B[0]) / 2, Math.min(A[1], B[1]) - 12] : [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2 - 12];
    const w = f.offsetWidth || 200;
    const x = clamp(p[0] - w / 2, 8, this.CW - w - 8);
    const y = clamp(p[1] - 60, 8, this.CH - 60);
    f.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
  }

  /* ---------------- render ---------------- */

  private drawGrid(g: CanvasRenderingContext2D, ox: number, oy: number, alpha = 0.05) {
    g.strokeStyle = `rgba(197, 158, 255, ${alpha})`;
    g.lineWidth = 1;
    g.beginPath();
    for (let x = (((ox % 24) + 24) % 24) + 0.5; x < this.CW; x += 24) { g.moveTo(x, 0); g.lineTo(x, this.CH); }
    for (let y = (((oy % 24) + 24) % 24) + 0.5; y < this.CH; y += 24) { g.moveTo(0, y); g.lineTo(this.CW, y); }
    g.stroke();
  }

  private render() {
    const g = this.ctx;
    g.setTransform(this.DPR, 0, 0, this.DPR, 0, 0);
    g.clearRect(0, 0, this.CW, this.CH);
    const st = usePlan.getState();
    const ph = st.phase;
    if (!st.plan || ph === 'empty') {
      this.positionLabels();
      return;
    }
    const V = this.view;
    const T = now();
    const tnow = performance.now();
    this.drawGrid(g, V.tx, V.ty);
    const dims = this.dims()!;
    const W = dims.w * V.s;
    const H = dims.h * V.s;
    // the drawing drops in like a file
    const du = ph === 'reading' || ph === 'reveal' ? clamp((tnow - st.readT0) / 450) : 1;
    if (this.ink) {
      g.save();
      g.globalAlpha = (ph === 'edit' ? 0.62 : 1) * Math.min(1, du * 1.6);
      const k = reduced() ? 0 : 1 - back(du);
      g.translate(V.tx + W / 2, V.ty + H / 2 - k * 40);
      g.rotate(k * -0.06);
      g.imageSmoothingEnabled = true;
      g.drawImage(this.ink, -W / 2, -H / 2, W, H);
      g.restore();
    }
    if (ph === 'reading' || !st.doc) {
      if (!reduced() && tnow - st.readT0 > 450) {
        const k = (((tnow - st.readT0) / 1000 - 0.45) % 1.1) / 1.1;
        this.beam(g, V.tx, V.ty + H * easeInOut(k), W, 0.6);
      }
      this.positionLabels();
      return;
    }
    const S = st.doc.S;
    const rt = ph === 'reveal' ? (tnow - st.revealT0) / 1000 : 1e9;
    const R = ph === 'reveal' ? this.R : null;
    const G = st.raster?.grid;
    g.save();
    g.setTransform(this.DPR * V.s, 0, 0, this.DPR * V.s, this.DPR * V.tx, this.DPR * V.ty);
    g.imageSmoothingEnabled = false;
    if (G) {
      const gw = G.w * G.pxPerCell;
      const gh = G.h * G.pxPerCell;
      if (R && this.layers.length) {
        // rooms fill one by one
        this.layers.forEach((L, i) => {
          if (!L) return;
          const u = clamp((rt - roomAt(R, i)) / 0.22);
          if (u > 0) {
            g.globalAlpha = u;
            g.drawImage(L, 0, 0, gw, gh);
          }
        });
        g.globalAlpha = 1;
        S.rooms.forEach((r, i) => {
          const v = clamp((rt - roomAt(R, i)) / 0.7);
          if (v <= 0 || v >= 1) return;
          const info = this.regionAt(r.seed);
          if (info) {
            g.fillStyle = `rgba(197, 158, 255, ${0.3 * Math.sin(v * Math.PI)})`;
            g.fill(info.fill);
          }
        });
        if (this.corr) {
          const u = clamp((rt - R.dAt) / 0.4);
          if (u > 0) {
            g.globalAlpha = u;
            g.drawImage(this.corr, 0, 0, gw, gh);
          }
        }
        g.globalAlpha = 1;
      } else if (this.floorCv) g.drawImage(this.floorCv, 0, 0, gw, gh);
    }
    this.drawRegionFx(g, st);
    // walls, swept in from the top
    const wk = R ? clamp(rt / 0.7) : 1;
    if (this.wallCv) {
      g.save();
      if (wk < 1) {
        g.beginPath();
        g.rect(-4, -4, S.imgW + 8, (S.imgH + 8) * wk);
        g.clip();
      }
      g.drawImage(this.wallCv, 0, 0);
      g.restore();
    }
    for (const fl of this.fx.flash) {
      if (!fl.box) continue;
      const u = (T - fl.t0) / 0.7;
      if (u >= 1) continue;
      const b = fl.box;
      g.fillStyle = `rgba(233, 220, 255, ${0.3 * (1 - u)})`;
      g.fillRect(b.x0 - 3, b.y0 - 3, b.x1 - b.x0 + 7, b.y1 - b.y0 + 7);
    }
    g.restore();
    g.setTransform(this.DPR, 0, 0, this.DPR, 0, 0);
    if (wk < 1) this.beam(g, V.tx, V.ty + H * wk, W, 1);
    // corner brackets as each room is found
    if (R) {
      this.boxes.forEach((bx, i) => {
        if (!bx) return;
        const u = clamp((rt - roomAt(R, i)) / 0.22);
        const out = clamp((rt - roomAt(R, i) - 0.5) / 0.35);
        if (u <= 0 || out >= 1) return;
        const pad = (1 - u) * 10 + 3;
        const [x0, y0] = this.toS([bx.x0, bx.y0]);
        const [x1, y1] = this.toS([bx.x1, bx.y1]);
        this.corners(g, x0 - pad, y0 - pad, x1 + pad, y1 + pad, (1 - out) * 0.85);
      });
    }
    // doorways pop open
    S.doors.forEach((d, i) => {
      let A = this.toS(d.a);
      let B = this.toS(d.b);
      let swing = 1;
      let alpha = 1;
      if (R) {
        const at = doorAt(R, i);
        if (rt < at) return;
        swing = back(clamp((rt - at) / 0.35));
        alpha = clamp((rt - at) / 0.2);
      }
      const f = this.fx.door.get(d.id);
      if (f) {
        const u = T - f.t0;
        const su = easeOut(clamp(u / 0.18));
        const a0 = this.toS(f.a0);
        const b0 = this.toS(f.b0);
        A = [lerp(a0[0], A[0], su), lerp(a0[1], A[1], su)];
        B = [lerp(b0[0], B[0], su), lerp(b0[1], B[1], su)];
        swing = back(clamp((u - 0.16) / 0.34));
        if (u > 0.2 && u < 0.7) {
          g.save();
          g.globalAlpha = 0.6 * (1 - (u - 0.2) / 0.5);
          g.strokeStyle = LILAC;
          g.lineWidth = 2;
          g.beginPath();
          g.arc((A[0] + B[0]) / 2, (A[1] + B[1]) / 2, 8 + (u - 0.2) * 70, 0, Math.PI * 2);
          g.stroke();
          g.restore();
        }
        if (u > 1) this.fx.door.delete(d.id);
      }
      g.globalAlpha = alpha;
      this.drawDoor(g, st.plan!, S, d, A, B, swing, this.isLit('doors', d.id));
      g.globalAlpha = 1;
    });
    // exits glow
    if (rt >= (R ? R.eAt : 0)) {
      g.globalAlpha = R ? clamp((rt - R.eAt) / 0.3) : 1;
      for (const e of S.exits) {
        const f = this.fx.exit.get(e.id);
        const bloom = f ? 1 - clamp((T - f.t0) / 0.7) : 0;
        if (f && T - f.t0 > 0.8) this.fx.exit.delete(e.id);
        const lit = this.isLit('exits', e.id);
        g.strokeStyle = ECTO;
        g.lineCap = 'round';
        g.shadowColor = 'rgba(182, 243, 106, 0.9)';
        g.shadowBlur = 10 + bloom * 24 + (lit ? 12 : 0);
        g.lineWidth = 4 + bloom * 4 + (lit ? 2 : 0);
        this.seg(g, this.toS(e.a), this.toS(e.b));
        g.shadowBlur = 0;
      }
      g.globalAlpha = 1;
    }
    // the main entrance's star flies to its new exit
    const star = this.fx.star;
    if (star) {
      const u = (T - star.t0) / 0.34;
      if (u >= 1) this.fx.star = null;
      else this.starGlyph(g, this.toS([lerp(star.from[0], star.to[0], easeOut(u)), lerp(star.from[1], star.to[1], easeOut(u)) - (Math.sin(u * Math.PI) * 30) / V.s]), 9);
    }
    // the scale: the building's width along its top edge, and any line drawn with Scale
    const wl = st.doc.widthLine;
    if (rt >= (R ? R.sAt : 0)) {
      const k = R ? clamp((rt - R.sAt) / 0.4) : 1;
      const A = this.toS(wl.a);
      const B = this.toS(wl.b);
      const y = Math.min(A[1], B[1]) - 12;
      const lit = this.fx.flash.some((f) => f.scale && T - f.t0 < 0.7);
      g.strokeStyle = lit ? LILAC : 'rgba(185, 174, 199, 0.7)';
      g.lineWidth = lit ? 2 : 1;
      g.beginPath();
      g.moveTo(A[0], y);
      g.lineTo(A[0] + (B[0] - A[0]) * k, y);
      g.moveTo(A[0], y - 5);
      g.lineTo(A[0], y + 5);
      if (k >= 1) { g.moveTo(B[0], y - 5); g.lineTo(B[0], y + 5); }
      g.stroke();
    }
    const pending = st.scalePop?.mode === 'line' ? st.scalePop.line : null;
    if (S.scale && !sameLine(S.scale, wl) && !pending) {
      const A = this.toS(S.scale.a);
      const B = this.toS(S.scale.b);
      g.strokeStyle = 'rgba(185, 174, 199, 0.75)';
      g.lineWidth = 1.5;
      g.setLineDash([6, 4]);
      this.seg(g, A, B);
      g.setLineDash([]);
      this.tickEnds(g, A, B);
    }
    if (pending) {
      const A = this.toS(pending.a);
      const B = this.toS(pending.b);
      g.strokeStyle = LILAC;
      g.lineWidth = 2;
      g.setLineDash([6, 4]);
      this.seg(g, A, B);
      g.setLineDash([]);
      this.tickEnds(g, A, B);
    }
    // what is being drawn right now
    const gs = this.gest;
    if (gs && gs.mode === 'line') {
      const A = this.toS(gs.a);
      const B = this.toS(gs.cur);
      g.strokeStyle = st.tool === 'exit' ? ECTO : LILAC;
      g.lineWidth = 3;
      g.lineCap = 'round';
      if (st.tool === 'scale') g.setLineDash([6, 4]);
      this.seg(g, A, B);
      g.setLineDash([]);
      g.fillStyle = g.strokeStyle;
      for (const p of [A, B]) {
        g.beginPath();
        g.arc(p[0], p[1], 3.5, 0, Math.PI * 2);
        g.fill();
      }
    }
    if (this.cursor && (st.tool === 'wall' || st.tool === 'erase') && ph === 'edit') {
      const c = this.toS(this.cursor);
      g.strokeStyle = st.tool === 'wall' ? LILAC : '#B9AEC7';
      g.lineWidth = 1.5;
      if (st.tool === 'erase') g.setLineDash([3, 3]);
      g.beginPath();
      g.arc(c[0], c[1], Math.max(2, st.brush * V.s), 0, Math.PI * 2);
      g.stroke();
      g.setLineDash([]);
    }
    this.fx.flash = this.fx.flash.filter((f) => T - f.t0 < 1);
    this.positionLabels();
  }

  private seg(g: CanvasRenderingContext2D, a: [number, number], b: [number, number]) {
    g.beginPath();
    g.moveTo(a[0], a[1]);
    g.lineTo(b[0], b[1]);
    g.stroke();
  }
  private tickEnds(g: CanvasRenderingContext2D, A: [number, number], B: [number, number]) {
    const ang = Math.atan2(B[1] - A[1], B[0] - A[0]) + Math.PI / 2;
    const dx = Math.cos(ang) * 6;
    const dy = Math.sin(ang) * 6;
    g.setLineDash([]);
    g.lineWidth = 1.5;
    g.beginPath();
    for (const p of [A, B]) {
      g.moveTo(p[0] - dx, p[1] - dy);
      g.lineTo(p[0] + dx, p[1] + dy);
    }
    g.stroke();
  }
  private beam(g: CanvasRenderingContext2D, x: number, y: number, w: number, a: number) {
    const grd = g.createLinearGradient(0, y - 46, 0, y);
    grd.addColorStop(0, 'rgba(168, 102, 255, 0)');
    grd.addColorStop(1, `rgba(168, 102, 255, ${0.28 * a})`);
    g.fillStyle = grd;
    g.fillRect(x - 6, y - 46, w + 12, 46);
    g.shadowColor = 'rgba(197, 158, 255, 1)';
    g.shadowBlur = 12;
    g.fillStyle = '#E9DCFF';
    g.globalAlpha = a;
    g.fillRect(x - 10, y - 1, w + 20, 2);
    g.globalAlpha = 1;
    g.shadowBlur = 0;
  }
  private corners(g: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, a: number) {
    const L = Math.min(12, (x1 - x0) / 4, (y1 - y0) / 4);
    g.strokeStyle = `rgba(233, 220, 255, ${a})`;
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(x0, y0 + L); g.lineTo(x0, y0); g.lineTo(x0 + L, y0);
    g.moveTo(x1 - L, y0); g.lineTo(x1, y0); g.lineTo(x1, y0 + L);
    g.moveTo(x1, y1 - L); g.lineTo(x1, y1); g.lineTo(x1 - L, y1);
    g.moveTo(x0 + L, y1); g.lineTo(x0, y1); g.lineTo(x0, y1 - L);
    g.stroke();
  }
  private starGlyph(g: CanvasRenderingContext2D, c: [number, number], r: number) {
    g.save();
    g.translate(c[0], c[1]);
    g.fillStyle = ECTO;
    g.shadowColor = 'rgba(182, 243, 106, 0.9)';
    g.shadowBlur = 12;
    g.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const rr = i % 2 ? r * 0.45 : r;
      g.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
    }
    g.closePath();
    g.fill();
    g.restore();
  }

  private swingFor(plan: LoadedPlan, S: EditorState, d: Line & { id: string }): Swing {
    const key = `${d.id}:${d.a}:${d.b}`;
    let sw = this.swings.get(key);
    if (!sw) {
      sw = swingOf(plan.grey, plan.w, plan.h, S.wall, d);
      this.swings.set(key, sw);
    }
    return sw;
  }

  private drawDoor(g: CanvasRenderingContext2D, plan: LoadedPlan, S: EditorState, d: EditorState['doors'][number], A: [number, number], B: [number, number], swing: number, lit: boolean) {
    const sw = this.swingFor(plan, S, d);
    const Hh = sw.hinge === 'a' ? A : B;
    const O = sw.hinge === 'a' ? B : A;
    const r = Math.hypot(O[0] - Hh[0], O[1] - Hh[1]);
    const a0 = Math.atan2(O[1] - Hh[1], O[0] - Hh[0]);
    const ang = a0 + sw.dir * swing * (Math.PI / 2);
    g.lineCap = 'round';
    if (lit) {
      g.shadowColor = 'rgba(197, 158, 255, 1)';
      g.shadowBlur = 14;
    }
    g.strokeStyle = 'rgba(185, 174, 199, 0.35)';
    g.lineWidth = 1;
    g.setLineDash([2, 3]);
    this.seg(g, A, B);
    g.setLineDash([]);
    const end: [number, number] = d.open ? [Hh[0] + Math.cos(ang) * r, Hh[1] + Math.sin(ang) * r] : O;
    g.strokeStyle = lit ? LILAC : 'rgba(214, 205, 226, 0.85)';
    g.lineWidth = d.kind === 'fire' ? 5.5 : 3;
    this.seg(g, Hh, end);
    if (d.kind === 'fire') {
      g.shadowBlur = 0;
      g.strokeStyle = '#0E0914';
      g.lineWidth = 1.6;
      this.seg(g, Hh, end);
    }
    g.shadowBlur = 0;
    if (d.open && swing > 0.02) {
      g.strokeStyle = lit ? 'rgba(197, 158, 255, 0.8)' : 'rgba(185, 174, 199, 0.5)';
      g.lineWidth = 1;
      g.setLineDash([2, 3]);
      g.beginPath();
      if (sw.dir < 0) g.arc(Hh[0], Hh[1], r, ang, a0);
      else g.arc(Hh[0], Hh[1], r, a0, ang);
      g.stroke();
      g.setLineDash([]);
    }
  }

  private isLit(key: string, id: string) {
    const st = usePlan.getState();
    if (this.hover && this.hover.key === key && this.hover.id === id) return true;
    if (st.hover && st.hover.key === key && st.hover.id === id) return true;
    if (key === 'doors' && this.fx.door.has(id)) return true;
    if (key === 'exits' && this.fx.exit.has(id)) return true;
    const T = now();
    return this.fx.flash.some((f) => f.key === key && f.ids?.has(id) && T - f.t0 < 0.7);
  }

  private drawRegionFx(g: CanvasRenderingContext2D, st: ReturnType<typeof usePlan.getState>) {
    if (st.phase !== 'edit' || !st.doc) return;
    const V = this.view;
    const T = now();
    const lw = 1 / V.s;
    // each live check outlines the room it names
    const live = new Set<string>();
    this.stage.querySelectorAll<HTMLElement>('.plan-chk.live[data-key]').forEach((el) => live.add(el.dataset.key!));
    for (const c of st.checks) {
      if (!c.at || !live.has(c.key) || st.focusKey === c.key) continue;
      const reg = this.regionAt(c.at);
      if (!reg) continue;
      g.strokeStyle = c.block ? 'rgba(255, 143, 163, 0.6)' : 'rgba(255, 214, 107, 0.5)';
      g.lineWidth = 1.6 * lw;
      g.stroke(reg.stroke);
    }
    const fc = st.focusKey ? st.checks.find((c) => c.key === st.focusKey) : null;
    const freg = fc?.at ? this.regionAt(fc.at) : null;
    if (fc && freg) {
      const rgb = fc.block ? '255, 143, 163' : '255, 214, 107';
      g.fillStyle = `rgba(${rgb}, 0.16)`;
      g.fill(freg.fill);
      g.save();
      g.shadowColor = `rgba(${rgb}, 0.9)`;
      g.shadowBlur = 12;
      g.strokeStyle = `rgba(${rgb}, 0.95)`;
      g.lineWidth = 2.4 * lw;
      g.stroke(freg.stroke);
      g.restore();
    }
    // the room under the pointer or a row
    const hv = this.hover?.region ?? (st.hoverAt ? this.regionAt(st.hoverAt) : null) ?? (st.hover?.key === 'rooms' ? this.regionAt(st.doc.S.rooms.find((r) => r.id === st.hover!.id)?.seed) : null);
    if (hv) {
      g.fillStyle = 'rgba(197, 158, 255, 0.12)';
      g.fill(hv.fill);
      g.strokeStyle = 'rgba(197, 158, 255, 0.8)';
      g.lineWidth = 1.6 * lw;
      g.stroke(hv.stroke);
    }
    for (const fl of this.fx.flash) {
      const u = (T - fl.t0) / 0.8;
      if (u >= 1) continue;
      if (fl.region) {
        g.fillStyle = fl.ok ? `rgba(182, 243, 106, ${0.32 * (1 - u)})` : `rgba(197, 158, 255, ${0.25 * (1 - u)})`;
        g.fill(fl.region.fill);
        if (fl.ok) {
          g.strokeStyle = `rgba(182, 243, 106, ${0.9 * (1 - u)})`;
          g.lineWidth = 2.4 * lw;
          g.stroke(fl.region.stroke);
        }
      }
      if (fl.ids && fl.key === 'rooms')
        for (const r of st.doc.S.rooms)
          if (fl.ids.has(r.id)) {
            const info = this.regionAt(r.seed);
            if (info) {
              g.fillStyle = `rgba(197, 158, 255, ${0.28 * (1 - u)})`;
              g.fill(info.fill);
            }
          }
    }
    for (const [id, f] of this.fx.room) {
      const u = (T - f.t0) / 0.5;
      if (u >= 1.4) {
        this.fx.room.delete(id);
        continue;
      }
      const info = this.regionAt(f.seed);
      if (!info) continue;
      const b = info.bbox;
      const rad = Math.hypot(b.x1 - b.x0, b.y1 - b.y0) * easeOut(clamp(u));
      g.save();
      g.beginPath();
      g.arc(f.seed[0], f.seed[1], Math.max(1, rad), 0, Math.PI * 2);
      g.clip();
      g.fillStyle = `rgba(197, 158, 255, ${0.34 * (1 - clamp((u - 0.6) / 0.8))})`;
      g.fill(info.fill);
      g.restore();
    }
  }

  /* ---------------- pointer: draw, tap, pan, pinch ---------------- */

  private bind() {
    const cv = this.cv;
    const on = <K extends keyof HTMLElementEventMap>(t: K, fn: (e: HTMLElementEventMap[K]) => void, o?: AddEventListenerOptions) => {
      cv.addEventListener(t, fn as EventListener, o);
      this.off.push(() => cv.removeEventListener(t, fn as EventListener, o));
    };
    on('contextmenu', (e) => e.preventDefault());
    on('pointerdown', (e) => this.down(e));
    on('pointermove', (e) => this.move(e));
    on('pointerup', (e) => this.up(e, false));
    on('pointercancel', (e) => this.up(e, true));
    on('pointerleave', () => {
      this.cursor = null;
      if (this.hover && useUi.getState().layer !== 'plan') this.hover = null;
      this.dirty();
    });
    on('wheel', (e) => {
      if (usePlan.getState().phase !== 'edit') return;
      e.preventDefault();
      this.zoomAt(this.local(e), Math.exp(-e.deltaY * 0.0015));
    }, { passive: false });
    on('keydown', (e) => this.key(e));
  }

  private inImg(p: P) {
    const d = this.dims();
    return !!d && p[0] >= 0 && p[1] >= 0 && p[0] < d.w && p[1] < d.h;
  }

  private down(e: PointerEvent) {
    const st = usePlan.getState();
    if (st.phase !== 'edit' || !st.doc) return;
    e.preventDefault();
    this.cv.focus({ preventScroll: true });
    try {
      this.cv.setPointerCapture(e.pointerId);
    } catch {
      /* a synthetic pointer */
    }
    this.ptrs.set(e.pointerId, [e.clientX, e.clientY]);
    if (this.ptrs.size === 2) {
      // a second finger: pinch and pan; whatever the first one was drawing is let go
      this.abort();
      const [p1, p2] = [...this.ptrs.values()];
      this.gest = { mode: 'pinch', d: Math.hypot(p2[0] - p1[0], p2[1] - p1[1]), m: [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2] };
      return;
    }
    if (this.ptrs.size > 2) return;
    const p = this.toImg(e);
    const t = st.tool;
    if (e.button === 1 || e.button === 2 || t === 'pan') {
      this.gest = { mode: 'pan', last: [e.clientX, e.clientY], moved: 0, p, button: e.button };
      this.cv.classList.add('grabbing');
      return;
    }
    if (t === 'wall' || t === 'erase') {
      beginStroke();
      this.gest = { mode: 'brush', value: t === 'wall' ? 1 : 0, idx: [], before: [], last: p, rc: now() };
      this.dab(p);
    } else if (t === 'door' || t === 'exit' || t === 'scale') this.gest = { mode: 'line', a: p, cur: p };
    else this.gest = { mode: 'tap', p, start: [e.clientX, e.clientY], moved: 0 };
    this.dirty();
  }

  private move(e: PointerEvent) {
    if (this.ptrs.has(e.pointerId)) this.ptrs.set(e.pointerId, [e.clientX, e.clientY]);
    const st = usePlan.getState();
    if (st.phase !== 'edit' || !st.doc) return;
    const p = this.toImg(e);
    this.cursor = this.inImg(p) ? p : null;
    const gs = this.gest;
    if (!gs) {
      if (st.tool === 'wall' || st.tool === 'erase') this.dirty();
      if (st.tool === 'pan' && e.pointerType === 'mouse') {
        const h = this.hitItem(p);
        const key = h ? `${h.key}:${h.id}` : '';
        const was = this.hover ? `${this.hover.key}:${this.hover.id}` : '';
        if (key !== was) {
          this.hover = h;
          this.dirty();
        }
      }
      return;
    }
    if (gs.mode === 'pinch') {
      if (this.ptrs.size < 2) return;
      const [p1, p2] = [...this.ptrs.values()];
      const d = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
      const m: [number, number] = [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2];
      const r = this.cv.getBoundingClientRect();
      this.zoomAt([m[0] - r.left, m[1] - r.top], d / (gs.d || d));
      this.view.tx += m[0] - gs.m[0];
      this.view.ty += m[1] - gs.m[1];
      gs.d = d;
      gs.m = m;
      return;
    }
    if (gs.mode === 'pan') {
      const dx = e.clientX - gs.last[0];
      const dy = e.clientY - gs.last[1];
      gs.last = [e.clientX, e.clientY];
      gs.moved += Math.abs(dx) + Math.abs(dy);
      this.view.tx += dx;
      this.view.ty += dy;
      this.vt = null;
      if (gs.moved > 4) this.userView = true;
      this.dirty();
      return;
    }
    if (gs.mode === 'brush') {
      const step = Math.max(1, st.brush / 2);
      const n = Math.ceil(dist(gs.last, p) / step);
      for (let i = 1; i <= n; i++) this.dab([lerp(gs.last[0], p[0], i / n), lerp(gs.last[1], p[1], i / n)]);
      gs.last = p;
      if (now() - gs.rc > 0.3) {
        gs.rc = now();
        recheck();
      }
      return;
    }
    if (gs.mode === 'line') {
      gs.cur = p;
      this.dirty();
      return;
    }
    gs.moved = Math.abs(e.clientX - gs.start[0]) + Math.abs(e.clientY - gs.start[1]);
  }

  private up(e: PointerEvent, cancel: boolean) {
    this.ptrs.delete(e.pointerId);
    this.cv.classList.remove('grabbing');
    const gs = this.gest;
    if (!gs) return;
    if (gs.mode === 'pinch') {
      if (this.ptrs.size < 2) this.gest = null;
      return;
    }
    this.gest = null;
    const st = usePlan.getState();
    if (cancel) {
      if (gs.mode === 'brush') this.finishStroke(gs);
      this.dirty();
      return;
    }
    if (gs.mode === 'pan') {
      if (gs.moved < 5 && gs.button === 0 && st.tool === 'pan') this.tapSelect(gs.p);
      else if (gs.moved >= 5) used('pan');
    } else if (gs.mode === 'brush') this.finishStroke(gs);
    else if (gs.mode === 'line') this.finishLine(gs.a, gs.cur);
    else if (gs.mode === 'tap' && gs.moved < 8) {
      if (st.tool === 'room') addRoom(gs.p);
      else if (st.tool === 'main') setMainNear(gs.p, 30 / this.view.s);
    }
    this.dirty();
  }

  /** Escape, or a second finger: let go of what was being drawn (a paint stroke goes back as it was). */
  abort(): boolean {
    const gs = this.gest;
    this.gest = null;
    if (!gs) return false;
    if (gs.mode === 'brush' && gs.idx.length) {
      const S = usePlan.getState().doc?.S;
      if (S) {
        for (let k = 0; k < gs.idx.length; k++) S.wall[gs.idx[k]] = gs.before[k];
        this.rebuildWalls(S);
        recheck();
      }
    }
    this.dirty();
    return true;
  }

  private dab(p: P) {
    const gs = this.gest;
    const S = usePlan.getState().doc?.S;
    if (!gs || gs.mode !== 'brush' || !S) return;
    const patch = brushPatch(S, p[0], p[1], usePlan.getState().brush, gs.value);
    if (!patch || patch.kind !== 'wall') return;
    for (let k = 0; k < patch.idx.length; k++) {
      S.wall[patch.idx[k]] = gs.value;
      gs.idx.push(patch.idx[k]);
      gs.before.push(patch.before[k]);
    }
    this.paintWallPixels(patch.idx, gs.value);
  }

  private finishStroke(gs: Extract<Gesture, { mode: 'brush' }>) {
    if (!gs.idx.length) return;
    endStroke({ kind: 'wall', idx: Int32Array.from(gs.idx), before: Uint8Array.from(gs.before), value: gs.value });
  }

  private finishLine(a0: P, b0: P) {
    const a: P = [Math.round(a0[0]), Math.round(a0[1])];
    const b: P = [Math.round(b0[0]), Math.round(b0[1])];
    if (dist(a, b) < 3 || dist(a, b) * this.view.s < 8) return;
    const t = usePlan.getState().tool;
    if (t === 'scale') openScale({ mode: 'line', line: { a, b } });
    else if (t === 'door' || t === 'exit') addLine(t, a, b);
  }

  private hitItem(p: P): { key: string; id: string; region?: Region } | null {
    const S = usePlan.getState().doc?.S;
    if (!S) return null;
    const tol = 16 / this.view.s;
    const distSeg = (q: P, a: P, b: P) => {
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const L = dx * dx + dy * dy || 1;
      const t = clamp(((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / L);
      return Math.hypot(q[0] - (a[0] + t * dx), q[1] - (a[1] + t * dy));
    };
    for (const e of S.exits) if (distSeg(p, e.a, e.b) < tol) return { key: 'exits', id: e.id };
    for (const d of S.doors) if (distSeg(p, d.a, d.b) < tol) return { key: 'doors', id: d.id };
    const ri = this.regionIndexAt(p);
    if (ri < 0) return null;
    let best: (typeof S.rooms)[number] | null = null;
    let bd = Infinity;
    for (const r of S.rooms)
      if (this.regionIndexAt(r.seed) === ri) {
        const d = dist(r.seed, p);
        if (d < bd) { bd = d; best = r; }
      }
    return best ? { key: 'rooms', id: best.id, region: this.regionInfo(ri) ?? undefined } : null;
  }

  /** A click on the plan with Move: what was clicked opens in the plan layer. */
  private tapSelect(p: P) {
    const h = this.hitItem(p);
    if (h) openPlanLayer({ tab: h.key as 'rooms' | 'exits' | 'doors', id: h.id });
    else if (useUi.getState().layer === 'plan') closePlanLayer(true);
  }

  private key(e: KeyboardEvent) {
    if (usePlan.getState().phase !== 'edit') return;
    const V = this.view;
    const k = e.key;
    if (k.startsWith('Arrow')) {
      e.preventDefault();
      const d = e.shiftKey ? 120 : 40;
      if (k === 'ArrowLeft') V.tx += d;
      if (k === 'ArrowRight') V.tx -= d;
      if (k === 'ArrowUp') V.ty += d;
      if (k === 'ArrowDown') V.ty -= d;
      this.vt = null;
      this.userView = true;
      this.dirty();
    } else if (k === '+' || k === '=') {
      e.preventDefault();
      this.zoomAt([this.CW / 2, this.CH / 2], 1.25);
    } else if (k === '-' || k === '_') {
      e.preventDefault();
      this.zoomAt([this.CW / 2, this.CH / 2], 0.8);
    } else if (k === '0') {
      e.preventDefault();
      this.userView = false;
      this.fitView(false);
    }
  }

  /** The plan's words for screen readers: what it found, in one line. */
  static summary(name: string, S: EditorState | null, widthLine: Line | null, est: boolean) {
    if (!S) return 'Floor plan';
    const f = figuresOf(S, widthLine);
    const w = widthM(S, widthLine);
    return `Floor plan of ${name}: ${f.rooms} ${f.rooms === 1 ? 'room' : 'rooms'}, ${f.doors} ${f.doors === 1 ? 'doorway' : 'doorways'}, ${f.exits} ${f.exits === 1 ? 'exit' : 'exits'}, ${w == null ? 'scale not set' : `${wideText(w, est).replace('≈', 'about ')} wide`}.`;
  }
}

export { isEstimate };
