import { describe, it, expect } from 'vitest';
import {
    angleAt,
    omegaVec,
    axisAngle,
    rotationQuat,
    quatConjugate,
    quatRotateVec,
    toRotating,
    toInertial,
    type Rotation,
} from '../../src/sim/rotation';
import { v3, len } from '../../src/sim/vec3';

const spinY: Rotation = { axis: v3(0, 1, 0), omega: 0.1, phase0: 0 };

describe('angleAt / omegaVec', () => {
    it('advances linearly with time', () => {
        expect(angleAt(spinY, 0)).toBe(0);
        expect(angleAt(spinY, 10)).toBeCloseTo(1, 12);
        expect(angleAt({ ...spinY, phase0: 0.5 }, 10)).toBeCloseTo(1.5, 12);
    });

    it('omegaVec is the unit axis scaled by the rate', () => {
        const w = omegaVec(spinY);
        expect(w.x).toBeCloseTo(0, 12);
        expect(w.y).toBeCloseTo(0.1, 12);
        expect(w.z).toBeCloseTo(0, 12);
    });
});

describe('quaternion rotation', () => {
    it('rotates a vector 90° about Y', () => {
        const q = axisAngle(v3(0, 1, 0), Math.PI / 2);
        const r = quatRotateVec(q, v3(1, 0, 0));
        expect(r.x).toBeCloseTo(0, 9);
        expect(r.y).toBeCloseTo(0, 9);
        expect(r.z).toBeCloseTo(-1, 9); // +X → −Z for a right-handed +90° about +Y
    });

    it('rotating by q then by its conjugate returns the vector', () => {
        const q = rotationQuat({ axis: v3(0.3, 1, 0.2), omega: 0.7, phase0: 0.4 }, 2.0);
        const v = v3(1.2, -0.4, 2.5);
        const back = quatRotateVec(quatConjugate(q), quatRotateVec(q, v));
        expect(back.x).toBeCloseTo(v.x, 9);
        expect(back.y).toBeCloseTo(v.y, 9);
        expect(back.z).toBeCloseTo(v.z, 9);
    });

    it('preserves length', () => {
        const q = rotationQuat(spinY, 3.3);
        const v = v3(3, -1, 2);
        expect(len(quatRotateVec(q, v))).toBeCloseTo(len(v), 9);
    });
});

describe('frame conversion', () => {
    it('a point co-rotating with the planet is at rest in the rotating frame', () => {
        // A point fixed on the equator at radius R. In the rotating (body) frame
        // it sits at +X; in inertial space it is that point rotated by θ(t) with
        // velocity ω×r. Feeding both back through toRotating must recover rest.
        const R = 6.371e6;
        const t = 5;
        const q = rotationQuat(spinY, t);
        const rWorld = quatRotateVec(q, v3(R, 0, 0));
        const w = omegaVec(spinY);
        const vWorld = v3(
            w.y * rWorld.z - w.z * rWorld.y,
            w.z * rWorld.x - w.x * rWorld.z,
            w.x * rWorld.y - w.y * rWorld.x
        );
        const local = toRotating(rWorld, vWorld, spinY, t);
        expect(len(local.v)).toBeLessThan(1e-6);
        expect(local.r.z).toBeCloseTo(0, 3);
        expect(local.r.x).toBeCloseTo(R, 3);
    });

    it('toInertial is the inverse of toRotating', () => {
        const rot: Rotation = { axis: v3(0.2, 1, -0.1), omega: 0.05, phase0: 1.1 };
        const t = 37;
        const r = v3(1e6, 2e5, -3e5);
        const v = v3(120, -60, 240);
        const local = toRotating(r, v, rot, t);
        const back = toInertial(local.r, local.v, rot, t);
        expect(back.r.x).toBeCloseTo(r.x, 3);
        expect(back.r.y).toBeCloseTo(r.y, 3);
        expect(back.r.z).toBeCloseTo(r.z, 3);
        expect(back.v.x).toBeCloseTo(v.x, 3);
        expect(back.v.y).toBeCloseTo(v.y, 3);
        expect(back.v.z).toBeCloseTo(v.z, 3);
    });
});
