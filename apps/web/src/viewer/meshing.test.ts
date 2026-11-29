import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { greedyRects } from './meshing.ts';

describe('greedy wall meshing', () => {
  // cinematic-trailer Property 3 (TS twin): wall meshing is exact
  it('covers exactly the set cells with non-overlapping rectangles', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 30 }).chain((w) =>
          fc.integer({ min: 1, max: 30 }).chain((h) => fc.tuple(fc.constant(w), fc.constant(h), fc.array(fc.boolean(), { minLength: w * h, maxLength: w * h }))),
        ),
        ([w, h, cells]) => {
          const mask = Uint8Array.from(cells, (b) => (b ? 1 : 0));
          const cover = new Uint8Array(w * h);
          for (const r of greedyRects(mask, w, h)) {
            for (let y = r.y; y < r.y + r.h; y++)
              for (let x = r.x; x < r.x + r.w; x++) {
                expect(cover[y * w + x]).toBe(0);
                cover[y * w + x] = 1;
              }
          }
          expect(Array.from(cover)).toEqual(Array.from(mask));
        },
      ),
      { numRuns: 200 },
    );
  });
});
