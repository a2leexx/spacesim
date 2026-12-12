import { describe, expect, it } from 'vitest';
import type { Body } from '../../src/sim/body';
import { cubeToSphere, LEAF_GRID, type QNode } from '../../src/sim/planetGrid';
import { createTerrainTile, terrainTileId } from '../../src/sim/terrain/TerrainTile';
import { surfaceHeight } from '../../src/sim/terrain/TerrainField';
import { scale } from '../../src/sim/vec3';

const body = { id: '1a', radius: 6.371e5 } as Body;
const node: QNode = { face: 2, depth: 2, ix: 1, iz: 2 };

describe('TerrainTile', () => {
    it('samples the authoritative field at every interior vertex', () => {
        const tile = createTerrainTile(body, node);
        expect(tile.heights).toHaveLength((LEAF_GRID + 1) ** 2);
        const i = 7;
        const j = 11;
        const size = 2 ** node.depth;
        const direction = cubeToSphere(
            node.face,
            (node.ix + i / LEAF_GRID) / size,
            (node.iz + j / LEAF_GRID) / size
        );
        expect(tile.heights[j * (LEAF_GRID + 1) + i]).toBeCloseTo(
            surfaceHeight(body, scale(direction, body.radius)),
            4
        );
        expect(terrainTileId(tile.key)).toBe('1a/2/2/1/2');
    });

    it('is deterministic and includes a one-sample border on request', () => {
        const first = createTerrainTile(body, node, 1);
        const second = createTerrainTile(body, node, 1);
        expect(first.heights).toHaveLength((LEAF_GRID + 3) ** 2);
        expect(first.heights).toEqual(second.heights);
        expect(first.border).toBe(1);
    });
});
