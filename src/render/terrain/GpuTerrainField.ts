import * as THREE from 'three';
import type { Body } from '../../sim/body';
import { perm, seedOf } from '../../sim/noise';
import {
    PERMUTATION_ROWS,
    PERMUTATION_ROW_SEEDS,
    TERRAIN_DEFINITION,
} from '../../sim/terrain/TerrainDefinition';

export function permutationTexture(body: Body): THREE.DataTexture {
    const seed = seedOf(body.id);
    const data = new Uint8Array(512 * PERMUTATION_ROW_SEEDS.length * 4);
    PERMUTATION_ROW_SEEDS.forEach((offset, row) => {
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
        PERMUTATION_ROW_SEEDS.length,
        THREE.RGBAFormat,
        THREE.UnsignedByteType
    );
    texture.minFilter = THREE.NearestFilter;
    texture.magFilter = THREE.NearestFilter;
    texture.generateMipmaps = false;
    texture.needsUpdate = true;
    return texture;
}

const d = TERRAIN_DEFINITION;
const rows = PERMUTATION_ROWS;
const glslFloat = (value: number): string =>
    Number.isInteger(value) ? value.toFixed(1) : String(value);

export const TERRAIN_FIELD_GLSL = /* glsl */ `
uniform sampler2D uPerm;
uniform float uRadius;

const float WARP_FREQ = ${glslFloat(d.warp.frequency)};
const float WARP_AMP = ${glslFloat(d.warp.amplitude)};
const float BIOME_FREQ = ${glslFloat(d.biome.frequency)};
const float TERRAIN_FREQ = ${glslFloat(d.terrainFrequency)};
const float PLAIN_AMP = ${glslFloat(d.plains.amplitude)};
const float MOUNTAIN_AMP = ${glslFloat(d.mountains.amplitude)};
const float RIDGE_BASE = ${glslFloat(d.mountains.ridgeBase)};
const float MOUNTAIN_MASK_LOW = ${glslFloat(d.biome.maskLow)};
const float MOUNTAIN_MASK_HIGH = ${glslFloat(d.biome.maskHigh)};
const float MOUNTAIN_PLAIN_ATTENUATION = ${glslFloat(d.mountains.plainAttenuation)};
const float PAD_RADIUS = ${glslFloat(d.padRadius)};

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
        fbm3(p * WARP_FREQ, ${d.warp.octaves}, ${rows.warp[0]}),
        fbm3(p * WARP_FREQ, ${d.warp.octaves}, ${rows.warp[1]}),
        fbm3(p * WARP_FREQ, ${d.warp.octaves}, ${rows.warp[2]})
    );
    vec3 warpedP = p + warp * WARP_AMP;
    float biome01 = fbm3(warpedP * BIOME_FREQ, ${d.biome.octaves}, ${rows.biome}) * 0.5 + 0.5;
    mountainMask = smoothstep(MOUNTAIN_MASK_LOW, MOUNTAIN_MASK_HIGH, biome01);
    vec3 terrain = p * TERRAIN_FREQ;
    float plains = fbm3(terrain, ${d.plains.octaves}, ${rows.plains}) * PLAIN_AMP;
    float ridge = ridgedMultifractal3(terrain, ${rows.mountains});
    float mountains = max(0.0, ridge - RIDGE_BASE) * MOUNTAIN_AMP;
    height = plains * (1.0 - mountainMask * MOUNTAIN_PLAIN_ATTENUATION) + mountains * mountainMask;
    float padDistance = length(p - vec3(0.0, uRadius, 0.0));
    if (padDistance < PAD_RADIUS) height *= smoothstep(0.0, PAD_RADIUS, padDistance);
}
`;
