import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { BodiesView, distantBodies } from '../../src/render/bodiesView';
import { createUniverseWorld } from '../../src/content/world';
import type { Game } from '../../src/game';

const world = createUniverseWorld();

describe('distantBodies', () => {
    it('excludes stars and the central body', () => {
        const ids = distantBodies(world, '1a').map((b) => b.id);
        expect(ids).toContain('1b');
        expect(ids).toContain('1c');
        expect(ids).toContain('1a-1');
        expect(ids).toContain('2a');
        expect(ids).not.toContain('1a');
        expect(ids).not.toContain('star1');
        expect(ids).not.toContain('star2');
    });

    it('uses vertex biome materials without changing sphere resolution', () => {
        const scene = new THREE.Scene();
        new BodiesView(scene).update(
            {
                fullWorld: world,
                central: world.bodies.find((body) => body.id === '1a')!,
                time: 0,
            } as Game,
            { x: 0, y: 0, z: 0 }
        );
        const mesh = scene.children.find((child) => (child as THREE.Mesh).isMesh) as THREE.Mesh;
        const geometry = mesh.geometry as THREE.SphereGeometry;
        expect(geometry.parameters.widthSegments).toBe(32);
        expect(geometry.parameters.heightSegments).toBe(16);
        expect((mesh.material as THREE.MeshStandardMaterial).vertexColors).toBe(true);
    });
});
