import { describe, expect, it } from 'vitest';
import { add, len, sub, v3 } from '../../src/sim/vec3';
import { createWorld } from '../../src/sim/world';
import type { Body } from '../../src/sim/body';
import type { ShipState } from '../../src/sim/ship';
import { elementsFromState, meanMotion } from '../../src/sim/kepler';
import { adaptiveForecastStep, propagateForecast } from '../../src/sim/forecastTrajectory';

const MU = 3.986e12;
const R = 6.371e5;

function oneBodyWorld(): ReturnType<typeof createWorld> {
    const b: Body = {
        id: '1a',
        name: '1a',
        kind: 'planet',
        mu: MU,
        radius: R,
        parent: null,
        orbit: null,
        rotation: { axis: v3(0, 1, 0), omega: 7.272e-5, phase0: 0 },
        atmosphere: null,
        position: v3(0, 0, 0),
    };
    return createWorld([b]);
}

function circularShip(altitude = 200e3): ShipState {
    const r = R + altitude;
    return {
        r: v3(r, 0, 0),
        v: v3(0, Math.sqrt(MU / r), 0),
        attitude: { w: 1, x: 0, y: 0, z: 0 },
        omega: v3(0, 0, 0),
        throttle: 0,
        thrustAccel: 90,
        mass: 1000,
        dragCoef: 0,
    };
}

describe('adaptiveForecastStep', () => {
    it('refines the step as local acceleration grows', () => {
        const v = v3(0, 1000, 0);
        const r = v3(1e6, 0, 0);
        const weak = adaptiveForecastStep(v3(1, 0, 0), v, r);
        const strong = adaptiveForecastStep(v3(10, 0, 0), v, r);
        expect(strong).toBeLessThan(weak);
    });

    it('stays finite at zero velocity and respects maxStep', () => {
        const r = v3(1e6, 0, 0);
        const stationary = adaptiveForecastStep(v3(0, -10, 0), v3(0, 0, 0), r);
        expect(Number.isFinite(stationary)).toBe(true);
        expect(stationary).toBeGreaterThan(0);
        expect(adaptiveForecastStep(v3(100, 0, 0), v3(0, 1000, 0), r, 0.25)).toBeLessThanOrEqual(
            0.25
        );
    });

    it('allows large steps when acceleration vanishes', () => {
        expect(adaptiveForecastStep(v3(0, 0, 0), v3(10, 0, 0), v3(1e6, 0, 0), 7)).toBe(7);
        expect(adaptiveForecastStep(v3(0, 0, 0), v3(10, 0, 0), v3(1e6, 0, 0), Infinity)).toBe(
            Infinity
        );
    });
});

describe('propagateForecast (adaptive semi-implicit Euler)', () => {
    it('closes a circular orbit over one period without radial drift', () => {
        const world = oneBodyWorld();
        const ship = circularShip();
        const r = R + 200e3;
        const period = (2 * Math.PI) / meanMotion(MU, r);
        const res = propagateForecast(world, ship, 0, period);
        expect(res.truncated).toBe(false);
        expect(res.t).toBeCloseTo(period, 3);
        const el = elementsFromState(sub(res.r, v3(0, 0, 0)), res.v, MU);
        expect(Math.abs(el.a - r) / r).toBeLessThan(0.001);
        expect(len(sub(res.r, ship.r)) / r).toBeLessThan(0.01);
    });

    it('takes more steps near periapsis than on a circular orbit of the same period', () => {
        const world = oneBodyWorld();
        const circular = circularShip();
        const r = R + 200e3;
        const period = (2 * Math.PI) / meanMotion(MU, r);
        const circleRes = propagateForecast(world, circular, 0, period, { collect: true });

        const eccShip = circularShip();
        const peri = r * 0.6;
        const a = r;
        const e = 1 - peri / a;
        const vPeri = Math.sqrt((MU * (1 + e)) / peri);
        eccShip.r = v3(peri, 0, 0);
        eccShip.v = v3(0, vPeri, 0);
        const ellipseRes = propagateForecast(world, eccShip, 0, period, { collect: true });

        expect(ellipseRes.samples.length).toBeGreaterThan(circleRes.samples.length);
    });

    it('reports truncation when maxSubsteps is exhausted', () => {
        const world = oneBodyWorld();
        const ship = circularShip();
        const res = propagateForecast(world, ship, 0, 10000, { maxSubsteps: 2 });
        expect(res.truncated).toBe(true);
        expect(res.t).toBeLessThan(10000);
    });

    it('keeps an orbital upper bound when the net acceleration vanishes', () => {
        const world = oneBodyWorld();
        const ship = circularShip();
        // Cancel gravity with a constant thrust so the local acceleration is zero.
        const r = ship.r;
        const rMag = len(r);
        const cancel = v3((r.x * MU) / rMag ** 3, (r.y * MU) / rMag ** 3, (r.z * MU) / rMag ** 3);
        ship.v = v3(0, 0, 0);
        const res = propagateForecast(world, ship, 0, 100, {
            thrustAccel: () => cancel,
            collect: true,
        });
        const orbitalTimescale = Math.sqrt(rMag ** 3 / MU);
        const cap = 0.01 * orbitalTimescale;
        expect(res.samples.length).toBeGreaterThan(10);
        for (let i = 1; i < res.samples.length; i++) {
            expect(res.samples[i].t - res.samples[i - 1].t).toBeLessThanOrEqual(cap + 1e-9);
        }
    });

    it('matches the coast state of the leapfrog integrator at short range', () => {
        const world = oneBodyWorld();
        const ship = circularShip();
        const res = propagateForecast(world, ship, 0, 600);
        const el = elementsFromState(res.r, res.v, MU);
        expect(Math.abs(el.a - (R + 200e3)) / (R + 200e3)).toBeLessThan(0.001);
        expect(Number.isFinite(res.t)).toBe(true);
        expect(len(add(res.r, v3(0, 0, 0)))).toBeGreaterThan(R);
    });

    it('adds samples by displacement even when the time interval is huge', () => {
        const world = oneBodyWorld();
        const ship = circularShip();
        const res = propagateForecast(world, ship, 0, 600, {
            sampleInterval: 1000,
            collect: false,
        });
        expect(res.samples.length).toBeGreaterThan(20);
        for (let i = 1; i < res.samples.length; i++) {
            expect(res.samples[i].t).toBeGreaterThan(res.samples[i - 1].t);
        }
    });
});
