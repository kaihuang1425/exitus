/**
 * Real data for the demo mock-ups (docs/demo-rebuild/boards/data/), measured by the real engine, not invented:
 * Blackthorn Manor's plan, one run of its first fire sampled every second, twelve crowds at that fire, and the
 * worst-fire search before and after three fixes.
 * It rewrites the board data, so it only runs when asked:
 * EXPORT_DATA=1 npx vitest run tools/board-data.test.ts --testTimeout=900000
 */
import { it } from 'vitest';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CAUSE_LABELS, CELL_SIZE_M, parseBuildingModel, type Ward } from '@exitus/model';
import { aggregateHaunting, applyWards, compile, runToEnd, searchWorst, validateWards } from '@exitus/sim';
import { placeName, roomOfFireCell } from '../apps/web/src/format.ts';
import { guestName } from '../apps/web/src/landing/names.ts';

const OUT = 'docs/demo-rebuild/boards/data';
const log = (...a: unknown[]) => process.stderr.write(a.join(' ') + '\n');
const r2 = (v: number) => Math.round(v * 100) / 100;
const r1 = (v: number) => Math.round(v * 10) / 10;

it.runIf(process.env.EXPORT_DATA)('exports the mock-up data', () => {
  const id = 'blackthorn-manor';
  const samples = JSON.parse(readFileSync('apps/web/public/samples/index.json', 'utf8')) as { id: string; name: string; fire?: [number, number] }[];
  const info = samples.find((s) => s.id === id)!;
  const model = parseBuildingModel(JSON.parse(readFileSync(join('apps/web/public/samples', id, 'model.json'), 'utf8')));
  const C = compile(model);
  const hint = info.fire!;
  const cell = C.navToFire[Math.floor(hint[1] / CELL_SIZE_M) * C.w + Math.floor(hint[0] / CELL_SIZE_M)];
  const seed = 1;
  const run = runToEnd(model, { ignitionCell: cell, preset: model.preset, seed }, { compiled: C, record: true });
  const n = run.occupantCount;
  const runKey = cell + seed * 7;

  // the plan: rooms with their centres, exits, doors, walls as nav cells (for drawing)
  const centre = (cells: number[]) => {
    let sx = 0;
    let sy = 0;
    for (const c of cells) {
      sx += c % C.w;
      sy += Math.floor(c / C.w);
    }
    const k = cells.length || 1;
    return [r2((sx / k + 0.5) * CELL_SIZE_M), r2((sy / k + 0.5) * CELL_SIZE_M)];
  };
  const walls: number[] = [];
  for (let i = 0; i < C.size; i++) if (C.wall[i]) walls.push(i);
  const doors: { kind: string; open: boolean; c: number[] }[] = [];
  C.doorIds.forEach((_, d) => {
    const cells: number[] = [];
    for (let i = 0; i < C.size; i++) if (C.door[i] === d) cells.push(i);
    doors.push({ kind: C.doorKind[d], open: C.doorOpen[d], c: centre(cells) });
  });
  const plan = {
    name: model.name,
    widthM: r2(C.w * CELL_SIZE_M),
    heightM: r2(C.h * CELL_SIZE_M),
    cellM: CELL_SIZE_M,
    gridW: C.w,
    gridH: C.h,
    walls,
    rooms: C.rooms.map((r) => ({ label: r.label, people: r.occupants, corridor: r.isCorridor, c: centre(r.cells) })),
    exits: C.exits.map((e) => ({ name: e.name, main: e.isMain, c: [r2(e.cx), r2(e.cy)], widthM: r2(e.widthM) })),
    doors,
    presets: { office: 'office day', 'residential-night': 'home at night', attraction: 'event crowd' },
    preset: model.preset,
  };

  // one run, every second: positions and states (0 waiting, 1 moving, 2 going back, 3 out, 4 lost)
  const step = Math.max(1, Math.round(1 / run.frameEveryS));
  const frames: { t: number; x: number[]; y: number[]; s: number[] }[] = [];
  for (let f = 0; f < run.frameCount; f += step) {
    const x: number[] = [];
    const y: number[] = [];
    const s: number[] = [];
    for (let i = 0; i < n; i++) {
      x.push(r1(run.xs[f * n + i]));
      y.push(r1(run.ys[f * n + i]));
      s.push(run.states[f * n + i]);
    }
    frames.push({ t: r1(f * run.frameEveryS), x, y, s });
  }
  // when each 0.5 m fire cell catches and burns out
  const fire = new Map<number, [number, number]>();
  for (let k = 0; k < run.fireChanges.length; k += 3) {
    const t = run.fireChanges[k];
    const fc = run.fireChanges[k + 1];
    const st = run.fireChanges[k + 2];
    const e = fire.get(fc) ?? [-1, -1];
    if (st === 1 && e[0] < 0) e[0] = r1(t);
    if (st === 2) e[1] = r1(t);
    fire.set(fc, e);
  }
  const fireCells = [...fire].map(([fc, [a, b]]) => [r2(((fc % run.fireWidth) + 0.5) * 0.5), r2((Math.floor(fc / run.fireWidth) + 0.5) * 0.5), a, b]);
  const runOut = {
    fireRoom: roomOfFireCell(C, cell),
    fireAt: hint,
    people: n,
    durationS: r1(run.durationS),
    outCount: run.outCount,
    lastOutS: run.lastOutS == null ? null : r1(run.lastOutS),
    events: run.events.map((e) => ({ ...e, t: r1(e.t) })),
    lost: [...run.ghosts]
      .sort((a, b) => a.timeS - b.timeS)
      .map((g) => ({ i: g.occId, name: guestName(g.occId, runKey), t: r1(g.timeS), x: r1(g.x), y: r1(g.y), causes: g.causes.map((c) => CAUSE_LABELS[c]), epitaph: g.epitaph, place: placeName(C, g.x, g.y) })),
    frames,
    fireCells,
  };
  log(`run: ${n} people, ${run.ghosts.length} lost, ${run.outCount} out, ${frames.length} frames, ${fireCells.length} fire cells`);

  // twelve crowds at the same fire, as the app's "Run it with 12 different crowds"
  const seeds = Array.from({ length: 12 }, (_, i) => (seed + 1 + i * 7919) >>> 0);
  const pieces = seeds.map((s) => runToEnd(model, { ignitionCell: cell, preset: model.preset, seed: s }, { compiled: C }));
  const h = aggregateHaunting(model, pieces);
  const crowds = {
    seeds,
    lost: pieces.map((p) => p.ghosts.length),
    stats: h.stats,
    chokepoints: h.chokepoints.map((c) => ({ ...c, place: placeName(C, c.x, c.y) })),
  };
  log(`crowds: ${crowds.lost.join(', ')}`);

  // the worst-fire search, then again around three fixes
  const before = searchWorst(model, model.preset);
  const worst = before[0];
  const worstRoom = C.fireRoom[worst.cell] >= 0 ? C.rooms[C.fireRoom[worst.cell]] : null;
  const tryWards: Ward[] = [
    ...(worstRoom ? [{ kind: 'extinguisher' as const, ref: worstRoom.id }] : []),
    { kind: 'fireDoor', ref: C.doorIds[0] },
    { kind: 'exitSign', x: C.exits[0].cx, y: C.exits[0].cy - 2 },
  ];
  const wards = tryWards.filter((w) => validateWards(model, [w], C).length === 0);
  const applied = applyWards(model, wards, C);
  const after = searchWorst(applied.model, model.preset, applied.overrides);
  const named = (list: typeof before) =>
    list.map((s) => ({ place: roomOfFireCell(C, s.cell), meanLost: r1(s.meanGhosts), meanLastOutS: r1(s.meanLastOutS), worstSeed: s.worstSeed, worstSeedLost: s.worstSeedGhosts }));
  const search = { tried: before.length, crowdsEach: 3, before: named(before), wards, after: named(after) };
  log(`search: worst ${search.before[0].place} ${search.before[0].meanLost} → ${search.after[0].place} ${search.after[0].meanLost}`);

  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, 'blackthorn.json'), JSON.stringify({ plan, run: runOut, crowds, search }));
});
