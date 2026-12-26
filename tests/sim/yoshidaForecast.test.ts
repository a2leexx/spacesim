import { describe, expect, it } from 'vitest';
import { dot, len, sub, v3 } from '../../src/sim/vec3';
import {
    bodyPosition,
    bodyVelocity,
    createWorld,
    dominantBody,
    type World,
} from '../../src/sim/world';
import type { Atmosphere, Body } from '../../src/sim/body';
import { IDENTITY_QUAT, type ShipState } from '../../src/sim/ship';
import { meanMotion, propagate, type Elements } from '../../src/sim/kepler';
import { leapfrogStep } from '../../src/sim/integrator';
import { accelerationAt } from '../../src/sim/gravity';
import { createUniverseWorld } from '../../src/content/world';
import { propagateForecastYoshida } from '../../src/sim/yoshidaForecast';

const MU = 3.986e12;
const R = 6.371e5;

function oneBodyWorld(atmosphere: Atmosphere | null = null): World {
    const b: Body = {
        id: '1a',
        name: '1a',
        kind: 'planet',
        mu: MU,
        radius: R,
        parent: null,
        orbit: null,
        rotation: { axis: v3(0, 0, 1), omega: 0, phase0: 0 },
        atmosphere,
        position: v3(0, 0, 0),
    };
    return createWorld([b]);
}

function shipFromElements(el: Elements, dragCoef = 0): ShipState {
    const { r, v } = propagate(el, 0);
    return {
        r,
        v,
        attitude: IDENTITY_QUAT,
        omega: v3(0, 0, 0),
        throttle: 0,
        thrustAccel: 0,
        mass: 1000,
        dragCoef,
    };
}

const relativePosError = (a: { x: number; y: number; z: number }, b: typeof a, scaleRef: number) =>
    len(sub(a, b)) / scaleRef;

