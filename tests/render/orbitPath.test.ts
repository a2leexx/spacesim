import { describe, it, expect } from 'vitest';
import {
    orbitPath,
    bodyOrbitPath,
    pickBody,
    pickTrajectoryTime,
    trajectorySampleRelativeTo,
} from '../../src/render/orbitPath';
import { bodyPosition, bodyVelocity, createWorld } from '../../src/sim/world';
import { add, len, sub, v3 } from '../../src/sim/vec3';
import type { Body } from '../../src/sim/body';
import { createM1World } from '../../src/content/world';
import { forecastCoast } from '../../src/sim/maneuver';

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

describe('pickTrajectoryTime', () => {
    it('interpolates the timestamp along the nearest segment', () => {
        const pts = [
            { x: 0, y: 0, t: 10 },
            { x: 100, y: 0, t: 20 },
            { x: 100, y: 100, t: 30 },
        ];
        expect(pickTrajectoryTime(pts, 50, 5)).toBeCloseTo(15, 6);
        expect(pickTrajectoryTime(pts, 95, 50)).toBeCloseTo(25, 6);
        expect(pickTrajectoryTime(pts, 0, 0)).toBeCloseTo(10, 6);
    });

    it('returns null beyond the screen threshold', () => {
        const pts = [
            { x: 0, y: 0, t: 10 },
            { x: 100, y: 0, t: 20 },
        ];
        expect(pickTrajectoryTime(pts, 50, 100, 15)).toBeNull();
    });
});

describe('trajectorySampleRelativeTo', () => {
    it('keeps a planet-centered coast orbit local instead of carrying the planet motion', () => {
        const world = createM1World();
        const planet = world.byId.get('1a')!;
        const radius = planet.radius + 200e3;
        const pos = add(bodyPosition(world, '1a', 0), v3(radius, 0, 0));
        const vel = add(bodyVelocity(world, '1a', 0), v3(0, Math.sqrt(planet.mu / radius), 0));
        const ship = {
            r: pos,
            v: vel,
            attitude: { w: 1, x: 0, y: 0, z: 0 },
            omega: v3(0, 0, 0),
            throttle: 0,
            thrustAccel: 90,
            mass: 1000,
            dragCoef: 0,
        };
        const fc = forecastCoast(world, ship, 0, '1a')!;
        expect(fc).not.toBeNull();
        expect(fc.samples.length).toBeGreaterThan(20);
        for (const s of fc.samples) {
            const local = trajectorySampleRelativeTo(world, '1a', s);
            expect(Math.abs(len(local) - radius) / radius).toBeLessThan(0.01);
        }
        const rawSpan = len(sub(fc.samples[fc.samples.length - 1].r, fc.samples[0].r));
        expect(rawSpan).toBeGreaterThan(radius * 10);
    });

    it('subtracts the body position at the sample epoch', () => {
        const world = createM1World();
        const t = 1234;
        const sample = {
            t,
            r: add(bodyPosition(world, '1a', t), v3(1, 2, 3)),
            v: v3(0, 0, 0),
        };
        const local = trajectorySampleRelativeTo(world, '1a', sample);
        expect(local.x).toBeCloseTo(1, 6);
        expect(local.y).toBeCloseTo(2, 6);
        expect(local.z).toBeCloseTo(3, 6);
    });
});
