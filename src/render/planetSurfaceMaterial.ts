import * as THREE from 'three';
import type { Body } from '../sim/body';
import { perm, seedOf } from '../sim/noise';
import { bodyColor } from './appearance';
import { applyGpuTerrainVertex } from './gpuTerrain';

export type SurfaceGeometryKind = 'sphere' | 'gpuTerrain';

export function surfaceDirection(kind: SurfaceGeometryKind): string {
    if (kind === 'gpuTerrain') return 'terrainDirection(position.xy)';
    return 'normalize(position)';
}

const ROW_SEEDS = [
    ...Array.from({ length: 3 }, (_, i) => i * 101),
    ...[11, 23, 37].flatMap((base) => Array.from({ length: 3 }, (_, i) => base + i * 101)),
    ...Array.from({ length: 4 }, (_, i) => 1009 + i * 101),
    ...Array.from({ length: 5 }, (_, i) => 2017 + i * 101),
];

export function permutationTexture(body: Body): THREE.DataTexture {
    const seed = seedOf(body.id);
    const data = new Uint8Array(512 * ROW_SEEDS.length * 4);
    ROW_SEEDS.forEach((offset, row) => {
        const table = perm(seed + offset);
        for (let i = 0; i < 512; i++) {
            const k = (row * 512 + i) * 4;
            data[k] = table[i];
            data[k + 3] = 255;
        }
    });
    const texture = new THREE.DataTexture(
        data,
        512,
        ROW_SEEDS.length,
        THREE.RGBAFormat,
        THREE.UnsignedByteType
    );
    texture.minFilter = THREE.NearestFilter;
    texture.magFilter = THREE.NearestFilter;
    texture.generateMipmaps = false;
    texture.needsUpdate = true;
    return texture;
}

export const BIOME_GLSL = /* glsl */ `
uniform sampler2D uPerm;
uniform float uRadius;
uniform vec3 uBaseColor;

const float WARP_FREQ = 1.0 / 300000.0;
const float WARP_AMP = 300000.0;
const float BIOME_FREQ = 1.0 / 300000.0;

int permAt(int row, int index) {
    return int(floor(texelFetch(uPerm, ivec2(index & 511, row), 0).r * 255.0 + 0.5));
}

float fade(float t) {
    return t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
}

float grad(int hash, vec3 p) {
    int h = hash & 15;
    float u = h < 8 ? p.x : p.y;
    float v = h < 4 ? p.y : (h == 12 || h == 14 ? p.x : p.z);
    return ((h & 1) == 0 ? u : -u) + ((h & 2) == 0 ? v : -v);
}

float perlin3(vec3 p, int row) {
    vec3 cell = floor(p);
    vec3 f = p - cell;
    ivec3 c = ivec3(cell) & 255;
    vec3 w = vec3(fade(f.x), fade(f.y), fade(f.z));
    int A = permAt(row, c.x) + c.y;
    int AA = permAt(row, A) + c.z;
    int AB = permAt(row, A + 1) + c.z;
    int B = permAt(row, c.x + 1) + c.y;
    int BA = permAt(row, B) + c.z;
    int BB = permAt(row, B + 1) + c.z;
    return mix(
        mix(
            mix(grad(permAt(row, AA), f), grad(permAt(row, BA), f - vec3(1, 0, 0)), w.x),
            mix(grad(permAt(row, AB), f - vec3(0, 1, 0)), grad(permAt(row, BB), f - vec3(1, 1, 0)), w.x),
            w.y
        ),
        mix(
            mix(grad(permAt(row, AA + 1), f - vec3(0, 0, 1)), grad(permAt(row, BA + 1), f - vec3(1, 0, 1)), w.x),
            mix(grad(permAt(row, AB + 1), f - vec3(0, 1, 1)), grad(permAt(row, BB + 1), f - vec3(1, 1, 1)), w.x),
            w.y
        ),
        w.z
    );
}

float fbm3(vec3 p, int octaves, int row) {
    float sum = 0.0;
    float amp = 1.0;
    float freq = 1.0;
    float norm = 0.0;
    for (int o = 0; o < 5; o++) {
        if (o >= octaves) break;
        sum += amp * perlin3(p * freq, row + o);
        norm += amp;
        amp *= 0.5;
        freq *= 2.0;
    }
    return sum / norm;
}

float ridgedMultifractal3(vec3 p, int row) {
    float sum = 0.0;
    float amp = 0.5;
    float freq = 1.0;
    float norm = 0.0;
    float weight = 1.0;
    for (int o = 0; o < 5; o++) {
        float ridge = 1.0 - abs(perlin3(p * freq, row + o));
        float signal = ridge * ridge * weight;
        weight = min(1.0, signal * 2.0);
        sum += signal * amp;
        norm += amp;
        amp *= 0.5;
        freq *= 2.0;
    }
    return sum / norm;
}

void terrainFields(vec3 p, out float height, out float mountainMask) {
    vec3 warp = vec3(
        fbm3(p * WARP_FREQ, 3, 3),
        fbm3(p * WARP_FREQ, 3, 6),
        fbm3(p * WARP_FREQ, 3, 9)
    );
    vec3 warpedP = p + warp * WARP_AMP;
    float biome01 = fbm3(warpedP * BIOME_FREQ, 3, 0) * 0.5 + 0.5;
    mountainMask = smoothstep(0.45, 0.8, biome01);
    vec3 terrain = p / 8000.0;
    float plains = fbm3(terrain, 4, 12) * 150.0;
    float ridge = ridgedMultifractal3(terrain, 16);
    float mountains = max(0.0, ridge - 0.08) * 6000.0;
    height = plains * (1.0 - mountainMask * 0.6) + mountains * mountainMask;
    float padDistance = length(p - vec3(0.0, uRadius, 0.0));
    if (padDistance < 500.0) height *= smoothstep(0.0, 500.0, padDistance);
}

vec3 biomeColor(vec3 direction) {
    float height;
    float mountainMask;
    terrainFields(direction * uRadius, height, mountainMask);
    vec3 plains = uBaseColor * (0.85 + 0.15 * clamp(height / 150.0, -1.0, 1.0));
    vec3 rock = mix(uBaseColor * 0.45, vec3(0.24, 0.21, 0.18), 0.72);
    vec3 color = mix(plains, rock, mountainMask);
    return mix(color, vec3(0.85, 0.88, 0.92), smoothstep(1800.0, 3500.0, height));
}
`;

export function createPlanetSurfaceMaterial(
    body: Body,
    kind: SurfaceGeometryKind
): THREE.MeshStandardMaterial {
    const permTexture = permutationTexture(body);
    const material = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 1,
        side: THREE.DoubleSide,
        vertexColors: true,
    });
    material.onBeforeCompile = (shader) => {
        shader.uniforms.uPerm = { value: permTexture };
        shader.uniforms.uRadius = { value: body.radius };
        shader.uniforms.uBaseColor = { value: new THREE.Color(bodyColor(body)) };
        if (kind === 'gpuTerrain') applyGpuTerrainVertex(shader, material, body.radius);
        const direction = surfaceDirection(kind);
        shader.vertexShader = shader.vertexShader
            .replace('#include <common>', `#include <common>\n${BIOME_GLSL}`)
            .replace(
                '#include <color_vertex>',
                `#include <color_vertex>\nvColor.rgb = biomeColor(${direction});`
            );
    };
    material.addEventListener('dispose', () => permTexture.dispose());
    return material;
}
