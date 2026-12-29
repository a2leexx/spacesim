import { describe, expect, it } from 'vitest';
import { TerrainTileCache } from '../../src/physics/TerrainTileCache';
import type { Body } from '../../src/sim/body';
import type { QNode } from '../../src/sim/planetGrid';

const body = { id: '1a', radius: 6.371e5 } as Body;
const other = { ...body, id: '2a' };
const a: QNode = { face: 0, depth: 0, ix: 0, iz: 0 };
const b: QNode = { face: 1, depth: 0, ix: 0, iz: 0 };

describe('TerrainTileCache', () => {
    it('reuses retained tiles and releases tiles that left the active set', () => {
        const cache = new TerrainTileCache();
        const first = cache.get(body, a);
        expect(cache.get(body, a)).toBe(first);
        cache.retain(body, [a]);
        expect(cache.get(body, a)).toBe(first);

        const second = cache.get(body, b);
        cache.retain(body, [b]);
        expect(cache.get(body, b)).toBe(second);
        expect(cache.get(body, a)).not.toBe(first);
    });

    it('does not reuse heights across bodies', () => {
        const cache = new TerrainTileCache();
        const first = cache.get(body, a);
        expect(cache.get(other, a)).not.toBe(first);
        expect(cache.get(other, a).key.bodyId).toBe('2a');
    });

    it('pruneToLimit retains active tiles and keeps non-oldest tiles within limit', () => {
        const cache = new TerrainTileCache();
        const extra1: QNode = { face: 2, depth: 0, ix: 0, iz: 0 };
        const extra2: QNode = { face: 3, depth: 0, ix: 0, iz: 0 };
        const firstA = cache.get(body, a);
        const firstExtra = cache.get(body, extra1);
        const firstExtra2 = cache.get(body, extra2);
        cache.pruneToLimit(body, [a], 2);
        expect(cache.get(body, a)).toBe(firstA);
        expect(cache.get(body, extra1)).not.toBe(firstExtra);
        expect(cache.get(body, extra2)).toBe(firstExtra2);
    });
});
