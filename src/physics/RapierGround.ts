import RAPIER from '@dimforge/rapier3d-compat';
import type { Body } from '../sim/body';
import {
    cubeToSphere,
    leafKey,
    LEAF_GRID,
    MAX_DEPTH,
    nodeDir,
    SPLIT_K,
    type QNode,
} from '../sim/planetGrid';
import { QuadtreeState } from '../sim/quadtreeState';
import { norm, scale, v3, type Vec3 } from '../sim/vec3';
import { surfaceHeight } from '../sim/terrain/TerrainField';
import { TerrainTileCache } from './TerrainTileCache';

export interface GroundLeaf {
    body: RAPIER.RigidBody;
    anchor: Vec3;
}

export function heightAt(body: Body, x: number, z: number): number {
    return surfaceHeight(body, scale(norm(v3(x, body.radius, z)), body.radius));
}

export class RapierGround {
    private groundLeaves = new Map<string, GroundLeaf>();
    private groundBodyId: string | undefined;
    private heights = new TerrainTileCache();
    private tree = new QuadtreeState(MAX_DEPTH, SPLIT_K);

    constructor(private world: RAPIER.World) {}

    rebuild(body: Body, shipLocal: Vec3, origin: Vec3): void {
        if (body.id !== this.groundBodyId) {
            this.clear();
            this.groundBodyId = body.id;
        }
        const leaves = this.tree.update(shipLocal, body.radius).leaves;
        let maxDepth = 0;
        for (const leaf of leaves) maxDepth = Math.max(maxDepth, leaf.depth);
        const deepest = leaves.filter((leaf) => leaf.depth === maxDepth);
        const desired = new Set<string>();
        for (const leaf of deepest) {
            const key = leafKey(leaf);
            desired.add(key);
            if (!this.groundLeaves.has(key)) this.createLeaf(body, leaf, key, origin);
        }
        for (const key of [...this.groundLeaves.keys()]) {
            if (!desired.has(key)) this.removeLeaf(key);
        }
        this.heights.retain(body, deepest);
    }

    setNextOrigin(origin: Vec3): void {
        for (const leaf of this.groundLeaves.values()) {
            leaf.body.setNextKinematicTranslation({
                x: leaf.anchor.x - origin.x,
                y: leaf.anchor.y - origin.y,
                z: leaf.anchor.z - origin.z,
            });
        }
    }

    setOrigin(origin: Vec3): void {
        for (const leaf of this.groundLeaves.values()) {
            leaf.body.setTranslation(
                {
                    x: leaf.anchor.x - origin.x,
                    y: leaf.anchor.y - origin.y,
                    z: leaf.anchor.z - origin.z,
                },
                true
            );
        }
    }

    center(fallback: Vec3): Vec3 {
        if (this.groundLeaves.size === 0) return fallback;
        let x = 0;
        let y = 0;
        let z = 0;
        for (const leaf of this.groundLeaves.values()) {
            x += leaf.anchor.x;
            y += leaf.anchor.y;
            z += leaf.anchor.z;
        }
        const count = this.groundLeaves.size;
        return v3(x / count, y / count, z / count);
    }

    clear(): void {
        for (const key of [...this.groundLeaves.keys()]) this.removeLeaf(key);
        this.heights.clear();
        this.tree = new QuadtreeState(MAX_DEPTH, SPLIT_K);
        this.groundBodyId = undefined;
    }

    private createLeaf(body: Body, leaf: QNode, key: string, origin: Vec3): void {
        const anchor = scale(nodeDir(leaf), body.radius);
        const heights = this.heights.get(body, leaf).heights;
        const n = LEAF_GRID;
        const verts = new Float32Array((n + 1) * (n + 1) * 3);
        const s = 2 ** leaf.depth;
        for (let j = 0; j <= n; j++) {
            for (let i = 0; i <= n; i++) {
                const u = (leaf.ix + i / n) / s;
                const v = (leaf.iz + j / n) / s;
                const direction = cubeToSphere(leaf.face, u, v);
                const radius = body.radius + heights[j * (n + 1) + i];
                const k = (j * (n + 1) + i) * 3;
                verts[k] = direction.x * radius - anchor.x;
                verts[k + 1] = direction.y * radius - anchor.y;
                verts[k + 2] = direction.z * radius - anchor.z;
            }
        }
        const leafBody = this.world.createRigidBody(
            RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(
                anchor.x - origin.x,
                anchor.y - origin.y,
                anchor.z - origin.z
            )
        );
        const desc = RAPIER.ColliderDesc.trimesh(verts, gridIndices(n))
            .setFriction(0.8)
            .setRestitution(0);
        this.world.createCollider(desc, leafBody);
        this.groundLeaves.set(key, { body: leafBody, anchor });
    }

    private removeLeaf(key: string): void {
        const leaf = this.groundLeaves.get(key);
        if (!leaf) return;
        this.world.removeRigidBody(leaf.body);
        this.groundLeaves.delete(key);
    }
}

function gridIndices(n: number): Uint32Array {
    const indices = new Uint32Array(n * n * 6);
    let k = 0;
    for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
            const a = j * (n + 1) + i;
            const b = a + 1;
            const c = a + n + 1;
            const d = c + 1;
            indices[k++] = a;
            indices[k++] = b;
            indices[k++] = c;
            indices[k++] = b;
            indices[k++] = d;
            indices[k++] = c;
        }
    }
    return indices;
}
