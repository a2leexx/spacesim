import * as THREE from 'three';
import type { Vec3 } from '../sim/vec3';
import type { Game } from '../game';
import { PlanetQuadtree } from './planetQuadtree';
import { SurfaceMaterialCache } from './SurfaceMaterialCache';
import { OceanView } from './OceanView';

// Façade over the cube-sphere quadtree: the whole globe is rendered at coarse LOD
// and deepens continuously near the ship, so there is no sphere/patch swap or pop.
export class PlanetView {
    private quadtree: PlanetQuadtree;
    private ocean: OceanView;

    constructor(
        scene: THREE.Scene,
        surfaces: SurfaceMaterialCache,
        gpuRenderer: THREE.WebGLRenderer
    ) {
        this.quadtree = new PlanetQuadtree(scene, surfaces, gpuRenderer);
        this.ocean = new OceanView(scene);
    }

    update(game: Game, planetPos: Vec3, origin: Vec3): void {
        this.quadtree.update(game, planetPos, origin);
        this.ocean.update(game.central, planetPos, origin);
    }
}
