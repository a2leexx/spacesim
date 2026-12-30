import { describe, expect, it } from 'vitest';
import { buildFoamPatternData } from '../../src/render/terrain/oceanFoamTexture';

describe('oceanFoamTexture', () => {
    it('builds a deterministic periodic foam web with seamless wrap edges', () => {
        const size = 128;
        const a = buildFoamPatternData(size, 8);
        const b = buildFoamPatternData(size, 8);
        expect(a).toHaveLength(size * size * 4);
        expect(a).toEqual(b);

        const col = (x: number, y: number) => a[(y * size + x) * 4];
        let innerDiff = 0;
        let seamDiff = 0;
        for (let y = 0; y < size; y++) {
            innerDiff += Math.abs(col(60, y) - col(61, y));
            seamDiff += Math.abs(col(size - 1, y) - col(0, y));
        }
        innerDiff /= size;
        seamDiff /= size;
        // Across the tile boundary neighbor columns differ no more than typical neighbors.
        expect(seamDiff).toBeLessThan(innerDiff + 5);

        const mean =
            Array.from(a)
                .filter((_, i) => i % 4 === 0)
                .reduce((s, v) => s + v, 0) /
            (size * size);
        expect(mean).toBeGreaterThan(20);
        expect(mean).toBeLessThan(200);
    });
});
