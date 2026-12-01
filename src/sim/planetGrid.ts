import { v3, add, sub, scale, norm, len, type Vec3 } from './vec3';

export interface QNode {
    face: number;
    depth: number;
    ix: number;
    iz: number;
}

export const MAX_DEPTH = 16;
export const SPLIT_K = 2.5;
// Terrain mesh resolution per leaf (quads per side). Shared by the renderer's
// GPU terrain and the physics trimesh so both use identical geometry.
export const LEAF_GRID = 16;

export const leafKey = (n: QNode): string => `${n.face}/${n.depth}/${n.ix}/${n.iz}`;

// Cube-sphere: face local (u,v) in [0,1]^2 -> cube point -> unit sphere dir.
export function cubeToSphere(face: number, u: number, v: number): Vec3 {
    const a = 2 * u - 1;
    const b = 2 * v - 1;
    let p: Vec3;
    switch (face) {
        case 0:
            p = v3(1, b, -a);
            break; // +X
        case 1:
            p = v3(-1, b, a);
            break; // -X
        case 2:
            p = v3(a, 1, -b);
            break; // +Y
        case 3:
            p = v3(a, -1, b);
            break; // -Y
        case 4:
            p = v3(a, b, 1);
            break; // +Z
        default:
            p = v3(-a, b, -1);
            break; // -Z
    }
    return norm(p);
}

// Inverse: unit dir -> face + (u,v). Picks the dominant axis.
function dirToFaceUV(d: Vec3): { face: number; u: number; v: number } {
    const ax = Math.abs(d.x);
    const ay = Math.abs(d.y);
    const az = Math.abs(d.z);
    let face: number;
    let a: number;
    let b: number;
    if (ax >= ay && ax >= az) {
        if (d.x > 0) {
            face = 0;
            a = -d.z / d.x;
            b = d.y / d.x;
        } else {
            face = 1;
            a = d.z / -d.x;
            b = d.y / -d.x;
        }
    } else if (ay >= ax && ay >= az) {
        if (d.y > 0) {
            face = 2;
            a = d.x / d.y;
            b = -d.z / d.y;
        } else {
            face = 3;
            a = d.x / -d.y;
            b = d.z / -d.y;
        }
    } else {
        if (d.z > 0) {
            face = 4;
            a = d.x / d.z;
            b = d.y / d.z;
        } else {
            face = 5;
            a = d.x / d.z;
            b = d.y / -d.z;
        }
    }
    return { face, u: (a + 1) / 2, v: (b + 1) / 2 };
}

const size = (n: QNode) => 2 ** n.depth;

export function nodeDir(n: QNode): Vec3 {
    const s = size(n);
    return cubeToSphere(n.face, (n.ix + 0.5) / s, (n.iz + 0.5) / s);
}

export function nodeSize(n: QNode, radius: number): number {
    const s = size(n);
    const p0 = cubeToSphere(n.face, n.ix / s, n.iz / s);
    const p1 = cubeToSphere(n.face, (n.ix + 1) / s, n.iz / s);
    return len(sub(p1, p0)) * radius;
}

export interface LeafIndex {
    byKey: Map<string, QNode>;
    maxDepth: number;
}

export function indexLeaves(leaves: QNode[]): LeafIndex {
    const byKey = new Map<string, QNode>();
    let maxDepth = 0;
    for (const n of leaves) {
        byKey.set(leafKey(n), n);
        maxDepth = Math.max(maxDepth, n.depth);
    }
    return { byKey, maxDepth };
}

function leafContaining(dir: Vec3, index: LeafIndex): QNode {
    const { face, u, v } = dirToFaceUV(dir);
    const cu = Math.min(0.999999, Math.max(0, u));
    const cv = Math.min(0.999999, Math.max(0, v));
    for (let depth = index.maxDepth; depth >= 0; depth--) {
        const s = 2 ** depth;
        const leaf = index.byKey.get(
            leafKey({ face, depth, ix: Math.floor(cu * s), iz: Math.floor(cv * s) })
        );
        if (leaf) return leaf;
    }
    return index.byKey.get(leafKey({ face, depth: 0, ix: 0, iz: 0 }))!;
}

// Neighbour depth across each edge (0:-u, 1:+u, 2:-v, 3:+v), sampled in 3D so
// cube-face boundaries need no explicit adjacency table.
export function indexedNeighborDepths(
    n: QNode,
    index: LeafIndex
): [number, number, number, number] {
    const s = size(n);
    const u0 = n.ix / s;
    const u1 = (n.ix + 1) / s;
    const v0 = n.iz / s;
    const v1 = (n.iz + 1) / s;
    const uc = (u0 + u1) / 2;
    const vc = (v0 + v1) / 2;
    const C = nodeDir(n);
    const edges: [number, number][] = [
        [u0, vc],
        [u1, vc],
        [uc, v0],
        [uc, v1],
    ];
    const out: number[] = [];
    for (const [eu, ev] of edges) {
        const M = cubeToSphere(n.face, eu, ev);
        const sample = norm(add(M, scale(sub(M, C), 0.25)));
        out.push(leafContaining(sample, index).depth);
    }
    return [out[0], out[1], out[2], out[3]];
}

export function children(n: QNode): QNode[] {
    const d = n.depth + 1;
    const x = n.ix * 2;
    const z = n.iz * 2;
    return [
        { face: n.face, depth: d, ix: x, iz: z },
        { face: n.face, depth: d, ix: x + 1, iz: z },
        { face: n.face, depth: d, ix: x, iz: z + 1 },
        { face: n.face, depth: d, ix: x + 1, iz: z + 1 },
    ];
}

// shipPos is the ship's planet-centered position (includes altitude). LOD uses
// 3D distance to the node center so detail coarsens as the ship climbs — using
// surface distance from the sub-ship point would keep max detail under the ship
// at any altitude and render metre cells from orbit.
export function selectNodes(
    shipPos: Vec3,
    radius: number,
    maxDepth: number,
    splitK: number
): QNode[] {
    let leaves: QNode[] = [];
    const split = (n: QNode): void => {
        const dist = len(sub(shipPos, scale(nodeDir(n), radius)));
        if (n.depth < maxDepth && dist < splitK * nodeSize(n, radius)) {
            for (const c of children(n)) split(c);
        } else {
            leaves.push(n);
        }
    };
    for (let f = 0; f < 6; f++) split({ face: f, depth: 0, ix: 0, iz: 0 });

    // Enforce 2:1 balance: split any leaf whose neighbour is >1 level finer.
    for (let pass = 0; pass < maxDepth + 2; pass++) {
        const toSplit: QNode[] = [];
        const index = indexLeaves(leaves);
        for (const n of leaves) {
            const nd = indexedNeighborDepths(n, index);
            if (Math.max(...nd) > n.depth + 1) toSplit.push(n);
        }
        if (toSplit.length === 0) break;
        const splitSet = new Set(toSplit);
        const next: QNode[] = [];
        for (const n of leaves) {
            if (splitSet.has(n)) next.push(...children(n));
            else next.push(n);
        }
        leaves = next;
    }
    return leaves;
}

export function neighborDepths(n: QNode, leaves: QNode[]): [number, number, number, number] {
    return indexedNeighborDepths(n, indexLeaves(leaves));
}
