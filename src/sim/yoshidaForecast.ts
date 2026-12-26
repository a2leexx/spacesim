import { add, len, scale, sub, type Vec3 } from './vec3';
import { dominantBody, bodyPosition, bodyPositionsAt, bodyVelocity, type World } from './world';
import { accelerationAtPositions } from './gravity';
import { density } from './atmosphere';
import {
    dragDecay,
    type TrajectoryOptions,
    type TrajectoryResult,
    type TrajectorySample,
} from './integrator';
import type { Body } from './body';
import type { ShipState } from './ship';
import { yoshida6Step } from './yoshida6';

export const YOSHIDA_STEP_FRACTION = 0.01;

const STEP_BLOCK_SIZE = 16; // constant h and dominant body within a block
const SURFACE_BISECT_ITERS = 14;
const SAMPLE_SPACING_FRACTION = 0.008; // max displacement per rendered sample, fraction of |r|

export interface YoshidaForecastOptions extends TrajectoryOptions {
    // Fraction of local dynamical timescale sqrt(r^3/mu) per step, independent
    // of the requested forecast horizon. Default 0.01.
    stepFraction?: number;
}

export interface YoshidaForecastResult extends TrajectoryResult {
    forceEvaluations: number;
    dominantBodySwitches: number;
}

// Experimental forecast: Yoshida-6 gravity inside symmetric Strang drag
// splitting D(h/2) -> Yoshida6(h) -> D(h/2). At each block boundary the
// integration frame re-anchors to the local dominant body via inertial state.
export function propagateForecastYoshida(
    world: World,
    ship: ShipState,
    t0: number,
    t1: number,
    options: YoshidaForecastOptions = {}
): YoshidaForecastResult {
    const frac = options.stepFraction ?? YOSHIDA_STEP_FRACTION;
    if (!(frac > 0 && Number.isFinite(frac))) {
        throw new RangeError('Yoshida forecast stepFraction must be a positive finite number');
    }

    let dom = dominantBody(world, ship.r, t0);
    let r = sub(ship.r, bodyPosition(world, dom.id, t0));
    let v = sub(ship.v, bodyVelocity(world, dom.id, t0));
    let t = t0;
    let steps = 0;
    let forceEvaluations = 0;
    let dominantBodySwitches = 0;
    let stopEarly = false;
    const maxSubsteps = options.maxSubsteps ?? 500000;
    const maxStep =
        options.maxStep !== undefined && options.maxStep > 0 ? options.maxStep : Infinity;

    const samples: TrajectorySample[] = [];
    const shouldSample = options.collect === true || options.sampleInterval !== undefined;
    const pushSample = (tt: number, rr: Vec3, vv: Vec3): void => {
        samples.push({
            t: tt,
            r: add(rr, bodyPosition(world, dom.id, tt)),
            v: add(vv, bodyVelocity(world, dom.id, tt)),
        });
    };
    let lastSampleT = t0;
    let lastSampleR = { ...r };
    if (shouldSample) pushSample(t0, r, v);

    const thrustAt = options.thrustAccel;
    const zero: Vec3 = { x: 0, y: 0, z: 0 };
    const kAt = (rr: Vec3): number => {
        if (!dom.atmosphere) return 0;
        const alt = len(rr) - dom.radius;
        return 0.5 * density(dom.atmosphere, alt) * ship.dragCoef;
    };

    interface StepOutput {
        r: Vec3;
        v: Vec3;
        positions: Map<string, Vec3>;
    }

    // Second derivative of the frame origin's rail: for a translating frame
    // a_rel = g(r_ship) - d2(r_origin)/dt2. Subtracting g(origin) instead breaks
    // translation invariance (and makes frame switches jump) when the rail is
    // a Kepler rail that ignores perturbers of the origin itself.
    const originAccelAt = (tt: number): Vec3 => {
        const eps = 20;
        const pPlus = bodyPosition(world, dom.id, tt + eps);
        const p0 = bodyPosition(world, dom.id, tt);
        const pMinus = bodyPosition(world, dom.id, tt - eps);
        const inv = 1 / (eps * eps);
        return {
            x: (pPlus.x - 2 * p0.x + pMinus.x) * inv,
            y: (pPlus.y - 2 * p0.y + pMinus.y) * inv,
            z: (pPlus.z - 2 * p0.z + pMinus.z) * inv,
        };
    };

    // Inner Yoshida stages sample moving planets at their own stage times: in a
    // fast-moving planet frame, freezing ephemerides skews tidal geometry.
    let stagePositionsTime = NaN;
    let stagePositions: Map<string, Vec3> | null = null;
    const positionsAt = (stageT: number): Map<string, Vec3> => {
        if (stagePositions && stageT === stagePositionsTime) return stagePositions;
        stagePositions = bodyPositionsAt(world, stageT);
        stagePositionsTime = stageT;
        return stagePositions;
    };

    const stepOnce = (rr: Vec3, vv: Vec3, tt: number, dt: number): StepOutput => {
        const originAccel = originAccelAt(tt);
        const accel = (ar: Vec3, stageT: number): Vec3 => {
            forceEvaluations++;
            const positions = positionsAt(stageT);
            const pt = positions.get(dom.id)!;
            const thrust = thrustAt ? thrustAt(stageT) : zero;
            return sub(
                add(accelerationAtPositions(world, add(ar, pt), positions), thrust),
                originAccel
            );
        };
        const vHalfStart = dragDecay(vv, kAt(rr), dt / 2);
        const next = yoshida6Step(rr, vHalfStart, tt, dt, accel);
        return {
            r: next.r,
            v: dragDecay(next.v, kAt(next.r), dt / 2),
            positions: positionsAt(tt + dt),
        };
    };

    // Bodies' positions in the same epoch map share exact relative offsets to
    // dom, so body-local distances are computed directly from relative r.
    const surfaceBodyInside = (rr: Vec3, positions: Map<string, Vec3>, bodyId: string): boolean => {
        const relCenter = sub(positions.get(bodyId)!, positions.get(dom.id)!);
        const b = world.byId.get(bodyId)!;
        return len(sub(rr, relCenter)) <= b.radius;
    };

    const crossedBody = (out: StepOutput): Body | null => {
        let best: Body | null = null;
        let deepest = -Infinity;
        for (const b of world.bodies) {
            const relCenter = sub(out.positions.get(b.id)!, out.positions.get(dom.id)!);
            const penetration = b.radius - len(sub(out.r, relCenter));
            if (penetration >= 0 && penetration > deepest) {
                best = b;
                deepest = penetration;
            }
        }
        return best;
    };

    while (!stopEarly && t < t1 && steps < maxSubsteps) {
        // Re-anchor relative r/v to the current dominant body from a single
        // world state: frame translation only, no physical state jump.
        const worldR = add(r, bodyPosition(world, dom.id, t));
        const worldV = add(v, bodyVelocity(world, dom.id, t));
        const nextDom = dominantBody(world, worldR, t);
        if (nextDom.id !== dom.id) {
            dom = nextDom;
            r = sub(worldR, bodyPosition(world, dom.id, t));
            v = sub(worldV, bodyVelocity(world, dom.id, t));
            dominantBodySwitches++;
            lastSampleR = { ...r };
        }

        const rMag = len(r);
        const blockStep = dom.mu > 0 ? frac * Math.sqrt((rMag * rMag * rMag) / dom.mu) : t1 - t;
        const h = Math.min(blockStep, maxStep);

        for (let i = 0; i < STEP_BLOCK_SIZE && t < t1 && steps < maxSubsteps; i++) {
            const dt = Math.min(h, t1 - t);
            if (!(dt > 0)) break;

            const next = stepOnce(r, v, t, dt);
            const finite =
                Number.isFinite(next.r.x + next.r.y + next.r.z) &&
                Number.isFinite(next.v.x + next.v.y + next.v.z);
            if (!finite) {
                stopEarly = true;
                break;
            }
            steps++;

            const hitBody = crossedBody(next);
            if (hitBody) {
                // Bisect crossing on the hit body so impact point lies on its surface.
                let lo = 0;
                let hi = dt;
                let impact = next;
                for (let b = 0; b < SURFACE_BISECT_ITERS; b++) {
                    const mid = (lo + hi) / 2;
                    const cand = stepOnce(r, v, t, mid);
                    if (surfaceBodyInside(cand.r, cand.positions, hitBody.id)) {
                        hi = mid;
                        impact = cand;
                    } else {
                        lo = mid;
                    }
                }
                const relCenter = sub(
                    impact.positions.get(hitBody.id)!,
                    impact.positions.get(dom.id)!
                );
                const fromCenter = sub(impact.r, relCenter);
                r = add(
                    relCenter,
                    scale(fromCenter, hitBody.radius / Math.max(len(fromCenter), 1e-9))
                );
                v = impact.v;
                t += hi;
                stopEarly = true;
                if (shouldSample) pushSample(t, r, v);
                break;
            }

            r = next.r;
            v = next.v;
            t += dt;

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
                    pushSample(t, r, v);
                    lastSampleT = t;
                    lastSampleR = { ...r };
                }
            }
        }
    }

    return {
        r: add(r, bodyPosition(world, dom.id, t)),
        v: add(v, bodyVelocity(world, dom.id, t)),
        t,
        samples,
        truncated: t < t1,
        forceEvaluations,
        dominantBodySwitches,
    };
}
