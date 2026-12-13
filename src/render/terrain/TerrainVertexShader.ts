import * as THREE from 'three';
import { LEAF_GRID } from '../../sim/planetGrid';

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

export function applyOceanVertex(
    shader: { uniforms: Record<string, THREE.IUniform>; vertexShader: string },
    radius: number,
    level: number
): void {
    shader.uniforms.uTerrainRadius = { value: radius };
    shader.uniforms.uWaterLevel = { value: level };
    shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${VERTEX_GLSL}`)
        .replace('#include <begin_vertex>', 'vec3 transformed = oceanPosition(ivec2(position.xy));')
        .replace(
            '#include <beginnormal_vertex>',
            '#include <beginnormal_vertex>\nobjectNormal = terrainDirection(position.xy);'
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
