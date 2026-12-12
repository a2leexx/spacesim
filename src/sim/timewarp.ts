export const WARP_STEPS = [1, 2, 5, 10, 50, 100, 500, 1000, 5000, 10000, 50000, 100000, 500000];

// Orbiter-style altitude limit (decade log-scale). Under thrust the warp is also
// capped by THRUST_WARP_CAP so a burn can be time-accelerated in deep space
// without letting the integrator take huge steps near a body.
export const THRUST_WARP_CAP = 1000;

export function maxWarp(altitude: number, underThrust: boolean): number {
    let cap: number;
    if (altitude < 1e3) cap = 1;
    else if (altitude < 1e4) cap = 5;
    else if (altitude < 1e5) cap = 50;
    else if (altitude < 1e6) cap = 500;
    else if (altitude < 1e7) cap = 5000;
    else if (altitude < 1e9) cap = 10000;
    else if (altitude < 1e10) cap = 100000;
    else cap = 500000;
    return underThrust ? Math.min(cap, THRUST_WARP_CAP) : cap;
}

// Largest WARP_STEP not exceeding both the requested warp and the altitude cap.
export function clampWarp(requested: number, altitude: number, underThrust: boolean): number {
    const target = Math.min(requested, maxWarp(altitude, underThrust));
    let best = 1;
    for (const s of WARP_STEPS) {
        if (s <= target) best = s;
    }
    return best;
}
