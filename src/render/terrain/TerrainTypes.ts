import type { QNode } from '../../sim/planetGrid';

export type NeighborDepths = [number, number, number, number];

export interface TerrainLeaf {
    node: QNode;
    neighbors: NeighborDepths;
}

export function terrainTileKey({ face, depth, ix, iz }: QNode): string {
    return `${face}/${depth}/${ix}/${iz}`;
}
