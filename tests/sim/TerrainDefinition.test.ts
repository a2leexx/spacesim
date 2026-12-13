import { describe, expect, it } from 'vitest';
import { PERMUTATION_ROW_SEEDS, TERRAIN_DEFINITION } from '../../src/sim/terrain/TerrainDefinition';
import { TERRAIN_FIELD_GLSL } from '../../src/render/terrain/GpuTerrainField';

describe('TerrainDefinition', () => {
    it('lays out every CPU octave in the same order on GPU', () => {
        const d = TERRAIN_DEFINITION;
        expect(PERMUTATION_ROW_SEEDS).toEqual([
            ...Array.from({ length: 3 }, (_, i) => i * d.octaveSeedStep),
            ...[11, 23, 37].flatMap((base) =>
                Array.from({ length: 3 }, (_, i) => base + i * d.octaveSeedStep)
            ),
            ...Array.from({ length: 4 }, (_, i) => 1009 + i * d.octaveSeedStep),
            ...Array.from({ length: 5 }, (_, i) => 2017 + i * d.octaveSeedStep),
            ...Array.from({ length: 4 }, (_, i) => 3019 + i * d.octaveSeedStep),
        ]);
        expect(PERMUTATION_ROW_SEEDS).toHaveLength(25);
    });

    it('injects shared amplitudes, frequencies and pad radius into GLSL', () => {
        expect(TERRAIN_FIELD_GLSL).toContain('const float PLAIN_AMP = 150.0');
        expect(TERRAIN_FIELD_GLSL).toContain('const float MOUNTAIN_AMP = 6000.0');
        expect(TERRAIN_FIELD_GLSL).toContain('const float PAD_RADIUS = 500.0');
        expect(TERRAIN_FIELD_GLSL).toContain(
            `const float TERRAIN_FREQ = ${TERRAIN_DEFINITION.terrainFrequency}`
        );
    });
});
