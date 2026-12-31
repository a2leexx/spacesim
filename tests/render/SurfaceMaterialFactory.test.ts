import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
    createProceduralSurfaceMaterial,
    createSurfaceMaterials,
} from '../../src/render/SurfaceMaterialFactory';
import type { Body } from '../../src/sim/body';

describe('createProceduralSurfaceMaterial', () => {
    it.each([
        ['gpuTerrain', 'terrainDirection(position.xy)'],
        ['sphere', 'normalize(position)'],
    ] as const)('computes biome colors only in the %s vertex shader', (kind, source) => {
        const body = { id: '1a', radius: 1000, kind: 'planet' } as Body;
        const material = createProceduralSurfaceMaterial(body, kind);
        const shader = {
            uniforms: {},
            vertexShader: '#include <common>\n#include <color_vertex>',
            fragmentShader: '#include <common>\n#include <color_fragment>',
        };
        material.onBeforeCompile(shader as never, {} as never);
        expect(material.vertexColors).toBe(true);
        expect(shader.vertexShader).toContain('biomeColor');
        expect(shader.vertexShader).toContain('vColor.rgb = biomeColor');
        expect(shader.vertexShader).toContain(source);
        expect(shader.fragmentShader).not.toContain('biomeColor');
        expect(shader.fragmentShader).toBe('#include <common>\n#include <color_fragment>');
        material.dispose();
    });

    it('renders body spheres front-side only and keeps terrain tiles double-sided', () => {
        const body = { id: 'moon', radius: 1000, kind: 'moon' } as Body;
        const target = new THREE.WebGLCubeRenderTarget(4);
        const sphere = createSurfaceMaterials(body, 'sphere', target);
        const terrain = createSurfaceMaterials(body, 'gpuTerrain', target);
        expect(sphere.procedural.side).toBe(THREE.FrontSide);
        expect(sphere.baked.side).toBe(THREE.FrontSide);
        expect(terrain.procedural.side).toBe(THREE.DoubleSide);
        expect(terrain.baked.side).toBe(THREE.DoubleSide);
        for (const [mat, dir] of [
            [terrain.baked, 'terrainDirection(position.xy)'],
            [sphere.baked, 'normalize(position)'],
        ] as const) {
            const shader = {
                uniforms: {} as Record<string, unknown>,
                vertexShader: '#include <common>\n#include <color_vertex>',
                fragmentShader: '#include <common>\n#include <color_fragment>',
            };
            mat.onBeforeCompile(shader as never, {} as never);
            expect(shader.vertexShader).toContain(`vSurfaceDirection = ${dir}`);
            expect(shader.fragmentShader).toContain('samplerCube uSurfaceMap');
            expect(shader.fragmentShader).toContain('biomePalette');
            expect(shader.fragmentShader).not.toContain('biomeColor(');
        }
        const terrainShader = {
            uniforms: {} as Record<string, unknown>,
            vertexShader: '#include <common>\n#include <color_vertex>',
            fragmentShader: '#include <common>\n#include <color_fragment>',
        };
        terrain.baked.onBeforeCompile(terrainShader as never, {} as never);
        expect(terrainShader.vertexShader).toContain('vRelHeight = texelFetch(uTerrainHeight');
        expect(terrainShader.fragmentShader).toContain('uniform float uNearBlend;');
        expect(terrainShader.fragmentShader).toContain('mix(surf.x, vRelHeight, uNearBlend)');

        sphere.procedural.dispose();
        sphere.baked.dispose();
        terrain.procedural.dispose();
        terrain.baked.dispose();
        target.dispose();
    });
});
