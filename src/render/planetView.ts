import * as THREE from 'three';
import type { Vec3 } from '../sim/vec3';
import type { Game } from '../game';
import { PlanetQuadtree } from './planetQuadtree';
import { CentralPlanetSurface } from './centralPlanetSurface';

// Façade over the cube-sphere quadtree: the whole globe is rendered at coarse LOD
// and deepens continuously near the ship, so there is no sphere/patch swap or pop.
export class PlanetView {
    private quadtree: PlanetQuadtree;

    constructor(
        scene: THREE.Scene,
        surfaces: CentralPlanetSurface,
        gpuRenderer: THREE.WebGLRenderer
    ) {
        this.quadtree = new PlanetQuadtree(scene, surfaces, gpuRenderer);
    }

    update(game: Game, planetPos: Vec3, origin: Vec3): void {
        this.quadtree.update(game, planetPos, origin);
    }
}
