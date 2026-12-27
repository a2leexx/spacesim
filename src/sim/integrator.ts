import { add, scale, type Vec3 } from './vec3';
import type { World } from './world';
import { quatRotate, type ShipState } from './ship';
import { propagateYoshida } from './yoshidaPropagation';

export { dragDecay } from './yoshidaPropagation';

export interface StateVector {
    r: Vec3;
    v: Vec3;
}

export interface TrajectorySample {
    t: number;
    r: Vec3; // world frame
    v: Vec3; // world frame
}

export interface HorizonStop {
    refBodyId: string;
    hillExitRadius: number;
    maxDistance: number;
}

export interface TrajectoryOptions {
    // World-frame thrust acceleration as a function of world time.
    thrustAccel?: (t: number) => Vec3;
    maxStep?: number; // upper bound for a single integration step or block (s)
    // Forecast adaptive blocks: max fine-grain substeps Y per block (coarse uses Y/2).
    maxSubstepsPerBlock?: number;
    // Forecast adaptive blocks: relative position error tolerance (fraction of |r|).
    stepTolerance?: number;
    // Planned boundary stop (Hill exit / max distance) does not set truncated.
    horizonStop?: HorizonStop;
    // Collect samples roughly every sampleInterval seconds (start and end included).
    sampleInterval?: number;
    // Collect a sample after every integration step or accepted block.
    collect?: boolean;
}

export interface TrajectoryResult extends StateVector {
    t: number;
    samples: TrajectorySample[];
    truncated: boolean;
}

// Kick-drift-kick leapfrog step kept for reference checks and unit tests.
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

// Live flight propagation over [t0, t1]: Yoshida-6 gravity with fixed 16-step
// blocks in a reanchored dominant-body frame and Strang-split atmospheric drag.
export function propagateTrajectory(
    world: World,
    ship: ShipState,
    t0: number,
    t1: number,
    options: TrajectoryOptions & { maxSteps?: number } = {}
): TrajectoryResult {
    return propagateYoshida(world, ship, t0, t1, options);
}

// Propagates the ship over [t0, t1] with constant thrust (free flight and timewarp).
export function integrate(
    world: World,
    ship: ShipState,
    t0: number,
    t1: number,
    maxSteps = 500000
): StateVector & { t: number } {
    const thrust = scale(
        quatRotate(ship.attitude, { x: 0, y: 0, z: 1 }),
        ship.throttle * ship.thrustAccel
    );
    const res = propagateTrajectory(world, ship, t0, t1, {
        thrustAccel: () => thrust,
        maxSteps,
    });
    return { r: res.r, v: res.v, t: res.t };
}
