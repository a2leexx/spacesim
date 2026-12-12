import { describe, expect, it } from 'vitest';
import type { QNode } from '../../src/sim/planetGrid';
import type { TerrainHeightAtlas } from '../../src/render/terrain/TerrainHeightAtlas';
import { TerrainTileScheduler } from '../../src/render/terrain/TerrainTileScheduler';
import { terrainTileKey, type TerrainLeaf } from '../../src/render/terrain/TerrainTypes';

class FakeAtlas {
    reserved = new Set<string>();
    bakeCalls: number[] = [];

    has(node: QNode): boolean {
        return this.reserved.has(terrainTileKey(node));
    }

    reserve(nodes: readonly QNode[]): boolean {
        for (const node of nodes) this.reserved.add(terrainTileKey(node));
        return true;
    }

    bake(nodes: readonly QNode[], budget: number): string[] {
        this.bakeCalls.push(Math.min(nodes.length, budget));
        return nodes.slice(0, budget).map(terrainTileKey);
    }

    keys(): Iterable<string> {
        return this.reserved;
    }

    release(keys: Iterable<string>): void {
        for (const key of keys) this.reserved.delete(key);
    }
}

const leaf = (node: QNode): TerrainLeaf => ({
    node,
    neighbors: [node.depth, node.depth, node.depth, node.depth],
});

describe('TerrainTileScheduler', () => {
    it('keeps the bake budget and shows a ready root for pending children', () => {
        const scheduler = new TerrainTileScheduler();
        const atlas = new FakeAtlas();
        const roots = Array.from({ length: 6 }, (_, face) => ({ face, depth: 0, ix: 0, iz: 0 }));
        const children = Array.from({ length: 30 }, (_, i) => ({
            face: i % 6,
            depth: 2,
            ix: Math.floor(i / 6) % 4,
            iz: Math.floor(i / 24),
        }));
        const unique = new Map(children.map((node) => [terrainTileKey(node), node]));
        const leaves = [...roots, ...unique.values()].map(leaf);

        const first = scheduler.schedule(leaves, atlas as unknown as TerrainHeightAtlas);
        expect(atlas.bakeCalls[0]).toBe(24);
        expect(first.some(({ node }) => node.depth === 0)).toBe(true);
        expect(first.length).toBeLessThan(leaves.length);
        expect(first.length).toBeGreaterThan(0);

        scheduler.schedule(leaves, atlas as unknown as TerrainHeightAtlas);
        const final = scheduler.schedule(leaves, atlas as unknown as TerrainHeightAtlas);
        expect(final).toHaveLength(leaves.length);
        expect(atlas.bakeCalls).toEqual([24, 12, 0]);
        expect(atlas.bakeCalls.every((count) => count <= 24)).toBe(true);
    });

    it('releases tiles that are no longer requested', () => {
        const scheduler = new TerrainTileScheduler();
        const atlas = new FakeAtlas();
        const root = { face: 0, depth: 0, ix: 0, iz: 0 };
        scheduler.schedule([leaf(root)], atlas as unknown as TerrainHeightAtlas);
        expect(atlas.reserved.size).toBe(1);
        scheduler.schedule([], atlas as unknown as TerrainHeightAtlas);
        expect(atlas.reserved.size).toBe(0);
    });
});
