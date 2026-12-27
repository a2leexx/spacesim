import { add, dot, len, scale, sub, type Vec3 } from './vec3';
import { dominantBody, bodyPosition, bodyVelocity, type World } from './world';
import type { Body } from './body';
import { density } from './atmosphere';
import type { TrajectoryOptions, TrajectoryResult, TrajectorySample } from './integrator';
import type { ShipState } from './ship';
import { yoshida6Step } from './yoshida6';

export const YOSHIDA_STEP_FRACTION = 0.01;

const STEP_BLOCK_SIZE = 16; // constant h and dominant body within a live block
const MIN_BLOCK_STEP = 1e-3; // seconds, prevents dt=0 stall near a frame origin
const MIN_ADAPTIVE_STEP = 1e-4;
const DEFAULT_MAX_SUBSTEPS_PER_BLOCK = 64;
const DEFAULT_STEP_TOLERANCE = 1e-8; // fraction of |r|
const MAX_BLOCK_TIMESCALE_FRACTION = 0.02; // max block duration / sqrt(r^3/mu)
const MAX_POLYLINE_SAMPLES = 20000; // safety cap far above typical block counts
const SURFACE_BISECT_ITERS = 14;
const SAMPLE_SPACING_FRACTION = 0.008; // max displacement per rendered sample, fraction of |r|

export interface YoshidaPropagationOptions extends TrajectoryOptions {
    // Fraction of local dynamical timescale sqrt(r^3/mu): live fixed step size,
    // adaptive forecast initial block-size guess. Default 0.01.
    stepFraction?: number;
    maxSteps?: number; // live fixed-step total step budget
}

export interface YoshidaPropagationResult extends TrajectoryResult {
    forceEvaluations: number;
    dominantBodySwitches: number;
}

// dv/dt = -k|v|v has the exact solution v(dt) = v0 / (1 + k|v0|dt).
export function dragDecay(v: Vec3, k: number, dt: number): Vec3 {
    if (k <= 0) return v;
    return scale(v, 1 / (1 + k * len(v) * dt));
}

