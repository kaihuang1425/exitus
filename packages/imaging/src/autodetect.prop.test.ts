import { describe, it } from 'vitest';
import fc from 'fast-check';
import { layoutArb } from '@exitus/model/testing';
import { buildFromLayout } from '@exitus/model';
import { detectWalls } from './morph.ts';
import { autoDetect } from './autodetect.ts';
import { rasterise, type EditorState } from './importer.ts';
import { drawLayout, type DrawingOptions } from './drawing.ts';

/** Spec: .kiro/specs/universal-import (Properties 1–4). */

const drawingArb = fc.record({
  pxPerM: fc.constantFrom(24, 28, 32, 36, 40, 44, 48),
  margin: fc.integer({ min: 0, max: 60 }),
  frame: fc.boolean(),
  windows: fc.boolean(),
  text: fc.boolean(),
});

function detectFrom(layout: Parameters<typeof buildFromLayout>[0], d: DrawingOptions) {
  const { grey, w, h } = drawLayout(layout, d);
  const walls = detectWalls(grey, w, h);
  const auto = autoDetect(walls.mask, w, h, walls.stroke, layout.preset, { raw: walls.raw });
  if (!auto) throw new Error('no building outline found');
  const state: EditorState = { imgW: w, imgH: h, wall: auto.wall, doors: auto.doors, exits: auto.exits, rooms: auto.rooms, scale: auto.scale };
  return { auto, raster: rasterise(state, 'Detected', layout.preset) };
}

const fail = (msg: string, extra: Record<string, unknown>) => {
  throw new Error(`${msg} ${JSON.stringify(extra)}`);
};

describe('universal-import properties', () => {
  // Property 1: any plan becomes a building that can be simulated, with nothing marked by hand
  it('Property 1: every generated drawing becomes a valid, simulatable building', () => {
    fc.assert(
      fc.property(layoutArb, drawingArb, (layout, d) => {
        const { raster } = detectFrom(layout, d);
        const blocking = raster.errors.filter((e) => !e.warning);
        if (!raster.model || blocking.length) fail('not simulatable', { d, errors: raster.errors.map((e) => e.code) });
      }),
      { numRuns: 60 },
    );
  });

  // Property 2: it finds what was drawn: every exit, every interior door and every named room
  it('Property 2: exits, doors and rooms found match the drawing', () => {
    fc.assert(
      fc.property(layoutArb, drawingArb, (layout, d) => {
        const { auto } = detectFrom(layout, d);
        const want = { exits: layout.exits.length, doors: layout.doors.length, rooms: layout.labels.length };
        const got = { exits: auto.exits.length, doors: auto.doors.length, rooms: auto.rooms.length };
        if (got.exits !== want.exits || got.doors !== want.doors || got.rooms !== want.rooms) fail('counts differ', { want, got, d });
        if (auto.exits.filter((e) => e.isMain).length !== 1) fail('main entrance count', { d });
      }),
      { numRuns: 60 },
    );
  });

  // Property 3: the scale read from the doorways is within 15% of the truth
  it('Property 3: estimated scale is within 15% of the drawing scale', () => {
    fc.assert(
      fc.property(layoutArb, drawingArb, (layout, d) => {
        const { auto } = detectFrom(layout, d);
        const err = auto.pxPerM / d.pxPerM - 1;
        if (Math.abs(err) > 0.15) fail('scale off', { est: auto.pxPerM, truth: d.pxPerM, scaleFrom: auto.scaleFrom });
      }),
      { numRuns: 60 },
    );
  });

  // Property 4: marks outside the building (a sheet frame, a title block) change nothing
  it('Property 4: a frame and title block around the drawing change nothing', () => {
    fc.assert(
      fc.property(layoutArb, drawingArb, (layout, d) => {
        const plain = detectFrom(layout, { ...d, frame: false, margin: Math.max(d.margin, 30) }).auto;
        const framed = detectFrom(layout, { ...d, frame: true, margin: Math.max(d.margin, 30) }).auto;
        const a = [plain.exits.length, plain.doors.length, plain.rooms.length];
        const b = [framed.exits.length, framed.doors.length, framed.rooms.length];
        if (a.join() !== b.join()) fail('frame changed the result', { plain: a, framed: b, d });
      }),
      { numRuns: 30 },
    );
  });
});
