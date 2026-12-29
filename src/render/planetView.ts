import * as THREE from 'three';
import type { Vec3 } from '../sim/vec3';
import type { Game } from '../game';
import { PlanetQuadtree } from './planetQuadtree';
import { SurfaceMaterialCache } from './SurfaceMaterialCache';
import type { SkyFillLight } from './SkyFillLight';
import type { PlanetHorizonOcclusion } from './PlanetHorizon';
import type { AerialPerspective } from './AerialPerspective';

// Façade over the cube-sphere quadtree: the whole globe is rendered at coarse LOD
// and deepens continuously near the ship, so there is no sphere/patch swap or pop.
export class PlanetView {
    private quadtree: PlanetQuadtree;

    constructor(
        scene: THREE.Scene,
        surfaces: SurfaceMaterialCache,
        gpuRenderer: THREE.WebGLRenderer,
        skyFill?: SkyFillLight,
        horizon?: PlanetHorizonOcclusion,
        aerial?: AerialPerspective
    ) {
        this.quadtree = new PlanetQuadtree(scene, surfaces, gpuRenderer, skyFill, horizon, aerial);
    }

    update(game: Game, planetPos: Vec3, origin: Vec3): void {
        this.quadtree.update(game, planetPos, origin);
    }
}
