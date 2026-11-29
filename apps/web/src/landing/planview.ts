/**
 * A top-down plan drawn on a 2D canvas: the building as a static layer, and a recorded run played
 * over it (fire, smoke, people, ghosts and their epitaphs). Used by the landing page's scenes.
 */
import { CELL_SIZE_M, OCC, type BuildingModel, type RecordedRun } from '@exitus/model';
import type { Compiled } from '@exitus/sim';
import { greedyRects } from '../viewer/meshing.ts';

export const INK = {
  floor: '#130F1A',
  corridor: '#0E0B13',
  wall: '#5A4A74',
  wallEdge: 'rgba(168, 102, 255, 0.55)',
  label: '#8B8199',
  exit: '#B6F36A',
  waiting: '#8B8199',
  moving: '#F4EFFB',
  back: '#FFD66B',
  ghost: '#EEE6FF',
  lilac: '#C59EFF',
  rose: '#FF8FA3',
  fire: '#FF7A1A',
};

export interface Box { x0: number; y0: number; x1: number; y1: number } // metres

export class PlanView {
  readonly ctx: CanvasRenderingContext2D;
  w = 0;
  h = 0;
  dpr = 1;
  s = 10; // css px per metre
  ox = 0;
  oy = 0;
  private layer: HTMLCanvasElement | null = null;
  private fire = { state: new Uint8Array(0), idx: 0, t: -1, run: null as RecordedRun | null };
  private fireCanvas: HTMLCanvasElement;
  private burntCanvas: HTMLCanvasElement;
  private smokeCanvas: HTMLCanvasElement;

  constructor(
    readonly canvas: HTMLCanvasElement,
    readonly model: BuildingModel,
    readonly C: Compiled,
    readonly opts: { focus?: Box; pad?: number; labels?: boolean } = {},
  ) {
    this.ctx = canvas.getContext('2d')!;
    const mk = () => {
      const c = document.createElement('canvas');
      c.width = C.fw;
      c.height = C.fh;
      return c;
    };
    this.fireCanvas = mk();
    this.burntCanvas = mk();
    this.smokeCanvas = mk();
    this.resize();
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.w = Math.max(1, r.width);
    this.h = Math.max(1, r.height);
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    const W = this.model.width * CELL_SIZE_M;
    const H = this.model.height * CELL_SIZE_M;
    const box = this.opts.focus ?? { x0: 0, y0: 0, x1: W, y1: H };
    const pad = this.opts.pad ?? 28;
    const top = this.opts.focus ? pad : pad + 18; // room for the hud
    this.s = Math.min((this.w - 2 * pad) / (box.x1 - box.x0), (this.h - top - pad) / (box.y1 - box.y0));
    this.ox = (this.w - (box.x1 - box.x0) * this.s) / 2 - box.x0 * this.s;
    this.oy = top + (this.h - top - pad - (box.y1 - box.y0) * this.s) / 2 - box.y0 * this.s;
    this.layer = null;
  }

  px(x: number, y: number): [number, number] {
    return [this.ox + x * this.s, this.oy + y * this.s];
  }

