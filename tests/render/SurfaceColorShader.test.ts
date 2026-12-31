import { describe, expect, it } from 'vitest';
import {
    BIOME_GLSL,
    BIOME_PALETTE_GLSL,
    NEAR_HEIGHT_BLEND_MAX_ALT_M,
    NEAR_HEIGHT_BLEND_MIN_ALT_M,
    nearHeightBlendWeight,
} from '../../src/render/terrain/SurfaceColorShader';

describe('SurfaceColorShader', () => {
    it('uses one uniform ocean color regardless of depth', () => {
        expect(BIOME_GLSL).toContain('return uOceanColor;');
        expect(BIOME_GLSL).not.toContain('float depth');
        expect(BIOME_PALETTE_GLSL).toContain('if (oceanEnabled > 0.5 && hRel < 0.0)');
    });

    it('smoothly fades vertex-height weight between near and orbit windows', () => {
        expect(nearHeightBlendWeight(NEAR_HEIGHT_BLEND_MIN_ALT_M)).toBe(1);
        expect(nearHeightBlendWeight(NEAR_HEIGHT_BLEND_MIN_ALT_M - 100)).toBe(1);
        expect(nearHeightBlendWeight(NEAR_HEIGHT_BLEND_MAX_ALT_M)).toBe(0);
        expect(nearHeightBlendWeight(NEAR_HEIGHT_BLEND_MAX_ALT_M + 1000)).toBe(0);
        let prev = 1;
        for (let i = 0; i <= 20; i++) {
            const alt =
                NEAR_HEIGHT_BLEND_MIN_ALT_M +
                ((NEAR_HEIGHT_BLEND_MAX_ALT_M - NEAR_HEIGHT_BLEND_MIN_ALT_M) * i) / 20;
            const w = nearHeightBlendWeight(alt);
            expect(w).toBeGreaterThanOrEqual(0);
            expect(w).toBeLessThanOrEqual(1);
            expect(w).toBeLessThanOrEqual(prev);
            prev = w;
        }
    });
});
