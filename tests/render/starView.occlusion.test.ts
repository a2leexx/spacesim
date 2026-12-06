import { describe, it, expect } from 'vitest';
import {
    logDepthToViewDistance,
    viewDistanceToLogDepth,
    occlusionFraction,
    FULL_OCCLUSION,
} from '../../src/render/starView';

const FAR = 1e15;
const FC = (2 * Math.LN2) / Math.log(FAR + 1);

describe('log-depth encoding', () => {
    it('round-trips view distances through the logarithmic depth formula', () => {
        for (const w of [1, 10, 1e3, 1e6, 1e9, 1.4e13]) {
            const depth = viewDistanceToLogDepth(w, FC);
            expect(logDepthToViewDistance(depth, FC) / w).toBeCloseTo(1, 9);
        }
    });

    it('is monotonic: farther points encode larger depth', () => {
        const near = viewDistanceToLogDepth(1e3, FC);
        const far = viewDistanceToLogDepth(1e9, FC);
        expect(far).toBeGreaterThan(near);
    });
});

describe('occlusionFraction', () => {
    const starDistance = 1e9;

    it('is 0 with no samples (star fully visible)', () => {
        expect(occlusionFraction([], starDistance, FC)).toBe(0);
    });

    it('is 0 when every sample is behind the star', () => {
        const behind = viewDistanceToLogDepth(starDistance * 2, FC);
        expect(occlusionFraction([behind, behind, behind], starDistance, FC)).toBe(0);
    });

    it('is 1 when every sample is in front of the star (fully hidden)', () => {
        const front = viewDistanceToLogDepth(starDistance / 2, FC);
        expect(occlusionFraction([front, front, front], starDistance, FC)).toBe(1);
        expect(occlusionFraction([front, front, front], starDistance, FC)).toBeGreaterThanOrEqual(
            FULL_OCCLUSION
        );
    });

    it('reports the covered ratio for a partial limb overlap', () => {
        const front = viewDistanceToLogDepth(starDistance / 2, FC);
        const behind = viewDistanceToLogDepth(starDistance * 2, FC);
        expect(occlusionFraction([front, front, behind, behind], starDistance, FC)).toBe(0.5);
    });

    it('treats a sample at the star distance as not occluding', () => {
        const atStar = viewDistanceToLogDepth(starDistance, FC);
        expect(occlusionFraction([atStar], starDistance, FC)).toBe(0);
    });
});
