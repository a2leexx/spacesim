import { add, dot, len, scale, sub, type Vec3 } from './vec3';
import { dominantBody, bodyPosition, bodyPositionsAt, bodyVelocity, type World } from './world';
import { accelerationAtPositions } from './gravity';
import { density } from './atmosphere';
import {
    dragDecay,
    type TrajectoryOptions,
    type TrajectoryResult,
    type TrajectorySample,
} from './integrator';
import type { ShipState } from './ship';

// Per-step tolerances for the forecast Euler integrator: stronger local
// acceleration/curvature refines the step instead of using one orbital scale.
const TOL_VELOCITY_CHANGE = 0.005; // fraction of |v| changed per step
const TOL_TURN = 0.005; // rad, velocity direction change per step (~0.29 deg)
const TOL_POSITION_FRACTION = 1e-4; // positional error scale relative to |r|
const ORBITAL_STEP_CAP = 0.01; // upper bound relative to sqrt(|r|^3 / mu_dom)
const SAMPLE_SPACING_FRACTION = 0.008; // max displacement per rendered sample, fraction of |r|
const MIN_STEP = 1e-6;

// Chooses an adaptive step for semi-implicit Euler from local acceleration.
export function adaptiveForecastStep(
    accel: Vec3,
    velocity: Vec3,
    position: Vec3,
    maxStep = Infinity
): number {
    const aMag = len(accel);
    if (!(aMag > 1e-12)) return maxStep;
    const vMag = len(velocity);
    const limits: number[] = [maxStep];

    if (vMag > 0) {
        limits.push((TOL_VELOCITY_CHANGE * vMag) / aMag);
        const vhat = scale(velocity, 1 / vMag);
        const aPerp = sub(accel, scale(vhat, dot(accel, vhat)));
        const aPerpMag = len(aPerp);
        if (aPerpMag > 1e-12) limits.push((TOL_TURN * vMag) / aPerpMag);
    }
    const posScale = Math.max(len(position), 1);
    limits.push(Math.sqrt((2 * TOL_POSITION_FRACTION * posScale) / aMag));

    const dt = Math.min(...limits);
    if (!Number.isFinite(dt)) return maxStep;
    return Math.max(dt, MIN_STEP);
}

// Forecast-only integrator: semi-implicit Euler in the dominant body's
// co-moving frame with an acceleration-adaptive step. The simulation itself
// keeps leapfrog in integrator.ts; a separate loop keeps the two explicit.
export function propagateForecast(
    world: World,
    ship: ShipState,
    t0: number,
    t1: number,
    options: TrajectoryOptions = {}
): TrajectoryResult {
    const dom = dominantBody(world, ship.r, t0);
    let r = sub(ship.r, bodyPosition(world, dom.id, t0));
    let v = sub(ship.v, bodyVelocity(world, dom.id, t0));
    let t = t0;
    let steps = 0;
    const maxSubsteps = options.maxSubsteps ?? 500000;

    const samples: TrajectorySample[] = [];
    const shouldSample = options.collect === true || options.sampleInterval !== undefined;
    let positionsTime = NaN;
    let positionsCache: Map<string, Vec3> | null = null;
    const positionsAt = (tt: number): Map<string, Vec3> => {
        if (positionsCache && tt === positionsTime) return positionsCache;
        positionsCache = bodyPositionsAt(world, tt);
        positionsTime = tt;
        return positionsCache;
    };
    const emit = (tt: number, rr: Vec3, vv: Vec3): void => {
        samples.push({
            t: tt,
            r: add(rr, positionsAt(tt).get(dom.id)!),
            v: add(vv, bodyVelocity(world, dom.id, tt)),
        });
    };
    let lastSampleT = t0;
    let lastSampleR = { ...r };
    if (shouldSample) emit(t0, r, v);

    const thrustAt = options.thrustAccel;
    const zero: Vec3 = { x: 0, y: 0, z: 0 };
    const accel = (rr: Vec3, tt: number): Vec3 => {
        const positions = positionsAt(tt);
        const pt = positions.get(dom.id)!;
        const aBody = accelerationAtPositions(world, pt, positions);
        const thrust = thrustAt ? thrustAt(tt) : zero;
        return sub(add(accelerationAtPositions(world, add(rr, pt), positions), thrust), aBody);
    };
    const kAt = (rr: Vec3): number => {
        if (!dom.atmosphere) return 0;
        const alt = len(rr) - dom.radius;
        return 0.5 * density(dom.atmosphere, alt) * ship.dragCoef;
    };

    while (t < t1 && steps < maxSubsteps) {
        const rMag = len(r);
        const vMag = len(v);
        const orbitalTimescale =
            dom.mu > 0 && rMag > 0 ? Math.sqrt((rMag * rMag * rMag) / dom.mu) : Infinity;
        const spatialStepCap = vMag > 0 ? (ORBITAL_STEP_CAP * rMag) / vMag : Infinity;
        const stepCap = Math.min(
            options.maxStep ?? Infinity,
            ORBITAL_STEP_CAP * orbitalTimescale,
            spatialStepCap
        );
        const a = accel(r, t);
        const adaptive = adaptiveForecastStep(a, v, r, stepCap);
        const dt = Math.min(adaptive, t1 - t);
        if (!(dt > 0)) break;

        const v0 = dragDecay(v, kAt(r), dt / 2);
        const vNew = add(v0, scale(a, dt));
        r = add(r, scale(vNew, dt));
        v = dragDecay(vNew, kAt(r), dt / 2);
        t += dt;
        steps++;

        if (shouldSample) {
            const interval = options.sampleInterval;
            const spatialDue =
                interval !== undefined &&
                len(sub(r, lastSampleR)) >= SAMPLE_SPACING_FRACTION * Math.max(len(r), 1);
            const due =
                options.collect === true ||
                interval === undefined ||
                t - lastSampleT >= interval ||
                spatialDue ||
                t >= t1;
            if (due) {
                emit(t, r, v);
                lastSampleT = t;
                lastSampleR = { ...r };
            }
        }
    }

    return {
        r: add(r, positionsAt(t).get(dom.id)!),
        v: add(v, bodyVelocity(world, dom.id, t)),
        t,
        samples,
        truncated: t < t1,
    };
}
