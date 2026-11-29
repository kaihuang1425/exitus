/**
 * The numbers the landing page quotes about EXITUS itself, measured, not remembered.
 * It rewrites the landing page's data, so it only runs when asked:
 * EXPORT_DATA=1 npx vitest run tools/landing-numbers.test.ts --testTimeout=900000
 */
import { it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseBuildingModel, CAUSE_LABELS, type Cause, type Ward } from '@exitus/model';
import { applyWards, chooseCandidates, compile, runToEnd, searchWorst } from '@exitus/sim';

const log = (...a: unknown[]) => process.stderr.write(a.join(' ') + '\n');

it.runIf(process.env.EXPORT_DATA)('measures the landing page numbers', () => {
  const model = parseBuildingModel(JSON.parse(readFileSync(join('apps/web/public/samples/hollow-warehouse/model.json'), 'utf8')));
  const C = compile(model);
  const people = model.rooms.reduce((a, r) => a + r.occupants, 0);

  // one run of the hero's fire: time, ghosts, causes
  const ignition = chooseCandidates(model, 1, C)[0];
  const t0 = performance.now();
  const hero = runToEnd(model, { ignitionCell: ignition, preset: model.preset, seed: 1 }, { compiled: C, record: true });
  const ms = performance.now() - t0;
  const causes = new Map<Cause, number>();
  for (const g of hero.ghosts) for (const c of g.causes) causes.set(c, (causes.get(c) ?? 0) + 1);
  log(`hero: ${people} people, ${hero.ghosts.length} ghosts, ${hero.outCount} out, last out ${hero.lastOutS?.toFixed(1)} s, sim ${ms.toFixed(0)} ms`);
  log(`causes: ${[...causes].map(([c, n]) => `${CAUSE_LABELS[c]} ${n}`).join(', ')}`);

  // the poltergeist's hunt, before and after the three wards from the demo
  const t1 = performance.now();
  const before = searchWorst(model, model.preset);
  const huntMs = performance.now() - t1;
  const worst = before[0];
  const wards: Ward[] = [
    { kind: 'extinguisher', ref: model.rooms[C.fireRoom[worst.cell]] ? model.rooms[C.rooms.indexOf(C.rooms[C.fireRoom[worst.cell]])].id : undefined },
    { kind: 'fireDoor', ref: 'd0' },
    { kind: 'exitSign', x: 3, y: 18 },
  ];
  const applied = applyWards(model, wards);
  const after = searchWorst(applied.model, model.preset, applied.overrides);
  log(`hunt: ${before.length} places x 3 crowds in ${(huntMs / 1000).toFixed(1)} s on one core`);
  log(`worst before: ${C.rooms[C.fireRoom[worst.cell]]?.label} ${worst.meanGhosts.toFixed(2)} ghosts on average`);
  const AC = compile(applied.model);
  log(`worst after wards: ${AC.rooms[AC.fireRoom[after[0].cell]]?.label} ${after[0].meanGhosts.toFixed(2)} ghosts on average`);
  log(`wards: ${JSON.stringify(wards)}`);
  // the landing page's poltergeist scene draws exactly these measured results
  const pt = (cell: number, CC: typeof C) => ({ x: (cell % CC.fw) * 0.5 + 0.25, y: Math.floor(cell / CC.fw) * 0.5 + 0.25, room: CC.rooms[CC.fireRoom[cell]]?.label ?? '' });
  const round = (v: number) => Math.round(v * 100) / 100;
  writeFileSync(
    'apps/web/public/samples/hollow-warehouse/hunt.json',
    JSON.stringify({
      people,
      seeds: 3,
      before: before.map((c) => ({ ...pt(c.cell, C), meanGhosts: round(c.meanGhosts) })),
      after: after.map((c) => ({ ...pt(c.cell, AC), meanGhosts: round(c.meanGhosts) })),
      wards,
      wardSalt: 6,
    }),
  );
  log('wrote hunt.json');
});
