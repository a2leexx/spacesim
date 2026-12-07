import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
    basisFromUp,
    clampPhi,
    damp,
    sphericalToCartesian,
} from '../../src/render/orbitCamera';
import { v3 } from '../../src/sim/vec3';

describe('basisFromUp', () => {
    it('is orthonormal with up = the supplied vector', () => {
        const b = basisFromUp(v3(0.3, 0.8, -0.5));
        expect(b.up.length()).toBeCloseTo(1, 9);
        expect(b.right.length()).toBeCloseTo(1, 9);
        expect(b.forward.length()).toBeCloseTo(1, 9);
        expect(b.up.dot(b.right)).toBeCloseTo(0, 9);
        expect(b.up.dot(b.forward)).toBeCloseTo(0, 9);
        expect(b.right.dot(b.forward)).toBeCloseTo(0, 9);
    });

    it('stays stable when up is near the reference axis (+X)', () => {
        const b = basisFromUp(v3(1, 0.0001, 0));
        expect(b.right.length()).toBeCloseTo(1, 6);
        expect(b.forward.length()).toBeCloseTo(1, 6);
    });

    it('falls back to +Y for a degenerate (zero) up', () => {
        const b = basisFromUp(v3(0, 0, 0));
        expect(b.up.y).toBeCloseTo(1, 9);
    });
});

describe('clampPhi', () => {
    it('keeps phi off the poles', () => {
        expect(clampPhi(-1)).toBeGreaterThan(0);
        expect(clampPhi(Math.PI + 1)).toBeLessThan(Math.PI);
        expect(clampPhi(Math.PI / 2)).toBeCloseTo(Math.PI / 2, 9);
    });
});

describe('damp', () => {
    it('decays toward zero and is monotonic in lambda', () => {
        const a = damp(1, 8, 0.016);
        expect(a).toBeGreaterThan(0);
        expect(a).toBeLessThan(1);
        expect(damp(1, 16, 0.016)).toBeLessThan(a);
        expect(damp(0, 8, 0.016)).toBe(0);
    });
});

describe('sphericalToCartesian', () => {
    it('phi=0 places the camera straight up; phi=pi/2 in the horizontal plane', () => {
        const basis = basisFromUp(v3(0, 1, 0));
        const top = sphericalToCartesian({ radius: 10, theta: 0, phi: 0 }, basis);
        expect(top.y).toBeCloseTo(10, 9);
        expect(Math.hypot(top.x, top.z)).toBeCloseTo(0, 9);

        const side = sphericalToCartesian({ radius: 10, theta: 0, phi: Math.PI / 2 }, basis);
        expect(side.y).toBeCloseTo(0, 9);
        expect(side.length()).toBeCloseTo(10, 9);
    });

    it('preserves radius regardless of angles', () => {
        const basis = basisFromUp(v3(0.2, 1, -0.3));
        for (const phi of [0.2, 1.0, 2.0, 3.0]) {
            for (const theta of [0, 1.5, 3.0]) {
                const p = sphericalToCartesian({ radius: 7, theta, phi }, basis);
                expect(p.length()).toBeCloseTo(7, 6);
            }
        }
    });
});

describe('camera up follows the local vertical', () => {
    // On the equator, the radial "up" is +X; a camera above it should look down
    // along -X with screen-up = +X.
    it('orients the camera with up along the radial normal', () => {
        const up = v3(1, 0, 0);
        const b = basisFromUp(up);
        const offset = sphericalToCartesian({ radius: 50, theta: 0, phi: 1.2 }, b);
        const cam = new THREE.PerspectiveCamera();
        cam.position.copy(offset);
        cam.up.copy(b.up);
        cam.lookAt(new THREE.Vector3(0, 0, 0));
        const screenUp = new THREE.Vector3(0, 1, 0).applyQuaternion(
            cam.getWorldQuaternion(new THREE.Quaternion())
        );
        // Screen up should be close to the radial normal, not world +Y.
        expect(screenUp.dot(new THREE.Vector3(1, 0, 0))).toBeGreaterThan(0.5);
    });
});
