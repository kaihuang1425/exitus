import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { decodeRuns, encodeRuns, runsAreCanonical } from './runs.ts';
import { parseBuildingModel, serializeBuildingModel } from './building.ts';
import { buildingArb } from './testing.ts';

describe('model properties', () => {
  // Property 6: Run-length encoding round trip (floorplan-import)
  it('run-length encoding round trips and is canonical', () => {
    fc.assert(
      fc.property(fc.uniqueArray(fc.integer({ min: 0, max: 5000 }), { maxLength: 400 }), (cells) => {
        const runs = encodeRuns(cells);
        expect(runsAreCanonical(runs)).toBe(true);
        expect(decodeRuns(runs)).toEqual([...cells].sort((a, b) => a - b));
      }),
    );
  });

  // Property 1: Model serialisation round trip (floorplan-import)
  it('building model serialisation round trips', () => {
    fc.assert(
      fc.property(buildingArb, (m) => {
        const parsed = parseBuildingModel(JSON.parse(serializeBuildingModel(m)));
        expect(parsed).toEqual(m);
      }),
      { numRuns: 100 },
    );
  });
});
