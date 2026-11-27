import { describe, it, expect } from 'vitest';
import { maxWarp, clampWarp, WARP_STEPS } from '../../src/sim/timewarp';

describe('maxWarp', () => {
    it('is ~1 at the surface', () => {
        expect(maxWarp(0, false)).toBe(1);
    });

    it('is limited near the ground (<=5 at 1 km)', () => {
        expect(maxWarp(1000, false)).toBeLessThanOrEqual(5);
    });

    it('allows high warp far out (>=1000 at 1e7 m)', () => {
        expect(maxWarp(1e7, false)).toBeGreaterThanOrEqual(1000);
    });

    it('is 1 under thrust regardless of altitude', () => {
        expect(maxWarp(0, true)).toBe(1);
        expect(maxWarp(1e9, true)).toBe(1);
    });

    it('increases monotonically with altitude', () => {
        const alts = [0, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8];
        const warps = alts.map((a) => maxWarp(a, false));
        for (let i = 1; i < warps.length; i++) {
            expect(warps[i]).toBeGreaterThanOrEqual(warps[i - 1]);
        }
    });
});

describe('clampWarp', () => {
    it('snaps to the largest allowed step under the cap', () => {
        expect(clampWarp(10000, 0, false)).toBe(1);
        expect(clampWarp(10000, 1e4, false)).toBe(50);
        expect(clampWarp(10000, 1e8, false)).toBe(10000);
        expect(clampWarp(10000, 1e8, true)).toBe(1);
    });

    it('WARP_STEPS is ascending and starts at 1', () => {
        expect(WARP_STEPS[0]).toBe(1);
        for (let i = 1; i < WARP_STEPS.length; i++) {
            expect(WARP_STEPS[i]).toBeGreaterThan(WARP_STEPS[i - 1]);
        }
    });
});
