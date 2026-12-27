import { describe, expect, it } from 'vitest';
import { maxStickTravel, stickOffsetToAxes } from '../../src/ui/touch';

describe('stick geometry from CSS size', () => {
    it('keeps knob travel inside the stick ring for the tuned 102px stick and scales with CSS width', () => {
        // 102px stick with 56px knob -> radius 51 minus knob half 28 = 23px travel.
        expect(maxStickTravel(102, 56)).toBe(23);
        expect(maxStickTravel(132, 56)).toBe(38);
        expect(maxStickTravel(40, 38)).toBeGreaterThanOrEqual(4);
    });

    it('normalizes axis input by the actual travel limit and clamps outside the ring', () => {
        const max = maxStickTravel(102, 56);
        const edge = stickOffsetToAxes(100, 0, max);
        expect(edge.x).toBeCloseTo(max);
        expect(edge.yaw).toBeCloseTo(1);
        expect(edge.pitch).toBeCloseTo(0);

        const up = stickOffsetToAxes(0, -max, max);
        expect(up.y).toBeCloseTo(-max);
        expect(up.pitch).toBeCloseTo(1);

        const half = stickOffsetToAxes(max / 2, 0, max);
        expect(half.yaw).toBeCloseTo(0.5);
    });
});
