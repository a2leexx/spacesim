import { add, scale, type Vec3 } from './vec3';
import type { StateVector } from './integrator';

interface KickDriftMap {
    kicks: number[];
    drifts: number[];
}

function leapfrogLeaf(w: number): KickDriftMap {
    return { kicks: [w / 2, w / 2], drifts: [w] };
}

// Chronological KDK composition with adjacent half-kicks merged into one kick.
function composeMaps(a: KickDriftMap, b: KickDriftMap): KickDriftMap {
    return {
        kicks: [
            ...a.kicks.slice(0, -1),
            a.kicks[a.kicks.length - 1] + b.kicks[0],
            ...b.kicks.slice(1),
        ],
        drifts: [...a.drifts, ...b.drifts],
    };
}

function composeLeaves(weights: number[]): KickDriftMap {
    let acc = leapfrogLeaf(weights[0]);
    for (let i = 1; i < weights.length; i++) {
        acc = composeMaps(acc, leapfrogLeaf(weights[i]));
    }
    return acc;
}

// Yoshida triple-jump: 2nd -> 4th order, then 4th -> 6th order. The inner
// substeps may run at negative times; apply them only to time-reversible flows.
function yoshida6Coefficients(): KickDriftMap {
    const w1 = 1 / (2 - Math.cbrt(2));
    const w0 = 1 - 2 * w1;
    const s4 = composeLeaves([w1, w0, w1]);

    const z1 = 1 / (2 - 2 ** (1 / 5));
    const z0 = 1 - 2 * z1;
    const scaledFourth = (z: number): KickDriftMap => ({
        kicks: s4.kicks.map((k) => k * z),
        drifts: s4.drifts.map((d) => d * z),
    });

    let acc = scaledFourth(z1);
    acc = composeMaps(acc, scaledFourth(z0));
    acc = composeMaps(acc, scaledFourth(z1));
    return acc;
}

const COEFFICIENTS = yoshida6Coefficients();

export const YOSHIDA6_DRIFTS: readonly number[] = COEFFICIENTS.drifts;
export const YOSHIDA6_KICKS: readonly number[] = COEFFICIENTS.kicks;
export const YOSHIDA6_FORCE_EVALUATIONS = YOSHIDA6_KICKS.length;

// One fixed-step 6th-order symplectic KDK map for position-dependent forces.
// accel receives (r, t) at the exact stage time so moving-body ephemerides work.
export function yoshida6Step(
    r: Vec3,
    v: Vec3,
    t: number,
    dt: number,
    accel: (r: Vec3, t: number) => Vec3
): StateVector {
    let rr = r;
    let vv = v;
    let time = t;
    const last = YOSHIDA6_KICKS.length - 1;

    for (let i = 0; i < YOSHIDA6_DRIFTS.length; i++) {
        const kickDt = YOSHIDA6_KICKS[i] * dt;
        if (kickDt !== 0) vv = add(vv, scale(accel(rr, time), kickDt));
        const driftDt = YOSHIDA6_DRIFTS[i] * dt;
        rr = add(rr, scale(vv, driftDt));
        time += driftDt;
    }
    vv = add(vv, scale(accel(rr, time), YOSHIDA6_KICKS[last] * dt));

    return { r: rr, v: vv };
}
