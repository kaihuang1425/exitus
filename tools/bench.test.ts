/**
 * Benchmark and behaviour summary for the sample plans. Run: npm run bench
 * Prints timing per run and ghost/escape counts per ignition candidate.
 */
import { it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseBuildingModel, CAUSE_LABELS, type Cause } from '@exitus/model';
import { chooseCandidates, compile, runToEnd } from '@exitus/sim';

const log = (...a: unknown[]) => process.stderr.write(a.join(' ') + '\n');
const ids = ['apartment-13b', 'hollow-warehouse', 'ravenhill-school'];

it('benchmarks sample plans', () => {
  for (const id of ids) {
    const model = parseBuildingModel(JSON.parse(readFileSync(join('apps/web/public/samples', id, 'model.json'), 'utf8')));
    const C = compile(model);
    const cands = chooseCandidates(model, 24, C);
    log(`\n== ${model.name} (${cands.length} candidates)`);
    const causes = new Map<Cause, number>();
    let totalMs = 0;
    for (const cell of cands.slice(0, 6)) {
      const t0 = performance.now();
      const r = runToEnd(model, { ignitionCell: cell, preset: model.preset, seed: 1 }, { compiled: C, record: true });
      const ms = performance.now() - t0;
      totalMs += ms;
      for (const g of r.ghosts) for (const c of g.causes) causes.set(c, (causes.get(c) ?? 0) + 1);
      const room = C.rooms[C.fireRoom[cell]]?.label ?? '?';
      log(`  fire in ${room.padEnd(16)} ghosts ${String(r.ghosts.length).padStart(3)}  out ${String(r.outCount).padStart(3)}/${r.occupantCount}  last out ${r.lastOutS?.toFixed(0) ?? '-'} s  sim ${r.durationS.toFixed(0)} s  ${ms.toFixed(0)} ms  frames ${r.frameCount}`);
      if (r.ghosts[0]) log(`     e.g. "${r.ghosts[0].epitaph}" (${r.ghosts[0].causes.join(', ')})`);
    }
    log(`  avg ${(totalMs / Math.min(6, cands.length)).toFixed(0)} ms/run; causes: ${[...causes].map(([c, n]) => `${CAUSE_LABELS[c]} ${n}`).join(', ')}`);
  }
});
