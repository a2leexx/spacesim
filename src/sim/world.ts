import { v3, add, dist, type Vec3 } from './vec3';
import { positionAt, type Body } from './body';
import { propagate, type Elements } from './kepler';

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

export function dominantBody(world: World, r: Vec3, t: number): Body {
    let best = world.bodies[0];
    let bestInf = -1;
    for (const b of world.bodies) {
        const d = dist(r, bodyPosition(world, b.id, t));
        const inf = b.mu / (d * d);
        if (inf > bestInf) {
            bestInf = inf;
            best = b;
        }
    }
    return best;
}
