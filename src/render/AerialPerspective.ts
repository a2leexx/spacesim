import * as THREE from 'three';
import type { Body } from '../sim/body';
import { len, sub, type Vec3 } from '../sim/vec3';
import { atmosphereScatteringColors } from './atmosphereView';

// Rayleigh and Mie are integrated as single scattering along the view ray with
// four Gauss-Legendre samples over the lowest four scale heights. The sun path
// uses a Chapman-like airmass factor and the planet-horizon disk test; twilight
// in-scatter fades smoothly into the night side.
const EFFECTIVE_HEIGHTS = 4;
const SUN_IRRADIANCE = 1.5;

// Gauss-Legendre nodes and weights on [0, 1] (four-point rule).
export const AERIAL_NODES = [0.0694318442, 0.3300094782, 0.6699905218, 0.9305681558] as const;
export const AERIAL_WEIGHTS = [0.1739274226, 0.3260725774, 0.3260725774, 0.1739274226] as const;

// Keeps the continued below-horizon airmass from hitting a pole: for Mie
// (m0M = 2 m0R) the unclamped denominator crosses zero near c = -0.117 and
// turns sun transmittance into a hard wall that four samples cannot resolve.
export const AERIAL_AIRMASS_D_MIN = 0.2;

// Plane-parallel sec(z) blended into the spherical horizon column. For cosZenith
// < 0 (sun below the local horizon at altitude, still visible over the planet
// limb) continue the airmass downward so sun transmittance keeps falling instead
// of freezing at m0.
export function aerialAirMassValue(cosZenith: number, m0: number): number {
    if (cosZenith >= 0) return m0 / (1 + (m0 - 1) * Math.min(cosZenith, 1));
    const d = Math.max(1 + 0.3 * cosZenith * m0, AERIAL_AIRMASS_D_MIN);
    return m0 / (d * d);
}

export class AerialPerspective {
    readonly uniforms = {
        center: { value: new THREE.Vector3() },
        radius: { value: 0 },
        top: { value: 0 },
        height: { value: 1 },
        betaR: { value: new THREE.Vector3() },
        betaM: { value: new THREE.Vector3() },
        mieG: { value: 0.76 },
        sunDir: { value: new THREE.Vector3(0, 1, 0) },
        starSin: { value: 0 },
        starCos: { value: 1 },
        cameraDensity: { value: 0 },
        entryDensity: { value: 0 },
        sunIrradiance: { value: SUN_IRRADIANCE },
    };

    update(
        body: Body,
        center: Vec3,
        sunDir: Vec3,
        cameraPosition: Vec3,
        starAngularRadius: number
    ): void {
        this.uniforms.center.value.set(center.x, center.y, center.z);
        this.uniforms.radius.value = body.radius;
        this.uniforms.sunDir.value.set(sunDir.x, sunDir.y, sunDir.z);
        this.uniforms.starSin.value = Math.sin(starAngularRadius);
        this.uniforms.starCos.value = Math.cos(starAngularRadius);
        const atm = body.atmosphere;
        if (!atm) {
            this.uniforms.top.value = body.radius;
            this.uniforms.height.value = 1;
            this.uniforms.betaR.value.set(0, 0, 0);
            this.uniforms.betaM.value.set(0, 0, 0);
            this.uniforms.cameraDensity.value = 0;
            this.uniforms.entryDensity.value = 0;
            return;
        }
        const height = Math.max(atm.H, 1);
        const effectiveHeight = Math.min(atm.top, EFFECTIVE_HEIGHTS * height);
        this.uniforms.top.value = body.radius + effectiveHeight;
        this.uniforms.height.value = height;
        const { betaR, betaM, mieG } = atmosphereScatteringColors(atm);
        this.uniforms.betaR.value.set(betaR[0], betaR[1], betaR[2]);
        this.uniforms.betaM.value.set(betaM[0], betaM[1], betaM[2]);
        this.uniforms.mieG.value = mieG;
        const cameraAltitude = Math.max(len(sub(cameraPosition, center)) - body.radius, 0);
        this.uniforms.cameraDensity.value = Math.exp(-cameraAltitude / height);
        this.uniforms.entryDensity.value = Math.exp(-effectiveHeight / height);
    }
}

