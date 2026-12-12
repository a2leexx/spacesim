import type { QNode } from '../../sim/planetGrid';
import type { TerrainHeightAtlas } from './TerrainHeightAtlas';
import { terrainTileKey, type NeighborDepths, type TerrainLeaf } from './TerrainTypes';

export const BAKE_BUDGET_PER_FRAME = 24;

export class TerrainTileScheduler {
    private ready = new Set<string>();
    private neighborCache = new Map<string, NeighborDepths>();

    schedule(leaves: readonly TerrainLeaf[], atlas: TerrainHeightAtlas): TerrainLeaf[] {
        const toBake: QNode[] = [];
        for (const { node } of leaves) {
            const key = terrainTileKey(node);
            if (this.ready.has(key)) continue;
            if (!atlas.has(node) && !atlas.reserve([node])) continue;
            toBake.push(node);
        }
        toBake.sort((a, b) => a.depth - b.depth);
        const baked = atlas.bake(toBake, BAKE_BUDGET_PER_FRAME);
        if (baked === null) throw new Error('Terrain height atlas framebuffer is incomplete.');
        for (const key of baked) this.ready.add(key);

        const display: TerrainLeaf[] = [];
        const shown = new Set<string>();
        for (const { node: requested, neighbors } of leaves) {
            this.neighborCache.set(terrainTileKey(requested), neighbors);
            let node: QNode | null = requested;
            while (node) {
                const key = terrainTileKey(node);
                if (this.ready.has(key)) {
                    if (!shown.has(key)) {
                        const cached = this.neighborCache.get(key) ?? [
                            node.depth,
                            node.depth,
                            node.depth,
                            node.depth,
                        ];
                        display.push({ node, neighbors: cached });
                        shown.add(key);
                    }
                    break;
                }
                node = parentNode(node);
            }
        }

        const keepReady = new Set<string>();
        for (const leaf of leaves) {
            let node: QNode | null = leaf.node;
            while (node) {
                const key = terrainTileKey(node);
                if (this.ready.has(key)) {
                    keepReady.add(key);
                    break;
                }
                node = parentNode(node);
            }
        }
        const keepPending = new Set(toBake.map(terrainTileKey));
        const drop: string[] = [];
        for (const key of atlas.keys()) {
            if (!keepReady.has(key) && !keepPending.has(key)) drop.push(key);
        }
        atlas.release(drop);
        for (const key of drop) this.ready.delete(key);

        return display;
    }

    reset(): void {
        this.ready.clear();
        this.neighborCache.clear();
    }
}

function parentNode(node: QNode): QNode | null {
    if (node.depth === 0) return null;
    return { face: node.face, depth: node.depth - 1, ix: node.ix >> 1, iz: node.iz >> 1 };
}
