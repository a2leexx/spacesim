import { describe, expect, it } from 'vitest';
import { TERRAIN_FIELD_GLSL } from '../../src/render/terrain/GpuTerrainField';

describe('GpuTerrainField', () => {
    it('uses the far Z corner hashes for all four Perlin gradients', () => {
        expect(TERRAIN_FIELD_GLSL).toContain('grad(permAt(row, AA + 1), f - vec3(0, 0, 1))');
        expect(TERRAIN_FIELD_GLSL).toContain('grad(permAt(row, BA + 1), f - vec3(1, 0, 1))');
        expect(TERRAIN_FIELD_GLSL).toContain('grad(permAt(row, AB + 1), f - vec3(0, 1, 1))');
        expect(TERRAIN_FIELD_GLSL).toContain('grad(permAt(row, BB + 1), f - vec3(1, 1, 1))');
    });
});
