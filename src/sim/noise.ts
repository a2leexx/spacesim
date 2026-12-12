import { type Vec3 } from './vec3';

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
