import type { Vec3 } from '../sim/vec3';

export interface WaterSurface {
    radius: number;
    gravity: number;
}

export const WATER_DENSITY = 1000;
// Linear water drag per fully submerged unit-m^3 sample; kept moderate so one
// substep of explicit force never reverses relative velocity through zero.
export const WATER_LINEAR_DRAG = 1500;
export const WATER_ANGULAR_DRAG = 3000;

export interface HullSample {
    local: Vec3;
    volume: number;
    height: number;
}

// Disjoint sub-cubes (4 cross columns x 8 layers along the 8 m hull axis):
// cube submergence fractions form a partition of unity along vertical, so
// sum(volume * fraction) is the exact submerged prism volume without dead zones.
export function buildHullSamples(halfX: number, halfY: number, halfZ: number): HullSample[] {
    const samples: HullSample[] = [];
    const xs = [-0.5 * halfX, 0.5 * halfX];
    const ys = [-0.5 * halfY, 0.5 * halfY];
    const layers = 8;
    const cellZ = (2 * halfZ) / layers;
    const volume = halfX * halfY * cellZ;
    for (let i = 0; i < layers; i++) {
        const z = -halfZ + (i + 0.5) * cellZ;
        for (const x of xs) {
            for (const y of ys) {
                samples.push({ local: { x, y, z }, volume, height: cellZ });
            }
        }
    }
    return samples;
}

export const DEFAULT_HULL_SAMPLES: readonly HullSample[] = buildHullSamples(1, 1, 4);

// Exact vertical fraction of a sample column of height cellH below water:
// center at (waterR - r) below surface -> 0.5 - (r - waterR) for 1 m column cells.
export function submergenceFraction(
    pointRadius: number,
    waterRadius: number,
    cellHeight: number
): number {
    const frac = 0.5 - (pointRadius - waterRadius) / cellHeight;
    return frac < 0 ? 0 : frac > 1 ? 1 : frac;
}
