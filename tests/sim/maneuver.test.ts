import { describe, expect, it } from 'vitest';
import { add, dot, len, scale, sub, v3 } from '../../src/sim/vec3';
import { createWorld, type World } from '../../src/sim/world';
import type { Body } from '../../src/sim/body';
import type { ShipState } from '../../src/sim/ship';
import { quatRotate } from '../../src/sim/ship';
import { integrate, propagateTrajectory } from '../../src/sim/integrator';
import { arrivalWarpStep, forecastCoast, forecastManeuver } from '../../src/sim/maneuver';
import { createM1World, createUniverseWorld } from '../../src/content/world';
import { bodyPosition, bodyVelocity } from '../../src/sim/world';

const MU = 3.986e12;
const R = 6.371e5;

function oneBodyWorld(atmosphere: Body['atmosphere'] = null): World {
    const b: Body = {
        id: '1a',
        name: '1a',
        kind: 'planet',
        mu: MU,
        radius: R,
        parent: null,
        orbit: null,
        rotation: { axis: v3(0, 1, 0), omega: 7.272e-5, phase0: 0 },
        atmosphere,
        position: v3(0, 0, 0),
    };
    return createWorld([b]);
}

function circularShip(altitude = 200e3, dragCoef = 0): ShipState {
    const r = R + altitude;
    const vc = Math.sqrt(MU / r);
    return {
        r: v3(r, 0, 0),
        v: v3(0, vc, 0),
        attitude: { w: 1, x: 0, y: 0, z: 0 },
        omega: v3(0, 0, 0),
        throttle: 0,
        thrustAccel: 90,
        mass: 1000,
        dragCoef,
    };
}

function closestSample<T extends { t: number }>(samples: T[], t: number): T {
    let best = samples[0];
    for (const s of samples) {
        if (Math.abs(s.t - t) < Math.abs(best.t - t)) best = s;
    }
    return best;
}

describe('propagateTrajectory', () => {
    it('matches integrate for coast and constant thrust', () => {
        const world = oneBodyWorld();
        const base = circularShip();
        const thrust = scale(quatRotate(base.attitude, v3(0, 0, 1)), 0.5 * base.thrustAccel);
        const ship = { ...base, throttle: 0.5 };
        const res = propagateTrajectory(world, base, 0, 600, {
            thrustAccel: () => thrust,
        });
        const reference = integrate(world, ship, 0, 600);
        expect(res.t).toBeCloseTo(600, 6);
        expect(len(sub(res.r, reference.r))).toBeLessThan(1e-6);
        expect(len(sub(res.v, reference.v))).toBeLessThan(1e-9);
    });

    it('samples at the requested interval and reports truncation', () => {
        const world = oneBodyWorld();
        const ship = circularShip();
        const res = propagateTrajectory(world, ship, 0, 400, { sampleInterval: 100 });
        expect(res.truncated).toBe(false);
        expect(res.samples.length).toBeGreaterThanOrEqual(2);
        expect(res.samples[0].t).toBe(0);
        expect(res.samples[res.samples.length - 1].t).toBeCloseTo(400, 6);
        for (let i = 1; i < res.samples.length; i++) {
            expect(res.samples[i].t).toBeGreaterThan(res.samples[i - 1].t);
        }

        const cut = propagateTrajectory(world, ship, 0, 10000, { maxSubsteps: 2 });
        expect(cut.truncated).toBe(true);
        expect(cut.t).toBeLessThan(10000);
    });

    it('applies atmospheric drag decay', () => {
        const world = oneBodyWorld({ rho0: 1.2, H: 5000, top: 1e5 });
        const ship = circularShip(60e3, 0.0005);
        const res = propagateTrajectory(world, ship, 0, 120);
        expect(len(res.v)).toBeLessThan(len(ship.v));
    });
});

describe('forecastCoast', () => {
    it('closes a circular orbit over one period and returns to start', () => {
        const world = oneBodyWorld();
        const ship = circularShip();
        const fc = forecastCoast(world, ship, 0, '1a')!;
        expect(fc).not.toBeNull();
        expect(fc.truncated).toBe(false);
        const r = R + 200e3;
        const period = 2 * Math.PI * Math.sqrt(r ** 3 / MU);
        expect(fc.t1).toBeCloseTo(period, -1);
        expect(fc.samples.length).toBeGreaterThan(100);
        const first = fc.samples[0];
        const last = fc.samples[fc.samples.length - 1];
        expect(first.t).toBeCloseTo(0, 9);
        expect(last.t).toBeCloseTo(period, 3);
        expect(len(sub(last.r, first.r)) / r).toBeLessThan(0.002);
    });

    it('works relative to a planet moving in a multi-body field', () => {
        const world = createM1World();
        const planet = world.byId.get('1a')!;
        const r = R + 200e3;
        const pos = add(bodyPosition(world, '1a', 0), v3(r, 0, 0));
        const vel = add(bodyVelocity(world, '1a', 0), v3(0, Math.sqrt(MU / r), 0));
        const ship = { ...circularShip(), r: pos, v: vel };
        const fc = forecastCoast(world, ship, 0, planet.id)!;
        expect(fc).not.toBeNull();
        expect(fc.samples.length).toBeGreaterThan(10);
        for (const s of fc.samples.slice(0, 20)) {
            expect(Number.isFinite(len(s.r))).toBe(true);
        }
    });
});

