import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
    applySunVisibility,
    SunEclipse,
    sunVisibility,
    type EclipseOccluder,
} from '../../src/render/SunEclipse';
import { applySkyFill, SkyFillLight } from '../../src/render/SkyFillLight';

const STAR_DISTANCE = 1.5e10;
const STAR_RADIUS = 6.96e7;
const PLANET_RADIUS = 6.371e5;

function geometry(separation: number, bodyDistance: number): EclipseOccluder {
    return {
        position: {
            x: bodyDistance * Math.cos(separation),
            y: bodyDistance * Math.sin(separation),
            z: 0,
        },
        radius: PLANET_RADIUS,
    };
}

describe('sunVisibility', () => {
    const star = { x: STAR_DISTANCE, y: 0, z: 0 };
    const origin = { x: 0, y: 0, z: 0 };

    it('is one without occluders and zero with a body fully covering the star', () => {
        expect(sunVisibility(origin, star, STAR_RADIUS, [])).toBe(1);
        const bodyDistance = 2 * PLANET_RADIUS;
        expect(sunVisibility(origin, star, STAR_RADIUS, [geometry(0, bodyDistance)])).toBe(0);
        // The penumbra exists on both sides of the umbra edge, scaling with the
        // finite star angular size rather than a fixed ramp.
        const bodyAngular = Math.asin(PLANET_RADIUS / bodyDistance);
        const starAngular = Math.asin(STAR_RADIUS / STAR_DISTANCE);
        expect(
            sunVisibility(origin, star, STAR_RADIUS, [
                geometry(bodyAngular + 2 * starAngular, bodyDistance),
            ])
        ).toBe(1);
        expect(
            sunVisibility(origin, star, STAR_RADIUS, [
                geometry(bodyAngular - 2 * starAngular, bodyDistance),
            ])
        ).toBe(0);
    });

    it('is about half covered when the star center sits on the occluder limb', () => {
        const bodyDistance = 2 * PLANET_RADIUS;
        const bodyAngular = Math.asin(PLANET_RADIUS / bodyDistance);
        const partial = sunVisibility(origin, star, STAR_RADIUS, [
            geometry(bodyAngular, bodyDistance),
        ]);
        expect(partial).toBeGreaterThan(0.4);
        expect(partial).toBeLessThan(0.6);
    });

    it('treats a surface observer as day on the lit side, night on the dark side and sunrise on the horizon', () => {
        const surface = { x: PLANET_RADIUS, y: 0, z: 0 };
        const planet = { position: origin, radius: PLANET_RADIUS };
        const dayStar = { x: PLANET_RADIUS + STAR_DISTANCE, y: 0, z: 0 };
        expect(sunVisibility(surface, dayStar, STAR_RADIUS, [planet])).toBe(1);
        const nightStar = { x: PLANET_RADIUS - STAR_DISTANCE, y: 0, z: 0 };
        expect(sunVisibility(surface, nightStar, STAR_RADIUS, [planet])).toBe(0);
        const horizonStar = { x: PLANET_RADIUS, y: -STAR_DISTANCE, z: 0 };
        const sunrise = sunVisibility(surface, horizonStar, STAR_RADIUS, [planet]);
        expect(sunrise).toBeGreaterThan(0.4);
        expect(sunrise).toBeLessThan(0.6);
    });

    it('lets nearer occluders dominate and accepts multiple bodies', () => {
        const bodyDistance = 2 * PLANET_RADIUS;
        const bodyAngular = Math.asin(PLANET_RADIUS / bodyDistance);
        const moon: EclipseOccluder = {
            position: { x: bodyDistance * Math.cos(bodyAngular + 0.01), y: 0.5e6, z: 0 },
            radius: 1e5,
        };
        const eclipsed = sunVisibility(origin, star, STAR_RADIUS, [
            geometry(0, bodyDistance),
            moon,
        ]);
        expect(eclipsed).toBe(0);
    });
});

describe('SunEclipse', () => {
    it('writes the visibility into its shared uniform', () => {
        const eclipse = new SunEclipse();
        const starPos = { x: 1.5e10, y: 0, z: 0 };
        const planet = { position: { x: 0, y: 0, z: 0 }, radius: PLANET_RADIUS };
        eclipse.update({ x: -2 * PLANET_RADIUS, y: 0, z: 0 }, starPos, STAR_RADIUS, [planet]);
        expect(eclipse.uniform.value).toBe(0);
        eclipse.update({ x: 2 * PLANET_RADIUS, y: 0, z: 0 }, starPos, STAR_RADIUS, [planet]);
        expect(eclipse.uniform.value).toBe(1);
    });

    it('scales only direct lighting in injected shaders and composes with sky fill', () => {
        const eclipse = new SunEclipse();
        const skyFill = new SkyFillLight();
        const material = new THREE.MeshStandardMaterial();
        let previousRuns = 0;
        material.onBeforeCompile = (shader) => {
            shader.vertexShader = 'previous';
            previousRuns++;
        };
        applySkyFill(material, skyFill);
        applySunVisibility(material, eclipse);
        applySunVisibility(material, eclipse);
        expect(material.customProgramCacheKey()).toContain('sunvisibility|');
        expect(material.customProgramCacheKey()).toContain('skyfill|');

        const shader = {
            uniforms: {} as Record<string, THREE.IUniform>,
            vertexShader: '#include <common>',
            fragmentShader: '#include <common>\n#include <lights_fragment_end>',
        };
        material.onBeforeCompile(shader as never, {} as never);
        expect(previousRuns).toBe(1);
        expect(shader.vertexShader).toBe('previous');
        expect(shader.uniforms.uSunVisibility).toBe(eclipse.uniform);
        expect(shader.uniforms.uSkyFillSky).toBe(skyFill.uniforms.sky);
        expect(shader.fragmentShader).toContain('reflectedLight.directDiffuse *= uSunVisibility;');
        expect(shader.fragmentShader).toContain('reflectedLight.directSpecular *= uSunVisibility;');
        expect(shader.fragmentShader).toContain('skyFillIrradiance( geometryNormal )');
        expect(shader.fragmentShader.match(/uSunVisibility/g)).toHaveLength(3);

        const unlit = new THREE.MeshBasicMaterial();
        applySunVisibility(unlit, eclipse);
        const basicShader = { uniforms: {}, vertexShader: '', fragmentShader: '' };
        unlit.onBeforeCompile(basicShader as never, {} as never);
        expect(basicShader.uniforms).toEqual({});
    });
});