const AERIAL_GLSL = /* glsl */ `
uniform vec3 uAerialCenter;
uniform float uAerialRadius;
uniform float uAerialTop;
uniform float uAerialHeight;
uniform vec3 uAerialBetaR;
uniform vec3 uAerialBetaM;
uniform float uAerialMieG;
uniform vec3 uAerialSunDir;
uniform float uAerialStarSin;
uniform float uAerialStarCos;
uniform float uAerialCameraDensity;
uniform float uAerialEntryDensity;
uniform float uAerialSunIrradiance;
varying vec3 vAerialWorldPos;

const float AERIAL_PI = 3.141592653589793;
const float AERIAL_AIRMASS_D_MIN = ${AERIAL_AIRMASS_D_MIN};
// The finite-star penumbra is widened to at least the quadrature footprint so
// the four samples cannot step across a narrow shadow edge.
const float AERIAL_PENUMBRA_BLUR_K = 0.4;
const float AERIAL_MAX_PENUMBRA_BLUR = 0.08;
const float AERIAL_COS_PLANET_FLOOR = 0.1;

// Gauss-Legendre nodes and weights on [0, 1] (four-point rule).
float aerialNode(int i) {
    if (i == 0) return ${AERIAL_NODES[0]};
    if (i == 1) return ${AERIAL_NODES[1]};
    if (i == 2) return ${AERIAL_NODES[2]};
    return ${AERIAL_NODES[3]};
}

float aerialWeight(int i) {
    if (i == 0) return ${AERIAL_WEIGHTS[0]};
    if (i == 1) return ${AERIAL_WEIGHTS[1]};
    if (i == 2) return ${AERIAL_WEIGHTS[2]};
    return ${AERIAL_WEIGHTS[3]};
}

float aerialPhaseRayleigh(float mu) {
    return 3.0 / (16.0 * AERIAL_PI) * (1.0 + mu * mu);
}

float aerialPhaseMie(float mu, float g) {
    float den = max(1.0 + g * g - 2.0 * g * mu, 1e-4);
    return 3.0 / (8.0 * AERIAL_PI) * ((1.0 - g * g) * (1.0 + mu * mu)) /
        ((2.0 + g * g) * den * sqrt(den));
}

// Plane-parallel sec(z) blended into the spherical horizon column so the
// sunlight air mass stays finite and smooth near the terminator.
float aerialAirMass(float cosZenith, float m0) {
    if (cosZenith >= 0.0) {
        return m0 / (1.0 + (m0 - 1.0) * min(cosZenith, 1.0));
    }
    float d = max(1.0 + 0.3 * cosZenith * m0, AERIAL_AIRMASS_D_MIN);
    return m0 / (d * d);
}

float aerialVisibility(vec3 up, vec3 dir, float r, float sunElevation, float ratio, float cosPlanet, float pathLength) {
    float upDir = dot(up, dir);
    float sunElevationSlope =
        (dot(dir, uAerialSunDir) - sunElevation * upDir) / max(r, 1.0);
    float cosPlanetSlope =
        ratio * ratio * upDir /
        (max(r, 1.0) * max(cosPlanet, AERIAL_COS_PLANET_FLOOR));
    float clearanceSlope = sunElevationSlope + uAerialStarCos * cosPlanetSlope;
    float penumbraBlur = min(
        abs(clearanceSlope) * pathLength * AERIAL_PENUMBRA_BLUR_K,
        AERIAL_MAX_PENUMBRA_BLUR
    );
    float penumbraHalf = max(max(ratio * uAerialStarSin, penumbraBlur), 1e-5);
    float horizonCenter = -cosPlanet * uAerialStarCos;
    return smoothstep(
        horizonCenter - penumbraHalf,
        horizonCenter + penumbraHalf,
        sunElevation
    );
}

void aerialPerspective(vec3 worldPos, out vec3 inscatter, out vec3 transmittance) {
    inscatter = vec3(0.0);
    transmittance = vec3(1.0);
    vec3 delta = worldPos - cameraPosition;
    float rayLength = length(delta);
    if (rayLength < 1e-3) return;
    vec3 dir = delta / rayLength;
    vec3 oc = cameraPosition - uAerialCenter;

    float tStart;
    float startRhoR;
    if (length(oc) <= uAerialTop) {
        tStart = 0.0;
        startRhoR = uAerialCameraDensity;
    } else {
        float b = dot(oc, dir);
        float c = dot(oc, oc) - uAerialTop * uAerialTop;
        float disc = b * b - c;
        if (disc <= 0.0) return;
        tStart = -b - sqrt(disc);
        if (tStart >= rayLength) return;
        startRhoR = uAerialEntryDensity;
    }
    float pathLength = rayLength - tStart;
    vec3 startPos = cameraPosition + dir * tStart;
    float startRhoM = startRhoR * startRhoR;
    startRhoM *= startRhoM;

    float mu = dot(dir, uAerialSunDir);
    float phaseR = aerialPhaseRayleigh(mu);
    float phaseM = aerialPhaseMie(mu, uAerialMieG);
    float heightM = uAerialHeight * 0.25;
    float invH = 1.0 / uAerialHeight;

    vec3 accumulation = vec3(0.0);
    float totLenR = 0.0;
    float totLenM = 0.0;
    float viewLenR = 0.0;
    float viewLenM = 0.0;
    float prevT = 0.0;
    float prevRhoR = startRhoR;
    float prevRhoM = startRhoM;

    for (int i = 0; i < 4; i++) {
        float t = aerialNode(i);
        float w = aerialWeight(i);
        vec3 p = startPos + dir * (t * pathLength);
        vec3 rel = p - uAerialCenter;
        float r = length(rel);
        float altitude = max(r - uAerialRadius, 0.0);
        vec3 up = rel / max(r, 1.0);

        float rhoR = exp(-altitude * invH);
        float rhoM = rhoR * rhoR;
        rhoM *= rhoM;

        float ds = (t - prevT) * pathLength;
        viewLenR += 0.5 * (prevRhoR + rhoR) * ds;
        viewLenM += 0.5 * (prevRhoM + rhoM) * ds;
        prevT = t;
        prevRhoR = rhoR;
        prevRhoM = rhoM;
        totLenR += w * rhoR;
        totLenM += w * rhoM;

        float sunElevation = dot(up, uAerialSunDir);
        float ratio = clamp(uAerialRadius / max(r, 1.0), 0.0, 1.0);
        float cosPlanet = sqrt(max(0.0, 1.0 - ratio * ratio));
        float sunVisible = aerialVisibility(
            up,
            dir,
            r,
            sunElevation,
            ratio,
            cosPlanet,
            pathLength
        );

        float x = max(r, 1.0) * invH;
        float m0R = sqrt(AERIAL_PI * x * 0.5);
        float mR = aerialAirMass(sunElevation, m0R);
        float mM = aerialAirMass(sunElevation, 2.0 * m0R);
        float coefR = uAerialHeight * rhoR * mR + viewLenR;
        float coefM = heightM * rhoM * mM + viewLenM;
        vec3 att = exp(-(uAerialBetaR * coefR + uAerialBetaM * coefM));

        vec3 scattering =
            uAerialBetaR * (rhoR * phaseR) + uAerialBetaM * (rhoM * phaseM);
        accumulation += scattering * att * (sunVisible * w);
    }

    transmittance = exp(
        -(uAerialBetaR * (pathLength * totLenR) + uAerialBetaM * (pathLength * totLenM))
    );
    inscatter = accumulation * (pathLength * uAerialSunIrradiance);
}
`;