describe('forecastManeuver', () => {
    it('applies a finite prograde burn with the exact dv and duration', () => {
        const world = oneBodyWorld();
        const ship = circularShip();
        const node = { refBodyId: '1a', time: 300, prograde: 60, normal: 0, radial: 0 };
        const fc = forecastManeuver(world, ship, 0, node)!;
        expect(fc).not.toBeNull();
        expect(fc.valid).toBe(true);
        expect(fc.dv).toBeCloseTo(60, 9);
        expect(fc.burnDirection).not.toBeNull();
        expect(len(fc.burnDirection!)).toBeCloseTo(1, 9);
        const duration = 60 / ship.thrustAccel;
        expect(fc.burnDuration).toBeCloseTo(duration, 9);
        expect(fc.burnStart).toBeCloseTo(300 - duration / 2, 6);
        expect(fc.burnEnd).toBeCloseTo(300 + duration / 2, 6);

        const startSample = closestSample(fc.samples, fc.burnStart);
        const endSample = closestSample(fc.samples, fc.burnEnd);
        expect(startSample.t).toBeCloseTo(fc.burnStart, 6);
        expect(endSample.t).toBeCloseTo(fc.burnEnd, 6);
        const step = fc.burnDuration / 40;
        const coast = propagateTrajectory(
            world,
            { ...ship, r: startSample.r, v: startSample.v },
            fc.burnStart,
            fc.burnEnd,
            { maxStep: step }
        );
        const deltaV = sub(endSample.v, coast.v);
        expect(len(sub(deltaV, scale(fc.burnDirection!, fc.dv)))).toBeLessThan(0.05);
        expect(fc.samples.length).toBeGreaterThan(100);
    });

    it('clips the burn window to now when the node is too close', () => {
        const world = oneBodyWorld();
        const ship = circularShip();
        const fc = forecastManeuver(world, ship, 0, {
            refBodyId: '1a',
            time: 0.1,
            prograde: 900,
            normal: 0,
            radial: 0,
        })!;
        expect(fc.valid).toBe(true);
        expect(fc.burnDuration).toBeCloseTo(10, 9);
        expect(fc.burnStart).toBe(0);
        expect(fc.burnEnd).toBeCloseTo(10, 6);
    });

    it('keeps zero dv as a pure coast forecast', () => {
        const world = oneBodyWorld();
        const ship = circularShip();
        const node = { refBodyId: '1a', time: 300, prograde: 0, normal: 0, radial: 0 };
        const fc = forecastManeuver(world, ship, 0, node)!;
        expect(fc.valid).toBe(true);
        expect(fc.dv).toBe(0);
        expect(fc.burnDirection).toBeNull();
        expect(fc.samples.length).toBeGreaterThan(100);
    });

    it('rejects a node in the past', () => {
        const world = oneBodyWorld();
        const ship = circularShip();
        expect(
            forecastManeuver(world, ship, 500, {
                refBodyId: '1a',
                time: 100,
                prograde: 10,
                normal: 0,
                radial: 0,
            })
        ).toBeNull();
    });

    it('uses all three orbital axes to build the burn vector', () => {
        const world = oneBodyWorld();
        const ship = circularShip();
        const node = { refBodyId: '1a', time: 300, prograde: 100, normal: 0, radial: 0 };
        const progradeOnly = forecastManeuver(world, ship, 0, node)!;
        const mixed = forecastManeuver(world, ship, 0, {
            ...node,
            normal: 100,
            radial: 100,
        })!;
        expect(Math.abs(mixed.dv - Math.sqrt(3) * 100)).toBeLessThan(0.05);
        expect(
            Math.abs(dot(progradeOnly.burnDirection!, mixed.burnDirection!) - 1 / Math.sqrt(3))
        ).toBeLessThan(1e-3);
        expect(
            Math.abs(dot(mixed.basis.normal, mixed.burnDirection!) - 1 / Math.sqrt(3))
        ).toBeLessThan(1e-3);
    });

    it('uses a radial axis perpendicular to prograde and normal for maneuvers', () => {
        const world = oneBodyWorld();
        const ship = circularShip();
        ship.v = v3(300, Math.sqrt(MU / (R + 200e3)), 0); // nonzero radial velocity
        const fm = forecastManeuver(world, ship, 0, {
            refBodyId: '1a',
            time: 300,
            prograde: 0,
            normal: 100,
            radial: 100,
        })!;
        const b = fm.basis;
        const expected = {
            x: b.prograde.y * b.normal.z - b.prograde.z * b.normal.y,
            y: b.prograde.z * b.normal.x - b.prograde.x * b.normal.z,
            z: b.prograde.x * b.normal.y - b.prograde.y * b.normal.x,
        };
        expect(b.radial.x).toBeCloseTo(expected.x, 9);
        expect(b.radial.y).toBeCloseTo(expected.y, 9);
        expect(b.radial.z).toBeCloseTo(expected.z, 9);
        expect(dot(b.radial, b.prograde)).toBeCloseTo(0, 9);
        expect(dot(b.radial, b.normal)).toBeCloseTo(0, 9);
        expect(dot(fm.burnDirection!, b.radial)).toBeCloseTo(1 / Math.sqrt(2), 9);
        expect(dot(fm.burnDirection!, b.normal)).toBeCloseTo(1 / Math.sqrt(2), 9);
    });
});

