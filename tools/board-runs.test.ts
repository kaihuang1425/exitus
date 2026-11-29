/**
 * More real runs for the Simulate mock-up (docs/demo-rebuild/boards/data/runs/), so every replay on the board shows
 * the run it names: a fire in each room, each of the twelve crowds at the Entrance Hall fire, and each "who's inside"
 * at that fire. Same shape as `run` in blackthorn.json (see board-data.test.ts).
 * It rewrites the board data, so it only runs when asked:
 * EXPORT_DATA=1 npx vitest run tools/board-runs.test.ts --testTimeout=900000
 */
import { it } from 'vitest';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CAUSE_LABELS, CELL_SIZE_M, parseBuildingModel, type PresetId } from '@exitus/model';
import { aggregateHaunting, compile, runToEnd } from '@exitus/sim';
import { placeName, roomOfFireCell } from '../apps/web/src/format.ts';
import { guestName } from '../apps/web/src/landing/names.ts';

const OUT = 'docs/demo-rebuild/boards/data/runs';
const log = (...a: unknown[]) => process.stderr.write(a.join(' ') + '\n');
const r1 = (v: number) => Math.round(v * 10) / 10;
const r2 = (v: number) => Math.round(v * 100) / 100;

it.runIf(process.env.EXPORT_DATA)('exports one run per room, crowd and preset', () => {
  const id = 'blackthorn-manor';
  const samples = JSON.parse(readFileSync('apps/web/public/samples/index.json', 'utf8')) as { id: string; fire?: [number, number] }[];
  const hint = samples.find((s) => s.id === id)!.fire!;
  const model = parseBuildingModel(JSON.parse(readFileSync(join('apps/web/public/samples', id, 'model.json'), 'utf8')));
  const C = compile(model);
  const navAt = (x: number, y: number) => Math.floor(y / CELL_SIZE_M) * C.w + Math.floor(x / CELL_SIZE_M);
  const hintCell = C.navToFire[navAt(hint[0], hint[1])];

  const record = (cell: number, preset: PresetId, seed: number, fireAt: number[]) => {
    const run = runToEnd(model, { ignitionCell: cell, preset, seed }, { compiled: C, record: true });
    const n = run.occupantCount;
    const runKey = cell + seed * 7;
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
    const fire = new Map<number, [number, number]>();
    for (let k = 0; k < run.fireChanges.length; k += 3) {
      const [t, fc, st] = [run.fireChanges[k], run.fireChanges[k + 1], run.fireChanges[k + 2]];
      const e = fire.get(fc) ?? [-1, -1];
      if (st === 1 && e[0] < 0) e[0] = r1(t);
      if (st === 2) e[1] = r1(t);
      fire.set(fc, e);
    }
    return {
      fireRoom: roomOfFireCell(C, cell),
      fireAt,
      preset,
      seed,
      people: n,
      durationS: r1(run.durationS),
      outCount: run.outCount,
      lastOutS: run.lastOutS == null ? null : r1(run.lastOutS),
      events: run.events.map((e) => ({ ...e, t: r1(e.t) })),
      lost: [...run.ghosts]
        .sort((a, b) => a.timeS - b.timeS)
        .map((g) => ({ i: g.occId, name: guestName(g.occId, runKey), t: r1(g.timeS), x: r1(g.x), y: r1(g.y), causes: g.causes.map((c) => CAUSE_LABELS[c]), place: placeName(C, g.x, g.y) })),
      frames,
      fireCells: [...fire].map(([fc, [a, b]]) => [r2(((fc % run.fireWidth) + 0.5) * 0.5), r2((Math.floor(fc / run.fireWidth) + 0.5) * 0.5), a, b]),
    };
  };

  mkdirSync(OUT, { recursive: true });
  const index: Record<string, unknown>[] = [];
  const save = (key: string, label: string, run: ReturnType<typeof record>) => {
    writeFileSync(join(OUT, `${key}.json`), JSON.stringify(run));
    index.push({ key, label, fireRoom: run.fireRoom, fireAt: run.fireAt, preset: run.preset, seed: run.seed, people: run.people, lost: run.lost.length, out: run.outCount, lastOutS: run.lastOutS });
    log(`${key}: ${run.fireRoom}, ${run.people} people, ${run.lost.length} lost, ${run.outCount} out, ${run.frames.length} frames`);
  };

  const seeds = Array.from({ length: 12 }, (_, i) => (1 + 1 + i * 7919) >>> 0);
  // the twelve crowds at a fire, summed up the way the app's "Run it with 12 different crowds" does
  const crowdsAt = (cell: number) => {
    const pieces = seeds.map((s) => runToEnd(model, { ignitionCell: cell, preset: model.preset, seed: s }, { compiled: C }));
    const h = aggregateHaunting(model, pieces);
    return { seeds, lost: pieces.map((p) => p.ghosts.length), stats: h.stats, chokepoints: h.chokepoints.map((c) => ({ ...c, place: placeName(C, c.x, c.y) })) };
  };

  // a fire in each room: the Entrance Hall uses the sample's own fire (the recorded run); the others start at the
  // walkable cell nearest the room's centre
  const hintRoom = roomOfFireCell(C, hintCell);
  C.rooms.forEach((r, ri) => {
    let cell = hintCell;
    let at = hint as number[];
    if (r.label !== hintRoom) {
      let sx = 0;
      let sy = 0;
      for (const c of r.cells) {
        sx += c % C.w;
        sy += Math.floor(c / C.w);
      }
      const cx = sx / r.cells.length;
      const cy = sy / r.cells.length;
      let best = -1;
      let bd = Infinity;
      for (const c of r.cells) {
        const fc = C.navToFire[c];
        if (fc == null || fc < 0) continue;
        const d = (c % C.w - cx) ** 2 + (Math.floor(c / C.w) - cy) ** 2;
        if (d < bd) {
          bd = d;
          best = c;
        }
      }
      if (best < 0) return;
      cell = C.navToFire[best];
      at = [r2(((best % C.w) + 0.5) * CELL_SIZE_M), r2((Math.floor(best / C.w) + 0.5) * CELL_SIZE_M)];
    }
    const run = record(cell, model.preset, 1, at);
    save(`room-${ri}`, r.label, run);
    const crowds = crowdsAt(cell);
    writeFileSync(join(OUT, `crowds-room-${ri}.json`), JSON.stringify({ fireRoom: run.fireRoom, ...crowds }));
    log(`crowds-room-${ri}: ${crowds.lost.join(', ')}`);
  });

  // the twelve crowds at the Entrance Hall fire (same seeds as board-data.test.ts), each one replayable
  seeds.forEach((s, i) => save(`crowd-${i}`, `Crowd ${i + 1}`, record(hintCell, model.preset, s, hint)));

  // who's inside, at the same fire and seed as the recorded run
  for (const p of ['office', 'residential-night', 'attraction'] as PresetId[]) save(`preset-${p}`, p, record(hintCell, p, 1, hint));

  writeFileSync(join(OUT, 'index.json'), JSON.stringify(index, null, 1));
});
