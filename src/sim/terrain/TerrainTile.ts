import type { Body } from '../body';
import { cubeToSphere, LEAF_GRID, type QNode } from '../planetGrid';
import { scale } from '../vec3';
import { surfaceHeight } from './TerrainField';

export interface TerrainTileKey {
    bodyId: string;
    face: number;
    depth: number;
    ix: number;
    iz: number;
}

export interface TerrainTile {
    key: TerrainTileKey;
    heights: Float32Array;
    border: number;
}

export function terrainTileId(key: TerrainTileKey): string {
    return `${key.bodyId}/${key.face}/${key.depth}/${key.ix}/${key.iz}`;
}

export function createTerrainTile(body: Body, node: QNode, border = 0): TerrainTile {
    const grid = LEAF_GRID;
    const stride = grid + 1 + 2 * border;
    const scaleAtDepth = 2 ** node.depth;
    const heights = new Float32Array(stride * stride);
    for (let j = -border; j <= grid + border; j++) {
        for (let i = -border; i <= grid + border; i++) {
            const u = (node.ix + i / grid) / scaleAtDepth;
            const v = (node.iz + j / grid) / scaleAtDepth;
            const direction = cubeToSphere(node.face, u, v);
            heights[(j + border) * stride + i + border] = surfaceHeight(
                body,
                scale(direction, body.radius)
            );
        }
    }
    return {
        key: { bodyId: body.id, ...node },
        heights,
        border,
    };
}
