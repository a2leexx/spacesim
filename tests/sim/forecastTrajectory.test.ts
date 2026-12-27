import { describe, expect, it } from 'vitest';
import { len, sub, v3 } from '../../src/sim/vec3';
import { bodyPosition, bodyVelocity, createWorld } from '../../src/sim/world';
import type { Body } from '../../src/sim/body';
import { IDENTITY_QUAT, type ShipState } from '../../src/sim/ship';
import { elementsFromState, meanMotion } from '../../src/sim/kepler';
import { createUniverseWorld } from '../../src/content/world';
import { propagateForecast } from '../../src/sim/forecastTrajectory';
import { propagateForecastYoshida } from '../../src/sim/yoshidaForecast';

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

describe('horizon-independent local stepping', () => {
    it('produces identical early trajectory states regardless of total horizon', () => {
        const world = oneBodyWorld();
        const ship = circularShip();
        const period = (2 * Math.PI) / meanMotion(MU, R + 200e3);
        const shortRun = propagateForecast(world, ship, 0, period, { collect: true });
        const longRun = propagateForecast(world, ship, 0, 20 * period, { collect: true });

        expect(longRun.truncated).toBe(false);
        expect(longRun.samples.length).toBeGreaterThan(shortRun.samples.length);
        // Exclude the last partial block of shortRun, where dt is clipped to t1.
        for (let i = 0; i < shortRun.samples.length - 20; i++) {
            expect(len(sub(longRun.samples[i].r, shortRun.samples[i].r))).toBeLessThan(1e-6);
        }
    });

    it('keeps the steep planet orbit bounded on 5d/10d/15d horizons without false impacts', () => {
        const world = createUniverseWorld();
        const p = world.byId.get('1a')!;
        const rPeri = p.radius + 104e3;
        const rApo = p.radius + 6.93e6;
        const e = (rApo - rPeri) / (rApo + rPeri);
        const bp = bodyPosition(world, p.id, 0);
        const bv = bodyVelocity(world, p.id, 0);
        const vp = Math.sqrt((p.mu * (1 + e)) / rPeri);
        const ship: ShipState = {
            r: v3(bp.x + rPeri, bp.y, bp.z),
            v: v3(bv.x, bv.y + vp, bv.z),
            attitude: IDENTITY_QUAT,
            omega: v3(0, 0, 0),
            throttle: 0,
            thrustAccel: 50,
            mass: 1000,
            dragCoef: 0.01,
        };

        const span10 = 10 * 86400;
        const ref10 = propagateForecastYoshida(world, ship, 0, span10, {
            stepTolerance: 1e-7,
            maxSubstepsPerBlock: 64,
        });
        expect(ref10.truncated).toBe(false);

        for (const days of [5, 10, 15]) {
            const span = days * 86400;
            const res = propagateForecast(world, ship, 0, span, {
                sampleInterval: span / 512,
                maxSubstepsPerBlock: 64,
            });
            expect(res.truncated).toBe(false);
            let maxRelR = 0;
            for (const s of res.samples) {
                maxRelR = Math.max(maxRelR, len(sub(s.r, bodyPosition(world, p.id, s.t))));
            }
            expect(maxRelR).toBeLessThan(20e6);
            if (days === 10) {
                // Over 32 precessing orbits phase along the ellipse disperses first;
                // orbital shape (a, e) must stay on the fine-step reference.
                const elRun = elementsFromState(
                    sub(res.r, bodyPosition(world, p.id, res.t)),
                    sub(res.v, bodyVelocity(world, p.id, res.t)),
                    p.mu
                );
                const elRef = elementsFromState(
                    sub(ref10.r, bodyPosition(world, p.id, ref10.t)),
                    sub(ref10.v, bodyVelocity(world, p.id, ref10.t)),
                    p.mu
                );
                expect(Math.abs(elRun.a - elRef.a)).toBeLessThan(20e3);
                expect(Math.abs(elRun.e - elRef.e)).toBeLessThan(0.02);
            }
        }
    });
});

describe('propagateForecast (Yoshida-6 with Strang drag split)', () => {
    it('closes a circular orbit over one period without radial drift', () => {
        const world = oneBodyWorld();
        const ship = circularShip();
        const r = R + 200e3;
        const period = (2 * Math.PI) / meanMotion(MU, r);
        const res = propagateForecast(world, ship, 0, period);
        expect(res.truncated).toBe(false);
        expect(res.t).toBeCloseTo(period, 6);
        const el = elementsFromState(res.r, res.v, MU);
        expect(Math.abs(el.a - r) / r).toBeLessThan(1e-6);
        expect(len(sub(res.r, ship.r)) / r).toBeLessThan(1e-5);
    });

    it('closes an eccentric orbit above the surface tightly over one period', () => {
        const world = oneBodyWorld();
        const peri = R + 50e3;
        const e = 0.5;
        const a = peri / (1 - e);
        const period = (2 * Math.PI) / meanMotion(MU, a);
        const ship = circularShip();
        ship.r = v3(peri, 0, 0);
        ship.v = v3(0, Math.sqrt((MU * (1 + e)) / peri), 0);
        const res = propagateForecast(world, ship, 0, period);
        expect(res.truncated).toBe(false);
        expect(len(sub(res.r, ship.r)) / peri).toBeLessThan(1e-5);
    });

    it('validates maxSubstepsPerBlock and stepTolerance bounds', () => {
        const world = oneBodyWorld();
        const ship = circularShip();
        expect(() => propagateForecast(world, ship, 0, 10000, { maxSubstepsPerBlock: 1 })).toThrow(
            RangeError
        );
        expect(() => propagateForecast(world, ship, 0, 10000, { stepTolerance: 0 })).toThrow(
            RangeError
        );
    });

    it('honors maxStep and keeps samples ordered on long horizons', () => {
        const world = oneBodyWorld();
        const ship = circularShip();
        const period = (2 * Math.PI) / meanMotion(MU, R + 200e3);
        const capped = propagateForecast(world, ship, 0, 50, { maxStep: 1, collect: true });
        for (let i = 1; i < capped.samples.length; i++) {
            expect(capped.samples[i].t - capped.samples[i - 1].t).toBeLessThanOrEqual(1 + 1e-9);
        }

        const longRun = propagateForecast(world, ship, 0, 20 * period, {
            sampleInterval: period / 100,
        });
        expect(longRun.truncated).toBe(false);
        for (let i = 1; i < longRun.samples.length; i++) {
            expect(longRun.samples[i].t).toBeGreaterThan(longRun.samples[i - 1].t);
        }
    });

    it('matches osculating elements over short intervals', () => {
        const world = oneBodyWorld();
        const ship = circularShip();
        const res = propagateForecast(world, ship, 0, 600);
        const el = elementsFromState(res.r, res.v, MU);
        expect(Math.abs(el.a - (R + 200e3)) / (R + 200e3)).toBeLessThan(1e-6);
        expect(Number.isFinite(res.t)).toBe(true);
        expect(len(res.r)).toBeGreaterThan(R);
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
