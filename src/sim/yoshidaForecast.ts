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
import type { ShipState } from './ship';
import { yoshida6Step } from './yoshida6';

export const YOSHIDA_STEP_FRACTION = 0.01;

const STEP_BLOCK_SIZE = 16; // constant h within a block; recomputed at block start
const SURFACE_BISECT_ITERS = 14;
const SAMPLE_SPACING_FRACTION = 0.008; // max displacement per rendered sample, fraction of |r|

export interface YoshidaForecastOptions extends TrajectoryOptions {
    // Fraction of local dynamical timescale sqrt(r^3/mu) per step, independent
    // of the requested forecast horizon. Default 0.01.
    stepFraction?: number;
}

export interface YoshidaForecastResult extends TrajectoryResult {
    forceEvaluations: number;
}

// Experimental forecast: Yoshida-6 gravity inside symmetric Strang drag
// splitting D(h/2) -> Yoshida6(h) -> D(h/2). Block-fixed local step keeps h fine
// at pericenter regardless of horizon length; dragDecay sees only positive dt.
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

    const dom = dominantBody(world, ship.r, t0);
    let r = sub(ship.r, bodyPosition(world, dom.id, t0));
    let v = sub(ship.v, bodyVelocity(world, dom.id, t0));
    let t = t0;
    let steps = 0;
    let forceEvaluations = 0;
    let surfaceStop = false;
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

    // One outer step: planetary ephemerides are evaluated once at tt and reused
    // by all inner Yoshida kicks (step is short compared with planet orbits).
    const stepOnce = (rr: Vec3, vv: Vec3, tt: number, dt: number): { r: Vec3; v: Vec3 } => {
        const positions = bodyPositionsAt(world, tt);
        const pt = positions.get(dom.id)!;
        const aBody = accelerationAtPositions(world, pt, positions);
        const accel = (ar: Vec3, stageT: number): Vec3 => {
            forceEvaluations++;
            const thrust = thrustAt ? thrustAt(stageT) : zero;
            return sub(add(accelerationAtPositions(world, add(ar, pt), positions), thrust), aBody);
        };
        const vHalfStart = dragDecay(vv, kAt(rr), dt / 2);
        const next = yoshida6Step(rr, vHalfStart, tt, dt, accel);
        return { r: next.r, v: dragDecay(next.v, kAt(next.r), dt / 2) };
    };

    while (!surfaceStop && t < t1 && steps < maxSubsteps) {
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
                surfaceStop = true; // stop the run early; t stays before t1
                break;
            }
            steps++;

            if (len(next.r) <= dom.radius) {
                // Bisect the crossing so the reported impact lies on the
                // surface instead of overshooting tens of km underground.
                let lo = 0;
                let hi = dt;
                let impact = next;
                for (let b = 0; b < SURFACE_BISECT_ITERS; b++) {
                    const mid = (lo + hi) / 2;
                    const cand = stepOnce(r, v, t, mid);
                    if (len(cand.r) <= dom.radius) {
                        hi = mid;
                        impact = cand;
                    } else {
                        lo = mid;
                    }
                }
                r = scale(impact.r, dom.radius / Math.max(len(impact.r), 1e-9));
                v = impact.v;
                t += hi;
                surfaceStop = true;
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
    };
}
