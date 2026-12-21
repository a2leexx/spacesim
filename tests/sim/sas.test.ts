import { describe, expect, it } from 'vitest';
import { orbitSasTarget, vectorSasTarget, type OrbitSasMode } from '../../src/sim/sas';
import { quatRotate } from '../../src/sim/ship';
import { norm, v3, type Vec3 } from '../../src/sim/vec3';

const nose = (mode: OrbitSasMode, r: Vec3, v: Vec3): Vec3 => {
    const target = orbitSasTarget(mode, r, v);
    expect(target).not.toBeNull();
    expect(Object.values(target!).every(Number.isFinite)).toBe(true);
    return quatRotate(target!, v3(0, 0, 1));
};

describe('orbitSasTarget', () => {
    it.each([
        ['prograde', v3(0, 1, 0)],
        ['retrograde', v3(0, -1, 0)],
        ['normal', v3(0, 0, 1)],
        ['antinormal', v3(0, 0, -1)],
        ['radial-out', v3(1, 0, 0)],
        ['radial-in', v3(-1, 0, 0)],
    ] as const)('points +Z along %s', (mode, expected) => {
        const actual = nose(mode, v3(1, 0, 0), v3(0, 2, 0));
        expect(actual.x).toBeCloseTo(expected.x, 9);
        expect(actual.y).toBeCloseTo(expected.y, 9);
        expect(actual.z).toBeCloseTo(expected.z, 9);
    });

    it('uses velocity including its radial component for prograde', () => {
        const velocity = norm(v3(1, 2, 0));
        const actual = nose('prograde', v3(1, 0, 0), velocity);
        expect(actual.x).toBeCloseTo(velocity.x, 9);
        expect(actual.y).toBeCloseTo(velocity.y, 9);
        expect(actual.z).toBeCloseTo(velocity.z, 9);
    });

    it('derives radial axes as prograde x normal, perpendicular to velocity', () => {
        const r = v3(1, 0, 0);
        const velocity = norm(v3(1, 2, 0));
        const radialOut = nose('radial-out', r, velocity);
        const radialIn = nose('radial-in', r, velocity);
        const normal = norm(v3(0, 0, 1));
        const expected = {
            x: velocity.y * normal.z - velocity.z * normal.y,
            y: velocity.z * normal.x - velocity.x * normal.z,
            z: velocity.x * normal.y - velocity.y * normal.x,
        };
        expect(radialOut.x).toBeCloseTo(expected.x, 9);
        expect(radialOut.y).toBeCloseTo(expected.y, 9);
        expect(radialOut.z).toBeCloseTo(expected.z, 9);
        expect(
            radialOut.x * velocity.x + radialOut.y * velocity.y + radialOut.z * velocity.z
        ).toBeCloseTo(0, 9);
        expect(radialOut.x).toBeCloseTo(-radialIn.x, 9);
        expect(radialOut.y).toBeCloseTo(-radialIn.y, 9);
        expect(radialOut.z).toBeCloseTo(-radialIn.z, 9);
    });

    it('returns null for a degenerate orbit basis', () => {
        expect(orbitSasTarget('normal', v3(1, 0, 0), v3(2, 0, 0))).toBeNull();
        expect(orbitSasTarget('prograde', v3(0, 0, 0), v3(0, 1, 0))).toBeNull();
        expect(orbitSasTarget('prograde', v3(1, 0, 0), v3(0, 0, 0))).toBeNull();
    });
});

describe('vectorSasTarget', () => {
    it('points +Z along the direction and preserves the reference roll plane', () => {
        const target = vectorSasTarget(v3(0, 0, 2), v3(1, 0, 0));
        expect(target).not.toBeNull();
        const nose = quatRotate(target!, v3(0, 0, 1));
        expect(nose.x).toBeCloseTo(0, 9);
        expect(nose.y).toBeCloseTo(0, 9);
        expect(nose.z).toBeCloseTo(1, 9);
        const right = quatRotate(target!, v3(1, 0, 0));
        expect(right.x).toBeCloseTo(1, 9);
        expect(right.y).toBeCloseTo(0, 9);
        expect(right.z).toBeCloseTo(0, 9);
    });

    it('handles a direction parallel to the reference with a valid orthogonal basis', () => {
        const target = vectorSasTarget(v3(1, 0, 0), v3(1, 0, 0));
        expect(target).not.toBeNull();
        expect(Object.values(target!).every(Number.isFinite)).toBe(true);
        const nose = quatRotate(target!, v3(0, 0, 1));
        expect(nose.x).toBeCloseTo(1, 9);
        expect(nose.y).toBeCloseTo(0, 9);
        expect(nose.z).toBeCloseTo(0, 9);
    });

    it('returns null for a zero direction', () => {
        expect(vectorSasTarget(v3(0, 0, 0), v3(1, 0, 0))).toBeNull();
    });
});