// Shared force evaluation, drag split and surface helpers. dom/domIndex stay
// mutable so a propagator can re-anchor at block boundaries while every trial
// inside one block evaluates against a single fixed origin body.
function createYoshidaRunner(world: World, ship: ShipState, t0: number) {
    const bodyIds = world.bodies.map((b) => b.id);
    const bodyMus = world.bodies.map((b) => b.mu);
    const bodyRadii = world.bodies.map((b) => b.radius);
    const count = bodyIds.length;
    const posX = new Float64Array(count);
    const posY = new Float64Array(count);
    const posZ = new Float64Array(count);

    let dom: Body = dominantBody(world, ship.r, t0);
    let domIndex = bodyIds.indexOf(dom.id);
    let forceEvaluations = 0;
    let thrustAt: ((t: number) => Vec3) | undefined;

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

    const kAt = (rr: Vec3): number => {
        if (!dom.atmosphere) return 0;
        const alt = len(rr) - dom.radius;
        return 0.5 * density(dom.atmosphere, alt) * ship.dragCoef;
    };

    const stepOnce = (rr: Vec3, vv: Vec3, tt: number, dt: number): { r: Vec3; v: Vec3 } => {
        const originAccel = originAccelAt(tt);
        const accel = (ar: Vec3, stageT: number): Vec3 => {
            forceEvaluations++;
            for (let i = 0; i < count; i++) {
                const p = bodyPosition(world, bodyIds[i], stageT);
                posX[i] = p.x;
                posY[i] = p.y;
                posZ[i] = p.z;
            }
            const wx = ar.x + posX[domIndex];
            const wy = ar.y + posY[domIndex];
            const wz = ar.z + posZ[domIndex];
            let ax = 0;
            let ay = 0;
            let az = 0;
            for (let i = 0; i < count; i++) {
                const dx = posX[i] - wx;
                const dy = posY[i] - wy;
                const dz = posZ[i] - wz;
                const d2 = dx * dx + dy * dy + dz * dz;
                if (d2 < 1e-12) continue;
                const f = bodyMus[i] / (d2 * Math.sqrt(d2));
                ax += dx * f;
                ay += dy * f;
                az += dz * f;
            }
            const thrust = thrustAt ? thrustAt(stageT) : undefined;
            return {
                x: ax + (thrust ? thrust.x : 0) - originAccel.x,
                y: ay + (thrust ? thrust.y : 0) - originAccel.y,
                z: az + (thrust ? thrust.z : 0) - originAccel.z,
            };
        };
        const vHalfStart = dragDecay(vv, kAt(rr), dt / 2);
        const next = yoshida6Step(rr, vHalfStart, tt, dt, accel);
        return { r: next.r, v: dragDecay(next.v, kAt(next.r), dt / 2) };
    };

    // posX/Y/Z after stepOnce hold positions from the final Yoshida kick.
    const surfaceBodyIndexAt = (rr: Vec3): number => {
        const cx = posX[domIndex];
        const cy = posY[domIndex];
        const cz = posZ[domIndex];
        let best = -1;
        let deepest = -Infinity;
        for (let i = 0; i < count; i++) {
            const dx = rr.x - (posX[i] - cx);
            const dy = rr.y - (posY[i] - cy);
            const dz = rr.z - (posZ[i] - cz);
            const penetration = bodyRadii[i] - Math.sqrt(dx * dx + dy * dy + dz * dz);
            if (penetration >= 0 && penetration > deepest) {
                best = i;
                deepest = penetration;
            }
        }
        return best;
    };

    const isInsideBody = (rr: Vec3, bodyIndex: number): boolean => {
        const dx = rr.x - (posX[bodyIndex] - posX[domIndex]);
        const dy = rr.y - (posY[bodyIndex] - posY[domIndex]);
        const dz = rr.z - (posZ[bodyIndex] - posZ[domIndex]);
        return Math.sqrt(dx * dx + dy * dy + dz * dz) <= bodyRadii[bodyIndex];
    };

    // Refines a surface-crossing substep to the exact impact epoch and projects
    // the point onto the hit body's radius (matches the live path).
    const resolveSurfaceImpact = (
        rSub: Vec3,
        vSub: Vec3,
        tSub: number,
        dtSub: number,
        hitIndex: number
    ): { r: Vec3; v: Vec3; t: number } => {
        let lo = 0;
        let hi = dtSub;
        for (let b = 0; b < SURFACE_BISECT_ITERS; b++) {
            const mid = (lo + hi) / 2;
            const cand = stepOnce(rSub, vSub, tSub, mid);
            if (isInsideBody(cand.r, hitIndex)) {
                hi = mid;
            } else {
                lo = mid;
            }
        }
        const impact = stepOnce(rSub, vSub, tSub, hi);
        const rx = impact.r.x - (posX[hitIndex] - posX[domIndex]);
        const ry = impact.r.y - (posY[hitIndex] - posY[domIndex]);
        const rz = impact.r.z - (posZ[hitIndex] - posZ[domIndex]);
        const distFromCenter = Math.max(Math.sqrt(rx * rx + ry * ry + rz * rz), 1e-9);
        const radiusScale = bodyRadii[hitIndex] / distFromCenter;
        return {
            r: {
                x: posX[hitIndex] - posX[domIndex] + rx * radiusScale,
                y: posY[hitIndex] - posY[domIndex] + ry * radiusScale,
                z: posZ[hitIndex] - posZ[domIndex] + rz * radiusScale,
            },
            v: impact.v,
            t: tSub + hi,
        };
    };

    return {
        get dom() {
            return dom;
        },
        get forceEvaluations() {
            return forceEvaluations;
        },
        setThrust(fn: ((t: number) => Vec3) | undefined) {
            thrustAt = fn;
        },
        setDominant(nextDom: Body, bodyIdsIndex: number) {
            dom = nextDom;
            domIndex = bodyIdsIndex;
        },
        bodyIds,
        stepOnce,
        surfaceBodyIndexAt,
        resolveSurfaceImpact,
    };
}

