import type * as THREE from 'three';
import { sub, scale, len, type Vec3 } from '../sim/vec3';
import { toRotating } from '../sim/rotation';
import {
    nodeDir,
    nodeSize,
    children,
    indexLeaves,
    indexedNeighborDepths,
    MAX_DEPTH,
    SPLIT_K,
    type QNode,
} from '../sim/planetGrid';
import type { SurfaceMaterialCache } from './SurfaceMaterialCache';
import { GpuTerrain, type TerrainLeaf } from './terrain/GpuTerrain';
import type { Game } from '../game';
import type { SkyFillLight } from './SkyFillLight';
import type { PlanetHorizonOcclusion } from './PlanetHorizon';
import type { AerialPerspective } from './AerialPerspective';

export {
    cubeToSphere,
    nodeDir,
    nodeSize,
    selectNodes,
    neighborDepths,
    MAX_DEPTH,
    SPLIT_K,
    type QNode,
} from '../sim/planetGrid';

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

export class PlanetQuadtree {
    private state = new QuadtreeState(MAX_DEPTH, SPLIT_K);
    private bodyId: string | undefined;
    private gpu: GpuTerrain;
    private gpuLeaves: TerrainLeaf[] = [];

    constructor(
        scene: THREE.Scene,
        private surfaces: SurfaceMaterialCache,
        renderer: THREE.WebGLRenderer,
        skyFill?: SkyFillLight,
        horizon?: PlanetHorizonOcclusion,
        aerial?: AerialPerspective
    ) {
        this.gpu = new GpuTerrain(scene, renderer, skyFill, horizon, aerial);
    }

    update(game: Game, planetPos: Vec3, origin: Vec3): void {
        const body = game.central;
        if (this.bodyId !== body.id) {
            this.bodyId = body.id;
            this.state = new QuadtreeState(MAX_DEPTH, SPLIT_K);
        }
        // A star is not terrain: hide the globe and let StarView's emissive sprite
        // be the visible disk. Rendering it as a lit planet here makes it black when
        // the ship is far from all planets (nothing lights the star).
        if (body.kind === 'star') {
            this.gpu.setVisible(false);
            return;
        }
        this.gpu.setVisible(true);
        const material = this.surfaces.material(body, 'gpuTerrain');
        // The quadtree selects detail by ship position in the body frame; convert
        // the inertial ship offset into the co-rotating (body) frame, matching the
        // body-fixed leaf directions and the rendered surface.
        const bodyLocal = toRotating(
            sub(game.ship.r, planetPos),
            { x: 0, y: 0, z: 0 },
            body.rotation,
            game.time
        ).r;
        const { leaves, changed } = this.state.update(bodyLocal, body.radius);
        if (changed) {
            const index = indexLeaves(leaves);
            this.gpuLeaves = leaves.map((node) => ({
                node,
                neighbors: indexedNeighborDepths(node, index),
            }));
        }
        this.gpu.update(body, this.gpuLeaves, planetPos, origin, material, game.time);
    }
}
