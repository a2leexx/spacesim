import { describe, expect, it } from 'vitest';
import { BIOME_GLSL } from '../../src/render/terrain/SurfaceColorShader';

describe('SurfaceColorShader', () => {
    it('uses one uniform ocean color regardless of depth', () => {
        expect(BIOME_GLSL).toContain('return uOceanColor;');
        expect(BIOME_GLSL).not.toContain('float depth');
    });
});
