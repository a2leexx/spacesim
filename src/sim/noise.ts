import { v3, sub, scale, len, type Vec3 } from './vec3';
import type { Body } from './body';

export const PAD_RADIUS = 500;
const PLAIN_AMP = 150;
const MOUNTAIN_AMP = 6000;
const BIOME_FREQ = 1 / 300000;
const TERRAIN_FREQ = 1 / 8000;
const PLAIN_OCTAVES = 4;
const MOUNTAIN_OCTAVES = 5;
const WARP_FREQ = 1 / 300000;
const WARP_AMP = 300000;

export function seedOf(id: string): number {
    let h = 0;
    for (let i = 0; i < id.length; i++) h = (Math.imul(h, 31) + id.charCodeAt(i)) | 0;
    return h >>> 0;
}

const permCache = new Map<number, Uint8Array>();

export function perm(seed: number): Uint8Array {
    const cached = permCache.get(seed);
    if (cached) return cached;
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;
    let s = seed || 1;
    const rnd = () => {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        return s / 4294967296;
    };
    for (let i = 255; i > 0; i--) {
        const j = Math.floor(rnd() * (i + 1));
        const t = p[i];
        p[i] = p[j];
        p[j] = t;
    }
    const table = new Uint8Array(512);
    for (let i = 0; i < 512; i++) table[i] = p[i & 255];
    permCache.set(seed, table);
    return table;
}

const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
const lerp = (a: number, b: number, t: number) => a + t * (b - a);

function grad(hash: number, x: number, y: number, z: number): number {
    const h = hash & 15;
    const u = h < 8 ? x : y;
    const v = h < 4 ? y : h === 12 || h === 14 ? x : z;
    return ((h & 1) === 0 ? u : -u) + ((h & 2) === 0 ? v : -v);
}

export function perlin3(x: number, y: number, z: number, seed: number): number {
    const p = perm(seed);
    const X = Math.floor(x) & 255;
    const Y = Math.floor(y) & 255;
    const Z = Math.floor(z) & 255;
    const xf = x - Math.floor(x);
    const yf = y - Math.floor(y);
    const zf = z - Math.floor(z);
    const u = fade(xf);
    const v = fade(yf);
    const w = fade(zf);
    const A = p[X] + Y;
    const AA = p[A] + Z;
    const AB = p[A + 1] + Z;
    const B = p[X + 1] + Y;
    const BA = p[B] + Z;
    const BB = p[B + 1] + Z;
    return lerp(
        lerp(
            lerp(grad(p[AA], xf, yf, zf), grad(p[BA], xf - 1, yf, zf), u),
            lerp(grad(p[AB], xf, yf - 1, zf), grad(p[BB], xf - 1, yf - 1, zf), u),
            v
        ),
        lerp(
            lerp(grad(p[AA + 1], xf, yf, zf - 1), grad(p[BA + 1], xf - 1, yf, zf - 1), u),
            lerp(grad(p[AB + 1], xf, yf - 1, zf - 1), grad(p[BB + 1], xf - 1, yf - 1, zf - 1), u),
            v
        ),
        w
    );
}

export function fbm3(p: Vec3, octaves: number, seed: number): number {
    let sum = 0;
    let amp = 1;
    let freq = 1;
    let norm = 0;
    for (let o = 0; o < octaves; o++) {
        sum += amp * perlin3(p.x * freq, p.y * freq, p.z * freq, seed + o * 101);
        norm += amp;
        amp *= 0.5;
        freq *= 2;
    }
    return sum / norm;
}

function warpVec3(p: Vec3, freq: number, amp: number, seed: number): Vec3 {
    // Три смещенных вызова fbm3 для сдвига по X, Y и Z
    const wx = fbm3(scale(p, freq), 3, seed + 11);
    const wy = fbm3(scale(p, freq), 3, seed + 23);
    const wz = fbm3(scale(p, freq), 3, seed + 37);
    return {
        x: p.x + wx * amp,
        y: p.y + wy * amp,
        z: p.z + wz * amp,
    };
}

export function ridgedMultifractal3(p: Vec3, octaves: number, seed: number): number {
    let sum = 0;
    let amp = 0.5;
    let freq = 1;
    let norm = 0;
    let weight = 1;
    for (let o = 0; o < octaves; o++) {
        const ridge = 1 - Math.abs(perlin3(p.x * freq, p.y * freq, p.z * freq, seed + o * 101));
        const signal = ridge * ridge * weight;
        weight = Math.min(1, signal * 2);
        sum += signal * amp;
        norm += amp;
        amp *= 0.5;
        freq *= 2;
    }
    return norm === 0 ? 0 : sum / norm;
}

const smooth = (t: number) => t * t * (3 - 2 * t);

// Height above mean radius (metres) at a planet-centered surface point.
export function surfaceHeight(body: Body, p: Vec3): number {
    const seed = seedOf(body.id);

    const warpedP = warpVec3(p, WARP_FREQ, WARP_AMP, seed);

    // 1. Нормализуем биом из [-1, 1] в [0, 1] и задаем порог появления гор
    const rawBiome = fbm3(scale(warpedP, BIOME_FREQ), 3, seed);
    const biome01 = rawBiome * 0.5 + 0.5;
    const mountainMask = smooth(Math.max(0, Math.min(1, (biome01 - 0.45) / 0.35)));

    // 2. Считаем равнины и горы
    const terrain = scale(p, TERRAIN_FREQ);
    const plains = fbm3(terrain, PLAIN_OCTAVES, seed + 1009) * PLAIN_AMP;
    
    // Убираем сильный вычет (-0.4), оставляем легкую коррекцию уровня подножия
    const rawRidge = ridgedMultifractal3(terrain, MOUNTAIN_OCTAVES, seed + 2017);
    const mountains = Math.max(0, rawRidge - 0.08) * MOUNTAIN_AMP;

    // 3. Плавно наращиваем горы поверх равнин
    let h = plains * (1 - mountainMask * 0.6) + mountains * mountainMask;

    // 4. Выравнивание площадки (pad)
    const pad = v3(0, body.radius, 0);
    const d = len(sub(p, pad));
    if (d < PAD_RADIUS) {
        h *= smooth(d / PAD_RADIUS);
    }

    return h;
}
