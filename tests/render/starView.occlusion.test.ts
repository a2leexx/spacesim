import { describe, it, expect } from 'vitest';
import {
    reversedDepthToViewDistance,
    viewDistanceToReversedDepth,
    occlusionFraction,
    FULL_OCCLUSION,
} from '../../src/render/starView';

const NEAR = 0.1;
const FAR = 1e15;

describe('reversed-depth encoding', () => {
    it('round-trips view distances through the reversed depth formula', () => {
        for (const w of [0.1, 1, 10, 1e3, 1e6, 1e9, 1.4e13]) {
            const depth = viewDistanceToReversedDepth(w, NEAR, FAR);
            expect(reversedDepthToViewDistance(depth, NEAR, FAR) / w).toBeCloseTo(1, 9);
        }
    });

    it('maps near plane to 1 and far plane to 0', () => {
        expect(viewDistanceToReversedDepth(NEAR, NEAR, FAR)).toBeCloseTo(1, 12);
        expect(viewDistanceToReversedDepth(FAR, NEAR, FAR)).toBeCloseTo(0, 12);
        expect(reversedDepthToViewDistance(1, NEAR, FAR)).toBeCloseTo(NEAR, 9);
        expect(reversedDepthToViewDistance(0, NEAR, FAR)).toBe(FAR);
    });

    it('is monotonic: closer points encode larger depth', () => {
        const nearDepth = viewDistanceToReversedDepth(1e3, NEAR, FAR);
        const farDepth = viewDistanceToReversedDepth(1e9, NEAR, FAR);
        expect(nearDepth).toBeGreaterThan(farDepth);
    });
});

describe('occlusionFraction', () => {
    const starDistance = 1e9;

    it('is 0 with no samples (star fully visible)', () => {
        expect(occlusionFraction([], starDistance, NEAR, FAR)).toBe(0);
    });

    it('is 0 when every sample is behind the star', () => {
        const behind = viewDistanceToReversedDepth(starDistance * 2, NEAR, FAR);
        expect(occlusionFraction([behind, behind, behind], starDistance, NEAR, FAR)).toBe(0);
    });

    it('is 1 when every sample is in front of the star (fully hidden)', () => {
        const front = viewDistanceToReversedDepth(starDistance / 2, NEAR, FAR);
        expect(occlusionFraction([front, front, front], starDistance, NEAR, FAR)).toBe(1);
        expect(
            occlusionFraction([front, front, front], starDistance, NEAR, FAR)
        ).toBeGreaterThanOrEqual(FULL_OCCLUSION);
    });

    it('reports the covered ratio for a partial limb overlap', () => {
        const front = viewDistanceToReversedDepth(starDistance / 2, NEAR, FAR);
        const behind = viewDistanceToReversedDepth(starDistance * 2, NEAR, FAR);
        expect(occlusionFraction([front, front, behind, behind], starDistance, NEAR, FAR)).toBe(
            0.5
        );
    });

    it('treats a sample at the star distance as not occluding', () => {
        const atStar = viewDistanceToReversedDepth(starDistance, NEAR, FAR);
        expect(occlusionFraction([atStar], starDistance, NEAR, FAR)).toBe(0);
    });
});
