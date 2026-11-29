import fc from 'fast-check';
import type { Layout } from './layout.ts';
import { buildFromLayout } from './layout.ts';
import type { BuildingModel, PresetId } from './building.ts';

/**
 * Generates small valid buildings: a corridor across the middle, rooms above and below it,
 * each room with a 1 m door to the corridor, and 1–3 exits. Every room reaches an exit.
 */
export const layoutArb: fc.Arbitrary<Layout> = fc
  .record({
    W: fc.integer({ min: 8, max: 20 }),
    roomDepthTop: fc.integer({ min: 3, max: 5 }),
    roomDepthBottom: fc.integer({ min: 3, max: 5 }),
    splitsTop: fc.uniqueArray(fc.integer({ min: 3, max: 17 }), { maxLength: 3 }),
    splitsBottom: fc.uniqueArray(fc.integer({ min: 3, max: 17 }), { maxLength: 3 }),
    occTop: fc.array(fc.integer({ min: 0, max: 10 }), { minLength: 4, maxLength: 4 }),
    occBottom: fc.array(fc.integer({ min: 0, max: 10 }), { minLength: 4, maxLength: 4 }),
    exitMask: fc.integer({ min: 1, max: 7 }),
    mainPick: fc.integer({ min: 0, max: 2 }),
    preset: fc.constantFrom<PresetId>('office', 'residential-night', 'attraction'),
    closedDoors: fc.array(fc.boolean(), { minLength: 8, maxLength: 8 }),
  })
  .map((g) => {
    const W = g.W;
    const cy = g.roomDepthTop; // top wall of corridor
    const cb = cy + 2; // bottom wall of corridor
    const H = cb + g.roomDepthBottom;
    const walls: Layout['walls'] = [
      { a: [0, cy], b: [W, cy] },
      { a: [0, cb], b: [W, cb] },
    ];
    const doors: Layout['doors'] = [];
    const labels: Layout['labels'] = [];
    const makeRow = (splits: number[], top: boolean, occ: number[], doorOffset: number) => {
      const xs = [0, ...splits.filter((s) => s < W - 2).sort((a, b) => a - b), W];
      const uniq = xs.filter((x, i) => i === 0 || x - xs[i - 1] >= 3);
      if (uniq[uniq.length - 1] !== W) uniq[uniq.length - 1] = W;
      for (let i = 0; i < uniq.length - 1; i++) {
        const x0 = uniq[i];
        const x1 = uniq[i + 1];
        if (i > 0) walls.push(top ? { a: [x0, 0], b: [x0, cy] } : { a: [x0, cb], b: [x0, H] });
        const dx = x0 + 1;
        const wy = top ? cy : cb;
        doors.push({ a: [dx, wy], b: [dx + 1, wy], open: !(g.closedDoors[(doorOffset + i) % 8] ?? false) });
        labels.push({ x: (x0 + x1) / 2, y: top ? cy / 2 : (cb + H) / 2, label: `${top ? 'T' : 'B'}${i}`, occupants: occ[i % occ.length] });
      }
    };
    makeRow(g.splitsTop, true, g.occTop, 0);
    makeRow(g.splitsBottom, false, g.occBottom, 4);
    const exitDefs: Layout['exits'] = [];
    if (g.exitMask & 1) exitDefs.push({ a: [0, cy + 0.25], b: [0, cb], name: 'West', isMain: false });
    if (g.exitMask & 2) exitDefs.push({ a: [W - 0.25, cy + 0.25], b: [W - 0.25, cb], name: 'East', isMain: false });
    if (g.exitMask & 4) exitDefs.push({ a: [1, 0], b: [2, 0], name: 'North', isMain: false });
    exitDefs[g.mainPick % exitDefs.length].isMain = true;
    return {
      name: 'Generated',
      preset: g.preset,
      widthM: W,
      heightM: H,
      fictional: true,
      walls,
      doors,
      exits: exitDefs,
      labels,
    } satisfies Layout;
  });

export const buildingArb: fc.Arbitrary<BuildingModel> = layoutArb.map(buildFromLayout);
