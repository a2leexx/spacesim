import * as THREE from 'three';

function hash2(x: number, y: number): number {
    let h = (x * 374761393 + y * 668265263) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

const smoothstep = (a: number, b: number, x: number): number => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
};

// Periodic Voronoi web: bright bubble rims (F2 - F1 near 0) over dark bubble
// interiors. Computed once on CPU so fragment shader does one texture read.
export function buildFoamPatternData(size = 128, cells = 8): Uint8Array {
    const data = new Uint8Array(size * size * 4);
    const jitter = 0.75;
    const wrap = (v: number) => ((v % cells) + cells) % cells;

    for (let py = 0; py < size; py++) {
        const gy = (py / size) * cells;
        for (let px = 0; px < size; px++) {
            const gx = (px / size) * cells;
            const cx = Math.floor(gx);
            const cy = Math.floor(gy);
            let f1 = Infinity;
            let f2 = Infinity;
            for (let oy = -1; oy <= 1; oy++) {
                for (let ox = -1; ox <= 1; ox++) {
                    const nx = cx + ox;
                    const ny = cy + oy;
                    const wx = wrap(nx);
                    const wy = wrap(ny);
                    const jx = 0.5 + (hash2(wx, wy) - 0.5) * jitter;
                    const jy = 0.5 + (hash2(wx + 91, wy + 37) - 0.5) * jitter;
                    const dx = nx + jx - gx;
                    const dy = ny + jy - gy;
                    const d = Math.hypot(dx, dy);
                    if (d < f1) {
                        f2 = f1;
                        f1 = d;
                    } else if (d < f2) {
                        f2 = d;
                    }
                }
            }
            const edge = f2 - f1;
            const ridge = 1 - smoothstep(0.04, 0.2, edge);
            const v = Math.round(Math.min(1, Math.max(0, ridge)) * 255);
            const i = (py * size + px) * 4;
            data[i] = v;
            data[i + 1] = v;
            data[i + 2] = v;
            data[i + 3] = 255;
        }
    }
    return data;
}

export function createFoamTexture(size = 128): THREE.DataTexture {
    const tex = new THREE.DataTexture(buildFoamPatternData(size), size, size, THREE.RGBAFormat);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
    tex.needsUpdate = true;
    return tex;
}
