import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { Ward } from '@exitus/model';
import { buildingArb } from '@exitus/model/testing';
import { compile } from './compiled.ts';
import { runToEnd } from './simulation.ts';
import {
  SALT_BUDGET,
  applyWards,
  chooseCandidates,
  decodeShare,
  encodeShare,
  searchWorst,
  validateWards,
  wardCost,
} from './haunt.ts';

const wardArb = (doorIds: string[], roomIds: string[]) =>
  fc.oneof(
    fc.record({ kind: fc.constant<'fireDoor'>('fireDoor'), ref: fc.constantFrom(...doorIds, 'nope') }),
    fc.record({ kind: fc.constant<'extinguisher'>('extinguisher'), ref: fc.constantFrom(...roomIds, 'nope') }),
    fc.record({ kind: fc.constant<'exitSign'>('exitSign'), x: fc.integer({ min: -100, max: 2500 }).map((v) => v / 100), y: fc.integer({ min: -100, max: 2500 }).map((v) => v / 100) }),
  ) as fc.Arbitrary<Ward>;

describe('haunt-mode properties', () => {
  // Property 1: Budget is never exceeded
  it('Property 1: accepted wards never exceed the salt budget', () => {
    fc.assert(
      fc.property(
        buildingArb.chain((m) =>
          fc.record({
            m: fc.constant(m),
            actions: fc.array(
              fc.oneof(
                fc.record({ op: fc.constant('add' as const), ward: wardArb(m.doors.map((d) => d.id), m.rooms.map((r) => r.id)) }),
                fc.record({ op: fc.constant('remove' as const), index: fc.nat() }),
              ),
              { maxLength: 30 },
            ),
          }),
        ),
        ({ m, actions }) => {
          const C = compile(m);
          let wards: Ward[] = [];
          for (const a of actions) {
            if (a.op === 'remove') {
              if (wards.length) wards = wards.filter((_, i) => i !== a.index % wards.length);
              continue;
            }
            const next = [...wards, a.ward];
            // the UI only accepts a placement when validation passes
            if (validateWards(m, next, C).length === 0) wards = next;
          }
          expect(wardCost(wards)).toBeLessThanOrEqual(SALT_BUDGET);
          expect(validateWards(m, wards, C)).toEqual([]);
        },
      ),
      { numRuns: 100 },
    );
  });

  // Property 2: The reported worst case is the maximum
  it('Property 2: the worst case is the maximum over candidates', () => {
    fc.assert(
      fc.property(buildingArb, (m) => {
        const ranked = searchWorst(m, m.preset, {}, [7]);
        if (ranked.length === 0) return;
        const C = compile(m);
        let max = -1;
        for (const r of ranked) {
          const g = runToEnd(m, { ignitionCell: r.cell, preset: m.preset, seed: 7 }, { compiled: C }).ghosts.length;
          expect(g).toBe(r.meanGhosts);
          max = Math.max(max, g);
        }
        expect(ranked[0].meanGhosts).toBe(max);
      }),
      { numRuns: 3 },
    );
  });

  // Property 3: Candidate choice is deterministic and valid
  it('Property 3: candidates are deterministic, distinct, walkable and at most 24', () => {
    fc.assert(
      fc.property(buildingArb, (m) => {
        const C = compile(m);
        const a = chooseCandidates(m, 24, C);
        const b = chooseCandidates(m, 24, compile(m));
        expect(b).toEqual(a);
        expect(a.length).toBeLessThanOrEqual(24);
        expect(new Set(a).size).toBe(a.length);
        for (const f of a) {
          expect(C.fireFlammable[f]).toBe(1);
          expect(C.fireRoom[f]).toBeGreaterThanOrEqual(0);
        }
      }),
      { numRuns: 100 },
    );
  });

  // Property 4: Share links round trip
  it('Property 4: share links round trip', () => {
    fc.assert(
      fc.property(
        fc.record({
          planId: fc.string({ minLength: 1, maxLength: 20 }),
          simVersion: fc.string({ maxLength: 10 }),
          wards: fc.array(wardArb(['d0', 'd1'], ['r0', 'r1']), { maxLength: 20 }),
          score: fc.option(fc.integer({ min: -50, max: 50 }), { nil: undefined }),
        }),
        (s) => {
          const decoded = decodeShare(encodeShare(s));
          expect(decoded).not.toBeNull();
          expect(decoded!.planId).toBe(s.planId);
          expect(decoded!.simVersion).toBe(s.simVersion);
          expect(decoded!.wards).toEqual(s.wards);
          expect(decoded!.score).toBe(s.score);
        },
      ),
      { numRuns: 200 },
    );
  });

  // Property 5: No wards, no change
  it('Property 5: an empty ward list changes nothing', () => {
    fc.assert(
      fc.property(buildingArb, (m) => {
        const { model, overrides } = applyWards(m, []);
        expect(model).toEqual(m);
        expect(overrides).toEqual({});
      }),
      { numRuns: 100 },
    );
  });
});
