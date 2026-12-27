import { v3, add, dist, type Vec3 } from './vec3';
import { positionAt, type Body } from './body';
import { propagate, type Elements } from './kepler';

export const GAME_AU = 1.496e10;

export interface World {
    bodies: Body[];
    byId: Map<string, Body>;
    epoch: number;
}

export function createWorld(bodies: Body[], epoch = 0): World {
    return { bodies, byId: new Map(bodies.map((b) => [b.id, b])), epoch };
}

export function bodyPosition(world: World, id: string, t: number): Vec3 {
    const b = world.byId.get(id)!;
    if (b.parent === null) return b.position ?? v3(0, 0, 0);
    const parent = world.byId.get(b.parent)!;
    return positionAt(b, parent.mu, bodyPosition(world, b.parent, t), t);
}

// Same positions as repeated bodyPosition calls, computed once per body and
// reusing parent positions; used by trajectory forecasts inside integration loops.
export function bodyPositionsAt(world: World, t: number): Map<string, Vec3> {
    const positions = new Map<string, Vec3>();
    const positionOf = (id: string): Vec3 => {
        const cached = positions.get(id);
        if (cached) return cached;
        const b = world.byId.get(id)!;
        let p: Vec3;
        if (b.parent === null) {
            p = b.position ?? v3(0, 0, 0);
        } else {
            const parent = world.byId.get(b.parent)!;
            p = positionAt(b, parent.mu, positionOf(b.parent), t);
        }
        positions.set(id, p);
        return p;
    };
    for (const b of world.bodies) positionOf(b.id);
    return positions;
}

export function bodyVelocity(world: World, id: string, t: number): Vec3 {
    const b = world.byId.get(id)!;
    if (b.parent === null || !b.orbit) return v3(0, 0, 0);
    const parent = world.byId.get(b.parent)!;
    const el: Elements = {
        a: b.orbit.a,
        e: b.orbit.e,
        i: b.orbit.i,
        Omega: 0,
        omega: 0,
        nu: b.orbit.phase0,
        mu: parent.mu,
    };
    return add(bodyVelocity(world, b.parent, t), propagate(el, t).v);
}

// Hill-sphere (sphere of influence) radius of `body` about its parent: the region
// where the body's own gravity dominates over the parent's tidal field.
export function hillRadius(body: Body, parent: Body): number {
    if (!body.orbit) return 0;
    return body.orbit.a * Math.cbrt(body.mu / (3 * parent.mu));
}

// Dominant body at r: descend the hierarchy while the point lies inside a child's
// Hill sphere. Root (star) is chosen by field strength so multi-star systems pick
// the nearer sun; below that, Hill spheres decide which planet/moon owns the point.
export function dominantBody(world: World, r: Vec3, t: number): Body {
    let current = world.bodies[0];
    let bestInf = -1;
    for (const b of world.bodies) {
        if (b.parent !== null) continue;
        const d = dist(r, bodyPosition(world, b.id, t));
        const inf = b.mu / (d * d);
        if (inf > bestInf) {
            bestInf = inf;
            current = b;
        }
    }
    let descended = true;
    while (descended) {
        descended = false;
        for (const b of world.bodies) {
            if (b.parent !== current.id) continue;
            if (dist(r, bodyPosition(world, b.id, t)) < hillRadius(b, current)) {
                current = b;
                descended = true;
                break;
            }
        }
    }
    return current;
}
