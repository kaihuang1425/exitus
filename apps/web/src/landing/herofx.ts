/**
 * The hero's backdrop, kept quiet. A blueprint grid fades out from the middle and lights a little where the
 * pointer is; a slow warm glow sits behind the live scene; a few embers rise. Nothing competes with the words.
 */
export interface Fx { draw(now: number, dt: number): void; resize(): void; el: HTMLElement }

interface Ember { x: number; y: number; vy: number; life: number; max: number; r: number; seed: number }

const CELL = 44;
const showGrid = false;

export function heroFx(host: HTMLElement): Fx {
  const c = document.createElement('canvas');
  c.className = 'hero-fx';
  c.setAttribute('aria-hidden', 'true');
  host.prepend(c);
  const g = c.getContext('2d')!;
  const grid = document.createElement('canvas');
  const lit = document.createElement('canvas');
  let W = 1;
  let H = 1;
  let dpr = 1;
  let glow = { x: 0.68, y: 0.48 };

  // the pointer, eased; left alone it drifts back toward the scene
  const ptr = { x: 0.68, y: 0.48, tx: 0.68, ty: 0.48, last: -1e9 };
  host.addEventListener('pointermove', (e) => {
    const r = c.getBoundingClientRect();
    ptr.tx = (e.clientX - r.left) / r.width;
    ptr.ty = (e.clientY - r.top) / r.height;
    ptr.last = performance.now();
  }, { passive: true });

  const embers: Ember[] = [];
  const spawn = (fresh: boolean): Ember => ({
    x: Math.random() * W,
    y: fresh ? H + 6 : Math.random() * H,
    vy: -(10 + Math.random() * 18),
    life: 0,
    max: 6 + Math.random() * 6,
    r: 0.6 + Math.random() * 1.1,
    seed: Math.random() * 100,
  });

  const drawGrid = (target: HTMLCanvasElement, alpha: number) => {
    const gg = target.getContext('2d')!;
    gg.setTransform(dpr, 0, 0, dpr, 0, 0);
    gg.clearRect(0, 0, W, H);
    gg.strokeStyle = `rgba(197, 158, 255, ${alpha})`;
    gg.lineWidth = 1;
    gg.beginPath();
    const ox = (W / 2) % CELL;
    for (let x = ox + 0.5; x < W; x += CELL) { gg.moveTo(x, 0); gg.lineTo(x, H); }
    for (let y = 0.5; y < H; y += CELL) { gg.moveTo(0, y); gg.lineTo(W, y); }
    gg.stroke();
    // a small cross every few crossings, like marks on a drawing
    gg.fillStyle = `rgba(197, 158, 255, ${alpha * 2.2})`;
    for (let x = ox; x < W; x += CELL * 4) for (let y = 0; y < H; y += CELL * 4) {
      gg.fillRect(x - 3, y, 7, 1);
      gg.fillRect(x, y - 3, 1, 7);
    }
    // fade the drawing out toward the edges
    gg.globalCompositeOperation = 'destination-in';
    const fade = gg.createRadialGradient(W * 0.52, H * 0.45, 0, W * 0.52, H * 0.45, Math.max(W, H) * 0.62);
    fade.addColorStop(0, 'rgba(0, 0, 0, 1)');
    fade.addColorStop(0.55, 'rgba(0, 0, 0, 0.55)');
    fade.addColorStop(1, 'rgba(0, 0, 0, 0)');
    gg.fillStyle = fade;
    gg.fillRect(0, 0, W, H);
    gg.globalCompositeOperation = 'source-over';
  };

  const resize = () => {
    const r = c.getBoundingClientRect();
    dpr = Math.min(1.5, devicePixelRatio || 1);
    W = Math.max(1, r.width);
    H = Math.max(1, r.height);
    for (const k of [c, grid, lit]) {
      k.width = Math.round(W * dpr);
      k.height = Math.round(H * dpr);
    }
    drawGrid(grid, 0.05);
    const stage = host.querySelector<HTMLElement>('.stage');
    // a backdrop with no size yet (mid-resize, or not laid out) keeps its last glow rather than dividing by zero
    if (stage && r.width > 0 && r.height > 0) {
      const s = stage.getBoundingClientRect();
      glow = { x: (s.left + s.width / 2 - r.left) / r.width, y: (s.top + s.height / 2 - r.top) / r.height };
    }
    embers.length = 0;
    const n = Math.round(Math.min(34, W / 42));
    for (let i = 0; i < n; i++) embers.push(spawn(false));
  };
  resize();

  const draw = (now: number, dt: number) => {
    const t = now / 1000;
    if (now - ptr.last > 4000) {
      ptr.tx = glow.x + 0.05 * Math.sin(t * 0.3);
      ptr.ty = glow.y + 0.05 * Math.cos(t * 0.23);
    }
    const k = 1 - Math.exp(-Math.max(dt, 0.001) * 3);
    ptr.x += (ptr.tx - ptr.x) * k;
    ptr.y += (ptr.ty - ptr.y) * k;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, c.width, c.height);

    // (the photo behind the hero carries the room now; the grid is kept for a plain backdrop)
    if (showGrid) {
      g.drawImage(grid, 0, 0);
      const lg = lit.getContext('2d')!;
      lg.setTransform(1, 0, 0, 1, 0, 0);
      lg.globalCompositeOperation = 'source-over';
      lg.clearRect(0, 0, lit.width, lit.height);
      lg.drawImage(grid, 0, 0);
      lg.globalCompositeOperation = 'destination-in';
      const px = ptr.x * c.width;
      const py = ptr.y * c.height;
      const rad = 260 * dpr;
      const m = lg.createRadialGradient(px, py, 0, px, py, rad);
      m.addColorStop(0, 'rgba(0, 0, 0, 1)');
      m.addColorStop(1, 'rgba(0, 0, 0, 0)');
      lg.fillStyle = m;
      lg.fillRect(0, 0, lit.width, lit.height);
      g.drawImage(lit, 0, 0);
      g.drawImage(lit, 0, 0);
    }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);

    // a slow warm glow behind the live scene
    const breathe = 0.85 + 0.15 * Math.sin(t * 0.9);
    const gx = glow.x * W;
    const gy = glow.y * H;
    const R = Math.max(W, H) * 0.42;
    const wg = g.createRadialGradient(gx, gy + R * 0.25, 0, gx, gy + R * 0.25, R);
    wg.addColorStop(0, `rgba(255, 122, 26, ${0.11 * breathe})`);
    wg.addColorStop(0.45, `rgba(144, 70, 255, ${0.07 * breathe})`);
    wg.addColorStop(1, 'rgba(0, 0, 0, 0)');
    g.fillStyle = wg;
    g.fillRect(0, 0, W, H);

    // a few embers
    g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < embers.length; i++) {
      const e = embers[i];
      e.life += dt;
      if (e.life > e.max || e.y < -10) { embers[i] = spawn(true); continue; }
      e.y += e.vy * dt;
      const x = e.x + Math.sin(t * 0.8 + e.seed) * 10;
      const a = Math.min(1, e.life / 1.2) * Math.min(1, (e.max - e.life) / 2) * (0.6 + 0.4 * Math.sin(t * 6 + e.seed));
      g.fillStyle = `rgba(255, 170, 90, ${Math.max(0, a) * 0.85})`;
      g.beginPath();
      g.arc(x, e.y, e.r, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = `rgba(255, 122, 26, ${Math.max(0, a) * 0.18})`;
      g.beginPath();
      g.arc(x, e.y, e.r * 4, 0, Math.PI * 2);
      g.fill();
    }
    g.globalCompositeOperation = 'source-over';
  };

  return { draw, resize, el: host };
}
