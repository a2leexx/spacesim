import { describe, it, expect } from 'vitest';
import { v3, len, sub } from '../../src/sim/vec3';
import {
    quatRotate,
    quatMul,
    quatFromAxisAngle,
    integrateAttitude,
    IDENTITY_QUAT,
} from '../../src/sim/ship';

function expectVecClose(a: ReturnType<typeof v3>, b: ReturnType<typeof v3>, tol: number) {
    expect(len(sub(a, b))).toBeLessThan(tol);
}

describe('quaternion helpers', () => {
    it('quatFromAxisAngle rotates about Z by 90°', () => {
        const q = quatFromAxisAngle(v3(0, 0, 1), Math.PI / 2);
        expectVecClose(quatRotate(q, v3(1, 0, 0)), v3(0, 1, 0), 1e-9);
    });

    it('quatMul with identity leaves q unchanged', () => {
        const q = quatFromAxisAngle(v3(0, 1, 0), 0.7);
        const r = quatMul(IDENTITY_QUAT, q);
        expect(r.w).toBeCloseTo(q.w, 12);
        expect(r.x).toBeCloseTo(q.x, 12);
        expect(r.y).toBeCloseTo(q.y, 12);
        expect(r.z).toBeCloseTo(q.z, 12);
    });

    it('integrateAttitude applies body-frame rotation over dt', () => {
        const q = integrateAttitude(IDENTITY_QUAT, v3(0, 0, Math.PI / 2), 1);
        expectVecClose(quatRotate(q, v3(1, 0, 0)), v3(0, 1, 0), 1e-9);
    });

    it('integrateAttitude with zero rate is unchanged', () => {
        const q = quatFromAxisAngle(v3(1, 0, 0), 0.4);
        const r = integrateAttitude(q, v3(0, 0, 0), 0.1);
        expect(r.w).toBeCloseTo(q.w, 12);
        expect(r.x).toBeCloseTo(q.x, 12);
    });
});
