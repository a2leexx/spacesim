import { describe, expect, it } from 'vitest';
import {
    OCEAN_FACE_BASES,
    faceMappingLocal,
    faceSlopeGradientLocal,
} from '../../src/render/terrain/oceanFaceUv';
import { OCEAN_NORMAL_TILE_METERS } from '../../src/render/terrain/oceanWaveParameters';

type V3 = readonly [number, number, number];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
];
const norm = (v: V3): V3 => {
    const l = Math.hypot(v[0], v[1], v[2]);
    return [v[0] / l, v[1] / l, v[2] / l];
};

const R = 6.371e5;
const T = OCEAN_NORMAL_TILE_METERS;

function anisotropyRatio(uVec: V3, vVec: V3): number {
    const g00 = dot(uVec, uVec);
    const g01 = dot(uVec, vVec);
    const g11 = dot(vVec, vVec);
    const tr = g00 + g11;
    const detG = g00 * g11 - g01 * g01;
    const disc = Math.max(0, tr * tr - 4 * detG);
    const l1 = (tr + Math.sqrt(disc)) / 2;
    const l2 = (tr - Math.sqrt(disc)) / 2;
    return Math.sqrt(l1 / Math.max(l2, 1e-12));
}

describe('ocean cube-face UV mapping', () => {
    it('has orthonormal right-handed face bases matching t x b = n', () => {
        expect(OCEAN_FACE_BASES).toHaveLength(6);
        for (const { n, t, b } of OCEAN_FACE_BASES) {
            expect(Math.hypot(...n)).toBeCloseTo(1, 12);
            expect(dot(t, n)).toBeCloseTo(0, 12);
            expect(dot(b, n)).toBeCloseTo(0, 12);
            expect(dot(t, b)).toBeCloseTo(0, 12);
            const c = cross(t, b);
            for (let i = 0; i < 3; i++) expect(c[i]).toBeCloseTo(n[i], 12);
        }
    });

    it('keeps 48 m of surface per UV tile unit at face centers', () => {
        for (let face = 0; face < 6; face++) {
            const { n } = OCEAN_FACE_BASES[face];
            const m = faceMappingLocal(n, face, R, T);
            expect(m.uv[0]).toBeCloseTo(0, 12);
            expect(m.uv[1]).toBeCloseTo(0, 12);
            expect(Math.hypot(...m.uVec)).toBeCloseTo(T, 9);
            expect(Math.hypot(...m.vVec)).toBeCloseTo(T, 9);
        }
    });

    it('maps UV slopes back to matching surface slopes and matches tangent formula at center', () => {
        const slope: [number, number] = [0.13, -0.21];
        for (let face = 0; face < 6; face++) {
            const { n, t, b } = OCEAN_FACE_BASES[face];
            const d = norm([
                n[0] + 0.4 * t[0] - 0.3 * b[0],
                n[1] + 0.4 * t[1] - 0.3 * b[1],
                n[2] + 0.4 * t[2] - 0.3 * b[2],
            ]);
            const { uVec, vVec } = faceMappingLocal(d, face, R, T);
            const grad = faceSlopeGradientLocal(slope, uVec, vVec, T);
            expect(dot(grad, uVec)).toBeCloseTo(T * slope[0], 9);
            expect(dot(grad, vVec)).toBeCloseTo(T * slope[1], 9);

            const center = faceMappingLocal(n, face, R, T);
            const gc = faceSlopeGradientLocal(slope, center.uVec, center.vVec, T);
            for (let i = 0; i < 3; i++) {
                expect(gc[i]).toBeCloseTo(slope[0] * t[i] + slope[1] * b[i], 12);
            }
        }
    });

    it('bounds UV stretch anisotropy to gnomonic limit and fixes the repro location', () => {
        let maxRatio = 1;
        for (let face = 0; face < 6; face++) {
            const { n, t, b } = OCEAN_FACE_BASES[face];
            for (let i = -20; i <= 20; i++) {
                for (let j = -20; j <= 20; j++) {
                    const su = (i / 20) * 0.999;
                    const sv = (j / 20) * 0.999;
                    const d = norm([
                        n[0] + su * t[0] + sv * b[0],
                        n[1] + su * t[1] + sv * b[1],
                        n[2] + su * t[2] + sv * b[2],
                    ]);
                    const { uVec, vVec } = faceMappingLocal(d, face, R, T);
                    maxRatio = Math.max(maxRatio, anisotropyRatio(uVec, vVec));
                }
            }
        }
        expect(maxRatio).toBeLessThan(2.05);

        const reproD: V3 = norm([-0.999548058, -0.029961704, -0.002444526]);
        const repro = faceMappingLocal(reproD, 1, R, T);
        expect(anisotropyRatio(repro.uVec, repro.vVec)).toBeLessThan(1.02);
    });
});
