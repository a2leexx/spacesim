export const WARP_STEPS = [1, 2, 5, 10, 50, 100, 500, 1000, 5000, 10000];

// Orbiter-style altitude limit (decade log-scale). Under thrust, warp is off.
export function maxWarp(altitude: number, underThrust: boolean): number {
    if (underThrust) return 1;
    if (altitude < 1e3) return 1;
    if (altitude < 1e4) return 5;
    if (altitude < 1e5) return 50;
    if (altitude < 1e6) return 500;
    if (altitude < 1e7) return 5000;
    return 10000;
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
