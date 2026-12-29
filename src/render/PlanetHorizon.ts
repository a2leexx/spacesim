import * as THREE from 'three';
import type { Vec3 } from '../sim/vec3';

export class PlanetHorizonOcclusion {
    readonly uniforms = {
        center: { value: new THREE.Vector3() },
        radius: { value: 0 },
        sunDir: { value: new THREE.Vector3(0, 1, 0) },
        starSin: { value: 0 },
        starCos: { value: 1 },
    };

    update(center: Vec3, radius: number, sunDir: Vec3, starAngularRadius: number): void {
        this.uniforms.center.value.set(center.x, center.y, center.z);
        this.uniforms.radius.value = radius;
        this.uniforms.sunDir.value.set(sunDir.x, sunDir.y, sunDir.z);
        this.uniforms.starSin.value = Math.sin(starAngularRadius);
        this.uniforms.starCos.value = Math.cos(starAngularRadius);
    }
}

const HORIZON_GLSL = /* glsl */ `
uniform vec3 uPlanetHorizonCenter;
uniform float uPlanetHorizonRadius;
uniform vec3 uPlanetHorizonSunDir;
uniform float uPlanetHorizonStarSin;
uniform float uPlanetHorizonStarCos;
varying vec3 vPlanetHorizonWorldPos;

// Angular separation between the planet limb and the star center is
// acos(-sunElevation); the star disk is hidden below (a - b), fully visible
// above (a + b), with a the planet angular radius from the fragment. Using
// cos(a +/- b) avoids acos/asin per fragment.
float planetHorizonVisibility() {
    vec3 rel = vPlanetHorizonWorldPos - uPlanetHorizonCenter;
    float r = length(rel);
    float ratio = clamp(uPlanetHorizonRadius / max(r, 1.0), 0.0, 1.0);
    float cosA = sqrt(max(0.0, 1.0 - ratio * ratio));
    float sunElevation = dot(rel / max(r, 1.0), uPlanetHorizonSunDir);
    float umbra = -(cosA * uPlanetHorizonStarCos + ratio * uPlanetHorizonStarSin);
    float light = ratio * uPlanetHorizonStarSin - cosA * uPlanetHorizonStarCos;
    return smoothstep(umbra, max(light, umbra + 1e-5), sunElevation);
}
`;

const HORIZON_VERTEX_DECL = /* glsl */ `
varying vec3 vPlanetHorizonWorldPos;
`;

const HORIZON_VERTEX_CALL = /* glsl */ `
vec4 planetHorizonPos = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
planetHorizonPos = instanceMatrix * planetHorizonPos;
#endif
vPlanetHorizonWorldPos = ( modelMatrix * planetHorizonPos ).xyz;
#include <project_vertex>`;

const HORIZON_FRAGMENT_CALL = /* glsl */ `
float planetHorizon = planetHorizonVisibility();
reflectedLight.directDiffuse *= planetHorizon;
reflectedLight.directSpecular *= planetHorizon;
#include <lights_fragment_end>`;

// Scales direct starlight on a surface material by planet-horizon visibility:
// slopes facing an already-set star go dark, while tall peaks whose local
// horizon still sees the finite solar disk keep their alpenglow.
export function applyPlanetHorizonOcclusion(
    material: THREE.Material,
    occlusion: PlanetHorizonOcclusion
): void {
    if (material.userData.planetHorizonApplied) return;
    const previousCompile = material.onBeforeCompile;
    const previousKey = material.customProgramCacheKey();
    material.onBeforeCompile = (shader, renderer) => {
        previousCompile.call(material, shader, renderer);
        if (
            !shader.vertexShader.includes('#include <project_vertex>') ||
            !shader.fragmentShader.includes('#include <lights_fragment_end>')
        ) {
            return;
        }
        shader.uniforms.uPlanetHorizonCenter = occlusion.uniforms.center;
        shader.uniforms.uPlanetHorizonRadius = occlusion.uniforms.radius;
        shader.uniforms.uPlanetHorizonSunDir = occlusion.uniforms.sunDir;
        shader.uniforms.uPlanetHorizonStarSin = occlusion.uniforms.starSin;
        shader.uniforms.uPlanetHorizonStarCos = occlusion.uniforms.starCos;
        shader.vertexShader = shader.vertexShader
            .replace('#include <common>', `#include <common>\n${HORIZON_VERTEX_DECL}`)
            .replace('#include <project_vertex>', HORIZON_VERTEX_CALL);
        shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', `#include <common>\n${HORIZON_GLSL}`)
            .replace('#include <lights_fragment_end>', HORIZON_FRAGMENT_CALL);
    };
    material.customProgramCacheKey = () => `planethorizon|${previousKey}`;
    material.userData.planetHorizonApplied = true;
    material.needsUpdate = true;
}
