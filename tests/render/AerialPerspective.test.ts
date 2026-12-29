import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
    AERIAL_NODES,
    AERIAL_WEIGHTS,
    aerialAirMassValue,
    AerialPerspective,
    applyAerialPerspective,
} from '../../src/render/AerialPerspective';
import { applySkyFill, SkyFillLight } from '../../src/render/SkyFillLight';
import {
    applyPlanetHorizonOcclusion,
    PlanetHorizonOcclusion,
} from '../../src/render/PlanetHorizon';
import type { Body } from '../../src/sim/body';

const BODY_WITH_AIR = {
    id: '1a',
    kind: 'planet',
    radius: 637100,
    atmosphere: { rho0: 1.2, H: 5000, top: 100000 },
} as Body;

describe('aerialAirMassValue', () => {
    const m0 = 14.2;

    it('matches plane-parallel limits and keeps growing below the horizon', () => {
        expect(aerialAirMassValue(1, m0)).toBeCloseTo(1, 6);
        expect(aerialAirMassValue(0, m0)).toBeCloseTo(m0, 6);
        expect(aerialAirMassValue(-1e-6, m0)).toBeCloseTo(m0, 3);
        expect(aerialAirMassValue(-0.1, m0)).toBeGreaterThan(m0 * 2);
        const deep = aerialAirMassValue(-0.3, m0);
        expect(Number.isFinite(deep)).toBe(true);
        expect(deep).toBeGreaterThan(0);
        for (let c = -0.3; c < 1; c += 0.01) {
            expect(aerialAirMassValue(c + 0.01, m0)).toBeLessThanOrEqual(
                aerialAirMassValue(c, m0) + 1e-9
            );
        }
    });

    it('keeps the below-horizon growth bounded without a pole', () => {
        for (const scale of [10, 14.2, 20, 30]) {
            for (let c = -0.3; c < 1; c += 0.0005) {
                const ratio = aerialAirMassValue(c, scale) / aerialAirMassValue(c + 0.0005, scale);
                expect(ratio).toBeLessThan(1.2);
            }
        }
    });

    it('uses a unit-sum Gauss-Legendre rule on (0, 1)', () => {
        expect(AERIAL_WEIGHTS.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
        expect(AERIAL_NODES[0]).toBeGreaterThan(0);
        expect(AERIAL_NODES[3]).toBeLessThan(1);
        for (let i = 1; i < AERIAL_NODES.length; i++) {
            expect(AERIAL_NODES[i]).toBeGreaterThan(AERIAL_NODES[i - 1]);
        }
    });
});

describe('AerialPerspective', () => {
    it('derives Rayleigh/Mie coefficients, effective atmosphere shell and densities', () => {
        const aerial = new AerialPerspective();
        aerial.update(
            BODY_WITH_AIR,
            { x: 1, y: 2, z: 3 },
            { x: 0, y: 1, z: 0 },
            { x: 1, y: 2, z: 3 + 637100 + 5000 },
            0.005
        );
        expect(aerial.uniforms.center.value.toArray()).toEqual([1, 2, 3]);
        expect(aerial.uniforms.radius.value).toBe(637100);
        expect(aerial.uniforms.top.value).toBe(637100 + 4 * 5000);
        expect(aerial.uniforms.height.value).toBe(5000);
        expect(aerial.uniforms.betaR.value.z).toBeGreaterThan(aerial.uniforms.betaR.value.x);
        expect(aerial.uniforms.betaM.value.x).toBeGreaterThan(0);
        expect(aerial.uniforms.mieG.value).toBeGreaterThan(0);
        expect(aerial.uniforms.cameraDensity.value).toBeCloseTo(Math.exp(-1), 12);
        expect(aerial.uniforms.entryDensity.value).toBeCloseTo(Math.exp(-4), 12);
        expect(aerial.uniforms.sunDir.value.toArray()).toEqual([0, 1, 0]);
        expect(aerial.uniforms.starSin.value).toBeCloseTo(Math.sin(0.005), 12);
        expect(aerial.uniforms.starCos.value).toBeCloseTo(Math.cos(0.005), 12);
    });

    it('clears all scattering when the body has no atmosphere', () => {
        const aerial = new AerialPerspective();
        aerial.update(
            { ...BODY_WITH_AIR, atmosphere: null } as Body,
            { x: 0, y: 0, z: 0 },
            { x: 0, y: 1, z: 0 },
            { x: 0, y: 0, z: 637100 },
            0.005
        );
        expect(aerial.uniforms.top.value).toBe(637100);
        expect(aerial.uniforms.betaR.value.toArray()).toEqual([0, 0, 0]);
        expect(aerial.uniforms.betaM.value.toArray()).toEqual([0, 0, 0]);
        expect(aerial.uniforms.cameraDensity.value).toBe(0);
        expect(aerial.uniforms.entryDensity.value).toBe(0);
    });

    it('injects single-scattering aerial perspective and composes with sky fill and horizon', () => {
        const aerial = new AerialPerspective();
        const skyFill = new SkyFillLight();
        const horizon = new PlanetHorizonOcclusion();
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
        applyAerialPerspective(material, aerial);
        applyAerialPerspective(material, aerial);
        expect(material.customProgramCacheKey()).toContain('aerialperspective|');
        expect(material.customProgramCacheKey()).toContain('planethorizon|');
        expect(material.customProgramCacheKey()).toContain('skyfill|');

        const shader = {
            uniforms: {} as Record<string, THREE.IUniform>,
            vertexShader: '#include <common>\n#include <begin_vertex>\n#include <project_vertex>',
            fragmentShader:
                '#include <common>\n#include <lights_fragment_end>\n#include <opaque_fragment>',
        };
        material.onBeforeCompile(shader as never, {} as never);
        expect(previousRuns).toBe(1);
        expect(shader.vertexShader).toContain('vec3 transformed = vec3(1.0);');
        expect(shader.vertexShader).toContain('vPlanetHorizonWorldPos');
        expect(shader.vertexShader).toContain('vAerialWorldPos');
        expect(shader.fragmentShader).toContain('aerialPerspective(');
        expect(shader.fragmentShader).toContain('aerialPhaseRayleigh');
        expect(shader.fragmentShader).toContain('aerialPhaseMie');
        expect(shader.fragmentShader).toContain('aerialAirMass');
        expect(shader.fragmentShader).toContain('gl_FragColor.rgb = gl_FragColor.rgb *');
        expect(shader.fragmentShader).toContain('planetHorizonVisibility()');
        expect(shader.fragmentShader).toContain('skyFillIrradiance( geometryNormal )');
        expect(shader.uniforms.uAerialCenter).toBe(aerial.uniforms.center);
        expect(shader.uniforms.uAerialRadius).toBe(aerial.uniforms.radius);
        expect(shader.uniforms.uAerialTop).toBe(aerial.uniforms.top);
        expect(shader.uniforms.uAerialHeight).toBe(aerial.uniforms.height);
        expect(shader.uniforms.uAerialBetaR).toBe(aerial.uniforms.betaR);
        expect(shader.uniforms.uAerialBetaM).toBe(aerial.uniforms.betaM);
        expect(shader.uniforms.uAerialMieG).toBe(aerial.uniforms.mieG);
        expect(shader.uniforms.uAerialSunDir).toBe(aerial.uniforms.sunDir);
        expect(shader.uniforms.uAerialStarSin).toBe(aerial.uniforms.starSin);
        expect(shader.uniforms.uAerialStarCos).toBe(aerial.uniforms.starCos);
        expect(shader.uniforms.uAerialCameraDensity).toBe(aerial.uniforms.cameraDensity);
        expect(shader.uniforms.uAerialEntryDensity).toBe(aerial.uniforms.entryDensity);
        expect(shader.uniforms.uAerialSunIrradiance).toBe(aerial.uniforms.sunIrradiance);

        const unlit = new THREE.MeshBasicMaterial();
        applyAerialPerspective(unlit, aerial);
        const basicShader = {
            uniforms: {},
            vertexShader: '#include <common>\n#include <project_vertex>',
            fragmentShader: '',
        };
        unlit.onBeforeCompile(basicShader as never, {} as never);
        expect(basicShader.uniforms).toEqual({});
    });
});