const isFiniteVec = (v: Vec3): boolean =>
    Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);

function limitSamples(samples: TrajectorySample[]): TrajectorySample[] {
    if (samples.length <= MAX_POLYLINE_SAMPLES) return samples;
    const stride = Math.ceil((samples.length - 1) / (MAX_POLYLINE_SAMPLES - 1));
    const out: TrajectorySample[] = [];
    for (let i = 0; i < samples.length - 1; i += stride) out.push(samples[i]);
    out.push(samples[samples.length - 1]);
    return out;
}

// Live non-Rapier flight/warp propagator: fixed 16-step blocks, unchanged step policy.
export function propagateYoshida(
    world: World,
    ship: ShipState,
    t0: number,
    t1: number,
    options: YoshidaPropagationOptions = {}
): YoshidaPropagationResult {
    const frac = options.stepFraction ?? YOSHIDA_STEP_FRACTION;
    if (!(frac > 0 && Number.isFinite(frac))) {
        throw new RangeError('Yoshida stepFraction must be a positive finite number');
    }

    const runner = createYoshidaRunner(world, ship, t0);
    runner.setThrust(options.thrustAccel);
    const bodyIds = runner.bodyIds;
    let dom = runner.dom;
    let r = sub(ship.r, bodyPosition(world, dom.id, t0));
    let v = sub(ship.v, bodyVelocity(world, dom.id, t0));
    let t = t0;
    let steps = 0;
    let dominantBodySwitches = 0;
    let stopEarly = false;
    const maxSteps = options.maxSteps ?? 500000;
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

    while (!stopEarly && t < t1 && steps < maxSteps) {
        const worldR = add(r, bodyPosition(world, dom.id, t));
        const worldV = add(v, bodyVelocity(world, dom.id, t));
        const nextDom = dominantBody(world, worldR, t);
        if (nextDom.id !== dom.id) {
            dom = nextDom;
            runner.setDominant(dom, bodyIds.indexOf(dom.id));
            r = sub(worldR, bodyPosition(world, dom.id, t));
            v = sub(worldV, bodyVelocity(world, dom.id, t));
            dominantBodySwitches++;
            lastSampleR = { ...r };
        }

        const rMag = len(r);
        const localStep = dom.mu > 0 ? frac * Math.sqrt((rMag * rMag * rMag) / dom.mu) : t1 - t;
        const h = Math.min(Math.max(localStep, MIN_BLOCK_STEP), maxStep);

        for (let i = 0; i < STEP_BLOCK_SIZE && t < t1 && steps < maxSteps; i++) {
            const dt = Math.min(h, t1 - t);
            if (!(dt > 0)) break;

            const next = runner.stepOnce(r, v, t, dt);
            if (!isFiniteVec(next.r) || !isFiniteVec(next.v)) {
                stopEarly = true;
                break;
            }
            steps++;

            const hitIndex = runner.surfaceBodyIndexAt(next.r);
            if (hitIndex >= 0) {
                const impact = runner.resolveSurfaceImpact(r, v, t, dt, hitIndex);
                r = impact.r;
                v = impact.v;
                t = impact.t;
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
        forceEvaluations: runner.forceEvaluations,
        dominantBodySwitches,
    };
}

interface SubstepRun {
    r: Vec3;
    v: Vec3;
    failed: boolean;
    hitIndex: number;
    hitR?: Vec3;
    hitV?: Vec3;
    hitT?: number;
    hitDt?: number;
}

// Adaptive forecast propagator: every block proposes duration h and integrates
// it with Y/2 and Y Yoshida substeps (fixed dom within the block). Blocks whose
// coarse/fine discrepancy exceeds stepTolerance double Y (up to
// maxSubstepsPerBlock); accepted block endpoints are the trajectory samples.
export function propagateYoshidaAdaptive(
    world: World,
    ship: ShipState,
    t0: number,
    t1: number,
    options: YoshidaPropagationOptions = {}
): YoshidaPropagationResult {
    const frac = options.stepFraction ?? YOSHIDA_STEP_FRACTION;
    if (!(frac > 0 && Number.isFinite(frac))) {
        throw new RangeError('Yoshida stepFraction must be a positive finite number');
    }
    const maxSubstepsPerBlock = options.maxSubstepsPerBlock ?? DEFAULT_MAX_SUBSTEPS_PER_BLOCK;
    if (!(maxSubstepsPerBlock >= 2 && Number.isFinite(maxSubstepsPerBlock))) {
        throw new RangeError('maxSubstepsPerBlock must be a finite number >= 2');
    }
    const relTol = options.stepTolerance ?? DEFAULT_STEP_TOLERANCE;
    if (!(relTol > 0 && Number.isFinite(relTol))) {
        throw new RangeError('stepTolerance must be a positive finite number');
    }
    const maxStep =
        options.maxStep !== undefined && options.maxStep > 0 ? options.maxStep : Infinity;

    const runner = createYoshidaRunner(world, ship, t0);
    runner.setThrust(options.thrustAccel);
    const bodyIds = runner.bodyIds;
    let dom = runner.dom;
    let r = sub(ship.r, bodyPosition(world, dom.id, t0));
    let v = sub(ship.v, bodyVelocity(world, dom.id, t0));
    let t = t0;
    let dominantBodySwitches = 0;
    let stopEarly = false;
    let stoppedByHorizonBoundary = false;

    const horizonStop = options.horizonStop;
    let enteredHill = false;
    const checkHorizonStop = (tt: number, rWorld: Vec3, vWorld: Vec3): boolean => {
        if (!horizonStop) return false;
        const relR = sub(rWorld, bodyPosition(world, horizonStop.refBodyId, tt));
        const relV = sub(vWorld, bodyVelocity(world, horizonStop.refBodyId, tt));
        const d = len(relR);
        if (d < horizonStop.hillExitRadius) enteredHill = true;
        if (d >= horizonStop.maxDistance) return true;
        const radialVel = d > 0 ? dot(relR, relV) / d : 0;
        return enteredHill && d >= horizonStop.hillExitRadius && radialVel > 0;
    };
    if (horizonStop) {
        checkHorizonStop(t0, ship.r, ship.v);
    }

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

    const runSubsteps = (count: number, h: number): SubstepRun => {
        const dt = h / count;
        let rr = r;
        let vv = v;
        for (let k = 0; k < count; k++) {
            const tk = t + k * dt;
            const next = runner.stepOnce(rr, vv, tk, dt);
            if (!isFiniteVec(next.r) || !isFiniteVec(next.v)) {
                return { r: rr, v: vv, failed: true, hitIndex: -1 };
            }
            const hitIndex = runner.surfaceBodyIndexAt(next.r);
            if (hitIndex >= 0) {
                return {
                    r: next.r,
                    v: next.v,
                    failed: false,
                    hitIndex,
                    hitR: rr,
                    hitV: vv,
                    hitT: tk,
                    hitDt: dt,
                };
            }
            rr = next.r;
            vv = next.v;
        }
        return { r: rr, v: vv, failed: false, hitIndex: -1 };
    };

    const initialRMag = len(r);
    let nextH =
        dom.mu > 0
            ? Math.min(
                  Math.max(frac * Math.sqrt(initialRMag ** 3 / dom.mu), MIN_ADAPTIVE_STEP),
                  maxStep
              )
            : Math.min(Math.max(t1 - t0, MIN_ADAPTIVE_STEP), maxStep);

    while (!stopEarly && t < t1) {
        const worldR = add(r, bodyPosition(world, dom.id, t));
        const worldV = add(v, bodyVelocity(world, dom.id, t));
        const nextDom = dominantBody(world, worldR, t);
        if (nextDom.id !== dom.id) {
            dom = nextDom;
            runner.setDominant(dom, bodyIds.indexOf(dom.id));
            r = sub(worldR, bodyPosition(world, dom.id, t));
            v = sub(worldV, bodyVelocity(world, dom.id, t));
            dominantBodySwitches++;
            lastSampleR = { ...r };
        }

        const rMag = Math.max(len(r), 1);
        const tol = Math.max(relTol * rMag, 1e-8);
        const tDyn = dom.mu > 0 ? Math.sqrt((rMag * rMag * rMag) / dom.mu) : t1 - t;
        const capH = MAX_BLOCK_TIMESCALE_FRACTION * tDyn;
        let h = Math.min(nextH, capH, maxStep, t1 - t);
        let acceptedFine: SubstepRun | null = null;
        let acceptedErr = 0;

        // On per-block budget exhaustion halve block duration h and retry with
        // fresh Y doubling; truncate only if duration collapses to the floor.
        const attempt = (blockH: number): { fine: SubstepRun; err: number } | null => {
            let y = 2;
            for (;;) {
                const coarse = runSubsteps(y / 2, blockH);
                const fine = runSubsteps(y, blockH);
                if (!coarse.failed && !fine.failed && fine.hitIndex < 0) {
                    const err = Math.max(
                        len(sub(coarse.r, fine.r)),
                        len(sub(coarse.v, fine.v)) * blockH
                    );
                    if (err <= tol) return { fine, err };
                } else if (!fine.failed && fine.hitIndex >= 0 && !coarse.failed) {
                    return { fine, err: 0 };
                }
                if (y >= maxSubstepsPerBlock) return null;
                y *= 2;
            }
        };

        for (;;) {
            if (!(h >= MIN_ADAPTIVE_STEP)) {
                stopEarly = true;
                break;
            }
            const result = attempt(h);
            if (result) {
                acceptedFine = result.fine;
                acceptedErr = result.err;
                break;
            }
            h *= 0.5;
        }
        if (stopEarly || !acceptedFine) break;

        if (
            acceptedFine.hitIndex >= 0 &&
            acceptedFine.hitR &&
            acceptedFine.hitV &&
            acceptedFine.hitT !== undefined &&
            acceptedFine.hitDt
        ) {
            const impact = runner.resolveSurfaceImpact(
                acceptedFine.hitR,
                acceptedFine.hitV,
                acceptedFine.hitT,
                acceptedFine.hitDt,
                acceptedFine.hitIndex
            );
            r = impact.r;
            v = impact.v;
            t = impact.t;
            if (shouldSample) pushSample(t, r, v);
            break;
        }

        r = acceptedFine.r;
        v = acceptedFine.v;
        const tEndBlock = t + h;
        t = t1 - tEndBlock < 1e-6 ? t1 : Math.min(t1, tEndBlock);

        const factor =
            acceptedErr > 0
                ? Math.min(2, Math.max(0.25, 0.9 * Math.pow(tol / acceptedErr, 1 / 7)))
                : 2;
        nextH = Math.min(Math.max(h * factor, MIN_ADAPTIVE_STEP), capH, maxStep);

        const worldRNow = add(r, bodyPosition(world, dom.id, t));
        const worldVNow = add(v, bodyVelocity(world, dom.id, t));
        if (checkHorizonStop(t, worldRNow, worldVNow)) {
            stoppedByHorizonBoundary = true;
        }

        if (shouldSample) {
            const interval = options.sampleInterval;
            const spatialDue =
                interval !== undefined &&
                len(sub(r, lastSampleR)) >= SAMPLE_SPACING_FRACTION * rMag;
            const due =
                options.collect === true ||
                interval === undefined ||
                t - lastSampleT >= interval ||
                spatialDue ||
                t >= t1 ||
                stoppedByHorizonBoundary;
            if (due) {
                pushSample(t, r, v);
                lastSampleT = t;
                lastSampleR = { ...r };
            }
        }

        if (stoppedByHorizonBoundary) break;
    }

    return {
        r: add(r, bodyPosition(world, dom.id, t)),
        v: add(v, bodyVelocity(world, dom.id, t)),
        t,
        samples: limitSamples(samples),
        truncated: t < t1 && !stoppedByHorizonBoundary,
        forceEvaluations: runner.forceEvaluations,
        dominantBodySwitches,
    };
}
