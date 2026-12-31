import * as THREE from 'three';
import type { Body } from '../sim/body';
import { createSurfaceMaterials, type SurfaceGeometryKind } from './SurfaceMaterialFactory';
import type { SurfaceEntry } from './SurfaceEntry';
import { SurfaceTextureBaker } from './SurfaceTextureBaker';
import { permutationTexture } from './terrain/GpuTerrainField';
import type { SkyFillLight } from './SkyFillLight';
import type { PlanetHorizonOcclusion } from './PlanetHorizon';
import type { AerialPerspective } from './AerialPerspective';

export class SurfaceMaterialCache {
    private entries = new Map<string, SurfaceEntry>();
    private baker: SurfaceTextureBaker;

    constructor(
        renderer: THREE.WebGLRenderer,
        private faceSize = 1024,
        private skyFill?: SkyFillLight,
        private horizon?: PlanetHorizonOcclusion,
        private aerial?: AerialPerspective
    ) {
        this.baker = new SurfaceTextureBaker(renderer, faceSize);
    }

    material(body: Body, kind: SurfaceGeometryKind): THREE.MeshStandardMaterial {
        let entry = this.entries.get(body.id);
        if (!entry) {
            const target = new THREE.WebGLCubeRenderTarget(this.faceSize, {
                type: THREE.HalfFloatType,
                internalFormat: 'RGBA16F',
                generateMipmaps: true,
                minFilter: THREE.LinearMipmapLinearFilter,
                magFilter: THREE.LinearFilter,
            });
            entry = {
                body,
                materials: {
                    sphere: createSurfaceMaterials(body, 'sphere', target),
                    gpuTerrain: createSurfaceMaterials(
                        body,
                        'gpuTerrain',
                        target,
                        this.skyFill,
                        this.horizon,
                        this.aerial
                    ),
                },
                target,
                permTexture: permutationTexture(body),
                face: 0,
                ready: false,
            };
            this.entries.set(body.id, entry);
            this.baker.enqueue(entry);
        }
        return entry.ready ? entry.materials[kind].baked : entry.materials[kind].procedural;
    }

    update(): void {
        this.baker.update();
    }

    dispose(bodyId?: string): void {
        if (bodyId === undefined) {
            for (const id of [...this.entries.keys()]) this.dispose(id);
            this.baker.dispose();
            return;
        }
        const entry = this.entries.get(bodyId);
        if (!entry) return;
        this.baker.remove(bodyId);
        for (const variants of Object.values(entry.materials)) {
            variants.procedural.dispose();
            variants.baked.dispose();
        }
        entry.target.dispose();
        entry.permTexture?.dispose();
        this.entries.delete(bodyId);
    }
}
