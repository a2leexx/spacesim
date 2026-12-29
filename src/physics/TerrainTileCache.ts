import type { Body } from '../sim/body';
import type { QNode } from '../sim/planetGrid';
import { createTerrainTile, terrainTileId, type TerrainTile } from '../sim/terrain/TerrainTile';

export class TerrainTileCache {
    private bodyId: string | undefined;
    private tiles = new Map<string, TerrainTile>();

    get(body: Body, node: QNode): TerrainTile {
        if (this.bodyId !== body.id) this.clear();
        this.bodyId = body.id;
        const id = terrainTileId({ bodyId: body.id, ...node });
        let tile = this.tiles.get(id);
        if (!tile) {
            tile = createTerrainTile(body, node);
        } else {
            // Refresh insertion order so pruneToLimit drops the oldest tiles first.
            this.tiles.delete(id);
        }
        this.tiles.set(id, tile);
        return tile;
    }

    retain(body: Body, nodes: readonly QNode[]): void {
        if (this.bodyId !== body.id) this.clear();
        this.bodyId = body.id;
        const retained = new Set(nodes.map((node) => terrainTileId({ bodyId: body.id, ...node })));
        for (const id of this.tiles.keys()) {
            if (!retained.has(id)) this.tiles.delete(id);
        }
    }

    // Keep recently used tiles beyond the current active set so oscillating leaves
    // do not re-run CPU height noise generation on every return.
    pruneToLimit(body: Body, keepNodes: readonly QNode[], maxEntries: number): void {
        if (this.bodyId !== body.id) this.clear();
        this.bodyId = body.id;
        if (this.tiles.size <= maxEntries) return;
        const protectedIds = new Set(
            keepNodes.map((n) => terrainTileId({ bodyId: body.id, ...n }))
        );
        for (const id of this.tiles.keys()) {
            if (this.tiles.size <= maxEntries) break;
            if (protectedIds.has(id)) continue;
            this.tiles.delete(id);
        }
    }

    clear(): void {
        this.tiles.clear();
        this.bodyId = undefined;
    }
}