describe('explicit forecast horizon', () => {
    it('overrides coast horizon with a fixed duration and reaches its end', () => {
        const world = oneBodyWorld();
        const ship = circularShip();
        const duration = 3600;
        const fc = forecastCoast(world, ship, 0, '1a', duration)!;
        expect(fc).not.toBeNull();
        expect(fc.t1).toBeCloseTo(duration, 9);
        expect(fc.truncated).toBe(false);
        expect(fc.samples[fc.samples.length - 1].t).toBeCloseTo(duration, 6);
    });

    it('extends the post-burn coast to the chosen duration', () => {
        const world = oneBodyWorld();
        const ship = circularShip();
        const duration = 3600;
        const fm = forecastManeuver(
            world,
            ship,
            0,
            { refBodyId: '1a', time: 1200, prograde: 30, normal: 0, radial: 0 },
            duration
        )!;
        expect(fm).not.toBeNull();
        expect(fm.truncated).toBe(false);
        expect(fm.samples[fm.samples.length - 1].t).toBeCloseTo(fm.burnEnd + duration, 3);
    });
});

describe('forecast horizon across reference bodies', () => {
    function moonOrbitShip(world: World): { ship: ShipState; period: number } {
        const moon = world.byId.get('1a-1')!;
        const radius = moon.radius + 100e3;
        const moonPos = bodyPosition(world, '1a-1', 0);
        const moonVel = bodyVelocity(world, '1a-1', 0);
        const ship: ShipState = {
            r: add(moonPos, v3(radius, 0, 0)),
            v: add(moonVel, v3(0, Math.sqrt(moon.mu / radius), 0)),
            attitude: { w: 1, x: 0, y: 0, z: 0 },
            omega: v3(0, 0, 0),
            throttle: 0,
            thrustAccel: 90,
            mass: 1000,
            dragCoef: 0,
        };
        const period = 2 * Math.PI * Math.sqrt(radius ** 3 / moon.mu);
        return { ship, period };
    }

    it('bounds coast forecasts by the dominant body even for another reference', () => {
        const world = createUniverseWorld();
        const { ship, period } = moonOrbitShip(world);
        for (const refId of ['1a-1', '1a', 'star1']) {
            const fc = forecastCoast(world, ship, 0, refId)!;
            expect(fc).not.toBeNull();
            expect(fc.truncated).toBe(false);
            expect(Math.abs(fc.t1 - period) / period).toBeLessThan(0.02);
            expect(fc.samples.length).toBeLessThan(1000);
        }
    });

    it('bounds the post-burn coast by the dominant body too', () => {
        const world = createUniverseWorld();
        const { ship, period } = moonOrbitShip(world);
        const fm = forecastManeuver(world, ship, 0, {
            refBodyId: '1a',
            time: 1200,
            prograde: 50,
            normal: 0,
            radial: 0,
        })!;
        expect(fm).not.toBeNull();
        expect(fm.valid).toBe(true);
        expect(fm.truncated).toBe(false);
        expect(fm.samples.length).toBeLessThan(1500);
        expect(fm.samples[fm.samples.length - 1].t - 1200).toBeLessThan(period * 2);
    });
});

describe('arrivalWarpStep', () => {
    it('does not overshoot the target with one frame', () => {
        for (const remaining of [0.5, 10, 120, 10000, 1e8]) {
            const dt = 0.05;
            const warp = arrivalWarpStep(remaining, dt, 2e6);
            expect(warp * dt).toBeLessThanOrEqual(remaining);
            expect(warp).toBeGreaterThanOrEqual(1);
        }
    });

    it('respects the altitude warp cap', () => {
        expect(arrivalWarpStep(1e9, 0.01, 200e3)).toBeLessThanOrEqual(500);
        expect(arrivalWarpStep(1e-6, 0.016, 200e3)).toBe(1);
    });
});