describe('propagateForecastYoshida', () => {
    it('keeps specific orbital energy bounded over 200 orbits without secular drift', () => {
        const a = 2e6;
        const el: Elements = { a, e: 0.3, i: 0, Omega: 0, omega: 0, nu: 0.2, mu: MU };
        const ship = shipFromElements(el);
        const period = (2 * Math.PI) / meanMotion(MU, a);
        const orbits = 200;
        const res = propagateForecastYoshida(oneBodyWorld(), ship, 0, period * orbits, {
            stepFraction: 0.004,
            collect: true,
        });

        expect(res.truncated).toBe(false);
        const eScale = MU / a;
        const energies = res.samples.map((s) => 0.5 * dot(s.v, s.v) - MU / len(s.r));
        const minE = energies.reduce((m, x) => Math.min(m, x), Infinity);
        const maxE = energies.reduce((m, x) => Math.max(m, x), -Infinity);
        const quarter = Math.floor(energies.length / 4);
        const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
        const firstMean = mean(energies.slice(0, quarter));
        const lastMean = mean(energies.slice(-quarter));

        expect((maxE - minE) / eScale).toBeLessThan(1e-7);
        expect(Math.abs(lastMean - firstMean) / eScale).toBeLessThan(1e-10);
    });

    it.each([0.5, 0.8])('closes eccentric orbit e=%s against Kepler', (e) => {
        const world = oneBodyWorld();
        const a = e === 0.5 ? 3e6 : 5e6;
        const el: Elements = { a, e, i: 0.1, Omega: 0.2, omega: 0.4, nu: 0.3, mu: MU };
        const ship = shipFromElements(el);
        const period = (2 * Math.PI) / meanMotion(MU, a);

        for (const turns of [1, 10]) {
            const tEnd = period * turns;
            const expected = propagate(el, tEnd);
            const yoshi = propagateForecastYoshida(world, ship, 0, tEnd, {
                stepFraction: 0.004,
            });

            expect(yoshi.truncated).toBe(false);
            expect(relativePosError(yoshi.r, expected.r, a)).toBeLessThan(1e-5);
        }
    });

    it('keeps violent drag dissipative and free of velocity-flip poles', () => {
        const atmosphere: Atmosphere = { rho0: 2, H: 8000, top: 80000 };
        const world = oneBodyWorld(atmosphere);
        const r0 = R + 40000;
        const ship: ShipState = {
            r: v3(r0, 0, 0),
            v: v3(0, 1500, 0),
            attitude: IDENTITY_QUAT,
            omega: v3(0, 0, 0),
            throttle: 0,
            thrustAccel: 0,
            mass: 1000,
            dragCoef: 50, // extreme stiffness: unstable for explicit drag kicks
        };
        const res = propagateForecastYoshida(world, ship, 0, 5, {
            stepFraction: 0.01,
            maxStep: 0.05,
            collect: true,
        });

        expect(res.truncated).toBe(false);
        expect(Number.isFinite(res.v.x + res.v.y + res.v.z)).toBe(true);
        expect(len(res.v)).toBeGreaterThan(0);
        expect(len(res.v)).toBeLessThan(len(ship.v));
        // Tangential displacement stays along the initial direction (no sign reversal).
        expect(dot(res.r, ship.v)).toBeGreaterThan(0);
        for (let i = 1; i < res.samples.length; i++) {
            expect(dot(res.samples[i].v, res.samples[i - 1].v)).toBeGreaterThan(0);
        }
    });

    it('stops at the body surface instead of integrating underground', () => {
        const world = oneBodyWorld({ rho0: 0.2, H: 8000, top: 60000 });
        const ship: ShipState = {
            r: v3(R + 10000, 0, 0),
            v: v3(-1500, 0, 0),
            attitude: IDENTITY_QUAT,
            omega: v3(0, 0, 0),
            throttle: 0,
            thrustAccel: 0,
            mass: 1000,
            dragCoef: 0.001,
        };
        const res = propagateForecastYoshida(world, ship, 0, 600, {
            stepFraction: 0.01,
            maxStep: 0.5,
        });
        expect(Math.abs(len(res.r) - R)).toBeLessThan(1);
        for (const s of res.samples) {
            expect(len(s.r)).toBeGreaterThan(R - 1);
        }
        expect(res.truncated).toBe(true);
    });

    it('re-anchors dom across Hill escape and follows inertial world reference', () => {
        const world = createUniverseWorld();
        const p = world.byId.get('1a')!;
        const bp = bodyPosition(world, p.id, 0);
        const bv = bodyVelocity(world, p.id, 0);
        const rStart = 1.2e6;
        const ship: ShipState = {
            r: v3(bp.x + rStart, bp.y, bp.z),
            v: v3(bv.x, bv.y + 3200, bv.z), // above local escape, crosses planet Hill sphere
            attitude: IDENTITY_QUAT,
            omega: v3(0, 0, 0),
            throttle: 0,
            thrustAccel: 0,
            mass: 1000,
            dragCoef: 0,
        };
        const duration = 8 * 3600;
        const res = propagateForecastYoshida(world, ship, 0, duration, {
            stepFraction: 0.004,
            maxSubsteps: 100000,
        });

        // Independent reference in a fixed inertial world frame (no moving origin).
        let refR = ship.r;
        let refV = ship.v;
        let rt = 0;
        while (rt < duration - 1e-9) {
            const dt = Math.min(0.5, duration - rt);
            ({ r: refR, v: refV } = leapfrogStep(refR, refV, rt, dt, (rr, tt) =>
                accelerationAt(world, rr, tt)
            ));
            rt += dt;
        }

        expect(dominantBody(world, res.r, res.t).id).not.toBe(p.id);
        expect(res.dominantBodySwitches).toBeGreaterThan(0);
        expect(res.truncated).toBe(false);
        expect(len(sub(res.r, refR))).toBeLessThan(60e3);
    });

    it('rejects non-positive step fractions and respects maxSubsteps', () => {
        const world = oneBodyWorld();
        const ship = shipFromElements({ a: 2e6, e: 0, i: 0, Omega: 0, omega: 0, nu: 0, mu: MU });
        expect(() => propagateForecastYoshida(world, ship, 0, 100, { stepFraction: 0 })).toThrow(
            RangeError
        );
        const res = propagateForecastYoshida(world, ship, 0, 1000, {
            stepFraction: 0.005,
            maxSubsteps: 10,
        });
        expect(res.truncated).toBe(true);
        expect(res.t).toBeGreaterThan(0);
        expect(res.t).toBeLessThan(1000);
    });
});
