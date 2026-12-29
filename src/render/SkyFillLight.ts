import * as THREE from 'three';
import { density } from '../sim/atmosphere';
import type { Atmosphere, Body } from '../sim/body';
import type { Vec3 } from '../sim/vec3';
import { bodyColor } from './appearance';
import { atmosphereScatteringColors } from './atmosphereView';

// Sky fill replaces the indirect light a real atmosphere scatters onto shadowed
// surfaces. Strengths are relative to the directional sun intensity used by the
// flight scene, so the fill scales naturally when the sun is tuned.
const SKY_FILL_STRENGTH = 0.45;
const GROUND_BOUNCE_STRENGTH = 0.12;
const DAY_LOW = -0.18;
const DAY_HIGH = 0.12;
const MIE_WHITE_MIX = 0.15;

export interface SkyFillIrradiance {
    sky: [number, number, number];
    ground: [number, number, number];
}

const ZERO: SkyFillIrradiance = { sky: [0, 0, 0], ground: [0, 0, 0] };

function smoothstep(edge0: number, edge1: number, x: number): number {
    const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
}

// skyElevation = dot(unit sun direction, unit local up). Returns zero in vacuum,
// above the atmosphere top, and at night, so airless bodies and space stay dark.
export function skyFillIrradiance(
    atm: Atmosphere | null,
    altitude: number,
    sunElevation: number,
    groundAlbedo: readonly [number, number, number]
): SkyFillIrradiance {
    if (!atm || atm.rho0 <= 0) return ZERO;
    const relativeDensity = density(atm, altitude) / atm.rho0;
    if (relativeDensity <= 0) return ZERO;
    const daylight = smoothstep(DAY_LOW, DAY_HIGH, sunElevation);
    if (daylight <= 0) return ZERO;

    const { betaR } = atmosphereScatteringColors(atm);
    const maxBeta = Math.max(betaR[0], betaR[1], betaR[2]) || 1;
    const scale = SKY_FILL_STRENGTH * relativeDensity * daylight;
    const sky: [number, number, number] = [0, 0, 0];
    const ground: [number, number, number] = [0, 0, 0];
    for (let i = 0; i < 3; i++) {
        const rayleigh = betaR[i] / maxBeta;
        sky[i] = (rayleigh * (1 - MIE_WHITE_MIX) + MIE_WHITE_MIX) * scale;
        ground[i] = groundAlbedo[i] * GROUND_BOUNCE_STRENGTH * relativeDensity * daylight;
    }
    return { sky, ground };
}

export class SkyFillLight {
    readonly uniforms = {
        sky: { value: new THREE.Color(0, 0, 0) },
        ground: { value: new THREE.Color(0, 0, 0) },
        up: { value: new THREE.Vector3(0, 1, 0) },
    };
    private albedoBodyId: string | null = null;
    private albedo: [number, number, number] = [0, 0, 0];

    update(body: Body, altitude: number, sunDir: Vec3, up: Vec3): void {
        if (this.albedoBodyId !== body.id) {
            this.albedoBodyId = body.id;
            const color = new THREE.Color(bodyColor(body));
            this.albedo = [color.r, color.g, color.b];
        }
        const sunElevation = sunDir.x * up.x + sunDir.y * up.y + sunDir.z * up.z;
        const fill = skyFillIrradiance(body.atmosphere, altitude, sunElevation, this.albedo);
        this.uniforms.sky.value.setRGB(fill.sky[0], fill.sky[1], fill.sky[2]);
        this.uniforms.ground.value.setRGB(fill.ground[0], fill.ground[1], fill.ground[2]);
        this.uniforms.up.value.set(up.x, up.y, up.z);
    }
}

const SKY_FILL_GLSL = /* glsl */ `
uniform vec3 uSkyFillSky;
uniform vec3 uSkyFillGround;
uniform vec3 uSkyFillUp;
vec3 skyFillIrradiance( vec3 viewNormal ) {
    vec3 worldNormal = transformDirectionByInverseViewMatrix( viewNormal, viewMatrix );
    float weight = 0.5 * dot( worldNormal, uSkyFillUp ) + 0.5;
    return mix( uSkyFillGround, uSkyFillSky, weight );
}
`;

const SKY_FILL_CALL = /* glsl */ `#if defined( RE_IndirectDiffuse )
irradiance += skyFillIrradiance( geometryNormal );
#endif
#include <lights_fragment_end>`;

// Adds the atmosphere-driven hemisphere fill to a lit material without a scene
// light, which would also illuminate distant bodies in the same scene.
export function applySkyFill(material: THREE.Material, light: SkyFillLight): void {
    if (material.userData.skyFillApplied) return;
    const previousCompile = material.onBeforeCompile;
    const previousKey = material.customProgramCacheKey();
    material.onBeforeCompile = (shader, renderer) => {
        previousCompile.call(material, shader, renderer);
        if (!shader.fragmentShader.includes('#include <lights_fragment_end>')) return;
        shader.uniforms.uSkyFillSky = light.uniforms.sky;
        shader.uniforms.uSkyFillGround = light.uniforms.ground;
        shader.uniforms.uSkyFillUp = light.uniforms.up;
        shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', `#include <common>\n${SKY_FILL_GLSL}`)
            .replace('#include <lights_fragment_end>', SKY_FILL_CALL);
    };
    material.customProgramCacheKey = () => `skyfill|${previousKey}`;
    material.userData.skyFillApplied = true;
    material.needsUpdate = true;
}
