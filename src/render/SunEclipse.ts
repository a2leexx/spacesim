import * as THREE from 'three';
import { dot, len, sub, type Vec3 } from '../sim/vec3';

export interface EclipseOccluder {
    position: Vec3;
    radius: number;
}

function clamp01(x: number): number {
    return Math.min(1, Math.max(0, x));
}

function clampUnit(x: number): number {
    return Math.min(1, Math.max(-1, x));
}

// Fraction of a disk of radius starAngular covered by a disk of radius
// occluderAngular whose centers are separated by `separation` (all radians).
function diskOccludedFraction(
    starAngular: number,
    occluderAngular: number,
    separation: number
): number {
    if (separation >= starAngular + occluderAngular) return 0;
    if (separation <= Math.abs(starAngular - occluderAngular)) {
        return occluderAngular >= starAngular
            ? 1
            : (occluderAngular * occluderAngular) / (starAngular * starAngular);
    }
    const a = occluderAngular;
    const b = starAngular;
    const d = separation;
    const a2 = a * a;
    const b2 = b * b;
    const cosA = clampUnit((d * d + a2 - b2) / (2 * d * a));
    const cosB = clampUnit((d * d + b2 - a2) / (2 * d * b));
    const radicand = (-d + a + b) * (d + a - b) * (d - a + b) * (d + a + b);
    const overlap =
        a2 * Math.acos(cosA) + b2 * Math.acos(cosB) - 0.5 * Math.sqrt(Math.max(0, radicand));
    return clamp01(overlap / (Math.PI * b2));
}

// Fraction of the star's apparent disk visible from `observer` after the
// occluders cover it. Uses real angular radii, so the penumbra transition width
// follows the finite solar disk instead of a hand-tuned ramp.
export function sunVisibility(
    observer: Vec3,
    starPosition: Vec3,
    starRadius: number,
    occluders: readonly EclipseOccluder[]
): number {
    const toStar = sub(starPosition, observer);
    const starDistance = len(toStar);
    if (starDistance <= 0) return 1;
    const starAngular = Math.asin(Math.min(1, Math.max(0, starRadius / starDistance)));
    if (starAngular <= 0) return 1;

    let visible = 1;
    for (const occluder of occluders) {
        const toBody = sub(occluder.position, observer);
        const bodyDistance = len(toBody);
        if (bodyDistance < occluder.radius) return 0;
        const bodyAngular = Math.asin(clamp01(occluder.radius / bodyDistance));
        const cosSeparation = clampUnit(dot(toStar, toBody) / (starDistance * bodyDistance));
        const separation = Math.acos(cosSeparation);
        visible *= 1 - diskOccludedFraction(starAngular, bodyAngular, separation);
        if (visible <= 0) return 0;
    }
    return clamp01(visible);
}

export class SunEclipse {
    readonly uniform: THREE.IUniform<number> = { value: 1 };

    update(
        observer: Vec3,
        starPosition: Vec3,
        starRadius: number,
        occluders: readonly EclipseOccluder[]
    ): void {
        this.uniform.value = sunVisibility(observer, starPosition, starRadius, occluders);
    }
}

const SUN_VISIBILITY_GLSL = /* glsl */ `
uniform float uSunVisibility;
`;

const SUN_VISIBILITY_CALL = /* glsl */ `
reflectedLight.directDiffuse *= uSunVisibility;
reflectedLight.directSpecular *= uSunVisibility;
#include <lights_fragment_end>`;

// Scales direct (star) lighting of a material by the analytic eclipse factor
// while leaving indirect sky fill and emissive terms untouched.
export function applySunVisibility(material: THREE.Material, eclipse: SunEclipse): void {
    if (material.userData.sunVisibilityApplied) return;
    const previousCompile = material.onBeforeCompile;
    const previousKey = material.customProgramCacheKey();
    material.onBeforeCompile = (shader, renderer) => {
        previousCompile.call(material, shader, renderer);
        if (!shader.fragmentShader.includes('#include <lights_fragment_end>')) return;
        shader.uniforms.uSunVisibility = eclipse.uniform;
        shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', `#include <common>\n${SUN_VISIBILITY_GLSL}`)
            .replace('#include <lights_fragment_end>', SUN_VISIBILITY_CALL);
    };
    material.customProgramCacheKey = () => `sunvisibility|${previousKey}`;
    material.userData.sunVisibilityApplied = true;
    material.needsUpdate = true;
}
