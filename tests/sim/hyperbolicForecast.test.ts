import { describe, expect, it } from 'vitest';
import { add, dot, len, sub, type Vec3 } from '../../src/sim/vec3';
import { bodyPosition, bodyVelocity, hillRadius } from '../../src/sim/world';
import { createUniverseWorld } from '../../src/content/world';
import { elementsFromState, stateFromElements, type Elements } from '../../src/sim/kepler';
import { IDENTITY_QUAT, type ShipState } from '../../src/sim/ship';
import { forecastCoast, forecastManeuver } from '../../src/sim/maneuver';
import { propagateForecast } from '../../src/sim/forecastTrajectory';

const T0 = 1200;

function hyperbolicFlybyShip(startOutsideHill: boolean) {
    const world = createUniverseWorld();
    const ref = world.byId.get('1b')!;
    const parent = world.byId.get(ref.parent!)!;
    const rHill = hillRadius(ref, parent);
    const rPeri = ref.radius + 93e3;
    const eHyp = 30;
    const aHyp = rPeri / (1 - eHyp);
    const p = aHyp * (1 - eHyp * eHyp);
    const nuInf = Math.acos(-1 / eHyp);
    const nuEntry = Math.acos((p / rHill - 1) / eHyp);
    const nu0 = startOutsideHill ? -(nuEntry + 0.35 * (nuInf - nuEntry)) : -0.92 * nuInf;
    const el: Elements = {
        a: aHyp,
        e: eHyp,
        i: 0.35,
        Omega: 0.4,
        omega: 0.2,
        nu: nu0,
        mu: ref.mu,
    };
    const local = stateFromElements(el);
    const bp = bodyPosition(world, ref.id, T0);
    const bv = bodyVelocity(world, ref.id, T0);
    const ship: ShipState = {
        r: add(bp, local.r),
        v: add(bv, local.v),
        attitude: IDENTITY_QUAT,
        omega: { x: 0, y: 0, z: 0 },
        throttle: 0,
        thrustAccel: 0,
        mass: 1000,
        dragCoef: 0,
    };
    const r0 = len(sub(ship.r, bp));
    return { world, ref, rHill, rPeri, ship, r0, outsideAtStart: r0 >= rHill };
}

const pointLineDistance = (p: Vec3, a: Vec3, b: Vec3): number => {
    const ab = sub(b, a);
    const l2 = dot(ab, ab);
    if (l2 <= 0) return len(sub(p, a));
    const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2));
    return len(sub(p, add(a, { x: ab.x * t, y: ab.y * t, z: ab.z * t })));
};

