import { describe, it, expect } from 'vitest';
import { v3, sub, len, type Vec3 } from '../../src/sim/vec3';
import {
    solveKepler,
    elementsFromState,
    stateFromElements,
    meanMotion,
    positionFromOrbit,
    propagate,
} from '../../src/sim/kepler';

const MU = 3.986e12; // 1a

function expectVecClose(actual: Vec3, expected: Vec3, relTol: number) {
    const scale = Math.max(len(expected), 1);
    const err = len(sub(actual, expected)) / scale;
    expect(err).toBeLessThan(relTol);
}

describe('positionFromOrbit', () => {
    it('matches full Kepler state positions across orbital phases', () => {
        const orbit = { a: 2e6, e: 0.4, i: 0.35, phase0: 0.7 };
        const el = { ...orbit, Omega: 0, omega: 0, nu: orbit.phase0, mu: MU };
        for (const t of [0, 300, 1500, 5000]) {
            const expected = propagate(el, t).r;
            expectVecClose(positionFromOrbit(orbit, MU, t), expected, 1e-12);
        }
    });
});

describe('solveKepler', () => {
    it('ellipse: M=0 and M=pi are fixed points', () => {
        expect(solveKepler(0, 0.5)).toBeCloseTo(0, 12);
        expect(solveKepler(Math.PI, 0.5)).toBeCloseTo(Math.PI, 10);
    });

    it('hyperbola: returns a finite anomaly (no NaN)', () => {
        const H = solveKepler(1.0, 1.5);
        expect(Number.isFinite(H)).toBe(true);
        // satisfies M = e*sinh(H) - H
        expect(1.5 * Math.sinh(H) - H).toBeCloseTo(1.0, 8);
    });
});

describe('elementsFromState / stateFromElements', () => {
    it('circular equatorial: e≈0, a≈|r|, round-trip', () => {
        const R = 8.371e5;
        const vc = Math.sqrt(MU / R);
        const r = v3(R, 0, 0);
        const v = v3(0, vc, 0);
        const el = elementsFromState(r, v, MU);
        expect(el.e).toBeCloseTo(0, 9);
        expect(el.a / R).toBeCloseTo(1, 9);
        const rt = stateFromElements(el);
        expectVecClose(rt.r, r, 1e-9);
        expectVecClose(rt.v, v, 1e-9);
    });

    it('ellipse e=0.5: round-trip to 1e-9 relative', () => {
        const a = 1e7;
        const e = 0.5;
        const rp = a * (1 - e);
        const vp = Math.sqrt((MU * (1 + e)) / (a * (1 - e)));
        const r = v3(rp, 0, 0);
        const v = v3(0, vp, 0);
        const el = elementsFromState(r, v, MU);
        expect(el.e).toBeCloseTo(0.5, 9);
        expect(el.a / a).toBeCloseTo(1, 9);
        const rt = stateFromElements(el);
        expectVecClose(rt.r, r, 1e-9);
        expectVecClose(rt.v, v, 1e-9);
    });

    it('hyperbola e=1.5: a<0, e recovered', () => {
        const a = -1e7;
        const e = 1.5;
        const rp = a * (1 - e); // positive
        const vp = Math.sqrt((MU * (1 + e)) / rp);
        const r = v3(rp, 0, 0);
        const v = v3(0, vp, 0);
        const el = elementsFromState(r, v, MU);
        expect(el.a).toBeLessThan(0);
        expect(el.e).toBeCloseTo(1.5, 9);
        const rt = stateFromElements(el);
        expectVecClose(rt.r, r, 1e-8);
        expectVecClose(rt.v, v, 1e-8);
    });
});

describe('meanMotion / propagate', () => {
    it('meanMotion = sqrt(mu/a^3)', () => {
        const a = 1e7;
        expect(meanMotion(MU, a)).toBeCloseTo(Math.sqrt(MU / a ** 3), 15);
    });

    it('propagate over one period returns the starting position', () => {
        const a = 1e7;
        const e = 0.5;
        const rp = a * (1 - e);
        const vp = Math.sqrt((MU * (1 + e)) / (a * (1 - e)));
        const el = elementsFromState(v3(rp, 0, 0), v3(0, vp, 0), MU);
        const T = (2 * Math.PI) / meanMotion(MU, el.a);
        const start = stateFromElements(el);
        const after = propagate(el, T);
        expectVecClose(after.r, start.r, 1e-6);
        expectVecClose(after.v, start.v, 1e-6);
    });
});
