import { add, len, scale, sub, type Vec3 } from './vec3';
import { dominantBody, bodyPosition, bodyVelocity, type World } from './world';
import { density } from './atmosphere';
import type { TrajectoryOptions, TrajectoryResult, TrajectorySample } from './integrator';
import type { ShipState } from './ship';
import { yoshida6Step } from './yoshida6';

export const YOSHIDA_STEP_FRACTION = 0.01;

const STEP_BLOCK_SIZE = 16; // constant h and dominant body within a block
const MIN_BLOCK_STEP = 1e-3; // seconds, prevents dt=0 stall near a frame origin
const SURFACE_BISECT_ITERS = 14;
const SAMPLE_SPACING_FRACTION = 0.008; // max displacement per rendered sample, fraction of |r|

export interface YoshidaPropagationOptions extends TrajectoryOptions {
    // Fraction of local dynamical timescale sqrt(r^3/mu) per step. Default 0.01.
    stepFraction?: number;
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

// Shared Yoshida-6 propagator for live non-Rapier flight/warp and trajectory
// forecasts: gravity inside Strang drag split D(h/2) -> Yoshida6(h) -> D(h/2).
// Block-fixed local step and block-boundary re-anchoring of the dominant-body
// translating frame keep long horizons bounded without horizon-dependent steps.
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

    const bodyIds = world.bodies.map((b) => b.id);
    const bodyMus = world.bodies.map((b) => b.mu);
    const bodyRadii = world.bodies.map((b) => b.radius);
    const count = bodyIds.length;
    const posX = new Float64Array(count);
    const posY = new Float64Array(count);
    const posZ = new Float64Array(count);

    let dom = dominantBody(world, ship.r, t0);
    let domIndex = bodyIds.indexOf(dom.id);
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
    const kAt = (rr: Vec3): number => {
        if (!dom.atmosphere) return 0;
        const alt = len(rr) - dom.radius;
        return 0.5 * density(dom.atmosphere, alt) * ship.dragCoef;
    };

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
            // World position of ship in frozen-stage coordinates: r_rel + domPos(stageT).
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

    // posX/Y/Z after stepOnce hold positions from the final Yoshida kick; they
    // are read synchronously before the next stepOnce overwrites them.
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

    while (!stopEarly && t < t1 && steps < maxSubsteps) {
        const worldR = add(r, bodyPosition(world, dom.id, t));
        const worldV = add(v, bodyVelocity(world, dom.id, t));
        const nextDom = dominantBody(world, worldR, t);
        if (nextDom.id !== dom.id) {
            dom = nextDom;
            domIndex = bodyIds.indexOf(dom.id);
            r = sub(worldR, bodyPosition(world, dom.id, t));
            v = sub(worldV, bodyVelocity(world, dom.id, t));
            dominantBodySwitches++;
            lastSampleR = { ...r };
        }

        const rMag = len(r);
        const localStep = dom.mu > 0 ? frac * Math.sqrt((rMag * rMag * rMag) / dom.mu) : t1 - t;
        const h = Math.min(Math.max(localStep, MIN_BLOCK_STEP), maxStep);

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

            const hitIndex = surfaceBodyIndexAt(next.r);
            if (hitIndex >= 0) {
                let lo = 0;
                let hi = dt;
                for (let b = 0; b < SURFACE_BISECT_ITERS; b++) {
                    const mid = (lo + hi) / 2;
                    const cand = stepOnce(r, v, t, mid);
                    if (isInsideBody(cand.r, hitIndex)) {
                        hi = mid;
                    } else {
                        lo = mid;
                    }
                }
                // Last accepted trial in bisection is crossing; recompute once at hi to align r/v.
                const impact = stepOnce(r, v, t, hi);
                const rx = impact.r.x - (posX[hitIndex] - posX[domIndex]);
                const ry = impact.r.y - (posY[hitIndex] - posY[domIndex]);
                const rz = impact.r.z - (posZ[hitIndex] - posZ[domIndex]);
                const distFromCenter = Math.max(Math.sqrt(rx * rx + ry * ry + rz * rz), 1e-9);
                const radiusScale = bodyRadii[hitIndex] / distFromCenter;
                const relCx = posX[hitIndex] - posX[domIndex];
                const relCy = posY[hitIndex] - posY[domIndex];
                const relCz = posZ[hitIndex] - posZ[domIndex];
                r = {
                    x: relCx + rx * radiusScale,
                    y: relCy + ry * radiusScale,
                    z: relCz + rz * radiusScale,
                };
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
