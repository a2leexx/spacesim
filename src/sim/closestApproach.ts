import { add, dot, len, scale, sub, type Vec3 } from './vec3';
import { bodyPosition, bodyPositionsAt, bodyVelocity, type World } from './world';
import type { TrajectorySample } from './integrator';

export interface ClosestApproach {
    bodyId: string;
    time: number;
    position: Vec3;
    altitude: number;
    centerDistance: number;
    relativeSpeed: number;
}

export interface ClosestApproachOptions {
    bodyId?: string | null;
}

function lerp(a: number, b: number, u: number): number {
    return a + (b - a) * u;
}

function lerpVec(a: Vec3, b: Vec3, u: number): Vec3 {
    return add(a, scale(sub(b, a), u));
}

export function findClosestApproaches(
    world: World,
    samples: TrajectorySample[],
    options: ClosestApproachOptions = {}
): ClosestApproach[] {
    if (samples.length < 2) return [];
    const bodyPositions = samples.map((s) => bodyPositionsAt(world, s.t));
    const targets = options.bodyId
        ? world.byId.has(options.bodyId)
            ? [world.byId.get(options.bodyId)!]
            : []
        : world.bodies;

    const approaches: ClosestApproach[] = [];
    for (const body of targets) {
        let bestCenter = Infinity;
        let bestK = 0;
        let bestU = 0;

        for (let k = 0; k < samples.length - 1; k++) {
            const dt = samples[k + 1].t - samples[k].t;
            if (dt <= 0) continue;
            const p0 = bodyPositions[k].get(body.id);
            const p1 = bodyPositions[k + 1].get(body.id);
            if (!p0 || !p1) continue;
            const d0 = sub(samples[k].r, p0);
            const d1 = sub(samples[k + 1].r, p1);
            const delta = sub(d1, d0);
            const deltaSq = dot(delta, delta);
            const u = deltaSq > 0 ? Math.min(1, Math.max(0, -dot(d0, delta) / deltaSq)) : 0;
            const separation = len(add(d0, scale(delta, u)));
            if (separation < bestCenter) {
                bestCenter = separation;
                bestK = k;
                bestU = u;
            }
        }

        if (!Number.isFinite(bestCenter)) continue;
        const s0 = samples[bestK];
        const s1 = samples[bestK + 1];
        const time = lerp(s0.t, s1.t, bestU);
        const position = lerpVec(s0.r, s1.r, bestU);
        const centerDistance = len(sub(position, bodyPosition(world, body.id, time)));
        const shipVelocity = lerpVec(s0.v, s1.v, bestU);
        const relativeSpeed = len(sub(shipVelocity, bodyVelocity(world, body.id, time)));
        approaches.push({
            bodyId: body.id,
            time,
            position,
            centerDistance,
            altitude: centerDistance - body.radius,
            relativeSpeed,
        });
    }

    return approaches.sort((a, b) => a.time - b.time);
}
