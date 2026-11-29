import { describe, expect, it, vi } from 'vitest';
import { CentralPlanetSurface } from '../../src/render/centralPlanetSurface';
import type { Body } from '../../src/sim/body';

describe('CentralPlanetSurface', () => {
    it('bakes one face per update and shares the cubemap between quadtree and sphere', () => {
        const renderer = {
            getRenderTarget: vi.fn(() => null),
            setRenderTarget: vi.fn(),
            render: vi.fn(),
        };
        const body = { id: '1a', radius: 1000, kind: 'planet' } as Body;
        const surfaces = new CentralPlanetSurface(renderer as never, 8);
        const quadtree = surfaces.material(body, 'gpuTerrain');
        const sphere = surfaces.material(body, 'sphere');
        expect(surfaces.material(body, 'sphere')).toBe(sphere);

        const initialShader = {
            uniforms: {},
            vertexShader: '#include <common>\n#include <color_vertex>',
            fragmentShader: '#include <common>\n#include <color_fragment>',
        };
        quadtree.onBeforeCompile(initialShader as never, {} as never);
        expect(initialShader.vertexShader).toContain('vColor.rgb = biomeColor');
        expect(renderer.render).not.toHaveBeenCalled();

        for (let face = 0; face < 6; face++) {
            surfaces.update();
            expect(renderer.render).toHaveBeenCalledTimes(face + 1);
            expect(renderer.setRenderTarget).toHaveBeenNthCalledWith(
                face * 2 + 1,
                expect.anything(),
                face
            );
        }
        surfaces.update();
        expect(renderer.render).toHaveBeenCalledTimes(6);

        for (const [material, direction, attribute] of [
            [quadtree, 'terrainDirection(position.xy)', 'uniform sampler2D uTerrainHeight;'],
            [sphere, 'normalize(position)', ''],
        ] as const) {
            const shader = {
                uniforms: {},
                vertexShader: '#include <common>\n#include <color_vertex>',
                fragmentShader: '#include <common>\n#include <color_fragment>',
            };
            material.onBeforeCompile(shader as never, {} as never);
            expect(shader.vertexShader).toContain(attribute);
            expect(shader.vertexShader).toContain(`vSurfaceDirection = ${direction}`);
            expect(shader.fragmentShader).toContain('samplerCube uSurfaceMap');
            expect(shader.fragmentShader).toContain('texture(uSurfaceMap');
            expect(shader.fragmentShader).not.toContain('biomeColor');
            expect(material.vertexColors).toBe(false);
        }
    });

    it('bakes a second body only after the first is complete', () => {
        const renderer = {
            getRenderTarget: vi.fn(() => null),
            setRenderTarget: vi.fn(),
            render: vi.fn(),
        };
        const surfaces = new CentralPlanetSurface(renderer as never, 8);
        const first = { id: '1a', radius: 1000, kind: 'planet' } as Body;
        const second = { id: '1b', radius: 2000, kind: 'planet' } as Body;
        surfaces.material(first, 'gpuTerrain');
        surfaces.material(second, 'sphere');
        for (let i = 0; i < 6; i++) surfaces.update();
        expect(renderer.render).toHaveBeenCalledTimes(6);
        for (let i = 0; i < 6; i++) surfaces.update();
        expect(renderer.render).toHaveBeenCalledTimes(12);
    });
});
