import { describe, expect, it, vi } from 'vitest';
import { SurfaceMaterialCache } from '../../src/render/SurfaceMaterialCache';
import type { Body } from '../../src/sim/body';

describe('SurfaceMaterialCache', () => {
    it('bakes one face per update and shares the cubemap between quadtree and sphere', () => {
        const renderer = {
            getRenderTarget: vi.fn(() => null),
            setRenderTarget: vi.fn(),
            render: vi.fn(),
        };
        const body = { id: '1a', radius: 1000, kind: 'planet' } as Body;
        const surfaces = new SurfaceMaterialCache(renderer as never, 8);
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

        const bakedQuadtree = surfaces.material(body, 'gpuTerrain');
        const bakedSphere = surfaces.material(body, 'sphere');
        expect(bakedQuadtree).not.toBe(quadtree);
        expect(bakedSphere).not.toBe(sphere);
        expect(quadtree.vertexColors).toBe(true);
        expect(sphere.vertexColors).toBe(true);

        for (const [material, direction, attribute] of [
            [bakedQuadtree, 'terrainDirection(position.xy)', 'uniform sampler2D uTerrainHeight;'],
            [bakedSphere, 'normalize(position)', ''],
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
        const surfaces = new SurfaceMaterialCache(renderer as never, 8);
        const first = { id: '1a', radius: 1000, kind: 'planet' } as Body;
        const second = { id: '1b', radius: 2000, kind: 'planet' } as Body;
        surfaces.material(first, 'gpuTerrain');
        surfaces.material(second, 'sphere');
        for (let i = 0; i < 6; i++) surfaces.update();
        expect(renderer.render).toHaveBeenCalledTimes(6);
        for (let i = 0; i < 6; i++) surfaces.update();
        expect(renderer.render).toHaveBeenCalledTimes(12);
    });

    it('disposes material variants and removes a pending body from the bake queue', () => {
        const renderer = {
            getRenderTarget: vi.fn(() => null),
            setRenderTarget: vi.fn(),
            render: vi.fn(),
        };
        const surfaces = new SurfaceMaterialCache(renderer as never, 8);
        const first = { id: '1a', radius: 1000, kind: 'planet' } as Body;
        const second = { id: '2a', radius: 2000, kind: 'planet' } as Body;
        const material = surfaces.material(first, 'sphere');
        const disposed = vi.fn();
        material.addEventListener('dispose', disposed);
        surfaces.material(second, 'sphere');

        surfaces.dispose(first.id);
        expect(disposed).toHaveBeenCalledTimes(1);
        surfaces.update();
        expect(renderer.setRenderTarget).toHaveBeenCalledWith(expect.anything(), 0);
        expect(renderer.render).toHaveBeenCalledTimes(1);
        for (let i = 0; i < 5; i++) surfaces.update();
        expect(surfaces.material(second, 'sphere').vertexColors).toBe(false);
        surfaces.dispose();
    });
});
