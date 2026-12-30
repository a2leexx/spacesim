import type * as THREE from 'three';
import type { Body } from '../../sim/body';
import { nodeDir } from '../../sim/planetGrid';
import { add, scale, sub, type Vec3 } from '../../sim/vec3';
import { TERRAIN_ATLAS_CAPACITY, TerrainHeightAtlas } from './TerrainHeightAtlas';
import { PlanetSurfaceMeshRenderer } from './PlanetSurfaceMeshRenderer';
import { TerrainTileScheduler } from './TerrainTileScheduler';
import type { TerrainLeaf } from './TerrainTypes';
import type { SkyFillLight } from '../SkyFillLight';
import type { PlanetHorizonOcclusion } from '../PlanetHorizon';
import type { AerialPerspective } from '../AerialPerspective';

export function terrainAnchor(
    node: TerrainLeaf['node'],
    radius: number,
    planetPos: Vec3,
    origin: Vec3
): Vec3 {
    return add(sub(planetPos, origin), scale(nodeDir(node), radius));
}

export class GpuTerrain {
    private atlas: TerrainHeightAtlas | undefined;
    private body: Body | undefined;
    private failed = false;
    private overflow = false;
    private scheduler = new TerrainTileScheduler();
    private meshRenderer: PlanetSurfaceMeshRenderer;

    constructor(
        scene: THREE.Scene,
        private renderer: THREE.WebGLRenderer,
        skyFill?: SkyFillLight,
        horizon?: PlanetHorizonOcclusion,
        aerial?: AerialPerspective
    ) {
        this.meshRenderer = new PlanetSurfaceMeshRenderer(
            scene,
            TERRAIN_ATLAS_CAPACITY,
            skyFill,
            horizon,
            aerial,
            renderer
        );
    }

    setVisible(visible: boolean): void {
        this.meshRenderer.setVisible(visible);
    }

    update(
        body: Body,
        leaves: readonly TerrainLeaf[],
        planetPos: Vec3,
        origin: Vec3,
        material: THREE.MeshStandardMaterial,
        t: number
    ): void {
        if (body !== this.body) {
            this.dispose();
            this.body = body;
            this.failed =
                this.renderer.capabilities.maxTextureSize < 1024 ||
                !this.renderer.extensions.has('EXT_color_buffer_float');
            if (this.failed) console.error('GPU terrain requires a renderable R32F height atlas.');
        }
        if (this.failed) return;
        if (leaves.length > TERRAIN_ATLAS_CAPACITY) {
            if (!this.overflow) {
                console.error(
                    `GPU terrain atlas capacity exceeded: ${leaves.length} / ${TERRAIN_ATLAS_CAPACITY} leaves.`
                );
            }
            this.overflow = true;
            this.meshRenderer.setVisible(false);
            return;
        }
        this.overflow = false;
        this.atlas ??= new TerrainHeightAtlas(this.renderer, body);
        this.meshRenderer.ensure(material, this.atlas.target.texture, body);

        try {
            const display = this.scheduler.schedule(leaves, this.atlas);
            this.meshRenderer.draw(display, body, this.atlas, planetPos, origin, t);
        } catch (error) {
            this.dispose();
            this.failed = true;
            console.error(error);
        }
    }

    dispose(): void {
        this.meshRenderer.dispose();
        this.atlas?.dispose();
        this.atlas = undefined;
        this.scheduler.reset();
    }
}

export { GRID } from './TerrainVertexShader';
export { BAKE_BUDGET_PER_FRAME } from './TerrainTileScheduler';
export { TerrainSlots } from './TerrainSlots';
export type { NeighborDepths, TerrainLeaf } from './TerrainTypes';
