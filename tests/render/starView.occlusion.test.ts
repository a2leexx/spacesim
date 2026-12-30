import { describe, it, expect } from 'vitest';
import {
    logDepthToViewDistance,
    reversedDepthToViewDistance,
    viewDistanceToLogDepth,
    viewDistanceToReversedDepth,
    occlusionFraction,
    FULL_OCCLUSION,
} from '../../src/render/starView';

const NEAR = 0.1;
const FAR = 1e15;
const FC = (2 * Math.LN2) / Math.log(FAR + 1);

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

describe('logarithmic depth fallback encoding', () => {
    it('round-trips view distances through the log depth formula', () => {
        for (const w of [0.1, 1, 10, 1e3, 1e6, 1e9, 1.4e13]) {
            const depth = viewDistanceToLogDepth(w, FC);
            expect(logDepthToViewDistance(depth, FC) / w).toBeCloseTo(1, 9);
        }
    });

    it('maps origin to 0 and far plane to 1', () => {
        expect(viewDistanceToLogDepth(0, FC)).toBe(0);
        expect(viewDistanceToLogDepth(NEAR, FC)).toBeGreaterThan(0);
        expect(viewDistanceToLogDepth(FAR, FC)).toBeCloseTo(1, 12);
        expect(logDepthToViewDistance(0, FC)).toBeCloseTo(0, 9);
        expect(logDepthToViewDistance(1, FC) / FAR).toBeCloseTo(1, 12);
    });

    it('is monotonic: closer points encode smaller depth', () => {
        expect(viewDistanceToLogDepth(1e3, FC)).toBeLessThan(viewDistanceToLogDepth(1e9, FC));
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

    it('supports the log-depth encoding when reversed is false', () => {
        const front = viewDistanceToLogDepth(starDistance / 2, FC);
        const behind = viewDistanceToLogDepth(starDistance * 2, FC);
        expect(
            occlusionFraction([front, front, behind, behind], starDistance, NEAR, FAR, false)
        ).toBe(0.5);
        expect(occlusionFraction([front, front, front], starDistance, NEAR, FAR, false)).toBe(1);
        expect(occlusionFraction([behind, behind], starDistance, NEAR, FAR, false)).toBe(0);
    });
});
