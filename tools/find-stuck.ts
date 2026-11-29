import fc from 'fast-check';
import { buildingArb } from '../packages/model/src/testing.ts';
import { createSimulation } from '../packages/sim/src/index.ts';
const samples = fc.sample(fc.tuple(buildingArb, fc.integer({ min: 0, max: 1e6 })), { numRuns: 400, seed: 42 });
let fails = 0;
for (const [model, seed] of samples) {
  const sim = createSimulation(model, { ignitionCell: -1, preset: model.preset, seed, overrides: { noFire: true }, maxTimeS: 900 });
  while (!sim.done) sim.step();
  const stuck = [];
  for (let i = 0; i < sim.n; i++) if (sim.state[i] !== 3) stuck.push(i);
  if (!stuck.length) continue;
  fails++;
  if (fails > 2) continue;
  const C = sim.compiled;
  console.log('FAIL preset', model.preset, 'seed', seed, 'stuck', stuck.length, 'of', sim.n);
  for (const i of stuck.slice(0, 2)) {
    const cx = Math.floor(sim.xs[i] / 0.25), cy = Math.floor(sim.ys[i] / 0.25);
    console.log(' occ', i, JSON.stringify(sim.inspect(i), (k, v) => typeof v === 'number' ? Math.round(v * 1000) / 1000 : v), 'state', sim.state[i], 'pos', sim.xs[i].toFixed(3), sim.ys[i].toFixed(3), 'cell', cx, cy);
    let s = '';
    for (let y = cy - 5; y <= cy + 5; y++) { for (let x = cx - 10; x <= cx + 10; x++) { const c = y * C.w + x; let ch = x < 0 || y < 0 || x >= C.w || y >= C.h ? ' ' : C.wall[c] ? '#' : C.door[c] >= 0 ? 'D' : C.exit[c] >= 0 ? 'E' : '.'; for (const j of stuck) if (Math.floor(sim.xs[j]/0.25)===x && Math.floor(sim.ys[j]/0.25)===y) ch = j===i?'@':'o'; s += ch; } s += '\n'; }
    console.log(s);
  }
}
console.log('fails', fails, 'of', samples.length);
