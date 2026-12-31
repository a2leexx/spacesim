import type * as THREE from 'three';
import { sub, len, type Vec3 } from '../sim/vec3';
import { toRotating } from '../sim/rotation';
import { indexLeaves, indexedNeighborDepths, MAX_DEPTH, SPLIT_K } from '../sim/planetGrid';
import { QuadtreeState } from '../sim/quadtreeState';
import type { SurfaceMaterialCache } from './SurfaceMaterialCache';
import { nearColorBlendUniform } from './SurfaceMaterialFactory';
import { nearHeightBlendWeight } from './terrain/SurfaceColorShader';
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
        const oceanLevel = body.ocean?.level ?? 0;
        const altAboveSea = len(sub(game.ship.r, planetPos)) - (body.radius + oceanLevel);
        nearColorBlendUniform(material).value = nearHeightBlendWeight(altAboveSea);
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