const AERIAL_VERTEX_DECL = /* glsl */ `
varying vec3 vAerialWorldPos;
`;

const AERIAL_VERTEX_CALL = /* glsl */ `
vec4 aerialPos = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
aerialPos = instanceMatrix * aerialPos;
#endif
vAerialWorldPos = ( modelMatrix * aerialPos ).xyz;
#include <project_vertex>`;

const AERIAL_FRAGMENT_CALL = /* glsl */ `
#include <opaque_fragment>
vec3 aerialInscatter;
vec3 aerialTransmittance;
aerialPerspective(vAerialWorldPos, aerialInscatter, aerialTransmittance);
gl_FragColor.rgb = gl_FragColor.rgb * aerialTransmittance + aerialInscatter;`;

// Adds single-scattering aerial perspective (Rayleigh + Mie, sun transmittance
// and planet shadow) to a lit surface material.
export function applyAerialPerspective(
    material: THREE.Material,
    perspective: AerialPerspective
): void {
    if (material.userData.aerialPerspectiveApplied) return;
    const previousCompile = material.onBeforeCompile;
    const previousKey = material.customProgramCacheKey();
    material.onBeforeCompile = (shader, renderer) => {
        previousCompile.call(material, shader, renderer);
        if (
            !shader.vertexShader.includes('#include <project_vertex>') ||
            !shader.fragmentShader.includes('#include <opaque_fragment>')
        ) {
            return;
        }
        shader.uniforms.uAerialCenter = perspective.uniforms.center;
        shader.uniforms.uAerialRadius = perspective.uniforms.radius;
        shader.uniforms.uAerialTop = perspective.uniforms.top;
        shader.uniforms.uAerialHeight = perspective.uniforms.height;
        shader.uniforms.uAerialBetaR = perspective.uniforms.betaR;
        shader.uniforms.uAerialBetaM = perspective.uniforms.betaM;
        shader.uniforms.uAerialMieG = perspective.uniforms.mieG;
        shader.uniforms.uAerialSunDir = perspective.uniforms.sunDir;
        shader.uniforms.uAerialStarSin = perspective.uniforms.starSin;
        shader.uniforms.uAerialStarCos = perspective.uniforms.starCos;
        shader.uniforms.uAerialCameraDensity = perspective.uniforms.cameraDensity;
        shader.uniforms.uAerialEntryDensity = perspective.uniforms.entryDensity;
        shader.uniforms.uAerialSunIrradiance = perspective.uniforms.sunIrradiance;
        shader.vertexShader = shader.vertexShader
            .replace('#include <common>', `#include <common>\n${AERIAL_VERTEX_DECL}`)
            .replace('#include <project_vertex>', AERIAL_VERTEX_CALL);
        shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', `#include <common>\n${AERIAL_GLSL}`)
            .replace('#include <opaque_fragment>', AERIAL_FRAGMENT_CALL);
    };
    material.customProgramCacheKey = () => `aerialperspective|${previousKey}`;
    material.userData.aerialPerspectiveApplied = true;
    material.needsUpdate = true;
}
