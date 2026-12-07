import { describe, it, expect } from 'vitest';
import { orbitPath, bodyOrbitPath, pickBody } from '../../src/render/orbitPath';
import { bodyPosition, createWorld } from '../../src/sim/world';
import { len, v3 } from '../../src/sim/vec3';
import type { Body } from '../../src/sim/body';

const MU = 1.32712440018e20; // star mu

describe('orbitPath', () => {
    it('circular orbit is closed and planar', () => {
        const pts = orbitPath({ a: 1e10, e: 0, i: 0, Omega: 0, omega: 0, nu: 0, mu: MU }, 64);
        expect(pts).toHaveLength(65);
        expect(len(pts[0])).toBeCloseTo(1e10, -2);
        for (const p of pts) {
            expect(len(p)).toBeCloseTo(1e10, -2);
            expect(p.z).toBeCloseTo(0, 6);
        }
        expect(pts[64].x).toBeCloseTo(pts[0].x, -2);
        expect(pts[64].y).toBeCloseTo(pts[0].y, -2);
    });

    it('inclined orbit leaves the xy plane', () => {
        const pts = orbitPath(
            { a: 1e10, e: 0.3, i: Math.PI / 4, Omega: 0, omega: 0, nu: 0, mu: MU },
            64
        );
        expect(pts.some((p) => Math.abs(p.z) > 1e9)).toBe(true);
        for (const p of pts) expect(Number.isFinite(len(p))).toBe(true);
    });

    it('hyperbolic orbit is an open finite arc', () => {
        const pts = orbitPath({ a: -1e10, e: 1.5, i: 0, Omega: 0, omega: 0, nu: 0, mu: MU }, 64);
        expect(pts.length).toBeGreaterThan(2);
        for (const p of pts) expect(Number.isFinite(len(p))).toBe(true);
        const ends = Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y);
        expect(ends).toBeGreaterThan(1e9);
    });

    it('degenerate elements yield no path', () => {
        expect(orbitPath({ a: NaN, e: NaN, i: 0, Omega: 0, omega: 0, nu: 0, mu: MU }, 32)).toEqual(
            []
        );
        expect(orbitPath({ a: 1e10, e: 1, i: 0, Omega: 0, omega: 0, nu: 0, mu: MU }, 32)).toEqual(
            []
        );
    });
});

describe('bodyOrbitPath', () => {
    it('radius range matches periapsis/apoapsis', () => {
        const body: Body = {
            id: 'b',
            name: 'B',
            kind: 'planet',
            mu: 1e13,
            radius: 1e6,
            parent: 's',
            orbit: { a: 1e10, e: 0.2, i: 0.1, phase0: 0.5 },
            rotation: { axis: v3(0, 1, 0), omega: 7.272e-5, phase0: 0 },
            atmosphere: null,
        };
        const pts = bodyOrbitPath(body, MU, 128);
        const world = createWorld([
            {
                id: 's',
                name: 'S',
                kind: 'star',
                mu: MU,
                radius: 1e8,
                parent: null,
                orbit: null,
                rotation: { axis: v3(0, 1, 0), omega: 7.272e-5, phase0: 0 },
                atmosphere: null,
                position: v3(0, 0, 0),
            },
            body,
        ]);
        const radii = pts.map(len);
        expect(Math.min(...radii)).toBeCloseTo(1e10 * 0.8, -2);
        expect(Math.max(...radii)).toBeCloseTo(1e10 * 1.2, -2);
        expect(bodyPosition(world, 'b', 0)).toBeDefined();
    });

    it('returns [] without an orbit', () => {
        const body: Body = {
            id: 's',
            name: 'S',
            kind: 'star',
            mu: MU,
            radius: 1e8,
            parent: null,
            orbit: null,
            rotation: { axis: v3(0, 1, 0), omega: 7.272e-5, phase0: 0 },
            atmosphere: null,
        };
        expect(bodyOrbitPath(body, MU, 32)).toEqual([]);
    });
});

describe('pickBody', () => {
    const mk = (id: string): Body => ({
        id,
        name: id,
        kind: 'planet',
        mu: 1,
        radius: 1,
        parent: null,
        orbit: null,
        rotation: { axis: v3(0, 1, 0), omega: 7.272e-5, phase0: 0 },
        atmosphere: null,
    });
    it('picks nearest within threshold', () => {
        const a = mk('a');
        const b = mk('b');
        expect(
            pickBody(
                [
                    { body: a, x: 100, y: 100 },
                    { body: b, x: 130, y: 100 },
                ],
                105,
                100
            )
        ).toBe(a);
    });
    it('returns null outside threshold', () => {
        expect(pickBody([{ body: mk('a'), x: 100, y: 100 }], 200, 200)).toBeNull();
    });
});
