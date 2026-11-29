import { describe, expect, it } from 'vitest';
import { TerrainSlots, terrainAnchor } from '../../src/render/gpuTerrain';
import type { QNode } from '../../src/render/planetQuadtree';

const a: QNode = { face: 2, depth: 1, ix: 0, iz: 0 };
const b: QNode = { ...a, ix: 1 };
const c: QNode = { ...a, iz: 1 };

describe('GPU terrain', () => {
    it('rebases a tile at a distant planet without losing local motion', () => {
        const tile = { ...a, depth: 0 };
        const planet = { x: 1e11, y: 0, z: 0 };
        const origin = { x: 1e11, y: 637004, z: 0 };
        expect(terrainAnchor(tile, 637000, planet, origin)).toEqual({ x: 0, y: -4, z: 0 });
        expect(terrainAnchor(tile, 637000, planet, { ...origin, y: 637004.125 }).y).toBe(-4.125);
    });

    it('reuses departing slots without moving retained tiles or partially applying overflow', () => {
        const slots = new TerrainSlots(2);
        expect(slots.sync([a, b])).toEqual([a, b]);
        const first = slots.slotOf(a);
        const second = slots.slotOf(b);
        expect(first).not.toBe(second);
        expect(slots.sync([b, c])).toEqual([c]);
        expect(slots.slotOf(b)).toBe(second);
        expect(slots.slotOf(c)).toBe(first);
        expect(slots.sync([a, b, c])).toBeNull();
        expect(slots.sync([b, c])).toEqual([]);
    });
});
