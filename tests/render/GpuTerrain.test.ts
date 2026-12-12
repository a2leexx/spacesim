import { describe, expect, it } from 'vitest';
import { TerrainSlots, terrainAnchor } from '../../src/render/terrain/GpuTerrain';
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
        expect(slots.ensure([a, b])).toBe(true);
        const first = slots.slotOf(a);
        const second = slots.slotOf(b);
        expect(first).not.toBe(second);
        // Releasing b frees its slot; ensure can then place c in it while a stays put.
        slots.release([`${b.face}/${b.depth}/${b.ix}/${b.iz}`]);
        expect(slots.ensure([a, c])).toBe(true);
        expect(slots.slotOf(a)).toBe(first);
        expect(slots.slotOf(c)).toBe(second);
        // A third distinct node does not fit the two-slot atlas.
        expect(slots.ensure([a, b, c])).toBe(false);
    });
});
