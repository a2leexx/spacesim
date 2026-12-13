import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { Body } from '../../src/sim/body';
import type { TerrainHeightAtlas } from '../../src/render/terrain/TerrainHeightAtlas';
import {
    PlanetSurfaceMeshRenderer,
    oceanOpacity,
} from '../../src/render/terrain/PlanetSurfaceMeshRenderer';
import { v3 } from '../../src/sim/vec3';
import { terrainOceanFloorUniform } from '../../src/render/terrain/TerrainVertexShader';

function planet(withOcean: boolean): Body {
    return {
        id: withOcean ? '1a' : '1b',
        name: withOcean ? '1a' : '1b',
        kind: 'planet',
        mu: 1,
        radius: 1000,
        parent: null,
        orbit: null,
        rotation: { axis: v3(0, 0, 1), omega: 0, phase0: 0 },
        atmosphere: null,
        ocean: withOcean ? { level: 0, color: 0x164a78 } : undefined,
    };
}

function meshes(
    scene: THREE.Scene
): THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>[] {
    return scene.children.filter(
        (child): child is THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> =>
            child instanceof THREE.InstancedMesh
    );
}

describe('PlanetSurfaceMeshRenderer', () => {
    it('draws ocean with the terrain geometry and instance transforms', () => {
        const scene = new THREE.Scene();
        const renderer = new PlanetSurfaceMeshRenderer(scene, 1);
        const body = planet(true);
        renderer.ensure(new THREE.MeshStandardMaterial(), new THREE.Texture(), body);
        const [terrain, ocean] = meshes(scene);
        expect(terrain.name).toBe('GPU terrain');
        expect(ocean.name).toBe('Ocean');
        expect(ocean.geometry).toBe(terrain.geometry);
        expect(ocean.instanceMatrix).toBe(terrain.instanceMatrix);
        expect(terrainOceanFloorUniform(terrain.material).value).toBe(-50);

        const atlas = { originOf: () => [0, 0] } as unknown as TerrainHeightAtlas;
        renderer.draw(
            [{ node: { face: 2, depth: 0, ix: 0, iz: 0 }, neighbors: [0, 0, 0, 0] }],
            body,
            atlas,
            v3(0, 0, 0),
            v3(0, 0, 0),
            0
        );
        expect(terrain.count).toBe(1);
        expect(ocean.count).toBe(1);
        expect(ocean.visible).toBe(true);
        renderer.draw(
            [{ node: { face: 2, depth: 0, ix: 0, iz: 0 }, neighbors: [0, 0, 0, 0] }],
            body,
            atlas,
            v3(0, 201000, 0),
            v3(0, 0, 0),
            0
        );
        expect(ocean.visible).toBe(false);
        expect(ocean.material.opacity).toBe(0);
        expect(ocean.material.transparent).toBe(true);
        expect(ocean.material.depthWrite).toBe(false);
        renderer.dispose();
        expect(meshes(scene)).toHaveLength(0);
    });

    it('fades smoothly at altitudes derived from the ocean radius', () => {
        expect(oceanOpacity(0, 1000)).toBe(1);
        expect(oceanOpacity(80, 1000)).toBe(1);
        expect(oceanOpacity(200, 1000)).toBe(0.5);
        expect(oceanOpacity(320, 1000)).toBe(0);
        expect(oceanOpacity(80, 2000)).toBe(1);
        expect(oceanOpacity(400, 2000)).toBe(0.5);
        expect(oceanOpacity(640, 2000)).toBe(0);
    });

    it('does not create an ocean mesh for a dry body', () => {
        const scene = new THREE.Scene();
        const renderer = new PlanetSurfaceMeshRenderer(scene, 1);
        renderer.ensure(new THREE.MeshStandardMaterial(), new THREE.Texture(), planet(false));
        expect(meshes(scene)).toHaveLength(1);
        expect(terrainOceanFloorUniform(meshes(scene)[0].material).value).toBe(-Infinity);
        renderer.dispose();
    });
});
