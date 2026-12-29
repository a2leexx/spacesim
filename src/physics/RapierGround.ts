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

const COLLIDER_BUILD_BUDGET = 1;
const HEIGHT_CACHE_LIMIT = 512;

export interface GroundLeaf {
    body: RAPIER.RigidBody;
    collider: RAPIER.Collider;
    anchor: Vec3;
    node: QNode;
    enabled: boolean;
}

export function heightAt(body: Body, x: number, z: number): number {
    return surfaceHeight(body, scale(norm(v3(x, body.radius, z)), body.radius));
}

// Strict interior overlap on the same cube face; touching along a shared tile
// edge does not overlap.
export function overlapQNodes(a: QNode, b: QNode): boolean {
    if (a.face !== b.face) return false;
    const depth = Math.max(a.depth, b.depth);
    const sa = 2 ** (depth - a.depth);
    const sb = 2 ** (depth - b.depth);
    const ax0 = a.ix * sa;
    const ax1 = ax0 + sa;
    const az0 = a.iz * sa;
    const az1 = az0 + sa;
    const bx0 = b.ix * sb;
    const bx1 = bx0 + sb;
    const bz0 = b.iz * sb;
    const bz1 = bz0 + sb;
    return ax0 < bx1 && bx0 < ax1 && az0 < bz1 && bz0 < az1;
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
        const targetByKey = new Map<string, QNode>();
        for (const leaf of deepest) targetByKey.set(leafKey(leaf), leaf);

        // Cold start: build the full initial patch synchronously so a spawning or
        // newly reseeded ship always stands on complete colliders.
        if (this.groundLeaves.size === 0) {
            for (const leaf of deepest) this.createLeaf(body, leaf, leafKey(leaf), origin, true);
            this.heights.pruneToLimit(body, deepest, HEIGHT_CACHE_LIMIT);
            return;
        }

        // Drop disabled staged colliders that are no longer in the target set.
        for (const [key, entry] of [...this.groundLeaves]) {
            if (!entry.enabled && !targetByKey.has(key)) this.removeLeaf(key);
        }

        // Union target leaves that share any overlapping enabled collider, so a
        // whole replacement group swaps atomically once every member is staged.
        const parent = new Map<string, string>();
        const find = (k: string): string => {
            let r = k;
            while (parent.get(r) !== r) r = parent.get(r)!;
            return r;
        };
        for (const key of targetByKey.keys()) parent.set(key, key);

        const staleEnabled: string[] = [];
        for (const [key, entry] of this.groundLeaves) {
            if (!entry.enabled) continue;
            const overlapKeys: string[] = [];
            for (const [tKey, tNode] of targetByKey) {
                if (overlapQNodes(entry.node, tNode)) overlapKeys.push(tKey);
            }
            if (overlapKeys.length === 0) {
                staleEnabled.push(key);
                continue;
            }
            for (let i = 1; i < overlapKeys.length; i++) {
                const a = find(overlapKeys[0]);
                const b = find(overlapKeys[i]);
                if (a !== b) parent.set(a, b);
            }
        }
        for (const key of staleEnabled) this.removeLeaf(key);

        // Create at most COLLIDER_BUILD_BUDGET missing target colliders per frame,
        // disabled until their whole swap group is staged. Nearest to ship first.
        let created = 0;
        const missing = [...targetByKey.values()]
            .filter((node) => !this.groundLeaves.has(leafKey(node)))
            .map((node) => {
                const p = scale(nodeDir(node), body.radius);
                const d =
                    (p.x - shipLocal.x) ** 2 + (p.y - shipLocal.y) ** 2 + (p.z - shipLocal.z) ** 2;
                return { node, d };
            })
            .sort((a, b) => a.d - b.d);
        for (const { node } of missing) {
            if (created >= COLLIDER_BUILD_BUDGET) break;
            this.createLeaf(body, node, leafKey(node), origin, false);
            created++;
        }

        // Group target keys by union root; activate ready groups atomically.
        const groups = new Map<string, string[]>();
        for (const key of targetByKey.keys()) {
            const r = find(key);
            const list = groups.get(r) ?? [];
            list.push(key);
            groups.set(r, list);
        }
        for (const keys of groups.values()) {
            const hasDisabled = keys.some((k) => this.groundLeaves.get(k)?.enabled === false);
            if (!hasDisabled) continue;
            const ready = keys.every((k) => {
                const e = this.groundLeaves.get(k);
                return e !== undefined;
            });
            if (!ready) continue;

            const toRemove = new Set<string>();
            for (const [key, entry] of this.groundLeaves) {
                if (!entry.enabled) continue;
                for (const k of keys) {
                    const tNode = targetByKey.get(k)!;
                    if (overlapQNodes(entry.node, tNode)) {
                        toRemove.add(key);
                        break;
                    }
                }
            }
            for (const key of toRemove) this.removeLeaf(key);
            for (const k of keys) {
                const e = this.groundLeaves.get(k);
                if (e && !e.enabled) {
                    e.collider.setEnabled(true);
                    e.enabled = true;
                }
            }
        }

        this.heights.pruneToLimit(body, deepest, HEIGHT_CACHE_LIMIT);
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
        let x = 0;
        let y = 0;
        let z = 0;
        let count = 0;
        for (const leaf of this.groundLeaves.values()) {
            if (!leaf.enabled) continue;
            x += leaf.anchor.x;
            y += leaf.anchor.y;
            z += leaf.anchor.z;
            count++;
        }
        if (count === 0) return fallback;
        return v3(x / count, y / count, z / count);
    }

    clear(): void {
        for (const key of [...this.groundLeaves.keys()]) this.removeLeaf(key);
        this.heights.clear();
        this.tree = new QuadtreeState(MAX_DEPTH, SPLIT_K);
        this.groundBodyId = undefined;
    }

    private createLeaf(body: Body, leaf: QNode, key: string, origin: Vec3, enabled: boolean): void {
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
            .setRestitution(0)
            .setEnabled(enabled);
        const collider = this.world.createCollider(desc, leafBody);
        this.groundLeaves.set(key, { body: leafBody, collider, anchor, node: leaf, enabled });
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