describe('hyperbolic forecast (adaptive Y-doubling blocks and Hill horizon)', () => {
    it.each([true, false])(
        'Auto covers Hill sphere on inbound approach (startOutsideHill=%s) and ends on real exit',
        (startOutsideHill) => {
            const { world, ref, rHill, ship, outsideAtStart } =
                hyperbolicFlybyShip(startOutsideHill);
            expect(outsideAtStart).toBe(startOutsideHill);

            const fc = forecastCoast(world, ship, T0, ref.id, null)!;
            expect(fc).not.toBeNull();
            expect(fc.truncated).toBe(false);
            expect(fc.samples.length).toBeGreaterThan(60);

            const relR = fc.samples.map((s) => sub(s.r, bodyPosition(world, ref.id, s.t)));
            const dists = relR.map(len);
            expect(dists.some((d) => d < rHill)).toBe(true);
            expect(dists[dists.length - 1]).toBeGreaterThanOrEqual(rHill * 0.999);

            const lastRelV = sub(
                fc.samples[fc.samples.length - 1].v,
                bodyVelocity(world, ref.id, fc.t1)
            );
            expect(dot(relR[relR.length - 1], lastRelV)).toBeGreaterThan(0);

            // Compare sampled closest approach against a tight reference run:
            // stellar tide shifts true peri below the two-body osculating value.
            const refRun = propagateForecast(world, ship, T0, fc.t1, {
                collect: true,
                stepTolerance: 1e-10,
                maxSubstepsPerBlock: 128,
            });
            const minRefDist = Math.min(
                ...refRun.samples.map((s) => len(sub(s.r, bodyPosition(world, ref.id, s.t))))
            );
            const minAlt = Math.min(...dists) - ref.radius;
            expect(Math.abs(Math.min(...dists) - minRefDist)).toBeLessThan(2e3);
            expect(minAlt).toBeGreaterThan(60e3);

            // Span to Hill exit is the encounter window (minutes to a couple of hours),
            // not the 30-day technical ceiling.
            expect(fc.t1 - T0).toBeGreaterThan(5 * 60);
            expect(fc.t1 - T0).toBeLessThan(24 * 3600);
            expect(fc.t1).toBeCloseTo(fc.samples[fc.samples.length - 1].t, 5);
        }
    );

    it('drawn polyline follows a fine reference trajectory without straight-cut sagitta', () => {
        const { world, ref, ship } = hyperbolicFlybyShip(false);
        const fc = forecastCoast(world, ship, T0, ref.id, null)!;
        const refRun = propagateForecast(world, ship, T0, fc.t1, {
            collect: true,
            stepTolerance: 1e-10,
            maxSubstepsPerBlock: 128,
        });
        expect(refRun.truncated).toBe(false);

        let maxSagitta = 0;
        for (let i = 0; i < fc.samples.length - 1; i++) {
            const a = fc.samples[i];
            const b = fc.samples[i + 1];
            const pa = sub(a.r, bodyPosition(world, ref.id, a.t));
            const pb = sub(b.r, bodyPosition(world, ref.id, b.t));
            for (const rs of refRun.samples) {
                if (rs.t <= a.t || rs.t >= b.t) continue;
                const pr = sub(rs.r, bodyPosition(world, ref.id, rs.t));
                maxSagitta = Math.max(maxSagitta, pointLineDistance(pr, pa, pb));
            }
        }
        expect(maxSagitta).toBeLessThan(2e3); // < 2 km chord sagitta on the bend
    });

    it('respects a manual horizon duration on hyperbolic orbits', () => {
        const { world, ref, ship } = hyperbolicFlybyShip(false);
        const duration = 1800;
        const fc = forecastCoast(world, ship, T0, ref.id, duration)!;
        expect(fc.truncated).toBe(false);
        expect(fc.t1).toBeCloseTo(T0 + duration, 5);
        expect(fc.samples[fc.samples.length - 1].t).toBeCloseTo(T0 + duration, 4);
    });

    it('maneuver post-burn leg reaches Hill sphere exit on Auto horizon', () => {
        const { world, ref, rHill, ship } = hyperbolicFlybyShip(false);
        const burnShip = { ...ship, thrustAccel: 200 };
        const fm = forecastManeuver(world, burnShip, T0, {
            refBodyId: ref.id,
            time: T0 + 180,
            prograde: -4000,
            normal: 0,
            radial: 0,
        })!;
        expect(fm).not.toBeNull();
        expect(fm.valid).toBe(true);
        expect(fm.truncated).toBe(false);

        const last = fm.samples[fm.samples.length - 1];
        const relR = sub(last.r, bodyPosition(world, ref.id, last.t));
        const relV = sub(last.v, bodyVelocity(world, ref.id, last.t));
        expect(len(relR)).toBeGreaterThanOrEqual(rHill * 0.999);
        expect(dot(relR, relV)).toBeGreaterThan(0);
        // Last segment time extends well beyond the burn end to Hill exit.
        expect(last.t - fm.burnEnd).toBeGreaterThan(5 * 60);
        expect(last.t - fm.burnEnd).toBeLessThan(24 * 3600);
    });

    it('maxDistance horizon stop completes without marking truncated', () => {
        const { world, ref, ship } = hyperbolicFlybyShip(false);
        const res = propagateForecast(world, ship, T0, T0 + 30 * 86400, {
            collect: true,
            horizonStop: {
                refBodyId: ref.id,
                hillExitRadius: 1, // unreachable first entry threshold irrelevant for distance stop
                maxDistance: 40e6,
            },
        });
        expect(res.truncated).toBe(false);
        const rEnd = sub(res.r, bodyPosition(world, ref.id, res.t));
        expect(len(rEnd)).toBeGreaterThanOrEqual(40e6);
        expect(res.t).toBeLessThan(T0 + 30 * 86400);
    });

    it('osculating elements remain hyperbolic with peri near 93 km', () => {
        const { world, ref, ship, rPeri } = hyperbolicFlybyShip(false);
        const rRel = sub(ship.r, bodyPosition(world, ref.id, T0));
        const vRel = sub(ship.v, bodyVelocity(world, ref.id, T0));
        const el = elementsFromState(rRel, vRel, ref.mu);
        expect(el.e).toBeGreaterThan(1);
        expect(el.a * (1 - el.e)).toBeCloseTo(rPeri, -2);
    });
});