  /** The building: floor, walls with a faint glow, exits, room names set into the floor. */
  private buildLayer() {
    const { model, C, dpr } = this;
    const c = document.createElement('canvas');
    c.width = this.canvas.width;
    c.height = this.canvas.height;
    const g = c.getContext('2d')!;
    g.scale(dpr, dpr);
    const cs = CELL_SIZE_M * this.s;
    // a blueprint grid, one line a metre, faint
    {
      const W = model.width * CELL_SIZE_M;
      const H = model.height * CELL_SIZE_M;
      g.strokeStyle = 'rgba(197, 158, 255, 0.06)';
      g.lineWidth = 1;
      g.beginPath();
      for (let x = 0; x <= W; x += 1) {
        g.moveTo(this.ox + x * this.s + 0.5, this.oy);
        g.lineTo(this.ox + x * this.s + 0.5, this.oy + H * this.s);
      }
      for (let y = 0; y <= H; y += 1) {
        g.moveTo(this.ox, this.oy + y * this.s + 0.5);
        g.lineTo(this.ox + W * this.s, this.oy + y * this.s + 0.5);
      }
      g.stroke();
    }
    // floor, cell by cell, then walls as merged rectangles
    const cells = document.createElement('canvas');
    cells.width = C.w;
    cells.height = C.h;
    const cg = cells.getContext('2d')!;
    const img = cg.createImageData(C.w, C.h);
    for (let i = 0; i < C.size; i++) {
      const r = C.room[i];
      if (r < 0 && C.door[i] < 0 && C.exit[i] < 0) continue;
      const corridor = r >= 0 && C.rooms[r].isCorridor;
      img.data.set(corridor ? [14, 11, 19, 225] : [19, 15, 26, 215], i * 4);
    }
    cg.putImageData(img, 0, 0);
    g.imageSmoothingEnabled = false;
    g.drawImage(cells, this.ox, this.oy, C.w * cs, C.h * cs);
    const rects = greedyRects(C.wall, C.w, C.h);
    g.shadowColor = INK.wallEdge;
    g.shadowBlur = 10;
    g.fillStyle = INK.wall;
    for (const r of rects) g.fillRect(this.ox + r.x * cs, this.oy + r.y * cs, r.w * cs + 0.4, r.h * cs + 0.4);
    g.shadowBlur = 0;
    // exits glow green
    g.shadowColor = 'rgba(182, 243, 106, 0.8)';
    g.shadowBlur = 10;
    g.fillStyle = INK.exit;
    for (let i = 0; i < C.size; i++) {
      if (C.exit[i] < 0) continue;
      const x = i % C.w;
      const y = (i - x) / C.w;
      g.fillRect(this.ox + x * cs, this.oy + y * cs, cs + 0.4, cs + 0.4);
    }
    g.shadowBlur = 0;
    if (this.opts.labels !== false) {
      // room names set into the floor: small, wide-spaced capitals
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      for (const room of C.rooms) {
        if (room.isCorridor || room.cells.length < 60) continue;
        let sx = 0;
        let sy = 0;
        let x0 = Infinity;
        let x1 = -Infinity;
        for (const cell of room.cells) {
          const x = cell % C.w;
          sx += x;
          sy += (cell - x) / C.w;
          x0 = Math.min(x0, x);
          x1 = Math.max(x1, x);
        }
        const [px, py] = this.px(((sx / room.cells.length) + 0.5) * CELL_SIZE_M, ((sy / room.cells.length) + 0.5) * CELL_SIZE_M);
        const maxW = (x1 - x0 + 1) * cs * 0.88;
        let size = Math.max(10, Math.min(13, this.s * 0.5));
        const text = room.label.toUpperCase();
        const setFont = () => {
          g.font = `500 ${size}px "Fragment Mono", ui-monospace, monospace`;
          // wide-spaced capitals, like lettering painted on a floor
          (g as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = `${(size * 0.16).toFixed(1)}px`;
        };
        setFont();
        while (g.measureText(text).width > maxW && size > 9) {
          size -= 0.5;
          setFont();
        }
        if (g.measureText(text).width > maxW) continue; // no room for the name: leave the floor bare
        g.fillStyle = INK.label;
        g.fillText(text, px, py);
      }
    }
    this.layer = c;
  }

  drawBuilding() {
    if (!this.layer) this.buildLayer();
    const g = this.ctx;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, this.canvas.width, this.canvas.height);
    g.drawImage(this.layer!, 0, 0);
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  private fireAt(run: RecordedRun, t: number) {
    const f = this.fire;
    if (f.run !== run || t < f.t) {
      f.state = new Uint8Array(this.C.fsize);
      f.idx = 0;
      f.run = run;
    }
    f.t = t;
    const ch = run.fireChanges;
    while (f.idx < ch.length && ch[f.idx] <= t + 1e-6) {
      f.state[ch[f.idx + 1]] = ch[f.idx + 2];
      f.idx += 3;
    }
    return f.state;
  }

  /** Fire, smoke, people and ghosts at time t (seconds of the run). clock is wall time in seconds, for flicker. */
  drawRun(run: RecordedRun, t: number, clock: number, opts: { epitaphs?: number } = {}) {
    const g = this.ctx;
    const { C } = this;
    const fcs = 0.5 * this.s;
    const fx0 = this.ox;
    const fy0 = this.oy;
    // fire: charred floor, then flames, then their glow
    const state = this.fireAt(run, t);
    const fctx = this.fireCanvas.getContext('2d')!;
    const bctx = this.burntCanvas.getContext('2d')!;
    const fi = fctx.createImageData(C.fw, C.fh);
    const bi = bctx.createImageData(C.fw, C.fh);
    let burning = 0;
    for (let i = 0; i < state.length; i++) {
      const s = state[i];
      if (!s) continue;
      bi.data.set([10, 6, 9, 235], i * 4);
      if (s === 1) {
        burning++;
        const fl = 0.6 + 0.4 * Math.abs(Math.sin(clock * 7.3 + i * 12.9898) * Math.cos(clock * 3.1 + i * 4.1));
        fi.data.set([255, Math.round(90 + 90 * fl), 26, Math.round(255 * fl)], i * 4);
      }
    }
    fctx.putImageData(fi, 0, 0);
    bctx.putImageData(bi, 0, 0);
    g.imageSmoothingEnabled = true;
    g.drawImage(this.burntCanvas, fx0, fy0, C.fw * fcs, C.fh * fcs);
    if (burning) {
      g.drawImage(this.fireCanvas, fx0, fy0, C.fw * fcs, C.fh * fcs);
      g.save();
      g.globalCompositeOperation = 'lighter';
      g.filter = `blur(${Math.max(4, fcs * 1.4)}px)`;
      g.drawImage(this.fireCanvas, fx0, fy0, C.fw * fcs, C.fh * fcs);
      g.globalAlpha = 0.6;
      g.filter = `blur(${Math.max(10, fcs * 4)}px)`;
      g.drawImage(this.fireCanvas, fx0, fy0, C.fw * fcs, C.fh * fcs);
      g.restore();
    }
    // smoke pooling under the ceiling
    if (run.smokeFrames.length) {
      const f = Math.max(0, Math.min(run.smokeFrames.length - 1, t / run.smokeEveryS));
      const k0 = Math.floor(f);
      const k1 = Math.min(run.smokeFrames.length - 1, k0 + 1);
      const a = f - k0;
      const A = run.smokeFrames[k0];
      const B = run.smokeFrames[k1];
      const sctx = this.smokeCanvas.getContext('2d')!;
      const si = sctx.createImageData(C.fw, C.fh);
      for (let i = 0; i < A.length; i++) {
        const v = A[i] + (B[i] - A[i]) * a;
        if (v < 4) continue;
        si.data.set([58, 50, 72, Math.min(200, v * 0.85)], i * 4);
      }
      sctx.putImageData(si, 0, 0);
      g.save();
      g.filter = `blur(${Math.max(3, fcs * 0.8)}px)`;
      g.drawImage(this.smokeCanvas, fx0, fy0, C.fw * fcs, C.fh * fcs);
      g.restore();
    }
    // people
    const n = run.occupantCount;
    const fr = Math.max(0, Math.min(run.frameCount - 1, t / run.frameEveryS));
    const k0 = Math.floor(fr);
    const k1 = Math.min(run.frameCount - 1, k0 + 1);
    const a = fr - k0;
    const rad = Math.max(1.7, Math.min(3.6, 0.2 * this.s));
    for (const [state, color] of [[OCC.waiting, INK.waiting], [OCC.moving, INK.moving], [OCC.goingBack, INK.back]] as const) {
      g.fillStyle = color;
      g.beginPath();
      for (let i = 0; i < n; i++) {
        if (run.states[k0 * n + i] !== state) continue;
        const x = run.xs[k0 * n + i] * (1 - a) + run.xs[k1 * n + i] * a;
        const y = run.ys[k0 * n + i] * (1 - a) + run.ys[k1 * n + i] * a;
        const [px, py] = this.px(x, y);
        g.moveTo(px + rad, py);
        g.arc(px, py, rad, 0, Math.PI * 2);
      }
      g.fill();
    }
    // ghosts: a ring where they fell, a ghost rising out of it, and a few last words
    const recent: { gx: number; gy: number; age: number; text: string }[] = [];
    for (const gh of run.ghosts) {
      if (gh.timeS > t) continue;
      const age = t - gh.timeS;
      const [px, py] = this.px(gh.x, gh.y);
      if (age < 6) {
        const u = age / 6;
        g.strokeStyle = `rgba(255, 143, 163, ${0.9 * (1 - u)})`;
        g.lineWidth = 1.5;
        g.beginPath();
        g.arc(px, py, (0.3 + 1.3 * (1 - (1 - u) ** 2)) * this.s, 0, Math.PI * 2);
        g.stroke();
      }
      g.fillStyle = 'rgba(255, 143, 163, 0.35)';
      g.beginPath();
      g.arc(px, py, rad * 0.8, 0, Math.PI * 2);
      g.fill();
      const rise = Math.min(1, age / 4);
      const lift = (1 - (1 - rise) ** 3) * 1.6 * this.s;
      ghostGlyph(g, px, py - lift, Math.max(7, Math.min(15, 0.75 * this.s)), 0.35 + 0.6 * rise);
      if (age < 22) recent.push({ gx: px, gy: py - lift, age, text: `// ${gh.epitaph.replace(/\.$/, '').toLowerCase()}` });
    }
    const show = recent.slice(-(opts.epitaphs ?? 3));
    g.font = '400 11.5px "Fragment Mono", ui-monospace, monospace';
    g.textBaseline = 'middle';
    g.textAlign = 'left';
    show.forEach((r, i) => {
      const alpha = Math.min(1, r.age / 1.2, (22 - r.age) / 3);
      const tw = g.measureText(r.text).width;
      // newest at the bottom, older ones stacked above it, all beside the newest ghost
      const anchor = show[show.length - 1];
      let x = anchor.gx + 14;
      if (x + tw + 12 > this.w - 6) x = anchor.gx - 14 - tw - 12;
      let y = anchor.gy - 12 - (show.length - 1 - i) * 24;
      y = Math.max(40 + i * 24, Math.min(this.h - 14 - (show.length - 1 - i) * 24, y));
      g.globalAlpha = alpha;
      g.fillStyle = 'rgba(11, 8, 16, 0.86)';
      roundRect(g, x - 6, y - 10, tw + 12, 20, 5);
      g.fill();
      g.strokeStyle = 'rgba(197, 158, 255, 0.35)';
      g.lineWidth = 1;
      g.stroke();
      g.fillStyle = INK.lilac;
      g.fillText(r.text, x, y + 0.5);
      g.globalAlpha = 1;
    });
  }

  /** A pulsing ring, for the fire's starting point and the poltergeist's candidates. */
  ring(x: number, y: number, rM: number, color: string, alpha = 1, width = 1.5) {
    const g = this.ctx;
    const [px, py] = this.px(x, y);
    g.strokeStyle = color;
    g.globalAlpha = alpha;
    g.lineWidth = width;
    g.beginPath();
    g.arc(px, py, rM * this.s, 0, Math.PI * 2);
    g.stroke();
    g.globalAlpha = 1;
  }
}

export function ghostGlyph(g: CanvasRenderingContext2D, x: number, y: number, size: number, alpha: number) {
  const s = size / 2;
  g.save();
  g.globalAlpha = alpha;
  g.shadowColor = 'rgba(197, 158, 255, 0.9)';
  g.shadowBlur = size * 0.9;
  g.fillStyle = INK.ghost;
  g.beginPath();
  g.moveTo(x - s, y + s);
  g.lineTo(x - s, y);
  g.arc(x, y, s, Math.PI, 0);
  g.lineTo(x + s, y + s);
  const k = s / 1.5;
  g.lineTo(x + s - k * 0.5, y + s - k * 0.5);
  g.lineTo(x + s - k, y + s);
  g.lineTo(x + s - k * 1.5, y + s - k * 0.5);
  g.lineTo(x + s - k * 2, y + s);
  g.lineTo(x + s - k * 2.5, y + s - k * 0.5);
  g.lineTo(x - s, y + s);
  g.closePath();
  g.fill();
  g.shadowBlur = 0;
  g.fillStyle = '#0B0810';
  g.beginPath();
  g.arc(x - s * 0.36, y - s * 0.05, s * 0.16, 0, Math.PI * 2);
  g.arc(x + s * 0.36, y - s * 0.05, s * 0.16, 0, Math.PI * 2);
  g.fill();
  g.restore();
}

export function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

export const fmtTime = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
