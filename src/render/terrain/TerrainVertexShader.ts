import * as THREE from 'three';
import { LEAF_GRID } from '../../sim/planetGrid';
import {
    OCEAN_NORMAL_TILE_METERS,
    oceanFragmentSwellSlopeGLSL,
    oceanSwellSumGLSL,
    orthonormalOceanBasis,
} from './oceanWaveParameters';
import { OCEAN_FACE_SEAM_SPAN, oceanFaceUvGLSL } from './oceanFaceUv';

export const GRID = LEAF_GRID;
export const BORDER = 1;
export const SLOT_SIZE = GRID + 1 + 2 * BORDER;

export const CUBE_GLSL = /* glsl */ `
const int GRID_STEPS = ${GRID};
const int SLOT_BORDER = ${BORDER};
const int FACE_POS_X = 0, FACE_NEG_X = 1, FACE_POS_Y = 2;
const int FACE_NEG_Y = 3, FACE_POS_Z = 4;
vec3 faceAxes(int face, vec2 p) {
    if (face == FACE_POS_X) return vec3(0.0, p.y, -p.x);
    if (face == FACE_NEG_X) return vec3(0.0, p.y, p.x);
    if (face == FACE_POS_Y) return vec3(p.x, 0.0, -p.y);
    if (face == FACE_NEG_Y) return vec3(p.x, 0.0, p.y);
    if (face == FACE_POS_Z) return vec3(p.x, p.y, 0.0);
    return vec3(-p.x, p.y, 0.0);
}
vec3 faceNormal(int face) {
    if (face == FACE_POS_X) return vec3(1.0, 0.0, 0.0);
    if (face == FACE_NEG_X) return vec3(-1.0, 0.0, 0.0);
    if (face == FACE_POS_Y) return vec3(0.0, 1.0, 0.0);
    if (face == FACE_NEG_Y) return vec3(0.0, -1.0, 0.0);
    if (face == FACE_POS_Z) return vec3(0.0, 0.0, 1.0);
    return vec3(0.0, 0.0, -1.0);
}
vec3 cubePoint(int face, vec2 uv) {
    return faceNormal(face) + faceAxes(face, 2.0 * uv - 1.0);
}
`;

const VERTEX_GLSL = /* glsl */ `
${CUBE_GLSL}
attribute vec4 terrainTile;
attribute vec3 terrainSlot;
uniform sampler2D uTerrainHeight;
uniform float uTerrainRadius;
uniform float uOceanFloor;
const int EDGE_LEFT = 1, EDGE_RIGHT = 2, EDGE_BOTTOM = 4, EDGE_TOP = 8;
const int BASE_LEVEL = 0;
const ivec2 STEP_U = ivec2(1, 0), STEP_V = ivec2(0, 1);

vec3 tileOffset(ivec2 ij, float h) {
    int face = int(terrainTile.x);
    float size = terrainTile.w;
    vec3 q0 = cubePoint(face, terrainTile.yz + 0.5 * size);
    vec2 offset = vec2(ij) / float(GRID_STEPS) - 0.5;
    vec3 dq = faceAxes(face, 2.0 * size * offset);
    vec3 q = q0 + dq;
    float l0 = length(q0), l = length(q);
    vec3 dd = dq / l - q0 * (2.0 * dot(q0, dq) + dot(dq, dq)) / (l*l0*(l+l0));
    return uTerrainRadius * dd + h * (q / l);
}
vec3 terrainTileOffset(ivec2 ij) {
    ivec2 texel = ivec2(terrainSlot.xy) + ivec2(SLOT_BORDER) + ij;
    float h = max(texelFetch(uTerrainHeight, texel, BASE_LEVEL).r, uOceanFloor);
    return tileOffset(ij, h);
}
vec3 terrainPosition(ivec2 ij) {
    int mask = int(terrainSlot.z);
    if (ij.y % 2 != 0 && ((ij.x == 0 && (mask & EDGE_LEFT) != 0) ||
                          (ij.x == GRID_STEPS && (mask & EDGE_RIGHT) != 0))) {
        return 0.5 * (terrainTileOffset(ij - STEP_V) + terrainTileOffset(ij + STEP_V));
    }
    if (ij.x % 2 != 0 && ((ij.y == 0 && (mask & EDGE_BOTTOM) != 0) ||
                          (ij.y == GRID_STEPS && (mask & EDGE_TOP) != 0))) {
        return 0.5 * (terrainTileOffset(ij - STEP_U) + terrainTileOffset(ij + STEP_U));
    }
    return terrainTileOffset(ij);
}
vec3 terrainDirection(vec2 ij) {
    vec2 uv = terrainTile.yz + terrainTile.w * ij / float(GRID_STEPS);
    return normalize(cubePoint(int(terrainTile.x), uv));
}
vec3 terrainNormal(ivec2 ij) {
    vec3 du = terrainTileOffset(ij + STEP_U) - terrainTileOffset(ij - STEP_U);
    vec3 dv = terrainTileOffset(ij + STEP_V) - terrainTileOffset(ij - STEP_V);
    return normalize(cross(du, dv));
}
uniform float uWaterLevel;
vec3 oceanPosition(ivec2 ij) {
    int mask = int(terrainSlot.z);
    if (ij.y % 2 != 0 && ((ij.x == 0 && (mask & EDGE_LEFT) != 0) ||
                          (ij.x == GRID_STEPS && (mask & EDGE_RIGHT) != 0))) {
        return 0.5 * (tileOffset(ij - STEP_V, uWaterLevel) + tileOffset(ij + STEP_V, uWaterLevel));
    }
    if (ij.x % 2 != 0 && ((ij.y == 0 && (mask & EDGE_BOTTOM) != 0) ||
                          (ij.y == GRID_STEPS && (mask & EDGE_TOP) != 0))) {
        return 0.5 * (tileOffset(ij - STEP_U, uWaterLevel) + tileOffset(ij + STEP_U, uWaterLevel));
    }
    return tileOffset(ij, uWaterLevel);
}
`;

