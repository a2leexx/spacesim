import * as THREE from 'three';
import { v3, add, sub, scale, norm, len, cross, type Vec3 } from '../sim/vec3';
import { surfaceHeight } from '../sim/noise';
import { createPlanetSurfaceMaterial } from './planetSurfaceMaterial';
import { CentralPlanetSurface } from './centralPlanetSurface';
import type { Body } from '../sim/body';
import type { Game } from '../game';

export interface QNode {
    face: number;
    depth: number;
    ix: number;
    iz: number;
}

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

interface LeafIndex {
    byKey: Map<string, QNode>;
    maxDepth: number;
}

const leafKey = (face: number, depth: number, ix: number, iz: number) =>
    `${face}/${depth}/${ix}/${iz}`;

function indexLeaves(leaves: QNode[]): LeafIndex {
    const byKey = new Map<string, QNode>();
    let maxDepth = 0;
    for (const n of leaves) {
        byKey.set(leafKey(n.face, n.depth, n.ix, n.iz), n);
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
        const leaf = index.byKey.get(leafKey(face, depth, Math.floor(cu * s), Math.floor(cv * s)));
        if (leaf) return leaf;
    }
    return index.byKey.get(leafKey(face, 0, 0, 0))!;
}

// Neighbour depth across each edge (0:-u, 1:+u, 2:-v, 3:+v), sampled in 3D so
// cube-face boundaries need no explicit adjacency table.
function indexedNeighborDepths(n: QNode, index: LeafIndex): [number, number, number, number] {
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

export function neighborDepths(n: QNode, leaves: QNode[]): [number, number, number, number] {
    return indexedNeighborDepths(n, indexLeaves(leaves));
}

function children(n: QNode): QNode[] {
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

type TreeNode = QNode & { children: TreeNode[] | null };

export class QuadtreeState {
    private roots: TreeNode[] = Array.from({ length: 6 }, (_, face) => ({
        face,
        depth: 0,
        ix: 0,
        iz: 0,
        children: null,
    }));
    private leaves: TreeNode[] = this.roots;
    private leafView: QNode[] = this.roots;
    private initialized = false;

    constructor(
        private maxDepth: number,
        private splitK: number
    ) {}

    update(shipPos: Vec3, radius: number): { leaves: QNode[]; changed: boolean } {
        let changed = !this.initialized;
        for (const root of this.roots) {
            changed = this.updateNode(root, shipPos, radius) || changed;
        }
        if (changed) {
            this.balance();
            this.leaves = this.collectLeaves();
            this.leafView = this.leaves.map(({ face, depth, ix, iz }) => ({ face, depth, ix, iz }));
        }
        this.initialized = true;
        return { leaves: this.leafView, changed };
    }

    private updateNode(n: TreeNode, shipPos: Vec3, radius: number): boolean {
        const dist = len(sub(shipPos, scale(nodeDir(n), radius)));
        const shouldSplit = n.depth < this.maxDepth && dist < this.splitK * nodeSize(n, radius);
        if (shouldSplit) {
            let changed = false;
            if (!n.children) {
                n.children = children(n).map((child) => ({ ...child, children: null }));
                changed = true;
            }
            for (const child of n.children) {
                changed = this.updateNode(child, shipPos, radius) || changed;
            }
            return changed;
        }
        if (!n.children) return false;
        n.children = null;
        return true;
    }

    private balance(): void {
        for (let pass = 0; pass < this.maxDepth + 2; pass++) {
            const leaves = this.collectLeaves();
            const index = indexLeaves(leaves);
            const toSplit = leaves.filter(
                (n) => Math.max(...indexedNeighborDepths(n, index)) > n.depth + 1
            );
            if (toSplit.length === 0) return;
            for (const n of toSplit) {
                n.children = children(n).map((child) => ({ ...child, children: null }));
            }
        }
    }

    private collectLeaves(): TreeNode[] {
        const leaves: TreeNode[] = [];
        const visit = (n: TreeNode): void => {
            if (n.children) for (const child of n.children) visit(child);
            else leaves.push(n);
        };
        for (const root of this.roots) visit(root);
        return leaves;
    }
}

export const GRID = 16;

function nodeUV(n: QNode): [number, number, number, number] {
    const s = size(n);
    return [n.ix / s, (n.ix + 1) / s, n.iz / s, (n.iz + 1) / s];
}

function surfacePoint(body: Body, dir: Vec3, radius: number): Vec3 {
    return scale(dir, radius + surfaceHeight(body, scale(dir, radius)));
}

// Planet-centered surface point along a node edge at parameter t in [0,1].
// Pure function of the surface UV, so adjacent nodes share identical positions.
export function edgePoint(body: Body, n: QNode, edge: number, t: number, radius: number): Vec3 {
    const [u0, u1, v0, v1] = nodeUV(n);
    let u: number;
    let v: number;
    switch (edge) {
        case 0:
            u = u0;
            v = v0 + (v1 - v0) * t;
            break;
        case 1:
            u = u1;
            v = v0 + (v1 - v0) * t;
            break;
        case 2:
            u = u0 + (u1 - u0) * t;
            v = v0;
            break;
        default:
            u = u0 + (u1 - u0) * t;
            v = v1;
            break;
    }
    return surfacePoint(body, cubeToSphere(n.face, u, v), radius);
}

function normalAt(body: Body, dir: Vec3, radius: number, eps: number): Vec3 {
    const ref = Math.abs(dir.y) < 0.9 ? v3(0, 1, 0) : v3(1, 0, 0);
    const tx = norm(cross(dir, ref));
    const tz = cross(dir, tx);
    const p = scale(dir, radius);
    const hx =
        (surfaceHeight(body, add(p, scale(tx, eps))) -
            surfaceHeight(body, sub(p, scale(tx, eps)))) /
        (2 * eps);
    const hz =
        (surfaceHeight(body, add(p, scale(tz, eps))) -
            surfaceHeight(body, sub(p, scale(tz, eps)))) /
        (2 * eps);
    return norm(sub(dir, add(scale(tx, hx), scale(tz, hz))));
}

// Per-node mesh geometry, vertex positions rebased on the node center. f32
// vertex buffers quantize at 6 cm near planet radius (6.4e5 m), which makes the
// surface "boil" next to the ship; node-local coordinates stay below the node
// size, so all f32 rounding happens at sub-mm scale. The double-precision
// center is returned so the caller can anchor the mesh at center - origin.
// Stitching: where a neighbour is coarser (depth-1), collapse this node's odd border vertices onto the chord between the even
// border vertices (which coincide with the coarse neighbour's vertices). The
// boundary then lies exactly on the neighbour's edge — watertight, with only
// degenerate (invisible) triangles at the seam. Indices stay a uniform grid.
export function buildNodeGeometry(
    body: Body,
    n: QNode,
    nd: [number, number, number, number],
    radius: number
): { geometry: THREE.BufferGeometry; center: Vec3 } {
    const [u0, u1, v0, v1] = nodeUV(n);
    const count = (GRID + 1) * (GRID + 1);
    const center = surfacePoint(body, nodeDir(n), radius);
    const pts: Vec3[] = new Array(count);
    const nrm: Vec3[] = new Array(count);
    const eps = Math.max(1, nodeSize(n, radius) / GRID);
    for (let j = 0; j <= GRID; j++) {
        for (let i = 0; i <= GRID; i++) {
            const dir = cubeToSphere(
                n.face,
                u0 + (u1 - u0) * (i / GRID),
                v0 + (v1 - v0) * (j / GRID)
            );
            const k = j * (GRID + 1) + i;
            pts[k] = surfacePoint(body, dir, radius);
            nrm[k] = normalAt(body, dir, radius, eps);
        }
    }
    const idx = (i: number, j: number) => j * (GRID + 1) + i;
    const mid = (a: Vec3, b: Vec3) => scale(add(a, b), 0.5);
    const coarser = nd.map((d) => d === n.depth - 1);
    if (coarser[0])
        for (let j = 1; j < GRID; j += 2)
            pts[idx(0, j)] = mid(pts[idx(0, j - 1)], pts[idx(0, j + 1)]);
    if (coarser[1])
        for (let j = 1; j < GRID; j += 2)
            pts[idx(GRID, j)] = mid(pts[idx(GRID, j - 1)], pts[idx(GRID, j + 1)]);
    if (coarser[2])
        for (let i = 1; i < GRID; i += 2)
            pts[idx(i, 0)] = mid(pts[idx(i - 1, 0)], pts[idx(i + 1, 0)]);
    if (coarser[3])
        for (let i = 1; i < GRID; i += 2)
            pts[idx(i, GRID)] = mid(pts[idx(i - 1, GRID)], pts[idx(i + 1, GRID)]);

    const positions = new Float32Array(count * 3);
    const normals = new Float32Array(count * 3);
    const directions = new Float32Array(count * 3);
    for (let k = 0; k < count; k++) {
        const local = sub(pts[k], center);
        positions[k * 3] = local.x;
        positions[k * 3 + 1] = local.y;
        positions[k * 3 + 2] = local.z;
        normals[k * 3] = nrm[k].x;
        normals[k * 3 + 1] = nrm[k].y;
        normals[k * 3 + 2] = nrm[k].z;
    }
    for (let j = 0; j <= GRID; j++) {
        for (let i = 0; i <= GRID; i++) {
            const dir = cubeToSphere(
                n.face,
                u0 + (u1 - u0) * (i / GRID),
                v0 + (v1 - v0) * (j / GRID)
            );
            const k = j * (GRID + 1) + i;
            directions[k * 3] = dir.x;
            directions[k * 3 + 1] = dir.y;
            directions[k * 3 + 2] = dir.z;
        }
    }
    const indices: number[] = [];
    for (let j = 0; j < GRID; j++) {
        for (let i = 0; i < GRID; i++) {
            const a = idx(i, j);
            const b = idx(i + 1, j);
            const c = idx(i + 1, j + 1);
            const d = idx(i, j + 1);
            indices.push(a, b, c, a, c, d);
        }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geo.setAttribute('surfaceDirection', new THREE.BufferAttribute(directions, 3));
    geo.setIndex(indices);
    return { geometry: geo, center };
}

const MAX_DEPTH = 18;
const SPLIT_K = 2.5;

// Owns the visible quadtree meshes: selects LOD leaves each frame, caches node
// geometry by (node + neighbour signature), and positions meshes relative to the
// ship floating origin. Geometry is node-local; the mesh anchors at the
// double-precision node center minus the origin, so f32 never sees planet-scale
// coordinates.
export class PlanetQuadtree {
    private cache = new Map<string, { mesh: THREE.Mesh; center: Vec3 }>();
    private material: THREE.MeshStandardMaterial | null = null;
    private materialBodyId: string | null = null;
    private state = new QuadtreeState(MAX_DEPTH, SPLIT_K);

    constructor(
        private scene: THREE.Scene,
        private surfaces?: CentralPlanetSurface
    ) {}

    update(game: Game, planetPos: Vec3, origin: Vec3): void {
        const body = game.central;
        if (this.materialBodyId !== body.id) {
            for (const entry of this.cache.values()) {
                this.scene.remove(entry.mesh);
                entry.mesh.geometry.dispose();
            }
            this.cache.clear();
            this.material =
                this.surfaces?.material(body, 'quadtree') ??
                createPlanetSurfaceMaterial(body, 'quadtree');
            this.materialBodyId = body.id;
            this.state = new QuadtreeState(MAX_DEPTH, SPLIT_K);
        }
        this.surfaces?.update();
        const radius = body.radius;
        const shipPos = sub(game.ship.r, planetPos);
        const { leaves, changed } = this.state.update(shipPos, radius);
        if (changed) {
            const index = indexLeaves(leaves);
            const active = new Set<string>();
            for (const n of leaves) {
                const nd = indexedNeighborDepths(n, index);
                const key = `${n.face}/${n.depth}/${n.ix}/${n.iz}/${nd.join(',')}`;
                active.add(key);
                if (!this.cache.has(key)) {
                    const { geometry, center } = buildNodeGeometry(body, n, nd, radius);
                    const entry = { mesh: new THREE.Mesh(geometry, this.material!), center };
                    this.cache.set(key, entry);
                    this.scene.add(entry.mesh);
                }
            }
            for (const [key, entry] of this.cache) {
                if (!active.has(key)) {
                    this.scene.remove(entry.mesh);
                    entry.mesh.geometry.dispose();
                    this.cache.delete(key);
                }
            }
        }
        for (const entry of this.cache.values()) {
            const pos = sub(add(planetPos, entry.center), origin);
            entry.mesh.position.set(pos.x, pos.y, pos.z);
        }
    }
}
