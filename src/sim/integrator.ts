import { add, sub, scale, len, type Vec3 } from './vec3';
import { dominantBody, bodyPosition, bodyPositionsAt, bodyVelocity, type World } from './world';
import { accelerationAtPositions } from './gravity';
import { density } from './atmosphere';
import { quatRotate, type ShipState } from './ship';

export interface StateVector {
    r: Vec3;
    v: Vec3;
}

export interface TrajectorySample {
    t: number;
    r: Vec3; // world frame
    v: Vec3; // world frame
}

export interface TrajectoryOptions {
    // World-frame thrust acceleration as a function of world time.
    thrustAccel?: (t: number) => Vec3;
    maxStep?: number; // upper bound for a single integration step (s)
    maxSubsteps?: number;
    // Collect samples roughly every sampleInterval seconds (start and end included).
    sampleInterval?: number;
    // Collect a sample after every integration step.
    collect?: boolean;
}

export interface TrajectoryResult extends StateVector {
    t: number;
    samples: TrajectorySample[];
    truncated: boolean;
}

// Kick-drift-kick leapfrog for position-dependent forces (gravity, thrust).
// Velocity-dependent drag is applied separately as exact exponential decay:
// explicit drag kicks are unstable once lambda*dt ~ 1 (stiff lower atmosphere),
// flipping the velocity and pumping energy instead of dissipating it.
export function leapfrogStep(
    r: Vec3,
    v: Vec3,
    t: number,
    dt: number,
    accel: (r: Vec3, t: number) => Vec3
): StateVector {
    const a0 = accel(r, t);
    const vh = add(v, scale(a0, dt / 2));
    const rn = add(r, scale(vh, dt));
    const a1 = accel(rn, t + dt);
    const vn = add(vh, scale(a1, dt / 2));
    return { r: rn, v: vn };
}

// dv/dt = -k|v|v has the exact solution v(dt) = v0 / (1 + k|v0|dt).
export function dragDecay(v: Vec3, k: number, dt: number): Vec3 {
    if (k <= 0) return v;
    return scale(v, 1 / (1 + k * len(v) * dt));
}

// Integrates in the dominant body's co-moving frame: the inertial velocity is
// dominated by the body's orbital motion (~94 km/s) while the local orbital
// velocity is ~2 km/s, so inertial-frame truncation error is comparable to the
// whole local velocity and pumps apoapsis. Here r/v ARE the body-relative
// state, so drag (which acts on local velocity) applies to v directly.
export function propagateTrajectory(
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
    if (shouldSample) emit(t0, r, v);

    const thrustAt = options.thrustAccel;
    const zero: Vec3 = { x: 0, y: 0, z: 0 };
    while (t < t1 && steps < maxSubsteps) {
        const timescale = Math.sqrt(len(r) ** 3 / dom.mu);
        const dt = Math.min(0.02 * timescale, options.maxStep ?? Infinity, t1 - t);
        if (dt <= 0) break;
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
        const v0 = dragDecay(v, kAt(r), dt / 2);
        const next = leapfrogStep(r, v0, t, dt, accel);
        r = next.r;
        v = dragDecay(next.v, kAt(r), dt / 2);
        t += dt;
        steps++;
        if (shouldSample) {
            const interval = options.sampleInterval;
            const due =
                options.collect === true ||
                interval === undefined ||
                t - lastSampleT >= interval ||
                t >= t1;
            if (due) {
                emit(t, r, v);
                lastSampleT = t;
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

// Propagate the ship over [t0, t1] with adaptive substeps (used on timewarp).
// Kept as a thin wrapper around propagateTrajectory with constant thrust.
export function integrate(
    world: World,
    ship: ShipState,
    t0: number,
    t1: number,
    maxSubsteps = 500000
): StateVector & { t: number } {
    const thrust = scale(
        quatRotate(ship.attitude, { x: 0, y: 0, z: 1 }),
        ship.throttle * ship.thrustAccel
    );
    const res = propagateTrajectory(world, ship, t0, t1, {
        thrustAccel: () => thrust,
        maxSubsteps,
    });
    return { r: res.r, v: res.v, t: res.t };
}
