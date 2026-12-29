import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
    applySkyFill,
    SkyFillLight,
    skyFillIrradiance,
} from '../../src/render/SkyFillLight';
import type { Atmosphere, Body } from '../../src/sim/body';

const EARTHLIKE: Atmosphere = { rho0: 1.2, H: 5000, top: 100000 };
const OLIVE: [number, number, number] = [0.15, 0.275, 0.042];

const sum = (c: [number, number, number]): number => c[0] + c[1] + c[2];

describe('skyFillIrradiance', () => {
    it('is zero without an atmosphere or above its top', () => {
        expect(skyFillIrradiance(null, 0, 1, OLIVE)).toEqual({
            sky: [0, 0, 0],
            ground: [0, 0, 0],
        });
        expect(skyFillIrradiance(EARTHLIKE, 100000, 1, OLIVE).sky).toEqual([0, 0, 0]);
        expect(skyFillIrradiance(EARTHLIKE, 1e9, 1, OLIVE).ground).toEqual([0, 0, 0]);
    });

    it('is zero at night and grows through twilight into daylight', () => {
        expect(sum(skyFillIrradiance(EARTHLIKE, 0, -0.5, OLIVE).sky)).toBe(0);
        const twilight = sum(skyFillIrradiance(EARTHLIKE, 0, -0.05, OLIVE).sky);
        const day = sum(skyFillIrradiance(EARTHLIKE, 0, 0.5, OLIVE).sky);
        expect(twilight).toBeGreaterThan(0);
        expect(twilight).toBeLessThan(day);
    });

    it('fades with altitude following the atmosphere density scale height', () => {
        const sea = sum(skyFillIrradiance(EARTHLIKE, 0, 0.5, OLIVE).sky);
        const atH = sum(skyFillIrradiance(EARTHLIKE, EARTHLIKE.H, 0.5, OLIVE).sky);
        const high = sum(skyFillIrradiance(EARTHLIKE, 5 * EARTHLIKE.H, 0.5, OLIVE).sky);
        expect(atH / sea).toBeGreaterThan(0.3);
        expect(atH / sea).toBeLessThan(0.45);
        expect(high).toBeLessThan(atH);
        expect(high).toBeGreaterThan(0);
    });

    it('tints the sky by Rayleigh scattering and the bounce by the ground albedo', () => {
        const fill = skyFillIrradiance(EARTHLIKE, 0, 0.5, OLIVE);
        expect(fill.sky[2]).toBeGreaterThan(fill.sky[1]);
        expect(fill.sky[1]).toBeGreaterThan(fill.sky[0]);
        expect(fill.ground[1]).toBeGreaterThan(fill.ground[0]);
        expect(fill.ground[0]).toBeGreaterThan(fill.ground[2]);

        const redSky = skyFillIrradiance(
            { ...EARTHLIKE, rayleighBetaScale: [10, 1, 1] },
            0,
            0.5,
            OLIVE
        );
        expect(redSky.sky[0]).toBeGreaterThan(redSky.sky[2]);

        const darkGround = skyFillIrradiance(EARTHLIKE, 0, 0.5, [0.01, 0.02, 0.01]);
        expect(sum(darkGround.ground)).toBeLessThan(sum(fill.ground));
        expect(darkGround.sky).toEqual(fill.sky);
    });
});

describe('SkyFillLight', () => {
    const body = {
        id: '1a',
        kind: 'planet',
        atmosphere: EARTHLIKE,
        appearance: { color: 0x6b8f3a },
    } as Body;

    it('pushes atmosphere-driven colors and the local up direction into shared uniforms', () => {
        const light = new SkyFillLight();
        light.update(body, 0, { x: 0, y: 1, z: 0 }, { x: 0, y: 1, z: 0 });
        expect(light.uniforms.sky.value.b).toBeGreaterThan(light.uniforms.sky.value.r);
        expect(light.uniforms.sky.value.r + light.uniforms.sky.value.b).toBeGreaterThan(0);
        expect(light.uniforms.ground.value.getHex()).not.toBe(0);
        expect(light.uniforms.up.value.toArray()).toEqual([0, 1, 0]);

        light.update(body, 100000, { x: 0, y: 1, z: 0 }, { x: 0, y: 1, z: 0 });
        expect(light.uniforms.sky.value.getHex()).toBe(0);
        expect(light.uniforms.ground.value.getHex()).toBe(0);
    });

    it('injects hemisphere irradiance into lit materials without touching distant-body materials', () => {
        const light = new SkyFillLight();
        const terrain = new THREE.MeshStandardMaterial();
        const before: number[] = [];
        terrain.onBeforeCompile = (shader) => {
            shader.vertexShader = 'previous';
            before.push(1);
        };
        const baseKey = terrain.customProgramCacheKey();
        applySkyFill(terrain, light);
        applySkyFill(terrain, light);
        expect(terrain.customProgramCacheKey()).toBe(`skyfill|${baseKey}`);

        const shader = {
            uniforms: {} as Record<string, THREE.IUniform>,
            vertexShader: '#include <common>',
            fragmentShader: '#include <common>\n#include <lights_fragment_end>',
        };
        terrain.onBeforeCompile(shader as never, {} as never);
        expect(before).toHaveLength(1);
        expect(shader.vertexShader).toBe('previous');
        expect(shader.uniforms.uSkyFillSky).toBe(light.uniforms.sky);
        expect(shader.uniforms.uSkyFillGround).toBe(light.uniforms.ground);
        expect(shader.uniforms.uSkyFillUp).toBe(light.uniforms.up);
        expect(shader.fragmentShader).toContain('skyFillIrradiance( geometryNormal )');
        expect(shader.fragmentShader.match(/uniform vec3 uSkyFillSky/g)).toHaveLength(1);

        const untouchable = new THREE.MeshStandardMaterial();
        applySkyFill(untouchable, light);
        const basicShader = { uniforms: {}, vertexShader: '', fragmentShader: '' };
        untouchable.onBeforeCompile(basicShader as never, {} as never);
        expect(basicShader.uniforms).toEqual({});
        expect(basicShader.fragmentShader).toBe('');
    });
});
