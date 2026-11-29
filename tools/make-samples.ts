/**
 * Builds the sample plans: model.json (the BuildingModel) and plan.png (a drawing of the
 * plan at 40 px/m with thick walls and thin door swings, used to test the importer).
 * Run: npm run samples
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildFromLayout, layoutSize } from '../packages/model/src/layout.ts';
import { BuildingModelSchema, CELL_SIZE_M } from '../packages/model/src/building.ts';
import { runsToMask } from '../packages/model/src/runs.ts';
import { encodeGreyPng } from './png.ts';
import { SAMPLE_LAYOUTS } from './samples.ts';

const PX_PER_M = 40;
const PX_PER_CELL = PX_PER_M * CELL_SIZE_M; // 10

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'web', 'public', 'samples');
const index: { id: string; name: string; preset: string; blurb: string; occupants: number; widthM: number; heightM: number; fire?: [number, number] }[] = [];

for (const s of SAMPLE_LAYOUTS) {
  const model = BuildingModelSchema.parse(buildFromLayout(s.layout));
  const { width, height } = layoutSize(s.layout);
  const W = width * PX_PER_CELL;
  const H = height * PX_PER_CELL;
  const img = new Uint8Array(W * H).fill(255);
  const wall = runsToMask(model.walls, width * height);
  // furniture is drawn thin, like a plan's furniture layer; windows as glazed gaps
  const propCell = new Uint8Array(width * height);
  for (const p of model.props ?? []) {
    const m = runsToMask(p.cells, width * height);
    for (let i = 0; i < m.length; i++) if (m[i]) propCell[i] = 1;
  }
  const windowCell = model.windows ? runsToMask(model.windows, width * height) : new Uint8Array(width * height);
  for (let c = 0; c < width * height; c++) {
    if (!wall[c] || propCell[c] || windowCell[c]) continue;
    const cx = c % width;
    const cy = (c - cx) / width;
    for (let y = 0; y < PX_PER_CELL; y++) img.fill(20, (cy * PX_PER_CELL + y) * W + cx * PX_PER_CELL, (cy * PX_PER_CELL + y) * W + (cx + 1) * PX_PER_CELL);
  }
  const dot = (x: number, y: number, v = 40) => {
    const xi = Math.round(x);
    const yi = Math.round(y);
    for (let oy = 0; oy < 2; oy++)
      for (let ox = 0; ox < 2; ox++) {
        const xx = xi + ox;
        const yy = yi + oy;
        if (xx >= 0 && yy >= 0 && xx < W && yy < H) img[yy * W + xx] = Math.min(img[yy * W + xx], v);
      }
  };
  // windows: two thin glazing lines along the wall; furniture: a thin outline
  for (let c = 0; c < width * height; c++) {
    if (!windowCell[c]) continue;
    const cx = c % width;
    const cy = (c - cx) / width;
    const horizontal = (cx > 0 && windowCell[c - 1]) || (cx < width - 1 && windowCell[c + 1]);
    for (let k = 0; k < PX_PER_CELL; k++)
      for (const f of [3, 6]) {
        const x = horizontal ? cx * PX_PER_CELL + k : cx * PX_PER_CELL + f;
        const y = horizontal ? cy * PX_PER_CELL + f : cy * PX_PER_CELL + k;
        img[y * W + x] = 70;
      }
  }
  for (const p of s.layout.props ?? []) {
    const x0 = Math.round(p.x0 * PX_PER_M);
    const x1 = Math.round(p.x1 * PX_PER_M) - 1;
    const y0 = Math.round(p.y0 * PX_PER_M);
    const y1 = Math.round(p.y1 * PX_PER_M) - 1;
    for (let x = x0; x <= x1; x++) { img[y0 * W + x] = 90; img[y1 * W + x] = 90; }
    for (let y = y0; y <= y1; y++) { img[y * W + x0] = 90; img[y * W + x1] = 90; }
  }
  // door swings: thin quarter arcs from the hinge, like a real plan
  for (const d of s.layout.doors) {
    const [ax, ay] = d.a;
    const [bx, by] = d.b;
    const len = Math.hypot(bx - ax, by - ay) * PX_PER_M;
    const hx = ax * PX_PER_M + (ax === bx ? PX_PER_CELL / 2 : 0);
    const hy = ay * PX_PER_M + (ay === by ? PX_PER_CELL / 2 : 0);
    for (let k = 0; k <= 200; k++) {
      const a = (k / 200) * (Math.PI / 2);
      if (ay === by) dot(hx + Math.cos(a) * len, hy + Math.sin(a) * len);
      else dot(hx + Math.sin(a) * len, hy + Math.cos(a) * len);
    }
    // leaf line
    for (let k = 0; k <= 100; k++) {
      if (ay === by) dot(hx, hy + (k / 100) * len);
      else dot(hx + (k / 100) * len, hy);
    }
  }
  const dir = join(root, s.id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'model.json'), JSON.stringify(model));
  writeFileSync(join(dir, 'plan.png'), encodeGreyPng(img, W, H));
  writeFileSync(join(dir, 'mask.png'), encodeGreyPng(Uint8Array.from(wall, (v) => (v ? 0 : 255)), width, height));
  const occupants = model.rooms.reduce((a, r) => a + r.occupants, 0);
  index.push({ id: s.id, name: model.name, preset: model.preset, blurb: s.blurb, occupants, widthM: s.layout.widthM, heightM: s.layout.heightM, ...(s.fire ? { fire: s.fire } : {}) });
  console.log(`${s.id}: ${width}×${height} cells, ${model.rooms.length} rooms, ${model.doors.length} doors, ${model.exits.length} exits, ${occupants} occupants`);
}
writeFileSync(join(root, 'index.json'), JSON.stringify(index, null, 2));