export function terrainHeightUniform(
    material: THREE.Material
): THREE.IUniform<THREE.Texture | null> {
    return (material.userData.terrainHeight ??= { value: null });
}

export function terrainOceanFloorUniform(material: THREE.Material): THREE.IUniform<number> {
    return (material.userData.terrainOceanFloor ??= { value: -Infinity });
}

export function applyGpuTerrainVertex(
    shader: { uniforms: Record<string, THREE.IUniform>; vertexShader: string },
    material: THREE.Material,
    radius: number
): void {
    shader.uniforms.uTerrainHeight = terrainHeightUniform(material);
    shader.uniforms.uTerrainRadius = { value: radius };
    shader.uniforms.uOceanFloor = terrainOceanFloorUniform(material);
    shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${VERTEX_GLSL}`)
        .replace(
            '#include <begin_vertex>',
            'vec3 transformed = terrainPosition(ivec2(position.xy));'
        )
        .replace(
            '#include <beginnormal_vertex>',
            '#include <beginnormal_vertex>\nobjectNormal = terrainNormal(ivec2(position.xy));'
        );
}

export interface OceanWaveShaderUniforms {
    uOceanTime: THREE.IUniform<number>;
    uWaveVisibility: THREE.IUniform<number>;
    uOceanNormalMap: THREE.IUniform<THREE.Texture | null>;
    uFoamTex: THREE.IUniform<THREE.Texture | null>;
    uOceanPlanetRot: THREE.IUniform<THREE.Matrix3>;
}

export function createOceanWaveShaderUniforms(): OceanWaveShaderUniforms {
    return {
        uOceanTime: { value: 0 },
        uWaveVisibility: { value: 1 },
        uOceanNormalMap: { value: null },
        uFoamTex: { value: null },
        uOceanPlanetRot: { value: new THREE.Matrix3() },
    };
}

const oceanBasis = orthonormalOceanBasis();
const vec3Literal = (v: readonly [number, number, number]): string =>
    `vec3(${v[0].toFixed(6)}, ${v[1].toFixed(6)}, ${v[2].toFixed(6)})`;

const OCEAN_WAVE_GLSL = /* glsl */ `
uniform float uOceanTime;
uniform float uWaveVisibility;
varying vec3 vOceanTangentView;
varying vec3 vOceanLocalPos;
varying float vWaterDepth;
const vec3 OCEAN_U_AXIS = ${vec3Literal(oceanBasis.u)};

float oceanVertexCamDist(vec3 baseLocal) {
    vec4 mv = vec4(baseLocal, 1.0);
    #ifdef USE_INSTANCING
    mv = instanceMatrix * mv;
    #endif
    return length((modelViewMatrix * mv).xyz);
}

vec3 oceanWaveOffset(vec2 uv, ivec2 ij, float envFade, float camDist) {
    vec3 up = normalize(cubePoint(int(terrainTile.x), uv));
    vec3 pLocal = up * uTerrainRadius;
    // Full lateral slide everywhere: pinching it near tile borders creates a crease grid;
    // oceanStitchedWavePosition closes coarse/fine edges after displacement instead.
    const float horizMask = 1.0;
    vec3 disp = vec3(0.0);
    ${oceanSwellSumGLSL()}
    return disp;
}

vec3 oceanWavePosition(ivec2 ij, float camDist) {
    vec3 base = tileOffset(ij, uWaterLevel);
    vec2 uv = terrainTile.yz + terrainTile.w * vec2(ij) / float(GRID_STEPS);
    ivec2 texel = ivec2(terrainSlot.xy) + ivec2(SLOT_BORDER) + clamp(ij, ivec2(0), ivec2(GRID_STEPS));
    float bottomH = texelFetch(uTerrainHeight, texel, BASE_LEVEL).r;
    float shoreFade = smoothstep(0.2, 2.5, uWaterLevel - bottomH);
    return base + oceanWaveOffset(uv, ij, uWaveVisibility * shoreFade, camDist);
}

// Stitch the already displaced positions so odd border vertices sit on the coarse
// neighbor's displaced edge segment and Gerstner waves cannot open T-junction gaps.
vec3 oceanStitchedWavePosition(ivec2 ij, float camDist) {
    int mask = int(terrainSlot.z);
    if (ij.y % 2 != 0 && ((ij.x == 0 && (mask & EDGE_LEFT) != 0) ||
                          (ij.x == GRID_STEPS && (mask & EDGE_RIGHT) != 0))) {
        return 0.5 * (oceanWavePosition(ij - STEP_V, camDist) + oceanWavePosition(ij + STEP_V, camDist));
    }
    if (ij.x % 2 != 0 && ((ij.y == 0 && (mask & EDGE_BOTTOM) != 0) ||
                          (ij.y == GRID_STEPS && (mask & EDGE_TOP) != 0))) {
        return 0.5 * (oceanWavePosition(ij - STEP_U, camDist) + oceanWavePosition(ij + STEP_U, camDist));
    }
    return oceanWavePosition(ij, camDist);
}

vec3 oceanDisplacedPosition(ivec2 ij, float camDist) {
    vec3 base = oceanPosition(ij);
    vec2 uv = terrainTile.yz + terrainTile.w * vec2(ij) / float(GRID_STEPS);
    ivec2 texel = ivec2(terrainSlot.xy) + ivec2(SLOT_BORDER) + clamp(ij, ivec2(0), ivec2(GRID_STEPS));
    float bottomH = texelFetch(uTerrainHeight, texel, BASE_LEVEL).r;
    float shoreFade = smoothstep(0.2, 2.5, uWaterLevel - bottomH);
    return base + oceanWaveOffset(uv, ij, uWaveVisibility * shoreFade, camDist);
}
`;

export function applyOceanVertex(
    shader: {
        uniforms: Record<string, THREE.IUniform>;
        vertexShader: string;
        fragmentShader: string;
    },
    height: THREE.Texture,
    radius: number,
    level: number,
    waveUniforms: OceanWaveShaderUniforms
): void {
    shader.uniforms.uTerrainRadius = { value: radius };
    shader.uniforms.uWaterLevel = { value: level };
    shader.uniforms.uTerrainHeight = { value: height };
    shader.uniforms.uOceanTime = waveUniforms.uOceanTime;
    shader.uniforms.uWaveVisibility = waveUniforms.uWaveVisibility;
    shader.uniforms.uOceanNormalMap = waveUniforms.uOceanNormalMap;
    shader.uniforms.uFoamTex = waveUniforms.uFoamTex;
    shader.uniforms.uOceanPlanetRot = waveUniforms.uOceanPlanetRot;

    shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${VERTEX_GLSL}\n${OCEAN_WAVE_GLSL}`)
        .replace('#include <begin_vertex>', 'vec3 transformed = oceanP;')
        .replace(
            '#include <beginnormal_vertex>',
            `#include <beginnormal_vertex>
    ivec2 oceanIj = ivec2(position.xy);
    float oceanCamDist = oceanVertexCamDist(oceanPosition(oceanIj));
    vec3 oceanP = oceanStitchedWavePosition(oceanIj, oceanCamDist);
    vec3 oceanPu = oceanDisplacedPosition(oceanIj + STEP_U, oceanCamDist);
    vec3 oceanPv = oceanDisplacedPosition(oceanIj + STEP_V, oceanCamDist);
    vec3 oceanDir = terrainDirection(position.xy);
    vec3 oceanN = normalize(cross(oceanPu - oceanP, oceanPv - oceanP));
    if (dot(oceanN, oceanDir) < 0.0) oceanN = -oceanN;
    objectNormal = oceanN;
    ivec2 oceanTexel = ivec2(terrainSlot.xy) + ivec2(SLOT_BORDER) + oceanIj;
    float bottomH = texelFetch(uTerrainHeight, oceanTexel, BASE_LEVEL).r;
    float waveLift = dot(oceanP - oceanPosition(oceanIj), oceanDir);
    vWaterDepth = uWaterLevel + waveLift - bottomH;
    vec3 pSphere = oceanDir * (uTerrainRadius + uWaterLevel);
    vOceanLocalPos = pSphere;
    vec3 tLocal = normalize(OCEAN_U_AXIS - oceanDir * dot(oceanDir, OCEAN_U_AXIS));
    vec4 oceanTan4 = vec4(tLocal, 0.0);
    #ifdef USE_INSTANCING
    oceanTan4 = instanceMatrix * oceanTan4;
    #endif
    vOceanTangentView = (modelViewMatrix * oceanTan4).xyz;`
        );

    shader.fragmentShader = shader.fragmentShader
        .replace(
            '#include <common>',
            `#include <common>
    uniform sampler2D uOceanNormalMap;
    uniform sampler2D uFoamTex;
    uniform float uOceanTime;
    uniform float uTerrainRadius;
    uniform float uWaveVisibility;
    uniform mat3 uOceanPlanetRot;
    varying vec3 vOceanTangentView;
    varying vec3 vOceanLocalPos;
    varying float vWaterDepth;
    const vec3 OCEAN_U_AXIS_F = ${vec3Literal(oceanBasis.u)};
    ${oceanFaceUvGLSL(OCEAN_NORMAL_TILE_METERS)}`
        )
        .replace(
            '#include <color_fragment>',
            `#include <color_fragment>
    float shoreDepth = max(vWaterDepth, 0.0);
    vec3 deepWaterColor = diffuseColor.rgb;
    diffuseColor.rgb = mix(vec3(0.05, 0.22, 0.2), deepWaterColor, 1.0 - exp(-shoreDepth * 0.6));
    float foamEdge = clamp(0.75 - shoreDepth / 0.2, 0.0, 1.0);
    vec3 oceanDLocal = normalize(vOceanLocalPos);
    float oceanRadiusF = length(vOceanLocalPos);
    mat3 oceanLocalToView = mat3(viewMatrix) * uOceanPlanetRot;
    int oceanFaceA = oceanDominantFaceF(oceanDLocal);
    vec2 oceanUvA;
    vec3 oceanUviewA, oceanVviewA;
    oceanFaceMappingF(oceanDLocal, oceanRadiusF, oceanFaceA, oceanLocalToView, oceanUvA, oceanUviewA, oceanVviewA);
    vec3 oceanAbsD = abs(oceanDLocal);
    float oceanM1 = max(oceanAbsD.x, max(oceanAbsD.y, oceanAbsD.z));
    int oceanAxis1 = (oceanAbsD.x >= oceanM1) ? 0 : (oceanAbsD.y >= oceanM1 ? 1 : 2);
    vec3 oceanRest = oceanAbsD;
    if (oceanAxis1 == 0) oceanRest.x = -1.0;
    else if (oceanAxis1 == 1) oceanRest.y = -1.0;
    else oceanRest.z = -1.0;
    float oceanM2 = max(oceanRest.x, max(oceanRest.y, oceanRest.z));
    int oceanAxis2 = (oceanRest.x >= oceanM2) ? 0 : (oceanRest.y >= oceanM2 ? 1 : 2);
    float oceanWPrim = mix(0.5, 1.0, smoothstep(0.0, ${OCEAN_FACE_SEAM_SPAN.toFixed(4)}, oceanM1 - oceanM2));
    vec2 oceanUvB = oceanUvA;
    vec3 oceanUviewB = oceanUviewA, oceanVviewB = oceanVviewA;
    if (oceanWPrim < 0.999) {
        oceanFaceMappingF(oceanDLocal, oceanRadiusF, oceanFaceForAxisF(oceanDLocal, oceanAxis2), oceanLocalToView, oceanUvB, oceanUviewB, oceanVviewB);
    }
    float lace = texture2D(uFoamTex, oceanUvA * 32.0).r;
    if (oceanWPrim < 0.999) {
        float laceB = texture2D(uFoamTex, oceanUvB * 32.0).r;
        lace = mix(laceB, lace, oceanWPrim);
    }
    float shoreFoam = clamp(foamEdge * 1.4 - (1.0 - lace) * 0.9, 0.0, 1.0);`
        )
        .replace(
            '#include <normal_fragment_maps>',
            `#include <normal_fragment_maps>
    {
        float camDist = length(vViewPosition);
        float detailFade = (1.0 - smoothstep(0.003 * uTerrainRadius, 0.012 * uTerrainRadius, camDist)) * uWaveVisibility;
        float longFade = (1.0 - smoothstep(0.016 * uTerrainRadius, 0.042 * uTerrainRadius, camDist)) * uWaveVisibility;
        if (detailFade > 0.001 || longFade > 0.001) {
            vec3 gradDetail = vec3(0.0);
            if (detailFade > 0.001) {
                vec2 uvB = oceanUvA * 0.63 + vec2(0.37, 0.61);
                vec2 slopeA = (texture2D(uOceanNormalMap, oceanUvA).rg + texture2D(uOceanNormalMap, uvB).rg * (0.63 * 0.7)) * (detailFade * 1.6);
                vec3 gradA = oceanFaceSlopeGradF(slopeA, oceanUviewA, oceanVviewA);
                gradDetail = gradA;
                if (oceanWPrim < 0.999) {
                    vec2 uvB2 = oceanUvB * 0.63 + vec2(0.37, 0.61);
                    vec2 slopeB = (texture2D(uOceanNormalMap, oceanUvB).rg + texture2D(uOceanNormalMap, uvB2).rg * (0.63 * 0.7)) * (detailFade * 1.6);
                    gradDetail = mix(oceanFaceSlopeGradF(slopeB, oceanUviewB, oceanVviewB), gradA, oceanWPrim);
                }
            }
            vec2 slopeUV = vec2(0.0);
            if (longFade > 0.001) {
                vec3 upL = normalize(vOceanLocalPos);
                vec3 pLoc = vOceanLocalPos;
                vec3 tLoc = normalize(OCEAN_U_AXIS_F - upL * dot(upL, OCEAN_U_AXIS_F));
                vec3 bLoc = cross(upL, tLoc);
                ${oceanFragmentSwellSlopeGLSL()}
            }
            vec3 tView = normalize(vOceanTangentView - normal * dot(normal, vOceanTangentView));
            vec3 bView = cross(normal, tView);
            vec3 grad = (gradDetail + tView * slopeUV.x + bView * slopeUV.y) * smoothstep(0.0, 0.5, shoreDepth);
            normal = normalize(normal - grad);
        }
    }`
        )
        .replace(
            '#include <premultiplied_alpha_fragment>',
            `{
        float edgeAlpha = smoothstep(0.0, 0.08, shoreDepth);
        float shoreWaterA = clamp(edgeAlpha * opacity, 0.0, 1.0);
        float waterAlbedoLum = max(dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722)), 0.02);
        float litLevel = dot(reflectedLight.directDiffuse + reflectedLight.indirectDiffuse, vec3(0.2126, 0.7152, 0.0722)) / waterAlbedoLum;
        gl_FragColor = vec4(gl_FragColor.rgb * edgeAlpha + vec3(shoreFoam * litLevel * 0.8), shoreWaterA);
    }`
        );
}

export function createTerrainGrid(capacity: number): THREE.BufferGeometry {
    const grid = new THREE.PlaneGeometry(GRID, GRID, GRID, GRID);
    const position = grid.getAttribute('position');
    for (let i = 0; i < position.count; i++) {
        position.setXYZ(i, position.getX(i) + GRID / 2, position.getY(i) + GRID / 2, 0);
    }
    grid.setAttribute(
        'terrainTile',
        new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4)
    );
    grid.setAttribute(
        'terrainSlot',
        new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3)
    );
    return grid;
}
