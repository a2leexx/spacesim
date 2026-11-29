import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createMapBodyMesh } from '../../src/ui/map3d';
import { createUniverseWorld } from '../../src/content/world';

const world = createUniverseWorld();

describe('createMapBodyMesh', () => {
    it('shares baked sphere materials and uses 64 by 32 real bodies', () => {
        const material = new THREE.MeshStandardMaterial();
        const provider = { material: () => material };
        const mesh = createMapBodyMesh(world.byId.get('1a')!, provider);
        expect(mesh.material).toBe(material);
        expect(mesh.geometry.parameters.widthSegments).toBe(64);
        expect(mesh.geometry.parameters.heightSegments).toBe(32);
    });

    it('keeps stars on their ordinary emissive material', () => {
        const provider = {
            material: () => {
                throw new Error('stars must not request a biome surface');
            },
        };
        const mesh = createMapBodyMesh(world.byId.get('star1')!, provider);
        expect((mesh.material as THREE.MeshStandardMaterial).emissiveIntensity).toBe(2);
    });
});
