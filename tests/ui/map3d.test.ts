import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createMapBodyMesh, isTouchDoubleTap, tapSlopForPointer } from '../../src/ui/map3d';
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

describe('map touch tap policy', () => {
    it('allows finger jitter for touch while keeping mouse clicks precise', () => {
        expect(tapSlopForPointer('touch')).toBe(12);
        expect(tapSlopForPointer('mouse')).toBe(4);
    });

    it('detects a quick double tap near the first tap and rejects slow or far taps', () => {
        const prev = { x: 100, y: 200, t: 1000 };
        expect(isTouchDoubleTap(null, 100, 200, 1050)).toBe(false);
        expect(isTouchDoubleTap(prev, 108, 208, 1240)).toBe(true);
        expect(isTouchDoubleTap(prev, 100, 200, 1360)).toBe(false);
        expect(isTouchDoubleTap(prev, 130, 200, 1100)).toBe(false);
    });
});
