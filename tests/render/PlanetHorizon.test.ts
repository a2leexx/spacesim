import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
    applyPlanetHorizonOcclusion,
    PlanetHorizonOcclusion,
} from '../../src/render/PlanetHorizon';
import { applySkyFill, SkyFillLight } from '../../src/render/SkyFillLight';

describe('PlanetHorizonOcclusion', () => {
    it('writes planet geometry, sun direction and star disk size to its uniforms', () => {
        const horizon = new PlanetHorizonOcclusion();
        horizon.update({ x: 1, y: 2, z: 3 }, 637100, { x: 0, y: 0, z: -1 }, 0.005);
        expect(horizon.uniforms.center.value.toArray()).toEqual([1, 2, 3]);
        expect(horizon.uniforms.radius.value).toBe(637100);
        expect(horizon.uniforms.sunDir.value.toArray()).toEqual([0, 0, -1]);
        expect(horizon.uniforms.starSin.value).toBeCloseTo(Math.sin(0.005), 12);
        expect(horizon.uniforms.starCos.value).toBeCloseTo(Math.cos(0.005), 12);
    });

    it('injects horizon visibility into surface shaders and composes with sky fill', () => {
        const horizon = new PlanetHorizonOcclusion();
        const skyFill = new SkyFillLight();
        const material = new THREE.MeshStandardMaterial();
        let previousRuns = 0;
        material.onBeforeCompile = (shader) => {
            shader.vertexShader = shader.vertexShader.replace(
                '#include <begin_vertex>',
                'vec3 transformed = vec3(1.0);'
            );
            previousRuns++;
        };
        applySkyFill(material, skyFill);
        applyPlanetHorizonOcclusion(material, horizon);
        applyPlanetHorizonOcclusion(material, horizon);
        expect(material.customProgramCacheKey()).toContain('planethorizon|');
        expect(material.customProgramCacheKey()).toContain('skyfill|');

        const shader = {
            uniforms: {} as Record<string, THREE.IUniform>,
            vertexShader: '#include <common>\n#include <begin_vertex>\n#include <project_vertex>',
            fragmentShader: '#include <common>\n#include <lights_fragment_end>',
        };
        material.onBeforeCompile(shader as never, {} as never);
        expect(previousRuns).toBe(1);
        expect(shader.vertexShader).toContain('vec3 transformed = vec3(1.0);');
        expect(shader.vertexShader).toContain('vPlanetHorizonWorldPos');
        expect(shader.vertexShader).toContain('instanceMatrix');
        expect(shader.fragmentShader).toContain('planetHorizonVisibility()');
        expect(shader.fragmentShader).toContain('reflectedLight.directDiffuse *= planetHorizon;');
        expect(shader.fragmentShader).toContain('skyFillIrradiance( geometryNormal )');
        expect(shader.uniforms.uPlanetHorizonCenter).toBe(horizon.uniforms.center);
        expect(shader.uniforms.uPlanetHorizonRadius).toBe(horizon.uniforms.radius);
        expect(shader.uniforms.uPlanetHorizonSunDir).toBe(horizon.uniforms.sunDir);
        expect(shader.uniforms.uPlanetHorizonStarSin).toBe(horizon.uniforms.starSin);
        expect(shader.uniforms.uPlanetHorizonStarCos).toBe(horizon.uniforms.starCos);

        const unlit = new THREE.MeshBasicMaterial();
        applyPlanetHorizonOcclusion(unlit, horizon);
        const basicShader = {
            uniforms: {},
            vertexShader: '#include <common>\n#include <project_vertex>',
            fragmentShader: '',
        };
        unlit.onBeforeCompile(basicShader as never, {} as never);
        expect(basicShader.uniforms).toEqual({});
    });
});
