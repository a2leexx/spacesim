import { describe, it, expect } from 'vitest';
import { v3, add, sub, dot, norm, len, dist, type Vec3 } from '../../src/sim/vec3';
import { meanMotion, propagate } from '../../src/sim/kepler';
import { positionAt } from '../../src/sim/body';
import {
    bodyPosition,
    bodyPositionsAt,
    bodyVelocity,
    dominantBody,
    hillRadius,
} from '../../src/sim/world';
import { accelerationAt, accelerationAtPositions } from '../../src/sim/gravity';
import { createM1World, createHomeWorld } from '../../src/content/world';

function expectVecClose(actual: Vec3, expected: Vec3, relTol: number) {
    const err = len(sub(actual, expected)) / Math.max(len(expected), 1);
    expect(err).toBeLessThan(relTol);
}

describe('positionAt', () => {
    it('circular orbit returns to start after one period', () => {
        const w = createM1World();
        const planet = w.byId.get('1a')!;
        const star = w.byId.get('star1')!;
        const T = (2 * Math.PI) / meanMotion(star.mu, planet.orbit!.a);
        const origin = v3(0, 0, 0);
        const start = positionAt(planet, star.mu, origin, 0);
        const after = positionAt(planet, star.mu, origin, T);
        expectVecClose(after, start, 1e-6);
        expect(len(start)).toBeCloseTo(planet.orbit!.a, -3);
    });
});

describe('accelerationAt', () => {
    it('at 1a surface the toward-center component ≈ surface g', () => {
        const w = createM1World();
        const R = 6.371e5;
        const planetPos = bodyPosition(w, '1a', 0);
        const P = add(planetPos, v3(0, R, 0)); // perpendicular to star direction
        const acc = accelerationAt(w, P, 0);
        const g = 3.986e12 / (R * R);
        const towardCenter = norm(sub(planetPos, P));
        expect(dot(acc, towardCenter)).toBeCloseTo(g, 0);
        expect(len(acc)).toBeGreaterThan(g * 0.99);
    });
});

describe('dominantBody', () => {
    it('near 1a surface = 1a; far from all = Star 1', () => {
        const w = createM1World();
        const R = 6.371e5;
        const P = add(bodyPosition(w, '1a', 0), v3(0, R, 0));
        expect(dominantBody(w, P, 0).id).toBe('1a');
        expect(dominantBody(w, v3(5e10, 0, 0), 0).id).toBe('star1');
    });

    it('Hill sphere of 1a encloses the moon orbit, so 1a owns out to the moon', () => {
        const w = createHomeWorld();
        const planet = w.byId.get('1a')!;
        const star = w.byId.get('star1')!;
        const moon = w.byId.get('1a-1')!;
        expect(hillRadius(moon, planet)).toBeLessThan(moon.orbit!.a); // moon keeps its own Hill
        expect(hillRadius(planet, star)).toBeGreaterThan(moon.orbit!.a); // planet owns past the moon
        const p0 = bodyPosition(w, '1a', 0);
        // just inside the moon orbit still resolves to 1a, not the star
        expect(dominantBody(w, add(p0, v3(0, 0.9 * moon.orbit!.a, 0)), 0).id).toBe('1a');
        // a body sitting on the moon is owned by the moon, not the planet
        const moonPos = bodyPosition(w, '1a-1', 0);
        expect(dominantBody(w, add(moonPos, v3(0, moon.radius + 1e4, 0)), 0).id).toBe('1a-1');
    });
});

describe('bodyPosition', () => {
    it('star is fixed at its position; planet orbits it', () => {
        const w = createM1World();
        expectVecClose(bodyPosition(w, 'star1', 12345), v3(0, 0, 0), 1e-12);
        const p = bodyPosition(w, '1a', 0);
        expect(dist(p, v3(0, 0, 0))).toBeCloseTo(w.byId.get('1a')!.orbit!.a, -3);
    });
});

describe('bodyVelocity', () => {
    it('star velocity is zero; planet velocity is prograde and tangential', () => {
        const w = createM1World();
        expect(len(bodyVelocity(w, 'star1', 0))).toBe(0);
        const v = bodyVelocity(w, '1a', 0);
        // at t=0 planet at (a,0,0), prograde velocity along +Y, radial component ~0
        expect(v.y).toBeGreaterThan(0);
        expect(Math.abs(v.x)).toBeLessThan(1);
    });

    it('moon velocity is inertial (includes parent planet orbital velocity)', () => {
        const w = createHomeWorld();
        const v1a = bodyVelocity(w, '1a', 0);
        const vmoon = bodyVelocity(w, '1a-1', 0);
        const moon = w.byId.get('1a-1')!;
        const el = {
            a: moon.orbit!.a,
            e: 0,
            i: 0,
            Omega: 0,
            omega: 0,
            nu: moon.orbit!.phase0,
            mu: w.byId.get('1a')!.mu,
        };
        const vrel = propagate(el, 0).v;
        expectVecClose(vmoon, add(v1a, vrel), 1e-9);
        expect(len(vmoon)).toBeGreaterThan(len(v1a) * 0.9);
    });
});

describe('bodyPositionsAt', () => {
    it('matches bodyPosition and the acceleration field for every body', () => {
        const w = createHomeWorld();
        for (const t of [0, 1234, 98765.4]) {
            const positions = bodyPositionsAt(w, t);
            for (const b of w.bodies) {
                expectVecClose(positions.get(b.id)!, bodyPosition(w, b.id, t), 1e-12);
            }
            const probe = add(positions.get('1a')!, v3(6.5e5, 1e5, 2e4));
            expectVecClose(
                accelerationAtPositions(w, probe, positions),
                accelerationAt(w, probe, t),
                1e-12
            );
        }
    });
});
